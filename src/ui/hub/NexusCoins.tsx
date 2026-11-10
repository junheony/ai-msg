/**
 * 코인 관측 — the one coin-focused view that replaces the separate 크라임 / 소형주 sections and their chips. Every
 * read-only source the home gets (신호판 운전·대기, 우리 신호 먼저, 소형주 감시, 역분해 기록장) is folded onto ONE row per
 * ticker, each source kept as its own line with its own time and quality label. Nothing here says a crime is proven:
 * a drive is a rule's reading ("추정"), the levels are the feed's estimates, and the FDV is not shown because no source
 * verifies it. One click (the row) opens the detail; the filters only hide rows.
 */
import { useMemo, useState } from 'react';
import type { NexusHome as NexusHomeData, NexusPanel } from '../../shared/hub-types';
import { ageOf, fmtPx, kstDay, sgn, toneOf } from './nexusFmt';
import { Empty, Ext, Sec } from './nexusParts';

export type CoinKind = 'drive' | 'signal' | 'small' | 'wait' | 'book';
export const KIND_KO: Record<CoinKind, string> = { drive: '운전 추정', signal: '우리 신호 먼저', small: '소형주 감시', wait: '대기', book: '기록장' };
/** What each source is — printed next to every line so no number reads as a verdict. */
export const KIND_QUALITY: Record<CoinKind, string> = {
  drive: '신호판 규칙 관측 · 크라임 추정 (입증 아님) · 미검증',
  signal: '우리 규칙 (거래량·미결제약정) · 미검증',
  small: '소형주 감시 점수 · 규칙 기반 · 미검증',
  wait: '채널 글 재검증 대기 · 아직 안 움직임 · 미검증',
  book: '역분해 기록장 · 수동 기록 · 오래됨 · 참고용',
};
const KIND_TONE: Record<CoinKind, string> = { drive: 'warn', signal: 'info', small: '', wait: '', book: '' };
const ORDER: Record<CoinKind, number> = { drive: 0, signal: 1, small: 2, wait: 3, book: 4 };
const ACTIVE: CoinKind[] = ['drive', 'signal', 'small'];
const PHASE_RE = /^[①-⑳]/;
/** 첫 화면에 펼쳐 두는 줄 수 — 나머지는 '더 보기' 한 번(버리지 않음). */
export const COINS_FIRST = 8;

export interface CoinSignal { kind: CoinKind; label: string; at: string | null; detail: string; quality: string; url?: string | null }
export interface CoinRow {
  sym: string;
  kinds: CoinKind[];
  px: number | null;
  /** Which source gave the price (the feed's own value, not an exchange quote we checked). */
  pxFrom: string | null;
  ret1h: number | null;
  ret24h: number | null;
  /** 소형주 감시 stage (매매 금지 …) when the coin is on that watch. */
  smallStage: string;
  /** 역분해 기록장 phase (⑤조정 …) when the coin is in the book. */
  bookStage: string;
  target1: number | null;
  target2: number | null;
  invalid: number | null;
  signals: CoinSignal[];
  latestAt: string | null;
  channelAt: string | null;
  channelUrl: string | null;
  channelN: number | null;
}

const maxIso = (a: string | null, b: string | null): string | null => (!a ? b : !b ? a : Date.parse(b) > Date.parse(a) ? b : a);

/** Fold the panel's lists onto one row per ticker (the ticker string is the identity: the sources all use the base symbol). */
export function mergeCoins(p: NexusPanel): CoinRow[] {
  const rows = new Map<string, CoinRow>();
  const row = (sym: string): CoinRow => {
    let r = rows.get(sym);
    if (!r) { r = { sym, kinds: [], px: null, pxFrom: null, ret1h: null, ret24h: null, smallStage: '', bookStage: '', target1: null, target2: null, invalid: null, signals: [], latestAt: null, channelAt: null, channelUrl: null, channelN: null }; rows.set(sym, r); }
    return r;
  };
  const add = (r: CoinRow, sig: CoinSignal) => { if (!r.kinds.includes(sig.kind)) r.kinds.push(sig.kind); r.signals.push(sig); if (sig.kind !== 'book') r.latestAt = maxIso(r.latestAt, sig.at); };
  const asof = p.asof ?? { signalFirst: null, board: null, small: null, book: null };
  const boardAt = asof.board ?? asof.signalFirst;
  const coin = (kind: 'drive' | 'wait') => (c: NexusPanel['crimeDriving'][number]) => {
    const r = row(c.sym);
    if (r.px === null && c.px !== null) { r.px = c.px; r.pxFrom = '신호판'; }
    r.ret1h ??= c.ret1h; r.ret24h ??= c.ret24h;
    r.target1 ??= c.target1; r.target2 ??= c.target2; r.invalid ??= c.invalid;
    if (PHASE_RE.test(c.stage) && !r.bookStage) r.bookStage = c.stage;
    r.channelAt ??= c.channelAt ?? null; r.channelUrl ??= c.channelUrl ?? null; r.channelN ??= c.channelN ?? null;
    add(r, { kind, label: kind === 'drive' ? '운전 추정 · 지금 움직임' : '대기 · 채널 글 재검증 전', at: boardAt, detail: c.why, quality: KIND_QUALITY[kind] });
  };
  p.crimeDriving.forEach(coin('drive'));
  p.crimeWaiting.forEach(coin('wait'));
  for (const s of p.signalFirst) {
    const r = row(s.sym);
    r.ret1h ??= s.ret1h; r.ret24h ??= s.ret24h;
    add(r, { kind: 'signal', label: s.label, at: s.firstOnAt ?? asof.signalFirst, detail: [s.kinds?.length ? s.kinds.join(' · ') : '', s.why].filter(Boolean).join(' · '), quality: KIND_QUALITY.signal });
  }
  for (const s of p.small) {
    const r = row(s.sym);
    if (r.px === null && s.px != null) { r.px = s.px; r.pxFrom = '소형주 감시'; }
    r.ret1h ??= s.ret1h; r.ret24h ??= s.ret24h;
    r.smallStage = s.stage;
    const first = s.card.split('\n')[0] ?? '';
    add(r, { kind: 'small', label: s.stage || '감시', at: s.lastSignalAt ?? asof.small, detail: [s.score != null ? `점수 ${s.score}` : '', s.band ? `구간 ${s.band}` : '', first].filter(Boolean).join(' · '), quality: KIND_QUALITY.small });
  }
  for (const b of p.book ?? []) {
    const r = row(b.sym);
    if (b.stage) r.bookStage = b.stage;
    add(r, { kind: 'book', label: b.stage ? `단계 ${b.stage}` : '기록만', at: asof.book, detail: b.direction ? `운전 방향 ${b.direction}` : '', quality: KIND_QUALITY.book });
  }
  // channel mention becomes its own line once (the signal board carries it on the drive / wait entry)
  for (const r of rows.values()) {
    if (r.channelAt || r.channelUrl) r.signals.push({ kind: r.kinds[0] ?? 'wait', label: '채널 언급', at: r.channelAt, detail: r.channelN != null ? `${r.channelN}회` : '', quality: '텔레그램 채널 글 · 사실 확인 아님', url: r.channelUrl });
    r.signals.sort((a, b) => ORDER[a.kind] - ORDER[b.kind]);
  }
  const out = [...rows.values()];
  out.sort((a, b) => {
    const oa = Math.min(...a.kinds.map((k) => ORDER[k])), ob = Math.min(...b.kinds.map((k) => ORDER[k]));
    if (oa !== ob) return oa - ob;
    const ra = a.ret24h === null ? -1 : Math.abs(a.ret24h), rb = b.ret24h === null ? -1 : Math.abs(b.ret24h);
    if (ra !== rb) return rb - ra;
    return a.sym.localeCompare(b.sym);
  });
  return out;
}

type Filter = 'active' | 'all' | CoinKind;
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'active', label: '활성' }, { id: 'drive', label: KIND_KO.drive }, { id: 'signal', label: KIND_KO.signal }, { id: 'small', label: KIND_KO.small },
  { id: 'wait', label: KIND_KO.wait }, { id: 'book', label: '기록장만' }, { id: 'all', label: '전체' },
];
const matches = (r: CoinRow, f: Filter): boolean => f === 'all' ? true : f === 'active' ? r.kinds.some((k) => ACTIVE.includes(k)) : f === 'book' ? r.kinds.length === 1 && r.kinds[0] === 'book' : r.kinds.includes(f);

const Badge = ({ kind, text }: { kind: CoinKind; text?: string }) => <span className={`nx-badge ${KIND_TONE[kind]}`.trim()} title={KIND_QUALITY[kind]}>{text ?? KIND_KO[kind]}</span>;

function CoinDetail({ r, now }: { r: CoinRow; now: number }) {
  const hasLevels = r.target1 !== null || r.invalid !== null;
  return (
    <div className="nx-cv-body">
      <ul className="nx-cv-signals" aria-label={`${r.sym} 관측 출처`}>
        {r.signals.map((s, i) => (
          <li key={i}>
            <Badge kind={s.kind} text={s.label === '채널 언급' ? '채널 언급' : undefined} /> <b>{s.label}</b>
            <span className="nx-dim"> · {s.at ? `${kstDay(s.at, now)} KST` : '시각 없음'}</span>
            {s.detail && <span> · {s.detail}</span>}
            <span className="nx-dim"> · {s.quality}</span>
            {s.url && <> · <a href={s.url} target="_blank" rel="noopener noreferrer nofollow">채널 글 ↗</a></>}
          </li>
        ))}
      </ul>
      <p className="nx-cv-levels">
        <span className="nx-dim">핵심 레벨 · </span>
        {hasLevels
          ? <>{r.target1 !== null && <>목표 <b>{fmtPx(r.target1)}</b>{r.target2 !== null ? <> · <b>{fmtPx(r.target2)}</b></> : null} </>}{r.invalid !== null && <>· 무효 <b>{fmtPx(r.invalid)}</b> 아래 </>}<span className="nx-dim">· 신호판 추정 (최근 2주 고저) · 검증된 지지·저항 아님</span></>
          : <span className="nx-dim">없음 · 피드가 레벨을 주지 않음</span>}
      </p>
      <p className="nx-cv-levels"><span className="nx-dim">가격 · </span>{r.px !== null ? <>{fmtPx(r.px)} <span className="nx-dim">· {r.pxFrom} 피드 값 · 거래소 재확인 안 함</span></> : <span className="nx-dim">없음</span>}<span className="nx-dim"> · FDV·시총 확인된 출처 없음 → 표시 안 함</span></p>
      <div className="nx-cv-links">
        <a className="nx-ext in" href={`/?hub=trading#entry=${encodeURIComponent(r.sym)}`} title="트레이딩룸 타점 — 이 코인의 진입 후보와 차트 (연구용 · 미검증)">타점 (트레이딩룸)</a>
        <Ext href={`/crime?sym=${encodeURIComponent(r.sym)}`}>크라임 페이지</Ext>
        {r.kinds.includes('small') && <Ext href="/smallcap">소형주 페이지</Ext>}
      </div>
    </div>
  );
}

export function CoinsSec({ home, now }: { home: NexusHomeData; now: number }) {
  const p = home.panel;
  const rows = useMemo(() => (p ? mergeCoins(p) : []), [p]);
  const [filter, setFilter] = useState<Filter>('active');
  const [all, setAll] = useState(false);
  if (!p) return null;
  const counts = Object.fromEntries(FILTERS.map((f) => [f.id, rows.filter((r) => matches(r, f.id)).length])) as Record<Filter, number>;
  const matched = rows.filter((r) => matches(r, filter));
  const shown = all ? matched : matched.slice(0, COINS_FIRST);
  const asof = p.asof;
  // 1시간 넘게 안 바뀐 출처는 '낡음' — 바이낸스 차단 등으로 수집이 멈추면 숫자가 그 시각에 멈춰 있다.
  const old = (iso: string | null | undefined) => (iso && now - Date.parse(iso) > 3600_000 ? ' 낡음' : '');
  const board = asof?.board ?? asof?.signalFirst ?? null;
  const fresh = asof ? `${[board ? `신호판 ${kstDay(board, now)}${old(board)}` : '신호판 시각 없음', asof.small ? `소형주 ${kstDay(asof.small, now)}${old(asof.small)}` : '', asof.book ? `기록장 ${kstDay(asof.book, now)} (${ageOf(asof.book, now)} · 수동 · 갱신 안 함)` : ''].filter(Boolean).join(' · ')} KST` : '출처 시각 없음';
  // 머리 숫자는 겹치지 않게 나눈다: 활성 + 대기만 + 기록장만 = 전체. 아래 칩은 출처별이라 한 코인이 여러 칩에 들 수 있다.
  const waitOnly = Math.max(0, rows.length - counts.active - counts.book);
  return (
    <Sec title="코인 관측" testid="nx-coins" note={`${rows.length}종 = 활성 ${counts.active} + 대기만 ${waitOnly} + 기록장만 ${counts.book} · 칩은 출처별(겹침 있음) · ${fresh}`} right={<><Ext href="/crime">크라임 전체</Ext> <Ext href="/smallcap">소형주 전체</Ext></>}>
      <div className="nx-cv-filters" role="group" aria-label="코인 관측 필터">
        {FILTERS.map((f) => <button key={f.id} type="button" className={`nx-cv-f${filter === f.id ? ' on' : ''}`} aria-pressed={filter === f.id} onClick={() => { setFilter(f.id); setAll(false); }} data-testid={`nx-cv-f-${f.id}`}>{f.label}<b>{counts[f.id]}</b></button>)}
      </div>
      {matched.length === 0 ? <Empty text={rows.length === 0 ? '지금 관측된 코인 없음' : '이 필터에 해당하는 코인 없음'} /> : (
        <div className="nx-cv-list">
          {shown.map((r) => (
            <details key={r.sym} className="nx-cv" data-testid={`nx-cv-${r.sym}`}>
              <summary>
                <span className="nx-cv-id"><b className="nx-cv-sym">{r.sym}</b><span className="nx-cv-badges">{r.kinds.map((k) => <Badge key={k} kind={k} text={k === 'small' && r.smallStage ? `소형주 ${r.smallStage}` : k === 'book' && r.bookStage ? `기록 ${r.bookStage}` : undefined} />)}{r.bookStage && !r.kinds.includes('book') && <Badge kind="book" text={`기록 ${r.bookStage}`} />}</span></span>
                <span className="nx-cv-nums">
                  <span>{r.px !== null ? fmtPx(r.px) : '가격 미측정'}</span>
                  <span className={`n${toneOf(r.ret1h)}`}>1시간 {sgn(r.ret1h, 1)}</span>
                  <span className={`n${toneOf(r.ret24h)}`}>하루 {sgn(r.ret24h, 1)}</span>
                  {r.target1 !== null && <span className="nx-dim">목표 {fmtPx(r.target1)}</span>}
                  {r.invalid !== null && <span className="nx-dim">무효 {fmtPx(r.invalid)}</span>}
                </span>
                <span className="nx-cv-when nx-dim">{r.latestAt ? `${kstDay(r.latestAt, now)} KST` : '시각 없음'} · 출처 {r.kinds.length}</span>
              </summary>
              <CoinDetail r={r} now={now} />
            </details>
          ))}
        </div>
      )}
      {matched.length > COINS_FIRST && <button type="button" className="nx-more" aria-expanded={all} onClick={() => setAll((x) => !x)} data-testid="nx-cv-more">{all ? '접기' : `${matched.length - COINS_FIRST}종 더 보기`}</button>}
      {filter === 'active' && rows.length > matched.length && <p className="nx-cv-hidden">대기 {counts.wait} · 기록장만 {counts.book} 은 필터로 봄 · 모두 미검증 관측</p>}
    </Sec>
  );
}
