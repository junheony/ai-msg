/**
 * 연구 → 트레이딩, the first thing on the Trading room after the lead: three answers in one column, each in the form its
 * data has (DESIGN_TRADINGLAB.md).
 *
 *  - 가설 게이트: a five-step ladder per hypothesis and the base variant's mean-R 95% interval drawn against 0.
 *  - 페이퍼 북: one row per book, sorted by return, with the drawdown drawn as a bar. The equal starting cash is small print.
 *  - 좋은자리 후보: one card per live entry zone with a price ruler (stop, entry band, targets on one scale) and its expiry.
 *
 * Read-only like the rest of the room: no <button>, no form, nothing that asks for a run. The one disclosure is on the phone:
 * a 좋은자리 card shows symbol, side, badge, entry band and time left, and folds the ruler, prices, 무효 조건 and rationale. PASS is earned by the lab's
 * own rule only; nothing here says 검증됨. A field the source does not give is shown as 없음, never estimated.
 */
import type { EntryZone, EntryZones, LabGate, LabGateFamily, LabBacktest, TradingMerged, Ver2Book, Ver2LedgerStat } from '../../shared/hub-types';
import { Spark } from './HubSections';
import { saidError } from './plain';
import { relTime } from './time';
import { useIsPhone } from '../useIsPhone';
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

const Badge = ({ kind, children, title }: { kind: 'paper' | 'cand' | 'legacy' | 'proxy'; children: React.ReactNode; title?: string }) => <span className={`tl-badge ${kind}`} title={title}>{children}</span>;
/** The only status word a hypothesis-side item ever gets while PASS is 0 (and it stays the word after: paper is not proof). */
const CANDIDATE = '후보 · 섀도우';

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

function ZoneCard({ z, now }: { z: EntryZone; now: number }) {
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
      <dl className="tl-zone-px">
        {rows.map((r) => (
          <div key={r.k} className={r.c}>
            <dt>{r.k}</dt>
            <dd>{r.c === 'entry' ? `${price(r.lo)} – ${price(r.v)}` : price(r.v)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
  const until = <p className={`tl-zone-until${urgent ? ' urgent' : ''}`}>{left ?? '만료'} <span>· {kstShort(z.validUntil)} 까지</span></p>;
  const tail = (
    <>
      {z.invalid && <p className="tl-zone-inv">무효 조건 · {z.invalid}</p>}
      {z.rationale && <p className="tl-zone-why">{z.rationale}</p>}
      <p className="tl-zone-src">{z.sourceLabel}{z.at ? ` · ${relTime(z.at, now)}` : ''}</p>
    </>
  );
  const top = (
    <div className="tl-zone-top">
      <b className="tl-zone-sym">{z.symbol}</b>
      <span className={`tl-zone-side ${z.side}`}>{z.side === 'long' ? '롱' : '숏'}</span>
      <Badge kind="cand">{CANDIDATE}</Badge>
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

export function ZoneBoard({ zones, now }: { zones: EntryZones; now: number }) {
  const list = zones.zones;
  const soonest = zones.soonest ?? [...list].sort((a, b) => Date.parse(a.validUntil) - Date.parse(b.validUntil))[0]?.validUntil;
  const bySrc = [...list.reduce((m, z) => m.set(z.sourceLabel, (m.get(z.sourceLabel) ?? 0) + 1), new Map<string, number>())];
  const valid = Math.max(list.length, zones.valid ?? 0);
  const say = zones.via === 'none' ? '자리 피드를 읽지 못했습니다' : list.length === 0 ? '지금 유효한 자리 없음' : <>지금 유효 {valid}곳{soonest ? ` · 가장 빠른 만료 ${leftText(soonest, now) ?? '곧'}` : ''}</>;
  const hidden = [zones.expired ? `만료 ${zones.expired} 숨김` : '', zones.dupes ? `중복 ${zones.dupes} 합침` : '', VIA_WORD[zones.via]].filter(Boolean);
  // the open cards are the ones about to expire, not whichever the feed listed first
  const until = (z: EntryZone) => Date.parse(z.validUntil) || Infinity;
  const ordered = [...list].sort((a, b) => until(a) - until(b));
  const first = ordered.slice(0, OPEN_ZONES), rest = ordered.slice(OPEN_ZONES);
  const restBySrc = [...rest.reduce((m, z) => m.set(z.sourceLabel, [...(m.get(z.sourceLabel) ?? []), z]), new Map<string, EntryZone[]>())]
    .map(([k, zs]) => [k, zs] as const);
  return (
    <section id="hub-zones" className="sec open-static tl tl-zones" aria-label="좋은자리 후보" data-testid="tl-zones">
      <Head testid="tl-zones" title="좋은자리 후보" say={say}
        aside={list.length > 0 || hidden.length > 0 ? <>{valid > list.length ? `최근 ${list.length}곳 중 ` : ''}{bySrc.map(([k, n]) => `${k} ${n}`).join(' · ')}{hidden.length ? `${bySrc.length ? ' · ' : ''}${hidden.join(' · ')}` : ''} · 모두 {CANDIDATE} · 주문 없음</> : undefined} />
      {first.length > 0 && <ul className="tl-zone-grid">{first.map((z) => <ZoneCard key={z.id} z={z} now={now} />)}</ul>}
      {rest.length > 0 && (
        <div className="tl-rest" data-testid="tl-zones-rest">
          <p className="tl-rest-h">나머지 {rest.length}곳 · 진입 구간과 남은 시간만{valid > list.length ? ` · 최근 ${list.length}곳까지 표시` : ''}</p>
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
