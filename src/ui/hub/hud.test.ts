import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HUB_MODE_IDS, type HubMode } from '../../shared/hub-types';
import { OWNER_SHARES } from '../../shared/owner-share';
import { buttonsOf } from '../../shared/decide-rule';
import type { ApprovalItem, ControlsState, RunItem } from './controls/types';
import { flowOf, ownerDecisionsOf, resultsOf } from './glance';
import { botsOf, levelOf, primaryOf, questRestOf, ringStateOf, tickerOf, TICK_ROWS, UNDO, xpOf, xpRowsOf, xpToNext } from './hud';

const T = Date.parse('2026-11-16T03:00:00Z');
const MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();
const run = (o: Partial<RunItem>): RunItem => ({ id: 'jobs:x', root: 'jobs', name: 'x', path: '~/jobs/x', title: '작업', mode: 'msg', engine: 'claude', account: 'b', launchedByMsg: true, pids: [], alive: false, startedAt: iso(T - 90 * MIN), endedAt: iso(T - 60 * MIN), elapsedMs: 30 * MIN, status: 'DONE', statusKind: 'done', limitHit: false, hasReport: true, hasLog: true, locked: null, cwd: null, updatedAt: iso(T - 60 * MIN), ...o });
const appr = (o: Partial<ApprovalItem>): ApprovalItem => ({ id: 'a', from: 'bot', mode: 'msg', kind: 'generic', title: 'T', detail: '', links: [], createdAt: iso(T - 10 * MIN), locked: null, hook: false, ...o });
const ctl = (pending: ApprovalItem[]): ControlsState => ({ csrf: 'c', home: '/h', lockedLabel: 'L', lockedModes: [], bots: [], suggested: 'claude', modes: {}, engines: [], approvals: { pending, decided: [] } });

const pending = [
  appr({ id: 'login', mode: 'video', title: 'YouTube channel login expired', createdAt: iso(T - 1 * MIN) }),
  appr({ id: 'restart', mode: 'ops', title: 'restart listing-hedged-ddari.service', createdAt: iso(T - 2 * MIN) }),
  appr({ id: 'held', from: 'msg-autopilot', kind: 'pr-merge', title: '머지 승인 필요: fix/a-1116', createdAt: iso(T - 3 * MIN) }),
  appr({ id: 'held2', from: 'msg-autopilot', kind: 'pr-merge', title: '머지 승인 필요: fix/b-1116', createdAt: iso(T - 4 * MIN) }),
  appr({ id: 'nexus', title: 'NEXUS labels', createdAt: iso(T - 5 * MIN) }),
];
const runs = [
  run({ id: 'jobs:a', name: 'trading-fix', mode: 'trading' }),
  run({ id: 'jobs:b', name: 'trading-more', mode: 'trading', endedAt: iso(T - 30 * MIN) }),
  run({ id: 'jobs:c', name: 'shorts', mode: 'video', status: 'PARTIAL', statusKind: 'partial' }),
  run({ id: 'jobs:m', name: 'quant-move', mode: 'quant', live: true, alive: true, statusKind: 'none', status: null, endedAt: null, movedAt: iso(T - 2 * MIN) }),
  run({ id: 'jobs:g', name: 'grok-thing', mode: null as unknown as string, live: true, alive: true, statusKind: 'none', status: null, endedAt: null, movedAt: iso(T - 3 * MIN) }),
];

describe('개요 HUD — every figure comes from the list behind it', () => {
  it('T1: 정하실 일 = the pinned quest + the 나머지 tiles', () => {
    const d = ownerDecisionsOf(ctl(pending), {}, T)!;
    const rest = questRestOf(d.items);
    expect(d.items.length).toBe(4);
    expect(1 + rest.reduce((s, t) => s + t.n, 0)).toBe(d.items.length);
    expect(rest).toEqual([{ share: '배포', n: 1 }, { share: '머지', n: 2 }]);
    expect(questRestOf([])).toEqual([]);
  });

  it('T2: the quest primary is buttonsOf (the Telegram rule); 실거래·키·삭제 are always locked', () => {
    const cards = OWNER_SHARES.flatMap((share) => [false, true].map((hook) => ({ item: appr({ title: `${share} 요청`, hook }), share })));
    for (const c of cards) expect(primaryOf(c)).toBe(buttonsOf(c.item, c.share));
    for (const share of OWNER_SHARES) if (UNDO[share].undo === '되돌리기 없음') expect(primaryOf({ item: appr({ title: 'x' }), share })).toBe('open');
    // an executor hook opens even a 로그인
    expect(primaryOf({ item: appr({ title: 'x', hook: true }), share: '로그인' })).toBe('open');
  });

  it('T3: the 24h gauge, the result groups and the XP bars count the same runs', () => {
    const groups = resultsOf(runs, T);
    const resultN = groups.reduce((s, g) => s + g.rows.length, 0);
    const xp = xpRowsOf(groups, () => undefined);
    expect(xp.reduce((s, r) => s + r.n, 0)).toBe(resultN);
    expect(xp.find((r) => r.bot === 'trading')!.xp).toBe(20);
    expect(xp.find((r) => r.bot === 'video')!.xp).toBe(0);
  });

  it('T4: the ring tick feed reads only real runs, newest first, at most 4 lines', () => {
    const groups = resultsOf(runs, T);
    const flow = flowOf(runs, T);
    const ticks = tickerOf(groups, flow);
    expect(ticks.length).toBeLessThanOrEqual(TICK_ROWS);
    expect(ticks.map((t) => t.at)).toEqual([...ticks.map((t) => t.at)].sort().reverse());
    expect(new Set(ticks.map((t) => t.key)).size).toBe(ticks.length);
    expect(ticks[0]!.verb).toBe('하는 중');
  });

  it('T5: nine avatars in hub order; a ring spins only for a mapped moving run, an unmapped one spins none', () => {
    const modes: HubMode[] = HUB_MODE_IDS.map((id) => ({ id, state: id === 'ops' ? 'down' : 'ok' }) as HubMode);
    const flow = flowOf(runs, T);
    const d = ownerDecisionsOf(ctl(pending), {}, T)!;
    const bots = botsOf(modes, flow.moving, d.items);
    expect(bots.map((b) => b.id)).toEqual([...HUB_MODE_IDS]);
    const by = Object.fromEntries(bots.map((b) => [b.id, b]));
    expect(by.quant!.state).toBe('work');
    expect(by.video!.state).toBe('wait');
    expect(by.ops!.state).toBe('down');
    expect(by.msg!.work).toBe(0);
    expect(bots.reduce((s, b) => s + b.work, 0)).toBe(flow.moving.filter((r) => r.mode).length);
    expect(ringStateOf(undefined, 0, 0)).toBe('hold');
    expect(ringStateOf({ state: 'ok', paused: { since: null, signal: 'x' } }, 0, 0)).toBe('hold');
  });

  it('T6: every bot colour token lives in ink.css', () => {
    const ink = readFileSync(new URL('./ink.css', import.meta.url), 'utf8');
    for (const id of HUB_MODE_IDS) expect(ink).toMatch(new RegExp(`--hud-bot-${id}:\\s*#[0-9a-f]{6}`));
    for (const t of ['--hud-primary', '--hud-on-primary']) expect(ink).toContain(t);
  });

  it('T8: XP is 10 per finished run, once per run, 0 for partial; levels need the server total', () => {
    expect(xpOf([{ runId: 'a', partial: false }, { runId: 'a', partial: false }, { runId: 'b', partial: true }])).toBe(10);
    expect([0, 49, 50, 149, 150, 500].map(levelOf)).toEqual([1, 1, 2, 2, 3, 5]);
    expect(xpToNext(0)).toBe(50);
    expect(xpToNext(60)).toBe(90);
    const groups = resultsOf(runs, T);
    const rows = xpRowsOf(groups, (id) => (id === 'trading' ? 15 : undefined));
    expect(rows.find((r) => r.bot === 'trading')).toMatchObject({ level: 3, toNext: 150 });
    expect(rows.find((r) => r.bot === 'video')).toMatchObject({ level: null, toNext: null });
  });
});
