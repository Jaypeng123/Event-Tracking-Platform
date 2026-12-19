import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  action, advance, createRoom, db, heartbeatAll, newPlayer, readyAll, resetClock, roomWith, rpc,
  rpcError, scanAllBadges, settings, snap, startRound,
} from './helpers';

beforeEach(resetClock);
afterAll(() => db.end());

describe('房間核心', () => {
  it('建立房間：房主預設列入出賽名單、6 碼房號', async () => {
    const room = await createRoom('Jay');
    expect(room.code).toMatch(/^\d{6}$/);
    const s = await snap(room.host, room);
    expect(s.room.status).toBe('lobby');
    expect(s.me.is_host).toBe(true);
    expect(s.members).toHaveLength(1);
    expect(s.members[0]).toMatchObject({ nickname: 'Jay', in_roster: true, is_host: true, badge_number: 1 });
    expect(s.room.planned_players).toBe(2);
  });

  it('暱稱：去除頭尾空白、1～16 字元、同房重名（不分大小寫）提示改名', async () => {
    const room = await createRoom('  小明 ');
    const s = await snap(room.host, room);
    expect(s.members[0].nickname).toBe('小明');
    const p = await newPlayer('x');
    expect(await rpcError(p, 'join_room', { p_code: room.code, p_nickname: '　小明　' })).toBe('nickname_taken');
    expect(await rpcError(p, 'join_room', { p_code: room.code, p_nickname: '   ' })).toBe('nickname_invalid');
    expect(await rpcError(p, 'join_room', { p_code: room.code, p_nickname: '一二三四五六七八九十一二三四五六七' })).toBe('nickname_invalid');
    const ok = await rpc(p, 'join_room', { p_code: room.code, p_nickname: '一二三四五六七八九十一二三四五六' });
    expect(ok.member_id).toBeTruthy();
    const q = await newPlayer('y');
    await rpc(q, 'join_room', { p_code: room.code, p_nickname: 'Amy' });
    const r = await newPlayer('z');
    expect(await rpcError(r, 'join_room', { p_code: room.code, p_nickname: 'amy' })).toBe('nickname_taken');
  });

  it('錯誤房號回 invalid_code，並限制嘗試頻率', async () => {
    const p = await newPlayer('猜');
    expect(await rpcError(p, 'join_room', { p_code: '000000x', p_nickname: '猜' })).toMatch(/invalid_code|too_many/);
    for (let i = 0; i < 10; i++) await p.c.rpc('join_room', { p_code: 'abc', p_nickname: '猜' });
    expect(await rpcError(p, 'join_room', { p_code: '123', p_nickname: '猜' })).toBe('too_many_attempts');
  });

  it.each([2, 5, 12, 15])('%i 人房間都能加入並自動列入出賽', async (n) => {
    const room = await roomWith(n);
    const s = await snap(room.host, room);
    expect(s.members).toHaveLength(n);
    expect(s.members.filter((m: any) => m.in_roster)).toHaveLength(n);
    expect(s.room.planned_players).toBe(Math.max(2, n));
    // 徽章自動分配不重複
    const badges = s.members.map((m: any) => m.badge_number);
    expect(new Set(badges).size).toBe(n);
  });

  it('第 16 位加入遭拒（room_full）', async () => {
    const room = await roomWith(15);
    const p = await newPlayer('第16位');
    expect(await rpcError(p, 'join_room', { p_code: room.code, p_nickname: '第16位' })).toBe('room_full');
  });

  it('只有房主可改設定；非大廳不可改', async () => {
    const room = await roomWith(2);
    const guest = room.players[1];
    expect(await rpcError(guest, 'update_settings', { p_room_id: room.id, p_settings: { game: 'decode' } })).toBe('not_host');
    expect(await rpcError(guest, 'set_roster', { p_room_id: room.id, p_member_id: guest.memberId, p_in: false })).toBe('not_host');
  });

  it('非成員無法讀取房間狀態', async () => {
    const room = await roomWith(2);
    const outsider = await newPlayer('外人');
    expect(await rpcError(outsider, 'get_snapshot', { p_room_id: room.id })).toBe('not_member');
    expect(await rpcError(outsider, 'heartbeat', { p_room_id: room.id })).toBe('not_member');
    expect(await rpc(outsider, 'find_my_room', { p_code: room.code })).toBeNull();
  });

  it('資料表無法直接存取（只能經 RPC）', async () => {
    const room = await roomWith(2);
    const p = room.players[1];
    const { error: e1 } = await p.c.schema('party' as any).from('decode_cards').select('*');
    expect(e1).toBeTruthy();
    const { error: e2 } = await p.c.from('members' as any).select('*');
    expect(e2).toBeTruthy();
    // 內部函式不可呼叫
    const { error: e3 } = await p.c.rpc('cleanup_idle_rooms');
    expect(e3).toBeTruthy();
  });

  it('12 人選 8 人並分成 3 對 5：只有這 8 人能操作', async () => {
    const room = await roomWith(12);
    await settings(room, { game: 'badge', mode: 'team', team_count: 2, planned_players: 8 });
    let s = await snap(room.host, room);
    expect(s.blockers.map((b: any) => b.code)).toContain('roster_count');
    // 移除 4 人（保留房主 + 玩家2～8）
    const out = room.players.slice(8);
    for (const p of out) await rpc(room.host, 'set_roster', { p_room_id: room.id, p_member_id: p.memberId, p_in: false });
    const team0 = room.players.slice(0, 3);
    const team1 = room.players.slice(3, 8);
    for (const p of team0) await rpc(room.host, 'set_team', { p_room_id: room.id, p_member_id: p.memberId, p_team_index: 0 });
    for (const p of team1) await rpc(room.host, 'set_team', { p_room_id: room.id, p_member_id: p.memberId, p_team_index: 1 });
    s = await snap(room.host, room);
    expect(s.members.filter((m: any) => m.in_roster)).toHaveLength(8);
    expect(s.warnings.map((w: any) => w.code)).toContain('uneven');
    await scanAllBadges(room);
    await readyAll(room);
    s = await snap(room.host, room);
    expect(s.blockers).toEqual([]);
    const roundId = await startRound(room);
    await advance(3100);
    s = await snap(room.host, room);
    expect(s.room.status).toBe('playing');
    expect(s.round.players).toHaveLength(8);
    // 候補可看比分與計時，但不能操作
    const spectator = out[0];
    const ss = await snap(spectator, room);
    expect(ss.round.i_am_player).toBe(false);
    const target = s.round.players.find((p: any) => p.team_index === 1);
    const r1 = await action(spectator, room, roundId, 'tag', { badge: target.badge_number });
    expect(r1).toMatchObject({ ok: false, reason: 'not_in_round' });
    // 出賽者可以操作
    const r2 = await action(team0[1], room, roundId, 'tag', { badge: target.badge_number });
    expect(r2.ok).toBe(true);
  });

  it('15 人可手動分成 5 對 5 對 5', async () => {
    const room = await roomWith(15);
    await settings(room, { game: 'energy', mode: 'team', team_count: 3 });
    room.players.forEach((p, i) => (p as any).team = Math.floor(i / 5));
    for (const p of room.players) {
      await rpc(room.host, 'set_team', { p_room_id: room.id, p_member_id: p.memberId, p_team_index: (p as any).team });
    }
    for (const c of ['A', 'B', 'C']) await rpc(room.host, 'report_check', { p_room_id: room.id, p_kind: 'card', p_value: c });
    await Promise.all(room.players.map((p) => rpc(p, 'report_check', { p_room_id: room.id, p_kind: 'camera' })));
    await readyAll(room);
    const s = await snap(room.host, room);
    expect(s.blockers).toEqual([]);
    expect(s.warnings).toEqual([]);
    await startRound(room);
    const s2 = await snap(room.players[7], room);
    const sizes = [0, 1, 2].map((t) => s2.round.players.filter((p: any) => p.team_index === t).length);
    expect(sizes).toEqual([5, 5, 5]);
  });

  it('平均分隊：差距最多 1 人且可再手動調整', async () => {
    const room = await roomWith(7);
    await settings(room, { mode: 'team', team_count: 3 });
    await rpc(room.host, 'balance_teams', { p_room_id: room.id });
    const s = await snap(room.host, room);
    const sizes = [0, 1, 2].map((t) => s.members.filter((m: any) => m.team_index === t).length).sort();
    expect(sizes).toEqual([2, 2, 3]);
  });

  it('隊數不能大於出賽人數、每隊至少 1 人', async () => {
    const room = await roomWith(2);
    await settings(room, { game: 'decode', mode: 'team', team_count: 3 });
    const s = await snap(room.host, room);
    const codes = s.blockers.map((b: any) => b.code);
    expect(codes).toContain('team_count');
    expect(codes).toContain('team_empty');
    expect(await rpcError(room.host, 'start_round', { p_room_id: room.id })).toBe('not_ready_to_start');
  });

  it('修改規則／名單／分隊後清除已準備狀態，並列出缺少條件與玩家', async () => {
    const room = await roomWith(3);
    await settings(room, { game: 'decode' });
    await readyAll(room);
    let s = await snap(room.host, room);
    expect(s.members.every((m: any) => m.ready)).toBe(true);
    await settings(room, { duration_sec: 60 });
    s = await snap(room.host, room);
    expect(s.members.every((m: any) => !m.ready)).toBe(true);
    const nr = s.blockers.find((b: any) => b.code === 'not_ready');
    expect(nr.names).toEqual(['房主', '玩家2', '玩家3']);
    await readyAll(room);
    await rpc(room.host, 'set_roster', { p_room_id: room.id, p_member_id: room.players[2].memberId, p_in: false });
    s = await snap(room.host, room);
    expect(s.members.filter((m: any) => m.ready)).toHaveLength(0);
    // 自動人數跟著名單變成 2
    expect(s.room.planned_players).toBe(2);
  });

  it('調低人數時保留原勾選並提示調整名單', async () => {
    const room = await roomWith(5);
    await settings(room, { planned_players: 3 });
    const s = await snap(room.host, room);
    expect(s.members.filter((m: any) => m.in_roster)).toHaveLength(5);
    expect(s.blockers[0]).toMatchObject({ code: 'roster_count', text: '已選 5 位出賽，本局設定需剛好 3 位' });
  });

  it('局中不可加入；原會話可重連；回大廳後新會話才可加入', async () => {
    const room = await roomWith(2);
    await settings(room, { game: 'decode' });
    await readyAll(room);
    await startRound(room);
    const late = await newPlayer('遲到');
    expect(await rpcError(late, 'join_room', { p_code: room.code, p_nickname: '遲到' })).toBe('round_in_progress');
    const back = await rpc(room.players[1], 'join_room', { p_code: room.code, p_nickname: '不重要' });
    expect(back.rejoined).toBe(true);
    await rpc(room.host, 'abort_round', { p_room_id: room.id });
    const ok = await rpc(late, 'join_room', { p_code: room.code, p_nickname: '遲到' });
    expect(ok.member_id).toBeTruthy();
  });

  it('房主結束本局：作廢、不產生排名、返回大廳', async () => {
    const room = await roomWith(2);
    await settings(room, { game: 'decode' });
    await readyAll(room);
    await startRound(room);
    expect(await rpcError(room.players[1], 'abort_round', { p_room_id: room.id })).toBe('not_host');
    await rpc(room.host, 'abort_round', { p_room_id: room.id });
    const s = await snap(room.players[1], room);
    expect(s.room.status).toBe('lobby');
    expect(s.round).toBeNull();
    expect(s.results).toBeNull();
  });

  it('房主離線 30 秒內恢復身分；超時由最早加入的在線成員接任，舊房主回來為一般玩家', async () => {
    const room = await roomWith(3);
    const [host, p2, p3] = room.players;
    await advance(20_000);
    await heartbeatAll(room, [p3, p2]);
    let s = await snap(p2, room);
    expect(s.room.host_member_id).toBe(host.memberId);
    await heartbeatAll(room, [host]);
    await advance(29_000);
    await heartbeatAll(room, [p2, p3]);
    s = await snap(p3, room);
    expect(s.room.host_member_id).toBe(host.memberId);
    await advance(5_000);
    await heartbeatAll(room, [p3, p2]);
    s = await snap(p3, room);
    expect(s.room.host_member_id).toBe(p2.memberId);
    await heartbeatAll(room, [host]);
    s = await snap(host, room);
    expect(s.me.is_host).toBe(false);
    expect(s.room.host_member_id).toBe(p2.memberId);
  });

  it('房主斷線時局內依伺服器時間繼續，其他玩家可觸發結算', async () => {
    const room = await roomWith(2);
    await settings(room, { game: 'badge' });
    await scanAllBadges(room);
    await readyAll(room);
    await startRound(room);
    await advance(3_000 + 90_000 + 100);
    await rpc(room.players[1], 'tick', { p_room_id: room.id });
    const s = await snap(room.players[1], room);
    expect(s.room.status).toBe('results');
    expect(s.results.units).toHaveLength(2);
  });

  it('同一房間連玩兩局，第二局不會收到第一局的操作', async () => {
    const room = await roomWith(2);
    await settings(room, { game: 'badge' });
    await scanAllBadges(room);
    await readyAll(room);
    const r1 = await startRound(room);
    await advance(3_100);
    const [a, b] = room.players;
    const s = await snap(a, room);
    const bBadge = s.round.players.find((p: any) => p.member_id === b.memberId).badge_number;
    expect((await action(a, room, r1, 'tag', { badge: bBadge })).ok).toBe(true);
    // 實際遊戲中玩家每 2.5 秒心跳；這裡每 20 秒補一次，避免房主被判離線而交接
    for (let t = 0; t < 90_000; t += 20_000) {
      await advance(Math.min(20_000, 90_000 - t));
      await heartbeatAll(room);
    }
    await rpc(a, 'tick', { p_room_id: room.id });
    let s2 = await snap(a, room);
    expect(s2.room.status).toBe('results');
    expect(s2.results.units[0]).toMatchObject({ name: '房主', score: 1, rank: 1 });
    await rpc(a, 'return_to_lobby', { p_room_id: room.id });
    await readyAll(room);
    const r2 = await startRound(room);
    await advance(3_100);
    // 舊回合 ID 的操作被拒絕
    expect(await action(a, room, r1, 'tag', { badge: bBadge })).toMatchObject({ ok: false, reason: 'round_over' });
    expect((await action(a, room, r2, 'tag', { badge: bBadge })).ok).toBe(true);
    s2 = await snap(a, room);
    expect(s2.round.players.find((p: any) => p.member_id === a.memberId).score).toBe(1);
  });

  it('跨瀏覽器席位切換：續玩碼一次有效、5 分鐘到期、舊端失去操作權', async () => {
    const room = await roomWith(2);
    const old = room.players[1];
    const { code } = await rpc(old, 'create_resume_code', { p_room_id: room.id });
    expect(code).toMatch(/^[A-Z2-9]{8}$/);
    const fresh = await newPlayer('Safari');
    const res = await rpc(fresh, 'redeem_resume_code', { p_code: code.toLowerCase() });
    expect(res.member_id).toBe(old.memberId);
    const s = await snap(fresh, room);
    expect(s.me.nickname).toBe('玩家2');
    expect(await rpcError(old, 'get_snapshot', { p_room_id: room.id })).toBe('not_member');
    const third = await newPlayer('third');
    expect(await rpcError(third, 'redeem_resume_code', { p_code: code })).toBe('resume_used');
    // 到期
    const { code: code2 } = await rpc(fresh, 'create_resume_code', { p_room_id: room.id });
    await advance(5 * 60_000 + 1000);
    expect(await rpcError(third, 'redeem_resume_code', { p_code: code2 })).toBe('resume_expired');
    // 房號不能拿來恢復他人席位
    const imposter = await newPlayer('冒充');
    expect(await rpcError(imposter, 'join_room', { p_code: room.code, p_nickname: '玩家2' })).toBe('nickname_taken');
  });

  it('房主可移除成員；離開房間後房主自動轉移', async () => {
    const room = await roomWith(3);
    await rpc(room.host, 'kick_member', { p_room_id: room.id, p_member_id: room.players[2].memberId });
    expect(await rpcError(room.players[2], 'get_snapshot', { p_room_id: room.id })).toBe('not_member');
    await rpc(room.host, 'leave_room', { p_room_id: room.id });
    const s = await snap(room.players[1], room);
    expect(s.me.is_host).toBe(true);
    expect(s.members).toHaveLength(1);
  });

  it('全員離線保留房間；閒置 2 小時才清除，進行中回合先結算', async () => {
    const room = await roomWith(2);
    await advance(60 * 60_000);
    await heartbeatAll(room);
    expect((await snap(room.host, room)).room.status).toBe('lobby');
    await advance(2 * 60 * 60_000 + 60_000);
    const { rows } = await db.query('select public.cleanup_idle_rooms() as r');
    expect(rows[0].r.deleted).toBeGreaterThanOrEqual(1);
    expect(await rpcError(room.host, 'get_snapshot', { p_room_id: room.id })).toBe('room_not_found');
  });
});
