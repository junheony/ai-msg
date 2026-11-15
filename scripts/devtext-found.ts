// devtext-found — a devtext-scan's lines (devtext-lines.json) → FOUND.md: tab, where, the raw line, what ownerText says.
//   npx tsx scripts/devtext-found.ts <scan folder> <FOUND.md>
import fs from 'node:fs/promises';
import path from 'node:path';
import { findDevText, ownerText } from '../src/shared/devtext';

const [dir, outFile] = process.argv.slice(2);
if (!dir || !outFile) { console.error('usage: devtext-found <scan folder> <FOUND.md>'); process.exit(2); }
const lines = JSON.parse(await fs.readFile(path.join(dir, 'devtext-lines.json'), 'utf8')) as { tab: string; viewport: string; where: string; line: string }[];
const SIDEBAR = /pinned-group|date-group|pane-p\d/;
const rows = new Map<string, { tab: string; vps: Set<string>; where: string; line: string; hits: string[] }>();
let total = 0;
for (const l of lines) {
  const hits = findDevText(l.line);
  if (!hits.length) continue;
  total += hits.length;
  // the session list repeats on every tab: count it once, under 세션 목록
  const tab = SIDEBAR.test(l.where) ? 'session-list' : l.tab;
  const key = `${tab}\u0000${l.line}`;
  const r = rows.get(key) ?? { tab, vps: new Set(), where: l.where.replace(/ · .*/, ''), line: l.line, hits: hits.map((h) => `${h.text} (${h.kind})`) };
  r.vps.add(l.viewport);
  rows.set(key, r);
}
const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
const byTab = new Map<string, number>();
for (const r of rows.values()) byTab.set(r.tab, (byTab.get(r.tab) ?? 0) + r.hits.length);
const md = [
  `# 개발자 글자 전수 목록 (${path.basename(dir)})`, '',
  `- 화면 줄 ${lines.length}개 (전 탭 × 1440·390) 를 \`findDevText\` 로 검사`,
  `- 걸린 글자 ${total}건 (탭·폭 중복 포함) · 서로 다른 줄 ${rows.size}개 · 고유 글자 ${[...rows.values()].reduce((n, r) => n + r.hits.length, 0)}건`,
  `- 세션 목록은 모든 탭 왼쪽에 같이 보여서 \`session-list\` 한 번으로 셈`, '',
  '| 탭 | 고유 건수 |', '|---|---|', ...[...byTab.entries()].sort((a, b) => b[1] - a[1]).map(([t, n]) => `| ${t} | ${n} |`), '',
  '| 탭 | 폭 | 위치 | 원문 | 걸린 글자 | 바꾼 말 |', '|---|---|---|---|---|---|',
  ...[...rows.values()].sort((a, b) => a.tab.localeCompare(b.tab)).map((r) => `| ${r.tab} | ${[...r.vps].join('·')} | ${esc(r.where)} | ${esc(r.line.slice(0, 160))} | ${esc(r.hits.join(', '))} | ${esc((ownerText(r.line) || '(숨김)').slice(0, 160))} |`),
];
await fs.writeFile(outFile, md.join('\n') + '\n');
console.log(`걸린 글자 ${total}건, 줄 ${rows.size}개 → ${outFile}`);
