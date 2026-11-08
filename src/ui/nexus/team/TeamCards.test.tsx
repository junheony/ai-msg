// @vitest-environment jsdom
/**
 * 팀 물량 카드 — 화면 동작 검사. 모든 응답은 ★예시★ 고정값(라이브 증거는 team-cards/ 스크린샷·audit.json).
 *  - 라벨 근거 띠·등급 칩: 등록부 주소만 '확정', Wintermute 4 는 '외부 태그 · 소유 미확증', 모르는 주소는 '미확정'
 *  - 분모 0 이면 막대 없음 + "비율 없음" · 잔고 null 은 '조회 실패(0 아님)'
 *  - swap=null 은 '스왑 미확인'(매도 아님) · 거래소 도착은 '매도' 라 쓰지 않음 · 확인 스왑만 '확인 스왑'
 *  - 오래됨 메타 · 실패 · tx/누구·왜/자금 추적/탐색기 링크 · 정렬·필터·검색 · 자세히(엔진 원문·지갑 잔고) 보존 · 출처 패널 dossier 요청
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import TeamCards from './TeamCards';

const NOW = 1_794_200_000; // 예시 요약 시각(초) = 11-09 13:53 KST
const WM4 = '0xf8191d98ae98d2f7abdfb63a9b0b812b93c873aa'; // 감사: 외부 태그(Etherscan) · 소유 미확증
const YGG_SAFE = '0x8e8d8015a7ffa49c83ee7a8773b0f69380cc6552'; // 근거 등록부 11-05: YGG 공식
const UNK = '0x7777777777777777777777777777777777777777';
const TX = '0x' + 'ab'.repeat(32);

const COIN_A = {
  sym: 'EXA', chain: 'ethereum', held: true, status: '매도 중', line: '★예시★ EXA 팀 물량: 매도 중 · 7일 거래소 10만개 · 남은 90만',
  remaining: 900_000, held_now: 900_000, cex: 100_000, dex: 5_000, dex_sell: 0, dex_move: 0, dex_unk: 5_000, bridge: 0, other: 0, total: 1_005_000, last_risky: NOW - 3600,
  bar: { held: 0.895, cex: 0.0995, dex: 0.005, other: 0 }, n_wallets: 3, explorer: 'https://etherscan.io',
  dormant: { n: 2, still: 2, amt: 50_000_000, pct: 5.0, src: 'table', woke: [] },
  wallets: [
    { addr: YGG_SAFE, label: '★예시★ 금고 Safe #8e8d', cat: 'watch', bal: 900_000 },
    { addr: UNK, label: '★예시★ 관찰 대상 0x7777…7777', cat: 'watch', bal: null },
  ],
  events: [
    { ts: NOW - 3600, wallet: 'Wintermute 4', src: WM4, kind: 'cex', dest: '예시 거래소', hops: 1, amt: 100_000, usd: 22_000, tx: TX, role: 'team' },
    { ts: NOW - 7200, wallet: '★예시★ 관찰 대상 0x7777', src: UNK, kind: 'dex', dest: '예시 DEX', hops: 1, amt: 5_000, usd: 1_100, tx: TX, role: 'team', swap: null },
  ],
};
const COIN_B = {
  sym: 'EXB', chain: 'bsc', held: false, status: '매도 멈춤', line: '★예시★ EXB 팀 물량: 매도 멈춤 · 남은 0',
  remaining: 0, held_now: 0, cex: 0, dex: 0, dex_sell: 0, dex_move: 0, dex_unk: 0, bridge: 0, other: 0, total: 0, last_risky: null,
  bar: { held: 0, cex: 0, dex: 0, other: 0 }, n_wallets: 10, explorer: 'https://bscscan.com', dormant: null,
  wallets: [{ addr: '0x8888888888888888888888888888888888888888', label: '★예시★ 팀 지갑', cat: 'team', bal: null }],
  events: [],
};
const COIN_C = {
  sym: 'EXC', chain: 'bsc', held: false, status: '매도 뜸함', line: '★예시★ EXC 팀 물량: 매도 뜸함',
  remaining: 10, held_now: 10, cex: 0, dex: 300, dex_sell: 300, dex_move: 0, dex_unk: 0, bridge: 0, other: 0, total: 310, last_risky: NOW - 86400 * 3,
  bar: { held: 0.03, cex: 0, dex: 0.97, other: 0 }, n_wallets: 1, explorer: 'https://bscscan.com', dormant: null,
  wallets: [{ addr: '0x28aee52c2dfd391fb5028615c930a9a7b43ca19b', label: 'MM 봇 #9b19', cat: 'team', bal: 10 }, { addr: '0x9999999999999999999999999999999999999999', label: '★예시★ 관찰 대상 0x9999…9999', cat: 'watch', bal: 5 }],
  events: [{ ts: NOW - 86400 * 3, wallet: 'MM 봇 #9b19', src: '0x28aee52c2dfd391fb5028615c930a9a7b43ca19b', kind: 'dex', dest: '예시 팬케이크', hops: 1, amt: 300, usd: 70_000, tx: TX, role: 'team', swap: true }],
};
const API = (over: Record<string, unknown> = {}) => ({
  ts: NOW, days: 7, coins: [COIN_A, COIN_B, COIN_C], label_snapshot: 'L예시-0001',
  rules: { held: ['EXA'], held_floor_usd: 20000, held_floor_supply_pct: 0.1, other_floor_usd_day: 250000 },
  _meta: { request_id: 'fl_team', engine: 'flow-engine/예시', label_snapshot: 'L예시-0001', complete: true, age_s: 120 }, ...over,
});
const DOSSIER = { ok: true, ts: NOW, who: { role: 'mm', label: '★예시★ MM 지갑', conf: 3, conf_ko: '높음', how: ['★예시★ Etherscan 통용 라벨 (override)', '★예시★ 소유 미확증 (key_wallets)'], forensic: { cls: 'mm', conf: 'med', ev: ['★예시★ 포렌식 메모'] } }, why: { code: 'mm', ko: '★예시★ MM 재고 보충(매도 아님)', conf: '낮음', ev: '★예시★ 근거' } };

let routes: Record<string, unknown>;
let calls: string[];
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
function mockFetch(fail = false) {
  calls = [];
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const u = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push(u);
    if (fail) throw new Error('예시 네트워크 실패');
    const key = Object.keys(routes).find((k) => u.includes(k));
    return key ? json(routes[key]) : json({ ok: false, why: `예시 없음 ${u}` }, 404);
  }) as unknown as typeof fetch;
}
beforeEach(() => {
  window.history.replaceState(null, '', '/?hub=nexus&nx=%2Fcoins%2Fteam');
  routes = { 'api/v2/dossier': DOSSIER, 'api/v2/flow/team': API() };
  mockFetch();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const card = (sym: string) => within(screen.getByTestId(`card-${sym}`));

describe('라벨 근거 — 소유 증거가 아니다', () => {
  it('띠에 등급별 주소 수와 등록부 날짜·감사 시각을 적는다', async () => {
    render(<TeamCards />);
    const band = await screen.findByTestId('band');
    expect(band.textContent).toContain('라벨은 소유 증거가 아니다');
    expect(band.textContent).toContain('확정 1(근거 등록부 2026-11-05)');
    expect(band.textContent).toContain('외부 태그·소유 미확증 1');
    expect(band.textContent).toContain('추정 1'); // MM 봇(감사 inferred)
    expect(band.textContent).toContain('감사 2026-11-09 05:55 KST');
    expect(band.textContent).toContain('거래소 도착 ≠ 매도');
  });
  it('Wintermute 4 는 MM 묶음 · 외부 태그 · 소유 미확증 으로 보이고 확정이라 쓰지 않는다', async () => {
    render(<TeamCards />);
    await screen.findByTestId('card-EXA');
    const a = card('EXA');
    const grp = (ko: string) => [...screen.getByTestId('card-EXA').querySelectorAll('.tc-gh')].find((n) => n.textContent!.startsWith(ko))!.closest('.tc-group')!;
    const mm = grp('MM(마켓메이커)');
    expect(mm.textContent).toContain('Wintermute 4');
    expect(mm.textContent).toContain('외부 태그 · 소유 미확증');
    expect(mm.textContent).toContain('잔고 미추적(이동만 관찰)');
    expect(mm.textContent).not.toContain('확정(근거 등록부)');
    const team = grp('팀 · 락 · 내부자');
    expect(team.textContent).toContain('확정(근거 등록부)');
    expect(team.textContent).toContain('★예시★ 금고 Safe #8e8d'); // 원문 라벨 그대로
    const cl = grp('미확정 클러스터 · 관찰');
    expect(cl.textContent).toContain('관찰 대상');
    expect(cl.textContent).toContain('잔고 조회 실패(0 아님)');
  });
  it('출처 패널: 스냅샷 근거(출처·시각·주의) + 요청 시 엔진 dossier 를 읽어 "소유 증거 아님" 과 같이 보인다', async () => {
    render(<TeamCards />);
    await screen.findByTestId('card-EXA');
    const prov = screen.getByTestId(`prov-${WM4.slice(-4)}`);
    expect(prov.textContent).toContain('REPORT_TEAM.md §4 · 2026-11-09 05:55 KST');
    expect(prov.textContent).toContain('etherscan_tag=Wintermute 4');
    expect(prov.textContent).toContain('owner_verified=false');
    expect(prov.textContent).toContain('소유 확인 안 됨');
    expect(prov.textContent).toContain('label_overrides_20261020_forensic.json');
    expect(prov.textContent).toContain('cex 도착≠매도');
    fireEvent.click(within(prov).getByText('불러오기(/api/v2/dossier)'));
    await waitFor(() => expect(prov.textContent).toContain('★예시★ MM 지갑'));
    expect(calls.some((u) => u.includes(`/api/v2/dossier?c=EXA&a=${WM4}&ch=ethereum`))).toBe(true);
    expect(prov.textContent).toContain('라벨 식별 확신 높음');
    expect(prov.textContent).toContain('소유 증거 아님');
    expect(prov.textContent).toContain('★예시★ 소유 미확증 (key_wallets)');
    // 모르는 주소: 확신·사유 알 수 없음
    const unk = screen.getByTestId(`prov-${UNK.slice(-4)}`);
    expect(unk.textContent).toContain('알 수 없음');
    expect(unk.textContent).toContain('출처 없음(관찰 목록)');
    // 등록부 주소: 원문 링크
    const reg = screen.getByTestId(`prov-${YGG_SAFE.slice(-4)}`);
    expect(reg.textContent).toContain('official');
    expect(within(reg).getByText('원문').getAttribute('href')).toBe('https://yieldguild.io/news/');
  });
});

describe('관찰 수량 — 분모·미확인', () => {
  it('분모가 있으면 막대 + 분모 글자(공급 아님), 0 이면 막대 없이 "비율 없음"', async () => {
    render(<TeamCards />);
    await screen.findByTestId('card-EXA');
    expect(screen.getByTestId('bar-EXA').textContent).toContain('분모 101만개 = 추적 2곳 잔고 + 7일 유출 · 공급 아님');
    expect(screen.getByTestId('bar-EXA').textContent).toContain('잔고 조회 실패 1곳은 분모에 빠짐(0 아님)');
    expect(screen.queryByTestId('bar-EXB')).toBeNull();
    expect(screen.getByTestId('nodenom-EXB').textContent).toContain('비율 없음 — 관찰 수량 0 — 잔고 조회 실패 1곳(0 아님)');
    expect(card('EXB').getByText('추적 잔고').parentElement!.textContent).toContain('미표시 9곳(MM·초과)');
    // 잠자던 지갑 % 는 총공급 분모 — 그렇게 적는다
    expect(card('EXA').getByText(/잠자던 지갑 2곳/).textContent).toContain('공급 5.0% · 분모 = 총공급');
  });
  it('swap=null 은 스왑 미확인(매도 아님), 거래소 도착은 매도라 쓰지 않음, swap=true 만 확인 스왑', async () => {
    render(<TeamCards />);
    await screen.findByTestId('card-EXA');
    const a = screen.getByTestId('card-EXA');
    expect(a.textContent).toContain('예시 DEX · DEX 도착(스왑 미확인)');
    expect(a.textContent).toContain('예시 거래소 · 거래소 도착');
    expect(a.textContent).toContain('입금 ≠ 매도');
    // 엔진 판정은 '엔진 판정 · 매도 중' 이라 적고 규칙을 붙인다 — 화면 자체 칩은 관찰 건수
    expect(a.textContent).toContain('엔진 판정 · 매도 중');
    expect(a.textContent).toContain('48시간 거래소·DEX 도착 2건');
    const c = screen.getByTestId('card-EXC');
    expect(c.textContent).toContain('예시 팬케이크 · 확인 스왑(대금 회수)');
    // 목록 화면: 이동 없는 관찰 지갑은 접힘(한 종목 화면에선 전부 펼침 — 딥링크 검사 참조)
    expect(c.querySelector('.tc-more-ents summary')!.textContent).toContain('1곳 더(7일 이동 없음 · 근거 등급 없음) · 잔고 5개');
    expect(c.querySelector('.tc-more-ents')!.textContent).toContain('★예시★ 관찰 대상 0x9999…9999');
    expect(c.textContent).toContain('1건 $70.0K');
    // 미확인 사건 어디에도 '매도' 단정 없음(엔진 원문·판정 칩 제외)
    const evTexts = [...a.querySelectorAll('.tc-ev .l1')].map((n) => n.textContent || '');
    expect(evTexts.some((t) => t.includes('매도'))).toBe(false);
  });
});

describe('보존 — 링크·자세히·메타·실패', () => {
  it('tx(체인 명시)·누구·왜·자금 추적·탐색기 링크와 엔진 원문·지갑 잔고가 자세히에 남는다', async () => {
    render(<TeamCards />);
    await screen.findByTestId('card-EXA');
    const a = screen.getByTestId('card-EXA');
    const tx = [...a.querySelectorAll('a')].find((l) => l.textContent === 'tx(ethereum)')!;
    expect(tx.getAttribute('href')).toBe(`https://etherscan.io/tx/${TX}`);
    const who = [...a.querySelectorAll('a')].find((l) => l.textContent === '누구·왜 →')!;
    expect(who.getAttribute('data-nx-href')).toBe(`/coins/wallet?c=EXA&a=${WM4}&ch=ethereum`);
    expect(who.getAttribute('href')).toMatch(/^\/\?nx=\/coins\/wallet/); // 허브 네이티브 주소(화면 안 이동)
    const flow = [...a.querySelectorAll('a')].find((l) => l.textContent === '★예시★ 금고 Safe #8e8d' && l.getAttribute('data-nx-href'))!;
    expect(flow.getAttribute('data-nx-href')).toBe(`/coins/flow?tok=ethereum:EXA&addr=${YGG_SAFE}&win=7d`);
    expect([...a.querySelectorAll('a')].some((l) => l.getAttribute('href') === `https://etherscan.io/address/${YGG_SAFE}`)).toBe(true);
    expect(a.textContent).toContain('★예시★ EXA 팀 물량: 매도 중 · 7일 거래소 10만개 · 남은 90만'); // 엔진 원문 그대로
    expect(a.textContent).toContain('추적 지갑 잔고(엔진 목록');
    expect(a.textContent).toContain('조회 실패'); // bal null
    expect(a.textContent).toContain('EXA 한 화면으로 →');
    // 머리 링크(종목·자금 추적·보유자 지도) 보존
    expect(screen.getByText('자금 추적').getAttribute('data-nx-href')).toBe('/coins/flow');
    expect(screen.getByText('보유자 지도').getAttribute('data-nx-href')).toBe('/coins/bubble');
  });
  it('메타: 요약 KST·라벨 스냅샷·추세 없음 · 오래됨 표시', async () => {
    routes['api/v2/flow/team'] = API({ _meta: { complete: false, age_s: 4000, label_snapshot: 'L예시-0001', engine: 'flow-engine/예시' } });
    render(<TeamCards />);
    const meta = await screen.findByTestId('meta');
    expect(meta.textContent).toContain('요약 11-09 13:53 KST (4000초 전 · 오래됨 — 수집 미완료)');
    expect(meta.textContent).toContain('라벨 스냅샷 L예시-0001');
    expect(meta.textContent).toContain('추세 그래프 없음(이력 API 없음)');
  });
  it('실패하면 못 읽음', async () => {
    mockFetch(true);
    render(<TeamCards />);
    expect((await screen.findByText(/못 읽음/)).textContent).toContain('예시 네트워크 실패');
  });
  it('딥링크 ?sym= 이면 그 종목만 묻고 자세히가 열린 채 뒤로 링크가 있다', async () => {
    window.history.replaceState(null, '', '/?hub=nexus&nx=%2Fcoins%2Fteam&sym=EXA');
    routes['api/v2/flow/team?coin=EXA'] = API({ coins: [COIN_A] });
    render(<TeamCards />);
    await screen.findByTestId('card-EXA');
    expect(calls.some((u) => u.includes('/api/v2/flow/team?coin=EXA'))).toBe(true);
    expect(screen.getByText('← 전체 종목').getAttribute('data-nx-href')).toBe('/coins/team');
    expect(screen.getByTestId('card-EXA').querySelector('details.tc-det')!.hasAttribute('open')).toBe(true);
    expect(screen.queryByText('EXA 한 화면으로 →')).toBeNull();
    expect(document.querySelector('.tc-more-ents')).toBeNull(); // 한 종목 화면은 주체 전부 펼침
  });
});

describe('정렬·필터·검색', () => {
  const order = () => [...document.querySelectorAll('.tc-card')].map((n) => n.id.replace('tc-', ''));
  it('기본 최근순 → 스왑$순 → 이름순', async () => {
    render(<TeamCards />);
    await screen.findByTestId('card-EXA');
    expect(order()).toEqual(['EXA', 'EXC', 'EXB']);
    fireEvent.change(screen.getByLabelText('정렬'), { target: { value: 'swap7' } });
    expect(order()[0]).toBe('EXC');
    fireEvent.change(screen.getByLabelText('정렬'), { target: { value: 'sym' } });
    expect(order()).toEqual(['EXA', 'EXB', 'EXC']);
  });
  it('필터 칩: 확인 스왑 있음 · 잔고 모름 · 체인 · 검색', async () => {
    render(<TeamCards />);
    await screen.findByTestId('card-EXA');
    fireEvent.click(screen.getByRole('button', { name: /확인 스왑 있음/ }));
    expect(order()).toEqual(['EXC']);
    fireEvent.click(screen.getByRole('button', { name: /잔고 모름/ }));
    expect(order()).toEqual(['EXB']);
    fireEvent.click(screen.getByRole('button', { name: /^전체/ }));
    fireEvent.click(screen.getByRole('button', { name: 'bsc' }));
    expect(order()).toEqual(['EXC', 'EXB']);
    fireEvent.click(screen.getByRole('button', { name: '모든 체인' }));
    fireEvent.change(screen.getByLabelText('검색'), { target: { value: 'wintermute' } });
    expect(order()).toEqual(['EXA']);
    fireEvent.change(screen.getByLabelText('검색'), { target: { value: '없는글자zzz' } });
    expect(screen.getByText('조건에 맞는 종목 없음')).toBeTruthy();
  });
});
