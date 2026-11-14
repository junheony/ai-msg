// Branches the autopilot must not merge: the owner's "머지 금지 / 미리보기만 / 오너 승인" marks.
//   - a mark in the job's BRIEF (the rules footer MSG appends is not the owner's words) or REPORT
//   - WIP in a commit subject
//   - ~/.msg/autopilot/hold.json: { "branches": { "<branch>": "<why>" } } (the explicit list)
// A held branch is never rebased, tested or merged; it gets one 「머지 승인 필요」 card, never two.
import fs from 'node:fs/promises';
import path from 'node:path';

const RULES_MARKER_RE = /^.*MSG 다음 작업이 붙임.*$/m;
/** Words that put a branch on hold wherever they stand in the BRIEF or REPORT. */
const PHRASE_RE = /머지\s*(?:는\s*)?금지|배포\s*(?:는\s*)?금지|미리보기\s*만|오너\s*승인|NEEDS_APPROVAL/;
const WIP_RE = /\bWIP\b/;
/** BLOCKED only as a STATUS line: the footer and the rules text say "STATUS: DONE 또는 STATUS: BLOCKED" about every job. */
const STATUS_BLOCKED_RE = /^\s*(?:\*\*)?STATUS\s*:\s*BLOCKED\b/im;

/** The first hold mark in the job's texts and the branch's commit subjects, or null. */
export function holdMark(o: { brief?: string; report?: string; subjects?: string }): string | null {
  const brief = (o.brief ?? '').split(RULES_MARKER_RE)[0] ?? '';
  const report = o.report ?? '';
  const b = PHRASE_RE.exec(brief);
  if (b) return `BRIEF "${b[0]}"`;
  const r = PHRASE_RE.exec(report);
  if (r) return `REPORT "${r[0]}"`;
  if (STATUS_BLOCKED_RE.test(report)) return 'REPORT STATUS: BLOCKED';
  if (WIP_RE.test(report)) return 'REPORT "WIP"';
  const s = (o.subjects ?? '').split('\n').find((l) => WIP_RE.test(l));
  if (s) return `커밋 제목 WIP (${s.slice(0, 60)})`;
  return null;
}

export const holdFile = (home: string): string => path.join(home, '.msg', 'autopilot', 'hold.json');

/** branch → why, from hold.json; a missing or torn file holds nothing. */
export async function readHold(home: string): Promise<Record<string, string>> {
  try {
    const j = JSON.parse(await fs.readFile(holdFile(home), 'utf8')) as { branches?: unknown };
    const b = j.branches;
    if (Array.isArray(b)) return Object.fromEntries(b.filter((x): x is string => typeof x === 'string').map((x) => [x, 'hold.json']));
    if (b && typeof b === 'object') return Object.fromEntries(Object.entries(b as Record<string, unknown>).map(([k, v]) => [k, typeof v === 'string' && v ? v : 'hold.json']));
  } catch { /* none */ }
  return {};
}

export interface Released { why: string; at: string; by: string; head: string }

/** branch → the owner's 「머지 승인」 (hold.json `released`), each bound to the head the owner saw. */
export async function readReleased(home: string): Promise<Record<string, Released>> {
  try {
    const r = (JSON.parse(await fs.readFile(holdFile(home), 'utf8')) as { released?: unknown }).released;
    if (!r || typeof r !== 'object' || Array.isArray(r)) return {};
    const out: Record<string, Released> = {};
    for (const [k, v] of Object.entries(r as Record<string, Partial<Released>>)) {
      if (v && typeof v.head === 'string' && /^[0-9a-f]{7,40}$/.test(v.head)) out[k] = { why: String(v.why ?? ''), at: String(v.at ?? ''), by: String(v.by ?? ''), head: v.head };
    }
    return out;
  } catch { return {}; }
}

/**
 * The owner's 「머지 승인」 from the 개요: the branch's hold.json entry moves to `released` (moved, never deleted) with
 * the head it was approved at. The next autopilot tick merges it through the usual test → build → ff path; a new
 * commit on the branch after this needs a new approval. Written tmp + rename so a reader never sees half a file.
 */
export async function releaseHold(home: string, branch: string, o: { by: string; head: string; now?: Date }): Promise<Released> {
  const file = holdFile(home);
  let j: Record<string, unknown> = {};
  try { j = JSON.parse(await fs.readFile(file, 'utf8')) as Record<string, unknown>; } catch { /* a first hold.json */ }
  if (!j || typeof j !== 'object' || Array.isArray(j)) j = {};
  const raw = j.branches;
  let branches: Record<string, unknown> = {};
  if (Array.isArray(raw)) branches = Object.fromEntries(raw.filter((x): x is string => typeof x === 'string').map((x) => [x, 'hold.json']));
  else if (raw && typeof raw === 'object') branches = { ...(raw as Record<string, unknown>) };
  const why = typeof branches[branch] === 'string' && branches[branch] ? String(branches[branch]) : '표식(BRIEF·REPORT)';
  delete branches[branch];
  const released = j.released && typeof j.released === 'object' && !Array.isArray(j.released) ? { ...(j.released as Record<string, unknown>) } : {};
  const rec: Released = { why, at: (o.now ?? new Date()).toISOString(), by: o.by, head: o.head };
  released[branch] = rec;
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, JSON.stringify({ ...j, branches, released }, null, 2) + '\n');
  await fs.rename(tmp, file);
  return rec;
}
