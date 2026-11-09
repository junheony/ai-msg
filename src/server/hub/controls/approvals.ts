/**
 * 승인함: approval requests any bot, agent or script on this server files as one JSON file in
 * `~/.msg/approvals/pending/<id>.json` (scripts/msg-approve does it for you). The owner decides in the hub; the file
 * moves to `decided/<id>.json` with who/when/note, and one line goes to the append-only `~/.msg/msg-approvals.log`
 * (never a trading ledger). Deciding only records the decision — unless an executor hook is configured for the
 * kind (`~/.msg/approvals/hooks/<kind>`), nothing is merged or deployed. Locked requests (guard.ts) cannot be decided.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { readMarks } from './autopilot-marks';
import { approvalLock, LOCKED_LABEL } from './guard';
import { RISK_LABEL, type Risk } from './next';
import { ROUTE_ENGINES, ROUTE_KINDS, type RouteVerdict } from './router';

export const APPROVAL_KINDS = ['generic', 'pr-merge', 'deploy'] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];

export interface ApprovalLink { label: string; href: string }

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

export interface ApprovalDecision { status: 'approved' | 'rejected'; by: string; at: string; note: string; hook: 'none' | 'launched' | 'failed' }

export interface ApprovalItem extends ApprovalRequest {
  /** Why the hub may not decide it (QUANT/해당 채팅에서만 승인), null = the owner may decide here. */
  locked: string | null;
  lockedLabel?: string;
  decision?: ApprovalDecision;
  /** An executor hook exists for this kind (approve would run it); false = decision is only recorded. */
  hook: boolean;
  /** msg-autopilot is shipping it under the owner's standing MSG merge approval: not a 정하실 일 (autopilot-marks.ts). */
  autopilot?: string;
}

export const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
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
  const route = parseRoute(o.route);
  if (route) req.route = route;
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

export interface ApprovalsDeps {
  /** `~/.msg` */
  root: string;
  now?: () => Date;
  /** Runs an executor hook (detached); injectable for tests. Default: spawn the file with the decided JSON path. */
  runHook?: (file: string, decidedFile: string) => Promise<void>;
}

export class ApprovalError extends Error { constructor(readonly status: number, message: string) { super(message); } }

export function approvalPaths(root: string) {
  const base = path.join(root, 'approvals');
  return { pending: path.join(base, 'pending'), decided: path.join(base, 'decided'), hooks: path.join(base, 'hooks'), log: path.join(root, 'msg-approvals.log') };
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
    if (locked) item.lockedLabel = LOCKED_LABEL;
    const d = (raw as { decision?: ApprovalDecision }).decision;
    if (d && (d.status === 'approved' || d.status === 'rejected')) item.decision = d;
    return item;
  };

  const log = async (line: Record<string, unknown>) => {
    await fs.mkdir(path.dirname(p.log), { recursive: true, mode: 0o700 });
    // O_APPEND: lines are only ever added, never rewritten.
    await fs.appendFile(p.log, JSON.stringify(line) + '\n', { mode: 0o600, flag: 'a' });
  };

  return {
    paths: p,
    async list(): Promise<{ pending: ApprovalItem[]; decided: ApprovalItem[] }> {
      const [pend, dec] = await Promise.all([readDir(p.pending, 200), readDir(p.decided, 30)]);
      const pending = (await Promise.all(pend.map((x) => toItem(x.raw, x.id)))).filter((x): x is ApprovalItem => !!x && !x.decision);
      pending.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const marks = await readMarks(deps.root);
      for (const a of pending) if (marks.approvals[a.id] && !a.locked) a.autopilot = marks.approvals[a.id];
      const decided = (await Promise.all(dec.map((x) => toItem(x.raw, x.id)))).filter((x): x is ApprovalItem => !!x && !!x.decision);
      decided.sort((a, b) => (b.decision!.at).localeCompare(a.decision!.at));
      return { pending, decided };
    },
    /**
     * File a request the way scripts/msg-approve.mjs does (same id shape, same fields, .tmp then rename), for things
     * the hub itself must not do: a 다음 작업 draft that asks for a merge, a deploy, a push, a delete or a restart.
     */
    async request(o: { title: string; detail: string; from: string; mode?: string; kind?: ApprovalKind; links?: ApprovalLink[]; route?: RouteVerdict }): Promise<string> {
      const createdAt = now().toISOString();
      const slug = o.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'req';
      const id = `${createdAt.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}-${slug}`.slice(0, 80);
      const req = { id, from: o.from, mode: o.mode ?? 'msg', kind: o.kind ?? 'generic', title: o.title.slice(0, 200), detail: o.detail.slice(0, 4000), links: o.links ?? [], createdAt, ...(o.route ? { route: o.route } : {}) };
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
