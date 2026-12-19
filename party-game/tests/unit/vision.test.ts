import { describe, expect, it } from 'vitest';
import { avgSide, centroid, coverTransform, isVisible, scalePts } from '@/lib/vision/geometry';
import { ALL_MARKER_IDS, AR, DICTIONARY, markerSvg, markerToBadge, markerToCard } from '@/lib/markers';
import { externalBrowserUrl } from '@/lib/browser';

/** 把標記 SVG 轉成灰階影像（白邊），交給與遊戲相同的辨識器 */
function rasterize(svg: string, cell = 12, pad = 40) {
  const n = Number(/viewBox="0 0 (\d+)/.exec(svg)![1]);
  const size = n * cell + pad * 2;
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  for (const m of svg.matchAll(/<rect x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)" fill="(white|black)"\/>/g)) {
    const [x, y, w, h] = m.slice(1, 5).map(Number);
    const v = m[5] === 'white' ? 255 : 0;
    for (let j = y * cell; j < (y + h) * cell; j++)
      for (let i = x * cell; i < (x + w) * cell; i++) {
        const k = ((j + pad) * size + (i + pad)) * 4;
        data[k] = data[k + 1] = data[k + 2] = v;
      }
  }
  return { width: size, height: size, data };
}

describe('印刷道具標記', () => {
  it('15 枚徽章與 A/B/C 據點卡都能被辨識回正確編號', () => {
    const detector = new AR.Detector({ dictionaryName: DICTIONARY, maxHammingDistance: 5 });
    for (const id of ALL_MARKER_IDS) {
      const found = detector.detect(rasterize(markerSvg(id)) as ImageData).map((m: { id: number }) => m.id);
      expect(found, `marker ${id}`).toEqual([id]);
    }
  });
  it('標記編號對應', () => {
    expect(markerToBadge(1)).toBe(1);
    expect(markerToBadge(15)).toBe(15);
    expect(markerToBadge(16)).toBeNull();
    expect(markerToCard(101)).toBe('A');
    expect(markerToCard(103)).toBe('C');
    expect(markerToCard(3)).toBeNull();
  });
});

describe('鏡頭座標換算', () => {
  it('object-fit: cover 直式畫面裁切橫式影片', () => {
    const t = coverTransform({ w: 640, h: 480 }, { w: 390, h: 700 });
    expect(t.scale).toBeCloseTo(700 / 480);
    // 影片中心對到畫面中心
    const c = t.map({ x: 320, y: 240 });
    expect(c.x).toBeCloseTo(195);
    expect(c.y).toBeCloseTo(350);
    expect(isVisible(t.map({ x: 0, y: 240 }), { w: 390, h: 700 })).toBe(false);
  });
  it('中心點、邊長與縮圖還原', () => {
    const sq = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
    expect(centroid(sq)).toEqual({ x: 5, y: 5 });
    expect(avgSide(sq)).toBe(10);
    expect(scalePts(sq, 0.5)[2]).toEqual({ x: 20, y: 20 });
  });
});

describe('外部瀏覽器網址', () => {
  it('加上 openExternalBrowser=1 並保留原參數', () => {
    expect(externalBrowserUrl('https://x.test/r/123456?a=1')).toBe('https://x.test/r/123456?a=1&openExternalBrowser=1');
  });
});
