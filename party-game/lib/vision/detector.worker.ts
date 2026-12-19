/// <reference lib="webworker" />
// 影像辨識只在玩家自己的手機上進行；原始影像不錄製、不上傳。
import { AR, DICTIONARY, ALL_MARKER_IDS } from '../markers';

const allowed = new Set(ALL_MARKER_IDS);
const detector = new AR.Detector({ dictionaryName: DICTIONARY, maxHammingDistance: 5 });

self.onmessage = (e: MessageEvent<{ seq: number; width: number; height: number; buffer: ArrayBuffer }>) => {
  const { seq, width, height, buffer } = e.data;
  let markers: { id: number; corners: { x: number; y: number }[] }[] = [];
  try {
    markers = detector
      .detect({ width, height, data: new Uint8ClampedArray(buffer) })
      .filter((m) => allowed.has(m.id))
      .map((m) => ({ id: m.id, corners: m.corners.map((c) => ({ x: c.x, y: c.y })) }));
  } catch {
    markers = [];
  }
  (self as unknown as Worker).postMessage({ seq, markers });
};
