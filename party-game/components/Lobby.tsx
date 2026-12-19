'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import QRCode from 'qrcode';
import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { copyText, externalBrowserUrl, isInAppBrowser, isLineBrowser } from '@/lib/browser';
import { MAX_MEMBERS } from '@/lib/config';
import { ApiError } from '@/lib/errors';
import { TEAM_META } from '@/lib/teams';
import type { Game, Member, Snapshot } from '@/lib/types';
import { useRoomApi } from '@/lib/useRoom';
import DeviceCheck from './DeviceCheck';
import { TeamTag } from './Icons';
import { useToast } from './Toast';

export const GAME_INFO: Record<Game, { name: string; glyph: string; desc: string; needs: string }> = {
  badge: {
    name: '光標對戰',
    glyph: '◎',
    desc: '後鏡頭辨識對方徽章，點擊光圈標記。',
    needs: '每位出賽者需要一張印刷徽章（或用另一個螢幕顯示），並完成一次測試掃描。',
  },
  energy: {
    name: '能量據點',
    glyph: '✦',
    desc: '找到點亮的據點卡，按住能量球 1 秒捕捉。',
    needs: '需要三張據點卡 A／B／C 貼在場地內，房主逐張測試掃描；每位出賽者確認相機可用。',
  },
  decode: {
    name: '360° 訊號解碼',
    glyph: '◈',
    desc: '轉動或滑動 3D 房間找符號，依私人線索解碼。',
    needs: '不需相機或道具，坐著就能玩。',
  },
};

export default function Lobby() {
  const { snapshot, roomId, run } = useRoomApi();
  const toast = useToast();
  const router = useRouter();
  const s = snapshot!;
  const isHost = s.me.is_host;
  const roster = s.members.filter((m) => m.in_roster);
  const meMember = s.members.find((m) => m.is_me)!;

  const act = async (p: Promise<unknown>) => {
    try {
      await run(p);
    } catch (e) {
      toast(e instanceof ApiError ? e.text : '操作失敗，請再試一次', 'bad');
    }
  };

  const leave = async () => {
    if (!confirm('確定要離開房間嗎？')) return;
    await act(api.leave(roomId));
    router.push('/');
  };

  return (
    <main className="page stack" style={{ paddingBottom: 0 }}>
      <header className="spread">
        <div className="brand">
          <span className="brand-mark">光</span>
          <span>房號 {s.room.code}</span>
        </div>
        <button className="btn btn-sm btn-ghost" onClick={leave}>
          離開
        </button>
      </header>

      <Invite code={s.room.code} count={s.members.length} />

      <div className="stats" aria-label="人數狀態">
        <div className="stat">
          <b>
            {s.members.length}
            <small className="muted">/{MAX_MEMBERS}</small>
          </b>
          <span>房間人數</span>
        </div>
        <div className="stat">
          <b>{s.room.planned_players}</b>
          <span>預計出賽</span>
        </div>
        <div className="stat">
          <b className={roster.length !== s.room.planned_players ? 'warn' : ''}>{roster.length}</b>
          <span>已選出賽</span>
        </div>
        <div className="stat">
          <b>{roster.filter((m) => m.ready).length}</b>
          <span>已準備</span>
        </div>
      </div>

      <Settings snapshot={s} act={act} />

      <section className="card stack">
        <div className="spread">
          <h2 className="section-title" style={{ margin: 0 }}>
            成員與出賽名單
          </h2>
          {isHost && s.room.mode === 'team' && (
            <button className="btn btn-sm" onClick={() => act(api.balanceTeams(roomId))}>
              平均分隊
            </button>
          )}
        </div>
        {isHost && <p className="tiny muted">勾選＝出賽，未勾選＝候補（可看比分與計時）。修改名單或分隊會清除所有人的準備狀態。</p>}
        {s.room.mode === 'team' && <TeamSummary snapshot={s} />}
        <div className="members">
          {s.members.map((m) => (
            <MemberRow key={m.id} m={m} s={s} act={act} />
          ))}
        </div>
        {s.warnings.map((w) => (
          <div key={w.code} className="notice">
            {w.text}
          </div>
        ))}
      </section>

      <section className="card stack">
        <h2 className="section-title" style={{ margin: 0 }}>
          裝置與道具
        </h2>
        <p className="small muted">{GAME_INFO[s.room.game].needs}</p>
        {s.room.game === 'badge' && (
          <div className="row-wrap">
            <Link className="btn btn-sm" href="/print/badges" target="_blank">
              列印 15 張徽章
            </Link>
            <Link className="btn btn-sm" href="/print/badges?show=1" target="_blank">
              用螢幕顯示徽章
            </Link>
          </div>
        )}
        {s.room.game === 'energy' && (
          <div className="row-wrap">
            <Link className="btn btn-sm" href="/print/cards" target="_blank">
              列印據點卡 A／B／C
            </Link>
          </div>
        )}
        {s.room.game !== 'decode' && <DeviceCheck />}
        {s.room.game === 'decode' && <p className="small good">✓ 不需要裝置檢查</p>}
      </section>

      <BrowserSwitch />

      <div className="dock stack">
        {s.blockers.length > 0 && (
          <div className="card card-tight blockers" aria-label="開始前缺少的條件">
            <b className="small">開始前還需要：</b>
            <ul>
              {s.blockers.map((b) => (
                <li key={b.code + b.text}>
                  {b.text}
                  {b.names.length > 0 && <span className="muted">：{b.names.join('、')}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="row">
          {meMember.in_roster ? (
            <button
              className={`btn btn-lg grow ${meMember.ready ? '' : 'btn-accent'}`}
              data-testid="ready"
              onClick={() => act(api.setReady(roomId, !meMember.ready))}
            >
              {meMember.ready ? '取消準備' : '我準備好了'}
            </button>
          ) : (
            <div className="grow small muted">你是候補，本局會看到計時與比分。</div>
          )}
          {isHost && (
            <button
              className="btn btn-primary btn-lg grow"
              data-testid="start"
              disabled={s.blockers.length > 0}
              onClick={() => act(api.startRound(roomId))}
            >
              開始
            </button>
          )}
        </div>
        {!isHost && <p className="tiny muted center">等待房主開始</p>}
      </div>
    </main>
  );
}

function Invite({ code, count }: { code: string; count: number }) {
  const toast = useToast();
  const [url, setUrl] = useState('');
  const [qr, setQr] = useState('');
  const [open, setOpen] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 需要瀏覽器網址
    setUrl(`${location.origin}/r/${code}`);
  }, [code]);
  useEffect(() => {
    if (!url) return;
    QRCode.toString(url, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' }).then(setQr).catch(() => setQr(''));
  }, [url]);
  const share = async () => {
    const text = `來玩光訊派對！房號 ${code}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: '光訊派對', text, url });
        return;
      } catch {
        /* 使用者取消 */
      }
    }
    if (await copyText(`${text} ${url}`)) toast('已複製邀請網址', 'good');
  };
  return (
    <section className="card stack">
      <div className="spread">
        <div>
          <div className="tiny muted">邀請房號</div>
          <div className="code-big" data-testid="room-code">
            {code}
          </div>
        </div>
        <div className="stack" style={{ gap: 6 }}>
          <button className="btn btn-sm" onClick={async () => (await copyText(url)) && toast('已複製邀請網址', 'good')}>
            複製連結
          </button>
          <button className="btn btn-sm" onClick={() => setOpen((o) => !o)}>
            {open ? '收起 QR' : '邀請 QR'}
          </button>
        </div>
      </div>
      {open && qr && <div className="qr" dangerouslySetInnerHTML={{ __html: qr }} aria-label="邀請 QR Code" />}
      <div className="row-wrap">
        <button className="btn btn-sm" onClick={share}>
          分享
        </button>
        <a
          className="btn btn-sm"
          href={`https://line.me/R/share?text=${encodeURIComponent(`來玩光訊派對！房號 ${code}\n${url}`)}`}
          target="_blank"
          rel="noreferrer"
        >
          用 LINE 傳送
        </a>
        <span className="tiny muted">
          {count}/{MAX_MEMBERS} 人
        </span>
      </div>
    </section>
  );
}

function Settings({ snapshot: s, act }: { snapshot: Snapshot; act: (p: Promise<unknown>) => Promise<void> }) {
  const { roomId } = useRoomApi();
  const isHost = s.me.is_host;
  const r = s.room;
  const set = (patch: Record<string, unknown>) => act(api.updateSettings(roomId, patch));
  return (
    <section className="card stack">
      <h2 className="section-title" style={{ margin: 0 }}>
        遊戲設定 {isHost ? '' : '（由房主設定）'}
      </h2>
      <div className="games" role="radiogroup" aria-label="選擇遊戲">
        {(Object.keys(GAME_INFO) as Game[]).map((g) => (
          <button
            key={g}
            className="game-opt"
            aria-pressed={r.game === g}
            disabled={!isHost}
            data-testid={`game-${g}`}
            onClick={() => r.game !== g && set({ game: g })}
          >
            <span className="glyph">{GAME_INFO[g].glyph}</span>
            <span>
              <b>{GAME_INFO[g].name}</b>
              <span className="small muted" style={{ display: 'block' }}>
                {GAME_INFO[g].desc}
              </span>
            </span>
          </button>
        ))}
      </div>
      <div className="spread">
        <span className="small">模式</span>
        <div className="seg">
          <button aria-pressed={r.mode === 'solo'} disabled={!isHost} onClick={() => r.mode !== 'solo' && set({ mode: 'solo' })}>
            個人賽
          </button>
          <button aria-pressed={r.mode === 'team'} disabled={!isHost} data-testid="mode-team" onClick={() => r.mode !== 'team' && set({ mode: 'team' })}>
            分隊賽
          </button>
        </div>
      </div>
      {r.mode === 'team' && (
        <div className="spread">
          <span className="small">隊數</span>
          <div className="seg">
            {[2, 3].map((n) => (
              <button key={n} aria-pressed={r.team_count === n} disabled={!isHost} onClick={() => r.team_count !== n && set({ team_count: n })}>
                {n} 隊
              </button>
            ))}
          </div>
        </div>
      )}
      {r.game !== 'decode' ? (
        <div className="spread">
          <span className="small">回合時間{r.game === 'energy' ? `（${r.duration_sec / 15} 波）` : ''}</span>
          <div className="seg">
            {[60, 90, 120].map((d) => (
              <button key={d} aria-pressed={r.duration_sec === d} disabled={!isHost} onClick={() => r.duration_sec !== d && set({ duration_sec: d })}>
                {d} 秒
              </button>
            ))}
          </div>
        </div>
      ) : (
        <p className="small muted">每局隨機 3 題、每題 45 秒，揭曉後停留 5 秒。</p>
      )}
      <div className="spread">
        <span className="small">
          預計出賽人數 <span className="tiny muted">{r.planned_auto ? '（自動跟著名單）' : ''}</span>
        </span>
        <div className="stepper">
          <button className="btn btn-sm" disabled={!isHost || r.planned_players <= 2} aria-label="減少" onClick={() => set({ planned_players: r.planned_players - 1 })}>
            −
          </button>
          <b data-testid="planned">{r.planned_players}</b>
          <button className="btn btn-sm" disabled={!isHost || r.planned_players >= MAX_MEMBERS} aria-label="增加" onClick={() => set({ planned_players: r.planned_players + 1 })}>
            ＋
          </button>
          {isHost && !r.planned_auto && (
            <button className="btn btn-sm btn-ghost" onClick={() => set({ planned_auto: true })}>
              自動
            </button>
          )}
        </div>
      </div>
      <p className="tiny muted">房主可選 2～{MAX_MEMBERS} 位出賽；要 15 人同時出賽，房主需列入名單。</p>
    </section>
  );
}

function TeamSummary({ snapshot: s }: { snapshot: Snapshot }) {
  return (
    <div className="row-wrap">
      {Array.from({ length: s.room.team_count }, (_, i) => {
        const n = s.members.filter((m) => m.in_roster && m.team_index === i).length;
        return (
          <span key={i} className="row small">
            <TeamTag index={i} /> {n} 人
          </span>
        );
      })}
    </div>
  );
}

function MemberRow({ m, s, act }: { m: Member; s: Snapshot; act: (p: Promise<unknown>) => Promise<void> }) {
  const { roomId } = useRoomApi();
  const isHost = s.me.is_host;
  const usedBadges = useMemo(() => new Map(s.members.filter((x) => x.badge_number).map((x) => [x.badge_number!, x.nickname])), [s.members]);
  const team = m.team_index != null ? TEAM_META[m.team_index] : null;
  return (
    <div
      className={`member ${m.is_me ? 'me' : ''} ${m.in_roster ? '' : 'bench'}`}
      style={s.room.mode === 'team' && m.in_roster && team ? { borderLeft: `4px solid ${team.color}` } : undefined}
      data-testid={`member-${m.nickname}`}
    >
      {isHost ? (
        <input
          type="checkbox"
          className="check"
          aria-label={`${m.nickname} 出賽`}
          checked={m.in_roster}
          onChange={(e) => act(api.setRoster(roomId, m.id, e.target.checked))}
        />
      ) : (
        <span className={`dot ${m.online ? 'dot-on' : ''}`} aria-label={m.online ? '在線' : '離線'} />
      )}
      <div className="grow">
        <div className="row">
          {isHost && <span className={`dot ${m.online ? 'dot-on' : ''}`} aria-label={m.online ? '在線' : '離線'} />}
          <span className="name">{m.nickname}</span>
          {m.is_me && <span className="pill">你</span>}
          {m.is_host && <span className="pill pill-host">房主</span>}
        </div>
        <div className="row-wrap tiny" style={{ marginTop: 2 }}>
          {!m.in_roster && <span className="muted">候補</span>}
          {m.in_roster && <span className={m.ready ? 'good' : 'muted'}>{m.ready ? '✓ 已準備' : '未準備'}</span>}
          {m.in_roster && s.room.game === 'badge' && (
            <span className={m.badge_scan_ok ? 'good' : 'warn'}>{m.badge_scan_ok ? '✓ 徽章測試' : '待測試掃描'}</span>
          )}
          {m.in_roster && s.room.game === 'energy' && <span className={m.camera_ok ? 'good' : 'warn'}>{m.camera_ok ? '✓ 相機' : '待確認相機'}</span>}
          {!m.online && <span className="bad">離線</span>}
        </div>
      </div>
      {m.in_roster && s.room.mode === 'team' &&
        (isHost ? (
          <select
            className="select-sm"
            aria-label={`${m.nickname} 隊伍`}
            value={m.team_index ?? ''}
            onChange={(e) => act(api.setTeam(roomId, m.id, Number(e.target.value)))}
          >
            {m.team_index == null && <option value="">未分隊</option>}
            {Array.from({ length: s.room.team_count }, (_, i) => (
              <option key={i} value={i}>
                {TEAM_META[i].glyph} {TEAM_META[i].name}
              </option>
            ))}
          </select>
        ) : (
          <TeamTag index={m.team_index} small />
        ))}
      {m.in_roster && s.room.game === 'badge' &&
        (isHost ? (
          <select
            className="select-sm"
            aria-label={`${m.nickname} 徽章`}
            value={m.badge_number ?? ''}
            onChange={(e) => act(api.assignBadge(roomId, m.id, e.target.value ? Number(e.target.value) : null))}
          >
            {m.badge_number == null && <option value="">徽章</option>}
            {Array.from({ length: 15 }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                #{n}
                {usedBadges.has(n) && usedBadges.get(n) !== m.nickname ? `（${usedBadges.get(n)}，互換）` : ''}
              </option>
            ))}
          </select>
        ) : (
          m.badge_number && <span className="pill">徽章 #{m.badge_number}</span>
        ))}
      {isHost && !m.is_me && (
        <button
          className="btn btn-sm btn-ghost"
          aria-label={`移除 ${m.nickname}`}
          onClick={() => confirm(`要把 ${m.nickname} 移出房間嗎？`) && act(api.kick(roomId, m.id))}
        >
          ✕
        </button>
      )}
    </div>
  );
}

function BrowserSwitch() {
  const { roomId } = useRoomApi();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState<{ code: string; expires_at: string } | null>(null);
  const [inApp, setInApp] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 偵測瀏覽器
    setInApp(isInAppBrowser());
  }, []);
  const gen = async () => {
    try {
      setCode(await api.createResumeCode(roomId));
    } catch (e) {
      toast(e instanceof ApiError ? e.text : '產生失敗', 'bad');
    }
  };
  const link = code ? `${location.origin}/resume?code=${code.code}` : '';
  return (
    <section className="card stack">
      {inApp && <div className="notice">{isLineBrowser() ? 'LINE 內建瀏覽器' : 'App 內建瀏覽器'}可能無法使用相機，建議改用 Safari／Chrome。</div>}
      <button className="btn" onClick={() => setOpen((o) => !o)}>
        改用 Safari／Chrome 開啟
      </button>
      {open && (
        <div className="stack small">
          <p className="muted">產生一次性的續玩碼（5 分鐘內有效），在新的瀏覽器輸入後即可帶著原本的暱稱與席位繼續；這個瀏覽器會失去操作權。</p>
          {!code ? (
            <button className="btn btn-primary" onClick={gen}>
              產生續玩碼
            </button>
          ) : (
            <>
              <div className="code-big center" data-testid="resume-code">
                {code.code}
              </div>
              <div className="row-wrap">
                <button className="btn btn-sm" onClick={async () => (await copyText(code.code)) && toast('已複製續玩碼', 'good')}>
                  複製續玩碼
                </button>
                <button className="btn btn-sm" onClick={async () => (await copyText(link)) && toast('已複製續玩網址', 'good')}>
                  複製續玩網址
                </button>
                {isLineBrowser() && (
                  <a className="btn btn-sm btn-primary" href={externalBrowserUrl(link)}>
                    用系統瀏覽器開啟
                  </a>
                )}
              </div>
              <p className="tiny muted">在 Safari／Chrome 開啟「{typeof location !== 'undefined' ? location.host : ''}/resume」並輸入續玩碼。</p>
            </>
          )}
        </div>
      )}
    </section>
  );
}

