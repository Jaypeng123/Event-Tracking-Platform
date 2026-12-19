'use client';

type Pref = 'sound' | 'vibrate' | 'lowMotion';
const KEY: Record<Pref, string> = { sound: 'pg-sound', vibrate: 'pg-vibrate', lowMotion: 'pg-low-motion' };
const DEFAULTS: Record<Pref, boolean> = { sound: true, vibrate: true, lowMotion: false };

export function getPref(p: Pref): boolean {
  if (typeof localStorage === 'undefined') return DEFAULTS[p];
  const v = localStorage.getItem(KEY[p]);
  if (v == null) {
    if (p === 'lowMotion' && typeof matchMedia !== 'undefined') return matchMedia('(prefers-reduced-motion: reduce)').matches;
    return DEFAULTS[p];
  }
  return v === '1';
}

export function setPref(p: Pref, on: boolean) {
  localStorage.setItem(KEY[p], on ? '1' : '0');
  window.dispatchEvent(new CustomEvent('pg-pref', { detail: { p, on } }));
}

export const canVibrate = () => typeof navigator !== 'undefined' && 'vibrate' in navigator;

let ctx: AudioContext | null = null;
export function unlockAudio() {
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    ctx ??= new AC();
    if (ctx.state === 'suspended') void ctx.resume();
  } catch {
    ctx = null;
  }
}

const TONES: Record<string, [number, number, number][]> = {
  hit: [[880, 0, 0.08], [1320, 0.08, 0.12]],
  hurt: [[300, 0, 0.12], [200, 0.12, 0.18]],
  capture: [[660, 0, 0.08], [990, 0.08, 0.08], [1320, 0.16, 0.14]],
  team: [[740, 0, 0.1], [988, 0.1, 0.12]],
  tick: [[1000, 0, 0.05]],
  go: [[1200, 0, 0.25]],
  reveal: [[523, 0, 0.12], [659, 0.12, 0.12], [784, 0.24, 0.2]],
  error: [[220, 0, 0.15]],
};

export function feedback(kind: keyof typeof TONES, vibratePattern?: number | number[]) {
  if (getPref('sound') && ctx) {
    try {
      const t0 = ctx.currentTime;
      for (const [freq, start, dur] of TONES[kind] ?? []) {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'triangle';
        o.frequency.value = freq;
        g.gain.setValueAtTime(0.0001, t0 + start);
        g.gain.exponentialRampToValueAtTime(0.25, t0 + start + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + start + dur);
        o.connect(g).connect(ctx.destination);
        o.start(t0 + start);
        o.stop(t0 + start + dur + 0.02);
      }
    } catch {
      /* 音效失敗不影響遊戲 */
    }
  }
  if (vibratePattern && getPref('vibrate') && canVibrate()) {
    try {
      navigator.vibrate(vibratePattern);
    } catch {
      /* ignore */
    }
  }
}
