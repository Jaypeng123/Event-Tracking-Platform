import { symbolSvgPath, symbolName } from '@/lib/symbols';
import { TEAM_META } from '@/lib/teams';
import type { SymbolKey } from '@/lib/types';

export function SymbolIcon({ k, size = 24, color = 'currentColor', title }: { k: SymbolKey; size?: number; color?: string; title?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" role="img" aria-label={title ?? symbolName(k)}>
      <path d={symbolSvgPath(k)} fill={color} />
    </svg>
  );
}

/** 隊伍同時以文字、顏色與圖形區分 */
export function TeamTag({ index, small = false }: { index: number | null | undefined; small?: boolean }) {
  if (index == null) return null;
  const t = TEAM_META[index];
  if (!t) return null;
  return (
    <span className={`team-tag ${small ? 'team-tag-sm' : ''}`} style={{ borderColor: t.color, background: t.soft }}>
      <SymbolIcon k={t.symbol} size={small ? 11 : 13} color={t.color} title={t.name} />
      <span>{t.name}</span>
    </span>
  );
}
