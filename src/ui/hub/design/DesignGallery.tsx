import { useCallback, useEffect, useMemo, useState } from 'react';
import type { DesignRef, DesignRefsResponse } from '../../../shared/design-types';
import { HubIcon, ExternalIcon, ReloadIcon } from '../HubIcons';
import { loadErrorText } from '../plain';
import { liveDesignApi, type DesignApi } from './api';
import './design.css';
import { ownerText } from '../../../shared/devtext';
import { readingOn } from '../reading/flag';
import { DesignIndex } from '../reading/DesignIndex';

const ALL = '전체';
const compact = new Intl.NumberFormat('ko', { notation: 'compact', maximumFractionDigits: 1 });

/** Category → the flat tone behind a card without a picture. Unknown categories fall back to the neutral one. */
export const CATEGORY_TONE: Record<string, string> = { 안티슬롭: 'brick', '디자인 스킬': 'teal', '디자인 시스템': 'olive', 컴포넌트: 'steel', 모션: 'ochre', 영상: 'slate', '영감 사이트': 'clay' };
const toneOf = (category: string): string => CATEGORY_TONE[category] ?? 'plain';

/** The filter: a category (or all) and the words typed, matched against what a card shows. Every word must match. */
export function filterRefs(items: DesignRef[], category: string, query: string): DesignRef[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((r) => {
    if (category !== ALL && r.category !== category) return false;
    const hay = `${r.name} ${r.descKo} ${r.useKo} ${r.category}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

export function categoryCounts(items: DesignRef[]): [string, number][] {
  const m = new Map<string, number>();
  for (const r of items) m.set(r.category, (m.get(r.category) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ko'));
}

function Card({ r }: { r: DesignRef }) {
  return (
    <li className="dg-card" data-testid="design-card">
      <span className="dg-thumb" data-tone={toneOf(r.category)} aria-hidden="true">
        {r.thumbnailUrl ? <img src={r.thumbnailUrl} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span>{[...r.name.replace(/^[^/]*\//, '')][0]?.toUpperCase()}</span>}
      </span>
      <div className="dg-body">
        <h3 className="dg-name">{r.name}</h3>
        <p className="dg-desc">{ownerText(r.descKo)}</p>
        {r.useKo && <p className="dg-use">{ownerText(r.useKo)}</p>}
        <div className="dg-foot">
          <span className="dg-cat">{r.category}</span>
          {r.stars !== null && <span className="dg-stars" title={`${r.stars.toLocaleString('ko')}개`}>별 {compact.format(r.stars)}</span>}
          {r.license && <span className="dg-lic">{r.license}</span>}
          <a className="dg-open" href={r.url} target="_blank" rel="noopener noreferrer" aria-label={`${r.name} 열기`}>열기<ExternalIcon /></a>
        </div>
      </div>
    </li>
  );
}

function GalleryBody({ api = liveDesignApi }: { api?: DesignApi }) {
  const [data, setData] = useState<DesignRefsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [category, setCategory] = useState(ALL);
  const [query, setQuery] = useState('');
  const load = useCallback(() => {
    api.get().then((d) => { setData(d); setError(null); }, (e: unknown) => setError(loadErrorText(e)));
  }, [api]);
  useEffect(load, [load]);
  const items = data?.items ?? [];
  const cats = useMemo(() => categoryCounts(items), [items]);
  const shown = useMemo(() => filterRefs(items, category, query), [items, category, query]);

  if (error) return <div className="dg-note" role="alert"><p>{error}</p><button type="button" className="dg-retry" onClick={load}><ReloadIcon />다시 불러오기</button></div>;
  if (!data) return <p className="dg-note" role="status">불러오는 중이에요.</p>;
  if (data.file === 'missing') return <p className="dg-note">아직 모아 둔 레퍼런스가 없어요. 목록 파일이 생기면 여기에 보여요.</p>;
  if (data.file === 'invalid') return <p className="dg-note" role="alert">레퍼런스 목록 파일을 읽을 수 없어요. 파일 형식을 확인해 주세요.</p>;
  return (
    <>
      <div className="dg-tools">
        <label className="dg-search">
          <span className="dg-sr">레퍼런스 검색</span>
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="이름이나 설명으로 찾기" autoComplete="off" />
        </label>
        <ul className="dg-filter" aria-label="분류">
          {[[ALL, items.length] as [string, number], ...cats].map(([c, n]) => (
            <li key={c}><button type="button" className="dg-f" aria-pressed={category === c} onClick={() => setCategory(c)}>{c}<span className="dg-n">{n}</span></button></li>
          ))}
        </ul>
      </div>
      <p className="dg-count" role="status">{shown.length === items.length ? `${items.length}곳` : `${items.length}곳 중 ${shown.length}곳`}</p>
      {shown.length === 0
        ? <p className="dg-note">맞는 레퍼런스가 없어요. 검색어를 줄이거나 분류를 전체로 바꿔 보세요.</p>
        : <ul className="dg-grid" data-testid="design-grid">{shown.map((r) => <Card key={r.url} r={r} />)}</ul>}
    </>
  );
}

/** The 디자인 갤러리 tab: the design references we collected, under the hub's common header. */
export function DesignPage({ api }: { api?: DesignApi }) {
  return (
    <div className="hub-page" data-testid="hub-mode-design" data-mode="design">
      <header className="ph">
        <span className="mode-ico"><HubIcon name="palette" size={18} /></span>
        <h1>디자인 갤러리</h1>
        <span className="ph-end"><span className="pill">읽기 전용</span></span>
      </header>
      {readingOn()
        ? <section aria-label="디자인 갤러리"><DesignIndex {...(api ? { api } : {})} /></section>
        : <section className="dg" aria-label="디자인 갤러리">
          <GalleryBody {...(api ? { api } : {})} />
        </section>}
    </div>
  );
}
