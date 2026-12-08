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
export interface WikiRecent { path: string; title: string; at: string; subject: string }
export interface WikiPin { path: string; label: string }
export interface WikiIndex {
  file: 'ok' | 'missing';
  docs: WikiDocMeta[];
  recent: WikiRecent[];
  pinned: WikiPin[];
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
  last: { at: string; subject: string } | null;
}
export interface WikiHit { path: string; title: string; folder: string; snippet: string; score: number }
export interface WikiSearch { q: string; hits: WikiHit[]; total: number }
