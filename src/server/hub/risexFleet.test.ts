import { describe, expect, it } from 'vitest';
import { DEPOSIT_MIN_USD, changeDidNotApply, currentSizing, depositWarning, digestAutosize, digestJournal, parseTimerNext } from './risexFleet';

const NOW = Date.parse('2026-12-04T03:00:00Z'); // 12:00 KST
const at = (minAgo: number): string => new Date(NOW - minAgo * 60_000).toISOString().replace(/\.\d+Z$/, '+00:00');
const line = (minAgo: number, msg: string): string => `${at(minAgo)} max-linuxserver env[1054571]: ${msg}`;

describe('digestJournal', () => {
  it('takes the newest balance line, weights bps by volume, and windows 4h / 24h / 6h', () => {
    const text = [
      line(1500, '[x] cycle 1: $1 volume and $1 cost left today · balance $9,999.00 · x'), // older than the window of interest, still a balance line
      line(600, '[x] cycle 2: $2 volume and $2 cost left today · balance $2,805.70 · x'),
      line(100, '[x] cycle 3: $3 volume and $3 cost left today · balance $2,799.23 · x'),
      line(300, '  closed 0.1 @ avg $1 fee $0.1 | held 5s | vol $100,000 cost $30.00 (3.00 bps)'),
      line(30, '  closed 0.1 @ avg $1 fee $0.1 | held 5s | vol $300,000 cost $60.00 (2.00 bps)'),
      line(20, '  closed 0.1 @ avg $1 fee $0.1 | held 5s | vol $100,000 cost -$10.00 (-1.00 bps)'),
      line(1600, '  closed 0.1 @ avg $1 fee $0.1 | held 5s | vol $100,000 cost $99.00 (9.00 bps)'), // older than 24h: ignored
      line(40, 'RT#7 SPY LONG qty=0.1 bound=$735 depth=5 -> FIRE'), line(35, 'RT#8 SPY SHORT qty=0.1 bound=$735 depth=5 -> FIRE'), line(33, 'RT#9 XAU LONG qty=0.1 bound=$7 depth=5 -> FIRE'),
      line(500, 'RT#6 QQQ LONG qty=0.1 bound=$735 depth=5 -> FIRE'), // outside 6h
      line(200, 'epoch 4 · halted HALTED_UNCERTAIN · trading_enabled true'), line(400, 'HALT again'),
      'garbage line without a timestamp',
    ].join('\n');
    const d = digestJournal(text, NOW);
    expect(d.collateral).toEqual({ usd: 2799.23, at: new Date(NOW - 100 * 60_000).toISOString() });
    expect(d.rt4h).toBe(2);
    expect(d.bp4h).toBeCloseTo((50 / 400_000) * 1e4, 6); // 4h: 300k@$60 + 100k@-$10 = 400k, $50
    expect(d.rt24h).toBe(3); // the 1600-min-old trip is outside 24h
    expect(d.bp24h).toBeCloseTo((80 / 500_000) * 1e4, 6);
    expect(d.halts6h).toBe(1); // the 200-min line; the 400-min one is older than 6h
    expect(d.markets6h).toEqual(['SPY', 'XAU']);
  });

  it('empty or unrelated text reads as no data: null collateral and bps, never a number', () => {
    expect(digestJournal('', NOW)).toMatchObject({ collateral: null, bp4h: null, bp24h: null, rt24h: 0, halts6h: 0, markets6h: [] });
  });
});

describe('digestAutosize', () => {
  const ts = (minAgo: number): number => (NOW - minAgo * 60_000) / 1000;
  it('latest decision gives the applied sizing; the last change comes from the log, else state.json', () => {
    const state = { ark: { last_change_ts: ts(1000), last_applied: { clip: 360, vol: 360000, cost: 145 } }, kkaebubu: { last_change_ts: ts(2000), last_applied: { clip: 300, vol: 300000, cost: 80 } } };
    const changes = [{ ts: ts(1000), account: 'ark', before: { clip: 300, vol: 300000, cost: 120 }, after: { clip: 360, vol: 360000, cost: 145 } }];
    const decisions = [
      { ts: ts(500), account: 'ark', cur: { clip: 100, vol: 1, cost: 1 }, action: 'none', why: 'old' },
      { ts: ts(100), account: 'ark', cur: { clip: 360, vol: 360000, cost: 145 }, action: 'none', why: 'min interval' },
    ];
    const ark = digestAutosize('ark', state, changes, decisions);
    expect(ark.sizing).toEqual({ clip: 360, vol: 360000, cost: 145 });
    expect(ark.lastChange).toEqual({ at: new Date(ts(1000) * 1000).toISOString(), before: { clip: 300, vol: 300000, cost: 120 }, after: { clip: 360, vol: 360000, cost: 145 } });
    expect(ark.decision).toMatchObject({ action: 'none', why: 'min interval' });
    const kk = digestAutosize('kkaebubu', state, changes, decisions); // not in the log: state.json only, no before
    expect(kk.sizing).toEqual({ clip: 300, vol: 300000, cost: 80 });
    expect(kk.lastChange).toMatchObject({ before: null, after: { clip: 300 } });
    expect(kk.decision).toBeNull();
    expect(digestAutosize('bs', null, [], [])).toEqual({ sizing: null, lastChange: null, decision: null });
  });

  it('the 12-04 BS case: 12:50 and 15:50 changes failed verify and were reverted — clip stays $320, not new $60', () => {
    const applied = { clip: 320, vol: 320000, cost: 90 };
    const attempted = { clip: 60, vol: 100000, cost: 15 };
    const state = { bs: { last_change_ts: ts(2000), last_applied: applied } };
    const fail = (minAgo: number) => ({ ts: ts(minAgo), account: 'bs', before: applied, after: attempted, verify: [false, 'unit restarted again'], reverted: true });
    const dec = (minAgo: number) => ({ ts: ts(minAgo), account: 'bs', cur: applied, action: 'change', why: 'bal $13 -> clip target 60', new: attempted, clip_target: 60 });
    const changes = [fail(200), fail(99)];
    const decisions = [dec(201), dec(100)];
    const bs = digestAutosize('bs', state, changes, decisions);
    expect(bs.sizing).toEqual(applied);
    expect(bs.lastChange).toMatchObject({ before: applied, after: attempted, reverted: true });
    expect(bs.decision).toMatchObject({ action: 'change', why: 'bal $13 -> clip target 60' });
    expect(changeDidNotApply(changes[1]!)).toBe(true);
    expect(currentSizing(decisions[1]!, changes[1]!, state.bs)).toEqual(applied);
    // failed verify alone (no reverted flag, no last_applied): fall back to before
    const verifyOnly = { ts: ts(99), account: 'bs', before: applied, after: attempted, verify: [false, 'unit restarted again'] };
    expect(currentSizing(decisions[1]!, verifyOnly, null)?.clip).toBe(320);
  });

  it('a change that applied and was not reverted uses new', () => {
    const before = { clip: 320, vol: 320000, cost: 90 };
    const after = { clip: 60, vol: 100000, cost: 15 };
    const state = { bs: { last_change_ts: ts(99), last_applied: after } };
    const changes = [{ ts: ts(99), account: 'bs', before, after, verify: [true, 'ok'] }];
    const decisions = [{ ts: ts(100), account: 'bs', cur: before, action: 'change', why: 'bal $13 -> clip target 60', new: after, clip_target: 60 }];
    const bs = digestAutosize('bs', state, changes, decisions);
    expect(bs.sizing).toEqual(after);
    expect(bs.lastChange).toMatchObject({ before, after });
    expect(bs.lastChange?.reverted).toBeUndefined();
    expect(currentSizing(decisions[0]!, changes[0]!, state.bs)?.clip).toBe(60);
  });

});

describe('parseTimerNext / depositWarning', () => {
  it('reads the KST next-run line, nothing else', () => {
    expect(parseTimerNext('Fri 2026-12-04 12:50:00 KST')).toBe('2026-12-04T03:50:00.000Z');
    expect(parseTimerNext('Fri 2026-12-04 12:50:00 UTC')).toBeNull();
    expect(parseTimerNext(null)).toBeNull();
  });
  it('asks for a deposit under $100 or under 2.5x the clip, and stays quiet when unknown', () => {
    expect(depositWarning(93.31, 60)).toMatchObject({ short: '입금 필요' });
    expect(depositWarning(DEPOSIT_MIN_USD - 0.01, null)).not.toBeNull();
    expect(depositWarning(1075, 300)).toBeNull(); // 3.6x
    expect(depositWarning(1200, 320)).toBeNull(); // 3.75x
    expect(depositWarning(700, 300)?.why).toContain('2.3배');
    expect(depositWarning(750, 300)).toBeNull(); // exactly 2.5x is fine
    expect(depositWarning(null, 360)).toBeNull();
  });
});
