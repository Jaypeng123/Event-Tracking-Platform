'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { errorMessage } from '@/lib/errors';
import { feedback } from '@/lib/feedback';
import { BADGE_COUNT, markerToBadge } from '@/lib/markers';
import { playerColor, TEAM_META } from '@/lib/teams';
import type { RoundPlayer } from '@/lib/types';
import { useRoomApi } from '@/lib/useRoom';
import CameraView, { type ScreenMarker } from '../CameraView';
import GameHud from '../GameHud';
import { useToast } from '../Toast';
import Scoreboard from './Scoreboard';

const testMarkers = Array.from({ length: BADGE_COUNT }, (_, i) => ({ id: i + 1, label: `#${i + 1}` }));
const ts = (s: string | null | undefined) => (s ? Date.parse(s) : 0);

export default function BadgeGame({ now }: { now: number }) {
  const { snapshot, act, onEvent, conn } = useRoomApi();
  const toast = useToast();
  const round = snapshot!.round!;
  const meId = snapshot!.me.member_id;
  const me = round.players.find((p) => p.member_id === meId);
  const playing = round.status === 'playing' && now >= ts(round.starts_at);

  const byBadge = useMemo(() => new Map(round.players.filter((p) => p.badge_number).map((p) => [p.badge_number!, p])), [round.players]);
  const seq = useMemo(() => new Map([...round.players].sort((a, b) => a.join_seq - b.join_seq).map((p, i) => [p.member_id, i])), [round.players]);
  const colorOf = (p: RoundPlayer) => (round.mode === 'team' && p.team_index != null ? TEAM_META[p.team_index].color : playerColor(seq.get(p.member_id) ?? 0));

  const [pending, setPending] = useState<number | null>(null);
  const [hit, setHit] = useState<{ by: string; until: number; at: number } | null>(null);
  const [myCooldown, setMyCooldown] = useState(0);
  const localProtect = useRef(new Map<string, number>());
  const lastTagged = useRef(me?.times_tagged ?? 0);
  const lastHitAt = useRef(0);

  // 被標記：對方手機同步顯示
  useEffect(
    () =>
      onEvent((e) => {
        if (e.kind !== 'tag' || e.data.round_id !== round.id) return;
        const until = ts(e.data.protected_until as string);
        localProtect.current.set(e.data.target as string, until);
        if (e.data.target === meId) {
          lastHitAt.current = Date.now();
          setHit({ by: String(e.data.by_name), until, at: Date.now() });
          feedback('hurt', [120, 60, 120]);
        }
      }),
    [onEvent, meId, round.id],
  );

  // 後備：Realtime 漏收時，從快照的被標記次數發現
  useEffect(() => {
    if (!me) return;
    if (me.times_tagged > lastTagged.current && Date.now() - lastHitAt.current > 1500) {
       
      setHit({ by: '對手', until: ts(me.protected_until), at: Date.now() });
      feedback('hurt', [120, 60, 120]);
    }
    lastTagged.current = me.times_tagged;
  }, [me]);

  const myProtectedUntil = Math.max(ts(me?.protected_until), hit?.until ?? 0);
  const cooldownUntil = Math.max(ts(me?.cooldown_until), myCooldown);

  const tag = async (badge: number, target: RoundPlayer) => {
    if (pending != null) return;
    if (conn !== 'online') return toast(errorMessage('network'), 'bad');
    if (!playing) return toast(errorMessage('countdown'), 'bad');
    setPending(badge);
    const res = await act('tag', { badge });
    setPending(null);
    if (res.ok) {
      feedback('hit', 50);
      toast(`標記成功 +1　${target.nickname}`, 'good', 1400);
      setMyCooldown(ts(res.cooldown_until as string));
      localProtect.current.set(target.member_id, ts(res.protected_until as string));
    } else {
      feedback('error');
      toast(errorMessage(res.reason), 'bad', 1400);
      if (res.reason === 'protected') localProtect.current.set(target.member_id, ts(res.protected_until as string));
    }
  };

  const ring = (m: ScreenMarker) => {
    const badge = markerToBadge(m.id);
    const p = badge ? byBadge.get(badge) : undefined;
    // 只顯示已綁定本局玩家的徽章
    if (!p || !badge) return null;
    const protectedUntil = Math.max(ts(p.protected_until), localProtect.current.get(p.member_id) ?? 0);
    const isSelf = p.member_id === meId;
    const mate = round.mode === 'team' && p.team_index === me?.team_index && !isSelf;
    const prot = protectedUntil > now;
    const cooling = cooldownUntil > now;
    const live = !isSelf && !mate && !prot && playing;
    const c = colorOf(p);
    const size = Math.max(88, m.size * 1.7);
    const teamGlyph = round.mode === 'team' && p.team_index != null ? `${TEAM_META[p.team_index].glyph} ` : '';
    const status = isSelf ? '你自己' : mate ? '隊友' : prot ? `保護中 ${((protectedUntil - now) / 1000).toFixed(1)}s` : cooling ? '冷卻中' : '點擊標記';
    return (
      <button
        key={m.id}
        className={`ring ${live && !cooling ? 'ring-live' : 'ring-off'}`}
        style={{ left: m.center.x, top: m.center.y, width: size, height: size, ['--c' as string]: c }}
        disabled={!live || pending != null}
        aria-label={`${p.nickname}：${status}`}
        data-testid={`ring-${badge}`}
        onClick={() => (cooling ? toast(errorMessage('cooldown'), 'bad', 900) : tag(badge, p))}
      >
        <span className="ring-center">{pending === badge ? '…' : prot ? '🛡' : ''}</span>
        <span className="ring-label" style={{ ['--c' as string]: c }}>
          {teamGlyph}
          {p.nickname}・{status}
        </span>
      </button>
    );
  };

  const remainProtect = myProtectedUntil - now;
  const hitVisible = hit != null && now < hit.until;

  return (
    <div className="game">
      <GameHud label="光標對戰" endsAt={ts(round.ends_at)} now={now} />
      <div className="game-body">
        {me ? (
          <CameraView purpose="光標對戰會用後鏡頭辨識其他玩家的徽章，並在徽章位置顯示可點擊的光圈。" testMarkers={testMarkers}>
            {(markers) => markers.map(ring)}
          </CameraView>
        ) : (
          <div className="page">
            <Scoreboard round={round} statLabel={(p) => `標記 ${p.tags_made}・被標記 ${p.times_tagged}`} />
          </div>
        )}
        {hitVisible && hit && (
          <div className="flash" style={{ background: 'rgba(248,113,113,.38)' }} data-testid="tagged">
            <div className="big-msg" style={{ ['--c' as string]: '#f87171' }}>
              被 {hit.by} 標記
              {remainProtect > 0 && <div className="small">保護 {(remainProtect / 1000).toFixed(1)} 秒</div>}
            </div>
          </div>
        )}
      </div>
      {me && (
        <div className="game-foot stack" style={{ gap: 6 }}>
          <div className="spread small">
            <span>
              我的徽章 <b>#{me.badge_number}</b>
              {round.mode === 'team' && me.team_index != null && (
                <b style={{ color: TEAM_META[me.team_index].color }}>　{TEAM_META[me.team_index].glyph} {TEAM_META[me.team_index].name}</b>
              )}
            </span>
            <span>
              標記 <b className="mono">{me.tags_made}</b>　被標記 <b className="mono">{me.times_tagged}</b>
            </span>
          </div>
          {remainProtect > 0 ? (
            <div>
              <div className="tiny good">保護中 {(remainProtect / 1000).toFixed(1)} 秒</div>
              <div className="protect-bar">
                <i style={{ width: `${Math.min(100, (remainProtect / 3000) * 100)}%` }} />
              </div>
            </div>
          ) : (
            <div className="tiny muted">把鏡頭對準對手的徽章，點擊光圈標記。自己、隊友與保護中的徽章不計分。</div>
          )}
        </div>
      )}
    </div>
  );
}
