'use client';

import { useRef, useState } from 'react';
import { api } from '@/lib/api';
import { ApiError } from '@/lib/errors';
import { feedback } from '@/lib/feedback';
import { BADGE_COUNT, CARD_IDS, markerToBadge, markerToCard, type CardKey } from '@/lib/markers';
import { useRoomApi } from '@/lib/useRoom';
import CameraView from './CameraView';
import { useToast } from './Toast';

const badgeTestMarkers = Array.from({ length: BADGE_COUNT }, (_, i) => ({ id: i + 1, label: `#${i + 1}` }));
const cardTestMarkers = (Object.keys(CARD_IDS) as CardKey[]).map((k) => ({ id: CARD_IDS[k], label: k }));

/** 開局前的裝置／道具檢查：徽章測試掃描、相機確認、房主逐張測試據點卡 */
export default function DeviceCheck() {
  const { snapshot, roomId, refresh } = useRoomApi();
  const toast = useToast();
  const s = snapshot!;
  const me = s.members.find((m) => m.is_me)!;
  const [open, setOpen] = useState<null | 'badge' | 'camera' | 'cards'>(null);
  const sent = useRef(new Set<string>());

  const report = async (kind: string, value?: string) => {
    const key = `${kind}:${value ?? ''}`;
    if (sent.current.has(key)) return;
    sent.current.add(key);
    try {
      await api.reportCheck(roomId, kind, value);
      await refresh();
      return true;
    } catch (e) {
      sent.current.delete(key);
      toast(e instanceof ApiError ? e.text : '回報失敗', 'bad');
      return false;
    }
  };

  const game = s.room.game;
  const cards = s.room.card_checks ?? {};

  return (
    <div className="stack">
      {game === 'badge' && me.in_roster && (
        <div className="spread">
          <span className="small">
            徽章測試掃描 {me.badge_number ? `（你的徽章 #${me.badge_number}）` : ''}
            {me.badge_scan_ok && <b className="good"> ✓ 完成</b>}
          </span>
          <button className="btn btn-sm" data-testid="check-badge" onClick={() => setOpen(open === 'badge' ? null : 'badge')}>
            {open === 'badge' ? '關閉' : me.badge_scan_ok ? '再測一次' : '開始測試'}
          </button>
        </div>
      )}
      {game === 'energy' && me.in_roster && (
        <div className="spread">
          <span className="small">
            相機確認 {me.camera_ok && <b className="good">✓ 可用</b>}
          </span>
          <button className="btn btn-sm" data-testid="check-camera" onClick={() => setOpen(open === 'camera' ? null : 'camera')}>
            {open === 'camera' ? '關閉' : me.camera_ok ? '再測一次' : '確認相機'}
          </button>
        </div>
      )}
      {game === 'energy' && s.me.is_host && (
        <div className="spread">
          <span className="small row-wrap">
            據點卡測試：
            {(Object.keys(CARD_IDS) as CardKey[]).map((k) => (
              <span key={k} className={`pill ${cards[k] ? 'pill-good' : 'pill-warn'}`}>
                {k} {cards[k] ? '✓' : '未測'}
              </span>
            ))}
          </span>
          <div className="row">
            {Object.keys(cards).length > 0 && (
              <button className="btn btn-sm btn-ghost" onClick={() => void report('reset_cards').then(() => sent.current.clear())}>
                重測
              </button>
            )}
            <button className="btn btn-sm" data-testid="check-cards" onClick={() => setOpen(open === 'cards' ? null : 'cards')}>
              {open === 'cards' ? '關閉' : '逐張掃描'}
            </button>
          </div>
        </div>
      )}

      {open && (
        <CameraView
          compact
          purpose={
            open === 'badge'
              ? '用後鏡頭掃一張徽章，確認你的手機能辨識。'
              : open === 'cards'
                ? '依序用後鏡頭掃描據點卡 A、B、C，確認三張都能被辨識。'
                : '確認後鏡頭能正常開啟。'
          }
          testMarkers={open === 'badge' ? badgeTestMarkers : open === 'cards' ? cardTestMarkers : []}
          onFrame={
            open === 'camera'
              ? () =>
                  void report('camera').then((ok) => {
                    if (ok) {
                      toast('相機可用 ✓', 'good');
                      setOpen(null);
                    }
                  })
              : undefined
          }
          onMarkers={(markers) => {
            for (const m of markers) {
              if (open === 'badge') {
                const b = markerToBadge(m.id);
                if (b) {
                  void report('badge_scan', String(b)).then((ok) => {
                    if (ok) {
                      feedback('hit', 40);
                      toast(`可讀取徽章 #${b} ✓`, 'good');
                      setOpen(null);
                    }
                  });
                }
              } else if (open === 'cards') {
                const c = markerToCard(m.id);
                if (c && !cards[c]) {
                  void report('card', c).then((ok) => {
                    if (ok) {
                      feedback('capture', 40);
                      toast(`據點卡 ${c} 可辨識 ✓`, 'good');
                    }
                  });
                }
              }
            }
          }}
        >
          {(markers) =>
            markers.map((m) => {
              const label = markerToBadge(m.id) ? `徽章 #${markerToBadge(m.id)}` : `據點 ${markerToCard(m.id)}`;
              return (
                <div key={m.id} className="ring ring-off" style={{ left: m.center.x, top: m.center.y, width: m.size * 1.3, height: m.size * 1.3 }}>
                  <span className="ring-label">{label}</span>
                </div>
              );
            })
          }
        </CameraView>
      )}
    </div>
  );
}
