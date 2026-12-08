import type { ReactNode } from 'react';
import { relTime } from './time';
import './tabhero.css';

/**
 * 탭 맨 위 히어로 (r11): 마지막으로 읽은 값을 40/600 으로 크게, 옆에 「N시간 전 값」 13px. 7일 기록이 실제로 있을 때만 32px 스파크라인.
 * 값이 아예 없을 때만 빈 상태 — 아이콘 48px + 한 줄 + 다시 읽기 버튼 하나. 없는 값은 지어내지 않는다.
 */
export interface HeroDelta { value: number; label?: string }
export interface TabHeroProps {
  testId: string;
  /** 40px tile at the left: the account's mark (never a made-up avatar) */
  mark?: ReactNode;
  name?: string;
  handle?: ReactNode;
  /** what the big figure is (팔로워 · 구독자 · 오늘 거래량) */
  label: string;
  value: number | string | null;
  unit?: string;
  /** when the value was read; null = unknown (no 「N시간 전 값」 then) */
  asOf: string | null;
  now: number;
  /** change over the last 7 days */
  delta?: HeroDelta | null;
  /** 7 daily values, oldest first; drawn only when 2+ are real */
  spark?: readonly (number | null)[] | null;
  /** r13: 선을 숫자 옆이 아니라 숫자 줄 아래 한 줄(높이 32px)로. */
  sparkBelow?: boolean;
  /** one quiet line under the figure (다음 게시 시각 …) */
  sub?: ReactNode;
  /** `big` 40px (default) or `mid` 24px for the smaller sibling */
  size?: 'big' | 'mid';
  empty?: { icon: ReactNode; text: string; onRetry?: () => void };
}

export const signText = (n: number): string => (n > 0 ? `+${n.toLocaleString('ko-KR')}` : n < 0 ? `−${(-n).toLocaleString('ko-KR')}` : '±0');

/** The real points of a series; fewer than two cannot make a line. */
export function sparkPoints(values: readonly (number | null)[] | null | undefined): { x: number; y: number }[] | null {
  const pts = (values ?? []).map((v, i) => ({ v, i })).filter((p): p is { v: number; i: number } => p.v !== null && Number.isFinite(p.v));
  if (pts.length < 2) return null;
  const lo = Math.min(...pts.map((p) => p.v)), hi = Math.max(...pts.map((p) => p.v));
  const span = hi - lo || 1, n = (values ?? []).length - 1 || 1;
  return pts.map((p) => ({ x: (p.i / n) * 120, y: hi === lo ? 16 : 30 - ((p.v - lo) / span) * 28 }));
}

export function Spark({ values, label }: { values: readonly (number | null)[] | null | undefined; label: string }) {
  const pts = sparkPoints(values);
  if (!pts) return null;
  return <svg className="th-spark" width="120" height="32" viewBox="0 0 120 32" role="img" aria-label={label} data-testid="hero-spark"><polyline points={pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')} fill="none" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" /></svg>;
}

export function TabHero(p: TabHeroProps) {
  if (p.value === null && p.empty) {
    return <section className="th th-empty" data-testid={p.testId} aria-label={p.label}>
      <span className="th-ico" aria-hidden="true">{p.empty.icon}</span>
      <p className="th-empty-t">{p.empty.text}</p>
      {p.empty.onRetry && <button type="button" className="th-retry" onClick={p.empty.onRetry}>다시 읽기</button>}
    </section>;
  }
  if (p.value === null) return null;
  const shown = typeof p.value === 'number' ? p.value.toLocaleString('ko-KR') : p.value;
  return <section className={`th th-${p.size ?? 'big'}`} data-testid={p.testId} aria-label={p.label}>
    {(p.mark || p.name) && <div className="th-id">
      {p.mark && <span className="th-mark" aria-hidden="true">{p.mark}</span>}
      <span className="th-names">{p.name && <b>{p.name}</b>}{p.handle && <span className="th-handle">{p.handle}</span>}</span>
    </div>}
    <div className="th-fig">
      <strong className="th-val">{shown}{p.unit && <small>{p.unit}</small>}</strong>
      <span className="th-lab">{p.label}</span>
      {p.asOf && <time className="th-ago" dateTime={p.asOf}>{relTime(p.asOf, p.now)} 값</time>}
      {p.delta && <span className="th-chg" data-dir={p.delta.value > 0 ? 'up' : p.delta.value < 0 ? 'down' : 'flat'}>{signText(p.delta.value)}<span>{p.delta.label ?? '7일'}</span></span>}
      {!p.sparkBelow && <Spark values={p.spark} label={`${p.label} 최근 7일`} />}
    </div>
    {p.sparkBelow && <div className="th-spark-row"><Spark values={p.spark} label={`${p.label} 최근 7일`} /></div>}
    {p.sub && <p className="th-sub">{p.sub}</p>}
  </section>;
}
