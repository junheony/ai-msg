import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { WikiDoc, WikiDocMeta, WikiIndex, WikiSearch } from '../../../shared/wiki-types';
import { HubIcon, ReloadIcon } from '../HubIcons';
import { loadErrorText } from '../plain';
import { liveWikiApi, type WikiApi } from './api';
import { FOLDER_ORDER, agoLabel, folderLabel, formatRoute, parseRoute, type WikiRoute } from './route';
import { isAutoPage, viewOf, wikiTitle } from '../../../shared/wiki-labels';
import { WikiMarkdown } from './WikiMarkdown';
import './wiki.css';


/** The wiki's place in the address bar: read once, followed on back / forward, written (push, or replace while typing) on `go`. */
function useRoute(): [WikiRoute, (r: WikiRoute, replace?: boolean) => void] {
  const [route, setRoute] = useState<WikiRoute>(() => parseRoute(typeof location === 'undefined' ? '' : location.hash));
  useEffect(() => {
    const on = () => setRoute(parseRoute(location.hash));
    window.addEventListener('popstate', on);
    window.addEventListener('hashchange', on);
    return () => { window.removeEventListener('popstate', on); window.removeEventListener('hashchange', on); };
  }, []);
  const go = useCallback((r: WikiRoute, replace = false) => {
    const h = formatRoute(r);
    if (location.hash !== h) { if (replace) history.replaceState(null, '', h); else history.pushState(null, '', h); }
    setRoute(r);
  }, []);
  return [route, go];
}

const wordsOf = (q: string): string[] => q.toLowerCase().split(/\s+/).filter(Boolean);

/** The text with the typed words marked. */
export function Marked({ text, q }: { text: string; q: string }): ReactNode {
  const words = wordsOf(q).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (words.length === 0) return text;
  const parts = text.split(new RegExp(`(${words.join('|')})`, 'gi'));
  const set = new Set(wordsOf(q));
  return parts.map((p, i) => (set.has(p.toLowerCase()) ? <mark key={i}>{p}</mark> : <Fragment key={i}>{p}</Fragment>));
}

export function sortedDocs(docs: WikiDocMeta[], folder: string): WikiDocMeta[] {
  const list = docs.filter((d) => viewOf(d.path) === folder);
  if (folder === 'log' || folder === 'handoff') return list.sort((a, b) => (b.updated ?? '').localeCompare(a.updated ?? '') || b.mtime - a.mtime || a.path.localeCompare(b.path));
  return list.sort((a, b) => a.path.localeCompare(b.path));
}

/** One page as a row: its Korean name, when it changed, and (for a recent change or a search hit) one plain Korean or matched line. Never a path, a file name or a commit message. */
function DocRow({ d, at, q, snippet, folder, onOpen }: { d: Pick<WikiDocMeta, 'path' | 'title'>; at?: string; q?: string; snippet?: string; folder?: string; onOpen: (p: string) => void }) {
  const title = wikiTitle(d.path, d.title);
  return (
    <li>
      <a className="wk-row" href={`#wiki=doc:${d.path}`} onClick={(e) => { e.preventDefault(); onOpen(d.path); }}>
        <span className="wk-row-t">{q ? <Marked text={title} q={q} /> : title}</span>
        {at && <span className="wk-row-at">{at}</span>}
        {snippet && <span className="wk-row-s"><Marked text={snippet} q={q ?? ''} /></span>}
        {folder && <span className="wk-row-f">{folder}</span>}
      </a>
    </li>
  );
}

function Section({ title, count, children, testid }: { title: string; count?: number; children: ReactNode; testid?: string }) {
  return (
    <section className="wk-sec" aria-label={title} data-testid={testid}>
      <h2 className="wk-h">{title}{count !== undefined && <span className="wk-n">{count}</span>}</h2>
      {children}
    </section>
  );
}

/** Home: what the owner came to read. Open decisions first, then the decisions already settled, then the pages a person or a bot changed (never the script-made digest). */
function Home({ index, now, onOpen }: { index: WikiIndex; now: number; onOpen: (p: string) => void }) {
  const open = index.openDecisions ?? [];
  const settled = index.settled ?? [];
  const recent = index.recent.filter((r) => !isAutoPage(r.path));
  const nothing = open.length === 0 && settled.length === 0 && recent.length === 0;
  return (
    <>
      {open.length > 0 && (
        <Section title="열린 결정" count={open.length} testid="wiki-open">
          <ul className="wk-list">
            {open.slice(0, 6).map((o) => (
              <li key={o.n}>
                <a className="wk-row wk-row-plain" href="#wiki=doc:work/open-decisions.md" onClick={(e) => { e.preventDefault(); onOpen('work/open-decisions.md'); }}>
                  <span className="wk-row-t">{o.text}</span>
                  {o.area && <span className="wk-row-f">{o.area}</span>}
                </a>
              </li>
            ))}
          </ul>
          {open.length > 6 && <button type="button" className="wk-more" onClick={() => onOpen('work/open-decisions.md')}>열린 결정 {open.length}건 모두 보기</button>}
        </Section>
      )}
      {settled.length > 0 && (
        <Section title="최근 정리된 결정" testid="wiki-settled">
          <ul className="wk-list">
            {settled.slice(0, 4).map((d, i) => (
              <li key={`${d.date}-${i}`}>
                <a className="wk-row wk-row-plain" href="#wiki=doc:work/decisions.md" onClick={(e) => { e.preventDefault(); onOpen('work/decisions.md'); }}>
                  <span className="wk-row-t">{d.text}</span>
                  <span className="wk-row-at">{agoLabel(`${d.date}T12:00:00+09:00`, now)}</span>
                </a>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {recent.length > 0 && (
        <Section title="최근 바뀐 문서" testid="wiki-recent-sec">
          <ul className="wk-list" data-testid="wiki-recent">
            {recent.slice(0, 10).map((r) => <DocRow key={r.path} d={{ path: r.path, title: '' }} at={agoLabel(r.at, now)} snippet={r.line} onOpen={onOpen} />)}
          </ul>
        </Section>
      )}
      {nothing && <p className="wk-note">아직 보여 드릴 변경이 없어요. 왼쪽 폴더에서 읽을 문서를 골라 주세요.</p>}
    </>
  );
}

function Nav({ index, route, query, setQuery, go, searchRef }: { index: WikiIndex | null; route: WikiRoute; query: string; setQuery: (q: string) => void; go: (r: WikiRoute, replace?: boolean) => void; searchRef: React.RefObject<HTMLInputElement | null> }) {
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const d of index?.docs ?? []) m.set(viewOf(d.path), (m.get(viewOf(d.path)) ?? 0) + 1);
    return [...m].sort((a, b) => (FOLDER_ORDER.indexOf(a[0]) + 1 || 99) - (FOLDER_ORDER.indexOf(b[0]) + 1 || 99) || a[0].localeCompare(b[0]));
  }, [index]);
  const openPath = route.k === 'doc' ? route.path : null;
  return (
    <nav className="wk-nav" aria-label="위키 탐색">
      <label className="wk-search">
        <span className="wk-sr">위키 검색</span>
        <svg className="wk-search-i" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4" /></svg>
        <input ref={searchRef} type="search" value={query} placeholder="위키에서 찾기" autoComplete="off" spellCheck={false}
          onChange={(e) => { setQuery(e.target.value); go(e.target.value.trim() ? { k: 'q', q: e.target.value.trim() } : { k: 'home' }, true); }}
          onKeyDown={(e) => { if (e.key === 'Escape') { setQuery(''); go({ k: 'home' }, true); } }} />
      </label>
      {index && index.pinned.length > 0 && (
        <section className="wk-group" aria-label="바로가기">
          <h2>바로가기</h2>
          <ul>
            {index.pinned.map((p) => (
              <li key={p.path}><a className="wk-nav-i" href={`#wiki=doc:${p.path}`} aria-current={openPath === p.path ? 'page' : undefined} onClick={(e) => { e.preventDefault(); setQuery(''); go({ k: 'doc', path: p.path }); }}>{p.label}</a></li>
            ))}
          </ul>
        </section>
      )}
      <section className="wk-group" aria-label="폴더">
        <h2>폴더</h2>
        <ul>
          <li><a className="wk-nav-i" href="#wiki" aria-current={route.k === 'home' ? 'page' : undefined} onClick={(e) => { e.preventDefault(); setQuery(''); go({ k: 'home' }); }}>처음</a></li>
          {counts.map(([f, n]) => (
            <li key={f || 'root'}>
              <a className="wk-nav-i" href={formatRoute({ k: 'dir', dir: f })} aria-current={(route.k === 'dir' && route.dir === f) || (route.k === 'doc' && viewOf(route.path) === f) ? 'page' : undefined}
                onClick={(e) => { e.preventDefault(); setQuery(''); go({ k: 'dir', dir: f }); }}>
                {folderLabel(f)}<span className="wk-n">{n}</span>
              </a>
            </li>
          ))}
        </ul>
      </section>
    </nav>
  );
}

function DocView({ api, path, index, now, go }: { api: WikiApi; path: string; index: WikiIndex; now: number; go: (r: WikiRoute) => void }) {
  const [doc, setDoc] = useState<WikiDoc | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const known = useMemo(() => new Set(index.docs.map((d) => d.path)), [index]);
  useEffect(() => {
    let live = true;
    setDoc(undefined); setError(null);
    api.doc(path).then((d) => { if (live) setDoc(d); }, (e: unknown) => { if (live) setError(loadErrorText(e)); });
    return () => { live = false; };
  }, [api, path]);
  useEffect(() => { box.current?.scrollIntoView?.({ block: 'start' }); }, [path]);
  const open = useCallback((p: string) => go({ k: 'doc', path: p }), [go]);
  // every page opens with one `updated: date, source: …` line (a file path or two in it): left out of the reading
  const split = useMemo(() => {
    if (!doc) return null;
    const m = /^(updated:[^\n]*)\n+/.exec(doc.body);
    return { body: m ? doc.body.slice(m[0].length) : doc.body };
  }, [doc]);
  if (error) return <p className="wk-note" role="alert">{error}</p>;
  if (doc === undefined) return <p className="wk-note" role="status">문서를 불러오는 중이에요. 잠시만 기다려 주세요.</p>;
  if (doc === null) return <div className="wk-note" role="alert"><p>이 문서를 찾을 수 없어요. 지워졌거나 열 수 없는 문서예요.</p><button type="button" className="wk-retry" onClick={() => go({ k: 'home' })}>최근 바뀐 문서로 돌아가기</button></div>;
  return (
    <article className="wk-doc" ref={box} data-testid="wiki-doc">
      <p className="wk-crumb"><a href={formatRoute({ k: 'dir', dir: viewOf(doc.path) })} onClick={(e) => { e.preventDefault(); go({ k: 'dir', dir: viewOf(doc.path) }); }}>{folderLabel(viewOf(doc.path))}</a></p>
      <h2 className="wk-title">{wikiTitle(doc.path, doc.title)}</h2>
      <p className="wk-meta">
        <span>{agoLabel(doc.lastAt ?? doc.mtime, now)} 수정</span>
        {doc.hidden > 0 && <span className="wk-hid">비밀번호·키·주소처럼 보이는 {doc.hidden}곳은 가려서 보여줘요.</span>}
      </p>
      <div className="wk-body" data-wiki-body="">
        <WikiMarkdown body={split?.body ?? doc.body} from={doc.path} known={known} onOpen={open} />
      </div>
      {doc.truncated && <p className="wk-note">문서가 길어서 앞부분만 보여줘요. 나머지는 서버의 위키 폴더에서 열어 주세요.</p>}
    </article>
  );
}

function SearchView({ api, q, go, now, docs }: { api: WikiApi; q: string; go: (r: WikiRoute) => void; now: number; docs: WikiDocMeta[] }) {
  const whenOf = (path: string): string => {
    const d = docs.find((x) => x.path === path);
    return d ? (d.updated ? agoLabel(`${d.updated}T12:00:00+09:00`, now) : agoLabel(d.mtime, now)) : '';
  };
  const [res, setRes] = useState<WikiSearch | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setError(null);
    const t = setTimeout(() => { api.search(q).then((r) => { if (live) setRes(r); }, (e: unknown) => { if (live) setError(loadErrorText(e)); }); }, 200);
    return () => { live = false; clearTimeout(t); };
  }, [api, q]);
  if (error) return <p className="wk-note" role="alert">{error}</p>;
  if (!res || res.q !== q) return <p className="wk-note" role="status">‘{q}’를 찾는 중이에요. 잠시만 기다려 주세요.</p>;
  if (res.hits.length === 0) return <p className="wk-note">‘{q}’에 맞는 문서가 없어요. 검색어를 줄이거나 다른 낱말로 다시 찾아 주세요.</p>;
  return (
    <>
      <p className="wk-count" role="status">{res.total > res.hits.length ? `맞는 문서가 ${res.total}건이에요. 위쪽 ${res.hits.length}건만 보여주니, 더 좁히려면 검색어를 늘려 주세요.` : `맞는 문서가 ${res.total}건이에요.`}</p>
      <ul className="wk-list" data-testid="wiki-hits">
        {res.hits.map((h) => <DocRow key={h.path} d={h} q={q} at={whenOf(h.path)} folder={folderLabel(viewOf(h.path))} onOpen={(p) => go({ k: 'doc', path: p })} />)}
      </ul>
    </>
  );
}

function WikiBody({ api, now }: { api: WikiApi; now: number }) {
  const [index, setIndex] = useState<WikiIndex | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [route, go] = useRoute();
  const [query, setQuery] = useState(() => (route.k === 'q' ? route.q : ''));
  const searchRef = useRef<HTMLInputElement>(null);
  const load = useCallback(() => { api.index().then((d) => { setIndex(d); setError(null); }, (e: unknown) => setError(loadErrorText(e))); }, [api]);
  useEffect(load, [load]);
  useEffect(() => { if (route.k === 'q') setQuery(route.q); else if (route.k !== 'home') setQuery(''); }, [route]);

  if (error) return <div className="wk-note" role="alert"><p>{error}</p><button type="button" className="wk-retry" onClick={load}><ReloadIcon />위키 다시 불러오기</button></div>;
  if (!index) return <p className="wk-note" role="status">위키를 불러오는 중이에요. 잠시만 기다려 주세요.</p>;
  if (index.file === 'missing') return <div className="wk-note"><p>이 서버에는 위키 폴더가 없어요. 서버에 위키 폴더를 만든 뒤 다시 불러와 주세요.</p><button type="button" className="wk-retry" onClick={load}><ReloadIcon />위키 다시 불러오기</button></div>;
  const open = (p: string) => go({ k: 'doc', path: p });
  const inDoc = route.k === 'doc';
  return (
    <div className="wk" data-view={route.k}>
      <Nav index={index} route={route} query={query} setQuery={setQuery} go={go} searchRef={searchRef} />
      <main className="wk-main" aria-label="위키 내용">
        {route.k === 'home' && <Home index={index} now={now} onOpen={open} />}
        {route.k === 'dir' && (() => {
          const docs = sortedDocs(index.docs, route.dir);
          return (
            <>
              <h2 className="wk-h">{folderLabel(route.dir)}<span className="wk-n">{docs.length}</span></h2>
              {docs.length === 0 ? <p className="wk-note">이 폴더에는 문서가 없어요. 왼쪽에서 다른 폴더를 골라 주세요.</p>
                : <ul className="wk-list" data-testid="wiki-folder">{docs.map((d) => <DocRow key={d.path} d={d} at={d.updated ? agoLabel(`${d.updated}T12:00:00+09:00`, now) : agoLabel(d.mtime, now)} folder={route.dir !== viewOf(d.path) ? folderLabel(viewOf(d.path)) : undefined} onOpen={open} />)}</ul>}
            </>
          );
        })()}
        {route.k === 'q' && <><h2 className="wk-h">검색 결과</h2><SearchView api={api} q={route.q} go={go} now={now} docs={index.docs} /></>}
        {inDoc && <DocView api={api} path={route.path} index={index} now={now} go={go} />}
      </main>
    </div>
  );
}

/** The 위키 tab: the team handoff wiki, read-only, under the hub's common header. */
export function WikiPage({ api = liveWikiApi, now }: { api?: WikiApi; now?: number }) {
  const [tick] = useState(() => Date.now());
  return (
    <div className="hub-page" data-testid="hub-mode-wiki" data-mode="wiki">
      <header className="ph">
        <span className="mode-ico"><HubIcon name="doc" size={18} /></span>
        <h1>위키</h1>
        <span className="ph-end"><span className="pill">읽기 전용이라 여기서 고칠 수 없어요</span></span>
      </header>
      <section aria-label="위키"><WikiBody api={api} now={now ?? tick} /></section>
    </div>
  );
}
