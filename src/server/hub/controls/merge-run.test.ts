import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CHECKOUT_STALE_MS, checkoutCard, checkoutStep, lookCheckout, type CheckoutGit } from './checkout-stale';
import { mergeRun } from './merge-run';

const git: CheckoutGit = (dir, args) => new Promise((resolve) => {
  execFile('git', ['-C', dir, ...args], { env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }, (err, stdout, stderr) =>
    resolve(err ? { code: typeof err.code === 'number' ? err.code : 1, out: `${stdout}${stderr}` } : { code: 0, out: stdout }));
});
const must = async (dir: string, args: string[]) => { const r = await git(dir, args); if (r.code) throw new Error(r.out); return r.out.trim(); };

async function repo() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'msg-merge-'));
  const r = path.join(dir, 'ai-msg');
  await fs.mkdir(r);
  await must(r, ['init', '-q', '-b', 'main']);
  await fs.writeFile(path.join(r, 'a.txt'), 'a\n');
  await fs.writeFile(path.join(r, 'owner.json'), '{}\n');
  await must(r, ['add', '.']);
  await must(r, ['commit', '-qm', 'base']);
  await must(r, ['checkout', '-qb', 'feat/x']);
  await fs.writeFile(path.join(r, 'b.txt'), 'b\n');
  await must(r, ['add', 'b.txt']);
  await must(r, ['commit', '-qm', 'feat']);
  await must(r, ['checkout', '-q', 'main']);
  await fs.writeFile(path.join(r, 'c.txt'), 'c\n');
  await must(r, ['add', 'c.txt']);
  await must(r, ['commit', '-qm', 'main moves']);
  return { dir, r, wt: path.join(dir, 'verify-wt') };
}
const quiet = { log: () => {} };

describe('mergeRun (msg-merge)', () => {
  it('merges through a verified worktree with CAS update-ref, never touching the checkout\'s files, and reports the index it left behind', async () => {
    const t = await repo();
    await fs.writeFile(path.join(t.r, 'owner.json'), '{"mine":1}\n');
    const old = await must(t.r, ['rev-parse', 'main']);
    const seen: string[] = [];
    const res = await mergeRun({ repo: t.r, branch: 'feat/x', wt: t.wt }, { git, ...quiet, verify: async (wt) => { seen.push(await fs.readFile(path.join(wt, 'b.txt'), 'utf8')); return { ok: true, why: '' }; } });
    expect(res.ok).toBe(true);
    expect(seen).toEqual(['b\n']);
    expect(await must(t.r, ['rev-parse', 'main^1'])).toBe(old);
    expect(await must(t.r, ['rev-parse', 'main^2'])).toBe(await must(t.r, ['rev-parse', 'feat/x']));
    expect(res.checkout).toEqual({ main: res.commit, files: ['b.txt'] });
    await expect(fs.access(path.join(t.r, 'b.txt'))).rejects.toThrow();
    expect(await fs.readFile(path.join(t.r, 'owner.json'), 'utf8')).toBe('{"mine":1}\n');
  });

  it('leaves main where it was when the verify fails', async () => {
    const t = await repo();
    const old = await must(t.r, ['rev-parse', 'main']);
    const res = await mergeRun({ repo: t.r, branch: 'feat/x', wt: t.wt }, { git, ...quiet, verify: async () => ({ ok: false, why: 'npm test 종료 코드 1' }) });
    expect(res).toMatchObject({ ok: false, why: '검증 실패 — main 그대로: npm test 종료 코드 1' });
    expect(await must(t.r, ['rev-parse', 'main'])).toBe(old);
  });

  it('does not move main when main moved during the verify (CAS)', async () => {
    const t = await repo();
    const res = await mergeRun({ repo: t.r, branch: 'feat/x', wt: t.wt }, { git, ...quiet, verify: async () => {
      await fs.writeFile(path.join(t.r, 'd.txt'), 'd\n');
      await must(t.r, ['add', 'd.txt']);
      await must(t.r, ['commit', '-qm', 'someone else']);
      return { ok: true, why: '' };
    } });
    expect(res.ok).toBe(false);
    expect(res.why).toMatch(/main 이 그 사이 움직임/);
    expect(await must(t.r, ['log', '-1', '--format=%s', 'main'])).toBe('someone else');
  });

  it('stops at a conflict and names the file', async () => {
    const t = await repo();
    await must(t.r, ['checkout', '-q', 'feat/x']);
    await fs.writeFile(path.join(t.r, 'a.txt'), 'feat\n');
    await must(t.r, ['commit', '-qam', 'feat a']);
    await must(t.r, ['checkout', '-q', 'main']);
    await fs.writeFile(path.join(t.r, 'a.txt'), 'main\n');
    await must(t.r, ['commit', '-qam', 'main a']);
    const res = await mergeRun({ repo: t.r, branch: 'feat/x', wt: t.wt }, { git, ...quiet, verify: async () => ({ ok: true, why: '' }) });
    expect(res).toMatchObject({ ok: false, why: '충돌: 파일 1개 (a.txt)' });
  });

  it('a checkout whose index was already behind is reported with every file it differs by', async () => {
    const t = await repo();
    const base = await must(t.r, ['rev-parse', 'main~1']);
    await must(t.r, ['read-tree', base]);
    const res = await mergeRun({ repo: t.r, branch: 'feat/x', wt: t.wt }, { git, ...quiet, verify: async () => ({ ok: true, why: '' }) });
    expect(res.ok).toBe(true);
    expect(res.checkout?.files.sort()).toEqual(['b.txt', 'c.txt']);
  });
});

describe('체크아웃 정체 (checkout-stale)', () => {
  const T = Date.parse('2026-12-08T00:00:00Z');
  const look = { main: 'abc12345', files: ['src/x.ts'] };
  it('files one card only once the index has differed from main for one tick, then closes it when it matches again', () => {
    const s1 = checkoutStep(undefined, look, T);
    expect(s1).toMatchObject({ act: 'none', next: { since: new Date(T).toISOString() } });
    expect(checkoutStep(s1.next, look, T + CHECKOUT_STALE_MS - 1).act).toBe('none');
    const s2 = checkoutStep(s1.next, look, T + CHECKOUT_STALE_MS);
    expect(s2.act).toBe('file');
    expect(checkoutStep({ ...s2.next!, card: 'c1' }, look, T + 3 * CHECKOUT_STALE_MS).act).toBe('none');
    expect(checkoutStep({ ...s2.next!, card: 'c1' }, { main: 'abc12345', files: [] }, T + 4 * CHECKOUT_STALE_MS)).toEqual({ act: 'close', card: 'c1', next: undefined });
    expect(checkoutStep(s1.next, { main: 'abc12345', files: [] }, T + CHECKOUT_STALE_MS)).toEqual({ act: 'none', next: undefined });
  });
  it('keeps what it had when git could not answer', () => {
    const prev = { since: new Date(T).toISOString(), main: 'abc' };
    expect(checkoutStep(prev, null, T + 99 * CHECKOUT_STALE_MS)).toEqual({ act: 'none', next: prev });
  });
  it('reads the index against main without writing it', async () => {
    const t = await repo();
    expect((await lookCheckout(git, t.r))?.files).toEqual([]);
    await must(t.r, ['update-ref', 'refs/heads/main', 'feat/x']);
    expect((await lookCheckout(git, t.r))?.files.sort()).toEqual(['b.txt', 'c.txt']);
    expect(await lookCheckout(git, t.dir)).toBeNull();
  });
  it('the card tells the owner what to do and never says commit -a is fine', () => {
    const c = checkoutCard('~/ai-msg', look, new Date(T).toISOString());
    expect(c.title).toBe('체크아웃 정체: ~/ai-msg 인덱스가 main 과 파일 1개 다름');
    expect(c.detail).toContain('git -C ~/ai-msg reset --mixed main');
    expect(c.detail).toContain('- src/x.ts');
  });
});
