'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { TEST_MODE } from '@/lib/config';
import { isAndroid, isInAppBrowser, isIOS, isLineBrowser } from '@/lib/browser';
import { markerSvg } from '@/lib/markers';
import { avgSide, centroid, coverTransform, scalePts, type Pt } from '@/lib/vision/geometry';

export interface ScreenMarker {
  id: number;
  center: Pt;
  size: number;
  corners: Pt[];
}

type CamState = 'primer' | 'starting' | 'running' | 'denied' | 'unavailable' | 'paused';

const LOST_MS = 350;
const MAX_DIM = 640;

let permissionGrantedThisSession = false;

/**
 * 後鏡頭畫面＋方形標記辨識。影像只在本機處理，不錄製、不上傳、不傳給其他玩家。
 * 離開畫面或頁面進入背景時關閉影像串流。
 */
export default function CameraView({
  purpose,
  testMarkers = [],
  onFrame,
  onMarkers,
  children,
  compact = false,
}: {
  purpose: string;
  testMarkers?: { id: number; label: string }[];
  onFrame?: () => void;
  /** 每次辨識結果更新時呼叫（畫面座標） */
  onMarkers?: (markers: ScreenMarker[]) => void;
  children: (markers: ScreenMarker[], box: { w: number; h: number }) => ReactNode;
  compact?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [state, setState] = useState<CamState>(TEST_MODE ? 'running' : 'primer');
  const [errorDetail, setErrorDetail] = useState('');
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [markers, setMarkers] = useState<ScreenMarker[]>([]);
  const [simulated, setSimulated] = useState<number[]>([]);
  const onFrameRef = useRef(onFrame);
  const onMarkersRef = useRef(onMarkers);
  useEffect(() => {
    onFrameRef.current = onFrame;
    onMarkersRef.current = onMarkers;
  }, [onFrame, onMarkers]);

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  const start = useCallback(async () => {
    if (TEST_MODE) {
      setState('running');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || !window.isSecureContext) {
      setState('unavailable');
      setErrorDetail(!window.isSecureContext ? '需要 HTTPS 才能使用相機。' : '這個瀏覽器不支援相機。');
      return;
    }
    setState('starting');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      stop();
      streamRef.current = stream;
      const v = videoRef.current;
      if (v) {
        v.srcObject = stream;
        await v.play().catch(() => undefined);
      }
      permissionGrantedThisSession = true;
      setState('running');
    } catch (e) {
      const name = (e as DOMException)?.name;
      if (name === 'NotAllowedError' || name === 'SecurityError') setState('denied');
      else {
        setState('unavailable');
        setErrorDetail(name === 'NotFoundError' || name === 'OverconstrainedError' ? '找不到可用的後鏡頭。' : `相機無法啟動（${name ?? '未知錯誤'}）。`);
      }
    }
  }, [stop]);

  // 已授權過就直接開啟，否則先顯示用途說明
  useEffect(() => {
    if (TEST_MODE) return;
    let cancelled = false;
    (async () => {
      let granted = permissionGrantedThisSession;
      try {
        const p = await navigator.permissions?.query({ name: 'camera' as PermissionName });
        if (p?.state === 'granted') granted = true;
      } catch {
        /* Safari 舊版不支援 */
      }
      if (!cancelled && granted) void start();
    })();
    return () => {
      cancelled = true;
      stop();
    };
  }, [start, stop]);

  // 背景時關閉串流，回前景提示恢復
  useEffect(() => {
    if (TEST_MODE) return;
    const onVis = () => {
      if (document.hidden && streamRef.current) {
        stop();
        setState('paused');
      }
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', stop);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pagehide', stop);
    };
  }, [stop]);

  // 尺寸（旋轉時重新對齊）
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const update = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    window.addEventListener('orientationchange', update);
    return () => {
      ro.disconnect();
      window.removeEventListener('orientationchange', update);
    };
  }, []);

  // 辨識迴圈
  useEffect(() => {
    if (state !== 'running' || TEST_MODE) return;
    let worker: Worker | null = null;
    let fallback: { detect: (img: ImageData) => { id: number; corners: Pt[] }[] } | null = null;
    let raf = 0;
    let busy = false;
    let seq = 0;
    let lastSent = 0;
    let frameReported = false;
    let k = 1;
    const tracked = new Map<number, { corners: Pt[]; seen: number }>();
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    const publish = (list: { id: number; corners: Pt[] }[], scale: number) => {
      const now = performance.now();
      for (const m of list) tracked.set(m.id, { corners: scalePts(m.corners, scale), seen: now });
      for (const [id, t] of tracked) if (now - t.seen > LOST_MS) tracked.delete(id);
      const v = videoRef.current;
      const el = boxRef.current;
      if (!v || !el || !v.videoWidth) return;
      const tf = coverTransform({ w: v.videoWidth, h: v.videoHeight }, { w: el.clientWidth, h: el.clientHeight });
      setMarkers(
        [...tracked.entries()].map(([id, t]) => {
          const corners = t.corners.map(tf.map);
          return { id, corners, center: centroid(corners), size: avgSide(corners) };
        }),
      );
      if (!frameReported) {
        frameReported = true;
        onFrameRef.current?.();
      }
    };

    try {
      worker = new Worker(new URL('../lib/vision/detector.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (e: MessageEvent<{ seq: number; markers: { id: number; corners: Pt[] }[] }>) => {
        busy = false;
        publish(e.data.markers, k);
      };
      worker.onerror = () => {
        worker?.terminate();
        worker = null;
        busy = false;
      };
    } catch {
      worker = null;
    }

    const loop = (ts: number) => {
      raf = requestAnimationFrame(loop);
      const v = videoRef.current;
      if (!v || v.readyState < 2 || !v.videoWidth || busy || !ctx || ts - lastSent < 45) return;
      lastSent = ts;
      k = Math.min(1, MAX_DIM / Math.max(v.videoWidth, v.videoHeight));
      const w = Math.round(v.videoWidth * k);
      const h = Math.round(v.videoHeight * k);
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      ctx.drawImage(v, 0, 0, w, h);
      const img = ctx.getImageData(0, 0, w, h);
      if (worker) {
        busy = true;
        worker.postMessage({ seq: ++seq, width: w, height: h, buffer: img.data.buffer }, [img.data.buffer]);
      } else {
        if (!fallback) {
          void import('@/lib/markers').then(({ AR, DICTIONARY, ALL_MARKER_IDS }) => {
            const d = new AR.Detector({ dictionaryName: DICTIONARY, maxHammingDistance: 5 });
            const allowed = new Set(ALL_MARKER_IDS);
            fallback = { detect: (im) => d.detect(im).filter((m) => allowed.has(m.id)) };
          });
          return;
        }
        publish(fallback.detect(img), k);
      }
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      worker?.terminate();
      setMarkers([]);
    };
  }, [state]);

  // 測試模式：模擬標記放在固定位置
  const simMarkers: ScreenMarker[] = useMemo(
    () =>
      TEST_MODE
        ? simulated.map((id, i) => {
            const size = Math.min(box.w, box.h) * 0.26;
            const cx = box.w * (0.3 + 0.4 * (i % 2));
            const cy = box.h * (0.32 + 0.28 * Math.floor(i / 2));
            const hs = size / 2;
            const corners = [
              { x: cx - hs, y: cy - hs },
              { x: cx + hs, y: cy - hs },
              { x: cx + hs, y: cy + hs },
              { x: cx - hs, y: cy + hs },
            ];
            return { id, center: { x: cx, y: cy }, size, corners };
          })
        : [],
    [simulated, box],
  );
  useEffect(() => {
    // 測試模式沒有真實影像：開啟即視為已取得畫面
    if (TEST_MODE) onFrameRef.current?.();
  }, [simulated]);

  const shown = TEST_MODE ? simMarkers : markers;
  useEffect(() => {
    if (state === 'running') onMarkersRef.current?.(shown);
  }, [shown, state]);

  return (
    <div className={`camera ${compact ? 'camera-compact' : ''}`} ref={boxRef}>
      {!TEST_MODE && <video ref={videoRef} className="camera-video" playsInline muted autoPlay aria-label="相機畫面" />}
      {TEST_MODE && (
        <div className="camera-sim" aria-hidden>
          {simMarkers.map((m) => (
            <div
              key={m.id}
              className="sim-marker"
              style={{ left: m.center.x - m.size / 2, top: m.center.y - m.size / 2, width: m.size, height: m.size }}
              dangerouslySetInnerHTML={{ __html: markerSvg(m.id) }}
            />
          ))}
        </div>
      )}
      {state === 'running' && <div className="camera-overlay">{children(shown, box)}</div>}

      {state !== 'running' && (
        <div className="camera-panel" role="dialog" aria-live="polite">
          {state === 'primer' && (
            <>
              <div className="camera-icon" aria-hidden>
                ◎
              </div>
              <h3>需要使用相機</h3>
              <p>{purpose}</p>
              <p className="muted small">畫面只在你的手機上辨識，不會錄影、上傳或傳給其他玩家。</p>
              <button className="btn btn-primary btn-lg" onClick={() => void start()}>
                開啟後鏡頭
              </button>
            </>
          )}
          {state === 'starting' && <p>正在開啟相機…請在瀏覽器詢問時選擇「允許」。</p>}
          {state === 'paused' && (
            <>
              <h3>鏡頭已暫停</h3>
              <p>離開畫面時會自動關閉鏡頭。</p>
              <button className="btn btn-primary btn-lg" onClick={() => void start()}>
                恢復鏡頭
              </button>
            </>
          )}
          {(state === 'denied' || state === 'unavailable') && (
            <CameraHelp denied={state === 'denied'} detail={errorDetail} onRetry={() => void start()} />
          )}
        </div>
      )}

      {TEST_MODE && testMarkers.length > 0 && (
        <div className="sim-panel" aria-label="測試模式：模擬標記">
          <span className="small">測試模式</span>
          {testMarkers.map((t) => (
            <button
              key={t.id}
              className={`chip ${simulated.includes(t.id) ? 'chip-on' : ''}`}
              data-testid={`sim-${t.id}`}
              onClick={() => setSimulated((s) => (s.includes(t.id) ? s.filter((x) => x !== t.id) : [...s, t.id]))}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function CameraHelp({ denied, detail, onRetry }: { denied: boolean; detail?: string; onRetry: () => void }) {
  const inApp = isInAppBrowser();
  return (
    <div className="camera-help">
      <h3>{denied ? '相機權限被拒絕' : '無法使用相機'}</h3>
      {detail && <p>{detail}</p>}
      {denied && isIOS() && <p className="small">iPhone：設定 → Safari → 相機 → 允許；或點網址列左側「ㄚA／大小」→ 網站設定 → 相機。</p>}
      {denied && isAndroid() && <p className="small">Android：點網址列左側的鎖頭 → 權限 → 相機 → 允許，再按重試。</p>}
      {inApp && (
        <p className="small warn">
          {isLineBrowser() ? 'LINE 內建瀏覽器' : 'App 內建瀏覽器'}可能無法使用相機。請在大廳的「改用 Safari／Chrome 開啟」產生續玩碼，換到 Safari 或 Chrome
          繼續。
        </p>
      )}
      <button className="btn btn-primary" onClick={onRetry}>
        重試
      </button>
      <p className="small muted">若仍無法使用，全房可以回大廳改玩不需要相機的「360° 訊號解碼」。</p>
    </div>
  );
}
