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
