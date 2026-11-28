// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { HubView } from '../HubView';
// Preload the real lazy mode page: approval assertions should not time Vite's cold transform.
import '../HubPage';
import { hubStatusFixture } from '../__fixtures__/status';
import type { HubFeed } from '../useHubStatus';
import { approveConsequenceOf, shortTitle } from './Approvals';
import { consequenceOf } from '../../../shared/consequence';
import { createCtlApi, type CtlApi } from './api';
import { loadTab } from './TabButtons';
import type { ApprovalItem, ControlsState, RunItem } from './types';

vi.mock('../lab/LabPanel', () => ({ LabPanel: () => <section data-testid="lab-panel" /> }));
vi.mock('../sr/SrPanel', async () => ({ ...(await vi.importActual<typeof import('../sr/SrPanel')>('../sr/SrPanel')), SrPanel: () => <section data-testid="sr-panel" /> }));
vi.mock('../lab/api', () => ({ liveLabApi: { summary: async () => { throw new Error('offline'); } } }));
vi.mock('../sr/api', () => ({ liveSrApi: { sr: async () => { throw new Error('offline'); }, klines: async () => [] } }));

const T = Date.parse('2026-11-02T03:00:00Z');
const feed: HubFeed = { status: hubStatusFixture(T), error: null, fetchedAt: T, loading: false, refresh: () => {} };
const LOCK = 'QUANT 채팅에서만 승인';

// One timestamp for every fixture: with per-call Date.now() the two rows differ by a millisecond on a slow run and the order flips.
const APPR_AT = new Date(Date.now() - 10 * 60_000).toISOString();
const appr = (o: Partial<ApprovalItem>): ApprovalItem => ({ id: 'a1', from: 'shorts-bot', mode: 'video', kind: 'generic', title: 'Upload ep 5', detail: '', links: [], createdAt: APPR_AT, locked: null, hook: false, ...o });
const run = (o: Partial<RunItem>): RunItem => ({ id: 'jobs:20261102-x', root: 'jobs', name: '20261102-x', path: '~/jobs/20261102-x', title: 'Polish copy', mode: 'msg', engine: 'claude', account: 'b', launchedByMsg: true, pids: [{ pid: 4242, alive: true, source: 'msg', file: 'msg-job.json', stoppable: true, why: null }], alive: true, startedAt: '2026-11-02T02:30:00Z', endedAt: null, elapsedMs: 1_800_000, status: null, statusKind: 'none', limitHit: false, hasReport: false, hasLog: true, locked: null, cwd: '~/ai-msg', updatedAt: '2026-11-02T02:59:00Z', ...o });

function state(o: Partial<ControlsState> = {}): ControlsState {
  const modes = Object.fromEntries(['msg', 'nexus', 'trading', 'video', 'game', 'ops', 'updown', 'quant', 'yapping'].map((m) => [m, { locked: m === 'trading' || m === 'quant', cwd: m === 'msg' ? '~/ai-msg' : m === 'video' ? '~/engineering-shorts' : null, bot: m === 'video' ? 'shorts' : null, pending: 0 }]));
  return {
    csrf: 'c'.repeat(64), home: '/home/u', lockedLabel: LOCK, lockedModes: ['trading', 'quant'], bots: ['msg', 'shorts'], suggested: 'claude', modes,
    engines: [
      { id: 'claude', label: 'Claude', available: true, limitedUntil: null, reason: null, quota: 'anthropic', detail: 'claude-pick' },
      { id: 'codex', label: 'Codex', available: false, limitedUntil: '2026-11-04T06:41:00.000Z', reason: '사용 한도 · 2026-11-04 15:41 KST 해제', quota: 'openai', detail: 'codex exec' },
      { id: 'hermes', label: 'Hermes', available: false, limitedUntil: '2026-11-04T06:41:00.000Z', reason: '사용 한도 · 2026-11-04 15:41 KST 해제', quota: 'openai', detail: 'hermes -z' },
    ],
    approvals: {
      pending: [
        appr({ id: 'a1' }),
        appr({ id: 'pr1', kind: 'pr-merge', mode: 'msg', title: 'Merge feat/hub-controls', pr: { url: 'https://github.com/x/y/pull/9', base: 'main', head: 'feat/hub-controls', files: 12, additions: 840, deletions: 30 } }),
        appr({ id: 'tr1', mode: 'trading', title: 'Enable maker on SR', locked: 'mode trading', lockedLabel: LOCK }),
      ],
      decided: [],
    },
    ...o,
  };
}

function fakeApi(s = state(), runs: RunItem[] = [run({})]) {
  const calls: string[] = [];
  const api: CtlApi = {
    state: vi.fn(async () => s),
    runs: vi.fn(async () => runs),
    read: vi.fn(async (_id: string, what: string) => ({ text: what === 'report' ? '# 보고\n\nSTATUS: DONE' : 'line1\nline2' })),
    decide: vi.fn(async (id: string, d: string) => { calls.push(`decide ${id} ${d}`); }),
    launch: vi.fn(async (b) => { calls.push(`launch ${b.mode} ${b.engine}`); return { run: run({ id: 'jobs:new' }), jobDir: '~/jobs/20261102-new' }; }),
    task: vi.fn(async (b) => { calls.push(`task ${b.bot}`); return { id: 't', file: `~/.msg/tasks/${b.bot}/t.json` }; }),
    stop: vi.fn(async (id: string, pid: number) => { calls.push(`stop ${id} ${pid}`); }),
    rerun: vi.fn(async (id: string, e) => { calls.push(`rerun ${id} ${e}`); return { run: run({}), jobDir: '~/jobs/r' }; }),
    crosspost: vi.fn(async (b) => { calls.push(`crosspost ${b.id} ${b.op}`); return { ok: true as const, id: b.id, op: b.op, result: 'ok' as const }; }),
    factory: vi.fn(async (b) => { calls.push(`factory ${b.id} ${b.op}`); return { ok: true as const, id: b.id, op: b.op, result: 'ok' as const }; }),
    cardAct: vi.fn(async (b) => {
      calls.push(`card ${b.action} ${b.card.key}${b.note ? ` "${b.note}"` : ''}`);
      const record = { id: `r${calls.length}`, card: b.card.key, action: b.action, at: new Date().toISOString(), ...(b.action === 'mute' || b.action === 'tidy' ? {} : { runId: 'jobs:card-run', engine: 'claude' as const }) };
      s.cards = { acts: [...(s.cards?.acts ?? []), record], mutes: b.action === 'mute' ? { ...(s.cards?.mutes ?? {}), [b.card.key]: new Date(Date.now() + 86_400_000).toISOString() } : (s.cards?.mutes ?? {}), tidied: s.cards?.tidied ?? {} };
      return { record, say: '시작했어요' };
    }),
  };
  return { api, calls };
}

const view = (api: CtlApi, mode: Parameters<typeof HubView>[0]['mode'] = 'home', onOpenTerminal?: (c: string) => void) =>
  render(<HubView mode={mode} onChangeMode={() => {}} feed={feed} pushOn={false} controls={api} {...(onOpenTerminal ? { onOpenTerminal } : {})} />);

afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

describe('hub controls on the 개요', () => {
  it('한눈에 > 오너 결정: only a login/deploy/key… card is listed, by the asking mode; the rest is a number; 승인 of a login is one press, 보류 leaves the list', async () => {
    vi.stubEnv('VITE_HUB_OVERVIEW_BOARD', ''); // the 개요 as it is with the 경보판 off (OverviewBoard.test.tsx has it on)
    localStorage.clear();
    const s = state();
    s.approvals.pending = [appr({ id: 'lg', title: 'YouTube channel login expired' }), ...s.approvals.pending];
    const { api, calls } = fakeApi(s);
    view(api, 'home');
    const block = await screen.findByTestId('gl-decide');
    const rows = await waitFor(() => { const r = block.querySelectorAll('[data-decide]'); if (r.length !== 1) throw new Error('rows'); return r; });
    expect([...rows].map((r) => r.getAttribute('data-decide'))).toEqual(['lg']);
    expect(screen.getByTestId('gl-say').textContent).toBe('정하실 일 1건, 로그인 요청이에요');
    // a1 (an upload) and pr1 (an agent's merge) are the agents' to carry on (not MSG's own 자동 처리); tr1 is decided in its chat
    expect(screen.getByTestId('gl-tally').textContent).toContain('다른 에이전트 몫 2건');
    expect(screen.getByTestId('gl-tally').textContent).toContain('해당 채팅에서 정함 1건');
    expect(block.textContent).toContain('영상');
    expect(block.textContent).not.toContain('shorts-bot');
    // a login, no hook: one press records it
    fireEvent.click(within(rows[0] as HTMLElement).getByRole('button', { name: '승인' }));
    await waitFor(() => expect(calls).toContain('decide lg approve'));
    fireEvent.click(within(block.querySelector('[data-decide="lg"]') as HTMLElement).getByRole('button', { name: '보류' }));
    await waitFor(() => expect(block.querySelector('[data-decide="lg"]')).toBeNull());
    expect(screen.getByTestId('gl-tally').textContent).toContain('보류 1건');
    expect(calls.filter((c) => c.startsWith('decide'))).toEqual(['decide lg approve']);
    localStorage.clear();
  });

  it('한눈에: what 승인 changes is the card\'s title (X 팁 2026-11-16), the request\'s own words only when asked', async () => {
    localStorage.clear();
    const s = state();
    s.approvals.pending = [appr({ id: 'lg', title: 'YouTube channel login expired' })];
    const { api } = fakeApi(s);
    view(api, 'home');
    const row = await waitFor(() => { const r = screen.getByTestId('gl-decide').querySelector('[data-decide="lg"]'); if (!r) throw new Error('row'); return r as HTMLElement; });
    expect(within(row).getByTestId('q-then').textContent).toContain('→ 영상의 기다리던 작업이 이어져요');
    expect(within(row).getByTestId('q-undo').textContent).toBe('되돌릴 것 없음');
    expect(within(row).queryByTestId('gl-asked')).toBeNull();
    fireEvent.click(within(row).getByRole('button', { name: '왜 정하셔야 하는지 보기' }));
    expect(within(row).getByTestId('gl-asked').textContent).toMatch(/^요청 · /);
    localStorage.clear();
  });

  it('멈춤 카드: 검증 미달 멈춤만 "새 코드로 다시 채점"이 있고, 확인 창을 거쳐 카드 키와 run 을 보내며 메모는 안 보낸다', async () => {
    localStorage.clear();
    const s = state();
    const loop = { enabled: true, killed: false, dailyCap: 6, chainCap: 3, today: 0, lastTickAt: null, nextAt: null, timerQuiet: false, last: null, running: null, stalled: [{ root: 'jobs:g', run: 'jobs:g', reason: '검증 미달 — 점수 30', at: new Date().toISOString() }, { root: 'jobs:h', run: 'jobs:h', reason: 'timeout after 31s', at: new Date().toISOString() }] };
    (s as { loop: unknown }).loop = loop;
    const { api, calls } = fakeApi(s, [run({})]);
    view(api, 'home');
    const block = await screen.findByTestId('ov-leaks');
    const g = await waitFor(() => { const r = block.querySelector('[data-leak="stall:jobs:g"]'); if (!r) throw new Error('row'); return r as HTMLElement; });
    const h = block.querySelector('[data-leak="stall:jobs:h"]') as HTMLElement | null;
    if (h) { fireEvent.click(within(h).getByRole('button', { name: '더 보기' })); expect(within(h).queryByRole('button', { name: '새 코드로 다시 채점' })).toBeNull(); }
    fireEvent.click(within(g).getByRole('button', { name: '더 보기' }));
    fireEvent.click(within(g).getByRole('button', { name: '새 코드로 다시 채점' }));
    expect(calls.some((c) => c.startsWith('card'))).toBe(false);
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '다시 채점' }));
    await waitFor(() => expect(calls).toContain('card regrade stall:jobs:g'));
    localStorage.clear();
  });

  it('새는 곳: 같은 이유의 멈춤은 한 줄 "N건"으로, 채운 버튼은 패널 맨 위 하나뿐, 묶음엔 한꺼번에 고쳐서 다시', async () => {
    localStorage.clear();
    const s = state();
    const at = new Date().toISOString();
    const why = '같은 실패 2회: 검증 미달 3회 (마지막 42점) · 테스트 끝줄 불일치';
    const stalled = ['goal:video:2026-11-14', 'goal:yapping:2026-11-14', 'goal:game:2026-11-14'].map((root) => ({ root, run: root, reason: why, at }));
    (s as { loop: unknown }).loop = { enabled: true, killed: false, dailyCap: 6, chainCap: 3, today: 0, lastTickAt: null, nextAt: null, timerQuiet: false, last: null, running: null, stalled: [...stalled, { root: 'jobs:h', run: 'jobs:h', reason: 'timeout after 31s', at }] };
    const { api } = fakeApi(s, [run({})]);
    view(api, 'home');
    const block = await screen.findByTestId('ov-leaks');
    const grp = await waitFor(() => { const r = block.querySelector('[data-leak^="stalls:"]'); if (!r) throw new Error('row'); return r as HTMLElement; });
    expect(within(grp).getByTestId('ov-leak-count').textContent).toBe('3건');
    const list = within(grp).getByTestId('ov-leak-group');
    expect(list.textContent).toContain('X · Telegram 목표 점검 · 11/14');
    expect(list.textContent).not.toMatch(/goal:|jobs:/);
    expect(within(grp).getAllByRole('button', { name: '한꺼번에 고쳐서 다시' })).toHaveLength(1);
    expect(block.querySelectorAll('.cb-btn.solid')).toHaveLength(1);
    expect(block.querySelector('.cb-btn.solid')!.closest('[data-leak]')).toBe(block.querySelector('[data-leak]'));
    expect(within(block).queryAllByRole('button', { name: '더' })).toHaveLength(0);
    expect(block.textContent).not.toContain('기록 없음');
    localStorage.clear();
  });

  it('a mode page shows its waiting approvals as a badge; Trading gets no buttons', async () => {
    // No timeout is the contract here: render inside an async act and await the api's own answer, then assert with getBy.
    const mounted = async (api: CtlApi, mode: Parameters<typeof HubView>[0]['mode']): Promise<void> => {
      await import('../HubPage'); // HubView lazy-loads its page: the cold module load is the one slow async step, so settle it first
      await act(async () => { view(api, mode, () => {}); });
      await act(async () => { await vi.mocked(api.state).mock.results[0]!.value; });
    };
    const { api } = fakeApi();
    await mounted(api, 'video');
    const video = within(screen.getByTestId('ctl-acts-video'));
    expect(video.getByLabelText('승인 대기 1건')).toBeTruthy();
    cleanup();
    const trading = fakeApi();
    await mounted(trading.api, 'trading');
    screen.getByTestId('hub-mode-trading');
    expect(screen.queryByTestId('ctl-acts-trading')).toBeNull(); // state has landed: only then is "no buttons" a real claim
  });

  it('an owner request waiting over 24 hours stays in 정하실 일 (owner, 2026-11-11); 승인함 folds it under 오래됨 — once, still decidable', async () => {
    localStorage.clear();
    const s = state();
    const old = new Date(Date.now() - 30 * 3600_000).toISOString();
    s.approvals.pending = [appr({ id: 'a1', title: 'Channel login expired' }), appr({ id: 'o1', title: 'Old deploy of the shorts factory', createdAt: old }), appr({ id: 'o2', mode: 'trading', title: 'Old trading', createdAt: old, locked: 'mode trading', lockedLabel: LOCK })];
    const { api, calls } = fakeApi(s);
    view(api, 'home');
    const block = await screen.findByTestId('gl-decide');
    await waitFor(() => expect([...block.querySelectorAll('[data-decide]')].map((r) => r.getAttribute('data-decide'))).toEqual(['a1', 'o1']));
    const inbox = await screen.findByTestId('approval-inbox');
    expect(inbox.textContent).toContain('결정할 것 1건 · 오래됨 2건');
    const fold = within(inbox).getByTestId('approval-old-fold') as HTMLDetailsElement;
    expect(fold.open).toBe(false);
    expect(fold.querySelector('summary')!.textContent).toBe('오래됨 2건 · 24시간 넘게 대기');
    // each request in one list only
    expect(inbox.querySelectorAll('[data-testid="approval-o1"]')).toHaveLength(1);
    expect(inbox.querySelectorAll('[data-testid="approval-o2"]')).toHaveLength(1);
    expect(within(inbox).queryByTestId('approval-locked-fold')).toBeNull();
    fireEvent.click(within(within(fold).getByTestId('approval-o1')).getByRole('button', { name: '승인' }));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '승인' }));
    await waitFor(() => expect(calls).toContain('decide o1 approve'));
    expect(within(within(fold).getByTestId('approval-o2')).getByTestId('approval-locked')).toBeTruthy();
  });

  it('collapses to a strip when nothing is hub-decidable on a mode page', async () => {
    const s = state();
    s.approvals.pending = [appr({ id: 'nx1', mode: 'video', kind: 'deploy', title: 'NEXUS callJson timeout', locked: 'nexus-engine', lockedLabel: LOCK })];
    s.approvals.decided = [appr({ id: 'nx0', mode: 'video', kind: 'deploy', title: 'NEXUS makeSwr', locked: null, decision: { status: 'approved', by: 'owner', at: '2026-11-09T17:01:24.000Z', note: 'done', hook: 'none' } })];
    const { api } = fakeApi(s);
    view(api, 'video');
    const inbox = await screen.findByTestId('approval-inbox');
    expect(inbox.tagName.toLowerCase()).toBe('details');
    expect((inbox as HTMLDetailsElement).open).toBe(false);
    const strip = within(inbox).getByTestId('approval-strip');
    expect(strip.textContent).toMatch(/^승인함/);
    expect(strip.textContent).toMatch(/다른 곳 1건 · 최근 결정 1건/);
    (inbox as HTMLDetailsElement).open = true;
    expect(await screen.findByTestId('approval-nx1')).toBeTruthy();
    expect(within(screen.getByTestId('approval-nx1')).getByTestId('approval-locked')).toBeTruthy();
  });

  it('approve-inbox-collapse: the 개요 inbox with nothing hub-decidable folds to the idle chip, and opens on a press', async () => {
    const s = state();
    s.approvals.pending = [appr({ id: 'nx1', mode: 'video', kind: 'deploy', title: 'NEXUS callJson timeout', locked: 'nexus-engine', lockedLabel: LOCK })];
    s.approvals.decided = [];
    const { api } = fakeApi(s);
    view(api, 'home');
    const inbox = await screen.findByTestId('approval-inbox') as HTMLDetailsElement;
    expect(inbox.tagName.toLowerCase()).toBe('details');
    expect(inbox.hasAttribute('data-idle')).toBe(true);
    expect(inbox.open).toBe(false);
    expect(within(inbox).getByText(/승인함 0 · 다른 곳 1건/)).toBeTruthy();
    fireEvent.click(inbox.querySelector('summary')!);
    expect(inbox.open).toBe(true);
    expect(await screen.findByTestId('approval-nx1')).toBeTruthy();
  });

  it('NEXUS draws no 승인함 at the page top — its home folds it into the one `승인 N건` line (2026-11-11)', async () => {
    const s = state();
    s.approvals.pending = [appr({ id: 'nx1', mode: 'nexus', kind: 'deploy', title: 'NEXUS callJson timeout', locked: 'nexus-engine', lockedLabel: LOCK })];
    const { api } = fakeApi(s);
    view(api, 'nexus');
    await screen.findByTestId('hub-mode-nexus', {}, { timeout: 5000 });
    expect(screen.queryByTestId('approval-inbox')).toBeNull();
    expect(screen.queryByTestId('tab-next')).toBeNull();
  });

  it('a mode page folds even a decidable request into `승인 N건 ›`: short title, the filed one and its paths under 자세히, buttons when opened', async () => {
    const s = state();
    const long = 'stock-arb-engine 재시작 — 10-02 레이트 가드 미적용으로 바이낸스 IP 418 차단, NEXUS 유닛 5개 동반 실패';
    s.approvals.pending = [
      appr({ id: 'sa1', mode: 'video', kind: 'deploy', title: long, detail: 'stock-arb-engine(/etc/systemd/system/stock-arb-engine.service, PID 5067) 재시작', deploy: { target: 'stock-arb-engine.service' } }),
      appr({ id: 'nx1', mode: 'video', kind: 'deploy', title: 'NEXUS callJson timeout', locked: 'nexus-engine', lockedLabel: LOCK }),
    ];
    s.approvals.decided = [];
    const { api, calls } = fakeApi(s);
    view(api, 'video');
    const inbox = await screen.findByTestId('approval-inbox') as HTMLDetailsElement;
    expect(inbox.open).toBe(false);
    const strip = within(inbox).getByTestId('approval-strip');
    expect(strip.textContent).toBe('승인 1건다른 곳 1건›');
    expect(strip.textContent).not.toMatch(/실패|418|service/);
    fireEvent.click(strip);
    expect(inbox.open).toBe(true);
    const slip = screen.getByTestId('approval-sa1');
    expect(slip.querySelector('h4')!.textContent).toBe('주식 차익 엔진 재시작 승인');
    const more = within(slip).getByTestId('approval-more') as HTMLDetailsElement;
    expect(more.open).toBe(false);
    for (const t of [long, '/etc/systemd/system', 'PID 5067', 'stock-arb-engine.service']) expect(more.textContent).toContain(t);
    expect(within(slip).getByRole('button', { name: '승인' })).toBeTruthy();
    expect(within(slip).getByRole('button', { name: '거절' })).toBeTruthy();
    expect(calls).toEqual([]);
  });

  it('shortTitle: the request before its reason, plain names, 승인 once while waiting', () => {
    expect(shortTitle({ title: 'stock-arb-engine 재시작 — 10-02 레이트 가드 미적용으로 바이낸스 IP 418 차단, NEXUS 유닛 5개 동반 실패' })).toBe('주식 차익 엔진 재시작 승인');
    expect(shortTitle({ title: 'NEXUS callJson 본문 읽기(res.arrayBuffer) 시간 제한 + :3005 재시작' })).toBe('NEXUS 본문 읽기 시간 제한 + 재시작 승인');
    expect(shortTitle({ title: 'PR 머지 승인 요청' })).toBe('PR 머지 승인 요청');
    expect(shortTitle({ title: 'Upload ep 5', decision: { status: 'approved', by: 'o', at: '2026-11-09T00:00:00Z', note: '', hook: 'none' } })).toBe('Upload ep 5');
    expect(shortTitle({ title: 'x'.repeat(80) }).length).toBeLessThanOrEqual(40 + ' 승인'.length);
  });

  it('a trading request is read-only: lock band, no approve or reject', async () => {
    const { api } = fakeApi();
    view(api);
    const slip = await screen.findByTestId('approval-tr1');
    expect(within(slip).getByTestId('approval-locked').textContent).toContain(LOCK);
    expect(within(slip).queryByRole('button', { name: '승인' })).toBeNull();
    expect(within(slip).queryByRole('button', { name: '거절' })).toBeNull();
  });

  it('shows a PR request with its diff stat and the record-only note', async () => {
    const { api } = fakeApi();
    view(api);
    const slip = await screen.findByTestId('approval-pr1');
    // branches are for agents: only inside the folded 자세히(에이전트용)
    expect(slip.querySelector('.agent-detail')!.textContent).toContain('main ← feat/hub-controls');
    expect(slip.querySelector('.agent-detail')!.hasAttribute('open')).toBe(false);
    expect(slip.textContent).toContain('+840');
    expect(slip.textContent).toContain('기록만 남아요');
    expect(within(slip).getByRole('link', { name: /PR 열기/ }).getAttribute('href')).toBe('https://github.com/x/y/pull/9');
  });

  it('approve goes through the confirm dialog before anything is sent', async () => {
    const { api, calls } = fakeApi();
    view(api);
    const slip = await screen.findByTestId('approval-a1');
    fireEvent.change(within(slip).getByRole('textbox'), { target: { value: 'ok' } });
    fireEvent.click(within(slip).getByRole('button', { name: '승인' }));
    expect(calls).toEqual([]);
    const dlg = screen.getByRole('alertdialog');
    fireEvent.click(within(dlg).getByRole('button', { name: '취소' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(calls).toEqual([]);
    fireEvent.click(within(slip).getByRole('button', { name: '승인' }));
    await act(async () => { fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '승인' })); });
    expect(calls).toEqual(['decide a1 approve']);
    expect(api.decide).toHaveBeenCalledWith('a1', 'approve', 'ok');
  });

  it('승인함 confirm: an owner-kind card reads what 승인 changes with its scope and undo, the same lines as the 개요 card; an agent\'s card keeps its words', async () => {
    const dep = appr({ id: 'dep', kind: 'deploy', mode: 'msg', title: 'Deploy video-factory to seoul', humanTitle: '배포 승인: 영상 공장 새 버전', deploy: { target: 'seoul /home/ubuntu/jobs/video-factory-20261115', version: 'deploy.tar sha256 4b10242085c7' } });
    const { api } = fakeApi(state({ approvals: { pending: [dep, appr({ id: 'a1' })], decided: [] } }));
    view(api);
    fireEvent.click(within(await screen.findByTestId('approval-dep')).getByRole('button', { name: '승인' }));
    let dlg = screen.getByRole('alertdialog');
    const consequence = consequenceOf(dep, '배포', { who: '터미널' });
    expect(within(dlg).getByRole('heading').textContent).toBe('영상 공장 새 버전 → 실제 서버에 올라가요');
    expect(within(dlg).getByRole('heading').textContent).toBe(consequence.then);
    expect(within(dlg).getByTestId('confirm-scope').textContent).toBe('이 요청 1건만 · 되돌리기 가능');
    // the card's name is said once (in the result line), not again under it
    expect(dlg.textContent!.split('영상 공장 새 버전').length - 1).toBe(1);
    // what the owner reads: no path, branch, slug, hash, id or status code
    const shown = `${within(dlg).getByRole('heading').textContent}\n${within(dlg).getByTestId('confirm-scope').textContent}`;
    expect(shown).not.toMatch(/[/\\_`{}<>=]|\b[a-z0-9]+(?:-[a-z0-9]+)+\b|\b[0-9a-f]{7,}\b|\b(?:DONE|BLOCKED|pending|approved|undefined|null)\b|\w+\(\)/);
    fireEvent.click(within(dlg).getByRole('button', { name: '취소' }));
    // 「Upload ep 5」 is none of the owner's six kinds: no one result to name, so the old words and no scope line
    fireEvent.click(within(await screen.findByTestId('approval-a1')).getByRole('button', { name: '승인' }));
    dlg = screen.getByRole('alertdialog');
    expect(within(dlg).getByRole('heading').textContent).toBe('이 요청을 승인할까요?');
    expect(within(dlg).queryByTestId('confirm-scope')).toBeNull();
    expect(within(dlg).getByText(shortTitle(appr({ id: 'a1' })))).toBeTruthy();
    fireEvent.click(within(dlg).getByRole('button', { name: '취소' }));
    // 거절 is not 승인: its own question
    fireEvent.click(within(screen.getByTestId('approval-dep')).getByRole('button', { name: '거절' }));
    expect(within(screen.getByRole('alertdialog')).getByRole('heading').textContent).toBe('이 요청을 거절할까요?');
  });

  it('approveConsequenceOf: a choice card keeps its own title, a held merge says the checks come first', () => {
    expect(approveConsequenceOf(appr({ title: 'Sub printer cleanup (merged 4 cards)', humanTitle: '서브 프린터를 어떻게 할지 정하기' }))).toMatchObject({ then: null, scope: '묶음 4건 함께' });
    expect(approveConsequenceOf(appr({ from: 'msg-autopilot', mode: 'msg', kind: 'pr-merge', title: '머지 승인 필요: grok/msg-game-tab-1112' }))).toMatchObject({ then: '이 변경 → 검사 통과 시 메인에 합쳐져요', scope: '이 요청 1건만', undo: '되돌리기 가능' });
    expect(approveConsequenceOf(appr({ id: 'a1' }))).toBeNull();
  });

  it('a refusal stays in the dialog in the server\'s words', async () => {
    const { api } = fakeApi();
    (api.decide as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error(`${LOCK} · mode trading`));
    view(api);
    const slip = await screen.findByTestId('approval-a1');
    fireEvent.click(within(slip).getByRole('button', { name: '거절' }));
    await act(async () => { fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '거절' })); });
    expect(within(screen.getByRole('alertdialog')).getByRole('alert').textContent).toContain(LOCK);
  });
});

/** 직접 입력 is folded under 추천 다음 작업: open it and pick the mode. */
async function openComposer(label = '영상 스튜디오') {
  const box = await screen.findByTestId('recommendations');
  const manual = box.querySelector('details.rec-manual') as HTMLDetailsElement;
  expect(manual.open).toBe(false);
  manual.open = true;
  fireEvent.click(within(manual).getByRole('button', { name: label }));
  return screen.getByTestId('composer');
}

describe('직접 입력 composer', () => {
  it('greys out Codex and Hermes with the reset, launches only after the confirm step', async () => {
    const { api, calls } = fakeApi();
    view(api);
    const dlg = await openComposer();
    // engine, folder and the rules note are folded away until asked for
    expect((within(dlg).getByTestId('composer-advanced') as HTMLDetailsElement).open).toBe(false);
    expect((within(dlg).getByTestId('engine-codex').querySelector('input') as HTMLInputElement).disabled).toBe(true);
    expect((within(dlg).getByTestId('engine-hermes').querySelector('input') as HTMLInputElement).disabled).toBe(true);
    expect(within(dlg).getByTestId('engine-codex').textContent).toContain('해제');
    expect((within(dlg).getByTestId('engine-claude').querySelector('input') as HTMLInputElement).checked).toBe(true);
    expect((within(dlg).getByPlaceholderText(/비우면/) as HTMLInputElement).value).toBe('~/engineering-shorts');
    const next = within(dlg).getByRole('button', { name: '다음' }) as HTMLButtonElement;
    expect(next.disabled).toBe(true);
    fireEvent.change(within(dlg).getByPlaceholderText(/무엇을/), { target: { value: 'Render ep 5 thumbnails' } });
    fireEvent.click(next);
    expect(calls).toEqual([]);
    const confirm = within(dlg).getByTestId('composer-confirm');
    expect(confirm.textContent).toContain('Claude');
    await act(async () => { fireEvent.click(within(confirm).getByRole('button', { name: '실행' })); });
    expect(calls).toEqual(['launch video claude']);
    expect(dlg.textContent).toContain('~/jobs/20261102-new');
  });

  it('봇에게 files into the queue', async () => {
    const { api, calls } = fakeApi();
    view(api);
    const dlg = await openComposer();
    fireEvent.click(within(dlg).getByRole('tab', { name: '봇에게' }));
    fireEvent.change(within(dlg).getByPlaceholderText(/봇이/), { target: { value: 'Three hooks for ep 5' } });
    fireEvent.click(within(dlg).getByRole('button', { name: '다음' }));
    await act(async () => { fireEvent.click(within(dlg).getByRole('button', { name: '큐에 넣기' })); });
    expect(calls).toEqual(['task shorts']);
  });
});

/** 실행 관리 opens as a sheet: here via 직접 입력 → 실행 → "실행 관리 보기". */
async function openRuns() {
  const dlg = await openComposer();
  fireEvent.change(within(dlg).getByPlaceholderText(/무엇을/), { target: { value: 'x' } });
  fireEvent.click(within(dlg).getByRole('button', { name: '다음' }));
  await act(async () => { fireEvent.click(within(dlg).getByRole('button', { name: '실행' })); });
  fireEvent.click(within(dlg).getByRole('button', { name: '실행 관리 보기' }));
  return screen.getByTestId('runs-drawer');
}

describe('실행 관리', () => {
  it('is on no page: not the 개요, not a mode page', async () => {
    for (const m of ['home', 'video'] as const) {
      const { api } = fakeApi();
      view(api, m, () => {});
      await screen.findByTestId(m === 'home' ? 'gl-decide' : 'ctl-acts-video');
      expect(screen.queryByTestId('runs-drawer')).toBeNull();
      expect(document.body.textContent).not.toContain('~/jobs/');
      // the 개요 names what is under way (that is the agents' work), never the job's folder or controls
      if (m === 'video') expect(document.body.textContent).not.toContain('Polish copy');
      cleanup();
    }
  });

  it('opens from 직접 입력 as a sheet: title, 진행 중 / 끝남 / 실패 and time up front, the rest under 자세히; Esc closes it', async () => {
    const { api } = fakeApi(state(), [run({}), run({ id: 'jobs:ok', title: 'Done job', alive: false, pids: [], status: 'DONE', statusKind: 'done', endedAt: '2026-11-02T01:00:00Z', elapsedMs: 600_000 }), run({ id: 'jobs:old', title: 'Old job', alive: false, pids: [], status: 'BLOCKED: limit', statusKind: 'blocked', limitHit: true })]);
    view(api);
    const drawer = await openRuns();
    const live = within(drawer).getByTestId('run-jobs:20261102-x');
    expect(live.querySelector('.ctl-phase')!.textContent).toBe('진행 중');
    expect(within(drawer).getByTestId('run-jobs:ok').querySelector('.ctl-phase')!.textContent).toBe('끝남');
    expect(within(drawer).getByTestId('run-jobs:ok').querySelector('.ctl-run-when')!.textContent).toContain('10분 걸림');
    expect(within(drawer).getByTestId('run-jobs:old').querySelector('.ctl-phase')!.textContent).toBe('실패');
    // path, engine and ID only inside the closed 자세히
    const more = live.querySelector('details.ctl-run-more') as HTMLDetailsElement;
    expect(more.open).toBe(false);
    for (const raw of ['~/jobs/20261102-x', 'Claude b', 'jobs:20261102-x']) expect(more.textContent).toContain(raw);
    const outside = Array.from(live.children).filter((c) => c !== more).map((c) => c.textContent).join(' ');
    expect(outside).not.toMatch(/~\/jobs|Claude|jobs:/);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('runs-drawer')).toBeNull();
  });

  it('진행 단계: 계획 체크리스트와 저장된 단계가 자세히 안에 열리고, 이 단계로 되돌리기는 확인 뒤에만 가며 끝난 작업에만 나온다', async () => {
    const steps = { tracked: true, planFrom: 'progress' as const, plan: [{ text: '화면 고치기', done: true }, { text: '테스트 쓰기', done: false }], checkpoints: [{ n: 1, subject: '화면 고침', at: '2026-11-02T01:00:00Z', latest: false }, { n: 2, subject: '테스트 추가', at: '2026-11-02T02:00:00Z', latest: true }] };
    const { api, calls } = fakeApi(state(), [run({}), run({ id: 'jobs:ok', title: 'Done job', alive: false, pids: [], status: 'DONE', statusKind: 'done' })]);
    api.steps = vi.fn(async () => steps);
    api.revertStep = vi.fn(async (id: string, n: number) => { calls.push(`revert ${id} ${n}`); return { label: '1단계 화면 고침', undone: 1, queued: true }; });
    view(api);
    const drawer = await openRuns();
    const ok = within(drawer).getByTestId('run-jobs:ok');
    expect(within(ok).queryByTestId('run-steps')).toBeNull();
    const more = ok.querySelector('details.ctl-run-more') as HTMLDetailsElement;
    more.open = true;
    fireEvent(more, new Event('toggle'));
    const box = await within(ok).findByTestId('run-steps');
    expect(box.textContent).toContain('1/2 끝남');
    expect(box.textContent).toContain('화면 고치기');
    expect(box.querySelectorAll('.ctl-plan li.done')).toHaveLength(1);
    expect(box.textContent).toContain('1단계');
    expect(box.textContent).toContain('지금 여기');
    // the newest step has no button; the older one has it, and a hash/path never shows
    expect(within(box).getAllByRole('button', { name: '이 단계로 되돌리기' })).toHaveLength(1);
    expect(box.textContent).not.toMatch(/[0-9a-f]{12}|~\/|\/home/);
    fireEvent.click(within(box).getByRole('button', { name: '이 단계로 되돌리기' }));
    expect(calls.some((c) => c.startsWith('revert'))).toBe(false);
    const dlg = screen.getByRole('alertdialog');
    expect(dlg.textContent).toContain('새 기록 한 개');
    expect(dlg.textContent).toContain('억지로 다시 켜지 않고');
    await act(async () => { fireEvent.click(within(dlg).getByRole('button', { name: '되돌리기' })); });
    expect(calls).toContain('revert jobs:ok 1');
    expect((await within(ok).findByRole('status')).textContent).toContain('배포 대기열에 올렸어요');
    // a job that still runs offers no revert
    const live = within(drawer).getByTestId('run-jobs:20261102-x');
    const lm = live.querySelector('details.ctl-run-more') as HTMLDetailsElement;
    lm.open = true;
    fireEvent(lm, new Event('toggle'));
    const lbox = await within(live).findByTestId('run-steps');
    expect(within(lbox).queryByRole('button', { name: '이 단계로 되돌리기' })).toBeNull();
  });

  it('stop needs a confirm and sends the PID', async () => {
    const { api, calls } = fakeApi(state(), [run({}), run({ id: 'jobs:old', title: 'Old job', alive: false, pids: [], status: 'BLOCKED: limit', statusKind: 'blocked', limitHit: true, hasReport: true, engine: 'codex', account: 'codex' })]);
    view(api);
    const drawer = await openRuns();
    const row = within(drawer).getByTestId('run-jobs:20261102-x');
    const old = within(drawer).getByTestId('run-jobs:old');
    expect(old.textContent).toContain('BLOCKED: limit');
    expect(old.textContent).toContain('한도 도달');
    expect(within(old).queryByRole('button', { name: /중지/ })).toBeNull();
    const before = calls.length;
    fireEvent.click(within(row).getByRole('button', { name: '중지' }));
    expect(calls.length).toBe(before);
    expect(screen.getByRole('alertdialog').textContent).toContain('SIGTERM');
    await act(async () => { fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'SIGTERM 보내기' })); });
    expect(calls.slice(before)).toEqual(['stop jobs:20261102-x 4242']);
    expect(screen.getByTestId('runs-drawer')).toBeTruthy();
  });

  it('opens the REPORT rendered and reruns with a picked engine after a confirm', async () => {
    const { api, calls } = fakeApi(state(), [run({ id: 'jobs:old', alive: false, pids: [], hasReport: true, engine: 'codex' })]);
    view(api);
    const drawer = await openRuns();
    const row = within(drawer).getByTestId('run-jobs:old');
    fireEvent.click(within(row).getByRole('button', { name: '보고서' }));
    const v = await screen.findByTestId('viewer-report');
    await waitFor(() => expect(v.querySelector('h1')?.textContent).toBe('보고'));
    // Esc closes the report, not the sheet under it
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('viewer-report')).toBeNull();
    expect(screen.getByTestId('runs-drawer')).toBeTruthy();
    const before = calls.length;
    fireEvent.click(within(row).getByRole('button', { name: '다시 실행' }));
    const dlg = screen.getByRole('alertdialog');
    // the job's own engine (codex) is limited, so Claude is preselected
    expect((within(dlg).getByTestId('engine-claude').querySelector('input') as HTMLInputElement).checked).toBe(true);
    await act(async () => { fireEvent.click(within(dlg).getByRole('button', { name: '다시 실행' })); });
    expect(calls.slice(before)).toEqual(['rerun jobs:old claude']);
  });

  it('a locked run has no stop, rerun or terminal', async () => {
    const { api } = fakeApi(state(), [run({ id: 'jobs:nexus-engine-x', locked: 'nexus-engine', alive: true })]);
    view(api, 'home', () => {});
    const drawer = await openRuns();
    const row = within(drawer).getByTestId('run-jobs:nexus-engine-x');
    expect(within(row).queryByRole('button', { name: /중지|다시 실행|터미널/ })).toBeNull();
    expect(row.textContent).toContain(LOCK);
  });

  it('터미널 on a mode page head opens the folder as an absolute path', async () => {
    const { api } = fakeApi();
    const open = vi.fn();
    view(api, 'video', open);
    const head = await screen.findByTestId('ctl-acts-video');
    fireEvent.click(within(head).getByRole('button', { name: '터미널' }));
    expect(open).toHaveBeenCalledWith('/home/u/engineering-shorts');
  });
});

describe('mode pages', () => {
  it('the Trading room keeps no controls at all', async () => {
    const { api } = fakeApi();
    view(api, 'trading');
    await waitFor(() => expect(api.state).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole('button', { name: '직접 입력' })).toBeNull();
    expect(screen.queryByTestId('recommendations')).toBeNull();
    expect(screen.queryByTestId('approval-inbox')).toBeNull();
    expect(screen.queryByTestId('runs-panel')).toBeNull();
    expect(document.body.textContent).toContain('읽기 전용 · 제어 없음');
  });

  it('QUANT shows its requests read-only and offers nothing to run', async () => {
    const s = state();
    s.approvals.pending.push(appr({ id: 'q1', mode: 'quant', title: 'Rebalance', locked: 'mode quant', lockedLabel: LOCK }));
    const { api } = fakeApi(s);
    view(api, 'quant');
    const slip = await screen.findByTestId('approval-q1');
    expect(within(slip).queryByRole('button')).toBeNull();
    expect(screen.queryByRole('button', { name: '직접 입력' })).toBeNull();
    expect(screen.getByTestId('ctl-locked-quant')).toBeTruthy();
  });

  it('a normal mode page has 직접 입력 in its head and its own requests', async () => {
    const { api } = fakeApi();
    view(api, 'video', () => {});
    const head = await screen.findByTestId('ctl-acts-video');
    expect(head.closest('header')).not.toBeNull();
    expect(within(head).getByRole('button', { name: '직접 입력' })).toBeTruthy();
    expect(await screen.findByTestId('approval-a1')).toBeTruthy();
    expect(screen.queryByTestId('approval-pr1')).toBeNull();
  });
});

describe('client', () => {
  it('sends CSRF + confirm + JSON on writes', async () => {
    const seen: { url: string; init?: RequestInit }[] = [];
    const f = (async (url: string, init?: RequestInit) => {
      seen.push({ url, init });
      return new Response(JSON.stringify(url.endsWith('state') ? state() : { ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
    const api = createCtlApi(f);
    await api.decide('a1', 'approve', '');
    const post = seen.find((s) => s.init?.method === 'POST')!;
    const h = post.init!.headers as Record<string, string>;
    expect(post.url).toBe('/api/hub/ctl/approvals/a1/decide');
    expect(h['x-msg-csrf']).toBe('c'.repeat(64));
    expect(h['x-msg-confirm']).toBe('yes');
    expect(h['content-type']).toBe('application/json');
  });
});

describe('추천 다음 작업', () => {
  afterEach(() => localStorage.clear());
  const card = (id: string) => document.querySelector<HTMLElement>(`[data-rec="${id}"]`);
  const lane = (l: 'go' | 'ask') => screen.getByTestId(`rec-lane-${l}`);
  // one queue: the first item stands open, the others are one line until opened
  const openRec = (id: string) => {
    const el = card(id)!;
    const head = el.querySelector<HTMLElement>('.rec-top')!;
    if (head.getAttribute('aria-expanded') !== 'true') fireEvent.click(head);
    return card(id)!;
  };

  it('builds cards only from the facts: troubled modes go, open requests ask; Trading and QUANT never appear', async () => {
    const { api } = fakeApi();
    view(api);
    await screen.findByTestId('recommendations');
    // NEXUS 장애 (연결 실패) and OPS 주의 (sub1 하트비트) → look-and-draft cards, each citing its alert
    const nexus = within(lane('go')).getByText(/연결 실패 — 원인 조사/).closest('article')!;
    expect(nexus.querySelector('.rec-top')!.getAttribute('aria-expanded')).toBe('false');
    expect(within(openRec('mode:nexus')).getByRole('list', { name: '근거' }).textContent).toContain('연결 실패');
    expect(card('mode:ops')!.textContent).toContain('sub1 하트비트 정지');
    // SNS 성과 is 미확인 with only an info line: not a reason to start anything
    expect(card('mode:yapping')).toBeNull();
    // the two open requests ask; the trading one is not the hub's
    expect(within(lane('ask')).getAllByRole('article').map((a) => a.getAttribute('data-rec'))).toEqual(['appr:pr1', 'appr:a1']);
    // numbered as one queue, 승인 필요 first
    expect(Array.from(document.querySelectorAll('[data-rec] .rec-n')).slice(0, 3).map((n) => n.textContent)).toEqual(['1', '2', '3']);
    // the branches are agent text (승인함's 자세히(에이전트용)); the card says how big
    expect(openRec('appr:pr1').textContent).toContain('파일 12 · +840 · −30');
    expect(openRec('appr:pr1').textContent).not.toContain('feat/hub-controls');
    expect(card('appr:tr1')).toBeNull();
    for (const a of document.querySelectorAll('[data-rec]')) expect(a.getAttribute('data-rec')).not.toMatch(/trading|quant/);
    // no engine, folder or rule text on the default screen
    const box = screen.getByTestId('recommendations');
    const visible = Array.from(box.children).filter((c) => !c.matches('details')).map((c) => c.textContent).join(' ');
    expect(visible).not.toMatch(/Claude|Codex|엔진|~\/|BRIEF|STATUS/);
  });

  it('진행 on a go card starts the look-and-draft job at once, on a free engine; the brief carries the evidence', async () => {
    const { api, calls } = fakeApi();
    view(api);
    await screen.findByTestId('recommendations');
    const go = within(openRec('mode:nexus')).getByRole('button', { name: '진행' });
    await act(async () => { fireEvent.click(go); });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(calls).toEqual(['launch nexus claude']);
    const body = (api.launch as ReturnType<typeof vi.fn>).mock.calls[0]![0] as { brief: string; title: string };
    expect(body.brief).toContain('연결 실패');
    expect(body.brief).toContain('머지, 배포, 서비스 재시작, 외부 발송, 설정 변경은 하지 않는다');
    expect(body.brief).not.toMatch(/트레이딩|trading|quant|ledger|원장/i);
    expect(card('mode:nexus')!.textContent).toContain('시작했어요');
  });

  it('a refusal from the server shows on the card in its words', async () => {
    const { api } = fakeApi();
    (api.launch as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('비밀값이 든 브리프는 거절합니다'));
    view(api);
    await screen.findByTestId('recommendations');
    const go = within(openRec('mode:nexus')).getByRole('button', { name: '진행' });
    await act(async () => { fireEvent.click(go); });
    expect(within(card('mode:nexus')!).getByRole('alert').textContent).toContain('비밀값이 든 브리프는 거절합니다');
  });

  it('진행 on an ask card decides nothing: it only takes the owner to the slip, whose confirm is still ahead', async () => {
    const { api, calls } = fakeApi();
    view(api);
    await screen.findByTestId('recommendations');
    const slip = await screen.findByTestId('approval-pr1');
    const scroll = vi.fn();
    slip.scrollIntoView = scroll;
    fireEvent.click(within(card('appr:pr1')!).getByRole('button', { name: /승인함에서 결정/ }));
    expect(scroll).toHaveBeenCalled();
    expect(calls).toEqual([]);
    expect(api.decide).not.toHaveBeenCalled();
  });

  it('보류 folds a card away until its facts change, and it can be taken back out', async () => {
    const { api } = fakeApi();
    view(api);
    await screen.findByTestId('recommendations');
    fireEvent.click(within(openRec('mode:ops')).getByRole('button', { name: '보류' }));
    expect(card('mode:ops')).toBeNull();
    const held = document.querySelector('details.rec-held')!;
    expect(held.querySelector('summary')!.textContent).toBe('보류 1건');
    expect(JSON.parse(localStorage.getItem('deck.hub.recHeld')!)).toEqual({ 'mode:ops': 'sub1 하트비트 정지 · 12분 전' });
    fireEvent.click(within(held as HTMLElement).getByRole('button', { name: '다시 꺼내기' }));
    expect(card('mode:ops')).not.toBeNull();
  });

  it('a held card comes back when its evidence changes', async () => {
    localStorage.setItem('deck.hub.recHeld', JSON.stringify({ 'mode:ops': 'an older alert' }));
    const { api } = fakeApi();
    view(api);
    await screen.findByTestId('recommendations');
    expect(card('mode:ops')).not.toBeNull();
  });

  it('a mode with a job already going (or just run) gets no second one', async () => {
    const { api } = fakeApi(state(), [run({ mode: 'nexus', title: 'nexus 점검' })]);
    view(api);
    await screen.findByTestId('recommendations');
    expect(card('mode:nexus')).toBeNull();
    expect(card('mode:ops')).not.toBeNull();
  });

  it('a job stopped by its limit is offered again on another quota; a fresh report is offered to read', async () => {
    // HubView reads the real clock: date these runs from it
    const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
    const stopped = run({ id: 'jobs:lim', title: 'Ep 5 hooks', mode: 'video', engine: 'codex', alive: false, pids: [], status: 'BLOCKED: usage limit', statusKind: 'blocked', limitHit: true, endedAt: ago(3_600_000), updatedAt: ago(3_600_000) });
    const done = run({ id: 'jobs:done', title: 'Copy pass', mode: 'game', alive: false, pids: [], status: 'DONE', statusKind: 'done', hasReport: true, endedAt: ago(1_200_000), updatedAt: ago(1_200_000) });
    const old = run({ id: 'jobs:old', title: 'Ancient', mode: 'game', alive: false, pids: [], status: 'DONE', statusKind: 'done', hasReport: true, endedAt: ago(10 * 86_400_000), updatedAt: ago(10 * 86_400_000) });
    const { api, calls } = fakeApi(state(), [stopped, done, old]);
    view(api);
    await screen.findByTestId('recommendations');
    expect(openRec('rerun:jobs:lim').textContent).toContain('사용 한도에 걸려');
    expect(card('report:jobs:old')).toBeNull();
    const go = within(openRec('rerun:jobs:lim')).getByRole('button', { name: '진행' });
    await act(async () => { fireEvent.click(go); });
    expect(calls).toEqual(['rerun jobs:lim claude']);
    fireEvent.click(within(openRec('report:jobs:done')).getByRole('button', { name: '보고서 열기' }));
    expect(await screen.findByTestId('viewer-report')).toBeTruthy();
  });

  it('with every engine at its limit a go card says when it can start, and cannot be pressed', async () => {
    const s = state();
    s.engines = s.engines.map((e) => ({ ...e, available: false, limitedUntil: '2026-11-02T05:00:00.000Z' }));
    const { api } = fakeApi(s);
    view(api);
    await screen.findByTestId('recommendations');
    const nexus = openRec('mode:nexus');
    expect((within(nexus).getByRole('button', { name: '진행' }) as HTMLButtonElement).disabled).toBe(true);
    expect(nexus.textContent).toContain('모든 계정이 한도');
  });

  it('no facts, no cards', async () => {
    const quiet: HubFeed = { ...feed, status: { ...feed.status!, modes: feed.status!.modes.map((m) => ({ ...m, state: 'ok' as const, alerts: [] })) } };
    const { api } = fakeApi(state({ approvals: { pending: [], decided: [] } }), []);
    render(<HubView mode="home" onChangeMode={() => {}} feed={quiet} pushOn={false} controls={api} />);
    const box = await screen.findByTestId('recommendations');
    expect(box.querySelectorAll('[data-rec]').length).toBe(0);
    expect(box.textContent).toContain('지금 추천할 작업 없음');
  });
});

describe('다음 작업', () => {
  const done = run({ id: 'jobs:20261102-g', name: '20261102-g', source: 'grok', launchedByMsg: false, title: '쇼츠 점검', pids: [], alive: false, status: 'DONE', statusKind: 'done', hasReport: true, endedAt: new Date(Date.now() - 10 * 60_000).toISOString(), summary: '점검을 끝냈다.' });
  const draft = (risks: string[]) => ({ of: done.id, title: '다음 작업 — 쇼츠 점검', brief: '# 다음 작업 — 쇼츠 점검\n\n## 할 일\n- 테스트 보강', cwd: null, items: ['테스트 보강'], from: ['다음 단계'], risks, empty: false });

  it('drafts from the report, shows the source tag, confirms, then starts on the picked engine', async () => {
    localStorage.clear();
    const { api, calls } = fakeApi(state(), [done]);
    api.nextDraft = vi.fn(async () => draft([]) as never);
    api.next = vi.fn(async (b) => { calls.push(`next ${b.of} ${b.engine}`); return { run: run({ id: 'jobs:n' }), jobDir: '~/jobs/n' }; });
    view(api, 'home');
    const did = await screen.findByTestId('gl-results');
    await waitFor(() => expect(did.textContent).toContain('쇼츠 점검'));
    fireEvent.click(within(did).getByRole('button', { name: '펼치기' }));
    fireEvent.click(within(did).getByRole('button', { name: '다음 단계 시키기' }));
    const dlg = await screen.findByTestId('next-task');
    await waitFor(() => expect((within(dlg).getByRole('textbox', { name: '브리프' }) as HTMLTextAreaElement).value).toContain('테스트 보강'));
    fireEvent.click(within(dlg).getByRole('button', { name: '시작 전 확인' }));
    expect(calls).not.toContain(`next ${done.id} claude`);
    await screen.findByTestId('next-confirm');
    fireEvent.click(within(dlg).getByRole('button', { name: '시작' }));
    await waitFor(() => expect(calls).toContain(`next ${done.id} claude`));
    await within(dlg).findByText('다음 작업을 시작했어요');
  });

  it('a risky draft never starts: it says so and goes to 정하실 일', async () => {
    localStorage.clear();
    const { api } = fakeApi(state(), [done]);
    api.nextDraft = vi.fn(async () => draft(['deploy']) as never);
    api.next = vi.fn(async () => ({ queued: 'q1', risks: ['deploy' as const] }));
    view(api, 'home');
    const did = await screen.findByTestId('gl-results');
    fireEvent.click(await within(did).findByRole('button', { name: '펼치기' }));
    fireEvent.click(within(did).getByRole('button', { name: '다음 단계 시키기' }));
    const dlg = await screen.findByTestId('next-task');
    expect((await within(dlg).findByTestId('next-risk')).textContent).toContain('배포');
    expect(within(dlg).queryByTestId('engine-claude')).toBeNull();
    fireEvent.click(within(dlg).getByRole('button', { name: '승인함에 올리기 전 확인' }));
    fireEvent.click(await within(dlg).findByRole('button', { name: '승인함에 올리기' }));
    await within(dlg).findByText('정하실 일로 보냈어요');
  });

  it('the loop fold says 꺼짐 · 오늘 0/6회 and switching it on asks first', async () => {
    localStorage.clear();
    const loop = { enabled: false, killed: false, dailyCap: 6, chainCap: 3, today: 0, lastTickAt: null, nextAt: null, timerQuiet: false, last: null, running: null, stalled: [] };
    const { api, calls } = fakeApi(state({ loop }), [done]);
    api.loop = vi.fn(async (on: boolean) => { calls.push(`loop ${on}`); return { ...loop, enabled: on }; });
    api.loopKill = vi.fn(async () => ({ stopped: [] }));
    view(api, 'home');
    const fold = await screen.findByTestId('ov-loop');
    expect(fold.textContent).toContain('꺼짐 · 오늘 0/6회');
    fireEvent.click(within(fold).getByRole('button', { name: '켜기' }));
    expect(calls).not.toContain('loop true');
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '켜기' }));
    await waitFor(() => expect(calls).toContain('loop true'));
  });

  it('the loop fold shows what it learned and the last measure; an idle loop\'s stop is a quiet outline', async () => {
    localStorage.clear();
    const lastMetric = { ts: 'x', run: 'jobs:20261109-a', root: 'jobs:a', depth: 1, engine: 'claude', status: 'blocked' as const, durationMs: 25 * 60_000, blockedMs: 0, tests: { passed: 10, failed: 2, total: 12, passRate: 0.833 }, ownerRejected: 1, ownerReverted: 0 };
    const loop = { enabled: false, killed: false, dailyCap: 6, chainCap: 3, today: 0, lastTickAt: null, nextAt: null, timerQuiet: false, last: null, running: null, stalled: [], learn: { lessons: 2, lastMetric, hooks: { preview: { enabled: false }, batchApproval: { enabled: false, at: '09:00' } } } };
    const { api } = fakeApi(state({ loop }), [done]);
    api.loop = vi.fn(async () => loop);
    api.loopKill = vi.fn(async () => ({ stopped: [] }));
    view(api, 'home');
    const panel = await screen.findByTestId('loop-panel');
    expect(panel.textContent).toContain('거절·되돌림 2건 — 다음 브리프에 들어감');
    expect(panel.textContent).toContain('막힘 · 25분 · 테스트 83% (10/12) · 거절·되돌림 1');
    expect(panel.textContent).not.toContain('다음 단계 훅');
    expect(within(panel).getByRole('button', { name: '즉시 정지' }).className).toContain('danger-text');
  });
});

describe('탭 맨 위 다음 할 일', () => {
  const tabView = (mode: string, locked = false) => ({
    mode, now: '주의 · 걸린 문제 1건', by: 'rule' as const, locked, held: [], decisions: {}, acts: [], auto: [], score: { last: 75, delta: 15, runs: 2 },
    recs: [{ id: 'alert:abc', title: "'갱신 없음' 원인 찾아 고치기", why: '주의로 떠 있어요', eta: '40분', lane: 'go' as const, from: 'alert' as const, brief: '- x' }],
    timeline: [{ at: '2026-11-02T01:00:00Z', kind: 'graded' as const, text: '자막 채점 — 맞춤', score: 75, delta: 15, pass: true, runId: null }],
  });

  it('shows 지금 상태, a rec with [실행 · 다른 걸로 · 보류], the loop timeline; 실행 goes through the confirm', async () => {
    const { api, calls } = fakeApi();
    api.tab = vi.fn(async (m: string) => tabView(m));
    api.tabAct = vi.fn(async (b) => { calls.push(`tab ${b.mode} ${b.id} ${b.action}`); return { say: '작업을 시작했어요' }; });
    view(api, 'ops');
    const box = await screen.findByTestId('tab-next');
    await waitFor(() => expect(box.textContent).toContain('지금 상태'));
    expect(box.textContent).toContain('주의 · 걸린 문제 1건');
    expect(within(box).getByTestId('tab-timeline').textContent).toContain('75점 (+15)');
    fireEvent.click(within(box).getByRole('button', { name: '실행' }));
    fireEvent.click(await screen.findByRole('button', { name: '시작' }));
    await waitFor(() => expect(calls).toContain('tab ops alert:abc run'));
  });

  it('실행 refused by the server: the confirm says one plain line, never the server\'s technical words', async () => {
    const { api } = fakeApi();
    api.tab = vi.fn(async (m: string) => tabView(m));
    const { CtlError } = await import('./api');
    api.tabAct = vi.fn(async () => { throw new CtlError(405, 'method not allowed'); });
    view(api, 'ops');
    const box = await screen.findByTestId('tab-next');
    fireEvent.click(await within(box).findByRole('button', { name: '실행' }));
    fireEvent.click(await screen.findByRole('button', { name: '시작' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('시작하지 못했어요. 잠시 뒤 다시 눌러 주세요.');
    expect(document.body.textContent).not.toContain('method not allowed');
  });

  it('QUANT: no 실행 button, only the chat line', async () => {
    const { api } = fakeApi();
    api.tab = vi.fn(async (m: string) => tabView(m, true));
    api.tabAct = vi.fn();
    view(api, 'quant');
    const box = await screen.findByTestId('tab-next');
    await waitFor(() => expect(box.textContent).toContain('QUANT 채팅에서 승인'));
    expect(within(box).queryByRole('button', { name: '실행' })).toBeNull();
  });

  // 11-15 실데이터 모양: 3번째가 「정해 주세요」인데 lane 은 go, 루프 기록은 같은 「목표 점검 시작」 5번
  const quantView = () => ({
    ...tabView('quant'), now: '정상 · 걸린 문제 없음', by: 'model' as const, score: null,
    recs: [
      { id: 'r1', title: 'G1 7번 미달 원인 읽기 전용 분석', why: '시간초과 청산이 17.0%로 기준 15%를 넘었다.', eta: '40분', lane: 'go' as const, from: 'model' as const, brief: '- x' },
      { id: 'r2', title: 'IOC 발사 규칙 소액 모의 재현 (읽기 전용)', why: '오너가 3~5만원으로 보자고 했다.', eta: '1시간', lane: 'go' as const, from: 'model' as const, brief: '- x' },
      { id: 'r3', title: 'G1 불통과 후 다음 방향 정해 주세요', why: '기준을 지킬지 전략을 고칠지는 오너가 정한다.', eta: '20분', lane: 'go' as const, from: 'model' as const, brief: '- x' },
    ],
    timeline: ['2026-11-14T19:59:16Z', '2026-11-13T19:29:03Z', '2026-11-12T21:09:31Z', '2026-11-11T19:08:33Z', '2026-11-10T19:28:19Z'].map((at) => ({ at, kind: 'launched' as const, text: '목표 점검 시작', runId: null })),
  });

  it('QUANT 개편: the owner decision is the one pinned card (strong 방향 정하기), the others fold, 승인함 sits right under it, the loop record groups repeats and folds', async () => {
    const s = state();
    s.modes.quant!.locked = false;
    s.approvals.pending = [appr({ id: 'q-old', mode: 'quant', title: 'IOC fill clocks', createdAt: new Date(Date.now() - 4 * 86_400_000).toISOString() })];
    const { api } = fakeApi(s);
    api.tab = vi.fn(async () => quantView());
    api.tabAct = vi.fn(async () => ({ say: 'ok' }));
    await loadTab(api, 'quant'); // the tab view is cached per mode for 5 s; the test above left a locked one
    view(api, 'quant');
    const pin = await screen.findByTestId('owner-decision');
    expect(pin.textContent).toContain('정하실 일');
    expect(pin.textContent).toContain('G1 불통과 후 다음 방향 정해 주세요');
    // 주 버튼 이름은 「방향 정하기」(오너 11-15) — 이름만, 누르면 예전처럼 확인 창을 거쳐 시작
    expect(within(pin).getByRole('button', { name: '방향 정하기' }).className).toContain('primary');
    expect(within(pin).queryByRole('button', { name: '실행' })).toBeNull();
    expect(within(pin).getByRole('button', { name: '보류' }).className).toContain('ghost');
    expect(screen.getByTestId('tab-next').textContent).not.toContain('지금 상태'); // the header pill already says it
    const more = screen.getByTestId('next-more') as HTMLDetailsElement;
    expect(more.open).toBe(false);
    expect(more.querySelector('summary')!.textContent).toContain('그 다음 2건');
    expect(more.querySelector('summary')!.textContent).not.toContain('다음 할 일');
    expect(pin.className).not.toContain('hud-frame'); // 모서리 꺾쇠 없음 (재검수 P1-2)
    expect(pin.querySelector('.qn-trow .qn-info')).not.toBeNull(); // ⓘ 는 제목 줄 안 (P1-1)
    expect([...more.querySelectorAll('[data-rec]')].map((e) => e.getAttribute('data-rec'))).toEqual(['r1', 'r2']);
    // 주 버튼은 고정 카드 하나뿐: 접힌 줄의 실행은 고스트, 다른 걸로 · 보류는 링크
    expect(more.querySelectorAll('.cb-btn.primary, .cb-btn.solid')).toHaveLength(0);
    expect([...more.querySelectorAll('[data-rec="r1"] .cb-btn')].map((b) => b.className)).toEqual(['cb-btn ghost', 'cb-btn link', 'cb-btn link']);
    expect(document.querySelectorAll('.hub-page .cb-btn.primary, [data-testid="next-pinned"] .cb-btn.primary, [data-testid="owner-decision"] .cb-btn.primary')).toHaveLength(1);
    expect(document.querySelectorAll('[data-rec="r3"]')).toHaveLength(1); // pinned once, never again in the fold
    // 승인함 right under the decision, before 다음 할 일; an old-only inbox lists the request itself, not an empty fold
    const inbox = screen.getByTestId('approval-inbox');
    expect(pin.compareDocumentPosition(inbox) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(inbox.compareDocumentPosition(more) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(inbox).queryByTestId('approval-old-fold')).toBeNull();
    expect(within(inbox).getByTestId('approval-old-list').textContent).toContain('24시간 넘게 기다린 요청 1건');
    const oldList = within(inbox).getByTestId('approval-old-list');
    expect(oldList.querySelector('.ctl-old-cap')!.closest('.ctl-slips')).toBeNull(); // 안내 줄이 카드 격자 칸을 차지하지 않음
    expect([...oldList.querySelector('.ctl-slips')!.children].every((c) => c.classList.contains('ctl-slip'))).toBe(true);
    const log = screen.getByTestId('tab-timeline') as HTMLDetailsElement;
    expect(log.tagName).toBe('DETAILS');
    expect(log.open).toBe(false);
    expect(log.querySelector('summary')!.textContent).toContain('7일 5건 · 결과 0건');
    expect(log.querySelectorAll('.tn-tl-row')).toHaveLength(1);
    expect(log.querySelector('.tn-tl-row')!.textContent).toContain('목표 점검 시작 · 5회 (11/11~11/15)');
    // 1440 맨 아래 띠: 같은 실제 기록의 최신 줄(최대 4) — 묶인 한 줄이면 한 줄
    const tick = screen.getByTestId('loop-ticker');
    expect(tick.querySelectorAll('li')).toHaveLength(1);
    expect(tick.textContent).toContain('루프 최근 1건');
    expect(tick.textContent).toContain('목표 점검 시작 · 5회');
    expect(log.compareDocumentPosition(tick) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it('QUANT 루프 띠: 기록이 0건이면 그리지 않는다 (지어낸 줄 없음)', async () => {
    const s = state();
    const { api } = fakeApi(s);
    api.tab = vi.fn(async () => ({ ...quantView(), timeline: [] }));
    await loadTab(api, 'quant');
    view(api, 'quant');
    await screen.findByTestId('tab-timeline');
    expect(screen.queryByTestId('loop-ticker')).toBeNull();
  });
});
