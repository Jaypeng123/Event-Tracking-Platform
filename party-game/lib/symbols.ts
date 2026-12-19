import type { SymbolKey } from './types';

export const SYMBOLS: { key: SymbolKey; name: string }[] = [
  { key: 'circle', name: '圓形' },
  { key: 'triangle', name: '三角形' },
  { key: 'square', name: '正方形' },
  { key: 'pentagon', name: '五邊形' },
  { key: 'hexagon', name: '六邊形' },
  { key: 'star', name: '星形' },
  { key: 'diamond', name: '菱形' },
  { key: 'cross', name: '十字' },
];

export const symbolName = (k: string) => SYMBOLS.find((s) => s.key === k)?.name ?? k;

export const SCENE_COLORS: Record<string, { hex: string; name: string }> = {
  red: { hex: '#ef4444', name: '紅' },
  orange: { hex: '#f97316', name: '橘' },
  yellow: { hex: '#facc15', name: '黃' },
  green: { hex: '#22c55e', name: '綠' },
  blue: { hex: '#3b82f6', name: '藍' },
  purple: { hex: '#a855f7', name: '紫' },
  white: { hex: '#f8fafc', name: '白' },
  pink: { hex: '#f472b6', name: '粉紅' },
};

function regular(n: number, r: number, rot = -Math.PI / 2): [number, number][] {
  return Array.from({ length: n }, (_, i) => {
    const a = rot + (i * 2 * Math.PI) / n;
    return [Math.cos(a) * r, Math.sin(a) * r];
  });
}

/** 以中心 (0,0)、半徑 1 的座標回傳多邊形頂點；圓形回傳 null */
export function symbolPolygon(k: SymbolKey): [number, number][] | null {
  switch (k) {
    case 'circle':
      return null;
    case 'triangle':
      return regular(3, 1.05).map(([x, y]) => [x, y + 0.15]);
    case 'square':
      return [[-0.8, -0.8], [0.8, -0.8], [0.8, 0.8], [-0.8, 0.8]];
    case 'pentagon':
      return regular(5, 0.95);
    case 'hexagon':
      return regular(6, 0.95, 0);
    case 'diamond':
      return [[0, -1], [0.7, 0], [0, 1], [-0.7, 0]];
    case 'star':
      return Array.from({ length: 10 }, (_, i) => {
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        const r = i % 2 === 0 ? 1 : 0.42;
        return [Math.cos(a) * r, Math.sin(a) * r] as [number, number];
      });
    case 'cross': {
      const a = 0.32;
      return [[-a, -1], [a, -1], [a, -a], [1, -a], [1, a], [a, a], [a, 1], [-a, 1], [-a, a], [-1, a], [-1, -a], [-a, -a]];
    }
  }
}

export function symbolSvgPath(k: SymbolKey, cx = 12, cy = 12, r = 9): string {
  const poly = symbolPolygon(k);
  if (!poly) return `M ${cx - r} ${cy} a ${r} ${r} 0 1 0 ${2 * r} 0 a ${r} ${r} 0 1 0 ${-2 * r} 0 Z`;
  return poly.map(([x, y], i) => `${i ? 'L' : 'M'} ${(cx + x * r).toFixed(2)} ${(cy + y * r).toFixed(2)}`).join(' ') + ' Z';
}

export function drawSymbol(ctx: CanvasRenderingContext2D, k: SymbolKey, cx: number, cy: number, r: number) {
  ctx.beginPath();
  const poly = symbolPolygon(k);
  if (!poly) ctx.arc(cx, cy, r, 0, Math.PI * 2);
  else poly.forEach(([x, y], i) => (i ? ctx.lineTo(cx + x * r, cy + y * r) : ctx.moveTo(cx + x * r, cy + y * r)));
  ctx.closePath();
}
