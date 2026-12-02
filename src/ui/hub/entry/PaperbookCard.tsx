/**
 * 모의장부 성과 — the new paper book that trades only the corrected 타점 cards (hub/paperbook.ts). PAPER ONLY: the server has
 * no order path, this card has no control. The live record (cards made after the book started) and the replay of older
 * cards are shown apart and never added together. The headline counts come from the same lists the folds render
 * (`bookCounts`, pinned by a test).
 */
import { HIT_LEVELS, type BookHalt, type BookTrade, type BookView, type CompareRow, type HaltReason, type HitLevel, type HitSegment, type HitTimeRow, type OpenCount, type PaperbookResponse, type Scorecard, type ScoreRow, type ScoreRowKey } from '../../../shared/paperbook';
import { useState } from 'react';
import { saidError } from '../plain';
import { precisionOf } from '../replay/ReplayChart';

const SHOWN = 8;
const DIR_KO = { LONG: '롱', SHORT: '숏' } as const;
export const HALT_KO: Record<HaltReason, string> = { day_loss: '하루 손실 −3%', loss_streak: '3연속 손실', manual: '신규 진입 중단', max_open: '동시 보유 한도' };
const OUT_KO: Record<BookTrade['outcome'], string> = { waiting: '대기', no_fill: '미체결', invalidated: '무효', dropped: '탈락', open: '보유 중', stop: '손절', target: '목표 도달', timeout: '기간 만료 청산' };

const kst = (ms: number): string => { const t = new Date(ms + 9 * 3_600_000).toISOString(); return `${t.slice(5, 7)}/${t.slice(8, 10)} ${t.slice(11, 16)}`; };
const rr = (v: number | null): string => (v === null ? '—' : `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2)}R`);
const usd = (v: number): string => `${v >= 0 ? '+' : '−'}$${Math.abs(v).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
const pc = (v: number | null, d = 0): string => (v === null ? '—' : `${(v * 100).toFixed(d)}%`);
const spc = (v: number): string => `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(2)}%`;
const px = (v: number): string => v.toLocaleString('en-US', { minimumFractionDigits: precisionOf(v), maximumFractionDigits: precisionOf(v) });

/** What the headline and the folds show, from the same trade list. */
export function bookCounts(v: BookView) {
  const open = v.trades.filter((t) => t.status === 'open'), closed = v.trades.filter((t) => t.status === 'closed'), skipped = v.trades.filter((t) => t.status === 'skipped');
  return { total: v.trades.length, open: open.length, closed: closed.length, skipped: skipped.length, wins: closed.filter((t) => (t.realizedR ?? 0) > 0).length, halts: v.halts.length };
}

/** A trade list's title that adds up: 「되돌려 본 거래 339건 · 종결 114 · 보유 5 · 건너뜀 220」 (total = 종결 + 보유 + 건너뜀, tested). */
export function tradesTitle(title: string, v: BookView): string {
  const c = bookCounts(v);
  return `${title} ${c.total}건 · 종결 ${c.closed}${c.open ? ` · 보유 ${c.open}` : ''}${c.skipped ? ` · 건너뜀 ${c.skipped}` : ''}`;
}

/** One plain sentence for the live book. */
export function bookVerdict(v: BookView): string {
  const c = bookCounts(v);
  const halted = v.today.halted ? `오늘은 거래 정지 (${HALT_KO[v.today.halted]}) · ` : '';
  if (c.closed === 0) return `${halted}${c.open > 0 ? `모의 거래 ${c.open}건 진행 중 · 아직 끝난 거래 없음` : '새 모의장부 · 아직 체결된 카드 없음'}`;
  return `${halted}끝난 모의 거래 ${c.closed}건 · 누적 ${spc(v.score.pnlPct)}${c.open > 0 ? ` · 진행 ${c.open}건` : ''}`;
}

function Score({ v, testid }: { v: BookView; testid: string }) {
  const s = v.score, c = bookCounts(v);
  return (
    <div className="ep-count pb-score" data-testid={testid}>
      <span>종결 <b>{c.closed}</b></span>
      <span>승률 <b>{pc(s.winRate)}</b>{c.closed > 0 && <small> ({c.wins}승 {c.closed - c.wins}패)</small>}</span>
      <span>평균 <b className={s.avgR !== null && s.avgR < 0 ? 'neg' : ''}>{rr(s.avgR)}</b></span>
      <span>누적 <b className={s.pnlUsd < 0 ? 'neg' : ''}>{usd(s.pnlUsd)}</b> <small>({spc(s.pnlPct)})</small></span>
      <span>최대 낙폭 <b className={s.maxDdUsd > 0 ? 'neg' : ''}>{s.maxDdUsd > 0 ? `−${(s.maxDdPct * 100).toFixed(2)}%` : '0%'}</b></span>
      <span>정지 <b>{c.halts}</b><small>회</small></span>
    </div>
  );
}

function Trade({ t }: { t: BookTrade }) {
  return (
    <li className={`pb-trade s-${t.status}`}>
      <b className="en-sym">{t.sym}</b>
      <span className={`en-dir ${t.dir.toLowerCase()}`}>{DIR_KO[t.dir]}</span>
      <span>진입 {kst(t.fillAt)} · <b>{px(t.fillPx)}</b></span>
      <span className="tr-dim">순 {rr(t.netR)} 계획</span>
      {t.status === 'skipped'
        ? <span className="tr-dim">{t.skipReason === 'manual' ? '건너뜀 · 신규 진입 중단' : t.skipReason === 'max_open' ? '건너뜀 · 동시 보유 한도' : `건너뜀 · 그날 정지 (${t.skipReason ? HALT_KO[t.skipReason] : '정지'})`}</span>
        : t.status === 'open'
          ? <span>보유 중</span>
          : <span className={(t.realizedR ?? 0) >= 0 ? 'pos' : 'neg'}>{OUT_KO[t.outcome]} {rr(t.realizedR)} · {usd(t.pnlUsd ?? 0)}</span>}
    </li>
  );
}

function Trades({ v, title, testid }: { v: BookView; title: string; testid: string }) {
  if (!v.trades.length) return null;
  return (
    <details className="sr-fold en-fold" data-testid={testid}>
      <summary><span className="sr-fold-title" data-testid={`${testid}-title`}>{tradesTitle(title, v)}</span></summary>
      <ol className="pb-trades">{v.trades.slice(0, SHOWN).map((t) => <Trade key={t.id} t={t} />)}</ol>
      {v.trades.length > SHOWN && (
        <details className="sr-fold en-fold"><summary><span className="sr-fold-title">더 보기 {v.trades.length - SHOWN}</span></summary>
          <ol className="pb-trades">{v.trades.slice(SHOWN).map((t) => <Trade key={t.id} t={t} />)}</ol>
        </details>
      )}
    </details>
  );
}

const haltLine = (h: BookHalt) => <li key={`${h.day}${h.reason}`}>{kst(h.at)} · {HALT_KO[h.reason]} → 그날 남은 카드는 건너뜀</li>;

/** How far the re-check got over this book's cards (the replay fills in over several minutes after a restart). */
const progress = (v: BookView): string => {
  const k = v.cards;
  if (k.total === 0) return '카드 없음';
  const todo = k.total - k.evaluated;
  return `카드 ${k.total}장${todo > 0 ? ` · 확인 전 ${todo}` : ' 모두 확인'} · 체결 대기 ${k.waiting} · 탈락 ${k.dropped} · 미체결 ${k.noFill} · 무효 ${k.invalidated}${k.dup ? ` · 같은 코인·방향 중복 ${k.dup}` : ''}`;
};

export const SCORE_KO: Record<ScoreRowKey, string> = {
  before: '보정 전 · 전체 카드',
  noFlag: '소급 의심 23건 뺌',
  closeFix: '+ 종가형은 확인한 4H 종가로 진입',
  v2: '지금 장부 규칙 (생성 뒤 봉만) · 종가형 ① 확인한 4H 종가로 진입',
  nextOpen: '종가형 ①′ 확인 직후 첫 5분봉 시가로 진입 (실제로 살 수 있던 값 · 장부 미적용)',
  retest: '종가형 비교 ② 확인 뒤 다음 4H 봉에 구간 가격 지정가',
  zoneOnly: '종가형 비교 ③ 종가형 끄기 (지정가 카드만)',
  withTrend: '선별 후보 · 추세 역행 카드 뺌 (나중에 고른 규칙 · 장부 미적용)',
  btcDownShort: '숏은 BTC 4h 하락 중일 때만 (기록 전용 · 장부 미적용)',
};
/** Rows kept in the data but not drawn in the table (기록 전용, 2026-11-18: the default screen stays as it was). */
export const SCORE_HIDDEN: readonly ScoreRowKey[] = ['btcDownShort'];

/** The pre-registered forward check of the withTrend row: what it has so far and what it still waits for. */
export function withTrendLine(sc: Scorecard): string | null {
  const w = sc.withTrendCheck;
  if (!w) return null;
  const open = w.withOpen && w.withOpen.withTrend.open > 0 ? ` · 아직 안 끝난 거래까지 넣으면 ${rr(w.withOpen.withTrend.evR)}(${w.withOpen.withTrend.n}건)` : '';
  const head = `선별 후보 판정(${kst(w.testFrom ?? w.since)} 이후 카드만): 추세 역행 뺌 ${rr(w.withTrend.evR)}(${w.withTrend.n}건) · 전체 ${rr(w.v2.evR)}(${w.v2.n}건)${open}`;
  return w.ready ? `${head} · 판정할 표본이 찼습니다` : `${head} · 판정은 순행 거래 30건(롱 10건, 4H 묶음 20개, 5일 이상)부터 (지금 롱 ${w.longs}건 · 묶음 ${w.blocks ?? 0}개 · ${w.days ?? 0}일)`;
}

const COMPARE_KO: Record<CompareRow['key'], string> = { v2: '① 확인한 4H 종가 (지금 장부)', nextOpen: '①′ 확인 직후 첫 5분봉 시가' };
const dayKo = (d: string): string => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
/** 2026-11-18 디자인 린트 cell-one-line: a cell's parts stack one per line (entry.css); the joining 「 · 」 stays in the text, hidden on screen. */
const Sep = () => <span className="pb-sep" aria-hidden="true"> · </span>;
const evCell = (r: ScoreRow | OpenCount, extra?: string) => (r.pending
  ? <small>계산 중 · 남은 카드 {r.pending}장</small>
  : <><b className={r.evR !== null && r.evR < 0 ? 'neg' : ''}>{rr(r.evR)}</b><small> {r.n}건</small>{extra && <small><Sep />{extra}</small>}</>);

/**
 * ① and ①′ (rows above) counted two more ways, no number repeated from the table above: with the trades not finished yet at
 * their last price (the rows wait for every rule set, which hides slow trades), and without the trades filled on one day.
 */
function CompareBlock({ sc }: { sc: Scorecard }) {
  const rows = sc.compare;
  if (!rows?.length) return null;
  const day = dayKo(rows[0]!.day);
  const w = sc.withTrendCheck;
  const unmarked = rows.reduce((n, r) => n + r.withOpen.unmarked, 0);
  return (
    <div className="pb-cmp" data-testid="pb-compare">
      <h4 className="pb-cmp-title">위 ①·①′ 줄을 다르게 세면</h4>
      <div className="pb-sc-grid pb-cmp-grid" role="table" aria-label="① 비교">
        <div className="pb-sc-row pb-cmp-row pb-sc-hd" role="row">
          <span role="columnheader" className="pb-sc-name">구분</span>
          <span role="columnheader">안 끝난 거래 포함<small> 지금 가격으로</small></span>
          <span role="columnheader">{day} 빼고<small> 그날 들어간 거래 뺌</small></span>
        </div>
        {rows.map((r) => (
          <div className={`pb-sc-row pb-cmp-row k-${r.key}`} role="row" key={r.key} data-testid={`pb-cmp-${r.key}`}>
            <span role="cell" className="pb-sc-name" title={COMPARE_KO[r.key]}>{COMPARE_KO[r.key]}</span>
            <span role="cell" data-testid={`pb-cmp-${r.key}-open`}>{evCell(r.withOpen, r.withOpen.pending ? undefined : `진행 중 ${r.withOpen.open}${r.withOpen.unmarked ? ` · 가격 대기 ${r.withOpen.unmarked}` : ''}`)}</span>
            <span role="cell" data-testid={`pb-cmp-${r.key}-noday`}>{evCell(r.noDay)}</span>
          </div>
        ))}
      </div>
      <details className="sr-fold en-fold pb-cmp-more" data-testid="pb-cmp-more">
        <summary><span className="sr-fold-title">자세히</span></summary>
        <ul className="pb-cmp-notes">
          <li>①′는 4H 종가를 확인한 다음 바로 살 수 있는 첫 값(다음 5분봉의 시가)으로 다시 잰 것입니다. 그 값으로 손익비가 2 아래면 거래하지 않은 것으로 셉니다. 장부는 계속 ①로 거래합니다.</li>
          <li>안 끝난 거래 포함: 위 표는 모든 방식의 결과가 끝난 카드만 셉니다. 이 칸은 지금까지 결과가 난 카드를 다 넣고, 진행 중인 거래는 마지막 5분봉 종가에 닫았다고 보고 셉니다(수수료·슬리피지는 넣고 들어갈 때와 나올 때 모두, 펀딩은 아직 0).{unmarked ? ` 지금 가격을 아직 못 받은 진행 중 거래 ${unmarked}건(가격 대기)은 뺐습니다.` : ''}</li>
          <li>{day} 빼고: 한국 시간 {day} 00:00~24:00에 들어간 거래를 뺀 값입니다. 표본 대부분이 그날 하루에 몰려 있어서 함께 봅니다.</li>
          {w?.testFrom !== undefined && <li data-testid="pb-cmp-fwd">선별 후보 판정은 {kst(w.testFrom)}(4시간 묶음의 시작)부터 만든 카드만 봅니다. 등록 시각 {kst(w.since)}이 4시간 묶음 한가운데라 묶음을 나누지 않으려고 그 사이 카드 {w.gap ?? 0}장은 판정에도, 규칙 고르기에도 쓰지 않습니다.
            {w.learn ? ` 규칙을 고를 때는 등록 전 카드 중 판정 시작 전에 결과가 난 거래만 씁니다: ${w.learn.n}건 ${rr(w.learn.evR)}. 판정 시작 때 아직 안 끝난 거래가 낀 4시간 묶음의 거래 ${w.learn.purged}건과 시작 직전 4시간의 거래 ${w.learn.embargoed}건은 뺐습니다.` : ''}
            {w.asBefore ? ` 예전 방식(${kst(w.since)}부터)으로 세면 추세 역행 뺌 ${rr(w.asBefore.withTrend.evR)}(${w.asBefore.withTrend.n}건) · 전체 ${rr(w.asBefore.v2.evR)}(${w.asBefore.v2.n}건).` : ''}
            {w.rule ? ` 기준 ${w.rule}.` : ''}</li>}
        </ul>
      </details>
    </div>
  );
}

/** Minutes in plain words: 45분 · 3시간 10분 · 2일 3시간. */
export function minKo(m: number | null): string {
  if (m === null) return '—';
  const t = Math.round(m);
  if (t < 60) return `${t}분`;
  if (t < 24 * 60) return `${Math.floor(t / 60)}시간${t % 60 ? ` ${t % 60}분` : ''}`;
  const d = Math.floor(t / 1440), h = Math.floor((t % 1440) / 60);
  return `${d}일${h ? ` ${h}시간` : ''}`;
}
const LEVEL_KO: Record<HitLevel, string> = { r1: '1R', r2: '2R', t1: '최종 목표', sl: '손절' };
const SEG_KO = (day: string) => [['final', '다 끝난 거래'], ['withOpen', '안 끝난 거래 포함'], ['noDay', `${day} 빼고`]] as const;
const levelCell = (g: HitSegment, l: HitLevel) => {
  const s = g.levels[l];
  return s.hit ? <><b>{minKo(s.median)}</b><small> 넷 중 셋은 {minKo(s.p75)} 안</small><small><Sep />닿음 {s.hit}/{s.n}</small></> : <><small>닿은 거래 없음</small><small><Sep />{s.n}건 중</small></>;
};
const firstCell = (g: HitSegment) => {
  const d = g.targetFirst + g.stopFirst;
  return d ? <><b>목표 {pc(g.targetFirst / d)}</b><small><Sep />손절 {pc(g.stopFirst / d)} · {d}건</small>{g.neither ? <small><Sep />아직 둘 다 안 닿음 {g.neither}</small> : null}</> : <small>아직 없음</small>;
};

/**
 * 목표가 도달 시간 (측정 줄, 2026-11-16): ① (the book's own trades) — how long to 1R, 2R, the final target and the stop on 1m
 * candles, over the same trades as the compare block, three ways side by side. Shown only; no verdict or rule reads it.
 */
function HitBlock({ sc }: { sc: Scorecard }) {
  const [key, setKey] = useState<HitTimeRow['key']>('v2');
  const rows = sc.hitTime;
  const r = rows?.find((x) => x.key === key) ?? rows?.find((x) => x.key === 'v2');
  if (!r) return null;
  const day = dayKo(r.day), segs = SEG_KO(day);
  const waiting = (g: HitSegment) => g.n - g.measured;
  const e = r.final.ends;
  return (
    <div className="pb-cmp pb-hit" data-testid="pb-hit">
      <h4 className="pb-cmp-title">목표가까지 걸린 시간 (1분봉 · 재기만 하고 판정에 쓰지 않음)</h4>
      <div className="pb-hit-pick" role="group" aria-label="진입 방식">
        {rows!.map((x) => <button type="button" key={x.key} aria-pressed={x.key === r.key ? 'true' : 'false'} data-testid={`pb-hit-pick-${x.key}`} onClick={() => setKey(x.key)}>{COMPARE_KO[x.key]}</button>)}
      </div>
      {r.pending ? <p className="pb-sc-note tr-dim" data-testid="pb-hit-pending">계산 중 · 남은 카드 {r.pending}장</p> : <>
      <div className="pb-sc-grid" role="table" aria-label="도달 시간">
        <div className="pb-sc-row pb-hit-row pb-sc-hd" role="row">
          <span role="columnheader" className="pb-sc-name">가운데 값</span>
          {segs.map(([k, ko]) => <span role="columnheader" key={k}>{ko}<small> 거래 {r[k].measured}건</small>{waiting(r[k]) ? <small><Sep />1분봉 받는 중 {waiting(r[k])}</small> : null}</span>)}
        </div>
        {HIT_LEVELS.map((l) => (
          <div className={`pb-sc-row pb-hit-row k-${l}`} role="row" key={l} data-testid={`pb-hit-${l}`}>
            <span role="cell" className="pb-sc-name">{LEVEL_KO[l]}</span>
            {segs.map(([k]) => <span role="cell" key={k} data-testid={`pb-hit-${l}-${k}`}>{levelCell(r[k], l)}</span>)}
          </div>
        ))}
        <div className="pb-sc-row pb-hit-row k-first" role="row" data-testid="pb-hit-first">
          <span role="cell" className="pb-sc-name">먼저 닿은 쪽 (최종 목표와 손절)</span>
          {segs.map(([k]) => <span role="cell" key={k} data-testid={`pb-hit-first-${k}`}>{firstCell(r[k])}</span>)}
        </div>
      </div>
      <div className="pb-sc-grid" role="table" aria-label="시간 안 도달률">
        <div className="pb-sc-row pb-hit-in pb-sc-hd" role="row">
          <span role="columnheader" className="pb-sc-name">최종 목표에 닿은 비율</span>
          {r.final.within.t1.map((w) => <span role="columnheader" key={w.hours}>{w.hours}시간 안</span>)}
        </div>
        {segs.map(([k, ko]) => (
          <div className="pb-sc-row pb-hit-in" role="row" key={k} data-testid={`pb-hit-in-${k}`}>
            <span role="cell" className="pb-sc-name">{ko}</span>
            {r[k].within.t1.map((w) => <span role="cell" key={w.hours}>{w.n ? <><b>{pc(w.rate)}</b><small> {w.n}건 중 {w.hit}</small></> : <small>아직 없음</small>}{w.left ? <small><Sep />뺌 {w.left}</small> : null}</span>)}
          </div>
        ))}
      </div>
      </>}
      <details className="sr-fold en-fold pb-cmp-more" data-testid="pb-hit-more">
        <summary><span className="sr-fold-title">자세히</span></summary>
        <ul className="pb-cmp-notes">
          <li data-testid="pb-hit-why">이 값은 나중에 「정한 시간이 지나면 청산」이나 「목표까지 느린 카드 거르기」를 검증할 근거로만 모읍니다. 지금 장부의 진입·청산 규칙과 판정에는 쓰지 않습니다.</li>
          <li>체결된 1분부터 1분봉으로 1R(들어간 값에서 손절까지 거리만큼), 2R(그 두 배), 최종 목표, 손절에 처음 닿기까지 걸린 시간입니다. 가운데 값과 「넷 중 셋은 이 안」은 닿은 거래만으로 셉니다.</li>
          <li>한 1분봉 안에서 목표와 손절에 둘 다 닿으면 손절이 먼저라고 봅니다. 최종 목표나 손절에 닿으면 그 거래는 거기서 끝난 것으로 보고, 장부가 기간 만료로 닫은 거래는 그 시각까지만 봅니다. 그 전에 닿지 않은 값은 비워 둡니다(청산으로 끝남). 진행 중인 거래는 아직 닿지 않은 것으로 비워 둡니다.</li>
          <li>지정가가 5분봉 안에서 체결된 거래는 그 5분 중 가격이 닿은 1분부터 재고, 그 1분 안에서는 손절만 셉니다(목표가 체결보다 먼저였는지 알 수 없어서).</li>
          <li>「N시간 안」 비율은 N시간을 다 지켜본 거래와 그 전에 끝난 거래(손절·목표·기간 만료)만 나누는 수로 셉니다. 아직 N시간이 안 된 진행 중 거래와 1분봉이 빠진 거래는 뺍니다(칸의 「뺌」).</li>
          {!r.pending && <li data-testid="pb-hit-ends">다 끝난 거래가 끝난 방식: 최종 목표 {e.target} · 손절 {e.stop} · 기간 만료 {e.exit}{e.gap ? ` · 1분봉 빠짐 ${e.gap}` : ''}. 기간 만료로 끝난 거래는 「N시간 안」에서 닿지 않은 쪽으로 셉니다.</li>}
          <li>표본은 위 ① 줄과 같은 거래입니다. 다 끝난 거래 = ① 줄의 거래, 안 끝난 거래 포함 = 진행 중인 거래도 지금까지 본 만큼 넣음, {day} 빼고 = 한국 시간 {day}에 들어간 거래를 뺌.</li>
          <li>①′는 종가형 카드만 확인 직후 첫 5분봉 시가에 들어간 것으로 다시 잰 값이고, 지정가 카드는 ①과 같은 거래입니다.</li>
        </ul>
      </details>
    </div>
  );
}

/** The scorecard's one-line conclusion. When liveSplit is present, the LIVE number leads; the mixed / 보정 전후 comparison is reference. */
export function scoreVerdict(sc: Scorecard): string {
  const b = sc.rows.find((r) => r.key === 'before'), v = sc.rows.find((r) => r.key === 'v2');
  if (!b || !v || sc.scored === 0) return '보정 전후 성적표 · 아직 확인한 카드 없음';
  const mixed = `보정 전 ${rr(b.evR)} → 지금 규칙 전체 ${rr(v.evR)} (참고, 거래당, 비용·펀딩 뒤)`;
  const live = sc.liveSplit?.live;
  if (!live) return `기대값 보정 전 ${rr(b.evR)} → 지금 규칙 ${rr(v.evR)} (거래당, 비용·펀딩 뒤)`;
  if (live.pending) return `지금 규칙 실시간 계산 중 · ${mixed}`;
  if (live.n === 0) return `지금 규칙 실시간 · 아직 끝난 거래 없음${live.open > 0 ? ` · 진행 중 ${live.open}건` : ''} · ${mixed}`;
  return `지금 규칙 실시간 ${rr(live.evR)}(${live.n}건) · ${mixed}`;
}

type LiveSplit = NonNullable<Scorecard['liveSplit']>;
/**
 * How the table's v2 row and the two split counts meet: the row counts one fill once (scorecard.ts countedOf), so a fill
 * shared by a card on each side of the cut is in both halves but once in the row — said with its number, never hidden.
 */
export function splitNote(sc: Scorecard): string {
  const s = sc.liveSplit, v = sc.rows.find((r) => r.key === 'v2');
  if (!s || !v || v.pending || s.live.pending || s.replay.pending) return '';
  const both = s.live.n + s.replay.n - v.n;
  if (both < 0) return ''; // the halves can only count a shared fill twice, never less: rows that do not meet say nothing
  return ` 표의 지금 장부 규칙 줄(${v.n}건)은 실시간 ${s.live.n}건과 되돌려 본 ${s.replay.n}건을 합친 것입니다${both > 0 ? ` (같은 체결이 양쪽 카드에 걸친 ${both}건은 표에서 한 번만 셉니다)` : ''}.`;
}
/** One side of the split: its 기대값 and what stands behind it, or why there is no number yet (never a made-up one). */
function SplitSide({ r, side }: { r: ScoreRow; side: 'live' | 'replay' }) {
  if (r.pending) return <p className="pb-split-empty" data-testid={`pb-split-${side}-pending`}>계산 중 · 남은 카드 {r.pending}장</p>;
  if (r.n === 0) return (
    <p className="pb-split-empty" data-testid={`pb-split-${side}-empty`}>
      {side === 'live' ? '아직 끝난 실시간 거래가 없습니다' : '되돌려 본 거래가 없습니다'}{r.open > 0 ? ` · 진행 중 ${r.open}건` : ''}
    </p>
  );
  return (
    <>
      <p className="pb-split-ev"><b className={r.evR !== null && r.evR < 0 ? 'neg' : ''} data-testid={`pb-split-${side}-ev`}>{rr(r.evR)}</b><small>거래당 기대값 · 비용·펀딩 뒤</small></p>
      <p className="pb-split-facts" data-testid={`pb-split-${side}-facts`}>
        {`${r.n}건 · 승률 ${pc(r.winRate)} · 평균 ${rr(r.avgR)} 가격만${r.open > 0 ? ` · 진행 중 ${r.open}건 따로` : ''}`}
      </p>
    </>
  );
}

/**
 * 지금 장부 규칙 줄을 liveSplit.startedAt에서 갈라 본다 (scorecard.ts: BOOK_CAP.from when on, else the book start).
 * 그 뒤 카드 = 실시간 기록, 셈에 넣는 숫자 · 그 전 카드 = 같은 규칙으로 되돌려 본 참고. 둘을 더하지 않는다. The cut is the server's; this only draws it.
 */
function LiveSplitBlock({ s }: { s: LiveSplit }) {
  return (
    <div className="pb-split" data-testid="pb-split" role="group" aria-label="지금 장부 규칙 · 실시간과 되돌려 본 결과">
      <div className="pb-split-side is-live" data-testid="pb-split-live">
        <h4 className="pb-split-name">실시간 모의 거래<small>{kst(s.startedAt)} 이후 만든 카드 · 성적으로 셉니다</small></h4>
        <SplitSide r={s.live} side="live" />
      </div>
      <div className="pb-split-side is-replay" data-testid="pb-split-replay">
        <h4 className="pb-split-name">과거 카드로 되돌려 본 결과<small>참고 · 실시간 기록과 따로, 성적에 더하지 않음</small></h4>
        <SplitSide r={s.replay} side="replay" />
      </div>
    </div>
  );
}

/** 보정 전후 성적표: the same finished cards under the old rules and each correction (hub/scorecard.ts); one card = one trade. */
function ScorecardBlock({ sc, riskUsd }: { sc: Scorecard; riskUsd: number }) {
  const todo = sc.total - sc.scored;
  return (
    <section className="pb-sc" data-testid="pb-scorecard" aria-label="보정 전후 성적표">
      <h3 className="pb-sc-verdict" data-testid="pb-sc-verdict">{scoreVerdict(sc)}</h3>
      {sc.liveSplit && <LiveSplitBlock s={sc.liveSplit} />}
      <div className="pb-sc-grid" role="table">
        <div className="pb-sc-row pb-sc-hd" role="row">
          <span role="columnheader" className="pb-sc-name">구분</span>
          <span role="columnheader">표본</span><span role="columnheader">승률</span>
          <span role="columnheader">평균 R<small> 가격만</small></span><span role="columnheader">기대값<small> 비용·펀딩 뒤</small></span>
        </div>
        {sc.rows.filter((r) => !SCORE_HIDDEN.includes(r.key)).map((r) => (
          <div className={`pb-sc-row k-${r.key}`} role="row" key={r.key} data-testid={`pb-sc-${r.key}`}>
            <span role="cell" className="pb-sc-name" title={SCORE_KO[r.key]}>{SCORE_KO[r.key]}</span>
            <span role="cell">{r.pending ? <small data-testid={`pb-sc-${r.key}-pending`}>계산 중 · 남은 카드 {r.pending}장</small> : <><b>{r.n}</b><small>건</small></>}</span>
            <span role="cell"><b>{pc(r.winRate)}</b></span>
            <span role="cell"><b>{rr(r.avgR)}</b></span>
            <span role="cell"><b className={r.evR !== null && r.evR < 0 ? 'neg' : ''}>{rr(r.evR)}</b>{r.evR !== null && <small> {usd(r.evR * riskUsd)}</small>}</span>
          </div>
        ))}
      </div>
      <p className="pb-sc-note tr-dim" data-testid="pb-sc-note">
        카드 한 장을 거래 한 번으로 셉니다(장부의 정지·한 포지션 규칙 없이). 모든 줄을 같은 카드 {sc.scored}장으로 계산했습니다 (③은 그중 지정가 카드만){todo > 0 ? ` · 확인 전 ${todo}장` : ''}.
        기대값은 수수료·슬리피지(들어갈 때와 나올 때)와 펀딩을 뺀 값이고, 금액은 거래당 ${riskUsd.toLocaleString('en-US')} 위험 기준입니다.
        {splitNote(sc)}
        {sc.rows.find((r) => r.key === 'before')?.beforeCard ? ` 보정 전 표본 중 ${sc.rows.find((r) => r.key === 'before')!.beforeCard}건은 카드가 생기기 전 봉에서 체결된 것입니다.` : ''}
        {sc.rows.find((r) => r.key === 'withTrend')?.unknown ? ` 선별 후보 줄은 추세 표시가 저장되기 전 카드 ${sc.rows.find((r) => r.key === 'withTrend')!.unknown}장을 뺐습니다.` : ''}
      </p>
      <CompareBlock sc={sc} />
      <HitBlock sc={sc} />
      {withTrendLine(sc) && <p className="pb-sc-note tr-dim" data-testid="pb-sc-withtrend">{withTrendLine(sc)}</p>}
    </section>
  );
}

export function PaperbookCard({ data, error }: { data: PaperbookResponse | null; error: string | null }) {
  if (!data) return <section className="ep pb" data-testid="pb" aria-label="모의장부 성과"><div className="en-state">{error ? <span className="tr-down">모의장부 응답 없음 · {saidError(error)}</span> : <span>모의장부 읽는 중…</span>}</div></section>;
  const { live, replay, rules } = data;
  return (
    <section className="ep pb" data-testid="pb" aria-label="모의장부 성과">
      <h2 className="ep-verdict" data-testid="pb-verdict">{bookVerdict(live)}</h2>
      <div className="ep-head">
        <Score v={live} testid="pb-live" />
        <span className="hs-badge" data-testid="pb-badge">모의 · 실제 주문 없음</span>
        {data.halt?.on && <span className="hs-badge pb-halted" data-testid="pb-halted" title="새 체결만 막아요 · 열린 거래는 손절·목표·시간 만료까지 그대로">신규 진입 중단</span>}
      </div>
      <p className="ep-note tr-dim">
        {kst(data.startedAt)}부터 고친 타점 카드만 받습니다. 거래마다 장부의 {pc(rules.riskPct)} 위험 · 하루 −{pc(rules.dayLossPct)} 또는 {rules.lossStreak}연속 손실이면 그날 정지 ·
        카드가 생긴 뒤 열린 봉에서만 체결 · 수수료·슬리피지(들어갈 때와 나올 때)·펀딩 반영. 시작 장부 ${rules.startEquity.toLocaleString('en-US')} · 지금 ${Math.round(live.equity).toLocaleString('en-US')}.
        {data.lastError ? ` 확인 오류 · ${saidError(data.lastError)}` : ''}
      </p>
      <p className="ep-note tr-dim" data-testid="pb-today">오늘({live.today.day}) {usd(live.today.pnlUsd)} · 연속 손실 {live.today.streak} · {progress(live)}</p>
      <Trades v={live} title="실시간 모의 거래" testid="pb-trades" />
      {data.scorecard && <ScorecardBlock sc={data.scorecard} riskUsd={rules.startEquity * rules.riskPct} />}
      {live.halts.length > 0 && <details className="sr-fold en-fold" data-testid="pb-halts"><summary><span className="sr-fold-title">정지 이력 {live.halts.length}</span></summary><ul className="pb-halts">{live.halts.map(haltLine)}</ul></details>}
      <details className="sr-fold pb-replay" data-testid="pb-replay">
        <summary><span className="sr-fold-title">과거 카드로 되돌려 본 결과</span><span className="sr-fold-note">실시간 기록과 따로 · 종결 {bookCounts(replay).closed} · 누적 {spc(replay.score.pnlPct)}</span></summary>
        <p className="ep-note tr-dim">장부가 시작되기 전에 만들어진 카드를 같은 규칙으로 다시 돌린 결과입니다. 위 실시간 성과에는 더하지 않습니다. {progress(replay)}</p>
        <Score v={replay} testid="pb-replay-score" />
        <Trades v={replay} title="되돌려 본 거래" testid="pb-replay-trades" />
        {replay.halts.length > 0 && <details className="sr-fold en-fold"><summary><span className="sr-fold-title">정지 이력 {replay.halts.length}</span></summary><ul className="pb-halts">{replay.halts.map(haltLine)}</ul></details>}
      </details>
    </section>
  );
}
