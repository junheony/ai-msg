/**
 * Trading room mode: the READ-ONLY merged view of the two trading bots, rendered from `mode.trading`
 * (built server-side by src/server/hub/tradingRoom.ts + cblabx.ts from GET-only probes).
 *
 *  - 트레이딩룸 — taker / maker / adaptive workstreams, each its own card with its own PnL line. Nothing is summed.
 *  - 트레이딩-ver2 — the paper engine (equity curves, open positions, trades, events) + its hash-chained ledger. The books
 *    themselves are the 페이퍼 북 board (TradingLab.tsx), so they are not repeated here.
 *
 * No port, unit or file name reaches the page: a source is named by what it is (트레이딩룸, 페이퍼 엔진, 원장).
 *
 * There are no controls here: not a single <button>, form or link that could act on a bot. A bot that is down gets a
 * plain "응답 없음" block in its place and the rest of the page stays up. Snapshot fallbacks older than 24 h are banded.
 */
import type { HubAlert, HubState, TradingBotRow, TradingMerged, TradingRoomView, TradingWorkstream, Ver2Ledger, Ver2Paper } from '../../shared/hub-types';
import { Chart } from './HubSections';
import { STATE_LABEL, stateClass } from './modes';
import { relTime } from './time';
import { saidError } from './plain';
import './trading.css';
import { ownerText, sessionName } from '../../shared/devtext';

/* ───────── formatting ───────── */

const fmt = (v: number | null | undefined, d = 2): string => (v === null || v === undefined || !Number.isFinite(v) ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
const int = (v: number | null | undefined): string => (v === null || v === undefined || !Number.isFinite(v) ? '—' : v.toLocaleString('en-US'));
/** `$60,187.61`; nothing → —. */
export const usd = (v: number | null | undefined): string => (v === null || v === undefined || !Number.isFinite(v) ? '—' : `${v < 0 ? '-' : ''}$${fmt(Math.abs(v))}`);
/** `+41.34` / `-27.07` with the sign kept; nothing → —. */
export const sgn = (v: number | null | undefined, d = 2): string => (v === null || v === undefined || !Number.isFinite(v) ? '—' : `${v > 0 ? '+' : v < 0 ? '-' : ''}${fmt(Math.abs(v), d)}`);
const tone = (v: number | null | undefined): string => (v === null || v === undefined || v === 0 ? '' : v > 0 ? 'pos' : 'neg');
/** Price with as many decimals as the magnitude needs (BTC 77,257.6 vs XRP 1.2819). */
const px = (v: number | null | undefined): string => (v === null || v === undefined || !Number.isFinite(v) ? '—' : v >= 1000 ? fmt(v, 1) : v >= 10 ? fmt(v, 2) : fmt(v, 4));
const hm = (kst: string | null | undefined): string => (kst ? kst.slice(5, 16) : '—'); // '2026-10-31 15:00' → '10-31 15:00'
const uptime = (s: number | null): string => (s === null ? '—' : s >= 86_400 ? `${Math.floor(s / 86_400)}일 ${Math.floor((s % 86_400) / 3600)}시간` : s >= 3600 ? `${Math.floor(s / 3600)}시간 ${Math.floor((s % 3600) / 60)}분` : `${Math.floor(s / 60)}분`);
const SIDE: Record<string, string> = { long: '롱', short: '숏' };
const side = (s: string): string => SIDE[s] ?? s;
const REASON: Record<string, string> = { tp: '익절', stop: '손절', time: '시간', manual: '수동', signal: '신호' };
const reason = (r: string): string => REASON[r] ?? r;
/** 원장 기록의 종류 (2026-12-03 오너: 영어 이름표는 한국어로) — 모르는 종류는 ownerText 로 (day_root → 하루 기준점), 그래도 없으면 그대로. */
const KIND: Record<string, string> = { signal: '신호', entry: '진입', exit: '청산', gap: '공백' };
export const ledgerKind = (k: string): string => KIND[k] ?? ownerText(k);

/** ` · 시간 초과` for a reason worth saying; nothing for one that is machine output (it would only read as 응답 없음). */
const why = (m: string | null | undefined): string => { const w = saidError(m); return m && w !== '응답 없음' ? ` · ${w}` : ''; };

const Pill = ({ state }: { state: HubState }) => <span className={`hub-st ${stateClass(state)}`}><i />{STATE_LABEL[state]}</span>;

const Sec = ({ title, note, right, children, testid, className }: { title: string; note?: React.ReactNode; right?: React.ReactNode; children: React.ReactNode; testid: string; className?: string }) => (
  <section className={`sec open-static tr-sec ${className ?? ''}`} data-testid={testid}>
    <div className="sh"><span className="sec-title">{title}</span>{note !== undefined && <span className="n tr-note">{note}</span>}{right !== undefined && <span className="tr-right">{right}</span>}</div>
    <div className="b">{children}</div>
  </section>
);

/** What a silent bot leaves behind: one calm line, no retry button (this page cannot act). */
const Down = ({ what, error, hint }: { what: string; error: string | null; hint?: string }) => (
  <div className="tr-down" role="status">
    <b>{what} 응답 없음</b>{why(error) && <span className="tr-dim">{why(error)}</span>}
    {hint && <p>{hint}</p>}
  </div>
);

const Mini = ({ items }: { items: { k: string; v: React.ReactNode; s?: string }[] }) => (
  <div className="tr-mini">
    {items.map((it) => <div key={it.k} className={`tr-mi ${it.s ?? ''}`}><span className="k">{it.k}</span><b>{it.v}</b></div>)}
  </div>
);

const Alerts = ({ alerts, now }: { alerts: HubAlert[]; now: number }) => (
  <ul className="att inner tr-att">
    {alerts.map((a, i) => (
      <li key={i} className={a.level}>
        <span className={`hub-dot ${a.level === 'bad' ? 'bad' : a.level}`} />
        <span className="tx">{a.text}{a.hint && <span className="tr-dim"> · {a.hint}</span>}</span>
        <span className="at">{a.at ? relTime(a.at, now) : ''}</span>
      </li>
    ))}
  </ul>
);

/* ───────── the scoreboard ───────── */

/** A figure, or a calm grey 데이터 없음 when the bot does not report it. */
const Fig = ({ v, cls }: { v: string | null; cls?: string }) => (v === null ? <span className="tr-sb-none">데이터 없음</span> : <b className={cls ?? ''}>{v}</b>);

/** What a trader looks at first: each bot's paper result, one line per bot, nothing summed across bots. No controls. */
export function TradingScoreboard({ rows, tag }: { rows: TradingBotRow[]; tag?: string | undefined }) {
  return (
    <section className="sec open-static tr tr-sb" aria-label="봇별 페이퍼 성적" data-testid="tr-scoreboard">
      <div className="sh"><span className="sec-title">봇별 페이퍼 성적</span>{tag && <span className="hub-tag">{tag}</span>}<span className="n">갱신 시각 KST · 봇끼리 합산 안 함</span></div>
      <div className="tr-sb-rows" role="table">
        <div className="tr-sb-row tr-sb-head" role="row"><span role="columnheader">봇</span><span role="columnheader">손익</span><span role="columnheader">승률</span><span role="columnheader">열린 포지션</span><span role="columnheader">갱신</span></div>
        {rows.map((r) => (
          <div key={r.id} className="tr-sb-row" role="row" data-testid={`tr-sb-${r.id}`}>
            <span className="tr-sb-name" role="cell"><strong>{r.name}</strong>{r.note && <small>{r.note}</small>}</span>
            <span role="cell" data-k="손익"><Fig v={r.pnl} cls={r.pnlTone ?? ''} /></span>
            <span role="cell" data-k="승률"><Fig v={r.win} /></span>
            <span role="cell" data-k="열린"><Fig v={r.open} /></span>
            <span role="cell" data-k="갱신"><Fig v={r.updated} /></span>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ───────── 트레이딩룸 ───────── */

const VIA: Record<TradingRoomView['via'], string> = { live: '실시간', snapshot: '스냅샷', none: '데이터 없음' };

function Workstream({ w }: { w: TradingWorkstream }) {
  return (
    <article className={`hs-card tr-ws ${stateClass(w.state)}`} aria-label={`${w.label} 워크스트림`} data-testid={`tr-ws-${w.id}`}>
      <div className="hs-card-top">
        <h4>{w.label}</h4>
        {w.badge && <span className={`hs-badge ${w.badge === 'LIVE' ? 'tr-live' : ''}`}>{w.badge}</span>}
        <Pill state={w.state} />
      </div>
      {w.rows.length > 0 ? (
        <dl className="hs-rows">
          {w.rows.map((r, i) => <div key={i}><dt>{r.label}</dt><dd className={r.status ?? ''}>{r.value}</dd></div>)}
        </dl>
      ) : <div className="sec-empty">지표 없음</div>}
      {/* each workstream's own PnL line, kept inside its card so nothing invites adding them up */}
      <div className="tr-pnl" data-testid={`tr-pnl-${w.id}`}>
        <span className="k">{w.label} PnL</span>
        <b className={w.pnl === null ? 'tr-dim' : ''}>{w.pnl ?? '미보고'}</b>
        <span className="tr-dim">{w.pnlNote}</span>
      </div>
      {w.note && <p className="hs-card-note">{w.note}</p>}
    </article>
  );
}

function Room({ r, now }: { r: TradingRoomView; now: number }) {
  // 멈춘 워크스트림(7일 넘게 값이 안 바뀜)은 정상으로도 경고로도 세지 않는다 — 분모에서도 뺀다
  const live = r.workstreams.filter((w) => !w.stale), halted = r.workstreams.filter((w) => w.stale);
  const okN = live.filter((w) => w.state === 'ok').length;
  const note = r.via === 'none' ? '봇도 스냅샷도 없음' : <>{VIA[r.via]}{r.stage ? ` · ${r.stage}` : ''}{r.generatedAt ? ` · ${r.via === 'live' ? '생성' : '스냅샷'} ${relTime(r.generatedAt, now)}` : ''}</>;
  return (
    <Sec title="트레이딩룸" testid="tr-room" note={note} right={<span className={`hub-st ${r.via === 'none' ? 'bad' : r.stale ? 'warn' : r.via === 'snapshot' ? '' : 'ok'}`}><i />{VIA[r.via]}</span>}>
      {r.via === 'snapshot' && (
        <div className={`tr-band ${r.stale ? 'warn' : 'info'}`} role="status" data-testid="tr-snapshot-band">
          <b>{r.stale ? '오래된 스냅샷' : '스냅샷으로 표시 중'}</b>
          <span> · 봇이 응답하지 않아 저장된 스냅샷을 보여줌{r.ageH !== null ? ` · ${fmt(r.ageH, 1)}h 전 생성` : ''}{r.stale ? ' · 24시간 넘음, 지금 상태와 다를 수 있음' : ''}</span>
        </div>
      )}
      {r.via === 'none' && <Down what="트레이딩룸 봇" error={null} hint="저장된 스냅샷도 없어 표시할 값이 없음." />}
      <Mini items={[
        { k: '워크스트림', v: `${okN}/${live.length} 정상`, s: okN === live.length ? 'ok' : okN ? 'warn' : 'bad' },
        { k: '상태 · 단계', v: `${r.kpis[0]?.value ?? '—'} · ${r.stage ?? '—'}` },
        { k: '봇 자체 스냅샷', v: r.botSnapshotAgeH === null ? '—' : `${fmt(r.botSnapshotAgeH, 1)}h 전`, s: r.via !== 'live' && r.botSnapshotAgeH !== null && r.botSnapshotAgeH > 24 ? 'warn' : '' },
        { k: '알림', v: int(r.alerts.length), s: r.alerts.some((a) => a.level === 'bad') ? 'bad' : r.alerts.some((a) => a.level === 'warn') ? 'warn' : '' },
      ]} />
      <p className="tr-rule">세 워크스트림은 따로 본다 · PnL 은 워크스트림별 표시, 합산 없음</p>
      <div className="tr-wss" data-testid="tr-workstreams">
        {live.map((w) => <Workstream key={w.id} w={w} />)}
      </div>
      {halted.length > 0 && (
        <details className="tr-halted" data-testid="tr-halted-ws">
          <summary>멈춘 워크스트림 {halted.length}개 · 정상 수에 안 넣음</summary>
          <div className="tr-wss">{halted.map((w) => <Workstream key={w.id} w={w} />)}</div>
        </details>
      )}
      {r.alerts.length > 0 && <Alerts alerts={r.alerts} now={now} />}
    </Sec>
  );
}

/* ───────── 페이퍼 엔진 (the books are the 페이퍼 북 board) ───────── */

function Paper({ p }: { p: Ver2Paper }) {
  const openN = p.open.length;
  const note = p.ok ? <>{p.books.length}북 · 열린 {openN} · 마지막 확인 {hm(p.lastPollKst)}</> : saidError(p.error);
  return (
    <Sec title="페이퍼 엔진" testid="tr-paper" note={note} right={p.ok ? <span className={`hub-st ${p.live ? 'bad' : 'ok'}`}><i />{p.live ? 'LIVE?!' : 'PAPER'}</span> : <span className="hub-st bad"><i />응답 없음</span>}>
      {!p.ok && <Down what="페이퍼 엔진" error={p.error} hint="엔진이 멈췄거나 느립니다. 이 화면은 엔진을 다시 시작하지 않습니다." />}
      {p.ok && (
        <>
          {p.live && <div className="tr-band bad" role="alert"><b>엔진이 실거래 모드로 응답</b><span> · 모의 전용이어야 함, 엔진 쪽에서 확인 필요</span></div>}
          <Mini items={[
            { k: '모드', v: p.mode ?? '—', s: p.live ? 'bad' : 'ok' },
            { k: '가동', v: uptime(p.uptimeS) },
            { k: '루프 · 오류', v: `${int(p.loops)} · ${int(p.errors)}`, s: p.errors ? 'warn' : '' },
            { k: '확인 주기 · 수수료', v: `${p.pollS === null ? '—' : `${p.pollS}s`} · ${p.feePct === null ? '—' : `${p.feePct}%`}` },
            { k: '시작', v: hm(p.startedKst) },
            { k: '시세', v: p.exchangeData ?? '—' },
          ]} />
          {p.lastError && <p className="tr-err">마지막 오류{why(p.lastError) || ' · 기록됨'}</p>}
          <p className="tr-rule">북별 수익률·낙폭은 위 페이퍼 북에 있음</p>
          {p.disclaimer && <p className="tr-rule">{p.disclaimer}{p.rules ? ` · ${p.rules}` : ''}</p>}
        </>
      )}
    </Sec>
  );
}

function Equity({ p }: { p: Ver2Paper }) {
  if (!p.ok || !p.equity || p.equity.series.length === 0) return null;
  const e = p.equity;
  return (
    <Sec title="북별 자산 곡선" testid="tr-equity" note={`${e.series.length}북 · ${e.x.length}점 · KST`}>
      <Chart s={{ kind: 'chart', title: '북별 자산 곡선', x: e.x, series: e.series, unit: '$' }} />
    </Sec>
  );
}

function Positions({ p }: { p: Ver2Paper }) {
  if (!p.ok) return null;
  return (
    <Sec title="열린 포지션 (모의)" testid="tr-open" note={p.open.length ? `${p.open.length}건` : '없음'}>
      {p.open.length === 0 ? <div className="sec-empty">열린 모의 포지션 없음</div> : (
        <div className="tr-tw"><table className="t tr-t">
          <thead><tr><th>북</th><th>심볼</th><th>방향</th><th className="n">진입</th><th className="n">현재</th><th className="n">손절</th><th className="n">익절</th><th className="n">수량</th><th className="n">미실현</th><th>진입 시각</th></tr></thead>
          <tbody>
            {p.open.map((o, i) => (
              <tr key={i}><td>{sessionName(o.book)}</td><td><b>{o.sym}</b></td><td className={o.side === 'long' ? 'st-ok' : 'st-bad'}>{side(o.side)}</td><td className="n">{px(o.entry)}</td><td className="n">{px(o.mark)}</td><td className="n">{px(o.stop)}</td><td className="n">{px(o.tp)}</td><td className="n">{fmt(o.qty, 4)}</td><td className={`n ${tone(o.upnl)}`}>{sgn(o.upnl)}{o.upnlPct === null ? '' : ` (${sgn(o.upnlPct)}%)`}</td><td className="tr-dim">{hm(o.entryKst)}</td></tr>
            ))}
          </tbody>
        </table></div>
      )}
    </Sec>
  );
}

function Trades({ p }: { p: Ver2Paper }) {
  if (!p.ok) return null;
  return (
    <Sec title="최근 모의 체결" testid="tr-trades" note={p.trades.length ? `최근 ${p.trades.length}건 · PnL 은 북별 개별 값` : '없음'}>
      {p.trades.length === 0 ? <div className="sec-empty">체결 없음</div> : (
        <div className="tr-tw"><table className="t tr-t">
          <thead><tr><th>청산 시각</th><th>북</th><th>심볼</th><th>방향</th><th className="n">진입</th><th className="n">청산</th><th>사유</th><th className="n">PnL</th><th className="n">R</th></tr></thead>
          <tbody>
            {p.trades.map((t, i) => (
              <tr key={i}><td className="tr-dim">{hm(t.exitKst)}</td><td>{sessionName(t.book)}</td><td><b>{t.sym}</b></td><td>{side(t.side)}</td><td className="n">{px(t.entry)}</td><td className="n">{px(t.exit)}</td><td className={t.reason === 'tp' ? 'st-ok' : t.reason === 'stop' ? 'st-bad' : ''}>{reason(t.reason)}</td><td className={`n ${tone(t.pnl)}`}>{sgn(t.pnl)}</td><td className={`n ${tone(t.r)}`}>{sgn(t.r)}</td></tr>
            ))}
          </tbody>
        </table></div>
      )}
    </Sec>
  );
}

function Events({ p }: { p: Ver2Paper }) {
  if (!p.ok || p.events.length === 0) return null;
  return (
    <Sec title="엔진 이벤트" testid="tr-events" note={`최근 ${p.events.length}건`}>
      <ul className="tr-ev">
        {p.events.map((e, i) => <li key={i}><span className="tr-dim tr-mono">{e.kst ?? '—'}</span><span className={`hs-badge ev-${e.kind}`}>{e.kind}</span><span className="tx">{e.msg}</span></li>)}
      </ul>
    </Sec>
  );
}

/* ───────── 원장 ───────── */

/**
 * The paper engine's hash-chained ledger, as one part of the room's single 원장 · 연구 증빙 section (HubPage): the other
 * part is the 연구소 summary's evidence (LabPanel `part`). One section heading above both; each part names its source.
 */
export function LedgerPart({ l }: { l: Ver2Ledger }) {
  const v = l.verify;
  const vState: HubState = v === null ? 'unknown' : v.ok === true ? 'ok' : 'down';
  return (
    <div className="tr-part" data-testid="tr-ledger" data-source="paper-engine">
      <h3 className="tr-part-h"><span>원장</span><small className="tr-part-src">출처 · 페이퍼 엔진(트레이딩-ver2) 원장 서비스</small><span className="n tr-note">{l.ok ? <>{int(l.records)}건 · 마지막 확인 {hm(l.lastPollKst)}</> : saidError(l.error)}</span><span className="tr-right">{l.ok ? <span className={`hub-st ${stateClass(vState)}`}><i />검증 {v === null ? '—' : v.ok === true ? '통과' : '실패'}</span> : <span className="hub-st bad"><i />응답 없음</span>}</span></h3>
      {!l.ok && <Down what="원장" error={l.error} hint="원장 서비스가 멈췄거나 느립니다. 이 화면은 원장 기록을 건드리지 않습니다." />}
      {l.ok && (
        <>
          <Mini items={[
            { k: '해시 체인 검증', v: v === null ? '—' : v.ok === true ? (v.n === l.records ? '통과 · 전체 기록' : `통과 · ${int(v.n)}건`) : `실패${why(v.msg)}`, s: v === null ? '' : v.ok === true ? 'ok' : 'bad' },
            { k: '엔진 준비', v: l.engineReady === null ? '—' : l.engineReady ? '예' : '아니오', s: l.engineReady === false ? 'warn' : '' },
            { k: '오류', v: int(l.errors), s: l.errors ? 'warn' : '' },
            { k: '지연 한도', v: l.maxLatencyS === null ? '—' : `${l.maxLatencyS}s` },
          ]} />
          {v && v.warnings.length > 0 && <ul className="tr-warns">{v.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>}
          {l.lastError && <p className="tr-err">마지막 오류{why(l.lastError) || ' · 기록됨'}</p>}
          {l.stats.length > 0 && (
            <div className="tr-tw"><table className="t tr-t" aria-label="북별 원장 통계">
              <thead><tr><th>북</th><th className="n">신호 (인증)</th><th className="n">청산 (인증)</th><th className="n">인증 R 합</th><th className="n">지연 중앙값</th><th>진행</th></tr></thead>
              <tbody>
                {l.stats.map((s) => <tr key={s.book}><td><b>{sessionName(s.book)}</b></td><td className="n">{int(s.signals)} ({int(s.signalsCert)})</td><td className="n">{int(s.exits)} ({int(s.exitsCert)})</td><td className="n">{sgn(s.rCertSum)}</td><td className="n">{s.latencyMedianS === null ? '—' : `${fmt(s.latencyMedianS, 0)}s`}</td><td>{s.progress ?? '—'}</td></tr>)}
              </tbody>
            </table></div>
          )}
          {/* 긴 최근 기록 표는 접어 둔다 (2026-12-03) — 지우지 않고, 열면 그대로 */}
          {l.recent.length > 0 && (
            <details className="tr-fold" data-testid="tr-ledger-recent">
            <summary>최근 원장 기록 <span className="num">{int(l.recent.length)}줄</span></summary>
            <div className="tr-tw"><table className="t tr-t" aria-label="최근 원장 기록">
              <thead><tr><th className="n">#</th><th>시각</th><th>종류</th><th>전략</th><th>심볼</th><th>방향</th><th>사유</th><th className="n">모의 손익</th><th className="n">R</th><th>인증</th></tr></thead>
              <tbody>
                {l.recent.map((r, i) => <tr key={i}><td className="n tr-dim">{int(r.seq)}</td><td className="tr-dim">{r.tsKst ? r.tsKst.slice(5) : '—'}</td><td>{ledgerKind(r.kind)}</td><td>{sessionName(r.strategy)}</td><td><b>{r.sym}</b></td><td>{side(r.side)}</td><td>{r.reason ? reason(r.reason) : ''}</td><td className={`n ${tone(r.pnlPaper)}`}>{sgn(r.pnlPaper)}</td><td className="n">{sgn(r.rPaper)}</td><td className={r.certifiable ? 'st-ok' : 'tr-dim'}>{r.certifiable === null ? '—' : r.certifiable ? '예' : '아니오'}</td></tr>)}
              </tbody>
            </table></div>
            </details>
          )}
        </>
      )}
    </div>
  );
}

/* ───────── page ───────── */

export function TradingHome({ t, now }: { t: TradingMerged; now: number }) {
  const { room, ver2 } = t;
  return (
    <div className="tr" data-testid="trading-home">
      <div className="tr-ro" role="note">
        <b>읽기 전용</b>
        <span>모의 거래만 · 트레이딩룸과 트레이딩-ver2(페이퍼 엔진 · 원장)의 결과를 읽어 합쳐 보여줌 · 제어 없음 · 작업 흐름별 손익은 합산 안 함</span>
      </div>
      <div className="tr-grid">
        <Room r={room} now={now} />
        <Paper p={ver2.paper} />
      </div>
      <Equity p={ver2.paper} />
      <div className="tr-grid">
        <Positions p={ver2.paper} />
        <Trades p={ver2.paper} />
      </div>
      {/* the ledger is the first part of the room's 원장 · 연구 증빙 section, under the page's own boards (HubPage) */}
      <Events p={ver2.paper} />
    </div>
  );
}
