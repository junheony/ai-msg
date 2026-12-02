/**
 * 연구 → 트레이딩, the first thing on the Trading room after the lead: three answers in one column, each in the form its
 * data has (DESIGN_TRADINGLAB.md).
 *
 *  - 가설 게이트: a five-step ladder per hypothesis and the base variant's mean-R 95% interval drawn against 0.
 *  - 페이퍼 북: one row per book, sorted by return, with the drawdown drawn as a bar. The equal starting cash is small print.
 *  - 좋은자리 후보: fail-closed. The panel recommends only zones backed by a validated evidence record (server-side,
 *    strategyEvidence.ts); with none it says 추천 없음 and why, by count. The raw feed stays behind one closed fold,
 *    '원시 탐지 · 미검증', one card per unexpired row with a price ruler and its expiry — never counted as a recommendation.
 *
 * Read-only like the rest of the room: no <button>, no form, nothing that asks for a run. The one disclosure is on the phone:
 * a 좋은자리 card shows symbol, side, badge, entry band and time left, and folds the ruler, prices, 무효 조건 and rationale. PASS is earned by the lab's
 * own rule only; nothing here says 검증됨. A field the source does not give is shown as 없음, never estimated.
 */
import type { EntryZone, EntryZones, LabGate, LabGateFamily, LabBacktest, TradingMerged, Ver2Book, Ver2LedgerStat, ZoneDenyReason, ZoneRecommendation } from '../../shared/hub-types';
import { Spark } from './HubSections';
import { saidError } from './plain';
import { relTime } from './time';
import { useIsPhone } from '../useIsPhone';
import { CardHead, Notes } from './TradingCard';
import './tradinglab.css';

export { saidError };

/* ───────── formatting ───────── */

const ok = (v: number | null | undefined): v is number => v !== null && v !== undefined && Number.isFinite(v);
const fix = (v: number, d: number): string => v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const signed = (v: number, d = 2): string => `${v > 0 ? '+' : v < 0 ? '−' : ''}${fix(Math.abs(v), d)}`;
const tone = (v: number | null | undefined): string => (!ok(v) || v === 0 ? '' : v > 0 ? 'pos' : 'neg');
const money = (v: number): string => `$${fix(v, Math.abs(v) >= 1000 ? 0 : 2)}`;
/** Price with the decimals its magnitude needs (77,257.6 vs 1.2819 vs 0.004213). */
export const price = (v: number | null | undefined): string => (!ok(v) ? '없음' : v >= 1000 ? fix(v, 1) : v >= 10 ? fix(v, 2) : v >= 0.1 ? fix(v, 4) : v.toPrecision(4));
const KST_SHORT = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** `11-06 21:00` (KST) for an ISO time. */
export const kstShort = (iso: string | null | undefined): string => {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return '없음';
  // from parts: a month/day-only format is locale-ordered (31/10), not the 10-31 written here
  const p = Object.fromEntries(KST_SHORT.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return `${p.month}-${p.day} ${p.hour}:${p.minute}`;
};
/** `2시간 10분 남음` / `35분 남음`; past or unreadable → null. */
export function leftText(iso: string, now: number): string | null {
  const t = Date.parse(iso);
  if (!Number.isFinite(t) || t <= now) return null;
  const m = Math.max(1, Math.floor((t - now) / 60_000));
  if (m < 60) return `${m}분 남음`;
  if (m < 1440) return `${Math.floor(m / 60)}시간${m % 60 ? ` ${m % 60}분` : ''} 남음`;
  return `${Math.floor(m / 1440)}일 ${Math.floor((m % 1440) / 60)}시간 남음`;
}

const SIDE_KO = { long: '롱', short: '숏', neutral: '양방향' } as const;

/** The book's kind, by its id only. `hyp_` = a hypothesis' own book; the three older families are legacy and never mapped to a gate. */
export type BookKind = 'hyp' | 'legacy' | 'other';
export const bookKind = (id: string): BookKind => (/^hyp_/i.test(id) ? 'hyp' : /^(kpb|fcv|zoo3)_/i.test(id) ? 'legacy' : 'other');

const Badge = ({ kind, children, title }: { kind: 'paper' | 'cand' | 'legacy' | 'proxy' | 'raw' | 'rec'; children: React.ReactNode; title?: string }) => <span className={`tl-badge ${kind}`} title={title}>{children}</span>;
/** The only status word a hypothesis-side item ever gets while PASS is 0 (and it stays the word after: paper is not proof). */
const CANDIDATE = '후보 · 섀도우';
/** Every feed row, whatever its own flags say. */
export const RAW_WORD = '원시 탐지 · 미검증';
/** A zone the evidence registry covers (strategyEvidence.ts): the research record's own decision and policy held. Never 검증 완료, never 투자. */
export const REC_WORD = '근거 기록 · 판정 기준 충족 (연구 기록)';
/** Heading over a raw card's prices: numbers a research feed emitted, not a recommendation. */
export const RAW_NUMS = '연구 탐지 수치 · 추천 아님';
export const NO_REC = '검증 근거를 충족한 전략 없음 · 추천 없음';

const Head = ({ title, say, aside, testid }: { title: string; say: React.ReactNode; aside?: React.ReactNode; testid: string }) => (
  <div className="tl-head" data-testid={`${testid}-head`}>
    <h3 className="tl-title">{title}</h3>
    <p className="tl-say">{say}</p>
    {aside && <p className="tl-aside">{aside}</p>}
  </div>
);

/* ───────── 가설 게이트 ───────── */

/** One interval against 0. The scale is shared by every row so widths compare; 0 sits where it falls on that scale. */
function Whisker({ b, span }: { b: LabBacktest; span: number }) {
  const base = b.base;
  if (!base || !base.ci) return <div className="tl-wh none">구간 없음</div>;
  const [lo, hi] = base.ci;
  const x = (v: number) => `${((Math.max(-span, Math.min(span, v)) + span) / (2 * span)) * 100}%`;
  const clears = lo > 0;
  return (
    <div className={`tl-wh${clears ? ' clears' : ''}${b.proxy ? ' proxy' : ''}`} role="img" aria-label={`평균 R 95% 구간 ${signed(lo)} ~ ${signed(hi)}${clears ? ', 0 위' : ', 0 걸침'}`}>
      <div className="tl-wh-track">
        <i className="tl-wh-zero" style={{ left: '50%' }} />
        <i className="tl-wh-bar" style={{ left: x(lo), width: `calc(${x(hi)} - ${x(lo)})` }} />
        {ok(base.meanR) && <i className="tl-wh-mean" style={{ left: x(base.meanR) }} />}
      </div>
      <p className="tl-wh-n">
        <span>n {ok(base.n) ? base.n.toLocaleString('en-US') : '없음'}{ok(base.n) && base.n < 30 && <em> · 30 미만</em>}</span>
        <span>평균 R {ok(base.meanR) ? signed(base.meanR) : '없음'}</span>
        <span>95% [{signed(lo)}, {signed(hi)}]</span>
      </p>
    </div>
  );
}

const STEP_WORD = { done: '완료', active: '진행 중', todo: '전', blocked: '막힘' } as const;

function Ladder({ f }: { f: LabGateFamily }) {
  // the step the family is at: the first one not done (an active shadow counts as where it is)
  const at = f.steps.find((s) => s.state !== 'done') ?? f.steps[f.steps.length - 1]!;
  return (
    <div className="tl-ladder">
      <ol aria-label={`${f.short} 진행 단계`}>
        {f.steps.map((s) => (
          <li key={s.id} className={s.state} aria-current={s === at ? 'step' : undefined}>
            <i aria-hidden="true" />
            <span className="nm">{s.label}</span>
            <span className="ht">{s.hint}</span>
            <span className="sr">{STEP_WORD[s.state]}</span>
          </li>
        ))}
      </ol>
      {/* a blocked step is said as "멈춘 곳", so 「지금 통과」 never reads as a pass */}
      <p className="tl-at">{at.state === 'blocked' ? '멈춘 곳' : '지금'} <b>{at.label}</b> · {at.hint}{at.state === 'blocked' && at.id === 'pass' ? ' 기준 미달' : ''}</p>
    </div>
  );
}

function GateRow({ f, span }: { f: LabGateFamily; span: number }) {
  return (
    <li className={`tl-fam ${f.prereg}`} data-testid={`tl-fam-${f.short}`}>
      <div className="tl-fam-id">
        <b className="tl-fam-short">{f.short}</b>
        <span className="tl-fam-title">{f.title}</span>
        <span className="tl-fam-side">{SIDE_KO[f.side]}</span>
        {f.prereg === 'stub' && <Badge kind="cand" title="사전등록이 초안 단계라 판정하지 않음">사전등록 초안</Badge>}
      </div>
      <Ladder f={f} />
      <div className="tl-fam-bt">
        {f.backtest
          ? <><p className="tl-fam-k">기본 변형 · 통과 {f.backtest.pass}/{f.backtest.variants}</p><Whisker b={f.backtest} span={span} /></>
          : <p className="tl-fam-k">백테스트 결과 없음</p>}
        {f.proxy && (
          <div className="tl-proxy" data-testid={`tl-proxy-${f.short}`}>
            <p className="tl-fam-k"><Badge kind="proxy">프록시 · 판정 제외</Badge> 유동성 대리 지표 · 변형 {f.proxy.variants}개</p>
            <Whisker b={f.proxy} span={span} />
          </div>
        )}
      </div>
    </li>
  );
}

export function GateBoard({ gate, now }: { gate: LabGate; now: number }) {
  const rows = gate.families;
  const cis = rows.flatMap((f) => [f.backtest, f.proxy]).flatMap((b) => b?.base?.ci ?? []);
  const span = Math.max(0.5, ...cis.map(Math.abs));
  const atBook = rows.filter((f) => f.book).length;
  const say = !gate.ok
    ? '가설 폴더를 읽지 못했습니다'
    : gate.pass === 0
      ? <>통과한 가설 없음 · 변형 {gate.variants}개 모두 기준 미달</>
      : <>통과 {gate.pass} · 변형 {gate.variants}개 중</>;
  return (
    <section id="hub-gate" className="sec open-static tl tl-gate" aria-label="가설 게이트" data-testid="tl-gate">
      <Head testid="tl-gate" title="가설 게이트" say={say}
        aside={<>통과 기준: 전체 구간 표본 30건 이상, 평균 R 95% 하한 0 초과 · 페이퍼 북 {atBook}/{rows.length} · {gate.at ? `마지막 결과 ${relTime(gate.at, now)}` : '결과 시각 없음'}</>} />
      {rows.length > 0 && <ul className="tl-fams">{rows.map((f) => <GateRow key={f.id} f={f} span={span} />)}</ul>}
    </section>
  );
}

/* ───────── 페이퍼 북 ───────── */

const ret = (b: Ver2Book): number | null => (b.cashStart && ok(b.equity) ? ((b.equity - b.cashStart) / b.cashStart) * 100 : null);

function BookRow({ b, worstDd, stat, gateOf }: { b: Ver2Book; worstDd: number; stat: Ver2LedgerStat | undefined; gateOf: LabGateFamily | undefined }) {
  const r = ret(b);
  const kind = bookKind(b.id);
  const win = b.nTrades && ok(b.wins) ? (b.wins / b.nTrades) * 100 : null;
  const at = gateOf?.steps.find((s) => s.state !== 'done');
  return (
    <li className={`tl-book ${kind}`} data-testid={`tl-book-${b.id}`}>
      <div className="tl-book-id">
        <b className="tl-book-name">{b.label}</b>
        <span className="tl-book-meta">{[b.tf, b.symbols.length > 3 ? `${b.symbols.slice(0, 3).join(' ')} 외 ${b.symbols.length - 3}` : b.symbols.join(' ')].filter(Boolean).join(' · ')}</span>
        <span className="tl-badges">
          <Badge kind="paper">PAPER</Badge>
          {kind === 'legacy' && <Badge kind="legacy" title="가설 게이트와 연결되지 않은 이전 전략">레거시</Badge>}
          {kind === 'hyp' && <Badge kind="cand" title={gateOf ? `${gateOf.short} 게이트 · 지금 ${at?.label ?? '페이퍼 북'}` : '연결된 가설 없음'}>{CANDIDATE}</Badge>}
          {kind === 'hyp' && gateOf && <span className="tl-book-gate">{gateOf.short} · {at ? `${at.label} ${STEP_WORD[at.state]}` : '페이퍼 북'}</span>}
          {b.openN > 0 && <span className="tl-book-open">열린 {b.openN}</span>}
        </span>
      </div>
      <div className="tl-book-ret">
        <b className={tone(r)}>{r === null ? '없음' : `${signed(r)}%`}</b>
        <span>{ok(b.equity) ? money(b.equity) : '자산 없음'}</span>
      </div>
      <div className="tl-book-spark"><Spark values={b.spark} unit="$" label="자산" /></div>
      <div className="tl-book-dd" aria-label={`최대 낙폭 ${ok(b.maxDdPct) ? `${fix(b.maxDdPct, 2)}%` : '없음'}`}>
        <span className="k">최대 낙폭</span>
        <span className="tl-dd-track"><i style={{ width: ok(b.maxDdPct) && worstDd > 0 ? `${Math.max(2, (b.maxDdPct / worstDd) * 100)}%` : '0' }} /></span>
        <b>{ok(b.maxDdPct) ? `${fix(b.maxDdPct, 2)}%` : '없음'}</b>
      </div>
      <dl className="tl-book-figs">
        <div><dt>체결</dt><dd>{ok(b.nTrades) ? b.nTrades : '없음'}</dd></div>
        <div><dt>승률</dt><dd>{win === null ? '없음' : `${fix(win, 0)}%`}</dd></div>
        <div><dt>평균 R</dt><dd className={tone(b.avgR)}>{ok(b.avgR) ? signed(b.avgR) : '없음'}</dd></div>
        <div><dt>원장 인증</dt><dd>{stat?.progress ?? '없음'}</dd></div>
      </dl>
    </li>
  );
}

export function BookBoard({ t }: { t: TradingMerged }) {
  const p = t.ver2.paper;
  const families = t.lab?.gate.families ?? [];
  const books = [...p.books].sort((a, b) => (ret(b) ?? -Infinity) - (ret(a) ?? -Infinity));
  const worstDd = Math.max(0, ...books.map((b) => b.maxDdPct ?? 0));
  const stats = new Map(t.ver2.ledger.stats.map((s) => [s.book, s]));
  const hyp = books.filter((b) => bookKind(b.id) === 'hyp').length;
  const legacy = books.filter((b) => bookKind(b.id) === 'legacy').length;
  const starts = [...new Set(books.map((b) => b.cashStart).filter(ok))];
  const up = books.filter((b) => (ret(b) ?? 0) > 0).length, down = books.filter((b) => (ret(b) ?? 0) < 0).length;
  const say = !p.ok ? `페이퍼 엔진 ${saidError(p.error)}` : p.live ? '엔진이 실거래 모드로 응답 · 아래 페이퍼 엔진에서 확인' : books.length === 0 ? '돌고 있는 페이퍼 북 없음' : <>가설 북 {hyp} · 레거시 {legacy}{books.length - hyp - legacy > 0 ? ` · 기타 ${books.length - hyp - legacy}` : ''} · 수익 {up} · 손실 {down}</>;
  return (
    <section id="hub-books" className="sec open-static tl tl-books" aria-label="페이퍼 북" data-testid="tl-books">
      <Head testid="tl-books" title="페이퍼 북" say={say}
        aside={p.ok && books.length > 0 ? <>수익률 순 · {starts.length === 1 ? `시작 자금 모두 ${money(starts[0]!)}` : '시작 자금 북마다 다름'} · 낙폭 막대는 가장 큰 낙폭 {fix(worstDd, 2)}% 기준 · 모의 거래만</> : undefined} />
      {p.ok && books.length > 0 && (
        <ol className="tl-book-list">
          {books.map((b) => <BookRow key={b.id} b={b} worstDd={worstDd} stat={stats.get(b.id)} gateOf={families.find((f) => f.book === b.id)} />)}
        </ol>
      )}
      {p.ok && hyp === 0 && families.length > 0 && <p className="tl-foot">가설 전용 페이퍼 북이 아직 없습니다 · 레거시 북은 가설에 연결하지 않습니다</p>}
    </section>
  );
}

/* ───────── 좋은자리 후보 ───────── */

const OPEN_ZONES = 9;
const URGENT_MS = 3_600_000;

/** Stop, entry band and targets on one vertical scale: the higher price is higher on the ruler, whichever side. */
function Ruler({ z }: { z: EntryZone }) {
  const marks = [z.stop, z.entryLo, z.entryHi, z.tp1, z.tp2].filter(ok);
  const lo = Math.min(...marks), hi = Math.max(...marks);
  const pad = (hi - lo) * 0.08 || hi * 0.01 || 1;
  const y = (v: number) => `${((hi + pad - v) / (hi - lo + 2 * pad)) * 100}%`;
  return (
    <div className={`tl-ruler ${z.side}`} aria-hidden="true">
      <i className="tl-r-spine" />
      <i className="tl-r-band" style={{ top: y(z.entryHi), height: `calc(${y(z.entryLo)} - ${y(z.entryHi)})` }} />
      {ok(z.stop) && <i className="tl-r-tick stop" style={{ top: y(z.stop) }} />}
      {ok(z.tp1) && <i className="tl-r-tick tp" style={{ top: y(z.tp1) }} />}
      {ok(z.tp2) && <i className="tl-r-tick tp tp2" style={{ top: y(z.tp2) }} />}
    </div>
  );
}

function ZoneCard({ z, now, rec }: { z: EntryZone; now: number; rec?: ZoneRecommendation['evidence'] }) {
  const phone = useIsPhone();
  const left = leftText(z.validUntil, now);
  const urgent = Date.parse(z.validUntil) - now < URGENT_MS;
  // listed top to bottom in the ruler's order: highest price first
  const rows = [
    { k: '손절', v: z.stop, c: 'stop' },
    { k: '진입', v: z.entryHi, lo: z.entryLo, c: 'entry' },
    { k: '목표 1', v: z.tp1, c: 'tp' },
    { k: '목표 2', v: z.tp2, c: 'tp' },
  ].sort((a, b) => (b.v ?? -Infinity) - (a.v ?? -Infinity));
  const body = (
    <div className="tl-zone-body">
      <Ruler z={z} />
      <div className="tl-zone-nums">
        {!rec && <p className="tl-zone-nums-h" data-testid={`tl-zone-nums-${z.id}`}>{RAW_NUMS}</p>}
      <dl className="tl-zone-px">
        {rows.map((r) => (
          <div key={r.k} className={r.c}>
            <dt>{r.k}</dt>
            <dd>{r.c === 'entry' ? `${price(r.lo)} – ${price(r.v)}` : price(r.v)}</dd>
          </div>
        ))}
      </dl>
      </div>
    </div>
  );
  const until = <p className={`tl-zone-until${urgent ? ' urgent' : ''}`}>{left ?? '만료'} <span>· {kstShort(z.validUntil)} 까지</span></p>;
  const tail = (
    <>
      {z.invalid && <p className="tl-zone-inv">무효 조건 · {z.invalid}</p>}
      {z.rationale && <p className="tl-zone-why">{z.rationale}</p>}
      <p className="tl-zone-src">{z.sourceLabel}{z.at ? ` · ${relTime(z.at, now)}` : ''}</p>
      {rec && <p className="tl-zone-ev" data-testid={`tl-zone-ev-${z.id}`}>근거 · {rec.strategyId} {rec.version} · 표본 {rec.sampleSize} · 독립 OOS {kstShort(rec.evalWindow.from)} – {kstShort(rec.evalWindow.to)} · 결과 {kstShort(rec.resultAt)} · 만료 전 {leftText(rec.validUntil, now) ?? '만료'} · 판정 {rec.policy.id} {rec.policy.version} · 기준 {rec.policy.criteria.length}개 충족 · 판정자 {rec.decision.decidedBy} · {rec.source}</p>}
    </>
  );
  const top = (
    <div className="tl-zone-top">
      <b className="tl-zone-sym">{z.symbol}</b>
      <span className={`tl-zone-side ${z.side}`}>{z.side === 'long' ? '롱' : '숏'}</span>
      {rec ? <Badge kind="rec">{REC_WORD}</Badge> : <Badge kind="raw">{RAW_WORD}</Badge>}
    </div>
  );
  // phone: what to act on stays in view, the rest folds (closed by default)
  if (phone) {
    return (
      <li className={`tl-zone ${z.side} compact`} data-testid={`tl-zone-${z.id}`}>
        {top}
        <p className="tl-zone-brief"><span className="k">진입</span> <b>{price(z.entryLo)} – {price(z.entryHi)}</b></p>
        {until}
        <details className="tl-zone-more" data-testid={`tl-zone-more-${z.id}`}>
          <summary>손절·목표 · 무효 조건 · 근거</summary>
          {body}
          {tail}
        </details>
      </li>
    );
  }
  return (
    <li className={`tl-zone ${z.side}`} data-testid={`tl-zone-${z.id}`}>
      {top}
      {body}
      {until}
      {tail}
    </li>
  );
}

const VIA_WORD: Record<EntryZones['via'], string> = { state: '', mirror: '보조 사본에서 읽음', none: '' };

/** Reason codes in the page's words. The registry-level three say 근거 파일; the rest say what the record or the row lacked. */
export const DENY_KO: Record<ZoneDenyReason, string> = {
  'evidence-unavailable': '근거 파일 없음', 'evidence-read-error': '근거 파일 읽기 실패', 'evidence-unparseable': '근거 파일 형식 오류',
  'no-evidence-ref': '근거 참조 없음', 'evidence-not-found': '참조한 근거 없음', 'evidence-conflict': '근거 불일치', 'zone-ref-incomplete': '참조 불완전',
  'missing-strategy-id': '전략 ID 없음', 'missing-version': '버전 없음', 'missing-config-hash': '설정 해시 없음', 'missing-universe': '유니버스 없음', 'missing-cost-model': '비용 모델 없음',
  'missing-eval-window': 'OOS 평가 구간 없음', 'eval-not-independent': 'OOS 독립성 미확인', 'missing-sample-size': '표본 수 없음', 'missing-result-date': '결과 일자 없음',
  'expired': '근거 만료', 'accounting-invalid': '회계 검증 미통과', 'missing-provenance': '출처 경로 없음',
  'missing-train-window': '학습 구간 없음', 'eval-overlaps-train': '평가 구간이 학습 구간과 겹침', 'decision-not-accepted': '연구 판정 미승인',
  'policy-or-results-missing': '판정 기준/검증 결과 미제공', 'policy-failed': '판정 기준 미충족',
};
export const EVIDENCE_KO = { absent: '근거 파일 없음 (미제공)', error: '근거 파일 읽기 실패', ok: '' } as const;

/** `근거 참조 없음 12 · 근거 만료 1`, biggest first. */
export function denySummary(denied: EntryZones['denied']): string {
  return (Object.entries(denied) as [ZoneDenyReason, number][]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${DENY_KO[k] ?? k} ${n}`).join(' · ');
}

/**
 * 추천 0 일 때 무엇이 비어 있는지 — a short map, not a wall: the evidence registry's state, the denial reasons with their
 * counts (biggest first, the long tail folded into one count), the raw feed's size. Nothing here is a level or an order.
 */
export function missingMap(zones: EntryZones): { k: string; v: string }[] {
  const ev = zones.evidence;
  const denied = (Object.entries(zones.denied ?? {}) as [ZoneDenyReason, number][]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  const top = denied.slice(0, 4).map(([k, n]) => `${DENY_KO[k] ?? k} ${n}`), tail = denied.slice(4).reduce((a, [, n]) => a + n, 0);
  const raw = Math.max(zones.raw?.length ?? 0, zones.valid ?? 0);
  return [
    { k: '검증 근거', v: !ev || ev.status === 'absent' ? '근거 파일 없음 (미제공) · 전략별 OOS 평가·표본·비용 모델이 있어야 추천 가능' : ev.status === 'error' ? '근거 파일 읽기 실패 · 고칠 때까지 추천 없음' : ev.records === 0 ? '근거 기록 0건 · 승인된 판정이 없음' : `근거 기록 ${ev.records}건 · 원시 자리가 참조하지 않음` },
    { k: '미추천 사유', v: denied.length ? `${top.join(' · ')}${tail ? ` · 외 ${tail}` : ''}` : '없음 (원시 자리 없음)' },
    { k: '원시 탐지', v: zones.via === 'none' ? '자리 피드 응답 없음' : raw ? `${raw}곳 · 모두 미검증 · 추천 수에 포함 안 됨` : '만료 전 자리 없음' },
    { k: '주문', v: '없음 · 이 화면은 기록만 읽음' },
  ];
}

/** `card`: 트레이딩 요약 화면의 카드 문법(머리 · 핵심 숫자 · 보조 칩 · 맨 아래 접힘). 연구소 탭은 원래 모양 그대로. */
export function ZoneBoard({ zones, now, card }: { zones: EntryZones; now: number; card?: boolean }) {
  const rec = zones.recommended ?? [];
  const raw = zones.raw ?? [];
  const valid = Math.max(raw.length, zones.valid ?? 0);
  const soonest = zones.soonest ?? [...raw].sort((a, b) => Date.parse(a.validUntil) - Date.parse(b.validUntil))[0]?.validUntil;
  const bySrc = [...raw.reduce((m, z) => m.set(z.sourceLabel, (m.get(z.sourceLabel) ?? 0) + 1), new Map<string, number>())];
  const evWord = zones.evidence ? EVIDENCE_KO[zones.evidence.status] : EVIDENCE_KO.absent;
  const denies = denySummary(zones.denied ?? {});
  // the recommendation count is the recommended list and nothing else: raw rows never add to it
  const say = rec.length === 0 ? NO_REC : <>추천 {rec.length}곳 · 근거 기록 {zones.evidence?.records ?? 0}건</>;
  const aside = [evWord && zones.evidence?.status !== 'ok' ? evWord : zones.evidence?.status === 'ok' ? `근거 기록 ${zones.evidence.records}건` : '', denies ? `미추천 사유 · ${denies}` : '', '주문 없음'].filter(Boolean).join(' · ');
  const hidden = [zones.expired ? `만료 ${zones.expired} 숨김` : '', zones.dupes ? `중복 ${zones.dupes} 합침` : '', VIA_WORD[zones.via]].filter(Boolean);
  // the open cards are the ones about to expire, not whichever the feed listed first
  const until = (z: EntryZone) => Date.parse(z.validUntil) || Infinity;
  const ordered = [...raw].sort((a, b) => until(a) - until(b));
  const first = ordered.slice(0, OPEN_ZONES), rest = ordered.slice(OPEN_ZONES);
  const restBySrc = [...rest.reduce((m, z) => m.set(z.sourceLabel, [...(m.get(z.sourceLabel) ?? []), z]), new Map<string, EntryZone[]>())]
    .map(([k, zs]) => [k, zs] as const);
  const rawSay = zones.via === 'none' ? '자리 피드를 읽지 못했습니다' : raw.length === 0 ? '만료 전 자리 없음' : <>만료 전 {valid}곳{soonest ? ` · 가장 빠른 만료 ${leftText(soonest, now) ?? '곧'}` : ''}</>;
  return (
    <section id="hub-zones" className={`sec open-static tl tl-zones${card ? ' tc' : ''}`} aria-label="좋은자리 후보" data-testid="tl-zones">
      {card
        ? <>
          {/* 무슨 카드 · 상태 한 마디(근거) → 추천 수 하나 → 원시 탐지 접힘 줄(만료 전 N곳 · 가장 빠른 만료). 부족한 것 목록은 맨 아래 접힘 */}
          <CardHead title="좋은자리 후보" as="h3" state={evWord || (zones.evidence?.status === 'ok' ? `근거 기록 ${zones.evidence.records}건` : undefined)} tone={zones.evidence?.status === 'ok' ? 'ok' : 'warn'} />
          <div className="tc-fig" data-testid="tl-zones-head">
            <span className="tc-fig-v">추천 {rec.length}곳</span><span className="tc-fig-k">{rec.length === 0 ? NO_REC : <>근거 기록 {zones.evidence?.records ?? 0}건</>}</span>
          </div>
        </>
        : <Head testid="tl-zones" title="좋은자리 후보" say={say} aside={aside} />}
      {rec.length > 0 && <ul className="tl-zone-grid" data-testid="tl-zones-rec">{rec.map((r) => <ZoneCard key={r.zone.id} z={r.zone} now={now} rec={r.evidence} />)}</ul>}
      {rec.length === 0 && !card && (
        <dl className="tl-missing" data-testid="tl-missing" aria-label="추천 0 · 부족한 것">
          {missingMap(zones).map((r) => <div key={r.k}><dt>{r.k}</dt><dd>{r.v}</dd></div>)}
        </dl>
      )}
      {/* the raw feed: one closed fold, opt-in, no control beyond the disclosure itself */}
      <details className="tl-raw" data-testid="tl-zones-raw">
        <summary className="tl-raw-sum"><span className="tl-raw-title">{RAW_WORD} ({valid})</span><span className="tl-raw-say">{rawSay}</span></summary>
        <p className="tl-raw-note" data-testid="tl-zones-raw-note">
          {valid > raw.length ? `최근 ${raw.length}곳 중 ` : ''}{bySrc.map(([k, n]) => `${k} ${n}`).join(' · ')}{hidden.length ? `${bySrc.length ? ' · ' : ''}${hidden.join(' · ')}` : ''}{bySrc.length || hidden.length ? ' · ' : ''}모두 {RAW_WORD} · 추천 수에 포함 안 됨 · 주문 없음
        </p>
        {first.length > 0 && <ul className="tl-zone-grid">{first.map((z) => <ZoneCard key={z.id} z={z} now={now} />)}</ul>}
        {rest.length > 0 && (
          <div className="tl-rest" data-testid="tl-zones-rest">
            <p className="tl-rest-h">나머지 {rest.length}곳 · 진입 구간과 남은 시간만{valid > raw.length ? ` · 최근 ${raw.length}곳까지 표시` : ''}</p>
            {/* grouped by source, soonest expiry first: the source is said once per group instead of on every row */}
            <div className="tl-rest-groups">
              {restBySrc.map(([src, zs]) => (
                <div key={src} className="tl-rest-group">
                  <p className="tl-rest-g">{src} · {zs.length}곳</p>
                  <ul>
                    {zs.map((z) => (
                      <li key={z.id} data-testid={`tl-zone-${z.id}`}>
                        <b>{z.symbol}</b>
                        <span className={`tl-rest-side ${z.side}`}>{z.side === 'long' ? '롱' : '숏'}</span>
                        <span className="tl-rest-px">{price(z.entryLo)} – {price(z.entryHi)}</span>
                        <span className={`tl-rest-until${Date.parse(z.validUntil) - now < URGENT_MS ? ' urgent' : ''}`}>{leftText(z.validUntil, now) ?? '만료'}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        )}
      </details>
      {card && (
        <Notes testid="tl-zones-notes" label={rec.length === 0 ? '추천 0 · 부족한 것' : '기준과 주의'}>
          {rec.length === 0
            ? <dl className="tl-missing" data-testid="tl-missing" aria-label="추천 0 · 부족한 것">
              {missingMap(zones).map((r) => <div key={r.k}><dt>{r.k}</dt><dd>{r.v}</dd></div>)}
            </dl>
            : <p data-testid="tl-zones-aside">{aside}</p>}
        </Notes>
      )}
    </section>
  );
}

/* ───────── the three, in order ───────── */

export function TradingLab({ t, now }: { t: TradingMerged; now: number }) {
  return (
    <div className="tl-desk" data-testid="trading-lab">
      {t.lab && <GateBoard gate={t.lab.gate} now={now} />}
      <BookBoard t={t} />
      {t.lab && <ZoneBoard zones={t.lab.zones} now={now} />}
    </div>
  );
}
