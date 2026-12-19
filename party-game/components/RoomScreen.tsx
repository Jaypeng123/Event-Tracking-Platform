'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { ApiError, errorMessage } from '@/lib/errors';
import { ToastProvider } from './Toast';
import RoomApp from './RoomApp';

const NICK_KEY = 'pg-nickname';

/** 邀請連結 /r/房號：已是成員就直接回到原席位，否則填暱稱加入 */
export default function RoomScreen({ code }: { code: string }) {
  const [roomId, setRoomId] = useState<string | null>(null);
  const [phase, setPhase] = useState<'checking' | 'join' | 'in' | 'error'>('checking');
  const [nick, setNick] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 讀取本機暱稱
    setNick(localStorage.getItem(NICK_KEY) ?? '');
    api
      .findMyRoom(code)
      .then((r) => {
        if (cancelled) return;
        if (r) {
          setRoomId(r.room_id);
          setPhase('in');
        } else setPhase('join');
      })
      .catch((e) => {
        if (cancelled) return;
        setError(e instanceof ApiError ? e.text : errorMessage('network'));
        setPhase('error');
      });
    return () => {
      cancelled = true;
    };
  }, [code]);

  const join = async () => {
    setError('');
    const n = nick.trim();
    if (!n || [...n].length > 16) {
      setError(errorMessage('nickname_invalid'));
      return;
    }
    setBusy(true);
    try {
      localStorage.setItem(NICK_KEY, n);
      const res = await api.joinRoom(code, n);
      setRoomId(res.room_id);
      setPhase('in');
    } catch (e) {
      setError(e instanceof ApiError ? e.text : errorMessage('network'));
    } finally {
      setBusy(false);
    }
  };

  if (phase === 'in' && roomId) {
    return (
      <ToastProvider>
        <RoomApp roomId={roomId} onLeave={() => setPhase('join')} />
      </ToastProvider>
    );
  }

  return (
    <main className="page stack">
      <Link href="/" className="muted small">
        ← 回首頁
      </Link>
      <section className="card stack">
        <p className="muted small">房號</p>
        <div className="code-big">{code || '——'}</div>
        {phase === 'checking' && <p className="muted">正在確認房間…</p>}
        {phase === 'error' && (
          <>
            <div className="error-box">{error}</div>
            <button className="btn" onClick={() => location.reload()}>
              重新整理
            </button>
          </>
        )}
        {phase === 'join' && (
          <>
            <div className="field">
              <label htmlFor="nick">你的暱稱（1～16 字）</label>
              <input
                id="nick"
                className="input"
                value={nick}
                maxLength={24}
                placeholder="例如：小明"
                onChange={(e) => setNick(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && join()}
              />
            </div>
            {error && (
              <div className="error-box" role="alert">
                {error}
              </div>
            )}
            <button className="btn btn-primary btn-lg" disabled={busy} onClick={join}>
              {busy ? '加入中…' : '加入房間'}
            </button>
          </>
        )}
      </section>
    </main>
  );
}
