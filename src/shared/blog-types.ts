/** 블로그 자동화: what `GET /api/hub/blog` answers. Read-only. */
export const BLOG_STATES = ['DRAFT', 'APPROVED', 'READY', 'DONE'] as const;
export type BlogState = (typeof BLOG_STATES)[number];
export type BlogOwner = 'naver-bot' | 'blog-auto';
export type BlogFileState = 'ok' | 'missing' | 'invalid';

/** One post on one channel: a post going to two platforms is two of these. */
export interface BlogPost {
  id: string;
  title: string;
  state: BlogState;
  /** naver | wordpress | tistory | medium, or a platform name this build does not know yet. */
  channel: string;
  owner: BlogOwner;
  /** ISO date or date-time as written by the bot; null when none was written. */
  scheduledAt: string | null;
  publishedAt: string | null;
  /** http(s) only: the UI puts it in an href. */
  url: string | null;
}

/** 네이버 성과: sync.py's `metrics` block, camelCased. A day with no figure is `views: null`, never 0. */
export interface BlogNaverMetrics {
  asOf: string | null;
  yesterday: { date: string; views: number | null };
  views7d: number | null;
  /** Sum of the days that exist; not a finished 7-day total. */
  views7dPartial: number | null;
  views7dPrev: number | null;
  wowPct: number | null;
  views30d: number | null;
  views30dComplete: boolean;
  views30dDays: number;
  daily: { date: string; views: number | null; partial?: boolean }[];
  topPosts: { id: string; title: string; url: string | null; views: number; delta: number | null }[];
  cadence7d: number | null;
  cadenceTarget: number | null;
  adpost: { state: string; label: string } | null;
  coverage: { from: string | null; to: string | null; missing: string[]; note: string | null };
}

export interface BlogNaverStats {
  state: BlogFileState;
  updatedAt: string | null;
  weeklyViews: { week: string; views: number }[];
  neighbors: { total: number; mutual: number; pending: number } | null;
  /** null when the file has no usable `metrics` block. */
  metrics: BlogNaverMetrics | null;
}

export interface BlogResponse {
  posts: BlogPost[];
  /** Posts in REJECTED, not on the board. */
  rejected: number;
  /** Entries left out because they could not be read. */
  skipped: number;
  sources: { pipeline: BlogFileState; singlePosts: BlogFileState };
  naver: BlogNaverStats;
}
