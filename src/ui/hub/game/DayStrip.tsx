import { nexusDayTone, type DayTone } from './tabHead';

export interface DayCell {
  /** YYYY-MM-DD or a short label for the title. */
  d: string;
  hit: number;
  miss: number;
  wait: number;
}

const TONE_KO: Record<DayTone, string> = { ok: '적중', bad: '빗나감', mix: '일부 적중', empty: '기록 없음' };

/** Compact 7-day tone strip (NEXUS 주간 띠). Reuses the streak-strip cells. */
export function DayStrip({ days, label, testId }: { days: readonly DayCell[]; label?: string; testId?: string }) {
  if (!days.length) return null;
  return (
    <div className="gm-days" data-testid={testId}>
      {label && <p className="gm-days-l">{label}</p>}
      <ol className="gm-strip" aria-label={label ?? '7일'}>
        {days.map((d, i) => {
          const tone = nexusDayTone(d);
          const title = `${d.d}: ${TONE_KO[tone]}${d.hit + d.miss > 0 ? ` (${d.hit}/${d.hit + d.miss})` : ''}`;
          return <li key={d.d || i} className={tone} style={{ ['--i' as string]: i }} title={title}><i /></li>;
        })}
      </ol>
    </div>
  );
}
