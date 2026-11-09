/**
 * 연결 근거(디떱·운전·MM ↔ 거래소 입금주소) — /api/v2/bubble/coin 응답만 읽어 그래프로 편다(순수 함수, 통신 없음).
 *  원천(전부 기존 필드, 재수집 없음):
 *   - dwf_note(산문)  → 주소·거래소·건수·금액·기간·교차 토큰을 정규식으로 뽑는다. 지도(d.nodes)에 없는 주소는 "전체 주소 미기록".
 *   - dwf.feeders[]   → 디떱으로 보낸 지갑(온체인 집계)       - drive[]           → 운전 의심 지갑(crit a~d, conf, ev)
 *   - dwf_watch.evidence[] → 바스켓 편입 근거(비온체인)         - links[]           → 지도 위 팀·디떱·MM·운전 ↔ 거래소 직접 전송(온체인)
 *  배지: 확정 = 온체인 구조 자료(links·feeders·moves) 또는 등록부 확정 / 추정 = 메모(dwf_note)·conf med 이하·바스켓 근거 / 미확인 = 외부 태그만·지도·tx 모두 없음.
 *  산문 원문은 항상 그대로 함께 보여준다(정보 손실 0).
 */
export type Badge = '확정' | '추정' | '미확인';
export type EvKind = 'team' | 'cex' | 'mm' | 'drive' | 'fund' | 'other';
export type EvSrc = 'note' | 'feeders' | 'drive' | 'links' | 'watch' | 'nodes';
export type EvNode = {
  id: string; kind: EvKind; label: string;
  /** 메모에 적힌 앞자리(0xc119) 또는 전체 주소 */ addr: string | null;
  /** 지도(d.nodes)에서 찾은 전체 주소 */ full: string | null;
  /** 지도에서 보기 — 노드 id(주소) */ mapId: string | null;
  badge: Badge; src: EvSrc; note?: string; chain?: string | null; pct?: number | null;
};
export type EvEdge = {
  id: string; s: string; t: string; label: string; n: number | null; amt: number | null; unit: string | null; period: string | null;
  badge: Badge; src: EvSrc; chain?: string | null; tx?: string | null; last?: number | null;
};
export type Cross = { syms: string[]; n: number; raw: string };
export type EvItem = { badge: Badge; title: string; detail: string; src: string; addr?: string | null; link?: string | null; mapId?: string | null; tx?: string | null };
export type Evidence = {
  nodes: EvNode[]; edges: EvEdge[]; cross: Cross[]; items: EvItem[]; note: string | null; conclusion: string | null;
  counts: Record<Badge, number>; recent: string | null; empty: boolean; watchTier: string | null;
};

const ADDR = /0x[0-9a-fA-F]{4,40}/g;
const EX_NAMES: [RegExp, string][] = [
  [/bitget|비트겟/i, 'Bitget'], [/gate/i, 'Gate'], [/kucoin|쿠코인/i, 'KuCoin'], [/mexc/i, 'MEXC'], [/binance|바이낸스/i, 'Binance'],
  [/okx/i, 'OKX'], [/bybit|바이빗/i, 'Bybit'], [/htx|후오비/i, 'HTX'], [/upbit|업비트/i, 'Upbit'], [/bithumb|빗썸/i, 'Bithumb'], [/coinbase|코인베이스/i, 'Coinbase'],
  [/crypto\.com/i, 'Crypto.com'], [/ceffu/i, 'Ceffu'], [/cobo/i, 'Cobo'],
];
export const exchangeOf = (s: string): string | null => { for (const [re, n] of EX_NAMES) if (re.test(s)) return n; return null; };
const KIND_RE: [RegExp, EvKind][] = [
  // 거래소 낱말이 있으면 입금주소다("DWF 전용 바이낸스 입금주소"도 거래소 쪽 노드) — 그다음 MM
  [/입금주소|거래소|exchange|bitget|비트겟|gate|kucoin|쿠코인|mexc|binance|바이낸스|okx|bybit|바이빗|upbit|업비트|bithumb|빗썸|coinbase|코인베이스/i, 'cex'],
  [/DWF|디떱|\bMM\b|마켓메이커|Wintermute|윈터뮤트|GSR|Jump|Amber/i, 'mm'],
  [/운전/i, 'drive'], [/공통 자금원|자금원/i, 'fund'],
  [/운영|Safe|재단|재무|금고|팀|트레저리|허브|계보|제네시스|락|배분|분배/i, 'team'],
];
export const kindOf = (label: string): EvKind => { for (const [re, k] of KIND_RE) if (re.test(label)) return k; return 'other'; };
export const KIND_KO: Record<EvKind, string> = { team: '팀·운영', cex: '거래소 입금주소', mm: '디떱(DWF)·MM', drive: '운전 의심', fund: '공통 자금원', other: '지갑' };
const KO_NUM: Record<string, number> = { 한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8 };
const num = (s: string) => Number(String(s).replace(/,/g, ''));
const shortOf = (a: string) => (a.length > 12 ? a.slice(0, 6) + '…' + a.slice(-4) : a);

type Node0 = { id: string; name?: string; cls?: string; cat?: string; entity?: string | null; conf?: string; pct?: number; moves?: any[] };
function resolver(nodes: Node0[]) {
  const ids = nodes.map((n) => String(n.id || '').toLowerCase());
  return (short: string): Node0 | null => {
    const s = short.toLowerCase();
    if (s.length >= 40) { const i = ids.indexOf(s); return i >= 0 ? nodes[i]! : null; }
    const m = s.match(/^(0x[0-9a-f]+)…([0-9a-f]+)$/);
    if (m) { const i = ids.findIndex((x) => x.startsWith(m[1]!) && x.endsWith(m[2]!)); return i >= 0 ? nodes[i]! : null; }
    const i = ids.findIndex((x) => x.startsWith(s));
    return i >= 0 ? nodes[i]! : null;
  };
}
/** 거래소 이름 → 지도 위 대표 노드(입금주소 우선, 그다음 핫월렛) */
function exchangeNode(nodes: Node0[], ex: string): Node0 | null {
  const c = nodes.filter((n) => n.cls === 'cex' && ((n.entity || '').toLowerCase() === ex.toLowerCase() || exchangeOf(String(n.name || '')) === ex));
  if (!c.length) return null;
  return c.find((n) => n.cat === 'cex_deposit') || c[0]!;
}
export function confBadge(conf?: string | null): Badge {
  if (conf === 'proven' || conf === 'high') return '확정';
  if (conf === 'med' || conf === 'low' || conf === 'inferred' || conf === 'observed') return '추정';
  return '미확인';
}

/* ───────── dwf_note 산문 → 노드·엣지 ───────── */
type Hit = { addr: string; start: number; end: number; label: string; delim: string };
function scanAddrs(note: string): Hit[] {
  const out: Hit[] = [];
  let prev = 0;
  for (const m of note.matchAll(ADDR)) {
    const start = m.index!; const end = start + m[0].length;
    const before = note.slice(prev, start);
    // 앞쪽 글자: 마지막 구분자(· , ( . → +) 뒤
    const dm = before.match(/[·,().→+]/g);
    const delim = dm ? dm[dm.length - 1]! : '';
    const lastDelim = Math.max(before.lastIndexOf('·'), before.lastIndexOf(','), before.lastIndexOf('('), before.lastIndexOf('.'), before.lastIndexOf('→'), before.lastIndexOf('+'), before.lastIndexOf(')'));
    let label = before.slice(lastDelim + 1).trim().replace(/^[^\p{L}\p{N}]+/u, '');
    // 조사·접속어 떼기 ("가 트랜치 35M 을 넣은 거래소 입금주소 4곳" 같은 꼬리는 앞 주소의 뒤에 붙는 설명이므로 라벨에서 뺀다)
    label = label.replace(/^(?:가|이|은|는|에|에서|로|으로|와|과|및|같은 날|이 |그리고)\s+/u, '').trim();
    // 라벨은 마지막 2~4 어절만(앞 주소의 설명문이 섞이지 않게): 뒤에서부터 거래소/역할 낱말이 나오는 지점까지
    const words = label.split(/\s+/).filter(Boolean);
    if (words.length > 4) label = words.slice(-4).join(' ');
    label = label.replace(/^\d+$/, '');
    out.push({ addr: m[0], start, end, label, delim });
    prev = end;
  }
  // "DWF 0xaaa·0xbbb" — · 로 이어진 두 번째 주소는 앞 라벨을 물려받는다
  for (let i = 1; i < out.length; i++) if (!out[i]!.label && out[i]!.delim === '·' && note.slice(out[i - 1]!.end, out[i]!.start).trim() === '·') out[i]!.label = out[i - 1]!.label;
  return out;
}

export function parseNote(note: string, nodes: Node0[], coinChain: string | null): { nodes: EvNode[]; edges: EvEdge[]; cross: Cross[]; conclusion: string | null; recent: string | null; chainHint: string | null } {
  const find = resolver(nodes);
  const hits = scanAddrs(note);
  const outN: EvNode[] = []; const outE: EvEdge[] = [];
  const byAddr = new Map<string, EvNode>();
  const chainHint = (() => { const m = note.match(/(ETH|이더리움|BSC|Base|베이스|Arbitrum|아비트럼|Solana|솔라나)\s*에서/); if (!m) return null; const k = m[1]!; return /ETH|이더/.test(k) ? 'ethereum' : /BSC/.test(k) ? 'bsc' : /Base|베이스/.test(k) ? 'base' : /Arb|아비/.test(k) ? 'arbitrum' : 'solana'; })();
  const addNode = (h: Hit): EvNode => {
    const key = h.addr.toLowerCase();
    const ex = byAddr.get(key); if (ex) return ex;
    const label = h.label || '지갑';
    const kind = kindOf(label);
    const r = find(h.addr);
    let mapId: string | null = r ? r.id : null;
    let noteTxt: string | undefined;
    if (!r && kind === 'cex') { const exn = exchangeOf(label); const en = exn ? exchangeNode(nodes, exn) : null; if (en) { mapId = en.id; noteTxt = `이 입금주소는 지도에 없음 · ${exn} 엔티티 노드로 이동`; } }
    if (!r && !noteTxt) noteTxt = '전체 주소 미기록(메모 앞자리만)';
    const n: EvNode = { id: 'n:' + key, kind, label, addr: h.addr, full: r ? r.id : null, mapId, badge: '추정', src: 'note', note: noteTxt, chain: kind === 'mm' && chainHint ? chainHint : coinChain };
    byAddr.set(key, n); outN.push(n); return n;
  };
  for (const h of hits) addNode(h);
  const mmNodes = () => outN.filter((n) => n.kind === 'mm');
  const cexByEx = (ex: string) => outN.find((n) => n.kind === 'cex' && exchangeOf(n.label) === ex);
  let ei = 0; const eid = () => 'e' + (++ei);

  // 1) "0xHUB 가 X 을 넣은 거래소 입금주소 N곳(A 0x.. · B 0x..)" → 허브 → 각 입금주소
  for (const m of note.matchAll(/(0x[0-9a-fA-F]{4,40})\s*가\s*(.+?)\s*(?:을|를)\s*넣은\s*거래소\s*입금주소\s*(\d+)곳\s*\(([^)]*)\)/g)) {
    const hub = byAddr.get(m[1]!.toLowerCase()); if (!hub) continue;
    hub.kind = hub.kind === 'other' ? 'team' : hub.kind;
    const inner = [...m[4]!.matchAll(ADDR)].map((x) => byAddr.get(x[0].toLowerCase())).filter(Boolean) as EvNode[];
    const what = m[2]!.trim();
    const am = what.match(/([\d.,]+)(?:\s*([MKB])\b)?/);
    for (const t of inner) outE.push({ id: eid(), s: hub.id, t: t.id, label: what, n: null, amt: am ? num(am[1]!) * (am[2] === 'B' ? 1e9 : am[2] === 'M' ? 1e6 : am[2] === 'K' ? 1e3 : 1) : null, unit: null, period: null, badge: '추정', src: 'note', chain: coinChain });
    if (inner.length !== Number(m[3])) hub.note = (hub.note ? hub.note + ' · ' : '') + `메모 ${m[3]}곳 중 주소 ${inner.length}곳만 적힘`;
  }
  // 2) "MEXC 38건 4,306,206 USDT 2024-07~2026-07" → MM → 그 거래소
  for (const m of note.matchAll(/(Bitget|비트겟|Gate|KuCoin|쿠코인|MEXC|Binance|바이낸스|OKX|Bybit|바이빗|HTX|Upbit|업비트|Bithumb|빗썸|Coinbase|코인베이스)\s*(\d+)건\s*([\d,]+(?:\.\d+)?)\s*([A-Z]{2,6})?(?:\s*(\d{4}-\d{2}(?:~\d{4}-\d{2})?))?/g)) {
    const ex = exchangeOf(m[1]!)!; const t = cexByEx(ex); if (!t) continue;
    const unit = m[4] || (note.match(/USDT|USDC/)?.[0] ?? null);
    const srcs = mmNodes(); if (!srcs.length) continue;
    srcs.forEach((s, i) => outE.push({ id: eid(), s: s.id, t: t.id, label: i === 0 ? `${unit || ''} 직접 입금${srcs.length > 1 ? ` (DWF ${srcs.length}지갑 합산)` : ''}`.trim() : '', n: i === 0 ? Number(m[2]) : null, amt: i === 0 ? num(m[3]!) : null, unit: i === 0 ? unit : null, period: i === 0 ? (m[5] || null) : null, badge: '추정', src: 'note', chain: chainHint || coinChain }));
  }
  // 3) "A 0xaaa → B 0xbbb 로 YGG 25,763,551 직접 이체" / "재무 Safe→0x157e" / "0x7c4c → DWF 0xd4b6 10 MASK 테스트 송금"
  for (const m of note.matchAll(/→/g)) {
    const i = m.index!;
    const after = hits.find((h) => h.start > i); if (!after) continue;
    if (note.slice(i + 1, after.start).trim().length > 40) continue; // 결론 문장("→ 네 거래소에 걸친 …")은 제외
    const t = addNode(after);
    const beforeHits = hits.filter((h) => h.end <= i);
    const last = beforeHits[beforeHits.length - 1];
    const between = last ? note.slice(last.end, i) : note.slice(0, i);
    const seg = between.split(/[.,(+]/).pop()!.replace(/^\s*(?:가|이|은|는|에서|로|이가)\s+/u, '').trim();
    let s: EvNode;
    if (last && seg.replace(/\s/g, '').length <= 1) s = addNode(last);
    else {
      const label = seg.split(/\s+/).slice(-3).join(' ') || '지갑';
      const key = 'lbl:' + label;
      const ex = outN.find((n) => n.id === key);
      s = ex || { id: key, kind: kindOf(label), label, addr: null, full: null, mapId: null, badge: '추정', src: 'note', note: '주소 미기록(메모에 이름만)', chain: coinChain };
      if (!ex) outN.push(s);
    }
    const tail = note.slice(after.end).split(/\(|\.(?!\d)|,(?!\d)/)[0]!;
    const am = tail.match(/(?:로\s*)?(?:([A-Z]{2,10})\s*)?(\d[\d,]*(?:\.\d+)?)(?:\s*([MKB])\b)?\s*([A-Z]{2,10})?/);
    const unit = am ? (am[1] || am[4] || null) : null;
    const amt = am ? num(am[2]!) * (am[3] === 'B' ? 1e9 : am[3] === 'M' ? 1e6 : am[3] === 'K' ? 1e3 : 1) : null;
    const verb = tail.replace(/^\s*(?:로|으로)\s*/, '').replace(/(?:[A-Z]{2,10}\s*)?[\d,.]+(?:\s*[MKB]\b)?\s*(?:[A-Z]{2,10})?/, '').trim().split(/\s+/).slice(0, 3).join(' ');
    outE.push({ id: eid(), s: s.id, t: t.id, label: verb || '이체', n: null, amt, unit, period: null, badge: '추정', src: 'note', chain: coinChain });
  }
  // 4) "DWF 바이낸스 입금주소 0x61c 로 17.47M 매도" (화살표 없이) → 앞 MM → 그 입금주소
  for (const m of note.matchAll(/(0x[0-9a-fA-F]{4,40})\s*(?:로|으로)\s*([\d.,]+)\s*([MKB])?\s*매도/g)) {
    const t = byAddr.get(m[1]!.toLowerCase()); if (!t) continue;
    const already = outE.some((e) => e.t === t.id);
    if (already) continue;
    const srcs = mmNodes().filter((x) => x.id !== t.id); const s = srcs[0];
    outE.push({ id: eid(), s: s ? s.id : t.id, t: t.id, label: '매도 입금', n: null, amt: num(m[2]!) * (m[3] === 'B' ? 1e9 : m[3] === 'M' ? 1e6 : m[3] === 'K' ? 1e3 : 1), unit: null, period: null, badge: '추정', src: 'note', chain: coinChain });
  }
  // 5) 교차 토큰: "FF·ZTC·VOOI·ZKP 가 네 계정 모두에" · "OGC 가 3곳에"
  const cross: Cross[] = [];
  for (const m of note.matchAll(/([A-Z][A-Z0-9]{1,9}(?:·[A-Z][A-Z0-9]{1,9})*)\s*가\s*(한|두|세|네|다섯|여섯|\d+)\s*(?:계정|곳|거래소)\s*(모두)?/g)) {
    const n = KO_NUM[m[2]!] ?? Number(m[2]);
    if (!Number.isFinite(n)) continue;
    cross.push({ syms: m[1]!.split('·'), n, raw: m[0] });
  }
  // 6) 결론: 마지막 "→ " 뒤가 주소가 아니면 결론 문장
  let conclusion: string | null = null;
  { const idx = note.lastIndexOf('→'); if (idx >= 0) { const tail = note.slice(idx + 1).trim().replace(/\.$/, ''); if (!ADDR.test(tail) && tail.length <= 60) conclusion = tail; ADDR.lastIndex = 0; } }
  const rm = note.match(/최근\s*\d+일\s*DWF\s*(?:이동|접촉)\s*\d+건/);
  return { nodes: outN, edges: outE, cross, conclusion, recent: rm ? rm[0] : null, chainHint };
}

/* ───────── 전체 조립 ───────── */
const EX_URL: Record<string, string> = { ethereum: 'https://etherscan.io', bsc: 'https://bscscan.com', base: 'https://basescan.org', arbitrum: 'https://arbiscan.io' };
export function addrLink(explorer: string | null, chain: string | null | undefined, full: string | null): string | null {
  if (!full) return null;
  const base = (chain && EX_URL[chain]) || explorer || null;
  return base ? `${base}/address/${full}` : null;
}

export function buildEvidence(d: any, opts?: { owner?: (chain: string, addr: string, cat?: string | null, label?: string | null) => { cls: string } }): Evidence {
  const nodes: Node0[] = d?.nodes || [];
  const chain: string | null = d?.chain || null;
  const explorer: string | null = d?.explorer || null;
  const note: string | null = d?.dwf_note || null;
  const outN: EvNode[] = []; const outE: EvEdge[] = []; const items: EvItem[] = [];
  let cross: Cross[] = []; let conclusion: string | null = null; let recent: string | null = null;
  const ensure = (n: EvNode) => { const ex = outN.find((x) => x.id === n.id); if (ex) return ex; outN.push(n); return n; };
  const nodeOf = (n0: Node0, kind: EvKind, src: EvSrc): EvNode => {
    let badge = confBadge(n0.conf);
    if (opts?.owner && chain) { const o = opts.owner(chain, n0.id, n0.cat, n0.name); if (o.cls === 'confirmed') badge = '확정'; else if (o.cls === 'external') badge = '미확인'; }
    return ensure({ id: 'n:' + n0.id.toLowerCase(), kind, label: n0.name || shortOf(n0.id), addr: n0.id, full: n0.id, mapId: n0.id, badge, src, chain, pct: n0.pct ?? null });
  };

  // A. 메모
  if (note) {
    const p = parseNote(note, nodes, chain);
    p.nodes.forEach(ensure); outE.push(...p.edges); cross = p.cross; conclusion = p.conclusion; recent = p.recent;
    for (const n of p.nodes) items.push({ badge: n.badge, title: `${KIND_KO[n.kind]} · ${n.label}${n.addr ? ' ' + n.addr : ''}`, detail: n.note || (n.full ? '지도에 있음' : ''), src: 'dwf_note', addr: n.full || n.addr, link: addrLink(explorer, n.chain, n.full), mapId: n.mapId });
    for (const e of p.edges) if (e.label || e.n || e.amt) {
      const s = outN.find((x) => x.id === e.s)!, t = outN.find((x) => x.id === e.t)!;
      items.push({ badge: e.badge, title: `${s.label} → ${t.label}${e.n ? ` · ${e.n}건` : ''}${e.amt ? ` · ${fmtAmt(e.amt)}${e.unit ? ' ' + e.unit : ''}` : ''}${e.period ? ` · ${e.period}` : ''}`, detail: e.label + (e.chain && e.chain !== chain ? ` · ${e.chain} 체인` : ''), src: 'dwf_note', mapId: t.mapId });
    }
    for (const c of cross) items.push({ badge: '추정', title: `교차 토큰 ${c.syms.join('·')} → ${c.n}곳 입금`, detail: `${c.raw} — 같은 MM 계정이 여러 거래소에 걸쳐 있다는 메모 근거`, src: 'dwf_note' });
    if (conclusion) items.push({ badge: '추정', title: `메모 결론: ${conclusion}`, detail: '산문 근거 — 온체인 tx 로 묶이지 않음', src: 'dwf_note' });
  }
  // B. feeders → 디떱
  const feeders: any[] = d?.dwf?.feeders || [];
  if (feeders.length) {
    const dwfN0 = nodes.filter((n) => n.cls === 'dwf');
    const dwfNode = dwfN0.length ? nodeOf(dwfN0[0]!, 'mm', 'nodes') : ensure({ id: 'n:dwf', kind: 'mm', label: '디떱(DWF)', addr: null, full: null, mapId: null, badge: '추정', src: 'feeders', chain });
    for (const f of feeders) {
      const n0 = nodes.find((n) => n.id.toLowerCase() === String(f.addr).toLowerCase());
      const s = n0 ? nodeOf(n0, f.cls === 'team' ? 'team' : kindOf(f.name || ''), 'feeders') : ensure({ id: 'n:' + String(f.addr).toLowerCase(), kind: f.cls === 'team' ? 'team' : 'other', label: f.name || shortOf(f.addr), addr: f.addr, full: f.addr, mapId: f.addr, badge: '확정', src: 'feeders', chain });
      if (s.src === 'feeders' || s.badge !== '미확인') s.badge = s.badge === '미확인' ? '추정' : s.badge;
      outE.push({ id: 'f:' + f.addr, s: s.id, t: dwfNode.id, label: '디떱으로 전송', n: null, amt: f.amt ?? null, unit: d?.sym || null, period: null, badge: '확정', src: 'feeders', chain });
      items.push({ badge: '확정', title: `${s.label} → 디떱 ${fmtAmt(f.amt)} ${d?.sym || ''}`, detail: `온체인 집계(dwf.feeders) · 분류 ${f.cls || '기타'}`, src: 'dwf.feeders', addr: f.addr, link: addrLink(explorer, chain, f.addr), mapId: f.addr });
    }
  }
  // C. 지도 위 디떱·MM·운전 노드 + 거래소 직접 전송(links)
  const insider = nodes.filter((n) => n.cls === 'dwf' || n.cls === 'mm' || n.cls === 'drive');
  for (const n0 of insider) nodeOf(n0, n0.cls === 'drive' ? 'drive' : 'mm', 'nodes');
  const cexIds = new Set(nodes.filter((n) => n.cls === 'cex').map((n) => n.id.toLowerCase()));
  const insIds = new Set([...insider.map((n) => n.id.toLowerCase()), ...nodes.filter((n) => n.cls === 'team').map((n) => n.id.toLowerCase())]);
  const links: any[] = (d?.links || []).filter((l: any) => { const s = String(l.s).toLowerCase(), t = String(l.t).toLowerCase(); return (insIds.has(s) && cexIds.has(t)) || (insIds.has(t) && (insider.some((n) => n.id.toLowerCase() === s) || cexIds.has(s))); });
  links.sort((a: any, b: any) => (b.amt || 0) - (a.amt || 0));
  for (const l of links.slice(0, 16)) {
    const s0 = nodes.find((n) => n.id.toLowerCase() === String(l.s).toLowerCase())!, t0 = nodes.find((n) => n.id.toLowerCase() === String(l.t).toLowerCase())!;
    const kindOfN = (n: Node0): EvKind => n.cls === 'cex' ? 'cex' : n.cls === 'drive' ? 'drive' : n.cls === 'team' ? 'team' : 'mm';
    const s = nodeOf(s0, kindOfN(s0), 'links'), t = nodeOf(t0, kindOfN(t0), 'links');
    outE.push({ id: 'l:' + l.s + l.t, s: s.id, t: t.id, label: '직접 전송', n: l.n ?? null, amt: l.amt ?? null, unit: d?.sym || null, period: null, badge: '확정', src: 'links', chain, last: l.last ?? null });
    items.push({ badge: '확정', title: `${s.label} → ${t.label} · ${l.n ?? '?'}건 · ${fmtAmt(l.amt)} ${d?.sym || ''}`, detail: '지도 원장 직접 전송(links)', src: 'links', mapId: t.mapId, addr: t.full });
  }
  // D. 운전 의심
  for (const x of d?.drive || []) {
    const n0 = nodes.find((n) => n.id.toLowerCase() === String(x.addr).toLowerCase());
    const n = n0 ? nodeOf(n0, 'drive', 'drive') : ensure({ id: 'n:' + String(x.addr).toLowerCase(), kind: 'drive', label: shortOf(x.addr), addr: x.addr, full: x.addr, mapId: x.addr, badge: confBadge(x.conf), src: 'drive', chain });
    n.kind = 'drive'; n.note = `crit ${x.crit}`;
    items.push({ badge: confBadge(x.conf), title: `운전 의심 ${shortOf(x.addr)} · ${critKo(x.crit)} · 확신 ${x.conf || '미상'}`, detail: (x.ev || []).join(' / ') || '근거 글 없음', src: 'drive[]', addr: x.addr, link: addrLink(explorer, chain, x.addr), mapId: x.addr });
    for (const ev of x.ev || []) {
      const m = String(ev).match(/공통 자금원\s*(0x[0-9a-fA-F…]+)/);
      if (!m) continue;
      const r = resolver(nodes)(m[1]!);
      const f = ensure({ id: 'n:fund:' + m[1]!.toLowerCase(), kind: 'fund', label: '공통 자금원 ' + m[1], addr: m[1]!, full: r ? r.id : null, mapId: r ? r.id : null, badge: '추정', src: 'drive', chain, note: r ? undefined : '전체 주소 미기록' });
      if (!outE.some((e) => e.s === f.id && e.t === n.id)) outE.push({ id: 'd:' + f.id + n.id, s: f.id, t: n.id, label: '같은 자금원', n: null, amt: null, unit: null, period: null, badge: '추정', src: 'drive', chain });
    }
  }
  // E. 바스켓 편입 근거(비온체인)
  const watchTier: string | null = d?.dwf_watch?.tier || null;
  for (const e of d?.dwf_watch?.evidence || []) {
    const badge: Badge = e.type === 'dwf_list' || e.type === 'funding_extreme' || e.type === 'liquidity_gap_event' ? '추정' : '미확인';
    items.push({ badge, title: `바스켓 근거 ${e.type}${e.value ? ` · ${e.value}` : ''}`, detail: [e.note, e.source ? `출처 ${e.source}` : null, e.date].filter(Boolean).join(' · ') || '세부 없음', src: 'dwf_watch' });
  }
  const order: Record<Badge, number> = { 확정: 0, 추정: 1, 미확인: 2 };
  items.sort((a, b) => order[a.badge] - order[b.badge]);
  const counts: Record<Badge, number> = { 확정: 0, 추정: 0, 미확인: 0 };
  for (const it of items) counts[it.badge]++;
  return { nodes: outN, edges: outE, cross, items, note, conclusion, counts, recent, empty: !outN.length && !items.length, watchTier };
}

export const CRIT_KO: Record<string, string> = { a: '팀·MM 직수령', b: '거래소⇄지갑 순환', c: '펌프 전 매집→후 매도', d: '공통 자금원' };
export function critKo(c?: string): string { return (c || '').split('').map((k) => CRIT_KO[k] || k).join('+') || '기준 미상'; }
export function fmtAmt(x: unknown): string {
  if (typeof x !== 'number' || !Number.isFinite(x)) return '—';
  if (x >= 1e9) return (x / 1e9).toFixed(2) + 'B';
  if (x >= 1e6) return (x / 1e6).toFixed(2) + 'M';
  if (x >= 1e3) return Math.round(x).toLocaleString('en-US');
  return x.toFixed(x % 1 ? 2 : 0);
}
