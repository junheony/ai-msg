import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { mergeRun } from '../src/server/hub/controls/merge-run';

const repo = path.join(os.homedir(), 'ai-msg');
const [branch, wtArg] = process.argv.slice(2);
if (!branch) {
  console.error('usage: msg-merge <branch> [<verify worktree dir>] — merge-tree → commit-tree → typecheck·build·test in a separate worktree → CAS update-ref main (no push, no restart)');
  process.exit(2);
}
const wt = path.resolve(wtArg ?? path.join(os.homedir(), '.msg', 'merge-wt', `${branch.replace(/[^A-Za-z0-9._-]/g, '-')}-${Date.now()}`));

const git = (dir: string, args: string[]) => new Promise<{ code: number; out: string }>((resolve) => {
  execFile('git', ['-C', dir, ...args], { timeout: 120_000, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) =>
    resolve(err ? { code: typeof err.code === 'number' ? err.code : 1, out: `${stdout}${stderr}` } : { code: 0, out: stdout }));
});
const step = (cwd: string, args: string[]) => new Promise<number>((resolve) => {
  console.log(`$ ${args.join(' ')}`);
  spawn(args[0]!, args.slice(1), { cwd, stdio: 'inherit' }).on('close', (c) => resolve(c ?? 1));
});

await fs.mkdir(path.dirname(wt), { recursive: true });
const r = await mergeRun({ repo, branch, wt }, {
  git,
  log: (l) => console.log(l),
  verify: async (dir) => {
    await fs.symlink(path.join(repo, 'node_modules'), path.join(dir, 'node_modules'));
    for (const args of [['npm', 'run', 'typecheck'], ['npm', 'run', 'build'], ['npm', 'test']]) {
      const code = await step(dir, args);
      if (code !== 0) return { ok: false, why: `${args.join(' ')} 종료 코드 ${code}` };
    }
    return { ok: true, why: '' };
  },
});
console.log(`${r.ok ? '머지함' : '머지 안 함'}: ${r.why}`);
if (r.checkout?.files.length) console.log(`체크아웃 정체: ~/ai-msg 인덱스가 main 과 파일 ${r.checkout.files.length}개 다름 — 10분 넘게 가면 msg-autopilot 이 승인함에 올림`);
else if (r.checkout) console.log('체크아웃: ~/ai-msg 인덱스가 main 과 같음');
process.exit(r.ok ? 0 : 1);
