import type { StudioStage } from '../../../shared/hub-types';
import { stageCellFill } from './tabHead';

const STATE_KO: Record<StudioStage['state'], string> = { done: '완료', active: '진행', blocked: '막힘', todo: '대기' };

/** A compact found/total cell row per stage, capped at 12 cells (스펙 게임 단계 칸). */
export function StageCells({ stages, testId }: { stages: readonly StudioStage[]; testId?: string }) {
  if (!stages.length) return <p className="gm-empty" data-testid={testId}>진행 단계가 아직 없어요.</p>;
  return (
    <ul className="gm-cells" data-testid={testId}>
      {stages.map((s) => {
        const { cells, filled } = stageCellFill(s.found, s.total);
        const word = STATE_KO[s.state] ?? s.state;
        return (
          <li key={s.id} data-state={s.state}>
            <span className="gm-cells-l">{s.label} <b className="num">{s.found}/{s.total}</b> · {word}</span>
            {cells > 0 && (
              <ol className="gm-cells-row" aria-hidden="true">
                {Array.from({ length: cells }, (_, i) => <li key={i} className={i < filled ? 'on' : ''}><i /></li>)}
              </ol>
            )}
          </li>
        );
      })}
    </ul>
  );
}
