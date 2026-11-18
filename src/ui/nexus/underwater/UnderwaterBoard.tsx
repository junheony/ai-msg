/**
 * NEXUS > 지갑·온체인 > 손실 큰손 입금 (허브 전용 화면, 2026-11-18).
 * 물린 채(평단보다 크게 손실) 오래 든 큰손이 거래소 입금 주소로 코인을 보내면 감지기가 잡는다 — 팔 준비라는 뜻이라 숏 후보.
 * 원천: 허브 GET /api/hub/underwater(서버 hub/underwater.ts, status.json 읽기만). 1분마다 다시 읽는다. 거래는 전부 모의.
 *
 * 순서(오너 규칙): 헤드라인 = 24시간 경보 수(크게) → 바로 아래 정하실 일(경보 카드: 금액 먼저, 판정·진입·목표·손절·펀딩·슬리피지)
 *   → 백테스트 줄(모의) → 관찰 목록 · 인프라 한 줄(접힘) → 24시간 이전(접힘) → 기준·체인 지연.
 * 한 이벤트는 한 곳에만: 경보는 위 카드에만, 아래 목록은 관찰 + 인프라만. 백테스트 상위에서도 위에 나온 id 는 뺀다.
 * 헤드라인 숫자는 counts_24h 가 아니라 events 를 status.ts 기준 24시간으로 거른 같은 배열에서 센다(splitTiers) — 테스트가 고정.
 */
import { useEffect, useState } from 'react';
import './underwater.css';
import { ownerText } from '../../../shared/devtext';
import { DAY_S, STAGE_LABEL, splitTiers, type UwBacktest, type UwCard, type UwEvent, type UwStatus, type UwView } from '../../../shared/underwater';

export const UNDERWATER_URL = '/api/hub/underwater';
const POLL_MS = 60_000;
/** 감지기는 1분마다 쓴다 — 이만큼 안 바뀌면 멈춘 것. */
const STALE_S = 15 * 60;
const LAG_WARN_S = 300;

// ── 숫자 · 말 ─────────────────────────────────────────────────────────
export const usd = (v: number | null | undefined): string => {
  if (v == null) return '—';
  const a = Math.abs(v);
  if (a >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `$${(v / 1e6).toFixed(a >= 1e7 ? 1 : 2)}M`;
  if (a >= 1e3) return `$${(v / 1e3).toFixed(a >= 1e5 ? 0 : 1)}K`;
  return `$${Math.round(v).toLocaleString('en-US')}`;
};
export const qty = (v: number | null): string => {
  if (v == null) return '—';
  const a = Math.abs(v);
  if (a >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
  return v.toLocaleString('en-US', { maximumFractionDigits: 2 });
};
/** 가격: 1 미만은 유효숫자 4자리(0.09972), 그 위는 소수 2~4자리. */
export const price = (v: number | null): string => {
  if (v == null) return '—';
  const a = Math.abs(v);
  if (a === 0) return '0';
  if (a < 1) return String(Number(v.toPrecision(4)));
  if (a < 100) return v.toLocaleString('en-US', { maximumFractionDigits: 4 });
  return v.toLocaleString('en-US', { maximumFractionDigits: 2 });
};
const pct = (v: number | null, d = 1, sign = false): string => (v == null ? '—' : `${sign && v > 0 ? '+' : ''}${v.toFixed(d).replace('-', '−')}%`);
/** 비율(0.0001) → 퍼센트 글자(0.010%). */
const ratePct = (v: number | null, d = 3): string => (v == null ? '—' : `${v > 0 ? '+' : ''}${(v * 100).toFixed(d).replace('-', '−')}%`);
export const dur = (s: number | null): string => {
  if (s == null) return '—';
  const t = Math.max(0, Math.round(s));
  if (t < 60) return `${t}초`;
  if (t < 3600) return `${Math.floor(t / 60)}분${t % 60 ? ` ${t % 60}초` : ''}`;
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60);
  return h < 48 ? `${h}시간${m ? ` ${m}분` : ''}` : `${Math.round(t / 86400)}일`;
};
const KST = 9 * 3600;
const kstDay = (t: number) => new Date((t + KST) * 1000).toISOString().slice(5, 10);
/** 감지 시각: 같은 날(KST)이면 14:02, 아니면 11-17 22:10. */
export const when = (t: number | null, ref: number): string => {
  if (t == null) return '—';
  const iso = new Date((t + KST) * 1000).toISOString();
  return kstDay(t) === kstDay(ref) ? iso.slice(11, 16) : `${iso.slice(5, 10)} ${iso.slice(11, 16)}`;
};

const VENUE: Record<string, string> = {
  coinbase: 'Coinbase', binance: 'Binance', bitget: 'Bitget', bybit: 'Bybit', okx: 'OKX', upbit: 'Upbit', bithumb: 'Bithumb', gate: 'Gate', gateio: 'Gate',
  kucoin: 'KuCoin', mexc: 'MEXC', htx: 'HTX', huobi: 'HTX', kraken: 'Kraken', hyperliquid: 'Hyperliquid', bitfinex: 'Bitfinex', crypto: 'Crypto.com', bingx: 'BingX', lbank: 'LBank',
};
/** 거래소 이름: 알려진 소문자 id 는 상표대로, 나머지는 밑줄·하이픈을 띄어쓰기로(개발자 글자가 화면에 안 나가게). */
export const venueName = (v: string | null | undefined): string => {
  if (!v) return '—';
  const k = v.toLowerCase().replace(/[\s_-]+/g, '');
  if (VENUE[k]) return VENUE[k]!;
  const w = v.replace(/^crypto[_-]?com(?=[_-]|$)/i, 'Crypto.com').replace(/[_-]+/g, ' ').trim();
  return /[A-Z]/.test(v) ? w : w.replace(/(^|\s)[a-z]/g, (c) => c.toUpperCase());
};
const CHAIN: Record<string, string> = { ethereum: 'ETH', eth: 'ETH', bsc: 'BSC', base: 'Base', arbitrum: 'Arbitrum', solana: 'Solana' };
const chainName = (c: string) => CHAIN[c.toLowerCase()] ?? venueName(c);
const EXPLORER: Record<string, string> = { ethereum: 'https://etherscan.io', bsc: 'https://bscscan.com', base: 'https://basescan.org' };
const txUrl = (e: UwEvent) => (EXPLORER[e.chain] && e.tx ? `${EXPLORER[e.chain]}/tx/${e.tx}` : null);
const addrUrl = (e: UwEvent, a: string) => (EXPLORER[e.chain] && a ? `${EXPLORER[e.chain]}/address/${a}` : null);
const short = (a: string) => (a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);
const say = (t: string) => ownerText(t);
/** alert_text 3줄(제목 / 뜻: … / 행동: …) → 이름 붙은 줄. */
export function alertLines(t: string): { title: string; mean: string; act: string } {
  const ls = t.split('\n').map((x) => x.trim()).filter(Boolean);
  const find = (p: string) => (ls.find((x) => x.startsWith(p)) ?? '').slice(p.length).trim();
  return { title: ls[0] ?? '', mean: find('뜻:'), act: find('행동:') };
}

const VERDICT_CLASS: Record<string, string> = { '숏 가능': 'go', '숏 불가': 'no', '데이터 부족': 'na' };
const verdictClass = (v: string) => VERDICT_CLASS[v] ?? 'hold';

// ── 조각 ──────────────────────────────────────────────────────────────
function Verdict({ v }: { v: string }) {
  return <span className={`uw-verdict ${verdictClass(v)}`}>{v}</span>;
}

function Facts({ e }: { e: UwEvent }) {
  return (
    <ul className="uw-facts">
      <li><span className="k">손실</span> <b className="uw-num dn">{e.loss_pct == null ? '—' : `${e.loss_pct.toFixed(0)}%`}</b>{e.avg_px != null && e.px != null ? <span className="uw-faint"> 평단 {price(e.avg_px)} → {price(e.px)}</span> : null}</li>
      <li><span className="k">보유</span> <b className="uw-num">{e.hold_days == null ? '—' : `${Math.round(e.hold_days)}일`}</b></li>
      {e.circ_pct != null ? <li><span className="k">유통량</span> <b className="uw-num">{pct(e.circ_pct, 2)}</b></li> : null}
      {e.vol_mult != null ? <li><span className="k">하루 거래량의</span> <b className="uw-num">{Math.round(e.vol_mult * 100)}%</b></li> : null}
      {e.remaining_usd != null ? <li><span className="k">지갑에 남음</span> <b className="uw-num">{usd(e.remaining_usd)}</b></li> : null}
    </ul>
  );
}

function Levels({ c }: { c: UwCard }) {
  const L = c.levels;
  return (
    <dl className="uw-levels" data-testid="uw-levels">
      <div><dt>진입</dt><dd className="uw-num">{price(L.entry)}</dd>{c.entry_zone ? <dd className="uw-faint uw-num sub">{price(c.entry_zone[0])}~{price(c.entry_zone[1])}</dd> : null}</div>
      <div><dt>목표</dt><dd className="uw-num">{price(L.target)}</dd><dd className="uw-num sub up">{pct(L.target_pct == null ? null : -Math.abs(L.target_pct) * 100, 1, true)}</dd></div>
      <div><dt>손절</dt><dd className="uw-num">{price(L.stop)}</dd><dd className="uw-num sub dn">{pct(L.stop_pct == null ? null : Math.abs(L.stop_pct) * 100, 1, true)}</dd></div>
      <div><dt>손익비</dt><dd className="uw-num">{L.rr == null ? '—' : L.rr.toFixed(1)}</dd></div>
    </dl>
  );
}

/** 펀딩: 8시간 기준으로 맞춘 값 + 거래소 원값·주기. 숏 쪽에서 받는지 내는지. */
export function fundingText(c: Pick<UwCard, 'funding_8h' | 'funding_raw' | 'funding_interval_h'>): { main: string; raw: string | null; side: string | null } {
  const main = c.funding_8h == null ? '—' : `${ratePct(c.funding_8h)} / 8시간`;
  const raw = c.funding_raw != null && c.funding_interval_h != null && c.funding_interval_h !== 8 ? `원값 ${ratePct(c.funding_raw)} / ${c.funding_interval_h}시간` : null;
  const side = c.funding_8h == null || c.funding_8h === 0 ? null : c.funding_8h > 0 ? '숏이 받음' : '숏이 냄';
  return { main, raw, side };
}

function Card({ e, refTs }: { e: UwEvent; refTs: number }) {
  const c = e.card;
  const a = alertLines(e.alert_text);
  const tx = txUrl(e);
  const f = c ? fundingText(c) : null;
  return (
    <article className="uw-card" data-testid="uw-alarm" data-id={e.id}>
      <header className="uw-card-h">
        <div className="uw-amt">
          <b className="uw-usd">{usd(e.usd)}</b>
          <span className="uw-sym">{e.sym}</span>
          <span className="uw-to">→ {venueName(e.venue)}</span>
        </div>
        {c ? <Verdict v={c.verdict} /> : <span className="uw-verdict na">판정 없음</span>}
      </header>
      <p className="uw-meta">
        <span>{STAGE_LABEL[e.stage]}</span>
        <span>{chainName(e.chain)}</span>
        <span>{qty(e.amount)} {e.sym} @ {price(e.px)}</span>
        <span>{when(e.detect_ts, refTs)} 감지{e.delay_s != null ? ` · 입금 후 ${dur(e.delay_s)}` : ''}</span>
      </p>
      <Facts e={e} />
      {c ? (
        <div className="uw-plan">
          <Levels c={c} />
          <ul className="uw-exec">
            <li><span className="k">거래소</span> <b>{venueName(c.best_venue)}</b></li>
            <li><span className="k">펀딩</span> <b className="uw-num">{f!.main}</b>{f!.raw ? <span className="uw-faint"> ({f!.raw})</span> : null}{f!.side ? <span className="uw-faint"> · {f!.side}</span> : null}</li>
            <li><span className="k">슬리피지</span> <b className="uw-num">{pct(c.slippage_pct == null ? null : c.slippage_pct * 100, 2)}</b>{c.size_usd != null ? <span className="uw-faint"> · {usd(c.size_usd)} 기준</span> : null}</li>
            {c.spot_depth_bid_2pct_usd != null ? <li><span className="k">현물 매수벽(2%)</span> <b className="uw-num">{usd(c.spot_depth_bid_2pct_usd)}</b></li> : null}
          </ul>
          {c.why.length ? <ol className="uw-why">{c.why.map((w, i) => <li key={i}>{say(w)}</li>)}</ol> : null}
          {c.hedge.length ? <p className="uw-hedge"><b>헤지 의심</b> {c.hedge.map(say).join(' · ')}</p> : null}
        </div>
      ) : a.act ? <p className="uw-act">{say(a.act)}</p> : null}
      {e.poison?.length ? <p className="uw-hedge"><b>주의</b> {e.poison.map(say).join(' · ')}</p> : null}
      <details className="uw-more">
        <summary>주소 · 거래 · 거래소별 숫자</summary>
        <dl className="uw-addr">
          <div><dt>보낸 지갑</dt><dd>{addrUrl(e, e.sender) ? <a href={addrUrl(e, e.sender)!} target="_blank" rel="noreferrer"><code>{e.sender}</code></a> : <code>{e.sender || '—'}</code>}</dd></div>
          <div><dt>입금 주소</dt><dd>{addrUrl(e, e.deposit_addr) ? <a href={addrUrl(e, e.deposit_addr)!} target="_blank" rel="noreferrer"><code>{e.deposit_addr}</code></a> : <code>{e.deposit_addr || '—'}</code>}</dd></div>
          {tx ? <div><dt>거래</dt><dd><a href={tx} target="_blank" rel="noreferrer">익스플로러에서 보기 <code>{short(e.tx)}</code></a></dd></div> : null}
        </dl>
        {e.size_reasons.length ? <p className="uw-small">큰 이유: {e.size_reasons.map(say).join(' · ')}</p> : null}
        {c?.venues.length ? (
          <ul className="uw-venues">
            {c.venues.map((v) => (
              <li key={v.venue}>
                <b>{venueName(v.venue)}</b>
                <span>펀딩 {ratePct(v.funding_rate)}{v.funding_interval_h ? ` / ${v.funding_interval_h}시간` : ''}</span>
                <span>미결제 {usd(v.oi_usd)}{v.oi_change_6h != null ? ` (6시간 ${pct(v.oi_change_6h, 1, true)})` : ''}</span>
                <span>매수벽 {usd(v.depth_bid_2pct_usd)}</span>
                {c.borrow[v.venue] != null ? <span>{c.borrow[v.venue] ? '현물 빌림 가능' : '현물 빌림 불가'}</span> : null}
              </li>
            ))}
          </ul>
        ) : null}
        {a.title ? <p className="uw-small">알림: {say(a.title)}{a.mean ? ` — ${say(a.mean)}` : ''}{a.act && c ? ` — ${say(a.act)}` : ''}</p> : null}
      </details>
    </article>
  );
}

function Row({ e, refTs }: { e: UwEvent; refTs: number }) {
  const a = alertLines(e.alert_text);
  return (
    <li className="uw-row" data-testid={`uw-row-${e.tier}`} data-id={e.id}>
      <b className="uw-num uw-row-usd">{usd(e.usd)}</b>
      <span className="uw-row-id"><b>{e.sym}</b> <span className="uw-faint">→ {venueName(e.venue)}</span></span>
      <span className="uw-row-f">
        {e.tier === 'infra'
          ? <span>{e.infra ? say(e.infra) : '거래소·브리지 쪽 이동'}</span>
          : <>{e.loss_pct != null ? <span className="dn">손실 {e.loss_pct.toFixed(0)}%</span> : null}{e.hold_days != null ? <span>보유 {Math.round(e.hold_days)}일</span> : null}<span>{STAGE_LABEL[e.stage]}</span>{e.card ? <Verdict v={e.card.verdict} /> : null}</>}
      </span>
      <span className="uw-row-t uw-faint">{when(e.detect_ts, refTs)}</span>
      {e.tier !== 'infra' && (a.mean || a.title) ? <span className="uw-row-why">{say(a.mean || a.title)}</span> : null}
    </li>
  );
}

function Backtest({ b, shown, refTs }: { b: UwBacktest; shown: Set<string>; refTs: number }) {
  const al = b.alarm;
  const top = b.top.filter((e) => !shown.has(e.id));
  const sy = b.syrup;
  return (
    <section className="uw-bt" data-testid="uw-backtest" aria-labelledby="uw-bt-h">
      <header className="uw-sh">
        <h3 id="uw-bt-h">백테스트</h3>
        <p className="uw-faint">지난 {b.days ?? '—'}일 · 이벤트 {b.n_events ?? '—'}건 · 모의 거래로만 셈</p>
      </header>
      <dl className="uw-strip">
        <div><dt>경보 / 하루</dt><dd className="uw-num">{b.alarms_per_day == null ? '—' : b.alarms_per_day.toFixed(1)}</dd><dd className="sub">관찰 {b.watch_per_day == null ? '—' : b.watch_per_day.toFixed(1)}</dd></div>
        <div><dt>승률</dt><dd className="uw-num">{al.win_rate == null ? '—' : `${Math.round(al.win_rate * 100)}%`}</dd><dd className="sub">{al.n_taken ?? '—'}번 진입</dd></div>
        <div><dt>평균 손익</dt><dd className={'uw-num ' + ((al.avg_pnl_pct ?? 0) >= 0 ? 'up' : 'dn')}>{pct(al.avg_pnl_pct, 2, true)}</dd><dd className="sub">대조군 {pct(al.control_avg_pct, 2, true)} · 차이 <b className={(al.edge_vs_control_pct ?? 0) >= 0 ? 'up' : 'dn'}>{pct(al.edge_vs_control_pct, 2, true)}</b></dd></div>
        <div><dt>감지 지연</dt><dd className="uw-num">{dur(b.delay_s.median_detect)}</dd><dd className="sub">중앙값</dd></div>
        <div><dt>인프라 오탐률</dt><dd className="uw-num">{b.false_positive_rate_infra == null ? '—' : `${Math.round(b.false_positive_rate_infra * 100)}%`}</dd><dd className="sub">인프라로 거른 것 중</dd></div>
        <div data-testid="uw-syrup"><dt>SYRUP 사례</dt><dd className={'uw-num ' + (sy?.caught ? 'up' : 'dn')}>{sy == null ? '—' : sy.caught ? '잡음' : '놓침'}</dd><dd className="sub">{sy?.caught ? `${sy.stage ? STAGE_LABEL[sy.stage] : ''} · ${dur(sy.delay_s)}` : '—'}</dd></div>
      </dl>
      {top.length ? (
        <details className="uw-fold">
          <summary>백테스트 상위 {top.length}건 — 모의 진입·청산</summary>
          <ul className="uw-list">
            {top.map((e) => (
              <li key={e.id} className="uw-row" data-testid="uw-bt-row">
                <b className="uw-num uw-row-usd">{usd(e.usd)}</b>
                <span className="uw-row-id"><b>{e.sym}</b> <span className="uw-faint">→ {venueName(e.venue)}</span></span>
                <span className="uw-row-f">
                  {e.trade ? (e.trade.vetoed ? <span className="uw-faint">진입 안 함(거름)</span> : <span className={(e.trade.pnl_pct ?? 0) >= 0 ? 'up' : 'dn'}>손익 {pct(e.trade.pnl_pct, 1, true)}</span>) : null}
                  {e.trade ? ['1h', '4h', '24h', '72h'].filter((k) => e.trade!.path[k] != null).map((k) => <span key={k} className="uw-num">{k.replace('h', '시간')} {pct(e.trade!.path[k]! * 100, 1, true)}</span>) : null}
                </span>
                <span className="uw-row-t uw-faint">{when(e.detect_ts, refTs)}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

// ── 화면 ──────────────────────────────────────────────────────────────
export function UnderwaterView({ v, now = Date.now() }: { v: UwView; now?: number }) {
  const s: UwStatus | null = v.status;
  if (!s) return <Empty v={v} />;
  const t = splitTiers(s.events, s.ts);
  const shown = new Set([...t.alarm, ...t.watch, ...t.infra, ...t.older].map((e) => e.id));
  const age = now / 1000 - s.ts;
  const lags = Object.entries(s.chains);
  const lagWarn = lags.filter(([, c]) => (c.lag_s ?? 0) > LAG_WARN_S);
  const fileSays = s.counts_24h;
  const mismatch = fileSays.alarm !== t.alarm.length || fileSays.watch !== t.watch.length || fileSays.infra !== t.infra.length;
  const th = s.thresholds;
  return (
    <div className="uw" data-testid="uw-board">
      <header className="uw-head">
        <p className="uw-kicker">
          <span>지갑·온체인 · 손실 큰손 입금</span>
          <span className="uw-paper">모의 거래만 · 실제 주문 없음</span>
          <span className={'uw-faint' + (age > STALE_S ? ' uw-stale' : '')} data-testid="uw-updated">
            업데이트 {when(s.ts, now / 1000)} KST{age > STALE_S ? ` · ${dur(age)}째 안 바뀜` : ''}
          </span>
          {lagWarn.length ? <span className="uw-stale">체인 지연 {lagWarn.map(([k, c]) => `${chainName(k)} ${dur(c.lag_s)}`).join(' · ')}</span> : null}
        </p>
        <div className="uw-hl">
          <b className={'uw-big' + (t.alarm.length ? '' : ' zero')} data-testid="uw-headline">{t.alarm.length}</b>
          <div className="uw-hl-txt">
            <h2>24시간 경보</h2>
            <p>손실 중인 오래된 큰손이 거래소로 보낸 입금 · <span data-testid="uw-hl-watch">관찰 <b className="uw-num">{t.watch.length}</b></span> · <span data-testid="uw-hl-infra">인프라 <b className="uw-num">{t.infra.length}</b></span></p>
          </div>
        </div>
      </header>

      <section className="uw-dec" data-testid="uw-decide" aria-labelledby="uw-dec-h">
        <h3 id="uw-dec-h">정하실 일 <span className="uw-faint">— 숏을 볼지, 경보 {t.alarm.length}건</span></h3>
        {t.alarm.length ? (
          <div className="uw-cards">{t.alarm.map((e) => <Card key={e.id} e={e} refTs={s.ts} />)}</div>
        ) : (
          <p className="uw-none" data-testid="uw-no-alarm">
            지난 24시간 경보 없음. 기준을 넘는 입금이 오면 여기 카드로 뜹니다
            {th.usd_min != null || th.loss_min != null ? <span className="uw-faint"> — {[th.usd_min != null ? `${usd(th.usd_min)} 이상` : '', th.loss_min != null ? `손실 ${th.loss_min}% 이상` : ''].filter(Boolean).join(' · ')}</span> : null}
          </p>
        )}
      </section>

      {s.backtest ? <Backtest b={s.backtest} shown={shown} refTs={s.ts} /> : null}

      <section className="uw-sec" aria-labelledby="uw-w-h">
        <header className="uw-sh">
          <h3 id="uw-w-h">관찰 <span className="uw-num" data-testid="uw-watch-count">{t.watch.length}</span></h3>
          <p className="uw-faint">경보 기준엔 못 미친 입금 · 24시간</p>
        </header>
        {t.watch.length ? <ul className="uw-list" data-testid="uw-watch">{t.watch.map((e) => <Row key={e.id} e={e} refTs={s.ts} />)}</ul> : <p className="uw-none">지난 24시간 관찰 없음</p>}
        {t.infra.length ? (
          <details className="uw-fold" data-testid="uw-infra">
            <summary>인프라 이동 <b className="uw-num">{t.infra.length}</b>건 — 거래소·브리지 쪽 이동이라 숏 신호 아님</summary>
            <ul className="uw-list">{t.infra.map((e) => <Row key={e.id} e={e} refTs={s.ts} />)}</ul>
          </details>
        ) : <p className="uw-faint uw-small">인프라 이동 0건</p>}
        {t.older.length ? (
          <details className="uw-fold" data-testid="uw-older">
            <summary>24시간 이전 <b className="uw-num">{t.older.length}</b>건</summary>
            <ul className="uw-list">{t.older.map((e) => <Row key={e.id} e={e} refTs={s.ts} />)}</ul>
          </details>
        ) : null}
      </section>

      <footer className="uw-foot">
        <p>
          {s.rule ?? <>경보 기준: {[th.usd_min != null ? `${usd(th.usd_min)} 이상` : null, th.circ_pct_min != null ? `유통량 ${th.circ_pct_min}% 이상` : null,
            th.vol_mult_min != null ? `하루 거래량의 ${Math.round(th.vol_mult_min * 100)}% 이상` : null, th.loss_min != null ? `손실 ${th.loss_min}% 이상` : null,
            th.hold_days_min != null ? `${th.hold_days_min}일 넘게 보유` : null].filter(Boolean).join(' · ') || '—'}</>}
        </p>
        <p className="uw-faint">
          {lags.length ? <>체인 따라잡기 {lags.map(([k, c]) => `${chainName(k)} ${dur(c.lag_s)} 뒤`).join(' · ')} · </> : null}
          24시간 = 마지막 업데이트에서 {DAY_S / 3600}시간 전까지
          {mismatch ? ` · 감지기 자체 집계(경보 ${fileSays.alarm} · 관찰 ${fileSays.watch} · 인프라 ${fileSays.infra})와 다름 — 화면은 목록에서 셈` : ''}
        </p>
        <p className="uw-faint">읽기 전용 · 모의 거래만 · 주문·알림 보내기 없음</p>
      </footer>
    </div>
  );
}

function Empty({ v }: { v: UwView }) {
  return (
    <div className="uw" data-testid="uw-board">
      <header className="uw-head">
        <p className="uw-kicker"><span>지갑·온체인 · 손실 큰손 입금</span><span className="uw-paper">모의 거래만 · 실제 주문 없음</span></p>
        <div className="uw-hl">
          <b className="uw-big zero" data-testid="uw-headline">—</b>
          <div className="uw-hl-txt">
            <h2>24시간 경보</h2>
            <p>손실 중인 오래된 큰손이 거래소로 보낸 입금을 잡는 화면</p>
          </div>
        </div>
      </header>
      <section className="uw-dec uw-empty" data-testid="uw-empty">
        <h3>{v.error ? '감지기 상태를 읽지 못함' : '감지기가 아직 상태를 쓰지 않음'}</h3>
        <p>{v.error ? say(v.error) : '감지기를 켜면 1분 안에 이 자리에 24시간 경보·관찰 목록과 백테스트가 뜹니다.'}</p>
        <p className="uw-faint">지어낸 숫자는 보여 주지 않습니다 · 모의 거래만</p>
      </section>
    </div>
  );
}

export default function UnderwaterBoard() {
  const [v, setV] = useState<UwView | null>(null);
  useEffect(() => {
    let on = true;
    const load = () => fetch(UNDERWATER_URL, { credentials: 'same-origin', cache: 'no-store', headers: { accept: 'application/json' } })
      .then((r) => (r.ok ? r.json() : { error: r.status === 404 ? '이 서버엔 감지기 연결이 없음' : `HTTP ${r.status}` }))
      .then((j) => {
        if (!on) return;
        if (j && typeof j.ready === 'boolean') setV(j as UwView);
        else setV({ ready: false, status: null, file_mtime: null, skipped: 0, error: typeof j?.error === 'string' ? j.error : '응답 형식 오류' });
      })
      .catch(() => { if (on) setV((cur) => cur ?? { ready: false, status: null, file_mtime: null, skipped: 0, error: '연결 실패' }); });
    load();
    const t = setInterval(load, POLL_MS);
    return () => { on = false; clearInterval(t); };
  }, []);
  if (v === null) return <div className="uw uw-wait">불러오는 중…</div>;
  return <UnderwaterView v={v} />;
}
