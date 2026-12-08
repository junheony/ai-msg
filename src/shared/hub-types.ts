/** MSG Hub: the read-only status of every mode, as `GET /api/hub/status` (and the `hub_status` push) answers it. */
import type { EngineStall } from './engine-stall';

export type HubState = 'ok' | 'warn' | 'down' | 'idle' | 'unknown';
export const HUB_STATES: readonly HubState[] = ['ok', 'warn', 'down', 'idle', 'unknown'];

/** The nine status cards (the 개요 itself is the tenth switcher entry and has no card). */
export const HUB_MODE_IDS = ['msg', 'nexus', 'trading', 'video', 'game', 'ops', 'updown', 'quant', 'yapping'] as const;
export type HubModeId = (typeof HUB_MODE_IDS)[number];

export type HubMetricValue = string | number | boolean | null;

export type HubLevel = 'info' | 'warn' | 'bad';

export interface HubAlert {
  level: HubLevel;
  text: string;
  /** ISO time when known. */
  at?: string | null;
  /** What to look at (→ shown under the text). */
  hint?: string;
}

export interface HubLink {
  label: string;
  href: string;
  /** Same-origin path the hub shows inside its own frame (the proxy); other links open in a new tab. */
  embed?: boolean;
}

export interface HubSource {
  /** A short name, never a URL with credentials or a home path. */
  name: string;
  ok: boolean;
  ms: number;
  /** A short reason when `ok` is false (시간 초과, HTTP 503, 연결 실패). */
  error?: string;
  /** Deliberately switched off or not set up here: shown grey, never counted as a failure. */
  off?: boolean;
}

/** One KPI tile: label, a short value, an optional unit, a status colour and a one-line hint. */
export interface HubKpi {
  label: string;
  value: string;
  unit?: string;
  status?: 'ok' | 'warn' | 'bad' | 'info';
  hint?: string;
}

/** One card in a `cards` section: an account, a printer, an episode, a game, a unit. */
export interface HubCardItem {
  title: string;
  /** A badge next to the title (호스트, 전략, 버전, 작업 상태). */
  badge?: string;
  /** Colours the badge when it carries a status (진행중 · 완료 · 실패); without it the badge stays neutral. */
  badgeTone?: 'ok' | 'warn' | 'bad' | 'info';
  state?: HubState;
  /** A one-line status under the title. */
  sub?: string;
  /** Label → value rows (short). `status` colours the value. */
  rows: { label: string; value: string; status?: 'ok' | 'warn' | 'bad' | 'info' }[];
  /** Label above value, left-aligned and wrapping: for rows whose values are sentences or paths, not figures. */
  stack?: boolean;
  /** A sparkline (equity, PnL); values only, oldest first. */
  spark?: { values: (number | null)[]; label?: string; unit?: string };
  /** Links out (플레이, 영상, 원본). */
  links?: HubLink[];
  /** A short note at the bottom (why it is in this state, what to do). */
  note?: string;
  /** Where it came from (paths, ids, status basis): folded under 근거, never on the face of the card. */
  detail?: string;
  /** A read-only next step the tab starts from the card (tabnext run: a job, with progress beside the button). */
  run?: { mode: string; key: string; title: string; why?: string; brief: string; label?: string };
}

/** A time series the `chart` section draws: x labels (oldest first) and one or more series of the same length. */
export interface HubChartSeries { name: string; values: (number | null)[]; /** 'bar' draws columns; default line. */ style?: 'line' | 'bar'; color?: 'accent' | 'ok' | 'warn' | 'bad' | 'muted' }

/** A pipeline step (`steps` section). */
export interface HubStep { label: string; state: 'done' | 'active' | 'todo' | 'blocked'; hint?: string }

/** A thumbnail (`images` section): `src` is a same-origin read-only path (/api/hub/file/…) or an outside URL. */
export interface HubImage { src: string; label: string; /** Opens this (the video, the full image) in a new tab. */ href?: string; kind?: 'image' | 'video' | 'html' }

/** A drill-down block. `open` = shown expanded; everything else starts collapsed. */
/** 친구 봇 카드 한 장: 7일 순익(n7)과 그 7일의 날짜별 순익(days, 오래된 것부터, 기록 없는 날 null). 없는 자료는 null — 0 으로 채우지 않는다. */
export interface HubFriendBot {
  label: string; exchange: string; n7: number | null; y: number | null; syms: string; seen: string; days: (number | null)[];
  /** 누구 계정인지 (bomb · 보섭이). 근거 없는 계정은 없음. */ tag?: string | null;
  /** 날짜(MM-DD)별 순익, days 와 같은 7일. */ daily?: { d: string; net: number | null }[];
  /** 오늘 지금까지 순익 (스냅샷 시각까지). */ today?: number | null;
  /** 최근 30일(어제까지) 순익과 실제로 기록이 있는 날 수. */ n30?: number | null; n30Days?: number;
  /** 굴리는 돈 = 최근 원화 + 코인(원가, OTC 보관 코인 제외 — 순익 기준과 같다). */ capital?: number | null;
  /** 30일 순익 ÷ 굴리는 돈, % */ ret30?: number | null;
  /** 7일 동안 많이 번 종목 위 3개. */ symbols?: string[];
}
/** 제목 합계와 카드 값의 합이 같은지 (QUANT P1-Q1 2026-11-16: 제목은 어제, 카드는 7일이던 어긋남). */
export interface HubSumCheck { ok: boolean; total: number | null; rowSum: number | null; diff: number }
export interface HubFriendCards {
  /** 「7일」 */ period: string; /** 11-09~11-15 */ range: string; total: number | null; rows: HubFriendBot[]; check: HubSumCheck;
  /** 맨 위 요약: 오늘 · 7일 · 30일 합계. 각 합계 = 카드 값의 합(checks). */ totals?: { today: number | null; n7: number | null; n30: number | null };
  checks?: { today: HubSumCheck; n30: HubSumCheck };
  /** 「13:39」 오늘 값의 기준 시각 · 30일 창 중 기록이 있는 가장 긴 날 수 */ todayAt?: string; n30Days?: number;
}
export type HubSection =
  | { kind: 'kv'; title: string; note?: string; open?: boolean; rows: [string, string][] }
  | { kind: 'table'; title: string; note?: string; open?: boolean; /** One summary line right above the table (e.g. totals). */ lead?: string; columns: string[]; rows: string[][]; /** Right-aligned (numeric) column indexes. */ num?: number[]; /** Columns whose text may wrap (long reasons). */ wrap?: number[]; /** Long text columns kept on one line: clipped with …, the whole text in the tooltip. */ clip?: number[]; /** Phone width only: these columns stay, the rest fold under the row and open on tap. Unset = plain table. */ fold?: number[]; /** Row indexes that are 합계 rows: bold, never folded. */ sum?: number[]; /** Key-number columns: larger bold figures. */ strong?: number[]; /** Column index → one-line hover explanation on the header. */ tips?: Record<number, string>; /** Column index → a small visible line under the header text (what the number counts). */ subs?: Record<number, string>; /** QUANT 친구 봇: 같은 표를 카드(7일 순익 + 날짜별 그래프)로 그릴 재료. 제목 합계 = 카드 값의 합(check). */ bots?: HubFriendCards }
  /** Per-entity cards (계정, 프린터, 에피소드, 게임, 유닛). */
  | { kind: 'cards'; title: string; note?: string; open?: boolean; items: HubCardItem[]; /** Preferred columns on a wide screen (2 or 3). */ cols?: 2 | 3 }
  /** A time-series chart (pure SVG): x labels and series; `unit` goes on the axis/tooltip; `zero` draws the zero line. */
  | { kind: 'chart'; title: string; note?: string; open?: boolean; x: string[]; series: HubChartSeries[]; unit?: string; zero?: boolean; /** Fixed y-min (e.g. 0 for equity). */ ymin?: number }
  /** A pipeline: steps left → right (done / active / todo / blocked). */
  | { kind: 'steps'; title: string; note?: string; open?: boolean; items: HubStep[] }
  /** Thumbnails / contact sheets / playable builds. */
  | { kind: 'images'; title: string; note?: string; open?: boolean; items: HubImage[] }
  /** Label + explanation + aligned number: readable money buckets (labels never clipped). */
  | { kind: 'kvgrid'; title: string; note?: string; open?: boolean; rows: { label: string; desc?: string; value: string; sub?: string; status?: 'ok' | 'warn' | 'bad' | 'info' }[] }
  | { kind: 'list'; title: string; note?: string; open?: boolean; items: { text: string; level?: HubLevel | 'ok'; hint?: string; at?: string | null }[] }
  | { kind: 'bars'; title: string; note?: string; open?: boolean; items: { label: string; value: number; text?: string }[] }
  | { kind: 'text'; title: string; note?: string; open?: boolean; body: string }
  /** 원본 보기: the GET-only proxy in a sandboxed frame (same origin) or an outside link in a new tab. */
  /** QUANT 전략 현황판: one line per strategy (단계, 최신 결론, 핵심 숫자, 다음 할 일, 오너가 정할 것). A number older than a day carries `stale`. */
  | { kind: 'board'; title: string; note?: string; open?: boolean; /** 정하실 일 right under the conclusion (and hidden when empty) instead of last. */ decideFirst?: boolean; rows: { name: string; stage: string; tone: 'ok' | 'warn' | 'bad' | 'info'; conclusion: string; numbers: { text: string; stale?: string }[]; next: string; decide: string }[] }
  /** 진행 기록 표: one line per task, newest first; `running` rows form their own group on top; each row unfolds to its details. */
  | { kind: 'log'; title: string; note?: string; open?: boolean; rows: { at: string; title: string; result: string; tone: 'ok' | 'warn' | 'bad' | 'info'; numbers: string[]; running?: boolean; detail: { label: string; value: string }[] }[] }
  /** QUANT 실계좌 LIVE card: its own look (badge, border) so real money never reads as paper. `real` = the engine sends real orders; missing numbers carry `missing` and read 「수집 전」. */
  | { kind: 'live'; title: string; note?: string; open?: boolean; real: boolean; badge: string; /** 「데이터 멈춤」 line, empty when fresh. */ warn: string; conclusion: string; nums: { label: string; value: string; sub: string; missing: boolean }[]; engine: { state: string; tone: 'ok' | 'bad' | 'warn'; reason: string; uptime: string }; /** 코인별 보유액(보유 수량×중간가) · 기준액(기준 수량×중간가) · 차이 · 미체결(매수 n · 매도 n, 방향 정보 없으면 n건). 엔진이 어떤 코인에도 미체결을 안 쓰면 showOrders=false = 칸 숨김. */ inventory: { rows: { coin: string; hold: string; base: string; diff: string; orders: string }[]; total: { hold: string; base: string; diff: string }; showOrders: boolean; tip: string } | null; /** 「현재 전략」 한 줄. basis = 엔진이 안 써서 기본 문구를 쓸 때의 기준 시각 라벨, 엔진 문구면 null. */ strategy: { text: string; basis: string | null }; /** 「손익 맞춤 차이 n원」: 작으면 회색 작은 글씨(quiet), 기준 이상이면 주의색(warn). 값이 없거나 0이면 null. */ residual?: { text: string; tone: 'quiet' | 'warn' } | null; /** 이번 주 5억 하한: 진행률(0.923 = 92.3%) · 마감까지 남은 시간 · 시간당 더 필요한 거래대금(원, 달성·마감 후 null). QUANT 결론 문장을 화면에서 만든다. 없으면 null. */ floor?: { ratio: number; hoursLeft: number; perHour: number | null } | null; /** 「자동 조정」 한 줄 (최근 변경 · 유지/되돌림 · 다음 점검). 엔진이 loop 를 안 쓰면 null = 줄 없음. */ loop?: { change: string; verdict: string | null; next: string | null } | null; /** 「기준 재고 변경 n건」 접힘: 최근 것부터 시각 · 코인 · 전/후. */ baseChanges?: { count: number; rows: { at: string; coin: string; before: string; after: string }[] } | null }
  /** 묶음: 안의 섹션을 한 접이 안에 모은다. sim = 모의(실돈 아님) 묶음 — 회색·점선 테두리와 배지로 실계좌와 구분. lead = 묶음 맨 위 한 줄. */
  | { kind: 'group'; title: string; note?: string; open?: boolean; badge?: string; sim?: boolean; lead?: string; sections: HubSection[] }
  | { kind: 'raw'; title: string; note?: string; open?: boolean; href: string; embed?: boolean };

/** What a mode page says, in the order the template shows it: state line, decision line, KPIs, then drill-down. */
export interface HubPage {
  headline: string;
  decision: string;
  kpis: HubKpi[];
  sections: HubSection[];
}

export interface HubMode {
  id: HubModeId;
  name: string;
  state: HubState;
  lastActivity: string | null;
  /** Display label → value, in the order the card shows them. */
  metrics: Record<string, HubMetricValue>;
  /** 주의: what needs attention, worst first. */
  alerts: HubAlert[];
  links: HubLink[];
  sources: HubSource[];
  /** Replaces the state word when `idle` means something more exact (꺼짐, 미설정). */
  stateLabel?: string;
  /**
   * The owner stopped this mode on purpose (BRIEF22 §7): state is `idle` with stateLabel 멈춤, its stop alerts are `info`,
   * and the 개요 leaves it out of 장애, 새는 곳, the headline and 건강 점수. `signal` says which reading showed it (systemd
   * UnitFileState, a clean exit, …); `since` = the last sign it was running.
   */
  paused?: { since: string | null; signal: string };
  /** One muted line at the bottom of the collapsed 소스 상태 panel. */
  sourceNote?: string;
  /** A small badge next to the activity line (DRY RUN, PAPER). */
  tag?: string;
  /** The mode's page (absent from an older server: the card shows metrics only). */
  page?: HubPage;
  /** NEXUS only: the ported home view's data (the standalone dashboard's /api/v2/home, secrets stripped). */
  nexus?: NexusHome;
  /** Trading Room only: the merged read-only view of the two bots (:8830 트레이딩룸, :8771/:8793 트레이딩-ver2). */
  trading?: TradingMerged;
  /** QUANT only: 오더북 수집 품질 · 디스크 정리 · IOC 실시간 채점 (Quant 파일 읽기 전용, 쉬운 한국어로 바꾼 값). */
  quantCollect?: import('./quant-collect').QuantCollectView;
  /** QUANT only: 연구 점검 카드 (Quant 가 쓴 ~/quant-status/research-cards.json, 읽기 전용). */
  quantResearch?: import('./quant-research').QuantResearchView;
  /** UPDOWN only: the paper-trading view (손익 요약 · 누적 그래프 · 전략 목록), read from the forward feed. */
  updown?: import('./updown-paper').UpdownPaperView;
  /** 게임 스튜디오 only: the gamified studio view (manifests in studio/games/*.json + ~/jobs agents). */
  studio?: GameStudio;
  /** 영상 only: the Shorts 공장 project (~/shorts_status files, read-only), shown as the mode's second tab. */
  shorts?: ShortsFactoryView;
  /** 영상 only: engineering-shorts' own header while Shorts 공장 speaks for the card (state, activity, 주의, metrics). */
  videoOwn?: { state: HubState; lastActivity: string | null; alerts: HubAlert[]; metrics: Record<string, HubMetricValue> };
  /** SNS 성과 only: independently cached public Rising feed. */
  rising?: YappingRising;
  /** SNS 성과 only: KST calendar-day metrics, independently cached for 60 seconds. */
  daily?: YappingDaily;
  /** SNS 성과 only: the bot's one-call /api/hub_summary, parsed per section (absent from an older server). */
  summary?: YappingSummary;
  /** SNS 성과 only: Telegram ops & quality (hub_summary.telegram when present, else derived from /api/tg_status). */
  telegram?: YappingTelegram;
  /** SNS 성과 only: daily self-improvement loop (watchdog.json self_improve; absent until the bot writes it). */
  selfImprove?: YappingSelfImprove;
  /** SNS 성과 only: English X own-content status (hub_summary.x_own; counts 미수집 without it). */
  xOwn?: YappingXOwn;
  /** SNS 성과(SNS 성과) only: the activity summary (posts made, follower and reaction changes) built from the bot's own records. */
  sns?: SnsPerformance;
  /** SNS 성과 only: the data behind the 「X」 and 「Telegram」 tabs (must-know news, watch feed, aggregated channel posts). */
  xtg?: XtgData;
}

/* ───────── SNS 성과: activity summary ───────── */
export type SnsPeriod = 'today' | '7d' | '30d';
export type SnsKind = 'post' | 'breaking' | 'report' | 'reply';
export type SnsChannelId = 'x' | 'tg-lab' | 'tg-school';
/**
 * One number of a card. `value` null says why through `empty`: pending = the channel gives no such figure yet (수집 전),
 * none = nothing was posted in the period (게시 없음), error = the source failed (확인 필요). A real 0 or a real decline is a value.
 * `prev` = the same figure for the equal span right before (null = no comparison possible).
 */
export interface SnsStat { value: number | null; prev: number | null; empty: 'pending' | 'none' | 'error' | null; /** The window starts before the first record, so the figure counts from there. */ partial?: boolean }
export interface SnsChannelPeriod {
  /** Posts per kind in the period; null = the source failed. */
  counts: Record<SnsKind, number | null>;
  total: SnsStat;
  /** Followers (X) / subscribers (Telegram): change over the period. */
  audience: SnsStat;
  views: SnsStat; likes: SnsStat; reposts: SnsStat;
}
export interface SnsChannel { id: SnsChannelId; name: string; handle: string; href: string; audienceLabel: string; /** Current follower / subscriber count, null = not collected. */ audienceNow: number | null; /** Telegram: subscriber count per KST day, last 7 days oldest first, null = no snapshot that day. Absent = no history was collected (nothing is drawn). */ audienceDays?: (number | null)[]; periods: Record<SnsPeriod, SnsChannelPeriod> }
export interface SnsPost { id: string; at: string; channel: SnsChannelId; kind: Exclude<SnsKind, 'reply'>; title: string; href: string; /** likes + reposts + replies; null = the channel does not report reactions. */ reactions: number | null; views: number | null; likes: number | null; reposts: number | null }
export interface SnsTrendPoint { date: string; followers: number | null; views: number | null; posts: number | null }
export interface SnsPerformance {
  /** null = the records could not be read at all. */
  ok: boolean;
  reason: string | null;
  asOf: string;
  channels: SnsChannel[];
  /** Newest first, originals only (replies are counted, not listed). */
  timeline: SnsPost[];
  /** Best reactions of the last 30 days. */
  top: SnsPost[];
  trend: SnsTrendPoint[];
}

/** One hub_summary section: parsed data, or why it is missing (never a made-up zero). */
export type YappingPart<T> = { ok: true; data: T } | { ok: false; reason: string };
export interface YappingTopPost {
  /** Public x.com/cblabx permalink; null when the id is not a plain number. */
  url: string | null;
  text: string;
  impressions: number | null;
  likes: number | null;
  /** When it went out (bot's `at`); null on an older bot. */
  at: string | null;
}
export interface YappingReplies {
  doneToday: number | null; dailyCap: number | null;
  /** Configured day cap (daily_soft_cap). Prefer this over effectiveCap for the " / 35" display. */
  dailySoftCap?: number | null;
  /** Daytime cap after night_reserve is held back; equal to dailyCap at night. */
  effectiveCap?: number | null;
  nightReserve?: number | null;
  /** Whether the bot may reply right now. */
  gateOpen: boolean | null;
  withViews: number | null; avgImpressions: number | null; maxImpressions: number | null;
  top: YappingTopPost[];
}
export interface YappingBreakingPick { topic: string; score: number | null; authors: number | null; official: boolean; verified: boolean; url: string | null }
export interface YappingQtSlot { at: string; state: 'done' | 'dropped' | 'pending' | 'other'; lane: 'breaking' | 'report' | null }
export interface YappingPosts {
  breaking: { enabled: boolean | null; today: number | null; cap: number | null; lastAt: string | null; picks: YappingBreakingPick[]; covered: number | null } | null;
  qt: { enabled: boolean | null; slots: YappingQtSlot[]; done: number; dropped: number; pending: number; postedToday: number | null; due: boolean | null; nextAt: string | null } | null;
  /** Daily posting limits (posts.caps); null when the bot does not send them. */
  caps: YappingPostCaps | null;
  originalsToday: number | null;
  top: YappingTopPost[];
}
export interface YappingPostCaps {
  enabled: boolean | null;
  /** 속보 / all posts incl. 인용 / 리포트 per KST day. */
  breakingPerDay: number | null; totalPerDay: number | null; reportPerDay: number | null;
  minGapMin: number | null;
  /** KST "HH:MM" pair; the end may run past 24:00 (e.g. "25:00" = 01:00 the next day). */
  window: { start: string; end: string } | null;
}
export type YappingActionKey = 'follow' | 'unfollow' | 'like' | 'repost' | 'post';
export interface YappingActions {
  counts: { kind: YappingActionKey; today: number | null; cap: number | null }[];
  inWindow: boolean | null; enabled: boolean | null;
}
export interface YappingSourcing {
  lastBatch: { candidates: number | null; eligible: number | null; newCards: number | null; posts: number | null; breakingPicked: number | null; at: string | null;
    /** Minutes since the batch, and the bot's own freshness/success flags; null on an older bot. */
    ageMin: number | null; stale: boolean | null; ok: boolean | null } | null;
  reportsPending: number | null; reportsTotal: number | null;
}
export interface YappingJob { name: string; at: string | null; ok: boolean | null; summary: string }
export interface YappingHealth {
  lastPostAt: string | null; lastReplyAt: string | null;
  /** Writing engine reachable. */
  llm: boolean | null;
  beacon: { at: string | null; auto: boolean | null } | null;
  jobs: YappingJob[];
}
export interface YappingSummary {
  generatedAt: string | null;
  /** Whole endpoint unavailable (HTTP 404 before the bot reload, network, parse); sections then all carry the same reason. */
  reason: string | null;
  replies: YappingPart<YappingReplies>;
  posts: YappingPart<YappingPosts>;
  actions: YappingPart<YappingActions>;
  sourcing: YappingPart<YappingSourcing>;
  health: YappingPart<YappingHealth>;
}

/** Telegram channel as the page may see it: a private chat is a label only, its numeric id never leaves the server. */
export type YappingTgChannel = { kind: 'public'; handle: string } | { kind: 'private'; label: string };
/** 미적용 · 준비 · 테스트 · 운영반영; unknown = the bot sent something else. */
export type YappingTgFixStatus = 'not_applied' | 'prepared' | 'testing' | 'live' | 'unknown';
export interface YappingTgLaneRow {
  channel: YappingTgChannel; lane: string;
  /** null = not observed (never a made-up zero). */
  attempts: number | null; success: number | null; failure: number | null;
  lastSuccessAt: string | null; lastFailureAt: string | null;
}
export type YappingTgImageKind = 'photo' | 'page_capture' | 'highlight' | 'og' | 'tweet';
export interface YappingTgStyle { highlightCard: boolean | null; replaceHero: boolean | null }
export interface YappingTgPost { at: string; channel: YappingTgChannel; lane: string; ok: boolean | null; telegramUrl: string | null; sourceUrl: string | null; title: string;
  /** How the image was made; null when the bot did not record it (older sends). */
  imageKind: YappingTgImageKind | null }
export interface YappingTgIssue {
  postUrl: string | null; lane: string | null; findings: string[]; certainty: 'confirmed' | 'suspected' | 'unknown'; fix: YappingTgFixStatus;
  /** Message number of the post (795 for t.me/…/795); the key that merges a bot entry sent as a bare post_id. */
  postNumber?: string | null;
  /** summary = the bot's own record; review = the owner's hard-coded review, shown only for a post the bot has not reported. */
  origin?: 'summary' | 'review';
  /** When the post went out and its headline, from the bot's send log when it still holds the post. */
  at?: string | null; title?: string | null;
}
/** A number the page shows, or why it cannot (shown as 미수집 / 확인 불가). */
export type YappingTgValue = { value: number; reason: null } | { value: null; reason: string };
/** null = not reported (never a made-up zero). */
export interface YappingSelfImprove { enabled: boolean | null; lastRun: string | null; followersDelta24h: number | null; activeExperiments: number | null; topInsight: string | null; killSwitch: string | null; file: string | null }
export interface YappingTelegram {
  /** Where the figures came from: the bot's own hub_summary.telegram, derived from /api/tg_status, or nothing. */
  origin: 'summary' | 'derived' | 'none';
  /** Whole section unavailable; everything else then reads 확인 불가. */
  reason: string | null;
  asOf: string | null;
  /** KST calendar day the today block counts (YYYY-MM-DD). */
  day: string;
  enabled: boolean | null;
  policy: string | null;
  policyStatus: YappingTgFixStatus | null;
  today: {
    rows: YappingTgLaneRow[];
    attempts: number | null; success: number | null; failure: number | null;
    /** false = the recent log may not hold every send of the day (counts are a floor). null = unknown. */
    complete: boolean | null;
  };
  pending: YappingTgValue & { source: string | null };
  sourcing: { candidates: YappingTgValue; rejected: YappingTgValue; passRate: YappingTgValue };
  /** 부분 관측: only rejections the bot happened to record; never a total. */
  rejections: { items: { reason: string; count: number }[]; reason: string | null };
  recent: YappingTgPost[];
  /** mixed = the bot's list plus owner-review entries for posts it has not reported. */
  issues: { items: YappingTgIssue[]; origin: 'summary' | 'review' | 'mixed' | 'none'; reviewedOn: string | null };
  coverage: string | null;
  /** Current tg_style flags; null when the bot has not reported them. */
  style: YappingTgStyle | null;
}

/** 꺼짐 · 준비 · 테스트 · 운영; null where it is used = the bot has not said (미수집). */
export type YappingXStage = 'off' | 'prepared' | 'testing' | 'live' | 'unknown';
/** One planned English original: planned (no draft yet) → prepared (draft ready) → posted; skipped = the bot let the slot go. */
export interface YappingXSlot { at: string; state: 'planned' | 'prepared' | 'posted' | 'skipped' | 'failed'; headline: string | null; url: string | null }
export interface YappingXOwnPost { url: string | null; at: string | null; text: string; impressions: number | null; likes: number | null }
/** SNS 성과 only: @cblabx's own English X posts (not replies or quotes). Every unknown is null + reason, never 0. */
export interface YappingXOwn {
  /** summary = hub_summary.x_own; derived = no x_own (counts 미수집, schedule from the last scheduler plan); none = no summary at all. */
  origin: 'summary' | 'derived' | 'none';
  reason: string | null;
  asOf: string | null;
  /** The lane's rollout stage as the bot states it; null = not sent (미수집). Never inferred from post counts. */
  stage: YappingXStage | null;
  stageNote: string | null;
  today: { posted: YappingTgValue; cap: YappingTgValue; prepared: YappingTgValue; failed: YappingTgValue };
  /** Service day of the plan (03:00 KST reset) and its slots; slots null = no plan received. */
  plan: { day: string | null; slots: YappingXSlot[] } | null;
  metrics: { impressions: YappingTgValue; likes: YappingTgValue; replies: YappingTgValue; reposts: YappingTgValue };
  recent: YappingXOwnPost[] | null;
  /** Experiments around the lane (e.g. English quotes), each with its own stage. null = none reported. */
  tests: { name: string; stage: YappingXStage; note: string | null }[] | null;
}

export interface YappingDailyRow {
  date: string;
  followers: number | null;
  following: number | null;
  /** Views and count of original posts published on this KST date; excludes replies/reposts. */
  views: number;
  posts: number;
}
export interface YappingDaily {
  rows: YappingDailyRow[];
  reason: string | null;
}

export interface YappingRisingItem {
  rank: number; url: string; author: string; text: string;
  velocityVph: number; ageH: number; topic: string;
}
export interface YappingRising {
  generatedAt: string | null; windowH: number | null;
  items: YappingRisingItem[];
  /** Sanitized failure or empty-feed reason; never the upstream response body. */
  reason: string | null;
}

/* ───────── 게임 스튜디오 (studio/games/*.json manifests + ~/jobs agents; read-only) ───────── */

export const STUDIO_STAGE_IDS = ['concept', 'assets', 'build', 'test', 'preview', 'approval', 'release'] as const;
export type StudioStageId = (typeof STUDIO_STAGE_IDS)[number];
export type StudioStageState = 'done' | 'active' | 'blocked' | 'todo';
export interface StudioStage { id: StudioStageId; label: string; state: StudioStageState; /** Evidence items found / listed. */ found: number; total: number; at: string | null; note?: string }
export type StudioArtifactKind = 'image' | 'video' | 'html';
export interface StudioArtifact { src: string; kind: StudioArtifactKind; group: 'screenshots' | 'concept' | 'builds' | 'video' | 'cover'; name: string; at: string | null; game: string; gameTitle: string; /** The ~/jobs/<job> that produced it, when its path is inside a job dir. */ job: string | null }
/** blocked: a recent BLOCKED nobody took over · needs-owner: the REPORT asks the owner · superseded: a newer job took over · stopped: an old BLOCKED nobody took over. */
export type StudioAgentState = 'working' | 'needs-owner' | 'blocked' | 'stopped' | 'superseded' | 'done' | 'idle';
export interface StudioAgent {
  job: string; title: string | null; account: 'a' | 'b' | 'c' | 'codex' | 'unknown'; model: string | null; state: StudioAgentState; alive: boolean;
  /** The last human-readable run.log line (scrubbed, ≤140 chars). */
  line: string | null; lineAt: string | null; reportAt: string | null; /** REPORT.md's STATUS reason when blocked. */ reason: string | null; /** The job that took over, when superseded. */ successor: string | null; game: string | null; gameTitle: string | null;
}
export interface StudioGame {
  id: string; title: string; titleKo: string | null; genre: string | null; engine: string | null; status: 'live' | 'candidate' | 'building' | 'concept' | 'paused' | 'unknown';
  reference: string | null; referenceTitle: string | null; version: string | null; cover: StudioArtifact | null; stages: StudioStage[];
  nextAction: { text: string; owner: boolean } | null; approvals: { what: string; state: 'pending' | 'approved' | 'rejected'; at: string | null }[];
  play: HubLink | null; previews: HubLink[]; repos: { label: string; branch: string | null; remote: string | null; readonly: boolean }[];
  tests: { label: string; at: string | null; found: boolean }[]; jobs: string[]; artifacts: StudioArtifact[]; lastAt: string | null;
  facts: { verifiedAt: string | null; deployUrl: string | null; tests: string | null } | null;
  /** The rule-made next step with its [실행] / [출시 승인 요청] brief (gameNext.ts); absent on an older server. */
  next?: StudioNext | null;
}
/** run: an agent can start it now · approval: filed to 정하실 일 (출시·머지 승인) · working: an agent is on it. */
export interface StudioNext { kind: 'run' | 'approval' | 'working'; step: string; why: string; done: string; title: string; brief: string; release: boolean }
export interface StudioEvent { at: string; game: string | null; job: string | null; kind: 'stage' | 'loot' | 'agent' | 'report' | 'approval'; text: string; level?: 'ok' | 'warn' | 'bad' | 'info' }
export interface GameStudio {
  games: StudioGame[]; agents: StudioAgent[]; others: { count: number; working: number; names: string[] }; loot: StudioArtifact[]; feed: StudioEvent[];
  summary: { working: number; owner: number; released: number; blocked: number; games: number };
  pipeline: { doc: string | null; template: boolean; manifests: number };
  generatedAt: string; error?: string;
}

/* ───────── NEXUS home (ported from the standalone dashboard, read-only) ───────── */

export interface NexusAction { id: string; kind: string; source: string; verdict: string; tone: string; title: string; action: string; href: string | null; nums: string[]; detail: string; fold: string | null }
export interface NexusOp { tone: string; cat: string; title: string; detail: string; ts: string | null; href: string | null }
export interface NexusListing { ex: string; sym: string; kind: string; network: string; notice_ts: string | null; open_ts: string | null; hedge_perp: string | null; m10: number | null; m30: number | null }
export interface NexusWalletRow { t: string | null; kind: string; who: string; sym: string; usd: number | null; venue: string; kr: boolean | null }
/** `sig` is the dashboard's row key (renamed: a field named `key` would be dropped by stripSecrets). */
export interface NexusScoreRow { sig: string; name: string; hit: number | null; scored: number | null; hit_pct: number | null; med_usd_1k: number | null; verdict: string; policy: string }
/** One row in the NEXUS activity feed (24h, newest first). */
export interface NexusFeedItem {
  ts: string | null;
  /** listing | ddari | team | gap | crime | pulse | ops | alert */
  cat: string;
  tone: string;
  venue: string;
  coin: string;
  title: string;
  summary: string;
  href: string | null;
  /** team/insider: true=confirmed, false=unconfirmed, null=n/a */
  confirmed?: boolean | null;
}
export interface NexusSummary {
  listings: number | null;
  /** 오늘 상장따리 DRY 손익(실현 기준; 미실현은 label). kr_gap 채점 net1k 합 아님. */
  ddari_pnl_usd: number | null;
  ddari_realized_usd: number | null;
  ddari_unrealized_usd: number | null;
  /** 예: 실현 $-9.3 · 미실현 진행 3건 */
  ddari_label: string | null;
  /** 원장(listing_hedged net_usd) 합 그대로 — 위 실현은 안 판 잔량을 시가로 보정한 값. 보정이 없으면 생략. */
  ddari_ledger_usd?: number | null;
  /** 보정 사유 한 줄(예: 'bithumb HYPE 안 판 66.4개를 원장이 0원으로 침'). */
  ddari_note?: string | null;
  alerts_important: number | null;
  system_issues: number | null;
}
export interface NexusBin { t: string; max: number | null; sym: string | null; buy: string | null; sell: string | null }
export interface NexusHome {
  ts: string | null;
  late: boolean;
  /** Which parts of the home were still loading upstream (inbox, market, listing, band, kol). */
  late_what?: string[];
  head: { armed_n: number | null; kill: boolean | null; gap_age_s: number | null; failed_nexus: number | null; failed_all: number | null };
  actions: NexusAction[];
  near: NexusAction[];
  funnel: { total: number | null; route: number | null; ident: number | null; depth: number | null; net: number | null; pass: number | null };
  best_24h: string | null;
  ops: NexusOp[];
  kr: { ok: boolean | null; age_s: number | null; fresh: boolean | null; min_net: number | null; best_net: number | null; best_sym: string | null };
  listing: { ok: boolean | null; age_s: number | null; n_seen: number | null; upcoming: number | null; pending: number | null; recent: NexusListing[] };
  market: { btc: { v: number | null; px: number | null }; alt: { v: number | null; n: number | null }; kimp: { v: number | null; n: number | null }; pulse_age_s: number | null; blocked: boolean | null; /** Blocked-route counts per domestic exchange (the live `blocked` is this object, not a flag). */ blocked_n?: { upbit: number | null; bithumb: number | null } };
  peg: { bank: number | null; upbit_usdt: number | null; age_s: number | null; tprem: number | null };
  halts: string[];
  /** The dashboard's `wallet` block (renamed: a field named `wallet` would be dropped by stripSecrets). */
  flows: { ok: boolean | null; kol_ok: boolean | null; kol_age_s: number | null; persons24: number | null; usd24: number | null; feed: NexusWalletRow[]; coins: { sym: string; persons: number | null; usd: number | null }[]; deposits_hidden_n: number | null; deposits_min_usd: number | null };
  score: { ok: boolean | null; age_s: number | null; rows: NexusScoreRow[] };
  today: { real: { t: string | null; sym: string; route: string; net1k: number | null; why: string }[]; armed_n: number | null; day_start: string | null };
  band: { t0: string | null; t1: string | null; now: string | null; bin_s: number | null; bins: NexusBin[]; bins_age_s: number | null };
  /** Tabs of the standalone dashboard (지금/상장/갭/지갑/더보기) → outside links. */
  tabs: { label: string; href: string }[];
  summary: NexusSummary;
  activity: NexusFeedItem[];
  /** Extra first-screen cards (crime / smallcap / verified gaps / lab / strategies). Optional so older fixtures still type-check. */
  panel?: NexusPanel;
  /** 오늘 볼 것 3개 (돈 될 기회 · 위험 알림 · 라이브 준비) — the home's first block. Optional for older fixtures. */
  look?: NexusLook;
  /** 7일 차트: 검증된 신호 채점 · 따리 모의 손익(정정 반영). Optional: older servers / fixtures. */
  week?: NexusWeek | null;
}

/** One KST day of the home's 7-day chart. sigUsd: verified signals, $1K per card (paper). ddariUsd: listing paper P&L settled that day (corrected). */
export interface NexusWeekDay { d: string; hit: number; miss: number; wait: number; sigUsd: number | null; ddariUsd: number | null; ddariN: number; ddariFixed: number }
export interface NexusWeek {
  days: NexusWeekDay[];
  /** Names of the '검증됨' families counted (gap_verify_grades.json). */
  families: string[];
  sig7: number | null;
  ddari7: number | null;
  /** The latest day with settled listing plays: corrected total, ledger total, how many were corrected (mark-to-market). */
  ddari: { day: string; usd: number; n: number; ledgerUsd: number; fixed: number; rule: string | null } | null;
  asof: string;
}

/** One 위험 알림: what, why (원인 보기), where the evidence is. `id` names the card for 수리 맡기기 (never 'key': stripSecrets). */
export interface NexusRisk { id: string; level: 'bad' | 'warn'; text: string; cause: string; source: string; at: string | null }
export interface NexusLook {
  /** 돈 될 기회: verified signals (past performance) and what passes right now. */
  opp: { text: string; sub: string; level: 'go' | 'warn' | 'info' };
  risks: NexusRisk[];
  /** 라이브 준비 checklist (~/wiki/goals/nexus-live-ready.md); null = no file. */
  live: { done: number; total: number; owner: number; next: { group: string; text: string; note: string | null } | null; file: string; asof: string | null } | null;
}

export interface NexusPanelCoin {
  sym: string;
  px: number | null;
  ret1h: number | null;
  ret24h: number | null;
  stage: string;
  target1: number | null;
  target2: number | null;
  invalid: number | null;
  why: string;
  /** Last Telegram-channel mention the signal board recorded (KST → ISO) and its post URL (https://t.me/… only). */
  channelAt?: string | null;
  channelUrl?: string | null;
  channelN?: number | null;
}
export interface NexusPanelSignal {
  sym: string; label: string; ret1h: number | null; ret24h: number | null; why: string;
  /** When our own rule first switched on for the coin (ISO); the rule kinds in words (거래량 증가 · 미결제약정 급증). */
  firstOnAt?: string | null;
  kinds?: string[];
}
export interface NexusPanelSmall {
  sym: string; stage: string; card: string; ret1h: number | null; ret24h: number | null;
  px?: number | null; score?: number | null; band?: string;
  /** The watch's last signal time (ISO). */
  lastSignalAt?: string | null;
}
/** One coin of the hand-written 역분해 기록장 (reverse_book.json): the latest found phase and the drive direction. */
export interface NexusPanelBookCoin { sym: string; stage: string; direction: string }
/** When each read-only source was written (ISO; null = unknown / file missing). */
export interface NexusPanelAsof { signalFirst: string | null; board: string | null; small: string | null; book: string | null }
export interface NexusPanelOpp { name: string; hit_pct: number | null; med_usd_1k: number | null; n: number | null; verdict: string }
export interface NexusPanelLab { sym: string; side: string; venue: string; entry: string; stop: string; tp: string; until: string; note: string }
export interface NexusPanelStrat { id: string; name: string; running: boolean; lastAgo: string; staleLook: boolean; signals: number; execs: number }
export interface NexusPanel {
  engineMode: string;
  engineNote: string;
  scanNote: string;
  crimeDriving: NexusPanelCoin[];
  crimeWaiting: NexusPanelCoin[];
  signalFirst: NexusPanelSignal[];
  small: NexusPanelSmall[];
  /** 역분해 기록장 coins (stale, hand-written) — a source line on the coin view, never a live signal. */
  book?: NexusPanelBookCoin[];
  asof?: NexusPanelAsof;
  opps: NexusPanelOpp[];
  oppsAsof: string | null;
  lab: NexusPanelLab[];
  labN: number;
  strategies: NexusPanelStrat[];
}


/* ───────── Trading Room (merged, read-only) ─────────
   Field names here never match SECRET_FIELD_RE (key/token/wallet/seed…): stripSecrets would drop them. */

export type TradingRowStatus = 'ok' | 'warn' | 'bad' | 'info';
export interface TradingRow { label: string; value: string; status?: TradingRowStatus }
/** One Trading Room workstream. The three are shown side by side and never merged: `pnl` is per workstream (null = the bot reports none). */
export interface TradingWorkstream { id: 'taker' | 'maker' | 'adaptive'; label: string; badge: string; state: HubState; rows: TradingRow[]; pnl: string | null; pnlNote: string; note: string; /** 멈춤 · N일 전 값: the bot stopped feeding this stream; shown only in the 전체 보기 fold and not counted as 정상. */ stale?: { ageD: number | null } }
export interface TradingRoomView {
  /** `live` = :8830 answered; `snapshot` = the file stood in; `none` = neither. */
  via: 'live' | 'snapshot' | 'none';
  error: string | null;
  state: string | null; stage: string | null;
  /** When the shown data was generated (status generated_at, or the snapshot's snapshot_generated_at). */
  generatedAt: string | null;
  /** Age of the shown data in hours (null when unknown); `stale` = a snapshot older than 24 h. */
  ageH: number | null; stale: boolean;
  /** :8830's own snapshot age (the bot's metric), shown even when live. */
  botSnapshotAgeH: number | null;
  workstreams: TradingWorkstream[];
  alerts: HubAlert[];
  kpis: HubKpi[];
}
export interface Ver2Book { id: string; label: string; strategy: string; tf: string; symbols: string[]; cashStart: number | null; equity: number | null; realized: number | null; unrealized: number | null; nTrades: number | null; wins: number | null; netPnl: number | null; avgR: number | null; maxDdPct: number | null; openN: number; lastBarKst: string | null; signalsSeen: number | null; spark: (number | null)[]; /** 은퇴 북: the engine's own retired/paused flag (or the hub's fallback list) — kept out of the headline totals. */ retired?: boolean }
export interface Ver2Position { book: string; sym: string; side: string; entry: number | null; stop: number | null; tp: number | null; qty: number | null; entryKst: string | null; mark: number | null; upnl: number | null; upnlPct: number | null }
export interface Ver2Trade { book: string; sym: string; side: string; entryKst: string | null; exitKst: string | null; entry: number | null; exit: number | null; reason: string; pnl: number | null; r: number | null }
/** One real close from the paper ledger (core · zoo3 lists merged), for the 모의 거래 라이브 feed. Never generated. */
export interface Ver2Fill { exitKst: string; exitTs: number; book: string; sym: string; side: 'long' | 'short'; reason: 'stop' | 'tp' | 'partial' | 'partial-stop' | 'other'; pnl: number; src: 'paper' | 'zoo3' }
export interface Ver2Event { kst: string | null; kind: string; msg: string }
export interface Ver2Paper {
  ok: boolean; error: string | null;
  live: boolean | null; mode: string | null; exchangeData: string | null; startedKst: string | null; firstStartKst: string | null; nowKst: string | null; uptimeS: number | null; loops: number | null; errors: number | null; lastError: string | null; /** When the engine last failed (KST), if it reports it; absent from an older engine. */ lastErrorKst?: string | null; lastPollKst: string | null; pollS: number | null; feePct: number | null; notionalFrac: number | null;
  books: Ver2Book[]; open: Ver2Position[]; trades: Ver2Trade[]; events: Ver2Event[];
  /** Newest closes over all three trade lists (newest first, capped); `fillTotal` = every close read, null when a list did not answer. Absent on an older server. */
  fills?: Ver2Fill[]; fillTotal?: number | null;
  /** 엔진 멈춤: set when the engine's own last poll is over 5 min old or its health says stale (null = alive). Absent on an older server. */
  stall?: EngineStall | null;
  /** Equity per book on one time axis (downsampled, oldest first). */
  equity: { x: string[]; series: HubChartSeries[] } | null;
  rules: string | null; disclaimer: string | null;
}
export interface Ver2LedgerStat { book: string; signals: number | null; signalsCert: number | null; exits: number | null; exitsCert: number | null; rCertSum: number | null; latencyMedianS: number | null; progress: string | null }
export interface Ver2LedgerRecord { seq: number | null; tsKst: string | null; kind: string; strategy: string; sym: string; side: string; reason: string; pnlPaper: number | null; rPaper: number | null; rCert: number | null; certifiable: boolean | null }
export interface Ver2Ledger {
  ok: boolean; error: string | null;
  records: number | null; engineReady: boolean | null; lastPollKst: string | null; errors: number | null; lastError: string | null;
  stats: Ver2LedgerStat[]; maxLatencyS: number | null;
  verify: { ok: boolean | null; msg: string; n: number | null; warnings: string[] } | null;
  recent: Ver2LedgerRecord[];
  /** 원장 멈춤, same rule as the paper engine. */
  stall?: EngineStall | null;
}
/** One bot's line on the Trading scoreboard; null = the bot does not report it (shown as 데이터 없음, never guessed). */
export interface TradingBotRow { id: string; name: string; pnl: string | null; pnlTone: 'pos' | 'neg' | null; win: string | null; open: string | null; updated: string | null; note: string | null }
export interface TradingMerged { room: TradingRoomView; ver2: { paper: Ver2Paper; ledger: Ver2Ledger }; scoreboard?: TradingBotRow[]; /** 연구 → 트레이딩: hypothesis gates and entry-zone candidates (labDesk.ts). Absent on an older server. */ lab?: LabDesk }

/* ───────── Lab desk on the Trading room: hypothesis gates + entry zones (read-only files) ───────── */

export type LabGateStepState = 'done' | 'active' | 'todo' | 'blocked';
export interface LabGateStep { id: 'prereg' | 'backtest' | 'pass' | 'shadow' | 'book'; label: string; state: LabGateStepState; hint: string }
/** One backtest's verdict, read from metrics.json. PASS = ALL window n ≥ 30 and mean-R 95% CI lower bound > 0. */
export interface LabBacktest { at: string | null; variants: number; pass: number; base: { variant: string; n: number | null; meanR: number | null; ci: [number, number] | null; winRate: number | null } | null; /** A proxy run (H3 liq-tape): shown, never counted toward PASS. */ proxy: boolean }
export interface LabGateFamily {
  /** = the hypothesis folder name. */
  id: string; short: string; title: string; side: 'long' | 'short' | 'neutral';
  prereg: 'registered' | 'stub' | 'missing';
  backtest: LabBacktest | null; proxy: LabBacktest | null;
  shadow: { ok: boolean; at: string | null; open: number | null; entries: number | null } | null;
  /** The paper book joined 1:1 as `hyp_<folder>`; null = none yet. */
  book: string | null;
  steps: LabGateStep[];
}
export interface LabGate { ok: boolean; families: LabGateFamily[]; pass: number; variants: number; at: string | null }
export interface EntryZone {
  id: string; symbol: string; side: 'long' | 'short'; entryLo: number; entryHi: number; stop: number | null; tp1: number | null; tp2: number | null;
  invalid: string | null; validUntil: string; rationale: string; source: string; sourceLabel: string; family: string | null; at: string | null;
  /** The evidence record this zone claims (`evidence_id` / `strategy_id` / `config_hash` on the row); null = the row makes no claim. Only a reference — never proof. */
  evidenceId: string | null; strategyId: string | null; configHash: string | null;
}
/** Why a raw zone is not a recommendation (strategyEvidence.ts, docs/STRATEGY_EVIDENCE.md). `evidence-*` = the registry itself; the rest = this zone/record. */
export type ZoneDenyReason =
  | 'evidence-unavailable' | 'evidence-read-error' | 'evidence-unparseable'
  | 'no-evidence-ref' | 'evidence-not-found' | 'evidence-conflict' | 'zone-ref-incomplete'
  | 'missing-strategy-id' | 'missing-version' | 'missing-config-hash' | 'missing-universe' | 'missing-cost-model' | 'missing-eval-window' | 'eval-not-independent'
  | 'missing-sample-size' | 'missing-result-date' | 'expired' | 'accounting-invalid' | 'missing-provenance'
  | 'missing-train-window' | 'eval-overlaps-train' | 'decision-not-accepted' | 'policy-or-results-missing' | 'policy-failed';
/** One acceptance criterion the research record declared, with the value measured on the OOS window. MSG invents no threshold. */
export interface ZoneCriterion { metric: string; op: '>=' | '>' | '<=' | '<'; threshold: number; value: number }
/** The validated evidence a recommendation rests on, as read from the registry record (never from the zone row). */
export interface ZoneEvidence {
  strategyId: string; version: string; configHash: string; sampleSize: number; evalWindow: { from: string; to: string }; trainWindow: { from: string; to: string };
  resultAt: string; validUntil: string; source: string; provenance: string;
  /** The record's own accepted decision and the policy it satisfied (every criterion evaluated here against `results.metrics`). */
  decision: { decidedBy: string; decidedAt: string; policyId: string }; policy: { id: string; version: string; criteria: ZoneCriterion[] };
}
export interface ZoneRecommendation { zone: EntryZone; evidence: ZoneEvidence }
export interface EntryZones {
  via: 'state' | 'mirror' | 'none';
  /** Zones backed by a validated evidence record. The only list the page recommends from; empty is the normal state. */
  recommended: ZoneRecommendation[];
  /** Every unexpired feed row (newest per id, capped at MAX_ZONES): 원시 탐지 · 미검증. Never counted as a recommendation. */
  raw: EntryZone[];
  /** Denials by reason over every raw zone (before the cap). */
  denied: Partial<Record<ZoneDenyReason, number>>;
  /** The registry `<configDir>/strategy-evidence.json`: absent / error / ok with its record count. */
  evidence: { status: 'absent' | 'error' | 'ok'; records: number };
  /** Raw zones unexpired now, before the MAX_ZONES cap on `raw`. */ valid: number; /** Earliest valid_until over every unexpired raw zone (not only the capped list). */ soonest: string | null;
  /** Rows read before filtering. */ read: number; expired: number; dupes: number; /** Rows dropped because they were not mode=paper or were malformed. */ dropped: number; at: string | null;
}
/** One research source in the 연구 상태 panel: its own verdict line, when it was written, and whether it is past `staleAfterH` (server/hub/researchFresh.ts). */
export interface ResearchFreshRow { id: string; label: string; verdict: string | null; /** ISO; null = file missing. */ at: string | null; ageH: number | null; staleAfterH: number; stale: boolean; /** A one-off job's report (no timer): never stale, shown as 1회 실행 결과 · <날짜>. */ oneShot?: boolean }
export interface LabDesk { gate: LabGate; zones: EntryZones; /** 연구 상태 freshness rows; absent on an older server. */ fresh?: ResearchFreshRow[] }

export interface HubStatus {
  modes: HubMode[];
  host: string;
  generated_at: string;
  /** 개요 게이미피케이션 (`<configDir>/hub-history.json`); absent from an older server: the streak, 해결, 업적 and 한도 hide. */
  game?: HubGame;
}

/* ───────── 개요 게이미피케이션 (src/server/hub/history.ts; scores in src/shared/hub-game.ts) ───────── */

/** One recorded KST day. `down`: a mode was 장애 in any pass that day; `minScore`: the day's lowest 건강 점수. */
export interface HubGameDay { day: string; down: boolean; minScore: number; /** Most warn/bad 주의 seen at once that day. */ maxAttention: number }
/** A warn/bad 주의 that was in the previous pass and is gone from this one (the mode still answering). */
export interface HubResolved { mode: HubModeId; modeName: string; text: string; level: 'warn' | 'bad'; since: string; resolvedAt: string; tookMs: number }
export type HubAchievementId = 'streak7' | 'streak30' | 'quietDay' | 'resolved3' | 'limits80' | 'fast10' | 'quantWeek' | 'udWinWeek' | 'printer7' | 'longform7' | 'blogCadence' | 'done95';
export type HubStreakCell = 'ok' | 'down' | 'none' | 'frozen';
export interface HubAchievement { id: HubAchievementId; label: string; /** How it is earned, one line. */ rule?: string; /** 'p2': listed but no data feed yet, never awarded. */ locked?: 'p2'; earned: boolean; /** 0…1. */ progress: number; /** "5 / 7일", "Claude C 88%". */ detail: string }
/** One seat's weekly quota (the usage snapshot the header already has); used % or null when not reported. */
export interface HubOpsHealth { recordedDays: number; health: number | null; done: number | null; decide: number | null; score: number | null; stage: number | null; note: string | null }
/** One 개인 기록: `best` is the number to beat; `at` the KST day. */
export interface HubRecord { value: number; at: string; /** The record before this one, when `at` is today. */ prev?: { value: number; at: string } | null }
export interface HubRecords {
  /** QUANT 하루 합계 손익 best / worst; only counted from 체결 10건 (otherwise null). */
  quantBest: HubRecord | null; quantWorst: HubRecord | null;
  /** Why none: 'sample' = under 10 fills. */
  quantNote: string | null;
}
export interface HubGameLimit { id: string; label: string; weekly: number | null; resetsAt: string | null }
export interface HubGame {
  /** Consecutive KST days up to today with no 장애 (today counts while it has none); gaps in the record break it. */
  streak: number;
  best: number;
  /** The last 7 KST days, oldest first: 'ok' no 장애 · 'down' 장애 · 'none' not recorded. */
  last7: { day: string; state: HubStreakCell }[];
  /** The last 14 KST days (무장애 띠), oldest first; 'frozen' = 얼림. Absent on an older server. */
  last14?: { day: string; state: HubStreakCell }[];
  /** The one frozen day (얼림), null when none used; one per 30 days. */
  freezeUsedAt?: string | null;
  /** Finished runs per KST day (the 12-week 히트맵); days before recording began are absent. */
  doneByDay?: Record<string, number>;
  /** Runs that ended (done + blocked + partial + other) per KST day: the 작업 완료 ring is doneByDay ÷ this. */
  endedByDay?: Record<string, number>;
  /** Today's record row (lowest 건강 점수, 장애, most 주의 at once); null before the first pass of the day is recorded. */
  today?: { minScore: number; down: boolean; maxAttention: number } | null;
  /** 업적 ids already shown as a toast (saved in hub-game.json, so another device does not repeat it). */
  badgeSeen?: string[];
  /** Earned 업적 → KST day first earned. */
  badgeEarnedAt?: Record<string, string>;
  /** 운영 건강 (공식은 hub-game.ts opsHealthOf). */
  ops?: HubOpsHealth;
  /** The previous 단계 when it changed, for "3단계 → 2단계". */
  stageChange?: { from: number; to: number; at: string } | null;
  /** 개인 기록 (hub-records.json). */
  records?: HubRecords;
  /** First recorded KST day. */
  since: string;
  /** Newest first, at most 20. */
  resolved: HubResolved[];
  /** Resolved today (KST). */
  resolvedToday: number;
  achievements: HubAchievement[];
  limits: HubGameLimit[];
  /** BRIEF21: the warn/bad 주의 open in the last pass with when each was first seen (oldest first). Optional for older servers. */
  open?: HubOpenAlert[];
  /** BRIEF21: 주의 that came and went within minutes, counted instead of listed as 해결 (newest first). */
  flaps?: HubFlap[];
}
/** A 주의 still open and since when (the history file's first sighting). */
export interface HubOpenAlert { mode: HubModeId; modeName: string; text: string; level: 'warn' | 'bad'; since: string }
/** A 주의 that keeps clearing on its own within FLAP_MS: how often (in the kept window) and when last. */
export interface HubFlap { mode: HubModeId; modeName: string; text: string; count: number; lastAt: string }

/* ───────── Shorts 공장 (영상 mode, second project tab; src/server/hub/shorts.ts) ───────── */

/** How a source file stands. `placeholder`: the bootstrap file, nothing has written real data yet. Never shown as healthy. */
export type SfFileState = 'fresh' | 'stale' | 'placeholder' | 'missing' | 'malformed';
export interface SfFile { name: string; state: SfFileState; /** generated_at as written in the file. */ at: string | null; /** Why malformed / what is missing (home paths scrubbed). */ note: string | null }
export type SfPlatformId = 'youtube' | 'tiktok' | 'instagram' | 'x' | 'other';
export const SF_PLATFORMS: readonly SfPlatformId[] = ['youtube', 'tiktok', 'instagram', 'x', 'other'];
export type SfPlatformStatus = 'live' | 'none' | 'unknown';
export interface SfVideo { id: string; title: string | null; views: number | null; uploadedAt: string | null }
export interface SfChannel {
  id: string;
  name: string;
  /** Daily upload slot, `HH:MM` KST, from channels.json (plan, not a schedule). */
  publishKst: string | null;
  platforms: Record<SfPlatformId, SfPlatformStatus>;
  /** Public counts: null when YouTube does not expose them (shown 미공개, never 0). */
  subscribers: number | null;
  totalViews: number | null;
  videoCount: number | null;
  /** Newest first, bounded. */
  videos: SfVideo[];
  /** The newest video's views (null when unknown). */
  latestViews: number | null;
  /** From history.jsonl: the newest video's views over time when ≥2 points, else per-run sum of the latest videos. */
  spark: { label: string; values: number[] } | null;
  collection: { lastAttemptAt: string | null; lastSuccessAt: string | null; error: string | null; /** Last success older than the channels.json stale limit, or never. */ stale: boolean };
  /** `ko` / `en` from channels.json (null when the file does not say). */
  lang?: string | null;
  /** The Google login this channel lives under (owner's map; never a password or token). null = not mapped. */
  accountEmail?: string | null;
  /** Sum of the latest observed views per collected video (history.jsonl, then channels.json); null = nothing observed. */
  collectedViews?: number | null;
  collectedVideos?: number;
  /** Views gained over the last 7 days across collected videos; null when the history has no earlier point. */
  views7d?: number | null;
  /** The collected video with the most views. */
  bestVideo?: SfBestVideo | null;
  /** Uploads scheduled for tomorrow (KST); null when status.json cannot say. */
  tomorrowScheduled?: number | null;
  /** ok, or warn with one Korean reason (collection failed, nothing tomorrow, sign-in needed). */
  status?: { level: 'ok' | 'warn'; reason: string | null };
}
export interface SfBestVideo { id: string; title: string | null; views: number; url: string; thumbnailUrl: string }
/** The 90-day 10,000,000-view goal. Every number is from observed data; null = not observable yet (never 0). */
export interface SfGoal {
  target: number;
  windowDays: number;
  /** Honest label for `collectedViews` (수집된 쇼츠 조회). */
  label: string;
  collectedViews: number | null;
  collectedVideos: number;
  /** Channels with ≥1 observed video / all channels. */
  channelsObserved: number;
  channelsTotal: number;
  /** channels.json total_views sum when YouTube shows it (it usually does not). */
  channelTotalViews: number | null;
  subscribers: number | null;
  subscribersPublic: number;
  /** First collector observation (KST date in the UI) and the days since; null without history. */
  startAt: string | null;
  daysElapsed: number | null;
  daysLeft: number | null;
  pct: number | null;
  remaining: number | null;
  /** collected ÷ elapsed days × 90 while the window is shorter than 90 days. */
  projected: number | null;
  today: SfGoalDelta;
  week: SfGoalDelta;
  note: string | null;
}
/** Views (and subscribers) gained since a KST cutoff; `since` is the cutoff actually used (first observation when the history is shorter). */
export interface SfGoalDelta { views: number | null; subscribers: number | null; since: string | null; partial: boolean }
/** One card on the 영상 › Shorts 공장 video wall: our own upload, from status.json `published` / `scheduled`. */
export interface SfWallVideo {
  /** null when the upload row carries no YouTube id (no link, no thumbnail). */
  videoId: string | null;
  channelId: string;
  channel: string;
  title: string | null;
  /** scheduled = goes public later; a scheduled row whose time has passed counts as published. */
  kind: 'published' | 'scheduled';
  /** publish_at: when it went (or goes) public. */
  at: string;
  /** Latest observed views (history.jsonl, then channels.json); null = not collected yet, never 0. */
  views: number | null;
  url: string | null;
  /** The video's own YouTube thumbnail (i.ytimg.com); null without a video id. */
  thumbnailUrl: string | null;
}
export interface SfWall {
  /** Newest first, bounded. */
  recent: SfWallVideo[];
  /** Soonest first. */
  scheduled: SfWallVideo[];
  /** Every published upload status.json knows of (recent is the newest slice). */
  publishedTotal: number;
  /** When the views were last collected (channels.json generated_at). */
  viewsAt: string | null;
}
export interface SfBreakout { videoId: string; channel: string; channelId: string | null; title: string | null; views: number; /** views ÷ the channel's median collected views; null when the median is unknown or 0. */ ratio: number | null; url: string; thumbnailUrl: string | null }
export interface SfBreakouts {
  /** Our top videos (status.json hits_top, ratio from history). */
  ours: SfBreakout[];
  /** The loop's own breakout count for our mature videos (null when the loop did not report). */
  ourBreakoutCount: number | null;
  competitors: SfBreakout[];
  note: string | null;
}
export interface SfLoopRule { id: string; action: 'boost' | 'demote' | 'other'; weightDelta: number | null; rationale: string | null }
export interface SfViralLoop {
  updatedAt: string | null;
  status: string | null;
  summary: string | null;
  counts: { scored: number | null; mature: number | null; breakouts: number | null; flops: number | null; competitorBreakouts: number | null; rules: number | null; hypotheses: number | null; tagged: number | null };
  explorePct: number | null;
  /** Hook-weight changes (boost/demote), top first. */
  topRules: SfLoopRule[];
  changes: string[];
  experiments: { testing: number | null; winning: string[]; losing: string[]; /** Next scoring: 72 h and 7 d after the last run. */ nextScore72h: string | null; nextScore7d: string | null };
  errors: string[];
  /** Plain Korean when the block is unusable; the card then shows this instead of numbers. */
  error: string | null;
}
export interface SfOwnerItem { id: string; title: string; detail: string | null; source: 'factory' | 'crosspost' | 'blocker'; kind: 'task' | 'decision'; channel: string | null; url: string | null; since: string | null }
export interface SfOwnerQueue {
  /** Owner-only tasks (keys, deploys, phone verification): the headline number. */
  items: SfOwnerItem[];
  /** Unanswered decisions: shown second-tier, not counted. */
  decisions: SfOwnerItem[];
  /** How many rows the filter set aside (agent chores, paused crosspost tasks, answered decisions). */
  excluded: number;
  /** Plain Korean when a source block could not be read (count may then be short). */
  note: string | null;
}
export interface SfCalendarItem {
  /** `published`: in status.json's published list, or a scheduled one whose video the channel collector already saw public (`confirmed: 'channel'`). `failed`: status.json's `failed` list. */
  kind: 'scheduled' | 'published' | 'failed'; channelId: string; channelName: string; /** `HH:MM` KST */ time: string; title: string | null; videoId: string | null;
  /** A scheduled row the newer channel collection shows as public (status.json is written once a day, after the produce run). */
  confirmed?: 'channel';
  /** Same-origin thumbnail path when status.json carries one; absent = the UI draws a placeholder. */
  thumb?: string | null;
}
export interface SfCalendarDay { /** `YYYY-MM-DD` KST */ date: string; /** 월…일 */ dow: string; today: boolean; tomorrow: boolean; items: SfCalendarItem[] }
export interface SfCalendar { days: SfCalendarDay[]; /** `scheduled`/`published` lists could not be read (status.json missing, malformed or placeholder). */ unavailable: string | null }
export interface SfUploadFlow { generatedToday: number | null; uploadWaiting: number | null; /** Channels whose server uploader is ready (has its sign-in), of `channels`. */ autoReady: number | null; channels: number | null; at: string | null }
export type SfRoutineStatus = 'ok' | 'failed' | 'running' | 'unknown' | 'invalid';
export interface SfClaudeAccount { id: string; verdict: 'candidate' | 'excluded'; /** The sanitized verdict text claude-pick printed (weekly %, reset hours, score / exclusion reason). */ detail: string }
export interface SfPipeline {
  routine: { lastRunAt: string | null; status: SfRoutineStatus; logTail: string[] };
  lastRender: { file: string | null; at: string | null };
  /** null = not reported (status.json missing, malformed, placeholder, or without a gate_failures array); [] = reported none. */
  gateFailures: string[] | null;
  queueDepth: number | null;
  /** `df -P /`: null when it could not be measured (never 0). */
  disk: { usedPct: number | null; note: string | null };
  /** claude-pick --verbose, verdict lines only. `state` ok = an account was picked, warn = none eligible / dashboard unreachable, unknown = could not run. */
  claude: { state: HubState; summary: string; picked: string | null; accounts: SfClaudeAccount[] };
  codex: { available: boolean | null; version: string | null; note: string | null };
}
/** 적용 현황 (reference_ledger.json): one reference we studied and what became of it. `status` is the normalized bucket; `statusText` the file's own label (scrubbed) when it matched none. */
export const SF_LEDGER_STATUSES = ['applied', 'built_off', 'docs_only', 'rejected', 'todo', 'unknown'] as const;
export type SfLedgerStatus = (typeof SF_LEDGER_STATUSES)[number];
export type SfLedgerType = 'video' | 'tool' | 'post' | 'tip' | 'other';
export interface SfLedgerItem {
  id: string; title: string; /** http(s) only; anything else is dropped. */ url: string | null; type: SfLedgerType;
  whatWeTook: string | null; status: SfLedgerStatus; statusText: string | null; statusReason: string | null; evidence: string | null; nextAction: string | null;
  /** `YYYY-MM-DD` as written; null when missing or malformed (sorted last). */ addedAt: string | null; updatedAt: string | null;
}
export interface SfLedger {
  file: SfFile;
  /** added_at desc, then updated_at desc; capped (see `truncated`). */
  items: SfLedgerItem[];
  counts: Record<SfLedgerStatus, number>;
  /** Items in the file (before the cap), entries without id/title excluded. */
  total: number;
  truncated: number;
  /** Entries skipped for lack of an id or title. */
  skipped: number;
}
/* ───────── distribution (status.json `distribution`, written by golf-shorts scripts/dist.py) ───────── */
export type SfAccountState = 'none' | 'created' | 'name_pending' | 'ready';
export const SF_ACCOUNT_STATES: readonly SfAccountState[] = ['none', 'created', 'name_pending', 'ready'];
export type SfUploadState = 'queued' | 'scheduled' | 'posted' | 'failed';
export const SF_UPLOAD_STATES: readonly SfUploadState[] = ['queued', 'scheduled', 'posted', 'failed'];
export interface SfDistPlatform { id: string; name: string; status: string | null; note: string | null }
export interface SfDistCell {
  accountState: SfAccountState; handle: string | null; /** http(s) only. */ url: string | null; blockers: string[];
  counts: Record<SfUploadState, number>; /** null = not collected (never 0). */ views: number | null;
  /** Profile checklist (platform_accounts.json `setup`): field → done. null = not tracked for this account. */ setup?: Record<string, boolean> | null; setupNote?: string | null;
}
export interface SfDistChannel { id: string; name: string; lang: string | null; /** YouTube UC id (= SfChannel.id). */ youtubeChannelId: string | null; publishKst: string | null; cells: Record<string, SfDistCell> }
export interface SfDistUpload { state: SfUploadState; url: string | null; at: string | null; views: number | null; videoId: string | null; error: string | null; derived: boolean }
export interface SfDistShort { id: string; channel: string; title: string | null; batch: string | null; platforms: Record<string, SfDistUpload> }
export interface SfDistribution {
  platforms: SfDistPlatform[]; channels: SfDistChannel[];
  totals: Record<string, Record<SfUploadState, number>>;
  shorts: SfDistShort[]; shortsTotal: number;
  blockers: { channel: string; platform: string; text: string }[];
  /** Checklist field order (platform_accounts.json setup_checklist.fields); [] when the file has none. */
  setupFields?: string[];
  updatedAt: string | null;
}
/* ───────── routines · longform · blockers (status.json `routines` / `longform` / `blockers`, golf-shorts scripts/push_dashboard_status.py) ───────── */
export interface SfRoutineRow { id: string; name: string; schedule: string | null; lastRunAt: string | null; status: SfRoutineStatus; note: string | null }
export interface SfLongformItem { id: string; channelName: string | null; title: string | null; /** http(s) only. */ url: string | null; state: string | null; at: string | null; durationS: number | null; plan: string | null }
export interface SfLongform {
  targetPerDay: number | null; doneToday: number | null;
  published: SfLongformItem[]; pending: SfLongformItem[];
  /** QUEUE.md rows flattened to text; done = checked / 완료. */
  queue: { text: string; done: boolean }[];
  progress: { file: string | null; updatedAt: string | null; lines: string[] } | null;
}
export interface SfBlocker { id: string; text: string; scope: string | null; /** user = needs the owner's hand, wait = time-locked, bot = ours. */ owner: string | null; since: string | null }
/** status.json `crosspost_todo` (schema crosspost_todo/1, golf-shorts scripts/crosspost_todo.py): bot / owner / decision items, grouped into cards by merge_key. */
export const SF_CROSSPOST_GROUPS = ['bot', 'owner', 'decision'] as const;
export type SfCrosspostGroup = (typeof SF_CROSSPOST_GROUPS)[number];
export const SF_CROSSPOST_OPS = ['done', 'retry', 'decide'] as const;
export type SfCrosspostOp = (typeof SF_CROSSPOST_OPS)[number];
/** The op each group's buttons send (owner 완료 · bot 지금 재시도 · decision 선택). */
export const SF_CROSSPOST_OP_OF: Record<SfCrosspostGroup, SfCrosspostOp> = { bot: 'retry', owner: 'done', decision: 'decide' };
export interface SfCrosspostItem {
  id: string;
  group: SfCrosspostGroup;
  pattern: string;
  mergeKey: string;
  title: string;
  /** null for a global item (one row covering several channels: see `channels`). */
  channelId: string | null;
  channel: string | null;
  channels: string[];
  platform: string | null;
  /** Owner only: short Korean steps, `>`-separated (the last step is usually the channel's YouTube URL). */
  how: string | null;
  youtubeUrl: string | null;
  blockedUntil: string | null;
  attempts: number;
  /** Plain Korean, already mapped from the script's last_error (never the raw text). */
  lastError: string | null;
  ops: SfCrosspostOp[];
  /** Decision only. */
  options: string[] | null;
  choice: string | null;
  decidedAt: string | null;
  deferred: boolean;
}
export interface SfCrosspostCard { mergeKey: string; group: SfCrosspostGroup; title: string; summary: string | null; itemIds: string[] }
export interface SfCrosspostTodo {
  updatedAt: string | null;
  counts: Record<SfCrosspostGroup, number> & { total: number };
  items: SfCrosspostItem[];
  cards: SfCrosspostCard[];
  /** Plain Korean when the block could not be used (generator error, unknown schema); items are then empty. */
  error: string | null;
}
/**
 * status.json `factory_blockers` (schema factory_blockers/1, golf-shorts scripts/factory_blockers.py, docs/FACTORY_BLOCKERS.md):
 * the same three groups and ops as crosspost_todo, plus the views plan. Retry only queues a request; nothing here renders or uploads.
 */
export interface SfFactoryItem {
  id: string;
  group: SfCrosspostGroup;
  mergeKey: string;
  title: string;
  why: string | null;
  nextStep: string | null;
  since: string | null;
  /** Plain Korean scope label (a date, a job, "롱폼 하루 한 편"). */
  scope: string | null;
  /** Items this one waits on: the ids as given (titles are looked up from the same block when shown). */
  blockedBy: string[];
  /** A Korean wait condition (`blocked_until` that is not a time), e.g. "시험편 오너 검토 완료". */
  waitFor: string | null;
  attempts: number;
  lastError: string | null;
  ops: SfCrosspostOp[];
  /** Decision only: the choices `--choice` takes ([] for a decision with none, null otherwise). */
  options: string[] | null;
  choice: string | null;
  decidedAt: string | null;
  deferred: boolean;
  /** "crosspost_todo" when the item only points at that panel (its rows are never copied here). */
  targetKey: string | null;
  /** Owner review items: false while what is to be reviewed does not exist yet (the script refuses 완료 then). */
  reviewReady: boolean | null;
  /** How many videos the item waits on, when it says so. */
  waitingCount: number | null;
}
export interface SfFactoryCard { mergeKey: string; group: SfCrosspostGroup; title: string; summary: string | null; itemIds: string[] }
export const SF_VIEWS_PLAN_STATES = ['applied', 'pending'] as const;
export type SfViewsPlanState = (typeof SF_VIEWS_PLAN_STATES)[number];
export interface SfViewsPlanChange { id: string; title: string; status: SfViewsPlanState; why: string | null }
export interface SfViewsPlan {
  headline: string | null;
  collectedAt: string | null;
  /** null = not collected (never 0). */
  videos: number | null;
  totalViews: number | null;
  maxViews: number | null;
  topVideo: { channel: string | null; title: string; views: number | null } | null;
  /** In priority order, at most five. */
  changes: SfViewsPlanChange[];
  limitations: string | null;
}
export interface SfFactoryBlockers {
  updatedAt: string | null;
  /** null when the block is unusable (see `error`): never shown as 0건. */
  counts: (Record<SfCrosspostGroup, number> & { total: number }) | null;
  items: SfFactoryItem[];
  cards: SfFactoryCard[];
  viewsPlan: SfViewsPlan | null;
  /** Plain Korean when the block could not be used (generator error, counts null, unknown schema). */
  error: string | null;
}
/** status.json `trend_refs` (scripts/collect_trend_refs.py): public metadata, reference only — never script material. */
export interface SfTrendRef { id: string; title: string; views: number | null; channel: string | null; publishedAt: string | null; topic: string | null }
export interface SfTrendRefs {
  generatedAt: string | null;
  /** Plain Korean reason when collection failed; the UI says 수집 실패, never "0개". */
  error: string | null;
  /** Only refs that may be shown as topics (topic_eligible !== false). */
  refs: SfTrendRef[];
  /** Refs withheld because they are not eligible topics. */
  withheld: number;
}
/** One YPP metric. `value` null = not observed (미수집), never 0. */
export interface SfYppMetric {
  value: number | null;
  target: number;
  /** 0–100, null when value is null. */
  pct: number | null;
  /** The number is only partly what YouTube counts (undated videos included / duration×views estimate). */
  partial: boolean;
  /** One short Korean caveat shown under the bar; null when the number is firm. */
  note: string | null;
}
/** Per-channel YouTube Partner Program progress: 구독자 1,000 + (쇼츠 90일 조회 1,000만 또는 롱폼 365일 시청 4,000시간). */
export interface SfChannelYpp {
  channelId: string;
  name: string;
  accountEmail: string | null;
  subscribers: SfYppMetric;
  shorts: SfYppMetric;
  /** Hours estimated as Σ(views × duration) ÷ 3600 over longforms; no Analytics API behind it. */
  longform: SfYppMetric;
  /** min(subPct, max(shortsPct, hoursPct)), unknown = 0. */
  score: number;
  /** `sub` = 구독이 남음, `watch` = 쇼츠·롱폼 시청이 남음, `both`, `none` = 세 조건 충족. */
  bottleneck: 'sub' | 'watch' | 'both' | 'none';
  bottleneckText: string;
}
export interface ShortsFactoryView {
  state: HubState;
  headline: string;
  decision: string;
  kpis: HubKpi[];
  alerts: HubAlert[];
  files: { status: SfFile; channels: SfFile; history: SfFile & { rows: number; skipped: number } };
  plannedTotal: number;
  /** Channels whose YouTube platform is live. */
  liveCount: number;
  channels: SfChannel[];
  calendar: SfCalendar;
  /** status.json `pipeline_summary` + `server_factory`: made today, waiting to be put on YouTube, channels with automatic upload ready. null = not reported. */
  uploadFlow?: SfUploadFlow | null;
  pipeline: SfPipeline;
  notes: string[];
  /** user_reference history points that could not be tied to a channel yet. */
  unmappedReference: { at: string; videoId: string; views: number | null }[];
  ledger: SfLedger;
  /** Per channel × platform accounts and uploads; null when status.json carries no `distribution` block. */
  distribution?: SfDistribution | null;
  /** Every routine (shorts · longform · weekly …); [] when status.json carries no `routines`. */
  routines?: SfRoutineRow[];
  longform?: SfLongform | null;
  /** Open blockers waiting on a person; [] when none reported. */
  blockers?: SfBlocker[];
  /** Absent when status.json carries no crosspost_todo block. */
  crosspostTodo?: SfCrosspostTodo | null;
  /** Absent when status.json carries no factory_blockers block; null when it is not an object. */
  factoryBlockers?: SfFactoryBlockers | null;
  /** Absent when status.json carries no trend_refs block. */
  trendRefs?: SfTrendRefs | null;
  /** 90-day views goal, from history.jsonl's latest observation per video (never the channel's hidden total). */
  goal?: SfGoal;
  /** Per-channel YPP progress, closest to monetization first. Replaces the combined 10M bar on the home. */
  ypp?: SfChannelYpp[];
  /** Our top videos next to the competitors' breakouts the viral loop found. */
  breakouts?: SfBreakouts;
  /** status.json `viral_loop` (the loop's own status file, mirrored); absent when the block is missing. */
  viralLoop?: SfViralLoop | null;
  /** Our recent and scheduled uploads with their thumbnails (the 영상 home's first screen); absent from older servers. */
  wall?: SfWall;
  /** What only the owner can do, counted honestly (agent chores, paused crosspost tasks and answered decisions excluded). */
  ownerQueue?: SfOwnerQueue;
  generatedAt: string;
}

/* ───────── 「X」「Telegram」 탭: 꼭 알아야 할 소식 · 감시 피드 · 모아보기 ───────── */
export type XtgWatchKind = 'news' | 'tip' | 'market';
export interface XtgNews { id: string; headline: string; why: string | null; source: string; at: string; href: string; importance: number | null; proof: string }
export interface XtgWatchPost { id: string; author: string; text: string; href: string; at: string | null; kind: XtgWatchKind; views: number | null; perHour: number | null }
export interface XtgWorkRow { label: string; state: string; at: string | null }
export interface XtgTgItem {
  id: string; at: string; lane: string; source: string; title: string;
  /** The original (source) link; null for a digest that has none. */
  href: string | null;
  /** Our own post in a public channel; at most one per channel. */
  ours: { channel: string; href: string }[];
  topic: 'crypto' | 'macro' | 'ai' | 'other';
  /** Posted by hand-picked external-channel forwarding (the lane that is currently switched off). */
  forwarded: boolean;
  /** How many log lines were folded into this one (the same link posted again, or to several channels). */
  merged: number;
}
export interface XtgData {
  ok: boolean;
  reason: string | null;
  asOf: string;
  scannedAt: string | null;
  news: XtgNews[];
  watch: XtgWatchPost[];
  work: XtgWorkRow[];
  tg: XtgTgItem[];
  /** Whether the external-channel forwarding lane is on (null = unknown). */
  forwardOn: boolean | null;
  lastForwardAt: string | null;
}
