/* 크라임 매트릭스(/crime?legacy=1 "종목 × 라벨") 허브판의 순수 함수 — 표에서 떼어 테스트한다. */
import type { Evidence } from '../homeHero';

export type MxRow = {
  sym: string;
  b: { tier?: string | null; labels: string[]; cov: number | null; reasons: string[]; chg24: number | null; onsetTs: number | null } | null;
  det: { susp: number | null } | null;
  rk: { score: number | null; chg24: number | null } | null;
  nLab: number;
  hi: boolean;
};

/** 보드 라벨은 규칙 기반 관측(미검증)이다. 라벨 2개 이상 + 커버리지 90% 이상(hi)만 추정, 라벨이 있으면 미확인, 없으면 칩 없음. 확인으로 올리지 않는다. */
export function mxEvidence(r: Pick<MxRow, 'hi' | 'nLab'>): Evidence | null {
  if (r.hi) return '추정';
  return r.nLab > 0 ? '미확인' : null;
}

/** 24h 변화 — 부호 붙여 소수 한 자리. */
export function chg1(v: number | null | undefined): string | null {
  if (v == null || !Number.isFinite(v)) return null;
  return `${v > 0 ? '+' : ''}${v.toFixed(1)}%`;
}

/** 커버리지 — 100 에서 자르고 정수 %. 원시값 100 초과는 title 이 따로 말한다. */
export function covText(c: number | null | undefined): string | null {
  return c == null ? null : `${Math.min(100, c).toFixed(0)}%`;
}

/** 라벨 시작 시각 — 하루 안이면 HH:MM, 넘으면 MM/DD HH:MM (KST 로컬). */
export function onsetText(ts: number | null | undefined, nowMs: number): string | null {
  if (!ts) return null;
  const d = new Date(ts * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  const hm = `${p(d.getHours())}:${p(d.getMinutes())}`;
  return nowMs / 1000 - ts < 86400 ? hm : `${p(d.getMonth() + 1)}/${p(d.getDate())} ${hm}`;
}
