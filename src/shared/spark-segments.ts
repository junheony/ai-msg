/**
 * 총 자산 스파크라인의 구간 나누기 (트레이딩 탭). risk-equity.json 은 트레이딩 화면이 열려 있을 때만 쌓여서 기록이 빈 날이 있다.
 * 빈 곳은 지어 넣지 않는다: 기록이 있는 구간은 실선(+ 아래 면), 기록이 없는 구간은 양 끝 실측점을 잇는 점선(면 없음)으로만 그린다.
 * 기준은 목업 2차(MOCK2-COMPUTED.json)와 같다: 이웃한 두 점 사이가 12시간을 넘으면 기록 없는 구간.
 */
export const SPARK_GAP_MS = 12 * 3_600_000;

export interface SparkPoint { t: number; v: number }
export interface SparkSegment { kind: 'solid' | 'gap'; pts: SparkPoint[] }

/** 시간순 점들 → 실선 구간과 점선(기록 없음) 구간을 번갈아. 점선 구간은 앞 실선의 끝점과 뒤 실선의 첫 점 두 개뿐. */
export function sparkSegments(points: readonly SparkPoint[], gapMs = SPARK_GAP_MS): SparkSegment[] {
  const pts = points.filter((p) => Number.isFinite(p.t) && Number.isFinite(p.v)).slice().sort((a, b) => a.t - b.t);
  const out: SparkSegment[] = [];
  let run: SparkPoint[] = [];
  for (const p of pts) {
    const prev = run[run.length - 1];
    if (prev && p.t - prev.t > gapMs) {
      out.push({ kind: 'solid', pts: run });
      out.push({ kind: 'gap', pts: [prev, p] });
      run = [];
    }
    run.push(p);
  }
  if (run.length) out.push({ kind: 'solid', pts: run });
  return out;
}

/** 점선 구간의 [시작, 끝] epoch ms 목록 (화면·COMPUTED 기록용). */
export const sparkGaps = (segs: readonly SparkSegment[]): Array<[number, number]> => segs.filter((s) => s.kind === 'gap').map((s) => [s.pts[0]!.t, s.pts[1]!.t]);

/** 그리기 좌표: w×h 상자 안, 위아래 pad 만큼 띄움. 값이 모두 같으면 가운데 한 줄. */
export function sparkScale(points: readonly SparkPoint[], w: number, h: number, pad = 4): (p: SparkPoint) => [number, number] {
  const t0 = Math.min(...points.map((p) => p.t)), t1 = Math.max(...points.map((p) => p.t));
  const lo = Math.min(...points.map((p) => p.v)), hi = Math.max(...points.map((p) => p.v));
  return (p) => [
    pad / 2 + (t1 > t0 ? (p.t - t0) / (t1 - t0) : 1) * (w - pad),
    hi > lo ? pad + ((hi - p.v) / (hi - lo)) * (h - 2 * pad) : h / 2,
  ];
}
