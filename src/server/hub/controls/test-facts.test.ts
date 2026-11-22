import { expect, it } from 'vitest';
import { testFacts } from './test-facts';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createVerify } from './verify';

it('feeds all claims to the existing verifier and floors mismatches, even with a later passing suite', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'msg-test-facts-'));
  const job = path.join(home, 'jobs/j');
  await fs.mkdir(path.join(job, 'evidence'), { recursive: true });
  await fs.writeFile(path.join(job, 'evidence/a.txt'), 'Tests 2 failed | 3 passed (5)\n');
  await fs.writeFile(path.join(job, 'REPORT.md'), '테스트: first (evidence/a.txt) → Tests 5 passed\n테스트: second → Tests 1 passed\nSTATUS: DONE');
  const verify = createVerify({ home, dir: path.join(home, '.msg/loop'), orgGrades: null, git: async () => null, judges: () => [] });
  const verdict = await verify.grade({ id: 'jobs:j', name: 'j', path: '~/jobs/j', statusKind: 'done', cwd: null, loop: { fix: 0 } } as never);
  expect(verdict!.floor).toContain('끝줄 불일치');
});

it('retains every test line including uncounted claims and compares only the cited final line', async () => {
  const report = '테스트: npm test (evidence/a.txt) → Tests 2 passed\n테스트: node test (evidence/b.txt) → # pass 48 / # fail 0\n테스트: 안 돌림 — Mac 없음';
  const rows = await testFacts(report, async p => p === 'evidence/a.txt' ? 'Tests 2 passed\nTests 3 passed\n' : '# pass 48 / # fail 0\n');
  expect(rows).toHaveLength(3);
  expect(rows[0]).toMatchObject({ comparison: 'mismatch', finalLine: 'Tests 3 passed' });
  expect(rows[1]).toMatchObject({ comparison: 'match', counts: { passed: 48, failed: 0 } });
  expect(rows[2]).toMatchObject({ comparison: 'unverified', counts: null });
});

it('matches a final line the report quotes inside a longer sentence, never one that goes on with more counts', async () => {
  const at = (final: string) => async () => `앞줄\n${final}\n`;
  const one = async (line: string, final: string) => (await testFacts(line, at(final)))[0]!.comparison;
  // the seven goal checks of 2026-11-13~14 (~/jobs/2026111x-2-2-*): each REPORT cited its file's real final line
  expect(await one('테스트: `curl … | grep -c "<item>"` → 36 (원문 `evidence/rss-count.txt` 끝줄). 코드 변경 없음, 빌드 없음.', '36')).toBe('match');
  expect(await one('테스트: `python3 -I evidence/stats2.py | tee evidence/stats2_out.txt` → `pass 67 fail 118 total 185` (evidence/stats2_out.txt 끝줄 그대로)', 'pass 67 fail 118 total 185')).toBe('match');
  expect(await one('테스트: `python3 -I metrics2.py > evidence/readonly-0714.txt` → rc=0, 25줄. 끝줄(evidence/readonly-0714.txt 마지막 줄 그대로): `HEADLINE reply n=121 (en 24.8%)`', 'HEADLINE reply n=121 (en 24.8%)')).toBe('match');
  expect(await one('테스트: `python3 -I scripts/query.py` → `wins 0 losses 0` (evidence/run_query_now.txt 끝줄)', 'wins 0 losses 0')).toBe('match');
  expect(await one('테스트: `wc -l …` → 끝줄 `10` (evidence/queue-counts.txt; 같은 파일에 `53 QUEUE.txt`, `47 DONE`)', '10')).toBe('match');
  expect(await one('테스트: `grep -c . x.csv` → 42 (evidence/readonly-checks.txt 마지막 줄 [30]. 단순 행 수)', '42')).toBe('match');
  expect(await one('테스트: `cat evidence/q.txt` → 승 0 · 패 0.', '승 0 · 패 0.')).toBe('match');
  // a real mismatch stays one: other numbers, a line that goes on, a different count in brackets, a number inside a word
  expect(await one('테스트: npm test (evidence/a.txt) → Tests 2 passed', 'Tests 3 passed')).toBe('mismatch');
  expect(await one('테스트: npm test (evidence/a.txt) → Tests 2 passed | 1 failed', 'Tests 2 passed')).toBe('mismatch');
  expect(await one('테스트: npm test (evidence/a.txt) → Tests 2 passed (3)', 'Tests 2 passed')).toBe('mismatch');
  expect(await one('테스트: `wc -l` (evidence/a.txt) → 1013', '10')).toBe('mismatch');
  expect(await one('테스트: `wc -l` (evidence/a.txt) → 끝줄 `11`, 10개', '10')).toBe('mismatch');
});

it('reads an evidence path a sentence goes on after: "evidence/a.txt;", "evidence/a.txt, …", "evidence/a.txt."', async () => {
  for (const tail of [';', ',', ':', '.']) {
    const rows = await testFacts(`테스트: x → 끝줄 \`10\` (evidence/a.txt${tail} 같은 파일)`, async (p) => (p === 'evidence/a.txt' ? '10\n' : null));
    expect(rows[0]).toMatchObject({ evidence: 'evidence/a.txt', comparison: 'match' });
  }
});

it('a vitest advisory after the summary is not the final line (2026-11-22: 98 correct runs were floored at 60 on it)', async () => {
  const log = ' Test Files  638 passed (638)\n      Tests  8176 passed (8176)\n   Start at  10:24:01\n   Duration  679.25s (tests 50%)\n\n    Isolate  638 workers spawned\n             at least ~249.45s faster with isolate: false — reuses workers across files instead of one per file\n';
  const one = async (line: string, evidence = log) => (await testFacts(line, async () => evidence))[0]!.comparison;
  expect(await one('테스트: npm test → 개수: Test Files 638 passed (638) · Tests 8176 passed (8176) (evidence/t.txt, 종료 코드 0)')).toBe('match');
  expect(await one('테스트: npm test → Duration 679.25s (evidence/t.txt)', log.replace(/\n\n    Isolate[\s\S]*$/, '\n'))).toBe('match');
  // numbers that are not in the log are still a mismatch
  expect(await one('테스트: npm test → Tests 9999 passed (9999) (evidence/t.txt)')).toBe('mismatch');
  expect(await one('테스트: npm test → Tests 8176 passed | 3 failed (evidence/t.txt)')).toBe('mismatch');
});

it('a result that quotes nothing of the file, a cut quote and a first part of the line are no mismatch; a failure the line adds still is', async () => {
  const one = async (line: string, final: string) => (await testFacts(line, async () => `앞\n${final}\n`))[0]!.comparison;
  expect(await one('테스트: git 확인 → 종료 코드 0 (evidence/g.txt)', 'c31b6eb 78b7426 Merge x')).toBe('unverified');
  expect(await one('테스트: node x → `200 1989611 B text/javascript yItp….mjs` (evidence/f.txt)', '200 1989611 B text/javascript yItpqUybLK.B3Va.mjs')).toBe('match');
  expect(await one('테스트: npm run screen:verify → 화면 검증 통과 (1번째 실행) (evidence/s.txt) · 종료 코드 0', '화면 검증 통과 (1번째 실행) — 샷 a-1440.png, a-390.png')).toBe('match');
  expect(await one('테스트: lint → 위반 0건 (evidence/l.txt)', '위반 0건 · 위반 2건 더 남음')).toBe('mismatch');
  expect(await one('테스트: lint → 1번째 화면 검증 통과 (evidence/l.txt)', '1번째 화면 검증 통과 — 실패 2건')).toBe('mismatch');
});
