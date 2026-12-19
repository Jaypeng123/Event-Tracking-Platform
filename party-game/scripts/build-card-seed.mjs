// 由 data/decode-cards.json 產生題卡 migration。題庫正解只存在資料庫，前端程式不會 import 這份 JSON。
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { symbols, cards } = JSON.parse(readFileSync(join(root, 'data/decode-cards.json'), 'utf8'));
if (cards.length < 6) throw new Error('至少需要 6 張題卡');
for (const c of cards) {
  if (c.answer.length !== 3 || c.clues.length < 1) throw new Error(`題卡 ${c.id} 格式錯誤`);
  for (const s of c.answer) if (!symbols.includes(s)) throw new Error(`題卡 ${c.id} 正解符號 ${s} 不存在`);
  for (const it of c.scene.items) if (!symbols.includes(it.shape)) throw new Error(`題卡 ${c.id} 場景符號 ${it.shape} 不存在`);
}
const q = (v) => `$json$${JSON.stringify(v)}$json$::jsonb`;
const rows = cards
  .map((c) => `  ('${c.id}', $t$${c.title}$t$, ${q(c.scene)}, ${q(c.clues)}, ${q(c.answer)}, true)`)
  .join(',\n');
const sql = `-- 由 scripts/build-card-seed.mjs 自 data/decode-cards.json 產生，請勿手動修改
insert into party.decode_cards (id, title, scene, clues, answer, active) values
${rows}
on conflict (id) do update
  set title = excluded.title, scene = excluded.scene, clues = excluded.clues,
      answer = excluded.answer, active = excluded.active;
`;
writeFileSync(join(root, 'supabase/migrations/20261219000004_decode_cards.sql'), sql);
console.log(`wrote ${cards.length} cards`);
