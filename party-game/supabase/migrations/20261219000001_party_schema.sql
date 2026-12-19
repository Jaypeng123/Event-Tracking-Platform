-- 手機連線派對遊戲：資料表
-- 所有資料表放在不對外公開的 party schema，前端只能透過 public schema 的 RPC 存取。

create schema if not exists party;
revoke all on schema party from public;
revoke all on schema party from anon;
-- authenticated 只需要 schema usage 來執行 Realtime 授權輔助函式；資料表沒有任何授權。
grant usage on schema party to authenticated;

-- ---------------------------------------------------------------------------
-- 時鐘：正式環境為 now()。測試可由資料庫管理者寫入 offset 快轉時間，一般使用者無寫入權限。
create table party.clock_offset (
  id int primary key default 1 check (id = 1),
  offset_ms bigint not null default 0
);

create or replace function party._now()
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select now() + make_interval(secs => coalesce((select c.offset_ms from party.clock_offset c where c.id = 1), 0) / 1000.0)
$$;

-- ---------------------------------------------------------------------------
create table party.rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null check (code ~ '^[0-9]{6}$'),
  status text not null default 'lobby'
    check (status in ('lobby', 'countdown', 'playing', 'results', 'closed')),
  host_member_id uuid,
  version bigint not null default 1,
  game text not null default 'badge' check (game in ('badge', 'energy', 'decode')),
  mode text not null default 'solo' check (mode in ('solo', 'team')),
  team_count int not null default 2 check (team_count between 2 and 3),
  duration_sec int not null default 90 check (duration_sec in (60, 90, 120)),
  planned_players int not null default 2 check (planned_players between 2 and 15),
  planned_auto boolean not null default true,
  card_checks jsonb not null default '{}'::jsonb,
  current_round_id uuid,
  last_round_id uuid,
  round_seq int not null default 0,
  created_by uuid not null,
  created_at timestamptz not null default party._now(),
  last_activity_at timestamptz not null default party._now()
);
create unique index rooms_code_open_idx on party.rooms (code) where status <> 'closed';
create index rooms_activity_idx on party.rooms (last_activity_at);

create table party.members (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references party.rooms (id) on delete cascade,
  user_id uuid not null,
  nickname text not null check (char_length(nickname) between 1 and 16),
  nickname_key text not null,
  join_seq bigint generated always as identity,
  joined_at timestamptz not null default party._now(),
  last_seen_at timestamptz not null default party._now(),
  ready boolean not null default false,
  camera_ok boolean not null default false,
  badge_scan_ok boolean not null default false,
  in_roster boolean not null default false,
  team_index int check (team_index between 0 and 2),
  badge_number int check (badge_number between 1 and 15),
  unique (room_id, user_id),
  unique (room_id, nickname_key),
  unique (room_id, badge_number)
);
create index members_user_idx on party.members (user_id);

alter table party.rooms
  add constraint rooms_host_fk foreign key (host_member_id)
  references party.members (id) on delete set null deferrable initially deferred;

create table party.resume_codes (
  code text primary key,
  member_id uuid not null references party.members (id) on delete cascade,
  created_at timestamptz not null default party._now(),
  expires_at timestamptz not null,
  used_at timestamptz
);
create index resume_codes_member_idx on party.resume_codes (member_id);

-- 房號嘗試、續玩碼與建立房間的頻率限制紀錄
create table party.attempts (
  id bigint generated always as identity primary key,
  kind text not null,
  user_id uuid,
  ip text,
  ok boolean not null,
  at timestamptz not null default party._now()
);
create index attempts_user_idx on party.attempts (kind, user_id, at);
create index attempts_ip_idx on party.attempts (kind, ip, at);

-- ---------------------------------------------------------------------------
create table party.rounds (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references party.rooms (id) on delete cascade,
  seq int not null,
  game text not null check (game in ('badge', 'energy', 'decode')),
  mode text not null check (mode in ('solo', 'team')),
  team_count int,
  duration_sec int,
  status text not null check (status in ('countdown', 'playing', 'finished', 'aborted')),
  starts_at timestamptz not null,
  ends_at timestamptz,
  wave_sec int,
  wave_count int,
  wave_points text[],
  question_count int,
  results jsonb,
  created_at timestamptz not null default party._now(),
  finished_at timestamptz,
  unique (room_id, seq)
);

alter table party.rooms
  add constraint rooms_current_round_fk foreign key (current_round_id)
  references party.rounds (id) on delete set null deferrable initially deferred,
  add constraint rooms_last_round_fk foreign key (last_round_id)
  references party.rounds (id) on delete set null deferrable initially deferred;

-- 開局快照：出賽名單、隊伍、徽章（成員之後離開也保留）
create table party.round_players (
  round_id uuid not null references party.rounds (id) on delete cascade,
  member_id uuid not null,
  nickname text not null,
  join_seq bigint not null,
  team_index int,
  badge_number int,
  score int not null default 0,
  tags_made int not null default 0,
  times_tagged int not null default 0,
  protected_until timestamptz,
  cooldown_until timestamptz,
  primary key (round_id, member_id)
);
create unique index round_players_badge_idx on party.round_players (round_id, badge_number)
  where badge_number is not null;

create table party.round_teams (
  round_id uuid not null references party.rounds (id) on delete cascade,
  team_index int not null,
  name text not null,
  color text not null,
  symbol text not null,
  score int not null default 0,
  primary key (round_id, team_index)
);

-- 操作事件：actionId 在同回合同操作者唯一，重送回傳原判定
create table party.actions (
  id bigint generated always as identity primary key,
  round_id uuid not null references party.rounds (id) on delete cascade,
  member_id uuid not null,
  action_id uuid not null,
  kind text not null,
  payload jsonb not null default '{}'::jsonb,
  result jsonb not null,
  created_at timestamptz not null default party._now(),
  unique (round_id, member_id, action_id)
);
create index actions_rate_idx on party.actions (round_id, member_id, created_at);

create table party.score_events (
  id bigint generated always as identity primary key,
  round_id uuid not null references party.rounds (id) on delete cascade,
  member_id uuid,
  target_member_id uuid,
  team_index int,
  kind text not null,
  points int not null,
  wave int,
  question int,
  at timestamptz not null default party._now()
);
create index score_events_round_idx on party.score_events (round_id, at);

create table party.energy_captures (
  round_id uuid not null references party.rounds (id) on delete cascade,
  wave int not null,
  unit_key text not null,
  member_id uuid not null,
  team_index int,
  point text not null,
  at timestamptz not null default party._now(),
  primary key (round_id, wave, unit_key)
);

-- 題庫：正解與線索只能經由 RPC 依權限讀取
create table party.decode_cards (
  id text primary key,
  title text not null,
  scene jsonb not null,
  clues jsonb not null,
  answer jsonb not null,
  active boolean not null default true
);

create table party.round_questions (
  round_id uuid not null references party.rounds (id) on delete cascade,
  idx int not null,
  card_id text not null references party.decode_cards (id),
  opens_at timestamptz,
  deadline_at timestamptz,
  revealed_at timestamptz,
  next_at timestamptz,
  primary key (round_id, idx)
);

create table party.decode_submitters (
  round_id uuid not null references party.rounds (id) on delete cascade,
  idx int not null,
  team_index int not null,
  member_id uuid not null,
  assigned_at timestamptz not null default party._now(),
  primary key (round_id, idx, team_index)
);

create table party.decode_submissions (
  round_id uuid not null references party.rounds (id) on delete cascade,
  idx int not null,
  unit_key text not null,
  member_id uuid not null,
  team_index int,
  answer jsonb not null,
  correct boolean not null,
  at timestamptz not null default party._now(),
  primary key (round_id, idx, unit_key)
);

-- ---------------------------------------------------------------------------
-- 縱深防禦：開啟 RLS 且不建立任何 policy，並撤銷所有資料表權限。
do $$
declare
  t record;
begin
  for t in select tablename from pg_tables where schemaname = 'party' loop
    execute format('alter table party.%I enable row level security', t.tablename);
    execute format('revoke all on party.%I from public, anon, authenticated', t.tablename);
  end loop;
end $$;
