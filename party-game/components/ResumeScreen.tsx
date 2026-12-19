'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { ApiError, errorMessage } from '@/lib/errors';

/** 在 Safari／Chrome 輸入續玩碼，轉移原會話的成員席位 */
export default function ResumeScreen() {
  const router = useRouter();
  const params = useSearchParams();
  const [code, setCode] = useState(() => (params.get('code') ?? '').toUpperCase());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const auto = useRef(false);

  const redeem = useCallback(
    async (c: string) => {
      setBusy(true);
      setError('');
      try {
        const res = await api.redeemResumeCode(c);
        router.replace(`/r/${res.room_code}`);
      } catch (e) {
        setError(e instanceof ApiError ? e.text : errorMessage('network'));
        setBusy(false);
      }
    },
    [router],
  );

  useEffect(() => {
    if (!auto.current && /^[A-Z2-9]{8}$/.test(code)) {
      auto.current = true;
      void redeem(code);
    }
  }, [code, redeem]);

  return (
    <main className="page stack">
      <Link href="/" className="muted small">
        ← 回首頁
      </Link>
      <section className="card stack">
        <h1 style={{ fontSize: '1.3rem' }}>輸入續玩碼</h1>
        <p className="muted small">在原本的瀏覽器（例如 LINE）大廳按「改用 Safari／Chrome 開啟」取得 8 碼續玩碼。續玩碼 5 分鐘內有效、只能使用一次；成功後原瀏覽器會失去這個席位。</p>
        <input
          className="input input-code"
          value={code}
          maxLength={8}
          autoCapitalize="characters"
          placeholder="ABCD2345"
          onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8))}
        />
        {error && (
          <div className="error-box" role="alert">
            {error}
          </div>
        )}
        <button className="btn btn-primary btn-lg" disabled={busy || code.length !== 8} onClick={() => redeem(code)}>
          {busy ? '驗證中…' : '轉移席位並進入房間'}
        </button>
      </section>
    </main>
  );
}
