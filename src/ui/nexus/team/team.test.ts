/**
 * 팀 물량 순수 로직 — 전부 ★예시★ 고정값. 라이브 증거는 team-cards/ 스크린샷·audit.json.
 *  - 사건 뜻: 거래소 도착 ≠ 매도, swap=false 는 이동, swap=null 은 미확인(매도 아님)
 *  - 소유 등급: 등록부 주소만 확정 · 감사 외부 태그/추정 · 라벨 글자만 있으면 미확정 · 모르는 주소는 미확정
 *  - 분모: total 0 이면 비율 없음 · 잔고 null 은 0 으로 세지 않음 · 남음 ≠ 추적 잔고면 표기
 *  - 정렬·필터·전 종목 목록 분리
 */
import { describe, expect, it } from 'vitest';
import { applyView, coverage, entities, evSem, evWhere, evidenceCounts, groupEntities, hm, kr, observe, ownerClass, recentAcross, type Coin, type Ev } from './team';

const NOW = 1_794_200_000; // 예시 '지금'(초)
const ev = (o: Partial<Ev>): Ev => ({ ts: NOW - 3600, wallet: '★예시★ 지갑', src: '0x1111111111111111111111111111111111111111', kind: 'cex', dest: '예시 거래소', hops: 1, amt: 1000, usd: 25_000, tx: '0xabc', role: 'team', ...o });
const coin = (o: Partial<Coin>): Coin => ({
  sym: 'EXA', chain: 'ethereum', held: false, dormant: null, status: '매도 멈춤', line: '★예시★ EXA 팀 물량: 매도 멈춤', remaining: 500, held_now: 500, cex: 0, dex: 0, dex_sell: 0, dex_move: 0, dex_unk: 0, bridge: 0, other: 0, total: 500, last_risky: null,
  bar: { held: 1, cex: 0, dex: 0, other: 0 }, events: [], wallets: [{ addr: '0x1111111111111111111111111111111111111111', label: '★예시★ 팀 지갑', cat: 'team', bal: 500 }], n_wallets: 1, explorer: 'https://etherscan.io', ...o,
});

describe('evSem — 사건의 뜻', () => {
  it('거래소 도착은 매도 확인이 아니다', () => {
    expect(evSem({ kind: 'cex', dest: 'x' })).toMatchObject({ code: 'cex', sale: 'unverified' });
    expect(evSem({ kind: 'cex_med', dest: 'x' })).toMatchObject({ code: 'cex_med', sale: 'unverified' });
    expect(evSem({ kind: 'cex', dest: 'x' }).label).not.toContain('매도');
  });
  it('DEX 는 swap 값으로 갈린다: true 만 확인 스왑, false 는 이동, null 은 미확인', () => {
    expect(evSem({ kind: 'dex', swap: true, dest: 'x' })).toMatchObject({ code: 'dex_swap', sale: 'swap' });
    expect(evSem({ kind: 'dex', swap: false, dest: 'x' })).toMatchObject({ code: 'dex_move', sale: 'no' });
    expect(evSem({ kind: 'dex', swap: null, dest: 'x' })).toMatchObject({ code: 'dex_unk', sale: 'unverified' });
    expect(evSem({ kind: 'dex', dest: 'x' }).label).toContain('미확인');
    expect(evSem({ kind: 'dex', dest: 'x' }).label).not.toContain('매도');
  });
  it('evWhere 는 홉·목적지·뜻을 같이 적고 move 는 목적지만', () => {
    expect(evWhere(ev({ kind: 'dex', swap: null, dest: '유니스왑', hops: 2 }))).toBe('2홉 → 유니스왑 · DEX 도착(스왑 미확인)');
    expect(evWhere(ev({ kind: 'move', dest: '예시 수집기' }))).toBe('예시 수집기');
    expect(evWhere(ev({ kind: 'bridge', dest: 'x' }))).toBe('브리지');
  });
});

describe('ownerClass — 라벨 ≠ 소유 증거', () => {
  it('근거 등록부(11-05) 주소만 확정', () => {
    const o = ownerClass('ethereum', '0x8E8D8015A7FFA49C83EE7A8773B0F69380CC6552', 'watch', '금고 Safe #8e8d');
    expect(o.cls).toBe('confirmed'); expect(o.group).toBe('team'); expect(o.asof).toBe('2026-11-05'); expect(o.registry?.type).toBe('official');
  });
  it('Wintermute 4 는 외부 태그 · 소유 미확증 · MM 묶음', () => {
    const o = ownerClass('ethereum', '0xf8191d98ae98d2f7abdfb63a9b0b812b93c873aa', null, 'Wintermute 4');
    expect(o.cls).toBe('external'); expect(o.group).toBe('mm'); expect(o.ko).toContain('소유 미확증'); expect(o.audit?.team_assumption).toBe('invalid'); expect(o.asof).toContain('2026-11-09');
  });
  it('감사 추정 주소: MM 후보는 MM 묶음, 운전 추정은 미확정 클러스터', () => {
    expect(ownerClass('ethereum', '0xa6e96a0be614f9bbb5efe7dbedf03a9ccc7535e4', null, 'MM-A 본체 1.17M infer…')).toMatchObject({ cls: 'inferred', group: 'mm' });
    expect(ownerClass('bsc', '0x317b31c2458e4593ba32d2692a330efcc19c2935', null, '운전 허브 #317b')).toMatchObject({ cls: 'inferred', group: 'cluster' });
    expect(ownerClass('bsc', '0x28aee52c2dfd391fb5028615c930a9a7b43ca19b', null, 'MM 봇 #9b19')).toMatchObject({ cls: 'inferred', group: 'mm' });
  });
  it('체인이 다르면 같은 주소라도 등록부에 안 맞는다', () => {
    expect(ownerClass('bsc', '0x8e8d8015a7ffa49c83ee7a8773b0f69380cc6552', null, null).cls).not.toBe('confirmed');
  });
  it('cat 만 team/lock 이면 라벨상(근거 미표시), 라벨 글자가 MM 이면 미확정 MM, 모르면 미확정', () => {
    expect(ownerClass('ethereum', '0x2222222222222222222222222222222222222222', 'team', '예시 팀')).toMatchObject({ cls: 'labeled', group: 'team', asof: null });
    expect(ownerClass('ethereum', '0x2222222222222222222222222222222222222222', 'lock', '예시 락')).toMatchObject({ cls: 'labeled', group: 'team' });
    expect(ownerClass('ethereum', '0x3333333333333333333333333333333333333333', null, '예시 MM 데스크')).toMatchObject({ cls: 'unverified', group: 'mm' });
    expect(ownerClass('ethereum', '0x4444444444444444444444444444444444444444', 'watch', '관찰 대상 0x4444…4444')).toMatchObject({ cls: 'watch', group: 'cluster' });
    expect(ownerClass('ethereum', '0x5555555555555555555555555555555555555555', null, null)).toMatchObject({ cls: 'unverified', group: 'cluster', source: '출처 없음' });
  });
});

describe('entities / groupEntities — 원문 라벨 보존·묶음', () => {
  it('지갑 목록과 사건 출발지를 주소로 합치고 원문 라벨을 전부 남긴다', () => {
    const c = coin({
      wallets: [{ addr: '0xAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', label: '★예시★ 관찰 대상 0xaaaa…aaaa', cat: 'watch', bal: null }],
      events: [ev({ src: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', wallet: '★예시★ 관찰 대상 0x', kind: 'cex' }), ev({ src: '0xf8191d98ae98d2f7abdfb63a9b0b812b93c873aa', wallet: 'Wintermute 4', kind: 'dex', swap: false })],
    });
    const es = entities(c);
    expect(es).toHaveLength(2);
    const a = es.find((e) => e.addr.toLowerCase().startsWith('0xaaaa'))!;
    expect(a.labels).toEqual(['★예시★ 관찰 대상 0xaaaa…aaaa', '★예시★ 관찰 대상 0x']);
    expect(a.inWallets).toBe(true); expect(a.bal).toBeNull(); // 조회 실패는 0 이 아니다
    expect(a.sums.cex.n).toBe(1);
    const w = es.find((e) => e.addr.startsWith('0xf819'))!;
    expect(w.inWallets).toBe(false); expect(w.owner.cls).toBe('external'); expect(w.sums.dex_move.n).toBe(1); expect(w.sums.dex_swap.n).toBe(0);
    const g = groupEntities(es);
    expect(g.map((x) => x.group)).toEqual(['mm', 'cluster']);
  });
});

describe('coverage — 분모를 밝히고 모르면 비율 없음', () => {
  it('total 0 → denom null, 비율 전부 null, 실패 지갑 수를 적는다', () => {
    const cv = coverage(coin({ total: 0, held_now: 0, remaining: 0, wallets: [{ addr: '0x1', label: 'a', cat: 'team', bal: null }, { addr: '0x2', label: 'b', cat: 'team', bal: null }], n_wallets: 10 }));
    expect(cv.denom).toBeNull();
    expect(cv.segs.every((s) => s.share === null)).toBe(true);
    expect(cv.nBalFailed).toBe(2); expect(cv.nNotListed).toBe(8);
    expect(cv.note).toContain('잔고 조회 실패 2곳(0 아님)');
  });
  it('total > 0 → 분모 글자에 공급 아님을 적고 세그먼트 합 = 1', () => {
    const cv = coverage(coin({ remaining: 800, held_now: 800, cex: 100, dex_sell: 50, dex_move: 30, dex_unk: 20, other: 0, total: 1000 }));
    expect(cv.denom).toBe(1000); expect(cv.denomKo).toContain('공급 아님');
    expect(cv.segs.reduce((s, x) => s + (x.share ?? 0), 0)).toBeCloseTo(1);
    expect(cv.segs.find((s) => s.k === 'dexmove')!.amt).toBe(50);
    expect(cv.remainingNote).toBeNull();
  });
  it('remaining(설정 지갑 합) ≠ held_now 면 따로 적는다', () => {
    const cv = coverage(coin({ remaining: 100, held_now: 500, total: 500 }));
    expect(cv.remainingNote).toContain('설정된 일부 지갑');
  });
});

describe('observe — 관찰 칩은 엔진 판정과 별개', () => {
  it('48시간 안 도착 건수·7일 스왑 $ 를 세고 평상 흐름은 뺀다', () => {
    const c = coin({ events: [ev({ ts: NOW - 3600, kind: 'cex', usd: 10_000 }), ev({ ts: NOW - 3 * 86400, kind: 'dex', swap: true, usd: 5000 }), ev({ ts: NOW - 3600, kind: 'cex', role: 'routine', usd: 99_999 }), ev({ ts: NOW - 3600, kind: 'dex', swap: false })] });
    const o = observe(c, NOW);
    expect(o.n48).toBe(1); expect(o.n7).toBe(2); expect(o.nSwap7).toBe(1); expect(o.usdCex7).toBe(10_000); expect(o.usdSwap7).toBe(5000);
    expect(o.chip).toBe('48시간 거래소·DEX 도착 1건'); expect(o.tone).toBe('bad');
  });
  it('이동이 없으면 그렇게 말한다(0 으로 꾸미지 않음)', () => {
    expect(observe(coin({}), NOW).chip).toBe('30일 이동 기록 없음');
    expect(observe(coin({ events: [ev({ ts: NOW - 10 * 86400 })] }), NOW).chip).toContain('7일 도착 없음 · 마지막');
  });
});

describe('applyView / recentAcross / evidenceCounts', () => {
  const A = coin({ sym: 'EXA', events: [ev({ ts: NOW - 3600, usd: 10_000 })], held: true });
  const B = coin({ sym: 'EXB', chain: 'bsc', total: 0, held_now: 0, events: [ev({ ts: NOW - 2 * 86400, kind: 'dex', swap: true, usd: 70_000, src: '0x28aee52c2dfd391fb5028615c930a9a7b43ca19b', wallet: 'MM 봇 #9b19' })], wallets: [] });
  const C = coin({ sym: 'EXC', events: [], wallets: [{ addr: '0x9', label: '★예시★ 락', cat: 'lock', bal: 7 }] });
  it('정렬: 최근순·스왑$순·이름순', () => {
    expect(applyView([C, B, A], { q: '', sort: 'recent', filter: 'all', chain: null, nowSec: NOW }).map((c) => c.sym)).toEqual(['EXA', 'EXB', 'EXC']);
    expect(applyView([C, B, A], { q: '', sort: 'swap7', filter: 'all', chain: null, nowSec: NOW }).map((c) => c.sym)[0]).toBe('EXB');
    expect(applyView([C, B, A], { q: '', sort: 'sym', filter: 'all', chain: null, nowSec: NOW }).map((c) => c.sym)).toEqual(['EXA', 'EXB', 'EXC']);
  });
  it('필터: 도착 있음·보유·확인 스왑·잔고 모름·MM 이동·체인·검색', () => {
    const v = (filter: any, chain: string | null = null, q = '') => applyView([A, B, C], { q, sort: 'sym', filter, chain, nowSec: NOW }).map((c) => c.sym);
    expect(v('moving')).toEqual(['EXA', 'EXB']);
    expect(v('held')).toEqual(['EXA']);
    expect(v('swap')).toEqual(['EXB']);
    expect(v('nodenom')).toEqual(['EXB']);
    expect(v('unverified')).toEqual(['EXB']);
    expect(v('all', 'bsc')).toEqual(['EXB']);
    expect(v('all', null, '9b19')).toEqual(['EXB']);
    expect(v('all', null, '★예시★ 락')).toEqual(['EXC']);
  });
  it('전 종목 목록은 도착/확인 스왑/미확인·이동으로 갈린다', () => {
    const r = recentAcross([A, B, coin({ sym: 'EXD', events: [ev({ kind: 'dex', swap: null })] })]);
    expect(r.arrive.map((x) => x.sym)).toEqual(['EXA']); expect(r.swap.map((x) => x.sym)).toEqual(['EXB']); expect(r.move.map((x) => x.sym)).toEqual(['EXD']);
  });
  it('근거 집계는 주소 중복 없이 센다', () => {
    const n = evidenceCounts([A, B, C]);
    expect(n.labeled).toBe(2); // A 팀 지갑(cat team) + C 락
    expect(n.inferred).toBe(1); // MM 봇(감사)
    expect(n.confirmed).toBe(0);
  });
});

describe('글자', () => {
  it('kr/hm', () => {
    expect(kr(64_589_197)).toBe('6,459만'); expect(kr(2.0e8)).toBe('2.0억'); expect(kr(null)).toBe('—');
    expect(hm(1_794_173_574)).toBe('11-09 06:32'); expect(hm(null)).toBe('');
  });
});
