// @vitest-environment jsdom
/**
 * The owner reads the hub; agents read 자세히(에이전트용) (owner, 2026-11-10: "난 기계가 아니잖아 너네끼리 써").
 * Cards and runs carrying the owner's own bad examples are rendered on the 개요 and in the 승인함, with the server's
 * human words missing (the model failed or has not answered); no line a person sees may match the ban.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { SCREEN_BAN, agentTokens, isAgentText } from '../../shared/human-text';
import { ALLOW, findDevText } from '../../shared/devtext';
import { OWNER_EXAMPLES } from '../../shared/human-text.fixtures';
import { HubView } from './HubView';
import { hubStatusFixture } from './__fixtures__/status';
import type { HubFeed } from './useHubStatus';
import { ApprovalSlip } from './controls/Approvals';
import type { CtlApi } from './controls/api';
import type { ApprovalItem, ControlsState, RunItem } from './controls/types';

vi.mock('./lab/LabPanel', () => ({ LabPanel: () => <section data-testid="lab-panel" /> }));
vi.mock('./sr/SrPanel', async () => ({ ...(await vi.importActual<typeof import('./sr/SrPanel')>('./sr/SrPanel')), SrPanel: () => <section data-testid="sr-panel" /> }));
vi.mock('./lab/api', () => ({ liveLabApi: { summary: async () => { throw new Error('offline'); } } }));
vi.mock('./sr/api', () => ({ liveSrApi: { sr: async () => { throw new Error('offline'); }, klines: async () => [] } }));

const NOW = Date.now();
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();
const appr = (i: number, title: string, o: Partial<ApprovalItem> = {}): ApprovalItem => ({
  id: `c${i}`, from: 'msg-approvals-triage-20261110', mode: 'nexus', kind: 'generic', title, detail: OWNER_EXAMPLES[(i + 1) % OWNER_EXAMPLES.length]!, links: [],
  createdAt: ago(20 + i), locked: null, hook: false, ...o,
});
const run = (i: number, title: string, o: Partial<RunItem> = {}): RunItem => ({
  id: `jobs:20261110-r${i}`, root: 'jobs', name: `msg-human-language-2026111${i}`, path: `~/jobs/r${i}`, title, mode: 'nexus', engine: 'claude', account: 'b', launchedByMsg: false,
  source: 'grok', pids: [], alive: false, startedAt: ago(90), endedAt: ago(30 + i), elapsedMs: 1, status: 'DONE', statusKind: 'done', limitHit: false, hasReport: true, hasLog: true,
  locked: null, cwd: '~/ai-msg', updatedAt: ago(30 + i), reason: OWNER_EXAMPLES[i % OWNER_EXAMPLES.length], ...o,
} as RunItem);

function state(): ControlsState {
  const modes = Object.fromEntries(['msg', 'nexus', 'trading', 'video', 'game', 'ops', 'updown', 'quant', 'yapping'].map((m) => [m, { locked: m === 'trading' || m === 'quant', cwd: null, bot: null, pending: 0 }]));
  return {
    csrf: 'c'.repeat(64), home: '/home/u', lockedLabel: 'QUANT 채팅에서만 승인', lockedModes: ['trading', 'quant'], bots: [], suggested: 'claude', modes,
    engines: [{ id: 'claude', label: 'Claude', available: true, limitedUntil: null, reason: null, quota: 'anthropic', detail: '' }],
    approvals: {
      pending: [
        ...OWNER_EXAMPLES.slice(0, 3).map((t, i) => appr(i, t)),
        appr(5, OWNER_EXAMPLES[6]!, { kind: 'pr-merge', mode: 'msg', pr: { url: 'https://github.com/x/y/pull/9', base: 'main', head: 'feat/human-language', files: 3, additions: 10, deletions: 2 } }),
      ],
      decided: [],
    },
  } as ControlsState;
}
const RUNS = [
  ...OWNER_EXAMPLES.map((t, i) => run(i, t)),
  run(8, OWNER_EXAMPLES[3]!, { status: 'BLOCKED: x', statusKind: 'blocked' }),
  run(9, OWNER_EXAMPLES[1]!, { working: true, endedAt: null, status: null, statusKind: 'none' }),
];

function api(): CtlApi {
  const no = vi.fn(async () => { throw new Error('read only'); });
  return { state: vi.fn(async () => state()), runs: vi.fn(async () => RUNS), read: vi.fn(async () => ({ text: '' })), decide: no, launch: no, task: no, stop: no, rerun: no, crosspost: no, factory: no } as unknown as CtlApi;
}

/** Every text a person can see without opening an agent's fold: everything but .agent-detail (titles/tooltips are not text). */
function seen(root: Element): string[] {
  const out: string[] = [];
  const walk = (n: Node) => {
    if (n.nodeType === 3) { const t = n.textContent?.trim(); if (t) out.push(t); return; }
    if (!(n instanceof Element)) return;
    if (n.matches('.agent-detail, script, style, [hidden]')) return;
    n.childNodes.forEach(walk);
  };
  walk(root);
  return out;
}
const bad = (lines: string[]) => lines.filter((l) => SCREEN_BAN.test(l));

afterEach(cleanup);

describe('screen text: no agent strings in front of the owner', () => {
  it('개요: the three answers and the folds under them', async () => {
    localStorage.clear();
    const feed: HubFeed = { status: hubStatusFixture(NOW), error: null, fetchedAt: NOW, loading: false, refresh: () => {} };
    render(<HubView mode="home" onChangeMode={() => {}} feed={feed} pushOn={false} controls={api()} />);
    const glance = await screen.findByTestId('ov-glance');
    await waitFor(() => expect(glance.querySelectorAll('.gl-group').length).toBeGreaterThan(0));
    await waitFor(() => expect(screen.getByTestId('gl-tally').textContent).toMatch(/다른 에이전트 몫 [1-9]/));
    const three = ['ov-glance', 'ov-leaks'].flatMap((id) => seen(screen.getByTestId(id)));
    expect(three.filter(isAgentText).map((l) => `${l} ⟵ ${JSON.stringify(agentTokens(l))}`)).toEqual([]);
    expect(bad(seen(screen.getByTestId('hub-overview')))).toEqual([]);
  });

  it.each(['nexus'] as const)('the %s tab: its 승인함 strip, cards and runs', async (mode) => {
    localStorage.clear();
    const feed: HubFeed = { status: hubStatusFixture(NOW), error: null, fetchedAt: NOW, loading: false, refresh: () => {} };
    const { container } = render(<HubView mode={mode} onChangeMode={() => {}} feed={feed} pushOn={false} controls={api()} />);
    await waitFor(() => expect(container.textContent).toMatch(/승인/), { timeout: 20_000 }); // NEXUS 홈은 lazy 묶음 — 공유 호스트 부하 중에는 5초도 넘긴다
    expect(bad(seen(container))).toEqual([]);
  });

  it('승인함: each slip with the owner examples as title and detail', () => {
    const s = state();
    for (const a of s.approvals.pending) {
      const { container, unmount } = render(<ApprovalSlip item={a} lockedLabel="" now={NOW} onDecide={() => {}} />);
      const lines = seen(container);
      expect(bad(lines), a.title).toEqual([]);
      expect(lines.filter(isAgentText), a.title).toEqual([]);
      // the raw record is still there for agents, folded
      expect(container.querySelector('details.agent-detail:not([open])')!.textContent).toContain(a.title);
      unmount();
    }
  });
});

/** What the owner reads without opening a fold: as seen(), with closed 자세히 folds (but their summary) and code left out. */
function read(root: Element): string[] {
  const out: string[] = [];
  const walk = (n: Node) => {
    if (n.nodeType === 3) { const t = n.textContent?.replace(/\s+/g, ' ').trim(); if (t) out.push(t); return; }
    if (!(n instanceof Element)) return;
    if (n.matches('.agent-detail, [data-devtext], script, style, [hidden], pre, textarea, svg')) return;
    if (n.parentElement?.matches('details:not([open])') && !n.matches('summary')) return;
    n.childNodes.forEach(walk);
  };
  walk(root);
  return out;
}

/** PAPER ONLY is a verdict the owner asked to see on every trading bot — 퀀트 탭, and the 개요 infra map's trading room. */
const QUANT_ALLOW = new Set([...ALLOW, 'PAPER ONLY']);

// 개발자 글자 (owner, 2026-11-15: "함수 명 써잇는곳들 좀 없애자 ... 너가 보는거 아니고 내가 보는거잖아")
describe('screen text: no function names, paths, ids or status codes on the hub tabs', () => {
  it.each(['home', 'nexus', 'trading', 'quant', 'video', 'game', 'ops', 'blog', 'stable'] as const)('the %s tab', async (mode) => {
    localStorage.clear();
    const feed: HubFeed = { status: hubStatusFixture(NOW), error: null, fetchedAt: NOW, loading: false, refresh: () => {} };
    const { container } = render(<HubView mode={mode} onChangeMode={() => {}} feed={feed} pushOn={false} controls={api()} />);
    await waitFor(() => expect(container.textContent!.length).toBeGreaterThan(40), { timeout: 20_000 });
    await new Promise((r) => setTimeout(r, 50));
    const hits = read(container).flatMap((l) => findDevText(l, mode === 'quant' || mode === 'home' ? QUANT_ALLOW : ALLOW).map((h) => `${h.kind}:${h.text} ⟵ ${l.slice(0, 120)}`));
    expect(hits).toEqual([]);
  });

  it('승인함 slips: the owner examples read without dev text', () => {
    for (const a of state().approvals.pending) {
      const { container, unmount } = render(<ApprovalSlip item={a} lockedLabel="" now={NOW} onDecide={() => {}} />);
      expect(read(container).flatMap((l) => findDevText(l).map((h) => `${h.kind}:${h.text} ⟵ ${l}`)), a.title).toEqual([]);
      unmount();
    }
  });
});
