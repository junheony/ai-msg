import '@fontsource-variable/hahmlet/wght.css';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Product, ProductLife, ProductsResponse, ProductTodo } from '../../shared/products-types';
import { TabTop } from './controls/TabNext';
import type { TabFocusFacts } from './controls/TabFocus';
import { HubIcon, ReloadIcon } from './HubIcons';
import { loadErrorText } from './plain';
import './products.css';

export interface ProductsApi { get(): Promise<ProductsResponse> }

export const liveProductsApi: ProductsApi = {
  async get() {
    // the server waits up to 5 s on each health GET (in parallel), so the page gives it a little more
    const response = await fetch('/api/hub/products', { method: 'GET', credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(9_000), headers: { accept: 'application/json' } });
    if (!response.ok) throw new Error(`서버가 응답하지 않았어요 (${response.status}). 잠시 뒤 다시 불러와 보세요.`);
    const body = await response.json() as Partial<ProductsResponse>;
    if (!Array.isArray(body.products) || typeof body.dir !== 'string') throw new Error('서버 응답이 제품 보드 형식과 달라요. 서버가 업데이트되면 다시 열어 보세요.');
    return body as ProductsResponse;
  },
};

const REFRESH_MS = 60_000;
const NEW_TAB = { target: '_blank', rel: 'noopener noreferrer' } as const;
const TOP_TODOS = 3;
const NIL = '미수집';

export const LIFE_WORD: Record<ProductLife, string> = { live: '운영 중', down: '응답 없음', unknown: '확인 못 함' };
const LIFE_DOT: Record<ProductLife, string> = { live: 'ok', down: 'bad', unknown: 'warn' };
const LIFE_RANK: Record<ProductLife, number> = { down: 0, unknown: 1, live: 2 };
/** a product's own mark when its file names none: muted, told apart by slug (no neon, no gradient) */
const ACCENTS = ['#8fa8e8', '#d99aab', '#6dbb93', '#c7a46e', '#a99be0'];
export const accentOf = (p: Pick<Product, 'slug' | 'accent'>): string =>
  p.accent ?? ACCENTS[[...p.slug].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) >>> 0, 7) % ACCENTS.length]!;

const kstParts = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** An ISO time in KST: "11.21 07:05" (the year only when it is not this one). */
export function kstText(iso: string, nowMs: number = Date.now()): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return iso;
  const p = Object.fromEntries(kstParts.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  const y = Object.fromEntries(kstParts.formatToParts(new Date(nowMs)).map((x) => [x.type, x.value])).year;
  return `${p.year !== y ? `${p.year}.` : ''}${p.month}.${p.day} ${p.hour}:${p.minute}`;
}
/** A KST wall time the file wrote ("2026-11-10 12:37", "2026-10-31"): reshaped only, never moved through a time zone. */
export function wallText(v: string, nowMs: number = Date.now()): string {
  if (/T.*(?:Z|[+-]\d{2}:?\d{2})$/.test(v)) return kstText(v, nowMs);
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(v);
  if (!m) return v;
  const year = new Intl.DateTimeFormat('en', { timeZone: 'Asia/Seoul', year: 'numeric' }).format(new Date(nowMs));
  return `${m[1] !== year ? `${m[1]}.` : ''}${m[2]}.${m[3]}${m[4] ? ` ${m[4]}:${m[5]}` : ''}`;
}
const hostOf = (href: string): string => { try { const u = new URL(href); return `${u.host}${u.pathname === '/' ? '' : u.pathname}`; } catch { return href; } };

/** A health time's tone: 1 s or more is slow, 3 s or more is bad; under 1 s (or unknown) is plain. */
export function latencyTone(ms: number | null | undefined): 'slow' | 'bad' | null {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return null;
  return ms >= 3000 ? 'bad' : ms >= 1000 ? 'slow' : null;
}
/** A number that says nothing (empty, 미수집, —) is not shown as a metric line. */
const EMPTY_VALUE = /^\s*(?:미수집|없음|-|—|–|n\/?a|null|unknown|\?)?\s*$/i;
export const shownMetrics = (p: Product) => p.metrics.filter((m) => !EMPTY_VALUE.test(m.value));

type Metric = Product['metrics'][number];
/** The 기준 time said once under 「지표」: the asOf most of the product's lines share (a tie keeps the first). null when no line has one. */
export function commonAsOf(ms: readonly Metric[]): string | null {
  const n = new Map<string, number>();
  for (const m of ms) if (m.asOf) n.set(m.asOf, (n.get(m.asOf) ?? 0) + 1);
  let best: string | null = null;
  for (const [k, c] of n) if (best === null || c > n.get(best)!) best = k;
  return best;
}
/**
 * One metric line. A plain number reads value first ("105,418명 지갑 사용자"); a value with parts ("1건 / 9.99 USDT")
 * reads label first, parts joined by " · ", and the label drops what the value already says — 누적 and a unit the value
 * carries ("Season Pass 판매 (누적, USDT)" → "Season Pass 판매 1건 · 9.99 USDT"; "(11/16~)" stays). The file's
 * numbers are shown as written; only the words around them are shortened, so a new value keeps the same shape.
 */
export function metricLine(m: Pick<Metric, 'label' | 'value' | 'unit'>): { label: string; value: string; labelFirst: boolean } {
  const value = `${m.value}${m.unit ?? ''}`;
  const parts = m.value.split(/\s+\/\s+/);
  if (parts.length < 2) return { label: m.label, value, labelFirst: false };
  const said = (w: string) => w === '누적' || parts.some((x) => x.split(/\s+/).includes(w));
  const label = m.label.replace(/\s*\(([^)]*)\)/g, (all, inner: string) => {
    const keep = inner.split(/\s*[,·]\s*/).filter((w) => w && !said(w));
    return keep.length ? ` (${keep.join(', ')})` : '';
  }).trim();
  // a part never splits from its unit ("0 USDT" stays on one line at 390); the line may wrap at " · "
  return { label: label || m.label, value: `${parts.map((x) => x.replace(/\s+/g, '\u00a0')).join(' · ')}${m.unit ?? ''}`, labelFirst: true };
}

const open = (p: Product): ProductTodo[] => p.todos.filter((t) => !t.done);
/** The board's order: a product not answering first, then the files' order. */
export const boardOrder = (ps: readonly Product[]): Product[] => [...ps].sort((a, b) => LIFE_RANK[a.life] - LIFE_RANK[b.life]);

/** The numbers on top, counted from the same products and to-dos the rows below show (headline = rows, boss:count-mismatch). */
export function productCounts(ps: readonly Product[]) {
  const todos = ps.flatMap(open);
  const ownerAll = ps.flatMap((p) => p.todos).filter((t) => t.owner);
  return {
    total: ps.length,
    live: ps.filter((p) => p.life === 'live').length,
    down: ps.filter((p) => p.life === 'down'),
    unknown: ps.filter((p) => p.life === 'unknown'),
    /** open owner decisions (the headline and the gold number) */
    owner: todos.filter((t) => t.owner).length,
    ownerSure: todos.filter((t) => t.owner && !t.uncertain).length,
    /** every owner decision, settled or not, and the settled ones: the bar is ownerDone / ownerTotal */
    ownerTotal: ownerAll.length,
    ownerDone: ownerAll.filter((t) => t.done).length,
    other: todos.filter((t) => !t.owner).length,
  };
}

const shortName = (p: Product) => p.name.replace(/\s*\(.*\)$/, '');
/** The one-line conclusion: what the owner has to decide, then whether the products answer. */
export function productsHeadline(ps: readonly Product[]): string {
  const c = productCounts(ps);
  const names = (xs: Product[]) => xs.map(shortName).join(', ');
  const life = c.down.length ? `${names(c.down)} 응답 없음`
    : c.unknown.length ? `${names(c.unknown)} 상태 확인 못 함`
      : c.live === 1 ? '정상 응답' : `${c.live}개 모두 정상 응답`;
  return `${c.owner > 0 ? `오너가 정할 일 ${c.owner}건` : '오너가 정할 일 없음'} · ${life}`;
}

export function productsFacts(data: ProductsResponse | null, error: string | null): TabFocusFacts {
  if (data === null) return { say: error ?? '제품 상태를 확인하는 중이에요.' };
  if (data.products.length === 0) return { say: data.dir === 'missing' ? '제품 상태 파일 폴더가 아직 없어요.' : '보드에 올라온 제품이 없어요.' };
  // 결정 건수는 헤드라인 한 번 + 바로 아래 금색 숫자(해소 비율과 한 묶음) 한 번; 헬스·그 밖의 할 일은 보조 칩 (boss:dup-content)
  return { say: productsHeadline(data.products), hero: <ProductsHero products={data.products} />, meta: `헬스 ${kstText(data.checkedAt)} 확인 · 1분마다 다시 확인` };
}

/** Right under the headline: the open owner decisions in gold with how many of all of them are settled, then side chips. */
export function ProductsHero({ products }: { products: readonly Product[] }) {
  const c = productCounts(products);
  const pct = c.ownerTotal ? Math.round((c.ownerDone / c.ownerTotal) * 100) : 0;
  return (
    <div className="pr-hero" data-testid="products-hero">
      {c.ownerTotal > 0 && (
        <div className="pr-hero-main">
          <p className="pr-hero-n"><b data-testid="products-owner-open">{c.owner}</b>건이 오너 결정을 기다려요</p>
          <div className="pr-prog" data-testid="products-progress">
            <span className="pr-prog-bar" role="progressbar" aria-label="오너 결정 해소" aria-valuemin={0} aria-valuemax={c.ownerTotal} aria-valuenow={c.ownerDone}><i style={{ width: `${pct}%` }} /></span>
            <span className="pr-prog-t">해소 {c.ownerDone}/{c.ownerTotal}</span>
          </div>
        </div>
      )}
      <ul className="pr-chips" aria-label="보조 숫자">
        <li data-tone={c.live < c.total ? 'warn' : undefined}>헬스 {c.live}/{c.total}</li>
        {c.other > 0 && <li>그 밖의 할 일 {c.other}건</li>}
        {c.owner > c.ownerSure && <li>옛 문서 기준이라 해소 여부 모름 {c.owner - c.ownerSure}건</li>}
      </ul>
    </div>
  );
}

function Life({ p }: { p: Product }) {
  return (
    <span className="pr-life" data-life={p.life}>
      <i className={`hub-dot ${LIFE_DOT[p.life]}`} aria-hidden="true" />
      {LIFE_WORD[p.life]}
    </span>
  );
}

/** Under this many pixels a logo (a 16/32px favicon) is not blown up to the 40px round: it sits inside with 4px padding. */
export const SMALL_LOGO_PX = 64;
/** 40px round logo from the public site; the product's initial until the cache has one. */
function Logo({ p }: { p: Product }) {
  const [broken, setBroken] = useState(false);
  const [small, setSmall] = useState(false);
  if (p.logo && !broken) return <img className="pr-logo" src={p.logo} width={40} height={40} alt="" loading="lazy" data-small={small || undefined} data-testid={`product-logo-${p.slug}`} onLoad={(e) => setSmall(e.currentTarget.naturalWidth > 0 && e.currentTarget.naturalWidth < SMALL_LOGO_PX)} onError={() => setBroken(true)} />;
  return <span className="pr-logo pr-logo-nil" aria-hidden="true">{shortName(p).slice(0, 1)}</span>;
}

/** Text clamped to two lines with 더보기 when it runs longer (never cut mid-sentence with …). */
function Clamp({ text }: { text: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [full, setFull] = useState(false);
  const [over, setOver] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || full) return;
    const check = () => setOver(el.scrollHeight > el.clientHeight + 1);
    check();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text, full]);
  return (
    <span className="pr-note-w">
      <span ref={ref} className="pr-note" data-full={full || undefined}>{text}</span>
      {(over || full) && <button type="button" className="pr-inline" onClick={() => setFull((f) => !f)} aria-expanded={full}>{full ? '줄이기' : '더보기'}</button>}
    </span>
  );
}

function Todo({ t }: { t: ProductTodo }) {
  return (
    <li className="pr-todo" data-owner={t.owner || undefined} data-done={t.done || undefined}>
      <span className="pr-who">{t.done ? '끝남' : t.owner ? '오너' : '봇'}</span>
      <span className="pr-todo-text">
        {t.text}
        {t.uncertain && !t.done && <span className="pr-unsure"> 해소 여부 모름</span>}
      </span>
    </li>
  );
}

function Health({ p, at = false }: { p: Product; at?: boolean }) {
  const h = p.health;
  if (!h) return <>헬스 주소 없음</>;
  const tone = latencyTone(h.ms);
  if (h.code === null && h.ms === null) return <>응답 없음</>;
  return (
    <span className="pr-health">
      {h.code !== null && `HTTP ${h.code}`}
      {h.code !== null && h.ms !== null && ' · '}
      {h.ms !== null && <span className="pr-ms" data-tone={tone ?? undefined} data-testid={`product-ms-${p.slug}`}>{h.ms.toLocaleString('ko-KR')}ms</span>}
      {at && ` · ${kstText(h.at)}`}
    </span>
  );
}

function Detail({ p, onClose }: { p: Product; onClose: () => void }) {
  const left = open(p).length;
  const traced = p.todos.filter((t) => t.source || t.raw);
  return (
    <div className="pr-detail" id={`pr-detail-${p.slug}`} data-testid={`product-detail-${p.slug}`}>
      <section className="pr-d-todos" aria-label={`${p.name} 할 일 전체`}>
        <div className="pr-h-row">
          <h3 className="pr-h">할 일 전체 <span className="pr-cnt">{left}건 열림{p.todos.length > left ? ` · 끝남 ${p.todos.length - left}건` : ''}</span></h3>
          <button type="button" className="pr-more pr-close" aria-expanded={true} aria-controls={`pr-detail-${p.slug}`} onClick={onClose} data-testid={`product-toggle-${p.slug}`}>접기</button>
        </div>
        {p.todos.length ? <ul className="pr-todos">{p.todos.map((t, i) => <Todo key={i} t={t} />)}</ul> : <p className="pr-nil">할 일 없음</p>}
      </section>
      <div className="pr-d-side">
        <section aria-label="막힌 것">
          <h3 className="pr-h">막힌 것</h3>
          {p.blockers.length ? <ul className="pr-blockers">{p.blockers.map((b, i) => <li key={i}>{b}</li>)}</ul> : <p className="pr-nil">없음</p>}
        </section>
        <section aria-label="헬스와 기록">
          <h3 className="pr-h">헬스와 기록</h3>
          <dl className="pr-kv">
            <div><dt>헬스</dt><dd><Health p={p} at /></dd></div>
            {p.lifeReason && <div><dt>판정 이유</dt><dd>{p.lifeReason}</dd></div>}
            {p.declared && <div><dt>파일의 상태</dt><dd>{LIFE_WORD[p.declared]}{p.declared !== p.life && ' (헬스 결과가 우선)'}</dd></div>}
            {p.updated && <div><dt>사실 확인</dt><dd>{kstText(p.updated)}{p.ownerBot && ` · ${p.ownerBot}`}</dd></div>}
          </dl>
        </section>
        <details className="pr-src-fold" data-testid={`product-sources-${p.slug}`}>
          <summary>출처 보기</summary>
          <dl className="pr-src">
            <div><dt>상태 파일</dt><dd>{p.file}</dd></div>
            {p.lastDeploySource && <div><dt>배포 기록</dt><dd>{p.lastDeploySource}</dd></div>}
            {traced.map((t, i) => <div key={i}><dt>{t.text}</dt><dd>{[t.raw, t.source].filter(Boolean).join(' · ')}</dd></div>)}
          </dl>
        </details>
      </div>
    </div>
  );
}

function Row({ p, opened, onToggle }: { p: Product; opened: boolean; onToggle: () => void }) {
  const todos = open(p);
  const top = todos.slice(0, TOP_TODOS);
  const metrics = shownMetrics(p);
  const asOf = commonAsOf(metrics);
  return (
    <li className="pr-row" data-testid={`product-row-${p.slug}`} data-life={p.life} data-open={opened || undefined} style={{ '--pr-accent': accentOf(p) } as CSSProperties}>
      <div className="pr-id">
        <div className="pr-head">
          <Logo p={p} />
          <div className="pr-title">
            <h2 className="pr-name">{p.name}</h2>
            <Life p={p} />
          </div>
        </div>
        {p.life !== 'live' && p.lifeReason && <p className="pr-why">{p.lifeReason}</p>}
        <p className="pr-links">
          {p.url ? <a href={p.url} title={p.url} {...NEW_TAB}>{hostOf(p.url)}<span aria-hidden="true"> ↗</span></a> : <span className="pr-nil">주소 {NIL}</span>}
          {p.extraUrls.map((l) => <a key={l.href} href={l.href} title={l.href} {...NEW_TAB}>{l.label}<span aria-hidden="true"> ↗</span></a>)}
        </p>
        {p.thumb && <img className="pr-thumb" src={p.thumb} width={160} height={100} alt={`${shortName(p)} 첫 화면`} loading="lazy" data-testid={`product-thumb-${p.slug}`} />}
      </div>
      <dl className="pr-facts">
        <div>
          <dt>마지막 배포</dt>
          <dd>{p.lastDeploy ? <b>{wallText(p.lastDeploy)}</b> : <span className="pr-nil">기록 없음</span>}{p.lastDeployNote && <Clamp text={p.lastDeployNote} />}</dd>
        </div>
        {metrics.length > 0 && (
          <div>
            <dt>지표{asOf && <span className="pr-asof pr-asof-all" data-testid={`product-asof-${p.slug}`}>{wallText(asOf)} 기준</span>}</dt>
            <dd>{metrics.map((m) => {
              const l = metricLine(m);
              // a line's own time only when it is not the one under 「지표」
              const own = !m.asOf ? ' · 날짜 모름' : m.asOf !== asOf ? ` · ${wallText(m.asOf)} 기준` : null;
              return <span key={m.label} className="pr-metric">{l.labelFirst ? <>{l.label} <b>{l.value}</b></> : <><b>{l.value}</b> {l.label}</>}{own && <span className="pr-asof">{own}</span>}</span>;
            })}</dd>
          </div>
        )}
        <div>
          <dt>헬스</dt>
          <dd><Health p={p} /></dd>
        </div>
        {metrics.length === 0 && <p className="pr-chip" data-testid={`product-no-metrics-${p.slug}`}>지표 연결 안 됨</p>}
      </dl>
      {!opened && (
        <div className="pr-next">
          {top.length ? <ul className="pr-todos">{top.map((t, i) => <Todo key={i} t={t} />)}</ul> : <p className="pr-nil">열린 할 일 없음</p>}
          <button type="button" className="pr-more" aria-expanded={false} aria-controls={`pr-detail-${p.slug}`} onClick={onToggle} data-testid={`product-toggle-${p.slug}`}>
            {todos.length > top.length ? `할 일 ${todos.length}건 전체와 출처 보기` : '막힌 것과 출처 보기'}
          </button>
        </div>
      )}
      {opened && <Detail p={p} onClose={onToggle} />}
    </li>
  );
}

export function ProductsPage({ api = liveProductsApi, initialOpen = null }: { api?: ProductsApi; initialOpen?: string | null }) {
  const [data, setData] = useState<ProductsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [opened, setOpened] = useState<string | null>(initialOpen);
  const load = useCallback(async () => {
    setBusy(true);
    try { setData(await api.get()); setError(null); }
    catch (e) { setError(loadErrorText(e)); }
    finally { setBusy(false); }
  }, [api]);
  useEffect(() => { void load(); const t = setInterval(() => { void load(); }, REFRESH_MS); return () => clearInterval(t); }, [load]);
  const rows = useMemo(() => (data ? boardOrder(data.products) : []), [data]);
  return (
    <div className="hub-page" data-testid="hub-mode-products" data-mode="products">
      <header className="ph">
        <span className="mode-ico"><HubIcon name="pulse" size={18} /></span>
        <h1>라이브 프로덕트</h1>
        <span className="ph-end"><button type="button" className="pr-reload" onClick={() => { void load(); }} disabled={busy} aria-busy={busy}><ReloadIcon />{busy ? '확인 중' : '다시 확인'}</button></span>
      </header>
      <TabTop focus={productsFacts(data, error)} />
      <article className="pr" data-testid="products-page">
        {error !== null && <p className="pr-error" role="status">{error}{data !== null && ' 마지막으로 받은 내용을 보여 주고 있어요.'}</p>}
        {data !== null && data.products.length === 0 && (
          <p className="pr-empty">{data.dir === 'missing' ? '위키에 products 폴더가 생기면' : '위키 products 폴더에 제품 파일이 생기면'} 여기에 제품마다 한 줄씩 나와요. 형식은 그 폴더의 README에 있어요.</p>
        )}
        {rows.length > 0 && (
          <ul className="pr-rows" aria-label="제품별 상태와 할 일">
            {rows.map((p) => <Row key={p.slug} p={p} opened={opened === p.slug} onToggle={() => setOpened((o) => (o === p.slug ? null : p.slug))} />)}
          </ul>
        )}
        {data !== null && data.skipped.length > 0 && (
          <p className="pr-skipped" title={data.skipped.map((s) => `${s.file} (${s.why})`).join(', ')}>읽지 못한 파일 {data.skipped.length}개: {data.skipped.map((s) => `${s.file} (${s.why})`).join(', ')}</p>
        )}
      </article>
    </div>
  );
}
