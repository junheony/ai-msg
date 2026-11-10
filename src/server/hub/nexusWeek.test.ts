import { describe, expect, it } from 'vitest';
import { inFamily, kstDate, weekOf } from './nexusWeek';

const NOW = Date.parse('2026-11-11T00:30:00+09:00');
const at = (kst: string) => Date.parse(`${kst}+09:00`) / 1000;

describe('nexusWeek', () => {
  it('7일 KST 날짜, 오래된 것부터', () => {
    const w = weekOf({ now: NOW, verified: [], outcomes: [], plays: [], asof: 'x' });
    expect(w.days.map((d) => d.d)).toEqual(['2026-11-05', '2026-11-06', '2026-11-07', '2026-11-08', '2026-11-09', '2026-11-10', '2026-11-11']);
    expect(kstDate(Date.parse('2026-11-10T15:30:00Z'))).toBe('2026-11-11');
    expect(w.sig7).toBeNull();
    expect(w.ddari).toBeNull();
  });

  it('검증된 가족만 센다: 진짜 / 허수·애매 / 대기, 1천 달러당 합', () => {
    expect(inFamily('dump_watch', ['dump_watch'])).toBe(true);
    expect(inFamily('big_gap_watch', ['big_gap'])).toBe(true);
    expect(inFamily('kol_flow_watch/ledger:v2_carry', ['kol_flow_watch'])).toBe(true);
    expect(inFamily('pulse_alert', ['dump_watch'])).toBe(false);
    const w = weekOf({
      now: NOW, verified: [{ id: 'dump_watch', name: '급락 감시' }], asof: 'x', plays: [],
      outcomes: [
        { src: 'dump_watch', sent_at: at('2026-11-10T10:00:00'), label: '진짜', usd1k: 12 },
        { src: 'dump_watch', sent_at: at('2026-11-10T11:00:00'), label: '허수', usd1k: -20 },
        { src: 'dump_watch', sent_at: at('2026-11-11T00:10:00'), label: '대기', usd1k: null },
        { src: 'pulse_alert', sent_at: at('2026-11-10T10:00:00'), label: '진짜', usd1k: 999 },
      ],
    });
    const d10 = w.days.find((d) => d.d === '2026-11-10')!;
    expect([d10.hit, d10.miss, d10.wait, d10.sigUsd]).toEqual([1, 1, 0, -8]);
    expect(w.days.at(-1)!.wait).toBe(1);
    expect(w.sig7).toBe(-8);
    expect(w.families).toEqual(['급락 감시']);
  });

  it('따리: 정정(plays_correction)이 있으면 그 값, 원장 합은 따로 — 2026-11-10 −$5,089 → −$131', () => {
    const w = weekOf({
      now: NOW, verified: [], outcomes: [], asof: 'x',
      plays: [
        { key: 'upbit:6758:HYPE', updated_ts: at('2026-11-10T15:06:01'), net_usd: -1.53, state: 'SETTLED', fixed_usd: -1.53, rule: 'simfix-20261110' },
        { key: 'bithumb:1655585:HYPE', updated_ts: at('2026-11-10T16:35:02'), net_usd: -5056.66, state: 'SETTLED', fixed_usd: -98.33, rule: 'simfix-20261110' },
        { key: 'bithumb:1655585:CARDS', updated_ts: at('2026-11-10T18:06:01'), net_usd: -31.04, state: 'SETTLED', fixed_usd: null, rule: null },
        { key: 'old', updated_ts: at('2026-10-01T10:00:00'), net_usd: 5, state: 'SETTLED', fixed_usd: null, rule: null },
        { key: 'skip', updated_ts: at('2026-11-10T19:00:00'), net_usd: 0, state: 'NO_TRADE', fixed_usd: null, rule: null },
      ],
    });
    expect(w.ddari!.day).toBe('2026-11-10');
    expect(w.ddari!.n).toBe(3);
    expect(w.ddari!.fixed).toBe(1); // 같은 값으로 다시 쓴 정정(upbit HYPE)은 '확인' 그대로
    expect(Math.round(w.ddari!.usd)).toBe(-131);
    expect(Math.round(w.ddari!.ledgerUsd)).toBe(-5089);
    expect(w.ddari!.rule).toBe('simfix-20261110');
    expect(Math.round(w.days.find((d) => d.d === '2026-11-10')!.ddariUsd!)).toBe(-131);
    expect(Math.round(w.ddari7!)).toBe(-131);
  });
});
