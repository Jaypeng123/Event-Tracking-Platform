import * as aruco from 'js-aruco2';

// 方形標記（ArUco MIP 36h12 字典）。徽章與據點卡使用不同的 ID 範圍。
export const BADGE_COUNT = 15;
export const BADGE_ID_OFFSET = 0; // 徽章 n → 標記 ID n（1～15）
export const CARD_IDS = { A: 101, B: 102, C: 103 } as const;
export type CardKey = keyof typeof CARD_IDS;

export const badgeMarkerId = (n: number) => BADGE_ID_OFFSET + n;
export const markerToBadge = (id: number) => (id >= 1 && id <= BADGE_COUNT ? id - BADGE_ID_OFFSET : null);
export const markerToCard = (id: number): CardKey | null =>
  (Object.entries(CARD_IDS).find(([, v]) => v === id)?.[0] as CardKey | undefined) ?? null;
export const ALL_MARKER_IDS = [...Array.from({ length: BADGE_COUNT }, (_, i) => i + 1), ...Object.values(CARD_IDS)];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const AR = ((aruco as any).AR ?? (aruco as any).default?.AR) as typeof aruco.AR;
export const DICTIONARY = 'ARUCO_MIP_36h12';

let dict: InstanceType<typeof AR.Dictionary> | null = null;
export function markerSvg(id: number): string {
  dict ??= new AR.Dictionary(DICTIONARY);
  return dict.generateSVG(id).replace('<svg ', '<svg shape-rendering="crispEdges" ');
}
