export type Game = 'badge' | 'energy' | 'decode';
export type Mode = 'solo' | 'team';
export type RoomStatus = 'lobby' | 'countdown' | 'playing' | 'results' | 'closed';
export type SymbolKey = 'circle' | 'triangle' | 'square' | 'pentagon' | 'hexagon' | 'star' | 'diamond' | 'cross';

export interface Member {
  id: string;
  nickname: string;
  join_seq: number;
  online: boolean;
  ready: boolean;
  camera_ok: boolean;
  badge_scan_ok: boolean;
  in_roster: boolean;
  team_index: number | null;
  badge_number: number | null;
  is_host: boolean;
  is_me: boolean;
}

export interface Blocker {
  code: string;
  text: string;
  names: string[];
}

export interface RoundPlayer {
  member_id: string;
  nickname: string;
  team_index: number | null;
  badge_number: number | null;
  score: number;
  tags_made: number;
  times_tagged: number;
  protected_until: string | null;
  cooldown_until: string | null;
  join_seq: number;
}

export interface RoundTeam {
  team_index: number;
  name: string;
  color: string;
  symbol: string;
  score: number;
}

export interface EnergyView {
  wave_sec: number;
  wave_count: number;
  current_wave: number;
  wave_starts_at: string;
  wave_ends_at: string;
  target: 'A' | 'B' | 'C' | null;
  captures: { unit_key: string; member_id: string; name: string; team_index: number | null; point: string }[];
  my_unit_captured: boolean;
}

export interface SceneItem {
  shape: SymbolKey;
  color: string;
  surface: 'north' | 'east' | 'south' | 'west' | 'ceiling' | 'floor';
  x: number;
  y: number;
  frame?: string;
  label?: string;
}
export interface SceneProp {
  type: 'door' | 'window';
  surface: SceneItem['surface'];
  x: number;
  y?: number;
}
export interface Scene {
  items: SceneItem[];
  props: SceneProp[];
}

export interface DecodeSubmission {
  unit_key: string;
  member_id: string;
  name: string;
  team_index: number | null;
  answer: SymbolKey[];
  correct: boolean;
}

export interface DecodeView {
  question_count: number;
  idx: number;
  opens_at: string;
  deadline_at: string;
  revealed_at: string | null;
  next_at: string | null;
  title: string | null;
  scene: Scene | null;
  submitted_units: string[];
  submitters: { team_index: number; member_id: string }[];
  my_submitter_member_id: string | null;
  am_submitter: boolean;
  my_submission: { answer: SymbolKey[]; member_id: string } | null;
  my_clues: { index: number; text: string }[];
  reveal: { answer: SymbolKey[]; submissions: DecodeSubmission[] } | null;
}

export interface RoundView {
  id: string;
  seq: number;
  game: Game;
  mode: Mode;
  team_count: number | null;
  duration_sec: number | null;
  status: 'countdown' | 'playing' | 'finished' | 'aborted';
  starts_at: string;
  ends_at: string | null;
  players: RoundPlayer[];
  teams: RoundTeam[];
  i_am_player: boolean;
  my_team_index: number | null;
  my_unit_key: string | null;
  energy?: EnergyView;
  decode?: DecodeView;
}

export interface ResultMember {
  member_id: string;
  name: string;
  score: number;
  tags_made: number;
  times_tagged: number;
}
export interface ResultUnit {
  key: string;
  name: string;
  score: number;
  rank: number;
  member_id?: string;
  team_index?: number;
  color?: string;
  symbol?: string;
  tags_made?: number;
  times_tagged?: number;
  members?: ResultMember[];
}
export interface Results {
  round_id: string;
  seq: number;
  game: Game;
  mode: Mode;
  units: ResultUnit[];
  waves?: { wave: number; point: string; captures: { unit_key: string; member_id: string; name: string; team_index: number | null }[] }[];
  questions?: { idx: number; title: string; answer: SymbolKey[]; submissions: DecodeSubmission[] }[];
}

export interface Snapshot {
  server_now: string;
  version: number;
  room: {
    id: string;
    code: string;
    status: RoomStatus;
    host_member_id: string | null;
    game: Game;
    mode: Mode;
    team_count: number;
    duration_sec: number;
    planned_players: number;
    planned_auto: boolean;
    card_checks: Record<string, string>;
    round_seq: number;
  };
  me: { member_id: string; nickname: string; is_host: boolean; in_roster: boolean; ready: boolean };
  members: Member[];
  blockers: Blocker[];
  warnings: { code: string; text: string }[];
  round: RoundView | null;
  results: Results | null;
}

export interface RoomEvent {
  v: number;
  kind: string;
  data: Record<string, unknown>;
  at?: string;
}

export interface ActionResult {
  ok: boolean;
  reason?: string;
  duplicate?: boolean;
  server_now?: string;
  [key: string]: unknown;
}
