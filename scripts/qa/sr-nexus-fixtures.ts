/**
 * 예시 NEXUS home for screenshots: the NexusHome.test fixture body (kept in sync by hand) plus a coin-view panel whose
 * tickers are the ones the real feeds carried on 2026-11-09 (JCT · GSTOCK · MERL · MPLX …) with made-up numbers.
 * Every figure is synthetic; the page says 예시.
 */
import type { NexusHome as NexusHomeData, NexusPanel } from '../../src/shared/hub-types';

let T = Date.now();
const iso = (offsetMs: number): string => new Date(T + offsetMs).toISOString();
/** The server sends every dashboard href under the hub's embed prefix (shared/nexus-embed.ts). */
const DASH = '/hub/p/nexus';
const TABS = [['지금', '/'], ['상장', '/listing'], ['갭', '/arb'], ['지갑', '/coins'], ['더보기', '/alerts']].map(([label, p]) => ({ label: label!, href: `${DASH}${p}` }));

export function nexusHomeFixture(now: number, over: Partial<NexusHomeData> = {}): NexusHomeData {
  T = now;
  return {
    ts: iso(-20_000), late: false,
    head: { armed_n: 0, kill: false, gap_age_s: 33, failed_nexus: 2, failed_all: 13 },
    actions: [
      { id: 'a1', kind: 'ops', source: 'ops', verdict: '고장', tone: 'bad', title: '고장 · x.service 실패', action: '로그 보고 고친다', href: `${DASH}/sys`, nums: [], detail: 'PAPER observer', fold: 'fix' },
      { id: 'a2', kind: 'wallet', source: 'crime_cex', verdict: '팀→CEX', tone: 'warn', title: 'FET 팀 지갑 → 바이낸스', action: '물량 확인', href: `${DASH}/crime?sym=FET`, nums: ['금액 $1.2M', '2시간'], detail: '', fold: null },
      { id: 'a3', kind: 'trade', source: 'missed', verdict: '놓침', tone: 'info', title: 'PYBOBO', action: '', href: null, nums: [], detail: '', fold: null },
    ],
    near: [{ id: 'n1', kind: 'near', source: 'kr_gap', verdict: '경로 막힘/미상', tone: 'warn', title: 'ELF HTX→게이트', action: 'HTX 출금중지', href: null, nums: ['갭 +2,263bp', '순 모름'], detail: '', fold: null }],
    funnel: { total: 197, route: 142, ident: 9, depth: 10, net: 36, pass: 0 },
    best_24h: 'PUNDIX 쿠코인→업비트 +1,528bp',
    ops: [{ tone: 'bad', cat: '고장', title: 'x.service 실패', detail: 'why', ts: iso(-300_000), href: `${DASH}/sys` }, { tone: 'q', cat: '승인', title: '채점 기준 추가?', detail: '32일 대기', ts: null, href: null }],
    kr: { ok: true, age_s: 54, fresh: true, min_net: 5, best_net: 0.12, best_sym: 'CRO' },
    listing: { ok: true, age_s: 30, n_seen: 311, upcoming: 0, pending: 0, recent: [{ ex: 'upbit', sym: 'NIL', kind: '마켓추가', network: 'Ethereum', notice_ts: iso(-86_400_000), open_ts: iso(-86_000_000), hedge_perp: '가능', m10: -0.08, m30: 1.5 }] },
    market: { btc: { v: -5, px: 77252.96 }, alt: { v: -6.479, n: 679 }, kimp: { v: 0.0008, n: 198 }, pulse_age_s: 30, blocked: null, blocked_n: { upbit: 42, bithumb: 57 } },
    peg: { bank: 1338.04, upbit_usdt: 1345, age_s: 10, tprem: 0.52 },
    halts: [],
    flows: { ok: true, kol_ok: true, kol_age_s: 42, persons24: 74, usd24: 49_980_429, feed: Array.from({ length: 10 }, (_, i) => ({ t: iso(-60_000 * (i + 1)), kind: i === 0 ? 'team' : 'kol', who: `who${i}`, sym: 'ONDO', usd: 19_953 * (i + 1), venue: 'upbit', kr: true })), coins: [{ sym: 'ENA', persons: 8, usd: 1_671_494 }], deposits_hidden_n: 34, deposits_min_usd: 50_000 },
    score: { ok: true, age_s: 37, rows: [{ sig: 'captive', name: '가두리', hit: 6, scored: 7, hit_pct: 85.7, med_usd_1k: 81.6, verdict: '된다', policy: 'send' }, { sig: 'x', name: '크라임 (crime)', hit: 1, scored: 2, hit_pct: 50, med_usd_1k: -3, verdict: '대부분 허수', policy: 'ledger_only' }] },
    today: { real: [{ t: iso(-1_000_000), sym: 'KERNEL', route: 'kr_gap', net1k: 17.18, why: '이체 도착 후에도 순 +172bp' }], armed_n: 0, day_start: iso(-36_000_000) },
    band: { t0: iso(-36_000_000), t1: iso(7_200_000), now: iso(0), bin_s: 600, bins: Array.from({ length: 60 }, (_, i) => ({ t: iso(-36_000_000 + 600_000 * i), max: 0.5 + (i % 4) * 0.3, sym: '0G', buy: 'bithumb', sell: 'upbit' })), bins_age_s: 54 },
    tabs: TABS,
    summary: { listings: 1, ddari_pnl_usd: null, ddari_realized_usd: null, ddari_unrealized_usd: null, ddari_label: null, alerts_important: 2, system_issues: 2 },
    activity: [
      { ts: iso(-300_000), cat: 'ops', tone: 'bad', venue: '', coin: '', title: 'x.service 실패', summary: 'why', href: `${DASH}/sys` },
      { ts: iso(-60_000), cat: 'team', tone: 'warn', venue: 'upbit', coin: 'ONDO', title: 'ONDO team · who0', summary: '≈$19,953 · upbit · 확정', href: `${DASH}/coins/team`, confirmed: true },
      { ts: iso(-86_400_000), cat: 'listing', tone: 'warn', venue: 'upbit', coin: 'NIL', title: 'upbit 마켓추가 · NIL', summary: '망 Ethereum', href: `${DASH}/listing` },
    ],
    ...over,
  };
}

const H = 3_600_000;
const at = (now: number, offsetMs: number): string => new Date(now + offsetMs).toISOString();
export function nexusPanelFixture(now: number): NexusPanel {
  return {
    engineMode: '모의 실행', engineNote: '돌아가고 있음 · 예시',
    scanNote: '',
    crimeDriving: [
      { sym: 'JCT', px: 0.00213, ret1h: 2.1, ret24h: 41.3, stage: '운전', target1: 0.0026, target2: 0.0031, invalid: 0.0018, why: '하루 +41% · 거래량 6배 · 예시', channelAt: at(now, -9 * H), channelUrl: 'https://t.me/example/1', channelN: 3 },
      { sym: 'GSTOCK', px: 0.421, ret1h: -0.8, ret24h: 12.4, stage: '운전', target1: 0.47, target2: 0.52, invalid: 0.38, why: '미결제약정 +35% · 예시', channelAt: at(now, -20 * H), channelUrl: 'https://t.me/example/2', channelN: 1 },
    ],
    crimeWaiting: [
      { sym: 'MPLX', px: 1.02, ret1h: null, ret24h: 0.5, stage: '대기', target1: null, target2: null, invalid: null, why: '채널 글 후 아직 안 움직임 · 예시', channelAt: at(now, -30 * H), channelUrl: 'https://t.me/example/3', channelN: 2 },
      { sym: 'CYBER', px: 1.84, ret1h: null, ret24h: -1.2, stage: '대기', target1: null, target2: null, invalid: null, why: '채널 글 후 아직 안 움직임 · 예시', channelAt: at(now, -40 * H), channelUrl: null, channelN: 1 },
      { sym: 'CAP', px: 0.093, ret1h: null, ret24h: 3.1, stage: '대기', target1: null, target2: null, invalid: null, why: '채널 글 후 아직 안 움직임 · 예시', channelAt: at(now, -50 * H), channelUrl: null, channelN: 1 },
    ],
    signalFirst: [
      { sym: 'MERL', label: '먼저 켜짐', ret1h: 0.4, ret24h: 6.8, why: '거래량 3.2배 · 예시', firstOnAt: at(now, -3 * H), kinds: ['거래량', '미결제약정'] },
      { sym: 'NEIRO', label: '먼저 켜짐', ret1h: -0.2, ret24h: 2.1, why: '예시', firstOnAt: at(now, -7 * H), kinds: ['거래량'] },
      { sym: 'FOGO', label: '먼저 켜짐', ret1h: 1.1, ret24h: -4.4, why: '예시', firstOnAt: at(now, -11 * H), kinds: ['미결제약정'] },
    ],
    small: [{ sym: 'JCT', stage: '매매 금지', card: '급등 후 거래량 감소 · 예시\n둘째 줄은 안 보임', ret1h: 2.1, ret24h: 41.3, px: 0.00213, score: 60, band: 'B', lastSignalAt: at(now, -2 * H) }],
    book: ['JCT', 'LSK', 'BMT', 'ELSA', 'BIRB', 'ARIA', 'DRV', 'CAP'].map((sym) => ({ sym, stage: '⑤조정', direction: sym === 'JCT' ? '매수' : '' })),
    asof: { signalFirst: at(now, -2 * H), board: at(now, -2 * H), small: at(now, -2 * H), book: at(now, -3 * 24 * H) },
    opps: [{ name: '실행 따리', hit_pct: 81.6, med_usd_1k: 55.23, n: 114, verdict: '검증됨' }],
    oppsAsof: '2026-11-06 21:40',
    lab: [{ sym: 'SIREN', side: '사기', venue: '바이낸스 선물', entry: '0.024~0.025', stop: '0.023', tp: '0.026', until: '', note: '모의 · 예시' }],
    labN: 1,
    strategies: [
      { id: 'futures_spread', name: '선물 가격차', running: true, lastAgo: '방금', staleLook: false, signals: 6, execs: 6 },
      { id: 'funding_arb', name: '자금비용 가격차', running: false, lastAgo: '—', staleLook: false, signals: 0, execs: 0 },
    ],
  };
}
