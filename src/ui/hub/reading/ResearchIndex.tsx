import '@fontsource-variable/hahmlet/wght.css';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { RESEARCH_CATEGORIES, type ResearchArticle, type ResearchCategory, type ResearchResponse, type ResearchSource } from '../../../shared/research-types';
import { ExternalIcon } from '../HubIcons';
import { loadErrorText } from '../plain';
import { liveResearchApi, type ResearchApi } from '../research/api';
import { NameLink, ReadingState } from './DesignIndex';
import { koDate, tagText } from './text';
import './reading.css';

const REFRESH_MS = 5 * 60_000;
const NEW_TAB = { target: '_blank', rel: 'noopener noreferrer' } as const;
const GROUP_LABEL: Record<ResearchCategory, string> = { 'Research house': '리서치 하우스', Data: '데이터', 'AI-GPU': 'AI·GPU' };
const dotted = (date: string): string => date.slice(5).replace('-', '.');
const hostOf = (url: string): string => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };

/** The headline: how many pieces, and the date of the newest dated one (daily pieces have no news date). */
export function researchHeadline(articles: ResearchArticle[], now = new Date()): string {
  const dated = articles.filter((a) => !a.updatedDaily).map((a) => a.date).sort();
  const newest = dated[dated.length - 1];
  return newest ? `검증한 글 ${articles.length}편, 가장 최근 글은 ${koDate(newest, now)}이에요.` : `검증한 글 ${articles.length}편이 있어요.`;
}

/** Tags worth a filter: two or more pieces. A tag on one piece is read in its row, not chosen from a cloud. */
export function filterTags(articles: ResearchArticle[]): [string, number][] {
  const m = new Map<string, number>();
  for (const a of articles) for (const t of a.tags) m.set(t, (m.get(t) ?? 0) + 1);
  return [...m].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]);
}

function When({ a }: { a: ResearchArticle }) {
  return a.updatedDaily ? <span className="rx-when" title={`등록 ${a.date}`}>매일 갱신</span> : <time className="rx-when" dateTime={a.date}>{dotted(a.date)}</time>;
}

function Tags({ tags }: { tags: string[] }) {
  return tags.length === 0 ? null : <ul className="rx-tags" aria-label="태그">{tags.map((t) => <li key={t}>{tagText(t)}</li>)}</ul>;
}

function Cover({ a }: { a: ResearchArticle }) {
  return (
    <article className="rx-cover" data-testid="research-lead">
      {/* a pinned cover can be older than the headline's newest piece: say why it is on top */}
      <div className="rx-cover-meta">{a.pinned && <span className="rx-pin">고정한 글</span>}<When a={a} /><Tags tags={a.tags} /></div>
      <h3 className="rx-cover-title"><a href={a.url} {...NEW_TAB}>{a.title}</a></h3>
      {a.summary ? <p className="rx-cover-sum">{a.summary}</p> : <p className="rx-cover-sum rx-wait">요약을 기다리는 중이에요.</p>}
      <a className="rd-btn rx-go" href={a.url} {...NEW_TAB}>리포트 열기<ExternalIcon /></a>
    </article>
  );
}

function ArticleRow({ a }: { a: ResearchArticle }) {
  return (
    <li className="rd-row rx-row" data-testid="research-card">
      <When a={a} />
      <div className="rx-main">
        <h4 className="rx-title"><a href={a.url} {...NEW_TAB}>{a.title}</a></h4>
        {a.summary ? <p className="rx-sum">{a.summary}</p> : <p className="rx-sum rx-wait">요약을 기다리는 중이에요.</p>}
      </div>
      <Tags tags={a.tags} />
    </li>
  );
}

function Sources({ sources }: { sources: ResearchSource[] }) {
  const groups = [
    { key: 'pick', label: '오너 픽', items: sources.filter((s) => s.ownerPick) },
    ...RESEARCH_CATEGORIES.map((c) => ({ key: c, label: GROUP_LABEL[c], items: sources.filter((s) => !s.ownerPick && s.category === c) })),
  ].filter((g) => g.items.length > 0);
  return (
    <section className="rx-sources" aria-labelledby="rx-src-h" data-testid="research-sources">
      <h3 id="rx-src-h" className="rx-h">읽을 곳<span className="rd-n">{sources.length}</span></h3>
      {groups.map((g) => (
        <div key={g.key} className="rx-group" data-testid={`research-group-${g.key}`}>
          <h4 className="rx-group-h">{g.label}</h4>
          <ul className="rd-rows">
            {g.items.map((s) => (
              <li key={s.url} className="rd-row rx-src" data-testid="research-source">
                <NameLink name={s.name} url={s.url} />
                <span className="rx-src-ko">{s.nameKo ?? ''}</span>
                <p className="rx-src-focus">{s.focus}</p>
                <span className="rx-src-host">{hostOf(s.url)}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

export function ResearchIndex({ api = liveResearchApi }: { api?: ResearchApi }) {
  const [data, setData] = useState<ResearchResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tag, setTag] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { setData(await api.get()); setError(null); }
    catch (e) { setError(loadErrorText(e)); }
  }, [api]);
  useEffect(() => {
    void load();
    const t = setInterval(() => { void load(); }, REFRESH_MS);
    return () => clearInterval(t);
  }, [load]);
  const tags = useMemo(() => filterTags(data?.articles ?? []), [data]);

  if (!data) return error
    ? <ReadingState role="alert" lead="리서치를 열지 못했어요." detail={error} onRetry={() => void load()} />
    : <ReadingState role="status" lead="리서치를 불러오는 중이에요." />;
  const articles = data.articles;
  // a tag that left the file with the last refresh must not strand the page on an empty filter
  const active = tag !== null && tags.some(([t]) => t === tag) ? tag : null;
  const [cover, ...rest] = articles;
  const rows = active === null ? rest : articles.filter((a) => a.tags.includes(active));
  const skipped = data.skipped.articles + data.skipped.sources;
  return (
    <div className="rd rx" data-testid="research-index">
      {data.files.articles === 'invalid'
        ? <ReadingState role="alert" lead="글 목록 파일의 형식이 맞지 않아요." detail="파일을 고치면 다시 불러올 때 보여요. 아래 읽을 곳은 그대로예요." onRetry={() => void load()} />
        : articles.length === 0
          ? <ReadingState lead="아직 실린 글이 없어요." detail="리서치 봇이 글을 올리면 여기에 바로 보여요." />
          : <>
            <h2 className="rd-lead" data-testid="research-headline">{researchHeadline(articles)}</h2>
            {active === null && cover && <Cover a={cover} />}
            {tags.length > 0 && (
              <div className="rd-seg rx-filter" role="group" aria-label="두 편 이상 묶인 주제">
                <button type="button" aria-pressed={active === null} onClick={() => setTag(null)}>전체<span className="rd-n">{articles.length}</span></button>
                {tags.map(([t, n]) => <button key={t} type="button" aria-pressed={active === t} onClick={() => setTag(t)}>{tagText(t)}<span className="rd-n">{n}</span></button>)}
              </div>
            )}
            {rows.length > 0 && <ul className="rd-rows rx-list" data-testid="research-list">{rows.map((a) => <ArticleRow key={a.id} a={a} />)}</ul>}
          </>}
      {data.sources.length > 0 && <Sources sources={data.sources} />}
      {data.files.sources === 'invalid' && <p className="rd-count" role="alert">읽을 곳 목록을 읽지 못했어요. 글은 그대로 볼 수 있어요.</p>}
      {skipped > 0 && <p className="rd-count">형식이 맞지 않는 항목 {skipped}건은 빼고 보여 줘요.</p>}
    </div>
  );
}
