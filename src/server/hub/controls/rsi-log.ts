/**
 * 재귀 개선 일지: every decision of the loop that did something (graded, sent back, launched, stopped, filed to 승인함)
 * becomes one line in ~/wiki/log/rsi/YYYY-MM-DD.md and one line in the bot activity feed
 * (~/.msg/activity/msg-loop.jsonl — the overview's 작업 일지 reads it). Once a day the file gets a `## 하루 요약`:
 * what was graded and fixed, what was learned (new lessons and boss rules), what was started next.
 * Append-only except the summary block, which is replaced in place. Nothing here reads or writes a secret.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { redact } from './guard';

export interface CycleLine {
  ts: string;
  /** Short Korean verb: 채점 · 돌려보냄 · 시작 · 멈춤 · 정하실 일 · 학습. */
  step: string;
  /** The run it is about (`jobs:<name>`), if any. */
  run?: string;
  /** `~/jobs/<name>` of the run, for the activity line. */
  jobDir?: string;
  text: string;
  status?: 'done' | 'blocked' | 'info' | 'running';
}

export interface DaySummary { day: string; graded: number; passed: number; sentBack: number; launched: number; stopped: number; toOwner: number; lessons: string[]; rules: string[]; started: string[] }

export const kst = (ms: number) => new Date(ms + 9 * 3600_000).toISOString();
const dayOf = (iso: string) => kst(Date.parse(iso)).slice(0, 10);

export function rsiPaths(home: string, root: string) {
  return { wikiDir: path.join(home, 'wiki', 'log', 'rsi'), activity: path.join(root, 'activity', 'msg-loop.jsonl') };
}

export const SUMMARY_HEAD = '## 하루 요약';

/** The summary block for a day, in plain Korean. Pure. */
export function summaryMarkdown(s: DaySummary): string {
  return [
    SUMMARY_HEAD,
    `- 검증: ${s.graded}건 채점 → 통과 ${s.passed} · 돌려보냄 ${s.sentBack}`,
    `- 실행: 다음 작업 ${s.launched}건 시작${s.stopped ? ` · 멈춤 ${s.stopped}건` : ''}${s.toOwner ? ` · 정하실 일 ${s.toOwner}건` : ''}`,
    `- 배운 것(채점 지적·규칙 ${s.lessons.length}건): ${s.lessons.length ? '' : '없음'}`,
    ...s.lessons.slice(0, 8).map((l) => `  - ${l}`),
    `- CLAUDE.md/AGENTS.md 에 오른 규칙: ${s.rules.length ? s.rules.join(', ') : '없음'}`,
    `- 시작한 다음 작업: ${s.started.length ? '' : '없음'}`,
    ...s.started.slice(0, 8).map((t) => `  - ${t}`),
  ].join('\n');
}

/** `md` with its summary block replaced (or added at the top, under the title). Pure. */
export function withSummary(md: string, block: string): string {
  const i = md.indexOf(SUMMARY_HEAD);
  if (i >= 0) {
    const rest = md.slice(i + SUMMARY_HEAD.length);
    const end = rest.search(/\n##\s/);
    return md.slice(0, i) + block + (end < 0 ? '\n' : rest.slice(end));
  }
  const nl = md.indexOf('\n');
  return nl < 0 ? `${md}\n\n${block}\n` : `${md.slice(0, nl + 1)}\n${block}\n${md.slice(nl + 1)}`;
}

export function createRsiLog(o: { home: string; root: string; secrets?: string[] }) {
  const p = rsiPaths(o.home, o.root);
  const file = (day: string) => path.join(p.wikiDir, `${day}.md`);
  const ensure = async (day: string) => {
    await fs.mkdir(p.wikiDir, { recursive: true });
    try { await fs.access(file(day)); } catch { await fs.writeFile(file(day), `# 재귀 개선 루프 일지 ${day}\n\n## 사이클\n`); }
  };
  return {
    paths: p,
    file,
    async line(l: CycleLine): Promise<void> {
      const day = dayOf(l.ts);
      const text = redact(l.text, o.secrets ?? []).replace(/\s+/g, ' ').trim().slice(0, 400);
      await ensure(day);
      await fs.appendFile(file(day), `- ${kst(Date.parse(l.ts)).slice(11, 16)} **${l.step}**${l.run ? ` \`${l.run}\`` : ''} — ${text}\n`);
      await fs.mkdir(path.dirname(p.activity), { recursive: true, mode: 0o700 });
      const act = { ts: kst(Date.parse(l.ts)).replace(/\.\d+Z$/, '+09:00'), bot: 'msg-loop', title: `재귀 개선 · ${l.step}`, status: l.status ?? 'info', detail: text, ...(l.jobDir ? { job_dir: l.jobDir } : {}) };
      await fs.appendFile(p.activity, JSON.stringify(act) + '\n');
    },
    async summary(s: DaySummary): Promise<string> {
      await ensure(s.day);
      const md = await fs.readFile(file(s.day), 'utf8');
      await fs.writeFile(file(s.day), withSummary(md, summaryMarkdown(s)));
      return file(s.day);
    },
  };
}

export type RsiLog = ReturnType<typeof createRsiLog>;
