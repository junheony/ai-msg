import { describe, expect, it } from 'vitest';
import { ageTone, ageTxt, coverageOf, defaultOrder, filterRows, mergeRows, sortRows, verdictEvidence, SMALL_PCT, PICK_KO, VERDICTS, type Pick } from './merge';

const bubble = { coins: [
  { sym: 'ARIA', held: true, dwf: 'DWF_CORE', chains: [{ chain: 'bsc', verdict: '운전', chips: { team: 71.45, dwf: 0, drive: 0, mm: 0.738, cex: 12.14, dex: 0.33, dormant: 4.295 }, team30_cex: 0, team30_dex: 0.0322, ts: 1794168603 }] },
  { sym: 'YGG', held: true, dwf: null, chains: [{ chain: 'ethereum', verdict: '분배', chips: { team: 25.3, cex: 40 }, team30_cex: 16.51, team30_dex: 0.01, ts: 1794100000 }] },
  { sym: 'ELSA', held: false, dwf: null, chains: [{ chain: 'base', verdict: '운전', chips: {}, ts: 1794100000 }] },
] };
const watch = { rows: [
  { sym: 'ARIA', ca: '0x5d3a', chain: 'bsc', verdict: '락업집중', isFinale: false, price: { px: 0.16059, chg: 1.089, vol: 18608136, reason: null }, crime: { score: 78.75, grade: 'A', localEvents: [] }, spine: { ts: 1794218418, title: 'ARIA 7d 상승', tier: 'observed', watcher: 'det_move' }, binanceTag: { state: 'OBSERVED', tags: ['위험도 낮음', '알파 상장'] }, lastAlert: { ts: 1794209702, tsExact: true, severity: 'critical', watcher: 'crash-watch', title: 'ARIA -10%' } },
  { sym: 'AIN', ca: null, chain: 'bsc', verdict: null, isFinale: true, price: { px: null, chg: null, vol: null, reason: '보드 없음' }, crime: { score: null, grade: null, reason: '유니버스 밖', localEvents: [{ type: 'x', severity: 'high', conf: 1 }] }, spine: { ts: null }, binanceTag: { state: 'S0', tags: [], reason: '라벨 없음' }, lastAlert: { ts: 1794225903, severity: 'critical', title: 'AIN -17%' } },
] };
const team = { ts: 1794228060, coins: [
  { sym: 'ARIA', chain: 'bsc', held: true, status: '매도 멈춤', line: 'ARIA 팀 물량: 매도 멈춤', cex: 0, dex: 29937 },
  { sym: 'ZZZ', chain: 'arbitrum', held: false, status: '매도 중', line: 'ZZZ 팀 물량', cex: 1000, dex: 0 },
] };
const basket = { coins: [
  { sym: 'ARIA', tier: 'primary', status: '매수 2순위', px: 0.16249, chg24: 1.52, comp: [{ k: 'cex', pct: 12 }, { k: 'team', pct: 60 }, { k: 'lock', pct: 8 }], fverdict: { big: '방치', act: '감시' } },
  { sym: 'BABY', tier: 'secondary', status: '보류', px: 0.01, chg24: -2, comp: [{ k: 'cex', pct: 50 }, { k: 'insider', pct: 5 }], fverdict: { big: '매집', sub: '소량', act: '기다림' } },
] };

describe('mergeRows — 네 원천 합집합', () => {
  const rows = mergeRows({ watch, bubble, team, basket });
  const by = (s: string) => rows.find((r) => r.sym === s)!;
  it('심볼 합집합 ARIA YGG ELSA AIN ZZZ BABY', () => {
    expect(rows.map((r) => r.sym).sort()).toEqual(['AIN', 'ARIA', 'BABY', 'ELSA', 'YGG', 'ZZZ']);
  });
  it('ARIA: 지도 판정이 바스켓 판정보다 우선, 감시 가격·등급, 팀 엔진 판정, 체인 bsc', () => {
    const a = by('ARIA');
    expect(a.verdict).toBe('운전'); expect(a.verdictSrc).toBe('bubble');
    expect(a.px).toBe(0.16059); expect(a.grade).toBe('A'); expect(a.score).toBe(78.75);
    expect(a.teamPct).toBeCloseTo(71.45); expect(a.cexPct).toBeCloseTo(12.14); expect(a.team30).toBeCloseTo(0.0322);
    expect(a.teamStatus).toBe('매도 멈춤'); expect(a.basketStatus).toBe('매수 2순위');
    expect(a.chain).toBe('bsc'); expect(a.held).toBe(true); expect(a.dwfTier).toBe('DWF_CORE');
    expect(a.ts).toBe(1794168603); expect(a.tsSrc).toBe('bubble');
    expect(a.in).toEqual({ watch: true, bubble: true, team: true, basket: true });
    expect(a.tags).toEqual(['위험도 낮음', '알파 상장']);
  });
  it('BABY: 지도 없음 → 바스켓 판정·가격, 팀% = team+lock+insider 합(5), 거래소% 50', () => {
    const b = by('BABY');
    expect(b.verdict).toBe('매집'); expect(b.verdictSrc).toBe('basket'); expect(b.verdictSub).toBe('소량');
    expect(b.px).toBe(0.01); expect(b.teamPct).toBe(5); expect(b.cexPct).toBe(50); expect(b.ts).toBeNull();
  });
  it('AIN: 가격·등급 없음은 null(0 아님) + 사유 보존, 위험 사건 1', () => {
    const a = by('AIN');
    expect(a.px).toBeNull(); expect(a.priceReason).toBe('보드 없음'); expect(a.grade).toBeNull(); expect(a.crimeReason).toBe('유니버스 밖');
    expect(a.riskN).toBe(1); expect(a.verdict).toBeNull(); expect(a.teamPct).toBeNull();
  });
  it('ZZZ: 팀 물량만 → 자료 시각은 팀 요약 ts', () => {
    const z = by('ZZZ');
    expect(z.ts).toBe(1794228060); expect(z.tsSrc).toBe('team'); expect(z.in.team).toBe(true); expect(z.in.watch).toBe(false);
  });
  it('filter: 워치리스트 2 · 보유 2 · 디떱 1 · 미측정 2 · 검색 ', () => {
    expect(filterRows(rows, { pick: 'watch' }).map((r) => r.sym).sort()).toEqual(['AIN', 'ARIA']);
    expect(filterRows(rows, { pick: 'held' }).map((r) => r.sym).sort()).toEqual(['ARIA', 'YGG']);
    expect(filterRows(rows, { pick: 'dwf' }).map((r) => r.sym)).toEqual(['ARIA']);
    expect(filterRows(rows, { verdict: '미측정' }).map((r) => r.sym).sort()).toEqual(['AIN', 'ZZZ']);
    expect(filterRows(rows, { verdict: '운전' }).map((r) => r.sym).sort()).toEqual(['ARIA', 'ELSA']);
    expect(filterRows(rows, { q: 'yg' }).map((r) => r.sym)).toEqual(['YGG']);
  });
  it('기본 순서: 운전 → 분배 → 매집 → 방치, 판정 없는 종목은 뒤; 정렬에서 미측정은 항상 뒤', () => {
    const o = defaultOrder(rows).map((r) => r.sym);
    expect(o.slice(0, 2).sort()).toEqual(['ARIA', 'ELSA']);
    expect(o[2]).toBe('YGG'); expect(o[3]).toBe('BABY');
    expect(o.slice(4).sort()).toEqual(['AIN', 'ZZZ']);
    const s = sortRows(rows, 'score', -1).map((r) => r.sym);
    expect(s[0]).toBe('ARIA'); expect(s.slice(1).length).toBe(5);
    const asc = sortRows(rows, 'score', 1).map((r) => r.sym);
    expect(asc[0]).toBe('ARIA'); // 값 있는 건 하나뿐이라 앞, 나머지 미측정은 뒤
  });
});
describe('자료 나이', () => {
  const now = 1794228000;
  it('16시간 넘으면 warn, 32시간 넘으면 bad, 없으면 na', () => {
    expect(ageTone(now - 3600, now)).toBe('ok');
    expect(ageTone(now - 17 * 3600, now)).toBe('warn');
    expect(ageTone(now - 40 * 3600, now)).toBe('bad');
    expect(ageTone(null, now)).toBe('na');
    expect(ageTxt(now - 17 * 3600, now)).toBe('17시간 전');
    expect(ageTxt(null, now)).toBe('미관측');
    expect(ageTxt(now - 3 * 86400, now)).toBe('3일 전');
  });
});

describe('판정 근거 한 줄(11-14 운전 종목 표)', () => {
  // 실데이터 꼴(11-14 /api/v2/bubble/list): HOME 분배 0.09% · ARIA 운전 칩 0 · ELSA 운전 + 팀→거래소 6.30% · MUBARAK 분배 10.07%
  const live = { coins: [
    { sym: 'HOME', chains: [{ chain: 'ethereum', verdict: '분배', chips: { team: 30 }, team30_cex: 0.09, team30_dex: 0, ts: 1 }] },
    { sym: 'ARIA', chains: [{ chain: 'bsc', verdict: '운전', chips: { drive: 0 }, team30_cex: 0, team30_dex: 0.03, drive_n: 3, ts: 1 }] },
    { sym: 'ELSA', chains: [{ chain: 'base', verdict: '운전', chips: { drive: 0.01 }, team30_cex: 6.3, team30_dex: 0, drive_n: 6, ts: 1 }] },
    { sym: 'MUBARAK', chains: [{ chain: 'bsc', verdict: '분배', chips: {}, team30_cex: 10.07, team30_dex: 0, ts: 1 }] },
    { sym: 'DRV', chains: [{ chain: 'bsc', verdict: '운전', chips: { drive: 2.4 }, team30_cex: 0, team30_dex: 0, drive_n: 5, ts: 1 }] },
    { sym: 'MM', chains: [{ chain: 'bsc', verdict: '분배', chips: {}, team30_cex: 0, team30_dex: 0, ts: 1 }] },
  ] };
  const rows = mergeRows({ bubble: live });
  const ev = (s: string) => verdictEvidence(rows.find((r) => r.sym === s)!)!;
  it('분배 0.5% 미만은 소량 — 판정은 그대로, 크기를 같이', () => {
    expect(ev('HOME')).toMatchObject({ flag: '소량', conf: '확인' });
    expect(ev('HOME').line).toBe('30일 팀→ 0.09%');
    expect(ev('MUBARAK').flag).toBeNull();
    expect(ev('MUBARAK').line).toBe('30일 팀→ 10.1%');
  });
  it('운전 칩 0.5% 미만은 이월(추정) · 0.5% 이상은 새 온체인 근거(확인)', () => {
    expect(ev('ARIA')).toMatchObject({ flag: '이월', conf: '추정', line: '온체인 운전 0.00%' }); // 이월은 딱지로만(한 줄에 두 번 안 씀)
    expect(ev('ARIA').line).not.toMatch(/이월/);
    expect(ev('DRV')).toMatchObject({ flag: null, conf: '확인', line: '온체인 운전 2.40% · 지갑 5' });
  });
  it('운전이 팀→거래소 0.5% 이상을 덮으면 분배 겹침', () => {
    expect(ev('ELSA').flag).toBe('분배 겹침');
    expect(ev('ELSA').line).toMatch(/팀→ 6\.30%/);
  });
  it('30일 이동 0 인 분배는 수치를 지어내지 않는다(MM·7일 규칙, 추정)', () => {
    expect(ev('MM')).toMatchObject({ flag: null, conf: '추정' });
    expect(ev('MM').line).not.toMatch(/%/);
  });
  it('판정 없으면 근거도 없음', () => {
    expect(verdictEvidence(mergeRows({ watch })[1]!)).toBeNull();
  });
});
describe('칩 숫자 = 표 줄 수(같은 집합)', () => {
  const rows = mergeRows({ bubble, watch });
  it('판정 칩 합 = 전체 줄 수 · 각 칩 = 필터 결과 줄 수', () => {
    const per = [...VERDICTS, '미측정'].map((v) => filterRows(rows, { verdict: v }).length);
    expect(per.reduce((a, b) => a + b, 0)).toBe(rows.length);
    expect(filterRows(rows, { verdict: '운전' }).map((r) => r.sym).sort()).toEqual(['ARIA', 'ELSA']);
  });
  it('0 건 칩은 화면에서 숨겨진다(범위·판정)', () => {
    const zeroV = [...VERDICTS].filter((v) => filterRows(rows, { verdict: v }).length === 0);
    expect(zeroV).toEqual(expect.arrayContaining(['매집', '방치', '멈춤']));
    const zeroP = (Object.keys(PICK_KO) as Pick[]).filter((k) => filterRows(rows, { pick: k }).length === 0);
    expect(zeroP).toEqual(expect.arrayContaining(['basket', 'team']));
  });
  it('커버리지 한 줄 = 가격·점수 있는 줄 수', () => {
    expect(coverageOf(rows)).toEqual({ n: rows.length, px: 1, score: 1 });
  });
});
describe('E1 배선(11-14) — 지도 price·reasons', () => {
  // 실데이터 꼴(11-14 :3005 /api/v2/bubble/list): 63종 중 첫 체인 price 없음 3종(API3·AT·ILV), reasons 63/63
  const e1 = { coins: [
    { sym: 'ARIA', chains: [{ chain: 'bsc', verdict: '운전', price: 0.20561, reasons: ['팀 묶음 거래소 인출 30일 0.00% · 시장 거래소 순유입 -0.89%', '운전 추정 3곳 0.00% · 이전 판정(시장 미시구조) 운전 유지'], chips: { drive: 0 }, team30_cex: 0, team30_dex: 0, drive_n: 3, ts: 1 }] },
    { sym: 'ELSA', chains: [{ chain: 'base', verdict: '운전', price: 0.11, reasons: ['운전 원문'], chips: { drive: 0.01 }, team30_cex: 6.3, team30_dex: 0, drive_n: 6, ts: 1 }] },
    { sym: 'YGG', chains: [{ chain: 'ethereum', verdict: '분배', price: 0.02071, reasons: ['팀 묶음 30일 거래소·DEX 도착 0.79% (7일 0.11%)'], chips: {}, team30_cex: 0.79, team30_dex: 0, ts: 1 }] },
    { sym: '4', chains: [{ chain: 'bsc', verdict: '매집', price: 0.008992, reasons: ['팀 묶음 거래소 인출 30일 0.00% · 시장 거래소 순유입 -1.39%'], chips: {}, ts: 1 }] },
    { sym: 'HOME', chains: [{ chain: 'ethereum', verdict: '멈춤', price: 0.00519, reasons: ['팀 묶음 30일 거래소·DEX 도착 0.09% (7일 0.06%) — 분배 문턱(30일 0.5%) 미만'], chips: {}, team30_cex: 0.09, team30_dex: 0, ts: 1 }] },
    { sym: 'API3', chains: [{ chain: 'ethereum', verdict: '멈춤', price: null, reasons: ['무이동'], chips: {}, ts: 1 }, { chain: 'bsc', verdict: '멈춤', price: 1.2, reasons: ['둘째 체인'], ts: 1 }] },
    { sym: 'AT', chains: [{ chain: 'bsc', verdict: '매집', reasons: ['x'], chips: {}, ts: 1 }] },
    { sym: 'ILV', chains: [{ chain: 'ethereum', verdict: '분배', price: null, reasons: [], chips: {}, team30_cex: 0.6, team30_dex: 0, ts: 1 }] },
  ] };
  const rows = mergeRows({ bubble: e1 });
  const by = (s: string) => rows.find((r) => r.sym === s)!;
  const ev = (s: string) => verdictEvidence(by(s))!;
  it('가격 빈칸 수 = 목록에서 첫 체인 price 없는 종목 수(둘째 체인 가격은 안 씀)', () => {
    const noPx = e1.coins.filter((c) => typeof (c.chains[0] as { price?: unknown }).price !== 'number').map((c) => c.sym);
    expect(rows.filter((r) => r.px == null).map((r) => r.sym).sort()).toEqual(noPx.sort());
    expect(noPx.sort()).toEqual(['API3', 'AT', 'ILV']);
    expect(by('API3').px).toBeNull();
    expect(by('ARIA')).toMatchObject({ px: 0.20561, pxSrc: 'bubble', chg: null, vol: null }); // 24H·거래대금은 지어내지 않음
    expect(coverageOf(rows)).toMatchObject({ n: 8, px: 5 });
  });
  it('분배·매집·멈춤 줄의 근거 한 줄 = 엔진 사유 원문 reasons[0], 규칙 되짚기는 title', () => {
    expect(ev('YGG').line).toBe('팀 묶음 30일 거래소·DEX 도착 0.79% (7일 0.11%)');
    expect(ev('YGG').title).toMatch(/규칙 되짚기: 30일 팀→ 0\.79%/);
    expect(ev('4').line).toBe('팀 묶음 거래소 인출 30일 0.00% · 시장 거래소 순유입 -1.39%');
    expect(ev('HOME').line).toBe('팀 묶음 30일 거래소·DEX 도착 0.09% (7일 0.06%) — 분배 문턱(30일 0.5%) 미만');
    expect(ev('ILV').line).toBe('30일 팀→ 0.60%'); // 사유 없으면 칩 되짚기
  });
  it('운전 줄은 reasons[0] 가 있어도 운전/이월 문장 · 분배 겹침 유지', () => {
    expect(ev('ARIA')).toMatchObject({ line: '온체인 운전 0.00%', flag: '이월' });
    expect(ev('ARIA').line).not.toBe(by('ARIA').reasons[0]);
    expect(ev('ELSA')).toMatchObject({ flag: '분배 겹침' });
    expect(ev('ELSA').line).toMatch(/^이월 · 온체인 운전 .* · 팀→ 6\.30%$/);
  });
  it('분배 title 문턱 = 0.5%(SMALL_PCT) — 0.1% 문구 없음', () => {
    expect(SMALL_PCT).toBe(0.5);
    const d = verdictEvidence(mergeRows({ bubble: { coins: [{ sym: 'D', chains: [{ chain: 'bsc', verdict: '분배', chips: {}, team30_cex: 0.2, team30_dex: 0, ts: 1 }] }] } })[0]!)!;
    expect(d.title).toMatch(/분배 문턱 0\.5%/); expect(d.title).not.toMatch(/0\.1%/); expect(d.flag).toBe('소량');
  });
  it('감시 가격이 있으면 지도 price 로 덮지 않음(24H·거래대금도 감시 것) · 감시 가격 없으면 지도 가격', () => {
    const w = { rows: [
      { sym: 'ARIA', price: { px: 0.16059, chg: 1.089, vol: 18608136, reason: null } },
      { sym: 'YGG', price: { px: null, chg: null, vol: null, reason: '보드 없음' } },
    ] };
    const m = mergeRows({ bubble: e1, watch: w });
    expect(m.find((r) => r.sym === 'ARIA')).toMatchObject({ px: 0.16059, chg: 1.089, vol: 18608136, pxSrc: 'watch' });
    expect(m.find((r) => r.sym === 'YGG')).toMatchObject({ px: 0.02071, pxSrc: 'bubble', priceReason: null });
  });
});
