/** 분봉 거래량 급증 백테스트 — usage: tsx scripts/crime/minute-vol-backtest.ts DATA_DIR FRAME(1m|5m) HORIZON_BARS TARGET_PCT
 *  DATA_DIR/<frame>/<SYMBOL>.json = [[t,o,h,l,c,quoteVol],…]. 앞 70% 로 규칙을 고르고 뒤 30% 로 검증한다. 읽기 전용. */
import { readdirSync, readFileSync } from 'node:fs';
import { median, scoreSignal, signalIndexes, type MvBar, type MvRule } from '../../src/shared/minute-vol';

const [dir = '', frame = '5m', hz = '12', tg = '3'] = process.argv.slice(2);
const horizon = Number(hz), target = Number(tg) / 100;
const data = new Map<string, MvBar[]>();
for (const f of readdirSync(`${dir}/${frame}`)) { const b = JSON.parse(readFileSync(`${dir}/${frame}/${f}`, 'utf8')) as MvBar[]; if (b.length > 300) data.set(f.replace('.json', ''), b); }
const per = frame === '5m' ? 288 : 1440;
const grid: MvRule[] = [];
for (const mult of [5, 8, 12, 20]) for (const minQuote of frame === '5m' ? [20_000, 50_000, 100_000] : [5_000, 20_000, 50_000]) for (const consec of [1, 2]) for (const minRet of [0, 0.01, 0.02])
  grid.push({ mult, minQuote, consec, minRet, baseBars: frame === '5m' ? 48 : 60, cooldownBars: frame === '5m' ? 12 : 30 });

interface Res { n: number; hits: number; days: number; syms: number }
function run(r: MvRule, from: number, to: number): Res {
  let n = 0, hits = 0, bars = 0; const syms = new Set<string>();
  for (const [s, b] of data) {
    const lo = Math.floor(b.length * from), hi = Math.floor(b.length * to); bars = Math.max(bars, hi - lo);
    for (const i of signalIndexes(b, r)) { if (i < lo || i >= hi) continue; const sc = scoreSignal(b, i, horizon, target); if (!sc) continue; n++; if (sc.hit) hits++; syms.add(s); }
  }
  return { n, hits, days: bars / per, syms: syms.size };
}
/** 무작위 기준선: 같은 구간 모든 봉에서 같은 적중 정의가 성립할 확률(거래량 조건 없이). */
function base(from: number, to: number): { n: number; pct: number } {
  let n = 0, h = 0;
  for (const b of data.values()) for (let i = Math.floor(b.length * from); i < Math.floor(b.length * to); i += horizon) { const sc = scoreSignal(b, i, horizon, target); if (sc) { n++; if (sc.hit) h++; } }
  return { n, pct: n ? h / n : 0 };
}
const pct = (a: number, b: number): string => (b ? `${((a / b) * 100).toFixed(1)}%` : '—');
const med = median([...data.values()].map((b) => b.length));
console.log(`frame=${frame} horizon=${horizon}봉 target=+${tg}% symbols=${data.size} medianBars=${med}`);
const bTrain = base(0, 0.7), bTest = base(0.7, 1);
console.log(`기준선(무조건 봉) 적중률 train ${(bTrain.pct * 100).toFixed(1)}% (n=${bTrain.n}) · test ${(bTest.pct * 100).toFixed(1)}% (n=${bTest.n})`);
console.log('mult\tminQ\tconsec\tminRet\ttrain n\ttrain hit\tper day\ttest n\ttest hit\ttest per day');
const rows = grid.map((r) => ({ r, a: run(r, 0, 0.7), b: run(r, 0.7, 1) }));
for (const { r, a, b } of rows) console.log([r.mult, r.minQuote, r.consec, r.minRet, a.n, pct(a.hits, a.n), (a.n / (a.days || 1)).toFixed(1), b.n, pct(b.hits, b.n), (b.n / (b.days || 1)).toFixed(1)].join('\t'));
