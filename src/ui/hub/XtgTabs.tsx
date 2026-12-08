import { useMemo, useState, type ReactNode } from 'react';
import type { HubMode, SnsChannel, SnsPerformance, SnsStat, XtgData, XtgTgItem } from '../../shared/hub-types';
import { snsCompact } from '../../shared/sns';
import { yappingDateKst } from '../../shared/yapping';
import { XTG_LANE_LABEL, XTG_TOPIC_LABEL, XTG_WATCH_FILTERS, filterWatch, noEmoji, preview, tgHeadline, topSources, viewsText, xHeadline } from '../../shared/xtg';
import { CtlConfirm } from './controls/Confirm';
import { useCtl } from './controls/context';
import { TabTop } from './controls/TabNext';
import { plain } from './plain';
import { TabHero } from './TabHero';
import { RecentPosts } from './RecentPosts';
import { TgMark, XMark } from './ChannelMark';
import { audienceChange, followerSpark, lastAudience, nextPostAt, recentPosts } from './snsHero';
import { rereadHubTabs } from './controls/TabButtons';
import { relTime } from './time';
import { SnsOverview, snsWhen } from './SnsPerformance';
import { XAutoStatus, YappingAutomation } from './YappingHome';
import { yappingTime } from './YappingSummary';
import './xtg.css';

const WATCH_SHOWN = 8;
/** Shown open at the top of a list; the rest wait behind one fold (ALL-TABS 11-15: 상위 3개만 펼침). */
const TOP = 3;
const NONE = { unread: '운영 기록을 읽지 못했어요. 잠시 뒤 다시 확인해 주세요.', before: '수집 전이에요' };

function Chips<T extends string>({ label, value, options, onPick }: { label: string; value: T; options: { id: T; label: string }[]; onPick: (id: T) => void }) {
  return <div className="xtg-chips" role="group" aria-label={label}>{options.map((o) => <button type="button" key={o.id} aria-pressed={value === o.id} onClick={() => onPick(o.id)}>{o.label}</button>)}</div>;
}

function NewsItem({ n, i, now }: { n: XtgData['news'][number]; i: number; now: number }) {
  return <li>
    <span className="xtg-rank" aria-label={`${i + 1}번째`}>{i + 1}</span>
    <div className="xtg-news-body">
      <p className="xtg-news-title">{n.headline}</p>
      {n.why && <p className="xtg-why"><span>왜 중요한가</span>{n.why}</p>}
      <p className="xtg-meta"><span>{n.source}</span><time dateTime={n.at}>{snsWhen(n.at, now)}</time><span>{n.proof}</span>{n.importance !== null && <span>중요도 {n.importance}/5</span>}<a className="xtg-orig" href={n.href} target="_blank" rel="noopener noreferrer">원문 ▸</a></p>
    </div>
  </li>;
}

function MustKnow({ xtg, now }: { xtg?: XtgData; now: number }) {
  if (!xtg?.ok) return null;
  const items = xtg?.news ?? [];
  const rest = items.slice(TOP);
  return <section className="xtg-sec" aria-label="꼭 알아야 할 소식">
    <div className="xtg-head"><h3>꼭 알아야 할 소식</h3><span>{xtg?.ok ? '중요도 순 · 최근 3일' : ''}</span></div>
    {!xtg?.ok ? null
      : items.length === 0 ? <p className="xtg-none">최근 3일 동안 중요도가 높은 새 소식은 없어요.</p>
        : <>
          <ol className="xtg-news">{items.slice(0, TOP).map((n, i) => <NewsItem key={n.id} n={n} i={i} now={now} />)}</ol>
          {rest.length > 0 && <details className="xtg-fold" data-testid="x-news-rest">
            <summary>나머지 {rest.length}건</summary>
            <ol className="xtg-news">{rest.map((n, i) => <NewsItem key={n.id} n={n} i={i + TOP} now={now} />)}</ol>
          </details>}
        </>}
  </section>;
}

function Work({ xtg, now, mode }: { xtg?: XtgData; now: number; mode: HubMode }) {
  const qt = mode.summary?.posts.ok ? mode.summary.posts.data.qt : null;
  const rows = [...(xtg?.work ?? [])];
  const reserved = qt ? qt.pending : null;
  const planned = qt?.nextAt ? <>다음 게시 <time dateTime={qt.nextAt}>{yappingTime(qt.nextAt, now)}</time> · 오늘 예약 {reserved ?? 0}건</> : qt ? (qt.due === false ? '오늘 남은 예약이 없어요' : '게시 차례예요') : null;
  if (!planned && rows.length === 0) return null; // a heading over nothing reads as a hole
  return <section className="xtg-sec" aria-label="지금 작업 중">
    <div className="xtg-head"><h3>지금 작업 중</h3><span>자동화가 하고 있는 일</span></div>
    <ul className="xtg-work">
      {planned && <li><span className="xtg-work-label">예약된 글</span><span className="xtg-work-state">{planned}</span><span className="xtg-work-at" /></li>}
      {rows.map((r) => <li key={r.label}><span className="xtg-work-label">{r.label}</span><span className="xtg-work-state">{r.state}</span><span className="xtg-work-at">{r.at && <time dateTime={r.at}>{yappingTime(r.at, now)}</time>}</span></li>)}
    </ul>
  </section>;
}

function Watch({ xtg, now }: { xtg?: XtgData; now: number }) {
  const [filter, setFilter] = useState<'all' | 'news' | 'tip' | 'market'>('all');
  const [all, setAll] = useState(false);
  const shown = useMemo(() => filterWatch(xtg?.watch ?? [], filter), [xtg, filter]);
  const rows = all ? shown : shown.slice(0, WATCH_SHOWN);
  const total = xtg?.ok ? xtg.watch.length : 0;
  if (!xtg?.ok) return null;
  return <details className="xtg-fold xtg-sec" aria-label="감시 중 좋은 글" data-testid="x-watch">
    <summary>감시 중 좋은 글 {total}개<span>{xtg?.scannedAt ? `${yappingTime(xtg.scannedAt, now)} 확인 · 조회가 빨리 늘어난 순` : ''}</span></summary>
    <Chips label="글 종류" value={filter} options={XTG_WATCH_FILTERS} onPick={(f) => { setFilter(f); setAll(false); }} />
    {!xtg.watch.length ? <p className="xtg-none">감시 목록에서 잡힌 글이 아직 {NONE.before}.</p>
        : !shown.length ? <p className="xtg-none">이 종류로 잡힌 글이 없어요.</p>
          : <ul className="xtg-feed">{rows.map((p) => <li key={p.id}>
            <p className="xtg-meta"><strong>{p.author}</strong>{p.at && <time dateTime={p.at}>{snsWhen(p.at, now)}</time>}<span>{XTG_WATCH_FILTERS.find((f) => f.id === p.kind)?.label}</span>{p.perHour !== null && <span>시간당 조회 {viewsText(p.perHour)}</span>}</p>
            <a className="xtg-preview" href={p.href} target="_blank" rel="noopener noreferrer" lang="en" title={p.text}>{preview(p.text)}</a>
          </li>)}</ul>}
    {shown.length > WATCH_SHOWN && <button type="button" className="xtg-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? '접기' : `${shown.length}개 모두 보기`}</button>}
  </details>;
}

const sign = (n: number): string => (n > 0 ? `+${snsCompact(n)}` : n < 0 ? `−${snsCompact(-n)}` : '±0');
/** One figure of the number strip: value 18/700, change 13px in its state colour with a sign; nothing when not collected. */
function Fig({ label, value, change, unit }: { label: string; value: number | null; change: number | null; unit?: string }) {
  if (value === null) return null;
  return <div className="xtg-fig"><dt>{label}</dt><dd><strong>{value.toLocaleString('ko-KR')}</strong>{unit && <small>{unit}</small>}
    {change !== null && <span className="xtg-chg" data-dir={change > 0 ? 'up' : change < 0 ? 'down' : 'flat'}>{sign(change)}</span>}</dd></div>;
}
const diff = (s: SnsStat): number | null => (s.value === null || s.prev === null ? null : s.value - s.prev);

/** 내 계정 성과 as three numbers right under the headline (팔로워 · 7일 조회 · 7일 올린 글); the full cards stay in a fold. */
export function XNumbers({ sns }: { sns?: SnsPerformance }) {
  const x = sns?.channels.find((c) => c.id === 'x');
  if (!x) return null;
  const w = x.periods['7d'];
  const figs = [
    { label: '7일 조회', value: w.views.value, change: diff(w.views) },
    { label: '7일 올린 글', value: w.total.value, change: diff(w.total), unit: '건' },
  ];
  if (figs.every((f) => f.value === null)) return null;
  return <dl className="xtg-figs" aria-label="내 계정 성과" data-testid="x-numbers">{figs.map((f) => <Fig key={f.label} {...f} />)}</dl>;
}

/** X 맨 위: 마지막 팔로워 값 40px + 「N시간 전 값」 + 7일 증감 + 7일 기록이 있을 때만 스파크라인. 값이 하나도 없을 때만 빈 상태. */
export function XHero({ mode, now }: { mode: HubMode; now: number }) {
  const x = mode.sns?.channels.find((c) => c.id === 'x');
  const last = lastAudience(mode.sns, x, now);
  const next = nextPostAt(mode);
  const chg = audienceChange(x);
  return <TabHero testId="x-hero" mark={<XMark />} name={x?.name ?? 'X'} handle={x && <a href={x.href} target="_blank" rel="noopener noreferrer">{x.handle}</a>}
    label={x?.audienceLabel || '팔로워'} value={last?.value ?? null} asOf={last?.asOf ?? null} now={now}
    delta={chg === null ? null : { value: chg }} spark={followerSpark(mode.sns)}
    sub={next ? <>다음 게시 <time dateTime={next}>{relTime(next, now)}</time></> : undefined}
    empty={{ icon: <XMark />, text: 'X 팔로워 수를 아직 읽지 못했어요.', onRetry: rereadHubTabs }} />;
}

export function XTab({ mode, now, inbox }: { mode: HubMode; now: number; /** 승인함 한 줄: 히어로 바로 아래 (r13, Telegram 과 같은 순서) */ inbox?: ReactNode }) {
  const [detail, setDetail] = useState(false);
  const xtg = mode.xtg;
  const unread = !xtg?.ok;
  const lead = xHeadline(mode.sns, xtg?.ok ? xtg.news.length : null);
  const hideLead = unread || lead.includes('받지 못했어요');
  return <div className="xtg-page" data-testid="x-tab">
    {!hideLead && <p className="xtg-lead" role="status" data-testid="x-headline">{lead}</p>}
    <div className="xtg-herorow" data-testid="x-herorow">
      <XHero mode={mode} now={now} />
      <XAutoStatus mode={mode} now={now} detailOpen={detail} onDetail={() => setDetail((v) => !v)} />
    </div>
    {inbox && <div className="xtg-inbox">{inbox}</div>}
    <XNumbers sns={mode.sns} />
    <RecentPosts posts={recentPosts(mode.sns, ['x'])} now={now} title="최근 게시" />
    {/* 결론은 위 머리줄 — 공통 블록은 고정 카드 1장 + 접힘만. 못 읽음은 탭 머리 칩 + 다시 읽기만. */}
    <TabTop focus={{ say: '', hideError: unread }} />
    <MustKnow xtg={xtg} now={now} />
    <Work xtg={xtg} now={now} mode={mode} />
    <Watch xtg={xtg} now={now} />
    <details className="xtg-fold" data-testid="x-perf-more"><summary>내 계정 성과 자세히</summary><SnsOverview sns={mode.sns} only="x" titled label="내 계정 성과" /></details>
    <YappingAutomation mode={mode} now={now} scope="x" open={detail} onOpenChange={setDetail} />
  </div>;
}

/** One post: the title, then one 12px meta line (channel · time · lane) ending in a single 「원문」 link. */
function TgRow({ i, now }: { i: XtgTgItem; now: number }) {
  const href = i.href ?? i.ours[0]?.href ?? null;
  return <li>
    <p className="xtg-agg-title">{noEmoji(i.title)}</p>
    <p className="xtg-meta"><span>{i.source}</span><time dateTime={i.at}>{snsWhen(i.at, now)}</time><span>{i.forwarded ? '외부 채널 포워딩' : XTG_LANE_LABEL[i.lane] ?? '게시'}</span>{i.topic !== 'other' && <span>{XTG_TOPIC_LABEL[i.topic]}</span>}{i.merged > 1 && <span>같은 글 {i.merged}번</span>}
      {href && <a className="xtg-orig" href={href} target="_blank" rel="noopener noreferrer">원문 ▸</a>}</p>
  </li>;
}

function Aggregator({ xtg, now }: { xtg: XtgData; now: number }) {
  const [source, setSource] = useState('');
  const [topic, setTopic] = useState<'' | XtgTgItem['topic']>('');
  const sources = useMemo(() => topSources(xtg.tg, 6), [xtg.tg]);
  const topics = useMemo(() => (['crypto', 'macro', 'ai'] as const).filter((t) => xtg.tg.some((i) => i.topic === t)), [xtg.tg]);
  const shown = xtg.tg.filter((i) => (!source || i.source === source) && (!topic || i.topic === topic));
  return <section className="xtg-sec" aria-label="모아보기">
    <div className="xtg-head"><h3>모아보기</h3><span>최근 14일 · 같은 링크는 한 줄로 묶었어요</span></div>
    <div className="xtg-filters">
      <Chips label="주제" value={topic} options={[{ id: '' as const, label: '모든 주제' }, ...topics.map((t) => ({ id: t, label: XTG_TOPIC_LABEL[t] }))]} onPick={(t) => setTopic(t)} />
      <div className="xtg-select"><label htmlFor="xtg-source">출처</label><select id="xtg-source" value={source} onChange={(e) => setSource(e.target.value)}><option value="">모든 출처 ({xtg.tg.length})</option>{sources.map((s) => <option key={s.source} value={s.source}>{s.source} ({s.n})</option>)}</select></div>
    </div>
    {!shown.length ? <p className="xtg-none">{xtg.tg.length ? '이 조건에 맞는 글이 없어요.' : `최근 14일 동안 채널에 올라온 기록이 ${NONE.before}.`}</p>
      : <>
        <ul className="xtg-feed xtg-agg xtg-top">{shown.slice(0, TOP).map((i) => <TgRow key={i.id} i={i} now={now} />)}</ul>
        {shown.length > TOP && <details className="xtg-fold" data-testid="tg-rest">
          <summary>{shown.length - TOP}개 더</summary>
          <ul className="xtg-feed xtg-agg">{shown.slice(TOP).map((i) => <TgRow key={i.id} i={i} now={now} />)}</ul>
        </details>}
      </>}
  </section>;
}

export function TelegramTab({ mode, now, inbox }: { mode: HubMode; now: number; /** 승인함 한 줄: 히어로 바로 아래 (r12) */ inbox?: ReactNode }) {
  const xtg = mode.xtg;
  const [kept, setKept] = useState(() => forwardKept(xtg?.ok ? xtg.lastForwardAt : null));
  const forward = !!xtg?.ok && xtg.forwardOn === false && !kept;
  const lead = tgHeadline(xtg?.ok ? xtg.tg : null, now, xtg?.forwardOn ?? null, xtg?.lastForwardAt ?? null);
  const unread = !xtg?.ok;
  const hideLead = unread || lead.includes('받지 못했어요') || lead.includes('읽지 못했어요');
  return <div className="xtg-page" data-testid="telegram-tab">
    {!hideLead && <p className="xtg-lead" role="status" data-testid="telegram-headline">{lead}</p>}
    {/* r12: 히어로가 맨 위 → 정하실 일(있을 때) → 승인함 44px 한 줄 */}
    <TgChannels sns={mode.sns} now={now} />
    {/* 포워딩 결정이 있으면 그 카드가 화면의 고정 카드 1장(채운 버튼 하나)이고, 추천은 모두 「나머지 할 일」로 접힌다 */}
    <TabTop focus={{ say: '', hideError: unread, pin: forward ? <ForwardDecision since={xtg!.lastForwardAt} onKeep={() => setKept(true)} /> : undefined }} />
    {inbox && <div className="xtg-inbox">{inbox}</div>}
    <RecentPosts posts={recentPosts(mode.sns, (mode.sns?.channels ?? []).filter((c) => c.id !== 'x').map((c) => c.id))} now={now} title="최근 게시" channelName={(id) => mode.sns?.channels.find((c) => c.id === id)?.name ?? id} />
    {xtg?.ok ? <Aggregator xtg={xtg} now={now} /> : null}
    <YappingAutomation mode={mode} now={now} scope="telegram" />
  </div>;
}

const FWD_KEEP = 'deck.tgForwardKeep';
const mmdd = (iso: string | null): string | null => (iso && Number.isFinite(Date.parse(iso)) ? yappingDateKst(Date.parse(iso)).slice(5).replace('-', '/') : null);
/**
 * The one decision the Telegram headline raises: outside-channel forwarding is off. 「다시 켜기」 hands it to the bot's tab as a
 * job through the same 바로 시키기 path as 한눈에 (the job edits the bot's own setting, or files it to 정하실 일 when it needs a
 * restart); 「그대로 두기」 hides the card on this browser until forwarding changes again. Read-only viewers see the card without buttons.
 */
const forwardKept = (since: string | null): boolean => { try { return localStorage.getItem(FWD_KEEP) === (since ?? 'off'); } catch { return false; } };
export function ForwardDecision({ since, onKeep }: { since: string | null; onKeep?: () => void }) {
  const ctl = useCtl();
  const api = ctl?.feed.api;
  const day = mmdd(since);
  const [kept, setKept] = useState(() => forwardKept(since));
  const [ask, setAsk] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  if (kept) return null;
  const keep = () => { try { localStorage.setItem(FWD_KEEP, since ?? 'off'); } catch { /* private mode */ } setKept(true); onKeep?.(); };
  return <section className="xtg-decide" aria-label="정하실 일" data-testid="tg-forward-decide">
    <p className="xtg-decide-q">외부 채널 포워딩을 다시 켤까요?{day && <span> · {day}부터 꺼짐</span>}</p>
    <p className="xtg-decide-why">고른 외부 채널 글을 우리 채널로 옮겨 오던 일이 멈춰 있어요. 지금은 우리 봇이 쓴 글만 올라가요.</p>
    {said ? <p className="xtg-decide-why" role="status">{said}</p>
      : api?.ask && <div className="xtg-decide-acts">
        <button type="button" className="cb-btn solid" onClick={() => setAsk(true)}>다시 켜기</button>
        <button type="button" className="cb-btn ghost" onClick={keep}>그대로 두기</button>
      </div>}
    {ask && api?.ask && <CtlConfirm title="외부 채널 포워딩을 다시 켤까요?" confirmLabel="다시 켜기" onClose={() => setAsk(false)} onConfirm={async () => {
      const r = await api.ask!(`텔레그램 외부 채널 포워딩을 다시 켜 줘${day ? ` (${day}부터 꺼져 있음)` : ''}`);
      setSaid(r.queued ? '정하실 일로 올렸어요. 승인하면 다시 켜요.' : plain(r.say));
    }}>
      <p>봇 작업으로 넘겨요. 봇 설정을 바꾸고, 다시 시작이 필요하면 정하실 일로 올려요.</p>
    </CtlConfirm>}
  </section>;
}

/** 채널 제목: 두 채널이 똑같이 「텔레그램」으로 나오지 않게 채널 이름(핸들에서 @ 뗀 것)을 쓰고, 「텔레그램 · 핸들」은 보조 줄로. 채널의 꾸민 제목은 수집하지 않아 지어내지 않는다. */
const chanTitle = (c: SnsChannel): string => c.handle.replace(/^@/, '') || c.name;

/** 채널 성과: 구독자가 더 많은 채널이 크게(히어로 40px), 나머지는 24px. 7일 기록·아바타는 채널별로 없어서 그리지 않는다. */
export function TgChannels({ sns, now }: { sns?: SnsPerformance; now: number }) {
  const chans = (sns?.channels ?? []).filter((c: SnsChannel) => c.id !== 'x' && (c.audienceNow !== null || c.periods['7d'].total.value !== null)).sort((a, b) => (b.audienceNow ?? -1) - (a.audienceNow ?? -1));
  if (!(sns?.channels ?? []).some((c) => c.id !== 'x')) return null;
  if (!chans.length) return <TabHero testId="tg-channels" label="구독자" value={null} asOf={null} now={now} empty={{ icon: <TgMark />, text: '텔레그램 구독자 수를 아직 읽지 못했어요.', onRetry: rereadHubTabs }} />;
  return <section className="xtg-chans" aria-label="채널 성과" data-testid="tg-channels">{chans.map((c, i) => {
    const posts = c.periods['7d'].total.value;
    const chg = audienceChange(c);
    if (c.audienceNow === null) return <article key={c.id} className="xtg-chan" aria-label={c.name} data-testid={`tg-chan-${c.id}`}>
      <p className="xtg-chan-name">{chanTitle(c)}<a href={c.href} target="_blank" rel="noopener noreferrer">{c.handle}</a></p>
      {posts !== null && <p className="xtg-chan-sub">최근 7일 올린 글 {posts.toLocaleString('ko-KR')}건</p>}
    </article>;
    return <TabHero key={c.id} testId={`tg-chan-${c.id}`} size={i === 0 ? 'big' : 'mid'} mark={<TgMark />} name={chanTitle(c)}
      handle={<a href={c.href} target="_blank" rel="noopener noreferrer" aria-label={`텔레그램 ${c.handle}`}>텔레그램 · {c.handle}</a>} label={c.audienceLabel || '구독자'} value={c.audienceNow}
      asOf={sns?.asOf ?? null} now={now} delta={chg === null ? null : { value: chg }} spark={c.audienceDays ?? null} sparkBelow
      sub={posts !== null ? `최근 7일 올린 글 ${posts.toLocaleString('ko-KR')}건` : undefined} />;
  })}</section>;
}
