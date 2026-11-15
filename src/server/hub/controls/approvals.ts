/**
 * 승인함: approval requests any bot, agent or script on this server files as one JSON file in
 * `~/.msg/approvals/pending/<id>.json` (scripts/msg-approve does it for you). The owner decides in the hub; the file
 * moves to `decided/<id>.json` with who/when/note, and one line goes to the append-only `~/.msg/msg-approvals.log`
 * (never a trading ledger). Deciding only records the decision — unless an executor hook is configured for the
 * kind (`~/.msg/approvals/hooks/<kind>`), nothing is merged or deployed. Locked requests (guard.ts) cannot be decided.
 * A request that is no longer the owner's — its branch is already in its base, or a newer card for the same work
 * (`key`, `supersedes`) came in — moves to `superseded/<id>.json` with `expired: {reason, at}` (sweep below). That is
 * not a decision: nothing is approved, the file is kept, and moving it back to pending/ restores it.
 */
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { autoApproveOf } from '../../../shared/auto-approve';
import { readAutoApprove } from './auto-approve-config';
import { readMarks } from './autopilot-marks';
import { approvalLock, LOCKED_LABEL, lockedLabelOf } from './guard';
import { RISK_LABEL, type Risk } from './next';
import { ROUTE_ENGINES, ROUTE_KINDS, type RouteVerdict } from './router';

export const APPROVAL_KINDS = ['generic', 'pr-merge', 'deploy'] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];

export interface ApprovalLink { label: string; href: string }

/** The branch a request waits on: once `head` is in `base` (ancestor, or every patch already there) it expires. */
export interface ApprovalGit { repo: string; head: string; base: string }

export interface ApprovalRequest {
  id: string;
  from: string;
  mode: string;
  /** Unknown kinds are shown as `generic` (and kept verbatim in `rawKind`). */
  kind: ApprovalKind;
  rawKind?: string;
  title: string;
  detail: string;
  links: ApprovalLink[];
  createdAt: string;
  /** pr-merge: the PR and its diff stat as the requester reported them. */
  pr?: { url?: string; base?: string; head?: string; files?: number; additions?: number; deletions?: number };
  /** deploy: what and where. */
  deploy?: { target?: string; version?: string };
  /** The router's verdict on the draft (router.ts), when a router judged it. */
  route?: RouteVerdict;
  /** Same work, same key: a newer pending card replaces the older ones (msg-boss `msg-boss:merge:<branch>`…). */
  key?: string;
  /** Pending ids this card replaces (a rebuilt RC re-filing its deploy). */
  supersedes?: string[];
  /** The branch it waits on; merged → expired. */
  git?: ApprovalGit;
  /** The owner's words, when the filer wrote them (msg-approve --human): used as is when no agent token is in them. */
  humanTitle?: string;
  humanSummary?: string | null;
}

/** A file's `route` as a verdict, or undefined when any field is off (a hand-written request needs none). */
export function parseRoute(v: unknown): RouteVerdict | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  const risk = o.risk as { reasons?: unknown } | undefined;
  const reasons = Array.isArray(risk?.reasons) ? risk.reasons.filter((r): r is Risk => typeof r === 'string' && r in RISK_LABEL) : [];
  if (!(o.urgency === 1 || o.urgency === 2 || o.urgency === 3)) return undefined;
  if (typeof o.kind !== 'string' || !(ROUTE_KINDS as readonly string[]).includes(o.kind)) return undefined;
  if (typeof o.engine !== 'string' || !(ROUTE_ENGINES as readonly string[]).includes(o.engine)) return undefined;
  const sv = (x: unknown, n: number) => (typeof x === 'string' && x ? x.slice(0, n) : null);
  return {
    project: sv(o.project, 120), bot: sv(o.bot, 80), session: sv(o.session, 120), urgency: o.urgency, kind: o.kind as RouteVerdict['kind'], engine: o.engine as RouteVerdict['engine'],
    risk: { needsApproval: reasons.length > 0, reasons }, why: sv(o.why, 300) ?? '', by: o.by === 'sonnet' || o.by === 'hermes' ? o.by : 'rules',
    confidence: typeof o.confidence === 'number' && o.confidence >= 0 && o.confidence <= 1 ? o.confidence : 0,
  };
}

export interface ApprovalDecision {
  status: 'approved' | 'rejected'; by: string; at: string; note: string; hook: 'none' | 'launched' | 'failed';
  /** 자동 처리: what came of it, one line (msg-autopilot writes it after it acted on an auto-approved card). */
  result?: string;
}

/** Who records an automatic approval (shared/auto-approve.ts): the 개요's 자동 처리 list and the Telegram digest read it. */
export const AUTO_BY = 'msg-auto';

export interface ApprovalItem extends ApprovalRequest {
  /** Why the hub may not decide it (QUANT 채팅에서만 승인), null = the owner may decide here. */
  locked: string | null;
  lockedLabel?: string;
  decision?: ApprovalDecision;
  /** An executor hook exists for this kind (approve would run it); false = decision is only recorded. */
  hook: boolean;
  /** msg-autopilot is shipping it under the owner's standing MSG merge approval: not a 정하실 일 (autopilot-marks.ts). */
  autopilot?: string;
  /** human.ts: what the owner reads (the raw title/detail/from/pr stay for 자세히(에이전트용)). */
  humanBy?: 'model' | 'rule';
  /** 지난 일: the owner's sessions already moved past it (approvals-settled.ts). The card itself is still pending. */
  settled?: { by: 'later-work' | 'newer-card' | 'age'; reason: string; job?: string };
  /** Still the owner's: why, from this card's own facts (approvals-settled.ts stillReasons). */
  still?: string;
  /** 자동 승인 (shared/auto-approve.ts, switch on): not a 정하실 일 — msg-autopilot approves and carries it out. */
  autoOk?: string;
}

export const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
/** A branch or commit as git takes it — never an option (`-…`) or a range. */
const REF_RE = /^[A-Za-z0-9][A-Za-z0-9._/@-]{0,119}$/;
const MAX_TEXT = 4000;

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');
const int = (v: unknown): number | undefined => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 1e9 ? v : undefined);
const httpUrl = (v: unknown): string | undefined => (typeof v === 'string' && /^https?:\/\/[^\s]{1,500}$/.test(v) ? v : undefined);

/** A file's JSON as a request, or null when it is not one (bad id, missing title…). */
export function parseRequest(raw: unknown, fileId: string): ApprovalRequest | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const id = str(o.id, 80);
  if (!ID_RE.test(id) || id !== fileId) return null;
  const title = str(o.title, 200).trim();
  if (!title) return null;
  const rawKind = str(o.kind, 40) || 'generic';
  const kind = (APPROVAL_KINDS as readonly string[]).includes(rawKind) ? (rawKind as ApprovalKind) : 'generic';
  const links = Array.isArray(o.links) ? o.links.slice(0, 10).flatMap((l) => {
    const lo = l as Record<string, unknown> | null;
    const href = httpUrl(lo?.href);
    return href ? [{ label: str(lo?.label, 80) || href, href }] : [];
  }) : [];
  const req: ApprovalRequest = {
    id, kind, title, links,
    from: str(o.from, 80) || '알 수 없음',
    mode: str(o.mode, 40) || 'msg',
    detail: str(o.detail, MAX_TEXT),
    createdAt: typeof o.createdAt === 'string' && !Number.isNaN(Date.parse(o.createdAt)) ? o.createdAt : new Date(0).toISOString(),
  };
  if (kind !== rawKind) req.rawKind = rawKind;
  const ht = str(o.humanTitle, 80).trim(), hs = str(o.humanSummary, 200).trim();
  if (ht) req.humanTitle = ht;
  if (hs) req.humanSummary = hs;
  const route = parseRoute(o.route);
  if (route) req.route = route;
  const key = str(o.key, 120).trim();
  if (key) req.key = key;
  const sup = Array.isArray(o.supersedes) ? o.supersedes.filter((x): x is string => typeof x === 'string' && ID_RE.test(x) && x !== id).slice(0, 10) : [];
  if (sup.length) req.supersedes = sup;
  if (o.git && typeof o.git === 'object') {
    const g = o.git as Record<string, unknown>;
    const repo = str(g.repo, 300).trim(), head = str(g.head, 120).trim(), base = str(g.base, 120).trim() || 'main';
    if (repo && head && REF_RE.test(head) && REF_RE.test(base)) req.git = { repo, head, base };
  }
  if (o.pr && typeof o.pr === 'object') {
    const p = o.pr as Record<string, unknown>;
    req.pr = Object.fromEntries(Object.entries({ url: httpUrl(p.url), base: str(p.base, 120) || undefined, head: str(p.head, 120) || undefined, files: int(p.files), additions: int(p.additions), deletions: int(p.deletions) }).filter(([, v]) => v !== undefined));
  }
  if (o.deploy && typeof o.deploy === 'object') {
    const d = o.deploy as Record<string, unknown>;
    req.deploy = Object.fromEntries(Object.entries({ target: str(d.target, 120) || undefined, version: str(d.version, 120) || undefined }).filter(([, v]) => v !== undefined));
  }
  return req;
}

/** msg-boss's 머지 대기 card filed before it carried `git`/`key`: the branch and worktree are in its title and detail. */
const BOSS_MERGE_RE = /^머지 대기 [\d.]+시간: (\S+)$/;
const WORKTREE_RE = /^워크트리: (\S+)$/m;

/** The branch a request waits on: its own `git`, else what an older msg-boss 머지 대기 card says. */
export function gitOf(r: Pick<ApprovalRequest, 'git' | 'from' | 'title' | 'detail'>): ApprovalGit | null {
  if (r.git) return r.git;
  const b = r.from === 'msg-boss' ? BOSS_MERGE_RE.exec(r.title)?.[1] : undefined;
  const w = b ? WORKTREE_RE.exec(r.detail)?.[1] : undefined;
  return b && w && REF_RE.test(b) ? { repo: w, head: b, base: 'main' } : null;
}

/** Which cards are the same work: its own `key`, else one per branch for msg-boss 머지 대기. */
export function keyOf(r: Pick<ApprovalRequest, 'key' | 'git' | 'from' | 'title' | 'detail'>): string | null {
  if (r.key) return r.key;
  const g = r.from === 'msg-boss' ? gitOf(r) : null;
  return g ? `msg-boss:merge:${g.head}` : null;
}

/**
 * Pending cards that are no longer the owner's, with the one-line reason: those another pending card lists in
 * `supersedes`, the older ones of a `key` (the newest stays), and those whose branch `merged` says is in. Pure but
 * for `merged`, which is only asked about cards nothing else expired.
 */
export async function expiredOf(reqs: ApprovalRequest[], merged: (g: ApprovalGit) => Promise<boolean>): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const ids = new Set(reqs.map((r) => r.id));
  const newestFirst = [...reqs].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  for (const r of newestFirst) for (const s of r.supersedes ?? []) if (ids.has(s) && !out.has(s) && !out.has(r.id)) out.set(s, `대체됨: 새 카드 ${r.id}`);
  const seen = new Map<string, string>();
  for (const r of newestFirst) {
    const k = keyOf(r);
    if (!k || out.has(r.id)) continue;
    const newer = seen.get(k);
    if (newer) out.set(r.id, `대체됨: 같은 작업의 새 카드 ${newer}`); else seen.set(k, r.id);
  }
  for (const r of reqs) {
    const g = out.has(r.id) ? null : gitOf(r);
    if (g && (await merged(g).catch(() => false))) out.set(r.id, `머지됨: ${g.head} → ${g.base}`);
  }
  return out;
}

const git = (cwd: string, args: string[]): Promise<{ code: number; out: string }> => new Promise((resolve) => {
  execFile('git', ['-C', cwd, ...args], { timeout: 5000, maxBuffer: 1 << 20 }, (err, stdout) => {
    const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : -1) : 0;
    resolve({ code, out: String(stdout) });
  });
});

/**
 * `head` is in `base`: an ancestor, or every one of its patches is already there (a rebase or cherry-pick merge —
 * `git cherry` shows no `+`). A repo or branch that is gone counts as not merged: the card stays, the 24h fold shows it.
 */
export function gitMerged(home: string): (g: ApprovalGit) => Promise<boolean> {
  return async (g) => {
    const repo = g.repo.startsWith('~/') ? path.join(home, g.repo.slice(2)) : g.repo;
    if (!path.isAbsolute(repo)) return false;
    const anc = await git(repo, ['merge-base', '--is-ancestor', `refs/heads/${g.head}`, `refs/heads/${g.base}`]);
    if (anc.code === 0) return true;
    if (anc.code !== 1) return false;
    const ch = await git(repo, ['cherry', `refs/heads/${g.base}`, `refs/heads/${g.head}`]);
    return ch.code === 0 && ch.out.trim() !== '' && !/^\+/m.test(ch.out);
  };
}

export interface ApprovalsDeps {
  /** `~/.msg` */
  root: string;
  now?: () => Date;
  /** Runs an executor hook (detached); injectable for tests. Default: spawn the file with the decided JSON path. */
  runHook?: (file: string, decidedFile: string) => Promise<void>;
  /** Is a card's branch in its base (expiry). Default: git in the card's repo (gitMerged). */
  merged?: (g: ApprovalGit) => Promise<boolean>;
  /** list() sweeps expired cards at most this often (ms). Default 60 s; 0 = every list. */
  sweepEveryMs?: number;
}

export class ApprovalError extends Error { constructor(readonly status: number, message: string) { super(message); } }

export function approvalPaths(root: string) {
  const base = path.join(root, 'approvals');
  return { pending: path.join(base, 'pending'), decided: path.join(base, 'decided'), superseded: path.join(base, 'superseded'), hooks: path.join(base, 'hooks'), log: path.join(root, 'msg-approvals.log') };
}

const defaultRunHook = (file: string, decided: string): Promise<void> => new Promise((resolve, reject) => {
  const child = spawn(file, [decided], { detached: true, stdio: 'ignore' });
  child.once('error', reject);
  child.once('spawn', () => { child.unref(); resolve(); });
});

export function createApprovals(deps: ApprovalsDeps) {
  const p = approvalPaths(deps.root);
  const now = deps.now ?? (() => new Date());

  const hookFor = async (kind: string): Promise<string | null> => {
    if (!(APPROVAL_KINDS as readonly string[]).includes(kind)) return null;
    const file = path.join(p.hooks, kind);
    try { await fs.access(file, fs.constants.X_OK); return file; } catch { return null; }
  };

  const readDir = async (dir: string, limit: number): Promise<{ raw: unknown; id: string; mtime: number }[]> => {
    let names: string[] = [];
    try { names = (await fs.readdir(dir)).filter((n) => n.endsWith('.json')); } catch { return []; }
    const out = await Promise.all(names.map(async (n) => {
      const file = path.join(dir, n);
      try {
        const [text, st] = await Promise.all([fs.readFile(file, 'utf8'), fs.stat(file)]);
        if (st.size > 256 * 1024) return null;
        return { raw: JSON.parse(text) as unknown, id: n.slice(0, -5), mtime: st.mtimeMs };
      } catch { return null; }
    }));
    return out.filter((x): x is NonNullable<typeof x> => x !== null).sort((a, b) => b.mtime - a.mtime).slice(0, limit);
  };

  const toItem = async (raw: unknown, id: string): Promise<ApprovalItem | null> => {
    const req = parseRequest(raw, id);
    if (!req) return null;
    const locked = approvalLock({ ...req, kind: req.rawKind ?? req.kind });
    const item: ApprovalItem = { ...req, locked, hook: (await hookFor(req.kind)) !== null };
    if (locked) item.lockedLabel = lockedLabelOf(item.mode);
    const d = (raw as { decision?: ApprovalDecision }).decision;
    if (d && (d.status === 'approved' || d.status === 'rejected')) item.decision = d;
    return item;
  };

  const log = async (line: Record<string, unknown>) => {
    await fs.mkdir(path.dirname(p.log), { recursive: true, mode: 0o700 });
    // O_APPEND: lines are only ever added, never rewritten.
    await fs.appendFile(p.log, JSON.stringify(line) + '\n', { mode: 0o600, flag: 'a' });
  };

  const merged = deps.merged ?? gitMerged(os.homedir());
  // a branch's answer is asked at most every 5 minutes (git runs in other repos; list() is polled)
  const mergedCache = new Map<string, { at: number; v: boolean }>();
  const mergedCached = async (g: ApprovalGit): Promise<boolean> => {
    const k = `${g.repo}\0${g.head}\0${g.base}`;
    const hit = mergedCache.get(k);
    if (hit && now().getTime() - hit.at < 5 * 60_000) return hit.v;
    const v = await merged(g);
    mergedCache.set(k, { at: now().getTime(), v });
    return v;
  };
  const sweepEvery = deps.sweepEveryMs ?? 60_000;
  let lastSweep = -Infinity;
  let sweeping: Promise<unknown> | null = null;

  /** Moves one pending card to superseded/ with why (rename first, so a decide racing it finds it gone). */
  const expire = async (id: string, reason: string, action: 'expired' | 'closed' = 'expired', by = 'msg-approvals'): Promise<boolean> => {
    const src = path.join(p.pending, `${id}.json`);
    await fs.mkdir(p.superseded, { recursive: true, mode: 0o700 });
    const claim = path.join(p.superseded, `.${id}.claim`);
    try { await fs.rename(src, claim); } catch { return false; }
    let raw: Record<string, unknown> = {};
    try { raw = JSON.parse(await fs.readFile(claim, 'utf8')) as Record<string, unknown>; } catch { /* kept as it was */ }
    const at = now().toISOString();
    await fs.writeFile(claim, JSON.stringify({ ...raw, expired: { reason, at, by } }, null, 2) + '\n', { mode: 0o600 });
    await fs.rename(claim, path.join(p.superseded, `${id}.json`));
    await log({ ts: at, id, action, from: raw.from, title: raw.title, reason, ...(action === 'closed' ? { by } : {}) });
    return true;
  };

  const sweep = async (): Promise<{ id: string; reason: string }[]> => {
    const reqs = (await readDir(p.pending, 500)).flatMap((x) => {
      const r = parseRequest(x.raw, x.id);
      return r && !(x.raw as { decision?: unknown }).decision ? [r] : [];
    });
    const out: { id: string; reason: string }[] = [];
    for (const [id, reason] of await expiredOf(reqs, mergedCached)) if (await expire(id, reason)) out.push({ id, reason });
    return out;
  };

  return {
    paths: p,
    /** Moves every pending card that is no longer the owner's to superseded/ (see expiredOf). Returns what moved. */
    sweep,
    async list(): Promise<{ pending: ApprovalItem[]; decided: ApprovalItem[] }> {
      if (!sweeping && now().getTime() - lastSweep >= sweepEvery) {
        lastSweep = now().getTime();
        sweeping = sweep().catch(() => []).finally(() => { sweeping = null; });
        await sweeping;
      }
      const [pend, dec] = await Promise.all([readDir(p.pending, 200), readDir(p.decided, 60)]);
      const pending = (await Promise.all(pend.map((x) => toItem(x.raw, x.id)))).filter((x): x is ApprovalItem => !!x && !x.decision);
      pending.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const [marks, autoOn] = await Promise.all([readMarks(deps.root), readAutoApprove(deps.root)]);
      for (const a of pending) if (marks.approvals[a.id] && !a.locked) a.autopilot = marks.approvals[a.id];
      // 자동 승인: the rule on the card's text, unless msg-autopilot read deeper (a merge's diff) and kept it the owner's
      if (autoOn) for (const a of pending) {
        if (a.locked || marks.owner?.[a.id]) continue;
        const v = autoApproveOf(a);
        if (v.auto) a.autoOk = v.label;
      }
      const decided = (await Promise.all(dec.map((x) => toItem(x.raw, x.id)))).filter((x): x is ApprovalItem => !!x && !!x.decision);
      decided.sort((a, b) => (b.decision!.at).localeCompare(a.decision!.at));
      return { pending, decided };
    },
    /**
     * File a request the way scripts/msg-approve.mjs does (same id shape, same fields, .tmp then rename), for things
     * the hub itself must not do: a 다음 작업 draft that asks for a merge, a deploy, a push, a delete or a restart.
     */
    async request(o: { title: string; detail: string; from: string; mode?: string; kind?: ApprovalKind; links?: ApprovalLink[]; route?: RouteVerdict; key?: string; git?: ApprovalGit }): Promise<string> {
      const createdAt = now().toISOString();
      const slug = o.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'req';
      const id = `${createdAt.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}-${slug}`.slice(0, 80);
      const req = { id, from: o.from, mode: o.mode ?? 'msg', kind: o.kind ?? 'generic', title: o.title.slice(0, 200), detail: o.detail.slice(0, 4000), links: o.links ?? [], createdAt, ...(o.route ? { route: o.route } : {}), ...(o.key ? { key: o.key } : {}), ...(o.git ? { git: o.git } : {}) };
      await fs.mkdir(p.pending, { recursive: true, mode: 0o700 });
      const file = path.join(p.pending, `${id}.json`);
      try { await fs.access(file); throw new ApprovalError(409, '같은 요청이 방금 올라갔습니다'); } catch (e) { if (e instanceof ApprovalError) throw e; }
      const tmp = path.join(p.pending, `.${id}.tmp`);
      await fs.writeFile(tmp, JSON.stringify(req, null, 2) + '\n', { mode: 0o600 });
      await fs.rename(tmp, file);
      await log({ ts: createdAt, id, action: 'requested', kind: req.kind, mode: req.mode, from: req.from, title: req.title });
      return id;
    },
    /**
     * Adds a section to a pending request (the 자가 개선 루프's one card a day). False when it is gone, decided, locked,
     * or the detail would pass 4000 chars — then the caller files a new one.
     */
    async append(id: string, o: { title?: string; detail: string }): Promise<boolean> {
      if (!ID_RE.test(id)) return false;
      const file = path.join(p.pending, `${id}.json`);
      let raw: Record<string, unknown>;
      try { raw = JSON.parse(await fs.readFile(file, 'utf8')) as Record<string, unknown>; } catch { return false; }
      const item = await toItem(raw, id);
      if (!item || item.decision || item.locked) return false;
      const detail = `${item.detail}\n\n${o.detail}`;
      if (detail.length > 4000) return false;
      const next = { ...raw, detail, ...(o.title ? { title: o.title.slice(0, 200) } : {}) };
      const tmp = path.join(p.pending, `.${id}.tmp`);
      await fs.writeFile(tmp, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 });
      try { await fs.access(file); } catch { return false; } // decided meanwhile: do not resurrect it
      await fs.rename(tmp, file);
      await log({ ts: now().toISOString(), id, action: 'appended', from: item.from, title: next.title });
      return true;
    },
    /**
     * 치우기 from the 개요: the owner puts a pending card away. It moves to superseded/ like an expired one (nothing is
     * decided, the file is kept) and `unshelve` moves it back. False when it is not pending.
     */
    async shelve(id: string, reason: string): Promise<boolean> {
      if (!ID_RE.test(id)) return false;
      return expire(id, reason);
    },
    /** 되돌리기: a card put away (or expired) back to pending/, without its `expired` mark. False when there is none. */
    async unshelve(id: string): Promise<boolean> {
      if (!ID_RE.test(id)) return false;
      const src = path.join(p.superseded, `${id}.json`);
      const claim = path.join(p.superseded, `.${id}.claim`);
      try { await fs.rename(src, claim); } catch { return false; }
      let raw: Record<string, unknown> = {};
      try { raw = JSON.parse(await fs.readFile(claim, 'utf8')) as Record<string, unknown>; } catch { /* moved back as it was */ }
      const rest = Object.fromEntries(Object.entries(raw).filter(([k]) => k !== 'expired'));
      await fs.writeFile(claim, JSON.stringify(rest, null, 2) + '\n', { mode: 0o600 });
      await fs.mkdir(p.pending, { recursive: true, mode: 0o700 });
      await fs.rename(claim, path.join(p.pending, `${id}.json`));
      // the sweep must not put it straight back for the same reason before the owner looks again
      lastSweep = now().getTime();
      await log({ ts: now().toISOString(), id, action: 'restored', from: rest.from, title: rest.title });
      return true;
    },
    /**
     * Closes one pending card whose work is already done (its branch is merged), as "closed" in the log and moved to
     * superseded/ — never as approved: nobody approved it, and no hook or resume may run for it.
     */
    close: (id: string, reason: string, by: string): Promise<boolean> => (ID_RE.test(id) ? expire(id, reason, 'closed', by) : Promise.resolve(false)),
    /** 자동 처리: one line on a decided card saying what came of it. False when it is not decided. */
    async setResult(id: string, result: string): Promise<boolean> {
      if (!ID_RE.test(id)) return false;
      const file = path.join(p.decided, `${id}.json`);
      let raw: { decision?: ApprovalDecision } & Record<string, unknown>;
      try { raw = JSON.parse(await fs.readFile(file, 'utf8')) as typeof raw; } catch { return false; }
      if (!raw.decision) return false;
      const tmp = path.join(p.decided, `.${id}.result.tmp`);
      await fs.writeFile(tmp, JSON.stringify({ ...raw, decision: { ...raw.decision, result: result.slice(0, 300) } }, null, 2) + '\n', { mode: 0o600 });
      await fs.rename(tmp, file);
      await log({ ts: now().toISOString(), id, action: 'result', by: raw.decision.by, result: result.slice(0, 300) });
      return true;
    },
    /** Approve or reject one pending request. 404 gone, 403 locked, 409 decided meanwhile. */
    async decide(id: string, status: 'approved' | 'rejected', note: string, by: string): Promise<ApprovalItem> {
      if (!ID_RE.test(id)) throw new ApprovalError(400, '잘못된 요청 id');
      const src = path.join(p.pending, `${id}.json`);
      let raw: unknown;
      try { raw = JSON.parse(await fs.readFile(src, 'utf8')); } catch { throw new ApprovalError(404, '대기 중인 요청이 없습니다'); }
      const item = await toItem(raw, id);
      if (!item) throw new ApprovalError(422, '요청 파일 형식이 올바르지 않습니다');
      if (item.locked) {
        await log({ ts: now().toISOString(), id, action: 'refused', want: status, reason: item.locked, by });
        throw new ApprovalError(403, `${LOCKED_LABEL} · ${item.locked}`);
      }
      await fs.mkdir(p.decided, { recursive: true, mode: 0o700 });
      const dst = path.join(p.decided, `${id}.json`);
      // Claim it: the rename is atomic, so two deciders never both win (the loser finds the pending file gone).
      const claim = path.join(p.decided, `.${id}.claim`);
      try { await fs.rename(src, claim); } catch { throw new ApprovalError(409, '이미 처리된 요청입니다'); }
      const hookFile = status === 'approved' ? await hookFor(item.kind) : null;
      const decision: ApprovalDecision = { status, by, at: now().toISOString(), note: note.slice(0, 1000), hook: hookFile ? 'launched' : 'none' };
      const out = { ...(raw as object), decision };
      await fs.writeFile(claim, JSON.stringify(out, null, 2) + '\n', { mode: 0o600 });
      await fs.rename(claim, dst);
      if (hookFile) {
        try { await (deps.runHook ?? defaultRunHook)(hookFile, dst); } catch { decision.hook = 'failed'; await fs.writeFile(dst, JSON.stringify({ ...(raw as object), decision }, null, 2) + '\n', { mode: 0o600 }); }
      }
      await log({ ts: decision.at, id, action: status, kind: item.kind, mode: item.mode, from: item.from, title: item.title, note: decision.note, by, hook: decision.hook });
      return { ...item, decision };
    },
  };
}

export type ApprovalsService = ReturnType<typeof createApprovals>;
