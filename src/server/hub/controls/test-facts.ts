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
  // the line may sit inside the text ("개수: Test Files 1 passed (1) · Tests 3 passed (3) (evidence/x.txt, 종료 코드 0)"): at a token start,
  // and what follows it must not go on with more counts (the same continuation rule as for a line at the very start)
  for (let at = r.indexOf(f); at !== -1; at = r.indexOf(f, at + 1)) {
    if (at > 0 && !/[\s·:(,;/]/.test(r[at - 1]!)) continue;
    const rest = r.slice(at + f.length);
    if (/^(?:[.,;]?$|[.,;]\s|\s*[—–·-]\s|\s*\((?![\d\s/]*\))|\))/.test(rest)) return true;
  }
  // a quote cut with … ("200 1989611 B text/javascript yItp….mjs"): every piece is in the line, in order
  for (const m of result.matchAll(/`([^`]*(?:…|\.\.\.)[^`]*)`/g)) {
    const pieces = bare(m[1]!).split(/…|\.\.\./).map(x => x.trim()).filter(x => x.length >= 3);
    let from = 0;
    if (pieces.length && pieces.every(x => { const i = f.indexOf(x, from); if (i < 0) return false; from = i + x.length; return true; })) return true;
  }
  // the text is the line's first part and the rest of the line only describes ("화면 검증 통과 (1번째 실행) — 샷 …"), never a failure
  const claim = bare(result.replace(/\(?\s*evidence\/[\w./-]+\.(?:txt|log|out)[^)]*\)?/g, ' ').replace(/[·,;]?\s*(?:종료\s*코드|exit(?:\s*code)?|rc)\s*[=:]?\s*\d+.*$/i, '')).replace(/[\s·,;]+$/, '');
  if (claim.length >= 8 && f.startsWith(claim)) {
    const more = f.slice(claim.length);
    if (/^\s*(?:[—–·]\s|\()/.test(more) && !/fail|실패|error|오류|위반|timeout|타임아웃/i.test(more)) return true;
  }
  return false;
}

/**
 * Lines a test tool prints after its summary that are advice, not a result (vitest 4: "at least ~249s faster with isolate: false",
 * "learn more: https://vitest.dev/…"). 2026-11-22: 98 runs in 14 days failed on 「끝줄 불일치」 because the last line of a
 * correct `Tests 8176 passed (8176)` log was this notice — the worker had quoted the summary right.
 */
export const TOOL_NOISE = /faster with isolate: false|fsModuleCache|^transform\s+transforming|^see https?:|^# (?:duration_ms|todo|cancelled|skipped)\b|^learn more: https?:|^(?:tip|hint|note):|^(?:start at|duration|isolate)\b|^\[?(?:vite|vitest)\]?\s.*(?:deprecated|warning)/i;

/** The report's → text carries no claim about the file: no quoted line, no digit once the exit code and the evidence path are taken out. */
export function claimsNothing(result: string): boolean {
  const rest = result
    .replace(/\(?\s*evidence\/[\w./-]+\.(?:txt|log|out)[^)]*\)?/g, ' ')
    .replace(/(?:종료\s*코드|exit(?:\s*code)?|rc)\s*[=:]?\s*\d+/gi, ' ');
  return !/[`\d]/.test(rest);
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
    const all = text?.replace(/\x1b\[[0-9;]*m/g, '').split('\n').map(l => l.trim()).filter(Boolean) ?? [];
    // the file's last line, and the last one that is not a tool's advice or timing footer: a report may quote either
    const tail = [...new Set([all.at(-1), all.filter(l => !TOOL_NOISE.test(l)).at(-1)].filter((l): l is string => !!l))];
    const finalLine = tail.at(-1) ?? null;
    const normalized = result.replace(/#\s*(pass|fail)\s+(\d+)/g, '$2 $1');
    // a bare "]" / hash list is no basis to compare
    const comparable = !!finalLine && /[A-Za-z가-힣]{3}|\d/.test(finalLine) && !/^[0-9a-f]{7,}(?:\s+[0-9a-f]{7,})*\b/.test(finalLine);
    const comparison: TestFact['comparison'] = !result || !finalLine ? 'unverified'
      : claimsNothing(result) || !comparable ? 'unverified'
      : tail.some(l => citesFinal(result, l)) ? 'match' : 'mismatch';
    rows.push({ line, counts: result ? parseTests(normalized) : null, evidence, finalLine, comparison });
  }
  return rows;
}
