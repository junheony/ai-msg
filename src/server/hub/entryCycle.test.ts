import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import raw from '../../test/fixtures/aria_4h.json';
import { createCycleService, cycleProfile, detectCycle, type Kline4h } from './entryCycle';

const bars = raw as Kline4h[];
const NOW = bars[bars.length - 1]![0] + 8 * 3_600_000;
const near = (v: number, ref: number, tol = 0.08) => Math.abs(v / ref - 1) <= tol;

describe('prior cycle', () => {
  it('ARIA: the Feb–Apr pump, with the owner-checked levels (HVN ≈ 0.133/0.161/0.336, top ≈ 0.80, POC ≈ 0.103)', () => {
    const p = cycleProfile('ARIAUSDT', bars, NOW)!;
    expect(new Date(p.from + 9 * 3_600_000).toISOString().slice(5, 7)).toBe('02');
    expect(new Date(p.to + 9 * 3_600_000).toISOString().slice(5, 7)).toBe('04');
    expect(near(p.poc, 0.103)).toBe(true);
    const hvn = p.levels.filter((l) => l.kind === 'hvn').map((l) => l.price);
    for (const ref of [0.133, 0.161, 0.336]) expect(hvn.some((v) => near(v, ref))).toBe(true);
    expect(near(p.levels.find((l) => l.kind === 'top')!.price, 0.815)).toBe(true);
  });
  it('a flat market has no prior pump', () => {
    const flat = Array.from({ length: 500 }, (_, i): Kline4h => [i * 14_400_000, 1, 1.02, 0.98, 1, 100]);
    expect(detectCycle(flat)).toBeNull();
  });
  describe('service', () => {
    const dirs: string[] = [];
    afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
    it('serves the second call from its cache', async () => {
      const dir = mkdtempSync(path.join(tmpdir(), 'cyc-')); dirs.push(dir);
      const fetchJson = vi.fn(async () => bars.map((b) => [b[0], String(b[1]), String(b[2]), String(b[3]), String(b[4]), String(b[5])]));
      const svc = createCycleService({ stateDir: dir, fetchJson, now: () => NOW });
      const a = await svc.get('ARIAUSDT'), calls = fetchJson.mock.calls.length;
      expect(a.cycle).not.toBeNull();
      expect((await svc.get('ARIAUSDT')).cycle?.poc).toBe(a.cycle!.poc);
      expect(fetchJson.mock.calls.length).toBe(calls);
    });
  });
});
