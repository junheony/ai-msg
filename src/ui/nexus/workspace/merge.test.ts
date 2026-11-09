import { describe, expect, it } from 'vitest';
import { ageTone, ageTxt, defaultOrder, filterRows, mergeRows, sortRows } from './merge';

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
