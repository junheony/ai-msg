import type { ReactNode } from 'react';
import type { YappingActionKey, YappingPosts, YappingQtSlot, YappingSummary as Summary, YappingTopPost } from '../../shared/hub-types';
import { yappingJobLabel, yappingTopicLabel } from '../../shared/yapping';
import { fmtKstFull, relTime, untilTime } from './time';

/** The bot's own /api/hub_summary, five read-only areas; a missing section says why instead of showing 0. */
const n = (v: number | null, digits = 0) => v === null ? '데이터 없음' : v.toLocaleString('ko-KR', { maximumFractionDigits: digits });
const PENDING_NOTE = '요약 정보를 아직 받지 못했어요. 다른 기록은 계속 확인할 수 있어요.';
export function yappingTime(iso: string | null | undefined, now: number): string {
  return iso && Number.isFinite(Date.parse(iso)) ? `${fmtKstFull(iso)} · ${untilTime(iso, now) ?? relTime(iso, now)}` : '시각 미확인';
}
export function RawNote({ text }: { text?: string | null }) {
  return text ? <details className="yp-raw"><summary>원문 보기</summary><pre>{text}</pre></details> : null;
}

function Card({ title, meta, children, className = '', fold = false }: { title: string; meta?: ReactNode; children: ReactNode; className?: string; fold?: boolean }) {
  return <section className={`yp-card ${className}`} aria-label={title}>
    <div className="yp-section-head"><h3>{title}</h3>{meta && <span className="yp-card-meta">{meta}</span>}</div>
    <>{fold ? <details className="yp-card-fold"><summary>상세 기록 보기</summary><div className="yp-card-body">{children}</div></details> : <div className="yp-card-body">{children}</div>}</>
  </section>;
}
function Missing({ reason, whole }: { reason: string; whole: boolean }) {
  return <div className="yp-card-missing" role="status"><p>이 항목의 기록을 읽지 못했어요.</p><RawNote text={reason} />{whole && <p className="yp-quiet">{PENDING_NOTE}</p>}</div>;
}
function Chip({ tone, children }: { tone: 'ok' | 'warn' | 'off'; children: ReactNode }) {
  return <span className={`yp-chip yp-chip-${tone}`}><i aria-hidden="true" />{children}</span>;
}
function When({ iso, now, empty = '시각 미확인' }: { iso: string | null; now: number; empty?: string }) {
  return iso ? <time dateTime={iso}>{yappingTime(iso, now)}</time> : <span className="yp-quiet">{empty}</span>;
}
function Stats({ items }: { items: [string, ReactNode][] }) {
  return <dl className="yp-stats">{items.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}
function TopList({ title, posts, empty, now }: { title: string; posts: YappingTopPost[]; empty: string; now: number }) {
  return <div className="yp-top">
    <h4>{title}</h4>
    {posts.length ? <ol>{posts.slice(0, 3).map((p, i) => {
      const text = p.text || '본문 기록 없음';
      const body = <><span className={`yp-top-text${p.text ? '' : ' yp-quiet'}`}>{text}</span><span className="yp-top-num">조회 {n(p.impressions)} · 좋아요 {n(p.likes)} · <When iso={p.at} now={now} /></span></>;
      return <li key={p.url ?? i}>{p.url ? <a href={p.url} target="_blank" rel="noopener noreferrer" title={p.text || 'X에서 보기'}>{body}</a> : <div>{body}</div>}</li>;
    })}</ol> : <p className="yp-quiet">{empty}</p>}
  </div>;
}

function Replies({ part, whole, now }: { part: Summary['replies']; whole: boolean; now: number }) {
  if (!part.ok) return <Card title="답글"><Missing reason={part.reason} whole={whole} /></Card>;
  const r = part.data;
  const gate = r.gateOpen === true ? <Chip tone="ok">지금 답글 가능</Chip> : r.gateOpen === false ? <Chip tone="off">지금은 답글 쉬는 중</Chip> : <Chip tone="off">답글 가능 여부 모름</Chip>;
  return <Card title="답글" meta={gate} className="yp-card-replies">
    <Stats items={[['조회 집계', n(r.withViews)], ['평균 조회', n(r.avgImpressions)], ['최고 조회', n(r.maxImpressions)]]} />
    <TopList title="오늘 조회 많은 답글" posts={r.top} empty="아직 조회가 집계된 답글이 없어요" now={now} />
  </Card>;
}

const SLOT_STATE: Record<YappingQtSlot['state'], string> = { done: '게시', dropped: '건너뜀', pending: '대기', other: '확인 중' };
const LANE = { breaking: '속보', report: '리포트' } as const;
function NextQt({ qt, now }: { qt: NonNullable<YappingPosts['qt']>; now: number }) {
  if (qt.nextAt) {
    return <p className="yp-next">다음 인용 게시 <time dateTime={qt.nextAt}>{yappingTime(qt.nextAt, now)}</time></p>;
  }
  return <p className="yp-next yp-quiet">{qt.due === true ? '지금 인용 게시 차례' : qt.due === false ? '다음 예약 없음' : '다음 예약 미확인'}</p>;
}
function Posts({ part, whole, now }: { part: Summary['posts']; whole: boolean; now: number }) {
  if (!part.ok) return <Card title="게시"><Missing reason={part.reason} whole={whole} /></Card>;
  const { breaking: b, qt, originalsToday, top } = part.data;
  return <Card title="게시" meta={originalsToday === null ? '오늘 원글 데이터 없음' : `오늘 원글 ${n(originalsToday)}건`} className="yp-card-posts">
    <div className="yp-lanes">
      <div className="yp-lane">
        <span className="yp-label">속보</span>
        {b ? <><p>{b.enabled === false ? '속보 꺼짐 · ' : ''}마지막 속보 <When iso={b.lastAt} now={now} />{b.covered !== null && ` · 24시간 다룬 주제 ${n(b.covered)}개`}</p></> : <p className="yp-quiet">속보 기록 없음</p>}
      </div>
      <div className="yp-lane">
        <span className="yp-label">인용 게시</span>
        {qt ? <><p>{qt.enabled === false ? '인용 게시 꺼짐 · ' : ''}오늘 슬롯 {qt.slots.length}개 · 게시 {qt.done} · 건너뜀 {qt.dropped} · 대기 {qt.pending}</p>
          <NextQt qt={qt} now={now} /></> : <p className="yp-quiet">인용 게시 기록 없음</p>}
      </div>
    </div>
    {qt && qt.slots.length > 0 && <ol id="yapping-schedule" tabIndex={-1} className="yp-slots" aria-label="오늘 인용 게시 슬롯">{qt.slots.map((s, i) => <li key={`${s.at}-${i}`} data-state={s.state} title={`${fmtKstFull(s.at)} · ${SLOT_STATE[s.state]}`}>
      <time dateTime={s.at}>{yappingTime(s.at, now)}</time><span>{s.lane ? `${LANE[s.lane]} ` : ''}{SLOT_STATE[s.state]}</span>
    </li>)}</ol>}
    {b && b.picks.length > 0 && <details className="yp-picks"><summary>최근 고른 속보 주제</summary>
      <ul>{b.picks.map((p, i) => <li key={`${p.topic}-${i}`}>
        <div><strong>{yappingTopicLabel(p.topic)}</strong>{p.official && <span className="yp-tag">공식</span>}{p.verified && <span className="yp-tag">인증</span>}</div>
        <span className="yp-quiet">{p.authors !== null ? `작성자 ${n(p.authors)}명` : ''}{p.authors !== null && p.score !== null ? ' · ' : ''}{p.score !== null ? `점수 ${n(p.score, 1)}` : ''}</span>
        {p.url && <a href={p.url} target="_blank" rel="noopener noreferrer">원문 보기</a>}
      </li>)}</ul>
    </details>}
    <TopList title="조회 많은 원글" posts={top} empty="조회가 집계된 원글이 없어요" now={now} />
  </Card>;
}

const ACTION_LABEL: Record<YappingActionKey, string> = { follow: '팔로우', unfollow: '언팔로우', like: '좋아요', repost: '재게시', post: '게시' };
function Actions({ part, whole }: { part: Summary['actions']; whole: boolean }) {
  if (!part.ok) return <Card title="활동"><Missing reason={part.reason} whole={whole} /></Card>;
  const a = part.data;
  const chip = a.enabled === false ? <Chip tone="off">중지</Chip> : a.enabled === true && a.inWindow === true ? <Chip tone="ok">운영 중</Chip> : a.enabled === true && a.inWindow === false ? <Chip tone="warn">운영 시간 밖</Chip> : <Chip tone="off">상태 모름</Chip>;
  const unknownKinds = a.counts.some(c => !Object.hasOwn(ACTION_LABEL, c.kind));
  return <Card title="활동" meta={<>{chip}{unknownKinds && <Chip tone="warn">활동 종류 미확인</Chip>}</>} className="yp-card-actions">
    <ul className="yp-meters">{a.counts.map((c, index) => {
      const label = Object.hasOwn(ACTION_LABEL, c.kind) ? ACTION_LABEL[c.kind] : '활동 종류 확인 불가';
      return <li key={`${c.kind ?? 'unknown'}-${index}`} data-state={label === '활동 종류 확인 불가' ? 'unknown' : 'known'}>
      <span className="yp-label">{label}</span>
      <strong className={c.today !== null && c.cap !== null && c.today > c.cap ? 'yp-over' : ''}>{c.today === null ? '미보고' : n(c.today)}<small> / {c.cap === null ? '한도 미보고' : n(c.cap)}</small></strong>
      {c.today !== null && c.cap !== null && c.cap > 0 && <meter min={0} max={c.cap} value={Math.min(c.today, c.cap)} aria-label={`${label} 한도 사용량`} />}
    </li>; })}</ul>
    <p className="yp-quiet">오늘 자동 활동 · 하루 한도 대비</p>
  </Card>;
}

function Sourcing({ part, whole, now }: { part: Summary['sourcing']; whole: boolean; now: number }) {
  if (!part.ok) return <Card title="글 수집"><Missing reason={part.reason} whole={whole} /></Card>;
  const { lastBatch: b, reportsPending, reportsTotal } = part.data;
  const collectedAt = b?.at ? Date.parse(b.at) : NaN;
  const validTime = Number.isFinite(collectedAt) && collectedAt <= now;
  const stale = b?.stale === true;
  const fresh = !b ? null : b.ok === false ? <Chip tone="warn">수집 실패</Chip> : stale ? <Chip tone="warn">오래됨</Chip> : b.stale === false && b.ok === true && validTime ? <Chip tone="ok">최신</Chip> : <Chip tone="off">미확인</Chip>;
  const meta = b ? <><span>마지막 수집 {yappingTime(b.at, now)}</span>{fresh}</> : '데이터 없음';
  return <Card title="글 수집" meta={meta} className="yp-card-sourcing" fold>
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
  const beaconFresh = Number.isFinite(beaconAt) && now >= beaconAt && now - beaconAt < BEACON_FRESH_MS;
  const unknownJobs = h.jobs.filter(j => j.ok !== true && j.ok !== false).length;
  const stale = Number.isFinite(beaconAt) && now - beaconAt >= BEACON_FRESH_MS;
  const needsAttention = h.llm === false || failed > 0 || stale;
  const verified = h.llm === true && beaconFresh && h.jobs.length > 0 && h.jobs.every(j => j.ok === true);
  return <Card title="건강" meta={needsAttention ? <Chip tone="warn">주의</Chip> : verified ? <Chip tone="ok">정상</Chip> : <Chip tone="off">미확인</Chip>} className="yp-card-health" fold>
    <ul className="yp-checks">
      <li><span>마지막 게시</span><When iso={h.lastPostAt} now={now} /></li>
      <li><span>마지막 답글</span><When iso={h.lastReplyAt} now={now} /></li>
      <li><span>글쓰기 엔진</span>{h.llm === true ? <Chip tone="ok">연결됨</Chip> : h.llm === false ? <Chip tone="warn">끊김</Chip> : <span className="yp-quiet">데이터 없음</span>}</li>
      <li><span>브라우저 확장 최근 신호</span>{h.beacon?.at ? <span className={beaconFresh ? '' : 'yp-warn-text'}><When iso={h.beacon.at} now={now} />{stale ? ' · 오래됨' : !beaconFresh ? ' · 시각 미확인' : ''}{h.beacon.auto === true ? ' · 자동' : h.beacon.auto === false ? ' · 수동' : ''}</span> : <span className="yp-quiet">신호 없음</span>}</li>
    </ul>
    {h.jobs.length > 0 ? <details className="yp-jobs">
      <summary>최근 작업 {h.jobs.length}건 · {failed ? <span className="yp-warn-text">실패 {failed}건</span> : unknownJobs ? `결과 모름 ${unknownJobs}건` : '모두 정상'}</summary>
      <ul>{h.jobs.map((j, i) => <li key={`${j.name}-${i}`} data-ok={j.ok === false ? 'fail' : j.ok === true ? 'ok' : 'unknown'}>
        <div><span className="yp-job-name">{/[가-힣]/.test(yappingJobLabel(j.name)) && !/[\/_.]|[a-z]{3,}/i.test(yappingJobLabel(j.name).replace('AI', '').replace('Rising', '')) ? yappingJobLabel(j.name).replace('Rising', '확산 기록') : '추가 작업'}</span><span className={j.ok === false ? 'yp-warn-text' : 'yp-quiet'}>{j.ok === false ? '실패' : j.ok === true ? '정상' : '결과 모름'} · <When iso={j.at} now={now} /></span></div>
        <RawNote text={[j.name, j.summary].filter(Boolean).join("\n")} />
      </li>)}</ul>
    </details> : <p className="yp-quiet">최근 작업 기록 없음</p>}
  </Card>;
}

const AREAS = ['답글 성과', '게시', '활동', '글 수집', '건강'];
export function YappingSummaryAreas({ summary, now }: { summary?: Summary; now: number }) {
  // The whole endpoint is missing (HTTP 404 before the bot reload, an older hub server): one notice, not five empty cards.
  if (!summary || summary.reason !== null) {
    return <section className="yp-card yp-summary-pending" aria-label="SNS 성과 요약" data-testid="yapping-summary" role="status">
      <div className="yp-section-head"><h3>요약 정보를 아직 받지 못했어요</h3><span className="yp-card-meta">받은 기록은 아래에서 계속 확인할 수 있어요</span></div>
      <div className="yp-card-body"><ul className="yp-pending-areas">{AREAS.map((a) => <li key={a}>{a}</li>)}</ul><p className="yp-quiet">{PENDING_NOTE}</p><RawNote text={summary?.reason} /></div>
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
