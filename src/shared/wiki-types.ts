/** 위키 탭: the team handoff wiki (~/wiki, markdown only), as the page reads it. Everything here is already redacted. */
export interface WikiDocMeta {
  /** Path under the wiki root, `/`-separated, always ending in .md. */
  path: string;
  title: string;
  /** Top-level folder, or '' for a file at the root. */
  folder: string;
  /** File change time, ms since epoch. */
  mtime: number;
  size: number;
  /** The page's own `updated: YYYY-MM-DD` line, when it has one. */
  updated: string | null;
}
export interface WikiRecent { path: string; at: string; line: string }
export interface WikiPin { path: string; label: string }
/** One open decision the owner has not answered (from the open-decisions page). */
export interface WikiOpenDecision { n: number; text: string; area: string }
/** One decision that was settled (from the decisions page), newest first. */
export interface WikiSettled { date: string; text: string }
export interface WikiIndex {
  file: 'ok' | 'missing';
  docs: WikiDocMeta[];
  recent: WikiRecent[];
  pinned: WikiPin[];
  openDecisions: WikiOpenDecision[];
  settled: WikiSettled[];
}
export interface WikiDoc {
  path: string;
  title: string;
  body: string;
  mtime: number;
  /** The page was longer than the reader shows. */
  truncated: boolean;
  /** How many secret-looking pieces were hidden. */
  hidden: number;
  /** When the page last changed (git), never what the commit said. */
  lastAt: string | null;
}
export interface WikiHit { path: string; title: string; folder: string; snippet: string; score: number }
export interface WikiSearch { q: string; hits: WikiHit[]; total: number }
