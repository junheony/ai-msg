import '@fontsource-variable/hahmlet/wght.css';
import { TabTop } from './controls/TabNext';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { BLOG_STATES, type BlogNaverStats, type BlogOwner, type BlogPost, type BlogResponse, type BlogState } from '../../shared/blog-types';
import { ExternalIcon, HubIcon, ReloadIcon } from './HubIcons';
import './blog.css';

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

const OWNERS: { id: BlogOwner; label: string }[] = [{ id: 'naver-bot', label: '네이버 블로그 자동 운영봇' }, { id: 'blog-auto', label: '블로그자동화' }];
const CHANNEL_LABEL: Record<string, string> = { naver: '네이버', wordpress: '워드프레스', tistory: '티스토리', medium: '미디엄' };
const channelLabel = (c: string): string => CHANNEL_LABEL[c] ?? c;
/** The lanes a board always shows, so an idle channel reads as idle rather than as gone. */
const OWNER_CHANNELS: Record<BlogOwner, string[]> = { 'naver-bot': ['naver'], 'blog-auto': ['wordpress', 'tistory', 'medium'] };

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
  const lanes = OWNERS.map((owner) => {
    const own = posts.filter((p) => p.owner === owner.id);
    const channels = [...new Set([...OWNER_CHANNELS[owner.id], ...own.map((p) => p.channel)])];
    return { ...owner, channels: channels.map((channel) => ({ channel, posts: own.filter((p) => p.channel === channel) })) };
  });
  const countOf = (s: BlogState) => posts.filter((p) => p.state === s).length;
  return (
    <section className="bl-board" aria-label="글 상태 보드">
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
    <section className="bl-naver" aria-labelledby="bl-nv" data-testid="blog-naver">
      <div className="bl-naver-head">
        <h2 id="bl-nv" className="bl-h">네이버 조회수와 서로이웃</h2>
        {naver.updatedAt !== null && <span className="bl-quiet">{whenText(naver.updatedAt)} 기준</span>}
      </div>
      {naver.state === 'missing' && <p className="bl-wait" data-testid="blog-naver-wait"><b>데이터 대기 중</b>네이버 봇이 조회수와 이웃 파일을 만들면 여기에 나타나요.</p>}
      {naver.state === 'invalid' && <p className="bl-wait"><b>파일을 읽지 못했어요</b>~/.msg/blog/naver.json 형식을 확인해 주세요.</p>}
      {naver.state === 'ok' && (
        <div className="bl-naver-body">
          <div className="bl-views"><h3 className="bl-sub">주간 조회수</h3><Views weeks={naver.weeklyViews} /></div>
          <div className="bl-neighbors">
            <h3 className="bl-sub">서로이웃</h3>
            {naver.neighbors === null
              ? <p className="bl-quiet">이웃 수가 아직 없어요.</p>
              : <dl><div><dt>전체 이웃</dt><dd>{naver.neighbors.total.toLocaleString('ko-KR')}</dd></div><div><dt>서로이웃</dt><dd>{naver.neighbors.mutual.toLocaleString('ko-KR')}</dd></div><div><dt>수락 대기</dt><dd>{naver.neighbors.pending.toLocaleString('ko-KR')}</dd></div></dl>}
          </div>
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

export function BlogPage({ api = liveBlogApi }: { api?: BlogApi }) {
  const [data, setData] = useState<BlogResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const load = useCallback(async () => {
    try { setData(await api.get()); setError(null); setNow(Date.now()); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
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
      <TabTop />
    <article className="bl" data-testid="blog-page">
      <p className="bl-voice">{data === null ? (error ?? '글 목록을 불러오는 중이에요.') : summaryLine(data.posts)}</p>
      {data !== null && nextLine(data.posts, now) !== null && <p className="bl-next" data-testid="blog-next">{nextLine(data.posts, now)}</p>}
      {data !== null && error !== null && <p className="bl-error" role="status">{error} 마지막으로 받은 내용을 보여 주고 있어요.</p>}
      {notes.length > 0 && <p className="bl-note">{notes.join(' ')}</p>}
      {data !== null && <><Board posts={data.posts} /><Lists posts={data.posts} now={now} /><Naver naver={data.naver} /></>}
    </article>
    </div>
  );
}
