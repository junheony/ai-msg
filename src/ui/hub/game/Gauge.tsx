import { useGrown } from './motion';

export type GaugeTone = 'calm' | 'warn' | 'bad';

/** Tone from the share of the limit used: 주의 at `warnAt`, 위험 at `badAt` (한도 80% / 95%). */
export const gaugeTone = (pct: number, warnAt = 80, badAt = 95): GaugeTone => (pct >= badAt ? 'bad' : pct >= warnAt ? 'warn' : 'calm');

export interface GaugeProps {
  /** Used share 0…100; null = the limit is not known: the number alone, no bar (stated in `emptyText`). */
  pct: number | null;
  label: string;
  /** The number the owner reads ("12.4%", "−184만 원"). */
  valueText: string;
  /** Where the reference tick sits (%); default the 주의 line. */
  tick?: number;
  warnAt?: number;
  badAt?: number;
  emptyText?: string;
  testId?: string;
}

/** 게이지 G: 8px, radius 4, a 2×16 reference tick; the color changes at 주의 / 위험 (M14: 200 ms, no celebration) and says so in a chip. */
export function Gauge({ pct, label, valueText, tick = 80, warnAt = 80, badAt = 95, emptyText, testId }: GaugeProps) {
  const grown = useGrown();
  const known = pct !== null;
  const p = known ? Math.max(0, Math.min(100, pct)) : 0;
  const tone = known ? gaugeTone(p, warnAt, badAt) : 'calm';
  return (
    <div className={`gm-gauge ${tone}${known ? '' : ' empty'}`} data-testid={testId}>
      <p className="gm-gauge-h">
        <span className="gm-gauge-l">{label}</span>
        <b className="gm-gauge-v num">{valueText}</b>
        {tone !== 'calm' && <span className={`gm-chip ${tone}`}>{tone === 'bad' ? '위험' : '주의'}</span>}
      </p>
      {known ? (
        <span className="gm-gauge-bar" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p)} aria-valuetext={`${valueText}${tone === 'calm' ? '' : tone === 'bad' ? ', 위험' : ', 주의'}`}>
          <i style={{ width: grown ? `${p}%` : 0 }} />
          <b className="gm-tick" style={{ left: `${tick}%` }} aria-hidden="true" />
        </span>
      ) : emptyText ? <p className="gm-gauge-e">{emptyText}</p> : null}
    </div>
  );
}
