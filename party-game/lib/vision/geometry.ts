export interface Pt { x: number; y: number }
export interface Size { w: number; h: number }

/** object-fit: cover 的座標轉換：影片像素 → 畫面元素座標 */
export function coverTransform(video: Size, box: Size) {
  const scale = Math.max(box.w / video.w, box.h / video.h);
  const dx = (box.w - video.w * scale) / 2;
  const dy = (box.h - video.h * scale) / 2;
  return {
    scale,
    dx,
    dy,
    map: (p: Pt): Pt => ({ x: p.x * scale + dx, y: p.y * scale + dy }),
  };
}

export function centroid(pts: Pt[]): Pt {
  const n = pts.length || 1;
  return { x: pts.reduce((s, p) => s + p.x, 0) / n, y: pts.reduce((s, p) => s + p.y, 0) / n };
}

export function avgSide(pts: Pt[]): number {
  if (pts.length < 2) return 0;
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    s += Math.hypot(a.x - b.x, a.y - b.y);
  }
  return s / pts.length;
}

/** 偵測縮圖座標 → 原始影片像素座標 */
export const scalePts = (pts: Pt[], k: number): Pt[] => pts.map((p) => ({ x: p.x / k, y: p.y / k }));

export function isVisible(p: Pt, box: Size, margin = 0): boolean {
  return p.x >= -margin && p.y >= -margin && p.x <= box.w + margin && p.y <= box.h + margin;
}
