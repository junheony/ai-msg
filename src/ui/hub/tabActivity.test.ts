/** 개요 「탭마다 지금 하는 일」 (tabActivity.ts): order, honest gaps, owner vs running, engines, KST time, counts = rows. */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { HubMode } from '../../shared/hub-types';
import type { OrgSnapshot } from '../../shared/org-types';
import type { ApprovalItem, ControlsState, RunItem } from './controls/types';
import type { Leak } from './briefing';
import type { OwnerDecide } from './glance';
import { numsOf } from './board';
import { HUB_MODES } from './modes';
import { ACT_ORDER, activityVerdict, atText, countsOfRows, driveOfRun, engineName, engineOfRun, loopWhy, rowKeyOf, tabActivityOf, type ActInput } from './tabActivity';

const NOW = Date.parse('2026-12-04T06:00:00Z'); // 15:00 KST
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();
const mode = (o: Partial<HubMode>): HubMode => ({ id: 'msg', name: 'x', state: 'ok', lastActivity: null, metrics: {}, alerts: [], links: [], sources: [], ...o });
const run = (o: Partial<RunItem>): RunItem => ({
  id: 'r', root: 'jobs', name: 'job', path: '/j', title: '매수 신호 점검', mode: null, engine: 'claude', account: 'a', launchedByMsg: true, alive: false, live: false,
  working: false, stalled: false, startedAt: ago(30), endedAt: null, updatedAt: ago(10), statusKind: 'none', limitHit: false, reason: null, summary: null,
  hasReport: true, locked: false, source: 'msg', ...o,
} as unknown as RunItem);
const ask = (mode: string, text = '실주문 보정 프로브'): OwnerDecide => ({
  item: { id: `a-${mode}`, mode, title: text, createdAt: ago(60) } as unknown as ApprovalItem, who: mode, text, detail: null, weighty: true, share: '실거래', branch: null, why: '실제 돈이 움직여서 직접 정하셔야 해요.',
});
const ctl = (o: Partial<ControlsState> = {}): ControlsState => ({ engines: [], approvals: { pending: [], decided: [] }, waits: [], loop: null, glance: null, ...o } as unknown as ControlsState);
const input = (o: Partial<ActInput>): ActInput => ({ tabs: HUB_MODES, modes: [], st: ctl(), runs: [], org: null, decide: [], leaks: [], now: NOW, ...o });
const byKey = (o: Partial<ActInput>) => Object.fromEntries(tabActivityOf(input(o)).rows.map((r) => [r.key, r]));

describe('rows', () => {
  it('one row per rail tab (개요·확인 필요 out, X and Telegram one row) plus loop, autopilot and server jobs', () => {
    const keys = tabActivityOf(input({})).rows.map((r) => r.key).sort();
    const tabs = HUB_MODES.map((m) => m.id).filter((id) => id !== 'home' && id !== 'attn' && id !== 'x' && id !== 'telegram');
    expect(keys).toEqual([...tabs, 'xtg', 'loop', 'autopilot', 'jobs'].sort());
  });

  it('order: 오너 확인 대기, 막힘, 실행 중, 주의, 대기, 데이터 없음; rail order within a state', () => {
    const { rows } = tabActivityOf(input({
      modes: [mode({ id: 'msg' }), mode({ id: 'nexus', state: 'down', alerts: [{ level: 'bad', text: '연결 실패' }] }), mode({ id: 'ops', state: 'warn', alerts: [{ level: 'warn', text: '하트비트 정지' }] }), mode({ id: 'quant' })],
      runs: [run({ id: 'q', mode: 'quant', live: true, alive: true })],
      decide: [ask('trading')],
    }));
    const ranks = rows.map((r) => ACT_ORDER.indexOf(r.state));
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(rows.slice(0, 3).map((r) => [r.key, r.state])).toEqual([['trading', 'owner'], ['nexus', 'blocked'], ['quant', 'running']]);
    expect(rows.find((r) => r.key === 'ops')!.word).toBe('주의');
  });

  it('counts are the rows counted, and the sentence names the same rows', () => {
    const { rows, counts } = tabActivityOf(input({ modes: [mode({ id: 'nexus', state: 'down' }), mode({ id: 'msg' })], decide: [ask('msg')] }));
    expect(counts).toEqual({ ...countsOfRows(rows), ownerItems: 1 });
    expect(counts.total).toBe(rows.length);
    for (const s of ACT_ORDER) expect(counts[s]).toBe(rows.filter((r) => r.state === s).length);
    expect(counts.owner + counts.blocked + counts.running + counts.warn + counts.idle + counts.none).toBe(rows.length);
    expect(activityVerdict(rows, 1)).toBe('NEXUS 막힘, 정하실 일 1건');
    expect(activityVerdict([], null)).toBe('탭 상태 데이터 없음');
  });
});

describe('nothing made up', () => {
  it('a tab with no feed and no runs is 데이터 없음 with the reason, and no engine, time or result', () => {
    const blog = byKey({}).blog!;
    expect(blog).toMatchObject({ state: 'none', word: '데이터 없음', doing: null, noData: '이 탭은 상태 피드가 없어요', engine: null, at: null, last: null, drive: null });
  });
  it('a mode the status could not read, with no runs, says it could not read it', () => {
    expect(byKey({ modes: [mode({ id: 'yapping', state: 'unknown' })] }).xtg).toMatchObject({ state: 'none', noData: '상태를 읽지 못했어요' });
  });
  it('loop, autopilot and jobs without their feeds say which feed is missing', () => {
    const r = byKey({ st: null, runs: null });
    expect(r.loop).toMatchObject({ state: 'none', noData: '제어 정보를 읽지 못했어요' });
    expect(r.autopilot).toMatchObject({ state: 'none', noData: '자동 머지 기록을 읽지 못했어요' });
    expect(r.jobs).toMatchObject({ state: 'none', noData: '작업 목록과 조직 피드를 읽지 못했어요' });
  });
  it('a blocked row whose record does not name who unblocks it says null (shown as 기록 없음), never a guess', () => {
    expect(byKey({ modes: [mode({ id: 'nexus', state: 'down' })] }).nexus).toMatchObject({ state: 'blocked', who: null });
  });
});

describe('owner vs running', () => {
  it('an open owner decision wins over a running job on the same tab, amber word, the owner unblocks it', () => {
    const q = byKey({ modes: [mode({ id: 'quant' })], runs: [run({ mode: 'quant', live: true, alive: true })], decide: [ask('quant'), ask('quant', '두 번째')] }).quant!;
    expect(q).toMatchObject({ state: 'owner', word: '오너 확인 대기', who: '오너', drive: 'owner', doing: '실주문 보정 프로브 외 1건', atKind: 'asked' });
    expect(q.why).toContain('실제 돈');
  });
  it('a running job is 실행 중 with its start time, engine and who started it; not waiting on the owner', () => {
    const q = byKey({ modes: [mode({ id: 'quant' })], runs: [run({ mode: 'quant', live: true, alive: true, startedAt: ago(12), loop: { root: 'goal:quant:1', depth: 0, from: 'x' } as RunItem['loop'] })] }).quant!;
    expect(q).toMatchObject({ state: 'running', word: '실행 중', engine: 'Claude a', at: ago(12), atKind: 'started', drive: 'auto', who: null });
  });
  it('a blocked run: its reason, and the loop that launched it retries (봇); a quota block is 시간', () => {
    const leak = (id: string): Leak => ({ key: `blocked:${id}`, kind: 'blocked', tone: 'warn', mode: 'ops', who: 'OPS', text: '프린터 점검', sub: '막힌 이유: 재측정 시각 미도래', more: 0, since: ago(5), runId: id });
    const looped = byKey({ modes: [mode({ id: 'ops' })], runs: [run({ id: 'b', mode: 'ops', statusKind: 'blocked', loop: { root: 'goal:ops:1', depth: 0, from: 'x' } as RunItem['loop'] })], leaks: [leak('b')] }).ops!;
    expect(looped).toMatchObject({ state: 'blocked', doing: '프린터 점검', why: '막힌 이유: 재측정 시각 미도래', who: '봇' });
    const quota = byKey({ modes: [mode({ id: 'ops' })], runs: [run({ id: 'b', mode: 'ops', statusKind: 'blocked', limitHit: true })], leaks: [leak('b')] }).ops!;
    expect(quota.who).toBe('시간');
    const mine = byKey({ modes: [mode({ id: 'ops' })], runs: [run({ id: 'b', mode: 'ops', statusKind: 'blocked' })], leaks: [leak('b')] }).ops!;
    expect(mine.who).toBe('오너');
  });
  it('a paused mode is 대기 driven by the owner, not a problem', () => {
    expect(byKey({ modes: [mode({ id: 'updown', state: 'idle', paused: { since: null, signal: 'x' } })] }).updown).toMatchObject({ state: 'idle', drive: 'owner', doing: '오너가 일부러 멈춰 뒀어요' });
  });
  it('a loop run is placed on the tab its chain works for, even when launched in ops', () => {
    const keys = new Set(['ops', 'quant']);
    expect(rowKeyOf({ mode: 'ops', name: '20261204-quant-pess-g2-g3', loop: { root: 'goal:quant:2026-12-04:1' } }, keys)).toBe('quant');
    expect(rowKeyOf({ mode: 'ops', name: 'printer-check' }, keys)).toBe('ops');
    expect(rowKeyOf({ mode: 'x' }, new Set(['xtg']))).toBe('xtg');
    expect(rowKeyOf({ mode: null, name: 'grok-scan' }, keys)).toBeNull();
  });
});

describe('engine and drive', () => {
  it('Claude by seat, Codex, Hermes, 그록봇; ids the loop or org wrote said the same way', () => {
    expect(engineOfRun({ engine: 'claude', account: 'b', source: 'msg' })).toBe('Claude b');
    expect(engineOfRun({ engine: 'claude', account: null, source: 'msg' })).toBe('Claude');
    expect(engineOfRun({ engine: 'codex', account: 'codex', source: 'msg' })).toBe('Codex');
    expect(engineOfRun({ engine: 'hermes', account: 'hermes', source: 'msg' })).toBe('Hermes');
    expect(engineOfRun({ engine: null, account: null, source: 'grok' })).toBe('그록봇');
    expect(engineOfRun({ engine: null, account: null, source: 'worktree' })).toBeNull();
    expect(engineName('hermes')).toBe('Hermes');
    expect(engineName('gpt-5')).toBe('gpt-5');
    expect(engineName(undefined)).toBeNull();
  });
  it('autopilot is 규칙/자동; the loop says the engine of its last launch', () => {
    const st = ctl({
      loop: { enabled: true, killed: false, dailyCap: 72, today: 11, lastTickAt: ago(3), nextAt: null, timerQuiet: false, stalled: [], running: 'goal:quant:1', goals: [], assigns: [],
        last: { ts: ago(12), act: 'launched', run: 'goal:quant:1', engine: 'hermes', goal: 'quant', why: '목표 실행 quant 1/4 · pess 원인 분해 · Claude 작업 2/2개 실행 중 → Hermes' } } as unknown as ControlsState['loop'],
      glance: { loop: { merged: ['a'], blocked: [], held: [], released: [] } } as unknown as ControlsState['glance'],
    });
    const r = byKey({ st });
    expect(r.autopilot).toMatchObject({ engine: '규칙/자동', drive: 'auto', state: 'idle', last: '24시간 머지 1, 막힘 0' });
    expect(r.loop).toMatchObject({ state: 'running', engine: 'Hermes', doing: 'QUANT 탭 일을 돌리는 중', at: ago(12), atKind: 'started', last: '오늘 11/72회' });
    const tr = ctl({ loop: { ...st.loop!, last: { ...st.loop!.last!, goal: 'trading' } } as ControlsState['loop'] });
    expect(byKey({ st: tr }).loop!.doing).toBe('트레이딩 탭 일을 돌리는 중');
    expect(loopWhy('목표 실행 quant 1/4 · pess 원인 분해 · Claude 작업 2/2개 실행 중 → Hermes')).toBe('목표 실행 quant 1/4, pess 원인 분해');
  });
  it('autopilot waiting on a merge approval is the owner\'s, blocked branches with a fix job are the bot\'s', () => {
    const g = (o: object) => ctl({ glance: { loop: { merged: [], blocked: [], held: [], released: [], ...o } } as unknown as ControlsState['glance'] });
    expect(byKey({ st: g({ held: [{ branch: 'b' }] }) }).autopilot).toMatchObject({ state: 'owner', who: '오너' });
    const org = { linked: true, autopilot: { at: ago(4), merged: 0, blocked: 1, fixJobs: 2 }, queue: { ready: 0, running: 0, done: 0, waitingQuota: 0 }, jobs: [] } as unknown as OrgSnapshot;
    expect(byKey({ st: g({ blocked: [{ branch: 'b', why: '테스트 실패' }] }), org }).autopilot).toMatchObject({ state: 'blocked', who: '봇', why: '테스트 실패' });
  });
  it('drive: loop, autopilot and bots are 자동; a run the owner launched from MSG is 오너; otherwise unknown', () => {
    expect(driveOfRun({ loop: { root: 'g', depth: 0, from: 'g' } as RunItem['loop'], autopilot: null, source: 'msg', launchedByMsg: true })).toBe('auto');
    expect(driveOfRun({ loop: null, autopilot: null, source: 'grok', launchedByMsg: false })).toBe('auto');
    expect(driveOfRun({ loop: null, autopilot: null, source: 'msg', launchedByMsg: true })).toBe('owner');
    expect(driveOfRun({ loop: null, autopilot: null, source: 'worktree', launchedByMsg: false })).toBeNull();
  });
  it('unattributed runs (그록봇, worktrees) land on the server jobs row', () => {
    const r = byKey({ runs: [run({ id: 'g', mode: null, name: 'scan', source: 'grok', engine: null, account: null, working: true, live: false })] });
    expect(r.jobs).toMatchObject({ state: 'running', engine: '그록봇', drive: 'auto' });
  });
});

describe('time', () => {
  it('relative on the row, the absolute KST time for the title; nothing for none or garbage', () => {
    expect(atText(ago(12), NOW)).toEqual({ rel: '12분 전', abs: '2026-12-04 14:48 KST' });
    expect(atText('2026-12-03T15:30:00Z', NOW)).toEqual({ rel: '14시간 전', abs: '2026-12-04 00:30 KST' });
    expect(atText(null, NOW)).toBeNull();
    expect(atText('어제', NOW)).toBeNull();
  });
  it('a finished run gives the last result and the last activity time', () => {
    const r = byKey({ modes: [mode({ id: 'trading', lastActivity: ago(90) })], runs: [run({ mode: 'trading', statusKind: 'done', endedAt: ago(20) })] }).trading!;
    expect(r).toMatchObject({ state: 'idle', last: '끝남 · 매수 신호 점검', at: ago(20), atKind: 'last' });
  });
});

describe('the tiles the board replaced', () => {
  it("a tab row keeps the tile's numbers (board.ts numsOf), even while it waits on the owner; no feed, no numbers", () => {
    const m = mode({ id: 'trading', page: { kpis: [{ label: '일간 손익', value: '+12.4', unit: 'USDT' }] } as unknown as HubMode['page'], metrics: { '할 일': 3 } });
    const rows = byKey({ modes: [m], decide: [ask('trading')] });
    expect(rows.trading).toMatchObject({ state: 'owner', nums: numsOf(m) });
    expect(rows.trading!.nums.map((n) => n.label)).toContain('일간 손익');
    expect(rows.design!.nums).toEqual([]);
  });
});

describe('colour tokens', () => {
  const css = (p: string) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), p), 'utf8');
  it('주의 is --warn and 오너 확인 대기 is --gauge-warn (#ffc247), two different colours', () => {
    const a = css('activity.css');
    expect(a).toMatch(/\[data-state="owner"\][^{]*\{[^}]*background: var\(--gauge-warn\)/);
    expect(a).toMatch(/\[data-state="warn"\][^{]*\{[^}]*background: var\(--warn\)/);
    expect(a).not.toMatch(/\[data-state="warn"\][^{]*\{[^}]*--gauge-warn/);
    const ink = css('ink.css');
    const v = (name: string) => new RegExp(`${name}:\\s*(#[0-9a-f]+)`, 'i').exec(ink)?.[1]?.toLowerCase();
    expect(v('--gauge-warn')).toBe('#ffc247');
    expect(v('--warn')).toBeTruthy();
    expect(v('--warn')).not.toBe(v('--gauge-warn'));
  });
});

describe('tile numbers, honest', () => {
  it('a number whose value is a 데이터 없음 placeholder is not shown as a number', () => {
    const m = mode({ id: 'game', metrics: { '전체 게시': '데이터 없음', '검증 후 변경': 0 } });
    expect(byKey({ modes: [m] }).game!.nums).toEqual([{ label: '검증 후 변경', value: '0' }]);
  });
});

describe('headline count = chip count (P0-2)', () => {
  it('the verdict and the 오너 확인 대기 chip count the same pending set: 「N곳 · M건」', () => {
    const decide = [ask('trading'), ask('trading', '두 번째'), ask('msg')];
    const { rows, counts } = tabActivityOf(input({ modes: [mode({ id: 'trading' }), mode({ id: 'msg' })], decide }));
    expect(counts.ownerItems).toBe(decide.length);
    expect(counts.owner).toBe(rows.filter((r) => r.state === 'owner').length);
    expect(activityVerdict(rows, counts.ownerItems)).toContain(`정하실 일 ${decide.length}건`);
    expect(activityVerdict(rows, 0)).toContain('정하실 일 없음');
    expect(tabActivityOf(input({ decide: [] })).counts.ownerItems).toBe(0);
  });
});
