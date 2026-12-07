import '@fontsource-variable/hahmlet/wght.css';
import { TabTop } from './controls/TabNext';
import { Fold, type TabFocusFacts } from './controls/TabFocus';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BLOG_STATES, type BlogNaverMetrics, type BlogNaverStats, type BlogPost, type BlogResponse, type BlogState } from '../../shared/blog-types';
import { ExternalIcon, HubIcon, ReloadIcon } from './HubIcons';
import { loadErrorText } from './plain';
import './blog.css';
import { Ring } from './game/Ring';
import './game/game.css';

export interface BlogApi { get(): Promise<BlogResponse> }

export const liveBlogApi: BlogApi = {
  async get() {
    const response = await fetch('/api/hub/blog', { method: 'GET', credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(7_000), headers: { accept: 'application/json' } });
    if (!response.ok) throw new Error(`서버가 응답하지 않았어요 (${response.status}). 잠시 뒤 다시 불러와 보세요.`);
    const body = await response.json() as Partial<BlogResponse>;
    if (!Array.isArray(body.posts) || !body.sources || !body.naver) throw new Error('서버 응답이 블로그 자료 형식과 달라요. 서버가 업데이트되면 다시 열어 보세요.');
    return body as BlogResponse;
  },
};

const REFRESH_MS = 60_000;
const NEW_TAB = { target: '_blank', rel: 'noopener noreferrer' } as const;
/** The pipeline's folder names, in the page's language (the code stays in the tooltip). */
const STATE_LABEL: Record<BlogState, string> = { DRAFT: '초안', APPROVED: '승인됨', READY: '발행 대기', DONE: '발행됨' };

/** One bot runs the whole blog since 2026-11-11 (owner: Grok 블로그 봇들을 '네이버 블로그 자동 운영봇' 하나로, ~/wiki/blog-handoff-merged-20261111.md). */
const BOT_LABEL = '네이버 블로그 자동 운영봇';
const CHANNEL_LABEL: Record<string, string> = { naver: '네이버', wordpress: '워드프레스', tistory: '티스토리', medium: '미디엄' };
const channelLabel = (c: string): string => CHANNEL_LABEL[c] ?? c;
/** The lanes a board always shows, so an idle channel reads as idle rather than as gone. */
const BOT_CHANNELS = ['naver'];

const parts = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** KST; a date written without a time stays a date, so no hour is made up. */
export function whenText(value: string): string {
  const p = Object.fromEntries(parts.formatToParts(new Date(value)).map((x) => [x.type, x.value]));
  return value.includes('T') ? `${p.month}.${p.day} ${p.hour}:${p.minute}` : `${p.month}.${p.day}`;
}

const time = (v: string | null): number => (v === null ? Number.POSITIVE_INFINITY : Date.parse(v));
/** Approved or ready, or anything with a date on it: soonest first, undated last. */
export function upcomingPosts(posts: BlogPost[]): BlogPost[] {
  return posts.filter((p) => p.state !== 'DONE' && (p.scheduledAt !== null || p.state !== 'DRAFT')).sort((a, b) => time(a.scheduledAt) - time(b.scheduledAt));
}
export function publishedPosts(posts: BlogPost[]): BlogPost[] {
  const at = (p: BlogPost) => (p.publishedAt === null ? Number.NEGATIVE_INFINITY : Date.parse(p.publishedAt));
  return posts.filter((p) => p.state === 'DONE').sort((a, b) => at(b) - at(a));
}

function Board({ posts }: { posts: BlogPost[] }) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const ph = el?.closest('.hub-page')?.querySelector<HTMLElement>(':scope > .ph');
    if (!el || !ph) return undefined;
    const set = () => el.style.setProperty('--bl-top', `${ph.offsetHeight}px`);
    set();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(set);
    ro.observe(ph);
    return () => ro.disconnect();
  }, []);
  // other channels (워드프레스·티스토리·미디엄) show as their own row only when they have posts
  const channels = [...new Set([...BOT_CHANNELS, ...posts.map((p) => p.channel)])];
  const lanes = [{ id: 'naver-bot', label: BOT_LABEL, channels: channels.map((channel) => ({ channel, posts: posts.filter((p) => p.channel === channel) })) }];
  const countOf = (s: BlogState) => posts.filter((p) => p.state === s).length;
  return (
    <section ref={ref} className="bl-board" aria-label="글 상태 보드">
      <div className="bl-grid bl-columns" aria-hidden="true">
        <span />
        {BLOG_STATES.map((s) => <span key={s} className="bl-col" title={s}>{STATE_LABEL[s]}<b>{countOf(s)}</b></span>)}
      </div>
      {lanes.map((lane) => (
        <div key={lane.id} className="bl-owner" data-testid={`blog-owner-${lane.id}`}>
          <h3 className="bl-owner-name">{lane.label}</h3>
          {lane.channels.map(({ channel, posts: inLane }) => (
            <div key={channel} className="bl-grid bl-lane">
              <h4 className="bl-channel">{channelLabel(channel)}<small>{inLane.length}편</small></h4>
              {BLOG_STATES.map((s) => {
                const cards = inLane.filter((p) => p.state === s);
                return (
                  <div key={s} className="bl-cell" data-state={s} data-empty={cards.length === 0 || undefined}>
                    <span className="bl-cell-state">{STATE_LABEL[s]}</span>
                    {cards.map((p) => <Card key={p.id} post={p} />)}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      ))}
    </section>
  );
}

function Card({ post }: { post: BlogPost }) {
  const when = post.publishedAt ?? post.scheduledAt;
  const inner = <><span className="bl-card-title">{post.title}</span>{when !== null && <time dateTime={when}>{whenText(when)}</time>}</>;
  return post.url !== null
    ? <a className="bl-card" data-state={post.state} href={post.url} {...NEW_TAB}>{inner}</a>
    : <div className="bl-card" data-state={post.state}>{inner}</div>;
}

function Row({ post, when, overdue, noLink }: { post: BlogPost; when: string | null; overdue: boolean; noLink: boolean }) {
  return (
    <li className="bl-row">
      {when !== null ? <time className="bl-date" dateTime={when}>{whenText(when)}</time> : <span className="bl-date bl-none">날짜 미정</span>}
      <span className="bl-row-channel">{channelLabel(post.channel)}</span>
      <span className="bl-row-title">
        {post.url !== null ? <a href={post.url} {...NEW_TAB}>{post.title}<ExternalIcon /></a> : post.title}
        {post.state === 'DRAFT' && <em className="bl-draft">아직 초안</em>}
        {overdue && <em className="bl-overdue">예정일 지남</em>}
      </span>
      {noLink && post.url === null && <span className="bl-none bl-nolink">링크 없음</span>}
    </li>
  );
}

function Lists({ posts, now }: { posts: BlogPost[]; now: number }) {
  const upcoming = useMemo(() => upcomingPosts(posts), [posts]);
  const dated = upcoming.filter((p) => p.scheduledAt !== null);
  const undated = upcoming.filter((p) => p.scheduledAt === null);
  const rows = (ps: BlogPost[], id?: string) => <ul className="bl-rows" data-testid={id}>{ps.map((p) => <Row key={p.id} post={p} when={p.scheduledAt} overdue={p.scheduledAt !== null && Date.parse(p.scheduledAt) < now} noLink={false} />)}</ul>;
  const published = useMemo(() => publishedPosts(posts), [posts]);
  return (
    <div className="bl-lists">
      <section aria-labelledby="bl-up">
        <h2 id="bl-up" className="bl-h">발행 예정</h2>
        {upcoming.length === 0
          ? <p className="bl-quiet">승인되었거나 일정이 잡힌 글이 없어요.</p>
          : <div data-testid="blog-upcoming">
            {dated.length > 0 && rows(dated)}
            {/* approved but with no date yet: the owner's gap, kept apart from the calendar */}
            {undated.length > 0 && <><h3 className="bl-sub">날짜 미정 <b className="num">{undated.length}</b>편</h3>{rows(undated)}</>}
          </div>}
      </section>
      <section aria-labelledby="bl-done">
        <h2 id="bl-done" className="bl-h">발행 완료</h2>
        {published.length === 0
          ? <p className="bl-quiet">아직 발행한 글이 없어요.</p>
          : <ul className="bl-rows" data-testid="blog-published">{published.map((p) => <Row key={p.id} post={p} when={p.publishedAt} overdue={false} noLink />)}</ul>}
      </section>
    </div>
  );
}

function Views({ weeks }: { weeks: BlogNaverStats['weeklyViews'] }) {
  if (weeks.length === 0) return <p className="bl-quiet">주간 조회수가 아직 없어요.</p>;
  const max = Math.max(...weeks.map((w) => w.views), 1);
  const last = weeks[weeks.length - 1]!;
  return (
    <>
      <div className="bl-bars" role="img" aria-label={`주간 조회수 ${weeks.length}주, 최근 ${last.week} ${last.views.toLocaleString('ko-KR')}회`}>
        {weeks.map((w) => (
          <span key={w.week} className="bl-bar-slot" tabIndex={0}>
            <i className="bl-bar" style={{ height: `${Math.max(2, (w.views / max) * 100)}%` }} />
            <span className="bl-tip">{w.week}<b>{w.views.toLocaleString('ko-KR')}회</b></span>
          </span>
        ))}
      </div>
      <div className="bl-axis"><span>{weeks[0]!.week}</span><span>{last.week}</span></div>
      <details className="hub-raw">
        <summary>표로 보기</summary>
        <table className="bl-table"><thead><tr><th>주</th><th>조회수</th></tr></thead><tbody>{weeks.map((w) => <tr key={w.week}><td>{w.week}</td><td>{w.views.toLocaleString('ko-KR')}</td></tr>)}</tbody></table>
      </details>
    </>
  );
}

function Naver({ naver }: { naver: BlogNaverStats }) {
  return (
    <section className="bl-naver" aria-label="네이버 조회수와 서로이웃" data-testid="blog-naver">
      {naver.updatedAt !== null && <p className="bl-quiet">{whenText(naver.updatedAt)} 기준</p>}
      <div className="bl-naver-body">
        <div className="bl-views"><h3 className="bl-sub">주간 조회수</h3><Views weeks={naver.weeklyViews} /></div>
        <div className="bl-neighbors">
          <h3 className="bl-sub">서로이웃</h3>
          {naver.neighbors === null
            ? <p className="bl-quiet">이웃 수가 아직 없어요.</p>
            : <dl><div><dt>전체 이웃</dt><dd>{naver.neighbors.total.toLocaleString('ko-KR')}</dd></div><div><dt>서로이웃</dt><dd>{naver.neighbors.mutual.toLocaleString('ko-KR')}</dd></div><div><dt>수락 대기</dt><dd>{naver.neighbors.pending.toLocaleString('ko-KR')}</dd></div></dl>}
        </div>
      </div>
    </section>
  );
}

const won = (v: number): string => v.toLocaleString('ko-KR');
/** 'YYYY-MM-DD' → '11.20'; the date is already KST, so no Date object (and no time-zone slip). */
const md = (d: string): string => d.slice(5).replace('-', '.');

/** "11.16–11.20" for a run of missing days, or a count when they are scattered. */
export function missingText(missing: string[]): string | null {
  if (missing.length === 0) return null;
  const sorted = [...missing].sort();
  const first = sorted[0]!; const last = sorted[sorted.length - 1]!;
  const span = (Date.parse(last) - Date.parse(first)) / 86_400_000 + 1;
  if (sorted.length === 1) return md(first);
  return span === sorted.length ? `${md(first)}–${md(last)}` : `${sorted.length}일`;
}

function Wow({ m }: { m: BlogNaverMetrics }) {
  if (m.wowPct === null) return <span className="bl-kpi-none">지난주와 비교는 7일치가 다 모이면 보여요</span>;
  const dir = m.wowPct > 0 ? 'up' : m.wowPct < 0 ? 'down' : 'flat';
  const word = dir === 'flat' ? '지난주와 같아요' : `지난주보다 ${Math.abs(m.wowPct).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}% ${dir === 'up' ? '늘었어요' : '줄었어요'}`;
  return <span className="bl-delta" data-dir={dir}><b>{dir === 'up' ? '▲' : dir === 'down' ? '▼' : '–'} {dir !== 'flat' && `${Math.abs(m.wowPct).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}%`}</b> <small>{word}</small></span>;
}

function DailyBars({ daily }: { daily: BlogNaverMetrics['daily'] }) {
  const recent = daily.slice(-30);
  const have = recent.filter((d) => d.views !== null);
  if (have.length === 0) return <p className="bl-quiet">일별 조회수가 아직 없어요.</p>;
  // days before the first figure are not holes in a series, just before it began; holes after it stay as gaps
  const days = recent.slice(recent.findIndex((d) => d.views !== null));
  const max = Math.max(...have.map((d) => d.views!), 1);
  const from = have[0]!.date; const to = have[have.length - 1]!.date;
  return (
    <figure className="bl-daily" data-testid="blog-daily">
      <div className="bl-bars" role="img" aria-label={`일별 조회수 ${md(from)}부터 ${md(to)}까지 ${have.length}일, 없는 날은 비워 뒀어요`}>
        {days.map((d) => (
          <span key={d.date} className="bl-bar-slot" tabIndex={d.views === null ? undefined : 0} data-empty={d.views === null || undefined}>
            {d.views !== null && <i className="bl-bar" data-partial={d.partial || undefined} style={{ height: `${Math.max(2, (d.views / max) * 100)}%` }} />}
            <span className="bl-tip">{md(d.date)}<b>{d.views === null ? '자료 없음' : `${won(d.views)}회${d.partial ? ' · 일부 시간만' : ''}`}</b></span>
          </span>
        ))}
      </div>
      <figcaption className="bl-axis"><span>{md(days[0]!.date)}</span><span>{md(days[days.length - 1]!.date)}</span></figcaption>
    </figure>
  );
}

/** 네이버 성과: tab's first block. Every figure is the file's own; a number that is not there says why instead of showing 0. */
export function Performance({ naver, posts }: { naver: BlogNaverStats; posts: BlogPost[] }) {
  const m = naver.metrics;
  const published = posts.filter((p) => p.state === 'DONE' && p.channel === 'naver').length;
  const when = naver.updatedAt ?? m?.asOf ?? null;
  const gap = m === null ? null : missingText(m.coverage.missing);
  // the file's own note names a server path; the page says the same thing in its own words
  const gapText = gap !== null ? `${gap} 일별 조회수가 아직 없어요. 통계를 넣으면 채워집니다.` : m?.coverage.note && !/~\/|\.json/.test(m.coverage.note) ? m.coverage.note : null;
  return (
    <section className="bl-perf" aria-label="네이버 성과" data-testid="blog-perf">
      <h2 className="bl-h">네이버 성과{m !== null && <small>{md(m.yesterday.date)}까지</small>}{when !== null && <small>{whenText(when)} 기준</small>}</h2>
      {m === null
        ? <p className="bl-quiet">조회수 자료가 아직 없어요. 들어오면 어제 조회수와 지난주 대비 변화가 여기 먼저 나와요.</p>
        : <div className="bl-perf-main">
          <dl className="bl-kpis">
            <div><dt>어제 {md(m.yesterday.date)}</dt><dd>{m.yesterday.views !== null ? <b>{won(m.yesterday.views)}<small>회</small></b> : <span className="bl-kpi-none">아직 없어요</span>}</dd></div>
            <div><dt>7일 합계</dt><dd>{m.views7d !== null ? <b>{won(m.views7d)}<small>회</small></b>
              : m.views7dPartial !== null ? <><b>{won(m.views7dPartial)}<small>회</small></b><span className="bl-kpi-none">일부 날짜만</span></> : <span className="bl-kpi-none">아직 없어요</span>}</dd></div>
            <div><dt>주간 대비</dt><dd><Wow m={m} /></dd></div>
            <div><dt>30일</dt><dd>{m.views30d !== null ? <><b>{won(m.views30d)}<small>회</small></b><span className="bl-kpi-none">{m.views30dComplete ? '30일 전체' : `${m.views30dDays}일치만`}</span></> : <span className="bl-kpi-none">아직 없어요</span>}</dd></div>
            <div><dt>발행한 글</dt><dd><b>{won(published)}<small>편</small></b></dd></div>
          </dl>
          <DailyBars daily={m.daily} />
        </div>}
      {gapText !== null && <p className="bl-quiet bl-perf-gap">{gapText}</p>}
      {m !== null && (
        <div className="bl-perf-lists">
          <section aria-labelledby="bl-top">
            <h3 id="bl-top" className="bl-sub">조회수 상위 5편</h3>
            {m.topPosts.length === 0
              ? <p className="bl-quiet">글별 조회수는 아직 없어요.</p>
              : <ol className="bl-rows bl-top" data-testid="blog-top">{m.topPosts.slice(0, 5).map((t) => (
                <li key={t.id} className="bl-top-row">
                  <span className="bl-row-title">{t.url !== null ? <a href={t.url} {...NEW_TAB}>{t.title}<ExternalIcon /></a> : t.title}</span>
                  <span className="bl-top-views">{won(t.views)}회{t.delta !== null && t.delta !== 0 && <small data-dir={t.delta > 0 ? 'up' : 'down'}> {t.delta > 0 ? '▲' : '▼'} {won(Math.abs(t.delta))}</small>}</span>
                </li>))}</ol>}
          </section>
          <section aria-labelledby="bl-rhythm">
            <h3 id="bl-rhythm" className="bl-sub">발행 리듬</h3>
            {m.cadence7d === null || m.cadenceTarget === null
              ? <>
                <p className="bl-quiet">최근 7일 발행 편수를 아직 못 셌어요.</p>
                <Ring value={null} goal={100} label="주간 발행" emptyText="최근 7일 발행 편수를 아직 못 셌어요" size={56} testId="gm-blog-cadence" />
              </>
              : <>
                <p className="bl-rhythm-line" data-testid="blog-cadence">최근 7일에 <b>{m.cadence7d}편</b> 올렸어요. 목표 {m.cadenceTarget}편{m.cadence7d >= m.cadenceTarget ? '을 채웠어요.' : `까지 ${m.cadenceTarget - m.cadence7d}편 남았어요.`}</p>
                <Ring value={(m.cadence7d / m.cadenceTarget) * 100} goal={100} label="주간 발행" sub={`${m.cadence7d} / ${m.cadenceTarget}편`} emptyText="최근 7일 발행 편수를 아직 못 셌어요" size={56} pulseKey="blog.cadence" testId="gm-blog-cadence" />
              </>}
            {m.adpost !== null && <p className="bl-adpost" data-testid="blog-adpost">애드포스트 <b>{m.adpost.label}</b></p>}
          </section>
        </div>
      )}
    </section>
  );
}

/** One sentence on what is waiting, counted per channel the same way as the board's 승인됨 + 발행 대기 columns. */
export function summaryLine(posts: BlogPost[]): string {
  if (posts.length === 0) return '아직 보드에 올라온 글이 없어요.';
  const waiting = posts.filter((p) => p.state === 'APPROVED' || p.state === 'READY').length;
  const done = posts.filter((p) => p.state === 'DONE').length;
  return waiting > 0 ? `승인된 ${waiting}편이 발행을 기다리고, ${done}편이 나갔어요.` : `기다리는 글 없이 ${done}편이 나갔어요.`;
}

/** The one date the owner needs next: the earliest post still to go out on a set date (overdue ones first). */
export function nextLine(posts: BlogPost[], now: number): string | null {
  const next = upcomingPosts(posts).find((p) => p.scheduledAt !== null);
  if (!next) return null;
  const late = Date.parse(next.scheduledAt!) < now;
  // a dated draft is on the calendar but nobody approved it yet: say so, so the line is not read as a sure post
  return `${late ? '예정일 지남' : '다음 발행'} ${whenText(next.scheduledAt!)} · ${channelLabel(next.channel)} · ${next.title}${next.state === 'DRAFT' ? ' (아직 초안)' : ''}`;
}

/** 맨 위 숫자 (탭 개편 1차): 보드의 승인됨 + 발행 대기 · 발행됨 · 초안 — summaryLine 과 같은 글 집합에서 센다. 0 인 초안은 뺀다. 다음 발행일은 아래 한 줄(nextLine)에만. */
export function blogFacts(posts: BlogPost[], now: number): TabFocusFacts {
  const waiting = posts.filter((p) => p.state === 'APPROVED' || p.state === 'READY').length;
  const done = posts.filter((p) => p.state === 'DONE').length;
  const drafts = posts.filter((p) => p.state === 'DRAFT').length;
  return {
    say: summaryLine(posts),
    nums: [
      { label: '발행 대기', value: `${waiting}편`, accent: waiting > 0 },
      { label: '발행됨', value: `${done}편` },
      ...(drafts > 0 ? [{ label: '초안', value: `${drafts}편` }] : []),
    ],
    meta: nextLine(posts, now),
  };
}

export function BlogPage({ api = liveBlogApi }: { api?: BlogApi }) {
  const [data, setData] = useState<BlogResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const load = useCallback(async () => {
    try { setData(await api.get()); setError(null); setNow(Date.now()); }
    catch (e) { setError(loadErrorText(e)); }
  }, [api]);
  useEffect(() => { void load(); const t = setInterval(() => { void load(); }, REFRESH_MS); return () => clearInterval(t); }, [load]);
  const notes = data === null ? [] : [
    data.sources.pipeline !== 'ok' && '파이프라인 폴더를 읽지 못했어요.',
    data.rejected > 0 && `탈락 ${data.rejected}편은 보드에서 뺐어요.`,
    data.skipped > 0 && `읽지 못한 항목 ${data.skipped}개는 위 숫자에 들어 있지 않아요.`,
  ].filter((n): n is string => typeof n === 'string');
  return (
    <div className="hub-page" data-testid="hub-mode-blog" data-mode="blog">
      <header className="ph">
        <span className="mode-ico"><HubIcon name="pen" size={18} /></span>
        <h1>블로그 자동화</h1>
        <span className="ph-end"><span className="pill">읽기 전용</span><button type="button" className="bl-reload" onClick={() => { void load(); }}><ReloadIcon />다시 불러오기</button></span>
      </header>
      <TabTop focus={data === null ? { say: error } : blogFacts(data.posts, now)} />
      <article className="bl" data-testid="blog-page">
        {data !== null && error !== null && <p className="bl-error" role="status">{error} 마지막으로 받은 내용을 보여 주고 있어요.</p>}
        {data !== null && <Performance naver={data.naver} posts={data.posts} />}
        {notes.length > 0 && <p className="bl-note">{notes.join(' ')}</p>}
        {data !== null && data.naver.state === 'invalid' && <p className="bl-note">네이버 조회수 기록을 읽지 못해 조회수는 빼고 보여 줘요.</p>}
        {data !== null && (
          <div className="tf-pages">
            {data.posts.length > 0 && <Fold title="글 상태 보드" count={`${data.posts.length}편`} testid="blog-board-fold"><Board posts={data.posts} /></Fold>}
            {data.posts.length > 0 && <Fold title="발행 예정 · 발행 완료" count={`${upcomingPosts(data.posts).length + publishedPosts(data.posts).length}편`} testid="blog-lists-fold"><Lists posts={data.posts} now={now} /></Fold>}
            {/* 네이버 봇이 아직 조회수를 안 만들었으면(missing) 아무것도 그리지 않는다 — 빈 상자 금지 */}
            {data.naver.state === 'ok' && <Fold title="네이버 조회수와 서로이웃" count={data.naver.updatedAt !== null ? `${whenText(data.naver.updatedAt)} 기준` : null} testid="blog-naver-fold"><Naver naver={data.naver} /></Fold>}
          </div>
        )}
      </article>
    </div>
  );
}
