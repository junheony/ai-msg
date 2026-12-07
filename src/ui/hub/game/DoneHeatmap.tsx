import { dayBefore } from '../../../shared/hub-game';

const WEEKDAYS = ['월', '화', '수', '목', '금', '토', '일'];
const level = (n: number): 0 | 1 | 2 | 3 => (n <= 0 ? 0 : n <= 3 ? 1 : n <= 8 ? 2 : 3);

/** Monday = 0. */
const wd = (day: string): number => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;

export interface HeatCell { day: string; n: number | null; future: boolean }

/** 12 weeks × 7 days ending with the week of `today`; n = null for a day the server did not count (before it started counting). */
export function heatCells(doneByDay: Readonly<Record<string, number>> | undefined, today: string, weeks = 12): HeatCell[][] {
  const lastMon = dayBefore(today, wd(today));
  return Array.from({ length: weeks }, (_, w) => {
    const mon = dayBefore(lastMon, (weeks - 1 - w) * 7);
    return Array.from({ length: 7 }, (_, d) => {
      const day = dayBefore(mon, -d);
      return { day, n: day > today ? null : doneByDay?.[day] ?? null, future: day > today };
    });
  });
}

/** 12주 작업 히트맵 H (doneByDay): 0 · 기록 없는 칸은 외곽선, 1–3 · 4–8 · 9+ 는 초록 28 · 52 · 78%. */
export function DoneHeatmap({ doneByDay, today, small = false }: { doneByDay: Readonly<Record<string, number>> | undefined; today: string; small?: boolean }) {
  const counted = Object.keys(doneByDay ?? {}).length;
  if (counted === 0) return null;
  const cols = heatCells(doneByDay, today);
  const total = Object.values(doneByDay ?? {}).reduce((s, n) => s + n, 0);
  return (
    <section className={`gm-heat${small ? ' small' : ''}`} aria-label="12주 작업 기록" data-testid="done-heatmap">
      <p className="gm-heat-h"><b>12주 작업</b><span className="gm-heat-s">{counted ? `기록된 ${counted}일 동안 끝난 작업 ${total}건` : '서버가 끝난 작업을 세기 시작하면 채워져요'}</span></p>
      <div className="gm-heat-body">
        <ol className="gm-heat-wd" aria-hidden="true">{WEEKDAYS.map((w, i) => <li key={w}>{i % 2 === 0 ? w : ''}</li>)}</ol>
        <div className="gm-heat-grid" role="img" aria-label={`최근 12주 날짜별 끝난 작업, 합계 ${total}건`}>
          {cols.map((col, w) => (
            <ol key={col[0]!.day} className="gm-heat-col">
              {col.map((c, d) => (
                <li key={c.day} className={`${c.future ? 'future' : `l${c.n === null ? 'x' : level(c.n)}`}${c.day === today ? ' today' : ''}`} style={{ ['--i' as string]: Math.min(w * 7 + d, 80) }}
                  title={c.future ? undefined : `${Number(c.day.slice(5, 7))}/${Number(c.day.slice(8, 10))} ${c.n === null ? '기록 없음' : `${c.n}건`}`}><i /></li>
              ))}
            </ol>
          ))}
        </div>
      </div>
    </section>
  );
}
