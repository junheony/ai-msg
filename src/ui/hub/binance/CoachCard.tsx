/**
 * 내 포지션 코칭 (내 바이낸스 보유분) — the block under one position row. Distinct from the 연구소 tab '포지션 코치 (연구소)'
 * (the lab server's own page): this one is about the owner's own open Binance positions only.
 *
 * One click opens it (the position row or its single toggle — BinancePanel), no nested disclosures on the way:
 *   collapsed  →  one judgement word (추세 · 횡보 · 주의 · 위험 · 보류 · 무효화) · FDV · 관점 무효화 level (+ state badges)
 *   opened     →  one compact block, each value once: 판단 한 줄 · 관점 무효화 (대응 기준, 자동 손절 아님) 가격 + 거리 ·
 *                 목표1 / 목표2 · 핵심 리스크 (청산 거리, 경고) · FDV / 시총 / 비율 · a tiny source / time / 미검증 line.
 *   '근거 보기'  →  the only secondary: 1 % sizing arithmetic, trend / level bases, coach_v1 notes, FDV basis, supply, disclaimer.
 * Stale or missing inputs are named, never silently used (오래됨 · 캔들 오래됨 · 미지원 · 식별 미확정 · 식별 모호 · 조회 제한 ·
 * 이미 넘음 · 청산가가 먼저); long explanations sit in a badge's tooltip (title), each value appears once. The verdict word
 * is a model label (「모델 판단: 추세」), never a probability. A 식별 미확정 FDV is 「— · 식별 미확정」 with the candidate's
 * name in the tooltip only. No orders; the one link is the public data source. Math lives on the server
 * (shared/binance-coach-math.ts); this file only formats.
 */
import type { CoachFdv, CoachLevel, CoachPosition } from '../../../shared/binance-coach-types';
import { FDV_STATE_KO, isCoreHolding } from '../../../shared/binance-coach-types';
import { fmtPx, fmtQty } from '../../../shared/binance-coach-math';
import { fmtUsdtAmount } from '../../../shared/binance-notional';
import { fmtUsdCompact } from '../../../shared/fmt-usd';
import { fmtKstFull } from '../time';

const ok = (v: number | null | undefined): v is number => v !== null && v !== undefined && Number.isFinite(v);
const pct = (v: number | null | undefined, d = 1): string => (ok(v) ? `${v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}%` : '—');
const px = (v: number | null | undefined): string => (ok(v) ? fmtPx(v) : '—');
const x1 = (v: number): string => v.toLocaleString('en-US', { maximumFractionDigits: 1 });
const kst = (iso: string | null | undefined): string => (iso ? fmtKstFull(iso).replace(/^\d{4}-\d{2}-\d{2} /, '') : '—');
const supplyName: Record<NonNullable<CoachFdv['fdvBasis']>, string> = { source: '출처 FDV 값 그대로', price_x_total_supply: '가격 × 총 공급량(total supply) 계산', price_x_max_supply: '가격 × 최대 공급량(max supply) 계산' };
const TREND_KO = { up: '상승', down: '하락', flat: '횡보' } as const;

/**
 * Presentation threshold for the 먼 구간 진입 flag: the entry sits more than this many ATR(14) past the nearest level on
 * the position's own side (long: above the support, short: below the resistance). A label for reading the numbers —
 * not a validated rule, not a signal.
 */
export const FAR_ENTRY_ATR = 2;
/**
 * HOW the invalidation was crossed. 'closed' = the last COMPLETED 4h close is already past the line (the basis the card
 * states). 'touch' = only the mark (the running candle) is past it while the completed close is still inside — an edge
 * touch, a reclaim is possible and nothing is decided yet. null = not crossed, or no close to compare.
 */
export function crossKind(c: CoachPosition): 'closed' | 'touch' | null {
  const r = c.response, l = c.levels;
  if (r.state !== 'crossed' || !ok(r.invalidation) || !ok(l.lastClose)) return null;
  return (c.side === 'long' ? l.lastClose <= r.invalidation : l.lastClose >= r.invalidation) ? 'closed' : 'touch';
}
/**
 * The entry far past the nearest level on the position's side, in ATR(14), measured against the CURRENT completed-candle
 * levels (the levels at entry time are not kept, so this says "far from today's level", not "chased at the time").
 */
export function farEntry(c: CoachPosition): { atr: number; level: number; what: '지지' | '저항' } | null {
  const l = c.levels;
  if (l.status !== 'ok' || !ok(c.entry) || !ok(l.atr) || l.atr <= 0) return null;
  const lv = c.side === 'long' ? l.support : l.resistance;
  if (!lv) return null;
  const d = (c.side === 'long' ? c.entry - lv.price : lv.price - c.entry) / l.atr;
  return d > FAR_ENTRY_ATR ? { atr: d, level: lv.price, what: c.side === 'long' ? '지지' : '저항' } : null;
}
const CORE_TITLE = '오너가 장기 보유 의도로 선언한 핵심 보유 (2026-11-09) · 아래 무효화·목표·사이징은 전술 참고값이지 보유 여부의 기준이 아님';
const TOUCH_TITLE = '마크만 무효화 선을 넘음 · 마지막 4h 완성봉 종가는 아직 선 안쪽 · 되찾기(reclaim) 가능 · 종가 확정 전 단계';

export type Tone = '' | 'pos' | 'warn' | 'bad';

/**
 * The one word a reader needs first — a description of the numbers, not advice:
 *   무효화 (the mark is already past the invalidation) · 위험 (liquidation before the invalidation, or under 5 % away) ·
 *   보류 (no completed-candle levels: stale / unavailable candles) · 주의 (4h trend against the position, or liquidation
 *   under 15 % away) · 추세 (4h trend with the position) · 횡보 (no clear direction).
 */
export function coachVerdict(c: CoachPosition): { word: string; tone: Tone } {
  const r = c.response, l = c.levels, s = c.size;
  if (r.state === 'crossed') return { word: '무효화', tone: 'bad' };
  if (r.liqBeforeInvalidation === true || (ok(s.liqDistPct) && s.liqDistPct < 5)) return { word: '위험', tone: 'bad' };
  if (l.status !== 'ok' || r.state === 'none') return { word: '보류', tone: 'warn' };
  const against = l.trend && ((c.side === 'long' && l.trend === 'down') || (c.side === 'short' && l.trend === 'up'));
  if (against || (ok(s.liqDistPct) && s.liqDistPct < 15)) return { word: '주의', tone: 'warn' };
  if (l.trend && l.trend !== 'flat') return { word: '추세', tone: 'pos' };
  return { word: '횡보', tone: '' };
}

/** Badges a card carries wherever it is shown (collapsed and open): FDV state, stale data, structural warnings, 예시. */
export interface CoachBadge { text: string; tone: Tone; id: string; /** The long form, as a tooltip (title). */ title?: string }

/** The candidate a 식별 미확정 block names — tooltip only, never as the coin's FDV. */
export const unverifiedTitle = (f: CoachFdv): string => `식별 미확정 · 후보 ${f.coinName ?? f.coinId ?? '?'}${f.coinId ? ` (${f.coinId})` : ''} · 티커와 가격만 일치, 컨트랙트 증거 없음 · FDV 표시 안 함${f.reason ? ` · ${f.reason}` : ''}`;
const srOldTitle = (l: CoachPosition['levels']): string => `트레이딩룸 SR ${l.srSnapshotAt ? fmtKstFull(l.srSnapshotAt).slice(0, 10) : '날짜 없음'} 스냅샷 · 24시간 넘음 · 참고만, 계산 제외: ${l.srReference.map((z) => fmtPx(z.price)).join(', ')}`;

export function coachBadges(c: CoachPosition, example: boolean): CoachBadge[] {
  const out: CoachBadge[] = [];
  const f = c.fdv;
  if (f.state === 'unverified') out.push({ text: '식별 미확정 · 티커+가격 일치', tone: 'warn', id: 'fdv-unverified', title: unverifiedTitle(f) });
  else if (f.state !== 'ok') out.push({ text: `FDV ${FDV_STATE_KO[f.state] || '확인 불가'}`, tone: 'warn', id: `fdv-${f.state}`, title: f.reason ?? undefined });
  else if (f.stale) out.push({ text: 'FDV 오래됨', tone: 'warn', id: 'fdv-stale', title: f.fetchedAt ? `${kst(f.fetchedAt)} 읽음 · 30분 넘음` : undefined });
  if (c.levels.candlesStale) out.push({ text: '캔들 오래됨', tone: 'warn', id: 'candles-stale', title: c.levels.reason ?? undefined });
  else if (c.levels.status !== 'ok') out.push({ text: '레벨 없음', tone: 'warn', id: 'levels-none', title: c.levels.reason ?? undefined });
  if (c.response.state === 'crossed') out.push({ text: '무효화 선 넘음', tone: 'bad', id: 'crossed' });
  const ck = crossKind(c);
  if (ck === 'touch') out.push({ text: '가장자리 터치 · 결정 전', tone: 'warn', id: 'cross-touch', title: TOUCH_TITLE });
  else if (ck === 'closed') out.push({ text: '완성봉 종가 확인', tone: 'bad', id: 'cross-closed', title: '마지막 4h 완성봉 종가가 이미 무효화 선 밖 · 이탈 확정' });
  const fe = farEntry(c);
  if (fe) out.push({ text: `먼 구간 진입 · ${fe.what}에서 ${x1(fe.atr)} ATR`, tone: 'warn', id: 'far-entry', title: `진입 ${px(c.entry)} 은 현재 ${fe.what} ${fmtPx(fe.level)} 에서 ${x1(fe.atr)} ATR ${c.side === 'long' ? '위' : '아래'} · 추격 진입 여부는 진입 당시 맥락으로 판단 · 현재 레벨 기준 라벨` });
  if (isCoreHolding(c.symbol)) out.push({ text: '핵심 보유 · 장기 의도', tone: '', id: 'core', title: CORE_TITLE });
  if (c.response.liqBeforeInvalidation === true) out.push({ text: '청산가가 먼저', tone: 'bad', id: 'liq-first' });
  if (c.levels.srStale && c.levels.srReference.length) out.push({ text: 'SR 오래됨 (제외)', tone: '', id: 'sr-stale', title: srOldTitle(c.levels) });
  if (example) out.push({ text: '예시', tone: '', id: 'example' });
  return out;
}

/** One item of the collapsed line: label, value and a tone. */
export interface CoachBriefItem { k: string; v: string; tone: Tone; title?: string }

/** The collapsed line: judgement word · FDV · 관점 무효화 level (price and distance, or its state). */
export function coachBrief(c: CoachPosition): CoachBriefItem[] {
  const v = coachVerdict(c);
  const f = c.fdv, r = c.response;
  const fdv: CoachBriefItem = f.status === 'ok' && ok(f.fdvUsd) ? { k: 'FDV', v: fmtUsdCompact(f.fdvUsd), tone: f.stale ? 'warn' : '' }
    : f.state === 'unverified' ? { k: 'FDV', v: '— · 식별 미확정', tone: 'warn', title: unverifiedTitle(f) }
    : { k: 'FDV', v: FDV_STATE_KO[f.state] || '확인 불가', tone: 'warn', title: f.reason ?? undefined };
  const inv: CoachBriefItem = r.state === 'crossed' ? { k: '무효화', v: `${px(r.invalidation)} 이미 넘음`, tone: 'bad' }
    : r.state === 'planned' && ok(r.invalidation) ? { k: '무효화', v: `${fmtPx(r.invalidation)} (${c.side === 'long' ? '−' : '+'}${pct(r.invalidationDistPct)})`, tone: r.liqBeforeInvalidation ? 'bad' : '' }
    : { k: '무효화', v: c.levels.candlesStale ? '없음 · 캔들 오래됨' : '없음', tone: 'warn' };
  return [{ k: '', v: v.word, tone: v.tone }, fdv, inv];
}

function Badges({ items }: { items: ReturnType<typeof coachBadges> }) {
  return <>{items.map((b) => <span key={b.id} className={`hs-badge bn-cc-badge${b.tone ? ` ${b.tone}` : ''}`} data-testid={`cc-badge-${b.id}`} title={b.title}>{b.text}</span>)}</>;
}

/** The collapsed line as inline content (inside the row's single toggle). */
export function CoachBrief({ c, example }: { c: CoachPosition; example: boolean }) {
  const [verdict, ...rest] = coachBrief(c);
  return (
    <span className="bn-cc-brief" data-testid="cc-brief">
      <span className="bn-cc-kicker" title="모델이 숫자를 읽어 붙인 라벨 · 확률·가능성 아님">모델 판단</span>
      <b className={`bn-cc-word${verdict!.tone ? ` ${verdict!.tone}` : ''}`} data-testid="cc-verdict">{verdict!.v}</b>
      {rest.map((b, i) => <span key={i} className={`bn-cc-bi${b.tone ? ` ${b.tone}` : ''}`} title={b.title}>{b.k} <b>{b.v}</b></span>)}
      <Badges items={coachBadges(c, example)} />
    </span>
  );
}

function Row({ k, note, children, cls, id }: { k: string; note?: string; children: React.ReactNode; cls?: string; id?: string }) {
  return <div className={`bn-cc-row${cls ? ` ${cls}` : ''}`} data-testid={id}><span className="bn-cc-k">{k}{note && <span className="bn-cc-kn">{note}</span>}</span><span className="bn-cc-v">{children}</span></div>;
}

/** The one-sentence judgement: what the numbers say about this position right now — descriptive, conditional, no advice. */
export function coachJudgement(c: CoachPosition): string {
  const r = c.response, l = c.levels, s = c.size;
  const side = c.side === 'long' ? '롱' : '숏';
  const trend = l.status === 'ok' && l.trend ? `4h ${TREND_KO[l.trend]}${l.trend === 'flat' ? '' : ' 추세'}` : null;
  const against = l.trend && ((c.side === 'long' && l.trend === 'down') || (c.side === 'short' && l.trend === 'up'));
  if (r.state === 'crossed') {
    const ck = crossKind(c);
    const basis = ck === 'touch' ? '마크 기준으로' : '4h 완성봉 종가 기준으로';
    const tail = ck === 'touch' ? '완성봉 종가는 아직 선 안쪽 (가장자리 터치 · 되찾기 가능 · 결정 전)' : '지금부터는 계획이 아니라 새 판단';
    return `${side} 포지션의 근거(${c.side === 'long' ? '지지' : '저항'} 유지)는 ${basis} 이미 깨짐 · 마크가 무효화 선 ${c.side === 'long' ? '아래' : '위'}에 있음 · ${tail}`;
  }
  if (r.state !== 'planned' || !ok(r.invalidation)) return `${side} · ${l.candlesStale ? '완성봉이 오래돼' : '완성봉 기준 레벨이 없어'} 무효화 선·목표를 두지 않음${ok(s.liqDistPct) ? ` · 청산까지 ${pct(s.liqDistPct)}` : ''}`;
  const parts = [`${trend ? `${trend} ${against ? '을 거스르는' : '속'} ` : ''}${side}`, `무효화 선까지 ${pct(r.invalidationDistPct)}${ok(r.invalidationDistAtr) ? ` (${x1(r.invalidationDistAtr)} ATR)` : ''}`];
  if (r.liqBeforeInvalidation === true) parts.push('청산가가 그 선보다 먼저 옴');
  else if (ok(s.liqDistPct)) parts.push(`청산가는 ${pct(s.liqDistPct)} 뒤`);
  if (r.sizing && r.sizing.multiple > 1) parts.push(`지금 수량은 1% 가정 허용치의 ${x1(r.sizing.multiple)}배`);
  return parts.join(' · ');
}

const lvl = (l: CoachLevel | null) => (l ? <><b>{fmtPx(l.price)}</b><span className="tr-dim"> · {l.basis}</span></> : <span className="tr-dim">—</span>);

function FdvRow({ f }: { f: CoachFdv }) {
  if (f.state === 'unverified') {
    // the candidate is named in the tooltip only; its FDV is not the coin's FDV until a contract proves the identity
    return <Row k="FDV / 시총" id="cc-fdv" note={f.base}><span title={unverifiedTitle(f)} data-testid="cc-fdv-unverified"><b className="bn-cc-na">— · 식별 미확정</b> <span className="hs-badge bn-cc-badge warn">티커+가격 일치 · 컨트랙트 증거 없음</span></span></Row>;
  }
  const badge = f.state !== 'ok' ? <span className="hs-badge bn-cc-badge warn" title={f.reason ?? undefined} data-testid="cc-fdv-state">{FDV_STATE_KO[f.state] || '확인 불가'}</span> : f.stale ? <span className="hs-badge bn-cc-badge warn" data-testid="cc-fdv-stale" title={f.fetchedAt ? `${kst(f.fetchedAt)} 읽음 · 30분 넘음` : undefined}>오래됨</span> : null;
  if (f.status !== 'ok') {
    return <Row k="FDV / 시총" id="cc-fdv" note={f.coinName ?? f.base}><span><b className="bn-cc-na">확인 불가</b> {badge}</span></Row>;
  }
  return (
    <Row k="FDV / 시총 / 비율" id="cc-fdv" note={`${f.coinName ?? f.base}${f.multiplier !== 1 ? ` · ${f.multiplier.toLocaleString('en-US')}배 묶음, 코인 1개 기준` : ''}`}>
      <span><b>{fmtUsdCompact(f.fdvUsd)}</b> / <b>{fmtUsdCompact(f.mcapUsd)}</b> / <b>{ok(f.ratio) ? `${f.ratio.toLocaleString('en-US', { maximumFractionDigits: 2 })}배` : '—'}</b>{ok(f.ratio) && <span className="tr-dim"> · {f.ratio > 1.5 ? '아직 풀리지 않은 물량이 많은 편' : '대부분 이미 유통 중'}</span>}{badge && <> {badge}</>}</span>
    </Row>
  );
}

/** The opened block. `disclaimer` and the long bases live under 근거 보기. */
export function CoachCard({ c, example, disclaimer }: { c: CoachPosition; example: boolean; disclaimer: string }) {
  const r = c.response, l = c.levels, s = c.size, f = c.fdv;
  const long = c.side === 'long';
  const crossed = r.state === 'crossed';
  const ck = crossKind(c), fe = farEntry(c), core = isCoreHolding(c.symbol);
  const risks: { text: string; tone: Tone; title?: string }[] = [];
  // the distance to liquidation is in the judgement line already; here the price and the leverage once
  if (ok(s.liq) && ok(s.liqDistPct)) risks.push({ text: `청산가 ${fmtPx(s.liq)}${ok(s.leverage) ? ` · ${x1(s.leverage)}x` : ''}${s.liqDistPct < 15 ? ` · ${pct(s.liqDistPct)} ${long ? '아래' : '위'}` : ''}`, tone: s.liqDistPct < 5 ? 'bad' : s.liqDistPct < 15 ? 'warn' : '' });
  else risks.push({ text: `청산가 없음${ok(s.leverage) ? ` · ${x1(s.leverage)}x` : ''}`, tone: '' });
  // the stale-SR warning is long and already a badge in the brief: one short badge here too, the full sentence in its tooltip
  for (const w of r.warnings) risks.push(/SR 스냅샷.*24시간/.test(w) ? { text: 'SR 오래됨 (제외)', tone: '', title: w } : { text: w, tone: /청산|무효화 선을 넘음/.test(w) ? 'bad' : 'warn' });
  // entry far past the current level on the position's side — a reading of the numbers, not a verdict on the entry
  if (fe) risks.push({ text: `먼 구간 진입 · ${fe.what} ${fmtPx(fe.level)} 에서 ${x1(fe.atr)} ATR ${long ? '위' : '아래'} 진입 · 현재 레벨 기준 · 추격 여부는 진입 당시 맥락으로`, tone: 'warn' });
  return (
    <div className="bn-cc" data-testid={`bn-coach-${c.symbol}`}>
      {core && <p className="bn-cc-core" data-testid="cc-core" title={CORE_TITLE}><b>핵심 보유 · 장기 보유 의도</b> <span className="tr-dim">· 오너 선언 · 아래 무효화·목표·사이징은 전술 참고값 · 보유 여부의 기준 아님</span></p>}
      <p className="bn-cc-judge" data-testid="cc-judgement"><span className="bn-cc-kicker" title="모델이 숫자를 읽어 붙인 라벨 · 확률·가능성 아님">모델 판단:</span> <b className={`bn-cc-word ${coachVerdict(c).tone}`} data-testid="cc-model-word">{coachVerdict(c).word}</b> {coachJudgement(c)}</p>
      <div className="bn-cc-rows">
        <Row k="관점 무효화" note="대응 기준 · 자동 손절 아님" id="cc-inval" cls={crossed || r.liqBeforeInvalidation ? 'bn-cc-bad' : ''}>
          {crossed ? <span><b data-testid="cc-crossed">이미 넘음</b><span className="tr-dim"> · 선 {px(r.invalidation)} · 마크 {px(c.mark)} ({long ? '선 아래' : '선 위'}) · 목표·사이징 없음</span>
              {ck && <span className={`bn-cc-sub ${ck === 'touch' ? 'warn' : 'bad'}`} data-testid="cc-cross-kind" title={ck === 'touch' ? TOUCH_TITLE : undefined}>{ck === 'touch'
                ? <>가장자리 터치 · 마크만 넘음 (진행 중 봉) · 마지막 4h 완성봉 종가 {px(l.lastClose)} 는 아직 선 {long ? '위' : '아래'} · 되찾기 가능 · 결정 전 단계</>
                : <>완성봉 종가 확인 · 마지막 4h 완성봉 종가 {px(l.lastClose)} 도 선 {long ? '아래' : '위'} · 이탈 확정</>}</span>}</span>
            : ok(r.invalidation) ? <span><b>{fmtPx(r.invalidation)}</b><span className="tr-dim"> · 마크 {long ? '아래' : '위'} · 4h 완성봉 종가 기준{ok(r.lossAtInvalidationUsdt) ? ` · 그 선까지 약 ${fmtUsdtAmount(r.lossAtInvalidationUsdt)} USDT 더 잃음` : ''}</span></span>
            : <span className="tr-dim">— 완성봉 기준 레벨 없음{l.candlesStale ? ' (캔들 오래됨)' : ''}</span>}
        </Row>
        <Row k="목표" note="가까운 순" id="cc-targets">
          {crossed ? <span className="tr-dim">— 무효화 선을 이미 넘어 두지 않음</span>
            : r.takeProfits.length ? <span>{r.takeProfits.slice(0, 2).map((t, i) => <span key={i} className="bn-cc-tp">목표{i + 1} <b>{fmtPx(t.price)}</b> <span className="tr-dim">(+{t.gainPct}%)</span></span>)}</span>
            : <span className="tr-dim">—</span>}
        </Row>
        <Row k="핵심 리스크" id="cc-risks">
          <ul className="bn-cc-list">{risks.map((w, i) => <li key={i} className={w.tone}>{w.title ? <span className="hs-badge bn-cc-badge" data-testid="cc-risk-sr-old" title={w.title}>{w.text}</span> : w.text}</li>)}</ul>
        </Row>
        <FdvRow f={f} />
      </div>
      <p className="bn-cc-src tr-dim" data-testid="cc-source">
        {f.sourceUrl ? <a href={f.sourceUrl} target="_blank" rel="noopener noreferrer nofollow">{f.sourceName ?? '출처'} ↗</a> : <span>{f.sourceName ?? 'FDV 출처 없음'}</span>}
        {f.fetchedAt ? ` ${kst(f.fetchedAt)} 읽음` : ''}
        {l.status === 'ok' ? ` · 4h 완성봉 ${l.closedCandles}개${l.candleSource ? ` (${l.candleSource})` : ''} ${kst(l.lastClosedAt)} 까지` : l.lastClosedAt ? ` · 마지막 완성봉 ${kst(l.lastClosedAt)}` : ''}
        {' · '}{l.validation}{example ? ' · 예시 데이터' : ''}
      </p>
      <details className="bn-cc-more" data-testid="cc-more">
        <summary>근거 보기</summary>
        <div className="bn-cc-rows">
          <Row k="추세 · 레벨" note={`${l.timeframe} 완성봉 · ${l.validation}`}>
            {l.status === 'ok' ? <>
              <span><b>{l.trend ? TREND_KO[l.trend] : '—'}</b>{l.trendBasis && <span className="tr-dim"> · {l.trendBasis}</span>}</span>
              <span>지지 {lvl(l.support)}</span><span>저항 {lvl(l.resistance)}</span>
              <span>ATR(14) {ok(l.atr) ? <><b>{fmtPx(l.atr)}</b><span className="tr-dim"> · 종가의 {pct(l.atrPct, 2)}</span></> : '—'}</span>
              <span className="bn-cc-sub">진행 중인 봉은 쓰지 않음{l.srSnapshotAt && !l.srStale ? ` · 트레이딩룸 SR 스냅샷 ${fmtKstFull(l.srSnapshotAt).slice(0, 10)} 포함` : ''}</span>
            </> : <span className="bn-cc-na">{l.candlesStale ? '캔들 오래됨 · 계산 중단' : '확인 불가'}{l.reason ? <span className="tr-dim"> · {l.reason}</span> : null}</span>}
            {l.srStale && l.srReference.length > 0 && <span><span className="hs-badge bn-cc-badge" data-testid="cc-sr-old" title={srOldTitle(l)}>SR 오래됨 (제외) · {l.srReference.length}개</span></span>}
          </Row>
          {r.invalidationBasis && <Row k="무효화 기준"><span>{r.invalidationBasis}{crossed ? ` (${ck === 'touch' ? '마크만 넘음 · 완성봉 종가는 아직 안쪽' : ck === 'closed' ? '완성봉 종가도 넘음' : '이미 넘음'})` : ' · 4h 완성봉 종가가 이 선을 넘으면'}</span></Row>}
          {r.takeProfits.length > 0 && !crossed && <Row k="목표 근거"><ul className="bn-cc-list">{r.takeProfits.slice(0, 2).map((t, i) => <li key={i}>목표{i + 1} {t.basis}</li>)}</ul></Row>}
          <Row k="계좌 1% 리스크 가정" id="cc-sizing">
            {r.sizing ? <span>{r.sizing.balanceBasis} {fmtUsdtAmount(r.sizing.balanceUsdt)} 의 {r.sizing.assumptionPct}% = {fmtUsdtAmount(r.sizing.riskUsdt)} USDT 를 마크→무효화 선 구간({fmtPx(r.sizing.perUnitUsdt)}/개)에서 잃는다고 가정하면 <b>{fmtQty(r.sizing.allowedQty)}</b> 까지 · 지금 수량 {fmtQty(r.sizing.currentQty)} 은 그 <b className={r.sizing.multiple > 1 ? 'neg' : ''}>{x1(r.sizing.multiple)}배</b><span className="bn-cc-sub">가정일 뿐 권고 아님 · 리스크 비율은 각자 정하는 값 · 계정 화면이 보고한 값만 사용</span></span>
              : <span className="tr-dim" data-testid="cc-sizing-none">— · {r.sizingReason ?? '계산 안 함'}</span>}
          </Row>
          <Row k="포지션 크기"><span><b>{fmtUsdtAmount(s.notionalUsdt)}</b> USDT{ok(s.sharePct) ? <span className="tr-dim"> · 전체의 {pct(s.sharePct)}</span> : null} · 수량 {fmtQty(c.qty)} · 진입 {px(c.entry)} → 마크 {px(c.mark)}</span></Row>
          <Row k="미보고 항목" id="cc-unreported"><span className="tr-dim">MAE(진입 후 최대 역행 폭) · 누적 펀딩 · 급반전(진입 직후 되돌림) — 계정 화면이 주지 않는 값 · 체결·펀딩 내역을 읽지 않아 표시 안 함 · 추정하지 않음</span></Row>
          {core && <Row k="보유 의도"><span>핵심 보유 (장기) · 이 카드의 무효화·목표는 전술 참고값 · 장기 보유 여부는 별개 판단 · 검증된 전략 주장 아님</span></Row>}
          {r.riskReduction.length > 0 && <Row k="리스크 줄이기 (선택지)"><ul className="bn-cc-list">{r.riskReduction.map((t, i) => <li key={i}>{t}</li>)}</ul></Row>}
          {r.ifWrong.length > 0 && <Row k={crossed ? '틀린 뒤의 선택지' : '틀렸을 때 대안'}><ul className="bn-cc-list">{r.ifWrong.map((t, i) => <li key={i}>{t}</li>)}</ul></Row>}
          <Row k="FDV 기준" id="cc-fdv-basis">
            <span>{f.fdvBasis ? supplyName[f.fdvBasis] : 'FDV 없음'}{ok(f.circulating) ? ` · 유통 ${fmtUsdCompact(f.circulating).replace('$', '')}개` : ''}{ok(f.totalSupply) ? ` · 총 ${fmtUsdCompact(f.totalSupply).replace('$', '')}개` : ''}{ok(f.ratio) ? '' : ' · 비율은 두 값이 같은 출처·같은 시각일 때만'}</span>
            <span className="bn-cc-sub">코인 식별: {f.identity ?? f.reason ?? '—'}{f.coinId ? ` · id ${f.coinId}` : ''}</span>
          </Row>
          <p className="tr-rule bn-cc-rule">{disclaimer}{example ? ' · 예시 데이터' : ''}</p>
        </div>
      </details>
    </div>
  );
}
