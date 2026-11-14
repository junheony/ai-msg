import { parseTests, type TestCount } from './loop-learn';

export interface TestFact {
  line: string;
  counts: TestCount | null;
  evidence: string | null;
  finalLine: string | null;
  comparison: 'match' | 'mismatch' | 'unverified';
}

const bare = (t: string): string => t.replace(/[`'"“”‘’]/g, '').replace(/\s+/g, ' ').trim();

/**
 * The report's text after → quotes the file's final line: the whole text, a `quoted` part of it, or the line first and
 * then a note — "36 (원문 `evidence/rss-count.txt` 끝줄)", "→ rc=0. 끝줄: `HEADLINE …`". A line that goes on with more
 * counts ("Tests 2 passed | 1 failed", "Tests 2 passed (3)") is not the same line (2026-11-15: seven goal checks stalled
 * on 검증 미달 because the whole sentence after → was compared with the final line, letter for letter).
 */
export function citesFinal(result: string, finalLine: string): boolean {
  const f = bare(finalLine);
  if (!f) return false;
  const r = bare(result);
  if (r === f) return true;
  for (const m of result.matchAll(/`([^`]+)`/g)) if (bare(m[1]!) === f) return true;
  if (!r.startsWith(f)) return false;
  const rest = r.slice(f.length);
  return /^(?:[.,;]?$|[.,;]\s|\s*[—–-]\s|\s*\((?![\d\s/]*\)))/.test(rest);
}

/** Keep independent suites separate: adding them would double count repeated runs. */
export async function testFacts(report: string | null, read: (relative: string) => Promise<string | null>): Promise<TestFact[]> {
  const rows: TestFact[] = [];
  for (const line of (report ?? '').split('\n').filter(l => /^[\s>*_`-]*테스트\s*[:：]/.test(l))) {
    const result = line.includes('→') ? line.slice(line.indexOf('→') + 1).trim() : '';
    const evidence = /(?:^|[\s`(])(evidence\/[\w./-]+\.(?:txt|log|out))(?=[\s`)\];,:]|\.(?:\s|$)|$)/.exec(line)?.[1] ?? null;
    const safe = evidence && !evidence.split('/').includes('..');
    const text = safe ? await read(evidence).catch(() => null) : null;
    // eslint-disable-next-line no-control-regex
    const finalLine = text?.replace(/\x1b\[[0-9;]*m/g, '').split('\n').map(l => l.trim()).filter(Boolean).at(-1) ?? null;
    const normalized = result.replace(/#\s*(pass|fail)\s+(\d+)/g, '$2 $1');
    rows.push({ line, counts: result ? parseTests(normalized) : null, evidence, finalLine,
      comparison: result && finalLine ? (citesFinal(result, finalLine) ? 'match' : 'mismatch') : 'unverified' });
  }
  return rows;
}
