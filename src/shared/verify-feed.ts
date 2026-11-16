/**
 * 검증 피드(X 포스트 주장 검증 판정) — 서버(hub/verifyFeed.ts)와 NEXUS 카드(VerifySec)가 같이 쓰는 모양과 셈.
 * 원천은 ~/arbitrage-nexus/scripts/verify_feed.py 가 쓰는 ~/.local/state/verify_feed/verdicts.jsonl.
 * 적중률은 그 스크립트의 stats() 와 같은 식: 맞음 / (맞음 + 틀림). 일부·미확인은 분모에서 뺀다. 분모 0 이면 null('—').
 * 카드의 헤드라인 숫자와 목록은 같은 레코드 배열에서 나온다(verifyStats(records)) — 둘이 어긋나지 않게.
 */
export const VERDICTS = ['맞음', '틀림', '일부', '미확인'] as const;
export type Verdict = (typeof VERDICTS)[number];
export const isVerdict = (v: unknown): v is Verdict => typeof v === 'string' && (VERDICTS as readonly string[]).includes(v);

export interface VerifyRecord {
  id: string;
  /** 검증한 날(KST) YYYY-MM-DD. */
  date: string;
  verified_at: string | null;
  source: { author: string | null; url: string | null; posted_at: string | null };
  coin: string;
  claim: string;
  verdict: Verdict;
  reason: string;
  action: boolean;
  action_note: string;
  /** 잡 폴더 이름만(경로 없음). */
  job: string;
  added_at: string | null;
}

export interface VerifyStats {
  total: number;
  counts: Record<Verdict, number>;
  decided: number;
  /** 맞음 / (맞음 + 틀림), 소수 4자리. 분모 0 이면 null. */
  hit_rate: number | null;
  actions: number;
}

export interface VerifyPending { job: string; why: string }

export interface VerifyFeedView {
  ready: boolean;
  /** 최근 순(date · verified_at · added_at 내림차순), 같은 id 는 마지막 줄. */
  records: VerifyRecord[];
  /** verifyStats(records) — 같은 배열에서. */
  stats: VerifyStats;
  /** 오늘(KST) 포함 최근 7일만. */
  week: VerifyStats;
  pending: VerifyPending[];
  /** verdicts.jsonl 수정 시각(ISO) 또는 null. */
  file_mtime: string | null;
  /** 줄 중 읽지 못하고 건너뛴 수(깨진 JSON · id 없음 · 판정 값 밖). */
  skipped: number;
  error: string | null;
}

/** verify_feed.py stats() 와 같은 셈. */
export function verifyStats(recs: readonly Pick<VerifyRecord, 'verdict' | 'action'>[]): VerifyStats {
  const counts: Record<Verdict, number> = { 맞음: 0, 틀림: 0, 일부: 0, 미확인: 0 };
  for (const r of recs) if (isVerdict(r.verdict)) counts[r.verdict]++;
  const decided = counts['맞음'] + counts['틀림'];
  return {
    total: recs.length, counts, decided,
    hit_rate: decided ? Math.round((counts['맞음'] / decided) * 10_000) / 10_000 : null,
    actions: recs.filter((r) => r.action).length,
  };
}

const KST_MS = 9 * 3600_000;
export const kstDay = (ms: number): string => new Date(ms + KST_MS).toISOString().slice(0, 10);

/** 오늘(KST)부터 거꾸로 `days` 일 안의 레코드. date 가 YYYY-MM-DD 문자열이라 사전 비교로 충분하다. */
export function recentDays<T extends Pick<VerifyRecord, 'date'>>(recs: readonly T[], now: number, days = 7): T[] {
  const from = kstDay(now - (days - 1) * 86400_000);
  return recs.filter((r) => r.date >= from);
}

/** 적중률 글자: 71% 또는 '—'. */
export const hitPct = (h: number | null): string => (h === null ? '—' : `${Math.round(h * 100)}%`);

export interface AuthorStats extends VerifyStats { author: string }
/** 출처 없는 레코드의 묶음 이름. */
export const NO_AUTHOR = '(출처 없음)';

/**
 * 출처(작성자)별 적중률 — 헤드라인과 같은 records 에서 나눠 센다. 합계(total·맞음·틀림…)는 verifyStats(records) 와 같다.
 * 판정 수 많은 순, 같으면 이름순.
 */
export function byAuthor(recs: readonly Pick<VerifyRecord, 'verdict' | 'action' | 'source'>[]): AuthorStats[] {
  const groups = new Map<string, Pick<VerifyRecord, 'verdict' | 'action'>[]>();
  for (const r of recs) {
    const a = r.source?.author?.trim() || NO_AUTHOR;
    const g = groups.get(a);
    if (g) g.push(r); else groups.set(a, [r]);
  }
  return [...groups].map(([author, g]) => ({ author, ...verifyStats(g) }))
    .sort((x, y) => y.total - x.total || x.author.localeCompare(y.author));
}
