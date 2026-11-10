import '@fontsource-variable/hahmlet/wght.css';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  LAUNCH_STAGES, PRODUCT_IDS, type Alert, type Blocker, type Built, type Capability, type CodeState, type Decision, type ExecutionMode, type Job,
  type LaunchStage, type Metric, type Milestone, type ProductId, type ProductResponse, type SourceRead, type Track,
} from '../../../shared/product-types';
import { HubIcon, ReloadIcon } from '../HubIcons';
import type { HubIconName } from '../modes';
import './products.css';

export interface ProductApi { get(id: ProductId): Promise<ProductResponse> }

const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? v as T[] : []);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);
const strs = (v: unknown): string[] => arr<unknown>(v).map(str).filter((x): x is string => x !== null);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const oneOf = <T extends string>(v: unknown, list: readonly T[], fallback: T): T => ((list as readonly unknown[]).includes(v) ? v as T : fallback);
const numOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function normalizeTrack(t: Record<string, unknown>, i: number): Track {
  const code = isObj(t.code) ? t.code : {};
  return {
    id: str(t.id) ?? `track-${i}`,
    name: str(t.name) ?? '이름 미수집',
    tagline: str(t.tagline) ?? '',
    stage: LAUNCH_STAGES.includes(t.stage as LaunchStage) ? t.stage as LaunchStage : null,
    modes: arr<unknown>(t.modes).filter(isObj).map((m) => ({ kind: oneOf(m.kind, ['off', 'paper', 'readonly', 'live'] as const, 'off'), text: str(m.text) ?? '' })).filter((m) => m.text),
    gates: strs(t.gates),
    capabilities: arr<unknown>(t.capabilities).filter(isObj).map((c) => ({ name: str(c.name) ?? '', state: oneOf(c.state, ['done', 'partial', 'missing'] as const, 'missing'), paperOnly: c.paperOnly === true })).filter((c) => c.name),
    effort: str(t.effort),
    metrics: arr<unknown>(t.metrics).filter(isObj).map((m) => ({ label: str(m.label) ?? '', value: str(m.value), note: str(m.note), asOf: str(m.asOf), live: m.live === true })).filter((m) => m.label),
    built: arr<unknown>(t.built).filter(isObj).map((b) => ({ text: str(b.text) ?? '' })).filter((b) => b.text),
    blockers: arr<unknown>(t.blockers).filter(isObj).map((b) => ({ text: str(b.text) ?? '', effort: str(b.effort), ownerInput: str(b.ownerInput) })).filter((b) => b.text),
    milestones: arr<unknown>(t.milestones).filter(isObj).map((m) => ({ label: str(m.label) ?? '', date: str(m.date), state: oneOf(m.state, ['done', 'now', 'next'] as const, 'next'), detail: str(m.detail), result: str(m.result) })).filter((m) => m.label),
    alerts: arr<unknown>(t.alerts).filter(isObj).map((a) => ({ at: str(a.at), text: str(a.text) ?? '' })).filter((a) => a.text),
    jobs: arr<unknown>(t.jobs).filter(isObj).map((j) => ({ label: str(j.label) ?? '', cadence: str(j.cadence), state: oneOf(j.state, ['running', 'waiting', 'stopped', 'failed', 'unknown'] as const, 'unknown'), lastRun: str(j.lastRun), nextRun: str(j.nextRun) })).filter((j) => j.label),
    code: { lines: numOrNull(code.lines), unpushed: numOrNull(code.unpushed), uncommitted: numOrNull(code.uncommitted), hasRemote: typeof code.hasRemote === 'boolean' ? code.hasRemote : null, lastCommit: str(code.lastCommit) },
    updatedAt: str(t.updatedAt),
  };
}

/** The page never trusts the shape: another build's server, or a half-written field, still renders, with gaps as 미수집. */
export function normalizeResponse(id: ProductId, body: unknown): ProductResponse {
  if (!isObj(body)) throw new Error('서버 응답을 읽지 못했어요. 잠시 뒤 다시 불러와 보세요.');
  return {
    product: id,
    name: str(body.name) ?? (id === 'payback' ? 'Payback' : 'Stock Terminal'),
    headline: str(body.headline) ?? '상태를 읽지 못했어요.',
    subline: str(body.subline),
    decisions: arr<unknown>(body.decisions).filter(isObj).map((d) => ({ text: str(d.text) ?? '', track: str(d.track) ?? '', asOf: str(d.asOf) })).filter((d) => d.text),
    tracks: arr<unknown>(body.tracks).filter(isObj).map(normalizeTrack),
    sources: arr<unknown>(body.sources).filter(isObj).map((s) => ({ label: str(s.label) ?? '', state: oneOf(s.state, ['ok', 'missing', 'invalid'] as const, 'missing') })).filter((s) => s.label),
    generatedAt: str(body.generatedAt) ?? new Date().toISOString(),
  };
}

export const liveProductApi: ProductApi = {
  async get(id) {
    if (!PRODUCT_IDS.includes(id)) throw new Error('알 수 없는 제품이에요.');
    const response = await fetch(`/api/hub/products/${id}`, { method: 'GET', credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(7_000), headers: { accept: 'application/json' } });
    if (!response.ok) throw new Error(`서버가 응답하지 않았어요 (${response.status}). 잠시 뒤 다시 불러와 보세요.`);
    return normalizeResponse(id, await response.json());
  },
};

const REFRESH_MS = 60_000;
const NIL = '미수집';

export const STAGE_LABEL: Record<LaunchStage, string> = { build: '만드는 중', internal: '내부 검증', beta: '클로즈드 베타', launch: '정식 출시' };
const MODE_LABEL: Record<ExecutionMode['kind'], string> = { off: '꺼짐', paper: '페이퍼', readonly: '읽기 전용', live: '실거래' };
const JOB_LABEL: Record<Job['state'], string> = { running: '도는 중', waiting: '대기 중', stopped: '멈춤', failed: '실패', unknown: NIL };
const CAP_LABEL: Record<Capability['state'], string> = { done: '완료', partial: '부분', missing: '없음' };

const parts = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const kst = (t: number) => Object.fromEntries(parts.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
/** KST in words ("11월 4일 22:23"; another year adds it). A date written without a time stays a date. */
export function whenText(value: string, now: number = Date.now()): string {
  const t = Date.parse(value);
  if (Number.isNaN(t)) return value;
  const p = kst(t);
  const day = `${p.year === kst(now).year ? '' : `${p.year}년 `}${p.month}월 ${p.day}일`;
  return value.includes('T') ? `${day} ${p.hour}:${p.minute}` : day;
}
/** Today's times without the date: a job's last and next run read better as 19:45. */
function shortWhen(value: string, now: number): string {
  const t = Date.parse(value);
  if (Number.isNaN(t)) return value;
  const p = kst(t), n = kst(now);
  return p.year === n.year && p.month === n.month && p.day === n.day ? `${p.hour}:${p.minute}` : whenText(value, now);
}
/** A date only, even for a timestamp. */
const dayText = (value: string, now: number): string => whenText(value.slice(0, 10), now);

function Nil({ children = NIL }: { children?: ReactNode }) {
  return <span className="pd-nil">{children}</span>;
}

/** What the owner has to decide; directly under the headline. Several tracks: each line says which. */
function Decisions({ decisions, tagged }: { decisions: Decision[]; tagged: boolean }) {
  if (decisions.length === 0) return <p className="pd-decide-none" data-testid="product-decisions">지금 정하실 일은 없습니다.</p>;
  return (
    <section className="pd-decide" data-testid="product-decisions" aria-label="정하실 일">
      <h2>정하실 일 <span>{decisions.length}</span></h2>
      <ol>
        {decisions.map((d) => (
          <li key={`${d.track}:${d.text}`}>
            {tagged && d.track && <span className="pd-decide-tag">{d.track}</span>}
            <span className="pd-decide-text">{d.text}</span>
            {d.asOf && <span className="pd-decide-when">{whenText(d.asOf)} 기록</span>}
          </li>
        ))}
      </ol>
    </section>
  );
}

function Modes({ modes, gates }: { modes: ExecutionMode[]; gates: string[] }) {
  return (
    <div className="pd-modes" data-testid="product-modes">
      <ul aria-label="지금 돈이 움직이는 방식">
        {modes.map((m) => (
          <li key={m.text} className="pd-mode" data-kind={m.kind}><b>{MODE_LABEL[m.kind]}</b>{m.text}</li>
        ))}
      </ul>
      {gates.length > 0 && <p className="pd-gates"><b>오너 승인 전에는 켜지 않음</b>{gates.join(', ')}</p>}
    </div>
  );
}

/** The one loud element: four stops from first code to a public launch, the current one inlaid in nacre. */
function Runway({ stage }: { stage: LaunchStage | null }) {
  const at = stage ? LAUNCH_STAGES.indexOf(stage) : -1;
  return (
    <ol className="pd-runway" data-testid="product-runway" aria-label={`출시 단계: ${stage ? STAGE_LABEL[stage] : NIL}`}>
      {LAUNCH_STAGES.map((s, i) => {
        const state = i < at ? 'done' : i === at ? 'now' : 'next';
        return (
          <li key={s} className="pd-stop" data-state={state} aria-current={state === 'now' ? 'step' : undefined}>
            <span className="pd-stop-mark" aria-hidden="true" />
            <span className="pd-stop-name">{STAGE_LABEL[s]}</span>
            <span className="pd-stop-state">{state === 'done' ? '지남' : state === 'now' ? '지금 여기' : ''}</span>
          </li>
        );
      })}
      {at < 0 && <li className="pd-stop-unknown"><Nil>단계 미수집</Nil></li>}
    </ol>
  );
}

function Readiness({ caps }: { caps: Capability[] }) {
  if (caps.length === 0) return null;
  const count = (s: Capability['state']) => caps.filter((c) => c.state === s).length;
  const order: Capability['state'][] = ['done', 'partial', 'missing'];
  const sorted = order.flatMap((s) => caps.filter((c) => c.state === s));
  return (
    <section className="pd-sec" aria-labelledby="pd-ready">
      <div className="pd-sec-head"><h3 id="pd-ready">실거래 준비도</h3><span className="pd-aside">필요한 역량 {caps.length}개</span></div>
      <div className="pd-inlay" role="img" aria-label={order.map((s) => `${CAP_LABEL[s]} ${count(s)}`).join(', ')}>
        {sorted.map((c) => <span key={c.name} data-state={c.state} title={`${c.name}: ${CAP_LABEL[c.state]}${c.paperOnly ? ' (페이퍼)' : ''}`} />)}
      </div>
      <ul className="pd-legend">
        {order.map((s) => <li key={s} data-state={s}><i aria-hidden="true" />{CAP_LABEL[s]} <b>{count(s)}</b></li>)}
      </ul>
      <details className="pd-fold">
        <summary>역량별로 보기</summary>
        <ul className="pd-caps">
          {sorted.map((c) => (
            <li key={c.name} data-state={c.state}><i aria-hidden="true" /><span>{c.name}</span><em>{CAP_LABEL[c.state]}{c.paperOnly ? ', 페이퍼만' : ''}</em></li>
          ))}
        </ul>
      </details>
    </section>
  );
}

function asOfText(m: Metric, now: number): ReactNode {
  if (!m.asOf) return null;
  return m.live ? `${shortWhen(m.asOf, now)} 확인` : `${whenText(m.asOf)} 기록 기준`;
}

function Metrics({ metrics, now }: { metrics: Metric[]; now: number }) {
  if (metrics.length === 0) return null;
  return (
    <section className="pd-sec" aria-label="지표">
      <dl className="pd-metrics" data-testid="product-metrics">
        {metrics.map((m) => (
          <div key={m.label} className="pd-metric" data-live={m.live ? '' : undefined}>
            <dt>{m.label}</dt>
            <dd className="pd-metric-value">{m.value ?? <Nil />}</dd>
            {m.note && <dd className="pd-metric-note">{m.note}</dd>}
            {m.asOf && <dd className="pd-metric-when">{asOfText(m, now)}</dd>}
          </div>
        ))}
      </dl>
    </section>
  );
}

function BuiltList({ built }: { built: Built[] }) {
  return (
    <section className="pd-sec" aria-labelledby="pd-built">
      <div className="pd-sec-head"><h3 id="pd-built">만들어진 것</h3><span className="pd-aside">{built.length ? `${built.length}가지` : ''}</span></div>
      {built.length === 0 ? <p className="pd-empty"><Nil /></p> : (
        <ul className="pd-built">{built.map((b) => <li key={b.text}>{b.text}</li>)}</ul>
      )}
    </section>
  );
}

function Blockers({ blockers }: { blockers: Blocker[] }) {
  return (
    <section className="pd-sec" aria-labelledby="pd-block">
      <div className="pd-sec-head"><h3 id="pd-block">출시를 막는 것</h3><span className="pd-aside">{blockers.length ? `${blockers.length}건` : ''}</span></div>
      {blockers.length === 0 ? <p className="pd-empty">기록된 것이 없습니다.</p> : (
        <ul className="pd-blockers">
          {blockers.map((b) => (
            <li key={b.text}>
              <span className="pd-block-text">{b.text}</span>
              {(b.effort || b.ownerInput) && (
                <span className="pd-block-meta">
                  {b.effort && <span>작업 {b.effort}</span>}
                  {b.ownerInput && <span className="pd-owner">{b.ownerInput}</span>}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Milestones({ milestones }: { milestones: Milestone[] }) {
  if (milestones.length === 0) return null;
  return (
    <section className="pd-sec" aria-labelledby="pd-ms">
      <div className="pd-sec-head"><h3 id="pd-ms">판정 일정</h3><span className="pd-aside">기준은 시작 전에 고정</span></div>
      <ol className="pd-milestones">
        {milestones.map((m) => (
          <li key={m.label} data-state={m.state}>
            <span className="pd-ms-date">{m.date ? whenText(m.date) : <Nil />}{m.state === 'now' && <b>오늘</b>}</span>
            <span className="pd-ms-body">
              <span className="pd-ms-label">{m.label}</span>
              {m.detail && <span className="pd-ms-detail">{m.detail}</span>}
              {m.state !== 'done' && <span className="pd-ms-result">결과 {m.result ?? <Nil />}</span>}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Alerts({ alerts }: { alerts: Alert[] }) {
  if (alerts.length === 0) return null;
  return (
    <section className="pd-sec" aria-labelledby="pd-al">
      <div className="pd-sec-head"><h3 id="pd-al">최근 경보</h3><span className="pd-aside">기록이 연달아 실패한 때</span></div>
      <ul className="pd-alerts">
        {alerts.map((a) => <li key={`${a.at}:${a.text}`}><span className="pd-al-when">{a.at ? whenText(a.at) : <Nil />}</span><span>{a.text}</span></li>)}
      </ul>
    </section>
  );
}

function Jobs({ jobs, now }: { jobs: Job[]; now: number }) {
  if (jobs.length === 0) return null;
  const healthy = jobs.filter((j) => j.state === 'running' || j.state === 'waiting').length;
  return (
    <section className="pd-sec" aria-labelledby="pd-jobs">
      <div className="pd-sec-head"><h3 id="pd-jobs">백그라운드 작업</h3><span className="pd-aside">{healthy}/{jobs.length} 정상</span></div>
      <table className="pd-jobs" data-testid="product-jobs">
        <thead><tr><th scope="col">작업</th><th scope="col">상태</th><th scope="col">주기</th><th scope="col">마지막</th><th scope="col">다음</th></tr></thead>
        <tbody>
          {jobs.map((j) => (
            <tr key={j.label} data-state={j.state}>
              <th scope="row">{j.label}</th>
              <td className="pd-job-state"><i aria-hidden="true" />{JOB_LABEL[j.state]}</td>
              <td data-label="주기">{j.cadence ?? <Nil />}</td>
              <td data-label="마지막">{j.lastRun ? shortWhen(j.lastRun, now) : j.cadence === '상시' ? '상시 실행' : <Nil />}</td>
              <td data-label="다음">{j.nextRun ? shortWhen(j.nextRun, now) : j.cadence === '상시' ? '' : <Nil />}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function codeLine(code: CodeState): string | null {
  return code.lastCommit ? `마지막 코드 변경 ${dayText(code.lastCommit, Date.now())}` : null;
}

function TrackView({ track, now, solo }: { track: Track; now: number; solo: boolean }) {
  const lastCode = codeLine(track.code);
  return (
    <article className="pd-track" data-testid={`product-track-${track.id}`} aria-labelledby={`pd-t-${track.id}`}>
      <header className="pd-track-head">
        <div className="pd-track-title">
          <h2 id={`pd-t-${track.id}`}>{track.name}</h2>
          {track.tagline && <p>{track.tagline}</p>}
        </div>
        <p className="pd-track-meta">
          <span>최근 갱신 {track.updatedAt ? whenText(track.updatedAt) : <Nil />}</span>
          {lastCode && <span>{lastCode}</span>}
        </p>
      </header>
      <Runway stage={track.stage} />
      {!solo && <Modes modes={track.modes} gates={track.gates} />}
      <Metrics metrics={track.metrics} now={now} />
      <Readiness caps={track.capabilities} />
      <Milestones milestones={track.milestones} />
      <div className="pd-pair">
        <BuiltList built={track.built} />
        <Blockers blockers={track.blockers} />
      </div>
      <Alerts alerts={track.alerts} />
      <Jobs jobs={track.jobs} now={now} />
    </article>
  );
}

function Sources({ sources, at }: { sources: SourceRead[]; at: string }) {
  if (sources.length === 0) return null;
  const bad = sources.filter((s) => s.state !== 'ok');
  return (
    <footer className="pd-sources" data-testid="product-sources">
      <p>{whenText(at)}에 자료 {sources.length}곳을 다시 읽었습니다.{bad.length > 0 ? ` 읽지 못한 곳: ${bad.map((s) => s.label).join(', ')}.` : ' 모두 읽혔습니다.'}</p>
    </footer>
  );
}

const ICON: Record<ProductId, HubIconName> = { payback: 'coin', stock: 'chart' };

export function ProductPage({ id, api = liveProductApi }: { id: ProductId; api?: ProductApi }) {
  const [data, setData] = useState<ProductResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { setData(await api.get(id)); setError(null); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, [api, id]);
  useEffect(() => { void load(); const t = setInterval(() => { void load(); }, REFRESH_MS); return () => clearInterval(t); }, [load]);
  const title = id === 'payback' ? 'Payback' : 'Stock Terminal';
  const now = data ? Date.parse(data.generatedAt) || Date.now() : Date.now();
  const solo = (data?.tracks.length ?? 0) === 1;
  return (
    <div className="hub-page" data-testid={`hub-mode-${id}`} data-mode={id}>
      <header className="ph">
        <span className="mode-ico"><HubIcon name={ICON[id]} size={18} /></span>
        <h1>{title}</h1>
        <span className="ph-end"><span className="pill">읽기 전용</span><button type="button" className="pd-reload" onClick={() => { void load(); }}><ReloadIcon />다시 불러오기</button></span>
      </header>
      <div className="pd" data-testid="product-page">
        <div className="pd-hero">
          <p className="pd-voice" data-testid="product-headline">{data ? data.headline : error ?? '상태를 불러오는 중이에요.'}</p>
          {data && <Decisions decisions={data.decisions} tagged={!solo} />}
          {data && solo && data.tracks[0] && <Modes modes={data.tracks[0].modes} gates={data.tracks[0].gates} />}
          {data?.subline && <p className="pd-sub">{data.subline}</p>}
          {data && error && <p className="pd-error" role="status">{error} 마지막으로 받은 내용을 보여 주고 있어요.</p>}
        </div>
        {data?.tracks.map((t) => <TrackView key={t.id} track={t} now={now} solo={solo} />)}
        {data && <Sources sources={data.sources} at={data.generatedAt} />}
      </div>
    </div>
  );
}

export const PaybackPage = ({ api }: { api?: ProductApi }) => <ProductPage id="payback" api={api} />;
export const StockPage = ({ api }: { api?: ProductApi }) => <ProductPage id="stock" api={api} />;
