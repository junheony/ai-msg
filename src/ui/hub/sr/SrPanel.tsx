/**
 * Trading room · 지지·저항 · 분할매수(DCA): the 트레이딩룸 bot's SR snapshot (`/api/hub/sr`, read from :8830 `/api/sr`)
 * as a chart with the zones over recent 1h candles (pan/zoom, view-only) and the nearest material levels, plus the room's
 * own paper flags from :8830 `/api/status` (same hub route, second feed). Every interaction here is a link or a plain
 * disclosure: the symbol is chosen by `#sr=SYMBOL`, the full list by `#sr-all`, the raw zone list by `#sr-raw=SYMBOL`.
 * No control of any kind — the panel reads, it never orders.
 * The main view is the CURRENT picture only: at most two support and two resistance zones (overlapping same-side zones
 * merged, srLevels.ts), their distance from the last close and the snapshot's own KST time. A snapshot older than 24 h
 * is one calm line — its zones leave the chart and the levels, and sit only inside a closed 보관(오래됨) fold, never as a
 * level to act on. Room diagnostics, the DCA report and the snapshot file meta live in a closed 기술 세부 fold.
 * A PREVIEW snapshot (MSG's own rebuild into a preview path, `preview` on the answer) is 미검증 material: its nearest
 * 2 + 2 zones for the symbol sit in a closed 미리보기 fold with the file's own time — never on the chart, never a level.
 * DCA is reported only as the bot reports it: today that is "미보고"; nothing about fills or stages is invented.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReplayCandle } from '../../../shared/replay-types';
import { SR_SYMBOL_RE, srPaperVerdict, type SrFeedMeta, type SrRange, type SrRoomStatus, type SrScalar, type SrSnapshot } from '../../../shared/sr-types';
import { saidError } from '../plain';
import { readReplayPrefs } from '../replay/history';
import { precisionOf } from '../replay/ReplayChart';
import { fmtKstFull, relTime } from '../time';
import { hashSymbol, useHash } from '../useHash';
import { liveSrApi, type SrApi } from './api';
import { SrChart } from './SrChart';
import { hashSrRaw, mergeSameSide, nearestMaterial, srAgeHours, srBands, srRangesAgeHours, srStale, srStaleLabel } from './srLevels';
import { EMPTY_SR_FEED, useSrFeed, type SrFeed } from './useSrFeed';
import './sr.css';

export interface SrPanelProps { api?: SrApi; now?: number; /** The unfiltered read, when the page already holds it (the source strip shares it). */ feed?: SrFeed }

export const SR_DASHBOARD_URL = 'https://cursor.com/canvas/store-86eba8f1-2966-4a4c-aad5-3157d89efc0c/a3b8a78f-65f2-4cac-9987-78bbcd791655';
const SIDE_KO = { support: '지지', resistance: '저항' } as const;
const TF_ORDER = ['1m', '5m', '15m', '1h', '4h', '1d'];
/** Symbol links shown before the `+N` link opens the whole list. */
export const SYMBOLS_SHOWN = 12;

const price = (v: number, p: number): string => v.toLocaleString('en-US', { minimumFractionDigits: p, maximumFractionDigits: p });
const pct = (v: number | null): string => (v === null ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(2)}%`);
const ageText = (h: number | null): string => (h === null ? '시각 미상' : h < 1 ? `${Math.max(1, Math.round(h * 60))}분 전` : h < 48 ? `${h.toFixed(1)}시간 전` : `${Math.round(h / 24)}일 전`);
const yn = (v: boolean | null): string => (v === null ? '미보고' : v ? '예' : '아니오');
const n = (v: number | null): string => (v === null ? '미보고' : v.toLocaleString('en-US'));
const scalarText = (v: SrScalar): string => (v === null ? '미보고' : typeof v === 'boolean' ? (v ? '예' : '아니오') : typeof v === 'number' ? v.toLocaleString('en-US') : v);

export interface SrRow { r: SrRange; /** (mid − last) / last × 100; null without a price. */ dist: number | null; hits: string[] }

/** Zones nearest the last close first; without a price, strongest first then by price. */
export function sortRows(ranges: readonly SrRange[], last: number | null): SrRow[] {
  const rows = ranges.map((r) => ({
    r, dist: last !== null && last > 0 ? ((r.mid - last) / last) * 100 : null,
    hits: Object.entries(r.tfHits).filter(([k, v]) => v >= 0.5 && TF_ORDER.includes(k)).map(([k]) => k).sort((a, b) => TF_ORDER.indexOf(a) - TF_ORDER.indexOf(b)),
  }));
  rows.sort((a, b) => (a.dist !== null && b.dist !== null ? Math.abs(a.dist) - Math.abs(b.dist) : b.r.tier - a.r.tier || b.r.mid - a.r.mid));
  return rows;
}

/** A stable empty list, so the chart's rebuild effect does not see a new `ranges` on every render while zones are missing. */
const NO_RANGES: SrRange[] = [];

/** The symbol the links point at: the hash's if the snapshot knows it, else BTCUSDT, else the first. */
export const pickSymbol = (symbols: readonly string[], wanted: string | null): string | null => (wanted && symbols.includes(wanted) ? wanted : symbols.includes('BTCUSDT') ? 'BTCUSDT' : symbols[0] ?? null);

/** The first few symbols plus the current one, or all of them once `#sr-all` is followed. */
export function visibleSymbols(symbols: readonly string[], current: string | null, all: boolean): { shown: string[]; hidden: number } {
  if (all || symbols.length <= SYMBOLS_SHOWN) return { shown: [...symbols], hidden: 0 };
  const shown = symbols.slice(0, SYMBOLS_SHOWN);
  if (current && !shown.includes(current)) shown.push(current);
  return { shown, hidden: symbols.length - shown.length };
}

/** The PAPER ONLY badge is a verdict on the room's reported flags, never a decoration. */
export function paperBadge(s: Pick<SrSnapshot, 'room'> | null): { text: string; tone: 'ok' | 'warn' | 'bad'; title: string } {
  const v = s ? srPaperVerdict(s) : 'unverified';
  if (v === 'paper') return { text: 'PAPER ONLY', tone: 'ok', title: 'stage=paper · adaptive_paper_only=true · 실주문 플래그 없음' };
  if (v === 'live-risk') return { text: 'PAPER ONLY · 라이브 플래그 감지', tone: 'bad', title: '룸 상태가 라이브 관련 플래그를 보고함, 확인 필요' };
  return { text: 'PAPER ONLY · 상태 미확인', tone: 'warn', title: '룸 상태가 응답하지 않았거나 단계·페이퍼 플래그를 보고하지 않음 · 이 화면은 읽기 전용' };
}

const FeedLine = ({ meta, what }: { meta: SrFeedMeta; what: string }) => (
  meta.ok ? (meta.stale ? <div className="tr-band warn" role="status"><b>{what} 이전 값 표시 중</b><span className="tr-dim"> · {meta.error ? saidError(meta.error) : '갱신 실패'} · 마지막 정상 {fmtKstFull(meta.lastGoodAt)}</span></div> : null)
    : <div className="tr-down" role="status"><b>{what} 응답 없음</b>{saidError(meta.error) !== '응답 없음' && <span className="tr-dim"> · {saidError(meta.error)}</span>}<p>트레이딩룸 봇이 이 자료를 내주면 여기에 나타납니다.</p></div>
);

function RoomRows({ room, now }: { room: SrRoomStatus; now: number }) {
  const rows: { k: string; v: string; tone?: 'ok' | 'warn' | 'bad' }[] = [
    { k: '룸 상태 · 단계', v: `${room.state ?? '미보고'} · ${room.stage ?? '미보고'}`, tone: room.stage === 'paper' ? 'ok' : room.stage === null ? undefined : 'bad' },
    { k: 'adaptive 페이퍼 전용', v: yn(room.paper.adaptivePaperOnly), tone: room.paper.adaptivePaperOnly === true ? 'ok' : room.paper.adaptivePaperOnly === false ? 'bad' : undefined },
    { k: 'adaptive 라이브', v: yn(room.paper.adaptiveLive), tone: room.paper.adaptiveLive === false ? 'ok' : room.paper.adaptiveLive === true ? 'bad' : undefined },
    { k: '메이커 페이퍼', v: room.paper.makerPaperEnabled === null && room.paper.makerPaperMode === null ? '미보고' : `${yn(room.paper.makerPaperEnabled)} · ${room.paper.makerPaperMode ?? '모드 미보고'}`, tone: room.paper.makerPaperMode === 'paper' ? 'ok' : room.paper.makerPaperMode === null ? undefined : 'bad' },
    { k: '승격 가능 (maker · graft)', v: `${yn(room.paper.promotionEligible)} · ${yn(room.paper.makerGraftPromotionEligible)}` },
    { k: '메이커 유니버스', v: `${n(room.maker.universeCount)}종목 · 갱신 ${fmtKstFull(room.maker.updatedAt)}` },
    { k: '온체인 알림', v: `${n(room.onchain.alertsCount)}건 · 최근 ${fmtKstFull(room.onchain.lastAlertAt)}${room.onchain.source ? ` · ${room.onchain.source}` : ''}` },
    { k: 'DWF 바스켓 · 감시', v: `${n(room.dwf.basketCount)} · ${n(room.dwf.watchTotal)}종목 · ${fmtKstFull(room.dwf.watchMtime)}` },
    { k: '섀도 하트비트', v: room.shadowHeartbeatAgeS === null ? '미보고' : `${room.shadowHeartbeatAgeS}초 전`, tone: room.shadowHeartbeatAgeS === null ? undefined : room.shadowHeartbeatAgeS > 600 ? 'bad' : 'ok' },
    { k: '박스 스냅샷', v: room.snapshotAgeH === null ? '미보고' : `${ageText(room.snapshotAgeH)} · ${fmtKstFull(room.snapshotGeneratedAt)}`, tone: room.snapshotAgeH === null ? undefined : room.snapshotAgeH > 24 ? 'warn' : 'ok' },
    { k: '운영 문서', v: room.opsDocsCount === null ? '미보고' : `${n(room.opsDocsCount)}건` },
  ];
  return (
    <div className="sr-room" data-testid="sr-room">
      <dl className="hs-rows">{rows.map((r) => <div key={r.k}><dt>{r.k}</dt><dd className={r.tone ?? ''}>{r.v}</dd></div>)}</dl>
      {room.dwf.basketCoins.length > 0 && <p className="tr-rule">바스켓 {room.dwf.basketCoins.join(' · ')}</p>}
      {room.alerts.length > 0 && (
        <ul className="att inner tr-att" aria-label="룸 알림">
          {room.alerts.map((a, i) => <li key={i} className={a.level}><i className={`hub-dot ${a.level}`} /><span className="t">{a.text}</span><span className="at">{a.at ? relTime(a.at, now) : ''}</span></li>)}
        </ul>
      )}
      {room.extra.length > 0 && <dl className="hs-rows sr-extra" aria-label="추가 보고 지표">{room.extra.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{scalarText(v)}</dd></div>)}</dl>}
    </div>
  );
}

/** DCA, honestly: the fills and stages the bot does not export are 미보고; what it does export about paper mode is listed. */
function DcaBand({ s }: { s: SrSnapshot }) {
  const room = s.room;
  const dca = room?.dca;
  const reported: string[] = [];
  if (room?.stage) reported.push(`stage ${room.stage}`);
  if (room?.paper.adaptivePaperOnly !== null && room?.paper.adaptivePaperOnly !== undefined) reported.push(`adaptive_paper_only ${room.paper.adaptivePaperOnly}`);
  if (room?.paper.makerPaperMode) reported.push(`maker ${room.paper.makerPaperMode}`);
  if (room?.srSnapshot) reported.push(`sr_snapshot ${room.srSnapshot.rangeCount ?? '?'}구간 · ${room.srSnapshot.symbolCount ?? '?'}심볼`);
  if (dca?.reported || s.splitBuy.reported) {
    const rows: [string, string][] = [...(dca?.reported ? dca.rows.map(([k, v]) => [k, scalarText(v)] as [string, string]) : []), ...(s.splitBuy.reported ? s.splitBuy.rows : [])];
    return <div className="tr-band" data-testid="sr-dca"><b>분할매수(DCA) 페이퍼</b>{rows.map(([k, v]) => <span key={k}>{k} <b>{v}</b></span>)}</div>;
  }
  return (
    <div className="tr-band sr-dca" data-testid="sr-dca">
      <b>분할매수(DCA) 체결 · 단계 미보고</b>
      <span className="tr-dim">{dca ? dca.note : s.splitBuy.note}</span>
      {reported.length > 0 && <span className="sr-dca-rep">보고 중인 항목 · {reported.join(' · ')}</span>}
    </div>
  );
}

export function SrPanel({ api = liveSrApi, now = Date.now(), feed }: SrPanelProps) {
  const own = useSrFeed(api, feed === undefined);
  const { all, error: allError } = feed ?? (own === undefined ? EMPTY_SR_FEED : own);
  const hash = useHash();
  const wanted = hashSymbol(hash);
  const showAll = hash === '#sr-all';
  const symbols = all?.symbols ?? [];
  const symbol = pickSymbol(symbols, wanted);
  const [cur, setCur] = useState<SrSnapshot | null>(null);
  const [curError, setCurError] = useState<string | null>(null);
  const [candles, setCandles] = useState<ReplayCandle[] | null>(null);
  const [candleError, setCandleError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const req = useRef(0);
  const candleColors = useMemo(() => readReplayPrefs().candleColors, []);

  // One symbol: its candles, read when the symbol changes; a late answer for an old symbol is dropped.
  useEffect(() => {
    if (!symbol) return;
    const id = ++req.current;
    setCandles(null); setCandleError(null);
    api.klines(symbol).then((c) => { if (req.current === id) setCandles(c); }, (e: unknown) => { if (req.current === id) setCandleError(e instanceof Error ? e.message : String(e)); });
  }, [api, symbol]);

  // The symbol's zones, server-filtered: read when the symbol changes AND again after every successful poll of the
  // unfiltered snapshot (`all` is a new object each time), so the chart and table move with the upstream file instead
  // of keeping the first read while the header clock advances. A symbol change drops the old zones at once; a refresh
  // keeps them until the new ones land, and a failed refresh keeps them and says so (see `curError` below).
  const zoneReq = useRef(0);
  const curSymbol = useRef<string | null>(null);
  useEffect(() => {
    if (!symbol) return;
    const id = ++zoneReq.current;
    const changed = curSymbol.current !== symbol;
    curSymbol.current = symbol;
    setBusy(true);
    if (changed) { setCur(null); setCurError(null); }
    api.sr(symbol).then(
      (s) => { if (zoneReq.current === id) { setCur(s); setCurError(null); setBusy(false); } },
      (e: unknown) => { if (zoneReq.current === id) { setCurError(e instanceof Error ? e.message : String(e)); setBusy(false); } },
    );
  }, [api, symbol, all]);

  const last = candles && candles.length > 0 ? candles[candles.length - 1]! : null;
  const rows = useMemo(() => sortRows(cur?.ranges ?? NO_RANGES, last?.c ?? null), [cur, last]);
  const p = precisionOf(last?.c ?? rows[0]?.r.mid ?? 0);
  const support = rows.filter((x) => x.r.side === 'support').length;
  const resistance = rows.length - support;
  const meta = all ?? cur;
  const room = meta?.room ?? null;
  const badge = paperBadge(meta);
  // The default view: overlapping same-side zones merged, the nearest two per side on the proper side of the close,
  // in the file's order so the chart bands keep their place. `#sr-raw=SYMBOL` shows every zone as the file has it.
  const raw = hashSrRaw(hash);
  const snapshotAt = meta?.snapshotAt ?? room?.srSnapshot?.mtime ?? null;
  const ageH = srAgeHours(meta?.ageHours, snapshotAt, now);
  const stale = srStale(ageH);
  // the writer rotates the universe: this symbol's own zones can be older than the file (2026-11-10 equal rotation)
  const symAgeH = srRangesAgeHours(cur?.ranges ?? NO_RANGES, null, now);
  const merged = useMemo(() => mergeSameSide(cur?.ranges ?? NO_RANGES), [cur]);
  const near = useMemo(() => nearestMaterial(merged, last?.c ?? null), [merged, last]);
  const focus = useMemo(() => {
    const ids = new Set([...near.support, ...near.resistance].map((r) => r.id));
    const order = new Map((cur?.ranges ?? NO_RANGES).map((r, i) => [r.id, i] as const));
    return merged.filter((r) => ids.has(r.id)).sort((a, b) => (order.get(a.id.split('+')[0]!) ?? 0) - (order.get(b.id.split('+')[0]!) ?? 0));
  }, [merged, near, cur]);
  const chartRanges = useMemo(() => (stale ? NO_RANGES : raw ? cur?.ranges ?? NO_RANGES : focus), [raw, stale, cur, focus]);
  const tableRows = useMemo(() => (raw ? rows : sortRows(focus, last?.c ?? null)), [raw, rows, focus, last]);
  const bands = srBands(near);
  const { shown, hidden } = visibleSymbols(symbols, symbol, showAll);
  const unknownWanted = wanted && all && !symbols.includes(wanted) && SR_SYMBOL_RE.test(wanted);

  // Old zones are archive material: never on the chart, never a level, only inside the closed fold below.
  const archive = stale && rows.length > 0;
  // The preview file, narrowed to this symbol by the server: overlapping zones merged, nearest two per side, as a table only.
  const previewAll = cur?.preview ?? meta?.preview ?? null;
  const preview = useMemo(() => {
    if (!previewAll || !symbol) return previewAll;
    const ranges = previewAll.ranges.filter((r) => r.symbol === symbol);
    return { ...previewAll, ranges, rangeCount: ranges.length };
  }, [previewAll, symbol]);
  const previewAgeH = preview ? srAgeHours(preview.ageHours, preview.snapshotAt, now) : null;
  const previewRows = useMemo(() => {
    if (!preview) return [];
    const near = nearestMaterial(mergeSameSide(preview.ranges), last?.c ?? null);
    return sortRows([...near.support, ...near.resistance], last?.c ?? null);
  }, [preview, last]);
  const zoneTable = (list: SrRow[], view: 'focus' | 'raw' | 'archive' | 'preview') => (
    <div className="twrap sr-twrap">
      <table className="t sr-t" data-testid="sr-table" data-view={view}>
        <thead><tr><th>방향</th><th className="n">구간</th><th className="n">거리</th><th>등급</th><th>TF</th></tr></thead>
        <tbody>
          {list.map(({ r, dist, hits }) => (
            <tr key={r.id} className={r.side} title={r.notes.join(' · ') || undefined} data-dist={dist === null ? '' : dist.toFixed(4)}>
              <td className={`sr-sd ${r.side}`}><i className={`sr-sw ${r.side}`} />{SIDE_KO[r.side]}</td>
              <td className="n">{price(r.low, p)}<span className="tr-dim"> – </span>{price(r.high, p)}</td>
              <td className={`n sr-dist ${dist === null ? '' : dist > 0 ? 'above' : 'below'}`}>{pct(dist)}</td>
              <td><span className={`sr-tier t${r.tier}`} aria-label={`등급 ${r.tier}`} title={r.score === null ? undefined : `점수 ${r.score.toFixed(2)}`}>{'●'.repeat(r.tier)}{'○'.repeat(5 - r.tier)}</span></td>
              <td className="sr-tf">{hits.length ? hits.join(' ') : <span className="tr-dim">—</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <section id="hub-sr" className="sec open-static tr-sec sr" data-testid="sr-panel" aria-label="SR / DCA · 지지·저항 · 분할매수(DCA)">
      <div className="sh sr-head">
        <span className="sec-title"><span className="tr-src-name">SR / DCA</span> 지지·저항 · 분할매수(DCA)</span>
        <span className={`hs-badge sr-paper ${badge.tone}`} title={badge.title} data-testid="sr-paper">{badge.text}</span>
        {stale && ageH !== null && <span className="hs-badge sr-stale" data-testid="sr-stale" title={`스냅샷 ${fmtKstFull(snapshotAt)} · 24시간 넘어 차트·방어/돌파 계산에서 뺌`}>{srStaleLabel(ageH)}</span>}
        <span className="n sr-src">출처 트레이딩룸 · 지지·저항 스냅샷과 룸 상태 · 읽기 전용</span>
        <span className="tr-right sr-clock" data-testid="sr-clock">
          <span>스냅샷 <b>{fmtKstFull(meta?.snapshotAt ?? room?.srSnapshot?.mtime ?? null)}</b>{meta?.ageHours !== null && meta?.ageHours !== undefined ? <span className="tr-dim"> · {ageText(meta.ageHours)}</span> : null}</span>
          <span>룸 상태 <b>{fmtKstFull(room?.generatedAt ?? null)}</b></span>
        </span>
      </div>
      <div className="b">
        {allError && !all && <div className="tr-down" role="status"><b>SR 스냅샷 응답 없음</b>{saidError(allError) !== '응답 없음' && <span className="tr-dim"> · {saidError(allError)}</span>}<p>트레이딩룸 봇이 지지·저항 스냅샷을 내주면 여기에 구간이 나타납니다.</p></div>}
        {allError && all && <div className="tr-band warn" role="status" data-testid="sr-client-stale"><b>SR 스냅샷 갱신 실패 · 이전 값 표시 중</b><span className="tr-dim"> · {saidError(allError)} · 마지막 정상 {fmtKstFull(all.feeds.sr.fetchedAt ?? all.generatedAt)} · 60초 뒤 다시 읽습니다</span></div>}
        {stale && ageH !== null && meta && (
          <p className="sr-state" role="status" data-testid="sr-stale-line">
            <b>새 스냅샷 없음</b> · 마지막 {fmtKstFull(snapshotAt)} ({ageText(ageH)}) · 현재 레벨 계산 제외 · 오래된 구간은 보관함에서만 · 캔들은 최신
          </p>
        )}
        {all && <FeedLine meta={all.feeds.sr} what="SR 스냅샷" />}
        {all && <FeedLine meta={all.feeds.status} what="룸 상태" />}
        {!all && !allError && <p className="sec-empty" role="status">SR 스냅샷 불러오는 중…</p>}
        {all && symbols.length === 0 && all.feeds.sr.ok && <p className="sec-empty">스냅샷에 심볼이 없어요.</p>}
        {symbols.length > 0 && (
          <nav className="sr-syms" aria-label="심볼">
            <span className="sr-syms-k">심볼 {symbols.length}</span>
            {shown.map((s) => <a key={s} href={`#sr=${s}`} className={`sr-sym-link${s === symbol ? ' on' : ''}`} aria-current={s === symbol ? 'true' : undefined}>{s}</a>)}
            {hidden > 0 && <a href="#sr-all" className="sr-sym-link more">+{hidden} 전체</a>}
            {showAll && symbols.length > SYMBOLS_SHOWN && <a href={`#sr=${symbol ?? ''}`} className="sr-sym-link more">접기</a>}
          </nav>
        )}
        {unknownWanted && <p className="tr-err" role="status">{wanted}: 스냅샷에 없는 심볼 · {symbol} 표시 중</p>}
        {symbol && (
          <div className="sr-grid">
            <div className="sr-chart-wrap">
              <div className="sr-cap">
                <b className="sr-sym">{symbol}</b>
                <a className="sr-sym-link more en-jump" href={`#entry=${symbol.replace(/USDT$/, '')}`} title="타점 — 이 심볼의 진입 후보 카드와 차트 (연구용 · 미검증)">타점 →</a>
                <span>선물 1h · {last ? <>마지막 <b className="sr-num">{price(last.c, p)}</b> · {relTime(new Date(last.t).toISOString(), now)}</> : candleError ? <span className="tr-dim">캔들 없음 · {candleError}</span> : candles ? <span className="tr-dim">캔들 없음</span> : '캔들 불러오는 중…'}</span>
                <span className="sr-cnt"><i className="sr-sw support" />지지 {support}<i className="sr-sw resistance" />저항 {resistance}{!raw && rows.length > 0 && <span className="tr-dim"> · 표시 {stale ? 0 : focus.length}</span>}</span>
                <span className={`sr-cap-snap${stale ? ' bad' : ''}`} data-testid="sr-cap-snap">SR 스냅샷 <b>{fmtKstFull(snapshotAt)}</b>{ageH !== null ? <span className="tr-dim"> · {ageText(ageH)}</span> : null}{stale ? ' · 계산 제외' : ''}</span>
              </div>
              {candles && candles.length > 0 && <SrChart candles={candles} ranges={chartRanges} candleColors={candleColors} />}
              {candles && candles.length === 0 && <div className="sr-chart-wait" role="status">이 심볼의 선물 캔들이 없어요 · 표만 보여요</div>}
              {!candles && candleError && <div className="sr-chart-wait" role="status">캔들을 받지 못했어요 · 표는 등급순</div>}
              <p className="sr-hint tr-rule">휠·핀치 확대 · 드래그 이동 · 축 더블클릭 초기화 · 가격 축 자동{stale ? ' · 오래된 구간은 차트에 올리지 않음' : ''}</p>
            </div>
            <div className="sr-side">
              {curError && !cur && <div className="tr-down" role="status"><b>{symbol} 구간 응답 없음</b><span className="tr-dim"> · {curError}</span></div>}
              {curError && cur && <div className="tr-band warn" role="status" data-testid="sr-zones-stale"><b>{symbol} 구간 갱신 실패 · 이전 값 표시 중</b><span className="tr-dim"> · {curError}</span></div>}
              {cur && rows.length === 0 && !busy && <p className="sec-empty">{symbol}: 스냅샷에 구간이 없어요.</p>}
              {!stale && rows.length > 0 && (
                <p className="sr-fresh" data-testid="sr-fresh">현재 레벨 · 스냅샷 <b>{fmtKstFull(snapshotAt)}</b>{ageH !== null ? <span className="tr-dim"> ({ageText(ageH)})</span> : null}{symAgeH !== null && symAgeH > 6 ? <span className="sr-stale-sym" data-testid="sr-sym-age"> · 이 심볼 구간 {ageText(symAgeH)} · 순환 대기</span> : null}<span className="tr-dim">{last ? ` · 거리는 현재가 ${price(last.c, p)} 기준` : ' · 거리 계산용 가격 없음'}</span></p>
              )}
              {!stale && rows.length > 0 && (bands.defend || bands.recover) && (
                <dl className="sr-lv" data-testid="sr-levels" aria-label="방어·이탈 / 회복·돌파">
                  <div className="support"><dt>방어 / 이탈</dt><dd>{bands.defend ? <><b>{price(bands.defend.hold, p)}</b> <span className="tr-dim">방어</span> · <b>{price(bands.defend.beyond, p)}</b> <span className="tr-dim">이탈</span> <span className="tr-dim">· 등급 {bands.defend.tier}</span></> : <span className="tr-dim">가격 아래 지지 없음</span>}</dd></div>
                  <div className="resistance"><dt>회복 / 돌파</dt><dd>{bands.recover ? <><b>{price(bands.recover.hold, p)}</b> <span className="tr-dim">회복</span> · <b>{price(bands.recover.beyond, p)}</b> <span className="tr-dim">돌파</span> <span className="tr-dim">· 등급 {bands.recover.tier}</span></> : <span className="tr-dim">가격 위 저항 없음</span>}</dd></div>
                </dl>
              )}
              {!stale && rows.length > 0 && (
                <p className="sr-view" data-testid="sr-view">
                  {raw
                    ? <><span className="tr-dim">원본 구간 전체 {rows.length}개{merged.length !== rows.length ? ` · 겹침 합치면 ${merged.length}` : ''}</span><a href={`#sr=${symbol}`} className="sr-sym-link more">핵심만 보기</a></>
                    : <><span className="tr-dim">{`핵심 ${focus.length}개 · 변 당 최대 2개 · 겹침 합침${near.broken ? ` · 가격 반대편 ${near.broken} 제외` : ''}`}</span><a href={`#sr-raw=${symbol}`} className="sr-sym-link more">원본 구간 전체 {rows.length}개 보기</a></>}
                </p>
              )}
              {!stale && tableRows.length > 0 && zoneTable(tableRows, raw ? 'raw' : 'focus')}
              {archive && (
                <>
                  <p className="sec-empty sr-no-fresh" data-testid="sr-no-fresh">현재 레벨 없음 · 스냅샷 {ageH !== null ? ageText(ageH) : '시각 미상'} · 새 스냅샷이 오면 여기에 레벨이 섭니다</p>
                  <details className="sr-fold sr-archive" data-testid="sr-archive">
                    <summary><span className="sr-fold-title">보관(오래됨) · 참고용</span><span className="sr-fold-note">{fmtKstFull(snapshotAt)} 스냅샷의 구간 {rows.length}개 · 거리순 · 판단 근거 아님</span></summary>
                    {zoneTable(rows, 'archive')}
                  </details>
                </>
              )}
              {preview && (
                <details className="sr-fold sr-preview" data-testid="sr-preview">
                  <summary>
                    <span className="sr-fold-title">미리보기 스냅샷 · 미검증</span>
                    <span className="sr-fold-note">{fmtKstFull(preview.snapshotAt)}{previewAgeH !== null ? ` (${ageText(previewAgeH)}${srStale(previewAgeH) ? ' · 오래됨' : ''})` : ''} · 프리뷰 경로 · {symbol} 구간 {preview.rangeCount}개 · 차트·레벨에 올리지 않음 · 판단 근거 아님</span>
                  </summary>
                  {previewRows.length > 0
                    ? <>{zoneTable(previewRows, 'preview')}<p className="tr-rule sr-preview-note">핵심 {previewRows.length}개 · 변 당 최대 2개 · 겹침 합침 · 파일 {preview.source} · {preview.validation} · 운영 스냅샷 아님</p></>
                    : <p className="sec-empty">{symbol}: 미리보기 파일에 구간 없음 · 파일 {preview.source} · 심볼 {preview.symbols.length}개</p>}
                </details>
              )}
            </div>
          </div>
        )}
        {meta && (
          <div className="sr-foot">
            <details className="sr-fold sr-tech" data-testid="sr-tech">
              <summary><span className="sr-fold-title">기술 세부</span><span className="sr-fold-note">룸 상태 · 분할매수(DCA) 보고 · 스냅샷 파일 · 규칙 진단 · 판단 근거 아님</span></summary>
              <div className="sr-two">
                <div className="sr-col">
                  <h4 className="sr-h4">룸 상태</h4>
                  {room ? <RoomRows room={room} now={now} /> : <p className="sec-empty">룸 상태 미보고 · 응답 없음</p>}
                </div>
                <div className="sr-col">
                  <h4 className="sr-h4">분할매수(DCA) <span className="tr-dim">보고된 것만</span></h4>
                  <DcaBand s={meta} />
                  {room?.srSnapshot && <dl className="hs-rows sr-snapmeta" aria-label="SR 스냅샷 메타">
                    <div><dt>스냅샷 파일</dt><dd>{room.srSnapshot.source ?? '미보고'}</dd></div>
                    <div><dt>파일 시각 (mtime)</dt><dd>{fmtKstFull(room.srSnapshot.mtime)}</dd></div>
                    <div><dt>구간 · 심볼</dt><dd>{n(room.srSnapshot.rangeCount)} · {n(room.srSnapshot.symbolCount)}</dd></div>
                  </dl>}
                  <p className="tr-rule">정책 {meta.policy || '—'} · 등급 {meta.method.tiers || '—'} · 파일 {meta.source || '—'}{meta.generatedAt ? ` · 응답 생성 ${fmtKstFull(meta.generatedAt)}` : ''} · 읽기 전용</p>
                  <p className="tr-rule" data-testid="sr-preview-state">미리보기 스냅샷 {preview ? `${preview.source} · ${fmtKstFull(preview.snapshotAt)} · ${preview.validation}` : '없음 · scripts/sr/refresh-preview.ts 수동 실행으로 프리뷰 경로에 생성 (운영 파일 미변경)'}</p>
                </div>
              </div>
            </details>
            <a className="hub-open ext" href={SR_DASHBOARD_URL} target="_blank" rel="noopener noreferrer" data-testid="sr-dashboard">SR 대시보드 · 새 탭 ↗</a>
          </div>
        )}
      </div>
    </section>
  );
}
