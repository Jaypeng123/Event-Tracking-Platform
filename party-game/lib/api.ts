'use client';

import { ApiError } from './errors';
import { ensureSession, getSupabase } from './supabase';
import type { ActionResult, Snapshot } from './types';

function toCode(message: string | undefined): string {
  if (!message) return 'unknown';
  if (/^[a-z_]+$/.test(message)) return message;
  if (/fetch|network|Load failed|timeout|ECONN/i.test(message)) return 'network';
  return message;
}

export async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  await ensureSession();
  let res;
  try {
    res = await getSupabase().rpc(fn, args);
  } catch (e) {
    throw new ApiError(toCode((e as Error)?.message) || 'network');
  }
  const { data, error } = res;
  if (error) throw new ApiError(toCode(error.message));
  if (data && typeof data === 'object' && !Array.isArray(data) && 'error' in (data as object)) {
    throw new ApiError(String((data as { error: string }).error));
  }
  return data as T;
}

type JoinResult = { room_id: string; room_code: string; member_id: string; rejoined?: boolean };

export const api = {
  createRoom: (nickname: string) => call<JoinResult>('create_room', { p_nickname: nickname }),
  joinRoom: (code: string, nickname: string) => call<JoinResult>('join_room', { p_code: code, p_nickname: nickname }),
  findMyRoom: (code: string) => call<(JoinResult & { status: string }) | null>('find_my_room', { p_code: code }),
  myRooms: () =>
    call<{ room_id: string; room_code: string; status: string; nickname: string; is_host: boolean }[]>('my_rooms'),
  leave: (roomId: string) => call('leave_room', { p_room_id: roomId }),
  kick: (roomId: string, memberId: string) => call('kick_member', { p_room_id: roomId, p_member_id: memberId }),
  snapshot: (roomId: string) => call<Snapshot>('get_snapshot', { p_room_id: roomId }),
  heartbeat: (roomId: string) => call<{ v: number; server_now: string; status: string }>('heartbeat', { p_room_id: roomId }),
  tick: (roomId: string) => call<{ v: number; server_now: string; status: string }>('tick', { p_room_id: roomId }),
  updateSettings: (roomId: string, settings: Record<string, unknown>) =>
    call('update_settings', { p_room_id: roomId, p_settings: settings }),
  setRoster: (roomId: string, memberId: string, inRoster: boolean) =>
    call('set_roster', { p_room_id: roomId, p_member_id: memberId, p_in: inRoster }),
  setTeam: (roomId: string, memberId: string, team: number) =>
    call('set_team', { p_room_id: roomId, p_member_id: memberId, p_team_index: team }),
  balanceTeams: (roomId: string) => call('balance_teams', { p_room_id: roomId }),
  assignBadge: (roomId: string, memberId: string, badge: number | null) =>
    call('assign_badge', { p_room_id: roomId, p_member_id: memberId, p_badge: badge }),
  setReady: (roomId: string, ready: boolean) => call('set_ready', { p_room_id: roomId, p_ready: ready }),
  reportCheck: (roomId: string, kind: string, value?: string) =>
    call('report_check', { p_room_id: roomId, p_kind: kind, p_value: value ?? null }),
  startRound: (roomId: string) => call<{ round_id: string; starts_at: string }>('start_round', { p_room_id: roomId }),
  abortRound: (roomId: string) => call('abort_round', { p_room_id: roomId }),
  returnToLobby: (roomId: string) => call('return_to_lobby', { p_room_id: roomId }),
  createResumeCode: (roomId: string) =>
    call<{ code: string; expires_at: string }>('create_resume_code', { p_room_id: roomId }),
  redeemResumeCode: (code: string) => call<JoinResult>('redeem_resume_code', { p_code: code }),
  submitAction: (roomId: string, roundId: string, actionId: string, kind: string, payload: unknown) =>
    call<ActionResult>('submit_action', {
      p_room_id: roomId,
      p_round_id: roundId,
      p_action_id: actionId,
      p_kind: kind,
      p_payload: payload,
    }),
};

export function newActionId(): string {
  const c: Crypto = globalThis.crypto;
  if (typeof c.randomUUID === 'function') return c.randomUUID();
  // 舊版 Safari 後備
  const b = new Uint8Array(16);
  c.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
