// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { OrgSnapshot } from '../../shared/org-types';
import { OpsMap, type OpsActions } from './OpsMap';
import { opsMapOf, type OpsAct } from './opsmap';
import { createCtlApi } from './controls/api';
import type { RunItem } from './controls/types';

const T = Date.parse('2026-11-09T05:00:00Z');
const MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();
const pid = (n: number) => ({ pid: n, alive: true, source: 'pidfile' as const, file: 'pid.txt', stoppable: true, why: null });
const run = (o: Partial<RunItem>): RunItem => ({ id: 'jobs:x', root: 'jobs', name: 'x', path: '~/jobs/x', title: '작업', mode: 'msg', engine: 'claude', account: 'b', launchedByMsg: false, pids: [], alive: false, startedAt: iso(T - 90 * MIN), endedAt: null, elapsedMs: null, status: null, statusKind: 'none', limitHit: false, hasReport: false, hasLog: true, locked: null, cwd: null, updatedAt: iso(T - 60 * MIN), ...o });
const org = (o: Partial<OrgSnapshot>): OrgSnapshot => ({ linked: true, updatedAt: iso(T), plan: null, queue: { ready: 1, running: 0, done: 0, waitingQuota: 0 }, budgets: { maxConcurrent: 3, maxJobsPerDay: 8, startedToday: 2 }, jobs: [], grades: [], lessons: [], ...o });
const READY = { id: '20261109-org-disk', goal: '디스크 사용량을 정리한다.', engine: 'claude', state: 'ready' as const, queuedAt: iso(T - (15 * 60 + 5) * MIN), startedAt: null, finishedAt: null, grade: null };

afterEach(cleanup);

function draw(o: { runs?: RunItem[]; org?: OrgSnapshot | null; actions?: OpsActions }) {
  const map = opsMapOf({ modes: [], game: null, ctl: null, runs: o.runs ?? [], recs: [], since: T - 24 * 60 * MIN, now: T, org: o.org ?? null });
  render(<OpsMap map={map} modes={[]} now={T} fetched="방금" onOpenMode={() => undefined} actions={o.actions} />);
}
/** A card by its title, wherever it sits: 손볼 작업 up top or 지금 고리 위의 일 below. */
const card = (title: string) => [...document.querySelectorAll<HTMLElement>('.om-card, .om-todo-row')].find((li) => li.querySelector('.om-card-t, .om-todo-t')?.textContent === title)!;
const where = (title: string) => (card(title).closest('[data-testid="om-todo"]') ? 'todo' : card(title).closest('[data-testid="om-moving"]') ? 'moving' : null);
const actions = (impl?: (a: OpsAct) => Promise<string>, orgOk = true) => {
  const calls: OpsAct[] = [];
  const a: OpsActions = { org: orgOk, run: vi.fn(async (x: OpsAct) => { calls.push(x); return impl ? impl(x) : '처리했어요'; }) };
  return { a, calls };
};

describe('운영 고리 buttons', () => {
  it('a queued org job: 지금 시작 goes at once, busy while in flight, then says what act.sh said', async () => {
    let done!: (s: string) => void;
    const { a, calls } = actions(() => new Promise<string>((r) => { done = r; }));
    draw({ org: org({ jobs: [READY] }), actions: a });
    const c = card('디스크 사용량을 정리한다');
    expect(c.textContent).toContain('배분 후 15시간 5분째 시작 안 됨');
    const btns = within(c).getAllByRole('button');
    expect(btns.map((b) => b.textContent)).toEqual(['지금 시작', '버리기']);
    fireEvent.click(btns[0]!);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(calls).toEqual([{ kind: 'start', job: READY.id }]);
    expect(within(c).getByRole('button', { name: '보내는 중…' })).toBeTruthy();
    expect(within(c).getAllByRole('button').every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
    await act(async () => { done('지금 시작했어요'); });
    expect(within(c).getByRole('status').textContent).toBe('지금 시작했어요');
    expect(within(c).getAllByRole('button').every((b) => !(b as HTMLButtonElement).disabled)).toBe(true);
  });

  it('버리기 asks first; cancel sends nothing, confirm sends drop', async () => {
    const { a, calls } = actions(async () => '대기열에서 뺐어요');
    draw({ org: org({ jobs: [READY] }), actions: a });
    fireEvent.click(within(card('디스크 사용량을 정리한다')).getByRole('button', { name: '버리기' }));
    let dlg = screen.getByRole('alertdialog');
    expect(dlg.textContent).toContain('대기열에서 뺄까요');
    fireEvent.click(within(dlg).getByRole('button', { name: '취소' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(calls).toEqual([]);
    fireEvent.click(within(card('디스크 사용량을 정리한다')).getByRole('button', { name: '버리기' }));
    dlg = screen.getByRole('alertdialog');
    await act(async () => { fireEvent.click(within(dlg).getByRole('button', { name: '버리기' })); });
    expect(calls).toEqual([{ kind: 'drop', job: READY.id }]);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(within(card('디스크 사용량을 정리한다')).getByRole('status').textContent).toBe('대기열에서 뺐어요');
  });

  it('a stopped org job and an org run with its processes left: 정리 → confirm → stop through the org', async () => {
    const { a, calls } = actions();
    const running = { ...READY, id: '20261109-org-gone', goal: '로그를 읽는다.', state: 'running' as const, startedAt: iso(T - 4 * 60 * MIN) };
    const leftJob = { ...running, id: '20261109-org-left', goal: '보고서를 쓴다.' };
    draw({
      org: org({ jobs: [running, leftJob] }), actions: a,
      runs: [run({ id: 'jobs:20261109-org-left', name: '20261109-org-left', title: '보고서 정리', alive: true, live: false, stalled: 'reported', statusKind: 'done', pids: [pid(7)] })],
    });
    const left = card('보고서 정리');
    expect(left.textContent).toContain('보고서는 완료, 띄워 둔 프로세스 1개만 남음');
    fireEvent.click(within(left).getByRole('button', { name: '정리' }));
    await act(async () => { fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '정리' })); });
    fireEvent.click(within(card('로그를 읽는다')).getByRole('button', { name: '정리' }));
    await act(async () => { fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '정리' })); });
    expect(calls).toEqual([{ kind: 'stop', job: '20261109-org-left' }, { kind: 'stop', job: '20261109-org-gone' }]);
  });

  it('MSG\'s own leftover run: 정리 by its PIDs, even when the org act route is not there', async () => {
    const { a, calls } = actions(undefined, false);
    draw({ org: org({ jobs: [READY] }), actions: a, runs: [run({ id: 'jobs:scrap', name: 'scrap', title: '스크랩', alive: true, live: false, stalled: 'reported', statusKind: 'done', pids: [pid(2), pid(3)] })] });
    expect(within(card('디스크 사용량을 정리한다')).queryAllByRole('button')).toEqual([]);
    fireEvent.click(within(card('스크랩')).getByRole('button', { name: '정리' }));
    expect(screen.getByRole('alertdialog').textContent).toContain('프로세스 2개');
    await act(async () => { fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '정리' })); });
    expect(calls).toEqual([{ kind: 'clean', run: 'jobs:scrap', pids: [2, 3] }]);
  });

  it('the PM station, once today\'s cap is used up: 오늘 한도 +4 at one tap', async () => {
    const { a, calls } = actions(async () => '오늘 한도를 12건으로 올렸어요');
    draw({ org: org({ budgets: { maxConcurrent: 3, maxJobsPerDay: 8, startedToday: 8 } }), actions: a });
    const pm = document.querySelector<HTMLElement>('[data-station="route"]')!;
    await act(async () => { fireEvent.click(within(pm).getByRole('button', { name: '오늘 한도 +4' })); });
    expect(calls).toEqual([{ kind: 'cap-add', n: 4 }]);
    expect(within(pm).getByRole('status').textContent).toBe('오늘 한도를 12건으로 올렸어요');
  });

  it('a quota-waiting job gets both; with every seat taken only 버리기; a locked run and an unread run list get nothing', () => {
    const { a } = actions();
    const quota = { ...READY, id: '20261109-org-quota', goal: '한도를 기다린다.', state: 'waiting_quota' as const, queuedAt: iso(T - 10 * MIN) };
    draw({ org: org({ jobs: [quota] }), actions: a });
    expect(within(card('한도를 기다린다')).getAllByRole('button').map((b) => b.textContent)).toEqual(['지금 시작', '버리기']);
    cleanup();
    draw({ org: org({ jobs: [quota], queue: { ready: 0, running: 3, done: 0, waitingQuota: 1 } }), actions: a });
    expect(within(card('한도를 기다린다')).getAllByRole('button').map((b) => b.textContent)).toEqual(['버리기']);
    cleanup();
    const bot = { ...READY, id: '20261109-org-bot', goal: '매매 봇을 돌린다.', state: 'running' as const, startedAt: iso(T - 4 * 60 * MIN) };
    draw({ org: org({ jobs: [bot] }), actions: a, runs: [run({ id: 'jobs:20261109-org-bot', name: '20261109-org-bot', title: '매매 봇', alive: true, live: false, stalled: 'quiet', locked: '트레이딩', pids: [pid(9)] })] });
    expect(document.querySelectorAll('.om-act')).toHaveLength(0);
    cleanup();
    const map = opsMapOf({ modes: [], game: null, ctl: null, runs: null, recs: [], since: T - 24 * 60 * MIN, now: T, org: org({ jobs: [{ ...bot, goal: '로그를 읽는다.' }, READY] }) });
    render(<OpsMap map={map} modes={[]} now={T} fetched="방금" onOpenMode={() => undefined} actions={a} />);
    expect(card('로그를 읽는다').textContent).not.toContain('멈춤');
    expect(document.querySelectorAll('.om-act')).toHaveLength(0);
  });

  it('stalled work with a tap goes up to 손볼 작업, right under the head, and leaves the loop list: each card once', () => {
    const { a } = actions();
    const fresh = { ...READY, id: '20261109-org-fresh', goal: '새 작업을 한다.', queuedAt: iso(T - 5 * MIN) };
    draw({ org: org({ jobs: [READY, fresh] }), actions: a, runs: [run({ id: 'jobs:scrap', name: 'scrap', title: '스크랩', alive: true, live: false, stalled: 'reported', statusKind: 'done', pids: [pid(2)] })] });
    expect(where('디스크 사용량을 정리한다')).toBe('todo');
    expect(where('스크랩')).toBe('todo');
    // a job only just queued is not a problem: its buttons stay on its card below
    expect(where('새 작업을 한다')).toBe('moving');
    expect(within(card('새 작업을 한다')).getAllByRole('button').map((b) => b.textContent)).toEqual(['지금 시작', '버리기']);
    const todo = screen.getByTestId('om-todo');
    expect(todo.querySelector('h3')!.textContent).toContain('손볼 작업 2건');
    const titles = [...document.querySelectorAll('.om-card-t, .om-todo-t')].map((e) => e.textContent);
    for (const t of ['디스크 사용량을 정리한다', '스크랩', '새 작업을 한다']) expect(titles.filter((x) => x === t)).toHaveLength(1);
    // it sits above the fields and the strip
    const om = screen.getByTestId('ov-map');
    const order = [...om.children].map((el) => el.getAttribute('data-testid') ?? el.className);
    expect(order.indexOf('om-todo')).toBe(1);
  });

  it('without buttons (read-only, or a locked run) a stalled card stays below and there is no 손볼 작업', () => {
    draw({ org: org({ jobs: [READY] }) });
    expect(screen.queryByTestId('om-todo')).toBeNull();
    expect(where('디스크 사용량을 정리한다')).toBe('moving');
  });

  it('the answer to a tap whose card then leaves is still said, under the head', async () => {
    let gone = false;
    const { a } = actions(async () => { gone = true; return '대기열에서 뺐어요'; });
    const map = (jobs: OrgSnapshot['jobs']) => opsMapOf({ modes: [], game: null, ctl: null, runs: [], recs: [], since: T - 24 * 60 * MIN, now: T, org: org({ jobs }) });
    const { rerender } = render(<OpsMap map={map([READY])} modes={[]} now={T} fetched="방금" onOpenMode={() => undefined} actions={a} />);
    fireEvent.click(within(card('디스크 사용량을 정리한다')).getByRole('button', { name: '버리기' }));
    await act(async () => { fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '버리기' })); });
    expect(gone).toBe(true);
    rerender(<OpsMap map={map([])} modes={[]} now={T} fetched="방금" onOpenMode={() => undefined} actions={a} />);
    expect(screen.queryByTestId('om-todo')).toBeNull();
    expect(within(document.querySelector<HTMLElement>('.om-head')!).getByRole('status').textContent).toBe('대기열에서 뺐어요');
  });

  it('no cap button under the cap; no buttons at all without controls', () => {
    const { a } = actions();
    draw({ org: org({ jobs: [READY] }), actions: a });
    expect(within(document.querySelector<HTMLElement>('[data-station="route"]')!).queryByRole('button')).toBeNull();
    cleanup();
    draw({ org: org({ jobs: [READY], budgets: { maxConcurrent: 3, maxJobsPerDay: 8, startedToday: 8 } }) });
    expect(document.querySelectorAll('.om-act')).toHaveLength(0);
  });

  it('a refusal shows the server\'s words on the card', async () => {
    const { a } = actions(async () => { throw new Error('이미 시작된 작업이에요'); });
    draw({ org: org({ jobs: [READY] }), actions: a });
    await act(async () => { fireEvent.click(within(card('디스크 사용량을 정리한다')).getByRole('button', { name: '지금 시작' })); });
    const s = within(card('디스크 사용량을 정리한다')).getByRole('status');
    expect(s.textContent).toBe('이미 시작된 작업이에요');
    expect(s.classList.contains('bad')).toBe(true);
  });
});

describe('client: orgAct', () => {
  it('posts to /api/hub/org/act with the hub CSRF value, confirm and JSON', async () => {
    const seen: { url: string; init?: RequestInit }[] = [];
    const state = { csrf: 'c'.repeat(64), home: '/h', lockedLabel: 'L', lockedModes: [], bots: [], suggested: 'claude', modes: {}, engines: [], approvals: { pending: [], decided: [] } };
    const f = (async (url: string, init?: RequestInit) => {
      seen.push({ url, init });
      return new Response(JSON.stringify(url.endsWith('state') ? state : { ok: true, msg: '지금 시작했어요' }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
    const api = createCtlApi(f);
    expect(await api.orgAct!({ action: 'start', id: READY.id })).toEqual({ ok: true, msg: '지금 시작했어요' });
    const post = seen.find((s) => s.init?.method === 'POST')!;
    const h = post.init!.headers as Record<string, string>;
    expect(post.url).toBe('/api/hub/org/act');
    expect(JSON.parse(String(post.init!.body))).toEqual({ action: 'start', id: READY.id });
    expect(h['x-msg-csrf']).toBe('c'.repeat(64));
    expect(h['x-msg-confirm']).toBe('yes');
    expect(h['content-type']).toBe('application/json');
  });

  it('throws the server\'s words on a refusal', async () => {
    const f = (async (url: string) => new Response(JSON.stringify(url.endsWith('state')
      ? { csrf: 'c', home: '/h', lockedLabel: 'L', lockedModes: [], bots: [], suggested: 'claude', modes: {}, engines: [], approvals: { pending: [], decided: [] } }
      : { ok: false, msg: '대기열에 없는 작업이에요', error: '대기열에 없는 작업이에요' }), { status: url.endsWith('state') ? 200 : 400 })) as unknown as typeof fetch;
    await expect(createCtlApi(f).orgAct!({ action: 'drop', id: READY.id })).rejects.toThrow('대기열에 없는 작업이에요');
  });
});
