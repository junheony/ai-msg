// msg-deploy — the only way to get ai-msg.service restarted (docs: ~/wiki/00-start-here-rules.md "재시작은 배포 큐로").
//
//   tsx scripts/msg-deploy.ts request <who> <ref>   → queue a restart (the build must already be in ~/ai-msg/dist — refused when dist/server/app.js is older than the ref's last src/server change); returns at once
//   tsx scripts/msg-deploy.ts flush                 → send the one graceful drain signal if the queue is due (autopilot does this each tick)
//   tsx scripts/msg-deploy.ts status                → pending requests, last signal, what the server is doing
import os from 'node:os';
import path from 'node:path';
import { checkBundleFreshness, staleMessage } from '../src/server/hub/controls/bundleFreshness';
import { liveDeployQueue } from '../src/server/hub/controls/deployQueue';

if (process.argv[1]?.endsWith('msg-deploy.ts')) {
  const q = liveDeployQueue(path.join(os.homedir(), '.msg'), process.env.DECK_CONFIG_DIR ?? path.join(os.homedir(), '.config', 'deck'));
  const [cmd, a, b] = process.argv.slice(2);
  if (cmd === 'request' && a && b) {
    if (!process.env.MSG_DEPLOY_SKIP_FRESH) {
      const f = await checkBundleFreshness(path.resolve(import.meta.dirname, '..'), b).catch(() => ({ stale: false as const }));
      if (f.stale) {
        console.error(staleMessage(f));
        process.exit(3);
      }
    }
    const r = await q.request(a, b);
    console.log(`queued ${r.id}: ${a} ${b} — 재시작은 배포 큐가 모아서 (최대 20분에 1번, 진행 세션 없을 때 우선) 한 번만 합니다`);
  } else if (cmd === 'flush') {
    console.log(JSON.stringify(await q.flush()));
  } else if (cmd === 'status') {
    console.log(JSON.stringify({ pending: await q.pending(), state: await q.state() }, null, 2));
  } else {
    console.error('usage: msg-deploy request <who> <ref> | flush | status');
    process.exit(2);
  }
}
