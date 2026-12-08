import { HUB_MODES, modeLabel, serverModeId } from '../modes';

/** One entry per server tab (「X」 and 「Telegram」 share one goal file; 확인 필요 is a view of the 개요 and 위키 a reading room, neither a tab with a goal). */
const GOAL_MODES = HUB_MODES.filter((m) => m.id !== 'telegram' && m.id !== 'attn' && m.id !== 'wiki');
import { relTime } from '../time';
import type { LoopStatus } from './types';

type GoalRow = NonNullable<LoopStatus['goals']>[number];

const label = (tab: string) => modeLabel(tab);

/** The 위키 tab is a reading room: no goal of its own, so it is not a tab missing one. */
/** The fold's one line: how many tabs have a goal, how many have none (named in the list's foot). */
export function goalsLine(goals: GoalRow[]): string {
  const missing = GOAL_MODES.filter((m) => m.id !== 'home' && !goals.some((g) => g.tab === serverModeId(m.id))).length;
  const open = goals.filter((g) => g.alerts > 0).length;
  return `목표 ${goals.length}개 탭${open ? ` · 알림 열린 탭 ${open}` : ''}${missing ? ` · 목표 없음 ${missing}` : ''}`;
}

/**
 * 탭별 목표 (~/wiki/goals): the owner's goal, the last passed 목표 실행 job's 결과 (what it made), its 지금 and 다음.
 * Until a job reports, 지금 says so instead of guessing.
 */
export function GoalList({ goals, now }: { goals: GoalRow[]; now: number }) {
  const missing = GOAL_MODES.filter((m) => m.id !== 'home' && !goals.some((g) => g.tab === serverModeId(m.id))).map((m) => m.id === 'x' ? 'X · Telegram' : m.short);
  return (
    <div className="ov-goals" data-testid="ov-goals-list">
      <ul>
        {goals.map((g) => (
          <li key={g.tab}>
            <span className="ov-goal-tab">{label(g.tab)}{g.alerts > 0 && <span className="ov-goal-alert"> 알림 {g.alerts}</span>}</span>
            <p className="ov-goal-t" title={g.source}>{g.goal}</p>
            {g.result && <p className="ov-goal-result" title={g.result.job}><span>결과</span>{g.result.text}<span className="at"> · {relTime(g.result.at, now)}</span></p>}
            <p className="ov-goal-now"><span>지금</span>{g.now ?? (g.job ? '점검 중, 보고 전' : '아직 점검 안 함')}</p>
            <p className="ov-goal-next"><span>다음</span>{g.next ?? '점검 보고에서 정함'}{g.at && <span className="at"> · 점검 {relTime(g.at, now)}</span>}</p>
          </li>
        ))}
      </ul>
      {missing.length > 0 && <p className="ov-goal-foot">목표 문서 없음: {missing.join(', ')}. ~/wiki/goals/&lt;탭&gt;.md 에 오너가 적으면 다음 점검부터 들어가요.</p>}
    </div>
  );
}
