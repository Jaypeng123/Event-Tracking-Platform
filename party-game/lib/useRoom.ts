'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { api, newActionId } from './api';
import { HEARTBEAT_MS } from './config';
import { ApiError, FATAL_CODES } from './errors';
import { ensureSession, getSupabase } from './supabase';
import type { ActionResult, RoomEvent, Snapshot } from './types';

export type Conn = 'connecting' | 'online' | 'reconnecting';

export interface RoomApi {
  roomId: string;
  snapshot: Snapshot | null;
  conn: Conn;
  realtime: 'subscribed' | 'connecting' | 'failed';
  fatal: string | null;
  serverNow: () => number;
  refresh: () => Promise<void>;
  onEvent: (fn: (e: RoomEvent) => void) => () => void;
  act: (kind: string, payload: unknown) => Promise<ActionResult>;
  run: <T>(p: Promise<T>) => Promise<T | undefined>;
}

const Ctx = createContext<RoomApi | null>(null);
export const RoomProvider = Ctx.Provider;
export function useRoomApi(): RoomApi {
  const v = useContext(Ctx);
  if (!v) throw new Error('RoomProvider missing');
  return v;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const t = (s: string | null | undefined) => (s ? Date.parse(s) : NaN);

/**
 * 房間同步：
 * - 快照以資料庫為準且帶版本號；較舊的快照直接丟棄。
 * - Realtime 只廣播已確認的狀態（含版本號）；收到後重新抓快照，並把事件交給畫面做即時回饋。
 * - 心跳每 2.5 秒回報在線並帶回最新版本號；若版本落後（漏收廣播）就補抓快照，因此 Realtime 斷線時仍能運作。
 * - 依伺服器時間的邊界（開始、結束、換波、截止）主動呼叫 tick，讓房主離線時也會推進。
 */
export function useRoom(roomId: string): RoomApi {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [conn, setConn] = useState<Conn>('connecting');
  const [realtime, setRealtime] = useState<RoomApi['realtime']>('connecting');
  const [fatal, setFatal] = useState<string | null>(null);

  const versionRef = useRef(0);
  const offsetRef = useRef(0);
  const samplesRef = useRef<{ rtt: number; off: number }[]>([]);
  const inflight = useRef(false);
  const dirty = useRef(false);
  const listeners = useRef(new Set<(e: RoomEvent) => void>());
  const seen = useRef(new Set<number>());
  const connRef = useRef<Conn>('connecting');
  const snapRef = useRef<Snapshot | null>(null);
  const fatalRef = useRef<string | null>(null);

  const setConnBoth = useCallback((c: Conn) => {
    connRef.current = c;
    setConn(c);
  }, []);

  const noteClock = useCallback((serverNow: string, t0: number, t1: number) => {
    const s = samplesRef.current;
    s.push({ rtt: t1 - t0, off: Date.parse(serverNow) - (t0 + t1) / 2 });
    if (s.length > 10) s.shift();
    // 取往返時間最短的樣本，誤差最小
    offsetRef.current = s.reduce((best, x) => (x.rtt < best.rtt ? x : best), s[0]).off;
  }, []);

  const serverNow = useCallback(() => Date.now() + offsetRef.current, []);

  const handleError = useCallback(
    (e: unknown) => {
      const code = e instanceof ApiError ? e.code : 'network';
      if (FATAL_CODES.has(code)) {
        fatalRef.current = code;
        setFatal(code);
      } else if (code === 'network') {
        setConnBoth('reconnecting');
      }
    },
    [setConnBoth],
  );

  const fetchSnapshot = useCallback(async () => {
    if (fatalRef.current) return;
    if (inflight.current) {
      dirty.current = true;
      return;
    }
    inflight.current = true;
    try {
      do {
        dirty.current = false;
        const t0 = Date.now();
        const s = await api.snapshot(roomId);
        noteClock(s.server_now, t0, Date.now());
        if (s.version >= versionRef.current) {
          versionRef.current = s.version;
          snapRef.current = s;
          setSnapshot(s);
        }
        setConnBoth('online');
      } while (dirty.current);
    } catch (e) {
      handleError(e);
    } finally {
      inflight.current = false;
    }
  }, [roomId, noteClock, handleError, setConnBoth]);

  // Realtime 私人頻道
  useEffect(() => {
    let channel: RealtimeChannel | null = null;
    let cancelled = false;
    (async () => {
      try {
        await ensureSession();
        const sb = getSupabase();
        await sb.realtime.setAuth();
        if (cancelled) return;
        channel = sb.channel(`room:${roomId}`, { config: { private: true } });
        channel.on('broadcast', { event: 'state' }, ({ payload }) => {
          const e = payload as RoomEvent;
          if (typeof e?.v !== 'number' || seen.current.has(e.v)) return;
          seen.current.add(e.v);
          if (seen.current.size > 500) seen.current = new Set([...seen.current].slice(-200));
          listeners.current.forEach((fn) => fn(e));
          // 較新的版本才需要補抓；舊事件只用來做回饋
          if (e.v > versionRef.current) void fetchSnapshot();
        });
        channel.subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            setRealtime('subscribed');
            void fetchSnapshot();
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
            setRealtime('failed');
          }
        });
      } catch {
        setRealtime('failed');
      }
    })();
    return () => {
      cancelled = true;
      if (channel) void getSupabase().removeChannel(channel);
    };
  }, [roomId, fetchSnapshot]);

  // 心跳＋版本檢查
  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    let n = 0;
    const beat = async () => {
      if (fatalRef.current) return;
      try {
        const t0 = Date.now();
        const h = await api.heartbeat(roomId);
        noteClock(h.server_now, t0, Date.now());
        const wasReconnecting = connRef.current !== 'online';
        setConnBoth('online');
        n++;
        // 版本落後、剛恢復連線、或在大廳時定期刷新在線狀態
        const lobbyRefresh = snapRef.current?.room.status === 'lobby' && n % 3 === 0;
        if (h.v > versionRef.current || wasReconnecting || lobbyRefresh || n % 6 === 0) void fetchSnapshot();
      } catch (e) {
        handleError(e);
      }
      if (!stop) timer = setTimeout(beat, document.hidden ? 5000 : HEARTBEAT_MS);
    };
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 掛載時向資料庫取得第一份快照（非同步）
    void fetchSnapshot();
    void beat();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [roomId, fetchSnapshot, handleError, noteClock, setConnBoth]);

  // 回前景、網路恢復時重新同步
  useEffect(() => {
    const onVisible = () => {
      if (!document.hidden) {
        void fetchSnapshot();
        void api.heartbeat(roomId).catch(handleError);
      }
    };
    const onOffline = () => setConnBoth('reconnecting');
    const onOnline = () => void fetchSnapshot();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    window.addEventListener('pageshow', onOnline);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('pageshow', onOnline);
    };
  }, [roomId, fetchSnapshot, handleError, setConnBoth]);

  // 依伺服器時間邊界觸發推進（冪等，任何在線玩家都可觸發）
  useEffect(() => {
    const r = snapshot?.round;
    if (!r) return;
    const now = serverNow();
    const times = [
      t(r.starts_at),
      t(r.ends_at),
      t(r.energy?.wave_ends_at),
      r.decode && !r.decode.revealed_at ? t(r.decode.deadline_at) : NaN,
      t(r.decode?.next_at),
      t(r.decode?.opens_at),
    ].filter((x) => Number.isFinite(x) && x > now - 400);
    if (!times.length) return;
    const next = Math.min(...times);
    const delay = Math.max(0, next - now) + 80 + Math.random() * 250;
    const timer = setTimeout(async () => {
      try {
        await api.tick(roomId);
      } catch (e) {
        handleError(e);
      }
      void fetchSnapshot();
    }, delay);
    return () => clearTimeout(timer);
  }, [snapshot, roomId, serverNow, fetchSnapshot, handleError]);

  const onEvent = useCallback((fn: (e: RoomEvent) => void) => {
    listeners.current.add(fn);
    return () => {
      listeners.current.delete(fn);
    };
  }, []);

  /** 送出遊戲操作：同一事件 ID 在網路失敗時重試，後端回傳原判定；重連中暫停送出新操作 */
  const act = useCallback(
    async (kind: string, payload: unknown): Promise<ActionResult> => {
      const round = snapRef.current?.round;
      if (!round) return { ok: false, reason: 'round_over' };
      if (connRef.current !== 'online') return { ok: false, reason: 'network' };
      const id = newActionId();
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          const res = await api.submitAction(roomId, round.id, id, kind, payload);
          void fetchSnapshot();
          return res;
        } catch (e) {
          const code = e instanceof ApiError ? e.code : 'network';
          if (code !== 'network') {
            handleError(e);
            return { ok: false, reason: code };
          }
          setConnBoth('reconnecting');
          await sleep(250 * (attempt + 1));
        }
      }
      return { ok: false, reason: 'network' };
    },
    [roomId, fetchSnapshot, handleError, setConnBoth],
  );

  /** 執行大廳操作；錯誤統一處理後回傳 undefined */
  const run = useCallback(
    async <T,>(p: Promise<T>): Promise<T | undefined> => {
      try {
        const v = await p;
        void fetchSnapshot();
        return v;
      } catch (e) {
        handleError(e);
        throw e;
      }
    },
    [fetchSnapshot, handleError],
  );

  return { roomId, snapshot, conn, realtime, fatal, serverNow, refresh: fetchSnapshot, onEvent, act, run };
}

/** 依伺服器時間每 200ms 更新一次的計時器 */
export function useServerClock(serverNow: () => number, intervalMs = 200): number {
  const [now, setNow] = useState(() => serverNow());
  useEffect(() => {
    const id = setInterval(() => setNow(serverNow()), intervalMs);
    return () => clearInterval(id);
  }, [serverNow, intervalMs]);
  return now;
}
