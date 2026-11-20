// msg-boss — 보스 (src/server/hub/controls/boss.ts), for the systemd --user timers.
//
//   tsx scripts/msg-boss.ts scan     → evidence → repeats → rules into ~/.claude/CLAUDE.md·~/.codex/AGENTS.md (backup first)
//                                      → checks for the next REPORT → 승인함 request per DONE branch overdue for main
//   tsx scripts/msg-boss.ts weekly   → a scan, then ~/wiki/log/boss/<day>.md and the overview line
//   tsx scripts/msg-boss.ts dry      → the scan, printed, nothing written
//
// The boss never merges, restarts or deletes; what it finds goes to the rule files, the checks and 승인함.
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { createApprovals } from '../src/server/hub/controls/approvals';
import { createJobs } from '../src/server/hub/controls/jobs';
import { kstTime } from '../src/server/hub/controls/boss';
import fs from 'node:fs';
import { GOAL_TABS, LOOP_SKIP_TABS, loopTodo } from '../src/server/hub/controls/goals';
import { kstDay } from '../src/server/hub/controls/loop';
import { reportLineStatus, tabCoverageLines } from '../src/server/hub/controls/report-line';
import { createBossLive } from '../src/server/hub/controls/loop-live';

const home = os.homedir();
const root = path.join(home, '.msg');
const approvals = createApprovals({ root });
const jobs = createJobs({ home });
const boss = createBossLive({ home, root, jobs, approvals });

const cmd = process.argv[2] ?? 'dry';
if (cmd !== 'scan' && cmd !== 'weekly' && cmd !== 'dry') { console.error('usage: msg-boss scan|weekly|dry'); process.exit(2); }
const s = await boss.scan({ dry: cmd === 'dry' });
console.log(reportLineStatus({ script: fileURLToPath(new URL('./msg-report-line', import.meta.url)), root }));
{
  // 탭별 한 줄: 오늘 실행 / 24h 판정 / 열린 항목 — 모든 루프 탭이 돌고 있는지 보는 줄
  const read = (f: string) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
  const tabs = GOAL_TABS.filter((t) => !LOOP_SKIP_TABS.has(t));
  const openItems = Object.fromEntries(tabs.map((t) => {
    const f = path.join(home, 'wiki', 'goals', `${t}.md`);
    return [t, fs.existsSync(f) ? loopTodo(read(f)).filter((i) => !i.done && !i.owner).length : null];
  }));
  const nowMs = Date.now();
  for (const l of tabCoverageLines({ tabs, decisions: read(path.join(root, 'loop', 'decisions.jsonl')), verdicts: read(path.join(root, 'loop', 'verdicts.jsonl')), openItems, day: kstDay(nowMs), nowMs, kstDay })) console.log(`tab ${l}`);
}
console.log(`${s.at} evidence ${s.evidence.length} · repeats ${s.repeats.length} · rules ${s.rulesAdded.length ? s.rulesAdded.join(',') : '—'} · checks ${s.checks.length} · overdue ${s.overdue.length} · 승인함 ${s.approvals.length} · 승인됐는데 미머지 ${s.unmerged.length}`);
for (const u of s.unmerged) console.log(`  경고: 승인됐지만 ${u.branch} 가 ${u.repo} 의 ${u.base} 에 없음 (카드 ${u.id}, 승인 ${kstTime(u.approvedAt)})`);
for (const r of s.repeats) console.log(`  반복 ${r.label} ×${r.count} (${r.rule}) — ${[...new Set(r.evidence.map((e) => e.source))].slice(0, 3).join(', ')}`);
for (const f of s.overdue) console.log(`  머지 대기 ${f.branch} (${f.path}, DONE ${kstTime(f.doneAt)}${f.mergedAt ? `, 머지 ${kstTime(f.mergedAt)}` : ''})`);
if (cmd === 'weekly') { const w = await boss.weekly(s); console.log(`${w.line}\n→ ${w.file}`); }
