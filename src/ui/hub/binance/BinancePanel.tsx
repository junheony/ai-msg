/**
 * Trading room · 내 바이낸스: the owner's own Binance account (USDⓈ-M futures + spot) through a READ-ONLY key held by
 * MSG's server (`GET /api/hub/binance`, src/server/hub/binanceAccount.ts). Its own section — never mixed into or summed
 * with the bots' workstream cards. Nothing here can act: no button, no order, no cancel. The one disclosure (최근 체결)
 * only unfolds a read-only list.
 *
 * The total is the futures wallet plus spot dollar stablecoins (1:1); every other coin is shown as an amount, never
 * priced. Positions closer than 10% to their liquidation price are flagged.
 *
 * 포지션 금액 (USDT) is each position's exposure — |notional| from Binance, else |qty| × mark (shared/binance-notional.ts) —
 * never leveraged and not a margin figure; the summary adds them up gross (longs + shorts), apart from 총 자산 / 증거금.
 * USDT-quoted symbols only: a USDC / FDUSD / coin-M position is '—' there (its native amount sits in the sub-text with its
 * own quote label), is never converted 1:1, and is counted as excluded in the total's note. The spot total above
 * (서버 쪽 stableTotal) is a different, preexisting figure and is not touched by this.
 */
import { Fragment, useState } from 'react';
import type { BinanceAccountView, BinanceData, BinanceFill, BinanceOrder, BinancePosition } from '../../../shared/binance-types';
import { fmtUsdtAmount, grossPositionNotionalUsdt, isUsdtQuoted, nativeAmountLabel, orderNotionalNative, orderNotionalUsdt, positionNotionalNative, positionNotionalUsdt, quoteAssetOf } from '../../../shared/binance-notional';
import { fmtKstFull, relTime, untilTime } from '../time';
import type { BinanceFeed } from './api';
import type { BinanceCoachFeed } from './coachApi';
import { CoachBrief, CoachCard } from './CoachCard';
import type { BinanceCoachView, CoachPosition } from '../../../shared/binance-coach-types';
import { isCoreHolding } from '../../../shared/binance-coach-types';
import './binance.css';

/** Below this distance to the liquidation price (%) a position is flagged; below half of it, red. */
export const LIQ_WARN_PCT = 10;
/** The server's not-read-only reason starts with this sentence; the band shows it once as the title, then the rest. */
const NOT_READ_ONLY_TITLE = "읽기 전용 키가 아님 — 바이낸스에서 '읽기'만 켠 키로 바꿔 주세요";
const notroFlags = (reason: string | null) => {
  const rest = (reason ?? '').replace(NOT_READ_ONLY_TITLE, '').trim();
  return rest ? ` · ${rest.replace(/^\((.*)\)$/, '$1')}` : '';
};

const ok = (v: number | null | undefined): v is number => v !== null && v !== undefined && Number.isFinite(v);
const fmt = (v: number | null | undefined, d = 2): string => (ok(v) ? v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—');
const usd = (v: number | null | undefined): string => (ok(v) ? `${v < 0 ? '-' : ''}$${fmt(Math.abs(v))}` : '—');
const sUsd = (v: number | null | undefined): string => (ok(v) ? `${v > 0 ? '+' : v < 0 ? '-' : ''}$${fmt(Math.abs(v))}` : '—');
const pct = (v: number | null | undefined, d = 1): string => (ok(v) ? `${fmt(v, d)}%` : '—');
const sPct = (v: number | null | undefined): string => (ok(v) ? `${v > 0 ? '+' : ''}${fmt(v, 2)}%` : '—');
const qty = (v: number | null | undefined): string => (ok(v) ? v.toLocaleString('en-US', { maximumFractionDigits: 6 }) : '—');
const px = (v: number | null | undefined): string => (ok(v) ? (Math.abs(v) >= 1000 ? fmt(v, 1) : Math.abs(v) >= 10 ? fmt(v, 2) : fmt(v, 4)) : '—');
const tone = (v: number | null | undefined): string => (!ok(v) || v === 0 ? '' : v > 0 ? 'pos' : 'neg');
const kst = (iso: string | null): string => (iso ? fmtKstFull(iso).slice(5) : '—');
const liqTone = (d: number | null): string => (!ok(d) ? '' : d < LIQ_WARN_PCT / 2 ? 'bad' : d < LIQ_WARN_PCT ? 'warn' : '');
const SIDE = { long: '롱', short: '숏' } as const;
const DIR: Record<string, string> = { BUY: '매수', SELL: '매도' };
const TYPE: Record<string, string> = { LIMIT: '지정가', MARKET: '시장가', STOP: '스탑 지정가', STOP_MARKET: '스탑 시장가', TAKE_PROFIT: '익절 지정가', TAKE_PROFIT_MARKET: '익절 시장가', TRAILING_STOP_MARKET: '트레일링', LIMIT_MAKER: '지정가(메이커)', STOP_LOSS_LIMIT: '스탑 지정가', TAKE_PROFIT_LIMIT: '익절 지정가' };

const Band = ({ cls, title, children, alert, testid }: { cls: string; title: string; children?: React.ReactNode; alert?: boolean; testid: string }) => (
  <div className={`tr-band ${cls}`} role={alert ? 'alert' : 'status'} data-testid={testid}><b>{title}</b>{children && <span> · {children}</span>}</div>
);

/** Where the key goes, three lines. */
const Setup = ({ path }: { path: string }) => (
  <ol className="bn-setup" data-testid="bn-setup">
    <li>바이낸스 → API 관리에서 새 키를 만들고 <b>'읽기'(Enable Reading)만</b> 켭니다. 거래·출금·이체는 모두 끈 채로, <b>IP 제한</b>에 이 서버 IP 를 넣어 주세요.</li>
    <li>이 서버의 <code>{path}</code> 파일에 두 줄을 적습니다: <code>BINANCE_API_KEY=…</code> · <code>BINANCE_API_SECRET=…</code></li>
    <li>본인만 읽게 권한을 바꿉니다: <code>chmod 600 {path}</code> — 1분 안에 이 칸이 채워집니다.</li>
  </ol>
);

function Tile({ k, v, sub, cls, testid }: { k: string; v: React.ReactNode; sub?: React.ReactNode; cls?: string; testid?: string }) {
  return <div className={`tr-mi bn-mi ${cls ?? ''}`} data-testid={testid}><span className="k">{k}</span><b>{v}</b>{sub && <small>{sub}</small>}</div>;
}

/** Tooltip for the two USDT amount cells: the rule, and for a non-USDT symbol why it is '—'. */
const amtTitle = (symbol: string): string => (isUsdtQuoted(symbol) ? '|수량| × 마크 가격 (USDT) · 레버리지·증거금 아님' : `${quoteAssetOf(symbol) ?? '알 수 없는'} 마켓 · USDT로 환산·합산 안 함`);
/** The native amount of a non-USDT symbol under the '—', with its own quote asset ("5,000.00 USDC"); nothing for USDT. */
const Native = ({ label }: { label: string | null }) => (label ? <small className="bn-native" data-testid="bn-amt-native" title="해당 마켓 기준 금액 · USDT 합계에 넣지 않음">{label} · 합산 안 함</small> : null);

function Summary({ d }: { d: BinanceData }) {
  const s = d.summary;
  const risk = s.riskiest;
  const fw = d.futures?.balance ?? null, st = d.spot?.stableTotal ?? null;
  const used = s.marginUsedPct;
  const gross = grossPositionNotionalUsdt(d.positions);
  // USDT 마켓 포지션만 더한다; 빠진 것(USDT 아닌 quote, 가격 모름)은 개수로 알린다
  const excluded = gross.excluded ? ` · 제외 ${gross.excluded}개 (${[gross.nonUsdt ? `USDT 아님 ${gross.nonUsdt}` : '', gross.unpriced ? `가격 모름 ${gross.unpriced}` : ''].filter(Boolean).join(' · ')})` : '';
  const grossSub = d.positions.length === 0 ? '열린 포지션 없음' : gross.total === null ? `USDT 마켓만 · 합산할 포지션 없음${excluded}` : `USDT 마켓만 · ${gross.counted}개 합산 · 롱+숏 · 레버리지·증거금 아님${excluded}`;
  return (
    <>
      <p className="bn-line" data-testid="bn-summary">
        <span>총 자산 <b>{usd(s.totalUsdt)}</b></span>
        <span>미실현 <b className={tone(s.unrealized)}>{sUsd(s.unrealized)}</b></span>
        <span>증거금 <b>{pct(used)}</b></span>
        <span>포지션 <b>{s.positions}</b></span>
        <span>총 포지션 금액 (USDT 마켓만) <b data-testid="bn-gross-line">{fmtUsdtAmount(gross.total)}</b></span>
        <span>미체결 <b>{s.openOrders}</b></span>
        {risk && <span>가장 위험 <b className={liqTone(risk.liqDistPct)}>{risk.symbol} {SIDE[risk.side]} {pct(risk.liqDistPct)}</b></span>}
      </p>
      <div className="tr-mini bn-tiles" data-testid="bn-tiles">
        <Tile k="총 자산 (USDT 환산)" v={usd(s.totalUsdt)} sub={<>선물 지갑 {usd(fw)} + 현물 스테이블 {usd(st)}{s.otherCoins ? ` · 다른 코인 ${s.otherCoins}종 환산 안 함` : ''}</>} testid="bn-total" />
        <Tile k="미실현 손익" v={sUsd(s.unrealized)} cls={s.unrealized === null || s.unrealized === 0 ? '' : s.unrealized > 0 ? 'ok' : 'bad'} sub={d.futures ? `증거금 잔고 ${usd(d.futures.marginBalance)}` : '선물 계정 못 읽음'} testid="bn-upnl" />
        <Tile k="사용 증거금 비율" v={pct(used)} cls={!ok(used) ? '' : used >= 80 ? 'bad' : used >= 50 ? 'warn' : ''} sub={d.futures ? `개시 ${usd(d.futures.initialMargin)} · 가용 ${usd(d.futures.available)}` : undefined} />
        <Tile k="포지션" v={s.positions} sub="USDⓈ-M 선물" />
        <Tile k="총 포지션 금액 (USDT)" v={fmtUsdtAmount(gross.total)} sub={grossSub} testid="bn-gross" />
        <Tile k="미체결 주문" v={s.openOrders} sub={`선물 ${d.orders.filter((o) => o.market === 'futures').length} · 현물 ${d.orders.filter((o) => o.market === 'spot').length}`} />
        <Tile k="가장 위험한 포지션" v={risk ? `${risk.symbol} ${SIDE[risk.side]}` : '—'} cls={risk ? liqTone(risk.liqDistPct) : ''} sub={risk ? `청산가까지 ${pct(risk.liqDistPct)}` : '청산가 있는 포지션 없음'} testid="bn-risk" />
      </div>
      {d.spot && d.spot.others.length > 0 && (
        <p className="tr-rule bn-coins" data-testid="bn-coins">현물 다른 코인 (개수만 · 시세 환산 안 함): {d.spot.others.map((c) => `${c.asset} ${qty(c.total)}`).join(' · ')}</p>
      )}
    </>
  );
}

/** One positions table (the whole list, or one group of it). */
function PosTable({ rows, label, cards, open, toggle, cv }: { rows: BinancePosition[]; label: string; cards: Map<string, CoachPosition>; open: Record<string, boolean>; toggle: (k: string) => void; cv: BinanceCoachView | null }) {
  return (
    <table className="t tr-t bn-t" aria-label={label}>
      <thead><tr><th>심볼</th><th>방향</th><th className="n">수량</th><th className="n" title="USDT 마켓만 · USDC·FDUSD·코인마진 등은 — (환산 안 함)">포지션 금액 (USDT)</th><th className="n">진입 → 마크</th><th className="n">미실현 (ROE)</th><th className="n">레버리지</th><th className="n">청산가 · 거리</th></tr></thead>
      <tbody>
        {rows.map((p) => {
          const lt = liqTone(p.liqDistPct);
          const key = `${p.symbol}-${p.side}`;
          const card = cards.get(key);
          const isOpen = !!card && !!open[key];
          return (
            <Fragment key={key}>
            <tr className={`${lt ? `bn-risk-${lt}` : ''}${card ? ' bn-has-coach' : ''}${isOpen ? ' bn-coach-open' : ''}`} data-testid={`bn-pos-${p.symbol}`} onClick={card ? () => toggle(key) : undefined} aria-expanded={card ? isOpen : undefined} title={card ? (isOpen ? '내 포지션 코칭 닫기' : '내 포지션 코칭 열기') : undefined}>
              <td data-k="심볼"><b>{p.symbol}</b>{p.marginType && <span className="tr-dim"> {p.marginType === 'cross' ? '교차' : '격리'}</span>}</td>
              <td data-k="방향" className={p.side === 'long' ? 'pos' : 'neg'}>{SIDE[p.side]}</td>
              <td data-k="수량" className="n">{qty(p.qty)}</td>
              <td data-k="포지션 금액 (USDT)" className="n bn-amt" title={amtTitle(p.symbol)}><span data-testid="bn-pos-amt">{fmtUsdtAmount(positionNotionalUsdt(p))}</span><Native label={nativeAmountLabel(p.symbol, positionNotionalNative(p))} /></td>
              <td data-k="진입 → 마크" className="n">{px(p.entry)} → {px(p.mark)}</td>
              <td data-k="미실현" className={`n ${tone(p.upnl)}`}>{sUsd(p.upnl)} <span className="bn-roe">({sPct(p.roePct)})</span></td>
              <td data-k="레버리지" className="n" title={p.leverageDerived ? '명목가 ÷ 개시 증거금으로 계산' : undefined}>{ok(p.leverage) ? `${fmt(p.leverage, Number.isInteger(p.leverage) ? 0 : 1)}x` : '—'}</td>
              <td data-k="청산가 · 거리" className={`n ${lt ? `bn-${lt}` : ''}`}>{p.liq === null ? <span className="tr-dim">없음</span> : <>{px(p.liq)} · <b>{pct(p.liqDistPct)}</b></>}</td>
            </tr>
            {card && (
              <tr className={`bn-coach-row${isOpen ? ' bn-coach-open' : ''}`} data-testid={`bn-coach-row-${p.symbol}`}>
                <td colSpan={8}>
                  <div className="bn-coach">
                    <button type="button" className="bn-coach-toggle" aria-expanded={isOpen} aria-controls={`bn-coach-${p.symbol}-${p.side}`} onClick={() => toggle(key)} data-testid={`bn-coach-toggle-${p.symbol}`}>
                      <span className="bn-coach-head"><span className="bn-coach-label">내 포지션 코칭</span><span className="tr-dim">{p.symbol} {SIDE[p.side]}</span></span>
                      <CoachBrief c={card} example={cv!.example} />
                    </button>
                    {isOpen && <div id={`bn-coach-${p.symbol}-${p.side}`}><CoachCard c={card} example={cv!.example} disclaimer={cv!.disclaimer} /></div>}
                  </div>
                </td>
              </tr>
            )}
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}

/**
 * The positions table, plus — when the coach feed has a card for a symbol — one extra full-width row under it holding the
 * 내 포지션 코칭 block. ONE click opens it: the position row itself or the coach row's single toggle (a button that only
 * shows / hides what is already on the page; nothing here acts on the account). Without coach data the table is exactly
 * as before; owner-declared 핵심 보유 (ARIA/YGG/ELSA) get their own group above the 전술 ones. `coach` is optional so the panel can be used without the feature.
 */
function Positions({ ps, coach }: { ps: BinancePosition[]; coach?: BinanceCoachFeed }) {
  const cv = coach?.view ?? null;
  const cards = new Map<string, CoachPosition>((cv?.positions ?? []).map((c) => [`${c.symbol}-${c.side}`, c]));
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const toggle = (k: string) => setOpen((o) => ({ ...o, [k]: !o[k] }));
  const coachNote = cv ? (cv.example ? '내 포지션 코칭 · 예시 데이터' : '내 포지션 코칭 · 줄을 누르면 열림') : coach?.error ? '내 포지션 코칭 · 불러오지 못함' : coach?.loading ? '내 포지션 코칭 · 계산 중…' : '';
  // owner-declared core holdings (long-hold intent) are listed apart from the tactical positions; same table, same numbers
  const core = ps.filter((p) => isCoreHolding(p.symbol)), tactical = ps.filter((p) => !isCoreHolding(p.symbol));
  const tableProps = { cards, open, toggle, cv };
  return (
    <div className="bn-block" data-testid="bn-positions">
      <h4 className="bn-h">포지션 <span className="tr-dim">{ps.length ? `${ps.length}개 · ${core.length ? `핵심 보유 ${core.length}개 · 전술 ${tactical.length}개 · 각각 ` : ''}청산가 가까운 순` : ''}{coachNote ? ` · ${coachNote}` : ''}</span></h4>
      {coach?.error && ps.length > 0 && <p className="tr-rule" data-testid="bn-coach-error">내 포지션 코칭을 불러오지 못함 · {coach.error} · 표는 그대로</p>}
      {/* what the per-row block is — and what it is not: the 연구소 tab '포지션 코치 (연구소)' is the lab server's own page */}
      {cv && cards.size > 0 && ps.length > 0 && <p className="tr-rule bn-coach-note" data-testid="bn-coach-note"><b>내 포지션 코칭 (내 바이낸스 보유분)</b> · 포지션 줄을 한 번 누르면 판단 · 관점 무효화 · 목표 · 리스크 · FDV 가 열림 · 읽기 전용 · 연구소 탭 '포지션 코치 (연구소)' 와는 별개</p>}
      {ps.length === 0 ? <div className="sec-empty">열린 선물 포지션 없음</div>
        : core.length === 0 ? <PosTable rows={ps} label="내 선물 포지션" {...tableProps} />
        : (
          <>
            <div className="bn-group" data-testid="bn-pos-core">
              <h5 className="bn-group-h">핵심 보유 <span className="tr-dim">{core.length}개 · 장기 보유 의도 (오너 선언 2026-11-09) · 코칭의 무효화·목표는 전술 참고값</span></h5>
              <PosTable rows={core} label="핵심 보유 포지션" {...tableProps} />
            </div>
            <div className="bn-group" data-testid="bn-pos-tactical">
              <h5 className="bn-group-h">전술 <span className="tr-dim">{tactical.length ? `${tactical.length}개 · 청산가 가까운 순` : '없음'}</span></h5>
              {tactical.length ? <PosTable rows={tactical} label="전술 포지션" {...tableProps} /> : <div className="sec-empty">전술 포지션 없음</div>}
            </div>
          </>
        )}
    </div>
  );
}

const priceOf = (o: BinanceOrder): React.ReactNode => (o.price !== null ? px(o.price) : o.stopPrice !== null ? <>트리거 {px(o.stopPrice)}</> : '시장가');

function Orders({ os }: { os: BinanceOrder[] }) {
  return (
    <div className="bn-block" data-testid="bn-orders">
      <h4 className="bn-h">미체결 주문 <span className="tr-dim">{os.length ? `${os.length}건 · 선물 + 현물 · 생성 시각 KST` : ''}</span></h4>
      {os.length === 0 ? <div className="sec-empty">미체결 주문 없음</div> : (
        <table className="t tr-t bn-t" aria-label="내 미체결 주문">
          <thead><tr><th>시장</th><th>심볼</th><th>방향</th><th>종류</th><th className="n">가격</th><th className="n">수량</th><th className="n" title="USDT 마켓만 · 가격 × 수량 · 시장가·트리거 주문은 —">주문 금액 (USDT)</th><th className="n">체결률</th><th>생성</th></tr></thead>
          <tbody>
            {os.map((o, i) => (
              <tr key={i}>
                <td data-k="시장"><span className={`hs-badge bn-mk-${o.market}`}>{o.market === 'futures' ? '선물' : '현물'}</span></td>
                <td data-k="심볼"><b>{o.symbol}</b>{o.reduceOnly && <span className="tr-dim"> 감소 전용</span>}</td>
                <td data-k="방향" className={o.side === 'BUY' ? 'pos' : o.side === 'SELL' ? 'neg' : ''}>{DIR[o.side] ?? o.side}</td>
                <td data-k="종류">{TYPE[o.type] ?? o.type}</td>
                <td data-k="가격" className="n">{priceOf(o)}</td>
                <td data-k="수량" className="n">{qty(o.qty)}</td>
                <td data-k="주문 금액 (USDT)" className="n bn-amt" title={amtTitle(o.symbol)}><span data-testid="bn-ord-amt">{fmtUsdtAmount(orderNotionalUsdt(o))}</span><Native label={nativeAmountLabel(o.symbol, orderNotionalNative(o))} /></td>
                <td data-k="체결률" className="n">{pct(o.filledPct, 0)}</td>
                <td data-k="생성" className="tr-dim">{kst(o.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function Fills({ fs }: { fs: BinanceFill[] }) {
  if (fs.length === 0) return null;
  return (
    <details className="bn-block bn-fills" data-testid="bn-fills">
      <summary className="bn-h">최근 체결 <span className="tr-dim">{fs.length}건 · 열린 포지션 심볼만 · KST</span></summary>
      <table className="t tr-t bn-t" aria-label="최근 체결">
        <thead><tr><th>시각</th><th>심볼</th><th>방향</th><th className="n">가격</th><th className="n">수량</th><th className="n">실현 손익</th><th className="n">수수료</th></tr></thead>
        <tbody>
          {fs.map((f, i) => (
            <tr key={i}>
              <td data-k="시각" className="tr-dim">{kst(f.at)}</td>
              <td data-k="심볼"><b>{f.symbol}</b>{f.maker !== null && <span className="tr-dim"> {f.maker ? '메이커' : '테이커'}</span>}</td>
              <td data-k="방향" className={f.side === 'BUY' ? 'pos' : f.side === 'SELL' ? 'neg' : ''}>{DIR[f.side] ?? f.side}</td>
              <td data-k="가격" className="n">{px(f.price)}</td>
              <td data-k="수량" className="n">{qty(f.qty)}</td>
              <td data-k="실현 손익" className={`n ${tone(f.realizedPnl)}`}>{sUsd(f.realizedPnl)}</td>
              <td data-k="수수료" className="n">{ok(f.fee) ? `${qty(f.fee)} ${f.feeAsset ?? ''}` : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

const STATE_PILL: Record<BinanceAccountView['state'], [string, string]> = {
  ok: ['ok', '연결됨'], no_creds: ['', '키 없음'], bad_file: ['warn', '파일 권한'], not_read_only: ['bad', '읽기 전용 아님'], backoff: ['warn', '일시 차단'], error: ['warn', '읽기 실패'],
};

export function BinancePanel({ feed, now, coach }: { feed: BinanceFeed; now: number; /** 포지션 코칭 cards (optional — the section is unchanged without it). */ coach?: BinanceCoachFeed }) {
  const v = feed.view;
  const [pillCls, pillText] = v ? STATE_PILL[v.state] : feed.error ? ['warn', '응답 없음'] : ['', '불러오는 중'];
  const d = v?.data ?? null;
  const showData = d !== null && (v!.state === 'ok' || v!.state === 'backoff' || v!.state === 'error');
  const ago = v?.fetchedAt ? relTime(v.fetchedAt, now) : null;
  const note = v?.fetchedAt ? `읽기 전용 키 · USDⓈ-M 선물 + 현물 · ${ago} 읽음` : '읽기 전용 키 · USDⓈ-M 선물 + 현물';
  return (
    <section id="hub-binance" className="sec open-static tr-sec bn" aria-label="내 바이낸스" data-testid="bn-panel" data-state={v?.state ?? (feed.error ? 'unreachable' : 'loading')}>
      <div className="sh">
        <span className="sec-title"><span className="tr-src-name">Binance</span>내 바이낸스</span>
        <span className="n tr-note">{note}</span>
        <span className="tr-right bn-badges">
          {v?.ipRestricted === false && <span className="hs-badge bn-ip" data-testid="bn-ip-warn" title="이 키는 어느 IP 에서나 쓸 수 있음">IP 제한 없음</span>}
          <span className={`hub-st ${pillCls}`}><i />{pillText}</span>
        </span>
      </div>
      <div className="b">
        <p className="tr-rule">내 계정 그대로 · 봇 워크스트림과 따로 보고 합산하지 않음 · 주문·취소 기능 없음</p>
        {!v && !feed.error && <div className="sec-empty">불러오는 중…</div>}
        {!v && feed.error && <Band cls="warn" title="MSG 서버 응답 없음" testid="bn-unreachable">{feed.error}</Band>}
        {v?.state === 'no_creds' && (
          <>
            <Band cls="info" title="바이낸스 키가 아직 없음" testid="bn-nokey">{v.reason ?? '설정 파일 없음'} · 아래 세 단계면 끝</Band>
            <Setup path={v.credsPath} />
          </>
        )}
        {v?.state === 'bad_file' && (
          <>
            <Band cls="warn" title="키 파일을 쓰지 않음" testid="bn-badfile">{v.reason}</Band>
            <Setup path={v.credsPath} />
          </>
        )}
        {v?.state === 'not_read_only' && (
          <Band cls="bad" alert title={NOT_READ_ONLY_TITLE} testid="bn-notro">
            아무것도 읽지 않았음{notroFlags(v.reason)} · 거래·출금·이체 권한이 있는 키는 MSG 에 두지 마세요. 바이낸스에서 이 키를 지우고 새로 만들어 주세요.
          </Band>
        )}
        {v?.state === 'backoff' && (
          <Band cls="warn" title="바이낸스가 잠시 막음 (요청 제한)" testid="bn-blocked">
            {d ? `${ago} 값 표시 중` : '표시할 이전 값 없음'}{v.retryAt ? ` · ${untilTime(v.retryAt, now) ?? '곧'} 다시 읽음 (${kst(v.retryAt)})` : ''} · 이 서버 IP 의 가중치를 아끼려고 기다리는 중
          </Band>
        )}
        {v?.state === 'error' && <Band cls="warn" title="이번에 못 읽음" testid="bn-error">{v.reason}{d ? ` · ${ago} 값 표시 중` : ''}</Band>}
        {v?.state === 'ok' && v.skipped && <Band cls="info" title="이번 갱신 건너뜀" testid="bn-skipped">{v.reason}{ago ? ` · ${ago} 값` : ''}</Band>}
        {v?.state === 'ok' && v.ipRestricted === false && <Band cls="warn" title="이 키에 IP 제한이 없음" testid="bn-ip-band">읽기 전용이라도 새어 나가면 누구나 잔고·주문을 볼 수 있음 · 바이낸스에서 이 서버 IP 로 제한해 주세요</Band>}
        {showData && (
          <div className={v!.stale ? 'bn-stale' : ''} data-testid="bn-data">
            <Summary d={d} />
            {d.partial.length > 0 && <ul className="tr-warns" data-testid="bn-partial">{d.partial.map((p, i) => <li key={i}>못 읽은 부분: {p}</li>)}</ul>}
            <Positions ps={d.positions} coach={coach} />
            <Orders os={d.orders} />
            <Fills fs={d.fills} />
          </div>
        )}
      </div>
    </section>
  );
}
