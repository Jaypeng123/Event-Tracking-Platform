import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { RealtimeChannel } from '@supabase/supabase-js';
import {
  action, advance, db, newPlayer, readyAll, resetClock, roomWith, rpc, scanAllBadges, settings, snap, startRound,
  type Player,
} from './helpers';

beforeEach(resetClock);
afterAll(() => db.end());

function subscribe(p: Player, roomId: string) {
  const events: any[] = [];
  let status = '';
  const ch: RealtimeChannel = p.c.channel(`room:${roomId}`, { config: { private: true } });
  ch.on('broadcast', { event: 'state' }, (m) => events.push({ ...m.payload, recvAt: Date.now() }));
  const ready = new Promise<string>((resolve) => {
    ch.subscribe((s, err) => {
      status = s;
      if (s === 'SUBSCRIBED' || s === 'CHANNEL_ERROR' || s === 'TIMED_OUT') resolve(err ? `${s}:${err.message}` : s);
    });
  });
  return { ch, events, ready, get status() { return status; } };
}

const waitFor = async (fn: () => boolean, ms = 5000) => {
  const t = Date.now();
  while (!fn()) {
    if (Date.now() - t > ms) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 20));
  }
};

describe('Realtime 私人頻道', () => {
  it('成員收到已確認的狀態廣播（含版本號）；非成員無法訂閱', async () => {
    const room = await roomWith(2);
    const [a, b] = room.players;
    await b.c.realtime.setAuth();
    const sub = subscribe(b, room.id);
    expect(await sub.ready).toBe('SUBSCRIBED');

    const outsider = await newPlayer('外人');
    await outsider.c.realtime.setAuth();
    const bad = subscribe(outsider, room.id);
    const badStatus = await bad.ready;
    // 非成員：訂閱失敗，或即使連上也收不到任何訊息
    await settings(room, { game: 'badge' });
    await scanAllBadges(room);
    await readyAll(room);
    const roundId = await startRound(room);
    await advance(3_000);
    const s = await snap(a, room);
    const bb = s.round.players.find((p: any) => p.member_id === b.memberId).badge_number;
    const sent = Date.now();
    const res = await action(a, room, roundId, 'tag', { badge: bb });
    expect(res.ok).toBe(true);
    await waitFor(() => sub.events.some((e) => e.kind === 'tag'));
    const tag = sub.events.find((e) => e.kind === 'tag');
    expect(tag.data).toMatchObject({ by_name: '房主', target: b.memberId });
    const versions = sub.events.map((e) => e.v);
    expect([...versions].sort((x, y) => x - y)).toEqual(versions);
    console.log(`[realtime] tag RPC + broadcast latency (local): ${tag.recvAt - sent} ms; outsider status: ${badStatus}`);
    await new Promise((r) => setTimeout(r, 300));
    expect(bad.events).toHaveLength(0);
    expect(badStatus).not.toBe('SUBSCRIBED');
    await b.c.removeAllChannels();
    await outsider.c.removeAllChannels();
    await a.c.removeAllChannels();
  });

  it('用戶端無法自行對私人頻道廣播', async () => {
    const room = await roomWith(2);
    const [a, b] = room.players;
    await a.c.realtime.setAuth();
    await b.c.realtime.setAuth();
    const subB = subscribe(b, room.id);
    const subA = subscribe(a, room.id);
    expect(await subB.ready).toBe('SUBSCRIBED');
    expect(await subA.ready).toBe('SUBSCRIBED');
    await subA.ch.send({ type: 'broadcast', event: 'state', payload: { v: 9999, kind: 'fake' } });
    await new Promise((r) => setTimeout(r, 800));
    expect(subB.events.some((e) => e.kind === 'fake')).toBe(false);
    await rpc(a, 'set_ready', { p_room_id: room.id, p_ready: true });
    await waitFor(() => subB.events.some((e) => e.kind === 'ready_changed'));
    await a.c.removeAllChannels();
    await b.c.removeAllChannels();
  });
});
