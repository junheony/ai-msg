// @vitest-environment jsdom
// 메뉴 중복 제거 (2026-11-16 P0): the 개요 rail lists only the working bots (max 4, +N 대기), hides when nobody works, and the
// sidebar / tab bar icons carry the rings the rail used to.
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { HUB_MODE_IDS, type HubMode, type HubModeId, type HubStatus } from '../../shared/hub-types';
import { botsOf, isLive, liveBotsOf, LIVE_SHOWN, type BotView } from './hud';
import { clipLine, lineMaxOf, LiveRail, LIVE_LINE_BUDGET, LIVE_LINE_MAX } from './HudParts';
import { HubRail } from './HubRail';
import { FRESH_MS, liveOf, publishLive, resetLive } from './liveRings';

afterEach(() => { cleanup(); resetLive(); });

const T = '2026-11-16T03:00:00Z';
const mode = (id: HubModeId, o: Partial<HubMode> = {}): HubMode => ({ id, name: id, state: 'ok', lastActivity: null, metrics: {}, alerts: [], links: [], sources: [], ...o });
const mv = (m: HubModeId, text: string, at = T, runId = `jobs:${m}-${text}`) => ({ mode: m, text, movedAt: at, runId });

describe('liveBotsOf', () => {
  it('keeps only working bots, worst first; the rest are counted as resting', () => {
    const modes = HUB_MODE_IDS.map((id) => mode(id, id === 'ops' ? { state: 'down', alerts: [{ level: 'bad', text: '서비스가 꺼졌어요' }] } : id === 'nexus' ? { state: 'warn' } : {}));
    const moving = [mv('quant', '전략 비교'), mv('quant', '더 새 작업', '2026-11-16T03:05:00Z'), mv('msg', '메뉴 정리')];
    const bots = botsOf(modes, moving, [{ item: { mode: 'video' } } as never]);
    const { live, idle } = liveBotsOf(bots, modes, moving);
    expect(live.map((b) => b.id)).toEqual(['ops', 'video', 'msg', 'quant', 'nexus']);
    expect(live.every((b) => isLive(b.state))).toBe(true);
    expect(live.length + idle).toBe(HUB_MODE_IDS.length);
    const by = Object.fromEntries(live.map((b) => [b.id, b]));
    expect(by.quant!.line).toBe('더 새 작업'); // the newest moving run
    expect(by.video!.line).toBe('결정 기다림'); // the count is the headline's
    expect(by.ops!.line).toBe('서비스가 꺼졌어요');
    expect(by.nexus!.line).toBe('살펴볼 게 있어요'); // no alert text: a plain word, nothing invented
  });

  it('a technical alert is not shown as the line', () => {
    const modes = [mode('ops', { state: 'down', alerts: [{ level: 'bad', text: 'ECONNREFUSED 127.0.0.1:8783' }] })];
    const { live } = liveBotsOf(botsOf(modes, [], []), modes, [], (t) => (/ECONN/.test(t) ? null : t));
    expect(live[0]!.line).toBe('멈춰 있어요');
  });
});

const bot = (id: HubModeId, state: BotView['state'], line = state === 'wait' ? '결정 기다림' : `${id} 하는 일`): ReturnType<typeof liveBotsOf>['live'][number] => ({ id, state, work: state === 'work' ? 1 : 0, wait: state === 'wait' ? 1 : 0, line, runId: null });

describe('LiveRail', () => {
  it('nobody working → no rail at all', () => {
    const { container } = render(<LiveRail live={[]} idle={9} />);
    expect(container.innerHTML).toBe('');
  });

  it('shows at most four cells, then +N (더 일하는 봇) and +N 대기; the 390 line counts the same set', () => {
    const live = (['msg', 'nexus', 'trading', 'video', 'game', 'ops'] as const).map((id) => bot(id, 'work'));
    render(<LiveRail live={live} idle={3} />);
    const cells = within(screen.getByTestId('hud-live-bots')).getAllByRole('listitem');
    expect(cells).toHaveLength(LIVE_SHOWN);
    expect(screen.getByTestId('hud-live-more').textContent).toBe('+2');
    expect(screen.getByRole('img', { name: '2곳 더 일하는 중' })).toBeTruthy(); // the sidebar rings them too
    expect(screen.getByTestId('hud-live-idle').textContent).toBe('+3 대기');
    expect(screen.getByTestId('hud-live-sum').textContent).toBe('일하는 봇 6 · 대기 3');
    // no menu: nothing in the rail moves to a tab
    expect(within(screen.getByTestId('hud-live-bots')).queryAllByRole('button')).toHaveLength(0);
  });

  it('cuts a long line in the cell (whole line in the title), never in the sheet', () => {
    const long = '텔레그램 탭 작업을 최신 본선 위로 다시 올리기';
    render(<LiveRail live={[bot('msg', 'work', long)]} idle={8} />);
    const cell = within(screen.getByTestId('hud-live-bots')).getByRole('listitem');
    expect(cell.querySelector('.bot-line')!.textContent).toBe(clipLine(long, lineMaxOf(1)));
    expect([...clipLine(long)].length).toBeLessThanOrEqual(LIVE_LINE_MAX + 1);
    expect(cell.getAttribute('title')).toContain(long);
    expect(cell.querySelector('.av')!.getAttribute('aria-label')).toBe('터미널 작업 중');
    expect(screen.queryByTestId('hud-live-idle')!.textContent).toBe('+8 대기');
    fireEvent.click(screen.getByTestId('hud-live-sum'));
    expect(within(screen.getByRole('dialog')).getByText(long)).toBeTruthy();
  });

  it('never splits a character: an emoji or a Hangul syllable stays whole at the cut', () => {
    const t = '🎬🎬🎬 영상 편집 마무리 작업';
    for (let n = 1; n < 12; n++) {
      const c = clipLine(t, n);
      expect(c).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/); // no lone high surrogate
      expect([...c.replace(/…$/, '')].every((ch) => t.includes(ch))).toBe(true);
    }
  });

  it('the cells share one line budget, so four working bots cost no more first-screen text than two', () => {
    const long = '아주 긴 작업 이름이 여기 들어가요 정말 길어요';
    const drawn = (n: number) => {
      const live = (['msg', 'nexus', 'trading', 'updown'] as const).slice(0, n).map((id) => bot(id, 'work', long));
      const { unmount } = render(<LiveRail live={live} idle={9 - n} />);
      const len = [...screen.getByTestId('hud-live-bots').querySelectorAll('.bot-line')].reduce((a, e) => a + e.textContent!.replace(/\s|…/g, '').length, 0);
      unmount(); return len;
    };
    for (const n of [1, 2, 3, 4]) expect(drawn(n)).toBeLessThanOrEqual(Math.max(LIVE_LINE_BUDGET, LIVE_LINE_MAX));
  });

  it('390: the line opens a sheet with every working bot; Escape closes it', () => {
    const live = (['msg', 'nexus', 'trading', 'video', 'game'] as const).map((id) => bot(id, id === 'game' ? 'wait' : 'work'));
    render(<LiveRail live={live} idle={4} />);
    fireEvent.click(screen.getByTestId('hud-live-sum'));
    const dlg = screen.getByRole('dialog');
    expect(within(dlg).getAllByRole('listitem')).toHaveLength(5);
    expect(within(dlg).getByText('결정 기다림', { exact: false })).toBeTruthy();
    expect(document.activeElement).toBe(within(dlg).getByRole('button', { name: '닫기' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('sidebar / tab bar rings', () => {
  const status = { modes: HUB_MODE_IDS.map((id) => mode(id, id === 'ops' ? { state: 'down' } : {})) } as unknown as HubStatus;
  const ring = (id: string) => document.querySelector(`.rail-btn[data-mode="${id}"] .rail-ico`)!.getAttribute('data-ring');

  it('only the 정하실 일 ring is drawn; 작업 중 and 장애 stay as dots, resting tabs have no ring', () => {
    render(<HubRail mode="home" status={status} onChange={() => {}} mac={false} />);
    expect(ring('ops')).toBeNull();
    expect(ring('quant')).toBeNull();
    act(() => publishLive({ quant: { work: 2, wait: 0 }, video: { work: 0, wait: 1 }, yapping: { work: 1, wait: 0 } }));
    expect(ring('quant')).toBeNull();
    expect(ring('video')).toBe('wait');
    expect(ring('x')).toBeNull();
    expect(ring('telegram')).toBeNull();
    expect(ring('home')).toBeNull();
    expect(screen.getByRole('button', { name: /영상 스튜디오 · .*정하실 일 1건/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /정하실 일 1건/ }).getAttribute('title')).toBe('정하실 일 1건');
    expect(screen.queryByRole('button', { name: /작업 중/ })).toBeNull();
  });

  it('after FRESH_MS without the 개요 the 정하실 일 ring goes and 장애 stays a dot, not a ring', () => {
    publishLive({ quant: { work: 2, wait: 0 }, ops: { work: 1, wait: 0 }, video: { work: 0, wait: 2 } }, Date.now() - FRESH_MS - 1);
    render(<HubRail mode="quant" status={status} onChange={() => {}} mac={false} />);
    expect(ring('quant')).toBeNull();
    expect(ring('ops')).toBeNull();
    expect(ring('video')).toBeNull();
    expect(screen.queryByRole('button', { name: /정하실 일/ })).toBeNull();
  });

  it('an old reading is dropped, so a ring never spins on stale counts', () => {
    publishLive({ quant: { work: 1, wait: 0 } }, 1000);
    expect(liveOf('quant', 1000 + FRESH_MS - 1).work).toBe(1);
    expect(liveOf('quant', 1000 + FRESH_MS + 1).work).toBe(0);
  });
});

// X 팁 2026-11-19 (AG-UI human-in-the-loop pause): a run stopped for the owner's answer says so on the rail, and opens the card
describe('LiveRail > 내 답 기다리는 중', () => {
  const now = Date.parse(T);
  const ask = { cardId: '20261118T215039Z-cheon-lsk', since: new Date(now - 42 * 60_000).toISOString() };

  it('the waiting run outranks a newer one of the same bot; the cell shows the pause in place of its line and opens the card', () => {
    const modes = HUB_MODE_IDS.map((id) => mode(id));
    const moving = [{ ...mv('quant', '천억 측정'), wait: ask }, mv('quant', '더 새 작업', '2026-11-16T03:05:00Z'), mv('msg', '메뉴 정리')];
    const { live, idle } = liveBotsOf(botsOf(modes, moving, []), modes, moving);
    const q = live.find((b) => b.id === 'quant')!;
    expect(q.ask).toEqual(ask);
    expect(live.find((b) => b.id === 'msg')!.ask).toBeNull();
    const opened: string[] = [];
    render(<LiveRail live={live} idle={idle} now={now} onWait={(id) => opened.push(id)} />);
    const rail = screen.getByTestId('hud-live-bots');
    const cell = rail.querySelector('[data-bot="quant"]')!;
    const btn = within(cell as HTMLElement).getByRole('button');
    expect(btn.textContent).toBe('내 답 기다리는 중 · 42분째');
    expect(cell.querySelector('.bot-line')).toBeNull(); // one line, not two
    fireEvent.click(btn);
    expect(opened).toEqual([ask.cardId]);
    // the other bots read as before
    expect(rail.querySelector('[data-bot="msg"] .bot-line')!.textContent).toBe('메뉴 정리');
    // 390's folded line carries the same button once (CSS shows it only there)
    expect(screen.getAllByTestId('hud-wait')).toHaveLength(2);
  });

  it('no link, no chip: without a card or without a way to open it, the line stays the run\'s', () => {
    const modes = HUB_MODE_IDS.map((id) => mode(id));
    const moving = [mv('quant', '천억 측정')];
    const { live, idle } = liveBotsOf(botsOf(modes, moving, []), modes, moving);
    render(<LiveRail live={live} idle={idle} now={now} onWait={() => {}} />);
    expect(screen.queryByTestId('hud-wait')).toBeNull();
    cleanup();
    const asked = liveBotsOf(botsOf(modes, moving, []), modes, [{ ...moving[0]!, wait: ask }]);
    render(<LiveRail live={asked.live} idle={asked.idle} now={now} />);
    expect(screen.queryByTestId('hud-wait')).toBeNull();
    expect(screen.getByTestId('hud-live-bots').querySelector('[data-bot="quant"] .bot-line')!.textContent).toBe('천억 측정');
  });
});
