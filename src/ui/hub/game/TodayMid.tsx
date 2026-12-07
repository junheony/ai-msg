import type { HubGame } from '../../../shared/hub-types';

/** 5th review P1-3: between 오늘의 고리 and 무장애 연속 — today's resolved count and the achievement closest to being earned. */
export function TodayMid({ game }: { game: HubGame }) {
  const next = game.achievements
    .filter((a) => !a.earned && a.locked !== 'p2')
    .sort((a, b) => b.progress - a.progress)[0] ?? null;
  const pct = next ? Math.round(Math.max(0, Math.min(1, next.progress)) * 100) : 0;
  return (
    <div className="gm-today-mid" data-testid="today-mid">
      <div className="gm-tm-cell">
        <span className="gm-tm-k">오늘 해결</span>
        <span className="gm-tm-v"><b className="num">{game.resolvedToday}</b>건</span>
      </div>
      <div className="gm-tm-cell" data-testid="today-next-badge">
        <span className="gm-tm-k">가장 가까운 업적</span>
        {next ? (
          <>
            <span className="gm-tm-l">{next.label}</span>
            <span className="gm-tm-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={`${next.label} 진행`}><i style={{ width: `${pct}%` }} /></span>
            <span className="gm-tm-d">{next.detail}{next.rule ? ` · ${next.rule}` : ''}</span>
          </>
        ) : <span className="gm-tm-d">진행 중인 업적이 없어요</span>}
      </div>
    </div>
  );
}
