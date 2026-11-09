import { describe, expect, it } from 'vitest';
import { buildEvidence, parseNote } from './evidence';

const ARIA_NOTE = '운영허브 0xc119 가 트랜치 35M 을 넣은 거래소 입금주소 4곳(Bitget 0x498029e1 · Gate 0xde46d73a · KuCoin 0x56fc3805 · MEXC 0xa92a3f55)에 DWF 0x53c902a9·0xddacad3b 가 ETH 에서 USDT 를 직접 입금(MEXC 38건 4,306,206 USDT 2024-07~2026-07, KuCoin 16건 919,000, Gate 6건 872,000). FF·ZTC·VOOI·ZKP 가 네 계정 모두에, OGC 가 3곳에 토큰 입금 → 네 거래소에 걸친 한 MM 계정.';
const YGG_NOTE = '운영 Safe 0xe30ed74c → DWF 0xd4b69e8d 로 YGG 25,763,551 직접 이체, 역방향 USDT·USDC 250k 수십 건(매수 대금 분할 지급형). DWF 바이낸스 입금주소 0x61c177e7 로 17.47M 매도. 최근 30일 DWF 이동 0건.';
const MASK_NOTE = 'DWF 3지갑 전용 바이낸스 입금주소 0x61c177e7 이 2022-12~2023-06 에 MASK 1.81M 수령(재단 계보 0x7c4c6a37 경유분 + 재무 Safe→0x157e70ec 경유분), 같은 날 0x7c4c6a37 → DWF 0xd4b69e8d 10 MASK 테스트 송금. 최근 30일 DWF 접촉 0건.';

const ariaNodes = [
  { id: '0x4982085c000000000000000000000000000000aa', name: 'MEXC', cls: 'cex', cat: 'cex', entity: 'MEXC', conf: 'proven' },
  { id: '0x0d070796000000000000000000000000000000bb', name: '게이트', cls: 'cex', cat: 'cex', entity: 'Gate', conf: 'proven' },
  { id: '0xed9ab5bc000000000000000000000000000000cc', name: '비트겟', cls: 'cex', cat: 'cex', entity: 'Bitget', conf: 'observed' },
  { id: '0x53f78a07000000000000000000000000000000dd', name: '쿠코인', cls: 'cex', cat: 'cex', entity: 'KuCoin', conf: 'proven' },
  { id: '0x28aee52c2dfd391fb5028615c930a9a7b43ca19b', name: 'MM 봇 #9b19', cls: 'mm', cat: 'mm', entity: null, conf: 'inferred', pct: 0.7 },
  { id: '0x3fae83fefb947952ccca9ee13d4b15d166d70075', name: 'ARIA 배분 Safe E', cls: 'team', cat: 'team', conf: 'observed' },
];

describe('parseNote — ARIA(메모만 있고 지도에 주소 없음)', () => {
  const p = parseNote(ARIA_NOTE, ariaNodes as any, 'bsc');
  it('허브 1 · 거래소 입금주소 4 · DWF 2 를 뽑는다', () => {
    const k = (kind: string) => p.nodes.filter((n) => n.kind === kind);
    expect(k('team').map((n) => n.addr)).toEqual(['0xc119']);
    expect(k('cex').map((n) => n.label)).toEqual(['Bitget', 'Gate', 'KuCoin', 'MEXC']);
    for (const n of k('mm')) expect(n.label).toMatch(/^DWF/); // ")에 DWF" 같은 괄호·조사 꼬리 없음
    expect(k('mm').map((n) => n.addr)).toEqual(['0x53c902a9', '0xddacad3b']);
  });
  it('허브 → 입금주소 4 엣지(트랜치 35M) + DWF → MEXC/KuCoin/Gate 건수·금액·기간', () => {
    const hub = p.nodes.find((n) => n.addr === '0xc119')!;
    expect(p.edges.filter((e) => e.s === hub.id)).toHaveLength(4);
    expect(p.edges.filter((e) => e.s === hub.id)[0]!.amt).toBe(35e6);
    const mexc = p.nodes.find((n) => n.label === 'MEXC')!;
    const st = p.edges.find((e) => e.t === mexc.id && e.n);
    expect(st).toMatchObject({ n: 38, amt: 4306206, unit: 'USDT', period: '2024-07~2026-07', badge: '추정', chain: 'ethereum' });
    const ku = p.edges.find((e) => e.t === p.nodes.find((n) => n.label === 'KuCoin')!.id && e.n);
    expect(ku).toMatchObject({ n: 16, amt: 919000 });
    const ga = p.edges.find((e) => e.t === p.nodes.find((n) => n.label === 'Gate')!.id && e.n);
    expect(ga).toMatchObject({ n: 6, amt: 872000 });
  });
  it('교차 토큰 FF·ZTC·VOOI·ZKP=4곳, OGC=3곳 · 결론 문장', () => {
    expect(p.cross).toEqual([
      { syms: ['FF', 'ZTC', 'VOOI', 'ZKP'], n: 4, raw: expect.stringContaining('네 계정 모두') },
      { syms: ['OGC'], n: 3, raw: expect.stringContaining('OGC 가 3곳') },
    ]);
    expect(p.conclusion).toBe('네 거래소에 걸친 한 MM 계정');
    expect(p.chainHint).toBe('ethereum');
  });
  it('지도에 없는 입금주소는 거래소 엔티티 노드로 "지도에서 보기", 허브는 전체 주소 미기록', () => {
    const mexc = p.nodes.find((n) => n.label === 'MEXC')!;
    expect(mexc.full).toBeNull();
    expect(mexc.mapId).toBe('0x4982085c000000000000000000000000000000aa');
    expect(mexc.note).toMatch(/지도에 없음/);
    const hub = p.nodes.find((n) => n.addr === '0xc119')!;
    expect(hub.mapId).toBeNull();
    expect(hub.note).toMatch(/전체 주소 미기록/);
    expect(p.nodes.every((n) => n.badge === '추정')).toBe(true);
  });
});

describe('parseNote — YGG / MASK 화살표·매도 문장', () => {
  it('YGG: 운영 Safe → DWF 25,763,551 YGG · DWF → 바이낸스 입금주소 17.47M 매도 · 최근 30일 0건', () => {
    const nodes = [{ id: '0xe30ed74c6633a1b0d34a71c50889f9f0fdb7d68a', name: 'YGG 운영 Safe', cls: 'dwf', cat: 'mm', conf: 'med' }];
    const p = parseNote(YGG_NOTE, nodes as any, 'ethereum');
    const safe = p.nodes.find((n) => n.addr === '0xe30ed74c')!;
    expect(safe.full).toBe('0xe30ed74c6633a1b0d34a71c50889f9f0fdb7d68a');
    const dwf = p.nodes.find((n) => n.addr === '0xd4b69e8d')!;
    expect(dwf.kind).toBe('mm');
    const e1 = p.edges.find((e) => e.s === safe.id && e.t === dwf.id)!;
    expect(e1).toMatchObject({ amt: 25763551, unit: 'YGG' });
    expect(e1.label).toMatch(/직접 이체/);
    const bn = p.nodes.find((n) => n.addr === '0x61c177e7')!;
    expect(bn.kind).toBe('cex');
    const e2 = p.edges.find((e) => e.t === bn.id)!;
    expect(e2).toMatchObject({ s: dwf.id, amt: 17.47e6, label: '매도 입금' });
    expect(p.recent).toBe('최근 30일 DWF 이동 0건');
  });
  it('MASK: 이름만 있는 "재무 Safe" 도 노드가 되고 → 0x157e70ec 로 이어진다', () => {
    const p = parseNote(MASK_NOTE, [], 'ethereum');
    const treas = p.nodes.find((n) => n.addr === null && /재무 Safe/.test(n.label))!;
    expect(treas).toBeTruthy();
    expect(treas.kind).toBe('team');
    const via = p.nodes.find((n) => n.addr === '0x157e70ec')!;
    expect(p.edges.some((e) => e.s === treas.id && e.t === via.id)).toBe(true);
    const found = p.nodes.find((n) => n.addr === '0x7c4c6a37')!;
    const dwf = p.nodes.find((n) => n.addr === '0xd4b69e8d')!;
    const e = p.edges.find((e) => e.s === found.id && e.t === dwf.id)!;
    expect(e).toMatchObject({ amt: 10, unit: 'MASK' });
    expect(e.label).toMatch(/테스트 송금/);
    expect(p.recent).toBe('최근 30일 DWF 접촉 0건');
  });
});

describe('buildEvidence — 구조 자료 섞기', () => {
  it('feeders·drive·links 는 확정/추정 배지, 메모는 추정, 외부 태그(owner external)는 미확인', () => {
    const d = {
      sym: 'YGG', chain: 'ethereum', explorer: 'https://etherscan.io', dwf_note: YGG_NOTE,
      nodes: [
        { id: '0xe30ed74c6633a1b0d34a71c50889f9f0fdb7d68a', name: 'YGG 운영 Safe', cls: 'dwf', cat: 'mm', conf: 'med' },
        { id: '0xcafeacdadd29f55ce935492e20f1f982df3fb51d', name: '제네시스 cafe', cls: 'team', cat: 'unknown', conf: 'memo' },
        { id: '0x3cc936b7000000000000000000000000000000ee', name: 'MEXC', cls: 'cex', cat: 'cex', entity: 'MEXC', conf: 'proven' },
        { id: '0xaaaa000000000000000000000000000000000001', name: 'Wintermute 4', cls: 'mm', cat: 'mm', conf: 'med' },
      ],
      links: [{ s: '0xe30ed74c6633a1b0d34a71c50889f9f0fdb7d68a', t: '0x3cc936b7000000000000000000000000000000ee', amt: 1500000, n: 3, last: 1792000000 }],
      dwf: { n_wallets: 1, touches: 12, in_amt: 12577947, in_pct: 1.25, feeders: [{ addr: '0xcafeacdadd29f55ce935492e20f1f982df3fb51d', amt: 12570838, name: '제네시스 cafe', cls: 'team' }], last: 1792772855 },
      drive: [{ addr: '0xfb6c3bcff669f8d901fa044a7863e40378ea6089', crit: 'bd', conf: 'med', ev: ['거래소⇄지갑 순환 인출 10회·입금 8회', '공통 자금원 0xbed1…11f6 (같은 출처 3곳)'], bal: 0 }],
      dwf_watch: { tier: 'DWF_CORE', evidence: [{ type: 'dwf_list', value: 'DWF_CORE', source: 'x.json', date: '2026-09-10' }, { type: 'community_call', value: 'DWF Core', source: 'y.yaml', date: '2026-04-27' }] },
    };
    const ev = buildEvidence(d, { owner: (_c, addr) => ({ cls: addr.startsWith('0xaaaa') ? 'external' : 'unverified' }) });
    expect(ev.empty).toBe(false);
    const feeder = ev.edges.find((e) => e.src === 'feeders')!;
    expect(feeder).toMatchObject({ badge: '확정', amt: 12570838 });
    const link = ev.edges.find((e) => e.src === 'links')!;
    expect(link).toMatchObject({ badge: '확정', n: 3, amt: 1500000 });
    const wm = ev.nodes.find((n) => /Wintermute/.test(n.label))!;
    expect(wm.badge).toBe('미확인');
    const drv = ev.nodes.find((n) => n.kind === 'drive')!;
    expect(drv.badge).toBe('추정');
    const fund = ev.nodes.find((n) => n.kind === 'fund')!;
    expect(fund.addr).toBe('0xbed1…11f6');
    expect(ev.edges.some((e) => e.s === fund.id && e.t === drv.id)).toBe(true);
    expect(ev.items.find((i) => /바스켓 근거 dwf_list/.test(i.title))!.badge).toBe('추정');
    expect(ev.items.find((i) => /바스켓 근거 community_call/.test(i.title))!.badge).toBe('미확인');
    expect(ev.items.map((i) => i.badge)).toEqual([...ev.items.map((i) => i.badge)].sort((a, b) => ({ 확정: 0, 추정: 1, 미확인: 2 }[a]! - { 확정: 0, 추정: 1, 미확인: 2 }[b]!)));
    expect(ev.counts.확정).toBeGreaterThanOrEqual(2);
    expect(ev.note).toBe(YGG_NOTE);
    expect(ev.watchTier).toBe('DWF_CORE');
    expect(ev.items.find((i) => i.addr === '0xcafeacdadd29f55ce935492e20f1f982df3fb51d')!.link).toBe('https://etherscan.io/address/0xcafeacdadd29f55ce935492e20f1f982df3fb51d');
  });
  it('아무 근거도 없으면 empty', () => {
    const ev = buildEvidence({ sym: 'HOME', chain: 'base', nodes: [], links: [], dwf: { feeders: [] }, drive: [], dwf_note: null, dwf_watch: null });
    expect(ev.empty).toBe(true);
    expect(ev.counts).toEqual({ 확정: 0, 추정: 0, 미확인: 0 });
  });
});
