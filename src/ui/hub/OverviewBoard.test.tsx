// @vitest-environment jsdom
/** 개요 경보판 behind 'overviewBoard' (MSG_HUB_OVERVIEW_BOARD=1): on = the board under the decisions, the sentence and the
 *  legend from the same tiles, no HUD rings; off = the 개요 exactly as before. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { HubView } from './HubView';
import { hubStatusFixture } from './__fixtures__/status';
import type { HubFeed } from './useHubStatus';
import type { CtlApi } from './controls/api';
import type { ControlsState } from './controls/types';
import { setFeatures } from '../features';
import { ACT_WORD } from './tabActivity';
import { shownModes } from './modes';

const NOW = Date.now();

function ctlApi(): CtlApi {
  const st = {
    csrf: 'c'.repeat(64), home: '/home/u', lockedLabel: '', lockedModes: [], bots: [], suggested: 'claude', modes: {},
    engines: [{ id: 'codex', label: 'Codex', available: false, limitedUntil: new Date(NOW + 3 * 3600_000).toISOString(), reason: '사용 한도 도달', quota: 'openai', detail: '' }],
    approvals: { pending: [], decided: [] },
    loop: { enabled: true, killed: false, dailyCap: 30, chainCap: 3, today: 7, lastTickAt: null, nextAt: null, timerQuiet: false, last: null, stalled: [], running: null },
  } as unknown as ControlsState;
  const no = vi.fn(async () => { throw new Error('read only'); });
  return { state: vi.fn(async () => st), runs: vi.fn(async () => []), read: vi.fn(async () => ({ text: '' })), decide: no, launch: no, task: no, stop: no, rerun: no, crosspost: no, factory: no } as unknown as CtlApi;
}

async function home(api: CtlApi | null, onChangeMode = () => {}) {
  localStorage.clear();
  const feed: HubFeed = { status: hubStatusFixture(NOW), error: null, fetchedAt: NOW, loading: false, refresh: () => {} };
  render(<HubView mode="home" onChangeMode={onChangeMode} feed={feed} pushOn={false} controls={api} />);
  const g = await screen.findByTestId('ov-glance');
  if (api) await waitFor(() => expect(within(g).getByTestId('gl-decide').textContent).not.toContain('읽지 못했어요'));
  return g;
}

afterEach(() => { cleanup(); setFeatures([]); vi.unstubAllEnvs(); });

describe('경보판 off (default)', () => {
  it('the 개요 is as before: no board, the HUD hero is there', async () => {
    vi.stubEnv('VITE_HUB_OVERVIEW_BOARD', ''); // off even in a VITE_HUB_OVERVIEW_BOARD=1 run
    setFeatures(['hub']);
    const g = await home(ctlApi());
    expect(screen.queryByTestId('ov-board')).toBeNull();
    expect(g.querySelector('.hud-hero')).not.toBeNull();
  });
});

describe('경보판 on: 탭마다 지금 하는 일', () => {
  it('sentence, decisions, board — the sentence and the header counts are the rows counted', async () => {
    setFeatures(['hub', 'overviewBoard']);
    const g = await home(ctlApi());
    const board = screen.getByTestId('ov-board');
    expect(screen.getByTestId('gl-say').parentElement!.nextElementSibling).toBe(screen.getByTestId('gl-decide'));
    expect(screen.getByTestId('gl-decide').compareDocumentPosition(board) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const rows = [...board.querySelectorAll<HTMLElement>('.ta-row')];
    const states = rows.map((r) => r.dataset.state!);
    // one row per rail tab on screen (개요·확인 필요 out, X·Telegram one) plus loop, autopilot, server jobs
    const tabs = shownModes().filter((m) => !['home', 'attn', 'x', 'telegram'].includes(m.id)).length + (shownModes().some((m) => m.id === 'x' || m.id === 'telegram') ? 1 : 0);
    expect(rows).toHaveLength(tabs + 3);
    const counts = within(board).getByTestId('ta-counts');
    for (const k of ['owner', 'blocked', 'running', 'warn', 'idle', 'none'] as const) {
      const n = states.filter((x) => x === k).length;
      const cell = counts.querySelector(`[data-state="${k}"]`);
      if (n === 0) expect(cell).toBeNull();
      else expect(cell!.textContent).toBe(`${ACT_WORD[k]} ${n}`);
    }
    // the header is every row, the folded 데이터 없음 rows too
    const total = [...counts.querySelectorAll('b')].reduce((a, b) => a + Number(b.textContent), 0);
    expect(total).toBe(rows.length);
    // the fixture's NEXUS is down: the sentence names it from the same rows, with Glance's decision count
    expect(rows.find((r) => r.dataset.testid === 'ta-row-nexus')!.dataset.state).toBe('blocked');
    expect(screen.getByTestId('gl-say').textContent).toMatch(/^NEXUS 막힘/);
    // owner and blocked first, then running, idle, no data
    const rank = states.map((x) => ['owner', 'blocked', 'running', 'warn', 'idle', 'none'].indexOf(x));
    expect(rank).toEqual([...rank].sort((a, b) => a - b));
    expect(g.querySelector('.hud-hero')).toBeNull();
    expect(g.querySelector('.hud-bottom')).toBeNull();
  });

  it('a row is one button that opens its tab; no other control on the board', async () => {
    setFeatures(['hub', 'overviewBoard']);
    const go = vi.fn();
    await home(ctlApi(), go);
    const trading = within(screen.getByTestId('ta-row-trading')).getByRole('button');
    // 5th review P0-2: a 대기 tab is a compact folded row (name + time); an open row still shows what it runs
    const tradingRow = screen.getByTestId('ta-row-trading');
    if (tradingRow.classList.contains('ta-crow')) expect(trading.getAttribute('aria-label')).toContain('트레이딩');
    else expect(trading.textContent).toContain('PAPER');
    expect(screen.getByTestId('ov-board').querySelectorAll('button:not(.ta-btn)')).toHaveLength(0);
    fireEvent.click(trading);
    expect(go).toHaveBeenCalledWith('trading');
    fireEvent.click(within(screen.getByTestId('ta-row-blog')).getByRole('button'));
    expect(go).toHaveBeenCalledWith('blog');
  });

  it('no feed, no made-up value: tabs without a feed fold under 데이터 없음 with the reason; the loop without controls says so', async () => {
    setFeatures(['hub', 'overviewBoard']);
    await home(ctlApi());
    const blog = screen.getByTestId('ta-row-blog');
    expect(blog.closest('[data-testid="ta-silent"]')).not.toBeNull();
    // 5th review P0-2: folded rows are compact (name + time) and never repeat the feed sentence; the fold line names the group
    expect(blog.closest('[data-testid="ta-silent"]')!.querySelector('summary')!.textContent).toMatch(/^데이터 없음 \d+곳/);
    expect(blog.textContent).not.toContain('이 탭은 상태 피드가 없어요');
    expect(blog.classList.contains('ta-crow')).toBe(true);
    const loopRow = screen.getByTestId('ta-row-loop');
    if (loopRow.classList.contains('ta-crow')) expect(loopRow.querySelector('button')!.getAttribute('aria-label')).toContain('오늘 7/30회');
    else expect(loopRow.textContent).toContain('오늘 7/30회');
    expect(screen.getByTestId('ob-seats').textContent).toContain('Codex 한도,');
    expect(screen.getByTestId('ob-seats').textContent).toContain('좌석별 사용량 데이터 없음');
    cleanup();
    await home(null);
    expect(screen.getByTestId('ob-seats').textContent).toContain('데이터 없음');
    const loop = screen.getByTestId('ta-row-loop');
    expect(loop.dataset.state).toBe('none');
    if (loop.classList.contains('ta-crow')) expect(loop.querySelector('button')!.getAttribute('aria-label')).toContain('데이터 없음');
    else expect(loop.textContent).toContain('데이터 없음 · 제어 정보를 읽지 못했어요');
  });
});
