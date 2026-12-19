'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from '@/lib/errors';
import { feedback } from '@/lib/feedback';
import { CARD_IDS, markerToCard, type CardKey } from '@/lib/markers';
import { TEAM_META } from '@/lib/teams';
import { useRoomApi } from '@/lib/useRoom';
import CameraView, { type ScreenMarker } from '../CameraView';
import GameHud, { fmtSec } from '../GameHud';
import { useToast } from '../Toast';
import Scoreboard from './Scoreboard';

const HOLD_MS = 1000;
const testMarkers = (Object.keys(CARD_IDS) as CardKey[]).map((k) => ({ id: CARD_IDS[k], label: `卡 ${k}` }));
const ts = (s: string | null | undefined) => (s ? Date.parse(s) : 0);

export default function EnergyGame({ now }: { now: number }) {
  const { snapshot, act, onEvent, conn } = useRoomApi();
  const toast = useToast();
  const round = snapshot!.round!;
  const energy = round.energy!;
  const meId = snapshot!.me.member_id;
  const me = round.players.find((p) => p.member_id === meId);
  const playing = round.status === 'playing' && now >= ts(round.starts_at) && !!energy.target;
  const target = energy.target;
  const wave = energy.current_wave;
  const captured = energy.my_unit_captured;

  const [visible, setVisible] = useState<CardKey[]>([]);
  const visibleRef = useRef<CardKey[]>([]);
  const [hold, setHold] = useState<{ point: CardKey; wave: number; start: number } | null>(null);
  const [progress, setProgress] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const waveRef = useRef(wave);

  const cancel = useCallback(
    (msg: string) => {
      setHold(null);
      setProgress(0);
      toast(msg, 'bad', 1400);
    },
    [toast],
  );

  // 換波：上一波尚未完成的捕捉作廢
  useEffect(() => {
    if (waveRef.current !== wave) {
      waveRef.current = wave;
      if (hold) {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- 換波時取消捕捉
        cancel('已換下一波，捕捉取消');
      }
      if (target) {
        feedback('tick', 60);
        toast(`第 ${wave + 1} 波：目標據點 ${target}`, 'info', 1600);
      }
    }
  }, [wave, target, hold, cancel, toast]);

  // 隊友替本隊取得據點
  useEffect(
    () =>
      onEvent((e) => {
        if (e.kind !== 'capture' || e.data.round_id !== round.id) return;
        if (round.mode === 'team' && e.data.unit_key === round.my_unit_key && e.data.member_id !== meId) {
          feedback('team', 60);
          toast(`${e.data.name} 已替本隊取得這個據點`, 'team', 2200);
          setHold(null);
          setProgress(0);
        }
      }),
    [onEvent, round.id, round.mode, round.my_unit_key, meId, toast],
  );

  const submit = useCallback(
    async (point: CardKey, w: number) => {
      setSubmitting(true);
      const res = await act('capture', { wave: w, point });
      setSubmitting(false);
      if (res.ok) {
        feedback('capture', [60, 40, 120]);
        toast(`捕捉成功 +1　據點 ${point}`, 'good');
      } else {
        feedback('error');
        toast(res.reason === 'already_captured' && res.by_name ? `${res.by_name} 已替本隊取得這個據點` : errorMessage(res.reason), 'bad');
      }
    },
    [act, toast],
  );

  // 按住計時：本機需持續看見卡片且按住滿 1 秒
  useEffect(() => {
    if (!hold) return;
    let raf = 0;
    const loop = () => {
      const el = performance.now() - hold.start;
      if (!visibleRef.current.includes(hold.point)) {
        cancel('辨識不到據點卡，捕捉取消，請重新對準後按住');
        return;
      }
      if (el >= HOLD_MS) {
        setHold(null);
        setProgress(0);
        void submit(hold.point, hold.wave);
        return;
      }
      setProgress(el / HOLD_MS);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [hold, cancel, submit]);

  const onMarkers = useCallback((ms: ScreenMarker[]) => {
    const keys = ms.map((m) => markerToCard(m.id)).filter((k): k is CardKey => !!k).sort();
    if (keys.join() !== visibleRef.current.join()) {
      visibleRef.current = keys;
      setVisible(keys);
    }
  }, []);

  const startHold = (point: CardKey, at: number) => {
    if (conn !== 'online') return toast(errorMessage('network'), 'bad');
    if (!playing || captured || submitting) return;
    setHold({ point, wave, start: at });
  };
  const release = (at: number) => {
    if (hold && at - hold.start < HOLD_MS) cancel('已放開，請重新按住 1 秒');
  };

  const overlay = (m: ScreenMarker) => {
    const key = markerToCard(m.id);
    if (!key) return null;
    const isTarget = key === target;
    if (isTarget && playing && !captured) {
      const size = Math.max(96, m.size * 1.15);
      const r = size / 2 + 6;
      const circ = 2 * Math.PI * r;
      return (
        <button
          key={m.id}
          className="orb"
          style={{ left: m.center.x, top: m.center.y - m.size * 0.15, width: size, height: size }}
          aria-label={`按住 1 秒捕捉據點 ${key} 的能量球`}
          data-testid={`orb-${key}`}
          onPointerDown={(e) => {
            (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
            startHold(key, e.timeStamp);
          }}
          onPointerUp={(e) => release(e.timeStamp)}
          onPointerCancel={(e) => release(e.timeStamp)}
          onContextMenu={(e) => e.preventDefault()}
        >
          <svg className="orb-progress" viewBox={`0 0 ${size + 20} ${size + 20}`} width={size + 20} height={size + 20}>
            <circle cx={(size + 20) / 2} cy={(size + 20) / 2} r={r} fill="none" stroke="rgba(255,255,255,.25)" strokeWidth="6" />
            <circle
              cx={(size + 20) / 2}
              cy={(size + 20) / 2}
              r={r}
              fill="none"
              stroke="#fff"
              strokeWidth="6"
              strokeDasharray={circ}
              strokeDashoffset={circ * (1 - (hold?.point === key ? progress : 0))}
              transform={`rotate(-90 ${(size + 20) / 2} ${(size + 20) / 2})`}
            />
          </svg>
          <span className="sr-only">據點 {key}</span>
        </button>
      );
    }
    return (
      <div key={m.id} className="ring ring-off" style={{ left: m.center.x, top: m.center.y, width: m.size * 1.3, height: m.size * 1.3 }}>
        <span className="ring-center">{key}</span>
        <span className="ring-label">
          {isTarget && captured ? `據點 ${key}・本${round.mode === 'team' ? '隊' : '人'}已取得` : `據點 ${key}${target ? `（目標是 ${target}）` : ''}`}
        </span>
      </div>
    );
  };

  const waveRemain = ts(energy.wave_ends_at) - now;
  const myTeam = me?.team_index != null ? TEAM_META[me.team_index] : null;

  return (
    <div className="game">
      <GameHud label={`能量據點　第 ${wave + 1}/${energy.wave_count} 波`} endsAt={ts(round.ends_at)} now={now} />
      <div className="game-body">
        {me ? (
          <CameraView purpose="能量據點會用後鏡頭辨識場地裡的據點卡，並在卡片上顯示可以捕捉的能量球。" testMarkers={testMarkers} onMarkers={onMarkers}>
            {(markers) => markers.map(overlay)}
          </CameraView>
        ) : (
          <div className="page">
            <Scoreboard round={round} />
          </div>
        )}
      </div>
      <div className="game-foot">
        <div className="spread">
          <div>
            <div className="tiny muted">目前目標據點</div>
            <div className="target-big" data-testid="target">
              {target ?? '—'}
            </div>
          </div>
          <div className="grow small" style={{ textAlign: 'right' }}>
            {captured ? (
              <b className="good">本{round.mode === 'team' ? '隊' : '人'}已取得這一波，等待下一波</b>
            ) : me ? (
              visible.includes(target as CardKey) ? (
                <span>按住能量球 1 秒捕捉</span>
              ) : (
                <span className="muted">找到據點卡 {target} 並對準它</span>
              )
            ) : (
              <span className="muted">候補觀看中</span>
            )}
            <div className="tiny muted mono">本波剩 {fmtSec(waveRemain)}</div>
            {myTeam && (
              <div className="tiny" style={{ color: myTeam.color }}>
                {myTeam.glyph} {myTeam.name}　我捕捉 {me?.score ?? 0}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
