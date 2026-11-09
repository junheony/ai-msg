/**
 * The org loop's state, for the 개요's 운영 고리 (BRIEF23 addendum). The loop lives outside this repo and writes its own
 * files (its SCHEMA.md is the authority): a snapshot, today's plan, a disk queue, a grades log and a memory file. This
 * only reads them, on every GET, capped in size; a missing or broken file is null, never an error, so the map can say
 * 연결 안 됨 for that role. Paths and process ids are cut out of every line of text before it leaves the server.
 */
import fs from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import path from 'node:path';
import { ORG_EMPTY, type OrgGradeRow, type OrgJob, type OrgPlan, type OrgSnapshot, type OrgVerdict } from '../../shared/org-types';

export const ORG_PREFIX = '/api/hub/org';
const MAX_JSON = 256_000;
const MAX_TAIL = 512_000;
const QUEUES = ['ready', 'running', 'done', 'waiting_quota'] as const;
const VERDICTS: readonly OrgVerdict[] = ['pass', 'fail', 'blocked_ok', 'needs_owner'];

export const orgDir = (home: string): string => process.env.MSG_ORG_DIR ?? path.join(home, 'msg-org');

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : null);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const when = (v: unknown): string | null => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : null);

const SCRIPT = /\/[\w-]+\.(?:sh|py|ts|js|mjs|cjs)$/;

/** Words for the owner: a path becomes what it is (보고서, 지시서, 다른 디스크, 폴더), a pid goes, file words are said in Korean. */
export function clean(s: string): string {
  return s
    .replace(/`/g, '')
    .replace(/(?:~|\/home\/[^\s/]+|\/(?:mnt|tmp|var|etc|usr|opt|srv))\/[^\s,)」]*/g, (p) =>
      /REPORT\.md$/.test(p) ? '보고서' : /BRIEF\.md$/.test(p) ? '지시서' : /^\/mnt\//.test(p) ? '다른 디스크'
        // a script is named by its own name ("refresh.sh"), so the goal still says what fails ("폴더가 exit 1로…" did not)
        : SCRIPT.test(p) ? p.slice(p.lastIndexOf('/') + 1) : '폴더')
    // a script name and its particle are one word: "refresh.sh 가" → "refresh.sh가"
    .replace(/(\b[\w-]+\.(?:sh|py|ts|js|mjs|cjs)) (이|가|의|을|를|은|는|에|와|과)(?=\s|$)/g, '$1$2')
    .replace(/(^|\s)\/(?=\s)/g, '$1루트')
    .replace(/\s*\bpid\s*\d+/gi, '').replace(/\(\s*\)/g, '')
    .replace(/\bSTATUS 줄/g, '끝줄').replace(/\bDONE\/BLOCKED\b/g, '완료·막힘').replace(/\bREPORT\b/g, '보고서').replace(/\bBRIEF\b/g, '지시서')
    .replace(/(보고서|지시서|폴더|디스크) (의|에|를|은|는|가)(?=\s|$)/g, '$1$2')
    .replace(/폴더(?:, 폴더)+/g, '폴더 여러 곳')
    .replace(/\s+([,.)])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

async function readJson(file: string): Promise<unknown> {
  try {
    const st = await fs.stat(file);
    if (!st.isFile() || st.size > MAX_JSON) return null;
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch { return null; }
}

async function readTail(file: string): Promise<string | null> {
  let fh: fs.FileHandle | null = null;
  try {
    fh = await fs.open(file, 'r');
    const { size } = await fh.stat();
    const len = Math.min(size, MAX_TAIL);
    const buf = Buffer.alloc(len);
    await fh.read(buf, 0, len, size - len);
    const text = buf.toString('utf8');
    return size > len ? text.slice(text.indexOf('\n') + 1) : text;
  } catch { return null; } finally { await fh?.close(); }
}

const todayKst = (now: number) => new Date(now + 9 * 3_600_000).toISOString().slice(0, 10);

function planOf(v: unknown): OrgPlan | null {
  const p = obj(v);
  if (!p || !Array.isArray(p.items)) return null;
  return {
    at: when(p.generated_at), date: str(p.date), engine: str(p.engine), summary: clean(str(p.summary)),
    items: p.items.map(obj).filter((x): x is Obj => !!x).slice(0, 20).map((x) => ({ goal: clean(str(x.goal)), engine: str(x.engine), autonomous: str(x.owner_gate) === '자율' })),
    ownerCards: (Array.isArray(p.owner_cards) ? p.owner_cards : []).map(obj).filter((x): x is Obj => !!x && !!str(x.title)).slice(0, 6).map((x) => ({ title: clean(str(x.title)), why: clean(str(x.why)) })),
  };
}

function jobOf(v: unknown, state: OrgJob['state']): OrgJob | null {
  const j = obj(v);
  if (!j || !str(j.id)) return null;
  const g = str(j.grade) as OrgVerdict;
  return {
    id: str(j.id), goal: clean(str(j.goal)), engine: str(j.engine) || str(j.engine_hint), state,
    queuedAt: when(j.queued_at), startedAt: when(j.started_at), finishedAt: when(j.finished_at), grade: VERDICTS.includes(g) ? g : null,
  };
}

function gradesOf(text: string): OrgGradeRow[] {
  const rows: OrgGradeRow[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const g = obj(JSON.parse(line));
      const verdict = str(g?.verdict) as OrgVerdict;
      const at = when(g?.ts);
      if (!g || !at || !VERDICTS.includes(verdict)) continue;
      rows.push({ at, job: str(g.job), verdict, score: num(g.score), lessons: (Array.isArray(g.lessons) ? g.lessons : []).map((l) => clean(str(l))).filter(Boolean).slice(0, 6) });
    } catch { /* a torn last line while the grader writes */ }
  }
  return rows.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 60);
}

/** The bullets under `## 교훈` in the memory file; the "(아직 없음)" placeholder is none. */
export function lessonsOf(md: string): string[] {
  const m = /^##\s*교훈\s*$([\s\S]*?)(?=^##\s|(?![\s\S]))/m.exec(md);
  if (!m) return [];
  return m[1]!.split('\n').map((l) => /^\s*[-*]\s+(.*)$/.exec(l)?.[1]?.trim() ?? '').filter((l) => l && !/^\(.*없음.*\)$/.test(l)).map(clean).filter(Boolean).slice(0, 20);
}

export interface OrgService { get(): Promise<OrgSnapshot> }

export function createOrgService(root: string, clock: () => number = Date.now): OrgService {
  return {
    async get() {
      const state = obj(await readJson(path.join(root, 'state.json')));
      if (!state) return ORG_EMPTY;
      const date = str(state.date) || todayKst(clock());
      const planFile = path.join(root, 'plan', `${date}.json`);
      const [plan, gradesText, memory, ...queues] = await Promise.all([
        readJson(planFile).then(planOf),
        readTail(path.join(root, 'memory', 'grades.jsonl')),
        readTail(path.join(root, 'memory', 'MEMORY.md')),
        ...QUEUES.map(async (q) => {
          const dir = path.join(root, 'queue', q);
          let names: string[];
          try { names = (await fs.readdir(dir)).filter((n) => n.endsWith('.json')).sort().reverse(); } catch { return null; }
          const jobs = (await Promise.all(names.slice(0, 40).map((n) => readJson(path.join(dir, n))))).map((v) => jobOf(v, q)).filter((j): j is OrgJob => !!j);
          return { count: names.length, jobs };
        }),
      ]);
      const [ready, running, done, waiting] = queues;
      const b = obj(state.budgets);
      const t = (j: OrgJob) => Date.parse(j.finishedAt ?? j.startedAt ?? j.queuedAt ?? '') || 0;
      return {
        linked: true,
        updatedAt: when(state.updated_at),
        plan,
        queue: queues.every((q) => q === null) ? null : { ready: ready?.count ?? 0, running: running?.count ?? 0, done: done?.count ?? 0, waitingQuota: waiting?.count ?? 0 },
        budgets: b ? { maxConcurrent: num(b.max_concurrent), maxJobsPerDay: num(b.max_jobs_per_day), startedToday: num(b.jobs_started_today) } : null,
        jobs: queues.flatMap((q) => q?.jobs ?? []).sort((x, y) => t(y) - t(x)).slice(0, 40),
        grades: gradesText === null ? null : gradesOf(gradesText),
        lessons: memory === null ? null : lessonsOf(memory),
      };
    },
  };
}

export async function serveOrg(service: OrgService, method: string | undefined, res: ServerResponse): Promise<void> {
  res.setHeader('Allow', 'GET');
  const send = (status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  if (method !== 'GET') { send(405, { error: 'method not allowed' }); return; }
  send(200, await service.get().catch(() => ORG_EMPTY));
}
