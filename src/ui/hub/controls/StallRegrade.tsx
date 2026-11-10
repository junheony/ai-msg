import { useCtl } from './context';
import { lastAct } from './CardButtons';
import type { CardActRecord, ControlsState, RunItem } from './types';

/**
 * 멈춤 카드의 상태 한 줄: 수리 잡이 끝난 뒤 "다시 채점 대기 / 내일 채점 / 채점 끝남" 을 짧게 말한다.
 * 수리 잡이 아직 돌거나 막혔으면 CardButtons 의 상태 표시가 이미 말하므로 줄을 내지 않는다.
 */
export function stallRegradeLine(o: { stall: NonNullable<NonNullable<ControlsState['loop']>['stalled']>[number] | null; act: CardActRecord | null; runs: RunItem[] | null; verify?: { byModel?: number; cap?: number } | null }): string | null {
  const { stall, act } = o;
  if (!stall || !act || (act.action !== 'repair' && act.action !== 'custom') || !act.runId) return null;
  const run = o.runs?.find((r) => r.id === act.runId);
  if (!run || (run.live ?? run.alive) || run.working || run.statusKind !== 'done') return null;
  if (!stall.reason.startsWith('검증 미달')) return '수리 완료 · 검증 뒤 멈춤 해제';
  if (stall.regraded?.includes(act.runId)) return '수리 완료 · 다시 채점함, 아직 미달';
  const v = o.verify;
  if (v && typeof v.byModel === 'number' && typeof v.cap === 'number' && v.byModel >= v.cap) return '수리 완료 · 오늘 한도 도달, 내일 채점';
  return '수리 완료 · 검증·승인 뒤 다시 채점 대기';
}

/** The line under a 멈춤 card's title (renders nothing without controls or while there is nothing to say). */
export function StallRegrade({ root }: { root: string }) {
  const ctl = useCtl();
  if (!ctl) return null;
  const st = ctl.feed.state;
  const text = stallRegradeLine({ stall: st?.loop?.stalled.find((s) => s.root === root) ?? null, act: lastAct(st, `stall:${root}`), runs: ctl.feed.runs, verify: st?.loop?.verify ?? null });
  return text ? <span className="ov-regr" role="status" data-stall-regrade>{text}</span> : null;
}
