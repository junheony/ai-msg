import { useMemo, useState } from 'react';
import type { HubMode, XtgData, XtgTgItem } from '../../shared/hub-types';
import { XTG_LANE_LABEL, XTG_TOPIC_LABEL, XTG_WATCH_FILTERS, filterWatch, tgHeadline, topSources, viewsText, xHeadline } from '../../shared/xtg';
import { SnsOverview, snsWhen } from './SnsPerformance';
import { YappingAutomation } from './YappingHome';
import { yappingTime } from './YappingSummary';
import './xtg.css';

const WATCH_SHOWN = 8;
const TG_SHOWN = 12;
const NONE = { unread: '운영 기록을 읽지 못했어요. 잠시 뒤 다시 확인해 주세요.', before: '수집 전이에요' };

function Chips<T extends string>({ label, value, options, onPick }: { label: string; value: T; options: { id: T; label: string }[]; onPick: (id: T) => void }) {
  return <div className="xtg-chips" role="group" aria-label={label}>{options.map((o) => <button type="button" key={o.id} aria-pressed={value === o.id} onClick={() => onPick(o.id)}>{o.label}</button>)}</div>;
}

function MustKnow({ xtg, now }: { xtg?: XtgData; now: number }) {
  const items = xtg?.news ?? [];
  return <section className="xtg-sec" aria-label="꼭 알아야 할 소식">
    <div className="xtg-head"><h3>꼭 알아야 할 소식</h3><span>{xtg?.ok ? '중요도 순 · 최근 3일' : ''}</span></div>
    {!xtg?.ok ? <p className="xtg-none">{NONE.unread}</p>
      : items.length === 0 ? <p className="xtg-none">최근 3일 동안 중요도가 높은 새 소식은 없어요.</p>
        : <ol className="xtg-news">{items.map((n, i) => <li key={n.id}>
          <span className="xtg-rank" aria-label={`${i + 1}번째`}>{i + 1}</span>
          <div className="xtg-news-body">
            <a className="xtg-news-title" href={n.href} target="_blank" rel="noopener noreferrer">{n.headline}</a>
            {n.why && <p className="xtg-why"><span>왜 중요한가</span>{n.why}</p>}
            <p className="xtg-meta"><span>{n.source}</span><time dateTime={n.at}>{snsWhen(n.at, now)}</time><span>{n.proof}</span>{n.importance !== null && <span>중요도 {n.importance}/5</span>}</p>
          </div>
        </li>)}</ol>}
  </section>;
}

function Work({ xtg, now, mode }: { xtg?: XtgData; now: number; mode: HubMode }) {
  const qt = mode.summary?.posts.ok ? mode.summary.posts.data.qt : null;
  const rows = [...(xtg?.work ?? [])];
  const reserved = qt ? qt.pending : null;
  const planned = qt?.nextAt ? <>다음 게시 <time dateTime={qt.nextAt}>{yappingTime(qt.nextAt, now)}</time> · 오늘 예약 {reserved ?? 0}건</> : qt ? (qt.due === false ? '오늘 남은 예약이 없어요' : '게시 차례예요') : '예약 기록을 읽지 못했어요';
  return <section className="xtg-sec" aria-label="지금 작업 중">
    <div className="xtg-head"><h3>지금 작업 중</h3><span>자동화가 하고 있는 일</span></div>
    <ul className="xtg-work">
      <li><span className="xtg-work-label">예약된 글</span><span className="xtg-work-state">{planned}</span><span className="xtg-work-at" /></li>
      {rows.map((r) => <li key={r.label}><span className="xtg-work-label">{r.label}</span><span className="xtg-work-state">{r.state}</span><span className="xtg-work-at">{r.at && <time dateTime={r.at}>{yappingTime(r.at, now)}</time>}</span></li>)}
    </ul>
    {!xtg?.ok && <p className="xtg-none">{NONE.unread}</p>}
  </section>;
}

function Watch({ xtg, now }: { xtg?: XtgData; now: number }) {
  const [filter, setFilter] = useState<'all' | 'news' | 'tip' | 'market'>('all');
  const [all, setAll] = useState(false);
  const shown = useMemo(() => filterWatch(xtg?.watch ?? [], filter), [xtg, filter]);
  const rows = all ? shown : shown.slice(0, WATCH_SHOWN);
  return <section className="xtg-sec" aria-label="감시 중 좋은 글">
    <div className="xtg-head"><h3>감시 중 좋은 글</h3><span>{xtg?.scannedAt ? `${yappingTime(xtg.scannedAt, now)} 확인 · 조회가 빨리 늘어난 순` : ''}</span></div>
    <Chips label="글 종류" value={filter} options={XTG_WATCH_FILTERS} onPick={(f) => { setFilter(f); setAll(false); }} />
    {!xtg?.ok ? <p className="xtg-none">{NONE.unread}</p>
      : !xtg.watch.length ? <p className="xtg-none">감시 목록에서 잡힌 글이 아직 {NONE.before}.</p>
        : !shown.length ? <p className="xtg-none">이 종류로 잡힌 글이 없어요.</p>
          : <ul className="xtg-feed">{rows.map((p) => <li key={p.id}>
            <p className="xtg-meta"><strong>{p.author}</strong>{p.at && <time dateTime={p.at}>{snsWhen(p.at, now)}</time>}<span>{XTG_WATCH_FILTERS.find((f) => f.id === p.kind)?.label}</span>{p.perHour !== null && <span>시간당 조회 {viewsText(p.perHour)}</span>}</p>
            <a href={p.href} target="_blank" rel="noopener noreferrer" lang="en">{p.text}</a>
          </li>)}</ul>}
    {shown.length > WATCH_SHOWN && <button type="button" className="xtg-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? '접기' : `${shown.length}개 모두 보기`}</button>}
  </section>;
}

export function XTab({ mode, now }: { mode: HubMode; now: number }) {
  const xtg = mode.xtg;
  return <div className="xtg-page" data-testid="x-tab">
    <p className="xtg-lead" role="status" data-testid="x-headline">{xHeadline(mode.sns, xtg?.ok ? xtg.news.length : null)}</p>
    <MustKnow xtg={xtg} now={now} />
    <Work xtg={xtg} now={now} mode={mode} />
    <Watch xtg={xtg} now={now} />
    <SnsOverview sns={mode.sns} only="x" titled label="내 계정 성과" />
    <YappingAutomation mode={mode} now={now} scope="x" />
  </div>;
}

function Aggregator({ xtg, now }: { xtg: XtgData; now: number }) {
  const [source, setSource] = useState('');
  const [topic, setTopic] = useState<'' | XtgTgItem['topic']>('');
  const [all, setAll] = useState(false);
  const sources = useMemo(() => topSources(xtg.tg, 6), [xtg.tg]);
  const topics = useMemo(() => (['crypto', 'macro', 'ai'] as const).filter((t) => xtg.tg.some((i) => i.topic === t)), [xtg.tg]);
  const shown = xtg.tg.filter((i) => (!source || i.source === source) && (!topic || i.topic === topic));
  const rows = all ? shown : shown.slice(0, TG_SHOWN);
  return <section className="xtg-sec" aria-label="모아보기">
    <div className="xtg-head"><h3>모아보기</h3><span>최근 14일 · 같은 링크는 한 줄로 묶었어요</span></div>
    <div className="xtg-filters">
      <Chips label="주제" value={topic} options={[{ id: '' as const, label: '모든 주제' }, ...topics.map((t) => ({ id: t, label: XTG_TOPIC_LABEL[t] }))]} onPick={(t) => { setTopic(t); setAll(false); }} />
      <div className="xtg-select"><label htmlFor="xtg-source">출처</label><select id="xtg-source" value={source} onChange={(e) => { setSource(e.target.value); setAll(false); }}><option value="">모든 출처 ({xtg.tg.length})</option>{sources.map((s) => <option key={s.source} value={s.source}>{s.source} ({s.n})</option>)}</select></div>
    </div>
    {!shown.length ? <p className="xtg-none">{xtg.tg.length ? '이 조건에 맞는 글이 없어요.' : `최근 14일 동안 채널에 올라온 기록이 ${NONE.before}.`}</p>
      : <ul className="xtg-feed xtg-agg">{rows.map((i) => <li key={i.id}>
        <p className="xtg-meta"><strong>{i.source}</strong><time dateTime={i.at}>{snsWhen(i.at, now)}</time><span>{i.forwarded ? '외부 채널 포워딩' : XTG_LANE_LABEL[i.lane] ?? '게시'}</span>{i.topic !== 'other' && <span>{XTG_TOPIC_LABEL[i.topic]}</span>}{i.merged > 1 && <span>같은 글 {i.merged}번 올라감</span>}</p>
        <p className="xtg-agg-title">{i.title}</p>
        <p className="xtg-links">{i.href && <a href={i.href} target="_blank" rel="noopener noreferrer">원문 보기</a>}{i.ours.map((o) => <a key={o.channel} href={o.href} target="_blank" rel="noopener noreferrer">{o.channel}에서 보기</a>)}</p>
      </li>)}</ul>}
    {shown.length > TG_SHOWN && <button type="button" className="xtg-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? '접기' : `${shown.length}개 모두 보기`}</button>}
  </section>;
}

export function TelegramTab({ mode, now }: { mode: HubMode; now: number }) {
  const xtg = mode.xtg;
  return <div className="xtg-page" data-testid="telegram-tab">
    <p className="xtg-lead" role="status" data-testid="telegram-headline">{tgHeadline(xtg?.ok ? xtg.tg : null, now, xtg?.forwardOn ?? null, xtg?.lastForwardAt ?? null)}</p>
    {xtg?.ok ? <Aggregator xtg={xtg} now={now} /> : <section className="xtg-sec" aria-label="모아보기"><div className="xtg-head"><h3>모아보기</h3></div><p className="xtg-none">{NONE.unread}</p></section>}
    <SnsOverview sns={mode.sns} only="tg" titled label="채널 성과" />
    <YappingAutomation mode={mode} now={now} scope="telegram" />
  </div>;
}
