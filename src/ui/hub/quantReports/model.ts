/**
 * QUANT 리포트: `quant-reports/index.json` 의 항목 하나 = 카드 하나 + `#report=<id>` 화면 하나.
 * 파일은 로그인이 걸린 `/api/hub/file/qreports/…` 로만 읽는다 (정적 파일이 아니다).
 */
export interface QuantReportEntry { id: string; title: string; headline: string; file: string }

export const QREPORT_ROOT = '/api/hub/file/qreports';
const ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}\.html$/;

export const reportHash = (id: string): string => `#report=${id}`;

/** `#report=2026-11-15-3acct` → the id; any other hash (or a malformed id) → null. */
export function reportIdFromHash(hash: string): string | null {
  const m = /^#report=([^&]*)$/.exec(hash);
  return m && ID_RE.test(m[1]!) ? m[1]! : null;
}

export const reportFileUrl = (e: Pick<QuantReportEntry, 'id' | 'file'>): string => `${QREPORT_ROOT}/${e.id}/${e.file}`;
export const REPORT_INDEX_URL = `${QREPORT_ROOT}/index.json`;

/** The entries of index.json that are well formed, in file order (newest first); anything else is dropped. */
export function parseReportIndex(raw: unknown): QuantReportEntry[] {
  const list = (raw as { reports?: unknown } | null)?.reports;
  if (!Array.isArray(list)) return [];
  const out: QuantReportEntry[] = [];
  for (const r of list as Array<Record<string, unknown>>) {
    if (!r || typeof r !== 'object') continue;
    const { id, title, headline, file } = r;
    if (typeof id !== 'string' || !ID_RE.test(id) || typeof title !== 'string' || !title.trim() || typeof file !== 'string' || !FILE_RE.test(file)) continue;
    if (out.some((e) => e.id === id)) continue;
    out.push({ id, title: title.trim(), headline: typeof headline === 'string' ? headline.trim() : '', file });
  }
  return out;
}
