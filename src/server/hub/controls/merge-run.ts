import { lookCheckout, type CheckoutGit, type CheckoutLook } from './checkout-stale';

export interface MergeRunDeps {
  git: CheckoutGit;
  verify: (wt: string) => Promise<{ ok: boolean; why: string }>;
  log: (line: string) => void;
}

export interface MergeRunResult {
  ok: boolean;
  why: string;
  commit?: string;
  main?: string;
  checkout?: CheckoutLook | null;
}

export async function mergeRun(o: { repo: string; branch: string; wt: string }, d: MergeRunDeps): Promise<MergeRunResult> {
  const out = async (args: string[]) => {
    const r = await d.git(o.repo, args);
    return { ...r, out: r.out.trim() };
  };
  const main = await out(['rev-parse', '--verify', 'refs/heads/main']);
  const tip = await out(['rev-parse', '--verify', `refs/heads/${o.branch}`]);
  if (main.code !== 0 || tip.code !== 0) return { ok: false, why: `main 또는 ${o.branch} 를 찾지 못함` };
  if ((await out(['merge-base', '--is-ancestor', tip.out, main.out])).code === 0) return { ok: true, why: `이미 main 에 있음 (${o.branch} ${tip.out.slice(0, 8)})`, main: main.out };

  const tree = await out(['merge-tree', '--write-tree', '--name-only', main.out, tip.out]);
  if (tree.code !== 0) {
    const lines = tree.out.split('\n').slice(1);
    const files = lines.slice(0, lines.indexOf('') < 0 ? lines.length : lines.indexOf(''));
    return { ok: false, why: `충돌: 파일 ${files.length}개 (${files.slice(0, 4).join(', ')})`, main: main.out };
  }
  const treeId = tree.out.split('\n')[0]!;
  d.log(`merge-tree ${treeId.slice(0, 8)} — 충돌 없음`);

  const msg = `merge ${o.branch} (${tip.out.slice(0, 8)}) via msg-merge`;
  const commit = await out(['commit-tree', treeId, '-p', main.out, '-p', tip.out, '-m', msg]);
  if (commit.code !== 0) return { ok: false, why: `commit-tree 실패: ${commit.out.slice(0, 160)}`, main: main.out };
  d.log(`commit-tree ${commit.out.slice(0, 8)} — 부모 ${main.out.slice(0, 8)} ${tip.out.slice(0, 8)}`);

  const add = await out(['worktree', 'add', '--detach', o.wt, commit.out]);
  if (add.code !== 0) return { ok: false, why: `검증 워크트리를 만들지 못함: ${add.out.slice(0, 160)}`, commit: commit.out, main: main.out };
  d.log(`검증 워크트리 ${o.wt}`);
  const v = await d.verify(o.wt);
  if (!v.ok) return { ok: false, why: `검증 실패 — main 그대로: ${v.why}`, commit: commit.out, main: main.out };

  const cas = await out(['update-ref', '-m', msg, 'refs/heads/main', commit.out, main.out]);
  if (cas.code !== 0) return { ok: false, why: `main 이 그 사이 움직임 — main 그대로 (${cas.out.slice(0, 120)})`, commit: commit.out, main: main.out };
  d.log(`update-ref main ${main.out.slice(0, 8)} → ${commit.out.slice(0, 8)}`);

  const head = await out(['symbolic-ref', '-q', 'HEAD']);
  const before = await out(['diff', '--cached', '--quiet', main.out]);
  if (head.out === 'refs/heads/main' && before.code === 0) {
    const sync = await out(['read-tree', '-m', '-u', main.out, commit.out]);
    d.log(sync.code === 0 ? '체크아웃을 main 에 맞춤 (read-tree -m -u, 커밋 안 된 작업 파일은 그대로)' : `체크아웃을 맞추지 못함: ${sync.out.slice(0, 160)}`);
  }
  const checkout = await lookCheckout(d.git, o.repo);
  return { ok: true, why: `main ${commit.out.slice(0, 8)} 머지`, commit: commit.out, main: main.out, checkout };
}
