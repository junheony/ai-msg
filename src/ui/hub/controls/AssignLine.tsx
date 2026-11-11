import { useCtl } from './context';
import { CardButtons } from './CardButtons';

/**
 * 운영 고리 자동 할당 (2026-11-11): under a field with a problem, who has it and how it is going —
 * `담당: ○○ · 맡김 n분 전 · 진행 중/고침/막힘` — and the one button that hands it over now.
 * Nothing without controls; a field with no worker path (no rule) shows nothing.
 */
export function AssignLine({ mode, name }: { mode: string; name: string }) {
  const ctl = useCtl();
  const list = ctl?.feed.state?.loop?.assigns;
  if (!ctl || !list) return null;
  const mine = list.filter((a) => a.mode === mode);
  const latest = mine[0] ?? null;
  const stopped = mine.some((a) => a.stopped);
  return (
    <div className="om-assign" data-testid={`om-assign-${mode}`}>
      {latest && <span className={`om-assign-l ${stopped ? 'bad' : latest.state}`} role="status">{latest.line}{stopped ? ' · 두 번 막혀 멈춤, 정하실 일에 올림' : ''}</span>}
      {!stopped && !(latest?.state === 'running') && <CardButtons card={{ key: `assign:${mode}`, mode, who: name, text: `${name} 알림` }} main={['assign']} />}
    </div>
  );
}
