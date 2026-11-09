import type { YappingSelfImprove as Data } from '../../shared/hub-types';
import { yappingTime } from './YappingSummary';

const delta = (value: number | null) => value === null ? '미보고' : `${value > 0 ? '+' : ''}${value.toLocaleString('ko-KR')}명`;
const state = (enabled: boolean | null) => enabled === null ? '상태 미보고' : enabled ? '켜짐' : '꺼짐 · 측정만';

export function YappingSelfImprove({ data, now }: { data?: Data; now: number }) {
  if (!data) return null;
  return <section className="yp-card yp-si" aria-label="자기개선 루프" data-testid="yapping-self-improve">
    <div className="yp-section-head"><h3>자기개선 루프</h3><span className="yp-card-meta">{state(data.enabled)} · 읽기 전용</span></div>
    <div className="yp-card-body">
      <dl className="yp-si-stats">
        <div><dt>마지막 실행</dt><dd>{data.lastRun ? yappingTime(data.lastRun, now) : '미보고'}</dd></div>
        <div><dt>24시간 팔로워</dt><dd>{delta(data.followersDelta24h)}</dd></div>
        <div><dt>진행 중 실험</dt><dd>{data.activeExperiments === null ? '미보고' : `${data.activeExperiments.toLocaleString('ko-KR')}개`}</dd></div>
      </dl>
      {data.topInsight && <div><h4>핵심 인사이트</h4><p className="yp-si-insight">{data.topInsight}</p></div>}
      {(data.killSwitch || data.file) && <p className="yp-quiet">{data.killSwitch && <>중지: <code>{data.killSwitch}</code></>}{data.killSwitch && data.file && ' · '}{data.file && <>상세: <code>{data.file}</code></>}</p>}
    </div>
  </section>;
}
