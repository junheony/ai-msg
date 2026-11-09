// @vitest-environment jsdom
/**
 * The unified read-only Trading room, with the real Lab and SR panels: every interaction is a link, both paper sources
 * carry a PAPER ONLY badge, a source name and a KST time, DCA is 미보고, and the kNN scenario words never appear.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import type { SrRange } from '../../shared/sr-types';
import type { LabResponse } from '../../shared/lab-types';
import { mapLab } from '../../server/hub/lab';
import { labFixture, LAB_NOW } from '../../test/labFixture';
import { srCandles, srSnap, SR_SYMBOLS } from '../../test/srFixture';
import { entriesFixture, fcvFixture, wvpFixture } from '../../test/entryFixture';
import type { EntryApi } from './entry/api';
import { hubStatusFixture } from './__fixtures__/status';
import { HubPage } from './HubPage';
import type { LabApi } from './lab/api';
import type { SrApi } from './sr/api';
import type { BinanceAccountView } from '../../shared/binance-types';
import { bnView } from '../../test/binanceFixture';
import type { BinanceApi } from './binance/api';
import type { BinanceCoachApi } from './binance/coachApi';
import { coachView } from '../../test/coachFixture';
import type { TradingMerged } from '../../shared/hub-types';
import { BOT_NOW, LEDGER_HEALTH, LEDGER_RECORDS, LEDGER_STATS, LEDGER_VERIFY, PAPER_EQUITY, PAPER_EVENTS, PAPER_STATE, PAPER_TRADES, STATUS_8830 } from '../../server/hub/__fixtures__/trading-bots';
import { buildLedger, buildPaper, parseEquity } from '../../server/hub/cblabx';
import { buildRoom } from '../../server/hub/tradingRoom';
/** The paper engine's block (room + ver2 paper + ledger), from the bot fixtures, for the 원장 part. */
const buildMerged = (): TradingMerged => ({
  room: buildRoom({ status: STATUS_8830, snapshot: null, statusError: null }, BOT_NOW),
  ver2: { paper: buildPaper(PAPER_STATE, null, PAPER_TRADES, parseEquity(PAPER_EQUITY), PAPER_EVENTS), ledger: buildLedger(LEDGER_HEALTH, null, LEDGER_RECORDS, LEDGER_STATS, LEDGER_VERIFY) },
});

vi.mock('./sr/SrChart', () => ({ SrChart: (p: { ranges: SrRange[] }) => <div data-testid="sr-chart" data-ranges={p.ranges.map((r) => r.id).join(',')} /> }));

const T = LAB_NOW;
const STATUS = hubStatusFixture(T);
const trading = STATUS.modes.find((m) => m.id === 'trading')!;
const labAnswer = (extra: Partial<LabResponse> = {}): LabResponse => ({ snapshot: mapLab(labFixture()), state: 'ok', stale: false, ageSeconds: 0, failures: 0, error: null, lastSuccessAt: '2026-11-01T08:00:00Z', ...extra });
const labApi = (over: Partial<LabApi> = {}): LabApi => ({ summary: vi.fn(async () => labAnswer()), ...over });
const srApi = (over: Partial<SrApi> = {}): SrApi => ({ sr: vi.fn(async (s: string | null) => { if (s && !SR_SYMBOLS.includes(s)) throw new Error('없는 심볼'); return srSnap(s); }), klines: vi.fn(async () => srCandles(110_000)), ...over });
/** 내 바이낸스 with a full account (positions, orders, fills), built by the real service over fixtures. */
let bnOk: BinanceAccountView;
beforeAll(async () => { bnOk = await bnView(); });
const binanceApi = (): BinanceApi => ({ account: vi.fn(async () => bnOk) });
const room = (p: { labApi?: LabApi; srApi?: SrApi; mode?: typeof trading; loading?: boolean } = {}) =>
  render(<HubPage modeKey="trading" mode={p.mode ?? trading} now={T} error={null} loading={p.loading ?? false} onRefresh={() => {}} generatedAt={STATUS.generated_at} labApi={p.labApi ?? labApi()} srApi={p.srApi ?? srApi()} binanceApi={binanceApi()} />);
const go = (hash: string) => act(() => { window.location.hash = hash; window.dispatchEvent(new HashChangeEvent('hashchange')); });
const CONTROLS = 'select, input, textarea, form, details, summary, iframe, [contenteditable], [role="button"], [role="switch"], [role="slider"], [role="tab"], video[controls], audio';
/**
 * The controls on the page, not counting the 소스 상태, 내 바이낸스 최근 체결, 요약 전체 보기 and the SR panel's 보관(오래됨) /
 * 미리보기 / 기술 세부 disclosures: they only unfold a read-only block (the SR folds hold the stale archive and diagnostics
 * that used to be dumped into the main view).
 */
const controlsIn = (root: Element, sel: string): Element[] => [...root.querySelectorAll(sel)].filter((e) => !e.closest('[data-testid="hub-sources"], [data-testid="bn-fills"]') && !(e.matches('details, summary') && e.closest('[data-testid="tr-detail"], details.sr-fold')));

beforeEach(() => { window.location.hash = ''; localStorage.clear(); });
afterEach(cleanup);

describe('unified Trading room', () => {
  it('has zero control elements anywhere in hub-mode-trading, header included; every link is a hash or a new-tab read', async () => {
    const { container } = room();
    await waitFor(() => expect(screen.getByTestId('sr-table')).toBeTruthy());
    await waitFor(() => expect(screen.getByTestId('lab-panel').textContent).toContain('2026-11-01 17:00:00 KST'));
    const page = screen.getByTestId('hub-mode-trading');
    expect(page.querySelectorAll('button').length).toBe(0);
    expect(page.querySelector('header.ph')!.querySelectorAll('button, a, input, select').length).toBe(0);
    expect(page.querySelector('header.ph')!.textContent).toContain('읽기 전용');
    expect(controlsIn(container, `button, ${CONTROLS}`).length).toBe(0);
    expect(container.querySelectorAll('[onclick], [onchange], [oninput]').length).toBe(0);
    const links = [...container.querySelectorAll('a[href]')];
    expect(links.length).toBeGreaterThan(5);
    for (const a of links) {
      const href = a.getAttribute('href')!;
      if (href.startsWith('#')) { expect(href).toMatch(/^#(hub-lab|hub-sr|hub-practice|sr-all|sr=[A-Z0-9]+|sr-raw=[A-Z0-9]+|lab=[a-z]+|entry(=[A-Z0-9]+)?(&[a-z]=[^&#]*)*)?$/); continue; }
      expect(href).toMatch(/^https?:\/\//);
      expect(a.getAttribute('target')).toBe('_blank');
      expect(a.getAttribute('rel')).toContain('noopener');
    }
    expect(container.textContent).toContain('읽기 전용 · 제어 없음');
  });

  it('while the status is being read the Trading header shows a passive word, still with no button (other modes keep theirs)', async () => {
    const { unmount } = room({ loading: true });
    const head = screen.getByTestId('hub-mode-trading').querySelector('header.ph')!;
    expect(head.textContent).toContain('불러오는 중…');
    expect(head.querySelectorAll('button').length).toBe(0);
    unmount();
    const ops = STATUS.modes.find((m) => m.id === 'ops')!;
    render(<HubPage modeKey="ops" mode={ops} now={T} error={null} loading={false} onRefresh={() => {}} generatedAt={STATUS.generated_at} labApi={labApi()} srApi={srApi()} />);
    expect(screen.getByRole('button', { name: '지금 새로고침' })).toBeTruthy();
  });

  it('leads with both paper sources: PAPER ONLY badges, service names, KST times, links down to each section', async () => {
    room();
    await waitFor(() => expect(screen.getByTestId('sr-table')).toBeTruthy());
    await waitFor(() => expect(screen.getByTestId('lab-panel').textContent).toContain('2026-11-01 17:00:00 KST'));
    const strip = screen.getByTestId('tr-src');
    const lab = within(strip).getByTestId('tr-src-lab'), sr = within(strip).getByTestId('tr-src-sr');
    // the two sources are named as such — Lab, SR / DCA — next to their Korean titles, on the cards and the sections
    expect(lab.querySelector('h4')!.textContent).toBe('Lab 연구 증빙');
    expect(sr.querySelector('h4')!.textContent).toBe('SR / DCA 지지·저항 · 분할매수(DCA)');
    // one 원장 section: the paper engine's ledger and the 연구소 evidence under a single heading, each part named by its source
    const ledgerSec = screen.getByTestId('hub-ledger');
    expect(ledgerSec.querySelectorAll('.sec-title')).toHaveLength(1);
    expect(ledgerSec.querySelector('.sec-title')!.textContent).toBe('원장 · 연구 증빙');
    expect(ledgerSec.querySelectorAll('h2')).toHaveLength(0);
    expect(within(ledgerSec).getByTestId('lab-panel').dataset.source).toBe('lab-summary');
    expect(within(ledgerSec).getByTestId('lab-panel').textContent).toContain('출처 · 연구소 요약');
    // this fixture's Trading mode has no paper-engine block, so the ledger part is absent here (its own test is below)
    expect(within(ledgerSec).queryByTestId('tr-ledger')).toBeNull();
    expect(within(ledgerSec).getAllByTestId('lab-paper')).toHaveLength(1);
    // the old second heading is gone from the page: no section is titled 원장 alone, none 연구 증빙 · 원장과 검증
    expect([...document.querySelectorAll('.sec-title, h2')].map((e) => e.textContent)).not.toContain('원장');
    expect([...document.querySelectorAll('.sec-title, h2')].map((e) => e.textContent)).not.toContain('연구 증빙 · 원장과 검증');
    expect(screen.getByTestId('sr-panel').querySelector('.sec-title')!.textContent).toBe('SR / DCA 지지·저항 · 분할매수(DCA)');
    expect(lab.textContent).toContain('연구 증빙');
    expect(lab.querySelector('.hs-badge')!.textContent).toBe('PAPER ONLY');
    expect(lab.textContent).toContain('원장 인증');
    expect(lab.textContent).not.toContain('/lab/api');
    expect(lab.textContent).toContain('2026-11-01 17:00 KST');
    expect(lab.textContent).toContain('정상');
    expect(lab.textContent).toContain('1개 · 1');
    expect(within(lab).getByRole('link').getAttribute('href')).toBe('#hub-lab');
    expect(sr.textContent).toContain('지지·저항 · 분할매수(DCA)');
    expect(sr.querySelector('.hs-badge')!.textContent).toBe('PAPER ONLY');
    expect(sr.textContent).toContain('트레이딩룸');
    expect(sr.textContent).toContain('2026-10-31 15:30 KST');
    expect(sr.textContent).toContain('2026-10-31 17:58 KST');
    expect(sr.textContent).toContain('3 · 5');
    expect(within(sr).getByRole('link').getAttribute('href')).toBe('#hub-sr');
    expect(document.getElementById('hub-lab')).toBe(screen.getByTestId('hub-ledger'));
    expect(document.getElementById('hub-sr')).toBe(screen.getByTestId('sr-panel'));
    // the panels carry their own badge + source + KST, so the verdict is visible wherever the reader lands
    expect(screen.getByTestId('lab-paper').textContent).toBe('PAPER ONLY · LIVE OFF');
    expect(screen.getByTestId('sr-paper').textContent).toBe('PAPER ONLY');
    expect(screen.getByTestId('lab-panel').textContent).toContain('2026-11-01 17:00:00 KST');
    expect(screen.getByTestId('sr-clock').textContent).toContain('KST');
  });

  it('요약 order: 내 바이낸스 → 좋은자리 후보 → 연구 상태 (one status row + shortlist) → 주의 → SR → 전체 보기 fold → 증빙 → 복기; the boards appear once, inside the fold', async () => {
    const { container } = room({ mode: { ...trading, trading: { ...buildMerged(), scoreboard: [{ id: 'ver2', name: 'ver2 페이퍼', pnl: '+$1', pnlTone: 'pos', win: null, open: null, updated: null, note: null }] } } });
    await waitFor(() => expect(screen.getByTestId('sr-table')).toBeTruthy());
    await waitFor(() => expect(screen.getByTestId('lab-panel').textContent).toContain('2026-11-01 17:00:00 KST'));
    const order = [...container.querySelectorAll('[data-testid]')].map((e) => e.getAttribute('data-testid'));
    const idx = (id: string) => { const i = order.indexOf(id); expect(i, id).toBeGreaterThanOrEqual(0); return i; };
    const page = screen.getByTestId('hub-mode-trading');
    const attention = page.querySelector('section[aria-label="주의"]')!;
    expect(idx('bn-panel')).toBeLessThan(idx('tr-summary'));
    expect(idx('tr-summary')).toBeLessThan(idx('sr-panel'));
    expect(screen.getByTestId('tr-summary').compareDocumentPosition(attention) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(attention.compareDocumentPosition(screen.getByTestId('sr-panel')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(idx('sr-panel')).toBeLessThan(idx('tr-detail'));
    expect(idx('tr-detail')).toBeLessThan(idx('lab-panel'));
    expect(idx('lab-panel')).toBeLessThan(idx('hub-practice'));
    // the status row and the shortlist are one block each, and they come before the fold
    expect(idx('tr-research-status')).toBeLessThan(idx('tr-shortlist'));
    expect(idx('tr-shortlist')).toBeLessThan(idx('tr-detail'));
    // each of the boards the 요약 used to repeat appears exactly once, and only inside the closed 전체 보기 fold
    const detail = screen.getByTestId<HTMLDetailsElement>('tr-detail');
    expect(detail.open).toBe(false);
    for (const id of ['hub-lead', 'hub-kpis', 'tr-scoreboard', 'tr-src', 'tr-room', 'tr-paper', 'hub-sec-bars']) {
      const els = container.querySelectorAll(`[data-testid="${id}"]`);
      expect(els.length, id).toBe(1);
      expect(detail.contains(els[0]!), id).toBe(true);
    }
    expect(screen.getByTestId('hub-sec-bars').tagName).toBe('SECTION');
    // the status row says PAPER ONLY · LIVE OFF from the engine's own flag, keeps realized and unrealized apart, and links the 연구소 tabs
    const rs = screen.getByTestId('tr-research-status');
    expect(screen.getByTestId('tr-rs-verdict').textContent).toBe('PAPER ONLY · LIVE OFF');
    expect(rs.textContent).toContain('실현 (ver2 북');
    expect(rs.textContent).toContain('평가 (미실현 · 따로)');
    expect(rs.textContent).toContain('합산 안 함');
    const links = [...screen.getByTestId('tr-shortlist').querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(links).toEqual(expect.arrayContaining(['#lab=ledger', '#lab=live', '#lab=verify', '#hub-lab']));
    expect(screen.getByTestId('tr-shortlist').querySelectorAll('.tr-sl-row').length).toBeLessThanOrEqual(5);
    expect(screen.getByTestId('tr-summary').textContent).not.toContain('검증 완료');
    expect(screen.getByTestId('sr-dca').textContent).toContain('미보고');
    expect(screen.getByTestId('sr-dca').textContent).toContain('stage paper');
    expect(screen.getByTestId('hub-practice').textContent).toContain('복기 연습 기록');
    expect(container.querySelector('a[href="#replay"]')).toBeNull();
    expect(container.textContent).not.toMatch(/knn|k-nn|scenario|probab|시나리오|확률/i);
    expect(controlsIn(container, 'details, summary').length).toBe(0);
  });

  it('#replay is not a sub-screen any more: the hash changes nothing, the room stays and no control appears', async () => {
    const { container } = room();
    await waitFor(() => expect(screen.getByTestId('sr-table')).toBeTruthy());
    go('#replay');
    expect(screen.queryByTestId('hub-practice-screen')).toBeNull();
    expect(screen.queryByTestId('replay-trainer')).toBeNull();
    expect(screen.getByTestId('tr-src')).toBeTruthy();
    expect(screen.getByTestId('sr-panel')).toBeTruthy();
    expect(screen.getByTestId('lab-panel')).toBeTruthy();
    expect(screen.getByTestId('hub-practice').textContent).toContain('복기 연습 기록');
    expect(controlsIn(container, `button, ${CONTROLS}`).length).toBe(0);
  });

  it('a poll that fails after a good one keeps the zones on screen but says so, instead of passing cached data off as fresh', async () => {
    vi.useFakeTimers();
    try {
      let calls = 0;
      const api = srApi({ sr: vi.fn(async (s: string | null) => { if (s === null && ++calls > 1) throw new Error('연결 실패'); return srSnap(s); }) });
      room({ srApi: api });
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(screen.getByTestId('sr-table')).toBeTruthy();
      expect(screen.queryByTestId('sr-client-stale')).toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      const band = screen.getByTestId('sr-client-stale');
      expect(band.textContent).toContain('SR 스냅샷 갱신 실패 · 이전 값 표시 중');
      expect(band.textContent).toContain('연결 실패');
      expect(band.textContent).toContain('KST');
      expect(screen.getByTestId('sr-table')).toBeTruthy();
      expect(screen.getByTestId('tr-src-sr').textContent).toContain('2026-10-31 15:30 KST');
    } finally { vi.useRealTimers(); }
  });

  it('a symbol link in the SR section drives the chart from the hash and nothing else re-renders into a control', async () => {
    const api = srApi();
    const { container } = room({ srApi: api });
    await waitFor(() => expect(screen.getByTestId('sr-table')).toBeTruthy());
    go('#sr=ETHUSDT');
    await waitFor(() => expect(api.sr).toHaveBeenCalledWith('ETHUSDT'));
    await waitFor(() => expect(screen.getByTestId('sr-chart').dataset.ranges).toBe('eth'));
    expect(controlsIn(container, CONTROLS).length).toBe(0);
    expect(api.sr).toHaveBeenCalledWith(null);
    expect((api.sr as ReturnType<typeof vi.fn>).mock.calls.filter(([s]) => s === null).length).toBe(1);
  });

  it('status feed out, SR feed up: the SR card and badge say 상태 미확인, the zones still show; lab out: its card says so, SR unaffected', async () => {
    const statusDown = srApi({ sr: vi.fn(async (s: string | null) => srSnap(s, { room: null })) });
    const { unmount } = room({ srApi: statusDown });
    await waitFor(() => expect(screen.getByTestId('sr-table')).toBeTruthy());
    const srCard = screen.getByTestId('tr-src-sr');
    expect(srCard.className).toContain('warn');
    expect(srCard.querySelector('.hs-badge')!.textContent).toBe('PAPER ONLY · 상태 미확인');
    expect(srCard.textContent).toContain('응답 없음 · 시간 초과');
    expect(srCard.textContent).toContain('2026-10-31 15:30 KST');
    expect(screen.getByTestId('tr-src-lab').className).not.toContain('bad');
    unmount();
    room({ labApi: labApi({ summary: vi.fn(async () => { throw new Error('ECONNREFUSED'); }) }) });
    await waitFor(() => expect(screen.getByTestId('sr-table')).toBeTruthy());
    const labCard = await screen.findByTestId('tr-src-lab');
    await waitFor(() => expect(labCard.textContent).toContain('요약 서버 연결 오류'));
    expect(labCard.className).toContain('bad');
    expect(labCard.textContent).toContain('— 미보고');
    expect(labCard.textContent).not.toContain('ECONNREFUSED');
    expect(screen.getByTestId('tr-src-sr').querySelector('.hs-badge')!.textContent).toBe('PAPER ONLY');
    expect(screen.getByTestId('lab-panel').textContent).toContain('요약 서버 연결 오류');
  });

  it('a live flag from the room turns the badge red instead of hiding behind PAPER ONLY', async () => {
    const live = srApi({ sr: vi.fn(async (s: string | null) => { const snap = srSnap(s); return { ...snap, room: { ...snap.room!, paper: { ...snap.room!.paper, adaptiveLive: true } } }; }) });
    room({ srApi: live });
    await waitFor(() => expect(screen.getByTestId('sr-table')).toBeTruthy());
    expect(screen.getByTestId('sr-paper').textContent).toContain('라이브 플래그 감지');
    expect(screen.getByTestId('sr-paper').className).toContain('bad');
    expect(screen.getByTestId('tr-src-sr').className).toContain('bad');
  });
});

describe('내 바이낸스 in the Trading room', () => {
  it('is its own section, outside the workstream cards, and is not read on any other mode', async () => {
    const api = binanceApi();
    render(<HubPage modeKey="trading" mode={trading} now={T} error={null} loading={false} onRefresh={() => {}} generatedAt={STATUS.generated_at} labApi={labApi()} srApi={srApi()} binanceApi={api} />);
    await waitFor(() => expect(screen.getByTestId('bn-panel').dataset.state).toBe('ok'));
    const panel = screen.getByTestId('bn-panel');
    expect(panel.closest('[data-testid="tr-room"]')).toBeNull();
    expect(panel.closest('.hs-card, [data-testid="hub-sources"]')).toBeNull();
    for (const card of document.querySelectorAll('.hs-card')) expect(card.textContent).not.toContain('16,526.72');
    expect(panel.querySelectorAll('button, input, select, form, a[href]').length).toBe(0);
    cleanup();
    const ops = STATUS.modes.find((m) => m.id === 'ops')!;
    const api2 = binanceApi();
    render(<HubPage modeKey="ops" mode={ops} now={T} error={null} loading={false} onRefresh={() => {}} generatedAt={STATUS.generated_at} labApi={labApi()} srApi={srApi()} binanceApi={api2} />);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(api2.account).not.toHaveBeenCalled();
    expect(screen.queryByTestId('bn-panel')).toBeNull();
  });

  it('leads the room: the first content block right under the header, before the lead, the gates and every other section', async () => {
    room();
    await waitFor(() => expect(screen.getByTestId('bn-panel').dataset.state).toBe('ok'));
    const page = screen.getByTestId('hub-mode-trading');
    const kids = [...page.children];
    expect(kids[0]!.tagName).toBe('HEADER');
    // the view row (요약 · 연구소 tabs) is navigation, not content: 내 바이낸스 is the first block after it
    expect(kids[1]).toBe(screen.getByTestId('hub-trading-tabs'));
    expect(kids[2]).toBe(screen.getByTestId('bn-panel'));
    const panel = screen.getByTestId('bn-panel');
    for (const id of ['hub-lead', 'tr-room', 'hub-kpis', 'sr-panel', 'lab-panel']) {
      const el = screen.queryByTestId(id);
      if (el) expect(panel.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING, id).toBeTruthy();
    }
    expect(panel.compareDocumentPosition(screen.getByTestId('hub-lead')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(panel.compareDocumentPosition(page.querySelector('section[aria-label="주의"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(panel.querySelectorAll('button, input, select, form, a[href]').length).toBe(0);
  });
});

describe('원장 · 연구 증빙 (one section, two sources)', () => {
  it('with the paper engine reporting: its ledger part first, the 연구소 part second, one heading above both', async () => {
    const t = buildMerged();
    room({ mode: { ...trading, trading: t } });
    await waitFor(() => expect(screen.getByTestId('lab-panel').textContent).toContain('2026-11-01 17:00:00 KST'));
    const sec = screen.getByTestId('hub-ledger');
    expect(sec.querySelectorAll('.sec-title')).toHaveLength(1);
    expect(sec.querySelectorAll('h2')).toHaveLength(0);
    const parts = [...sec.querySelectorAll('.tr-part')];
    expect(parts.map((p) => p.getAttribute('data-source'))).toEqual(['paper-engine', 'lab-summary']);
    expect(parts[0]!.textContent).toContain('출처 · 페이퍼 엔진');
    expect(parts[0]!.textContent).toContain('검증 통과');
    expect(parts[1]!.textContent).toContain('출처 · 연구소 요약');
    expect(parts[1]!.textContent).toContain('인증 진행');
    expect(screen.queryAllByTestId('tr-ledger')).toHaveLength(1);
    expect(document.querySelectorAll('[data-testid="hub-ledger"]')).toHaveLength(1);
    expect(sec.querySelectorAll('button, details, summary, iframe')).toHaveLength(0);
  });
});

describe('연구소 inside the Trading room', () => {
  it('the view row: 요약 current by default, then the 연구소 tabs as hash links in order — no button, no tab role', async () => {
    room();
    const tabs = screen.getByTestId('hub-trading-tabs');
    const links = [...tabs.querySelectorAll('a')];
    expect(links.map((a) => a.textContent)).toEqual(['요약', '타점', '홈', '차트', 'OI 스캔', '장부', '페이퍼', '검증', '포지션 코치', '내 포지션']);
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['#', '#entry', '#lab=home', '#lab=chart', '#lab=oi', '#lab=ledger', '#lab=live', '#lab=verify', '#lab=coach', '#lab=positions']);
    expect(links[0]!.getAttribute('aria-current')).toBe('page');
    expect(tabs.querySelectorAll('button, [role="tab"]').length).toBe(0);
    await waitFor(() => expect(screen.getByTestId('bn-panel').dataset.state).toBe('ok'));
    expect(screen.getByTestId('hub-lead')).toBeTruthy();
    expect(screen.queryByTestId('trading-lab-view')).toBeNull();
  });
  it('#lab=oi shows the lab page in place of the 요약 and stops the 요약 reads; the room, its header and the rail stay', async () => {
    const lab = labApi(), bn = binanceApi();
    render(<HubPage modeKey="trading" mode={trading} now={T} error={null} loading={false} onRefresh={() => {}} generatedAt={STATUS.generated_at} labApi={lab} srApi={srApi()} binanceApi={bn} />);
    await waitFor(() => expect(screen.getByTestId('bn-panel').dataset.state).toBe('ok'));
    go('#lab=oi');
    const view = await screen.findByTestId('trading-lab-view');
    expect(view.dataset.seg).toBe('oi');
    expect(screen.queryByTestId('hub-lead')).toBeNull();
    expect(screen.queryByTestId('bn-panel')).toBeNull();
    expect(screen.queryByTestId('lab-panel')).toBeNull();
    expect(screen.getByTestId('hub-mode-trading').querySelector('header.ph h1')!.textContent).toBe(trading.name);
    const tabs = screen.getByTestId('hub-trading-tabs');
    expect(tabs.querySelector('a[aria-current="page"]')!.textContent).toBe('OI 스캔');
    // the lazy frame: a sentence while the relay is probed (no gateway in a test), never an empty frame, and the lab's PAPER ONLY word stays
    await waitFor(() => expect(screen.getByTestId('lab-embed-tools')).toBeTruthy());
    expect(within(screen.getByTestId('lab-embed-tools')).getByText('PAPER ONLY')).toBeTruthy();
    const labCalls = (lab.summary as ReturnType<typeof vi.fn>).mock.calls.length;
    const bnCalls = (bn.account as ReturnType<typeof vi.fn>).mock.calls.length;
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect((lab.summary as ReturnType<typeof vi.fn>).mock.calls.length).toBe(labCalls);
    expect((bn.account as ReturnType<typeof vi.fn>).mock.calls.length).toBe(bnCalls);
    // back to the 요약: 내 바이낸스 leads again
    go('');
    await waitFor(() => expect(screen.getByTestId('bn-panel')).toBeTruthy());
    expect(screen.queryByTestId('trading-lab-view')).toBeNull();
  });
  it('내 포지션 코칭 is read on the 요약 only once the account shows positions, pauses in a 연구소 view and resumes on 요약; never without positions', async () => {
    const cv = (await coachView()).view;
    const coachApi: BinanceCoachApi = { coach: vi.fn(async () => cv) };
    const bn = binanceApi();
    render(<HubPage modeKey="trading" mode={trading} now={T} error={null} loading={false} onRefresh={() => {}} generatedAt={STATUS.generated_at} labApi={labApi()} srApi={srApi()} binanceApi={bn} coachApi={coachApi} />);
    await waitFor(() => expect(screen.getByTestId('bn-panel').dataset.state).toBe('ok'));
    await waitFor(() => expect(screen.getAllByTestId(/^bn-coach-row-/).length).toBe(3));
    expect(coachApi.coach).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('bn-coach-note').textContent).toContain('내 포지션 코칭 (내 바이낸스 보유분)');
    // the 연구소 tab of the same name is the lab server's page — a different thing, named differently
    expect(within(screen.getByTestId('hub-trading-tabs')).getByText('포지션 코치')).toBeTruthy();
    go('#lab=coach');
    await screen.findByTestId('trading-lab-view');
    expect(screen.queryByTestId('bn-panel')).toBeNull();
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(coachApi.coach).toHaveBeenCalledTimes(1);
    go('');
    await waitFor(() => expect(screen.getAllByTestId(/^bn-coach-row-/).length).toBe(3));
    expect(coachApi.coach).toHaveBeenCalledTimes(2);
    cleanup();
    // no open position → the coach endpoint is never asked (no public FDV / candle reads for nothing)
    const empty: BinanceAccountView = { ...bnOk, data: { ...bnOk.data!, positions: [] } };
    const coachApi2: BinanceCoachApi = { coach: vi.fn(async () => cv) };
    render(<HubPage modeKey="trading" mode={trading} now={T} error={null} loading={false} onRefresh={() => {}} generatedAt={STATUS.generated_at} labApi={labApi()} srApi={srApi()} binanceApi={{ account: vi.fn(async () => empty) }} coachApi={coachApi2} />);
    await waitFor(() => expect(screen.getByTestId('bn-panel').dataset.state).toBe('ok'));
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(coachApi2.coach).not.toHaveBeenCalled();
    expect(screen.queryByTestId('bn-coach-note')).toBeNull();
  });
  it('#entry shows the room\'s own 타점 workspace in place of the 요약 (no frame, 요약 reads paused), the 타점 tab current; its folds are sr-folds, its links hashes', async () => {
    const entryApi: EntryApi = { entries: vi.fn(async () => entriesFixture()), fcv: vi.fn(async (s: string, tf: '1h' | '4h') => fcvFixture(s, tf)), wvp: vi.fn(async (s: string) => wvpFixture(s)) };
    const bn = binanceApi();
    const { container } = render(<HubPage modeKey="trading" mode={trading} now={T} error={null} loading={false} onRefresh={() => {}} generatedAt={STATUS.generated_at} labApi={labApi()} srApi={srApi()} binanceApi={bn} entryApi={entryApi} />);
    await waitFor(() => expect(screen.getByTestId('bn-panel').dataset.state).toBe('ok'));
    go('#entry=ARIA&tf=1h');
    const view = await screen.findByTestId('hub-entry');
    await screen.findByTestId('en-card-ARIA');
    expect(screen.queryByTestId('trading-lab-view')).toBeNull();
    expect(screen.queryByTestId('bn-panel')).toBeNull();
    expect(screen.queryByTestId('hub-sr')).toBeNull();
    expect(screen.getByTestId('hub-trading-tabs').querySelector('a[aria-current="page"]')!.textContent).toBe('타점');
    expect(entryApi.fcv).toHaveBeenCalledWith('ARIA', '1h');
    expect(controlsIn(container, `button, ${CONTROLS}`).length).toBe(0);
    for (const a of view.querySelectorAll('a[href]')) { const h = a.getAttribute('href')!; if (!h.startsWith('#')) { expect(h).toMatch(/^\/lab\/entry\?sym=/); expect(a.getAttribute('target')).toBe('_blank'); } }
    go('');
    await waitFor(() => expect(screen.getByTestId('bn-panel').dataset.state).toBe('ok'));
    expect(screen.queryByTestId('hub-entry')).toBeNull();
  });
  it('#lab=coach: the 포지션 코치 tab is current and the frame is asked for /lab/coach', async () => {
    room();
    await waitFor(() => expect(screen.getByTestId('bn-panel').dataset.state).toBe('ok'));
    go('#lab=coach');
    const view = await screen.findByTestId('trading-lab-view');
    expect(view.dataset.seg).toBe('coach');
    expect(screen.getByTestId('hub-trading-tabs').querySelector('a[aria-current="page"]')!.textContent).toBe('포지션 코치');
    expect(screen.queryByTestId('hub-ledger')).toBeNull();
  });
  it('the old page (#lab, #lab=home) and anything that is not a plain segment land on the gateway front page, never on a URL', async () => {
    room();
    go('#lab=https://evil.example/x');
    const view = await screen.findByTestId('trading-lab-view');
    expect(view.dataset.seg).toBe('home');
  });
});
