/**
 * 타점 「실시간 제안」 — the shapes the proposal generator (hub/proposals/), its append-only logs, the daily review and the
 * 타점 view share. A proposal is frozen the moment it is generated: its levels, R, expiry and the rule VERSION never
 * change afterwards; only its status moves (대기 → 발동 → 익절/손절, or 만료·무효). Every number is an ESTIMATE
 * (추정): there is no order, no send and no exchange setting anywhere in this feature.
 */
export type PropDir = 'LONG' | 'SHORT';
/** zone_touch = limit at the zone · close_reclaim = a 5m CLOSE back through / beyond the level · reject = retest of the level fails (close back away). */
export type PropTrigger = 'zone_touch' | 'close_reclaim' | 'reject';
/** Which pattern emitted it (the rule family; reviews aggregate by it). */
export type PropKind = 'breakout' | 'sweep_reclaim' | 'retest_reject' | 'zone_touch';
export type PropStatus = 'pending' | 'triggered' | 'target' | 'stopped' | 'expired' | 'invalidated';
export type PropOutcome = 'target' | 'stopped' | 'timeout';

/** One closed 5m bar, oldest first. `buy`/`sell` = taker USD in the bar, `oi` = open interest USD known at the bar's open; null = not collected. */
export interface Bar5 { t: number; o: number; h: number; l: number; c: number; buy: number | null; sell: number | null; oi: number | null }

/** The rule set a version carries. Everything the generator and the review may tune lives here — nothing else is tunable. */
export interface RuleParams {
  /** Bars of range structure (hi/lo), ending `skipRecent` bars before the signal bar. */ lookback: number; skipRecent: number;
  /** Stop distance = max(slMinPct, slAtr × ATR14/price); wider than slMaxPct → skipped. */ slAtr: number; slMinPct: number; slMaxPct: number;
  /** First / second target in R (gross, before costs). */ t1R: number; t2R: number;
  /** After costs the first target must still pay at least this many R. */ minNetR1: number;
  /** Pending lives this many 5m bars; a fired one is closed at market after maxHoldBars. */ expiryBars: number; maxHoldBars: number;
  /** After one on a symbol + direction closes, no new one for this many bars. */ cooldownBars: number;
  /** Efficiency ratio over 24 bars below this = chop → skip. */ chopMin: number;
  /** Taker-buy share over `flowBars` that counts as agreement (long ≥, short ≤ 1 − it). */ flowMin: number; flowBars: number;
  /** OI change over `oiBars` bars a breakout needs at least. */ oiMin: number; oiBars: number;
  /** A level counts as near within this many ATR. */ nearAtr: number;
  /** A retest counts as touching within this many ATR of the level. */ touchAtr: number;
  /** The structure range must be at least this many ATR tall. */ minRangeAtr: number;
}

export interface PropResult {
  outcome: PropOutcome; fill: number; exit: number;
  /** Net R after fee + slippage + funding. */ r: number; grossR: number; costR: number; fundingR: number;
  /** Best / worst excursion while open, in R. */ mfeR: number; maeR: number; holdBars: number; firedAt: number; closedAt: number;
}

export interface PostMortem {
  verdict: 'win' | 'loss' | 'noreach' | 'unfired';
  /** Failure tags for a loss (휩쏘 · 벽 철회 · 흐름 반전 · OI 역행 · 유효기한 내 미도달); what worked for a win. */ tags: string[];
  /** One line with the numbers behind the tags. */ note: string;
}

/**
 * Open interest and funding as known the moment the proposal was made (no lookahead; never back-filled).
 * `value` = OI in USD (Binance 5m `sumOpenInterestValue`, newest sample at or before `at`), `chgNh` = fraction change
 * (0.02 = +2 %) against the sample N hours before that one, `funding` = last funding rate (fraction per period) from premiumIndex.
 * A value that could not be known is null and `why[field]` says why. Absent on proposals made before this field existed.
 */
export interface OiAtProposal {
  /** ms when it was read (= proposal creation). */ at: number;
  /** ms stamp of the newest OI sample used; null = none. */ asOf: number | null;
  value: number | null; chg1h: number | null; chg4h: number | null; chg24h: number | null;
  funding: number | null; /** ms stamp of the premiumIndex read; null = none. */ fundingAt: number | null;
  why: Partial<Record<'value' | 'chg1h' | 'chg4h' | 'chg24h' | 'funding', string>>;
}

export interface Proposal {
  id: string; sym: string; tf: '5m'; dir: PropDir; trigger: PropTrigger; kind: PropKind;
  /** Rule version that generated it — kept to the end. */ ver: number;
  createdAt: number; /** Close time (ms) of the signal bar. */ signalClose: number;
  /** The level the condition is about; for zone_touch / reject this is the zone. */ level: number;
  entry: number; sl: number; t1: number; t2: number; R1: number; R2: number; netR1: number; riskPct: number;
  expiresAt: number; maxHoldAt: number; /** Retest tolerance (price) for reject. */ touchTol: number;
  /** Funding rate per 8h known at creation (scoring uses the real series when it has one). */ fundingRate: number;
  reason: string; /** 한 줄 조건문 in the ARIA call style. */ condition: string; estimated: true;
  status: PropStatus; statusAt: number; fill: number | null; firedAt: number | null; checkedTo: number;
  result: PropResult | null; post: PostMortem | null;
  /** Context frozen at creation (flow share, OI change, ATR%, optional wall/sweep note) for the post-mortem. */
  ctx: { flow: number | null; oiChg: number | null; atrPct: number; wall: string | null };
  /** 손절·1차·2차를 뽑은 자리(「1h 스윙 저점」·「거래량 매물대」). 이 필드가 생기기 전 기록에는 없다. */
  src?: PropLevelSrc;
  /** OI / funding at proposal time (point-in-time). Absent on older records. */
  oi?: OiAtProposal;
}
/** 레벨 출처 — 사람이 읽는 한국어 한 마디. */
export interface PropLevelSrc { sl: string; t1: string; t2: string }

/** One entry of the rule-version registry (`rule-versions.json`). */
export interface RuleVersion {
  ver: number; createdAt: number; parent: number | null; params: RuleParams; note: string;
  /** The backtest numbers that earned the promotion (null for the seed version). */
  evidence: { nIs: number; nOos: number; rIs: number; rOos: number; diffLo: number | null; period: string } | null;
}
export interface VersionRegistry { current: number; versions: RuleVersion[] }

export interface PropSummary { n: number; wins: number; losses: number; timeouts: number; hitRate: number | null; avgR: number | null; sumR: number }
export interface VersionStat extends PropSummary { ver: number; open: number; unfired: number }
export interface FailReason { tag: string; count: number }

/** `GET /api/hub/entry/proposals` */
export interface ProposalsResponse {
  paper_only: true; estimated: true; ts_kst: string; ver: number;
  active: Proposal[]; recent: Proposal[];
  summary: PropSummary; byVersion: VersionStat[]; topFails: FailReason[];
  scan: { universe: number; scanned: number; perTick: number; tickMs: number; lastAt: number | null; lastError: string | null; backoffUntil: number | null };
  improvement: ImprovementCard;
}
export interface ImprovementCard {
  current: number; lastChange: { ver: number; at: number; note: string } | null;
  /** The last trial-log lines (adopt / reject), newest first. */ recentTrials: { at: number; decision: 'adopt' | 'reject' | 'hold'; label: string; reason: string }[];
  lastReviewAt: number | null;
  /** Absolute gate for the current version (OOS CI lower bound > 0, from the latest seed / adopt line): null = no record yet. */ gatePass: boolean | null;
}
