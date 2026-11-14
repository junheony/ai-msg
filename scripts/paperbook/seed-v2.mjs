#!/usr/bin/env node
/**
 * 모의장부 v2 seed (one-off, read-only on its inputs): from the 2026-11-15 backfill audit's scan.json, write into the
 * book's own folder (1) backfill.json — the 23 limit cards filled on prices from before the card (shown as 「소급 의심」),
 * (2) cards.json — the audited cards entry-frozen.json's history no longer holds, so the replay book can run them back.
 * Never touches entry-frozen.json, a ledger or another book. Usage: node scripts/paperbook/seed-v2.mjs <scan.json> <book dir>
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const [scanPath, dir] = process.argv.slice(2);
if (!scanPath || !dir) { console.error('usage: seed-v2.mjs <scan.json> <book dir>'); process.exit(2); }
const H4 = 4 * 3_600_000;
const scan = JSON.parse(readFileSync(scanPath, 'utf8'));
const base = (s) => s.toUpperCase().replace(/USDT$/, '');
const write = (name, body) => { mkdirSync(dir, { recursive: true }); const p = path.join(dir, name), tmp = `${p}.${process.pid}.tmp`; writeFileSync(tmp, JSON.stringify(body), { mode: 0o600 }); renameSync(tmp, p); };

const backfill = scan.filter((x) => x.tt === 'zone_touch' && x.first === 'trig' && x.post_touch === false).map((x) => ({ sym: base(x.sym), dir: x.dir, createdAt: x.created }));
write('backfill.json', backfill);

const cardsPath = path.join(dir, 'cards.json');
const have = existsSync(cardsPath) ? JSON.parse(readFileSync(cardsPath, 'utf8')) : [];
const ids = new Set(have.map((c) => c.id));
let added = 0;
for (const x of scan) {
  const signalBarClose = Math.floor(x.created / H4) * H4;
  const key = `${base(x.sym)}:${x.dir}:${x.dir === 'LONG' ? 'S' : 'R'}${Number(x.entry).toPrecision(6)}`;
  const id = `${key}@${x.created}`;
  if (ids.has(id)) continue;
  have.push({ id, key, sym: base(x.sym), dir: x.dir, triggerType: x.tt, createdAt: x.created, signalBarClose, expiresAt: signalBarClose + 6 * H4, entry: x.entry, sl: x.sl, t1: x.t1 });
  ids.add(id); added++;
}
write('cards.json', have);
console.log(`backfill ${backfill.length} · cards +${added} (total ${have.length})`);
