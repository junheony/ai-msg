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
import { tilesOf, verdictOf } from './board';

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

describe('경보판 on', () => {
  it('sentence, decisions, board — the sentence and the legend are the tiles counted', async () => {
    setFeatures(['hub', 'overviewBoard']);
    const g = await home(ctlApi());
    const board = within(g).getByTestId('ov-board');
    const tiles = tilesOf(hubStatusFixture(NOW).modes);
    // decisions read 0 in this feed: the sentence is verdictOf(the same tiles, 0)
    expect(screen.getByTestId('gl-say').textContent).toBe(verdictOf(tiles, 0));
    expect(screen.getByTestId('gl-say').parentElement!.nextElementSibling).toBe(screen.getByTestId('gl-decide'));
    expect(screen.getByTestId('gl-decide').compareDocumentPosition(board) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const drawn = [...board.querySelectorAll('.ob-cell')].map((c) => c.getAttribute('data-lamp'));
    expect(drawn).toEqual(tiles.map((t) => t.lamp));
    const legend = within(board).getByTestId('ob-legend').textContent;
    expect(legend).toContain(`막힘 ${drawn.filter((l) => l === 'down').length}`);
    expect(legend).toContain(`주의 ${drawn.filter((l) => l === 'warn').length}`);
    expect(legend).toContain(`정상 ${drawn.filter((l) => l === 'ok').length}`);
    expect(legend).toContain(`멈춤·꺼짐 ${drawn.filter((l) => !['down', 'warn', 'ok'].includes(l!)).length}`);
    // the game HUD leaves the first screen
    expect(g.querySelector('.hud-hero')).toBeNull();
    expect(g.querySelector('.hud-bottom')).toBeNull();
  });

  it('PAPER badge stays, no order or control button on a tile; a tile opens its tab', async () => {
    setFeatures(['hub', 'overviewBoard']);
    const go = vi.fn();
    await home(ctlApi(), go);
    const trading = screen.getByTestId('ob-tile-trading');
    expect(trading.textContent).toContain('PAPER');
    expect(screen.getByTestId('ov-board').querySelectorAll('button:not(.ob-tile):not(.ob-link)')).toHaveLength(0);
    fireEvent.click(trading);
    expect(go).toHaveBeenCalledWith('trading');
  });

  it('seats and loop read from controls; without controls each says 데이터 없음', async () => {
    setFeatures(['hub', 'overviewBoard']);
    await home(ctlApi());
    expect(screen.getByTestId('ob-seats').textContent).toContain('Codex 한도,');
    expect(screen.getByTestId('ob-seats').textContent).toContain('좌석별 사용량 데이터 없음');
    expect(screen.getByTestId('ob-loop').textContent).toContain('루프 켜짐, 오늘 7/30회');
    expect(screen.getByTestId('ob-loop').textContent).toContain('조직 데이터 없음');
    cleanup();
    await home(null);
    expect(screen.getByTestId('ob-seats').textContent).toContain('데이터 없음');
    expect(screen.getByTestId('ob-loop').textContent).toContain('루프 데이터 없음');
  });
});
