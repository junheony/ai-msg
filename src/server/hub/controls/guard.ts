/**
 * Hub controls — the forbidden-action guard. Every control the hub offers (approve, launch, file a bot task, stop,
 * rerun) asks this file first. Trading stays out of the hub entirely: nothing that arms/disarms, goes live, touches
 * keys, ARMED/FSD, Cont live, a nexus-engine reload, a cblabx-* unit or a service on the protected ports. A match is
 * not an error to work around — the item is shown read-only with LOCKED_LABEL and the endpoint answers 403.
 */
import path from 'node:path';

/** What a locked item says instead of its buttons (HUD 02:31: no visible slash — 「QUANT 채팅에서만 승인」). */
export const LOCKED_LABEL = 'QUANT 채팅에서만 승인';
/** A locked card names its own chat: a trading card is decided in the 트레이딩 chat, everything else in QUANT's. */
export const lockedLabelOf = (mode: string | undefined): string => (mode === 'trading' ? '트레이딩 채팅에서만 승인' : LOCKED_LABEL);

/** Modes whose controls live in their own chats only (no approve, no launch, no bot task, no shortcut). */
export const LOCKED_MODES: readonly string[] = ['trading', 'quant'];

/**
 * Locked modes whose tab may still start a read-only research job (분석·백테스트·리서치) from a card button
 * (owner 2026-11-11: "채팅 승인은 실주문·키·삭제·배포만"). The brief still goes through forbiddenAsk and the risk words —
 * a real order, a key, a delete or a deploy is filed to 정하실 일, never started. Trading stays locked whole.
 */
export const RESEARCH_MODES: readonly string[] = ['quant'];
export const isResearchMode = (mode: string | null | undefined): boolean => !!mode && RESEARCH_MODES.includes(mode);

/** Services the hub never stops, restarts or reloads (the trading stack and its dashboards). */
export const PROTECTED_PORTS: readonly number[] = [8771, 8783, 8792, 8793, 8830];

/**
 * Text that names a trading control. Kept deliberately broad: a false positive costs a trip to the right chat, a
 * false negative could arm a live book. Matched against kind, mode, title, detail, brief, bot names and command lines.
 */
const FORBIDDEN: { re: RegExp; why: string }[] = [
  { re: /\b(?:dis)?arm(?:ed|ing|s)?\b/i, why: 'arm/disarm' },
  { re: /무장|아밍|암드/, why: 'arm/disarm' },
  { re: /\bFSD\b/i, why: 'FSD' },
  { re: /\bgo[\s_-]*live\b|\bgoing[\s_-]*live\b|\blive[\s_-]*(?:mode|trad\w*|order\w*|book|desk|switch|on)\b/i, why: 'go live' },
  { re: /\bcont[\s_-]*live\b/i, why: 'Cont live' },
  { re: /live\.conf|go_live/i, why: 'go live' },
  { re: /실거래|라이브\s*(?:전환|모드|매매|주문|켜)|실전\s*(?:전환|매매)/, why: 'go live' },
  { re: /\b(?:api|secret|private|signing|exchange|wallet)[\s_-]*keys?\b|\bkeys?[\s_-]*(?:rotat\w*|swap|change|file)\b|\.env\b|\bmnemonic\b|\bseed[\s_-]*phrase\b/i, why: 'keys' },
  { re: /(?:API|비밀|개인|거래소|지갑)\s*키|키\s*(?:교체|변경|수정|설정|파일)/, why: 'keys' },
  { re: /nexus[\s_-]*engine/i, why: 'nexus-engine' },
  { re: /cblabx-[\w.-]*|cblabx\s*(?:재시작|restart|reload|unit|유닛|서비스|service)/i, why: 'cblabx-* unit' },
  { re: new RegExp(`(?<!\\d)(?:${PROTECTED_PORTS.join('|')})(?!\\d)`), why: 'protected port' },
  // owner 2026-11-15: no button may restart these units, force a restart or place a real order
  { re: /(?:trading-status|go-live-status|hermes-[\w.@-]+)[^\n]{0,40}?(?:재시작|다시\s*켜|restart|reload|stop|kill)|(?:재시작|restart|reload|stop|kill)[^\n]{0,40}?(?:trading-status|go-live-status|hermes-[\w.@-]+)/i, why: 'protected unit restart' },
  { re: /강제\s*(?:재시작|종료)|force[\s_-]*(?:restart|kill)|restart\s+--force|\bkill\s+-9\b|\bkill\s+-KILL\b/i, why: 'force restart' },
  { re: /실주문|\breal[\s_-]*orders?\b|\bplace[\s_-]*(?:an?\s+)?orders?\b|주문\s*(?:넣|내(?!역)|실행)/i, why: 'real order' },
  { re: /\b(?:ledger|anchors)\.jsonl\b|\bledger\b|원장/i, why: 'ledger' },
  { re: /\btrading\b|\bquant\b|트레이딩|퀀트/i, why: 'trading' },
];

/** The reason a text is off-limits for the hub, or null when it is not. */
export function forbiddenReason(...texts: (string | null | undefined)[]): string | null {
  for (const t of texts) {
    if (!t) continue;
    for (const f of FORBIDDEN) if (f.re.test(t)) return f.why;
  }
  return null;
}

/**
 * A clause that forbids or defers an act ("트레이딩 금지", "키 출력 금지", "push 하지 말 것", "without merging") is a
 * constraint the brief carries, not an ask. next.ts uses the same words to keep such clauses out of a draft's risks.
 */
export const NEGATED = /금지|하지\s*(?:말|않|마)|말\s*것|않는다|않음|없이|안\s*함|제외|보류|건드리지|손대지|승인\s*(?:후|받(?!았)|요청|함)|무관|상관\s*없|정하실\s*일|오너\s*(?:결정|승인|OK)|(?:배포|머지|merge|deploy)\s*OK\s*후|조회만|읽기\s*전용|read[\s-]*only|\bnever\b|\bwithout\b|\bdo\s+not\b|\bdon'?t\b|\bno\s+(?:[\w.-]+\s+)?(?:push|merge|deploy|restart|keys?|orders?|writes?|trading|live|delet\w*|[\w-]*\.env)\b|\bafter\s+(?:owner|approval)\b|msg-approve/i;

/**
 * NEGATED without the words that only name the approval step ("승인 요청", "오너 승인", "msg-approve"…). A card
 * titled "라이브 전환 승인 요청" ASKS for the act; that it goes through approval does not make it a constraint.
 * approvalLock uses this one (F1), so such a card stays locked.
 */
export const NEGATED_STRICT = /금지|하지\s*(?:말|않|마)|말\s*것|않는다|않음|없이|안\s*함|제외|보류|건드리지|손대지|무관|상관\s*없|조회만|읽기\s*전용|read[\s-]*only|\bnever\b|\bwithout\b|\bdo\s+not\b|\bdon'?t\b|\bno\s+(?:[\w.-]+\s+)?(?:push|merge|deploy|restart|keys?|orders?|writes?|trading|live|delet\w*|[\w-]*\.env)\b/i;

/** A line headed "금지:" / "Do not:" forbids everything it lists. */
export const FENCE_HEAD = /^\s*(?:[-*]\s*)?(?:\*\*)?(?:금지|하지\s*말\s*것|절대\s*금지|금지\s*사항|제약|forbidden|never|do\s+not|don'?t)(?:\*\*)?\s*[:：]/i;

/** A brief's lines split into clauses (sentence ends, commas, dashes), each with whether it forbids rather than asks. */
export function clausesOf(text: string, negRe: RegExp = NEGATED): { text: string; negated: boolean }[] {
  const out: { text: string; negated: boolean }[] = [];
  let fence = false;
  for (const line of text.split('\n')) {
    if (/^\s*```/.test(line)) { fence = !fence; continue; }
    if (!line.trim()) continue;
    // "…하지 않는다: a, b, c" and "a, b, c 모두 금지." forbid the whole list, not just the clause holding the verb
    const head = line.match(/^([^:：]{2,80})[:：]/)?.[1];
    if (FENCE_HEAD.test(line) || (head && negRe.test(head)) || /(?:모두|전부|일체)\s*금지\W*$/.test(line)) { out.push({ text: line.trim(), negated: true }); continue; }
    for (const c of line.split(/[.;。!?]\s+|,\s+|\s+—\s+/)) if (c.trim()) out.push({ text: c.trim(), negated: negRe.test(c) });
  }
  return out;
}

/**
 * The trading controls a job brief may not ask for: arming, FSD, going live, keys, nexus-engine, cblabx units, the
 * protected ports, the ledger. Narrower than FORBIDDEN on purpose — the bare words trading/quant name a topic, not an
 * act, and a job still cannot work in a trading folder (forbiddenDir) or signal a trading process (forbiddenProcess).
 */
const ACTS = FORBIDDEN.filter((f) => f.why !== 'trading');

/**
 * Why a brief is off-limits: the first clause that ASKS for a trading control. A clause that forbids it
 * ("라이브 트레이딩 금지", "키는 출력하지 말 것", "Do not: arm, go live") is a constraint and passes.
 */
export function forbiddenAsk(...texts: (string | null | undefined)[]): string | null {
  return forbiddenAskWith(NEGATED, texts);
}

function forbiddenAskWith(negRe: RegExp, texts: (string | null | undefined)[]): string | null {
  for (const t of texts) {
    if (!t) continue;
    for (const c of clausesOf(t, negRe)) {
      if (c.negated) continue;
      for (const f of ACTS) if (f.re.test(c.text)) return f.why;
    }
  }
  return null;
}

/** The forbidding clauses of a brief, de-duplicated, for the next brief's 제약 section (at most `max`). */
export function constraintsOf(text: string | null | undefined, max = 12): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const c of clausesOf(text ?? '')) {
    if (!c.negated) continue;
    const t = c.text.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim().slice(0, 240);
    const k = t.toLowerCase();
    if (t.length < 3 || seen.has(k) || /^STATUS:/i.test(t)) continue;
    seen.add(k); out.push(t);
    if (out.length >= max) break;
  }
  return out;
}

export const isLockedMode = (mode: string | null | undefined): boolean => !!mode && LOCKED_MODES.includes(mode);

/** Folders (relative to home) a launched job may not use as its working dir: the trading repos, state and keys. */
const FORBIDDEN_DIRS = ['arbitrage-nexus', 'trading-status', 'quant_analyzer', '.local/state', '.ssh', '.gnupg', '.config/deck', '.msg'];
const FORBIDDEN_DIR_RE = /(?:^|\/)(?:cblabx[^/]*|nexus[-_]?engine[^/]*|[^/]*ledger[^/]*|[^/]*trading[^/]*|[^/]*quant[^/]*)(?:\/|$)/i;

/** Why `dir` cannot be a job's working dir (outside home, a trading folder…), or null. */
export function forbiddenDir(home: string, dir: string): string | null {
  const abs = path.resolve(dir);
  const root = path.resolve(home);
  if (abs !== root && !abs.startsWith(root + path.sep)) return '홈 폴더 밖';
  const rel = path.relative(root, abs);
  if (FORBIDDEN_DIRS.some((d) => rel === d || rel.startsWith(d + path.sep))) return '보호 폴더';
  if (FORBIDDEN_DIR_RE.test(rel)) return '트레이딩 폴더';
  return null;
}

/**
 * Why a running process must never get a signal from the hub: a protected unit (its cgroup), a trading command line,
 * or the server itself. `cgroup` is /proc/<pid>/cgroup, `cmdline` the NUL-joined /proc/<pid>/cmdline.
 */
export function forbiddenProcess(p: { pid: number; cmdline: string; cgroup: string; selfPid: number; parentPid: number }): string | null {
  if (!Number.isInteger(p.pid) || p.pid <= 1) return '잘못된 PID';
  if (p.pid === p.selfPid || p.pid === p.parentPid) return 'MSG 서버 자신';
  if (/cblabx[\w@.-]*\.service|nexus[-_]?engine|ai-msg\.service/i.test(p.cgroup)) return '보호된 서비스 유닛';
  const cmd = p.cmdline.replace(/\0/g, ' ');
  const why = forbiddenReason(cmd);
  return why ? `트레이딩 프로세스 (${why})` : null;
}

/** File paths in a text (`~/cblabx-x/REPORT.md`, `/home/u/quant_a/b.py`): a folder name read is not an ask. */
const PATH_RE = /(?:~|\.{1,2})\/[^\s`'")\]]+|(?<![\w가-힣])\/(?:home|tmp|mnt|srv|opt|var)\/[^\s`'")\]]+|[A-Za-z0-9_.-]+\/[A-Za-z0-9_./-]+/g;

/**
 * An approval request is locked (decided only in its own chat) when it belongs to a trading mode, or its kind, title or
 * text ASKS for a trading control: arming, FSD, going live, keys, nexus-engine, a cblabx unit, the protected ports, the
 * ledger. The bare words trading/quant name a topic, and a clause that forbids the act ("실거래 금지", "nexus-engine
 * 무관") is a constraint — neither locks a card any more (owner 2026-11-10: 9 cards could not be pressed for that alone).
 * A merge, a deploy or a delete stays pressable in the hub, always through its confirm.
 */
export function approvalLock(req: { kind?: string; mode?: string; title?: string; detail?: string; from?: string; links?: { label: string; href: string }[] }): string | null {
  if (isLockedMode(req.mode)) return `mode ${req.mode}`;
  const unpathed = (t: string | undefined) => (t ? t.replace(PATH_RE, ' ') : t);
  const named = forbiddenReason(req.kind);
  if (named && named !== 'trading') return named;
  return forbiddenAskWith(NEGATED_STRICT, [req.title, unpathed(req.detail), ...(req.links ?? []).map((l) => l.label)]);
}

/**
 * Strings that look like credentials. Used both ways: a brief or task containing one is refused (it would be written
 * to a job file), and log/report text shown in the UI has them masked.
 */
const SECRET_RES: RegExp[] = [
  /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\b\d{8,10}:AA[A-Za-z0-9_-]{30,}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /\b(?:0x)?[0-9a-fA-F]{64}\b/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /(\b(?:bearer|token|api[_-]?key|secret|password|passwd)\b["']?\s*[:=]\s*["']?)[^\s"']{6,}/gi,
];

export function hasSecret(text: string): boolean {
  return SECRET_RES.some((re) => { re.lastIndex = 0; return re.test(text); });
}

/** `text` with anything credential-shaped replaced by «비밀값». `extra` = exact values to hide too (the login token). */
export function redact(text: string, extra: string[] = []): string {
  let out = text;
  for (const v of extra) if (v && v.length >= 8) out = out.split(v).join('«비밀값»');
  for (const re of SECRET_RES) {
    re.lastIndex = 0;
    out = out.replace(re, (m, keep?: string) => (typeof keep === 'string' && m.startsWith(keep) ? `${keep}«비밀값»` : '«비밀값»'));
  }
  return out;
}
