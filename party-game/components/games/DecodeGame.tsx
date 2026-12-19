'use client';

import { useEffect, useRef, useState } from 'react';
import { errorMessage } from '@/lib/errors';
import { feedback, getPref, setPref } from '@/lib/feedback';
import { SYMBOLS, symbolName } from '@/lib/symbols';
import { TEAM_META } from '@/lib/teams';
import type { SceneItem, SymbolKey } from '@/lib/types';
import { useRoomApi } from '@/lib/useRoom';
import GameHud, { fmtSec } from '../GameHud';
import { SymbolIcon } from '../Icons';
import { useToast } from '../Toast';
import DecodeScene, { type DecodeSceneHandle } from './DecodeScene';

const ts = (s: string | null | undefined) => (s ? Date.parse(s) : 0);
const EMPTY: (SymbolKey | null)[] = [null, null, null];

export default function DecodeGame({ now }: { now: number }) {
  const { snapshot, act, onEvent, conn } = useRoomApi();
  const toast = useToast();
  const round = snapshot!.round!;
  const dec = round.decode;
  const meId = snapshot!.me.member_id;
  const sceneRef = useRef<DecodeSceneHandle>(null);
  const [slots, setSlots] = useState<(SymbolKey | null)[]>(EMPTY);
  const [active, setActive] = useState(0);
  const [heading, setHeading] = useState('北');
  const [motion, setMotion] = useState<'off' | 'on' | 'pending'>('off');
  const [lowMotion, setLowMotion] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showClues, setShowClues] = useState(true);
  const idxRef = useRef<number | null>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 讀取低動態偏好
    setLowMotion(getPref('lowMotion'));
    const sync = () => setLowMotion(getPref('lowMotion'));
    window.addEventListener('pg-pref', sync);
    return () => window.removeEventListener('pg-pref', sync);
  }, []);

  // 新題目：清空作答
  useEffect(() => {
    if (dec && idxRef.current !== dec.idx) {
      idxRef.current = dec.idx;
       
      setSlots(EMPTY);
      setActive(0);
    }
  }, [dec]);

  useEffect(
    () =>
      onEvent((e) => {
        if (e.kind === 'question_revealed') feedback('reveal', 80);
        if (e.kind === 'submitter_changed' && e.data.member_id === meId) {
          toast('提交者離線，改由你負責提交本題', 'team', 2600);
          feedback('team', 80);
        }
      }),
    [onEvent, meId, toast],
  );

  if (!dec) return null;
  const open = now >= ts(dec.opens_at) && !!dec.scene;
  const revealed = !!dec.reveal;
  const iAmPlayer = round.i_am_player;
  const submitted = !!dec.my_submission;
  const canAnswer = iAmPlayer && open && !revealed && dec.am_submitter && !submitted;
  const submitterName = round.players.find((p) => p.member_id === dec.my_submitter_member_id)?.nickname;
  const unitName = (key: string) => {
    if (key.startsWith('t:')) return TEAM_META[Number(key.slice(2))]?.name ?? key;
    return round.players.find((p) => `m:${p.member_id}` === key)?.nickname ?? '玩家';
  };

  const put = (k: SymbolKey) => {
    if (!canAnswer) return;
    const next = [...slots];
    next[active] = k;
    setSlots(next);
    const empty = next.findIndex((x) => !x);
    setActive(empty === -1 ? active : empty);
  };
  const onPick = (it: SceneItem) => {
    if (canAnswer) put(it.shape);
    else toast(`${symbolName(it.shape)}`, 'info', 900);
  };

  const submit = async () => {
    if (slots.some((s) => !s)) return toast(errorMessage('invalid_answer'), 'bad');
    if (conn !== 'online') return toast(errorMessage('network'), 'bad');
    setBusy(true);
    const res = await act('decode_answer', { q: dec.idx, answer: slots });
    setBusy(false);
    if (res.ok) {
      feedback('hit', 40);
      toast('已提交，等待揭曉', 'good');
    } else toast(errorMessage(res.reason), 'bad');
  };

  const enableMotion = async () => {
    setMotion('pending');
    const r = await sceneRef.current?.enableMotion();
    if (r === 'granted') {
      setMotion('on');
      toast('已啟用體感，轉動手機看四周', 'good');
    } else {
      setMotion('off');
      toast(r === 'denied' ? '未授權體感，繼續用滑動操作' : '這支裝置不支援體感，繼續用滑動操作', 'info', 2600);
    }
  };

  const deadline = revealed ? ts(dec.next_at) : ts(dec.deadline_at);

  return (
    <div className="game">
      <GameHud label={`訊號解碼　第 ${dec.idx + 1}/${dec.question_count} 題${dec.title ? `・${dec.title}` : ''}`} endsAt={deadline} now={now} />
      <div className="game-body">
        {open && dec.scene ? (
          <>
            <DecodeScene ref={sceneRef} scene={dec.scene} lowMotion={lowMotion} onPick={onPick} onHeading={setHeading} />
            <div className="compass" aria-live="polite">
              面向：{heading}
            </div>
            <div className="scene-tools">
              <button className="btn btn-sm" onClick={() => sceneRef.current?.resetView()}>
                重置視角
              </button>
              {motion !== 'on' ? (
                <button className="btn btn-sm" disabled={motion === 'pending'} onClick={enableMotion}>
                  啟用體感
                </button>
              ) : (
                <button
                  className="btn btn-sm"
                  onClick={() => {
                    sceneRef.current?.disableMotion();
                    setMotion('off');
                  }}
                >
                  關閉體感
                </button>
              )}
              <button
                className="btn btn-sm"
                aria-pressed={lowMotion}
                onClick={() => {
                  setPref('lowMotion', !lowMotion);
                  setLowMotion(!lowMotion);
                }}
              >
                {lowMotion ? '低動態：開' : '低動態：關'}
              </button>
            </div>
          </>
        ) : (
          <div className="page center">
            <p className="muted">題目即將開始…</p>
          </div>
        )}
        {revealed && dec.reveal && (
          <div className="flash" style={{ background: 'rgba(5,8,20,.72)', animation: 'none', pointerEvents: 'auto' }}>
            <div className="card stack" style={{ width: 'min(92vw, 420px)' }} data-testid="reveal">
              <b>揭曉答案</b>
              <div className="row" style={{ justifyContent: 'center', gap: 14 }}>
                {dec.reveal.answer.map((k, i) => (
                  <div key={i} className="stack center" style={{ gap: 2 }}>
                    <SymbolIcon k={k} size={40} color="#22d3ee" />
                    <span className="tiny">{symbolName(k)}</span>
                  </div>
                ))}
              </div>
              <div className="stack small" style={{ gap: 4 }}>
                {dec.reveal.submissions.length === 0 && <span className="muted">沒有人提交</span>}
                {dec.reveal.submissions.map((s) => (
                  <div key={s.unit_key} className="spread">
                    <span>{unitName(s.unit_key)}</span>
                    <span className={s.correct ? 'good' : 'bad'}>{s.correct ? '答對 +1' : '答錯'}</span>
                  </div>
                ))}
                {round.mode === 'solo'
                  ? round.players
                      .filter((p) => !dec.reveal!.submissions.some((s) => s.unit_key === `m:${p.member_id}`))
                      .map((p) => (
                        <div key={p.member_id} className="spread muted">
                          <span>{p.nickname}</span>
                          <span>未提交 0 分</span>
                        </div>
                      ))
                  : round.teams
                      .filter((t) => !dec.reveal!.submissions.some((s) => s.unit_key === `t:${t.team_index}`))
                      .map((t) => (
                        <div key={t.team_index} className="spread muted">
                          <span>{t.name}</span>
                          <span>未提交 0 分</span>
                        </div>
                      ))}
              </div>
              <p className="tiny muted center">
                {dec.idx + 1 < dec.question_count ? `下一題 ${fmtSec(ts(dec.next_at) - now)} 後開始` : `${fmtSec(ts(dec.next_at) - now)} 後公布總成績`}
              </p>
            </div>
          </div>
        )}
      </div>
      <div className="game-foot stack" style={{ gap: 8, maxHeight: '48dvh', overflowY: 'auto' }}>
        {!iAmPlayer && <p className="small muted">你是本局候補，可觀看房間與計時；線索只給出賽者。</p>}
        {iAmPlayer && open && (
          <>
            <div className="spread">
              <b className="small">我的私人線索</b>
              <button className="btn btn-sm btn-ghost" onClick={() => setShowClues((v) => !v)}>
                {showClues ? '收起' : '展開'}
              </button>
            </div>
            {showClues && (
              <div className="clues" data-testid="clues">
                {dec.my_clues.map((c) => (
                  <div key={c.index} className="clue">
                    {c.text}
                  </div>
                ))}
                {round.mode === 'team' && <p className="tiny muted">隊友手上有其他線索，請口頭討論。</p>}
              </div>
            )}
          </>
        )}
        {iAmPlayer && open && !revealed && (
          <>
            {submitted ? (
              <div className="spread small">
                <span className="good">✓ 已提交{round.mode === 'team' && dec.my_submission?.member_id !== meId ? `（由 ${submitterName} 提交）` : ''}</span>
                <span className="row">
                  {dec.my_submission!.answer.map((k, i) => (
                    <SymbolIcon key={i} k={k} size={22} />
                  ))}
                </span>
              </div>
            ) : canAnswer ? (
              <>
                <div className="slots" role="group" aria-label="答案（依序 3 格）">
                  {slots.map((k, i) => (
                    <button
                      key={i}
                      className={`slot ${k ? 'slot-filled' : ''} ${active === i ? 'slot-active' : ''}`}
                      aria-label={`第 ${i + 1} 格：${k ? symbolName(k) : '空'}`}
                      onClick={() => setActive(i)}
                    >
                      {k ? <SymbolIcon k={k} size={26} /> : <span className="muted">第 {i + 1} 格</span>}
                      {k && <span>{symbolName(k)}</span>}
                    </button>
                  ))}
                </div>
                <div className="palette" role="group" aria-label="符號">
                  {SYMBOLS.map((s) => (
                    <button key={s.key} onClick={() => put(s.key)} data-testid={`sym-${s.key}`}>
                      <SymbolIcon k={s.key} size={22} />
                      {s.name}
                    </button>
                  ))}
                </div>
                <div className="row">
                  <button className="btn btn-sm btn-ghost" onClick={() => (setSlots(EMPTY), setActive(0))}>
                    清除
                  </button>
                  <button className="btn btn-primary grow" data-testid="submit-answer" disabled={busy || slots.some((x) => !x)} onClick={submit}>
                    {busy ? '提交中…' : '提交答案（每題一次）'}
                  </button>
                </div>
                <p className="tiny muted">也可以直接點 3D 房間裡的符號填入目前選取的格子。</p>
              </>
            ) : (
              <p className="small">
                本題由 <b>{submitterName ?? '隊友'}</b> 提交。請把你的線索與看到的符號口頭告訴他。
              </p>
            )}
            <p className="tiny muted">
              已提交：{dec.submitted_units.length ? dec.submitted_units.map(unitName).join('、') : '尚無'}
            </p>
          </>
        )}
      </div>
    </div>
  );
}
