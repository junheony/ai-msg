import fs from 'node:fs/promises';
import path from 'node:path';
import { agentTokens, scrubAgent } from '../../shared/human-text';
import { readMarks } from '../hub/controls/autopilot-marks';
import { approvalPaths, keyOf, parseRequest, type ApprovalRequest } from '../hub/controls/approvals';
import { approvalLock } from '../hub/controls/guard';
import { firstLine, type PushPayload } from './PushNotifier';

const TITLE_MAX = 60;
const BODY_MAX = 140;
/** From this many new cards in one scan, one 「정하실 일 N건」 push replaces the single ones. */
export const BUNDLE_FROM = 3;
const GENERIC_TITLE = '정하실 일이 올라왔어요';
const GENERIC_BODY = '승인함을 열어 확인해 주세요';
const SEEN_KEEP = 2000;

const clip = (s: string, max: number): string => {
  const t = s.trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

/** What never goes into a lock-screen line: a home/temp path, a long hex hash, an API-key-looking string. */
const PATH_RE = /(?:~|\/(?:home|Users|root|tmp|etc|var|opt))\/\S*/g;
const SECRET_RE = /\b(?:sk|pk|rk|ghp|gho|xox[bap])[-_][A-Za-z0-9_-]{6,}|\b[0-9a-fA-F]{32,}\b|\bBearer\s+\S+/g;
const UNSAFE_LEFT = /\/(?:home|Users|root)\b|\b(?:sk|pk|ghp)[-_]\w|\b[0-9a-fA-F]{32,}\b/;

/** One line a person can read on a lock screen: as is when it has no agent token, else scrubbed, else `fallback`. */
export function plainLine(text: string | null | undefined, fallback: string): string {
  if (!text) return fallback;
  const t = text.replace(PATH_RE, ' ').replace(SECRET_RE, ' ').replace(/\s{2,}/g, ' ').trim();
  const out = agentTokens(t).length === 0 ? t : scrubAgent(t);
  return out && !UNSAFE_LEFT.test(out) ? out : fallback;
}

/** A card as one push (pure). A locked one (trading/quant: the hub cannot decide it) reads 「확인만」. */
export function approvalPayload(c: ApprovalRequest): PushPayload {
  const readOnly = approvalLock({ ...c, kind: c.rawKind ?? c.kind }) !== null;
  const title = clip(plainLine(c.humanTitle || c.title, GENERIC_TITLE), TITLE_MAX);
  const summary = plainLine(firstLine(c.humanSummary ?? ''), '');
  const body = readOnly ? `확인만 · ${summary || '읽어 보시면 돼요'}` : summary || GENERIC_BODY;
  return { kind: 'approval', title, body: clip(body, BODY_MAX), sessionId: null, tag: `approval-${c.id}` };
}

/** New cards → pushes (pure): up to two singles, three or more one bundle. */
export function selectApprovalPushes(fresh: ApprovalRequest[]): PushPayload[] {
  if (fresh.length === 0) return [];
  if (fresh.length < BUNDLE_FROM) return fresh.map(approvalPayload);
  const decide = fresh.filter((c) => approvalLock({ ...c, kind: c.rawKind ?? c.kind }) === null).length;
  const body = decide === fresh.length ? '승인함을 열어 확인해 주세요' : `그중 ${fresh.length - decide}건은 확인만 하시면 돼요`;
  return [{ kind: 'approval', title: `정하실 일 ${fresh.length}건`, body, sessionId: null, tag: 'approval-bundle' }];
}

/** Every owner-facing pending card (autopilot's own and decided ones are not 정하실 일). */
export async function readPendingCards(root: string): Promise<ApprovalRequest[]> {
  const dir = approvalPaths(root).pending;
  let names: string[] = [];
  try { names = (await fs.readdir(dir)).filter((n) => n.endsWith('.json')); } catch { return []; }
  const marks = await readMarks(root);
  const out = await Promise.all(names.map(async (n) => {
    try {
      const file = path.join(dir, n);
      if ((await fs.stat(file)).size > 256 * 1024) return null;
      const raw = JSON.parse(await fs.readFile(file, 'utf8')) as { decision?: unknown };
      const id = n.slice(0, -5);
      return raw.decision || marks.approvals[id] ? null : parseRequest(raw, id);
    } catch { return null; }
  }));
  return out.filter((c): c is ApprovalRequest => c !== null).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/**
 * Rings once per NEW pending card. The first scan only records what is already there (a restart rings nothing). A card
 * replacing one already seen (same `key`, or listing it in `supersedes`) is silent. A failing read or send never throws.
 */
export class ApprovalPushWatch {
  private seen: Set<string> | null = null;
  private readonly keys = new Set<string>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private busy = false;

  constructor(private readonly o: { read: () => Promise<ApprovalRequest[]>; sendPush: (p: PushPayload) => void; everyMs?: number }) {}

  async scan(): Promise<number> {
    if (this.busy) return 0;
    this.busy = true;
    try {
      const cards = await this.o.read();
      const first = this.seen === null;
      const seen = this.seen ?? new Set<string>();
      const fresh: ApprovalRequest[] = [];
      for (const c of cards) {
        if (seen.has(c.id)) continue;
        const key = keyOf(c);
        const replaces = (key !== null && this.keys.has(key)) || (c.supersedes ?? []).some((id) => seen.has(id));
        seen.add(c.id);
        if (key !== null) this.keys.add(key);
        if (!first && !replaces) fresh.push(c);
      }
      if (seen.size > SEEN_KEEP) for (const id of [...seen].slice(0, seen.size - SEEN_KEEP)) seen.delete(id);
      this.seen = seen;
      for (const p of selectApprovalPushes(fresh)) { try { this.o.sendPush(p); } catch { /* a push failure never stops the watch */ } }
      return fresh.length;
    } catch {
      return 0;
    } finally {
      this.busy = false;
    }
  }

  start(): void {
    if (this.timer) return;
    void this.scan();
    this.timer = setInterval(() => { void this.scan(); }, this.o.everyMs ?? 30_000);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
