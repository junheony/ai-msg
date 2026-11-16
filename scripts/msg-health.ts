// msg-health — the 헬스 워치 (src/server/health/), for msg-health.timer (every minute).
//
//   tsx scripts/msg-health.ts run     → one tick: probe ai-msg and friends, write ~/.local/state/msg-health/latest.json,
//                                       and at most one action (a plain restart request for ai-msg, or a 확인 필요 card)
//   tsx scripts/msg-health.ts dry     → the same look, printed; no restart request, no card, state.json untouched
//   tsx scripts/msg-health.ts status  → latest.json as is
//
// It only ever asks the deploy queue to restart ai-msg (`ai-msg-bot <serving commit>`, the same as `npm run deploy:request`),
// never systemctl, never a forced restart, and never anything else: the protected units and ports are only looked at.
// Stop it: systemctl --user disable --now msg-health.timer. MSG_HEALTH_DIR overrides the state folder (tests).
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { createApprovals } from '../src/server/hub/controls/approvals';
import { probe, servingRef } from '../src/server/health/probe';
import { tick } from '../src/server/health/watch';

const run = promisify(execFile);
const home = os.homedir();
const dir = process.env.MSG_HEALTH_DIR ?? path.join(home, '.local', 'state', 'msg-health');
const aiMsg = path.join(home, 'ai-msg');
const TARGET = 'ai-msg-bot';

const cmd = process.argv[2] ?? 'status';
if (cmd === 'run' || cmd === 'dry') {
  const approvals = createApprovals({ root: path.join(home, '.msg') });
  const latest = await tick({
    dir: cmd === 'dry' ? path.join(dir, 'dry') : dir,
    dry: cmd === 'dry',
    probe: (o) => probe({ home, ...o }),
    servingRef: (pid) => servingRef(home, pid),
    requestRestart: async (ref) => {
      if (!/^[0-9a-f]{7,40}$/.test(ref)) throw new Error(`커밋이 아님: ${ref}`);
      const r = await run(path.join(aiMsg, 'node_modules', '.bin', 'tsx'), ['scripts/msg-deploy.ts', 'request', TARGET, ref], { cwd: aiMsg, timeout: 60_000 });
      const id = /queued (\S+):/.exec(r.stdout)?.[1];
      if (!id) throw new Error(r.stdout.trim().slice(0, 200) || 'queue id 없음');
      return id;
    },
    fileCard: (c) => approvals.request({ title: c.title, detail: c.detail, from: 'msg-health', mode: 'msg', kind: 'generic', key: 'msg-health:ai-msg' }),
  });
  console.log(`${latest.word} · ${latest.say}`);
  console.log(`조치: ${latest.action.act} — ${latest.action.why}${latest.action.id ? ` (${latest.action.id})` : ''}`);
  for (const c of latest.checks) console.log(`  ${c.level === 'ok' ? '  ' : c.level === 'warn' ? '△ ' : '✕ '}${c.label}: ${c.say}`);
  if (latest.approvals) console.log(`  승인: 자동 처리 ${latest.approvals.auto24h}건(24h) · 남은 승인 ${latest.approvals.owner}건 · 오래 기다린 것 ${latest.approvals.longWait}건`);
} else if (cmd === 'status') {
  console.log(await fs.readFile(path.join(dir, 'latest.json'), 'utf8').catch(() => 'latest.json 없음'));
} else {
  console.error('usage: msg-health run|dry|status');
  process.exit(2);
}
