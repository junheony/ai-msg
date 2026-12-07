// @vitest-environment jsdom
/**
 * 코인 작업대 — 화면 동작 검사(★예시★ 고정 응답). 라이브 증거는 ~/jobs/team-tab-visual-20261109/shots/live + PARITY.md.
 *  - 네 원천(감시·지도·팀·바스켓)의 합집합이 한 표에 · 없는 칸은 '미측정/감시 밖'(0 아님)
 *  - 줄 클릭 → 상세: 한 줄 판정 · 연결 근거 그림(선 ≥3 · 배지) · dwf_note 원문 · 팀 물량 · 사건 · 이전 화면 링크
 *  - 자료 16시간 넘으면 경고색 · ?legacy=1 은 옛 종목 화면
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import Workspace from './Workspace';

const NOW = Math.floor(Date.now() / 1000);
const OLD = NOW - 20 * 3600; // 20시간 전 → 경고
const CA = '0x5d3a12c42e5372b2cc3264ab3cdcf660a1555238';
const NOTE = '운영허브 0xc119 가 트랜치 35M 을 넣은 거래소 입금주소 4곳(Bitget 0x498029e1 · Gate 0xde46d73a · KuCoin 0x56fc3805 · MEXC 0xa92a3f55)에 DWF 0x53c902a9·0xddacad3b 가 ETH 에서 USDT 를 직접 입금(MEXC 38건 4,306,206 USDT 2024-07~2026-07, KuCoin 16건 919,000, Gate 6건 872,000). FF·ZTC·VOOI·ZKP 가 네 계정 모두에, OGC 가 3곳에 토큰 입금 → 네 거래소에 걸친 한 MM 계정.';

const WATCH = { ok: true, ts: NOW - 10, rows: [
  { sym: 'ARIA', ca: CA, chain: 'bsc', verdict: null, verdictDetail: null, isFinale: false, price: { px: 0.0123, chg: -4.2, vol: 1_200_000, reason: null, detail: null }, crime: { score: 61, grade: 'B', inUniverse: true, gated: false, reason: null, detail: null, localEvents: [] }, spine: { ts: NOW - 3600, title: '★예시★ 척추 이벤트', tier: 'T2', watcher: 'desk', reason: null }, binanceTag: { state: 'OBSERVED', tags: ['Seed'], direction: null, updatedTs: NOW - 86400, reason: null, detail: null }, lastAlert: { ts: NOW - 1800, tsExact: true, severity: 'high', watcher: 'spine', title: '★예시★ 알림', reason: null } },
  { sym: 'AIN', ca: null, chain: 'ethereum', verdict: null, verdictDetail: null, isFinale: true, price: { px: null, chg: null, vol: null, reason: '가격판 실패', detail: null }, crime: { score: null, grade: null, inUniverse: false, gated: true, reason: '유니버스 밖', detail: null, localEvents: [] }, spine: { ts: null, title: null, tier: null, watcher: null, reason: '없음' }, binanceTag: { state: 'NONE', tags: [], direction: null, updatedTs: null, reason: '파일 없음', detail: null }, lastAlert: { ts: null, tsExact: false, severity: null, watcher: null, title: null, reason: null } },
], summary: { alerts1h: 2, topIncident: { sym: 'ARIA', severity: 'high', title: '★예시★ 알림', ts: NOW - 1800 }, spineRound: { ok: true, ageS: 600, nRows: 20, nUrgent: 1, nDigest: 3, kind: 'r', reading: '', err: null } },
  sources: { universeSource: 'watch.json', universe: { ok: true, n: 2, error: null }, board: { ok: true, ts: NOW, error: null }, radar: { ok: true, pending: false, ts: NOW, nCoins: 2, error: null }, spine: { ok: true, error: null }, alerts: { ok: true, nFetched: 5, error: null }, binanceTag: { filesRead: ['a.jsonl'], errors: [] } } };
const BUBBLE_LIST = { ok: true, dwf_n: 1, dwf_updated: NOW, coins: [
  { sym: 'ARIA', held: true, dwf: null, chains: [{ chain: 'bsc', verdict: '운전', chips: { team: 71.4, dwf: 0, drive: 0, mm: 0.74, cex: 12.1, dex: 0.33, dormant: 4.3 }, team30_cex: 0, team30_dex: 0.03, drive_n: 0, dormant_n: 3, woke_n: 0, ts: OLD, cov: 'partial' }] },
  { sym: 'YGG', held: true, dwf: 'DWF_CORE', chains: [{ chain: 'ethereum', verdict: '분배', chips: { team: 30, dwf: 2, drive: 1, mm: 0, cex: 10, dex: 1, dormant: 0 }, team30_cex: 3, team30_dex: 1, drive_n: 3, dormant_n: 0, woke_n: 0, ts: NOW - 3600, cov: 'full' }] },
] };
const nodes = [
  { id: '0xd90deaacd63053ea0bd702caef95f5d6b704ce3c', bal: 59_277_777, pct: 5.93, cls: 'team', name: 'ARIA 배분 Safe D', cat: 'team', entity: null, conf: 'observed', ev: [], moves: [] },
  { id: '0x73d8bd54f7cf5fab43fe4ef40a62d390644946db', bal: 46_213_373, pct: 4.62, cls: 'cex', name: '바이낸스', cat: 'cex', entity: 'Binance', conf: 'high', ev: [], moves: [] },
  { id: '0x53f78a071d04224b8e254e243fffc6d9f2f3fa23', bal: 347_988, pct: 0.035, cls: 'cex', name: '쿠코인', cat: 'cex', entity: 'KuCoin', conf: 'proven', ev: [], moves: [] },
  { id: '0xa0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0', bal: 200_000, pct: 0.02, cls: 'cex', name: 'MEXC', cat: 'cex', entity: 'MEXC', conf: 'proven', ev: [], moves: [] },
  { id: '0x28aee52c0000000000000000000000000000beef', bal: 7_380_541, pct: 0.74, cls: 'mm', name: 'MM 봇 #9b19', cat: 'mm', entity: null, conf: 'inferred', ev: ['★예시★ 거래소 왕복'], moves: [] },
];
const BUBBLE_ARIA = { ok: true, sym: 'ARIA', chain: 'bsc', ca: CA, supply: 1e9, price: 0.0123, ts: OLD, cov_note: '원장 일부', explorer: 'https://bscscan.com', verdict: '운전', reasons: ['팀 묶음 30일 거래소·DEX 도착 0.03% — 사실상 무이동', '이전 운전 판정은 시장 미시구조 근거'], prev: { v: '운전', big: '운전', why: '', act: '' },
  chips: { team: 71.45, dwf: 0, drive: 0, mm: 0.738, cex: 12.14, dex: 0.33, dormant: 4.295 },
  team_flows: { '7d': { cex_pct: 0, dex_pct: 0, wd_pct: 0, partial: true, cex_by: {}, by_src: [] }, '30d': { cex_pct: 0, dex_pct: 0.032, wd_pct: 0, partial: true, cex_by: {}, by_src: [{ addr: '0x3fae83fefb947952ccca9ee13d4b15d166d70075', name: 'ARIA 배분 Safe E', amt: 321_713, pct: 0.032 }] }, '90d': { cex_pct: 0.1, dex_pct: 0.05, wd_pct: 0, partial: false, cex_by: { Binance: 0.1 }, by_src: [] } },
  market: { '7d': { net_in: 0, net_pct: 0.1, partial: false }, '30d': { net_in: 0, net_pct: -0.2, partial: false }, '90d': { net_in: 0, net_pct: 0.3, partial: false } },
  mm_flows: { '30d': { ext: 0.1, cex: 0.2, dex: 0, retained: 0.4, withdraw: 0, partial: false } },
  dwf: { n_wallets: 0, touches: 0, in_amt: 0, in_pct: 0, feeders: [], last: null }, dwf_note: NOTE, dwf_watch: null, drive: [],
  dormant: [{ addr: '0x55179d328a60338453f8fc35200a958b043a8418', amount: 17_650_000, pct: 1.765, src: 'memo', src_cls: 'team', src_label: '휴면 릴레이', received_at: NOW - 86400 * 200, last_move: NOW - 86400 * 150, idle_days: 150, kind: 'relay' }],
  woke: [{ addr: '0x212ea08aade1bad779057fb37aaa4377fc61c071', amt: 53919.7, pct: 0.0054, idle_before: 31.08, first_ts: NOW - 7200, to: { '기타': 53919.7 }, bal: 27212640 }], pumps: [], team_proxy: [], team_n: 2, mm_n: 1, nodes, links: [{ s: nodes[0]!.id, t: nodes[1]!.id, amt: 1_000_000, n: 3, last: NOW - 86400 }] };
const TEAM = { ts: NOW - 600, days: 7, label_snapshot: '11-05', coins: [
  { sym: 'ARIA', chain: 'bsc', held: true, status: '잠잠', line: '★예시★ ARIA 팀 물량: 7일 이동 없음', remaining: 900_000, held_now: 900_000, cex: 0, dex: 0, dex_sell: 0, dex_move: 0, dex_unk: 0, bridge: 0, other: 0, total: 900_000, last_risky: null, bar: {}, n_wallets: 1, explorer: 'https://bscscan.com', dormant: { n: 16, still: 16, amt: 5.5e8, pct: 5.483, src: 'table', woke: [] }, wallets: [{ addr: nodes[0]!.id, label: '★예시★ 배분 Safe D', cat: 'team', bal: 900_000 }], events: [] },
  { sym: 'ZZZ', chain: 'ethereum', held: false, status: '매도 중', line: '★예시★ ZZZ 팀 매도', remaining: 1, held_now: 1, cex: 50, dex: 0, dex_sell: 0, dex_move: 0, dex_unk: 0, bridge: 0, other: 0, total: 51, last_risky: NOW - 100, bar: {}, n_wallets: 1, explorer: null, dormant: null, wallets: [], events: [{ ts: NOW - 3600, wallet: '★예시★ ZZZ 금고', src: '0x5281b722c330752cb03b0932723666ad986fb315', kind: 'cex', dest: '비트겟', hops: 1, amt: 303712, usd: 6959, tx: '0x61a8', role: 'routine' }] },
], _meta: { complete: true, age_s: 600 } };
const BASKET = { ok: true, ts: NOW - 300, age_s: 300, coins: [
  { sym: 'BABY', tier: 'B', status: 'hold', chains: ['ethereum'], px: 0.5, chg24: 1.2, comp: [{ k: 'team', pct: 5 }, { k: 'cex', pct: 20 }], fverdict: { v: 'hold', big: '방치', sub: '', act: '지켜보기', why: '', confirm: '' }, flags: [], verdict: '방치', ev_n24: 0 },
  // HOME 꼴: 거래소 항목 없음(실제 ~9.6%) · 팀만 — 0% 로 그리면 안 된다
  { sym: 'HOME', tier: 'C', status: 'hold', chains: ['ethereum'], px: 0.02, chg24: -0.5, comp: [{ k: 'team', pct: 36.84 }, { k: 'lock', pct: 4.86 }, { k: 'unmeasured', pct: 58.13 }], fverdict: { v: 'hold', big: '방치', sub: '', act: '', why: '[10-20 재실행 · eth] 팀 지갑 조용', confirm: '' }, flags: [], verdict: '방치', ev_n24: 0, stale: true, hold_age: null },
] };

/** 기본 표는 '중요'(운전·분배 + 최근 새 움직임)만 — 전부 보려면 '전체' 칩 */
const showAll = async () => { const b = await screen.findByRole('button', { name: /^전체/ }); fireEvent.click(b); await waitFor(() => expect(screen.getAllByTestId('coin-row').length).toBeGreaterThanOrEqual(5)); };
function json(body: unknown, status = 200) { return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }); }
const routes: Record<string, unknown> = { 'api/watch': WATCH, 'api/v2/bubble/list': BUBBLE_LIST, 'api/v2/bubble/coin': BUBBLE_ARIA, 'api/v2/bubble/live': { ok: true, sym: 'ARIA', chain: 'bsc', lanes: [], totals: {} }, 'api/v2/flow/team': TEAM, 'api/v2/basket': BASKET, 'api/v2/basket?sym=': { ok: true, coin: { ...BASKET.coins[1], events: [{ ts: NOW - 600, rule: 'X3', title: '거래량 급증', who: '바이낸스 현물 거래량', sev: 2, usd: 1000, pct: 3, n: 12, first_ts: NOW - 86400 * 3 }], hold: [], top: [], flows: null, ev_last: { ts: NOW - 7200, title: '거래량 급증' }, status: '매수 2순위' } }, 'api/v2/coins-band': { ok: true, coins: [] }, 'api/lanes': { ok: true, lanes: [] } };
beforeEach(() => {
  globalThis.fetch = vi.fn(async (input: any) => {
    const u = typeof input === 'string' ? input : input.url;
    const key = Object.keys(routes).sort((a, b) => b.length - a.length).find((k) => u.includes(k));
    return key ? json(routes[key]) : json({ ok: false, why: 'no route ' + u }, 404);
  }) as any;
  window.history.replaceState(null, '', '/?hub=nexus&nx=%2Fcoins');
  (window as any).matchMedia = (q: string) => ({ matches: true, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
});
afterEach(() => cleanup());

describe('코인 작업대 목록(A)', () => {
  it('네 원천 합집합 · 없는 칸은 미측정/감시 밖 · 열은 다섯(종목·판정·가격·팀 %·최근 활동) · 꼬리표는 최대 하나', async () => {
    render(<Workspace />);
    await showAll();
    const syms = screen.getAllByTestId('coin-row').map((r) => r.getAttribute('data-sym'));
    for (const s of ['ARIA', 'YGG', 'AIN', 'ZZZ', 'BABY']) expect(syms).toContain(s);
    const heads = Array.from(document.querySelectorAll('table.ws-tbl thead th')).map((t) => t.textContent);
    expect(heads).toEqual(['종목', '판정', '가격 · 24H', '팀 %', '최근 활동']);
    const aria = screen.getAllByTestId('coin-row').find((r) => r.getAttribute('data-sym') === 'ARIA')!;
    expect(within(aria).getByText('운전')).toBeTruthy();
    expect(within(aria).getByText('★예시★ 알림')).toBeTruthy(); // 최근 활동
    expect(aria.getAttribute('title')).toMatch(/자료 20시간 전/); // 자료 나이는 칸에 올리면
    expect(aria.querySelectorAll('td:first-child .ws-chip').length).toBeLessThanOrEqual(1);
    const ain = screen.getAllByTestId('coin-row').find((r) => r.getAttribute('data-sym') === 'AIN')!;
    expect(within(ain).getAllByText('미측정').length).toBeGreaterThan(0);
    expect(ain.querySelector('[title="가격 못 잼 · 가격판 실패"]')?.textContent).toBe('—'); // 빈 칸은 — + 이유 툴팁(0 아님)
    expect(within(ain).getByText('막판')).toBeTruthy();
    const zzz = screen.getAllByTestId('coin-row').find((r) => r.getAttribute('data-sym') === 'ZZZ')!;
    expect(zzz.querySelector('td:last-child')!.textContent).toBe('—'); // 감시 밖
  });
  it('맨 위 "지금 봐야 할 것": 운전·분배 + 최근 새 움직임만, 쉬운 한 줄. 4칸 요약띠는 없다', async () => {
    render(<Workspace />);
    const now = await screen.findByTestId('now-list');
    await waitFor(() => expect(within(now).getByText('ARIA')).toBeTruthy());
    expect(now.textContent).toContain('디떱·MM 손이 만지는 중 · ★예시★ 알림');
    expect(within(now).queryByText('BABY')).toBeNull(); // 방치 판정은 올리지 않는다
    expect(document.body.textContent).not.toContain('팀·MM → 거래소 24h');
    fireEvent.click(within(now).getByText('ARIA'));
    expect(decodeURIComponent(window.location.href)).toMatch(/sym=ARIA/);
  });
  it('감시 상태 칸: 값 있는 것만 그린다(등급 없음·레인 판정·이어 보기 줄 없음), 전부 0 이면 칸 자체가 없다', async () => {
    render(<Workspace />);
    const strip = await screen.findByTestId('watch-strip');
    expect(within(strip).getByText('최근 1시간 알림')).toBeTruthy();
    expect(within(strip).getByText('가장 센 사건')).toBeTruthy();
    expect(within(strip).getByText(/구조 관측 등급/)).toBeTruthy();
    expect(within(strip).queryByText('등급 없음')).toBeNull();
    expect(within(strip).queryByText('레인 성적표')).toBeNull();
    expect(strip.hasAttribute('open')).toBe(false); // 기본 접힘
    cleanup();
    const saved = routes['api/watch'];
    routes['api/watch'] = { ...(WATCH as any), rows: (WATCH as any).rows.map((r: any) => ({ ...r, isFinale: false, crime: { ...r.crime, grade: null, score: null } })), summary: { alerts1h: 0, topIncident: null, spineRound: { ok: true, ageS: 60, nRows: 1, nUrgent: 0, nDigest: 0, kind: 'r', reading: '', err: null } }, sources: { ...(WATCH as any).sources } };
    try {
      render(<Workspace />);
      await screen.findByTestId('now-list');
      await waitFor(() => expect(screen.getAllByTestId('coin-row').length).toBeGreaterThan(0));
      expect(screen.queryByTestId('watch-strip')).toBeNull();
    } finally { routes['api/watch'] = saved; }
  });
  it('판정 칩 하나 + 범위 고르기 한 줄 · 검색', async () => {
    render(<Workspace />);
    await showAll();
    fireEvent.click(screen.getByRole('button', { name: /^분배/ }));
    await waitFor(() => expect(screen.getAllByTestId('coin-row').map((r) => r.getAttribute('data-sym'))).toEqual(['YGG']));
    fireEvent.click(screen.getByRole('button', { name: /^전체/ }));
    fireEvent.change(screen.getByLabelText('종목 찾기'), { target: { value: 'ba' } });
    await waitFor(() => expect(screen.getAllByTestId('coin-row').map((r) => r.getAttribute('data-sym'))).toEqual(['BABY']));
    expect(screen.getAllByLabelText('범위').length).toBe(1); // 범위 칩 줄은 선택 상자 하나로
  });
  it('중요 칩이 기본: 중요가 아닌 종목은 "나머지 N종 펼치기" 뒤에 접혀 있다', async () => {
    render(<Workspace />);
    const toggle = await screen.findByTestId('rest-toggle');
    const before = screen.getAllByTestId('coin-row').map((r) => r.getAttribute('data-sym'));
    expect(before).toContain('ARIA'); expect(before).not.toContain('BABY');
    expect(toggle.textContent).toMatch(/^나머지 \d+종 펼치기$/);
    fireEvent.click(toggle);
    await waitFor(() => expect(screen.getAllByTestId('coin-row').map((r) => r.getAttribute('data-sym'))).toContain('BABY'));
  });
});

describe('코인 작업대 상세(B)', () => {
  it('줄 클릭 → 한 줄 판정 · 연결 근거 그림(선·상자·배지) · 메모 원문 · 팀 물량 · 사건 · 이전 화면 링크', async () => {
    render(<Workspace />);
    await waitFor(() => expect(screen.getAllByTestId('coin-row').length).toBeGreaterThanOrEqual(1));
    fireEvent.click(screen.getAllByTestId('coin-row').find((r) => r.getAttribute('data-sym') === 'ARIA')!);
    const det = await screen.findByTestId('detail');
    expect(decodeURIComponent(window.location.href)).toMatch(/sym=ARIA/);
    await waitFor(() => expect(within(det).getByTestId('ev-graph')).toBeTruthy());
    const ev = within(det).getByTestId('evidence');
    const edges = within(ev).getAllByTestId('ev-edge');
    expect(edges.length).toBeGreaterThanOrEqual(6); // 허브→4 거래소 + DWF→MEXC/KuCoin/Gate + 원장 1
    expect(edges.some((e) => e.textContent?.includes('38건') && e.textContent?.includes('USDT'))).toBe(true);
    const nodesEl = within(ev).getAllByTestId('ev-node');
    expect(nodesEl.some((n) => n.getAttribute('data-kind') === 'mm' && n.getAttribute('data-badge') === '추정')).toBe(true);
    expect(nodesEl.some((n) => n.getAttribute('data-kind') === 'cex' && n.textContent?.includes('MEXC'))).toBe(true);
    expect(within(ev).getAllByText(/네 거래소에 걸친 한 MM 계정/).length).toBeGreaterThan(0);
    expect(within(ev).getByText(/교차 토큰 FF·ZTC·VOOI·ZKP/)).toBeTruthy();
    expect(within(ev).getByTestId('dwf-note').textContent).toBe(NOTE);
    expect(within(ev).getByText(/확정 \d+ · 추정 \d+ · 미확인 \d+/)).toBeTruthy();
    // 한 줄 판정 + 신선도 경고
    expect(within(det).getByTestId('one-line').textContent).toMatch(/ARIA 운전 — 팀 묶음 30일/);
    expect(within(det).getByTestId('freshness').className).toMatch(/warn/);
    expect(within(det).getByTestId('freshness').textContent).toMatch(/20시간 전 · 일 1회 05:10 배치/);
    // 7 칩 · 팀 물량 · 사건
    expect(within(det).getByTestId('chips7').textContent).toMatch(/팀·금고.*디떱.*운전.*MM.*거래소.*잠자는 물량.*팀→거래소·DEX 30일/);
    const tp = within(det).getByTestId('team-panel');
    expect(within(tp).getByText('ARIA 배분 Safe E')).toBeTruthy();
    expect(within(tp).getByText(/7일 거래소 도착/)).toBeTruthy();
    expect(tp.textContent).toMatch(/16곳 중 16곳 아직 · 5\.5억 \(공급 5\.5% · 분모 = 총공급\)/); // pct 는 이미 % (×100 금지)
    expect(within(tp).getByText(/잠자는 물량\(지도\) 1곳/)).toBeTruthy();
    expect(tp.textContent).toMatch(/→ 기타 5만/); // woke.to 가 객체({라벨: 양})여도 글자로(React #31 회귀)
    const ep = within(det).getByTestId('events-panel');
    expect(within(ep).getByText('★예시★ 척추 이벤트')).toBeTruthy();
    expect(within(ep).getByText(/7일간 팀 지갑 이동 없음/)).toBeTruthy();
    // 링크: KOL · 탐색기 · 이전 화면 넷
    expect(within(det).getByText('KOL 레이더').getAttribute('href')).toContain('kol');
    expect(decodeURIComponent(within(det).getByText('탐색기').getAttribute('href') || '')).toContain(`/explorer/token/bsc/${CA}`);
    for (const t of ['종목', '감시', '팀 물량', '보유자 지도']) expect(screen.getAllByText(t).length).toBeGreaterThan(0);
  });
  it('지도 밖 종목(ZZZ)은 연결 근거·지도 미관측이라 쓰고 팀 칸은 보인다', async () => {
    window.history.replaceState(null, '', '/?hub=nexus&nx=%2Fcoins%3Fsym%3DZZZ');
    render(<Workspace />);
    await screen.findByTestId('detail');
    // 체인이 자료에서 정해지면 상세가 다시 붙는다(key) — 매번 다시 찾는다
    const det = () => screen.getByTestId('detail');
    await waitFor(() => expect(det().textContent).toMatch(/ZZZ 팀 매도/));
    expect(within(det()).getByText(/보유자 지도 배치에 없는 종목/)).toBeTruthy();
    expect(within(det()).getByText(/이 종목은 보유자 지도\(bubble\) 배치에 없다/)).toBeTruthy();
    expect(within(det()).getByText(/워치리스트 밖/)).toBeTruthy();
  });
  it('애드덤: 거래소 항목 없는 HOME 은 0% 가 아니라 미측정 · 팀 분해 · 딱지 판정일 · 묶음 시작 · 소스 문구', async () => {
    render(<Workspace />);
    await showAll();
    await waitFor(() => expect(screen.getAllByTestId('coin-row').some((r) => r.getAttribute('data-sym') === 'HOME')).toBeTruthy());
    const home = screen.getAllByTestId('coin-row').find((r) => r.getAttribute('data-sym') === 'HOME')!;
    const tds = home.querySelectorAll('td.num');
    const texts = Array.from(tds).map((t) => t.textContent || '');
    expect(texts.some((t) => t.startsWith('41.7%'))).toBeTruthy(); // 팀 36.84 + 락 4.86 = 총공급 기준
    expect(home.querySelector('td.tp')!.getAttribute('title')).toMatch(/락·베스팅 4\.9%/); // 분해는 칸에 올리면
    expect(texts.some((t) => /^0(\.0+)?%/.test(t))).toBeFalsy();
    expect(home.querySelector('[data-testid="verdict-ev"]')!.getAttribute('title')).toMatch(/딱지 10-20/); // 딱지 판정일(툴팁)
    fireEvent.click(home);
    const det = () => screen.getByTestId('detail');
    await waitFor(() => expect(det().textContent).toMatch(/판정일 10-20/));
    const fold = within(det()).getByText(/바스켓\(옛 운전 종목 화면\) 상세/);
    fireEvent.click(fold);
    await waitFor(() => expect(screen.getByTestId('basket-detail')).toBeTruthy());
    const bd = screen.getByTestId('basket-detail').textContent || '';
    expect(bd).toMatch(/총공급 기준/);
    expect(bd).toMatch(/묶음 시작 .*최근 12건 중 첫 · 최초 아님/);
    expect(bd).toMatch(/마지막 2시간 전 · 거래량 급증/); // ev_last 는 객체({ts,title}) — NaN 금지
    expect(bd).not.toMatch(/NaN/);
    expect(bd).toMatch(/엔진 상태 매수 2순위 · 체인 ethereum/);
    expect(bd).toMatch(/소스 라벨은 사건 문구 그대로/);
  });
  it('옛 /coins/team 옆 패널(T11): 전 종목 최근 이동 접이 · 팀 메타줄(T12) · 관련 화면 링크(C2)', async () => {
    render(<Workspace />);
    const tr = await screen.findByTestId('team-recent');
    expect(tr.textContent).toMatch(/7일 거래소 도착 1종목 \(ZZZ\)/);
    fireEvent.click(within(tr).getByText(/팀 지갑 최근 이동/));
    expect(tr.textContent).toMatch(/★예시★ ZZZ 금고 → 비트겟/);
    fireEvent.click(screen.getAllByTestId('coin-row').find((r) => r.getAttribute('data-sym') === 'ARIA')!);
    await waitFor(() => expect(screen.getByTestId('team-meta').textContent).toMatch(/창 7일 · 라벨 스냅샷 11-05/));
  });
  it('운전 종목 표: 0 건 칩 숨김 · 칩 숫자 = 표 줄 수 · 판정 근거는 툴팁 · 내부 라벨 금지 · 열 다섯', async () => {
    render(<Workspace />);
    await screen.findByTestId('rest-toggle');
    const vchips = within(screen.getByTestId('chips-verdict')).getAllByRole('button');
    const shown = vchips.map((b) => b.getAttribute('data-v'));
    expect(shown).not.toContain('매집'); // 예시 자료에 매집 0 건
    expect(shown[0]).toBe('중요'); expect(shown[shown.length - 1]).toBe('전체');
    for (const b of vchips) {
      const n = Number(b.querySelector('.mut')!.textContent);
      fireEvent.click(b);
      await waitFor(() => expect(screen.queryAllByTestId('coin-row').length).toBe(n));
    }
    fireEvent.click(vchips.find((b) => b.getAttribute('data-v') === '중요')!);
    const aria = await waitFor(() => { const r = screen.getAllByTestId('coin-row').find((x) => x.getAttribute('data-sym') === 'ARIA'); if (!r) throw new Error('no'); return r; });
    expect(within(aria).getByTestId('verdict-ev').getAttribute('title')).toMatch(/온체인 운전 0\.00%/); // 근거 문장은 칸 아래 대신 툴팁
    expect(within(aria).getByTestId('verdict-cell').textContent).toBe('운전'); // 이월·소량 같은 꼬리 글자 없음
    expect(document.querySelector('[data-testid="coin-row"]')!.textContent).not.toMatch(/DWF_|ONCHAIN/); // 내부 라벨 금지
    expect(screen.queryByTestId('wide-toggle')).toBeNull();
    expect(document.querySelectorAll('table.ws-tbl thead th').length).toBe(5);
  });
  it('?legacy=1 → 옛 종목 화면 + 띠', async () => {
    window.history.replaceState(null, '', '/?hub=nexus&nx=%2Fcoins%3Flegacy%3D1');
    render(<Workspace />);
    expect(await screen.findByTestId('legacy-strip')).toBeTruthy();
    expect(screen.queryByTestId('workspace')).toBeNull();
  });
});
