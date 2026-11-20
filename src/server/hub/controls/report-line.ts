import { execFileSync } from 'node:child_process';
import path from 'node:path';

// msg-boss 가 verdicts 코호트(활성화 이후 첫 20건)를 한 줄로 보여 준다.
// 활성화 마커(~/.msg/loop/report-line-baseline.json)가 없거나 로그가 회전·변조·부분 기록이면 unavailable — 통과로 세지 않는다.
export function reportLineStatus(opts: { script: string; root: string; run?: typeof execFileSync }): string {
  const run = opts.run ?? execFileSync;
  try {
    const out = run('python3', [opts.script, 'metrics', path.join(opts.root, 'loop', 'verdicts.jsonl'), '--baseline', path.join(opts.root, 'loop', 'report-line-baseline.json')],
      { encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'pipe'] });
    return `report-line ${String(out).trim()}`;
  } catch {
    return 'report-line unavailable: activation marker or valid verdict cohort required';
  }
}

/** One line per loop tab: goal runs launched today / verdicts in the last 24h / open items in its goal file. Pure over the files' text. */
export function tabCoverageLines(o: { tabs: readonly string[]; decisions: string; verdicts: string; openItems: Record<string, number | null>; day: string; nowMs: number; kstDay: (ms: number) => string }): string[] {
  const rows = (t: string) => t.split('\n').flatMap((l) => { try { return [JSON.parse(l) as Record<string, unknown>]; } catch { return []; } });
  const launched = new Map<string, number>(), judged = new Map<string, number>();
  for (const d of rows(o.decisions)) {
    if (d.act === 'launched' && typeof d.goal === 'string' && typeof d.ts === 'string' && o.kstDay(Date.parse(d.ts)) === o.day) launched.set(d.goal, (launched.get(d.goal) ?? 0) + 1);
  }
  for (const v of rows(o.verdicts)) {
    if (typeof v.tab === 'string' && typeof v.ts === 'string' && o.nowMs - Date.parse(v.ts) < 86_400_000) judged.set(v.tab, (judged.get(v.tab) ?? 0) + 1);
  }
  return o.tabs.map((t) => `${t}: 실행 ${launched.get(t) ?? 0} · 판정 ${judged.get(t) ?? 0} · 열린 항목 ${o.openItems[t] ?? '파일 없음'}`);
}
