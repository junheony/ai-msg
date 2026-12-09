/**
 * 「감시 중 / 진입자리」 (SR 페이퍼 카드 맨 위, 2026-12-10 오너 OK). 위에서 아래로:
 *   ① 시장 한 줄 — BTC 국면 · SR 파일 나이 · 감시 기록 갱신 시각 (2시간 넘게 안 바뀌면 「낡음」 띠)
 *   ② 진입자리 코인 (맨 위, 셋업 숫자 전부) → 근접 → 내 감시 코인 8개 (따로 묶음) → 관망은 개수만
 *   ③ 가상 포지션 (모의) — 요약 한 줄 · 진행 중 · 최근 종료 · 최근 알림
 * 읽기 전용: 버튼·폼·주문 없음. 파일 이름 · 스키마 · 영어 이름표는 화면에 나오지 않는다 (서버가 한국어로 정리해 보낸다).
 */
import type { SrWatchClosed, SrWatchExitStatus, SrWatchRow, SrWatchVpos, SrWatchView } from '../../shared/sr-watch';
import { watchAgeH, watchIsStale } from '../../shared/sr-watch';
import { fmtAge, fmtPx, fmtR, tone } from './srFmt';

const SIDE_KO = { long: '롱', short: '숏' } as const;
const EXIT_KO: Record<SrWatchExitStatus, string> = { tp: '목표 도달', sl: '손절', be: '본절', time: '보유 만료', expired: '미체결 만료' };
/** `2026-12-10 02:16 KST` → `12/10 02:16` */
export const watchStamp = (s: string | null): string => (s && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(s) ? `${s.slice(5, 7)}/${s.slice(8, 10)} ${s.slice(11, 16)}` : '—');
const etaText = (h: number | null): string | null => (h === null ? null : h <= 1 ? '진입 1시간 안' : h >= 48 ? `진입 ~${Math.round(h / 24)}일` : `진입 ~${Math.round(h)}시간`);
const joinPx = (xs: number[]): string => (xs.length === 0 ? '—' : xs.map(fmtPx).join(' · '));

/** 표 칸: 넓은 화면에선 머리줄 아래 숫자만, 좁은 화면에선 칸마다 이름표가 붙는다. */
function Cell({ k, children, tid }: { k: string; children: React.ReactNode; tid?: string }) {
  return <span className="sw-c num" data-k={k} data-testid={tid}>{children}</span>;
}

function SideChip({ side }: { side: 'long' | 'short' }) { return <span className={`sp-side ${side}`}>{SIDE_KO[side]}</span>; }

function CrimeChips({ row }: { row: SrWatchRow }) {
  if (!row.crimeFlag && !row.crimePhase) return null;
  return (
    <>
      {row.crimeFlag && <span className="sw-flag" data-testid="sw-crime-flag">크라임 경보</span>}
      {row.crimePhase && <span className="sw-phase" data-testid="sw-crime-phase">크라임 단계 · {row.crimePhase}</span>}
    </>
  );
}

const SETUP_HEAD = ['코인', '현재가', '진입', '손절', '목표', '손익비', '점수', '북'];
const VPOS_HEAD = ['코인', '진입', '손절', '목표', '만료'];
function TableHead({ cols, kind }: { cols: string[]; kind: 'setup' | 'vpos' }) {
  return <li className={`sw-th sw-${kind}`} aria-hidden="true">{cols.map((c) => <span key={c}>{c}</span>)}</li>;
}

/** 진입자리 한 줄: 코인 · 방향 · 현재가 · 진입 · 손절 · 목표 · 손익비 · 점수 · 북, 아래 한 줄에 사유. */
function SetupRow({ row }: { row: SrWatchRow }) {
  const s = row.setup;
  const eta = s ? etaText(s.entryEtaH) : null;
  const why = [row.reason || '사유 없음', row.crimePhase ? `크라임 단계 ${row.crimePhase}` : null, eta].filter(Boolean).join(' · ');
  return (
    <li className="sw-tr sw-setup" data-state={row.state} data-testid="sw-row" data-watched={row.watched ? '1' : '0'}>
      <span className="sw-who">
        <b className="sw-sym">{row.base}</b>
        {s && <SideChip side={s.side} />}
        {row.watched && <span className="sw-mine" data-testid="sw-mine">내 감시</span>}
        {row.crimeFlag && <span className="sw-flag" data-testid="sw-crime-flag">크라임 경보</span>}
      </span>
      <Cell k="현재가">{fmtPx(row.price)}</Cell>
      <Cell k={s && s.entries.length > 1 ? '진입 (2분할)' : '진입'} tid="sw-entry">{s ? joinPx(s.entries) : '—'}</Cell>
      <Cell k="손절" tid="sw-sl">{s ? fmtPx(s.sl) : '—'}</Cell>
      <Cell k="목표" tid="sw-tp">{s ? fmtPx(s.tp) : '—'}</Cell>
      <Cell k="손익비" tid="sw-rr">{s?.rr == null ? '—' : s.rr.toFixed(2)}</Cell>
      <Cell k="점수" tid="sw-score">{s?.score == null ? '—' : Math.round(s.score)}</Cell>
      <Cell k="북" tid="sw-book">{s && s.books.length > 0 ? s.books.join(' · ') : '—'}</Cell>
      <p className="sw-why" data-testid="sw-why">{why}</p>
    </li>
  );
}

/** 내 감시 코인: 한 줄씩 (숫자는 진입자리일 때만 위 묶음에서 자세히). */
function WatchedLine({ row }: { row: SrWatchRow }) {
  return (
    <li className="sw-line" data-state={row.state} data-testid="sw-watched-line">
      <b className="sw-sym">{row.base}</b>
      <span className="sw-state" data-state={row.state}>{row.state}</span>
      {row.setup && <SideChip side={row.setup.side} />}
      <span className="sw-px num">{fmtPx(row.price)}</span>
      <CrimeChips row={row} />
      <span className="sw-line-why">{row.reason}</span>
    </li>
  );
}

function VposRow({ p }: { p: SrWatchVpos }) {
  const filled = p.status === 'open';
  const tps = p.tp1 !== null ? `${fmtPx(p.tp1)} → ${fmtPx(p.tp)}` : fmtPx(p.tp);
  return (
    <li className="sw-tr sw-vpos" data-testid="sw-vpos">
      <span className="sw-who">
        <b className="sw-sym">{p.base}</b><SideChip side={p.side} />
        <span className="sw-state" data-state={filled ? 'open' : 'pending'}>{filled ? (p.tp1Done ? '절반 익절' : '체결') : '체결 대기'}</span>
        {p.legsTotal > 1 && <span className="sw-phase">{p.legsFilled}/{p.legsTotal} 체결</span>}
        {p.books.length > 0 && <span className="sw-phase">{p.books.join(' · ')}</span>}
      </span>
      <Cell k={filled ? '평균 체결' : '진입'}>{filled ? fmtPx(p.avgFill) : joinPx(p.entries)}</Cell>
      <Cell k={p.tp1Done ? '손절 (본절로 이동)' : '손절'}>{fmtPx(p.sl)}</Cell>
      <Cell k={p.tp1 !== null ? '목표 (1차 → 2차)' : '목표'}>{tps}</Cell>
      <Cell k={filled ? '보유 만료' : '미체결 만료'}>{watchStamp(filled ? p.holdUntilKst : p.expiryKst)}</Cell>
      {filled && <p className="sw-why">확정 손익 {fmtR(p.realizedR)}</p>}
    </li>
  );
}

function ClosedRow({ c }: { c: SrWatchClosed }) {
  return (
    <li className="sw-crow" data-testid="sw-closed">
      <b className="sw-sym">{c.base}</b><SideChip side={c.side} />
      <span className="sw-state" data-state={c.status}>{EXIT_KO[c.status]}</span>
      <span className={`num ${tone(c.r)}`}>{c.status === 'expired' ? '체결 없음' : fmtR(c.r)}</span>
      <span className="sw-at">{watchStamp(c.atKst)}</span>
    </li>
  );
}

export function SrWatchSection({ watch, now }: { watch: SrWatchView | null | undefined; now: number }) {
  if (watch === undefined) return null; // 이 필드를 모르는 예전 서버
  const head = (
    <h3 className="sp-h">감시 중 / 진입자리 <span className="sp-badge" title="실거래 꺼짐 · 읽기 전용 · 주문 없음" data-testid="sw-paper">모의 거래만</span></h3>
  );
  if (watch === null) {
    return (
      <section className="sp-sec sw" aria-label="감시 중 / 진입자리" data-testid="sw" data-stale="1">
        {head}
        <p className="sp-warn bad" role="alert" data-testid="sw-stale">낡음 — 감시 기록을 읽지 못했어요. 감시가 멈췄거나 파일이 아직 없어요. 숫자를 보여주지 않아요.</p>
      </section>
    );
  }
  const age = watchAgeH(watch, now);
  const stale = watchIsStale(watch, now);
  const entry = watch.rows.filter((r) => r.state === '진입자리');
  const near = watch.rows.filter((r) => r.state === '근접' && !r.watched);
  const mine = watch.rows.filter((r) => r.watched);
  const v = watch.virtual;
  const sm = v.summary;
  return (
    <section className="sp-sec sw" aria-label="감시 중 / 진입자리" data-testid="sw" data-stale={stale ? '1' : '0'}>
      {head}
      {stale && <p className="sp-warn bad" role="alert" data-testid="sw-stale">낡음 — 감시 기록이 {age === null ? '언제 만든 건지 몰라요' : `${fmtAge(age)} 값이에요`}. 감시가 멈췄을 수 있어요. 아래는 그때 기준이에요.</p>}
      {watch.errorCount > 0 && <p className="sp-warn warn" role="status" data-testid="sw-errors">감시 중 일부 확인에 실패했어요 ({watch.errorCount}건).</p>}

      <dl className="sw-market" data-testid="sw-market">
        <div data-testid="sw-btc"><dt>BTC 국면</dt><dd><b className={watch.btc.regime === 'down' ? 'down' : watch.btc.regime === 'up' ? 'up' : ''}>{watch.btc.label}</b>
          <span className="sp-dim num"> · 200일선 대비 {watch.btc.distPct === null ? '—' : `${watch.btc.distPct > 0 ? '+' : watch.btc.distPct < 0 ? '−' : ''}${Math.abs(watch.btc.distPct).toFixed(1)}%`} · {fmtPx(watch.btc.price)}</span></dd></div>
        <div data-testid="sw-sr"><dt>SR 파일</dt><dd><b className={watch.srStale ? 'down' : ''}>{watch.srStale ? '낡음' : '정상'}</b><span className="sp-dim num"> · {fmtAge(watch.srAgeH)}{watch.srStale ? ' — 이 동안은 진입자리 판정을 쉬어요' : ''}</span></dd></div>
        <div data-testid="sw-updated"><dt>감시 갱신</dt><dd><b className={stale ? 'down' : ''}>{stale ? '낡음' : '정상'}</b><span className="sp-dim num"> · {watchStamp(watch.generatedAtKst)} (매시 15분)</span></dd></div>
        <div data-testid="sw-counts"><dt>지금 상태</dt><dd className="num"><b>진입자리 {watch.counts.entry}</b><span className="sp-dim"> · 근접 {watch.counts.near} · 관망 {watch.counts.wait}</span></dd></div>
      </dl>
      {watch.btc.gates.length > 0 && <p className="sw-gates" data-testid="sw-gates"><span className="sp-dim">북별 국면 규칙</span> {watch.btc.gates.map((g) => `${g.book} ${g.rule}`).join(' · ')}</p>}

      <h4 className="sw-sub">진입자리 <span className="sp-dim num">{entry.length}개 · 가격이 존에 닿았고 규칙을 통과한 셋업</span></h4>
      {entry.length > 0
        ? <ul className="sw-list" data-testid="sw-entry-list"><TableHead cols={SETUP_HEAD} kind="setup" />{entry.map((r) => <SetupRow key={r.base} row={r} />)}</ul>
        : <p className="sp-empty" data-testid="sw-entry-empty">지금은 진입자리가 없어요.</p>}

      {near.length > 0 && (
        <>
          <h4 className="sw-sub">근접 <span className="sp-dim num">{near.length}개 · 가격이 존 가까이 오면 진입자리</span></h4>
          <ul className="sw-lines" data-testid="sw-near-list">{near.map((r) => <WatchedLine key={r.base} row={r} />)}</ul>
        </>
      )}

      <h4 className="sw-sub">내 감시 코인 <span className="sp-dim num">{mine.length}개</span></h4>
      {mine.length > 0
        ? <ul className="sw-lines" data-testid="sw-mine-list">{mine.map((r) => <WatchedLine key={r.base} row={r} />)}</ul>
        : <p className="sp-empty">감시 코인 기록이 없어요.</p>}

      <h4 className="sw-sub">가상 포지션 <span className="sp-dim">· 진입자리 알림이 나가면 가상으로 따라가요 (모의)</span></h4>
      <p className="sw-sum num" data-testid="sw-vsum">
        <b>진행 {sm.active}</b><span className="sp-dim"> (체결 {sm.open} · 대기 {sm.pending})</span> · 종료 {sm.closedFilled}건 · 승 {sm.wins} · 미체결 만료 {sm.expired} · 합계 <b className={tone(sm.totalR)}>{fmtR(sm.totalR)}</b>
      </p>
      {v.open.length > 0
        ? <ul className="sw-list" data-testid="sw-vopen"><TableHead cols={VPOS_HEAD} kind="vpos" />{v.open.map((p) => <VposRow key={`${p.base}-${p.createdKst}-${p.side}`} p={p} />)}</ul>
        : <p className="sp-empty" data-testid="sw-vopen-empty">진행 중인 가상 포지션이 없어요.</p>}
      <h4 className="sw-sub">최근 종료</h4>
      {v.closed.length > 0
        ? <ul className="sw-clist" data-testid="sw-vclosed">{v.closed.slice(0, 6).map((c, i) => <ClosedRow key={`${c.base}-${c.atKst}-${i}`} c={c} />)}</ul>
        : <p className="sp-empty" data-testid="sw-vclosed-empty">아직 끝난 건이 없어요.</p>}

      <h4 className="sw-sub">최근 알림</h4>
      {watch.alerts.length > 0
        ? <ul className="sw-alerts" data-testid="sw-alerts">{watch.alerts.slice(0, 6).map((a, i) => (
          <li key={`${a.atKst}-${i}`}><span className="sw-at num">{watchStamp(a.atKst)}</span><span>{a.text}</span>{!a.delivered && <span className="sw-flag" data-testid="sw-undelivered">전송 못 함</span>}</li>
        ))}</ul>
        : <p className="sp-empty" data-testid="sw-alerts-empty">최근 알림이 없어요.</p>}
    </section>
  );
}
