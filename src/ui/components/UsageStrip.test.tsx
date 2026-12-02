// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { UsageStrip, barRoom, limitRows, outSummary, pickStage, stripSegs, STRIP_SLACK, type StripSeg } from './UsageStrip';
import type { Seat } from '../../shared/accounts';
import type { GrokStatus } from '../../shared/protocol';
import type { AccountUsage, UsageSnapshot } from '../../shared/usage-types';
import { buildSeats, resetStamp, type RouteNext } from './usageSeats';

const NOW = Date.parse('2026-09-30T12:30:00Z');
const at = (ms: number) => new Date(NOW + ms).toISOString();
const acct = (fiveHour: number | null, weekly: number | null, extra: Partial<AccountUsage> = {}): AccountUsage => ({
  status: 'ok', fetchedAt: null,
  fiveHour: fiveHour === null ? null : { usedPct: fiveHour, resetsAt: at(2 * 3_600_000 + 60_000) },
  weekly: weekly === null ? null : { usedPct: weekly, resetsAt: at(3 * 86_400_000) },
  fable: null, ...extra,
});
const today = { inputTokens: 0, outputTokens: 0, turns: 0, day: '' };
const snap = (over: Partial<UsageSnapshot> = {}): UsageSnapshot => ({
  generatedAt: 'x', deckReachable: true,
  accounts: { a: acct(null, 42), b: acct(null, 18), c: acct(null, 100, { weekly: { usedPct: 100, resetsAt: at(12 * 60_000) } }) },
  gpt: acct(85, 20),
  ...over,
});

const strip = (u: UsageSnapshot | null, current: Seat | null, opts: { next?: RouteNext | null; grok?: GrokStatus | null; phone?: boolean; rowSlot?: HTMLElement | null; open?: boolean; onToggle?: () => void } = {}) =>
  render(<UsageStrip usage={u} current={current} next={opts.next ?? null} grok={opts.grok ?? null} phone={opts.phone ?? false} rowSlot={opts.rowSlot ?? null} open={opts.open ?? false} now={NOW} onToggle={opts.onToggle ?? (() => {})} />);
const el = () => screen.getByTestId('usage-strip');
const seg = (s: string) => screen.getByTestId(`seg-${s}`);
const summary = () => screen.getByTestId('usage-summary');
const reveal = () => { fireEvent.click(el()); };
const say = () => screen.getByTestId('usage-pop-say').textContent;
const tray = () => screen.getByTestId('usage-pop-out');
const notes = (s: string) => [...screen.getByTestId(`pop-${s}`).querySelectorAll('.usage-pop-note')].map((n) => n.textContent);
const reset = (s: string) => seg(s).querySelector('.usage-pop-reset')?.textContent ?? null;
const outWords = () => [...screen.getByTestId('usage-out').querySelectorAll('.usage-out-word')].map((p) => [p.getAttribute('data-testid'), p.textContent]);

afterEach(cleanup);

describe('pickStage', () => {
  const need = { full: 600, mid: 400, min: 300 };
  it('the widest stage that fits; past min the line under the bar', () => {
    expect(pickStage('full', 700, need)).toBe('full');
    expect(pickStage('full', 599, need)).toBe('mid');
    expect(pickStage('full', 350, need)).toBe('min');
    expect(pickStage('full', 299, need)).toBe('row');
  });
  it('going back up needs the slack on top; staying or going down does not', () => {
    expect(pickStage('mid', 600, need)).toBe('mid');
    expect(pickStage('mid', 600 + STRIP_SLACK - 1, need)).toBe('mid');
    expect(pickStage('mid', 600 + STRIP_SLACK, need)).toBe('full');
    expect(pickStage('mid', 400, need)).toBe('mid');
    expect(pickStage('row', 300, need)).toBe('row');
    expect(pickStage('row', 300 + STRIP_SLACK, need)).toBe('min');
    expect(pickStage('min', 300, need)).toBe('min');
    expect(pickStage('row', 1000, need)).toBe('full');
  });
});

describe('UsageStrip', () => {
  it('refreshes live usage on open and focus, and removes focus listeners when closed', () => {
    const refresh = vi.fn();
    render(<UsageStrip usage={snap()} current="a" now={NOW} onToggle={() => {}} onRefresh={refresh} />);
    expect(refresh).not.toHaveBeenCalled();
    reveal();
    expect(refresh).toHaveBeenCalledTimes(1);
    fireEvent.focus(window);
    expect(refresh).toHaveBeenCalledTimes(2);
    reveal();
    fireEvent.focus(window);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('uses local brand SVGs, one bar per account, account badges, and an explicit shared Hermes quota', () => {
    strip(snap(), 'a');
    reveal();
    const account = screen.getByTestId('pop-a');
    expect(account.querySelector('svg.claude-mark')).not.toBeNull();
    expect(account.querySelector('.usage-account-badge')?.textContent).toBe('A');
    expect(account.querySelectorAll('.usage-seg-bar, .usage-bar')).toHaveLength(1);
    // The shared quota and the exact KST reset moved into the row's title; the row itself stays one line.
    expect(screen.getByTestId('pop-gpt').title).toContain('Hermes와 한도 공유');
    expect(screen.getByTestId('pop-gpt').textContent).not.toContain('Hermes');
    expect(screen.getByTestId('pop-a').title).not.toContain('Hermes');
    expect(screen.getByTestId('pop-c').title).toContain(`${resetStamp(at(12 * 60_000))} 리셋`);
    expect(screen.getByTestId('pop-c').title).toContain('KST');
  });

  it('the header names the best seat (most left) with a red pill for the spent one; opening it lists every seat at full: label · bar · REMAINING % · reset', () => {
    strip(snap(), 'a');
    // B has the most left (82 %), so the chip names B and draws one bar; C (spent) is a red pill beside it. No seat row yet.
    expect(el().querySelector('.usage-seg')).toBeNull();
    expect(summary().textContent).toBe('B82%');
    expect(el().querySelectorAll('.usage-seg-bar')).toHaveLength(1);
    expect((el().querySelector('.usage-seg-bar > i') as HTMLElement).style.width).toBe('82%');
    expect(el().querySelector('.usage-strip-head')).toBeNull(); // R2: one mini bar, no 남음 word
    expect(el().className).toContain('ok');
    expect(el().className).toContain('has-out');
    // The seats that cannot run are counted in the popover's words, not as one pill per seat.
    expect(outWords()).toEqual([['out-check', '계정 1개 확인 필요']]);
    expect(screen.queryByTestId('out-c')).toBeNull();
    expect(el().title).toMatch(/^계정별 남은 사용량 — 숫자와 막대는 남은 양/);
    expect(el().getAttribute('aria-haspopup')).toBe('true');
    expect(el().getAttribute('aria-expanded')).toBe('false');
    expect(el().hasAttribute('data-sheet-return')).toBe(true);
    expect(screen.queryByTestId('usage-strip-pop')).toBeNull();
    reveal();
    expect(say()).toBe('4곳 중 3곳을 쓸 수 있어요');
    // Usable seats first, each once; the spent one sits in the 못 쓰는 곳 tray.
    const segs = screen.getByTestId('usage-strip-pop').querySelectorAll('.usage-seg');
    expect([...segs].map((s) => s.getAttribute('data-testid'))).toEqual(['seg-a', 'seg-b', 'seg-gpt', 'seg-c']);
    expect(tray().querySelector('.usage-pop-out-head')!.textContent).toBe('못 쓰는 곳 1');
    expect(tray().contains(seg('c'))).toBe(true);
    expect(tray().contains(seg('a'))).toBe(false);
    // 42 % used reads 58 % left; the bar is as full as what is left (a battery); then the short reset countdown.
    expect(seg('a').textContent).toBe('ClaudeA58%3일');
    expect(reset('a')).toBe('3일');
    expect((seg('a').querySelector('.usage-seg-bar > i') as HTMLElement).style.width).toBe('58%');
    expect(seg('c').className).toContain('spent');
    expect(seg('c').textContent).toBe('ClaudeC소진12분');
    expect(screen.getByTestId('pop-c').className).toContain('lim-spent');
    // Spent: an empty battery (the track turns red in CSS), not a full bar.
    expect((seg('c').querySelector('.usage-seg-bar > i') as HTMLElement).style.width).toBe('0%');
    expect(seg('gpt').className).toContain('warn');
    expect(seg('gpt').textContent).toBe('GPTCodex15%2시간');
    expect(el().getAttribute('aria-expanded')).toBe('true');
    // The pill stays one seat; the list is the popover.
    expect(el().querySelector('.usage-seg')).toBeNull();
    expect(summary().textContent).toBe('B82%');
  });

  it('the popover says each seat once (its tightest window, REMAINING % and the short reset); other windows only as a note when they block or nearly block', () => {
    strip(snap({ accounts: { a: acct(null, 42, { fable: { usedPct: 5, resetsAt: at(5 * 86_400_000) } }), c: acct(null, 100, { weekly: { usedPct: 100, resetsAt: at(12 * 60_000) } }) } }), 'a');
    reveal();
    // No per-window rows any more (주간 / Fable / 5h live in the sheet, behind 자세히).
    expect(screen.getByTestId('usage-strip-pop').querySelector('.usage-pop-rows, .usage-row')).toBeNull();
    expect(screen.queryByTestId('pop-a-weekly')).toBeNull();
    expect(screen.queryByTestId('pop-gpt-fiveHour')).toBeNull();
    expect(screen.getByTestId('usage-strip-pop').querySelector('.usage-pop-cols')!.textContent).toBe('남음리셋까지');
    expect(screen.getByRole('button', { name: '주간·Fable·5h 자세히' })).toBeTruthy();
    // A: the weekly 58 %, 3 days; a healthy Fable (95 %) says nothing.
    expect(seg('a').querySelector('.usage-seg-num')!.textContent).toBe('58%');
    expect(reset('a')).toBe('3일');
    expect(notes('a')).toEqual([]);
    expect(screen.getByTestId('pop-a').querySelectorAll('.usage-seg-bar')).toHaveLength(1);
    // GPT: the tighter 5h (15 %) is the value, with its own reset; the weekly (80 %) says nothing.
    expect(seg('gpt').querySelector('.usage-seg-num')!.textContent).toBe('15%');
    expect(reset('gpt')).toBe('2시간');
    expect(notes('gpt')).toEqual([]);
    expect(screen.getByTestId('pop-gpt').title).toContain(`${resetStamp(at(2 * 3_600_000 + 60_000))} 리셋`);
    // Spent: 소진 and the countdown (CSS adds " 후").
    expect(seg('c').querySelector('.usage-seg-num')!.textContent).toBe('소진');
    expect(reset('c')).toBe('12분');
    // The seat with the session is lifted as a block too.
    expect(screen.getByTestId('pop-a').className).toContain('current');
    expect(screen.getByTestId('pop-gpt').className).not.toContain('current');
    cleanup();
    // Another window that blocks or nearly blocks gets one line, with its own reset when that differs.
    strip(snap({
      accounts: { a: acct(null, 42, { fable: { usedPct: 100, resetsAt: at(5 * 86_400_000) } }), b: acct(null, 30, { fable: { usedPct: 88, resetsAt: at(3 * 86_400_000) } }) },
      gpt: acct(85, 90),
    }), 'a');
    reveal();
    // Fable spent never makes the seat spent (it is never the main window): A still runs, with a note.
    expect(seg('a').querySelector('.usage-seg-num')!.textContent).toBe('58%');
    expect(notes('a')).toEqual(['Fable 소진 · 5일 후 리셋']);
    expect(screen.getByTestId('pop-a').querySelector('.usage-pop-note')!.className).toContain('warn');
    // Same reset as the main window: no repeated time.
    expect(notes('b')).toEqual(['Fable 12% 남음']);
    // GPT: weekly 10 % is now the tighter one; the 5h at 15 % is the note, with its own reset.
    expect(seg('gpt').querySelector('.usage-seg-num')!.textContent).toBe('10%');
    expect(reset('gpt')).toBe('3일');
    expect(notes('gpt')).toEqual(['5h 15% 남음 · 2시간 후 리셋']);
    // C (no numbers in this snapshot) is not blocked: it still counts as a place to go, its value unknown.
    expect(seg('c').querySelector('.usage-seg-num')!.textContent).toBe('모름');
    expect(say()).toBe('4곳 모두 쓸 수 있어요 · 1곳은 남은 양 모름');
    expect(screen.queryByTestId('usage-pop-out')).toBeNull();
  });

  it('with nothing spent, the pill is the highest remaining % and says 남음, no red pills; six seats still open as six full rows', () => {
    const healthy = snap({ accounts: { a: acct(null, 42), b: acct(null, 18), c: acct(null, 10) }, gpt: acct(20, 5) });
    strip(healthy, 'a');
    expect(summary().textContent).toBe('C90%');
    expect(el().querySelector('.usage-strip-head')).toBeNull(); // R2: one mini bar, no 남음 word
    expect((el().querySelector('.usage-seg-bar > i') as HTMLElement).style.width).toBe('90%');
    expect(el().className).toContain('ok');
    expect(el().className).not.toContain('has-out');
    expect(screen.queryByTestId('usage-out')).toBeNull();
    cleanup();
    const grok = { bin: true } as GrokStatus;
    const gemini = { status: 'ok' as const, fetchedAt: null, loggedIn: true, buckets: [{ name: 'Gemini · 5h', usedPct: 40, resetsAt: at(3_600_000) }] };
    strip(snap({ gemini }), 'a', { grok });
    expect(el().querySelector('.usage-seg')).toBeNull();
    reveal();
    // Six seats, six rows: the five that can run, then C (spent) in the tray.
    expect([...screen.getByTestId('usage-strip-pop').querySelectorAll('.usage-seg')].map((s) => s.getAttribute('data-testid'))).toEqual(['seg-a', 'seg-b', 'seg-gpt', 'seg-g1', 'seg-x1', 'seg-c']);
    expect(say()).toBe('6곳 중 5곳을 쓸 수 있어요 · 1곳은 남은 양 모름');
    expect(seg('a').textContent).toBe('ClaudeA58%3일');
    expect(seg('g1').textContent).toBe('Gemini60%1시간');
    expect((seg('g1').querySelector('.usage-seg-bar > i') as HTMLElement).style.width).toBe('60%');
    expect(seg('x1').querySelector('.usage-seg-bar')).not.toBeNull();
    expect(seg('c').textContent).toBe('ClaudeC소진12분');
    expect(tray().contains(seg('c'))).toBe(true);
  });

  it('the session seat is lifted (data-current); → marks another seat the next turn goes to; the label reads every seat', () => {
    strip(snap(), 'a', { next: { account: 'b', reason: '주간 여유 많음' } });
    expect(el().getAttribute('aria-label')).toBe('계정별 남은 사용량: 지금 A 58퍼센트 남음, 3일 뒤 초기화; B 82퍼센트 남음, 3일 뒤 초기화; C 소진, 12분 뒤 초기화; GPT 15퍼센트 남음, 2시간 뒤 초기화; 다음 턴 B');
    expect(el().title).toContain('주간 여유 많음');
    expect(screen.queryByTestId('next-b')).toBeNull();
    reveal();
    expect(seg('a').hasAttribute('data-current')).toBe(true);
    expect(seg('b').hasAttribute('data-current')).toBe(false);
    expect(screen.getByTestId('next-b').textContent).toBe('→');
    cleanup();
    // The same seat: no arrow.
    strip(snap(), 'a', { next: { account: 'a', reason: 'r' } });
    expect(el().getAttribute('aria-label')).not.toContain('다음 턴');
    reveal();
    expect(screen.queryByTestId(/^next-/)).toBeNull();
    cleanup();
    // No session seat yet: only the arrow, and only once the list is open.
    strip(snap(), null, { next: { account: 'c', reason: 'r', asOpus: true } });
    expect(el().getAttribute('aria-label')).toContain('다음 턴 C(Opus)');
    expect(screen.queryByTestId('next-c')).toBeNull();
    reveal();
    expect(document.querySelector('[data-current]')).toBeNull();
    expect(screen.getByTestId('next-c')).toBeTruthy();
    expect(el().getAttribute('aria-label')).toContain('다음 턴 C(Opus)');
  });

  it('쿨다운 (only what is known), Grok without numbers (가능 / ?), stale (오래됨, a spent seat too) and estimated', () => {
    const grok = { bin: true } as GrokStatus;
    strip(snap({ grokSeats: { x1: { status: 'cooldown', lastTurnAt: null, lastError: null, cooldownUntil: at(30 * 60_000), today } } }), 'a', { grok });
    expect(el().getAttribute('aria-label')).toContain('Grok 쿨다운 30분 뒤 해제');
    // A cooldown blocks the seat: a red pill beside the chip (C, spent, too).
    // A cooldown blocks the seat: counted beside the chip (C, spent, too), spent before cooldown.
    expect(outWords()).toEqual([['out-check', '계정 2개 확인 필요']]); // R2: one orange word; the split is the popover's
    reveal();
    expect(seg('x1').className).toContain('cooldown');
    expect(seg('x1').textContent).toBe('Grok쿨다운30분');
    expect(screen.getByTestId('pop-x1').className).toContain('lim-cooldown');
    expect(screen.getByTestId('pop-x1').title).toContain(`${resetStamp(at(30 * 60_000))} 이후 다시 쓸 수 있음`);
    // The tray: spent, then cooldown.
    expect([...tray().querySelectorAll('.usage-seg')].map((x) => x.getAttribute('data-testid'))).toEqual(['seg-c', 'seg-x1']);
    expect(tray().querySelector('.usage-pop-out-head')!.textContent).toBe('못 쓰는 곳 2');
    // No used % is known in a cooldown: an empty track, not a full bar; its end is said when known.
    expect((seg('x1').querySelector('.usage-seg-bar > i') as HTMLElement).style.width).toBe('0%');
    cleanup();
    strip(snap({ grokSeats: { x1: { status: 'ok', lastTurnAt: at(-60_000), lastError: null, cooldownUntil: null, today } } }), 'a', { grok });
    expect(el().getAttribute('aria-label')).toContain('Grok 사용 가능, 한도 정보 없음');
    reveal();
    // No subscription numbers: 미확인, counted with the seats whose amount is not known.
    expect(seg('x1').querySelector('.usage-seg-num')!.textContent).toBe('미확인');
    expect(screen.getByTestId('usage-pop-say').textContent).toContain('곳은 남은 양 모름');
    cleanup();
    // Billing whose weekly period ended weeks ago (live 2026-12-02): 미확인 with no reset, never a dotted 100 %.
    const old = { usedPct: 43, windowStart: at(-24 * 86_400_000), windowEnd: at(-17 * 86_400_000), tier: 'SuperGrok Heavy', fetchedAt: at(-21 * 86_400_000), periodType: 'WEEKLY' };
    strip(snap({ grokSeats: { x1: { status: 'ok', lastTurnAt: at(-60_000), lastError: null, cooldownUntil: null, today, billing: old } } }), 'a', { grok });
    expect(el().getAttribute('aria-label')).toContain('Grok 사용 가능, 한도 정보 없음');
    reveal();
    expect(seg('x1').querySelector('.usage-seg-num')!.textContent).toBe('미확인');
    expect(screen.getByTestId('pop-x1').textContent).not.toContain('100%');
    expect(screen.getByTestId('pop-x1').querySelector('.usage-pop-reset')!.textContent).toBe('');
    expect(screen.getByTestId('pop-x1').className).toContain('lim-use');
    cleanup();
    strip(snap(), 'a', { grok });
    expect(el().getAttribute('aria-label')).toContain('Grok 알 수 없음');
    reveal();
    // An unknown value is said as a word in the popover (the aria label keeps 알 수 없음).
    expect(seg('x1').querySelector('.usage-seg-num')!.textContent).toBe('모름');
    cleanup();
    const onReauth = vi.fn();
    render(<UsageStrip usage={snap({ grokSeats: { x1: { status: 'down', lastTurnAt: null, lastError: 'auth', cooldownUntil: null, today } } })} current="a" grok={grok} reauth={['x1']} onReauth={onReauth} now={NOW} onToggle={() => {}} />);
    expect(el().getAttribute('aria-label')).toContain('Grok 로그인 필요');
    expect(outWords()).toEqual([['out-check', '계정 2개 확인 필요']]);
    reveal();
    expect(seg('x1').querySelector('.usage-seg-num')!.textContent).toBe('로그인 필요');
    expect(tray().contains(seg('x1'))).toBe(true);
    expect(seg('x1').querySelector('.usage-seg-bar')).toBeNull();
    const login = screen.getByTestId('reauth-x1');
    expect(login.textContent).toBe('로그인');
    fireEvent.click(login.querySelector('button')!);
    expect(onReauth).toHaveBeenCalledWith('x1');
    cleanup();
    strip(snap({ accounts: { a: acct(null, 97, { status: 'stale' }), b: acct(null, 30, { status: 'stale' }) } }), 'a');
    // 70 % left is the most, so the chip names B before the list opens (old numbers: marked stale); A at 3 % is red but not blocked, so no pill.
    expect(summary().textContent).toBe('B70%');
    expect(el().className).toContain('stale');
    expect(screen.queryByTestId('usage-out')).toBeNull();
    reveal();
    // Old numbers, read time unknown: "오래됨" as before (red still red: 97 % used = 3 % left).
    expect(seg('a').className).toBe('usage-seg danger stale');
    expect(seg('a').textContent).toBe('ClaudeA3%3일');
    expect(notes('a')).toEqual(['오래된 값']);
    expect(screen.getByTestId('pop-a').querySelector('.usage-pop-note')!.className).toContain('muted');
    expect(seg('b').className).toBe('usage-seg stale');
    expect(screen.getByTestId('pop-a').querySelector('.usage-pop-note svg')).not.toBeNull();
    expect(el().getAttribute('aria-label')).toContain('A 3퍼센트 남음, 3일 뒤 초기화, 마지막 턴 기준의 오래된 값, 지금은 이보다 적게 남았을 수 있음');
    expect(el().getAttribute('aria-label')).toContain('B 70퍼센트 남음, 3일 뒤 초기화, 마지막 턴 기준의 오래된 값');
    cleanup();
    strip(snap({ accounts: { a: acct(null, 42), c: acct(null, 100, { status: 'stale', weekly: { usedPct: 100, resetsAt: at(12 * 60_000) } }) } }), 'a');
    reveal();
    expect(seg('c').className).toBe('usage-seg spent stale');
    expect(el().getAttribute('aria-label')).toContain('C 소진, 12분 뒤 초기화, 마지막 턴 기준의 오래된 값');
    cleanup();
    strip(snap({ accounts: { a: acct(null, 30, { weekly: { usedPct: 30, resetsAt: at(3 * 86_400_000), estimated: true } }) } }), 'a');
    reveal();
    expect(seg('a').className).toContain('estimated');
    expect(el().getAttribute('aria-label')).toContain('A 70퍼센트 남음, 3일 뒤 초기화, 추정');
  });

  it('colours stay by what is used: ≤20% left amber, ≤5% left red (levelClass), shown as what is left', () => {
    strip(snap({ accounts: { a: acct(null, 79), b: acct(null, 80), c: acct(null, 94) }, gpt: acct(95, 0) }), 'a');
    expect(summary().textContent).toBe('A21%');
    expect(el().querySelector('.usage-strip-head')).toBeNull(); // R2: one mini bar, no 남음 word
    expect(el().className).toContain('ok');
    expect(el().querySelector('.usage-seg')).toBeNull();
    reveal();
    expect(seg('a').className).toBe('usage-seg ok');
    expect(seg('a').querySelector('.usage-seg-num')!.textContent).toBe('21%');
    expect(seg('b').className).toBe('usage-seg warn');
    expect(seg('b').querySelector('.usage-seg-num')!.textContent).toBe('20%');
    expect(seg('c').className).toBe('usage-seg warn');
    expect(seg('c').querySelector('.usage-seg-num')!.textContent).toBe('6%');
    expect(seg('gpt').className).toBe('usage-seg danger');
    expect(seg('gpt').querySelector('.usage-seg-num')!.textContent).toBe('5%');
    expect((seg('gpt').querySelector('.usage-seg-bar > i') as HTMLElement).style.width).toBe('5%');
  });

  it('old numbers: dimmed, the old % with a clock and when it was read; past the reset a refresh "리셋됨" on an empty track; no reset time: 오래됨', () => {
    const read = at(-3 * 86_400_000);
    // C last read 3 days ago, its weekly (90 % used) resets in 2 days: the old % stays, with the age.
    const c = { status: 'stale' as const, fetchedAt: read, fiveHour: null, weekly: { usedPct: 90, resetsAt: at(2 * 86_400_000) }, fable: null };
    strip(snap({ accounts: { a: acct(null, 42), c } }), 'a');
    reveal();
    expect(seg('c').className).toBe('usage-seg warn stale');
    // The row keeps its reset countdown; when it was read is the clock note under it.
    expect(seg('c').textContent).toBe('ClaudeC10%2일');
    expect(notes('c')).toEqual(['3일 전에 읽은 값']);
    expect(screen.getByTestId('pop-c').querySelector('.usage-pop-note svg')).not.toBeNull();
    expect(screen.getByTestId('pop-c').title).toContain('C 10% — 3일 전 마지막 턴 기준 값');
    expect(el().getAttribute('aria-label')).toContain('C 10퍼센트 남음, 2일 뒤 초기화, 3일 전 마지막 턴 기준 값, 지금은 이보다 적게 남았을 수 있음');
    expect(el().title).toContain('C 10% — 3일 전 마지막 턴 기준 값. 지금은 이보다 적게 남았을 수 있음');
    cleanup();
    // The same reading, the weekly reset an hour ago: the 90 % says nothing any more.
    const gone = { ...c, weekly: { usedPct: 90, resetsAt: at(-3_600_000) } };
    strip(snap({ accounts: { a: acct(null, 42), c: gone } }), 'a');
    reveal();
    expect(seg('c').className).toBe('usage-seg stale');
    expect(seg('c').querySelector('.usage-seg-num')!.textContent).toBe('리셋됨');
    expect(seg('c').querySelector('.usage-seg-num svg')).not.toBeNull();
    expect(reset('c')).toBe('');
    expect(notes('c')).toEqual([]);
    expect((seg('c').querySelector('.usage-seg-bar > i') as HTMLElement).style.width).toBe('0%');
    expect(el().getAttribute('aria-label')).toContain('C 리셋 시각이 지나 지금 값은 모름, 이 계정으로 한 턴 돌리면 갱신됨');
    expect(el().getAttribute('aria-label')).not.toContain('C 10퍼센트');
    expect(el().title).toContain('C — 리셋 시각이 지나 지금 값은 모름. 이 계정으로 한 턴 돌리면 갱신됨');
    cleanup();
    // A spent window whose reset has passed: also "리셋됨", not 소진.
    strip(snap({ accounts: { a: acct(null, 42), c: { ...c, weekly: { usedPct: 100, resetsAt: at(-60_000) } } } }), 'a');
    reveal();
    expect(seg('c').querySelector('.usage-seg-num')!.textContent).toBe('리셋됨');
    cleanup();
    // No reset time known: as before.
    strip(snap({ accounts: { a: acct(null, 42), c: { ...c, weekly: { usedPct: 90, resetsAt: null } } } }), 'a');
    reveal();
    expect(seg('c').textContent).toBe('ClaudeC10%');
    expect(notes('c')).toEqual(['오래된 값']);
    expect(el().getAttribute('aria-label')).toContain('C 10퍼센트 남음, 마지막 턴 기준의 오래된 값');
    cleanup();
    // A phone opens the same full row (bar, %, age), not a thinner mid line.
    strip(snap({ accounts: { a: acct(null, 42), c } }), 'a', { phone: true });
    expect(document.querySelector('.usage-strip-row')).toBeNull();
    reveal();
    expect(seg('c').textContent).toBe('ClaudeC10%2일');
    expect(seg('c').querySelector('.usage-seg-bar')).not.toBeNull();
    expect(notes('c')).toEqual(['3일 전에 읽은 값']);
    expect(screen.getByTestId('pop-c').querySelector('.usage-pop-note svg')).not.toBeNull();
    cleanup();
    strip(snap({ accounts: { a: acct(null, 42), c: gone } }), 'a', { phone: true });
    reveal();
    expect(seg('c').textContent).toBe('ClaudeC리셋됨');
    expect(seg('c').querySelector('.usage-seg-bar')).not.toBeNull();
  });

  it('old numbers per window: a 5h window past its reset is dropped, the weekly one not reset yet still shows (a lower bound)', () => {
    const read = at(-3 * 86_400_000);
    // GPT 5h read at 95 % used, reset an hour ago; weekly 30 % used, resets in 2 days: 70% with the age, not 5 % nor 리셋됨.
    const gpt = { status: 'stale' as const, fetchedAt: read, fiveHour: { usedPct: 95, resetsAt: at(-3_600_000) }, weekly: { usedPct: 30, resetsAt: at(2 * 86_400_000) }, fable: null };
    strip(snap({ gpt }), 'a');
    reveal();
    expect(seg('gpt').className).toBe('usage-seg stale');
    expect(seg('gpt').textContent).toBe('GPTCodex70%2일');
    // The passed 5h is not a note either (not "5h 5% 남음"); only the age is.
    expect(notes('gpt')).toEqual(['3일 전에 읽은 값']);
    expect((seg('gpt').querySelector('.usage-seg-bar > i') as HTMLElement).style.width).toBe('70%');
    expect(el().getAttribute('aria-label')).toContain('GPT 70퍼센트 남음, 2일 뒤 초기화, 3일 전 마지막 턴 기준 값');
    cleanup();
    // Both windows past their reset: only then 리셋됨.
    strip(snap({ gpt: { ...gpt, weekly: { usedPct: 30, resetsAt: at(-60_000) } } }), 'a');
    reveal();
    expect(seg('gpt').querySelector('.usage-seg-num')!.textContent).toBe('리셋됨');
    cleanup();
    // A window without a reset time is not known to have passed: it stays, as 오래됨.
    strip(snap({ gpt: { ...gpt, weekly: { usedPct: 30, resetsAt: null } } }), 'a');
    reveal();
    expect(seg('gpt').textContent).toBe('GPTCodex70%');
    expect(notes('gpt')).toEqual(['오래된 값']);
    cleanup();
    // Fresh numbers are not judged by reset time (the server's own job): the fuller window still shows.
    strip(snap({ gpt: { ...gpt, status: 'ok' as const } }), 'a');
    reveal();
    expect(seg('gpt').querySelector('.usage-seg-num')!.textContent).toBe('5%');
    // Its reset is in the past: no countdown rather than a negative one.
    expect(reset('gpt')).toBe('');
    expect(notes('gpt')).toEqual([]);
  });

  it('a Claude snapshot that still carries fiveHour: no 5h row, text or reset anywhere, chip kind and % follow the weekly', () => {
    const spent5h = { fiveHour: { usedPct: 100, resetsAt: at(12 * 60_000) } };
    strip(snap({ accounts: { a: acct(100, 30, spent5h) }, gpt: acct(0, 95) }), 'a');
    // The 5h says spent, the weekly 70 % left: the chip names A at 70 %, no red pill.
    expect(summary().textContent).toBe('A70%');
    expect(el().className).toContain('ok');
    expect(el().className).not.toContain('has-out');
    expect(screen.queryByTestId('usage-out')).toBeNull();
    expect(el().getAttribute('aria-label')).toContain('A 70퍼센트 남음, 3일 뒤 초기화');
    expect(el().getAttribute('aria-label')).not.toContain('12분');
    expect(el().title).not.toContain('5h');
    reveal();
    expect(seg('a').className).toBe('usage-seg ok');
    expect(seg('a').textContent).toBe('ClaudeA70%3일');
    expect(notes('a')).toEqual([]);
    expect(screen.queryByTestId('pop-a-fiveHour')).toBeNull();
    const pop = screen.getByTestId('pop-a');
    expect(pop.textContent).not.toContain('5h');
    expect(pop.textContent).not.toContain('소진');
    expect(pop.textContent).not.toContain('12분');
    // Titles, labels and test ids too (not outerHTML: SVG path data can hold a "5h").
    expect([pop, ...pop.querySelectorAll('*')].flatMap((e) => ['title', 'aria-label', 'data-testid'].map((k) => e.getAttribute(k) ?? '')).join(' ')).not.toMatch(/5h|fiveHour/);
    cleanup();
    // The other way round: a full 5h does not hide a spent weekly, nor colour a low one green.
    strip(snap({ accounts: { a: acct(0, 100, { weekly: { usedPct: 100, resetsAt: at(30 * 60_000) } }), b: acct(0, 90) }, gpt: acct(50, 0) }), 'a');
    expect(outWords()).toEqual([['out-check', '계정 1개 확인 필요']]);
    reveal();
    expect(seg('a').textContent).toBe('ClaudeA소진30분');
    expect(tray().contains(seg('a'))).toBe(true);
    expect(tray().contains(seg('b'))).toBe(false);
    expect(seg('b').className).toBe('usage-seg warn');
    expect(seg('b').querySelector('.usage-seg-num')!.textContent).toBe('10%');
  });

  it('a Claude seat whose fiveHour is null with a weekly value is a normal seat: not stale, no age, no unknown word', () => {
    strip(snap({ accounts: { a: acct(null, 30) }, gpt: acct(0, 95) }), 'a');
    expect(el().className).not.toContain('stale');
    reveal();
    expect(seg('a').className).toBe('usage-seg ok');
    expect(seg('a').textContent).toBe('ClaudeA70%3일');
    expect(notes('a')).toEqual([]);
    expect(screen.getByTestId('pop-a').querySelector('svg.clock, .usage-pop-note')).toBeNull();
    expect(el().getAttribute('aria-label')).toContain('지금 A 70퍼센트 남음, 3일 뒤 초기화;');
    expect(el().getAttribute('aria-label')).not.toContain('오래된');
    expect(el().getAttribute('aria-label')).not.toContain('A 알 수 없음');
  });

  it('a GPT seat still shows its 5h window, and its chip follows it', () => {
    strip(snap({ accounts: {}, gpt: acct(85, 20) }), null);
    expect(summary().textContent).toBe('GPT15%');
    reveal();
    // The row is the 5h: its 15 % and its reset (2 hours), not the weekly's 3 days.
    expect(seg('gpt').querySelector('.usage-seg-num')!.textContent).toBe('15%');
    expect(reset('gpt')).toBe('2시간');
    expect((seg('gpt').querySelector('.usage-seg-bar > i') as HTMLElement).style.width).toBe('15%');
    expect(screen.getByTestId('pop-gpt').title).toContain(`${resetStamp(at(2 * 3_600_000 + 60_000))} 리셋`);
    cleanup();
    // The weekly tighter: a low 5h is the note under it, with its own reset.
    strip(snap({ accounts: {}, gpt: acct(85, 95) }), null);
    reveal();
    expect(seg('gpt').querySelector('.usage-seg-num')!.textContent).toBe('5%');
    expect(notes('gpt')).toEqual(['5h 15% 남음 · 2시간 후 리셋']);
  });

  it('phone: the same collapsed pill, in place; opening it is the full list, not a mid row under the bar', () => {
    const { container } = strip(snap(), 'a', { phone: true, rowSlot: document.createElement('div') });
    expect(container.querySelector('.usage-strip-row')).toBeNull();
    expect(el().closest('.usage-strip-wrap')).toBeTruthy();
    expect(el().querySelector('.usage-seg')).toBeNull();
    expect(summary().textContent).toBe('B82%');
    // A phone says one count (못 씀 N), so the bar does not clip at 390 px.
    expect(outWords()).toEqual([['out-check', '확인 1']]);
    expect(screen.queryByTestId('out-spent')).toBeNull();
    reveal();
    expect(seg('a').textContent).toBe('ClaudeA58%3일');
    expect(seg('a').querySelector('.usage-seg-bar')).not.toBeNull();
    expect(seg('gpt').textContent).toBe('GPTCodex15%2시간');
    expect(seg('c').textContent).toBe('ClaudeC소진12분');
    expect(tray().querySelector('.usage-pop-out-head')!.textContent).toBe('못 쓰는 곳 1');
  });

  it('a 390 px phone never gets the full stage: pickStage steps down, and the popover is capped to the viewport (scrolls)', () => {
    // Measured needs of a six-seat strip (label · bar · % · reset) are well over a phone's width.
    const need = { full: 620, mid: 430, min: 330 };
    expect(pickStage('full', 390, need)).not.toBe('full');
    expect(pickStage('full', 390, need)).toBe('min');
    // A phone with even less room (a long session chip beside it) drops to the row under the bar.
    expect(pickStage('row', 320, need)).toBe('row');
    const css = readFileSync(path.join(process.cwd(), 'src/ui/styles.css'), 'utf8');
    expect(css).toMatch(/\.usage-strip-pop \{[^}]*max-width: min\(340px, calc\(100vw - 16px\)\)/);
    expect(css).toMatch(/\.usage-strip-pop \{[^}]*max-height: min\(72vh, calc\(100vh - 72px\)\);\s*overflow-y: auto/);
    // The reset of a row is the only part that may be cut short; the label and value never are.
    expect(css).toMatch(/\.usage-seat \.usage-reset, \.usage-pop-rows \.usage-reset \{[^}]*min-width: 0;[^}]*text-overflow: ellipsis/);
  });

  it('a Gemini seat the snapshot says is logged out: a red 로그인 pill, 로그인 필요 in the list and a 로그인 button that asks for that seat, without the setup list; a g2 reading makes no seat (removed 2026-11)', () => {
    const onReauth = vi.fn();
    const loggedOut = { status: 'down' as const, fetchedAt: null, loggedIn: false, buckets: [], error: 'Gemini 로그인 필요 — 사용량에서 재로그인' };
    const ok = { status: 'ok' as const, fetchedAt: at(-60_000), loggedIn: true, buckets: [{ name: 'Gemini · 5h', usedPct: 40, resetsAt: at(3_600_000) }, { name: 'Gemini · 주간', usedPct: 10, resetsAt: at(4 * 86_400_000) }] };
    render(<UsageStrip usage={snap({ geminiSeats: { g1: loggedOut, g2: ok } })} current="a" reauth={[]} onReauth={onReauth} now={NOW} onToggle={() => {}} />);
    // C is spent, g1 logged out: two words, spent first.
    expect(outWords()).toEqual([['out-check', '계정 2개 확인 필요']]);
    expect(el().getAttribute('aria-label')).toContain('Gemini 로그인 필요');
    reveal();
    expect(seg('g1').querySelector('.usage-seg-num')!.textContent).toBe('로그인 필요');
    expect(screen.getByTestId('pop-g1').className).toContain('lim-login');
    // The tray: spent, then login; no bar, value or reset on a login row.
    expect([...tray().querySelectorAll('.usage-seg')].map((x) => x.getAttribute('data-testid'))).toEqual(['seg-c', 'seg-g1']);
    expect(seg('g1').querySelector('.usage-seg-bar, .usage-pop-reset')).toBeNull();
    expect(screen.getByTestId('pop-g1').title).toContain('Gemini 로그인 필요');
    // g2 is not a seat any more: its reading (logged in, 60 %) shows nowhere.
    expect(screen.queryByTestId('reauth-g2')).toBeNull();
    expect(screen.queryByTestId('seg-g2')).toBeNull();
    expect(screen.queryByTestId('pop-g2')).toBeNull();
    // 로그인 asks for that seat and closes the list (the login window takes over).
    fireEvent.click(screen.getByTestId('reauth-g1').querySelector('button')!);
    expect(onReauth).toHaveBeenCalledWith('g1');
    expect(screen.queryByTestId('usage-strip-pop')).toBeNull();
    cleanup();
    // Without the login feature (no onReauth) the pill still says it, but there is no button.
    strip(snap({ geminiSeats: { g1: loggedOut } }), 'a');
    expect(screen.getByTestId('out-check').textContent).toBe('계정 2개 확인 필요');
    reveal();
    expect(seg('g1').querySelector('.usage-seg-num')!.textContent).toBe('로그인 필요');
    expect(screen.queryByTestId('reauth-g1')).toBeNull();
  });

  it('a narrow top bar still keeps the collapsed pill; barRoom still ignores the strip itself', () => {
    const cw = Object.getOwnPropertyDescriptor(Element.prototype, 'clientWidth')!;
    const rect = Element.prototype.getBoundingClientRect;
    const gcs = globalThis.getComputedStyle;
    Object.defineProperty(Element.prototype, 'clientWidth', { configurable: true, get(this: Element) { return this.tagName === 'HEADER' ? 400 : 0; } });
    Element.prototype.getBoundingClientRect = function (this: Element) {
      return { width: this.hasAttribute('data-w') ? Number(this.getAttribute('data-w')) : 0 } as DOMRect;
    };
    globalThis.getComputedStyle = ((e: Element) => {
      const base = { display: 'block', position: 'static', paddingLeft: '0px', paddingRight: '0px', minWidth: '0px', columnGap: 'normal', gap: 'normal' };
      if (e.tagName === 'HEADER') return { ...base, display: 'flex', paddingLeft: '10px', paddingRight: '10px', columnGap: '10px' };
      if (e.classList.contains('topbar-head')) return { ...base, minWidth: '220px' };
      if (e.classList.contains('gone')) return { ...base, display: 'none' };
      return base;
    }) as unknown as typeof getComputedStyle;
    const slot = document.body.appendChild(document.createElement('div'));
    try {
      const { container } = render(
        <header className="topbar">
          <button type="button" className="gone">☰</button>
          <div className="topbar-head" />
          <UsageStrip usage={snap()} current="a" rowSlot={slot} now={NOW} onToggle={() => {}} />
          <div className="topbar-end" data-w="100" />
        </header>,
      );
      const bar = container.querySelector('header')!;
      const own = (e: Element) => e.matches('.usage-strip-wrap, .usage-strip-row');
      // 400 − 20 − 220 − 100 − 2 × 10. The pill is not in that sum.
      expect(barRoom(bar, own)).toBe(40);
      expect(bar.contains(el())).toBe(true);
      expect(slot.childElementCount).toBe(0);
      expect(el().querySelector('.usage-seg')).toBeNull();
      expect(summary().textContent).toBe('B82%');
      reveal();
      expect(bar.contains(screen.getByTestId('usage-strip-pop'))).toBe(true);
      expect(seg('a').textContent).toBe('ClaudeA58%3일');
      expect(seg('gpt').textContent).toBe('GPTCodex15%2시간');
    } finally {
      slot.remove();
      Object.defineProperty(Element.prototype, 'clientWidth', cw);
      Element.prototype.getBoundingClientRect = rect;
      globalThis.getComputedStyle = gcs;
    }
  });

  it('touch: the strip, 열기 on a toast, the sheets\' small buttons get a 44px hit area; 열기 is in the link colour; the line tints on hover', () => {
    const css = readFileSync(path.join(process.cwd(), 'src/ui/styles.css'), 'utf8');
    const touch = css.slice(css.indexOf('@media (hover: none), (max-width: 720px) {'));
    const hit = touch.slice(0, touch.indexOf('\n}\n'));
    for (const sel of ['.usage-strip-wrap > .usage-strip::before', '.act-line .text-btn::before', '.toast-item .text-btn::before', '.usage-history-toggle::before']) expect(hit).toContain(sel);
    expect(hit).toMatch(/width: max\(100%, var\(--phone-tap\)\); height: max\(100%, var\(--phone-tap\)\)/);
    expect(css).toMatch(/\.toast-item:not\(\.error\) \.text-btn \{[^}]*color: var\(--link\)/);
    expect(css).toMatch(/\.usage-strip-row \.usage-strip:hover, \.usage-strip-row \.usage-strip\[aria-expanded="true"\] \{ background: var\(--panel\);/);
    expect(css).not.toContain('.usage-chip');
  });

  it('nothing without a snapshot or any number; the pill opens the list, 자세히 opens the sheet, outside and Escape close the list', () => {
    strip(null, 'a');
    expect(screen.queryByTestId('usage-strip')).toBeNull();
    cleanup();
    strip(snap({ accounts: { a: acct(null, null), b: acct(null, null) }, gpt: acct(null, null) }), null);
    expect(screen.queryByTestId('usage-strip')).toBeNull();
    cleanup();
    const onToggle = vi.fn();
    strip(snap(), 'a', { open: true, onToggle });
    // The sheet being open does not expand the six seats under the pill.
    expect(el().getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByTestId('seg-a')).toBeNull();
    fireEvent.click(el());
    expect(onToggle).not.toHaveBeenCalled();
    expect(el().getAttribute('aria-expanded')).toBe('true');
    expect(seg('c').textContent).toBe('ClaudeC소진12분');
    fireEvent.click(screen.getByRole('button', { name: '주간·Fable·5h 자세히' }));
    expect(onToggle).toHaveBeenCalledTimes(1);
    cleanup();
    strip(snap(), 'a');
    reveal();
    expect(screen.getByTestId('usage-strip-pop')).toBeTruthy();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByTestId('usage-strip-pop')).toBeNull();
    expect(el().getAttribute('aria-expanded')).toBe('false');
    reveal();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('usage-strip-pop')).toBeNull();
  });

  it('a logged-out seat with no remaining numbers still opens the pill for 로그인', () => {
    const onReauth = vi.fn();
    render(<UsageStrip usage={snap({ accounts: { a: acct(null, null) }, gpt: acct(null, null) })} current={null} reauth={['a']} onReauth={onReauth} now={NOW} onToggle={() => {}} />);
    fireEvent.click(screen.getByTestId('usage-strip'));
    fireEvent.click(screen.getByTestId('reauth-a').querySelector('button')!);
    expect(onReauth).toHaveBeenCalledWith('a');
  });

  it('a logged-out seat in the list offers 로그인 and nothing else does; GPT (codex login) too', () => {
    const onReauth = vi.fn();
    render(<UsageStrip usage={snap()} current="a" reauth={['b', 'gpt']} onReauth={onReauth} now={NOW} onToggle={() => {}} />);
    fireEvent.click(screen.getByTestId('usage-strip'));
    expect(screen.queryByTestId('reauth-a')).toBeNull();
    expect(screen.getByTestId('reauth-b').querySelector('button')!.textContent).toBe('로그인');
    fireEvent.click(screen.getByTestId('reauth-b').querySelector('button')!);
    expect(onReauth).toHaveBeenCalledWith('b');
    // The click closed the list; open it again for GPT.
    fireEvent.click(screen.getByTestId('usage-strip'));
    fireEvent.click(screen.getByTestId('reauth-gpt').querySelector('button')!);
    expect(onReauth).toHaveBeenLastCalledWith('gpt');
  });
});

describe('outSummary / limitRows', () => {
  const label = (s: Seat) => ({ a: 'A', b: 'B', c: 'C', gpt: 'GPT', x1: 'Grok' } as Record<string, string>)[s] ?? s;
  const seg = (seat: string, kind: StripSeg['kind']) => ({ seat, kind }) as StripSeg;
  const rowsOf = (u: UsageSnapshot, login: string[] = [], grok: GrokStatus | null = null) => {
    const seats = buildSeats(u, [{ id: 'a' }, { id: 'b' }, { id: 'c' }] as never, grok, NOW);
    const segs = stripSegs({ seats, current: 'a', next: null, stale: false, now: NOW, label });
    return limitRows({ segs, seats, now: NOW, login: (d) => login.includes(d.seat) });
  };

  it('outSummary: nothing when none is out; else one "계정 N개 확인 필요" (R2 — 소진 / 쿨다운 / 로그인 is the popover\'s split); a phone says 확인 N', () => {
    expect(outSummary([], () => false, false)).toEqual([]);
    expect(outSummary([], () => false, true)).toEqual([]);
    const out = [seg('x1', 'cooldown'), seg('g1', 'unknown'), seg('c', 'spent'), seg('b', 'spent')];
    const login = (s: StripSeg) => s.seat === 'g1';
    expect(outSummary(out, login, false)).toEqual([{ key: 'check', text: '계정 4개 확인 필요' }]);
    expect(outSummary([seg('c', 'spent')], () => true, false)).toEqual([{ key: 'check', text: '계정 1개 확인 필요' }]);
    expect(outSummary(out, login, true)).toEqual([{ key: 'check', text: '확인 4' }]);
  });

  it('limitRows: every seat once; the blocked ones sorted spent, cooldown, login; login rows carry no value or reset; notes only on usable rows', () => {
    const grok = { bin: true } as GrokStatus;
    const u = snap({
      accounts: { a: acct(null, 42), b: acct(null, 18, { fable: { usedPct: 100, resetsAt: at(5 * 86_400_000) } }), c: acct(null, 100, { weekly: { usedPct: 100, resetsAt: at(12 * 60_000), }, fable: { usedPct: 100, resetsAt: at(5 * 86_400_000) } }) },
      grokSeats: { x1: { status: 'cooldown', lastTurnAt: null, lastError: null, cooldownUntil: at(30 * 60_000), today } },
    });
    const { usable, blocked } = rowsOf(u, ['a'], grok);
    expect(usable.map((r) => r.s.seat)).toEqual(['b', 'gpt']);
    expect(blocked.map((r) => [r.s.seat, r.state])).toEqual([['c', 'spent'], ['x1', 'cooldown'], ['a', 'login']]);
    const by = (s: string) => [...usable, ...blocked].find((r) => r.s.seat === s)!;
    expect(by('a')).toMatchObject({ value: '', reset: '', notes: [] });
    expect(by('c')).toMatchObject({ value: '소진', reset: '12분', stamp: resetStamp(at(12 * 60_000)), notes: [] });
    expect(by('x1')).toMatchObject({ value: '쿨다운', reset: '30분', stamp: resetStamp(at(30 * 60_000)) });
    expect(by('b')).toMatchObject({ value: '82%', reset: '3일', notes: [{ text: 'Fable 소진 · 5일 후 리셋', tone: 'warn' }] });
    expect(by('gpt')).toMatchObject({ value: '15%', reset: '2시간', notes: [] });
  });

  it('limitRows: an hours-and-a-day reset reads "1일 N시간"; an unknown seat reads 모름 and still counts as usable', () => {
    const { usable } = rowsOf(snap({ accounts: { a: acct(null, 42, { weekly: { usedPct: 42, resetsAt: at(44 * 3_600_000 + 60_000) } }) } }));
    expect(usable.find((r) => r.s.seat === 'a')!.reset).toBe('1일 20시간');
    expect(usable.find((r) => r.s.seat === 'b')!.value).toBe('모름');
  });
});
