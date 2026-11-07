/**
 * 내 바이낸스 QA fixtures: the four panel states produced by the real service over src/test/binanceFixture.ts (no network,
 * no key file), plus a hub status, as one JSON for shoot-binance.mjs.
 *   node --import tsx scripts/qa/binance-fixtures.ts <out.json>
 */
import { writeFileSync } from 'node:fs';
import { BN_NOW, bnStates } from '../../src/test/binanceFixture';
import { hubStatusFixture } from '../../src/ui/hub/__fixtures__/status';

const out = process.argv[2];
if (!out) { console.error('usage: binance-fixtures.ts <out.json>'); process.exit(2); }
const states = await bnStates();
writeFileSync(out, JSON.stringify({ now: BN_NOW, status: hubStatusFixture(BN_NOW), states }, null, 1));
console.log(`wrote ${out}: ${Object.keys(states).join(' ')}`);
