import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { rulesFooter, workPrinciples } from './jobs';
import { reportLineStatus } from './report-line';
import { testFacts } from './test-facts';

const helper = path.resolve(import.meta.dirname, '../../../../scripts/msg-report-line');
let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'report-line-')); fs.mkdirSync(path.join(dir, 'evidence')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

const ev = (name: string, text: string | Buffer, command: string | null = 'npx vitest run') => {
  fs.writeFileSync(path.join(dir, 'evidence', name), text);
  if (command !== null) fs.writeFileSync(path.join(dir, 'evidence', `${name}.command`), command);
};
const run = (args: string[]) => spawnSync('python3', [helper, ...args], { cwd: dir, encoding: 'utf8' });

describe('msg-report-line test', () => {
  it('prints the last non-empty line verbatim with the recorded command', () => {
    ev('t.txt', 'first\nTests 3 passed (3)\n\n');
    const r = run(['test', 'evidence/t.txt']);
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('테스트: npx vitest run → Tests 3 passed (3) (evidence/t.txt)\n');
  });

  it('strips ANSI colour and CRLF the way the grader does', () => {
    ev('a.txt', Buffer.from('x\r\n\x1b[32mTests 2 passed\x1b[0m\r\n\r\n'));
    expect(run(['test', 'evidence/a.txt']).stdout).toContain('→ Tests 2 passed (evidence/a.txt)');
  });

  it.each([
    ['empty evidence', 'empty.txt', '', 'x'],
    ['blank evidence', 'blank.txt', '\n  \n', 'x'],
    ['multi-line command', 'm.txt', 'OK\n', 'x\ny'],
    ['arrow in command', 'ar.txt', 'OK\n', 'x → y'],
    ['control char in last line', 'c.txt', 'OK\x00\n', 'x'],
    ['missing .command', 'nc.txt', 'OK\n', null],
  ])('fails (exit 2) on %s', (_n, name, text, command) => {
    ev(name, text, command);
    const r = run(['test', `evidence/${name}`]);
    expect(r.status).toBe(2);
    expect(r.stdout).toBe('');
  });

  it('rejects paths outside evidence/ and wrong extensions', () => {
    fs.writeFileSync(path.join(dir, 'BRIEF.md'), 'x');
    expect(run(['test', 'BRIEF.md']).status).toBe(2);
    expect(run(['test', '/etc/hostname']).status).toBe(2);
    ev('a.json', 'ok\n');
    expect(run(['test', 'evidence/a.json']).status).toBe(2);
  });

  it('does not touch the evidence file', () => {
    ev('t.txt', 'Tests 1 passed (1)\n');
    const before = fs.readFileSync(path.join(dir, 'evidence/t.txt'));
    run(['test', 'evidence/t.txt']);
    expect(fs.readFileSync(path.join(dir, 'evidence/t.txt')).equals(before)).toBe(true);
  });

  it("its output is read back as a 'match' by the real grader (testFacts)", async () => {
    ev('g.txt', 'noise\n\x1b[1mTests 161 passed (161)\x1b[0m\n');
    const line = run(['test', 'evidence/g.txt']).stdout.trimEnd();
    const facts = await testFacts(line, async (p) => fs.readFileSync(path.join(dir, p), 'utf8'));
    expect(facts).toHaveLength(1);
    expect(facts[0]?.comparison).toBe('match');
  });
});

describe('msg-report-line metrics (first 20 verdicts after activation)', () => {
  const prefix = Buffer.from('{"historical":true}\n');
  const row = (i: number, bad: boolean, pass: boolean) => JSON.stringify({ ts: `t${i}`, run: `jobs:${i}`, pass, floor: bad ? { why: '테스트 evidence 끝줄 불일치' } : null }) + '\n';
  const marker = (bytes = prefix.length, sha = crypto.createHash('sha256').update(prefix).digest('hex')) =>
    fs.writeFileSync(path.join(dir, 'b.json'), JSON.stringify({ activated: true, bytes, sha256: sha }));
  const verdicts = (count: number, bad: number, passes: number, tail = '') =>
    fs.writeFileSync(path.join(dir, 'v.jsonl'), Buffer.concat([prefix, Buffer.from(Array.from({ length: count }, (_, i) => row(i, i < bad, i < passes)).join('') + tail)]));
  const metrics = () => run(['metrics', path.join(dir, 'v.jsonl'), '--baseline', path.join(dir, 'b.json')]);

  it.each([
    [0, 0, 0, 0, false, false],
    [19, 0, 19, 19, false, false],
    [20, 5, 1, 20, true, true],
    [20, 6, 1, 20, true, false],
    [20, 0, 0, 20, true, false],
    [21, 0, 20, 20, true, true],
  ])('count=%i mismatch=%i passes=%i → n=%i complete=%s target_met=%s', (count, bad, passes, n, complete, met) => {
    marker(); verdicts(count, bad, passes);
    const r = metrics();
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout)).toMatchObject({ n, complete, target_met: met });
  });

  it('counts only rows after the marker offset (history never counts)', () => {
    marker(); verdicts(20, 0, 20);
    expect(JSON.parse(metrics().stdout).passed).toBe(20);
  });

  it('is unavailable (exit 2) without a marker, with activated:false, drift, a partial row, or a malformed row', () => {
    verdicts(20, 0, 20);
    expect(metrics().status).toBe(2); // no marker file
    fs.writeFileSync(path.join(dir, 'b.json'), JSON.stringify({ activated: false }));
    expect(metrics().status).toBe(2);
    marker(prefix.length, 'f'.repeat(64)); // prefix changed → rotation/tamper
    expect(metrics().status).toBe(2);
    marker(); verdicts(3, 0, 3, '{"ts"');
    expect(metrics().status).toBe(2);
    fs.writeFileSync(path.join(dir, 'v.jsonl'), Buffer.concat([prefix, Buffer.from('{"ts":"t","run":"r","pass":"yes"}\n')]));
    expect(metrics().status).toBe(2);
    marker(prefix.length + 999); // log shorter than marker → rotated
    verdicts(3, 0, 3);
    expect(metrics().status).toBe(2);
  });
});

describe('reportLineStatus (msg-boss output line)', () => {
  const opts = { script: '/x/msg-report-line', root: '/r' };
  it('prints the helper JSON and passes the marker/verdict paths under root/loop', () => {
    let seen: unknown[] = [];
    const run = ((_cmd: string, args: string[]) => { seen = args; return '{"n":20}\n'; }) as unknown as typeof execFileSync;
    expect(reportLineStatus({ ...opts, run })).toBe('report-line {"n":20}');
    expect(seen).toEqual(['/x/msg-report-line', 'metrics', '/r/loop/verdicts.jsonl', '--baseline', '/r/loop/report-line-baseline.json']);
  });
  it('a failing helper reads as unavailable, never as a passing cohort', () => {
    const run = (() => { throw new Error('exit 2'); }) as unknown as typeof execFileSync;
    expect(reportLineStatus({ ...opts, run })).toMatch(/^report-line unavailable/);
  });
  it('end to end with the real helper and no marker → unavailable', () => {
    expect(reportLineStatus({ script: helper, root: dir })).toMatch(/^report-line unavailable/);
  });
});

describe('rulesFooter', () => {
  const footer = rulesFooter('/home/u/jobs/x', '/home/u', '/home/u', 'brief', 'none');
  it('tells jobs to save .command and paste msg-report-line output', () => {
    expect(footer).toContain('msg-report-line test <evidence파일>');
    expect(footer).toContain('<evidence파일>.command');
    expect(footer).toContain('python3 ~/ai-msg/scripts/msg-report-line test');
  });
  it('keeps the evidence rule and the forbidden-action rules', () => {
    expect(footer).toContain('evidence/<이름>.txt');
    expect(footer).toContain('트레이딩 제어는 하지 않는다');
  });
  it('includes the standard work principles in every footer', () => {
    const principles = workPrinciples().join('\n');
    expect(footer).toContain(principles);
    expect(principles).toContain('코드를 쓰기 전에 목표와 가장 작은 변경을 쉬운 말로 다시 적는다');
    expect(principles).toContain('먼저 재현한다');
    expect(principles).toContain('직접 실행해서 확인한다');
    expect(principles).toContain('라이브 화면 샷');
    expect(principles).toContain('근본 원인을 고친다');
    expect(principles).toContain('요청 범위 밖의 리팩터링');
    expect(principles).toContain('옵션, 설정 플래그');
    expect(principles).toContain('git log, git blame');
    expect(principles).toContain('같은 전제를 공유한 수정이 두 번 실패하면');
    expect(principles).toContain('새 주석을 추가하지 않는다');
    expect(principles).toContain('목표, 변경, 검증');
    expect(principles).toContain('테스트는 루프 규칙대로 돌린다');
    expect(principles).not.toMatch(/명시적으로 요청한 경우에만 테스트/);
    expect(principles).not.toMatch(/배포는 반드시 먼저 확인/);
    expect(footer).toContain('트레이딩 제어는 하지 않는다');
    const withAdvisor = rulesFooter('/home/u/jobs/x', '/home/u', '/home/u', 'brief', 'fable');
    expect(withAdvisor).toContain(principles);
    expect(withAdvisor).toContain('fable-advise');
  });
  it('runs the helper in the job dir (not the cwd) — rule text and real helper agree when cwd ≠ jobDir', () => {
    const home = fs.realpathSync(dir);
    const jobDir = path.join(home, 'jobs', 'j1'), cwd = path.join(home, 'work');
    fs.mkdirSync(path.join(jobDir, 'evidence'), { recursive: true }); fs.mkdirSync(cwd);
    fs.writeFileSync(path.join(jobDir, 'evidence', 't.txt'), 'Tests 4 passed (4)\n');
    fs.writeFileSync(path.join(jobDir, 'evidence', 't.txt.command'), 'npx vitest run');
    const f = rulesFooter(jobDir, cwd, home, 'brief', 'none');
    expect(f).toContain('`cd ~/jobs/j1`');
    expect(f).toContain('작업 폴더가 아니라 잡 폴더에서 실행한다');
    const at = (c: string) => spawnSync('python3', [helper, 'test', 'evidence/t.txt'], { cwd: c, encoding: 'utf8' });
    expect(at(cwd).status).toBe(2); // the old rule (run in the work folder) fails
    const r = at(jobDir);
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('테스트: npx vitest run → Tests 4 passed (4) (evidence/t.txt)\n');
  });
});
