// 產生 Chromium 假鏡頭用的影片：白底上印著徽章 #3 的方形標記，稍微移動以模擬手持。
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { AR } = require('js-aruco2');
const out = join(dirname(fileURLToPath(import.meta.url)), '.output');
mkdirSync(out, { recursive: true });

const svg = new AR.Dictionary('ARUCO_MIP_36h12').generateSVG(3);
const n = Number(/viewBox="0 0 (\d+)/.exec(svg)[1]);
const grid = Array.from({ length: n }, () => Array(n).fill(255));
for (const m of svg.matchAll(/<rect x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)" fill="(white|black)"\/>/g)) {
  const [x, y, w, h] = m.slice(1, 5).map(Number);
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) grid[j][i] = m[5] === 'white' ? 255 : 0;
}
const W = 640, H = 480, cell = 22;
const frames = 30;
const ppms = [];
for (let f = 0; f < frames; f++) {
  const ox = Math.round(W / 2 - (n * cell) / 2 + Math.sin(f / 5) * 20);
  const oy = Math.round(H / 2 - (n * cell) / 2 + Math.cos(f / 7) * 12);
  const px = Buffer.alloc(W * H * 3, 235);
  for (let y = 0; y < n * cell; y++)
    for (let x = 0; x < n * cell; x++) {
      const v = grid[Math.floor(y / cell)][Math.floor(x / cell)];
      const i = ((oy + y) * W + (ox + x)) * 3;
      px[i] = px[i + 1] = px[i + 2] = v;
    }
  ppms.push(Buffer.concat([Buffer.from(`P6\n${W} ${H}\n255\n`), px]));
}
const pipe = join(out, 'frames.ppm');
writeFileSync(pipe, Buffer.concat(ppms));
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-vcodec', 'ppm', '-framerate', '15', '-i', pipe, '-pix_fmt', 'yuv420p', join(out, 'badge3.y4m')]);
rmSync(pipe);
console.log('fake camera video ready');
