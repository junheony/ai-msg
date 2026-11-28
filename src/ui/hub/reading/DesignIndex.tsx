import '@fontsource-variable/hahmlet/wght.css';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { DesignRef, DesignRefsResponse } from '../../../shared/design-types';
import { ExternalIcon, ReloadIcon } from '../HubIcons';
import { loadErrorText } from '../plain';
import { ownerText } from '../../../shared/devtext';
import { liveDesignApi, type DesignApi } from '../design/api';
import { categoryCounts, filterRefs } from '../design/DesignGallery';
import { josa } from './text';
import './reading.css';

const ALL = '전체';
const compact = new Intl.NumberFormat('ko', { notation: 'compact', maximumFractionDigits: 1 });
type Sort = 'picked' | 'stars';

/** The headline: how many, and which shelf is fullest. Counted from the same items the index and the list use. */
export function designHeadline(items: DesignRef[]): string {
  const [top] = categoryCounts(items);
  if (!top) return '아직 모아 둔 레퍼런스가 없어요.';
  return `레퍼런스 ${items.length}곳, ${top[0]}${josa(top[0], '이', '가')} ${top[1]}곳으로 가장 많아요.`;
}

/** 고른 순 = the file's order (the list's maintainer put the better ones first); 별 많은 순 = GitHub stars, unknown last. */
export function sortRefs(items: DesignRef[], sort: Sort): DesignRef[] {
  if (sort === 'picked') return items;
  return [...items].sort((a, b) => (b.stars ?? -1) - (a.stars ?? -1));
}

/** An outside link by name: the last word and the ↗ never part, so a wrapped name doesn't leave the icon alone on a line. */
export function NameLink({ name, url }: { name: string; url: string }) {
  const cut = name.trimEnd().lastIndexOf(' ') + 1;
  return (
    <a className="dx-name" href={url} target="_blank" rel="noopener noreferrer">
      {name.slice(0, cut)}<span className="dx-tail">{name.slice(cut)}<ExternalIcon /></span>
    </a>
  );
}

function Row({ r, showCat }: { r: DesignRef; showCat: boolean }) {
  return (
    <li className="rd-row dx-row" data-testid="design-row">
      <NameLink name={r.name} url={r.url} />
      <div className="dx-text">
        <p className="dx-desc">{ownerText(r.descKo)}</p>
        {r.useKo && <p className="dx-use">{ownerText(r.useKo)}</p>}
      </div>
      <span className="dx-stars" title={r.stars !== null ? `깃허브 별 ${r.stars.toLocaleString('ko')}개` : undefined}>{r.stars !== null ? `별 ${compact.format(r.stars)}` : ''}</span>
      <span className="dx-meta">{showCat && <span>{r.category}</span>}{r.license && <span>{r.license}</span>}</span>
    </li>
  );
}

/** The state screens speak in the headline's voice: one sentence, then what to do. */
export function ReadingState({ lead, detail, onRetry, role }: { lead: string; detail?: string; onRetry?: () => void; role?: 'status' | 'alert' }) {
  return (
    <div className="rd-state" role={role} data-testid="reading-state">
      <p className="rd-lead">{lead}</p>
      {detail && <p className="rd-state-why">{detail}</p>}
      {onRetry && <button type="button" className="rd-btn" onClick={onRetry}><ReloadIcon />다시 불러오기</button>}
    </div>
  );
}

export function DesignIndex({ api = liveDesignApi }: { api?: DesignApi }) {
  const [data, setData] = useState<DesignRefsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [category, setCategory] = useState(ALL);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('picked');
  const load = useCallback(() => {
    setError(null);
    api.get().then((d) => { setData(d); setError(null); }, (e: unknown) => setError(loadErrorText(e)));
  }, [api]);
  useEffect(load, [load]);
  const items = data?.items ?? [];
  const cats = useMemo(() => categoryCounts(items), [items]);
  const shown = useMemo(() => sortRefs(filterRefs(items, category, query), sort), [items, category, query, sort]);

  if (error && !data) return <ReadingState role="alert" lead="레퍼런스 목록을 열지 못했어요." detail={error} onRetry={load} />;
  if (!data) return <ReadingState role="status" lead="레퍼런스 목록을 불러오는 중이에요." />;
  // invalid first: a broken file has no items either, and must not read as merely empty
  if (data.file === 'invalid') return <ReadingState role="alert" lead="레퍼런스 목록 파일의 형식이 맞지 않아요." detail="파일을 고치면 다시 불러올 때 보여요." onRetry={load} />;
  if (data.file === 'missing' || items.length === 0) return <ReadingState lead="아직 모아 둔 레퍼런스가 없어요." detail="목록 파일이 생기면 여기에 바로 보여요. 새로 고칠 필요는 없어요." />;

  const max = cats[0]?.[1] ?? 1;
  // 전체 + 고른 순: shelves in the index's order, so the list reads like the index beside it
  const groups: [string, DesignRef[]][] = category === ALL && sort === 'picked' && !query.trim()
    ? cats.map(([c]) => [c, shown.filter((r) => r.category === c)] as [string, DesignRef[]]).filter(([, rs]) => rs.length > 0)
    : [['', shown]];
  return (
    <div className="rd dx" data-testid="design-index">
      <h2 className="rd-lead" data-testid="design-headline">{designHeadline(items)}</h2>
      <div className="rd-tools">
        <label className="rd-search">
          <span className="rd-sr">레퍼런스 찾기</span>
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="이름이나 설명으로 찾기" autoComplete="off" />
        </label>
        <div className="rd-seg" role="group" aria-label="정렬">
          <button type="button" aria-pressed={sort === 'picked'} onClick={() => setSort('picked')}>고른 순</button>
          <button type="button" aria-pressed={sort === 'stars'} onClick={() => setSort('stars')}>별 많은 순</button>
        </div>
      </div>
      <div className="dx-body">
        <nav className="dx-index" aria-label="분류">
          <ul>
            {[[ALL, items.length] as [string, number], ...cats].map(([c, n]) => (
              <li key={c}>
                <button type="button" className="dx-cat" aria-pressed={category === c} onClick={() => setCategory(c)}>
                  <span className="dx-cat-name">{c}</span>
                  <span className="dx-cat-n">{n}</span>
                  {c !== ALL && <span className="dx-bar" aria-hidden="true"><span style={{ width: `${Math.round((n / max) * 100)}%` }} /></span>}
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <div className="dx-list">
          {/* the whole count is already in the headline: the line speaks only while a filter or search narrows the list */}
          <p className="rd-count" role="status" data-testid="design-count">{shown.length === items.length ? '' : `${items.length}곳 중 ${shown.length}곳`}</p>
          {shown.length === 0
            ? <div className="rd-none"><p>맞는 레퍼런스가 없어요. 검색어를 줄이거나 분류를 전체로 바꿔 보세요.</p><button type="button" className="rd-btn" onClick={() => { setQuery(''); setCategory(ALL); }}>조건 지우기</button></div>
            : groups.map(([g, rs]) => (
              <section key={g || 'all'} className="dx-shelf" aria-label={g || '목록'}>
                {g && <h3 className="dx-shelf-h">{g}<span className="rd-n">{rs.length}</span></h3>}
                <ul className="rd-rows">{rs.map((r) => <Row key={r.url} r={r} showCat={!g} />)}</ul>
              </section>
            ))}
        </div>
      </div>
    </div>
  );
}
