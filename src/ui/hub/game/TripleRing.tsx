import { RING_STROKE } from './Ring';

export interface TripleLayer { label: string; pct: number | null; sub?: string }

/**
 * Three concentric rings (YPP: 구독 · 쇼츠 · 롱폼). A missing layer is a dashed track, never a made-up zero.
 * Size is the outer diameter (80). Stroke 5, 3 px gaps.
 */
export function TripleRing({ layers, label, emptyText, size = 56, testId }: { layers: readonly TripleLayer[]; label: string; emptyText: string; size?: 80 | 56; testId?: string }) {
  const stroke = size >= 80 ? 5 : 4;
  const gap = size >= 80 ? 3 : 2;
  const mid = size / 2;
  const outer = RING_STROKE[80] ? (size - stroke) / 2 : (size - stroke) / 2;
  const allEmpty = layers.every((l) => l.pct === null);
  return (
    <figure className={`gm-triple${allEmpty ? ' empty' : ''}`} data-testid={testId} aria-label={`${label}: ${allEmpty ? emptyText : layers.map((l) => `${l.label} ${l.pct === null ? emptyText : `${Math.round(l.pct)}%`}`).join(', ')}`}>
      <div className="gm-ring-svg" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-hidden="true">
          {layers.slice(0, 3).map((l, i) => {
            const r = outer - i * (stroke + gap);
            const c = 2 * Math.PI * r;
            const raw = l.pct;
            const empty = raw === null;
            const pct = raw === null ? 0 : Math.max(0, Math.min(100, raw));
            const met = !empty && pct >= 100;
            return (
              <g key={l.label}>
                <circle className={`gm-ring-track${empty ? ' dashed' : ''}`} cx={mid} cy={mid} r={r} fill="none" strokeWidth={stroke} />
                {!empty && (
                  <circle className={`gm-ring-arc${met ? ' met' : ''}`} cx={mid} cy={mid} r={r} fill="none" strokeWidth={stroke} strokeLinecap="round" transform={`rotate(-90 ${mid} ${mid})`}
                    strokeDasharray={c} strokeDashoffset={c * (1 - pct / 100)} />
                )}
              </g>
            );
          })}
        </svg>
      </div>
      <figcaption>
        <b className="gm-ring-l">{label}</b>
        {allEmpty
          ? <span className="gm-ring-s">{emptyText}</span>
          : <ul className="gm-triple-l">
              {layers.slice(0, 3).map((l) => (
                <li key={l.label}><i />{l.label} {l.pct === null ? '—' : <b className="num">{Math.round(l.pct)}%</b>}{l.sub ? ` · ${l.sub}` : ''}</li>
              ))}
            </ul>}
      </figcaption>
    </figure>
  );
}
