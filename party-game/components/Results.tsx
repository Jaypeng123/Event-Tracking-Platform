'use client';

import { useEffect } from 'react';
import { api } from '@/lib/api';
import { ApiError } from '@/lib/errors';
import { feedback } from '@/lib/feedback';
import { symbolName } from '@/lib/symbols';
import { TEAM_META } from '@/lib/teams';
import type { ResultUnit } from '@/lib/types';
import { useRoomApi } from '@/lib/useRoom';
import { SymbolIcon } from './Icons';
import { GAME_INFO } from './Lobby';
import { useToast } from './Toast';

export default function Results() {
  const { snapshot, roomId, run } = useRoomApi();
  const toast = useToast();
  const s = snapshot!;
  const r = s.results!;
  const team = r.mode === 'team';
  const meId = s.me.member_id;

  useEffect(() => {
    feedback('reveal', [80, 40, 80]);
  }, [r.round_id]);

  const back = async () => {
    try {
      await run(api.returnToLobby(roomId));
    } catch (e) {
      toast(e instanceof ApiError ? e.text : '操作失敗', 'bad');
    }
  };

  const ties = new Map<number, number>();
  r.units.forEach((u) => ties.set(u.rank, (ties.get(u.rank) ?? 0) + 1));
  const teamName = (i: number | null | undefined) => (i == null ? '' : TEAM_META[i]?.name ?? '');
  const statText = (m: { tags_made?: number; times_tagged?: number; score: number }) =>
    r.game === 'badge' ? `標記 ${m.tags_made ?? 0}・被標記 ${m.times_tagged ?? 0}` : r.game === 'energy' ? `捕捉 ${m.score}` : `答對 ${m.score}`;

  return (
    <main className="page stack">
      <header className="spread">
        <div className="brand">
          <span className="brand-mark">光</span>
          <span>第 {r.seq} 局結果</span>
        </div>
        <span className="muted small">房號 {s.room.code}</span>
      </header>
      <section className="card stack">
        <h1 style={{ fontSize: '1.3rem' }}>
          {GAME_INFO[r.game].name}・{team ? '分隊賽' : '個人賽'}
        </h1>
        <div className="rank-list" data-testid="ranking">
          {r.units.map((u: ResultUnit) => {
            const meta = team && u.team_index != null ? TEAM_META[u.team_index] : null;
            const mine = team ? u.members?.some((m) => m.member_id === meId) : u.member_id === meId;
            return (
              <div
                key={u.key}
                className={`rank ${u.rank === 1 ? 'rank-1' : ''}`}
                style={{ alignItems: 'flex-start', outline: mine ? '2px solid var(--primary)' : undefined }}
              >
                <span className="rank-no">{u.rank}</span>
                <div className="grow">
                  <div className="row">
                    {meta && <SymbolIcon k={meta.symbol} size={16} color={meta.color} />}
                    <b>{u.name}</b>
                    {(ties.get(u.rank) ?? 0) > 1 && <span className="pill pill-warn">並列</span>}
                  </div>
                  {team ? (
                    <div className="tiny muted">
                      {u.members?.map((m) => `${m.name}（${statText(m)}）`).join('、')}
                    </div>
                  ) : (
                    r.game === 'badge' && <div className="tiny muted">{statText(u as ResultUnit & { score: number })}</div>
                  )}
                </div>
                <span className="rank-score">{u.score}</span>
              </div>
            );
          })}
        </div>
        {team && (r.game === 'badge' || r.game === 'energy') && <p className="tiny muted">分隊賽採隊伍原始總分。</p>}
      </section>

      {r.waves && (
        <section className="card stack">
          <h2 className="section-title">每波捕捉紀錄</h2>
          <table className="table">
            <thead>
              <tr>
                <th>波</th>
                <th>據點</th>
                <th>取得</th>
              </tr>
            </thead>
            <tbody>
              {r.waves.map((w) => (
                <tr key={w.wave}>
                  <td>{w.wave + 1}</td>
                  <td>{w.point}</td>
                  <td>{w.captures.length ? w.captures.map((c) => (team ? `${teamName(c.team_index)}（${c.name}）` : c.name)).join('、') : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {r.questions && (
        <section className="card stack">
          <h2 className="section-title">題目解答</h2>
          {r.questions.map((q) => (
            <div key={q.idx} className="stack" style={{ gap: 4 }}>
              <div className="spread">
                <b className="small">
                  第 {q.idx + 1} 題・{q.title}
                </b>
                <span className="row">
                  {q.answer.map((k, i) => (
                    <SymbolIcon key={i} k={k} size={20} color="#22d3ee" />
                  ))}
                </span>
              </div>
              <div className="tiny muted">
                {q.answer.map(symbolName).join(' → ')}
                {'　'}
                {q.submissions.map((x) => `${team ? teamName(x.team_index) : x.name}${x.correct ? '✓' : '✗'}`).join('、') || '無人提交'}
              </div>
            </div>
          ))}
        </section>
      )}

      <div className="dock">
        {s.me.is_host ? (
          <button className="btn btn-primary btn-lg btn-block" data-testid="back-lobby" onClick={back}>
            回到房間（換遊戲、改分隊或再玩一局）
          </button>
        ) : (
          <p className="center muted small">等待房主回到房間設定下一局</p>
        )}
      </div>
    </main>
  );
}
