import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import pg from 'pg';

export const SUPABASE_URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';
// 本機 supabase start 的公開示範金鑰（非機密）
export const ANON_KEY =
  process.env.SUPABASE_ANON_KEY ??
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
const DB_URL = process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

export const db = new pg.Pool({ connectionString: DB_URL, max: 3 });

export type Player = { c: SupabaseClient; uid: string; name: string; memberId?: string };

export async function newPlayer(name: string): Promise<Player> {
  const c = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await c.auth.signInAnonymously();
  if (error) throw error;
  return { c, uid: data.user!.id, name };
}

export async function rpc<T = any>(p: Player, fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await p.c.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export async function rpcError(p: Player, fn: string, args: Record<string, unknown> = {}): Promise<string> {
  const { data, error } = await p.c.rpc(fn, args);
  if (error) return error.message;
  if (data && typeof data === 'object' && 'error' in data) return String((data as any).error);
  throw new Error(`expected ${fn} to fail but got ${JSON.stringify(data)}`);
}

let offsetMs = 0;
export async function resetClock() {
  offsetMs = 0;
  await db.query('insert into party.clock_offset (id, offset_ms) values (1, 0) on conflict (id) do update set offset_ms = 0');
}
export async function advance(ms: number) {
  offsetMs += ms;
  await db.query('insert into party.clock_offset (id, offset_ms) values (1, $1) on conflict (id) do update set offset_ms = $1', [offsetMs]);
}

export type Room = { id: string; code: string; host: Player; players: Player[] };

export async function createRoom(hostName = '房主'): Promise<Room> {
  const host = await newPlayer(hostName);
  const res = await rpc(host, 'create_room', { p_nickname: hostName });
  host.memberId = res.member_id;
  return { id: res.room_id, code: res.room_code, host, players: [host] };
}

export async function joinRoom(room: Room, name: string): Promise<Player> {
  const p = await newPlayer(name);
  const res = await rpc(p, 'join_room', { p_code: room.code, p_nickname: name });
  if (res.error) throw new Error(res.error);
  p.memberId = res.member_id;
  room.players.push(p);
  return p;
}

export async function roomWith(n: number): Promise<Room> {
  const room = await createRoom('房主');
  for (let i = 2; i <= n; i++) await joinRoom(room, `玩家${i}`);
  return room;
}

export const snap = (p: Player, room: Room) => rpc(p, 'get_snapshot', { p_room_id: room.id });

export async function heartbeatAll(room: Room, who: Player[] = room.players) {
  await Promise.all(who.map((p) => rpc(p, 'heartbeat', { p_room_id: room.id })));
}

export async function readyAll(room: Room) {
  const s = await snap(room.host, room);
  const rosterIds = new Set(s.members.filter((m: any) => m.in_roster).map((m: any) => m.id));
  await Promise.all(
    room.players.filter((p) => rosterIds.has(p.memberId)).map((p) => rpc(p, 'set_ready', { p_room_id: room.id, p_ready: true })),
  );
}

export async function scanAllBadges(room: Room) {
  const s = await snap(room.host, room);
  const roster = s.members.filter((m: any) => m.in_roster);
  await Promise.all(
    room.players
      .filter((p) => roster.some((m: any) => m.id === p.memberId))
      .map((p) => {
        const m = roster.find((x: any) => x.id === p.memberId);
        return rpc(p, 'report_check', { p_room_id: room.id, p_kind: 'badge_scan', p_value: String(m.badge_number ?? 1) });
      }),
  );
}

export const settings = (room: Room, s: Record<string, unknown>) =>
  rpc(room.host, 'update_settings', { p_room_id: room.id, p_settings: s });

export async function startRound(room: Room) {
  const res = await rpc(room.host, 'start_round', { p_room_id: room.id });
  return res.round_id as string;
}

export const action = (p: Player, room: Room, roundId: string, kind: string, payload: unknown, actionId = crypto.randomUUID()) =>
  rpc(p, 'submit_action', { p_room_id: room.id, p_round_id: roundId, p_action_id: actionId, p_kind: kind, p_payload: payload });
