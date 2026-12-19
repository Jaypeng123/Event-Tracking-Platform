-- 手機連線派對遊戲：內部輔助函式（不對外開放）

create or replace function party._err(p_code text)
returns void
language plpgsql
set search_path = ''
as $$
begin
  raise exception '%', p_code using errcode = 'P0001';
end $$;

create or replace function party._uid()
returns uuid
language plpgsql
stable
set search_path = ''
as $$
declare
  v uuid;
begin
  v := auth.uid();
  if v is null then
    perform party._err('not_authenticated');
  end if;
  return v;
end $$;

create or replace function party._client_ip()
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  h jsonb;
begin
  begin
    h := nullif(current_setting('request.headers', true), '')::jsonb;
  exception when others then
    return null;
  end;
  if h is null then
    return null;
  end if;
  return nullif(btrim(split_part(coalesce(h ->> 'cf-connecting-ip', h ->> 'x-real-ip', h ->> 'x-forwarded-for', ''), ',', 1)), '');
end $$;

-- 暱稱：去除頭尾空白（含全形空白）與控制字元，NFC 正規化後須為 1～16 字元
create or replace function party._norm_nick(p text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text;
begin
  v := regexp_replace(coalesce(p, ''), '[[:cntrl:]]', '', 'g');
  v := regexp_replace(v, '^[\s\u3000\u00a0]+|[\s\u3000\u00a0]+$', '', 'g');
  v := normalize(v, nfc);
  if char_length(v) < 1 or char_length(v) > 16 then
    return null;
  end if;
  return v;
end $$;

-- 在線：最近 6 秒內有心跳（前端每 2.5 秒送一次）
create or replace function party._is_online(p_seen timestamptz)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_seen > party._now() - interval '6 seconds'
$$;

create or replace function party._team_name(i int)
returns text language sql immutable set search_path = '' as $$
  select (array['紅隊', '藍隊', '黃隊'])[i + 1]
$$;

create or replace function party._team_color(i int)
returns text language sql immutable set search_path = '' as $$
  select (array['#ef4444', '#3b82f6', '#eab308'])[i + 1]
$$;

create or replace function party._team_symbol(i int)
returns text language sql immutable set search_path = '' as $$
  select (array['circle', 'triangle', 'square'])[i + 1]
$$;

-- 隨機碼（gen_random_uuid 為密碼學隨機來源）
create or replace function party._random_digits(n int)
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  v text := '';
  b bytea;
  i int;
begin
  b := decode(replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''), 'hex');
  for i in 0 .. n - 1 loop
    v := v || (get_byte(b, i) % 10)::text;
  end loop;
  return v;
end $$;

create or replace function party._random_code(n int)
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v text := '';
  b bytea;
  i int;
begin
  b := decode(replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''), 'hex');
  for i in 0 .. n - 1 loop
    v := v || substr(alphabet, (get_byte(b, i) % 32) + 1, 1);
  end loop;
  return v;
end $$;

-- 版本號 +1 並透過 Realtime 廣播（交易提交後才會送出）
create or replace function party._bump(p_room uuid, p_kind text, p_data jsonb default '{}'::jsonb)
returns bigint
language plpgsql
set search_path = ''
as $$
declare
  v bigint;
begin
  update party.rooms
     set version = version + 1,
         last_activity_at = party._now()
   where id = p_room
   returning version into v;
  begin
    perform realtime.send(
      jsonb_build_object('v', v, 'kind', p_kind, 'data', coalesce(p_data, '{}'::jsonb), 'at', party._now()),
      'state',
      'room:' || p_room::text,
      true
    );
  exception when others then
    -- 廣播失敗不影響已確認的狀態；用戶端會用心跳版本號補抓快照
    null;
  end;
  return v;
end $$;

create or replace function party._require_member(p_room uuid)
returns party.members
language plpgsql
set search_path = ''
as $$
declare
  r party.rooms;
  m party.members;
begin
  select * into r from party.rooms where id = p_room;
  if not found then
    perform party._err('room_not_found');
  end if;
  if r.status = 'closed' then
    perform party._err('room_closed');
  end if;
  select * into m from party.members where room_id = p_room and user_id = party._uid();
  if not found then
    perform party._err('not_member');
  end if;
  return m;
end $$;

create or replace function party._lock_room(p_room uuid)
returns party.rooms
language plpgsql
set search_path = ''
as $$
declare
  r party.rooms;
begin
  select * into r from party.rooms where id = p_room for update;
  if not found then
    perform party._err('room_not_found');
  end if;
  return r;
end $$;

create or replace function party._require_host(p_room party.rooms, p_member party.members)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_room.host_member_id is distinct from p_member.id then
    perform party._err('not_host');
  end if;
end $$;

create or replace function party._require_lobby(p_room party.rooms)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_room.status <> 'lobby' then
    perform party._err('not_in_lobby');
  end if;
end $$;

create or replace function party._clear_ready(p_room uuid)
returns void
language sql
set search_path = ''
as $$
  update party.members set ready = false where room_id = p_room and ready;
$$;

create or replace function party._sync_planned(p_room uuid)
returns void
language sql
set search_path = ''
as $$
  update party.rooms r
     set planned_players = greatest(2, least(15, (
       select count(*) from party.members m where m.room_id = p_room and m.in_roster)))
   where r.id = p_room and r.planned_auto;
$$;

create or replace function party._smallest_team(p_room uuid, p_team_count int)
returns int
language sql
stable
set search_path = ''
as $$
  select t.i
    from generate_series(0, p_team_count - 1) as t(i)
   order by (select count(*) from party.members m
              where m.room_id = p_room and m.in_roster and m.team_index = t.i), t.i
   limit 1
$$;

create or replace function party._fix_teams(p_room uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  r party.rooms;
  m record;
begin
  select * into r from party.rooms where id = p_room;
  for m in
    select id from party.members
     where room_id = p_room and in_roster and (team_index is null or team_index >= r.team_count)
     order by join_seq
  loop
    update party.members set team_index = party._smallest_team(p_room, r.team_count) where id = m.id;
  end loop;
end $$;

create or replace function party._free_badge(p_room uuid)
returns int
language sql
stable
set search_path = ''
as $$
  select n from generate_series(1, 15) n
   where not exists (select 1 from party.members m where m.room_id = p_room and m.badge_number = n)
   order by n limit 1
$$;

-- 開始前的缺少條件（附對應玩家）
create or replace function party._blockers(p_room uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  r party.rooms;
  v jsonb := '[]'::jsonb;
  n int;
  names jsonb;
  i int;
  cnt int;
  missing text[];
begin
  select * into r from party.rooms where id = p_room;
  select count(*) into n from party.members where room_id = p_room and in_roster;

  if n <> r.planned_players then
    v := v || jsonb_build_array(jsonb_build_object(
      'code', 'roster_count',
      'text', format('已選 %s 位出賽，本局設定需剛好 %s 位', n, r.planned_players),
      'names', '[]'::jsonb));
  end if;

  select coalesce(jsonb_agg(nickname order by join_seq), '[]'::jsonb) into names
    from party.members where room_id = p_room and in_roster and not party._is_online(last_seen_at);
  if jsonb_array_length(names) > 0 then
    v := v || jsonb_build_array(jsonb_build_object('code', 'offline', 'text', '出賽者離線', 'names', names));
  end if;

  if r.mode = 'team' then
    if r.team_count > n then
      v := v || jsonb_build_array(jsonb_build_object(
        'code', 'team_count', 'text', format('隊數（%s 隊）不能大於出賽人數（%s 位）', r.team_count, n),
        'names', '[]'::jsonb));
    end if;
    select coalesce(jsonb_agg(nickname order by join_seq), '[]'::jsonb) into names
      from party.members
     where room_id = p_room and in_roster and (team_index is null or team_index >= r.team_count);
    if jsonb_array_length(names) > 0 then
      v := v || jsonb_build_array(jsonb_build_object('code', 'team_unassigned', 'text', '尚未分隊', 'names', names));
    end if;
    for i in 0 .. r.team_count - 1 loop
      select count(*) into cnt from party.members where room_id = p_room and in_roster and team_index = i;
      if cnt = 0 then
        v := v || jsonb_build_array(jsonb_build_object(
          'code', 'team_empty', 'text', format('%s沒有成員，每隊至少 1 人', party._team_name(i)),
          'names', '[]'::jsonb));
      end if;
    end loop;
  end if;

  select coalesce(jsonb_agg(nickname order by join_seq), '[]'::jsonb) into names
    from party.members where room_id = p_room and in_roster and not ready;
  if jsonb_array_length(names) > 0 then
    v := v || jsonb_build_array(jsonb_build_object('code', 'not_ready', 'text', '尚未準備', 'names', names));
  end if;

  if r.game = 'badge' then
    select coalesce(jsonb_agg(nickname order by join_seq), '[]'::jsonb) into names
      from party.members where room_id = p_room and in_roster and badge_number is null;
    if jsonb_array_length(names) > 0 then
      v := v || jsonb_build_array(jsonb_build_object('code', 'badge_unassigned', 'text', '尚未分配徽章', 'names', names));
    end if;
    select coalesce(jsonb_agg(nickname order by join_seq), '[]'::jsonb) into names
      from party.members where room_id = p_room and in_roster and not badge_scan_ok;
    if jsonb_array_length(names) > 0 then
      v := v || jsonb_build_array(jsonb_build_object('code', 'badge_scan', 'text', '尚未完成徽章測試掃描', 'names', names));
    end if;
  elsif r.game = 'energy' then
    select array_agg(p order by p) into missing
      from unnest(array['A', 'B', 'C']) p
     where not (r.card_checks ? p);
    if missing is not null then
      v := v || jsonb_build_array(jsonb_build_object(
        'code', 'cards_unverified',
        'text', format('房主尚未測試據點卡 %s', array_to_string(missing, '、')),
        'names', '[]'::jsonb));
    end if;
    select coalesce(jsonb_agg(nickname order by join_seq), '[]'::jsonb) into names
      from party.members where room_id = p_room and in_roster and not camera_ok;
    if jsonb_array_length(names) > 0 then
      v := v || jsonb_build_array(jsonb_build_object('code', 'camera', 'text', '尚未確認相機可用', 'names', names));
    end if;
  end if;

  return v;
end $$;

create or replace function party._warnings(p_room uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  r party.rooms;
  mx int;
  mn int;
begin
  select * into r from party.rooms where id = p_room;
  if r.mode = 'team' and r.game in ('badge', 'energy') then
    select max(c), min(c) into mx, mn from (
      select (select count(*) from party.members m
               where m.room_id = p_room and m.in_roster and m.team_index = t.i) c
        from generate_series(0, r.team_count - 1) t(i)) s;
    if mx is distinct from mn then
      return jsonb_build_array(jsonb_build_object('code', 'uneven', 'text', '人數不均，本局仍採隊伍總分'));
    end if;
  end if;
  return '[]'::jsonb;
end $$;

-- ---------------------------------------------------------------------------
-- 結算
create or replace function party._compute_results(p_round uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  rd party.rounds;
  units jsonb;
  extra jsonb := '{}'::jsonb;
begin
  select * into rd from party.rounds where id = p_round;

  if rd.mode = 'solo' then
    select coalesce(jsonb_agg(u order by (u ->> 'rank')::int, u ->> 'name'), '[]'::jsonb) into units
      from (
        select jsonb_build_object(
                 'key', 'm:' || p.member_id,
                 'member_id', p.member_id,
                 'name', p.nickname,
                 'score', p.score,
                 'rank', rank() over (order by p.score desc),
                 'tags_made', p.tags_made,
                 'times_tagged', p.times_tagged) u
          from party.round_players p where p.round_id = p_round) s;
  else
    select coalesce(jsonb_agg(u order by (u ->> 'rank')::int, (u ->> 'team_index')::int), '[]'::jsonb) into units
      from (
        select jsonb_build_object(
                 'key', 't:' || t.team_index,
                 'team_index', t.team_index,
                 'name', t.name,
                 'color', t.color,
                 'symbol', t.symbol,
                 'score', t.score,
                 'rank', rank() over (order by t.score desc),
                 'members', (
                   select coalesce(jsonb_agg(jsonb_build_object(
                            'member_id', p.member_id, 'name', p.nickname, 'score', p.score,
                            'tags_made', p.tags_made, 'times_tagged', p.times_tagged)
                          order by p.score desc, p.join_seq), '[]'::jsonb)
                     from party.round_players p
                    where p.round_id = p_round and p.team_index = t.team_index)) u
          from party.round_teams t where t.round_id = p_round) s;
  end if;

  if rd.game = 'energy' then
    select jsonb_build_object('waves', coalesce(jsonb_agg(jsonb_build_object(
             'wave', w,
             'point', rd.wave_points[w + 1],
             'captures', (
               select coalesce(jsonb_agg(jsonb_build_object(
                        'unit_key', c.unit_key, 'member_id', c.member_id, 'name', p.nickname,
                        'team_index', c.team_index, 'at', c.at) order by c.at), '[]'::jsonb)
                 from party.energy_captures c
                 left join party.round_players p on p.round_id = c.round_id and p.member_id = c.member_id
                where c.round_id = p_round and c.wave = w)) order by w), '[]'::jsonb))
      into extra
      from generate_series(0, rd.wave_count - 1) w;
  elsif rd.game = 'decode' then
    select jsonb_build_object('questions', coalesce(jsonb_agg(jsonb_build_object(
             'idx', q.idx,
             'title', c.title,
             'answer', c.answer,
             'submissions', (
               select coalesce(jsonb_agg(jsonb_build_object(
                        'unit_key', s.unit_key, 'member_id', s.member_id, 'name', p.nickname,
                        'team_index', s.team_index, 'answer', s.answer, 'correct', s.correct)
                      order by s.at), '[]'::jsonb)
                 from party.decode_submissions s
                 left join party.round_players p on p.round_id = s.round_id and p.member_id = s.member_id
                where s.round_id = p_round and s.idx = q.idx)) order by q.idx), '[]'::jsonb))
      into extra
      from party.round_questions q
      join party.decode_cards c on c.id = q.card_id
     where q.round_id = p_round and q.opens_at is not null;
  end if;

  return jsonb_build_object(
    'round_id', rd.id,
    'seq', rd.seq,
    'game', rd.game,
    'mode', rd.mode,
    'units', units) || coalesce(extra, '{}'::jsonb);
end $$;

create or replace function party._finish_round(p_round uuid, p_end timestamptz)
returns void
language plpgsql
set search_path = ''
as $$
declare
  rd party.rounds;
begin
  select * into rd from party.rounds where id = p_round;
  if rd.status not in ('countdown', 'playing') then
    return;
  end if;
  update party.rounds
     set status = 'finished', ends_at = coalesce(p_end, ends_at), finished_at = party._now()
   where id = p_round;
  update party.rounds set results = party._compute_results(p_round) where id = p_round;
  update party.rooms
     set status = 'results', last_round_id = p_round, current_round_id = null
   where id = rd.room_id;
  perform party._bump(rd.room_id, 'round_finished', jsonb_build_object('round_id', p_round));
end $$;

-- ---------------------------------------------------------------------------
-- 360° 訊號解碼：題目流程
create or replace function party._assign_submitters(p_round uuid, p_idx int)
returns void
language plpgsql
set search_path = ''
as $$
declare
  rd party.rounds;
  t int;
  n int;
  pick uuid;
begin
  select * into rd from party.rounds where id = p_round;
  if rd.mode <> 'team' then
    return;
  end if;
  for t in 0 .. rd.team_count - 1 loop
    select count(*) into n from party.round_players where round_id = p_round and team_index = t;
    continue when n = 0;
    -- 每題輪流指定提交者（依加入順序）；若該員不在線，改由最早加入且在線的隊員
    pick := null;
    select p.member_id into pick
      from party.round_players p
     where p.round_id = p_round and p.team_index = t
     order by p.join_seq offset (p_idx % n) limit 1;
    if pick is null or not exists (
         select 1 from party.members m where m.id = pick and party._is_online(m.last_seen_at)) then
      select p.member_id into pick
        from party.round_players p
        join party.members m on m.id = p.member_id
       where p.round_id = p_round and p.team_index = t and party._is_online(m.last_seen_at)
       order by p.join_seq limit 1;
    end if;
    if pick is null then
      select p.member_id into pick from party.round_players p
       where p.round_id = p_round and p.team_index = t order by p.join_seq offset (p_idx % n) limit 1;
    end if;
    insert into party.decode_submitters (round_id, idx, team_index, member_id)
    values (p_round, p_idx, t, pick)
    on conflict (round_id, idx, team_index) do update set member_id = excluded.member_id, assigned_at = party._now();
  end loop;
end $$;

create or replace function party._open_question(p_round uuid, p_idx int, p_at timestamptz)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_room uuid;
begin
  update party.round_questions
     set opens_at = p_at, deadline_at = p_at + interval '45 seconds'
   where round_id = p_round and idx = p_idx;
  perform party._assign_submitters(p_round, p_idx);
  select room_id into v_room from party.rounds where id = p_round;
  perform party._bump(v_room, 'question_opened', jsonb_build_object('idx', p_idx));
end $$;

create or replace function party._all_submitted(p_round uuid, p_idx int)
returns boolean
language plpgsql
stable
set search_path = ''
as $$
declare
  rd party.rounds;
  need int;
  have int;
begin
  select * into rd from party.rounds where id = p_round;
  if rd.mode = 'solo' then
    select count(*) into need from party.round_players where round_id = p_round;
  else
    select count(distinct team_index) into need from party.round_players where round_id = p_round;
  end if;
  select count(*) into have from party.decode_submissions where round_id = p_round and idx = p_idx;
  return have >= need;
end $$;

create or replace function party._reveal_question(p_round uuid, p_idx int, p_at timestamptz)
returns void
language plpgsql
set search_path = ''
as $$
declare
  s record;
  v_room uuid;
begin
  update party.round_questions
     set revealed_at = p_at, next_at = p_at + interval '5 seconds'
   where round_id = p_round and idx = p_idx and revealed_at is null;
  if not found then
    return;
  end if;
  for s in select * from party.decode_submissions where round_id = p_round and idx = p_idx and correct loop
    update party.round_players set score = score + 1 where round_id = p_round and member_id = s.member_id;
    if s.team_index is not null then
      update party.round_teams set score = score + 1 where round_id = p_round and team_index = s.team_index;
    end if;
    insert into party.score_events (round_id, member_id, team_index, kind, points, question)
    values (p_round, s.member_id, s.team_index, 'decode', 1, p_idx);
  end loop;
  select room_id into v_room from party.rounds where id = p_round;
  perform party._bump(v_room, 'question_revealed', jsonb_build_object('idx', p_idx));
end $$;

-- 提交者離線超過 5 秒（最後心跳距今 > 7.5 秒）時轉給最早加入且在線的隊員
create or replace function party._transfer_submitters(p_round uuid, p_idx int)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  s record;
  v_new uuid;
  v_changed boolean := false;
  v_room uuid;
begin
  select room_id into v_room from party.rounds where id = p_round;
  for s in select * from party.decode_submitters where round_id = p_round and idx = p_idx loop
    continue when exists (
      select 1 from party.decode_submissions d
       where d.round_id = p_round and d.idx = p_idx and d.unit_key = 't:' || s.team_index);
    continue when exists (
      select 1 from party.members m
       where m.id = s.member_id and m.last_seen_at > party._now() - interval '7.5 seconds');
    v_new := null;
    select p.member_id into v_new
      from party.round_players p
      join party.members m on m.id = p.member_id
     where p.round_id = p_round and p.team_index = s.team_index
       and p.member_id <> s.member_id and party._is_online(m.last_seen_at)
     order by p.join_seq limit 1;
    if v_new is not null then
      update party.decode_submitters set member_id = v_new, assigned_at = party._now()
       where round_id = p_round and idx = p_idx and team_index = s.team_index;
      perform party._bump(v_room, 'submitter_changed',
        jsonb_build_object('idx', p_idx, 'team_index', s.team_index, 'member_id', v_new));
      v_changed := true;
    end if;
  end loop;
  return v_changed;
end $$;

-- ---------------------------------------------------------------------------
-- 依伺服器時間推進房間狀態；可由任何有效請求冪等觸發。呼叫前須已鎖定房間列。
create or replace function party._apply_advance(p_room uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  r party.rooms;
  rd party.rounds;
  q party.round_questions;
  v_now timestamptz := party._now();
  v_new_host uuid;
  v_at timestamptz;
  i int := 0;
begin
  loop
    i := i + 1;
    exit when i > 40;
    select * into r from party.rooms where id = p_room;
    exit when not found or r.status = 'closed';

    -- 房主離線超過 30 秒：由最早加入的在線成員接任
    if not exists (
         select 1 from party.members m
          where m.id = r.host_member_id and m.room_id = p_room
            and m.last_seen_at > v_now - interval '32.5 seconds') then
      v_new_host := null;
      select m.id into v_new_host from party.members m
       where m.room_id = p_room and m.id is distinct from r.host_member_id and party._is_online(m.last_seen_at)
       order by m.join_seq limit 1;
      if v_new_host is not null then
        update party.rooms set host_member_id = v_new_host where id = p_room;
        perform party._bump(p_room, 'host_changed', jsonb_build_object('host_member_id', v_new_host));
        continue;
      end if;
    end if;

    exit when r.current_round_id is null;
    select * into rd from party.rounds where id = r.current_round_id;

    if r.status = 'countdown' then
      exit when v_now < rd.starts_at;
      update party.rounds set status = 'playing' where id = rd.id;
      update party.rooms set status = 'playing' where id = p_room;
      perform party._bump(p_room, 'round_playing', jsonb_build_object('round_id', rd.id));
      continue;
    end if;

    exit when r.status <> 'playing';

    if rd.game <> 'decode' then
      exit when v_now < rd.ends_at;
      perform party._finish_round(rd.id, rd.ends_at);
      continue;
    end if;

    select * into q from party.round_questions
     where round_id = rd.id and opens_at is not null
     order by idx desc limit 1;
    exit when not found;

    if q.revealed_at is null then
      if party._all_submitted(rd.id, q.idx) then
        select greatest(q.opens_at, max(s.at)) into v_at
          from party.decode_submissions s where s.round_id = rd.id and s.idx = q.idx;
        perform party._reveal_question(rd.id, q.idx, least(v_at, q.deadline_at));
        continue;
      end if;
      if v_now >= q.deadline_at then
        perform party._reveal_question(rd.id, q.idx, q.deadline_at);
        continue;
      end if;
      if rd.mode = 'team' and v_now >= q.opens_at and party._transfer_submitters(rd.id, q.idx) then
        continue;
      end if;
      exit;
    end if;

    exit when v_now < q.next_at;
    if q.idx + 1 < rd.question_count then
      perform party._open_question(rd.id, q.idx + 1, q.next_at);
    else
      perform party._finish_round(rd.id, q.next_at);
    end if;
  end loop;
end $$;

create or replace function party._advance(p_room uuid)
returns void
language plpgsql
set search_path = ''
as $$
begin
  perform 1 from party.rooms where id = p_room for update;
  perform party._apply_advance(p_room);
end $$;

-- 解碼線索分配：個人賽拿完整線索；分隊賽依隊員加入順序分配，單人隊拿完整線索，隊員多於線索時循環分派
create or replace function party._clues_for(p_round uuid, p_idx int, p_member uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  rd party.rounds;
  me party.round_players;
  clues jsonb;
  c int;
  n int;
  k int;
begin
  select * into rd from party.rounds where id = p_round;
  select * into me from party.round_players where round_id = p_round and member_id = p_member;
  if not found then
    return '[]'::jsonb;
  end if;
  select dc.clues into clues
    from party.round_questions q join party.decode_cards dc on dc.id = q.card_id
   where q.round_id = p_round and q.idx = p_idx;
  c := jsonb_array_length(clues);

  if rd.mode = 'solo' then
    return (select jsonb_agg(jsonb_build_object('index', e.ord - 1, 'text', e.val) order by e.ord)
              from jsonb_array_elements_text(clues) with ordinality as e(val, ord));
  end if;

  select count(*) into n from party.round_players where round_id = p_round and team_index = me.team_index;
  select count(*) into k from party.round_players
   where round_id = p_round and team_index = me.team_index and join_seq < me.join_seq;

  if n <= 1 then
    return (select jsonb_agg(jsonb_build_object('index', e.ord - 1, 'text', e.val) order by e.ord)
              from jsonb_array_elements_text(clues) with ordinality as e(val, ord));
  elsif n <= c then
    return (select jsonb_agg(jsonb_build_object('index', e.ord - 1, 'text', e.val) order by e.ord)
              from jsonb_array_elements_text(clues) with ordinality as e(val, ord)
             where (e.ord - 1) % n = k);
  else
    return jsonb_build_array(jsonb_build_object('index', k % c, 'text', clues ->> (k % c)));
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 快照：依呼叫者權限組裝（正解只在揭曉後、線索只給本人）
create or replace function party._round_view(p_round uuid, p_member uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  rd party.rounds;
  v_now timestamptz := party._now();
  me party.round_players;
  is_player boolean;
  players jsonb;
  teams jsonb;
  base jsonb;
  cur int;
  my_unit text;
  q party.round_questions;
  card party.decode_cards;
  dec jsonb;
  submitter uuid;
  my_sub party.decode_submissions;
begin
  select * into rd from party.rounds where id = p_round;
  select * into me from party.round_players where round_id = p_round and member_id = p_member;
  is_player := found;
  my_unit := case when not is_player then null
                  when rd.mode = 'solo' then 'm:' || p_member
                  else 't:' || me.team_index end;

  select coalesce(jsonb_agg(jsonb_build_object(
           'member_id', p.member_id, 'nickname', p.nickname, 'team_index', p.team_index,
           'badge_number', p.badge_number, 'score', p.score, 'tags_made', p.tags_made,
           'times_tagged', p.times_tagged, 'protected_until', p.protected_until,
           'cooldown_until', p.cooldown_until, 'join_seq', p.join_seq) order by p.join_seq), '[]'::jsonb)
    into players from party.round_players p where p.round_id = p_round;

  select coalesce(jsonb_agg(jsonb_build_object(
           'team_index', t.team_index, 'name', t.name, 'color', t.color, 'symbol', t.symbol,
           'score', t.score) order by t.team_index), '[]'::jsonb)
    into teams from party.round_teams t where t.round_id = p_round;

  base := jsonb_build_object(
    'id', rd.id, 'seq', rd.seq, 'game', rd.game, 'mode', rd.mode, 'team_count', rd.team_count,
    'duration_sec', rd.duration_sec, 'status', rd.status, 'starts_at', rd.starts_at, 'ends_at', rd.ends_at,
    'players', players, 'teams', teams, 'i_am_player', is_player,
    'my_team_index', case when is_player then me.team_index end, 'my_unit_key', my_unit);

  if rd.game = 'energy' then
    if v_now < rd.starts_at then
      cur := 0;
    else
      cur := least(rd.wave_count - 1, floor(extract(epoch from (v_now - rd.starts_at)) / rd.wave_sec)::int);
    end if;
    base := base || jsonb_build_object('energy', jsonb_build_object(
      'wave_sec', rd.wave_sec,
      'wave_count', rd.wave_count,
      'current_wave', cur,
      'wave_starts_at', rd.starts_at + make_interval(secs => cur * rd.wave_sec),
      'wave_ends_at', rd.starts_at + make_interval(secs => (cur + 1) * rd.wave_sec),
      -- 只公開目前波次的目標；倒數中不公開
      'target', case when v_now >= rd.starts_at then rd.wave_points[cur + 1] end,
      'captures', (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'unit_key', c.unit_key, 'member_id', c.member_id, 'name', p.nickname,
                 'team_index', c.team_index, 'point', c.point) order by c.at), '[]'::jsonb)
          from party.energy_captures c
          left join party.round_players p on p.round_id = c.round_id and p.member_id = c.member_id
         where c.round_id = p_round and c.wave = cur),
      'my_unit_captured', exists (
        select 1 from party.energy_captures c
         where c.round_id = p_round and c.wave = cur and c.unit_key = my_unit)));
  elsif rd.game = 'decode' then
    select * into q from party.round_questions
     where round_id = p_round and opens_at is not null order by idx desc limit 1;
    if found then
      select * into card from party.decode_cards where id = q.card_id;
      if rd.mode = 'team' and is_player then
        select s.member_id into submitter from party.decode_submitters s
         where s.round_id = p_round and s.idx = q.idx and s.team_index = me.team_index;
      end if;
      if my_unit is not null then
        select * into my_sub from party.decode_submissions s
         where s.round_id = p_round and s.idx = q.idx and s.unit_key = my_unit;
      end if;
      dec := jsonb_build_object(
        'question_count', rd.question_count,
        'idx', q.idx,
        'opens_at', q.opens_at,
        'deadline_at', q.deadline_at,
        'revealed_at', q.revealed_at,
        'next_at', q.next_at,
        'title', case when v_now >= q.opens_at then card.title end,
        'scene', case when v_now >= q.opens_at then card.scene end,
        'submitted_units', (
          select coalesce(jsonb_agg(s.unit_key order by s.at), '[]'::jsonb)
            from party.decode_submissions s where s.round_id = p_round and s.idx = q.idx),
        'submitters', (
          select coalesce(jsonb_agg(jsonb_build_object('team_index', s.team_index, 'member_id', s.member_id)
                   order by s.team_index), '[]'::jsonb)
            from party.decode_submitters s where s.round_id = p_round and s.idx = q.idx),
        'my_submitter_member_id', submitter,
        'am_submitter', case when not is_player then false
                             when rd.mode = 'solo' then true
                             else submitter = p_member end,
        'my_submission', case when my_sub.unit_key is not null
                              then jsonb_build_object('answer', my_sub.answer, 'member_id', my_sub.member_id) end,
        'my_clues', case when is_player and v_now >= q.opens_at
                         then party._clues_for(p_round, q.idx, p_member) else '[]'::jsonb end,
        'reveal', case when q.revealed_at is not null then jsonb_build_object(
          'answer', card.answer,
          'submissions', (
            select coalesce(jsonb_agg(jsonb_build_object(
                     'unit_key', s.unit_key, 'member_id', s.member_id, 'name', p.nickname,
                     'team_index', s.team_index, 'answer', s.answer, 'correct', s.correct) order by s.at), '[]'::jsonb)
              from party.decode_submissions s
              left join party.round_players p on p.round_id = s.round_id and p.member_id = s.member_id
             where s.round_id = p_round and s.idx = q.idx)) end);
      base := base || jsonb_build_object('decode', dec);
    end if;
  end if;

  return base;
end $$;

create or replace function party._snapshot(p_room uuid, p_member uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  r party.rooms;
  me party.members;
  members jsonb;
begin
  select * into r from party.rooms where id = p_room;
  select * into me from party.members where id = p_member;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', m.id, 'nickname', m.nickname, 'join_seq', m.join_seq,
           'online', party._is_online(m.last_seen_at), 'ready', m.ready,
           'camera_ok', m.camera_ok, 'badge_scan_ok', m.badge_scan_ok,
           'in_roster', m.in_roster, 'team_index', m.team_index, 'badge_number', m.badge_number,
           'is_host', m.id = r.host_member_id, 'is_me', m.id = p_member) order by m.join_seq), '[]'::jsonb)
    into members from party.members m where m.room_id = p_room;

  return jsonb_build_object(
    'server_now', party._now(),
    'version', r.version,
    'room', jsonb_build_object(
      'id', r.id, 'code', r.code, 'status', r.status, 'host_member_id', r.host_member_id,
      'game', r.game, 'mode', r.mode, 'team_count', r.team_count, 'duration_sec', r.duration_sec,
      'planned_players', r.planned_players, 'planned_auto', r.planned_auto,
      'card_checks', r.card_checks, 'round_seq', r.round_seq),
    'me', jsonb_build_object(
      'member_id', me.id, 'nickname', me.nickname, 'is_host', me.id = r.host_member_id,
      'in_roster', me.in_roster, 'ready', me.ready),
    'members', members,
    'blockers', case when r.status = 'lobby' then party._blockers(p_room) else '[]'::jsonb end,
    'warnings', case when r.status = 'lobby' then party._warnings(p_room) else '[]'::jsonb end,
    'round', case when r.current_round_id is not null then party._round_view(r.current_round_id, p_member) end,
    'results', case when r.status = 'results' and r.last_round_id is not null
                    then (select x.results from party.rounds x where x.id = r.last_round_id) end);
end $$;

-- 清除閒置 2 小時的房間；進行中的回合先依時間結算，仍在進行的不清除
create or replace function party._cleanup_idle_rooms(p_limit int default 50)
returns int
language plpgsql
set search_path = ''
as $$
declare
  rid uuid;
  st text;
  n int := 0;
begin
  for rid in
    select id from party.rooms
     where last_activity_at < party._now() - interval '2 hours'
     order by last_activity_at
     limit p_limit
     for update skip locked
  loop
    perform party._apply_advance(rid);
    select status into st from party.rooms where id = rid;
    if st not in ('countdown', 'playing') then
      delete from party.rooms where id = rid;
      n := n + 1;
    end if;
  end loop;
  delete from party.attempts where at < party._now() - interval '1 day';
  delete from party.resume_codes where expires_at < party._now() - interval '1 hour';
  return n;
end $$;

-- Realtime 私人頻道授權：只有該房成員能收到 room:<id> 的廣播
create or replace function party.can_receive_topic(p_topic text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from party.members m
     where m.user_id = auth.uid() and p_topic = 'room:' || m.room_id::text)
$$;
