import type { StudioStage } from '../../../shared/hub-types';

const STATE_KO: Record<StudioStage['state'], string> = { done: '완료', active: '지금', blocked: '막힘', todo: '' };

/**
 * 퀘스트 단계 (12/08, 오너 레퍼런스의 STAGES 목록): 가로 한 줄, 「3/7」 카운터, 지금 단계만 밝게.
 * 단계 이름은 게임 서버가 준 그대로 — 지어낸 단계는 없다.
 */
export function QuestStages({ title, stages, testId }: { title?: string; stages: readonly StudioStage[]; testId?: string }) {
  if (!stages.length) return null;
  const done = stages.filter((s) => s.state === 'done').length;
  const cur = stages.findIndex((s) => s.state === 'active' || s.state === 'blocked');
  return (
    <div className="gm-quest" data-testid={testId}>
      <p className="gm-quest-h">
        {title && <b>{title}</b>}
        <span className="gm-quest-n num" data-testid={testId ? `${testId}-n` : undefined}>{done}/{stages.length}</span>
      </p>
      <ol className="gm-quest-steps" aria-label={`단계 ${done}/${stages.length}`}>
        {stages.map((s, i) => (
          <li key={s.id} data-state={s.state} aria-current={i === cur ? 'step' : undefined}>
            <i aria-hidden="true" />
            <span className="gm-quest-l">{s.label}</span>
            {STATE_KO[s.state] && <span className="gm-quest-s">{STATE_KO[s.state]}</span>}
          </li>
        ))}
      </ol>
    </div>
  );
}
