// msg-health — the 헬스 워치 (src/server/health/), for msg-health.timer (every minute).
//
//   tsx scripts/msg-health.ts run     → one tick: probe ai-msg and friends, write ~/.local/state/msg-health/latest.json,
//                                       and at most one ai-msg action (a plain restart request, or a 확인 필요 card).
//                                       Stalled ~/jobs also get STALLED.md and a separate 확인 필요 card (job, bot, cause).
//   tsx scripts/msg-health.ts dry     → the same look, printed; no restart request, no card, state.json untouched
//   tsx scripts/msg-health.ts status  → latest.json as is
//   tsx scripts/msg-health.ts ack-jobs → the timed-out / stalled jobs it lists now are looked at (ack-jobs.json): hidden
//                                        from 서버 작업 until they run again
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
import { restartArgsOf, RESTART_TARGET } from '../src/server/health/judge';
import { ackJobsOf, tick } from '../src/server/health/watch';

const run = promisify(execFile);
const home = os.homedir();
const dir = process.env.MSG_HEALTH_DIR ?? path.join(home, '.local', 'state', 'msg-health');
const aiMsg = path.join(home, 'ai-msg');
const ackFile = path.join(dir, 'ack-jobs.json');
const readAck = async (): Promise<Record<string, number>> => { try { return JSON.parse(await fs.readFile(ackFile, 'utf8')); } catch { return {}; } };

const cmd = process.argv[2] ?? 'status';
if (cmd === 'run' || cmd === 'dry') {
  const approvals = createApprovals({ root: path.join(home, '.msg') });
  const latest = await tick({
    dir: cmd === 'dry' ? path.join(dir, 'dry') : dir,
    dry: cmd === 'dry',
    probe: async (o) => probe({ home, ...o, acked: await readAck() }),
    servingRef: (pid) => servingRef(home, pid),
    requestRestart: async (ref) => {
      const r = await run(path.join(aiMsg, 'node_modules', '.bin', 'tsx'), restartArgsOf(RESTART_TARGET, ref), { cwd: aiMsg, timeout: 60_000 });
      const id = /queued (\S+):/.exec(r.stdout)?.[1];
      if (!id) throw new Error(r.stdout.trim().slice(0, 200) || 'queue id 없음');
      return id;
    },
    fileCard: (c) => approvals.request({ title: c.title, detail: c.detail, from: 'msg-health', mode: 'msg', kind: 'generic', key: ('key' in c && c.key) ? c.key : 'msg-health:ai-msg' }),
    jobsDir: path.join(home, 'jobs'),
  });
  console.log(`${latest.word} · ${latest.say}`);
  console.log(`조치: ${latest.action.act} — ${latest.action.why}${latest.action.id ? ` (${latest.action.id})` : ''}`);
  for (const c of latest.checks) console.log(`  ${c.level === 'ok' ? '  ' : c.level === 'warn' ? '△ ' : '✕ '}${c.label}: ${c.say}`);
  if (latest.approvals) console.log(`  승인: 자동 처리 ${latest.approvals.auto24h}건(24h) · 남은 승인 ${latest.approvals.owner}건 · 오래 기다린 것 ${latest.approvals.longWait}건`);
} else if (cmd === 'ack-jobs') {
  // the jobs the last tick listed are looked at: hidden from 서버 작업 until they run again (nothing is moved or deleted)
  const latest = await fs.readFile(path.join(dir, 'latest.json'), 'utf8').then(JSON.parse, () => null);
  const acks = ackJobsOf(latest, await readAck(), Date.now());
  await fs.writeFile(ackFile, JSON.stringify(acks, null, 1), { mode: 0o600 });
  console.log(`확인함 ${Object.keys(acks).length}건: ${Object.keys(acks).join(', ')}`);
} else if (cmd === 'status') {
  console.log(await fs.readFile(path.join(dir, 'latest.json'), 'utf8').catch(() => 'latest.json 없음'));
} else {
  console.error('usage: msg-health run|dry|status|ack-jobs');
  process.exit(2);
}
