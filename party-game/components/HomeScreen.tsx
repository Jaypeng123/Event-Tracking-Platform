'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { isInAppBrowser, isLineBrowser } from '@/lib/browser';
import { ApiError, errorMessage } from '@/lib/errors';

const NICK_KEY = 'pg-nickname';

export default function HomeScreen() {
  const router = useRouter();
  const [nick, setNick] = useState('');
  const [code, setCode] = useState('');
  const [tab, setTab] = useState<'join' | 'create'>('join');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [rooms, setRooms] = useState<{ room_code: string; status: string; nickname: string; is_host: boolean }[]>([]);
  const [inApp, setInApp] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 只在瀏覽器讀取本機暱稱與環境
    setNick(localStorage.getItem(NICK_KEY) ?? '');
    setInApp(isInAppBrowser());
    api.myRooms().then(setRooms).catch(() => undefined);
  }, []);

  const go = async (kind: 'join' | 'create') => {
    setError('');
    const n = nick.trim();
    if (!n || [...n].length > 16) {
      setError(errorMessage('nickname_invalid'));
      return;
    }
    if (kind === 'join' && !/^\d{6}$/.test(code)) {
      setError('請輸入 6 位數房號。');
      return;
    }
    setBusy(true);
    try {
      localStorage.setItem(NICK_KEY, n);
      const res = kind === 'create' ? await api.createRoom(n) : await api.joinRoom(code, n);
      router.push(`/r/${res.room_code}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.text : errorMessage('network'));
      setBusy(false);
    }
  };

  return (
    <main className="page stack">
      <header className="spread">
        <div className="brand">
          <span className="brand-mark">光</span>
          <span>光訊派對</span>
        </div>
        <span className="muted small">2～15 人</span>
      </header>

      <section className="card stack">
        <h1 style={{ fontSize: '1.5rem' }}>用自己的手機，一起玩</h1>
        <p className="muted small">從 LINE 連結、QR Code 或房號加入，填暱稱就能開始。房主也可以一起參賽。</p>
        <div className="seg" role="group" aria-label="加入或建立">
          <button aria-pressed={tab === 'join'} onClick={() => setTab('join')}>
            加入房間
          </button>
          <button aria-pressed={tab === 'create'} onClick={() => setTab('create')}>
            建立房間
          </button>
        </div>
        <div className="field">
          <label htmlFor="nick">暱稱（1～16 字）</label>
          <input
            id="nick"
            className="input"
            value={nick}
            maxLength={24}
            autoComplete="nickname"
            placeholder="例如：小明"
            onChange={(e) => setNick(e.target.value)}
          />
        </div>
        {tab === 'join' && (
          <div className="field">
            <label htmlFor="code">房號</label>
            <input
              id="code"
              className="input input-code"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={6}
              value={code}
              placeholder="000000"
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            />
          </div>
        )}
        {error && <div className="error-box" role="alert">{error}</div>}
        <button className="btn btn-primary btn-lg btn-block" disabled={busy} onClick={() => go(tab)}>
          {busy ? '處理中…' : tab === 'join' ? '加入房間' : '建立房間'}
        </button>
      </section>

      {rooms.length > 0 && (
        <section className="card stack">
          <h2 className="section-title">回到房間</h2>
          {rooms.map((r) => (
            <Link key={r.room_code} href={`/r/${r.room_code}`} className="btn btn-block" style={{ justifyContent: 'space-between' }}>
              <span>房號 {r.room_code}</span>
              <span className="muted small">
                {r.nickname}
                {r.is_host ? '・房主' : ''}
              </span>
            </Link>
          ))}
        </section>
      )}

      {inApp && (
        <div className="notice">
          {isLineBrowser() ? '你正在 LINE 內建瀏覽器。' : '你正在 App 內建瀏覽器。'}
          鏡頭遊戲建議改用 Safari／Chrome。進房後可在大廳產生「續玩碼」，帶著原本的席位換瀏覽器。
        </div>
      )}

      <section className="card stack">
        <h2 className="section-title">三款遊戲</h2>
        <GameIntro glyph="◎" title="光標對戰" text="後鏡頭辨識玩家徽章，在畫面上點擊對方的光圈標記。需要列印徽章。" />
        <GameIntro glyph="✦" title="能量據點" text="場地貼三張據點卡，找到發光的據點、按住能量球 1 秒捕捉。需要列印據點卡。" />
        <GameIntro glyph="◈" title="360° 訊號解碼" text="手機全螢幕 3D 房間，轉動或滑動找符號，依私人線索拼出答案。不需相機。" />
        <div className="row-wrap">
          <Link className="btn btn-sm" href="/print/badges">
            列印徽章
          </Link>
          <Link className="btn btn-sm" href="/print/cards">
            列印據點卡
          </Link>
          <Link className="btn btn-sm" href="/resume">
            輸入續玩碼
          </Link>
        </div>
      </section>
    </main>
  );
}

function GameIntro({ glyph, title, text }: { glyph: string; title: string; text: string }) {
  return (
    <div className="row" style={{ alignItems: 'flex-start' }}>
      <span className="game-opt" style={{ padding: 0, border: 0, background: 'none' }}>
        <span className="glyph">{glyph}</span>
      </span>
      <div>
        <b>{title}</b>
        <p className="muted small" style={{ margin: 0 }}>
          {text}
        </p>
      </div>
    </div>
  );
}
