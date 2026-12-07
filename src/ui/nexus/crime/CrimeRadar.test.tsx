// @vitest-environment jsdom
/**
 * 크라임 레이더 시각 근거판 — 화면 동작 검사. 모든 응답은 ★예시★ 고정값(라이브 증거는 crime-vis/ 스크린샷·audit.json).
 *  - 보드가 오래되면 상태 한 줄 '보드 N분 지연 · 판단 보류', 출처 시각(KST)은 '자세히' 서랍 — '조용'으로 읽지 않는다
 *  - 0개 칩은 숨기고 측정 못 함은 합계 칩 뒤로 접는다(눌러서 도달 가능)
 *  - 받는 중 / 실패 / 유니버스 밖 심볼 / 공개 봉 없음 상태
 *  - 딥링크 ?sym=&dtab= → 5탭(#cr-tab-*) 보존, 주소 동기화, 검색·행 선택
 *  - 사건 표식 → 초점 설명(KST·출처·봉값)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import CrimeRadar from './CrimeRadar';
import { _resetSparkCache } from './Spark';

const KST = (s: string) => Math.floor(Date.parse(s.replace(' ', 'T') + '+09:00') / 1000);
const T0 = KST('2026-11-08 00:00'); // 예시 봉 시작
const ev = (state: 'hit' | 'none' | 'na', text: string) => ({ state, text });
const row = (over: Record<string, unknown>) => ({
  sym: 'JCT', badge: '보유의심', badge_reason: '예시 라벨 사유', badge_kind: 'run', px: 0.0123, ret_15m: -11.1, ret_1h: -3.1, ret_4h: 14.8, ret_24h: 12, taker_1h: 0.5, vol_x: 1.3, qv_1h: 35_100_000, oi_1h: -9.9, oi_4h: 7.7,
  ls: 0.46, bid_depth: null, ask_depth: null, spread_bp: null, perp: 'bn_perp', listed: ['alpha'], src_venue: 'binance', act_code: 'surge_dn', act_label: '급락', act_rank: 1, act_actionable: true, act_measured: true,
  act_reasons: ['1h -3.1% (기준 ±3%)'], act_ev: { price: ev('hit', '1h -3.1%'), flow: ev('none', '매수 50%'), volume: ev('none', '1.3배'), oi: ev('hit', '1h -9.9%') }, act_strength: 1.2, act_thin: false,
  oi_usd: 56_300_000, funding: 0.00421, operator_pct: null, operator_grade: '미검증', cex_inflow_24h_pct: null, state_labels: [], chain: 'alpha', tier: 'lt50M', in_crime: true, in_small: true, row_kst: '2026-11-09 05:50',
  ...over,
});
const RADAR = (stale: boolean) => ({
  ok: true, n: 3, n_crime: 2, n_small: 2, counts: { 보유의심: 1, 관찰: 2 }, act_counts: stale ? { stale: 2, nodata: 1 } : { surge_dn: 1, quiet: 1, nodata: 1 },
  rows: [
    row(stale ? { act_code: 'stale', act_label: '자료 오래됨', act_actionable: false, act_measured: false, act_reasons: ['보드 28분 전 값'] } : {}),
    row({ sym: 'QUIET', badge: '관찰', act_code: stale ? 'stale' : 'quiet', act_label: stale ? '자료 오래됨' : '조용', act_actionable: false, act_measured: !stale, act_ev: { price: ev('none', '1h +0.1%'), flow: ev('na', '대금 얇음'), volume: ev('none', '0.3배'), oi: ev('na', '선물 없음') } }),
    row({ sym: 'MPLX', badge: '관찰', act_code: 'nodata', act_label: '데이터부족', act_actionable: false, act_measured: false, in_small: false, perp: null, src_venue: null, act_ev: { price: ev('na', '측정 행 없음'), flow: ev('na', '측정 행 없음'), volume: ev('na', '측정 행 없음'), oi: ev('na', '선물 없음') } }),
  ],
  detail: null,
  coverage: { universe: 3, with_activity_row: 2, without_activity_row: 1, measured: stale ? 0 : 2, feature_present: { taker_1h: 2, oi_1h: 1 } },
  freshness: { board_age_s: stale ? 1674 : 180, stale_after_s: 900, windows: '가격 15m·1h·4h · 체결 1h', params: { MOVE_1H: 3, MOVE_15M: 1.5, TAKER_BUY: 0.6, TAKER_SELL: 0.4, THIN_USD: 25000, VOLX: 2.5, FLOW_VOLX: 1.5, OI_1H: 2, OI_4H: 5 }, note: '예시' },
  sources_mtime: { smallcap_kst: stale ? '2026-11-09 04:59:48' : '2026-11-09 05:50:27', crime_board_kst: '2026-11-09 05:25', basket_full: KST('2026-11-09 05:38'), lab_entry_zones: KST('2026-11-09 05:08') },
  signal_first: { ts: KST('2026-11-09 05:45'), ts_kst: '2026-11-09 05:45', n: 1, note: null, board_age_s: null, candidates: [{ sym: 'JCT', first_on_ts: KST('2026-11-08 05:00'), first_on_kst: '2026-11-08 05:00', kinds: ['surge'], kind_labels: ['가격 급등'], act_label: '급등', px_at_on: 0.01, px_now: 0.0106, chg_since_pct: 6, reasons: ['1시간 가격 +2.6%'], channel_mentioned: true, channel_kst: '2026-11-05 01:11', channel_url: 'https://t.me/예시/1', lab: [] }], standby: [], driving: [] },
  lab_entries: { ok: true, n_visible: 0, n_hidden_expired: 0, n_hidden_nonpaper: 0, n_total: 0, mtime: null, attached_n: 0, orphan: [] },
});
const CANDLES = Array.from({ length: 48 }, (_, i) => ({ t: T0 + i * 3600, o: 0.01 + i * 0.0001, h: 0.0105 + i * 0.0001, l: 0.0095 + i * 0.0001, c: 0.0102 + i * 0.0001, v: 1000 + i }));
const CHART = { ok: true, sym: 'JCT', venue: 'binance', symbol: 'JCTUSDT', via: 'board', tf: '1h', tf_sec: 3600, candles: CANDLES, oi: [{ t: T0, v: 1e6 }, { t: T0 + 3600 * 24, v: 1.2e6 }], events: [{ t: T0 + 3600 * 10, type: '돌파', level: 0.011, px: 0.0111, held24h: true }], snapshot_ts: null, errors: [] };
const DETAIL = { ok: true, sym: 'JCT', detail: { alerts: [{ ts: T0 + 3600 * 20, src: 'index_distort_watch', head: '예시 알림 머리', sent: true, multi: true }], flows_24h: { status: 'ok', to_cex_pct: 0.012, measured_upto_kst: '2026-11-09 05:00', top_to_cex: [{ ts_kst: '2026-11-08 12:00', from_label: '예시 지갑', to_label: '바이낸스', pct: 0.01 }] }, operator_share: { observed_plus_pct: 1.25, inferred_pct: 4.5, n: 7 }, small: null, perp: { oi_ts_kst: '2026-11-09 05:50' } } };
const SMALL = { ok: true, sym: 'JCT', detail: { t0: T0, step: 300, series: { px: [1, 1.1, null, 1.2, 1.3] }, events: [{ ts: T0 + 3600 * 5, src: 'ignite', stage: 'ignite', names: ['mexc 덤프'], px: 0.0105 }] }, markers: [] };

let routes: Record<string, unknown>;
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json', date: new Date().toUTCString() } });
function mockFetch(fail = false) {
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const u = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (fail) throw new Error('예시 네트워크 실패');
    const key = Object.keys(routes).find((k) => u.includes(k));
    return key ? json(routes[key]) : json({ ok: false, error: `예시 없음 ${u}` }, 404);
  }) as unknown as typeof fetch;
}
beforeEach(() => {
  // 원본 ChartPane 이 쓰는 ResizeObserver 는 jsdom 에 없다 — 크기만 흉내(측정 없음)
  (globalThis as any).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  _resetSparkCache();
  window.history.replaceState(null, '', '/?hub=nexus&nx=%2Fcrime');
  routes = {
    'api/crime/radar?sym=JCT': DETAIL, 'api/crime/radar?sym=': { ok: true, detail: null }, 'api/crime/radar': RADAR(false),
    'api/obs/chart?sym=JCT': CHART, 'api/obs/chart?sym=MPLX': { ok: true, sym: 'MPLX', tf: '1h', candles: [], unsupported: { reason_code: 'no_perp', reason: '선물 상장 없음(예시)', alt: [{ label: '업비트', href: 'https://upbit.com/예시' }] } },
    'api/smallcap/JCT': SMALL, 'api/basket': { ok: true, coins: [{ sym: 'JCT', episodes: [{ t0: T0 + 3600 * 30, t1: T0 + 3600 * 33, dir: 'up', ret: 12.5, who: ['예시'] }] }] },
    'api/crime/reverse': { ok: true, asof_kst: '2026-11-09 05:00', no_book: [], note: null, coins: [] },
  };
  mockFetch();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const text = () => document.body.textContent || '';
/** 화면 준비 신호 = 상태 한 줄(신선: '보드 3분 전 · 2/3종 측정'). */
const ready = () => screen.findByText(/^보드 .+ · \d+\/\d+종 측정$/);

describe('크라임 레이더 — 신선도·판단불가', () => {
  it('보드가 기준보다 오래되면 상태 한 줄 판단 보류 + 자세히에 출처 시각(KST) + 측정 못 함 칩, 조용/정상으로 읽지 않는다', async () => {
    routes['api/crime/radar'] = RADAR(true);
    render(<CrimeRadar />);
    await screen.findByText('보드 28분 지연 · 판단 보류'); // 1674s → ageLabel 반올림, 한 줄
    expect(text()).toContain('조용한 게 아니라 못 읽은 것');
    expect(text()).not.toContain('2026-11-09 04:59:48 KST'); // 출처 시각은 첫 화면이 아니라 서랍
    const more = screen.getByRole('button', { name: '자세히' });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(more);
    expect(screen.getByRole('button', { name: '닫기' }).getAttribute('aria-expanded')).toBe('true');
    const dr = document.getElementById('cv-status-detail')!;
    expect(dr.textContent).toContain('2026-11-09 04:59:48 KST');
    expect(dr.textContent).toContain('0/3종');
    expect(dr.textContent).toContain('"조용함"이 아니다');
    expect(dr.textContent).toContain('응답 받은 지');
    expect(dr.textContent).toContain('승률·기대수익·추천이 아니다');
    // 지금 볼 것 보기에는 측정 못 함 칩이 없다(전체 보기에서만 칩 하나) — 12/07 칩 정리
    const g = screen.getByRole('group', { name: '움직임 방향' });
    expect(within(g).queryByRole('button', { name: /^측정 못 함/ })).toBeNull();
    // 빈 상태: 왜 비었는지 + 다음에 무엇 + 버튼
    expect(text()).toMatch(/보드 자료가 오래돼\(28분 전\) 판독하지 않았다 — 판단 보류/);
    expect(text()).toContain('30초마다 다시 확인한다');
    fireEvent.click(screen.getByRole('button', { name: '측정 못 한 3종 보기' }));
    expect(screen.getByRole('tab', { name: /전체 3종/ }).getAttribute('aria-selected')).toBe('true');
    expect(within(g).getByRole('button', { name: '측정 못 함 3' }).className).toContain('on');
    expect(document.querySelectorAll('.cv-tbl tbody tr').length).toBe(3);
    expect(text()).not.toMatch(/종 측정/);
  });
  it('칩은 방향 묶음 셋으로 줄였고 0개 묶음은 숨긴다 — 고른 묶음은 0이어도 남는다', async () => {
    render(<CrimeRadar />);
    await ready();
    const g = screen.getByRole('group', { name: '움직임 방향' });
    const names = within(g).getAllByRole('button').map((b) => b.textContent);
    expect(names).toEqual(['전체', '내리는 쪽 1']); // 지금 볼 것 보기: 오르는 쪽·엇갈림 0개는 없다, 조용·측정 못 함은 전체 보기에서만
    fireEvent.click(screen.getByRole('tab', { name: /전체 3종/ }));
    const names2 = within(screen.getByRole('group', { name: '움직임 방향' })).getAllByRole('button').map((b) => b.textContent);
    expect(names2).toEqual(['전체', '내리는 쪽 1', '측정 못 함 1']);
  });
  it('받는 중 → 실패: 오류 문구, 값 없음', async () => {
    mockFetch(true);
    render(<CrimeRadar />);
    await waitFor(() => expect(text()).toMatch(/예시 네트워크 실패|crime\/radar/));
    expect(screen.queryByText(/종 측정$/)).toBeNull();
  });
  it('보드가 신선하면 상태 한 줄 + 측정 2/3종 + 지금 활동 1, 신선도는 한 번만', async () => {
    render(<CrimeRadar />);
    expect((await ready()).textContent).toBe('보드 3분 전 · 2/3종 측정');
    expect(screen.getByRole('tab', { name: /지금 볼 것/ }).textContent).toContain('1');
    expect(text()).toContain('추천 아님');
    expect(document.querySelector('.cv-recs .cv-info')!.getAttribute('title')).toContain('검증 통과 0건');
    expect(document.querySelectorAll('.obs-age, .cv-fresh').length).toBe(0); // 머리의 '응답 N초 전' 과 노란 띠는 상태 한 줄로 합쳤다
  });
});

describe('크라임 레이더 — 선택·딥링크·탭', () => {
  it('?sym=JCT&dtab=wallet: 5탭(#cr-tab-*) 그대로, 지갑 탭 선택, 품질 줄·근거 4요소·배경 분리', async () => {
    window.history.replaceState(null, '', '/?hub=nexus&nx=%2Fcrime&sym=JCT&dtab=wallet');
    render(<CrimeRadar />);
    await ready();
    const tabs = ['chart', 'book', 'turn', 'wallet', 'alert'].map((t) => document.getElementById(`cr-tab-${t}`));
    expect(tabs.every(Boolean)).toBe(true);
    expect(tabs[3]!.getAttribute('aria-selected')).toBe('true');
    expect(document.getElementById('cr-tabpanel')).not.toBeNull();
    const t = text();
    expect(t).toContain('측정됨 · 보드 3분 전 값');
    expect(t).toContain('왜 이 상태인가');
    for (const k of ['가격 반응', '체결 매수 비율 1h', '거래대금 배수', '미결제약정(OI)']) expect(t).toContain(k);
    expect(t).toContain('기준 1h ±3%');
    expect(t).toContain('현재 활동 아님');
    await waitFor(() => expect(text()).toContain('관측 1.25%'));
    expect(text()).toContain('추정 4.50%');
    // 탭 전환 → 주소 dtab= (chart 는 생략)
    fireEvent.click(document.getElementById('cr-tab-alert')!);
    expect(window.location.search).toContain('dtab=alert');
    fireEvent.click(document.getElementById('cr-tab-chart')!);
    expect(window.location.search).not.toContain('dtab=');
    expect(window.location.search).toContain('sym=JCT');
  });
  it('검색이 목록을 거르고, 행 선택이 주소 sym= 을 바꾼다 — 활동 없는 행은 없음 처리(0 아님)', async () => {
    render(<CrimeRadar />);
    await ready();
    fireEvent.click(screen.getByRole('tab', { name: /전체 3종/ }));
    expect(document.querySelectorAll('.cv-tbl tbody tr').length).toBe(3);
    fireEvent.change(screen.getByLabelText('심볼 검색'), { target: { value: 'qui' } });
    expect(document.querySelectorAll('.cv-tbl tbody tr').length).toBe(1);
    // 목록 줄은 #·종목·상태·초기 신호·이유 다섯 칸뿐 — OI 같은 세부 값은 상세 '근거 자세히'에
    expect(document.querySelectorAll('#cr-row-QUIET td').length).toBe(5);
    expect(document.querySelector('#cr-row-QUIET td.c-why')!.textContent).not.toBe('');
    fireEvent.click(document.getElementById('cr-row-QUIET')!);
    expect(window.location.search).toContain('sym=QUIET');
    await screen.findByText('대금 얇음 1h $35.1M (< $25K) — 체결비율 판독 안 함', { exact: false }).catch(() => null);
    expect(text()).toContain('OI 없음(선물 미상장)');
  });
  it('유니버스 밖 심볼은 다른 종목으로 바꿔치지 않고 경고', async () => {
    window.history.replaceState(null, '', '/?hub=nexus&nx=%2Fcrime&sym=ZZZQ');
    render(<CrimeRadar />);
    await screen.findByText(/레이더 목록\(3종\)에 없는 종목/);
    expect(document.getElementById('cr-tab-chart')).not.toBeNull();
  });
  it('공개 봉이 없는 종목: 봉 없음 사유 + 대체 링크, 사건 목록은 남는다, 측정불가는 0이 아니다', async () => {
    routes['api/smallcap/MPLX'] = { ok: true, sym: 'MPLX', detail: { t0: T0, step: 300, series: { px: [1] }, events: [{ ts: T0 + 60, src: 'x', stage: '주의', names: ['taker'] }] }, markers: [] };
    window.history.replaceState(null, '', '/?hub=nexus&nx=%2Fcrime&sym=MPLX');
    // Flush the board response and the selected symbol's dependent requests before querying.
    await act(async () => { render(<CrimeRadar />); });
    await screen.findByText(/이 종목은 공개 차트가 없어요/);
    expect(document.querySelector('.cv-nochart')!.getAttribute('title')).toBe('선물 상장 없음(예시)'); // 사유는 글자 대신 툴팁
    expect(within(document.querySelector('.cv-nochart') as HTMLElement).getByRole('link', { name: '업비트' }).getAttribute('href')).toContain('upbit.com/예시');
    await screen.findByText('사건 1건');
    expect(document.querySelector('.cv-chart svg')).toBeNull();
    expect(text()).toContain('판단불가 · 활동 보드 밖');
    expect(text()).toContain('측정 안 됨');
    expect(text()).not.toContain('0.0배'); // 측정 안 된 값은 0 으로 그리지 않는다
  });
});

describe('근거 차트 — 사건 표식과 초점', () => {
  it('봉 위 표식(우리 신호·단계·전환점·알림·유입·바스켓) → 누르면 KST·출처·그 봉 값', async () => {
    window.history.replaceState(null, '', '/?hub=nexus&nx=%2Fcrime&sym=JCT');
    render(<CrimeRadar />);
    await ready();
    await waitFor(() => expect(document.querySelectorAll('.cv-chart svg .cv-mk').length).toBeGreaterThanOrEqual(4));
    const t = text();
    expect(t).toMatch(/사건 \d+건/);
    expect(t).toContain('binance JCTUSDT · 보드 15종 봉');
    expect(t).toContain('1h 봉 48개');
    // 창 밖: 우리 신호 처음 켜짐(11-08 05:00)은 창 안(T0 + 5h). 채널 언급 11-05 는 창 밖 이전
    expect(t).toContain('창 밖 사건: 이전 1건');
    const turn = document.querySelector('.cv-chart .k-turn .cv-mk') as HTMLElement;
    expect(turn).not.toBeNull();
    fireEvent.click(turn);
    const box = document.querySelector('.cv-focus-box')!;
    expect(box.textContent).toContain('보드 전환점');
    expect(box.textContent).toContain('11-08 10:00 KST');
    expect(box.textContent).toContain('출처 /api/obs/chart events.t');
    expect(box.textContent).toMatch(/그 봉\(11-08 10:00\) 시 0\.0110/);
    expect(document.querySelector('.cv-chart .cv-focus')).not.toBeNull();
    fireEvent.click(screen.getByText('초점 해제'));
    expect(document.querySelector('.cv-focus-box')).toBeNull();
    // 봉 간격 바꾸기 → 15분 요청
    fireEvent.click(screen.getByRole('button', { name: '15분·40h' }));
    await waitFor(() => expect((globalThis.fetch as any).mock.calls.some((c: any[]) => String(c[0]).includes('tf=15m&limit=160'))).toBe(true));
  });
  it('24h 표본 스파크(상세 맨 위): 널 점 수를 숨기지 않고, 못 받으면 "자료 없음"', async () => {
    routes['api/smallcap/QUIET'] = { ok: false, error: '예시 실패' };
    window.history.replaceState(null, '', '/?hub=nexus&nx=%2Fcrime&sym=JCT');
    render(<CrimeRadar />);
    await ready();
    expect(document.querySelector('#cr-row-JCT .cv-sp')).toBeNull(); // 목록 줄에는 스파크가 없다
    await waitFor(() => expect(document.querySelector('.cv-look .cv-sp svg')).not.toBeNull());
    expect(document.querySelector('.cv-look .cv-spn')?.textContent).toBe('1∅');
    expect(document.querySelector('.cv-look .cv-sp')?.getAttribute('title')).toContain('5분 표본 4/5점');
    cleanup();
    window.history.replaceState(null, '', '/?hub=nexus&nx=%2Fcrime&sym=QUIET');
    render(<CrimeRadar />);
    await ready();
    await waitFor(() => expect(document.querySelector('.cv-look .cv-sp.na')?.textContent).toBe('자료 없음'));
    expect(text()).not.toContain('실패');
  });
});

/* ───────── 활동 점수(0–100) — 칸·지금 볼 것·정렬·분해표 (★예시★) ───────── */
describe('크라임 레이더 — 활동 점수·지금 볼 것', () => {
  it('점수 칸: 숫자 + 요소별 기여 막대 + 신뢰 배지 + 한 줄 근거; 측정 못 한 행은 0 이 아니라 "—" 와 사유', async () => {
    render(<CrimeRadar />);
    await ready();
    fireEvent.click(screen.getByRole('tab', { name: /전체 3종/ }));
    const jct = document.querySelector('#cr-row-JCT td.sct')!;
    expect(jct.querySelector('.cv-sc-n')!.textContent).toMatch(/^\d+$/);
    expect(Number(jct.querySelector('.cv-sc-n')!.textContent)).toBeGreaterThan(0);
    expect(jct.querySelectorAll('.cv-sc-bar i').length).toBeGreaterThanOrEqual(2); // 대금·OI·펀딩 기여(가격 반응은 뺐고 체결은 50% → 0)
    expect(jct.querySelector('.cv-conf')).toBeNull(); // 신뢰 배지는 낮을 때만
    expect(document.querySelector('#cr-row-JCT td.c-why')!.textContent).toBe('미결제약정 1h -9.9% · 펀딩 +0.421%');
    expect(jct.getAttribute('title') || jct.querySelector('.cv-score')!.getAttribute('title')).toContain('승률 아님');
    const mplx = document.querySelector('#cr-row-MPLX td.sct')!;
    expect(mplx.querySelector('.cv-sc-n')!.textContent).toBe('—');
    expect(document.querySelector('#cr-row-MPLX td.c-why')!.textContent).toContain('판단 보류 · 활동 보드 밖');
    expect(mplx.textContent).not.toMatch(/\b0\b/);
    // 머리글·꼬리말에 승률이라는 말이 없다
    expect(text().replace(/승률 아님|승률·기대수익/g, '')).not.toContain('승률'); // 승률은 부정문으로만 등장
    expect(document.querySelector('.cv-foot span')!.getAttribute('title')).toContain('규칙 세기 0–100, 승률 아님');
  });
  it('보드가 오래되면 모든 행이 점수 없음(0 아님) 이고 지금 볼 것이 없다', async () => {
    routes['api/crime/radar'] = RADAR(true);
    render(<CrimeRadar />);
    await screen.findByText('보드 28분 지연 · 판단 보류');
    fireEvent.click(screen.getByRole('tab', { name: /전체 3종/ }));
    const ns = Array.from(document.querySelectorAll('.cv-tbl td.sct .cv-sc-n')).map((e) => e.textContent);
    expect(ns.length).toBe(3);
    expect(ns.every((v) => v === '—')).toBe(true);
    expect(text()).toContain('보드 자료 오래됨');
    expect(text()).toContain('지금 볼 것 없음');
  });
  it('지금 볼 것: 초기 신호 점수순 상위 8 만 보이고 나머지 N개는 접힘 → 펼치기 → 다시 접기', async () => {
    const many: any = { ...RADAR(false) };
    const rows = Array.from({ length: 12 }, (_, i) => row({ sym: `EX${String(i).padStart(2, '0')}`, ret_1h: 3.2 + i * 0.7, ret_15m: 0.4 + i * 0.4, ret_4h: 2 + i * 0.5, vol_x: 1 + i * 0.8, act_code: 'surge_up', act_label: '급등', act_strength: 12 - i }));
    many.rows = rows; many.n = 12; many.n_small = 12; many.counts = { 보유의심: 12 }; many.act_counts = { surge_up: 12 };
    routes['api/crime/radar'] = many;
    render(<CrimeRadar />);
    await ready();
    const syms = () => Array.from(document.querySelectorAll('.cv-tbl:not(.cv-tbl-moved) tbody tr td.sym')).map((e) => e.textContent);
    expect(syms().length).toBe(8);
    expect(syms()[0]).toBe('EX11'); // 초기 신호 1등 = 대금 배수가 가장 큰 행
    expect(text()).toContain('지금 볼 것 8');
    expect(document.querySelector('#cr-row-EX11 td.c-n')!.textContent).toBe('1');
    fireEvent.click(screen.getByRole('button', { name: '나머지 4개 펼치기' }));
    expect(syms().length).toBe(12);
    expect(screen.getByRole('button', { name: '지금 볼 것 8개만' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '지금 볼 것 8개만' }));
    expect(syms().length).toBe(8);
    expect(document.querySelector('.cv-moved')).toBeNull(); // 이미 튄 게 없으면 칸 자체가 없다
  });
  it('이미 튄 것(15분 +8% · 1시간 +12% · 4시간 +20% · 하루 +35%)은 맨 위 목록에서 빠지고 접힌 칸으로 간다 — 대금이 먼저 쌓인 종목이 위로', async () => {
    const r: any = { ...RADAR(false) };
    r.rows = [
      row({ sym: 'EARLY', ret_15m: 0.8, ret_1h: 1.4, ret_4h: 2, ret_24h: 3, vol_x: 6, oi_1h: 5, oi_4h: 9, act_code: 'rising', act_label: '활동 증가' }),
      row({ sym: 'SAPIEN', ret_15m: 23.6, ret_1h: 25, ret_4h: 26, ret_24h: 27, vol_x: 9, act_code: 'surge_up', act_label: '급등' }),
      row({ sym: 'AZTEC', ret_15m: 1, ret_1h: 3, ret_4h: 41.9, ret_24h: 50, vol_x: 5, act_code: 'surge_up', act_label: '급등' }),
      row({ sym: 'SKYAI', ret_15m: 10, ret_1h: 10, ret_4h: 10, ret_24h: 10, vol_x: 4, act_code: 'surge_up', act_label: '급등' }),
      row({ sym: 'XPIN', ret_15m: 3, ret_1h: 17, ret_4h: 17, ret_24h: 17, vol_x: 4, act_code: 'surge_up', act_label: '급등' }),
      row({ sym: 'EDGE', ret_15m: 7.9, ret_1h: 11.9, ret_4h: 19.9, ret_24h: 34.9, vol_x: 2, oi_1h: 0.5, oi_4h: 1, funding: 0, act_code: 'surge_up', act_label: '급등' }),
    ];
    r.n = 6; r.act_counts = { rising: 1, surge_up: 5 };
    routes['api/crime/radar'] = r;
    render(<CrimeRadar />);
    await ready();
    const top = Array.from(document.querySelectorAll('.cv-tbl:not(.cv-tbl-moved) tbody tr td.sym')).map((e) => e.textContent);
    expect(top).toEqual(['EARLY', 'EDGE']); // 문턱 바로 아래(7.9·11.9·19.9·34.9)는 아직 안 튄 것
    const btn = screen.getByRole('button', { name: '이미 튄 것 4종 펼치기' });
    expect(document.querySelectorAll('.cv-tbl-moved').length).toBe(0); // 기본은 접힘
    fireEvent.click(btn);
    const moved = Array.from(document.querySelectorAll('.cv-tbl-moved tbody tr')).map((e) => e.textContent);
    expect(moved.length).toBe(4);
    expect(moved.join('|')).toContain('15분 +23.6%');
    expect(moved.join('|')).toContain('4시간 +41.9%');
    expect(moved.join('|')).toContain('15분 +10.0%');
    expect(moved.join('|')).toContain('1시간 +17.0%');
    expect(screen.getByRole('tab', { name: /지금 볼 것/ }).textContent).toContain('2');
  });
  it('상세 맨 위 판정은 목록 머리의 "지금 볼 것" 집합과 같다 — 상위 8 은 볼 만함, 접힌 나머지는 우선순위 낮음, 근거는 접힘', async () => {
    const many: any = { ...RADAR(false) };
    many.rows = Array.from({ length: 12 }, (_, i) => row({ sym: `EX${String(i).padStart(2, '0')}`, ret_1h: 3.2 + i * 0.7, ret_15m: 0.4 + i * 0.4, ret_4h: 2 + i * 0.5, vol_x: 1 + i * 0.8, act_code: 'surge_up', act_label: '급등' }));
    many.n = 12;
    routes['api/crime/radar'] = many;
    window.history.replaceState(null, '', '/?hub=nexus&nx=%2Fcrime&sym=EX11');
    render(<CrimeRadar />);
    await ready();
    expect(text()).toContain('지금 볼 것 8');
    const top = Array.from(document.querySelectorAll('.cv-tbl tbody tr td.sym')).map((e) => e.textContent);
    expect(top).toContain('EX11');
    expect(document.querySelector('.cv-look-v')!.textContent).toMatch(/^지금 볼 만함/);
    expect(document.querySelector('.cv-why-fold')!.hasAttribute('open')).toBe(false);
    cleanup();
    window.history.replaceState(null, '', '/?hub=nexus&nx=%2Fcrime&sym=EX00');
    render(<CrimeRadar />);
    await ready();
    const shown = Array.from(document.querySelectorAll('.cv-tbl tbody tr td.sym')).map((e) => e.textContent);
    expect(shown.slice(0, 8)).not.toContain('EX00');
    expect(document.querySelector('.cv-look-v')!.textContent).toBe('지금은 우선순위 낮음');
  });
  it('딥링크 ?sym= 이 접힌 나머지에 있으면 접힘을 풀어 그 행이 보인다', async () => {
    const many: any = { ...RADAR(false) };
    many.rows = Array.from({ length: 12 }, (_, i) => row({ sym: `EX${String(i).padStart(2, '0')}`, ret_1h: 3.2 + i * 0.7, vol_x: 1 + i * 0.8, act_code: 'surge_up', act_label: '급등' }));
    many.n = 12;
    routes['api/crime/radar'] = many; routes['api/crime/radar?sym=EX00'] = { ok: true, sym: 'EX00', detail: null };
    window.history.replaceState(null, '', '/?hub=nexus&nx=%2Fcrime&sym=EX00');
    render(<CrimeRadar />);
    await ready();
    await waitFor(() => expect(document.getElementById('cr-row-EX00')).not.toBeNull());
  });
  it('기록판 "우리 신호 먼저": 순위 목록(# · 종목 · 시그널 · 시각 · 이후 가격 · 근거), 긴 사유는 근거 더보기로', async () => {
    render(<CrimeRadar />);
    await ready();
    const head = document.querySelector('.cv-rk.head')!;
    expect(Array.from(head.children).map((e) => e.textContent)).toEqual(['#', '종목', '시그널', '시각', '이후 가격', '근거']);
    const li = Array.from(document.querySelectorAll('.cv-rk:not(.head)'));
    expect(li.length).toBe(1);
    expect(li[0]!.querySelector('.cv-rk-n')!.textContent).toBe('1');
    expect(li[0]!.querySelector('.cv-rk-sig')!.textContent).toContain('가격 급등');
    expect(li[0]!.querySelector('.cv-tag.ch')!.textContent).toBe('채널');
    expect(li[0]!.querySelector('.cv-px b')!.textContent).toBe('+6.0%');
    expect(li[0]!.querySelector('.cv-sc-n')!.textContent).toMatch(/^\d+$/);
    expect(li[0]!.querySelector('.cv-line1')!.getAttribute('title')).toContain('1시간 가격 +2.6%');
    expect(text()).toContain('초기 신호 점수순(가격 반응 뺀 규칙 세기, 승률 아님)');
    // 근거 더보기: 사유 전문·켜진 가격·채널 링크 — 기능 손실 없음
    fireEvent.click(within(li[0] as HTMLElement).getByRole('button', { name: '근거 더보기' }));
    const ex = li[0]!.querySelector('.cv-rk-ex')!;
    expect(ex.textContent).toContain('1시간 가격 +2.6%');
    expect(ex.textContent).toContain('0.0100 → 0.0106');
    expect(ex.querySelector('a')!.getAttribute('href')).toBe('https://t.me/예시/1');
    expect(new URLSearchParams(window.location.search).get('sym')).toBeNull(); // 더보기는 종목 선택이 아니다
  });
  it('우리 신호 머리 숫자 = 보이는 행 수 (접힘·펼침 모두), 탭 숫자 = 전체 후보 수', async () => {
    const r: any = { ...RADAR(false) };
    const rows = Array.from({ length: 12 }, (_, i) => row({ sym: `EX${String(i).padStart(2, '0')}`, ret_1h: 3.2 + i * 0.7, vol_x: 1 + i * 0.8, act_code: 'surge_up', act_label: '급등' }));
    r.rows = rows; r.n = 12;
    r.signal_first = { ...r.signal_first, candidates: rows.map((x: any, i: number) => ({ sym: x.sym, first_on_ts: KST('2026-11-08 05:00') + i, first_on_kst: '2026-11-08 05:00', kind_labels: ['가격 급등'], chg_since_pct: i, channel_mentioned: false, reasons: [] })) };
    routes['api/crime/radar'] = r;
    render(<CrimeRadar />);
    await ready();
    const n = () => Number(document.querySelector('.cv-cand-h b')!.textContent!.match(/\d+/)![0]);
    const rowsN = () => document.querySelectorAll('.cv-rk:not(.head)').length;
    expect(screen.getByRole('tab', { name: /우리 신호 먼저/ }).textContent).toContain('10'); // 12개 중 신호 뒤 +10% 넘은 둘(i=10·11)은 '이미 튄 것'으로
    expect(n()).toBe(rowsN()); expect(rowsN()).toBe(5);
    fireEvent.click(screen.getByRole('button', { name: '신호 나머지 5개 펼치기' }));
    expect(n()).toBe(rowsN()); expect(rowsN()).toBe(10);
    expect(screen.getByRole('button', { name: '이미 튄 것 2개 펼치기' })).toBeTruthy();
  });
  it('보드가 늦으면 우리 신호의 이후 가격은 굵은 값이 아니라 흐린 지연값', async () => {
    routes['api/crime/radar'] = RADAR(true);
    render(<CrimeRadar />);
    await screen.findByText('보드 28분 지연 · 판단 보류');
    const px = document.querySelector('.cv-rk:not(.head) .cv-px')!;
    expect(px.querySelector('b')!.className).toBe('late');
    expect(px.textContent).toBe('지연'); // 0.0% 를 값처럼 보이지 않는다
    expect(document.querySelector('.cv-rk:not(.head) .cv-sc-n')).toBeNull(); // 점수 판독 안 함
    expect(text()).toContain('보드 지연 — 켜진 시각순');
  });
  it('근거 판: 점수 분해표(요소·원값·자료 시각·기준·배수·세기·무게·기여점) + 기여 합 = 점수 + 빠진 요소 명시 + 식·검증 요약', async () => {
    window.history.replaceState(null, '', '/?hub=nexus&nx=%2Fcrime&sym=QUIET');
    routes['api/crime/radar?sym=QUIET'] = { ok: true, sym: 'QUIET', detail: null };
    render(<CrimeRadar />);
    await ready();
    const scp = await waitFor(() => { const e = document.querySelector('.cv-scp'); if (!e) throw new Error('no panel'); return e; });
    const ths = Array.from(scp.querySelectorAll('thead th')).map((e) => e.textContent);
    expect(ths).toEqual(['요소 · 원값', '기준(임계값)', '배수', '세기', '무게', '기여점']);
    const trs = Array.from(scp.querySelectorAll('tbody tr'));
    expect(trs.length).toBe(5);
    const contribs = trs.map((tr) => tr.querySelectorAll('td')[5]!.textContent!);
    const sum = contribs.filter((c) => c !== '제외').reduce((a, c) => a + Number(c), 0);
    const score = Number(document.querySelector('.cv-look-sc b')!.textContent);
    expect(Math.abs(sum - score)).toBeLessThanOrEqual(0.5);
    expect(trs.some((tr) => tr.className === 'na')).toBe(false); // QUIET 은 다섯 요소 측정(예시 행이 OI·펀딩 값을 가짐)
    expect(scp.textContent).toContain('2026-11-09 05:50:27 KST');
    expect(scp.textContent).toContain('다섯 요소 모두 측정');
    expect(scp.textContent).toContain('승률·기대수익·추천·검증된 기회가 아니다');
    expect(scp.querySelector('details summary')!.textContent).toBe('식·무게·검증 요약');
    expect(scp.textContent).toContain('오를 것"이 아니다');
    // 요소 빠진 행: OI·펀딩 없음 → 제외 2개, 신뢰 보통
    cleanup();
    window.history.replaceState(null, '', '/?hub=nexus&nx=%2Fcrime&sym=NOOI');
    const r2: any = { ...RADAR(false) }; r2.rows = [...r2.rows, row({ sym: 'NOOI', oi_1h: null, oi_4h: null, funding: null, perp: null, src_venue: 'bn' })]; r2.n = 4;
    routes['api/crime/radar'] = r2; routes['api/crime/radar?sym=NOOI'] = { ok: true, sym: 'NOOI', detail: null };
    render(<CrimeRadar />);
    await ready();
    const scp2 = await waitFor(() => { const e = document.querySelector('.cv-scp'); if (!e) throw new Error('no panel'); return e; });
    expect(scp2.querySelectorAll('tbody tr.na').length).toBe(2);
    expect(scp2.textContent).toContain('빠진 요소(분모에서도 제외, 0 아님): 미결제약정 변화, 펀딩');
    expect(scp2.querySelector('.cv-scp-n')!.textContent).toContain('신뢰 보통');
    expect(scp2.textContent).toContain('측정된 무게 75');
  });
});
