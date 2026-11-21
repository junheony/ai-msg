// @vitest-environment jsdom
/**
 * 확인 필요, rendered from fake feeds: the headline number is the rows on screen, each of the four kinds is a row that
 * only opens a place (no 승인 · 거절 button), the empty state is one plain sentence, no line carries developer words,
 * and the page's CSS cannot push 360 · 980 · 1920 sideways (a static check — jsdom does no layout).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { findDevText } from '../../shared/devtext';
import { HubView } from './HubView';
import { hubStatusFixture } from './__fixtures__/status';
import type { HubFeed } from './useHubStatus';
import type { CtlApi } from './controls/api';
import type { HubModeKey } from './modes';
import type { TerminalWait } from './attention';
import type { HubGame } from '../../shared/hub-types';
import type { ApprovalItem, ControlsState, RunItem } from './controls/types';

const NOW = Date.now();
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();
const appr = (id: string, o: Partial<ApprovalItem> = {}): ApprovalItem => ({ id, from: 'shorts-bot', mode: 'video', kind: 'generic', title: '5화 업로드 확인', detail: '', links: [], createdAt: ago(20), locked: null, hook: false, ...o });
const run = (o: Partial<RunItem>): RunItem => ({ id: 'jobs:x', root: 'jobs', name: 'x', path: '~/jobs/x', title: '작업', mode: 'msg', engine: 'claude', account: 'b', launchedByMsg: true, pids: [], alive: false, startedAt: ago(180), endedAt: ago(30), elapsedMs: 60 * 60_000, status: 'DONE', statusKind: 'done', limitHit: false, hasReport: true, hasLog: true, locked: null, cwd: null, updatedAt: ago(30), ...o });

function ctlApi(pending: ApprovalItem[], extra: object = {}, runs: RunItem[] = []): CtlApi {
  const st = {
    csrf: 'c'.repeat(64), home: '/home/u', lockedLabel: 'QUANT 채팅에서만 승인', lockedModes: ['quant'], bots: [], suggested: 'claude', modes: {},
    engines: [{ id: 'claude', label: 'Claude', available: true, limitedUntil: null, reason: null, quota: 'anthropic', detail: '' }],
    approvals: { pending, decided: [] }, ...extra,
  } as unknown as ControlsState;
  const no = vi.fn(async () => { throw new Error('read only'); });
  return { state: vi.fn(async () => st), runs: vi.fn(async () => runs), read: vi.fn(async () => ({ text: '' })), decide: no, launch: no, task: no, stop: no, rerun: no, crosspost: no, factory: no } as unknown as CtlApi;
}

const feedOf = (o: { flaps?: boolean; paused?: boolean } = {}): HubFeed => {
  const base = hubStatusFixture(NOW);
  const modes = base.modes.map((m) => ({ ...m, alerts: [], ...(o.paused && m.id === 'video' ? { paused: { since: ago(60), signal: '정지 파일' } } : {}) }));
  const flaps = o.flaps ? [{ mode: 'ops' as const, modeName: 'OPS · 펍덱', text: '프린터 응답 늦음', count: 6, lastAt: ago(5) }] : [];
  const game: HubGame = { streak: 1, best: 1, last7: [], since: '2026-11-01', resolved: [], resolvedToday: 0, achievements: [], limits: [], ...base.game, flaps };
  return { status: { ...base, modes, game }, error: null, fetchedAt: NOW, loading: false, refresh: () => {} };
};

async function page(api: CtlApi | null, o: { waits?: TerminalWait[]; flaps?: boolean; paused?: boolean; onChangeMode?: (m: HubModeKey) => void; onOpenSession?: (id: string) => void } = {}) {
  localStorage.clear();
  render(<HubView mode="attn" onChangeMode={o.onChangeMode ?? (() => {})} feed={feedOf(o)} pushOn={false} controls={api} waits={o.waits ?? []} {...(o.onOpenSession ? { onOpenSession: o.onOpenSession } : {})} />);
  const p = await screen.findByTestId('attention-page');
  if (api) await waitFor(() => expect(screen.getByTestId('attn-head').textContent).not.toContain('읽는 중'));
  return p;
}

const STALL = { stalled: [{ root: 'c1', run: 'jobs:s1', reason: '검증 미달 3회 (마지막 60점) — 테스트 숫자 없음', at: ago(15) }] };
const FULL_RUNS = [run({ id: 'jobs:s1', title: '블로그 글 고치기', mode: 'blog' })];
const WAITS: TerminalWait[] = [{ requestId: 'r1', sessionId: 'sess-1', kind: 'permission', title: '게임 레벨 정리' }, { requestId: 'r2', sessionId: 'sess-2', kind: 'question', title: '영상 자막 맞추기' }];

afterEach(() => { cleanup(); window.history.replaceState(null, '', '/'); });

describe('확인 필요 화면', () => {
  it('four kinds, owner decisions first; the headline number is the rows on screen; nothing can be approved here', async () => {
    const p = await page(ctlApi([appr('login', { title: '유튜브 채널 로그인 필요' }), appr('a1', { title: '썸네일 문구 다듬기' })], { loop: STALL }, FULL_RUNS), { waits: WAITS, flaps: true });
    const rows = p.querySelectorAll('li[data-attn]');
    expect([...rows].map((r) => r.getAttribute('data-attn'))).toEqual(['owner', 'ask', 'ask', 'stuck', 'repeat']);
    expect(screen.getByTestId('attn-head').textContent).toBe(`지금 확인하실 일 ${rows.length}건`);
    // each section's number is its own rows
    for (const k of ['owner', 'ask', 'stuck', 'repeat']) {
      const sec = screen.getByTestId(`attn-sec-${k}`);
      expect(within(sec).getByRole('heading').textContent).toMatch(new RegExp(`${sec.querySelectorAll('li').length}$`));
    }
    // the repeat row says how many times, once
    expect(within(screen.getByTestId('attn-sec-repeat')).getByTestId('attn-count').textContent).toBe('6번');
    // only ways in: no approve / reject / run button anywhere on the page
    expect([...p.querySelectorAll('button')].map((b) => b.textContent ?? '').filter((t) => /승인하기|^승인$|거절|보류|실행|시작/.test(t))).toEqual([]);
  });

  it('a session row opens that session; an owner card opens the 개요 on it; a repeat row opens its tab', async () => {
    const opened: string[] = [];
    const modes: HubModeKey[] = [];
    const p = await page(ctlApi([appr('login', { title: '유튜브 채널 로그인 필요' })]), { waits: WAITS, flaps: true, onOpenSession: (id) => opened.push(id), onChangeMode: (m) => modes.push(m) });
    fireEvent.click(within(screen.getByTestId('attn-sec-ask')).getAllByRole('button')[0]!);
    expect(opened).toEqual(['sess-1']);
    fireEvent.click(within(screen.getByTestId('attn-sec-owner')).getByRole('button'));
    expect(modes).toEqual(['home']);
    expect(window.location.hash).toBe('#decide=login');
    fireEvent.click(within(screen.getByTestId('attn-sec-repeat')).getByRole('button'));
    expect(modes).toEqual(['home', 'ops']);
    expect(p).toBeTruthy();
  });

  it('a stuck row opens its report', async () => {
    await page(ctlApi([], { loop: STALL }, FULL_RUNS));
    fireEvent.click(within(screen.getByTestId('attn-sec-stuck')).getByRole('button'));
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });

  it('nothing to do: one short sentence, no empty sections; a paused tab is left out and said so', async () => {
    await page(ctlApi([appr('a1', { title: '썸네일 문구 다듬기' })]), { paused: true });
    expect(screen.getByTestId('attn-head').textContent).toBe('지금 정할 일 없음');
    expect(screen.getByTestId('attn-empty')).toBeTruthy();
    expect(screen.queryAllByRole('listitem')).toEqual([]);
    expect(screen.getByTestId('attn-paused').textContent).toContain('일부러 멈춘 1곳');
  });

  it('no line on the page carries developer words (devtext), on the full board and on the empty one', async () => {
    const p = await page(ctlApi([appr('login', { title: '유튜브 채널 로그인 필요' })], { loop: STALL }, FULL_RUNS), { waits: WAITS, flaps: true, paused: true });
    const text = (p.textContent ?? '') + (document.querySelector('.ph h1')?.textContent ?? '');
    const lines = [...p.querySelectorAll('h2, .attn-who, .attn-text, .attn-sub, .attn-go, p')].map((e) => e.textContent ?? '');
    expect(lines.flatMap((l) => findDevText(l).map((h) => `${h.kind}: ${h.text} ← ${l}`))).toEqual([]);
    expect(text).not.toMatch(/sess-|jobs:|#decide|approval/);
  });
});

describe('개요의 카드 바로가기', () => {
  it('#decide=<id> for a card that is gone does not break the 개요, and the hash is cleared', async () => {
    window.history.replaceState(null, '', '/#decide=nope');
    render(<HubView mode="home" onChangeMode={() => {}} feed={feedOf()} pushOn={false} controls={ctlApi([])} />);
    await screen.findByTestId('ov-glance');
    await waitFor(() => expect(window.location.hash).toBe(''));
    expect(screen.getByTestId('hub-overview')).toBeTruthy();
  });
  it('#decide= with no id is ignored the same way', async () => {
    window.history.replaceState(null, '', '/#decide=');
    render(<HubView mode="home" onChangeMode={() => {}} feed={feedOf()} pushOn={false} controls={ctlApi([])} />);
    await screen.findByTestId('ov-glance');
    await waitFor(() => expect(window.location.hash).toBe(''));
  });
});

/**
 * 360 · 980 · 1920 without sideways scroll, checked on the CSS itself: no fixed width or min-width wider than 320px, no
 * nowrap, every grid track can shrink (minmax(0, …)), and every text class wraps long words.
 */
describe('확인 필요 CSS: 가로 넘침 정적 검사', () => {
  const css = readFileSync(join(__dirname, 'attention.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  it('no fixed width over 320px and no nowrap', () => {
    const widths = [...css.matchAll(/(?:^|[;{\s])(?:min-)?width\s*:\s*(\d+)px/g)].map((m) => Number(m[1]));
    expect(widths.filter((w) => w > 320)).toEqual([]);
    expect(css).not.toMatch(/nowrap/);
  });
  it('grid tracks can shrink and the long-text classes wrap', () => {
    for (const m of css.matchAll(/grid-template-columns\s*:\s*([^;]+);/g)) expect(m[1]).toMatch(/^minmax\(0,\s*1fr\)/);
    for (const cls of ['.attn-head', '.attn-who', '.attn-text', '.attn-sub', '.attn-note', '.attn-quiet']) {
      const rule = new RegExp(`${cls.replace('.', '\\.')}\\s*\\{[^}]*overflow-wrap:\\s*anywhere`);
      expect(css, cls).toMatch(rule);
    }
    expect(css).toMatch(/\.attn-main\s*\{[^}]*min-width:\s*0/);
  });
  it('narrow windows stack the side column under the words', () => {
    expect(css).toMatch(/@media \(max-width: 640px\)\s*\{[\s\S]*\.attn-row\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\);/);
  });
});
