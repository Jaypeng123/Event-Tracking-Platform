import type { SymbolKey } from './types';

export const TEAM_META: { name: string; color: string; symbol: SymbolKey; glyph: string; soft: string }[] = [
  { name: '紅隊', color: '#ef4444', symbol: 'circle', glyph: '●', soft: 'rgba(239,68,68,.18)' },
  { name: '藍隊', color: '#3b82f6', symbol: 'triangle', glyph: '▲', soft: 'rgba(59,130,246,.18)' },
  { name: '黃隊', color: '#eab308', symbol: 'square', glyph: '■', soft: 'rgba(234,179,8,.18)' },
];

/** 個人賽時每位玩家的識別色 */
const PLAYER_COLORS = [
  '#22d3ee', '#f472b6', '#a3e635', '#fb923c', '#c084fc', '#34d399', '#facc15', '#60a5fa',
  '#f87171', '#2dd4bf', '#e879f9', '#fbbf24', '#4ade80', '#818cf8', '#fda4af',
];

export function playerColor(joinSeqRank: number): string {
  return PLAYER_COLORS[((joinSeqRank % PLAYER_COLORS.length) + PLAYER_COLORS.length) % PLAYER_COLORS.length];
}

export function teamLabel(i: number | null | undefined): string {
  if (i == null) return '';
  const t = TEAM_META[i];
  return t ? `${t.glyph} ${t.name}` : '';
}
