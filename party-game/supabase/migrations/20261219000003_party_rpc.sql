-- 手機連線派對遊戲：對外 RPC（security definer，操作者一律取自 auth.uid()）

-- ---------------------------------------------------------------------------
-- 房間
create or replace function public.create_room(p_nickname text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := party._uid();
  v_nick text := party._norm_nick(p_nickname);
  v_code text;
  v_room uuid;
  v_member uuid;
  i int := 0;
begin
  if v_nick is null then
    perform party._err('nickname_invalid');
  end if;
  if (select count(*) from party.attempts
       where kind = 'create' and user_id = v_uid and at > party._now() - interval '1 hour') >= 20 then
    perform party._err('too_many_attempts');
  end if;
  insert into party.attempts (kind, user_id, ip, ok) values ('create', v_uid, party._client_ip(), true);

  perform party._cleanup_idle_rooms(20);

  loop
    i := i + 1;
    v_code := party._random_digits(6);
    exit when not exists (select 1 from party.rooms where code = v_code and status <> 'closed');
    if i > 50 then
      perform party._err('code_exhausted');
    end if;
  end loop;

  insert into party.rooms (code, created_by) values (v_code, v_uid) returning id into v_room;
  insert into party.members (room_id, user_id, nickname, nickname_key, in_roster, badge_number)
  values (v_room, v_uid, v_nick, lower(v_nick), true, 1)
  returning id into v_member;
  update party.rooms set host_member_id = v_member where id = v_room;
  perform party._sync_planned(v_room);

  return jsonb_build_object('room_id', v_room, 'room_code', v_code, 'member_id', v_member);
end $$;

-- 加入失敗以 {error} 回傳（不丟例外），讓錯誤房號的嘗試紀錄能寫入，用於頻率限制
create or replace function public.join_room(p_code text, p_nickname text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := party._uid();
  v_ip text := party._client_ip();
  v_code text := regexp_replace(coalesce(p_code, ''), '[^0-9]', '', 'g');
  r party.rooms;
  v_nick text;
  v_member uuid;
  v_existing party.members;
  v_auto boolean;
  v_count int;
begin
  if (select count(*) from party.attempts
       where kind = 'join' and not ok and user_id = v_uid and at > party._now() - interval '10 minutes') >= 10
     or (v_ip is not null and (select count(*) from party.attempts
       where kind = 'join' and not ok and ip = v_ip and at > party._now() - interval '10 minutes') >= 60) then
    return jsonb_build_object('error', 'too_many_attempts');
  end if;

  select * into r from party.rooms where code = v_code and status <> 'closed' for update;
  if not found then
    insert into party.attempts (kind, user_id, ip, ok) values ('join', v_uid, v_ip, false);
    return jsonb_build_object('error', 'invalid_code');
  end if;

  -- 同一會話重新進入：直接回到原席位（回合中也可以）
  select * into v_existing from party.members where room_id = r.id and user_id = v_uid;
  if found then
    return jsonb_build_object('room_id', r.id, 'room_code', r.code, 'member_id', v_existing.id, 'rejoined', true);
  end if;

  if r.status in ('countdown', 'playing') then
    return jsonb_build_object('error', 'round_in_progress');
  end if;
  select count(*) into v_count from party.members where room_id = r.id;
  if v_count >= 15 then
    return jsonb_build_object('error', 'room_full');
  end if;
  v_nick := party._norm_nick(p_nickname);
  if v_nick is null then
    return jsonb_build_object('error', 'nickname_invalid');
  end if;
  if exists (select 1 from party.members where room_id = r.id and nickname_key = lower(v_nick)) then
    return jsonb_build_object('error', 'nickname_taken');
  end if;

  insert into party.attempts (kind, user_id, ip, ok) values ('join', v_uid, v_ip, true);

  -- 預計人數為自動時，新成員直接列入出賽名單
  v_auto := r.planned_auto and r.status = 'lobby';
  insert into party.members (room_id, user_id, nickname, nickname_key, in_roster, badge_number, team_index)
  values (r.id, v_uid, v_nick, lower(v_nick), v_auto,
          case when v_auto then party._free_badge(r.id) end,
          case when v_auto and r.mode = 'team' then party._smallest_team(r.id, r.team_count) end)
  returning id into v_member;

  if r.host_member_id is null then
    update party.rooms set host_member_id = v_member where id = r.id;
  end if;
  if v_auto then
    perform party._sync_planned(r.id);
    perform party._clear_ready(r.id);
  end if;
  perform party._bump(r.id, 'member_joined', jsonb_build_object('member_id', v_member, 'nickname', v_nick));
  return jsonb_build_object('room_id', r.id, 'room_code', r.code, 'member_id', v_member);
end $$;

-- 只回傳自己所在的房間（不洩漏其他房號是否存在）
create or replace function public.find_my_room(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := party._uid();
  v jsonb;
begin
  select jsonb_build_object('room_id', r.id, 'room_code', r.code, 'member_id', m.id, 'status', r.status)
    into v
    from party.rooms r join party.members m on m.room_id = r.id
   where r.code = regexp_replace(coalesce(p_code, ''), '[^0-9]', '', 'g')
     and r.status <> 'closed' and m.user_id = v_uid;
  return v;
end $$;

create or replace function public.my_rooms()
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'room_id', r.id, 'room_code', r.code, 'status', r.status, 'nickname', m.nickname,
           'is_host', r.host_member_id = m.id, 'last_activity_at', r.last_activity_at)
         order by r.last_activity_at desc), '[]'::jsonb)
    from party.members m join party.rooms r on r.id = m.room_id
   where m.user_id = auth.uid() and r.status <> 'closed'
$$;

create or replace function public.leave_room(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  m party.members := party._require_member(p_room_id);
  r party.rooms := party._lock_room(p_room_id);
  v_new_host uuid;
begin
  delete from party.members where id = m.id;
  if not exists (select 1 from party.members where room_id = p_room_id) then
    update party.rounds set status = 'aborted', finished_at = party._now()
     where room_id = p_room_id and status in ('countdown', 'playing');
    update party.rooms set status = 'closed', current_round_id = null, host_member_id = null where id = p_room_id;
    perform party._bump(p_room_id, 'room_closed', '{}'::jsonb);
    return jsonb_build_object('ok', true);
  end if;
  if r.host_member_id = m.id then
    select x.id into v_new_host from party.members x
     where x.room_id = p_room_id
     order by party._is_online(x.last_seen_at) desc, x.join_seq limit 1;
    update party.rooms set host_member_id = v_new_host where id = p_room_id;
  end if;
  if m.in_roster and r.status in ('lobby', 'results') then
    perform party._sync_planned(p_room_id);
    perform party._clear_ready(p_room_id);
  end if;
  perform party._bump(p_room_id, 'member_left', jsonb_build_object('member_id', m.id));
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.kick_member(p_room_id uuid, p_member_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  m party.members := party._require_member(p_room_id);
  r party.rooms := party._lock_room(p_room_id);
  t party.members;
begin
  perform party._require_host(r, m);
  if r.status not in ('lobby', 'results') then
    perform party._err('not_in_lobby');
  end if;
  select * into t from party.members where id = p_member_id and room_id = p_room_id;
  if not found then
    perform party._err('member_not_found');
  end if;
  if t.id = m.id then
    perform party._err('cannot_kick_self');
  end if;
  delete from party.members where id = t.id;
  if t.in_roster then
    perform party._sync_planned(p_room_id);
    perform party._clear_ready(p_room_id);
  end if;
  perform party._bump(p_room_id, 'member_removed', jsonb_build_object('member_id', t.id));
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------------
-- 同步：快照、心跳、推進
create or replace function public.get_snapshot(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  m party.members := party._require_member(p_room_id);
begin
  perform party._advance(p_room_id);
  return party._snapshot(p_room_id, m.id);
end $$;

create or replace function public.heartbeat(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  m party.members := party._require_member(p_room_id);
  v_was_offline boolean := not party._is_online(m.last_seen_at);
  r party.rooms;
begin
  -- 鎖定順序固定為「房間 → 成員」，避免與其他 RPC 互相等待
  r := party._lock_room(p_room_id);
  update party.members set last_seen_at = party._now() where id = m.id;
  if r.last_activity_at < party._now() - interval '60 seconds' then
    update party.rooms set last_activity_at = party._now() where id = p_room_id;
  end if;
  if v_was_offline then
    perform party._bump(p_room_id, 'presence', jsonb_build_object('member_id', m.id, 'online', true));
  end if;
  perform party._apply_advance(p_room_id);
  select * into r from party.rooms where id = p_room_id;
  return jsonb_build_object('v', r.version, 'server_now', party._now(), 'status', r.status);
end $$;

create or replace function public.tick(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  m party.members := party._require_member(p_room_id);
  r party.rooms;
begin
  perform party._advance(p_room_id);
  select * into r from party.rooms where id = p_room_id;
  return jsonb_build_object('v', r.version, 'server_now', party._now(), 'status', r.status);
end $$;

-- ---------------------------------------------------------------------------
-- 大廳設定（僅房主，僅大廳）
create or replace function public.update_settings(p_room_id uuid, p_settings jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  m party.members := party._require_member(p_room_id);
  r party.rooms := party._lock_room(p_room_id);
  s jsonb := coalesce(p_settings, '{}'::jsonb);
  v_game text := coalesce(s ->> 'game', r.game);
  v_mode text := coalesce(s ->> 'mode', r.mode);
  v_teams int := coalesce((s ->> 'team_count')::int, r.team_count);
  v_dur int := coalesce((s ->> 'duration_sec')::int, r.duration_sec);
  v_planned int := r.planned_players;
  v_auto boolean := r.planned_auto;
begin
  perform party._require_host(r, m);
  perform party._require_lobby(r);
  if v_game not in ('badge', 'energy', 'decode') or v_mode not in ('solo', 'team')
     or v_teams not in (2, 3) or v_dur not in (60, 90, 120) then
    perform party._err('invalid_settings');
  end if;
  if s ? 'planned_players' then
    v_planned := (s ->> 'planned_players')::int;
    v_auto := false;
    if v_planned < 2 or v_planned > 15 then
      perform party._err('invalid_settings');
    end if;
  end if;
  if (s ->> 'planned_auto')::boolean is true then
    v_auto := true;
  end if;

  update party.rooms
     set game = v_game, mode = v_mode, team_count = v_teams, duration_sec = v_dur,
         planned_players = v_planned, planned_auto = v_auto
   where id = p_room_id;
  perform party._sync_planned(p_room_id);
  if v_mode = 'team' then
    perform party._fix_teams(p_room_id);
  end if;
  perform party._clear_ready(p_room_id);
  perform party._bump(p_room_id, 'settings_changed', '{}'::jsonb);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.set_roster(p_room_id uuid, p_member_id uuid, p_in boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  m party.members := party._require_member(p_room_id);
  r party.rooms := party._lock_room(p_room_id);
  t party.members;
begin
  perform party._require_host(r, m);
  perform party._require_lobby(r);
  select * into t from party.members where id = p_member_id and room_id = p_room_id;
  if not found then
    perform party._err('member_not_found');
  end if;
  if p_in and not t.in_roster then
    update party.members
       set in_roster = true,
           badge_number = coalesce(badge_number, party._free_badge(p_room_id)),
           team_index = case when r.mode = 'team' then party._smallest_team(p_room_id, r.team_count) end
     where id = t.id;
  elsif not p_in and t.in_roster then
    update party.members set in_roster = false, badge_number = null, team_index = null, ready = false
     where id = t.id;
  end if;
  perform party._sync_planned(p_room_id);
  perform party._clear_ready(p_room_id);
  perform party._bump(p_room_id, 'roster_changed', '{}'::jsonb);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.set_team(p_room_id uuid, p_member_id uuid, p_team_index int)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  m party.members := party._require_member(p_room_id);
  r party.rooms := party._lock_room(p_room_id);
begin
  perform party._require_host(r, m);
  perform party._require_lobby(r);
  if r.mode <> 'team' or p_team_index is null or p_team_index < 0 or p_team_index >= r.team_count then
    perform party._err('invalid_team');
  end if;
  update party.members set team_index = p_team_index
   where id = p_member_id and room_id = p_room_id and in_roster;
  if not found then
    perform party._err('not_in_roster');
  end if;
  perform party._clear_ready(p_room_id);
  perform party._bump(p_room_id, 'teams_changed', '{}'::jsonb);
  return jsonb_build_object('ok', true);
end $$;

-- 平均分隊：隨機打散後輪流分配，各隊人數差距最多 1；之後仍可手動調整
create or replace function public.balance_teams(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  m party.members := party._require_member(p_room_id);
  r party.rooms := party._lock_room(p_room_id);
begin
  perform party._require_host(r, m);
  perform party._require_lobby(r);
  if r.mode <> 'team' then
    perform party._err('invalid_team');
  end if;
  update party.members x set team_index = s.t
    from (select id, (row_number() over (order by random()) - 1) % r.team_count as t
            from party.members where room_id = p_room_id and in_roster) s
   where x.id = s.id;
  perform party._clear_ready(p_room_id);
  perform party._bump(p_room_id, 'teams_changed', '{}'::jsonb);
  return jsonb_build_object('ok', true);
end $$;

-- 分配徽章；若號碼已被他人使用則互換
create or replace function public.assign_badge(p_room_id uuid, p_member_id uuid, p_badge int)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  m party.members := party._require_member(p_room_id);
  r party.rooms := party._lock_room(p_room_id);
  t party.members;
  other uuid;
begin
  perform party._require_host(r, m);
  perform party._require_lobby(r);
  if p_badge is not null and (p_badge < 1 or p_badge > 15) then
    perform party._err('invalid_badge');
  end if;
  select * into t from party.members where id = p_member_id and room_id = p_room_id and in_roster;
  if not found then
    perform party._err('not_in_roster');
  end if;
  if p_badge is not null then
    select id into other from party.members where room_id = p_room_id and badge_number = p_badge and id <> t.id;
  end if;
  if other is not null then
    update party.members set badge_number = null where id = other;
    update party.members set badge_number = p_badge, badge_scan_ok = badge_scan_ok where id = t.id;
    update party.members set badge_number = t.badge_number where id = other;
  else
    update party.members set badge_number = p_badge where id = t.id;
  end if;
  perform party._clear_ready(p_room_id);
  perform party._bump(p_room_id, 'badges_changed', '{}'::jsonb);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.set_ready(p_room_id uuid, p_ready boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  m party.members := party._require_member(p_room_id);
  r party.rooms := party._lock_room(p_room_id);
begin
  perform party._require_lobby(r);
  if not m.in_roster then
    perform party._err('not_in_roster');
  end if;
  update party.members set ready = coalesce(p_ready, false) where id = m.id;
  perform party._bump(p_room_id, 'ready_changed', jsonb_build_object('member_id', m.id, 'ready', p_ready));
  return jsonb_build_object('ok', true);
end $$;

-- 裝置／道具檢查：camera（相機可用）、badge_scan（掃到任一徽章）、card（房主逐張測試據點卡）
create or replace function public.report_check(p_room_id uuid, p_kind text, p_value text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  m party.members := party._require_member(p_room_id);
  r party.rooms := party._lock_room(p_room_id);
begin
  if r.status not in ('lobby', 'results') then
    perform party._err('not_in_lobby');
  end if;
  if p_kind = 'camera' then
    update party.members set camera_ok = true where id = m.id;
  elsif p_kind = 'badge_scan' then
    if p_value is null or p_value !~ '^([1-9]|1[0-5])$' then
      perform party._err('invalid_check');
    end if;
    update party.members set camera_ok = true, badge_scan_ok = true where id = m.id;
  elsif p_kind = 'card' then
    perform party._require_host(r, m);
    if p_value not in ('A', 'B', 'C') then
      perform party._err('invalid_check');
    end if;
    update party.rooms set card_checks = card_checks || jsonb_build_object(p_value, party._now())
     where id = p_room_id;
    update party.members set camera_ok = true where id = m.id;
  elsif p_kind = 'reset_cards' then
    perform party._require_host(r, m);
    update party.rooms set card_checks = '{}'::jsonb where id = p_room_id;
  else
    perform party._err('invalid_check');
  end if;
  perform party._bump(p_room_id, 'check_updated', jsonb_build_object('member_id', m.id, 'kind', p_kind));
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------------
-- 回合
create or replace function public.start_round(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  m party.members := party._require_member(p_room_id);
  r party.rooms := party._lock_room(p_room_id);
  v_round uuid;
  v_starts timestamptz := party._now() + interval '3 seconds';
  v_waves int;
  v_points text[] := array[]::text[];
  v_prev text;
  v_cand text[];
  v_pick text;
  i int;
  c record;
begin
  perform party._require_host(r, m);
  perform party._require_lobby(r);
  if jsonb_array_length(party._blockers(p_room_id)) > 0 then
    perform party._err('not_ready_to_start');
  end if;

  if r.game = 'energy' then
    v_waves := r.duration_sec / 15;
    for i in 1 .. v_waves loop
      v_cand := case when v_prev is null then array['A', 'B', 'C'] else array_remove(array['A', 'B', 'C'], v_prev) end;
      v_pick := v_cand[1 + floor(random() * array_length(v_cand, 1))::int];
      v_points := v_points || v_pick;
      v_prev := v_pick;
    end loop;
  end if;

  insert into party.rounds (room_id, seq, game, mode, team_count, duration_sec, status, starts_at, ends_at,
                            wave_sec, wave_count, wave_points, question_count)
  values (p_room_id, r.round_seq + 1, r.game, r.mode,
          case when r.mode = 'team' then r.team_count end,
          case when r.game <> 'decode' then r.duration_sec end,
          'countdown', v_starts,
          case when r.game <> 'decode' then v_starts + make_interval(secs => r.duration_sec) end,
          case when r.game = 'energy' then 15 end,
          case when r.game = 'energy' then v_waves end,
          case when r.game = 'energy' then v_points end,
          case when r.game = 'decode' then 3 end)
  returning id into v_round;

  insert into party.round_players (round_id, member_id, nickname, join_seq, team_index, badge_number)
  select v_round, x.id, x.nickname, x.join_seq,
         case when r.mode = 'team' then x.team_index end,
         case when r.game = 'badge' then x.badge_number end
    from party.members x where x.room_id = p_room_id and x.in_roster;

  if r.mode = 'team' then
    insert into party.round_teams (round_id, team_index, name, color, symbol)
    select v_round, t, party._team_name(t), party._team_color(t), party._team_symbol(t)
      from generate_series(0, r.team_count - 1) t;
  end if;

  if r.game = 'decode' then
    i := 0;
    for c in select id from party.decode_cards where active order by random() limit 3 loop
      insert into party.round_questions (round_id, idx, card_id) values (v_round, i, c.id);
      i := i + 1;
    end loop;
    if i < 3 then
      perform party._err('not_enough_cards');
    end if;
    update party.round_questions
       set opens_at = v_starts, deadline_at = v_starts + interval '45 seconds'
     where round_id = v_round and idx = 0;
    perform party._assign_submitters(v_round, 0);
  end if;

  update party.rooms
     set status = 'countdown', current_round_id = v_round, round_seq = r.round_seq + 1
   where id = p_room_id;
  update party.members set ready = false where room_id = p_room_id;
  perform party._bump(p_room_id, 'round_started', jsonb_build_object('round_id', v_round, 'starts_at', v_starts));
  return jsonb_build_object('round_id', v_round, 'starts_at', v_starts);
end $$;

-- 房主結束本局：作廢、不產生正式排名，返回大廳
create or replace function public.abort_round(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  m party.members := party._require_member(p_room_id);
  r party.rooms := party._lock_room(p_room_id);
begin
  perform party._require_host(r, m);
  if r.status not in ('countdown', 'playing') then
    perform party._err('no_active_round');
  end if;
  update party.rounds set status = 'aborted', finished_at = party._now() where id = r.current_round_id;
  update party.rooms set status = 'lobby', current_round_id = null where id = p_room_id;
  perform party._bump(p_room_id, 'round_aborted', jsonb_build_object('round_id', r.current_round_id));
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.return_to_lobby(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  m party.members := party._require_member(p_room_id);
  r party.rooms := party._lock_room(p_room_id);
begin
  perform party._require_host(r, m);
  if r.status <> 'results' then
    perform party._err('not_in_results');
  end if;
  update party.rooms set status = 'lobby' where id = p_room_id;
  perform party._bump(p_room_id, 'lobby', '{}'::jsonb);
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------------
-- 遊戲操作：同回合同操作者的 actionId 唯一；重送回傳原判定；計分與比分在同一交易
create or replace function public.submit_action(
  p_room_id uuid, p_round_id uuid, p_action_id uuid, p_kind text, p_payload jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  m party.members := party._require_member(p_room_id);
  r party.rooms;
  rd party.rounds;
  me party.round_players;
  tg party.round_players;
  v_now timestamptz;
  v_res jsonb;
  v_existing jsonb;
  v_unit text;
  v_wave int;
  v_point text;
  v_badge int;
  q party.round_questions;
  v_answer jsonb;
  v_correct boolean;
  v_by text;
begin
  perform party._lock_room(p_room_id);

  select a.result into v_existing from party.actions a
   where a.round_id = p_round_id and a.member_id = m.id and a.action_id = p_action_id;
  if found then
    return v_existing || jsonb_build_object('duplicate', true);
  end if;

  perform party._apply_advance(p_room_id);
  select * into r from party.rooms where id = p_room_id;
  select * into rd from party.rounds where id = p_round_id and room_id = p_room_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'round_over');
  end if;
  v_now := party._now();

  if rd.status = 'countdown' then
    v_res := jsonb_build_object('ok', false, 'reason', 'countdown');
  elsif rd.status <> 'playing' or r.current_round_id is distinct from rd.id then
    v_res := jsonb_build_object('ok', false, 'reason', 'round_over');
  else
    select * into me from party.round_players where round_id = rd.id and member_id = m.id;
    if not found then
      v_res := jsonb_build_object('ok', false, 'reason', 'not_in_round');
    elsif (select count(*) from party.actions a
            where a.round_id = rd.id and a.member_id = m.id and a.created_at > v_now - interval '1 second') >= 8 then
      v_res := jsonb_build_object('ok', false, 'reason', 'rate_limited');
    elsif p_kind = 'tag' and rd.game = 'badge' then
      ---------------------------------------------------------------- 光標對戰
      v_badge := (p_payload ->> 'badge')::int;
      select * into tg from party.round_players where round_id = rd.id and badge_number = v_badge;
      if not found then
        v_res := jsonb_build_object('ok', false, 'reason', 'unknown_badge');
      elsif tg.member_id = me.member_id then
        v_res := jsonb_build_object('ok', false, 'reason', 'self');
      elsif rd.mode = 'team' and tg.team_index = me.team_index then
        v_res := jsonb_build_object('ok', false, 'reason', 'teammate', 'target_name', tg.nickname);
      elsif me.cooldown_until is not null and me.cooldown_until > v_now then
        v_res := jsonb_build_object('ok', false, 'reason', 'cooldown', 'cooldown_until', me.cooldown_until);
      elsif tg.protected_until is not null and tg.protected_until > v_now then
        v_res := jsonb_build_object('ok', false, 'reason', 'protected', 'target_name', tg.nickname,
                                    'protected_until', tg.protected_until);
      else
        update party.round_players
           set score = score + 1, tags_made = tags_made + 1, cooldown_until = v_now + interval '1 second'
         where round_id = rd.id and member_id = me.member_id;
        update party.round_players
           set times_tagged = times_tagged + 1, protected_until = v_now + interval '3 seconds'
         where round_id = rd.id and member_id = tg.member_id;
        if rd.mode = 'team' then
          update party.round_teams set score = score + 1 where round_id = rd.id and team_index = me.team_index;
        end if;
        insert into party.score_events (round_id, member_id, target_member_id, team_index, kind, points)
        values (rd.id, me.member_id, tg.member_id, me.team_index, 'tag', 1);
        v_res := jsonb_build_object('ok', true, 'points', 1, 'target_name', tg.nickname,
                                    'target_member_id', tg.member_id,
                                    'protected_until', v_now + interval '3 seconds',
                                    'cooldown_until', v_now + interval '1 second');
        perform party._bump(p_room_id, 'tag', jsonb_build_object(
          'round_id', rd.id, 'by', me.member_id, 'by_name', me.nickname, 'target', tg.member_id,
          'target_name', tg.nickname, 'team_index', me.team_index,
          'protected_until', v_now + interval '3 seconds'));
      end if;
    elsif p_kind = 'capture' and rd.game = 'energy' then
      ---------------------------------------------------------------- 能量據點
      v_wave := floor(extract(epoch from (v_now - rd.starts_at)) / rd.wave_sec)::int;
      v_point := p_payload ->> 'point';
      if v_wave >= rd.wave_count then
        v_res := jsonb_build_object('ok', false, 'reason', 'round_over');
      elsif (p_payload ->> 'wave')::int is distinct from v_wave then
        v_res := jsonb_build_object('ok', false, 'reason', 'wave_over');
      elsif v_point is distinct from rd.wave_points[v_wave + 1] then
        v_res := jsonb_build_object('ok', false, 'reason', 'wrong_point');
      else
        v_unit := case when rd.mode = 'solo' then 'm:' || me.member_id else 't:' || me.team_index end;
        insert into party.energy_captures (round_id, wave, unit_key, member_id, team_index, point)
        values (rd.id, v_wave, v_unit, me.member_id, me.team_index, v_point)
        on conflict (round_id, wave, unit_key) do nothing;
        if not found then
          select p.nickname into v_by from party.energy_captures c
            join party.round_players p on p.round_id = c.round_id and p.member_id = c.member_id
           where c.round_id = rd.id and c.wave = v_wave and c.unit_key = v_unit;
          v_res := jsonb_build_object('ok', false, 'reason', 'already_captured', 'by_name', v_by);
        else
          update party.round_players set score = score + 1 where round_id = rd.id and member_id = me.member_id;
          if rd.mode = 'team' then
            update party.round_teams set score = score + 1 where round_id = rd.id and team_index = me.team_index;
          end if;
          insert into party.score_events (round_id, member_id, team_index, kind, points, wave)
          values (rd.id, me.member_id, me.team_index, 'capture', 1, v_wave);
          v_res := jsonb_build_object('ok', true, 'points', 1, 'wave', v_wave, 'point', v_point);
          perform party._bump(p_room_id, 'capture', jsonb_build_object(
            'round_id', rd.id, 'member_id', me.member_id, 'name', me.nickname, 'unit_key', v_unit,
            'team_index', me.team_index, 'wave', v_wave, 'point', v_point));
        end if;
      end if;
    elsif p_kind = 'decode_answer' and rd.game = 'decode' then
      ---------------------------------------------------------------- 360° 訊號解碼
      select * into q from party.round_questions
       where round_id = rd.id and opens_at is not null order by idx desc limit 1;
      v_answer := p_payload -> 'answer';
      v_unit := case when rd.mode = 'solo' then 'm:' || me.member_id else 't:' || me.team_index end;
      if (p_payload ->> 'q')::int is distinct from q.idx or q.revealed_at is not null or v_now >= q.deadline_at then
        v_res := jsonb_build_object('ok', false, 'reason', 'question_over');
      elsif v_now < q.opens_at then
        v_res := jsonb_build_object('ok', false, 'reason', 'countdown');
      elsif jsonb_typeof(v_answer) is distinct from 'array' or jsonb_array_length(v_answer) <> 3
            or exists (select 1 from jsonb_array_elements(v_answer) e
                        where jsonb_typeof(e) <> 'string' or (e #>> '{}') not in
                          ('circle', 'triangle', 'square', 'pentagon', 'hexagon', 'star', 'diamond', 'cross')) then
        v_res := jsonb_build_object('ok', false, 'reason', 'invalid_answer');
      elsif rd.mode = 'team' and not exists (
              select 1 from party.decode_submitters s
               where s.round_id = rd.id and s.idx = q.idx and s.team_index = me.team_index
                 and s.member_id = me.member_id) then
        v_res := jsonb_build_object('ok', false, 'reason', 'not_submitter');
      else
        select (c.answer = v_answer) into v_correct from party.decode_cards c where c.id = q.card_id;
        insert into party.decode_submissions (round_id, idx, unit_key, member_id, team_index, answer, correct)
        values (rd.id, q.idx, v_unit, me.member_id, me.team_index, v_answer, v_correct)
        on conflict (round_id, idx, unit_key) do nothing;
        if not found then
          v_res := jsonb_build_object('ok', false, 'reason', 'already_submitted');
        else
          -- 正確與否在揭曉時才公開
          v_res := jsonb_build_object('ok', true, 'submitted', true, 'q', q.idx);
          perform party._bump(p_room_id, 'decode_submitted',
            jsonb_build_object('round_id', rd.id, 'idx', q.idx, 'unit_key', v_unit));
          if party._all_submitted(rd.id, q.idx) then
            perform party._reveal_question(rd.id, q.idx, v_now);
          end if;
        end if;
      end if;
    else
      v_res := jsonb_build_object('ok', false, 'reason', 'invalid_action');
    end if;
  end if;

  v_res := v_res || jsonb_build_object('server_now', v_now);
  insert into party.actions (round_id, member_id, action_id, kind, payload, result)
  values (rd.id, m.id, p_action_id, coalesce(p_kind, ''), coalesce(p_payload, '{}'::jsonb), v_res);
  return v_res;
end $$;

-- ---------------------------------------------------------------------------
-- 續玩碼：從 LINE 內建瀏覽器改到 Safari／Chrome 時轉移席位；一次有效、5 分鐘到期
create or replace function public.create_resume_code(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  m party.members := party._require_member(p_room_id);
  v_code text;
  v_exp timestamptz := party._now() + interval '5 minutes';
begin
  delete from party.resume_codes where member_id = m.id;
  loop
    v_code := party._random_code(8);
    exit when not exists (select 1 from party.resume_codes where code = v_code);
  end loop;
  insert into party.resume_codes (code, member_id, expires_at) values (v_code, m.id, v_exp);
  return jsonb_build_object('code', v_code, 'expires_at', v_exp);
end $$;

create or replace function public.redeem_resume_code(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := party._uid();
  v_ip text := party._client_ip();
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  rc party.resume_codes;
  m party.members;
  r party.rooms;
begin
  if (select count(*) from party.attempts
       where kind = 'resume' and not ok and user_id = v_uid and at > party._now() - interval '10 minutes') >= 10
     or (v_ip is not null and (select count(*) from party.attempts
       where kind = 'resume' and not ok and ip = v_ip and at > party._now() - interval '10 minutes') >= 40) then
    return jsonb_build_object('error', 'too_many_attempts');
  end if;

  select * into rc from party.resume_codes where code = v_code for update;
  if not found then
    insert into party.attempts (kind, user_id, ip, ok) values ('resume', v_uid, v_ip, false);
    return jsonb_build_object('error', 'resume_invalid');
  end if;
  if rc.used_at is not null then
    return jsonb_build_object('error', 'resume_used');
  end if;
  if rc.expires_at < party._now() then
    return jsonb_build_object('error', 'resume_expired');
  end if;

  select * into m from party.members where id = rc.member_id;
  r := party._lock_room(m.room_id);
  if r.status = 'closed' then
    return jsonb_build_object('error', 'room_closed');
  end if;
  if m.user_id <> v_uid and exists (select 1 from party.members where room_id = m.room_id and user_id = v_uid) then
    return jsonb_build_object('error', 'already_member');
  end if;

  update party.members set user_id = v_uid, last_seen_at = party._now() where id = m.id;
  update party.resume_codes set used_at = party._now() where code = v_code;
  delete from party.resume_codes where member_id = m.id and code <> v_code;
  insert into party.attempts (kind, user_id, ip, ok) values ('resume', v_uid, v_ip, true);
  perform party._bump(m.room_id, 'seat_transferred', jsonb_build_object('member_id', m.id));
  return jsonb_build_object('room_id', r.id, 'room_code', r.code, 'member_id', m.id);
end $$;

-- 只給 service_role（排程清理用）
create or replace function public.cleanup_idle_rooms()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  return jsonb_build_object('deleted', party._cleanup_idle_rooms(200));
end $$;

-- ---------------------------------------------------------------------------
-- 權限：內部函式不開放；對外 RPC 只給已登入（含匿名）會話
revoke execute on all functions in schema party from public, anon, authenticated;
grant execute on function party.can_receive_topic(text) to authenticated;

do $$
declare
  f text;
begin
  foreach f in array array[
    'create_room(text)', 'join_room(text, text)', 'find_my_room(text)', 'my_rooms()',
    'leave_room(uuid)', 'kick_member(uuid, uuid)', 'get_snapshot(uuid)', 'heartbeat(uuid)', 'tick(uuid)',
    'update_settings(uuid, jsonb)', 'set_roster(uuid, uuid, boolean)', 'set_team(uuid, uuid, integer)',
    'balance_teams(uuid)', 'assign_badge(uuid, uuid, integer)', 'set_ready(uuid, boolean)',
    'report_check(uuid, text, text)', 'start_round(uuid)', 'abort_round(uuid)', 'return_to_lobby(uuid)',
    'submit_action(uuid, uuid, uuid, text, jsonb)', 'create_resume_code(uuid)', 'redeem_resume_code(text)']
  loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

revoke execute on function public.cleanup_idle_rooms() from public, anon, authenticated;
grant execute on function public.cleanup_idle_rooms() to service_role;

-- Realtime：私人頻道只允許房間成員訂閱；沒有 insert policy，用戶端無法自行廣播
drop policy if exists party_room_broadcast_read on realtime.messages;
create policy party_room_broadcast_read on realtime.messages
  for select to authenticated
  using (realtime.messages.extension = 'broadcast' and party.can_receive_topic((select realtime.topic())));
