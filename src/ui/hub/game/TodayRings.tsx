import { kstDay } from '../../../shared/hub-game';
import type { HubGame } from '../../../shared/hub-types';
import { Ring } from './Ring';
import { decideRateToday, doneRateToday, healthToday, type DecidedLike } from './rates';

/** 오늘의 고리 (개요): 값이 있는 고리만. 하나면 큰 고리 하나. 0건은 실제로 0일 때만. */
export function TodayRings({ game, decided, now }: { game: HubGame | undefined; decided: readonly DecidedLike[] | null | undefined; now: number }) {
  const today = kstDay(now);
  const done = doneRateToday(game, today);
  const health = healthToday(game);
  const dec = decideRateToday(decided, now);
  const showDone = done.ended !== null; // recorded day (incl. real 0)
  const showHealth = health !== null;
  const showDecide = dec.n !== null && dec.n > 0;
  const n = (showDone ? 1 : 0) + (showHealth ? 1 : 0) + (showDecide ? 1 : 0);
  if (n === 0) return null;
  const size = n === 1 ? 80 : 80;
  return (
    <section className="gm-rings" data-n={n} aria-label="오늘의 고리" data-testid="today-rings">
      {showDone && (
        <Ring
          testId="ring-done" pulseKey="done" label="작업 완료" goal={90} value={done.pct}
          sub={done.ended === 0 ? '0건' : done.done !== null ? `목표 90% · ${done.done} / ${done.ended}건` : `목표 90%`}
          emptyText="오늘 끝난 작업이 아직 없어요" size={size}
        />
      )}
      {showHealth && (
        <Ring
          testId="ring-health" pulseKey="health" label="건강 점수" goal={80} unit="점" value={health}
          sub="목표 80점 · 오늘 가장 낮았던 점수" emptyText="오늘 기록이 아직 없어요" size={size}
        />
      )}
      {showDecide && (
        <Ring
          testId="ring-decide" pulseKey="decide" label="12시간 안 결정" goal={80} value={dec.pct}
          sub={`목표 80% · ${dec.fast} / ${dec.n}건`} emptyText="오늘 결정한 일이 없어요" size={size}
        />
      )}
    </section>
  );
}
