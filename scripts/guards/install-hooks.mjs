#!/usr/bin/env node
// `npm run hooks:install` — 이 저장소의 git hooks 를 .githooks/ 로 켠다 (core.hooksPath=.githooks).
// 주의: core.hooksPath 는 저장소 공통 설정이라 같은 저장소의 모든 워크트리에 적용된다. .githooks 가 없는 오래된 브랜치 워크트리는 훅 없이 그대로 동작한다.
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './lib.mjs';

const run = (a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' }).trim();
for (const h of ['pre-commit', 'pre-push']) {
  const p = join(ROOT, '.githooks', h);
  if (!existsSync(p)) { console.error(`.githooks/${h} 가 없음`); process.exit(1); }
  chmodSync(p, 0o755);
}
const before = (() => { try { return run(['config', '--local', '--get', 'core.hooksPath']); } catch { return '(없음)'; } })();
run(['config', 'core.hooksPath', '.githooks']);
console.log(`core.hooksPath: ${before} → .githooks  (이 저장소의 모든 워크트리에 적용)`);
console.log('pre-commit: npm run guard:staged (몇 초) · pre-push: guard + typecheck + 디자인 테스트');
console.log('끄기: git config --unset core.hooksPath');
