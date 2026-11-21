import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const script = path.resolve(__dirname, '../../scripts/msg-evidence');

function run(printf: string) {
  const job = mkdtempSync(path.join(tmpdir(), 'msg-evidence-'));
  const r = spawnSync('python3', [script, 't', '--', `printf '${printf}'`], {
    env: { ...process.env, MSG_JOB_DIR: job },
    encoding: 'utf8',
  });
  return { stdout: r.stdout, status: r.status, job };
}

describe('msg-evidence 개수 줄', () => {
  it('끝줄이 시간일 때 vitest Test Files·Tests 줄을 개수로 찍는다', () => {
    const { stdout } = run(' Test Files  3 passed (3)\\n      Tests  10 passed (10)\\n   Duration  4.2s\\n');
    expect(stdout).toContain('테스트: ');
    expect(stdout).toContain('→ Duration  4.2s');
    expect(stdout).toContain('개수: Test Files  3 passed (3) · Tests  10 passed (10)');
  });

  it('끝줄이 시간일 때 node:test 개수를 찍는다', () => {
    const { stdout } = run('# tests 5\\n# pass 4\\n# fail 1\\n# duration_ms 12\\n');
    expect(stdout).toContain('개수: # tests 5 · # pass 4 · # fail 1');
  });

  it('끝줄이 개수 줄이면 개수 줄을 따로 찍지 않는다', () => {
    const { stdout } = run('# tests 5\\n# pass 5\\n# fail 0\\n');
    expect(stdout).not.toContain('개수:');
  });

  it('종료 코드를 .rc 에 남긴다', () => {
    const { job, status } = run('ok\\n');
    expect(status).toBe(0);
    expect(readFileSync(path.join(job, 'evidence/t.txt.rc'), 'utf8').trim()).toBe('0');
  });
});
