import '@fontsource-variable/hahmlet/wght.css';
import { useCallback, useEffect, useMemo, useState } from 'react';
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

const open = (p: Product): ProductTodo[] => p.todos.filter((t) => !t.done);
/** The board's order: a product not answering first, then the files' order. */
export const boardOrder = (ps: readonly Product[]): Product[] => [...ps].sort((a, b) => LIFE_RANK[a.life] - LIFE_RANK[b.life]);

/** The numbers on top, counted from the same products and to-dos the rows below show (headline = rows, boss:count-mismatch). */
export function productCounts(ps: readonly Product[]) {
  const todos = ps.flatMap(open);
  return {
    total: ps.length,
    live: ps.filter((p) => p.life === 'live').length,
    down: ps.filter((p) => p.life === 'down'),
    unknown: ps.filter((p) => p.life === 'unknown'),
    owner: todos.filter((t) => t.owner).length,
    ownerSure: todos.filter((t) => t.owner && !t.uncertain).length,
    other: todos.filter((t) => !t.owner).length,
  };
}

export function productsFacts(data: ProductsResponse | null, error: string | null): TabFocusFacts {
  if (data === null) return { say: error ?? '제품 상태를 확인하는 중이에요.' };
  if (data.products.length === 0) return { say: data.dir === 'missing' ? '제품 상태 파일 폴더가 아직 없어요.' : '보드에 올라온 제품이 없어요.' };
  const c = productCounts(data.products);
  const name = (ps: Product[]) => ps.map((p) => p.name.replace(/\s*\(.*\)$/, '')).join(', ');
  const life = c.down.length ? `${name(c.down)} 응답 없음.`
    : c.unknown.length ? `${name(c.unknown)} 상태를 확인하지 못했어요.`
      : c.total === 1 ? '헬스 응답 정상이에요.' : `${c.total}개 모두 헬스 응답 정상이에요.`;
  // 오너 결정 수는 숫자 줄에 한 번만; 결정 목록은 아래 줄들이 보여 주니, 여기는 그 수를 나눈 한 줄만 (boss:dup-content)
  const decide = c.owner > 0 ? `오너 결정 중 확인된 것 ${c.ownerSure}건${c.owner > c.ownerSure ? ` · 옛 문서 기준이라 해소 여부 미확인 ${c.owner - c.ownerSure}건` : ''}` : null;
  return {
    say: life,
    nums: [
      { label: '헬스 정상', value: `${c.live}/${c.total}`, accent: c.live < c.total },
      { label: '오너 결정', value: `${c.owner}건`, accent: c.owner > 0 },
      { label: '그 밖의 할 일', value: `${c.other}건` },
    ],
    decide,
    meta: `헬스 ${kstText(data.checkedAt)} 확인 · 1분마다 다시 확인`,
  };
}

function Life({ p }: { p: Product }) {
  return (
    <span className="pr-life" data-life={p.life}>
      <i className={`hub-dot ${LIFE_DOT[p.life]}`} aria-hidden="true" />
      {LIFE_WORD[p.life]}
    </span>
  );
}

function Todo({ t, source = false }: { t: ProductTodo; source?: boolean }) {
  return (
    <li className="pr-todo" data-owner={t.owner || undefined} data-done={t.done || undefined}>
      <span className="pr-who">{t.done ? '끝남' : t.owner ? '오너' : '봇'}</span>
      <span className="pr-todo-text">
        {t.text}
        {t.uncertain && !t.done && <span className="pr-unsure"> 해소 여부 미확인</span>}
        {source && t.source && <span className="pr-todo-src">출처 {t.source}</span>}
      </span>
    </li>
  );
}

function healthLine(p: Product): string {
  const h = p.health;
  if (!h) return '헬스 주소 없음';
  const bits = [h.code !== null ? `HTTP ${h.code}` : null, h.ms !== null ? `${h.ms}ms` : null].filter(Boolean);
  return bits.join(' · ') || '응답 없음';
}

function Detail({ p }: { p: Product }) {
  return (
    <div className="pr-detail" id={`pr-detail-${p.slug}`} data-testid={`product-detail-${p.slug}`}>
      <section className="pr-d-todos" aria-label={`${p.name} 할 일 전체`}>
        <h3 className="pr-h">할 일 전체 <span className="pr-cnt">{open(p).length}건 열림{p.todos.length > open(p).length ? ` · 끝남 ${p.todos.length - open(p).length}건` : ''}</span></h3>
        {p.todos.length ? <ul className="pr-todos">{p.todos.map((t) => <Todo key={t.text} t={t} source />)}</ul> : <p className="pr-nil">{NIL}</p>}
      </section>
      <div className="pr-d-side">
        <section aria-label="막힌 것">
          <h3 className="pr-h">막힌 것</h3>
          {p.blockers.length ? <ul className="pr-blockers">{p.blockers.map((b) => <li key={b}>{b}</li>)}</ul> : <p className="pr-nil">없음</p>}
        </section>
        <section aria-label="헬스와 기록">
          <h3 className="pr-h">헬스와 기록</h3>
          <dl className="pr-kv">
            <div><dt>헬스</dt><dd>{healthLine(p)}{p.health && <> · {kstText(p.health.at)}</>}</dd></div>
            {p.lifeReason && <div><dt>판정 이유</dt><dd>{p.lifeReason}</dd></div>}
            <div><dt>파일의 상태</dt><dd>{p.declared ? LIFE_WORD[p.declared] : NIL}{p.declared && p.declared !== p.life && ' (헬스 결과가 우선)'}</dd></div>
            <div><dt>마지막 배포</dt><dd>{p.lastDeploy ? wallText(p.lastDeploy) : NIL}</dd></div>
            {p.lastDeployNote && <div><dt>배포 메모</dt><dd>{p.lastDeployNote}</dd></div>}
            <div><dt>사실 확인</dt><dd>{p.updated ? kstText(p.updated) : NIL}{p.ownerBot && ` · ${p.ownerBot}`}</dd></div>
          </dl>
        </section>
        <section aria-label="출처">
          <h3 className="pr-h">출처</h3>
          <dl className="pr-kv pr-src">
            <div><dt>상태 파일</dt><dd>{p.file}</dd></div>
            <div><dt>배포 시각</dt><dd>{p.lastDeploySource ?? NIL}</dd></div>
          </dl>
        </section>
      </div>
    </div>
  );
}

function Row({ p, opened, onToggle }: { p: Product; opened: boolean; onToggle: () => void }) {
  const todos = open(p);
  const top = todos.slice(0, TOP_TODOS);
  return (
    <li className="pr-row" data-testid={`product-row-${p.slug}`} data-life={p.life} data-open={opened || undefined}>
      <div className="pr-id">
        <h2 className="pr-name">{p.name}</h2>
        <Life p={p} />
        {p.life !== 'live' && p.lifeReason && <p className="pr-why">{p.lifeReason}</p>}
        <p className="pr-links">
          {p.url ? <a href={p.url} {...NEW_TAB}>{hostOf(p.url)}<span aria-hidden="true"> ↗</span></a> : <span className="pr-nil">주소 {NIL}</span>}
          {p.extraUrls.map((l) => <a key={l.href} href={l.href} {...NEW_TAB}>{l.label}<span aria-hidden="true"> ↗</span></a>)}
        </p>
      </div>
      <dl className="pr-facts">
        <div>
          <dt>마지막 배포</dt>
          <dd>{p.lastDeploy ? <b>{wallText(p.lastDeploy)}</b> : <span className="pr-nil">{NIL}</span>}{p.lastDeployNote && <span className="pr-note">{p.lastDeployNote}</span>}</dd>
        </div>
        <div>
          <dt>지표</dt>
          <dd>{p.metrics.length
            ? p.metrics.map((m) => <span key={m.label} className="pr-metric"><b>{m.value}{m.unit ? m.unit : ''}</b> {m.label}<span className="pr-asof">{m.asOf ? ` · ${wallText(m.asOf)} 기준` : ' · 날짜 미상'}</span></span>)
            : <span className="pr-nil">{NIL}</span>}</dd>
        </div>
        <div>
          <dt>헬스</dt>
          <dd>{healthLine(p)}</dd>
        </div>
      </dl>
      <div className="pr-next">
        {top.length ? <ul className="pr-todos">{top.map((t) => <Todo key={t.text} t={t} />)}</ul> : <p className="pr-nil">열린 할 일 없음</p>}
        <button type="button" className="pr-more" aria-expanded={opened} aria-controls={`pr-detail-${p.slug}`} onClick={onToggle} data-testid={`product-toggle-${p.slug}`}>
          {opened ? '접기' : todos.length > top.length ? `할 일 ${todos.length}건 전체와 출처 보기` : '막힌 것과 출처 보기'}
        </button>
      </div>
      {opened && <Detail p={p} />}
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
          <p className="pr-skipped">읽지 못한 파일 {data.skipped.length}개: {data.skipped.map((s) => `${s.file} (${s.why})`).join(', ')}</p>
        )}
      </article>
    </div>
  );
}
