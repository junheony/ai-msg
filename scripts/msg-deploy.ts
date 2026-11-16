// msg-deploy — the only way to get ai-msg.service restarted (docs: ~/wiki/00-start-here-rules.md "재시작은 배포 큐로").
//
//   tsx scripts/msg-deploy.ts request <who> <ref> [--now]   → queue a restart (the build must already be in ~/ai-msg/dist — refused when dist/server/app.js is older than the ref's last src/server change); returns at once
//   tsx scripts/msg-deploy.ts flush                 → send the one graceful drain signal if the queue is due (autopilot does this each tick)
//   tsx scripts/msg-deploy.ts status                → pending requests, last signal, what the server is doing
import os from 'node:os';
import path from 'node:path';
import { checkBundleFreshness, staleMessage } from '../src/server/hub/controls/bundleFreshness';
import { liveDeployQueue } from '../src/server/hub/controls/deployQueue';

if (process.argv[1]?.endsWith('msg-deploy.ts')) {
  const q = liveDeployQueue(path.join(os.homedir(), '.msg'), process.env.DECK_CONFIG_DIR ?? path.join(os.homedir(), '.config', 'deck'));
  const argv = process.argv.slice(2);
  const urgent = argv.includes('--now');
  const [cmd, a, b] = argv.filter((x) => x !== '--now');
  if (cmd === 'request' && a && b) {
    if (!process.env.MSG_DEPLOY_SKIP_FRESH) {
      const f = await checkBundleFreshness(path.resolve(import.meta.dirname, '..'), b).catch(() => ({ stale: false as const }));
      if (f.stale) {
        console.error(staleMessage(f));
        process.exit(3);
      }
    }
    const r = await q.request(a, b, { urgent });
    const sc = await q.schedule();
    const at = sc.applyAt === null ? '' : new Date(sc.applyAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });
    console.log(`queued ${r.id}: ${a} ${b} — ${urgent ? '급한 배포: 다음 큐 확인 때 바로 재시작' : `재시작은 배포 큐가 12분 모아서 한 번만 합니다 (대기 ${sc.pending}건 · ${at} 적용)`}`);
  } else if (cmd === 'flush') {
    console.log(JSON.stringify(await q.flush()));
  } else if (cmd === 'status') {
    console.log(JSON.stringify({ pending: await q.pending(), state: await q.state(), schedule: await q.schedule() }, null, 2));
  } else {
    console.error('usage: msg-deploy request <who> <ref> [--now] | flush | status');
    process.exit(2);
  }
}
