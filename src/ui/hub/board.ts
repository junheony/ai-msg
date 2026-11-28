/**
 * 개요 경보판 (default on; MSG_HUB_OVERVIEW_BOARD=0 turns it off; owner 2026-11-28 "한눈에 보이는 상용 수준"): what the first screen reads, from the
 * feeds the hub already has — one tile per mode, the worker seats on one line, the self-improvement loop on one line.
 *
 * Every number on it is a length or a value of these rows: the headline's 막힘·주의 counts are `tiles` filtered, never a
 * second tally (boss: count-mismatch). Nothing is made up — a mode, a seat or a loop the feed does not carry says 데이터 없음.
 */
import type { HubGameLimit, HubKpi, HubMetricValue, HubMode, HubModeId } from '../../shared/hub-types';
import { HUB_MODE_IDS } from '../../shared/hub-types';
import type { OrgSnapshot } from '../../shared/org-types';
import type { ControlsState } from './controls/types';
import { modeDef } from './modes';
import { isTechnical, plain } from './plain';
import { sayOrNull } from '../../shared/human-text';
import { hasDevText, ownerText } from '../../shared/devtext';
import { untilTime } from './time';

/** 켜진 칸: 막힘 (down) and 주의 (warn). 꺼진 칸: 정상. 점선 칸: 멈춤 (on purpose), 꺼짐 (idle), 데이터 없음. */
export type Lamp = 'down' | 'warn' | 'ok' | 'paused' | 'off' | 'none';

export const LAMP_WORD: Record<Lamp, string> = { down: '막힘', warn: '주의', ok: '정상', paused: '일부러 멈춤', off: '꺼짐', none: '데이터 없음' };
/** Worst first: the board reads left to right, top to bottom, in this order. */
const LAMP_RANK: Record<Lamp, number> = { down: 0, warn: 1, ok: 2, paused: 3, off: 4, none: 5 };

export interface TileNum { label: string; value: string; unit?: string }
export interface Tile {
  id: HubModeId;
  name: string;
  lamp: Lamp;
  /** The word beside the name (never colour alone): 막힘 · 주의 · 정상 · 보류 · 데이터 없음. */
  word: string;
  /** Why it is lit, one line; null on a 정상 tile. */
  cause: string | null;
  /** Up to two of the mode's own numbers, as the server wrote them; empty = none drawn. */
  nums: TileNum[];
  /** The mode's own badge (PAPER ONLY · DRY RUN · 실계좌) in the owner's words. */
  badge: string | null;
}

export interface BoardCounts { down: number; warn: number; ok: number; rest: number }

/** The numbers a tile prefers, by the mode's KPI/metric label; the rest fall back to the first short ones. */
const PREFER: Partial<Record<HubModeId, string[]>> = {
  msg: ['진행 중 턴', '24h 세션'],
  nexus: ['할 일', '일간 손익'],
  trading: ['ver2 페이퍼 손익', 'ver2 승률'],
  video: ['구독자 합', '최신 영상 조회 합'],
  game: ['검증 후 변경', '테스트 기록'],
  ops: ['가동 프린터', '오늘 거래량'],
  updown: ['7일 승률', '7일 누적'],
  quant: ['mid', '친구 계정'],
  yapping: ['전체 게시', '답글'],
};
/** A tile has room for a short value only; a sentence-long metric (QUANT's G1 verdict) stays on its page. */
const NUM_MAX = 14;
const NOTHING = new Set(['—', '-', '', '없음']);
/** page.decision lines that say there is nothing to do: not a cause. */
const NO_DECISION = /^(조치 없음|정하실 일 없음)/;

const short = (v: string): boolean => v.length > 0 && v.length <= NUM_MAX && !NOTHING.has(v.trim());
const metricText = (v: HubMetricValue): string | null => (typeof v === 'number' ? v.toLocaleString('en-US') : typeof v === 'string' ? v : null);

export function numsOf(m: HubMode, max = 2): TileNum[] {
  const kpis: TileNum[] = (m.page?.kpis ?? []).filter((k: HubKpi) => short(k.value)).map((k) => ({ label: k.label, value: k.value, ...(k.unit ? { unit: k.unit } : {}) }));
  const metrics: TileNum[] = Object.entries(m.metrics).flatMap(([label, v]) => { const t = metricText(v); return t !== null && short(t) ? [{ label, value: t }] : []; });
  // a mode whose KPIs are all blank (영상: 에피소드 0, —) speaks with its metrics; preferred labels first, from either list
  // a value that is a status code or a name (빌드 PASS) is not a number the owner reads: left to the tab
  const pool = [...kpis, ...metrics.filter((x) => !kpis.some((k) => k.label === x.label))].filter((x) => !hasDevText(x.value) && !hasDevText(x.label));
  const want = PREFER[m.id] ?? [];
  const picked = want.flatMap((l) => pool.filter((x) => x.label === l).slice(0, 1));
  for (const x of pool) if (picked.length < max && !picked.some((p) => p.label === x.label)) picked.push(x);
  return picked.slice(0, max);
}

/** The one line a lit tile says: the worst 주의, else what the page asks of the owner, else the headline's telling part. */
export function causeOf(m: HubMode): string | null {
  const alert = m.alerts.find((a) => a.level === 'bad') ?? m.alerts.find((a) => a.level === 'warn');
  const decision = m.page?.decision?.trim() ?? '';
  const head = m.page?.headline?.trim() ?? '';
  // the headline's segment that names a problem (QUANT: "… · 확인할 일 5건"), else its first segment
  const segs = head.split(' · ').map((s) => s.trim()).filter(Boolean);
  // a stop the owner made on purpose (의도적 정지) is not a problem; a count of things to check beats a stop word
  const told = segs.filter((s) => !/의도적|일부러/.test(s));
  const telling = told.find((s) => /확인할 일|실패|막힘|오류|초과/.test(s)) ?? told.find((s) => /정지|없음|끊김|지연|확인/.test(s)) ?? told[0] ?? '';
  // each candidate in the owner's words (no path, id or status code); one with nothing readable left gives way to the next
  for (const raw of [alert?.text, decision && !NO_DECISION.test(decision) ? decision : '', telling]) {
    const t = raw?.trim();
    if (!t) continue;
    const said = sayOrNull(isTechnical(t) ? plain(t) : t);
    // the feed's own " · " joins read as a sentence with commas (DESIGNER_ROLE: no dot-joined meta)
    if (said?.trim()) return said.trim().replace(/\s+·\s+/g, ', ');
  }
  return null;
}

function lampOf(m: HubMode): Lamp {
  if (m.state === 'down') return 'down';
  if (m.state === 'warn') return 'warn';
  if (m.state === 'ok') return 'ok';
  if (m.state === 'idle') return m.paused ? 'paused' : 'off';
  return 'none';
}

/** One tile per mode the status carries, in HUB_MODE_IDS order, then sorted worst first (stable). */
export function tilesOf(modes: readonly HubMode[]): Tile[] {
  const byId = new Map(modes.map((m) => [m.id, m]));
  const tiles = HUB_MODE_IDS.flatMap((id): Tile[] => {
    const m = byId.get(id);
    if (!m) return [];
    const lamp = lampOf(m);
    const lit = lamp === 'down' || lamp === 'warn';
    return [{
      id,
      name: modeDef(id).short,
      lamp,
      word: lamp === 'paused' || lamp === 'off' ? (m.stateLabel ?? LAMP_WORD[lamp]) : LAMP_WORD[lamp],
      cause: lit ? (causeOf(m) ?? '원인 기록 없음') : lamp === 'paused' ? '오너가 일부러 멈춤' : null,
      nums: lamp === 'none' ? [] : numsOf(m),
      // the mode's own badge in the owner's words (PAPER ONLY → 모의 거래만, DRY RUN → 모의 실행), as the trading page says it
      badge: m.tag?.trim() ? ownerText(m.tag.trim()) || null : null,
    }];
  });
  return tiles.sort((a, b) => LAMP_RANK[a.lamp] - LAMP_RANK[b.lamp]);
}

export function countsOf(tiles: readonly Tile[]): BoardCounts {
  const c: BoardCounts = { down: 0, warn: 0, ok: 0, rest: 0 };
  for (const t of tiles) {
    if (t.lamp === 'down') c.down++;
    else if (t.lamp === 'warn') c.warn++;
    else if (t.lamp === 'ok') c.ok++;
    else c.rest++;
  }
  return c;
}

const names = (ts: readonly Tile[], n = 2): string => (ts.length <= n ? ts.map((t) => t.name).join('·') : `${ts.slice(0, n).map((t) => t.name).join('·')} 외 ${ts.length - n}곳`);

/**
 * The 개요's one sentence (the h1): what is blocked by name, else how many places need a look, then the owner's decisions.
 * `decide` = the 정하실 일 list's length (Glance's own list, the same rows it pins under the sentence); null = not read.
 */
export function verdictOf(tiles: readonly Tile[], decide: number | null): string {
  const down = tiles.filter((t) => t.lamp === 'down');
  const warn = tiles.filter((t) => t.lamp === 'warn');
  const state = tiles.length === 0 ? '현장 상태 데이터 없음'
    : down.length ? `${names(down)} 막힘`
    : warn.length ? `${names(warn)} 주의`
    : tiles.some((t) => t.lamp === 'ok') ? '모든 현장 정상' : '켜진 현장 없음';
  const ask = decide === null ? '' : decide === 0 ? ', 정하실 일 없음' : `, 정하실 일 ${decide}건`;
  return state + ask;
}

/* ───────── 일꾼 좌석: engines (controls) + weekly seat use (status.game.limits) ───────── */

export interface SeatEngine { id: string; label: string; ok: boolean; line: string }
export interface SeatUse { name: string; pct: number | null }
export interface Seats { engines: SeatEngine[] | null; use: SeatUse[] | null }

/**
 * Seats by name only (a, b, c, GPT, Gemini…): a single-letter id is the seat's own name; any other label goes through
 * as is unless it looks like an account (an @), which is never shown.
 */
export const seatName = (l: Pick<HubGameLimit, 'id' | 'label'>): string => (/^[a-z]$/.test(l.id) || l.label.includes('@') ? l.id : l.label);

const KST_AT = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** "한도, 11/30 02:07 재개 (1일 후)"; a reset already past = just 한도 (the next read says more). */
export function resumeText(iso: string, now: number): string {
  const until = untilTime(iso, now);
  if (!until) return '한도';
  const p = Object.fromEntries(KST_AT.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `한도, ${p.month}/${p.day} ${p.hour}:${p.minute} 재개 (${until})`;
}

export function seatsOf(st: ControlsState | null, limits: readonly HubGameLimit[] | null | undefined, now: number): Seats {
  // engines on one shared quota with the same line (Codex·Hermes) are one item, not the same sentence twice (dup-content)
  const engines = st ? st.engines.reduce<SeatEngine[]>((out, e) => {
    const line = e.available ? '쓸 수 있음' : e.limitedUntil ? resumeText(e.limitedUntil, now) : (e.reason ? plain(e.reason) : '쓸 수 없음');
    const same = out.find((x) => x.line === line && x.ok === e.available && !e.available);
    if (same) same.label = `${same.label}·${e.label}`;
    else out.push({ id: e.id, label: e.label, ok: e.available, line });
    return out;
  }, []) : null;
  const use = limits && limits.length ? limits.map((l) => ({ name: seatName(l), pct: l.weekly })) : null;
  return { engines, use };
}

/* ───────── 자기 개선: msg-loop (controls.loop) + msg-org (org feed) ───────── */

export interface LoopLine {
  /** null = the controls did not carry a loop (older server, guest). */
  loop: { on: boolean; today: number; cap: number; stalled: number; running: boolean; nextAt: string | null } | null;
  /** null = the org feed was not read (404, not linked). */
  org: { ready: number; running: number; waitingQuota: number; merged24h: number | null } | null;
}

export function loopOf(st: ControlsState | null, org: OrgSnapshot | null | undefined): LoopLine {
  const l = st?.loop ?? null;
  const q = org && org.linked ? org.queue : null;
  return {
    loop: l ? { on: l.enabled && !l.killed, today: l.today, cap: l.dailyCap, stalled: l.stalled.length, running: !!l.running, nextAt: l.nextAt } : null,
    org: q ? { ready: q.ready, running: q.running, waitingQuota: q.waitingQuota, merged24h: org?.autopilot ? org.autopilot.merged : null } : null,
  };
}

export interface Board { tiles: Tile[]; counts: BoardCounts; seats: Seats; loop: LoopLine }

export function boardOf({ modes, st, limits, org, now }: { modes: readonly HubMode[]; st: ControlsState | null; limits: readonly HubGameLimit[] | null | undefined; org: OrgSnapshot | null | undefined; now: number }): Board {
  const tiles = tilesOf(modes);
  return { tiles, counts: countsOf(tiles), seats: seatsOf(st, limits, now), loop: loopOf(st, org) };
}
