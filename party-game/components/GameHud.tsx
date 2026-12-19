'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { canVibrate, getPref, setPref } from '@/lib/feedback';
import { playerColor, TEAM_META } from '@/lib/teams';
import type { RoundView } from '@/lib/types';
import { useRoomApi } from '@/lib/useRoom';
import { SymbolIcon } from './Icons';
import { useToast } from './Toast';

export function fmtSec(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function ScoreChips({ round, highlight }: { round: RoundView; highlight?: string | null }) {
  if (round.mode === 'team') {
    return (
      <div className="hud-score" aria-label="隊伍比分">
        {round.teams.map((t) => {
          const meta = TEAM_META[t.team_index];
          return (
            <span
              key={t.team_index}
              className="score-chip"
              style={{ borderColor: round.my_team_index === t.team_index ? meta.color : 'transparent', background: meta.soft }}
            >
              <SymbolIcon k={meta.symbol} size={12} color={meta.color} />
              {t.name} {t.score}
            </span>
          );
        })}
      </div>
    );
  }
  const sorted = [...round.players].sort((a, b) => b.score - a.score || a.join_seq - b.join_seq);
  const seqRank = new Map([...round.players].sort((a, b) => a.join_seq - b.join_seq).map((p, i) => [p.member_id, i]));
  return (
    <div className="hud-score" aria-label="個人比分">
      {sorted.slice(0, 6).map((p) => (
        <span
          key={p.member_id}
          className="score-chip"
          style={{ borderColor: p.member_id === highlight ? playerColor(seqRank.get(p.member_id) ?? 0) : 'transparent' }}
        >
          <i className="dot" style={{ background: playerColor(seqRank.get(p.member_id) ?? 0) }} />
          {p.nickname} {p.score}
        </span>
      ))}
      {sorted.length > 6 && <span className="score-chip">+{sorted.length - 6}</span>}
    </div>
  );
}

export default function GameHud({ label, endsAt, now }: { label?: string; endsAt: number | null; now: number }) {
  const { snapshot, roomId } = useRoomApi();
  const toast = useToast();
  const [menu, setMenu] = useState(false);
  const [prefs, setPrefs] = useState({ sound: true, vibrate: true, lowMotion: false });
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 讀取本機偏好
    setPrefs({ sound: getPref('sound'), vibrate: getPref('vibrate'), lowMotion: getPref('lowMotion') });
  }, [menu]);
  if (!snapshot?.round) return null;
  const round = snapshot.round;
  const remain = endsAt ? endsAt - now : null;
  const toggle = (k: 'sound' | 'vibrate' | 'lowMotion') => {
    setPref(k, !prefs[k]);
    setPrefs({ ...prefs, [k]: !prefs[k] });
  };
  const abort = async () => {
    if (!confirm('確定要結束本局嗎？本局作廢、不產生正式排名，所有人回到大廳。')) return;
    try {
      await api.abortRound(roomId);
    } catch {
      toast('結束失敗，請再試一次', 'bad');
    }
  };
  return (
    <>
      <div className="game-hud">
        <div>
          {label && <div className="tiny muted">{label}</div>}
          <div className={`timer ${remain != null && remain < 10_000 ? 'timer-low' : ''}`} aria-label="剩餘時間">
            {remain != null ? fmtSec(remain) : '--:--'}
          </div>
        </div>
        <ScoreChips round={round} highlight={snapshot.me.member_id} />
        <button className="btn btn-ghost menu-btn" aria-label="選單" onClick={() => setMenu((m) => !m)}>
          ⋯
        </button>
      </div>
      {menu && (
        <div className="card card-tight stack" style={{ position: 'absolute', right: 8, top: 64, zIndex: 40, width: 240 }}>
          <label className="spread">
            音效 <input type="checkbox" className="check" checked={prefs.sound} onChange={() => toggle('sound')} />
          </label>
          {canVibrate() && (
            <label className="spread">
              震動 <input type="checkbox" className="check" checked={prefs.vibrate} onChange={() => toggle('vibrate')} />
            </label>
          )}
          <label className="spread">
            低動態 <input type="checkbox" className="check" checked={prefs.lowMotion} onChange={() => toggle('lowMotion')} />
          </label>
          {snapshot.me.is_host && (
            <button className="btn btn-danger" onClick={abort}>
              結束本局
            </button>
          )}
          {!round.i_am_player && <p className="tiny muted">你是本局候補，可看計時與比分。</p>}
        </div>
      )}
    </>
  );
}
