'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { errorMessage } from '@/lib/errors';
import { getPref } from '@/lib/feedback';
import { RoomProvider, useRoom } from '@/lib/useRoom';
import Lobby from './Lobby';
import Results from './Results';
import GameScreen from './GameScreen';

export default function RoomApp({ roomId, onLeave }: { roomId: string; onLeave: () => void }) {
  const room = useRoom(roomId);
  const { snapshot, conn, fatal } = room;
  const [lowMotion, setLowMotion] = useState(false);

  useEffect(() => {
    const sync = () => setLowMotion(getPref('lowMotion'));
    sync();
    window.addEventListener('pg-pref', sync);
    return () => window.removeEventListener('pg-pref', sync);
  }, []);

  if (fatal) {
    return (
      <main className="page stack">
        <section className="card stack">
          <h1 style={{ fontSize: '1.3rem' }}>無法回到房間</h1>
          <p>{errorMessage(fatal)}</p>
          {fatal === 'not_member' && <p className="muted small">若你在其他瀏覽器用續玩碼接手，請改用那個瀏覽器繼續。</p>}
          <div className="row-wrap">
            <Link className="btn btn-primary" href="/">
              回首頁
            </Link>
            {fatal === 'not_member' && (
              <button className="btn" onClick={onLeave}>
                以新暱稱重新加入
              </button>
            )}
          </div>
        </section>
      </main>
    );
  }

  if (!snapshot) {
    return (
      <main className="page">
        <p className="muted">{conn === 'reconnecting' ? '正在重連…' : '載入房間中…'}</p>
      </main>
    );
  }

  const status = snapshot.room.status;
  return (
    <RoomProvider value={room}>
      <div className={lowMotion ? 'low-motion' : ''}>
        {conn !== 'online' && (
          <div className="banner" role="status">
            正在重連…暫停送出新操作
          </div>
        )}
        {(status === 'countdown' || status === 'playing') && snapshot.round ? (
          <GameScreen key={snapshot.round.id} />
        ) : status === 'results' && snapshot.results ? (
          <Results />
        ) : (
          <Lobby />
        )}
      </div>
    </RoomProvider>
  );
}
