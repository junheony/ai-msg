// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { quantSection, quantText } from './quantText';
import { HubPage, NexusHeadPills, headlineOf, kpisOf, ownFacts } from './HubPage';
import { TabTopProvider } from './controls/TabNext';
import { HubOverview } from './HubOverview';
import { hubStatusFixture } from './__fixtures__/status';
import { ownerSnapshotSections } from '../../server/hub/quantOwnerSnapshot';
import type { HubSection } from '../../shared/hub-types';

// The two Trading panels have their own tests (sr/SrPanel.test.tsx, lab/LabPanel.test.tsx, TradingRoom.test.tsx); the
// page test only needs their frames. `paperBadge` is pure and the source strip uses it, so the real one stays.
vi.mock('./lab/LabPanel', () => ({ LabPanel: () => <section data-testid="lab-panel" /> }));
vi.mock('./sr/SrPanel', async () => ({ ...(await vi.importActual<typeof import('./sr/SrPanel')>('./sr/SrPanel')), SrPanel: () => <section data-testid="sr-panel" /> }));
// The report cards read their own index; the page test only checks where they sit.
vi.mock('./quantReports/QuantReports', async () => ({ ...(await vi.importActual<typeof import('./quantReports/QuantReports')>('./quantReports/QuantReports')), QuantReportCards: () => <section data-testid="quant-report-cards" /> }));
// The page's own Trading reads never touch the network in this test.
const quiet = { labApi: { summary: async () => { throw new Error('offline'); } }, srApi: { sr: async () => { throw new Error('offline'); }, klines: async () => [] }, binanceApi: { account: async () => { throw new Error('offline'); } } };

const T = Date.parse('2026-10-30T13:00:00Z');
const STATUS = hubStatusFixture(T);
const mode = (id: string) => STATUS.modes.find((m) => m.id === id)!;
const page = (id: string, extra: Partial<Parameters<typeof HubPage>[0]> = {}) => render(<HubPage modeKey={id as never} mode={mode(id)} now={T} error={null} loading={false} onRefresh={() => {}} generatedAt={STATUS.generated_at} {...quiet} {...extra} />);

afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

it('uses approval wording and readable percentages without changing token symbols or PAPER ONLY', () => {
  expect(quantText('오너 OK 대기 · V1 V2 · +23.6bp · 4bp')).toBe('오너 승인 대기 · 고정 방식 변동 방식 · +0.236% · 0.04%');
  expect(quantText('GWEI BILL XRP OKX PAPER ONLY')).toBe('GWEI BILL XRP OKX PAPER ONLY');
  expect(quantText('−5bp')).toBe('−0.05%');
  expect(quantText('1,234.5bp · -0.5 bp · +1,000bp')).toBe('12.345% · -0.005% · +10%');
  expect(quantText('화면 합치기 (#25) · PR #123')).toBe('화면 합치기 · 변경안');
  expect(quantText('한 IOC 시험')).toBe('한 즉시 체결 시험');
  expect(quantText('IOC 손익')).toBe('즉시 체결 손익');
  expect((quantSection({ kind: 'table', title: '남은 결정', open: true, columns: ['ID', '결정', '상태', '갱신 시각'], rows: [['between_entry_live', '사이 진입 라이브', '오너 승인 대기', '12-06 17:35']] }) as Extract<HubSection, { kind: 'table' }>).rows[0]?.[0]).toBe('between_entry_live');

});

describe('HubPage template', () => {
  it('QUANT: schema v2 dates, trial intervals, unknown metrics, and result periods survive the full page', () => {
    const at = '2026-12-06T17:30:00+09:00';
    const snapshot = { schema_version: 2, source_observed_at: at, tabs: [{ tab: 'now', sections: [
      { id: 'engines', kind: 'engine_cards', asof: at, summary_ko: '각 계정의 마지막 관측 결과', items: [
        { key: 'han', mode: 'live', source_ok: true, state: '돌아가는 중', state_ok: true, state_observed_at: at, last_heartbeat_at: at, today_date_kst: '2026-12-06', today: 100, total: 500, trial: { today_pnl: -947, historical_pnl: -2680, currency: 'KRW', from: '2026-12-04T01:12:15+09:00', to: '2026-12-04T21:37:35+09:00' } },
        { key: 'cheon', mode: 'paper', source_ok: false, state: '돌아가는 중', state_ok: true, state_observed_at: at, last_heartbeat_at: at, today_date_kst: '2026-11-21', today: -1234, total: 1000 },
      ] },
      { id: 'aws', kind: 'table', title: 'AWS 수집 상태', asof: at, rows: [{ exchange: '빗썸', today_gap_seconds: null, gap: '0' }, { exchange: '업비트', today_gap_seconds: 0, gap: '확인 불가' }] },
      { id: 'archive_nodes', kind: 'table', title: '보관 서버', asof: at, summary_ko: '접속하지 못한 서버는 측정값이 없으며 수집 관측 시각을 다시 확인해야 합니다', rows: [{ chain: 'ETH', lag_blocks: null, disk_used_pct: null, lag: '0', disk: '0%' }] },
      { id: 'today_results', kind: 'tiles', title: '오늘 결과', asof: at, summary_ko: '측정 구간별 결과', items: [{ label: '한 결과', missing: true, value: 123, note_ko: '다시 읽어야 해요\n숨긴 설명', note: 'old note', period_from: '2026-12-04T01:12:15+09:00', period_to: '2026-12-04T21:37:35+09:00' }] },
    ] }] };
    const mapped = ownerSnapshotSections(snapshot, Date.parse(at), [], () => ({ kind: 'text', title: '디떱봇', body: '확인 불가' }))!;
    page('quant', { now: Date.parse(at), mode: { ...mode('quant'), page: { headline: '', decision: '', kpis: [], sections: mapped.sections } } });
    const han = screen.getByRole('article', { name: '한' });
    expect(han.textContent).toContain('실계좌');
    expect(han.textContent).not.toContain('PAPER ONLY');
    expect(screen.getByText('시험 구간 12/4 01:12–21:37').closest('details')).toBeNull();
    expect(screen.getByText('−947원').closest('details')).toBeNull();
    expect(screen.getByText('−2,680원').closest('details')?.open).toBe(false);
    const cheon = screen.getByRole('article', { name: '천억' });
    expect(cheon.querySelector('.qo-main dt')?.textContent).toBe('마지막 기록 2026-11-21');
    expect(cheon.querySelector('.qo-main dd')?.textContent).toBe('−1,234원');
    expect(cheon.textContent).toContain('PAPER ONLY');
    expect(cheon.querySelector('.qo-state')?.textContent).not.toBe('돌아가는 중');
    expect(screen.getByTestId('quant-collection').textContent).toContain('측정 불가');
    expect(screen.getByTestId('quant-collection').textContent).toContain('공백 없음');
    const archive = screen.getByTestId('hub-sec-cards');
    expect([...archive.querySelectorAll('dd')].map((dd) => dd.textContent)).toEqual(['—', '—']);
    expect(archive.querySelector('.qo-caption')?.textContent).toContain('접속하지 못한 서버');
    expect(archive.querySelector('.sec-about')).toBeNull();
    const result = screen.getByTestId('quant-result-tiles');
    expect(result.textContent).toContain('측정 구간별 결과');
    expect(result.textContent).toContain('읽기 실패');
    expect(result.textContent).not.toMatch(/123|old note|숨긴 설명/);
    expect(result.querySelector('.qo-tile-period')?.textContent).toContain('01:12');
    expect(result.textContent).toContain('다시 읽어야 해요');
  });
  it('QUANT: keeps current sections in source order and moves only closed history groups to the final fold', () => {
    const base = mode('ops');
    const accounts = { kind: 'cards' as const, title: '우리 계정 3개', items: ['한', '천억', 'OKX'].map((title) => ({ title, sub: 'PAPER ONLY', rows: [{ label: '오늘 손익', value: title === '한' ? '+16,777원' : '확인 불가' }] })) };
    const aws = { kind: 'cards' as const, title: 'AWS 수집 상태', items: [{ title: '빗썸', rows: [{ label: '수집 종목', value: '100개' }] }] };
    const row = { label: '아주 긴 디떱봇 실계좌 관측 이름', exchange: '빗썸', n7: -1234567890, y: null, syms: '', seen: '', days: [] };
    const bots = { kind: 'table' as const, title: '원본 친구봇', columns: [], rows: [], bots: { period: '7일', range: '', total: -1234567890, rows: [row], check: { ok: true, total: -1234567890, rowSum: -1234567890, diff: 0 } } };
    const old = { kind: 'group' as const, title: '지난 자료', open: false, sections: [{ kind: 'text' as const, title: 'G1-G2 판정 근거', body: 'C3 E2 R/P IOC', open: true }] };
    const nodes = { kind: 'cards' as const, title: '보관 서버', open: true, items: [{ title: '수집 보관', rows: [{ label: '저장량', value: '23' }] }] };
    const tiles = { kind: 'kvgrid' as const, title: '오늘 결과', open: true, rows: [{ label: '손익', value: '+900원', desc: 'C3 IOC 한 줄 설명\n숨길 둘째 줄' }] };
    const pending = { kind: 'table' as const, title: '정할 일', open: true, columns: ['항목'], rows: [['확인할 내용']] };
    render(<HubPage modeKey={'quant' as never} mode={{ ...base, id: 'quant', name: 'QUANT', alerts: [], page: { headline: 'G1-G2', decision: '실거래 시작', kpis: [{ label: '중복', value: '10' }], sections: [accounts, bots, aws, old, nodes, tiles, pending] } }} now={T} error={null} loading={false} onRefresh={() => {}} generatedAt={STATUS.generated_at} {...quiet} />);
    const a = screen.getByTestId('quant-accounts'), f = screen.getByTestId('quant-friends'), c = screen.getByTestId('quant-collection');
    expect(a.compareDocumentPosition(f) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(f.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(a.querySelectorAll('article')).toHaveLength(3);
    expect(a.textContent).toContain('+16,777원');
    expect(screen.getByTestId('quant-next-fold').hasAttribute('open')).toBe(false);
    const detail = screen.getByTestId('quant-detail-fold');
    expect(detail.hasAttribute('open')).toBe(false);
    const result = screen.getByTestId('quant-result-tiles');
    const node = screen.getByTestId('hub-sec-cards');
    const decision = screen.getByTestId('hub-sec-table');
    expect(c.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(node.compareDocumentPosition(result) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(result.compareDocumentPosition(decision) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(decision.compareDocumentPosition(detail) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(result.closest('details')).toBeNull();
    expect(decision.hasAttribute('open')).toBe(true);
    expect(result.textContent).toContain('매도 방식 검증 즉시 체결 한 줄 설명');
    expect(document.body.textContent).not.toContain('숨길 둘째 줄');
    expect(detail.contains(screen.getByTestId('hub-sec-text'))).toBe(true);
    expect(document.body.textContent).not.toMatch(/G1|G2|C3|E2|R\/P|IOC/);
    expect(screen.queryByTestId('hub-kpis')).toBeNull();
    expect(screen.queryByTestId('hub-lead')).toBeNull();
    expect(screen.getAllByRole('button', { name: '지금 새로고침' })).toHaveLength(1);
  });
  it('QUANT: absent readings keep all three accounts with 확인 불가 and PAPER ONLY', () => {
    page('quant', { mode: { ...mode('quant'), page: { headline: 'x', decision: 'x', kpis: [], sections: [] } } });
    const accounts = screen.getByTestId('quant-accounts');
    expect(accounts.querySelectorAll('article')).toHaveLength(3);
    expect(accounts.textContent).toContain('한');
    expect(accounts.textContent).toContain('천억');
    expect(accounts.textContent).toContain('OKX');
    expect(accounts.textContent).toContain('확인 불가');
    expect(accounts.textContent).toContain('PAPER ONLY');
  });
  it('QUANT: a missing friends section is shown once in its supplied position', () => {
    const accounts = { kind: 'cards' as const, title: '우리 계정', open: true, items: [{ title: '한', rows: [{ label: '오늘 손익', value: '확인 불가' }] }] };
    const missing = { kind: 'text' as const, title: '디떱봇', body: '확인 불가', open: true };
    const aws = { kind: 'cards' as const, title: 'AWS 수집 상태', open: true, items: [] };
    page('quant', { mode: { ...mode('quant'), page: { headline: '', decision: '', kpis: [], sections: [accounts, missing, aws] } } });
    const friends = screen.getAllByTestId('quant-friends');
    expect(friends).toHaveLength(1);
    expect(friends[0]!.textContent).toContain('확인 불가');
    expect(screen.getByTestId('quant-accounts').compareDocumentPosition(friends[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(friends[0]!.compareDocumentPosition(screen.getByTestId('quant-collection')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it('QUANT: 리포트 카드는 첫 화면이 아니라 「지난 자료」 접힘 안에 — 결론이 맨 위 (2026-11-16 디자이너 NO 7.2)', () => {
    const base = mode('ops');
    const old = { kind: 'group' as const, title: '지난 자료 · 기록 2개', open: false, sections: [{ kind: 'text' as const, title: '옛 기록', body: 'x', open: false }] };
    render(<HubPage modeKey={'quant' as never} mode={{ ...base, id: 'quant' as const, alerts: [], page: { headline: '결론 한 문장', decision: '정하실 일 없음', kpis: [], sections: [old] as never } }} now={T} error={null} loading={false} onRefresh={() => {}} generatedAt={STATUS.generated_at} {...quiet} />);
    const cards = screen.getAllByTestId('quant-report-cards');
    expect(cards).toHaveLength(1);
    const card = cards[0]!;
    const fold = card.closest('details')!;
    expect(fold.textContent).toContain('지난 자료');
    expect(fold.hasAttribute('open')).toBe(false);
    expect(screen.getByTestId('quant-accounts').compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it('QUANT: 친구 봇 표에 카드 자료(bots)가 있으면 카드만 그린다 — 같은 봇을 표와 카드로 두 번 보이지 않게', () => {
    const base = mode('ops');
    const row = { label: 'a봇', exchange: '빗썸', n7: 300, y: 10, syms: 'BTC', seen: '—', days: [100, 200] };
    const bots = { kind: 'table' as const, title: '친구 봇 2개 · 7일 합계 +500원', open: true, columns: ['봇', '7일'], rows: [['a봇', '+300원'], ['b봇', '+200원'], ['합계', '+500원']], sum: [2],
      bots: { period: '7일', range: '11-09~11-15', total: 500, rows: [row, { ...row, label: 'b봇', n7: 200 }], check: { ok: true, total: 500, rowSum: 500, diff: 0 } } };
    render(<HubPage modeKey={'quant' as never} mode={{ ...base, id: 'quant' as const, alerts: [], page: { headline: 'x', decision: '정하실 일 없음', kpis: [], sections: [bots] as never } }} now={T} error={null} loading={false} onRefresh={() => {}} generatedAt={STATUS.generated_at} {...quiet} />);
    expect(screen.getByTestId('qf-total').textContent).toBe('+500원');
    expect(screen.getAllByTestId('qf-bot')).toHaveLength(2);
    expect(document.querySelector('table')).toBeNull();
    expect(document.body.textContent!.split('a봇').length - 1).toBe(1);
  });
  it('leads with the headline and the decision, then the KPIs and 주의', () => {
    page('ops');
    expect(screen.getAllByRole('button', { name: '지금 새로고침' })).toHaveLength(1); // QUANT 밖은 헤더 새로고침 그대로
    expect(document.querySelector('.ph')!.textContent).toContain('마지막 활동');
    // r11: OPS 의 결론 줄은 맨 위(머리 칸보다 앞)
    const lead = screen.getByTestId('ops-verdict');
    expect(lead.className).toContain('warn');
    expect(document.querySelector('.ph')!.compareDocumentPosition(lead) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByTestId('hub-kpis').classList.contains('kpis-strip')).toBe(true);
    expect(lead.textContent).toContain('프린터 4대 중 3대 가동 · sub1 정지');
    expect(lead.textContent).toContain('다음 결정');
    expect(lead.textContent).toContain('sub1 전원·네트워크 확인');
    const kpis = screen.getByTestId('hub-kpis').querySelectorAll('.kpi');
    expect(kpis.length).toBe(2);
    expect(kpis[0]!.className).toContain('warn');
    expect(kpis[1]!.textContent).toBe('큐2건');
    const att = screen.getByRole('list', { name: '주의' });
    expect(att.textContent).toContain('sub1 하트비트 정지 · 12분 전');
    expect(att.textContent).toContain('→ sub1 전원·네트워크 확인');
    expect(att.textContent).toContain('12분 전');
  });

  it('r12: OPS 가동 프린터는 결론 줄 오른쪽 56px 고리 하나뿐이고 KPI 상자에 또 없다', () => {
    const base = mode('ops');
    page('ops', { mode: { ...base, page: { ...base.page!, kpis: [{ label: '오늘 거래량', value: '$1' }, { label: '가동 프린터', value: '2/4' }] } } });
    const verdict = screen.getByTestId('ops-verdict');
    expect(verdict.querySelector('.gm-ring.s56')).not.toBeNull();
    expect(document.querySelectorAll('.gm-ring')).toHaveLength(1);
    const kpis = screen.getByTestId('hub-kpis').querySelectorAll('.kpi');
    expect(kpis).toHaveLength(1);
    expect(screen.getByTestId('hub-kpis').textContent).not.toContain('가동 프린터');
  });

  it('a table section right-aligns numeric columns and colours status words; an empty table says so', () => {
    page('ops');
    const table = screen.getByTestId('hub-sec-table');
    expect(table.hasAttribute('open')).toBe(true);
    const cells = table.querySelectorAll('tbody td');
    expect(cells[2]!.className).toContain('n');
    expect(cells[1]!.className).toContain('st-ok');
    expect(cells[4]!.className).toContain('st-warn');
    expect(cells[10]!.className).toContain('st-bad');
    expect(table.querySelector('.cnt')!.textContent).toBe('4');
    cleanup();
    page('quant');
    expect(screen.getByTestId('hub-sec-table').textContent).toContain('자료 없음');
  });

  it('a section added above does not remount the ones below (an opened or closed section keeps its state)', () => {
    const ops = mode('ops');
    const props = { modeKey: 'ops' as never, now: T, error: null, loading: false, onRefresh: () => {}, generatedAt: STATUS.generated_at, ...quiet };
    const r = render(<HubPage {...props} mode={ops} />);
    fireEvent.click(screen.getByTestId('hub-sec-table').querySelector('summary')!);
    expect(screen.getByTestId('hub-sec-table').hasAttribute('open')).toBe(false);
    const added = { ...ops, page: { ...ops.page!, sections: [{ kind: 'text' as const, title: '새 섹션', open: true, body: 'x' }, ...ops.page!.sections] } };
    r.rerender(<HubPage {...props} mode={added} />);
    expect(screen.getByTestId('hub-sec-text')).toBeTruthy();
    expect(screen.getByTestId('hub-sec-table').hasAttribute('open')).toBe(false);
  });

  it('KPI tiles carry the full label and value as a tooltip', () => {
    page('ops');
    const k = screen.getByTestId('hub-kpis').querySelectorAll('.kpi')[1]!;
    expect(k.querySelector('.l')!.getAttribute('title')).toBe('큐');
    expect(k.querySelector('.v')!.getAttribute('title')).toBe('2건');
  });

  it('원본 보기 mounts the sandboxed frame only once opened; the sandbox allows no forms', () => {
    page('quant');
    const raw = screen.getByTestId('hub-sec-raw');
    expect(raw.hasAttribute('open')).toBe(false);
    expect(raw.querySelector('iframe')).toBeNull();
    fireEvent.click(raw.querySelector('summary')!);
    const frame = raw.querySelector('iframe')!;
    expect(frame.getAttribute('src')).toBe('/hub/p/quant/');
    expect(frame.getAttribute('sandbox')).toContain('allow-scripts');
    expect(frame.getAttribute('sandbox')).not.toContain('allow-forms');
    expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer');
    fireEvent.click(raw.querySelector('summary')!);
    expect(raw.querySelector('iframe')).toBeNull();
  });

  it('an outside 원본 is a new-tab link, never a frame', () => {
    // (was asserted on the NEXUS fixture; NEXUS no longer has a 원본 section — the dashboard itself is the body, see below)
    const ops = mode('ops');
    page('ops', { mode: { ...ops, page: { headline: 'OPS 응답 없음', decision: '확인', kpis: [], sections: [{ kind: 'raw', title: '원본 보기', href: 'http://ops.example/' }] } } });
    const raw = screen.getByTestId('hub-sec-raw');
    fireEvent.click(raw.querySelector('summary')!);
    expect(raw.querySelector('iframe')).toBeNull();
    const a = raw.querySelector('a')!;
    expect(a.getAttribute('href')).toBe('http://ops.example/');
    expect(a.getAttribute('target')).toBe('_blank');
    expect(a.getAttribute('rel')).toContain('noopener');
  });

  it('NEXUS: the dashboard itself is the body (owner 2026-11-08 23:00: 그냥 안에 똑같이 넣어줘); the hub summary lives INSIDE it at `/` (NexusOverview, owner 2026-11-09 01:55: 이전 요약 어디갔어) so the template draws no second lead/kpis/주의; one header with the collector head pills', () => {
    const m = mode('nexus');
    page('nexus', { mode: { ...m, nexus: { head: { armed_n: 0, kill: false, gap_age_s: 28, failed_nexus: 3, failed_all: 13 } } as never } });
    expect(document.querySelector('iframe')).toBeNull();
    expect(screen.queryByTestId('hub-sec-raw')).toBeNull();
    expect(screen.queryByTestId('hub-lead')).toBeNull();
    expect(screen.queryByTestId('hub-kpis')).toBeNull();
    expect(screen.queryByText('주의')).toBeNull();
    expect(document.querySelectorAll('.ph').length).toBe(1);
    expect(screen.getByTestId('hub-sources').textContent).toContain('nexus시간 초과');
    const head = screen.getByTestId('nexus-head').textContent!;
    // 고장 3 (전체 13) → 빨간 알약 없음, 끝에 회색 작은 '시스템' 링크(제목에 수, 2026-11-10 오너)
    expect(head).not.toContain('고장');
    expect(screen.getByTestId('nexus-head').querySelector('.nx-hd.bad')).toBeNull();
    const sys = screen.getByTestId('nexus-head-sys');
    expect(sys.textContent).toBe('시스템');
    expect(sys.getAttribute('href')).toBe('/?hub=nexus&nx=/sys');
    expect(sys.getAttribute('title')).toContain('NEXUS 유닛 고장 3 · 서버 전체 13');
    expect(head).toContain('정상 · 수집 28초 전 · KILL 꺼짐 · 무장 0');
    expect(head).toContain('수집 28초 전');
    expect(head).toContain('KILL 꺼짐');
    expect(head).toContain('무장 0');
  });

  it('NEXUS head: a stale home snapshot is a small amber 지연 badge, not a red 홈 멈춤 pill; fresh → no badge (2026-11-10)', () => {
    const head = { armed_n: 0, kill: false, gap_age_s: 28, failed_nexus: 0, failed_all: 0 };
    const now = Date.parse('2026-11-10T01:00:00Z');
    const { container, unmount } = render(<NexusHeadPills head={head as never} ts="2026-11-09T06:00:00Z" now={now} />);
    expect(container.querySelector('.nx-lag')?.textContent).toBe('지연 19시간');
    expect(container.querySelector('.nx-hd.bad')).toBeNull();
    unmount();
    const fresh = render(<NexusHeadPills head={head as never} ts="2026-11-10T00:59:50Z" now={now} />);
    expect(fresh.container.querySelector('.nx-lag')).toBeNull();
  });

  it('bars scale to the largest magnitude and mark negatives; lists, kv and text render their rows', () => {
    page('trading');
    // 목업 2차 (2026-11-16): 트레이딩 머리에서 「모의 거래만」 태그를 뺐다 — 실전(LIVE)일 때만 보인다
    expect(document.querySelector('.ph .hub-tag')).toBeNull();
    const bars = screen.getByTestId('hub-sec-bars').querySelectorAll('.bar .tr i');
    expect((bars[0] as HTMLElement).style.width).toBe('100%');
    expect((bars[1] as HTMLElement).style.width).toBe('34%');
    expect(bars[1]!.className).toBe('neg');
    cleanup();
    page('game');
    expect(screen.getByTestId('hub-sec-list').querySelectorAll('li').length).toBe(2);
    cleanup();
    page('msg');
    expect(screen.getByTestId('hub-sec-kv').textContent).toContain('abc123');
    cleanup();
    localStorage.setItem('deck.hubVideoProject.v2', 'studio'); // the engineering-shorts tab
    page('video');
    expect(screen.getByTestId('hub-sec-text').querySelector('pre')!.textContent).toBe('첫 줄\n둘째 줄');
    // 탭 개편 1차: 영상 opens with TabFocus (above the page body), never a second headline in the body
    expect(screen.queryByTestId('hub-lead')).toBeNull();
    expect(screen.queryByTestId('hub-kpis')).toBeNull();
  });

  it('영상 · 공학 영상 보관함: the mode headline is the one conclusion (tab-say), its KPIs are the numbers, and sections start folded', () => {
    localStorage.setItem('deck.hubVideoProject.v2', 'studio');
    const m = mode('video');
    const own = { ...m, ...(m.videoOwn ?? {}) } as typeof m;
    render(<TabTopProvider value={{ mode: 'video', now: T }}><HubPage modeKey="video" mode={m} now={T} error={null} loading={false} onRefresh={() => {}} generatedAt={STATUS.generated_at} {...quiet} /></TabTopProvider>);
    expect(screen.getAllByTestId('tab-say')).toHaveLength(1);
    expect(screen.getByTestId('tab-say').textContent).toBe(headlineOf(own));
    expect(screen.queryByTestId('hub-lead')).toBeNull();
    const facts = ownFacts(own);
    expect(facts.nums!.map((n) => n.label)).toEqual(kpisOf(own).slice(0, 4).map((k) => k.label));
    expect((screen.getByTestId('hub-sec-text') as HTMLDetailsElement).open).toBe(false);
  });

  it('an older server without a page still gets a lead, KPIs from the metrics and the alerts', () => {
    page('yapping');
    expect(screen.getByTestId('hub-lead').textContent).toContain('상태 파일 없음');
    expect(screen.getByTestId('hub-kpis').textContent).toContain('확인 불가');
    expect(screen.getByTestId('hub-kpis').textContent).toContain('못 읽음');
    expect(screen.getByTestId('hub-sec-kv')).toBeTruthy();
    expect(screen.getByTestId('hub-sources').textContent).toContain('systemd권한 없음');
  });

  it('shows the error and keeps refresh usable; nothing on the page is a form control', () => {
    const onRefresh = vi.fn();
    page('ops', { error: 'HTTP 503', onRefresh });
    expect(screen.getByRole('alert').textContent).toContain('HTTP 503');
    fireEvent.click(screen.getByRole('button', { name: '지금 새로고침' }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(document.querySelector('form, input, select, textarea')).toBeNull();
    expect(screen.getByTestId('hub-mode-ops').textContent).toContain('읽기 전용 · 제어 없음');
  });
});

describe('HubOverview', () => {
  it('one sentence on top, then the three answers; with no controls it says what it cannot read instead of guessing', () => {
    vi.stubEnv('VITE_HUB_OVERVIEW_BOARD', ''); // the 개요 as it is with the 경보판 off (OverviewBoard.test.tsx has it on)
    const onOpenMode = vi.fn();
    render(<HubOverview status={STATUS} error={null} loading={false} fetchedAt={T} now={T} pushOn onOpenMode={onOpenMode} onRefresh={() => {}} />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('정하실 일과 작업 기록은 이 화면에서 읽지 못했어요');
    expect(screen.getByTestId('gl-results').textContent).toContain('작업 기록을 읽지 못했어요');
    const leaks = screen.getByTestId('ov-leaks');
    const rows = leaks.querySelectorAll('[data-leak]');
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0]!.className).toContain('bad');
    // human words only: no unit, service, path or raw error on the 개요
    const text = screen.getByTestId('hub-overview').textContent!;
    for (const w of ['.service', 'systemd', 'sub1', '하트비트', '{"', 'Error']) expect(text).not.toContain(w);
    expect(screen.getByTestId('gl-decide').textContent).toContain('승인 요청을 읽지 못했어요');
    // every mode is one press away in the map's field (운영 고리, folded under the glance)
    fireEvent.click(screen.getByRole('button', { name: /^QUANT .*열기$/ }));
    expect(onOpenMode).toHaveBeenCalledWith('quant');
    // the rest is folded, closed
    expect(screen.getByTestId<HTMLDetailsElement>('hub-server').open).toBe(false);
    expect(screen.queryByText(/변화가 있을 때마다 바로/)).toBeNull(); // owner 2026-12-08: no explanation lines on the 개요
    expect(document.querySelector('form, input, select, textarea')).toBeNull();
  });

  it('says the stale time when there is no push and the last fetch failed (no 15초마다 sentence)', () => {
    render(<HubOverview status={STATUS} error="HTTP 503" loading={false} fetchedAt={T - 120_000} now={T} pushOn={false} onOpenMode={() => {}} onRefresh={() => {}} />);
    expect(screen.queryByText('15초마다 확인')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('마지막 성공 2분 전');
  });
});

it('mounts the source strip and the evidence panel even when trading data is missing; no standalone SR panel, no 복기 panel', () => {
  const { container } = page('trading', { mode: undefined });
  expect(screen.getByTestId('tr-src')).toBeTruthy();
  expect(screen.getByTestId('lab-panel')).toBeTruthy();
  expect(screen.queryByTestId('sr-panel')).toBeNull();
  expect(screen.queryByTestId('hub-practice')).toBeNull();
  expect(container.querySelector('[data-testid="tr-paper"]')).toBeNull();
  const order = [...container.querySelectorAll('[data-testid]')].map((e) => e.getAttribute('data-testid'));
  // the source card sits in the 전체 보기 fold; the evidence block (no 엔진 · 원장 section without trading data) sits above it
  expect(order.indexOf('tr-detail')).toBeLessThan(order.indexOf('tr-src'));
  expect(order.indexOf('lab-panel')).toBeLessThan(order.indexOf('tr-detail'));
  expect(screen.getByTestId('tr-detail').contains(screen.getByTestId('tr-src'))).toBe(true);
});

it('trading sections are static (no fold, no frame): a 원본 is a new-tab link; other modes keep their folds', () => {
  const t = mode('trading');
  const withRaw = { ...t, page: { ...t.page!, sections: [...t.page!.sections, { kind: 'raw' as const, title: '원본', href: '/hub/p/trading/', embed: true }] } };
  page('trading', { mode: withRaw });
  expect(document.querySelector('iframe')).toBeNull();
  // two folds on the page, both closed: the source list and the 요약's 전체 보기 (the boards moved out of the 요약 live there once)
  // (a folded explanation behind an info mark, details.hud-why, is not a fold of sections)
  // 목업 2차: 예전 계좌·리스크 카드는 첫 화면과 같은 숫자라 「계좌·리스크 자세히」(tr-more)로 접혔다
  expect([...document.querySelectorAll('details:not(.hud-why)')].map((d) => d.getAttribute('data-testid'))).toEqual(['hub-sources', 'tr-lab-menu', 'tr-more', 'tr-detail']);
  expect(screen.getByTestId<HTMLDetailsElement>('tr-more').open).toBe(false);
  expect(screen.getByTestId<HTMLDetailsElement>('hub-sources').open).toBe(false);
  expect(screen.getByTestId<HTMLDetailsElement>('tr-detail').open).toBe(false);
  const raw = screen.getByTestId('hub-sec-raw');
  expect(raw.tagName).toBe('SECTION');
  expect(raw.querySelector('a')!.getAttribute('target')).toBe('_blank');
  expect(raw.querySelector('button')).toBeNull();
  expect(screen.getByTestId('hub-sec-bars').tagName).toBe('SECTION');
  cleanup();
  page('quant');
  expect(screen.getByTestId('hub-sec-raw').tagName).toBe('DETAILS');
});

it('QUANT counts every account and renders null readings with a quiet reason alongside exchange badges', () => {
  const q = mode('quant');
  const value = { ...q, metrics: { ...q.metrics, '계정': 2 }, page: {
    headline: '계정 2', decision: '조치 없음', kpis: [], sections: [{ kind: 'cards' as const, title: '계정 (2)', open: true, items: [
      { title: '동적 새 이름', badge: '빗썸', rows: [{ label: '현재 자본', value: '120,000원' }] },
      { title: '업비트2', badge: '업비트', state: 'unknown' as const, sub: '데이터 없음', rows: [{ label: '현재 자본', value: '—', status: 'info' as const }], note: 'collector inactive, 401 IP not registered' },
    ] }],
  } };
  page('quant', { mode: value });
  const section = screen.getByTestId('hub-sec-cards');
  expect(section.querySelector('.cnt')?.textContent).toBe('2');
  expect(section.querySelectorAll('article')).toHaveLength(2);
  const missing = section.querySelectorAll('article')[1]!;
  expect(missing.querySelector('dd.info')?.textContent).toBe('확인 불가');
  expect(missing.querySelector('.hs-card-note')?.textContent).toContain('401 IP not registered');
  expect(missing.querySelector('.hs-badge')?.textContent).toBe('업비트');
  expect(missing.querySelector('.hs-card-sub')?.textContent).toBe('확인 불가');
  expect(screen.getByTestId('quant-accounts').textContent).toContain('우리 계정 3개');
  cleanup();
  render(<HubOverview status={{ ...STATUS, modes: STATUS.modes.map((m) => m.id === 'quant' ? value : m) }} error={null} loading={false} fetchedAt={T} now={T} pushOn onOpenMode={() => {}} onRefresh={() => {}} />);
  expect(screen.getByRole('button', { name: /^QUANT .*열기$/ }).textContent).toContain('QUANT');
});


it('keeps yapping source failures inside the collapsed source panel and only counts sources in the footer', () => {
  const y = mode('yapping');
  const value = { ...y, sources: Array.from({ length: 7 }, (_, i) => ({ name: `/api/${i}`, ok: i === 6, ms: 3000, ...(i === 6 ? {} : { error: '시간 초과' }) })), page: { headline: '', decision: '', kpis: [], sections: [] } };
  const { container } = page('yapping', { mode: value });
  const panel = container.querySelector('.yp-sources')!;
  expect(panel.hasAttribute('open')).toBe(false);
  expect(panel.querySelector('summary')?.textContent).toContain('6곳의 기록을 읽지 못했어요');
  const footer = container.querySelector('footer')!;
  expect(footer.textContent).toContain('소스 1/7');
  expect(footer.textContent).not.toMatch(/api|실패|시간 초과/);
  expect(container.querySelector('.ph .hub-src-list')).toBeNull();
  // Owner-facing names only: no endpoint paths in the panel.
  const visible = (el: Element) => { const c = el.cloneNode(true) as Element; c.querySelectorAll('.yp-raw').forEach((n) => n.remove()); return c.textContent ?? ''; };
  expect(visible(panel)).toContain('SNS 성과 데이터시간 초과');
  expect(visible(panel)).not.toContain('/api/');
  // main's `기록 N` numbering and the 원문 보기 fold stay; the raw endpoint lives only inside the fold.
  expect(panel.querySelectorAll('li')[0]!.textContent).toContain('기록 1');
  expect(panel.querySelector('.yp-raw summary')?.textContent).toBe('원문 보기');
  expect(panel.querySelector('.yp-raw pre')?.textContent).toContain('/api/0');
});
it('names yapping sources in plain words and drops transport codes', () => {
  const y = mode('yapping');
  const sources = [{ name: '/api/hub_summary', ok: false, ms: 0, error: 'SNS 성과 요약 API 대기 중 · HTTP 404' }, { name: '/api/tg_status', ok: true, ms: 1 }, { name: 'systemd', ok: true, ms: 0 }, { name: '자동 성장 기록', ok: true, ms: 0 }];
  const { container } = page('yapping', { mode: { ...y, sources, page: { headline: '', decision: '', kpis: [], sections: [] } } });
  const rows = [...container.querySelectorAll('.yp-sources li')].map((li) => [...li.querySelectorAll(':scope > span')].map((s) => s.textContent));
  expect(rows).toEqual([['SNS 성과 요약', 'SNS 성과 요약 API 대기 중'], ['텔레그램 발송 상태', '연결됨'], ['SNS 성과 서비스', '연결됨'], ['자동 성장 기록', '연결됨']]);
  const shown = container.querySelector('.yp-sources')!.cloneNode(true) as Element;
  shown.querySelectorAll('.yp-raw').forEach((n) => n.remove());
  expect(shown.textContent).not.toMatch(/\/api\/|systemd|HTTP \d/);
});


it('QUANT wording changes display cells while keeping enum values and routes and removing run actions', () => {
  const source = { kind: 'cards' as const, title: 'G0b V4 · HS_N4', items: [{ title: 'G1', badge: 'PAPER ONLY', state: 'warn' as const, rows: [{ label: 'R/P', value: 'C3 E2', status: 'ok' as const }], links: [{ label: 'G2', href: '/hub/p/quant/' }], run: { mode: 'quant', key: 'G1', title: 'run', brief: 'run' } }] };
  const clean = quantSection(source) as typeof source;
  expect(clean.items[0]!.state).toBe('warn');
  expect(clean.items[0]!.rows[0]!.status).toBe('ok');
  expect(clean.items[0]!.links![0]!.href).toBe('/hub/p/quant/');
  expect(clean.items[0]!.badge).toBe('PAPER ONLY');
  expect(clean.items[0]!.run).toBeUndefined();
  expect(JSON.stringify(clean)).not.toMatch(/G0b|V4|HS_N4|G1|G2|C3|E2|R\/P/);
  expect(source.items[0]!.run).toBeDefined();
});

describe('r13 — keepTogether', () => {
  it('「거래량 프린터」 만 nowrap 칸으로 싸고 글은 그대로', async () => {
    const { keepTogether } = await import('./HubPage');
    const { container } = render(<p>{keepTogether('PnL −$108.80 · 거래량 프린터')}</p>);
    expect(container.querySelector('.nw')?.textContent).toBe('거래량 프린터');
    expect(container.textContent).toBe('PnL −$108.80 · 거래량 프린터');
    expect(keepTogether('PnL 0')).toBe('PnL 0');
  });
});
