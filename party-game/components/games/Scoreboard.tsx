'use client';

import { playerColor, TEAM_META } from '@/lib/teams';
import type { RoundView } from '@/lib/types';
import { SymbolIcon } from '../Icons';

/** 候補與局中查看的公開比分（不含任何私人線索） */
export default function Scoreboard({ round, statLabel }: { round: RoundView; statLabel?: (p: RoundView['players'][number]) => string }) {
  const seq = new Map([...round.players].sort((a, b) => a.join_seq - b.join_seq).map((p, i) => [p.member_id, i]));
  if (round.mode === 'team') {
    const teams = [...round.teams].sort((a, b) => b.score - a.score);
    return (
      <div className="rank-list">
        {teams.map((t) => {
          const meta = TEAM_META[t.team_index];
          const members = round.players.filter((p) => p.team_index === t.team_index).sort((a, b) => b.score - a.score);
          return (
            <div key={t.team_index} className="rank" style={{ borderColor: meta.color, background: meta.soft, alignItems: 'flex-start' }}>
              <SymbolIcon k={meta.symbol} color={meta.color} size={22} />
              <div className="grow">
                <b>{t.name}</b>
                <div className="tiny muted">
                  {members.map((p) => `${p.nickname} ${statLabel ? statLabel(p) : p.score}`).join('、')}
                </div>
              </div>
              <span className="rank-score">{t.score}</span>
            </div>
          );
        })}
      </div>
    );
  }
  const players = [...round.players].sort((a, b) => b.score - a.score || a.join_seq - b.join_seq);
  return (
    <div className="rank-list">
      {players.map((p) => (
        <div key={p.member_id} className="rank">
          <i className="dot" style={{ background: playerColor(seq.get(p.member_id) ?? 0), width: 12, height: 12 }} />
          <div className="grow">
            <b>{p.nickname}</b>
            {statLabel && <div className="tiny muted">{statLabel(p)}</div>}
          </div>
          <span className="rank-score">{p.score}</span>
        </div>
      ))}
    </div>
  );
}
