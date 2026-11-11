import { parseTests, type TestCount } from './loop-learn';

export interface TestFact {
  line: string;
  counts: TestCount | null;
  evidence: string | null;
  finalLine: string | null;
  comparison: 'match' | 'mismatch' | 'unverified';
}

/** Keep independent suites separate: adding them would double count repeated runs. */
export async function testFacts(report: string | null, read: (relative: string) => Promise<string | null>): Promise<TestFact[]> {
  const rows: TestFact[] = [];
  for (const line of (report ?? '').split('\n').filter(l => /^[\s>*_`-]*테스트\s*[:：]/.test(l))) {
    const result = line.includes('→') ? line.slice(line.indexOf('→') + 1).trim() : '';
    const evidence = /(?:^|[\s`(])(evidence\/[\w./-]+\.(?:txt|log|out))(?=[\s`)\]]|$)/.exec(line)?.[1] ?? null;
    const safe = evidence && !evidence.split('/').includes('..');
    const text = safe ? await read(evidence).catch(() => null) : null;
    // eslint-disable-next-line no-control-regex
    const finalLine = text?.replace(/\x1b\[[0-9;]*m/g, '').split('\n').map(l => l.trim()).filter(Boolean).at(-1) ?? null;
    const normalized = result.replace(/#\s*(pass|fail)\s+(\d+)/g, '$2 $1');
    rows.push({ line, counts: result ? parseTests(normalized) : null, evidence, finalLine,
      comparison: result && finalLine ? (result === finalLine ? 'match' : 'mismatch') : 'unverified' });
  }
  return rows;
}
