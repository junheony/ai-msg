import { LAB_SUPPRESS_RE, type LabExtraValue, type LabSnapshot } from '../../../shared/lab-types';
import { stallLine } from '../../../shared/engine-stall';
import { liveLabApi, type LabApi } from './api';
import { useLabFeed, type LabFeed } from './useLabFeed';
import { saidError } from '../plain';
import './lab.css';

/** Nesting the generic tree will draw; the server already caps the depth (LAB_EXTRA_LIMITS), this is the second fence. */
const EXTRA_DEPTH = 8;
const signed = (n: number, unit = 'USDT') => `${n > 0 ? '+' : ''}${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${unit}`;
const numeric = (n: number, digits = 0) => n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const kst = (v: string | null) => v ? `${v.replace('T', ' ').replace(/\+09:00$/, '')} KST` : '— 미보고';
// 개발자 글자 (2026-11-15): a hash is not read by the owner — the cell says it is there, the value stays in its title
const shorten = (v: string) => (v ? '기록됨' : v);

/** Missing fields keep their individual source error; unrelated partial failures never infect good fields. */
function Field({ s, path, value, format }: { s: LabSnapshot; path: string; value: string | number | boolean | null; format?: (v: never) => string }) {
  const issue = s.issues[path] ?? Object.entries(s.issues).find(([prefix]) => path.startsWith(`${prefix}.`))?.[1];
  if (value === null) return <span className={issue ? 'lab-missing lab-warning' : 'lab-missing'} title={issue} aria-label={issue ? `오류: ${issue}` : '미보고'}>— {issue ? '⚠ 오류' : '미보고'}</span>;
  // a yes/no is already said by the cell (✓ 통과 · 예); its raw true/false is not a tooltip
  return <span title={issue ?? (format && typeof value !== 'boolean' ? String(value) : undefined)}>{format ? format(value as never) : String(value)}</span>;
}
function Evidence({ s, label, path, value, format }: { s: LabSnapshot; label: string; path: string; value: string | number | boolean | null; format?: (v: never) => string }) {
  return <div><dt>{label}</dt><dd><Field s={s} path={path} value={value} format={format} /></dd></div>;
}
function Progress({ s, label, path, value, target, unit }: { s: LabSnapshot; label: string; path: string; value: number | null; target: number; unit: string }) {
  return <div className="lab-progress"><div><span>{label}</span><b><Field s={s} path={path} value={value} format={(v: number) => numeric(v, unit === '일' ? 2 : 0)} /><small> / {target} {unit}</small></b></div>{value !== null && <progress aria-label={label} max={target} value={value} />}</div>;
}

/**
 * Fields the hub does not know yet (a new strategy's columns, a new ledger figure) as plain text, key by key. Values are
 * already scrubbed and bounded by the server; here they are text nodes only — never a link, never markup — and a key or
 * string carrying a kNN/scenario/probability word is skipped once more, in case an older server let one through.
 */
export function ExtraTree({ v, depth = 0 }: { v: LabExtraValue; depth?: number }) {
  if (depth > EXTRA_DEPTH) return <span className="lab-missing">…</span>;
  if (v === null) return <span className="lab-missing">— 미보고</span>;
  if (typeof v === 'string') return LAB_SUPPRESS_RE.test(v) ? null : <span>{v}</span>;
  if (typeof v !== 'object') return <span>{typeof v === 'boolean' ? (v ? '예' : '아니오') : numeric(v, Number.isInteger(v) ? 0 : 2)}</span>;
  if (Array.isArray(v)) return v.length === 0 ? <span className="lab-missing">없음</span> : <ul className="lab-extra-list">{v.map((x, i) => <li key={i} className={nested(x)}><ExtraTree v={x} depth={depth + 1} /></li>)}</ul>;
  const entries = Object.entries(v).filter(([k]) => !LAB_SUPPRESS_RE.test(k));
  if (entries.length === 0) return <span className="lab-missing">없음</span>;
  return <dl className="lab-extra">{entries.map(([k, x]) => <div key={k} className={nested(x)}><dt>{k}</dt><dd><ExtraTree v={x} depth={depth + 1} /></dd></div>)}</dl>;
}
/** A row whose value is itself an object or list stacks label-over-children across the full width instead of a right-aligned figure. */
const nested = (x: LabExtraValue) => typeof x === 'object' && x !== null && (Array.isArray(x) ? x.length > 0 : Object.keys(x).length > 0) ? 'lab-extra-nest' : undefined;
const hasExtra = (v: Record<string, LabExtraValue> | undefined): v is Record<string, LabExtraValue> => !!v && Object.keys(v).length > 0;

export interface LabPanelProps {
  api?: LabApi; now?: number;
  /** The page's shared read, when it already polls (the source strip does); otherwise the panel polls itself. */
  feed?: LabFeed;
  /** `part`: one part of the Trading room's 원장 · 연구 증빙 section (HubPage), headed by its source — no section, h2 or PAPER badge of its own (the section has them). */
  part?: boolean;
}

export function LabPanel({ api = liveLabApi, now = Date.now(), feed, part = false }: LabPanelProps) {
  const own = useLabFeed(api, feed === undefined);
  const { response, clientError, clientFailures } = feed ?? own;
  const s = response?.snapshot;
  const age = s?.generated_at ? Math.max(response?.ageSeconds ?? 0, Math.floor((now - Date.parse(s.generated_at)) / 1000)) : null;
  const offline = response?.failures !== undefined && response.failures >= 3 || clientFailures >= 3;
  const stale = response?.stale || clientError !== null || age !== null && age >= 90;
  const failed = s?.verify.ok === false;
  const field = (path: string, value: string | number | boolean | null, format?: (v: never) => string) => s ? <Field s={s} path={path} value={value} format={format} /> : null;
  // On the Trading room this is the evidence block at the foot of the page: the books, positions and closes it used to
  // repeat are the room's own 페이퍼 북 board now (one source, the paper engine). Static like the rest of the room.
  const clock = <div className="lab-clock">기준 시각 {s ? field('generated_at', s.generated_at, kst) : '—'}{age !== null && age >= 90 && <b className="lab-warning">이전 값 ({age}초 전)</b>}{response?.engineStale && <b className="lab-warning" data-testid="lab-engine-stale">{response.engineStale.paper !== null && ` ${stallLine('페이퍼 엔진', { ageS: response.engineStale.paper, why: 'poll' })}`}{response.engineStale.ledger !== null && ` ${stallLine('원장', { ageS: response.engineStale.ledger, why: 'poll' })}`}</b>}</div>;
  const body = (
    <div className={part ? 'lab-body-part' : 'b lab-body'}>
      {offline && <div className="lab-alert" role="status">오프라인 · 마지막 갱신 {s ? kst(s.generated_at) : '없음'}<span>요약 서비스 연결 상태 확인</span></div>}
      {!offline && (clientError || response?.error) && <div className="lab-alert" role="status">{saidError(clientError ?? response?.error)} · {s ? '이전 값 표시 중' : '요약 미보고'}<span>다음 60초 주기에 다시 확인합니다.</span></div>}
      {!response && !clientError && <p role="status">연구 증빙 불러오는 중…</p>}
      {s && <>
        {s.loading && <div className="lab-alert" role="status">엔진 준비 중(1~2분)</div>}
        {(s.errors.length > 0 || Object.keys(s.issues).length > 0) && <p className="lab-warning">일부 항목 오류 · 해당 값의 경고 확인</p>}
        {stale && !offline && !response?.error && !clientError && age === null && <p className="lab-warning">이전 값 표시 중</p>}
        <div className="lab-health">
          <span>페이퍼 엔진 <b>{field('engine.paper.ok', s.engine.paper.ok, (v: boolean) => v ? '정상' : '오류')}</b></span>
          <span>준비 상태 <b>{field('engine.paper.ready', s.engine.paper.ready, (v: boolean) => v ? '준비 완료' : '준비 중')}</b></span>
          <span>원장 서비스 <b>{field('engine.ledger.ok', s.engine.ledger.ok, (v: boolean) => v ? '정상' : '오류')}</b></span>
        </div>
        <div className="lab-evidence">
          <section aria-label="인증 진행"><h3>인증 진행</h3><p>{field('ledger.all_pass', s.ledger.all_pass, (v: boolean) => v ? '인증 목표 달성' : '진행 중')}{s.ledger.all_pass === null && ' · 판단 불가'}</p>
            <Progress s={s} label="인증 가능 청산" path="ledger.certifiable_closed_trades" value={s.ledger.certifiable_closed_trades} target={100} unit="건" />
            <Progress s={s} label="기록 기간" path="ledger.span_days" value={s.ledger.span_days} target={90} unit="일" />
            <dl><Evidence s={s} label="기대값 95% 하한" path="ledger.expectancy.ci95_lower" value={s.ledger.expectancy.ci95_lower} format={(v: number) => signed(v, 'R')} /></dl>{s.ledger.expectancy.ci95_lower === null && s.ledger.expectancy.reason && <p className="lab-sub">{s.ledger.expectancy.reason}</p>}
          </section>
          <section aria-label="원장 검증"><h3>원장 무결성 <span className={failed ? 'lab-negative' : ''}>{field('verify.ok', s.verify.ok, (v: boolean) => v ? '✓ 통과' : '✗ 실패')}</span></h3><dl>
            <Evidence s={s} label="레코드" path="verify.entries" value={s.verify.entries} />
            <Evidence s={s} label="기록 체인 끝" path="verify.head" value={s.verify.head} format={shorten} />
            <Evidence s={s} label="마지막 묶음 지문" path="verify.last_merkle_root" value={s.verify.last_merkle_root} format={shorten} />
            <Evidence s={s} label="Root 날짜 (KST)" path="verify.last_merkle_root_date" value={s.verify.last_merkle_root_date} />
            <Evidence s={s} label="타임스탬프" path="verify.last_ots_status" value={s.verify.last_ots_status} />
            <Evidence s={s} label="Gap 횟수" path="verify.gap_count" value={s.verify.gap_count} />
            <Evidence s={s} label="Gap 시간" path="verify.gap_seconds_total" value={s.verify.gap_seconds_total} format={(v: number) => `${numeric(v)}초`} />
          </dl><p className="lab-sub">Gap은 원장 폴링이 60초 넘게 멈춘 기록입니다.</p></section>
        </div>
        {/* Fields the summary feed exports beyond the known schema are kept, but folded: a closed 기술 세부 under the
            actionable content, never a raw JSON wall in the main view (they are diagnostics, not a signal). */}
        {!s.loading && hasExtra(s.extra) && (
          <details className="lab-detail lab-extra-sec lab-tech" data-testid="lab-extra">
            <summary><span className="lab-tech-title">기술 세부</span><span className="lab-tech-note">추가 보고 항목 · 요약 피드가 새로 내보낸 필드 · 그대로 표시 · 판단 근거 아님</span></summary>
            <ExtraTree v={s.extra} />
          </details>
        )}
      </>}
      <p className="lab-disclaimer">분석·연구용 모의 거래(페이퍼) 기록이며 투자 권유가 아닙니다. 실거래 OFF.</p>
    </div>
  );
  if (part) {
    return <div className={`lab tr-part${offline ? ' lab-offline' : ''}`} data-testid="lab-panel" data-source="lab-summary">
      {failed && <div className="lab-alert lab-failed" role="alert">원장 검증 실패: {s.verify.msg ?? '상세 미보고'}</div>}
      <h3 className="tr-part-h"><span>연구 증빙 · 검증</span><small className="tr-part-src">출처 · 연구소 요약 서비스</small>{clock}</h3>
      {body}
    </div>;
  }
  return <section id="hub-lab" className={`sec open-static lab${offline ? ' lab-offline' : ''}`} aria-label="연구 증빙 · 원장과 검증" data-testid="lab-panel">
    {failed && <div className="lab-alert lab-failed" role="alert">원장 검증 실패: {s.verify.msg ?? '상세 미보고'}</div>}
    <header className="sh lab-header"><div><h2>연구 증빙 · 원장과 검증</h2><span className="lab-sub">인증 진행 · 원장 무결성 · 새로 보고된 항목 · 읽기 전용</span></div><span className="lab-paper hs-badge" data-testid="lab-paper" title="실거래 꺼짐 · 읽기 전용 · 모의 거래 기록만">PAPER ONLY · LIVE OFF</span>{clock}</header>
    {body}
  </section>;
}
