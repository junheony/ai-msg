import type { YappingTgValue, YappingXOwn as XOwn, YappingXSlot, YappingXStage } from '../../shared/hub-types';
import { Clock, Figure, dayText, n } from './YappingTelegram';
import { fmtKstFull, relTime } from './time';

/** English X own content: which rollout stage the lane is in, what is only prepared, and what actually went out. Read-only. */
const STAGE_LABEL: Record<YappingXStage, string> = { off: '꺼짐', prepared: '준비', testing: '테스트', live: '운영', unknown: '확인 불가' };
const STAGES: YappingXStage[] = ['prepared', 'testing', 'live'];
const SLOT_LABEL: Record<YappingXSlot['state'], string> = { planned: '예정', prepared: '초안 준비 · 게시 전', posted: '게시됨', skipped: '건너뜀', failed: '실패' };
/** The bot resets its posting day at 03:00 KST. */
const serviceDay = (ms: number) => new Date(ms + 6 * 3_600_000).toISOString().slice(0, 10);

function StageTrack({ stage }: { stage: YappingXStage }) {
  const at = STAGES.indexOf(stage);
  return <div className="tg-fix xo-stage" data-stage={stage}>
    <span className="tg-fix-label">{STAGE_LABEL[stage]}</span>
    <ol aria-label={`운영 단계 · ${STAGE_LABEL[stage]}`}>{STAGES.map((s, i) => <li key={s} data-on={at >= i ? 'true' : 'false'} aria-current={at === i ? 'step' : undefined}>{STAGE_LABEL[s]}</li>)}</ol>
  </div>;
}
const Na = () => <span className="tg-na">미수집</span>;
const shown = (v: YappingTgValue) => v.value === null ? <Na /> : n(v.value);

function Plan({ plan, now }: { plan: XOwn['plan']; now: number }) {
  if (!plan) return <div className="xo-plan"><div className="tg-subhead"><h4>게시 계획</h4></div><p className="yp-quiet"><Na /> 게시 계획을 아직 받지 못함</p></div>;
  const old = plan.day !== null && plan.day !== serviceDay(now);
  return <div className="xo-plan">
    <div className="tg-subhead"><h4>게시 계획</h4><span className="yp-quiet">{plan.day ? `${dayText(plan.day)} 운영일${old ? ' · 지난 운영일 계획' : ''}` : '운영일 확인 불가'}</span></div>
    {plan.slots.length ? <ol className="xo-slots">{plan.slots.map((s, i) => <li key={`${s.at}-${i}`} data-state={s.state}>
      <Clock iso={s.at} />
      <span className="xo-slot-state">{SLOT_LABEL[s.state]}</span>
      <span className="xo-slot-title" title={s.headline ?? undefined}>{s.url ? <a href={s.url} target="_blank" rel="noopener noreferrer">{s.headline ?? 'X에서 보기'}</a> : s.headline ?? <span className="yp-quiet">{s.state === 'planned' ? '주제 정해지기 전' : '주제 기록 없음'}</span>}</span>
    </li>)}</ol> : <p className="yp-quiet">계획된 글이 없어요</p>}
  </div>;
}

export function YappingXOwn({ xOwn: x, now }: { xOwn?: XOwn; now: number }) {
  if (!x) return null;
  const { posted, cap, prepared, failed } = x.today;
  const metrics: [string, YappingTgValue][] = [['노출', x.metrics.impressions], ['좋아요', x.metrics.likes], ['답글', x.metrics.replies], ['재게시', x.metrics.reposts]];
  const metricReason = [...new Set(metrics.map(([, v]) => v.reason).filter((r): r is string => !!r))];
  return <section className="yp-card tg xo" aria-label="X 영어 원글" data-testid="yapping-xown">
    <div className="yp-section-head">
      <h3>X 영어 원글</h3>
      <span className="yp-card-meta">@cblabx 자체 게시물 · 답글·인용 제외{x.asOf && <> · <time dateTime={x.asOf} title={fmtKstFull(x.asOf)}>{relTime(x.asOf, now)} 집계</time></>}</span>
    </div>
    <div className="yp-card-body">
      {x.reason && <p className="yp-quiet" role="status">{x.reason} · 모든 수치 미수집</p>}
      <div className="tg-bar">
        <span className="yp-label">운영 단계</span>
        {x.stage ? <StageTrack stage={x.stage} /> : <span className="tg-na">미수집</span>}
        <span className="xo-stage-note">{x.stage ? x.stageNote ?? '' : '준비·테스트·운영 중 어느 단계인지 아직 받지 못함'}</span>
      </div>
      <p className="xo-legend yp-quiet">준비와 테스트는 실제 게시 전 단계예요. 실제로 올라간 글은 ‘게시됨’으로만 표시해요.</p>
      <div className="tg-figures">
        <Figure label="오늘 게시됨" value={posted.value} sub={posted.value === null ? posted.reason : <>하루 한도 {cap.value === null ? <Na /> : `${n(cap.value)}건`}</>} />
        <Figure label="초안 준비 · 게시 전" value={prepared.value} sub={prepared.value === null ? prepared.reason : '아직 올라가지 않은 글'} />
        <Figure label="실패" value={failed.value} tone={failed.value ? 'warn' : undefined} sub={failed.value === null ? failed.reason : failed.value ? '확인 필요' : '오늘 실패 없음'} />
        <Figure label="오늘 노출" value={x.metrics.impressions.value} unit="회" sub={x.metrics.impressions.value === null ? x.metrics.impressions.reason : '오늘 게시된 영어 원글 합계'} />
      </div>
      <div className="tg-split">
        <Plan plan={x.plan} now={now} />
        <div className="xo-side">
          <div className="tg-subhead"><h4>반응 · 오늘</h4></div>
          <dl className="tg-kv xo-metrics">{metrics.map(([label, v]) => <div key={label}><dt>{label}</dt><dd>{shown(v)}</dd></div>)}</dl>
          {metricReason.length > 0 && <p className="yp-quiet">{metricReason.join(' · ')}</p>}
          <div className="tg-rejections">
            <h4>실험</h4>
            {x.tests === null ? <p className="yp-quiet"><Na /> 실험 기록을 아직 받지 못함</p>
              : x.tests.length ? <ul className="xo-tests">{x.tests.map((t) => <li key={t.name}><span>{t.name}{t.note && <small className="yp-quiet"> · {t.note}</small>}</span><StageTrack stage={t.stage} /></li>)}</ul>
              : <p className="yp-quiet">진행 중인 실험이 없어요</p>}
          </div>
        </div>
      </div>
      <div className="tg-recent">
        <div className="tg-subhead"><h4>최근 영어 원글</h4></div>
        {x.recent === null ? <p className="yp-quiet"><Na /> 영어 원글만 고른 목록을 아직 받지 못함</p>
          : x.recent.length ? <ol>{x.recent.map((p, i) => <li key={p.url ?? i}>
            {p.at ? <time dateTime={p.at} title={fmtKstFull(p.at)}>{relTime(p.at, now)}</time> : <span className="yp-quiet">시각 없음</span>}
            <div className="tg-recent-body">
              <p className="tg-recent-title" title={p.text}>{p.text || '내용 없음'}</p>
              <div className="tg-recent-links">
                <span>노출 {p.impressions === null ? <Na /> : n(p.impressions)}</span><span>좋아요 {p.likes === null ? <Na /> : n(p.likes)}</span>
                {p.url && <a href={p.url} target="_blank" rel="noopener noreferrer">X에서 보기</a>}
              </div>
            </div>
          </li>)}</ol>
          : <p className="yp-quiet">아직 올라간 영어 원글이 없어요</p>}
      </div>
    </div>
  </section>;
}
