// msg-usage-audit — 사용량 감사 (src/server/hub/controls/usageAudit.ts), weekly from the systemd --user timer.
//
//   tsx scripts/msg-usage-audit.ts run   → ~/wiki/log/usage-audit/<day>.md + one 승인함 draft + ~/.msg/usage-audit/latest.json
//   tsx scripts/msg-usage-audit.ts dry   → the proposals, printed, nothing written
//
// Proposals only: it never stops, disables or deletes anything.
import os from 'node:os';
import path from 'node:path';
import { createApprovals } from '../src/server/hub/controls/approvals';
import { createJobs } from '../src/server/hub/controls/jobs';
import { writeBotAudit } from '../src/server/hub/controls/botAuditStore';
import { createUsageAuditLive } from '../src/server/hub/controls/loop-live';

const home = os.homedir();
const root = path.join(home, '.msg');
const approvals = createApprovals({ root });
const audit = createUsageAuditLive({ home, root, jobs: createJobs({ home }), approvals });

const cmd = process.argv[2] ?? 'dry';
if (cmd !== 'run' && cmd !== 'dry') { console.error('usage: msg-usage-audit run|dry'); process.exit(2); }
const out = await audit.run({ dry: cmd === 'dry' });
for (const i of out.items) console.log(`[${i.verdict}] ${i.area} · ${i.name} — ${i.why} · 절감 ${i.saving}`);
console.log(`${out.line}${out.file ? `\n→ ${out.file}` : ''}${out.approval ? `\n승인함 ${out.approval}` : ''}`);
// 같은 주간 실행에 봇 감사 목록도 갱신 (새 타이머 없음). 실패해도 사용량 감사는 그대로.
if (cmd === 'run') await writeBotAudit(home, root).then((i) => console.log(`봇 감사 ${i.length}건`), (e) => console.error('봇 감사 실패:', (e as Error).message));
