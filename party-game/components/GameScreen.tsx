'use client';

import { useEffect, useRef } from 'react';
import { feedback } from '@/lib/feedback';
import { useRoomApi, useServerClock } from '@/lib/useRoom';
import BadgeGame from './games/BadgeGame';
import DecodeGame from './games/DecodeGame';
import EnergyGame from './games/EnergyGame';

export default function GameScreen() {
  const { snapshot, serverNow } = useRoomApi();
  const now = useServerClock(serverNow, 100);
  const round = snapshot!.round!;
  const startsAt = Date.parse(round.starts_at);
  const inCountdown = now < startsAt;
  const lastShown = useRef<number | null>(null);
  const n = Math.ceil((startsAt - now) / 1000);

  useEffect(() => {
    if (!inCountdown) {
      if (lastShown.current !== 0) {
        lastShown.current = 0;
        feedback('go', 80);
      }
      return;
    }
    if (lastShown.current !== n) {
      lastShown.current = n;
      feedback('tick');
    }
  }, [n, inCountdown]);

  return (
    <>
      {round.game === 'badge' && <BadgeGame now={now} />}
      {round.game === 'energy' && <EnergyGame now={now} />}
      {round.game === 'decode' && <DecodeGame now={now} />}
      {inCountdown && (
        <div className="countdown" aria-live="assertive">
          <div className="center stack">
            <b>{Math.max(1, n)}</b>
            <p className="muted">倒數中，請勿操作</p>
          </div>
        </div>
      )}
    </>
  );
}
