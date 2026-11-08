/**
 * 내 포지션 코칭 (내 바이낸스 보유분) card — the expandable detail under one position row. Distinct from the 연구소 tab
 * '포지션 코치 (연구소)' (the lab server's own page): this one is about the owner's own open Binance positions only.
 * First view: one brief Korean line (FDV · 비중 · 청산거리 · 무효화 선 상태, `coachBrief`) — in the row's <summary> while
 * collapsed and as a strip of four tiles once open. Under it, four nested disclosures, each with a one-line gist in its
 * own <summary>, in plain Korean:
 *   ① 코인 크기 (FDV · 유통 시총, source + fetched-at KST, 확인 불가 when unknown)
 *   ② 포지션 크기 (USDT notional, share of gross, leverage, liquidation distance)
 *   ③ 추세·지지·저항 (explicit 4h, COMPLETED candles only, ATR basis, always 미검증)
 *   ④ 이렇게 되면 (direction-aware conditionals: invalidation vs liquidation, profit zones, risk reduction, 틀렸을 때) — or,
 *      when the mark is already past the invalidation, 지금 상태 ('이미 무효화 선을 넘음'): a present state, no plan.
 * Stale inputs are named, never silently used: SR zones older than 24 h read '오래된 과거 레벨 (참고만, 계산 제외)' with their
 * date; stale candles stop the whole response block; the sizing line says why it is absent.
 * Nothing here is a control: the only interactive element is the <details> disclosure in the row, and the one link is
 * the public data source. Numbers are formatted here; all math lives in shared/binance-coach-math.ts on the server.
 */
import type { CoachFdv, CoachLevel, CoachLevels, CoachPosition, CoachResponse, CoachSize } from '../../../shared/binance-coach-types';
import { fmtPx, fmtQty } from '../../../shared/binance-coach-math';
import { fmtUsdtAmount } from '../../../shared/binance-notional';
import { fmtKstFull } from '../time';

const ok = (v: number | null | undefined): v is number => v !== null && v !== undefined && Number.isFinite(v);
const pct = (v: number | null | undefined, d = 1): string => (ok(v) ? `${v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}%` : '—');
const px = (v: number | null | undefined): string => (ok(v) ? fmtPx(v) : '—');
/** $1.23조 / $45.6억 / $1.2M … — big USD figures in Korean units, two or three significant digits. */
export function bigUsd(v: number | null | undefined): string {
  if (!ok(v)) return '—';
  const a = Math.abs(v);
  const f = (x: number, d: number) => x.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: d });
  if (a >= 1e12) return `$${f(a / 1e12, 2)}조`;
  if (a >= 1e8) return `$${f(a / 1e8, 1)}억`;
  if (a >= 1e4) return `$${f(a / 1e4, 1)}만`;
  return `$${f(a, 0)}`;
}
const supplyName: Record<NonNullable<CoachFdv['fdvBasis']>, string> = { source: '출처 FDV 값 그대로', price_x_total_supply: '가격 × 총 공급량(total supply) 계산', price_x_max_supply: '가격 × 최대 공급량(max supply) 계산' };
const TREND = { up: ['상승 쪽', 'pos'], down: ['하락 쪽', 'neg'], flat: ['뚜렷한 방향 없음', ''] } as const;

/** One item of the brief line: label, value and a tone ('' · 'warn' · 'bad'). */
export interface CoachBriefItem { k: string; v: string; tone: '' | 'warn' | 'bad' }

/**
 * The one-line 요약 of a card — the four things to know before opening anything: FDV, 비중 (share of the gross), 청산거리 and
 * the state of the 무효화 선 (ahead by how much / already crossed / none). Plain Korean, short, no advice.
 */
export function coachBrief(c: CoachPosition): CoachBriefItem[] {
  const f = c.fdv, sz = c.size, r = c.response, l = c.levels;
  const fdv: CoachBriefItem = f.status === 'ok' && ok(f.fdvUsd) ? { k: 'FDV', v: bigUsd(f.fdvUsd), tone: f.stale ? 'warn' : '' } : { k: 'FDV', v: '확인 불가', tone: 'warn' };
  const share: CoachBriefItem = { k: '비중', v: ok(sz.sharePct) ? pct(sz.sharePct) : '—', tone: '' };
  const liq: CoachBriefItem = ok(sz.liq) && ok(sz.liqDistPct) ? { k: '청산까지', v: pct(sz.liqDistPct), tone: sz.liqDistPct < 5 ? 'bad' : sz.liqDistPct < 15 ? 'warn' : '' } : { k: '청산가', v: '없음', tone: '' };
  const inv: CoachBriefItem = r.state === 'crossed' ? { k: '무효화 선', v: '이미 넘음', tone: 'bad' }
    : r.state === 'planned' && ok(r.invalidationDistPct) ? { k: '무효화 선까지', v: `${pct(r.invalidationDistPct)} (${c.side === 'long' ? '아래' : '위'})`, tone: r.liqBeforeInvalidation ? 'bad' : '' }
    : l.candlesStale ? { k: '무효화 선', v: '없음 · 캔들 오래됨', tone: 'warn' } : { k: '무효화 선', v: '없음', tone: 'warn' };
  return [fdv, share, liq, inv];
}

/** The brief as one inline line (for the row's <summary>): `FDV $1.62조 · 비중 48.4% · 청산까지 45.8% · 무효화 선까지 4.4% (아래)`. */
export function CoachBrief({ c }: { c: CoachPosition }) {
  return <span className="bn-cc-brief" data-testid="cc-brief">{coachBrief(c).map((b, i) => <span key={i} className={`bn-cc-bi${b.tone ? ` ${b.tone}` : ''}`}>{b.k} <b>{b.v}</b></span>)}</span>;
}

/** The brief as four tiles — the first thing seen once the row is open. */
function BriefStrip({ c }: { c: CoachPosition }) {
  return <div className="bn-cc-strip" data-testid="cc-strip">{coachBrief(c).map((b, i) => <div key={i} className={`bn-cc-tile${b.tone ? ` ${b.tone}` : ''}`}><span className="bn-cc-k">{b.k}</span><b>{b.v}</b></div>)}</div>;
}

/** One nested disclosure: title (+ dim note / badge) and a one-line gist in the summary, the rows under it. */
function Sec({ id, title, note, badge, gist, cls, children }: { id: string; title: string; note?: React.ReactNode; badge?: React.ReactNode; gist: React.ReactNode; cls?: string; children: React.ReactNode }) {
  return (
    <details className={`bn-cc-blk${cls ? ` ${cls}` : ''}`} data-testid={id}>
      <summary><h5>{title}{note && <span className="tr-dim">{note}</span>}{badge}</h5><span className="bn-cc-gist">{gist}</span></summary>
      {children}
    </details>
  );
}

function Row({ k, children, cls }: { k: string; children: React.ReactNode; cls?: string }) {
  return <div className={`bn-cc-row${cls ? ` ${cls}` : ''}`}><span className="bn-cc-k">{k}</span><span className="bn-cc-v">{children}</span></div>;
}

function Fdv({ f, example }: { f: CoachFdv; example: boolean }) {
  const multi = f.multiplier !== 1 ? ` · ${f.multiplier.toLocaleString('en-US')}배 묶음 계약 → 코인 1개 기준으로 봄` : '';
  if (f.status !== 'ok') {
    return (
      <Sec id="cc-fdv" title="코인 크기" note={<> {f.base}{multi}</>} gist={<><span className="bn-cc-na">FDV 확인 불가</span>{f.reason ? ` · ${f.reason}` : ''}</>}>
        <Row k="FDV · 유통 시총"><b className="bn-cc-na">확인 불가</b>{f.reason ? <span className="tr-dim"> · {f.reason}</span> : null}</Row>
        {f.sourceUrl && <Row k="출처"><a href={f.sourceUrl} target="_blank" rel="noopener noreferrer nofollow">{f.sourceName ?? '출처'} ↗</a></Row>}
      </Sec>
    );
  }
  const gist = `FDV ${bigUsd(f.fdvUsd)} · 시총 ${bigUsd(f.mcapUsd)}${ok(f.ratio) ? ` · ${f.ratio.toLocaleString('en-US', { maximumFractionDigits: 2 })}배` : ''}${f.stale ? ' · 오래된 값' : ''}`;
  return (
    <Sec id="cc-fdv" title="코인 크기" note={<> {f.coinName ?? f.base}{multi}</>} gist={gist}>
      <Row k="FDV (완전 희석 가치)"><b>{bigUsd(f.fdvUsd)}</b>{f.fdvBasis && <span className="tr-dim"> · {supplyName[f.fdvBasis]}</span>}{!ok(f.fdvUsd) && <span className="tr-dim"> · 확인 불가</span>}</Row>
      <Row k="유통 시총"><b>{bigUsd(f.mcapUsd)}</b>{ok(f.circulating) && <span className="tr-dim"> · 유통 {bigUsd(f.circulating).replace('$', '')}개</span>}</Row>
      <Row k="FDV ÷ 시총">{ok(f.ratio) ? <><b>{f.ratio.toLocaleString('en-US', { maximumFractionDigits: 2 })}배</b><span className="tr-dim"> · {f.ratio > 1.5 ? '아직 풀리지 않은 물량이 많은 편' : '대부분 이미 유통 중'}</span></> : <span className="tr-dim">— (두 값이 같은 출처·같은 시각일 때만 계산)</span>}</Row>
      <Row k="출처" cls="bn-cc-src">
        {f.sourceUrl ? <a href={f.sourceUrl} target="_blank" rel="noopener noreferrer nofollow">{f.sourceName ?? '출처'} ↗</a> : <span>{f.sourceName ?? '—'}</span>}
        <span className="tr-dim"> · {f.fetchedAt ? `${fmtKstFull(f.fetchedAt)} 읽음` : '시각 없음'}</span>
        {f.stale && <span className="hs-badge bn-cc-stale" data-testid="cc-fdv-stale">오래된 값</span>}
        {example && <span className="hs-badge">예시</span>}
      </Row>
    </Sec>
  );
}

function Size({ s, side }: { s: CoachSize; side: 'long' | 'short' }) {
  const gist = `${fmtUsdtAmount(s.notionalUsdt)} USDT${ok(s.sharePct) ? ` · 전체의 ${pct(s.sharePct)}` : ''}${ok(s.leverage) ? ` · ${s.leverage.toLocaleString('en-US', { maximumFractionDigits: 1 })}x` : ''} · ${ok(s.liq) ? `청산까지 ${pct(s.liqDistPct)}` : '청산가 없음'}`;
  return (
    <Sec id="cc-size" title="포지션 크기" gist={gist}>
      <Row k="포지션 금액 (USDT)"><b>{fmtUsdtAmount(s.notionalUsdt)}</b>{ok(s.sharePct) && <span className="tr-dim"> · 전체 포지션의 <b>{pct(s.sharePct)}</b></span>}</Row>
      <Row k="레버리지">{ok(s.leverage) ? <b>{s.leverage.toLocaleString('en-US', { maximumFractionDigits: 1 })}x</b> : '—'}</Row>
      <Row k="청산까지">{ok(s.liq) ? <><b>{pct(s.liqDistPct)}</b><span className="tr-dim"> · 청산가 {px(s.liq)} ({side === 'long' ? '아래' : '위'}쪽)</span></> : <span className="tr-dim">청산가 없음</span>}</Row>
    </Sec>
  );
}

const lvl = (l: CoachLevel | null) => (l ? <><b>{fmtPx(l.price)}</b><span className="tr-dim"> · {l.basis}</span></> : <span className="tr-dim">—</span>);

/** Stale SR zones: shown for reference only, with the snapshot date, never part of the action figures. */
function SrReference({ l }: { l: CoachLevels }) {
  if (!l.srStale || !l.srReference.length) return null;
  const date = l.srSnapshotAt ? fmtKstFull(l.srSnapshotAt).slice(0, 10) : '날짜 없음';
  return (
    <Row k="트레이딩룸 SR" cls="bn-cc-old">
      <span><b className="bn-cc-na">오래된 과거 레벨 (참고만, 계산 제외)</b><span className="tr-dim"> · {date} 스냅샷 · 24시간 넘음</span></span>
      <ul className="bn-cc-list tr-dim" data-testid="cc-sr-old">{l.srReference.map((z, i) => <li key={i}>{fmtPx(z.price)} · {z.basis.replace(`${'오래된 과거 레벨 (참고만, 계산 제외)'} · `, '')}</li>)}</ul>
    </Row>
  );
}

function Levels({ l }: { l: CoachLevels }) {
  if (l.status !== 'ok') {
    return (
      <Sec id="cc-levels" title="추세 · 지지 · 저항" note={<> {l.timeframe} 완성봉</>} badge={<span className="hs-badge">미검증</span>} gist={<span className="bn-cc-na">{l.candlesStale ? '캔들 오래됨 · 계산 중단' : '확인 불가'}</span>}>
        <Row k="상태"><b className="bn-cc-na">{l.candlesStale ? '캔들 오래됨 · 계산 중단' : '확인 불가'}</b>{l.reason && <span className="tr-dim"> · {l.reason}</span>}</Row>
        {l.candlesStale && l.lastClosedAt && <Row k="마지막 완성봉" cls="bn-cc-src"><span className="tr-dim">{fmtKstFull(l.lastClosedAt)} 시작 봉 · 그 뒤 완성봉이 들어오지 않아 무효화·목표·사이징 없음</span></Row>}
        <SrReference l={l} />
      </Sec>
    );
  }
  const [tText, tCls] = l.trend ? TREND[l.trend] : ['—', ''];
  const gist = `추세 ${tText} · 지지 ${l.support ? fmtPx(l.support.price) : '—'} · 저항 ${l.resistance ? fmtPx(l.resistance.price) : '—'}${ok(l.atr) ? ` · ATR ${pct(l.atrPct, 2)}` : ''}`;
  return (
    <Sec id="cc-levels" title="추세 · 지지 · 저항" note={<> {l.timeframe} 완성봉 {l.closedCandles}개{l.candleSource ? ` · ${l.candleSource}` : ''}</>} badge={<span className="hs-badge">{l.validation}</span>} gist={gist}>
      <Row k={`추세 (${l.timeframe})`}><b className={tCls}>{tText}</b>{l.trendBasis && <span className="tr-dim"> · {l.trendBasis}</span>}</Row>
      <Row k="가까운 지지">{lvl(l.support)}</Row>
      <Row k="가까운 저항">{lvl(l.resistance)}</Row>
      <Row k={`ATR(14, ${l.timeframe})`}>{ok(l.atr) ? <><b>{fmtPx(l.atr)}</b><span className="tr-dim"> · 마지막 종가의 {pct(l.atrPct, 2)} · 한 봉이 보통 움직이는 폭</span></> : '—'}</Row>
      <Row k="마지막 완성봉" cls="bn-cc-src"><span className="tr-dim">{l.lastClosedAt ? `${fmtKstFull(l.lastClosedAt)} 시작 봉까지` : '—'} · 진행 중인 봉은 쓰지 않음{l.srSnapshotAt && !l.srStale ? ` · 트레이딩룸 SR 스냅샷 ${fmtKstFull(l.srSnapshotAt).slice(0, 10)} (24시간 이내, 계산 포함)` : ''}</span></Row>
      <SrReference l={l} />
    </Sec>
  );
}

function Response({ r, side, qty, mark }: { r: CoachResponse; side: 'long' | 'short'; qty: number; mark: number | null }) {
  const dir = side === 'long' ? '아래로' : '위로';
  const crossed = r.state === 'crossed';
  const gist = crossed ? <span className="bn-cc-na">이미 무효화 선을 넘음 · 목표·사이징 없음</span>
    : ok(r.invalidation) ? `무효화 선 ${fmtPx(r.invalidation)} (마크에서 ${dir} ${pct(r.invalidationDistPct)})${r.liqBeforeInvalidation ? ' · 청산가가 먼저' : ''} · 목표 ${r.takeProfits.length}곳 · 1% 사이징 ${r.sizing ? '계산함' : '생략'}`
    : <span className="bn-cc-na">무효화 선 없음 (완성봉 기준 레벨 없음)</span>;
  return (
    <Sec id="cc-response" cls="bn-cc-resp" title={crossed ? '지금 상태' : '이렇게 되면'} note={<> {side === 'long' ? '롱' : '숏'} 기준 · {crossed ? '현재 상태 서술 · 계획 아님' : '조건문'} · 확률 아님</>} gist={gist}>
      {r.warnings.length > 0 && <ul className="tr-warns bn-cc-warns" data-testid="cc-warnings">{r.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>}
      {crossed ? (
        <Row k="무효화 선" cls="bn-cc-bad">
          <b data-testid="cc-crossed">이미 무효화 선을 넘음 (지금 상태)</b>
          <span className="tr-dim">선 {px(r.invalidation)} · 마크 {px(mark)} ({side === 'long' ? '선 아래' : '선 위'}) · 목표 구간·사이징은 선이 앞에 있을 때만 계산</span>
          {r.invalidationBasis && <span className="bn-cc-sub">원래 기준: {r.invalidationBasis}</span>}
        </Row>
      ) : (
        <Row k="가설이 틀리는 선" cls={r.liqBeforeInvalidation ? 'bn-cc-bad' : ''}>
          {ok(r.invalidation) ? (
            <><b>{fmtPx(r.invalidation)}</b><span className="tr-dim"> · 마크에서 {dir} {pct(r.invalidationDistPct)}{ok(r.invalidationDistAtr) ? ` (${r.invalidationDistAtr.toLocaleString('en-US', { maximumFractionDigits: 1 })} ATR)` : ''}</span>
              {r.invalidationBasis && <span className="bn-cc-sub">{r.invalidationBasis} · 4h 완성봉 종가가 이 선을 넘으면</span>}
              {ok(r.lossAtInvalidationUsdt) && <span className="bn-cc-sub">마크에서 이 선까지 더 잃는 금액 약 <b>{fmtUsdtAmount(r.lossAtInvalidationUsdt)}</b> ({fmtQty(qty)} 기준 · 진입가 손익과 별개)</span>}
            </>
          ) : <span className="tr-dim">— (완성봉 기준 레벨 없음)</span>}
        </Row>
      )}
      {r.liqBeforeInvalidation === true && <Row k="주의" cls="bn-cc-bad"><b>청산가가 이 선보다 먼저 옴</b><span className="tr-dim"> · 가설이 틀렸다고 확인되기 전에 포지션이 강제 청산될 수 있는 구조</span></Row>}
      {r.sizing ? (
        <Row k={`계좌 ${r.sizing.assumptionPct}% 리스크 가정`}>
          <span>{r.sizing.balanceBasis} {fmtUsdtAmount(r.sizing.balanceUsdt)} 의 {r.sizing.assumptionPct}% = {fmtUsdtAmount(r.sizing.riskUsdt)} 를 마크→위 선 구간({fmtPx(r.sizing.perUnitUsdt)}/개)에서 잃는다고 가정하면 <b>{fmtQty(r.sizing.allowedQty)}</b> 까지 · 지금 수량 {fmtQty(r.sizing.currentQty)} 은 그 <b className={r.sizing.multiple > 1 ? 'neg' : ''}>{r.sizing.multiple.toLocaleString('en-US', { maximumFractionDigits: 1 })}배</b></span>
          <span className="bn-cc-sub">가정일 뿐 권고 아님 · 리스크 비율은 각자 정하는 값 · 계정 화면이 보고한 값만 사용</span>
        </Row>
      ) : (
        <Row k="계좌 1% 리스크 가정"><span className="tr-dim" data-testid="cc-sizing-none">— · {r.sizingReason ?? '계산 안 함'}</span></Row>
      )}
      <Row k="이익 실현 구간">
        {crossed ? <span className="tr-dim">— (무효화 선을 이미 넘어 목표 구간을 두지 않음)</span> : r.takeProfits.length ? <ul className="bn-cc-list">{r.takeProfits.map((t, i) => <li key={i}><b>{fmtPx(t.price)}</b> (+{t.gainPct}%) <span className="tr-dim">· {t.basis}</span></li>)}</ul> : <span className="tr-dim">—</span>}
      </Row>
      <Row k="리스크 줄이기 (선택지)">{r.riskReduction.length ? <ul className="bn-cc-list">{r.riskReduction.map((t, i) => <li key={i}>{t}</li>)}</ul> : <span className="tr-dim">—</span>}</Row>
      <Row k={crossed ? '틀린 뒤의 선택지' : '틀렸을 때 대안'}>{r.ifWrong.length ? <ul className="bn-cc-list">{r.ifWrong.map((t, i) => <li key={i}>{t}</li>)}</ul> : <span className="tr-dim">—</span>}</Row>
    </Sec>
  );
}

export function CoachCard({ c, example, disclaimer }: { c: CoachPosition; example: boolean; disclaimer: string }) {
  return (
    <div className="bn-cc" data-testid={`bn-coach-${c.symbol}`}>
      <BriefStrip c={c} />
      <div className="bn-cc-grid">
        <Fdv f={c.fdv} example={example} />
        <Size s={c.size} side={c.side} />
        <Levels l={c.levels} />
        <Response r={c.response} side={c.side} qty={c.qty} mark={c.mark} />
      </div>
      <p className="tr-rule bn-cc-rule">{disclaimer}{example ? ' · 예시 데이터' : ''}</p>
    </div>
  );
}
