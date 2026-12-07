import { describe, expect, it } from 'vitest';
import { botFindings, parseWikiBot, type BotFacts } from './botAudit';
import type { LedgerJob } from './tokenLedger';

const NOW = Date.parse('2026-12-07T00:00:00Z');
const job = (o: Partial<LedgerJob>): LedgerJob => ({ name: 'j', startedAt: '2026-12-05T00:00:00Z', engine: 'codex', mode: 'blog', title: 't', kind: '목표 실행', tab: 'blog', root: null, tokens: 1000, minutes: 5, hasReport: true, noChange: false, noOutput: false, status: 'done', ...o });
const facts = (jobs: LedgerJob[], extra: Partial<BotFacts> = {}): BotFacts => ({ now: NOW, ledger: { now: NOW, jobs, verdicts: [], decisions: [], reportOf: async () => null }, wiki: [], timers: [], ...extra });
const timer = (o: object) => ({ timer: 'abc.timer', service: 'abc.service', everySec: 3600, calendar: false, result: 'success', exitStatus: 0, cpuSec: 1, exec: '/bin/a', execMissing: false, lastAt: null, ...o });

describe('botFindings', () => {
  it('flags a group that mostly changed nothing, with the numbers', () => {
    const f = botFindings(facts(Array.from({ length: 10 }, (_, i) => job({ name: `j${i}`, noChange: i < 6 }))));
    const e = f.find((x) => x.kind === '빈 실행')!;
    expect(e.problem).toContain('60%');
    expect(e.evidence).toContain('변화 없음 6');
    expect(e.saving).toContain('토큰');
  });
  it('does not flag a healthy or tiny group', () => {
    expect(botFindings(facts(Array.from({ length: 10 }, (_, i) => job({ name: `j${i}` })))).filter((x) => x.kind === '빈 실행')).toHaveLength(0);
    expect(botFindings(facts([job({ noChange: true }), job({ noChange: true })])).filter((x) => x.kind === '빈 실행')).toHaveLength(0);
  });
  it('flags a root sent back three or more times', () => {
    const js = Array.from({ length: 3 }, (_, i) => job({ name: `s${i}`, kind: '돌려보냄', root: 'goal:blog:x' }));
    expect(botFindings(facts(js)).some((x) => x.kind === '돌려보내기 반복' && x.problem.includes('3번'))).toBe(true);
    expect(botFindings(facts(js.slice(0, 2))).some((x) => x.kind === '돌려보내기 반복')).toBe(false);
  });
  it('flags two timers running one command', () => {
    const f = botFindings(facts([], { timers: [timer({ timer: 'abc.timer' }), timer({ timer: 'bcd.timer' })] }));
    expect(f.some((x) => x.kind === '역할 겹침' && x.evidence.includes('abc.timer · bcd.timer'))).toBe(true);
  });
  it('flags stale, undated and ghost-timer wiki pages', () => {
    const wiki = [parseWikiBot('old', 'updated: 2026-10-01, source: x\n\n- gone.timer 가 돈다'), parseWikiBot('nodate', '# x'), parseWikiBot('fresh', 'updated: 2026-12-01, source: x')];
    const f = botFindings(facts([], { wiki }));
    expect(f.filter((x) => x.id.startsWith('stale:')).map((x) => x.id)).toEqual(['stale:old']);
    expect(f.some((x) => x.id === 'nodate:nodate')).toBe(true);
    expect(f.some((x) => x.id === 'ghost:old')).toBe(true);
    expect(f.some((x) => x.id.endsWith(':fresh'))).toBe(false);
  });
  it('flags a wiki period that differs from the real timer, not one within 20%', () => {
    const w = (n: number) => [parseWikiBot('bot', `updated: 2026-12-01, x\n- abc.timer 는 ${n}분마다`)];
    expect(botFindings(facts([], { wiki: w(30), timers: [timer({ everySec: 3600 })] })).some((x) => x.kind === '주기 불일치')).toBe(true);
    expect(botFindings(facts([], { wiki: w(60), timers: [timer({ everySec: 3600 })] })).some((x) => x.kind === '주기 불일치')).toBe(false);
  });
  it('lists the top consumers and sorts by weight', () => {
    const f = botFindings(facts([job({ tokens: 900_000, tab: 'big' }), job({ tokens: 10, tab: 'small', name: 'k' })]));
    expect(f.filter((x) => x.kind === '토큰 상위')[0]!.problem).toContain('big');
    expect(f.map((x) => x.weight)).toEqual([...f.map((x) => x.weight)].sort((a, b) => b - a));
  });
});

describe('parseWikiBot', () => {
  it('reads the date, timers and periods', () => {
    const b = parseWikiBot('x', 'updated: 2026-11-08, source: y\n\n- foo.timer 2시간마다\n- bar.timer');
    expect(b).toMatchObject({ updated: '2026-11-08', timers: ['foo.timer', 'bar.timer'] });
    expect(b.cadence).toEqual([{ timer: 'foo.timer', everySec: 7200, line: '- foo.timer 2시간마다' }]);
  });
});
