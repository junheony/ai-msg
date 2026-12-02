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
 * 미리보기 / 기술 세부 disclosures and the HUD's folded explanations (details.hud-why): they only unfold a read-only block
 * (the SR folds hold the stale archive and diagnostics that used to be dumped into the main view).
 */
// 2026-11-16: 「연구소 ▾」 목록과 피드의 묶음 행 접힘도 링크·읽기 펼침뿐이라 세지 않는다.
// 목업 2차 (2026-11-16): 머리의 새로고침 아이콘(읽기만 다시)과 「계좌·리스크 자세히」 접힘(tr-more)도 읽기 전용이라 세지 않는다.
const controlsIn = (root: Element, sel: string): Element[] => [...root.querySelectorAll(sel)].filter((e) => !e.closest('[data-testid="hub-sources"], [data-testid="bn-fills"]') && !e.matches('[data-testid="tr-refresh"]') && !(e.matches('details, summary') && e.closest('[data-testid="tr-detail"], [data-testid="tr-more"], [data-testid="tr-lab-menu"], .tg-group, details.sr-fold, details.hud-why, .tc')));

beforeEach(() => { window.location.hash = ''; localStorage.clear(); });
afterEach(cleanup);

describe('unified Trading room', () => {
  it('has zero control elements anywhere in hub-mode-trading, header included; every link is a hash or a new-tab read', async () => {
    const { container } = room();
    await waitFor(() => expect(screen.getByTestId('lab-panel').textContent).toContain('2026-11-01 17:00:00 KST'));
    const page = screen.getByTestId('hub-mode-trading');
    // 버튼은 머리의 새로고침 아이콘 하나뿐 (목업 2차 확정: 상태 읽기만 다시 — 주문·키·실전 켜기 없음)
    expect([...page.querySelectorAll('button')].map((b) => b.getAttribute('data-testid'))).toEqual(['tr-refresh']);
    expect([...page.querySelector('header.ph')!.querySelectorAll('button, a, input, select')].map((b) => b.getAttribute('aria-label'))).toEqual(['지금 새로고침']);
    expect(page.querySelector('header.ph')!.textContent).toContain('읽기 전용');
    expect(controlsIn(container, `button, ${CONTROLS}`).length).toBe(0);
    expect(container.querySelectorAll('[onclick], [onchange], [oninput]').length).toBe(0);
    const links = [...container.querySelectorAll('a[href]')];
    expect(links.length).toBeGreaterThan(5);
    for (const a of links) {
      const href = a.getAttribute('href')!;
      if (href.startsWith('#')) { expect(href).toMatch(/^#(hub-lab|lab=[a-z]+|flow|teardown|entry(=[A-Z0-9]+)?(&[a-z]=[^&#]*)*)?$/); continue; }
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
    // 새로고침 아이콘 하나만, 읽는 중엔 눌리지 않음
    expect(head.querySelectorAll('button').length).toBe(1);
    expect(head.querySelector<HTMLButtonElement>('[data-testid="tr-refresh"]')!.disabled).toBe(true);
    unmount();
    const ops = STATUS.modes.find((m) => m.id === 'ops')!;
    render(<HubPage modeKey="ops" mode={ops} now={T} error={null} loading={false} onRefresh={() => {}} generatedAt={STATUS.generated_at} labApi={labApi()} srApi={srApi()} />);
    expect(screen.getByRole('button', { name: '지금 새로고침' })).toBeTruthy();
  });

  it('the Lab source card: PAPER ONLY badge, KST time, link down to the one 엔진 · 원장 section; no SR / DCA card', async () => {
    room({ mode: { ...trading, trading: buildMerged() } });
    await waitFor(() => expect(screen.getByTestId('lab-panel').textContent).toContain('2026-11-01 17:00:00 KST'));
    const strip = screen.getByTestId('tr-src');
    const lab = within(strip).getByTestId('tr-src-lab');
    expect(within(strip).queryByTestId('tr-src-sr')).toBeNull();
    expect(strip.textContent).not.toContain('SR / DCA');
    expect(lab.querySelector('h4')!.textContent).toBe('Lab 연구 증빙');
    // one 원장 section: the paper engine's ledger and the 연구소 evidence under a single heading, each part named by its source
    const ledgerSec = screen.getByTestId('tr-summary');
    expect(ledgerSec.querySelectorAll('.sec-title')).toHaveLength(1);
    expect(ledgerSec.querySelector('.sec-title')!.textContent).toBe('엔진 · 원장');
    expect(ledgerSec.querySelectorAll('h2')).toHaveLength(0);
    expect(within(ledgerSec).getByTestId('lab-panel').dataset.source).toBe('lab-summary');
    expect(within(ledgerSec).getByTestId('lab-panel').textContent).toContain('출처 · 연구소 요약');
    expect(within(ledgerSec).getAllByTestId('tr-ledger')).toHaveLength(1);
    // 「모의 거래만」 표시는 화면 머리 한 곳(tr-paper-only)에만 — 엔진 · 원장 카드 안에는 다시 안 붙임
    expect(screen.getAllByTestId('lab-paper')).toHaveLength(1);
    expect(within(ledgerSec).queryByTestId('lab-paper')).toBeNull();
    expect(screen.getByTestId('tr-paper-only').contains(screen.getByTestId('lab-paper'))).toBe(true);
    expect([...document.querySelectorAll('.sec-title, h2')].map((e) => e.textContent)).not.toContain('원장');
    expect([...document.querySelectorAll('.sec-title, h2')].map((e) => e.textContent)).not.toContain('연구 증빙 · 원장과 검증');
    expect(lab.querySelector('.hs-badge')!.textContent).toBe('모의 거래만');
    expect(lab.textContent).toContain('원장 인증');
    expect(lab.textContent).not.toContain('/lab/api');
    expect(lab.textContent).toContain('2026-11-01 17:00 KST');
    expect(lab.textContent).toContain('정상');
    expect(lab.textContent).toContain('1개 · 1');
    expect(within(lab).getByRole('link').getAttribute('href')).toBe('#hub-lab');
    expect(document.getElementById('hub-lab')).toBe(screen.getByTestId('tr-summary'));
    expect(screen.getByTestId('lab-paper').textContent).toBe('모의 거래만 · 실전 꺼짐');
  });

  it('요약 order: 내 바이낸스 → 좋은자리 후보 → 연구 상태 (one status row + shortlist) → 전체 보기 fold → 증빙; the boards appear once, inside the fold', async () => {
    const { container } = room({ mode: { ...trading, trading: { ...buildMerged(), scoreboard: [{ id: 'ver2', name: 'ver2 페이퍼', pnl: '+$1', pnlTone: 'pos', win: null, open: null, updated: null, note: null }] } } });
    await waitFor(() => expect(screen.getByTestId('lab-panel').textContent).toContain('2026-11-01 17:00:00 KST'));
    const order = [...container.querySelectorAll('[data-testid]')].map((e) => e.getAttribute('data-testid'));
    const idx = (id: string) => { const i = order.indexOf(id); expect(i, id).toBeGreaterThanOrEqual(0); return i; };
    expect(idx('bn-panel')).toBeLessThan(idx('tr-summary'));
    expect(idx('tr-summary')).toBeLessThan(idx('tr-detail'));
    expect(idx('tr-summary')).toBeLessThan(idx('lab-panel')); // 엔진 · 원장 섹션 안
    expect(idx('lab-panel')).toBeLessThan(idx('tr-detail'));
    expect(idx('tr-research-status')).toBeLessThan(idx('tr-shortlist'));
    expect(idx('tr-shortlist')).toBeLessThan(idx('tr-detail'));
    const detail = screen.getByTestId<HTMLDetailsElement>('tr-detail');
    expect(detail.open).toBe(false);
    for (const id of ['hub-lead', 'hub-kpis', 'tr-scoreboard', 'tr-src', 'tr-room', 'tr-paper', 'hub-sec-bars']) {
      const els = container.querySelectorAll(`[data-testid="${id}"]`);
      expect(els.length, id).toBe(1);
      expect(detail.contains(els[0]!), id).toBe(true);
    }
    expect(screen.getByTestId('hub-sec-bars').tagName).toBe('SECTION');
    const rs = screen.getByTestId('tr-research-status');
    expect(screen.queryByTestId('tr-rs-verdict')).toBeNull(); // 같은 판정은 화면 머리 한 곳에만
    expect(screen.getByTestId('lab-paper').textContent).toBe('모의 거래만 · 실전 꺼짐');
    expect(rs.textContent).not.toContain('실현 (ver2 북'); // 합계는 첫 화면 카드 한 곳에서만
    expect(rs.textContent).toContain('엔진 확인');
    const links = [...screen.getByTestId('tr-shortlist').querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(links).toEqual(expect.arrayContaining(['#lab=ledger', '#lab=live', '#lab=verify', '#hub-lab']));
    expect(screen.getByTestId('tr-shortlist').querySelectorAll('.tr-sl-row').length).toBeLessThanOrEqual(5);
    expect(screen.getByTestId('tr-summary').textContent).not.toContain('검증 완료');
    expect(container.querySelector('a[href="#replay"]')).toBeNull();
    expect(container.textContent).not.toMatch(/knn|k-nn|scenario|probab|시나리오|확률/i);
    expect(controlsIn(container, 'details, summary').length).toBe(0);
  });

  it('복기 연습 기록 and the standalone SR / DCA panel are gone from the 요약; no link points at them; stored replay history is left alone', async () => {
    localStorage.setItem('deck.replay.history.v1', '[{"keep":"me"}]');
    const api = srApi();
    const { container } = room({ srApi: api });
    await waitFor(() => expect(screen.getByTestId('lab-panel').textContent).toContain('2026-11-01 17:00:00 KST'));
    for (const id of ['hub-practice', 'sr-panel', 'sr-table', 'sr-chart', 'sr-dca', 'tr-src-sr']) expect(screen.queryByTestId(id), id).toBeNull();
    expect(document.getElementById('hub-practice')).toBeNull();
    expect(document.getElementById('hub-sr')).toBeNull();
    expect(container.textContent).not.toContain('복기 연습 기록');
    expect(container.textContent).not.toContain('SR / DCA');
    expect(container.textContent).not.toContain('보관(오래됨)');
    expect(container.querySelector('a[href="#hub-practice"], a[href="#hub-sr"], a[href^="#sr="], a[href="#sr-all"]')).toBeNull();
    // the 요약 no longer reads the SR feed at all (the 타점 view does, for its chart bands)
    expect(api.sr).not.toHaveBeenCalled();
    expect(localStorage.getItem('deck.replay.history.v1')).toBe('[{"keep":"me"}]');
  });

  it('주의 is shown only when there are alerts — no empty zero-panel on the 요약', async () => {
    const { unmount } = room({ mode: { ...trading, alerts: [] } });
    expect(screen.getByTestId('hub-mode-trading').querySelector('section[aria-label="주의"]')).toBeNull();
    unmount();
    room({ mode: { ...trading, alerts: [{ level: 'warn', text: '테스트 경고', at: null }] } });
    expect(screen.getByTestId('hub-mode-trading').querySelector('section[aria-label="주의"]')).toBeTruthy();
  });

  it('#replay is not a sub-screen any more: the hash changes nothing, the room stays and no control appears', async () => {
    const { container } = room();
    await waitFor(() => expect(screen.getByTestId('lab-panel')).toBeTruthy());
    go('#replay');
    expect(screen.queryByTestId('hub-practice-screen')).toBeNull();
    expect(screen.queryByTestId('replay-trainer')).toBeNull();
    expect(screen.queryByTestId('hub-practice')).toBeNull();
    expect(screen.getByTestId('tr-src')).toBeTruthy();
    expect(screen.getByTestId('lab-panel')).toBeTruthy();
    expect(controlsIn(container, `button, ${CONTROLS}`).length).toBe(0);
  });

  it('lab out: its card says so', async () => {
    room({ labApi: labApi({ summary: vi.fn(async () => { throw new Error('ECONNREFUSED'); }) }) });
    const labCard = await screen.findByTestId('tr-src-lab');
    await waitFor(() => expect(labCard.textContent).toContain('요약 서버 연결 오류'));
    expect(labCard.className).toContain('bad');
    expect(labCard.textContent).toContain('— 미보고');
    expect(labCard.textContent).not.toContain('ECONNREFUSED');
    expect(screen.getByTestId('lab-panel').textContent).toContain('요약 서버 연결 오류');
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

  it('read-only guest: the owner account card is not drawn and Binance is never read', async () => {
    const api = binanceApi();
    render(<HubPage modeKey="trading" mode={trading} now={T} error={null} loading={false} onRefresh={() => {}} generatedAt={STATUS.generated_at} labApi={labApi()} srApi={srApi()} binanceApi={api} readOnlyGuest />);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(api.account).not.toHaveBeenCalled();
    expect(screen.queryByTestId('bn-panel')).toBeNull();
  });

  it('leads the room: the first content block right under the header, before the lead, the gates and every other section', async () => {
    room();
    await waitFor(() => expect(screen.getByTestId('bn-panel').dataset.state).toBe('ok'));
    const page = screen.getByTestId('hub-mode-trading');
    const kids = [...page.children];
    expect(kids[0]!.tagName).toBe('HEADER');
    // the view row (요약 · 연구소 tabs) is navigation, not content: 내 바이낸스 is the first block after it — only the one-line
    // read-failure note may sit between (2026-11-15 P0 2차; this fixture has no paper-engine block, so no 결론 줄 — next test)
    expect(kids[1]).toBe(screen.getByTestId('hub-trading-tabs'));
    // 목업 2차: 이 픽스처엔 페이퍼 엔진 블록이 없어 첫 화면 묶음(tr-glance)도 없다 — 접힌 「계좌·리스크 자세히」 안의 내 바이낸스가 첫 블록
    expect(kids.slice(2, 4).filter((k) => k.getAttribute('data-testid') !== 'tr-fetch-err')[0]).toBe(screen.getByTestId('tr-more'));
    expect(screen.getByTestId('tr-more').contains(screen.getByTestId('bn-panel'))).toBe(true);
    const panel = screen.getByTestId('bn-panel');
    for (const id of ['hub-lead', 'tr-room', 'hub-kpis', 'lab-panel']) {
      const el = screen.queryByTestId(id);
      if (el) expect(panel.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING, id).toBeTruthy();
    }
    expect(panel.compareDocumentPosition(screen.getByTestId('hub-lead')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const attention = page.querySelector('section[aria-label="주의"]');
    if (attention) expect(panel.compareDocumentPosition(attention) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(panel.querySelectorAll('button, input, select, form, a[href]').length).toBe(0);
  });
  it('머리 (2026-12-03 오너: 헤드라인 뺌): 탭 바로 아래는 모의 표시 배지 한 줄뿐, 내 바이낸스는 그다음', async () => {
    room({ mode: { ...trading, trading: buildMerged() } });
    await waitFor(() => expect(screen.getByTestId('bn-panel').dataset.state).toBe('ok'));
    const kids = [...screen.getByTestId('hub-mode-trading').children];
    expect(kids[1]).toBe(screen.getByTestId('hub-trading-tabs'));
    // 결론 줄(헤드라인)은 없다 — 배지 하나가 머리
    expect(kids[2]).toBe(screen.getByTestId('tr-head'));
    expect(kids[2]!.contains(screen.getByTestId('tr-paper-only'))).toBe(true);
    expect(screen.queryByTestId('tr-say')).toBeNull();
    expect(screen.queryByTestId('hud-tab')).toBeNull();
    // 읽기 실패 한 줄(이 픽스처에선 위험·홀드)이 결론 바로 아래, 그다음 내 바이낸스
    expect(kids[3]).toBe(screen.getByTestId('tr-fetch-err'));
    // 목업 2차: 그다음 첫 화면 묶음(총 자산 · 리스크 게이지 · 모의 거래 라이브), 예전 카드는 그 아래 접힘
    expect(kids[4]).toBe(screen.getByTestId('tr-glance'));
    expect(kids[5]).toBe(screen.getByTestId('tr-more'));
    expect(screen.getByTestId('hub-mode-trading').textContent).not.toContain('모의 거래만 돌아요');
    expect(screen.getByTestId('hub-mode-trading').textContent).not.toContain('정하실 일 없어요');
    expect(screen.getAllByTestId('tr-paper-only')).toHaveLength(1);
    expect(screen.getAllByTestId('lab-paper')).toHaveLength(1);
    expect(screen.getByTestId('lab-paper').textContent).toBe('모의 거래만 · 실전 꺼짐');
  });
});

describe('엔진 · 원장 (one section: engine row, ledger part, lab part)', () => {
  it('with the paper engine reporting: its ledger part first, the 연구소 part second, one heading above both', async () => {
    const t = buildMerged();
    room({ mode: { ...trading, trading: t } });
    await waitFor(() => expect(screen.getByTestId('lab-panel').textContent).toContain('2026-11-01 17:00:00 KST'));
    const sec = screen.getByTestId('hub-ledger');
    expect(screen.getByTestId('tr-summary').querySelectorAll('.sec-title')).toHaveLength(1);
    expect(sec.querySelectorAll('h2')).toHaveLength(0);
    const parts = [...sec.querySelectorAll('.tr-part')];
    expect(parts.map((p) => p.getAttribute('data-source'))).toEqual(['paper-engine', 'lab-summary']);
    expect(parts[0]!.textContent).toContain('출처 · 페이퍼 엔진');
    expect(parts[0]!.textContent).toContain('검증 통과');
    expect(parts[1]!.textContent).toContain('출처 · 연구소 요약');
    expect(parts[1]!.textContent).toContain('인증 진행');
    expect(screen.queryAllByTestId('tr-ledger')).toHaveLength(1);
    expect(document.querySelectorAll('[data-testid="hub-ledger"]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-testid="tr-summary"]')).toHaveLength(1);
    expect(sec.querySelectorAll('button, iframe, input, select')).toHaveLength(0);
    // 접힘(최근 원장 기록)만 허용 — 닫힌 채 시작, 주문·승인 조작 없음
    for (const d of sec.querySelectorAll('details')) { expect((d as HTMLDetailsElement).open).toBe(false); expect(d.querySelector(':scope > summary')).not.toBeNull(); }
  });
});

describe('연구소 inside the Trading room', () => {
  it('the view row: 요약 current by default, then the 연구소 tabs as hash links in order — no button, no tab role', async () => {
    room();
    const tabs = screen.getByTestId('hub-trading-tabs');
    const links = [...tabs.querySelectorAll('a')];
    expect(links.map((a) => a.textContent)).toEqual(['요약', '타점', '실시간 플로우 감시', '운전 역분해', '홈', '차트', 'OI 스캔', '장부', '페이퍼', '검증', '포지션 코치', '내 포지션']);
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['#', '#entry', '#flow', '#teardown', '#lab=home', '#lab=chart', '#lab=oi', '#lab=ledger', '#lab=live', '#lab=verify', '#lab=coach', '#lab=positions']);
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
    expect(within(screen.getByTestId('lab-embed-tools')).getByText('모의 거래만')).toBeTruthy();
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
    const entryApi: EntryApi = { entries: vi.fn(async () => entriesFixture()), fcv: vi.fn(async (s: string, tf: '1h' | '4h') => fcvFixture(s, tf)), wvp: vi.fn(async (s: string) => wvpFixture(s)), cycle: vi.fn(async (s: string) => ({ symbol: s, cycle: null })) };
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
