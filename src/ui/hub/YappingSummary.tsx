import type { ReactNode } from 'react';
import type { YappingActionKey, YappingPostCaps, YappingPosts, YappingQtSlot, YappingSourcing, YappingSummary as Summary, YappingTopPost } from '../../shared/hub-types';
import { yappingJobLabel, yappingTopicLabel } from '../../shared/yapping';
import { fmtKstFull, relTime, untilTime } from './time';

/** The bot's own /api/hub_summary, five read-only areas; a missing section says why instead of showing 0. */
const n = (v: number | null, digits = 0) => v === null ? '데이터 없음' : v.toLocaleString('ko-KR', { maximumFractionDigits: digits });
const PENDING_NOTE = '야핑봇이 새 요약 API를 열면 여기에 자동으로 채워져요.';
const hhmm = (iso: string) => new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));

function Card({ title, meta, children, className = '' }: { title: string; meta?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`yp-card ${className}`} aria-label={title}>
    <div className="yp-section-head"><h3>{title}</h3>{meta && <span className="yp-card-meta">{meta}</span>}</div>
    <div className="yp-card-body">{children}</div>
  </section>;
}
function Missing({ reason, whole }: { reason: string; whole: boolean }) {
  return <div className="yp-card-missing" role="status"><p>{reason}</p>{whole && <p className="yp-quiet">{PENDING_NOTE}</p>}</div>;
}
function Chip({ tone, children }: { tone: 'ok' | 'warn' | 'off'; children: ReactNode }) {
  return <span className={`yp-chip yp-chip-${tone}`}><i aria-hidden="true" />{children}</span>;
}
function When({ iso, now, empty = '기록 없음' }: { iso: string | null; now: number; empty?: string }) {
  return iso ? <time dateTime={iso} title={fmtKstFull(iso)}>{relTime(iso, now)}</time> : <span className="yp-quiet">{empty}</span>;
}
function Stats({ items }: { items: [string, ReactNode][] }) {
  return <dl className="yp-stats">{items.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}
function TopList({ title, posts, empty, now }: { title: string; posts: YappingTopPost[]; empty: string; now: number }) {
  return <div className="yp-top">
    <h4>{title}</h4>
    {posts.length ? <ol>{posts.map((p, i) => {
      const text = p.text || '본문 기록 없음';
      const body = <><span className={`yp-top-text${p.text ? '' : ' yp-quiet'}`}>{text}</span><span className="yp-top-num">조회 {n(p.impressions)} · 좋아요 {n(p.likes)}{p.at && <> · <time dateTime={p.at} title={fmtKstFull(p.at)}>{relTime(p.at, now)}</time></>}</span></>;
      return <li key={p.url ?? i}>{p.url ? <a href={p.url} target="_blank" rel="noopener noreferrer" title={p.text || 'X에서 보기'}>{body}</a> : <div>{body}</div>}</li>;
    })}</ol> : <p className="yp-quiet">{empty}</p>}
  </div>;
}

function Replies({ part, whole, now }: { part: Summary['replies']; whole: boolean; now: number }) {
  if (!part.ok) return <Card title="답글"><Missing reason={part.reason} whole={whole} /></Card>;
  const r = part.data;
  const gate = r.gateOpen === true ? <Chip tone="ok">지금 답글 가능</Chip> : r.gateOpen === false ? <Chip tone="off">지금은 답글 쉬는 중</Chip> : <Chip tone="off">답글 가능 여부 모름</Chip>;
  return <Card title="답글" meta={gate} className="yp-card-replies">
    <Stats items={[['오늘 답글', r.doneToday === null ? '데이터 없음' : <>{n(r.doneToday)}<small> / {n(r.dailyCap)}</small></>], ['조회 집계', n(r.withViews)], ['평균 조회', n(r.avgImpressions)], ['최고 조회', n(r.maxImpressions)]]} />
    <TopList title="오늘 조회 많은 답글" posts={r.top} empty="아직 조회가 집계된 답글이 없어요" now={now} />
  </Card>;
}

const SLOT_STATE: Record<YappingQtSlot['state'], string> = { done: '게시', dropped: '건너뜀', pending: '대기', other: '확인 중' };
const LANE = { breaking: '속보', report: '리포트' } as const;
/** "25:00" → "다음날 01:00": the bot's window may run past midnight. */
const clockText = (hhmm: string) => { const [h = 0, m = 0] = hhmm.split(':').map(Number); return h >= 24 ? `다음날 ${String(h - 24).padStart(2, '0')}:${String(m).padStart(2, '0')}` : hhmm; };
const used = (today: number | null, cap: number | null) => today === null ? <span className="yp-quiet">데이터 없음</span> : <span className={cap !== null && today >= cap ? 'yp-full' : ''}>{n(today)}{cap !== null && <small> / {n(cap)}</small>}</span>;
/** Today against each daily limit, plus the spacing and the KST window; a limit the bot did not send says so. */
function Limits({ caps, data }: { caps: YappingPostCaps | null; data: YappingPosts }) {
  if (!caps) return <div className="yp-limits"><h4>하루 게시 한도</h4><p className="yp-quiet">한도 정보 없음 · 아직 받지 못했어요</p></div>;
  const { breaking: b, qt } = data;
  const reportToday = qt ? qt.slots.filter((s) => s.state === 'done' && s.lane === 'report').length : null;
  const none = <span className="yp-quiet">정보 없음</span>;
  const chip = caps.enabled === true ? <Chip tone="ok">한도 적용 중</Chip> : caps.enabled === false ? <Chip tone="off">한도 꺼짐</Chip> : null;
  return <div className="yp-limits">
    <div className="yp-limits-head"><h4>하루 게시 한도</h4>{chip}</div>
    <dl>
      <div><dt>속보</dt><dd>{caps.breakingPerDay === null ? none : used(b?.today ?? null, caps.breakingPerDay)}</dd></div>
      <div><dt>리포트</dt><dd>{caps.reportPerDay === null ? none : used(reportToday, caps.reportPerDay)}</dd></div>
      <div><dt>전체 <small>인용 포함</small></dt><dd>{caps.totalPerDay === null ? none : used(qt?.postedToday ?? null, caps.totalPerDay)}</dd></div>
      <div><dt>최소 간격</dt><dd>{caps.minGapMin === null ? none : <>{n(caps.minGapMin)}<small>분</small></>}</dd></div>
      <div className="yp-limits-window"><dt>운영 시간</dt><dd>{caps.window ? `${clockText(caps.window.start)} ~ ${clockText(caps.window.end)}` : none}</dd></div>
    </dl>
  </div>;
}
function NextQt({ qt, now }: { qt: NonNullable<YappingPosts['qt']>; now: number }) {
  if (qt.nextAt) {
    const until = untilTime(qt.nextAt, now);
    return <p className="yp-next">다음 인용 게시 <time dateTime={qt.nextAt} title={fmtKstFull(qt.nextAt)}>{hhmm(qt.nextAt)}</time>{until ? ` · ${until}` : ' · 지금 차례'}</p>;
  }
  return <p className="yp-next yp-quiet">{qt.due ? '지금 인용 게시 차례' : '다음 예약 없음'}</p>;
}
function Posts({ part, whole, now }: { part: Summary['posts']; whole: boolean; now: number }) {
  if (!part.ok) return <Card title="게시"><Missing reason={part.reason} whole={whole} /></Card>;
  const { breaking: b, qt, caps, originalsToday, top } = part.data;
  const breakingCap = caps?.breakingPerDay ?? b?.cap ?? null;
  return <Card title="게시" meta={originalsToday === null ? '오늘 원글 데이터 없음' : `오늘 원글 ${n(originalsToday)}건`} className="yp-card-posts">
    <div className="yp-lanes">
      <div className="yp-lane">
        <span className="yp-label">속보</span>
        {b ? <><strong>{b.today === null ? '데이터 없음' : <>{n(b.today)}<small> / {n(breakingCap)}</small></>}</strong>
          <p>{b.enabled === false ? '속보 꺼짐 · ' : ''}마지막 속보 <When iso={b.lastAt} now={now} empty="오늘 없음" />{b.covered !== null && ` · 24시간 다룬 주제 ${n(b.covered)}개`}</p></> : <p className="yp-quiet">속보 기록 없음</p>}
      </div>
      <div className="yp-lane">
        <span className="yp-label">인용 게시</span>
        {qt ? <><strong>{qt.postedToday === null ? '데이터 없음' : <>{n(qt.postedToday)}<small>건 게시</small></>}</strong>
          <p>{qt.enabled === false ? '인용 게시 꺼짐 · ' : ''}오늘 슬롯 {qt.slots.length}개 · 게시 {qt.done} · 건너뜀 {qt.dropped} · 대기 {qt.pending}</p>
          <NextQt qt={qt} now={now} /></> : <p className="yp-quiet">인용 게시 기록 없음</p>}
      </div>
    </div>
    <Limits caps={caps} data={part.data} />
    {qt && qt.slots.length > 0 && <ol className="yp-slots" aria-label="오늘 인용 게시 슬롯">{qt.slots.map((s, i) => <li key={`${s.at}-${i}`} data-state={s.state} title={`${fmtKstFull(s.at)} · ${SLOT_STATE[s.state]}`}>
      <time dateTime={s.at}>{hhmm(s.at)}</time><span>{s.lane ? `${LANE[s.lane]} ` : ''}{SLOT_STATE[s.state]}</span>
    </li>)}</ol>}
    {b && b.picks.length > 0 && <div className="yp-picks">
      <h4>최근 고른 속보 주제</h4>
      <ul>{b.picks.map((p, i) => <li key={`${p.topic}-${i}`}>
        <div><strong>{yappingTopicLabel(p.topic)}</strong>{p.official && <span className="yp-tag">공식</span>}{p.verified && <span className="yp-tag">인증</span>}</div>
        <span className="yp-quiet">{p.authors !== null ? `작성자 ${n(p.authors)}명` : ''}{p.authors !== null && p.score !== null ? ' · ' : ''}{p.score !== null ? `점수 ${n(p.score, 1)}` : ''}</span>
        {p.url && <a href={p.url} target="_blank" rel="noopener noreferrer">원문 보기</a>}
      </li>)}</ul>
    </div>}
    <TopList title="조회 많은 원글" posts={top} empty="조회가 집계된 원글이 없어요" now={now} />
  </Card>;
}

const ACTION_LABEL: Record<YappingActionKey, string> = { follow: '팔로우', unfollow: '언팔로우', like: '좋아요', repost: '재게시', post: '게시' };
function Actions({ part, whole }: { part: Summary['actions']; whole: boolean }) {
  if (!part.ok) return <Card title="활동"><Missing reason={part.reason} whole={whole} /></Card>;
  const a = part.data;
  const chip = a.enabled === false ? <Chip tone="off">중지</Chip> : a.enabled === true && a.inWindow === true ? <Chip tone="ok">운영 중</Chip> : a.enabled === true && a.inWindow === false ? <Chip tone="warn">운영 시간 밖</Chip> : <Chip tone="off">상태 모름</Chip>;
  return <Card title="활동" meta={chip} className="yp-card-actions">
    <ul className="yp-meters">{a.counts.map((c) => <li key={c.key}>
      <span className="yp-label">{ACTION_LABEL[c.key]}</span>
      <strong className={c.today !== null && c.cap !== null && c.today > c.cap ? 'yp-over' : ''}>{c.today === null ? '데이터 없음' : <>{n(c.today)}{c.cap !== null && <small> / {n(c.cap)}</small>}</>}</strong>
      {c.today !== null && c.cap !== null && c.cap > 0 && <meter min={0} max={c.cap} value={Math.min(c.today, c.cap)} aria-label={`${ACTION_LABEL[c.key]} 한도 사용량`} />}
    </li>)}</ul>
    <p className="yp-quiet">오늘 자동 활동 · 하루 한도 대비</p>
  </Card>;
}

/** 방금 · N분 전 · N시간 전 from the bot's own age, else from the batch time. */
function batchAge(b: NonNullable<YappingSourcing['lastBatch']>, now: number): string | null {
  if (b.ageMin === null) return b.at ? relTime(b.at, now) : null;
  if (b.ageMin < 1) return '방금';
  if (b.ageMin < 60) return `${Math.floor(b.ageMin)}분 전`;
  if (b.ageMin < 1440) return `${Math.floor(b.ageMin / 60)}시간 전`;
  return `${Math.floor(b.ageMin / 1440)}일 전`;
}
function Sourcing({ part, whole, now }: { part: Summary['sourcing']; whole: boolean; now: number }) {
  if (!part.ok) return <Card title="소싱"><Missing reason={part.reason} whole={whole} /></Card>;
  const { lastBatch: b, reportsPending, reportsTotal } = part.data;
  const age = b ? batchAge(b, now) : null;
  const fresh = !b ? null : b.ok === false ? <Chip tone="warn">수집 실패</Chip> : b.stale === true ? <Chip tone="warn">오래됨</Chip> : b.stale === false ? <Chip tone="ok">최신</Chip> : null;
  const meta = b ? <>{age ? <span title={b.at ? fmtKstFull(b.at) : undefined}>마지막 수집 {age}</span> : <span>수집 시각 데이터 없음</span>}{fresh}</> : '데이터 없음';
  return <Card title="소싱" meta={meta} className="yp-card-sourcing">
    {b ? <Stats items={[['수집한 글', n(b.posts)], ['후보', n(b.candidates)], ['조건 통과', n(b.eligible)], ['새 카드', n(b.newCards)], ['속보로 고름', n(b.breakingPicked)]]} /> : <p className="yp-quiet">데이터 없음 · 최근 수집 묶음 기록이 아직 없어요</p>}
    <p className="yp-line"><span>데이터 리포트 대기</span><strong>{reportsPending === null ? '데이터 없음' : <>{n(reportsPending)}건{reportsTotal !== null && <small> · 전체 {n(reportsTotal)}건</small>}</>}</strong></p>
  </Card>;
}

const BEACON_FRESH_MS = 15 * 60_000;
function Health({ part, whole, now }: { part: Summary['health']; whole: boolean; now: number }) {
  if (!part.ok) return <Card title="건강"><Missing reason={part.reason} whole={whole} /></Card>;
  const h = part.data;
  const failed = h.jobs.filter((j) => j.ok === false).length;
  const beaconAt = h.beacon?.at ? Date.parse(h.beacon.at) : NaN;
  const beaconFresh = Number.isFinite(beaconAt) && now - beaconAt < BEACON_FRESH_MS;
  return <Card title="건강" meta={h.llm === false || failed ? <Chip tone="warn">확인 필요</Chip> : <Chip tone="ok">정상</Chip>} className="yp-card-health">
    <ul className="yp-checks">
      <li><span>마지막 게시</span><When iso={h.lastPostAt} now={now} /></li>
      <li><span>마지막 답글</span><When iso={h.lastReplyAt} now={now} /></li>
      <li><span>글쓰기 엔진</span>{h.llm === true ? <Chip tone="ok">연결됨</Chip> : h.llm === false ? <Chip tone="warn">끊김</Chip> : <span className="yp-quiet">데이터 없음</span>}</li>
      <li><span>브라우저 확장 최근 신호</span>{h.beacon?.at ? <span className={beaconFresh ? '' : 'yp-warn-text'}><When iso={h.beacon.at} now={now} />{h.beacon.auto === true ? ' · 자동' : h.beacon.auto === false ? ' · 수동' : ''}</span> : <span className="yp-quiet">신호 없음</span>}</li>
    </ul>
    {h.jobs.length > 0 ? <details className="yp-jobs">
      <summary>최근 작업 {h.jobs.length}건 · {failed ? <span className="yp-warn-text">실패 {failed}건</span> : '모두 정상'}</summary>
      <ul>{h.jobs.map((j, i) => <li key={`${j.name}-${i}`} data-ok={j.ok === false ? 'fail' : 'ok'}>
        <div><span className="yp-job-name">{yappingJobLabel(j.name)}</span><span className={j.ok === false ? 'yp-warn-text' : 'yp-quiet'}>{j.ok === false ? '실패' : j.ok === true ? '정상' : '결과 모름'} · <When iso={j.at} now={now} /></span></div>
        {j.summary && <p>{j.summary}</p>}
      </li>)}</ul>
    </details> : <p className="yp-quiet">최근 작업 기록 없음</p>}
  </Card>;
}

const AREAS = ['답글 성과', '게시', '활동', '소싱', '건강'];
export function YappingSummaryAreas({ summary, now }: { summary?: Summary; now: number }) {
  // The whole endpoint is missing (HTTP 404 before the bot reload, an older hub server): one notice, not five empty cards.
  if (!summary || summary.reason !== null) {
    return <section className="yp-card yp-summary-pending" aria-label="야핑봇 요약" data-testid="yapping-summary" role="status">
      <div className="yp-section-head"><h3>{summary?.reason ?? '아직 연결 안 됨'}</h3><span className="yp-card-meta">한도·일별 지표·Rising은 기존 기록으로 보여드려요</span></div>
      <div className="yp-card-body"><ul className="yp-pending-areas">{AREAS.map((a) => <li key={a}>{a}</li>)}</ul><p className="yp-quiet">{PENDING_NOTE}</p></div>
    </section>;
  }
  return <>
    <div className="yp-today" data-testid="yapping-summary">
      <Replies part={summary.replies} whole={false} now={now} />
      <Posts part={summary.posts} whole={false} now={now} />
    </div>
    <div className="yp-ops">
      <Actions part={summary.actions} whole={false} />
      <Sourcing part={summary.sourcing} whole={false} now={now} />
      <Health part={summary.health} whole={false} now={now} />
    </div>
  </>;
}
