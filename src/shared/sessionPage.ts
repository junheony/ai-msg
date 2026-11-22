import type { ProjectEntry, SessionEntry } from './session-types';

/**
 * 가벼운 세션 목록: hello / index / /api/bootstrap carry only what the sidebar shows first — the pinned sessions, the
 * newest SLIM_RECENT ordinary ones, the newest SLIM_AUTO of 자동 실행 and SLIM_ARCHIVED of the owner's own 보관 —
 * and `ListCounts` for the folded groups. The rest comes page by page from GET /api/sessions/page (sessionPage) when
 * a group is opened, a title is searched, or a session is opened by id. Server and UI share these predicates, so a
 * group's count and its rows come from the same set.
 */
export const SLIM_RECENT = 200;
export const SLIM_AUTO = 100;
export const SLIM_ARCHIVED = 100;
export const PAGE_DEFAULT = 100;
export const PAGE_MAX = 300;

/** Codex exec and Grok headless runs: folded under 자동 실행 (the sidebar's isAutomatedSession). */
export const isAutomated = (s: { codexExec?: boolean; autoRun?: boolean }): boolean => s.codexExec === true || s.autoRun === true;

export type SessionGroup = 'auto' | 'archived' | 'all';

/** Whether `s` belongs to `group`: 자동 실행 = automated, not archived, not pinned; 보관됨 = archived (60일 or by hand); all = any. */
export function inGroup(group: SessionGroup, s: SessionEntry, pinned: ReadonlySet<string>): boolean {
  if (group === 'archived') return !!s.archived;
  if (group === 'auto') return isAutomated(s) && !s.archived && !pinned.has(s.sessionId);
  return true;
}

/** Totals over the whole index (not just what a slim list carries): `total` sessions, `auto` (자동 실행), `archived` (보관됨). */
export type ListCounts = { total: number; auto: number; archived: number };

type Row = { s: SessionEntry; p: ProjectEntry };

/** Every session once (the first project listing it), newest first. */
function rowsOf(projects: readonly ProjectEntry[]): Row[] {
  const seen = new Set<string>();
  const rows: Row[] = [];
  for (const p of projects) for (const s of p.sessions) if (!seen.has(s.sessionId)) { seen.add(s.sessionId); rows.push({ s, p }); }
  return rows.sort((a, b) => b.s.lastModified - a.s.lastModified);
}

/** `rows` back into projects (in the order the projects came, sessions newest first); `keepEmpty`: projects to keep with no rows. */
function regroup(projects: readonly ProjectEntry[], rows: readonly Row[], keepEmpty: (p: ProjectEntry) => boolean = () => false): ProjectEntry[] {
  const by = new Map<ProjectEntry, SessionEntry[]>();
  for (const r of rows) { const l = by.get(r.p) ?? []; l.push(r.s); by.set(r.p, l); }
  return projects.flatMap((p) => {
    const sessions = by.get(p);
    if (sessions) return [{ ...p, sessions: sessions.sort((x, y) => y.lastModified - x.lastModified) }];
    return keepEmpty(p) ? [{ ...p, sessions: [] }] : [];
  });
}

export function listCounts(projects: readonly ProjectEntry[], pins: readonly string[]): ListCounts {
  const pinned = new Set(pins);
  let total = 0, auto = 0, archived = 0;
  for (const { s } of rowsOf(projects)) {
    total++;
    if (inGroup('auto', s, pinned)) auto++;
    if (s.archived) archived++;
  }
  return { total, auto, archived };
}

/** The slim list: see the top of this file. Pinned folders and folders with no sessions (폴더 열기) stay. */
export function slimProjects(projects: readonly ProjectEntry[], pins: readonly string[]): { projects: ProjectEntry[]; counts: ListCounts } {
  const pinned = new Set(pins);
  const rows = rowsOf(projects);
  let recent = 0, auto = 0, archived = 0;
  const kept = rows.filter(({ s }) => {
    if (pinned.has(s.sessionId)) return true;
    if (s.archived) return !s.aged && archived++ < SLIM_ARCHIVED;
    if (isAutomated(s)) return auto++ < SLIM_AUTO;
    return recent++ < SLIM_RECENT;
  });
  return { projects: regroup(projects, kept, (p) => p.pinned || p.sessions.length === 0), counts: listCounts(projects, pins) };
}

export type PageQuery = { group: SessionGroup; q?: string; id?: string; offset: number; limit: number };
export type SessionPage = { projects: ProjectEntry[]; total: number; offset: number; next: number | null };

/** One page of a group (newest first), title-filtered by `q` (case-insensitive) or just the session `id`. */
export function sessionPage(projects: readonly ProjectEntry[], pins: readonly string[], query: PageQuery): SessionPage {
  const pinned = new Set(pins);
  const q = query.q?.trim().toLowerCase() ?? '';
  const match = rowsOf(projects).filter(({ s }) => (query.id ? s.sessionId === query.id : inGroup(query.group, s, pinned) && (!q || s.title.toLowerCase().includes(q))));
  const offset = Math.max(0, query.offset);
  const limit = Math.min(PAGE_MAX, Math.max(1, query.limit));
  const page = match.slice(offset, offset + limit);
  return { projects: regroup(projects, page), total: match.length, offset, next: offset + page.length < match.length ? offset + page.length : null };
}

/** `extra` (pages loaded on demand) laid under `base` (the latest slim list): base's copy of a session wins; a project only in `extra` is appended. */
export function mergeProjects(base: readonly ProjectEntry[], extra: readonly ProjectEntry[]): ProjectEntry[] {
  if (!extra.length) return base as ProjectEntry[];
  const have = new Set<string>();
  for (const p of base) for (const s of p.sessions) have.add(s.sessionId);
  const add = new Map<string, SessionEntry[]>();
  const extraProjects = new Map<string, ProjectEntry>();
  for (const p of extra) {
    for (const s of p.sessions) {
      if (have.has(s.sessionId)) continue;
      have.add(s.sessionId);
      const l = add.get(p.cwd) ?? [];
      l.push(s);
      add.set(p.cwd, l);
      if (!extraProjects.has(p.cwd)) extraProjects.set(p.cwd, p);
    }
  }
  if (!add.size) return base as ProjectEntry[];
  const out = base.map((p) => {
    const more = add.get(p.cwd);
    if (!more) return p;
    add.delete(p.cwd);
    return { ...p, sessions: [...p.sessions, ...more].sort((x, y) => y.lastModified - x.lastModified) };
  });
  for (const [cwd, sessions] of add) out.push({ ...extraProjects.get(cwd)!, sessions: sessions.sort((x, y) => y.lastModified - x.lastModified) });
  return out;
}
