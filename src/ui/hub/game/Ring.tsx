import { useEffect, useState } from 'react';
import { firstTodayOnce, useCountUp, useGrown } from './motion';

/** 고리 R: 지름 80 · 56 · 32 와 선 8 · 6 · 4 (스펙 §2 부품표). */
export const RING_STROKE: Readonly<Record<number, number>> = { 80: 8, 56: 6, 32: 4 };

export interface RingProps {
  /** 0…100, or null = no data: a dashed track, "—" and `emptyText` — never a made-up zero. */
  value: number | null;
  /** Goal in %; the tick sits there. The arc is ok-colored from the goal up, 주의-colored below it. */
  goal: number;
  label: string;
  /** What the ring counts, one line under it ("오늘 7 / 8건"). */
  sub?: string;
  emptyText: string;
  size?: 80 | 56 | 32;
  /** Same-day pulse key (M2: once per day when the goal is reached). */
  pulseKey?: string;
  unit?: string;
  testId?: string;
}

export function Ring({ value, goal, label, sub, emptyText, size = 80, pulseKey, unit = '%', testId }: RingProps) {
  const stroke = RING_STROKE[size] ?? 8;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const empty = value === null;
  const zero = value === 0;
  const dashed = empty || zero;
  const pct = empty || zero ? 0 : Math.max(0, Math.min(100, value));
  const grown = useGrown();
  const shown = useCountUp(empty ? null : Math.round(pct));
  const met = !empty && pct >= goal;
  const [pulse, setPulse] = useState(false);
  useEffect(() => {
    if (!met || !pulseKey) return;
    // M2: after the arc has closed (M1 900 ms), once a day
    const t = setTimeout(() => { if (firstTodayOnce(`ring.${pulseKey}`)) { setPulse(true); setTimeout(() => setPulse(false), 620); } }, 920);
    return () => clearTimeout(t);
  }, [met, pulseKey]);
  const a = (goal / 100) * 2 * Math.PI - Math.PI / 2;
  const mid = size / 2;
  const tickLen = size >= 80 ? 10 : stroke + 2;
  const r0 = r - tickLen / 2, r1 = r + tickLen / 2;
  return (
    <figure className={`gm-ring s${size}${empty ? ' empty' : zero ? ' zero' : met ? ' met' : ' miss'}${pulse ? ' pulse' : ''}`} data-testid={testId} aria-label={`${label}: ${empty ? emptyText : zero ? (sub ?? '0건') : `${Math.round(pct)}${unit}, 목표 ${goal}${unit}`}`}>
      <div className="gm-ring-svg" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-hidden="true">
          <circle className={`gm-ring-track${dashed ? ' dashed' : ''}`} cx={mid} cy={mid} r={r} fill="none" strokeWidth={stroke} />
          {!empty && !zero && (
            <circle className="gm-ring-arc" cx={mid} cy={mid} r={r} fill="none" strokeWidth={pulse ? stroke + 2 : stroke} strokeLinecap="round" transform={`rotate(-90 ${mid} ${mid})`}
              strokeDasharray={c} strokeDashoffset={grown ? c * (1 - pct / 100) : c} />
          )}
          {!empty && !zero && <line className="gm-ring-tick" x1={mid + r0 * Math.cos(a)} y1={mid + r0 * Math.sin(a)} x2={mid + r1 * Math.cos(a)} y2={mid + r1 * Math.sin(a)} strokeWidth={2} />}
        </svg>
        <span className="gm-ring-v num">{empty ? '—' : <><b>{zero ? 0 : (shown ?? Math.round(pct))}</b>{size >= 56 && !zero && <i>{unit}</i>}</>}</span>
      </div>
      <figcaption>
        <b className="gm-ring-l">{label}</b>
        <span className="gm-ring-s">{empty ? emptyText : zero ? (sub ?? '0건') : sub ?? `목표 ${goal}${unit}`}</span>
      </figcaption>
    </figure>
  );
}
