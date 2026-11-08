/**
 * Offline decision-event collector (read-only inputs, writes only into <outDir>).
 *   node --import tsx scripts/loop/collect.ts <outDir> [--zones ~/.local/state/lab_entry_zones.jsonl] [--fills fills.json]
 * No network, no credentials, no ledger writes. See docs/trading-loop-spec.md.
 */
import fs from 'node:fs';
import path from 'node:path';
import { collectOffline } from '../../src/server/loop/collect';

const args = process.argv.slice(2);
const outDir = args[0];
if (!outDir || outDir.startsWith('--')) { console.error('usage: collect.ts <outDir> [--zones <jsonl>] [--fills <json>]'); process.exit(2); }
const opt = (k: string): string | undefined => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const zonesPath = opt('--zones') ?? path.join(process.env.HOME ?? '', '.local/state/lab_entry_zones.jsonl');
const fillsJsonPath = opt('--fills');
fs.mkdirSync(outDir, { recursive: true });
const { manifest } = collectOffline({ zonesPath: fs.existsSync(zonesPath) ? zonesPath : undefined, fillsJsonPath, outDir: path.resolve(outDir) }, {
  readText: (p) => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null),
  writeText: (p, t) => { if (!path.resolve(p).startsWith(path.resolve(outDir) + path.sep)) throw new Error(`write outside outDir: ${p}`); fs.writeFileSync(p, t); },
  exists: (p) => fs.existsSync(p),
});
console.log(JSON.stringify({ events: manifest.events, byOrigin: manifest.byOrigin, byAction: manifest.byAction, inputs: manifest.inputs }, null, 1));
