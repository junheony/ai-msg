import type { ReactNode } from 'react';
import type { YappingTelegram as Telegram, YappingTgChannel, YappingTgFixStatus, YappingTgIssue, YappingTgLaneRow, YappingTgPost, YappingTgValue } from '../../shared/hub-types';
import { fmtKstFull, relTime } from './time';

/** Telegram ops & quality: what went out today per channel × lane, what is unknown, and how each quality fix stands. Read-only. */
const QUALITY_BAR = '진짜 중요하고 흥미로운 소식만';
const LANE: Record<string, string> = { hot: '핫 이슈', storyline: '스토리라인', data: '데이터', breaking: '속보', weekly: '위클리', report: '리포트', other: '기타' };
export const tgLane = (lane: string) => LANE[lane] ?? lane;
const FIX_LABEL: Record<YappingTgFixStatus, string> = { not_applied: '미적용', prepared: '준비', testing: '테스트', live: '운영반영', unknown: '확인 불가' };
const FIX_STEPS: YappingTgFixStatus[] = ['prepared', 'testing', 'live'];
const CERTAINTY: Record<YappingTgIssue['certainty'], string> = { confirmed: '확인됨', suspected: '의심', unknown: '확실도 미수집' };
export const n = (v: number) => v.toLocaleString('ko-KR');
const hhmm = (iso: string) => new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
export const dayText = (day: string) => { const [, m, d] = day.split('-').map(Number); return `${m}월 ${d}일`; };
const sourceHost = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return '원문'; } };

function Channel({ channel }: { channel: YappingTgChannel }) {
  return channel.kind === 'public'
    ? <a className="tg-channel" href={`https://t.me/${channel.handle}`} target="_blank" rel="noopener noreferrer">@{channel.handle}</a>
    : <span className="tg-channel tg-private" title="링크와 번호는 표시하지 않아요">{channel.label}</span>;
}
export function Clock({ iso, empty = '없음' }: { iso: string | null; empty?: string }) {
  return iso ? <time dateTime={iso} title={fmtKstFull(iso)}>{hhmm(iso)}</time> : <span className="yp-quiet">{empty}</span>;
}
/** A count, or 미수집 / 확인 불가 with its reason — never a stand-in zero. */
export function Figure({ label, value, unit = '건', tone, sub }: { label: string; value: number | null; unit?: string; tone?: 'warn'; sub?: ReactNode }) {
  return <div className={`tg-figure${value === null ? ' tg-unknown' : ''}${tone ? ` tg-${tone}` : ''}`}>
    <span className="yp-label">{label}</span>
    <strong>{value === null ? '미수집' : <>{n(value)}<small>{unit}</small></>}</strong>
    {sub && <p>{sub}</p>}
  </div>;
}
const reasonOf = (v: YappingTgValue) => v.value === null ? v.reason : null;

function FixTrack({ fix }: { fix: YappingTgFixStatus }) {
  const at = FIX_STEPS.indexOf(fix);
  return <div className="tg-fix" data-fix={fix}>
    <span className="tg-fix-label">{FIX_LABEL[fix]}</span>
    <ol aria-label={`수정 단계 · ${FIX_LABEL[fix]}`}>{FIX_STEPS.map((s, i) => <li key={s} data-on={at >= i ? 'true' : 'false'} aria-current={at === i ? 'step' : undefined}>{FIX_LABEL[s]}</li>)}</ol>
  </div>;
}

const channelOrder = (c: YappingTgChannel) => c.kind === 'public' ? `0${c.handle.toLowerCase()}` : `1${c.label}`;
function LaneTable({ rows: raw, complete }: { rows: YappingTgLaneRow[]; complete: boolean | null }) {
  // Failures first, then public channels by name, private groups last.
  const rows = [...raw].sort((a, b) => Number(!!b.failure) - Number(!!a.failure) || channelOrder(a.channel).localeCompare(channelOrder(b.channel)) || a.lane.localeCompare(b.lane));
  const cell = (v: number | null) => v === null ? <span className="yp-quiet">확인 불가</span> : n(v);
  return <div className="tg-lanes">
    <div className="tg-subhead"><h4>채널 × 레인 · 오늘</h4>{complete === false && <span className="yp-warn-text">최근 기록 밖 발송이 있어 채널별 수치는 일부예요 · 합계는 하루 전체 기준</span>}</div>
    {rows.length ? <table className="tg-table">
      <thead><tr><th scope="col">채널</th><th scope="col">레인</th><th scope="col" className="tg-num">시도</th><th scope="col" className="tg-num">성공</th><th scope="col" className="tg-num">실패</th><th scope="col">마지막 성공</th><th scope="col">마지막 실패</th></tr></thead>
      <tbody>{rows.map((r, i) => <tr key={`${r.channel.kind === 'public' ? r.channel.handle : r.channel.label}-${r.lane}-${i}`} data-fail={r.failure ? 'true' : undefined}>
        <td data-th="채널"><Channel channel={r.channel} /></td>
        <td data-th="레인">{tgLane(r.lane)}</td>
        <td data-th="시도" className="tg-num">{cell(r.attempts)}</td>
        <td data-th="성공" className="tg-num">{cell(r.success)}</td>
        <td data-th="실패" className={`tg-num${r.failure ? ' yp-warn-text' : ''}`}>{cell(r.failure)}</td>
        <td data-th="마지막 성공"><Clock iso={r.lastSuccessAt} empty={r.attempts === null ? '확인 불가' : '없음'} /></td>
        <td data-th="마지막 실패"><Clock iso={r.lastFailureAt} empty={r.attempts === null ? '확인 불가' : '없음'} /></td>
      </tr>)}</tbody>
    </table> : <p className="yp-quiet">오늘은 아직 나간 발송이 없어요</p>}
  </div>;
}

function Sourcing({ t }: { t: Telegram }) {
  const { candidates, rejected, passRate } = t.sourcing;
  const reasons = [...new Set([reasonOf(candidates), reasonOf(rejected), reasonOf(passRate)].filter((x): x is string => !!x))];
  return <div className="tg-sourcing">
    <div className="tg-subhead"><h4>후보 · 탈락</h4></div>
    <dl className="tg-kv">
      <div><dt>후보</dt><dd>{candidates.value === null ? <span className="tg-na">미수집</span> : `${n(candidates.value)}건`}</dd></div>
      <div><dt>탈락</dt><dd>{rejected.value === null ? <span className="tg-na">미수집</span> : `${n(rejected.value)}건`}</dd></div>
      <div><dt>통과율</dt><dd>{passRate.value === null ? <span className="tg-na">미수집</span> : `${(passRate.value * 100).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}%`}</dd></div>
    </dl>
    {reasons.length > 0 && <p className="yp-quiet">{reasons.join(' · ')}</p>}
    <div className="tg-rejections">
      <h4>탈락 사유 <span className="tg-partial">부분 관측</span></h4>
      {t.rejections.items.length
        ? <ul>{t.rejections.items.map((r) => <li key={r.reason}><span>{r.reason}</span><strong>{n(r.count)}건</strong></li>)}</ul>
        : <p className="yp-quiet">{t.rejections.reason ?? '기록된 탈락 사유가 없어요'} · 탈락이 없었다는 뜻은 아니에요</p>}
    </div>
  </div>;
}

const ISSUE_ORIGIN = (issues: Telegram['issues']) => {
  const review = issues.reviewedOn ? `운영자 검수 · ${dayText(issues.reviewedOn)}` : '운영자 검수';
  return issues.origin === 'review' ? `${review} · SNS 성과 기록이 오면 대체돼요` : issues.origin === 'mixed' ? `SNS 성과 기록 + ${review}` : issues.origin === 'summary' ? 'SNS 성과 기록' : '';
};
function Issues({ issues }: { issues: Telegram['issues'] }) {
  const open = issues.items.filter((i) => i.fix !== 'live').length;
  return <div className="tg-issues">
    <div className="tg-subhead"><h4>품질 이슈</h4><span className="yp-quiet">{ISSUE_ORIGIN(issues)}{issues.items.length ? ` · 운영반영 전 ${open}건` : ''}</span></div>
    {issues.items.length ? <ul>{issues.items.map((q, i) => <li key={q.postUrl ?? q.postNumber ?? i} data-fix={q.fix}>
      <div className="tg-issue-head">
        {q.postUrl ? <a href={q.postUrl} target="_blank" rel="noopener noreferrer">{q.postUrl.replace('https://', '')}</a> : <span className="yp-quiet">{q.postNumber ? `게시물 #${q.postNumber} · 링크 없음` : '게시물 링크 없음'}</span>}
        {q.lane && <span className="yp-tag">{tgLane(q.lane)}</span>}
        <span className={`tg-certainty tg-certainty-${q.certainty}`}>{CERTAINTY[q.certainty]}</span>
        {issues.origin === 'mixed' && q.origin === 'review' && <span className="tg-partial">운영자 검수</span>}
        {q.at && <Clock iso={q.at} />}
      </div>
      {q.title && <p className="tg-recent-title" title={q.title}>{q.title}</p>}
      {q.findings.length ? <ul className="tg-findings">{q.findings.map((f) => <li key={f}>{f}</li>)}</ul> : <p className="yp-quiet">세부 내용 기록 없음</p>}
      <FixTrack fix={q.fix} />
    </li>)}</ul> : <p className="yp-quiet">기록된 품질 이슈가 없어요</p>}
  </div>;
}

const IMAGE_KIND_LABEL: Record<string, string> = { photo: '원문 사진', page_capture: '페이지 캡처', highlight: '하이라이트 카드', og: 'OG 이미지', tweet: '트윗 캡처' };
function Recent({ posts, now }: { posts: YappingTgPost[]; now: number }) {
  return <div className="tg-recent">
    <div className="tg-subhead"><h4>최근 발송</h4><span className="yp-quiet">최근 {Math.min(8, posts.length)}건</span></div>
    {posts.length ? <ol>{posts.slice(0, 8).map((p, i) => <li key={`${p.at}-${i}`} data-ok={p.ok === false ? 'fail' : 'ok'}>
      <time dateTime={p.at} title={fmtKstFull(p.at)}>{relTime(p.at, now)}</time>
      <div className="tg-recent-body">
        <div className="tg-recent-meta"><Channel channel={p.channel} /><span className="yp-tag">{tgLane(p.lane)}</span>{p.ok === false && <span className="yp-warn-text">실패</span>}</div>
        {p.title && <p className="tg-recent-title" title={p.title}>{p.title}</p>}
        <p className="yp-quiet">{p.imageKind ? IMAGE_KIND_LABEL[p.imageKind] ?? p.imageKind : '이미지 종류 미기록'}</p>
        <div className="tg-recent-links">
          {p.telegramUrl ? <a href={p.telegramUrl} target="_blank" rel="noopener noreferrer">Telegram에서 보기</a> : <span className="yp-quiet">{p.channel.kind === 'private' ? '비공개 그룹 · 링크 없음' : p.ok === false ? '발송 실패' : '링크 없음'}</span>}
          {p.sourceUrl ? <a href={p.sourceUrl} target="_blank" rel="noopener noreferrer">원문 · {sourceHost(p.sourceUrl)}</a> : <span className="yp-quiet">원문 없음</span>}
        </div>
      </div>
    </li>)}</ol> : <p className="yp-quiet">최근 발송 기록이 없어요</p>}
  </div>;
}

export function YappingTelegram({ telegram: t, now }: { telegram?: Telegram; now: number }) {
  if (!t) return null;
  const head = <div className="yp-section-head">
    <h3>Telegram 운영 · 품질</h3>
    <span className="yp-card-meta">{t.origin === 'none' ? '확인 불가' : `오늘 ${dayText(t.day)} KST`}{t.asOf && <> · <time dateTime={t.asOf} title={fmtKstFull(t.asOf)}>{relTime(t.asOf, now)} 집계</time></>}{t.enabled === false && <span className="yp-chip yp-chip-off"><i aria-hidden="true" />발송 꺼짐</span>}</span>
  </div>;
  if (t.reason) return <section className="yp-card tg" aria-label="Telegram 운영 · 품질" data-testid="yapping-telegram">{head}<div className="yp-card-body"><p className="yp-quiet" role="status">{t.reason} · 모든 수치 확인 불가</p><Issues issues={t.issues} /></div></section>;
  const fails = t.today.failure;
  return <section className="yp-card tg" aria-label="Telegram 운영 · 품질" data-testid="yapping-telegram">
    {head}
    <div className="yp-card-body">
      <div className="tg-bar">
        <span className="yp-label">품질 기준</span>
        <q>{t.policy ?? QUALITY_BAR}</q>
        <span className="tg-bar-status">자동 적용 {t.policyStatus ? <FixTrack fix={t.policyStatus} /> : <span className="tg-na">미수집</span>}</span>
      </div>
      <div className="tg-figures">
        <Figure label="오늘 발송 성공" value={t.today.success} sub={t.today.attempts !== null ? `시도 ${n(t.today.attempts)}건` : '발송 기록 확인 불가'} />
        <Figure label="실패" value={fails} tone={fails ? 'warn' : undefined} sub={fails ? '아래 표에서 채널 확인' : fails === 0 ? '오늘 실패 없음' : '확인 불가'} />
        <Figure label="대기열" value={t.pending.value} sub={t.pending.value === null ? t.pending.reason : '보낼 차례를 기다리는 글'} />
        <Figure label="통과율" value={t.sourcing.passRate.value === null ? null : Math.round(t.sourcing.passRate.value * 100)} unit="%" sub={t.sourcing.passRate.value === null ? t.sourcing.passRate.reason : '후보 중 발송까지 간 비율'} />
      </div>
      {t.style && <p className="yp-quiet" data-testid="yapping-tg-style">뉴스 이미지: 하이라이트 카드 {t.style.highlightCard === true ? '켜짐' : t.style.highlightCard === false ? '꺼짐' : '미보고'} · 히어로 교체 {t.style.replaceHero === true ? '켜짐' : t.style.replaceHero === false ? '꺼짐' : '미보고'}</p>}
      <LaneTable rows={t.today.rows} complete={t.today.complete} />
      <div className="tg-split">
        <Issues issues={t.issues} />
        <Sourcing t={t} />
      </div>
      <Recent posts={t.recent} now={now} />
      {t.coverage && <p className="yp-quiet tg-coverage">수집 범위 · {t.coverage}</p>}
    </div>
  </section>;
}
