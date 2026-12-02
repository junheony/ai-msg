// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { agoText, bucketLabel, chipCountdown, countdown, creditsText, fullestWindow, geminiHint, grokBotLine, levelClass, observedText, resetLabel, resetStamp, shortCountdown, shownPct, type RouteNext } from './usageSeats';
import { UsageSheet } from './UsageSheet';
import { localDay, type GrokUsage, type UsageSnapshot } from '../../shared/usage-types';
import type { GrokStatus } from '../../shared/protocol';
import type { Seat } from '../../shared/accounts';

const NOW = Date.parse('2026-09-30T12:30:00Z');
const usage: UsageSnapshot = {
  generatedAt: 'x',
  deckReachable: false,
  accounts: {
    a: { status: 'stale', fetchedAt: null, fiveHour: null, weekly: { usedPct: 7, resetsAt: null }, fable: { usedPct: 0, resetsAt: null } },
    b: { status: 'ok', fetchedAt: null, fiveHour: null, weekly: { usedPct: 82, resetsAt: null }, fable: null },
    c: { status: 'ok', fetchedAt: null, fiveHour: null, weekly: { usedPct: 96, resetsAt: null }, fable: { usedPct: 27, resetsAt: null } },
  },
};

/** The seat rows now live in the usage sheet: render it the way App does (no fetch — history stays closed). */
const sheet = (u: UsageSnapshot | null, current: Seat | null, opts: { now?: number; next?: RouteNext | null; grok?: GrokStatus | null } = {}) =>
  render(<UsageSheet usage={u} current={current} onClose={() => {}} {...('now' in opts ? (opts.now === undefined ? {} : { now: opts.now }) : { now: NOW })} next={opts.next ?? null} grok={opts.grok ?? null} />);

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('usage seats in the sheet', () => {
  it('refreshes when the sheet opens or regains focus and shows a single capacity bar', () => {
    const refresh = vi.fn();
    const { unmount } = render(<UsageSheet usage={usage} current="a" now={NOW} onClose={() => {}} onRefresh={refresh} />);
    expect(refresh).toHaveBeenCalledTimes(1);
    fireEvent.focus(window);
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('account-a').querySelectorAll('.usage-bar, .usage-seg-bar')).toHaveLength(1);
    unmount();
    fireEvent.focus(window);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('shows REMAINING % per window ("남음" on each row), warn/danger classes, current tag, countdown, stale note', () => {
    const resetsAt = new Date(NOW + 2.5 * 3_600_000).toISOString();
    sheet({ ...usage, accounts: { ...usage.accounts, a: { ...usage.accounts.a!, weekly: { usedPct: 7, resetsAt } } } }, 'b');
    // 7 % used = 93 % left, like the strip.
    expect(screen.getByTestId('a-weekly').querySelector('.usage-value')!.textContent).toBe('93%');
    // The row shows the reset as a clock time ("리셋 15:00" / "내일 00:00"); the countdown is its title.
    expect(screen.getByTestId('a-weekly').querySelector('.usage-reset')!.textContent).toBe(resetLabel(resetsAt, NOW));
    expect(screen.getByTestId('a-weekly').title).toContain('2시간 30분');
    expect(screen.getByTestId('b-weekly').className).toContain('warn');
    expect(screen.getByTestId('c-weekly').className).toContain('danger');
    expect(screen.getByTestId('b-fable').textContent).toContain('—');
    expect(screen.getByTestId('account-b').className).toContain('current');
    expect(screen.getByTestId('account-b').textContent).toContain('현재');
    expect(screen.getByTestId('account-a').className).not.toContain('current');
    expect(screen.getByTestId('usage-stale').textContent).toContain('오래된 값');
    expect(screen.getByTestId('a-status').textContent).toBe('오래됨');
  });

  it('renders a placeholder without data', () => {
    sheet(null, null);
    expect(screen.getByText('사용량 불러오는 중…')).toBeTruthy();
  });

  it('no Gemini seat without the data; with it, one row per bucket, current when a Gemini session is active', () => {
    const { unmount } = sheet(usage, null);
    expect(screen.queryByTestId('account-g1')).toBeNull();
    unmount();
    const g = { status: 'ok' as const, fetchedAt: new Date(NOW - 60_000).toISOString(), loggedIn: true, error: null, buckets: [
      { name: 'gemini-4-argon', usedPct: 27, resetsAt: new Date(NOW + 2 * 3_600_000 + 10 * 60_000).toISOString() },
      { name: 'gemini-3.8-flash', usedPct: 96, resetsAt: null },
    ] };
    sheet({ ...usage, gemini: g }, 'g1');
    const card = screen.getByTestId('account-g1');
    expect(card.className).toContain('gemini');
    expect(card.className).toContain('current');
    expect(card.title).toBe('');
    expect(screen.getByTestId('g1-b0').textContent).toContain('4 Argon');
    expect(screen.getByTestId('g1-b0').textContent).toContain('73%');
    expect(screen.getByTestId('g1-b0').title).toContain('2시간 10분');
    expect(screen.getByTestId('g1-b0').querySelector('.usage-reset')!.textContent).toBe('2시간 후 리셋');
    expect(screen.getByTestId('g1-b1').textContent).toContain('3.8 Flash');
    expect(screen.getByTestId('g1-b1').className).toContain('danger');
    expect(screen.getByTestId('g1-observed').textContent).toContain('확인');
  });

  it('a logged-out Gemini seat shows the login hint; a stale read shows the reason', () => {
    const out = { status: 'down' as const, fetchedAt: null, loggedIn: false, buckets: [], error: 'Gemini 로그인 필요 — 터미널에서 agy 실행 후 Google 로그인' };
    const { unmount } = sheet({ ...usage, gemini: out }, null);
    const card = screen.getByTestId('account-g1');
    expect(card.title).toContain('로그인 버튼');
    expect(card.className).toContain('down');
    expect(card.querySelector('.usage-seg-num')?.textContent).toBe('로그인 필요');
    expect(card.textContent?.match(/로그인 필요/g)).toHaveLength(1);
    expect(screen.queryByTestId('reauth-g1')).toBeNull();
    unmount();
    // With the login feature: a 로그인 button for that seat, from the snapshot alone (the setup list may not know yet).
    const onReauth = vi.fn();
    const { unmount: unmount2 } = render(<UsageSheet usage={{ ...usage, geminiSeats: { g1: out, g2: { ...out, loggedIn: true, status: 'ok', buckets: [{ name: 'Gemini · 5h', usedPct: 10, resetsAt: null }] } } }} current={null} onClose={() => {}} now={NOW} reauth={[]} onReauth={onReauth} />);
    expect(screen.getByTestId('reauth-g1').textContent).toBe('로그인');
    expect(screen.getByTestId('account-g1').textContent?.match(/로그인 필요/g)).toHaveLength(1);
    expect(screen.queryByTestId('reauth-g2')).toBeNull();
    expect(screen.queryByTestId('account-g2')).toBeNull();
    fireEvent.click(screen.getByTestId('reauth-g1').querySelector('button')!);
    expect(onReauth).toHaveBeenCalledWith('g1');
    unmount2();
    const stale = { status: 'stale' as const, fetchedAt: null, loggedIn: true, buckets: [{ name: 'x', usedPct: 10, resetsAt: null }], error: 'agy /usage 실패 (exit 1)' };
    sheet({ ...usage, gemini: stale }, null);
    expect(screen.getByTestId('account-g1').title).toBe('Gemini 사용량 오래된 값 — agy /usage 실패 (exit 1)');
    expect(geminiHint({ ...stale, status: 'down', error: null })).toBe('Gemini 사용량 불명');
    expect(bucketLabel('gemini-4-argon')).toBe('4 Argon');
    expect(bucketLabel('Gemini 3.8 Flash')).toBe('3.8 Flash');
    expect(bucketLabel('Pro')).toBe('Pro');
    expect(bucketLabel('gemini')).toBe('gemini');
    expect(bucketLabel('Gemini · 5h')).toBe('Gemini · 5h');
  });

  it('countdown reads a zone-less reset time as UTC', () => {
    expect(countdown('2026-09-30T14:30:00', NOW)).toBe('2시간 후 리셋');
  });

  it('countdown leaves zero parts out: "7분", "2시간", "3일" — never "0시간 7분"', () => {
    const at = (ms: number) => new Date(NOW + ms).toISOString();
    expect(countdown(at(7 * 60_000 + 30_000), NOW)).toBe('7분 후 리셋');
    expect(countdown(at(30_000), NOW)).toBe('1분 안에 리셋');
    expect(countdown(at(2 * 3_600_000 + 5 * 60_000), NOW)).toBe('2시간 5분 후 리셋');
    expect(countdown(at(3 * 86_400_000), NOW)).toBe('3일 후 리셋');
    expect(countdown(at(3 * 86_400_000 + 4 * 3_600_000), NOW)).toBe('3일 4시간 후 리셋');
  });

  it('without a fixed now, the countdown ticks every 30 s', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const u: UsageSnapshot = { ...usage, accounts: { ...usage.accounts, a: { ...usage.accounts.a!, weekly: { usedPct: 13, resetsAt: new Date(NOW + 2 * 3_600_000).toISOString() } } } };
    sheet(u, null, { now: undefined });
    expect(screen.getByTestId('a-weekly').title).toContain('2시간 후 리셋');
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(screen.getByTestId('a-weekly').title).toContain('1시간 59분');
  });

  it('GPT: weekly remaining % when ok, — with a hint when unknown, current tag', () => {
    const withGpt: UsageSnapshot = { ...usage, gpt: { status: 'ok', fetchedAt: null, fiveHour: null, weekly: { usedPct: 40, resetsAt: null }, fable: null } };
    sheet(withGpt, 'gpt');
    expect(screen.getByTestId('gpt-weekly').textContent).toContain('60%');
    expect(screen.getByTestId('gpt-weekly').title).toContain('60%');
    expect(screen.getByTestId('gpt-weekly').title).not.toContain('사용');
    expect(screen.getByTestId('account-gpt').className).toContain('current');
    expect(screen.getByTestId('account-gpt').querySelector('svg.usage-mark.gpt')).toBeTruthy();
    expect(screen.getByTestId('gpt-fiveHour').textContent).toContain('—');
    expect(screen.queryByTestId('gpt-credits')).toBeNull();
    cleanup();
    sheet(usage, null);
    expect(screen.getByTestId('gpt-weekly').textContent).toContain('—');
    expect(screen.getByTestId('account-gpt').title).toContain('사용량 대시보드');
  });

  it('a window at 0% collapses into a 소진 pill with the absolute reset time instead of 0%', () => {
    const resetsAt = new Date(NOW + 3 * 86_400_000).toISOString();
    sheet({ ...usage, gpt: { status: 'ok', fetchedAt: null, fiveHour: null, weekly: { usedPct: 100, resetsAt }, fable: null } }, null);
    const w = screen.getByTestId('gpt-weekly');
    expect(w.className).toContain('danger');
    expect(w.textContent).not.toContain('0%');
    expect(w.querySelector('.usage-bar')).toBeNull();
    expect(w.querySelector('.usage-pill')!.textContent).toBe('소진 · 3일 후 리셋');
    expect(resetStamp(resetsAt)).toMatch(/^\d{1,2}\/\d{1,2} \d{2}:\d{2} KST$/);
    expect(w.title).toContain(`${resetStamp(resetsAt)} 리셋`);
  });

  it('spent weekly with credits shows a 크레딧 line with the whole balance; unlimited and no-credits cases', () => {
    const resetsAt = new Date(NOW + 3 * 86_400_000).toISOString();
    sheet({ ...usage, gpt: { status: 'ok', fetchedAt: null, fiveHour: null, weekly: { usedPct: 100, resetsAt }, fable: null, credits: { hasCredits: true, unlimited: false, balance: 49563.32 } } }, null);
    expect(screen.getByTestId('gpt-credits').textContent).toBe('크레딧49,563');
    expect(creditsText({ hasCredits: true, unlimited: true, balance: null })).toBe('무제한');
    expect(creditsText({ hasCredits: false, unlimited: false, balance: 12 })).toBeNull();
    expect(creditsText({ hasCredits: true, unlimited: false, balance: null })).toBeNull();
    expect(creditsText(undefined)).toBeNull();
  });

  it('each window has a bar filled to the REMAINING % (a battery, like the strip); the legend says what the numbers and colours mean', () => {
    sheet({ ...usage, deckReachable: true }, 'b');
    const bar = screen.getByTestId('account-a').querySelector('.usage-seg-bar > i') as HTMLElement;
    expect(bar.style.width).toBe('93%');
    expect(screen.getByTestId('account-a').querySelector('svg.usage-mark.claude.claude-mark')).not.toBeNull();
    const legend = document.querySelector('.usage-sheet-legend')!;
    expect(legend.textContent).toBe('숫자는 남은 양 · 노랑 20% 이하 남음 · 빨강 5% 이하 남음');
    expect(legend.textContent).not.toContain('사용');
    // The colours keep their used-% thresholds (82 % used → amber, 96 % → red), said as what is left.
    expect(screen.getByTestId('b-weekly').title).toBe('주간 · 18% 남음 · 노랑: 20% 이하 남음');
    expect(screen.getByTestId('c-weekly').title).toBe('주간 · 4% 남음 · 빨강: 5% 이하 남음');
    // A's numbers are old (stale): marked old and said so (an upper bound of what is left).
    expect(screen.getByTestId('a-weekly').title).toBe('주간 · 93% 남음 · 마지막 턴 기준 값, 지금은 이보다 적게 남았을 수 있음');
    expect(screen.getByTestId('a-weekly').className).toContain('old');
    expect(screen.getByTestId('b-weekly').className).not.toContain('old');
  });

  it('다음 턴 tag on the routed seat, Opus noted, reason in the title; staying put is no news unless it steps down to Opus', () => {
    const { rerender } = sheet(usage, 'a', { next: { account: 'b', reason: '주간 여유 많음' } });
    const tag = screen.getByTestId('sheet-next-b');
    expect(tag.textContent).toBe('다음 턴 여기');
    expect(tag.title).toBe('다음 턴은 이 계정으로 갑니다: 주간 여유 많음');
    const again = (next: RouteNext | null) => rerender(<UsageSheet usage={usage} current="a" onClose={() => {}} now={NOW} next={next} />);
    again({ account: 'c', reason: 'r', asOpus: true });
    expect(screen.getByTestId('sheet-next-c').textContent).toBe('다음 턴 여기 · Opus');
    again({ account: 'a', reason: 'r' });
    expect(screen.queryByTestId(/^sheet-next-/)).toBeNull();
    again({ account: 'a', reason: 'r', asOpus: true });
    expect(screen.getByTestId('sheet-next-a').textContent).toBe('다음 턴 여기 · Opus');
  });
});

describe('short countdowns and the fullest window', () => {
  const at = (ms: number) => new Date(NOW + ms).toISOString();

  it('shortCountdown: 분 / 시간 / 일, 리셋됨 once passed, nothing without a reset time', () => {
    expect(shortCountdown(at(47 * 60_000 + 30_000), NOW)).toBe('47분');
    expect(shortCountdown(at(20_000), NOW)).toBe('1분');
    expect(shortCountdown(at(3.5 * 3_600_000), NOW)).toBe('3시간');
    expect(shortCountdown(at(23.9 * 3_600_000), NOW)).toBe('23시간');
    expect(shortCountdown(at(2.2 * 86_400_000), NOW)).toBe('2일');
    expect(shortCountdown(at(-1), NOW)).toBe('리셋됨');
    expect(shortCountdown(at(0), NOW)).toBe('리셋됨');
    expect(shortCountdown(null, NOW)).toBe('');
  });

  it('shortCountdown: boundaries — 59분 / 60분, 1일 N시간 under 48 hours, a bad ISO string shows nothing', () => {
    expect(shortCountdown(at(59 * 60_000 + 59_000), NOW)).toBe('59분');
    expect(shortCountdown(at(60 * 60_000), NOW)).toBe('1시간');
    expect(shortCountdown(at(24 * 3_600_000), NOW)).toBe('1일');
    expect(shortCountdown(at(29.5 * 3_600_000), NOW)).toBe('1일 5시간');
    expect(shortCountdown(at(47 * 3_600_000 + 59 * 60_000), NOW)).toBe('1일 23시간');
    expect(shortCountdown(at(48 * 3_600_000), NOW)).toBe('2일');
    expect(shortCountdown('not a date', NOW)).toBe('');
    expect(shortCountdown('2026-13-45T99:00:00Z', NOW)).toBe('');
  });

  it('reset labels use Korean relative time and absolute tooltips always use KST', () => {
    expect(resetLabel(at(2 * 3_600_000 + 5 * 60_000), NOW)).toBe('2시간 후 리셋');
    expect(resetLabel(at(23 * 3_600_000), NOW)).toBe('23시간 후 리셋');
    expect(resetLabel(at(24 * 3_600_000), NOW)).toBe('1일 후 리셋');
    expect(resetLabel(at(29.5 * 3_600_000), NOW)).toBe('1일 5시간 후 리셋');
    expect(resetLabel(at(2.2 * 86_400_000), NOW)).toBe('2일 후 리셋');
    expect(resetLabel(at(-1), NOW)).toBe('리셋됨');
    expect(resetLabel(null, NOW)).toBe('');
    expect(resetLabel('junk', NOW)).toBe('');
    expect(resetStamp('2026-11-01T16:54:00Z')).toBe('11/2 01:54 KST');
    expect(resetStamp('2026-11-01T16:54:00')).toBe('11/2 01:54 KST');
  });

  it('the sheet names seats as the strip does (A / B / C, GPT, Gemini, Grok — no Gemini 2) with the engine as a caption: Claude, Codex, agy', () => {
    const g = { status: 'ok' as const, fetchedAt: null, loggedIn: true, buckets: [{ name: 'Gemini · 5h', usedPct: 1, resetsAt: null }] };
    sheet({ ...usage, gpt: { status: 'ok', fetchedAt: null, fiveHour: null, weekly: { usedPct: 40, resetsAt: null }, fable: null }, geminiSeats: { g1: g, g2: g }, grokSeats: { x1: { status: 'ok', lastTurnAt: null, lastError: null, cooldownUntil: null, today: { inputTokens: 0, outputTokens: 0, turns: 0, day: '' } } } }, null, { grok: { bin: true } as GrokStatus });
    const names = [...document.querySelectorAll('.usage-identity .usage-seg-who')].map((n) => n.textContent);
    expect(names).toEqual(['Claude', 'Claude', 'Claude', 'GPT', 'Gemini', 'Grok']);
    const caption = (seat: string) => screen.getByTestId(`account-${seat}`).querySelector('.usage-seat-engine')?.textContent ?? null;
    expect(screen.getByTestId('account-a').querySelector('.usage-account-badge')?.textContent).toBe('A');
    expect(caption('gpt')).toBe('Codex');
    expect(screen.queryByTestId('account-g2')).toBeNull();
    expect(caption('x1')).toBeNull();
    cleanup();
  });

  it('fullestWindow: highest usedPct, ties 5h > 주간 > Fable', () => {
    const all = ['fiveHour', 'weekly', 'fable'] as const;
    const w = (usedPct: number) => ({ usedPct, resetsAt: null });
    expect(fullestWindow({ status: 'ok', fetchedAt: null, fiveHour: w(10), weekly: w(60), fable: w(30) }, [...all])).toBe('weekly');
    expect(fullestWindow({ status: 'ok', fetchedAt: null, fiveHour: w(50), weekly: w(50), fable: w(50) }, [...all])).toBe('fiveHour');
    expect(fullestWindow({ status: 'ok', fetchedAt: null, fiveHour: null, weekly: w(40), fable: w(40) }, [...all])).toBe('weekly');
    expect(fullestWindow({ status: 'ok', fetchedAt: null, fiveHour: null, weekly: null, fable: null }, [...all])).toBeNull();
  });
});

describe('usage sheet · Claude has no 5-hour limit', () => {
  const iso = (ms: number) => new Date(NOW + ms).toISOString();

  it('a Claude snapshot that still carries fiveHour (spent, with a reset): no 5h row, text or reset anywhere; the seat follows its weekly', () => {
    const u: UsageSnapshot = { ...usage, deckReachable: true, accounts: { a: { status: 'ok', fetchedAt: null, fiveHour: { usedPct: 100, resetsAt: iso(12 * 60_000) }, weekly: { usedPct: 30, resetsAt: iso(3 * 86_400_000) }, fable: null } } };
    sheet(u, 'a');
    expect(screen.queryByTestId('a-fiveHour')).toBeNull();
    const seat = screen.getByTestId('account-a');
    expect(seat.textContent).not.toContain('5h');
    expect(seat.textContent).not.toContain('소진');
    expect(seat.textContent).not.toContain('12분');
    // Titles, labels and test ids too (not outerHTML: SVG path data can hold a "5h").
    expect([seat, ...seat.querySelectorAll('*')].flatMap((e) => ['title', 'aria-label', 'data-testid'].map((k) => e.getAttribute(k) ?? '')).join(' ')).not.toMatch(/5h|fiveHour/);
    expect((seat.querySelector('.usage-seg-bar > i') as HTMLElement).style.width).toBe('70%');
    expect(screen.getByTestId('a-weekly').querySelector('.usage-value')!.textContent).toBe('70%');
  });

  it('the other way round: a full 5h left does not hide a spent weekly', () => {
    sheet({ ...usage, deckReachable: true, accounts: { a: { status: 'ok', fetchedAt: null, fiveHour: { usedPct: 0, resetsAt: iso(3_600_000) }, weekly: { usedPct: 100, resetsAt: iso(12 * 60_000) }, fable: null } } }, 'a');
    expect(screen.queryByTestId('a-fiveHour')).toBeNull();
    expect(screen.getByTestId('a-weekly').textContent).toContain('소진');
    expect((screen.getByTestId('account-a').querySelector('.usage-seg-bar > i') as HTMLElement).style.width).toBe('0%');
  });

  it('fiveHour null with a weekly value is a normal seat: not old, not stale, no status word, and it says when it was observed', () => {
    const fetchedAt = iso(-5 * 60_000);
    sheet({ ...usage, deckReachable: true, usageMode: 'cli', accounts: { a: { status: 'ok', fetchedAt, fiveHour: null, weekly: { usedPct: 30, resetsAt: iso(3 * 86_400_000) }, fable: null } } }, 'a');
    const seat = screen.getByTestId('account-a');
    for (const cls of ['stale', 'old', 'down', 'kept']) expect(seat.className).not.toContain(cls);
    expect(screen.queryByTestId('a-status')).toBeNull();
    expect(screen.queryByTestId('a-refresh')).toBeNull();
    expect(screen.queryByTestId('usage-stale')).toBeNull();
    expect(seat.title).toBe('마지막 턴 기준 · 5분 전');
    expect(screen.getByTestId('a-weekly').className).not.toContain('old');
  });

  it('a GPT seat still shows its 5h window', () => {
    sheet({ ...usage, deckReachable: true, gpt: { status: 'ok', fetchedAt: null, fiveHour: { usedPct: 85, resetsAt: iso(2 * 3_600_000) }, weekly: { usedPct: 20, resetsAt: iso(3 * 86_400_000) }, fable: null } }, null);
    const five = screen.getByTestId('gpt-fiveHour');
    expect(five.querySelector('.usage-label')!.textContent).toBe('5h');
    expect(five.querySelector('.usage-value')!.textContent).toBe('15%');
    expect(five.querySelector('.usage-reset')!.textContent).toBe('2시간 후 리셋');
  });
});

describe('usage sheet · old numbers per window', () => {
  it('an old seat: a row past its reset says 리셋됨 with a refresh icon on an empty bar; the window not reset yet keeps its % (dimmed); one refresh line', () => {
    const iso = (ms: number) => new Date(NOW + ms).toISOString();
    const old: UsageSnapshot = { ...usage, accounts: { a: { status: 'stale', fetchedAt: iso(-3 * 86_400_000), fiveHour: null, weekly: { usedPct: 95, resetsAt: iso(-3_600_000) }, fable: { usedPct: 30, resetsAt: iso(2 * 86_400_000) } } } };
    sheet(old, 'a');
    const weekly = screen.getByTestId('a-weekly');
    expect(weekly.querySelector('.usage-value')!.textContent).toBe('리셋됨');
    expect(weekly.querySelector('.usage-value svg')).not.toBeNull();
    expect(weekly.querySelector('.usage-bar')).toBeNull();
    expect(weekly.title).toBe('주간 · 리셋 시각이 지나 지금 값은 모름. 이 계정으로 한 턴 돌리면 갱신됨');
    const fable = screen.getByTestId('a-fable');
    expect(fable.querySelector('.usage-value')!.textContent).toBe('70%');
    expect(fable.className).toContain('old');
    expect(screen.getByTestId('account-a').className).toContain('old');
    // The status tag keeps its word with a clock; the card says how to refresh it.
    expect(screen.getByTestId('a-status').textContent).toBe('오래됨');
    expect(screen.getByTestId('a-status').querySelector('svg')).not.toBeNull();
    expect(screen.getByTestId('a-refresh').textContent).toBe('3일 전 마지막 턴 기준 값 · 지금은 이보다 적게 남았을 수 있어요 · 이 계정으로 한 턴 돌리면 갱신돼요');
    cleanup();
    // Fresh numbers: the row is as read (the server judges resets on its side), no refresh line.
    sheet({ ...old, deckReachable: true, accounts: { a: { ...old.accounts.a!, status: 'ok' } } }, 'a');
    expect(screen.getByTestId('a-weekly').querySelector('.usage-value')!.textContent).toBe('5%');
    expect(screen.queryByTestId('a-refresh')).toBeNull();
    expect(screen.getByTestId('account-a').className).not.toContain('old');
  });
});

describe('usage seats · cli usage mode (observed times)', () => {
  const cliUsage: UsageSnapshot = {
    generatedAt: 'x',
    deckReachable: false,
    usageMode: 'cli',
    accounts: {
      a: { status: 'stale', fetchedAt: new Date(NOW - 12 * 60_000).toISOString(), fiveHour: null, weekly: { usedPct: 0, resetsAt: new Date(NOW - 60_000).toISOString(), estimated: true }, fable: null },
      b: { status: 'down', fetchedAt: null, fiveHour: null, weekly: null, fable: null },
      c: { status: 'ok', fetchedAt: new Date(NOW - 20_000).toISOString(), fiveHour: null, weekly: { usedPct: 3, resetsAt: null }, fable: null },
    },
  };

  it('agoText / observedText', () => {
    expect(agoText(null, NOW)).toBe('');
    expect(agoText('junk', NOW)).toBe('');
    expect(agoText(new Date(NOW - 30_000).toISOString(), NOW)).toBe('방금');
    expect(agoText(new Date(NOW - 12 * 60_000).toISOString(), NOW)).toBe('12분 전');
    expect(agoText(new Date(NOW - 3 * 3_600_000).toISOString(), NOW)).toBe('3시간 전');
    expect(agoText(new Date(NOW - 50 * 3_600_000).toISOString(), NOW)).toBe('2일 전');
    expect(observedText(cliUsage.accounts.a!, NOW)).toBe('마지막 턴 기준 · 12분 전');
    expect(observedText(cliUsage.accounts.b!, NOW)).toBe('아직 관측 없음');
  });

  it('numbers read by the /usage poll say "N분 전 확인", not a turn', () => {
    const c = { ...cliUsage.accounts.c!, observedBy: 'poll' as const };
    expect(observedText(c, NOW)).toBe('방금 확인');
    expect(observedText({ ...cliUsage.accounts.a!, observedBy: 'poll' }, NOW)).toBe('12분 전 확인');
    const kept = { ...cliUsage.accounts.a!, observedBy: 'poll' as const, trustUntil: new Date(NOW + 3_600_000).toISOString() };
    expect(observedText(kept, NOW)).toBe('추정 · 12분 전 확인');
    sheet({ ...cliUsage, accounts: { ...cliUsage.accounts, a: { ...cliUsage.accounts.a!, observedBy: 'poll' } } }, null);
    expect(screen.getByTestId('a-observed').textContent).toContain('12분 전 확인');
    expect(screen.getByTestId('a-refresh').textContent).toBe('12분 전 확인한 값 · 지금은 이보다 적게 남았을 수 있어요 · MSG 가 자동으로 다시 확인해요');
    expect(screen.getByTestId('a-weekly').title).toContain('예전에 확인한 값');
  });

  it('each Claude seat says when its numbers were observed; no usage-deck stale note', () => {
    sheet(cliUsage, null);
    expect(screen.getByTestId('account-a').title).toBe('마지막 턴 기준 · 12분 전 · 라우팅은 모름으로 봄');
    expect(screen.getByTestId('account-a').className).toContain('stale');
    expect(screen.getByTestId('account-b').title).toBe('아직 관측 없음');
    expect(screen.getByTestId('account-c').title).toBe('마지막 턴 기준 · 방금');
    expect(screen.queryByTestId('usage-stale')).toBeNull();
    expect(screen.getByTestId('a-weekly').title).toContain('추정');
    expect(screen.getByTestId('c-weekly').title).not.toContain('추정');
    expect(screen.getByTestId('a-observed').textContent).toContain('마지막 턴 기준 · 12분 전');
    expect(screen.getByTestId('a-weekly').textContent).toContain('100%');
    expect(screen.getByTestId('b-observed').textContent).toContain('아직 관측 없음');
    expect(screen.getByTestId('account-gpt').title).not.toContain('usage-deck');
  });

  it('MED-1: a stale seat within trustUntil is kept (추정(유지)) and not dimmed; past it, dimmed', () => {
    const a = { ...cliUsage.accounts.a!, weekly: { usedPct: 30, resetsAt: new Date(NOW + 3_600_000).toISOString() }, trustUntil: new Date(NOW + 3_600_000).toISOString() };
    const kept: UsageSnapshot = { ...cliUsage, accounts: { ...cliUsage.accounts, a } };
    expect(observedText(a, NOW)).toBe('추정 · 마지막 턴 12분 전');
    expect(observedText(a, NOW + 2 * 3_600_000)).toBe('마지막 턴 기준 · 2시간 전');
    const { unmount } = sheet(kept, null);
    expect(screen.getByTestId('account-a').title).toBe('추정 · 마지막 턴 12분 전');
    expect(screen.getByTestId('account-a').className).toContain('kept');
    expect(screen.getByTestId('account-a').className).not.toContain('stale');
    expect(screen.getByTestId('a-status').textContent).toBe('추정(유지)');
    unmount();
    sheet(kept, null, { now: NOW + 2 * 3_600_000 });
    expect(screen.getByTestId('account-a').className).toContain('stale');
    expect(screen.getByTestId('account-a').title).toContain('라우팅은 모름으로 봄');
  });

  it('MED-3: in cli mode an unknown Fable row says "CLI 미제공"; a known one shows its value', () => {
    sheet({ ...cliUsage, accounts: { ...cliUsage.accounts, c: { ...cliUsage.accounts.c!, fable: { usedPct: 100, resetsAt: null } } } }, null);
    expect(screen.getByTestId('a-fable').textContent).toContain('Fable');
    expect(screen.getByTestId('a-fable').textContent).toContain('CLI 미제공');
    expect(screen.getByTestId('a-fable').title).toBe('Fable · CLI 미제공');
    expect(screen.getByTestId('c-fable').textContent).toContain('소진');
  });

  it('LOW-5: an estimated row carries the estimated class (striped bar, dashed number)', () => {
    sheet(cliUsage, null);
    expect(screen.getByTestId('a-weekly').className).toContain('estimated');
    expect(screen.getByTestId('c-weekly').className).not.toContain('estimated');
    const css = readFileSync(path.join(process.cwd(), 'src/ui/styles.css'), 'utf8');
    expect(css).toMatch(/\.usage-row\.estimated \.usage-bar > i \{ background: repeating-linear-gradient/);
    expect(css).toMatch(/\.usage-row\.estimated \.usage-value \{ text-decoration: underline dashed/);
  });

  it('usage-deck mode shows no observed label', () => {
    sheet(usage, null);
    expect(screen.getByTestId('account-a').title).toBe('');
    expect(document.body.textContent).not.toContain('CLI 미제공');
    expect(screen.queryByTestId('a-observed')).toBeNull();
  });
});

describe('usage seats · Grok (cooldown expiry, midnight, subscription)', () => {
  const today = localDay(new Date(NOW));
  const yesterday = localDay(new Date(NOW - 86_400_000));
  const grokUsage = (g: Partial<GrokUsage>): UsageSnapshot => ({
    ...usage,
    grokSeats: { x1: { status: 'ok', lastTurnAt: new Date(NOW - 10 * 60_000).toISOString(), lastError: null, cooldownUntil: null, today: { inputTokens: 1200, outputTokens: 34, turns: 3, day: today }, ...g } },
  });
  const bin = { grok: { bin: true } as GrokStatus };

  it('no Grok seat without grok.bin; with it, the status sentence and today\'s deck tally', () => {
    const { unmount } = sheet(grokUsage({}), null);
    expect(screen.queryByTestId('account-x1')).toBeNull();
    unmount();
    sheet(grokUsage({}), null, bin);
    expect(screen.getByTestId('x1-main').textContent).toBe('사용 가능 · 마지막 턴 10분 전');
    expect(screen.getByTestId('x1-today').textContent).toBe('MSG 오늘3턴 · 입력 1,200 · 출력 34');
    expect(screen.getByTestId('account-x1').querySelector('svg.usage-mark.grok')).not.toBeNull();
  });

  it('a live cooldown says "한도 — HH:MM 이후"', () => {
    const until = new Date(NOW + 30 * 60_000).toISOString();
    sheet(grokUsage({ status: 'cooldown', cooldownUntil: until }), null, bin);
    expect(screen.getByTestId('x1-main').textContent).toBe(`한도 — ${resetStamp(until)} 이후`);
    expect(screen.getByTestId('account-x1').className).toContain('cooldown');
    expect(screen.getByTestId('x1-status').textContent).toBe('쿨다운');
  });

  it('a cooldown whose time has passed is no longer shown, even while the snapshot still says cooldown', () => {
    sheet(grokUsage({ status: 'cooldown', cooldownUntil: new Date(NOW - 60_000).toISOString() }), null, bin);
    expect(screen.getByTestId('x1-main').textContent).toBe('사용 가능 · 마지막 턴 10분 전');
    expect(screen.getByTestId('account-x1').className).not.toContain('cooldown');
  });

  it('after local midnight, yesterday\'s tally reads 0 until the next turn', () => {
    sheet(grokUsage({ today: { inputTokens: 1200, outputTokens: 34, turns: 3, day: yesterday } }), null, bin);
    expect(screen.getByTestId('x1-today').textContent).toBe('MSG 오늘0턴 · 입력 0 · 출력 0');
  });

  const billing = (usedPct: number, endMs = NOW + 6 * 86_400_000 + 2 * 3_600_000) => ({
    usedPct, windowStart: new Date(endMs - 7 * 86_400_000).toISOString(), windowEnd: new Date(endMs).toISOString(),
    tier: 'SuperGrok Heavy', fetchedAt: new Date(NOW - 5 * 60_000).toISOString(), periodType: 'USAGE_PERIOD_TYPE_WEEKLY',
  });

  it('with the subscription usage: one 주간 row with the %, tier, today and the observed stamp', () => {
    sheet(grokUsage({ billing: billing(1) }), null, bin);
    expect(screen.getByTestId('x1-week').textContent).toContain('주간');
    expect(screen.getByTestId('x1-week').textContent).toContain('99%');
    expect(screen.getByTestId('account-x1').querySelector('.usage-seg-bar > i')!.getAttribute('style')).toContain('width: 99%');
    expect(screen.getByTestId('x1-tier').textContent).toBe('구독SuperGrok Heavy');
    expect(screen.getByTestId('x1-today').textContent).toBe('MSG 오늘3턴 · 입력 1,200 · 출력 34');
    expect(screen.getByTestId('x1-observed').textContent).toContain('확인');
    expect(screen.queryByTestId('x1-main')).toBeNull();
  });

  it('X2: a card like X1 once the server reports it; no login → 로그인 필요 with a 로그인 button, not an error', () => {
    const x1 = grokUsage({}).grokSeats!.x1!;
    const { unmount } = sheet(grokUsage({}), null, bin);
    expect(screen.queryByTestId('account-x2')).toBeNull();
    unmount();
    const withX2 = (x2: Partial<GrokUsage>): UsageSnapshot => ({ ...usage, grokSeats: { x1, x2: { ...x1, ...x2 } } });
    const r = sheet(withX2({ billing: billing(30) }), null, bin);
    expect(screen.getByTestId('x2-week').textContent).toContain('70%');
    expect(screen.getByTestId('account-x2').querySelector('svg.usage-mark.grok')).not.toBeNull();
    r.unmount();
    const asked: string[] = [];
    render(<UsageSheet usage={withX2({ status: 'unknown', lastTurnAt: null, loggedIn: false })} current={null} onClose={() => {}} now={NOW} grok={{ bin: true } as GrokStatus} onReauth={(s) => asked.push(s)} />);
    const card = screen.getByTestId('account-x2');
    expect(card.className).not.toContain('down');
    expect(card.textContent).toContain('로그인');
    expect(screen.queryByTestId('x2-status')).toBeNull();
    fireEvent.click(within(card).getByRole('button', { name: '로그인' }));
    expect(asked).toEqual(['x2']);
    // x1 next to it is unaffected.
    expect(screen.getByTestId('x1-main').textContent).toBe('사용 가능 · 마지막 턴 10분 전');
  });

  it('a live cooldown wins over the bar: the reason line is shown with the row', () => {
    const until = new Date(NOW + 30 * 60_000).toISOString();
    sheet(grokUsage({ status: 'cooldown', cooldownUntil: until, billing: billing(40) }), null, bin);
    expect(screen.getByTestId('x1-main').textContent).toBe(`한도 — ${resetStamp(until)} 이후`);
    expect(screen.getByTestId('account-x1').className).toContain('cooldown');
  });

  it('a period that ended since the reading: 한도 정보 없음, no bar and no assumed 100 % (2026-12-02: billing from 11/15)', () => {
    const end = NOW - 17 * 86_400_000;
    sheet(grokUsage({ billing: billing(43, end) }), null, bin);
    expect(screen.queryByTestId('x1-week')).toBeNull();
    expect(screen.getByTestId('x1-main').textContent).toBe(`한도 정보 없음 — 지난 기간(${resetStamp(new Date(end).toISOString())} 종료) 값만 있음`);
    expect(screen.getByTestId('account-x1').querySelector('.usage-bar')).toBeNull();
    expect((screen.getByTestId('account-x1').querySelector('.usage-seg-bar > i') as HTMLElement).style.width).toBe('0%');
    expect(screen.getByTestId('account-x1').textContent).not.toContain('100%');
    // The seat still takes turns, and the reading's time is still said.
    expect(screen.getByTestId('account-x1').className).not.toContain('down');
    expect(screen.getByTestId('x1-observed').textContent).toContain('확인');
  });

  it('a real 0 % in the current period still reads 100 % left with its real reset', () => {
    sheet(grokUsage({ billing: billing(0) }), null, bin);
    expect(screen.getByTestId('x1-week').textContent).toContain('100%');
    expect(screen.getByTestId('x1-week').className).not.toContain('estimated');
    expect(screen.queryByTestId('x1-main')).toBeNull();
  });

  it('without the subscription usage and no turn yet: "아직 사용 없음", no bar', () => {
    sheet(grokUsage({ status: 'unknown', lastTurnAt: null, today: { inputTokens: 0, outputTokens: 0, turns: 0, day: today } }), null, bin);
    expect(screen.getByTestId('x1-main').textContent).toBe('아직 사용 없음');
    expect(screen.getByTestId('account-x1').querySelector('.usage-bar')).toBeNull();
  });

  it('logged out (status down) says 로그인 필요, including over an older subscription reading', () => {
    const { unmount } = sheet(grokUsage({ status: 'down', lastTurnAt: null, lastError: 'auth', today: { inputTokens: 0, outputTokens: 0, turns: 0, day: today } }), null, bin);
    expect(screen.getByTestId('account-x1').querySelector('.usage-seg-num')?.textContent).toBe('로그인 필요');
    expect(screen.getByTestId('account-x1').textContent?.match(/로그인 필요/g)).toHaveLength(1);
    expect(screen.queryByText('아직 사용 없음')).toBeNull();
    unmount();
    sheet(grokUsage({ status: 'down', lastError: 'auth', billing: billing(40) }), null, bin);
    expect(screen.getByTestId('account-x1').querySelector('.usage-seg-num')?.textContent).toBe('로그인 필요');
    expect(screen.getByTestId('account-x1').textContent?.match(/로그인 필요/g)).toHaveLength(1);
  });
});

describe('styles.css', () => {
  it('every @media block in styles.css is closed (an unclosed one swallowed the rules after it)', () => {
    const css = readFileSync(path.join(process.cwd(), 'src/ui/styles.css'), 'utf8');
    let depth = 0;
    for (const ch of css.replace(/\/\*[\s\S]*?\*\//g, '')) { if (ch === '{') depth++; if (ch === '}') depth--; expect(depth).toBeGreaterThanOrEqual(0); }
    expect(depth).toBe(0);
  });
});

describe('chipCountdown', () => {
  const at = (ms: number) => new Date(NOW + ms).toISOString();
  it('m / h / d, nothing when past or unknown', () => {
    expect(chipCountdown(at(40 * 60_000), NOW)).toBe('40m');
    expect(chipCountdown(at(2 * 3_600_000 + 60_000), NOW)).toBe('2h');
    expect(chipCountdown(at(47 * 3_600_000), NOW)).toBe('47h');
    expect(chipCountdown(at(3 * 86_400_000), NOW)).toBe('3d');
    expect(chipCountdown(at(-1), NOW)).toBe('');
    expect(chipCountdown(null, NOW)).toBe('');
    expect(chipCountdown('junk', NOW)).toBe('');
  });
});

describe('levelClass follows the number on screen', () => {
  const w = (usedPct: number) => ({ usedPct, resetsAt: null });
  it('colours by shownPct (what is left, floored): "5%" is red, "20%" amber, "21%" green', () => {
    expect([shownPct(w(94.5)), levelClass(w(94.5))]).toEqual([5, 'danger']);
    expect([shownPct(w(79.5)), levelClass(w(79.5))]).toEqual([20, 'warn']);
    expect([shownPct(w(94.9)), levelClass(w(94.9))]).toEqual([5, 'danger']);
    expect([shownPct(w(94.0)), levelClass(w(94.0))]).toEqual([6, 'warn']);
    expect([shownPct(w(79.0)), levelClass(w(79.0))]).toEqual([21, 'ok']);
    expect([shownPct(w(99.6)), levelClass(w(99.6))]).toEqual([1, 'danger']);
    expect(levelClass(null)).toBe('none');
  });
});

describe('grokBotLine', () => {
  const b = (percentUsed: number) => ({ percentUsed, nextResetMs: null, planLabel: 'SuperGrok', readAtMs: 0 });
  it('a sliver left reads 1% (not 0% — that would be 소진), whole % floored like the rest', () => {
    expect(grokBotLine(b(99.6), 0)).toBe('SuperGrok 1% 남음');
    expect(grokBotLine(b(100), 0)).toBe('SuperGrok 0% 남음');
    expect(grokBotLine(b(20.4), 0)).toBe('SuperGrok 79% 남음');
  });
});
