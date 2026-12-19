import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  action, advance, db, heartbeatAll, readyAll, resetClock, roomWith, rpc, scanAllBadges, settings, snap, startRound,
  type Player, type Room,
} from './helpers';

beforeEach(resetClock);
afterAll(() => db.end());

async function badgeRound(n: number, s: Record<string, unknown> = {}) {
  const room = await roomWith(n);
  await settings(room, { game: 'badge', ...s });
  if (s.mode === 'team') await rpc(room.host, 'balance_teams', { p_room_id: room.id });
  await scanAllBadges(room);
  await readyAll(room);
  const roundId = await startRound(room);
  return { room, roundId };
}
const badgeOf = async (room: Room, p: Player) =>
  (await snap(p, room)).round.players.find((x: any) => x.member_id === p.memberId).badge_number as number;

describe('光標對戰', () => {
  it('倒數中禁止操作，開始後標記 +1、對方 3 秒保護、自己冷卻 1 秒', async () => {
    const { room, roundId } = await badgeRound(3);
    const [a, b, c] = room.players;
    const bb = await badgeOf(room, b);
    expect(await action(a, room, roundId, 'tag', { badge: bb })).toMatchObject({ ok: false, reason: 'countdown' });
    await advance(3_000);
    const r = await action(a, room, roundId, 'tag', { badge: bb });
    expect(r).toMatchObject({ ok: true, points: 1, target_name: '玩家2' });
    // 冷卻中
    const cb = await badgeOf(room, c);
    expect(await action(a, room, roundId, 'tag', { badge: cb })).toMatchObject({ ok: false, reason: 'cooldown' });
    // 被標記者保護中
    expect(await action(c, room, roundId, 'tag', { badge: bb })).toMatchObject({ ok: false, reason: 'protected' });
    await advance(1_100);
    expect((await action(a, room, roundId, 'tag', { badge: cb })).ok).toBe(true);
    await advance(2_000);
    expect((await action(c, room, roundId, 'tag', { badge: bb })).ok).toBe(true);
    const s = await snap(b, room);
    const me = s.round.players.find((x: any) => x.member_id === b.memberId);
    expect(me.times_tagged).toBe(2);
    expect(s.round.players.find((x: any) => x.member_id === a.memberId).score).toBe(2);
  });

  it('自己、同隊、未加入本局的徽章不計分', async () => {
    const { room, roundId } = await badgeRound(4, { mode: 'team', team_count: 2 });
    await advance(3_000);
    const s = await snap(room.host, room);
    const players = s.round.players;
    const a = room.players[0];
    const meP = players.find((x: any) => x.member_id === a.memberId);
    const mate = players.find((x: any) => x.team_index === meP.team_index && x.member_id !== a.memberId);
    expect(await action(a, room, roundId, 'tag', { badge: meP.badge_number })).toMatchObject({ reason: 'self' });
    expect(await action(a, room, roundId, 'tag', { badge: mate.badge_number })).toMatchObject({ reason: 'teammate' });
    expect(await action(a, room, roundId, 'tag', { badge: 15 })).toMatchObject({ reason: 'unknown_badge' });
    const foe = players.find((x: any) => x.team_index !== meP.team_index);
    expect((await action(a, room, roundId, 'tag', { badge: foe.badge_number })).ok).toBe(true);
    const s2 = await snap(a, room);
    expect(s2.round.teams.find((t: any) => t.team_index === meP.team_index).score).toBe(1);
  });

  it('兩台裝置同時標記同一徽章，只計先被接受的一次', async () => {
    const { room, roundId } = await badgeRound(3);
    await advance(3_000);
    const [a, b, c] = room.players;
    const cb = await badgeOf(room, c);
    const results = await Promise.all([
      action(a, room, roundId, 'tag', { badge: cb }),
      action(b, room, roundId, 'tag', { badge: cb }),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok)[0].reason).toBe('protected');
    const s = await snap(c, room);
    expect(s.round.players.reduce((n: number, p: any) => n + p.score, 0)).toBe(1);
  });

  it('同一事件 ID 重送回傳原判定，不重複計分', async () => {
    const { room, roundId } = await badgeRound(2);
    await advance(3_000);
    const [a, b] = room.players;
    const bb = await badgeOf(room, b);
    const id = crypto.randomUUID();
    const r1 = await action(a, room, roundId, 'tag', { badge: bb }, id);
    await advance(5_000);
    const r2 = await action(a, room, roundId, 'tag', { badge: bb }, id);
    expect(r1.ok).toBe(true);
    expect(r2).toMatchObject({ ok: true, duplicate: true, server_now: r1.server_now });
    const s = await snap(a, room);
    expect(s.round.players.find((x: any) => x.member_id === a.memberId).score).toBe(1);
  });

  it('局末依分數排序、同分並列，分隊賽顯示隊伍總分與成員標記數', async () => {
    const { room, roundId } = await badgeRound(4, { mode: 'team', team_count: 2 });
    await advance(3_000);
    const s = await snap(room.host, room);
    const t0 = s.round.players.filter((p: any) => p.team_index === 0);
    const t1 = s.round.players.filter((p: any) => p.team_index === 1);
    const playerOf = (mid: string) => room.players.find((p) => p.memberId === mid)!;
    await action(playerOf(t0[0].member_id), room, roundId, 'tag', { badge: t1[0].badge_number });
    await action(playerOf(t1[0].member_id), room, roundId, 'tag', { badge: t0[0].badge_number });
    await advance(90_000);
    await heartbeatAll(room);
    const end = await snap(room.host, room);
    expect(end.room.status).toBe('results');
    expect(end.results.units.map((u: any) => u.rank)).toEqual([1, 1]);
    expect(end.results.units[0].members).toHaveLength(2);
    expect(end.results.units.flatMap((u: any) => u.members).reduce((n: number, m: any) => n + m.tags_made, 0)).toBe(2);
  });
});

async function energyRound(n: number, s: Record<string, unknown> = {}) {
  const room = await roomWith(n);
  await settings(room, { game: 'energy', ...s });
  for (const c of ['A', 'B', 'C']) await rpc(room.host, 'report_check', { p_room_id: room.id, p_kind: 'card', p_value: c });
  await Promise.all(room.players.map((p) => rpc(p, 'report_check', { p_room_id: room.id, p_kind: 'camera' })));
  await readyAll(room);
  const roundId = await startRound(room);
  return { room, roundId };
}

describe('能量據點', () => {
  it('道具未確認時不能開始', async () => {
    const room = await roomWith(2);
    await settings(room, { game: 'energy' });
    await readyAll(room);
    const s = await snap(room.host, room);
    expect(s.blockers.map((b: any) => b.code)).toEqual(expect.arrayContaining(['cards_unverified', 'camera']));
    const ok = await rpc(room.players[1], 'report_check', { p_room_id: room.id, p_kind: 'card', p_value: 'A' }).catch((e) => e.message);
    expect(ok).toBe('not_host');
  });

  it('90 秒 6 波、相鄰波次不同卡、只公開目前目標', async () => {
    const { room } = await energyRound(2);
    let s = await snap(room.players[1], room);
    expect(s.round.energy).toMatchObject({ wave_count: 6, wave_sec: 15, target: null });
    expect(JSON.stringify(s)).not.toContain('wave_points');
    const targets: string[] = [];
    for (let w = 0; w < 6; w++) {
      await advance(w === 0 ? 3_000 : 15_000);
      await heartbeatAll(room);
      s = await snap(room.players[1], room);
      expect(s.round.energy.current_wave).toBe(w);
      targets.push(s.round.energy.target);
    }
    for (let i = 1; i < targets.length; i++) expect(targets[i]).not.toBe(targets[i - 1]);
  });

  it('120 秒 8 波、60 秒 4 波', async () => {
    const a = await energyRound(2, { duration_sec: 120 });
    expect((await snap(a.room.host, a.room)).round.energy.wave_count).toBe(8);
    const b = await energyRound(2, { duration_sec: 60 });
    expect((await snap(b.room.host, b.room)).round.energy.wave_count).toBe(4);
  });

  it('錯誤據點、換波後的舊波次操作不計分', async () => {
    const { room, roundId } = await energyRound(2);
    await advance(3_000);
    const [a] = room.players;
    const s = await snap(a, room);
    const target = s.round.energy.target;
    const wrong = ['A', 'B', 'C'].find((x) => x !== target);
    expect(await action(a, room, roundId, 'capture', { wave: 0, point: wrong })).toMatchObject({ ok: false, reason: 'wrong_point' });
    await advance(15_000);
    expect(await action(a, room, roundId, 'capture', { wave: 0, point: target })).toMatchObject({ ok: false, reason: 'wave_over' });
    const s2 = await snap(a, room);
    expect(s2.round.players.every((p: any) => p.score === 0)).toBe(true);
  });

  it('個人賽每人每波首次 +1；重送只計一次', async () => {
    const { room, roundId } = await energyRound(2);
    await advance(3_000);
    const [a, b] = room.players;
    const t = (await snap(a, room)).round.energy.target;
    expect((await action(a, room, roundId, 'capture', { wave: 0, point: t })).ok).toBe(true);
    expect((await action(b, room, roundId, 'capture', { wave: 0, point: t })).ok).toBe(true);
    expect(await action(a, room, roundId, 'capture', { wave: 0, point: t })).toMatchObject({ reason: 'already_captured' });
    const s = await snap(a, room);
    expect(s.round.players.map((p: any) => p.score)).toEqual([1, 1]);
    expect(s.round.energy.my_unit_captured).toBe(true);
  });

  it('同隊兩人同時捕捉只得 1 分，另一隊同波仍可得分', async () => {
    const { room, roundId } = await energyRound(4, { mode: 'team', team_count: 2 });
    await advance(3_000);
    const s = await snap(room.host, room);
    const t = s.round.energy.target;
    const team = (i: number) => s.round.players.filter((p: any) => p.team_index === i).map((p: any) => room.players.find((x) => x.memberId === p.member_id)!);
    const [x1, x2] = team(0);
    const [y1] = team(1);
    const rs = await Promise.all([
      action(x1, room, roundId, 'capture', { wave: 0, point: t }),
      action(x2, room, roundId, 'capture', { wave: 0, point: t }),
    ]);
    expect(rs.filter((r) => r.ok)).toHaveLength(1);
    const loser = rs.find((r) => !r.ok);
    expect(loser.reason).toBe('already_captured');
    expect(loser.by_name).toBeTruthy();
    expect((await action(y1, room, roundId, 'capture', { wave: 0, point: t })).ok).toBe(true);
    const s2 = await snap(x2, room);
    expect(s2.round.teams.map((tm: any) => tm.score)).toEqual([1, 1]);
    expect(s2.round.energy.my_unit_captured).toBe(true);
    // 局末顯示每波捕捉紀錄
    await advance(90_000);
    await heartbeatAll(room);
    const end = await snap(room.host, room);
    expect(end.results.waves).toHaveLength(6);
    expect(end.results.waves[0].captures).toHaveLength(2);
    expect(end.results.units.map((u: any) => u.rank)).toEqual([1, 1]);
  });
});

async function decodeRound(n: number, s: Record<string, unknown> = {}, teamsOf?: number[]) {
  const room = await roomWith(n);
  await settings(room, { game: 'decode', ...s });
  if (teamsOf) {
    for (let i = 0; i < n; i++) {
      await rpc(room.host, 'set_team', { p_room_id: room.id, p_member_id: room.players[i].memberId, p_team_index: teamsOf[i] });
    }
  }
  await readyAll(room);
  const roundId = await startRound(room);
  return { room, roundId };
}

async function answerFor(roundId: string, idx: number): Promise<string[]> {
  const { rows } = await db.query(
    'select c.answer from party.round_questions q join party.decode_cards c on c.id = q.card_id where q.round_id = $1 and q.idx = $2',
    [roundId, idx],
  );
  return rows[0].answer;
}

describe('360° 訊號解碼', () => {
  it('個人賽：每人完整線索、揭曉前看不到正解、全員提交即揭曉、5 秒後下一題', async () => {
    const { room, roundId } = await decodeRound(2);
    const [a, b] = room.players;
    let s = await snap(a, room);
    expect(s.round.decode.scene).toBeNull();
    expect(s.round.decode.my_clues).toEqual([]);
    await advance(3_000);
    s = await snap(a, room);
    expect(s.round.decode.my_clues).toHaveLength(3);
    expect(s.round.decode.scene.items.length).toBeGreaterThan(5);
    expect(s.round.decode.reveal).toBeNull();
    const answer = await answerFor(roundId, 0);
    expect(JSON.stringify(s)).not.toContain(JSON.stringify(answer));
    expect((await action(a, room, roundId, 'decode_answer', { q: 0, answer })).ok).toBe(true);
    expect(await action(a, room, roundId, 'decode_answer', { q: 0, answer })).toMatchObject({ reason: 'already_submitted' });
    s = await snap(b, room);
    expect(s.round.decode.submitted_units).toHaveLength(1);
    expect(s.round.decode.reveal).toBeNull();
    // 分數揭曉前不會變動
    expect(s.round.players.every((p: any) => p.score === 0)).toBe(true);
    expect((await action(b, room, roundId, 'decode_answer', { q: 0, answer: ['circle', 'circle', 'circle'] })).ok).toBe(true);
    s = await snap(b, room);
    expect(s.round.decode.reveal.answer).toEqual(answer);
    expect(s.round.players.find((p: any) => p.member_id === a.memberId).score).toBe(1);
    await advance(5_000);
    await heartbeatAll(room);
    s = await snap(b, room);
    expect(s.round.decode.idx).toBe(1);
    expect(s.round.decode.reveal).toBeNull();
  });

  it('超時未提交得 0 分；三題後結算、同分並列', async () => {
    const { room } = await decodeRound(2);
    await advance(3_000);
    for (let i = 0; i < 3; i++) {
      await advance(45_000);
      await heartbeatAll(room);
      const s = await snap(room.host, room);
      if (i < 2) expect(s.round.decode.reveal).not.toBeNull();
      await advance(5_000);
      await heartbeatAll(room);
    }
    const s = await snap(room.host, room);
    expect(s.room.status).toBe('results');
    expect(s.results.questions).toHaveLength(3);
    expect(s.results.units.map((u: any) => [u.score, u.rank])).toEqual([[0, 1], [0, 1]]);
  });

  it('分隊賽：單人隊拿完整線索；多人隊依加入順序平分；隊員多於線索時循環分派', async () => {
    // 隊 0：1 人；隊 1：2 人；隊 2：5 人
    const { room } = await decodeRound(8, { mode: 'team', team_count: 3 }, [0, 1, 1, 2, 2, 2, 2, 2]);
    await advance(3_000);
    const clues = async (i: number) => (await snap(room.players[i], room)).round.decode.my_clues.map((c: any) => c.index);
    expect(await clues(0)).toEqual([0, 1, 2]);
    expect(await clues(1)).toEqual([0, 2]);
    expect(await clues(2)).toEqual([1]);
    expect(await clues(3)).toEqual([0]);
    expect(await clues(4)).toEqual([1]);
    expect(await clues(5)).toEqual([2]);
    expect(await clues(6)).toEqual([0]);
    expect(await clues(7)).toEqual([1]);
  });

  it('分隊賽：只有指定提交者可提交；每隊每題一次；提交者離線超過 5 秒轉給最早加入且在線的隊員', async () => {
    const { room, roundId } = await decodeRound(4, { mode: 'team', team_count: 2 }, [0, 0, 1, 1]);
    await advance(3_000);
    await heartbeatAll(room);
    const s = await snap(room.players[2], room);
    const sub = s.round.decode.my_submitter_member_id;
    const submitter = room.players.find((p) => p.memberId === sub)!;
    const other = [room.players[2], room.players[3]].find((p) => p.memberId !== sub)!;
    expect(await action(other, room, roundId, 'decode_answer', { q: 0, answer: ['circle', 'star', 'cross'] }))
      .toMatchObject({ reason: 'not_submitter' });
    // 提交者離線：其他人持續心跳
    const online = room.players.filter((p) => p !== submitter);
    for (let t = 0; t < 4; t++) {
      await advance(2_000);
      await heartbeatAll(room, online);
    }
    const s2 = await snap(other, room);
    expect(s2.round.decode.my_submitter_member_id).toBe(other.memberId);
    expect(s2.round.decode.am_submitter).toBe(true);
    const answer = await answerFor(roundId, 0);
    expect((await action(other, room, roundId, 'decode_answer', { q: 0, answer })).ok).toBe(true);
    expect(await action(submitter, room, roundId, 'decode_answer', { q: 0, answer })).toMatchObject({ ok: false });
    // 另一隊也提交 → 揭曉
    const s3 = await snap(room.players[0], room);
    const sub0 = room.players.find((p) => p.memberId === s3.round.decode.my_submitter_member_id)!;
    await action(sub0, room, roundId, 'decode_answer', { q: 0, answer: ['cross', 'cross', 'cross'] });
    const s4 = await snap(room.players[3], room);
    expect(s4.round.decode.reveal.answer).toEqual(answer);
    expect(s4.round.teams.map((t: any) => t.score)).toEqual([0, 1]);
  });

  it('揭曉前，一般玩家無法讀到正解或其他玩家的私人線索', async () => {
    const { room, roundId } = await decodeRound(4, { mode: 'team', team_count: 2 }, [0, 0, 1, 1]);
    await advance(3_000);
    const answer = await answerFor(roundId, 0);
    const { rows } = await db.query(
      'select c.clues from party.round_questions q join party.decode_cards c on c.id = q.card_id where q.round_id = $1 and q.idx = 0',
      [roundId],
    );
    const allClues: string[] = rows[0].clues;
    for (const p of room.players) {
      const s = await snap(p, room);
      const text = JSON.stringify(s);
      const mine = s.round.decode.my_clues.map((c: any) => c.text);
      for (const clue of allClues) {
        if (!mine.includes(clue)) expect(text).not.toContain(clue);
      }
      expect(s.round.decode.reveal).toBeNull();
      expect(text).not.toContain('"answer"');
      // 直接查資料表被拒
      const { data, error } = await p.c.schema('party' as any).from('decode_cards').select('answer');
      expect(data ?? null).toBeNull();
      expect(error).toBeTruthy();
    }
    expect(answer).toHaveLength(3);
  });
});
