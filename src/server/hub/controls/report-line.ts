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
