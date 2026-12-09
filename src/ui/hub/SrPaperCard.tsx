/**
 * 트레이딩 요약 「SR · 켈리 페이퍼」 카드 (2026-12-04 오너: 「MSG 탭도 보기 좋게」). 위에서 아래로 한 번에 읽히게 네 덩어리:
 *   ① 머리 — 모의 거래만 배지 · 데이터가 낡았으면 경고 한 줄 (조용히 낡은 숫자를 보이지 않는다)
 *   ② SR 스냅샷 나이 — 운영 SR / 루프 자체 스냅샷, 각각 몇 시간 전인지
 *   ③ 페이퍼 북 (v1 · v3a · v4 · 크라임 + 루프가 만든 북) — 체결 건수 / 100 (전진 기록만), 승률 · 평균 R · 합계 R
 *   ④ 오늘 제안 — 점수 · 진입/목표/손절 예상 시간 · 만료. 없으면 가장 최근 제안 날 + 쉬는 이유. 크라임 2분할은 한 줄
 *   ⑤ 자가개선 루프 — 최대 손실 원인 · 이번 주 후보와 게이트 결과 · 활성 루프 북 · 다음 단계, 그리고 연구 상태 한 줄
 * 숫자 모양은 한 가지: R 은 `+0.12R` / `−1.02R` (소수 둘, 진짜 마이너스 기호), 비율은 `47%`, 건수는 `3건`, 시각은 `12/04 09:14` (한국시간).
 * 읽기 전용: 버튼·폼·주문 없음. 파일 경로 · 서비스 이름은 화면에 나오지 않는다.
 */
import type { SrLoopStats, SrLoopStatus, SrPaperBook, SrPaperEta, SrPaperProposal, SrPaperRow, SrPaperStage, SrPaperState, SrPaperView } from '../../shared/sr-paper';
import { SR_PAPER_FRESH_H, groupProposals, loopBackupLine, newestSnapshot, snapshotAgeH } from '../../shared/sr-paper';
import { CardHead, Notes, type CardTone } from './TradingCard';
import './sr-paper.css';

/* ───────── 모양 (한 곳) ───────── */
const fix = (v: number, d: number): string => v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
export const fmtR = (v: number | null | undefined): string => (v === null || v === undefined || !Number.isFinite(v) ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${fix(Math.abs(v), 2)}R`);
export const fmtPct = (v: number | null | undefined): string => (v === null || v === undefined ? '—' : `${Math.round(v)}%`);
export const fmtN = (v: number | null | undefined): string => (v === null || v === undefined ? '—' : `${v.toLocaleString('en-US')}건`);
/** 가격: 크기에 맞는 소수 자리 (BTC 77,257.6 · 1.2819 · 0.006623). */
export const fmtPx = (v: number | null | undefined): string => {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  return a >= 1000 ? fix(v, 1) : a >= 10 ? fix(v, 2) : a >= 1 ? fix(v, 4) : a >= 0.1 ? fix(v, 5) : fix(v, 6);
};
const KST = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** `12/04 09:14` (한국시간). 읽지 못하면 —. */
export const fmtStamp = (iso: string | null | undefined): string => {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return '—';
  const p = Object.fromEntries(KST.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return `${p.month}/${p.day} ${p.hour}:${p.minute}`;
};
/** `2026-12-04` → `12/04` */
export const fmtDay = (d: string | null): string => (d ? `${d.slice(5, 7)}/${d.slice(8, 10)}` : '—');
/** ISO 시각 → 한국시간 `12/04` */
export const kstDay = (iso: string): string => { const p = Object.fromEntries(KST.formatToParts(new Date(iso)).map((x) => [x.type, x.value])); return `${p.month}/${p.day}`; };
/** 시간 단위 나이: 1시간 미만은 분, 2일 넘으면 일. */
export const fmtAge = (h: number | null): string => (h === null ? '나이 모름' : h < 1 ? `${Math.max(1, Math.round(h * 60))}분 전` : Math.round(h) < 48 ? `${Math.round(h)}시간 전` : `${Math.floor(Math.round(h) / 24)}일 전`);
const tone = (v: number | null | undefined): '' | 'up' | 'down' => (v === null || v === undefined || v === 0 ? '' : v > 0 ? 'up' : 'down');
const SIDE_KO = { long: '롱', short: '숏' } as const;
export const STATE_KO: Record<SrPaperState, string> = { pending: '진행 중', expired: '미체결 만료', sl: '손절', tp: '익절', time: '시간 종료' };
export const STAGE_KO: Record<SrPaperStage, string> = { control: '기준', parallel: '병렬', forward_trial: '전진 시험', forward_pass: '전진 통과', retired: '종료' };
/** 걸리는 시간(시간 단위 중앙값): 0 = 즉시, 못 구함(7일 안에 절반도 안 닿음) = 미정. */
export const fmtEtaH = (h: number | null | undefined): string => (h === null || h === undefined || !Number.isFinite(h) ? '미정' : h <= 0 ? '즉시' : h >= 48 ? `~${Math.round(h / 24)}일` : `~${Math.round(h)}시간`);
/** `12/09 09:25 KST` → `12/09 09:25` */
export const fmtKstText = (s: string | null | undefined): string => (s ? s.replace(/ KST$/, '') : '—');
/** 점수 · 진입/목표/손절 예상 · 체결 기한 한 줄. 아무 것도 없으면 null. */
export function etaLine(p: Pick<SrPaperProposal, 'score' | 'eta' | 'fillExpiryKst' | 'state'>, now: number): string | null {
  const parts: string[] = [];
  if (p.score !== null) parts.push(`점수 ${Math.round(p.score)}`);
  const e: SrPaperEta | null = p.eta;
  if (e) parts.push(`진입 ${fmtEtaH(e.entryMedH)} / 목표 ${fmtEtaH(e.tpMedH)} / 손절 ${fmtEtaH(e.slMedH)}`);
  if (p.state === 'pending' && p.fillExpiryKst) {
    const m = /^(\d{2})\/(\d{2}) (\d{2}):(\d{2})/.exec(p.fillExpiryKst);
    const yr = new Date(now + 9 * 3_600_000).getUTCFullYear();
    const at = m ? Date.UTC(yr, Number(m[1]) - 1, Number(m[2]), Number(m[3]) - 9, Number(m[4])) : NaN;
    parts.push(`만료 ${fmtKstText(p.fillExpiryKst)}${Number.isFinite(at) && at < now ? ' (지남)' : ''}`);
  }
  return parts.length ? parts.join(' · ') : null;
}

/* ───────── 나이 판정 ───────── */
export type SnapTone = 'ok' | 'warn' | 'bad' | 'off';
/** 한 스냅샷의 말: 3시간 이내 정상 · 한도(30시간) 안이면 오래됨 · 넘으면 낡음(제안 멈춤). */
export function snapVerdict(ageH: number | null, maxAgeH: number): { tone: SnapTone; word: string } {
  if (ageH === null) return { tone: 'off', word: '없음' };
  if (ageH <= SR_PAPER_FRESH_H) return { tone: 'ok', word: '정상' };
  if (ageH <= maxAgeH) return { tone: 'warn', word: '오래됨' };
  return { tone: 'bad', word: '낡음' };
}

export interface SrPaperHealth { tone: CardTone; state: string; warnings: { tone: 'warn' | 'bad'; text: string }[]; ageOps: number | null; ageLoop: number | null; ageNewest: number | null }
/** 카드 머리의 한 마디와 경고 문장들. 경고는 지우지 않고 맨 위에 붙인다. */
export function srPaperHealth(v: SrPaperView, now: number): SrPaperHealth {
  const ageOps = snapshotAgeH(v.snapshots.ops, now); const ageLoop = snapshotAgeH(v.snapshots.loop, now);
  const nw = newestSnapshot(v); const ageNewest = nw ? snapshotAgeH(nw.snap, now) : null;
  const warnings: SrPaperHealth['warnings'] = [];
  if (ageNewest === null) warnings.push({ tone: 'bad', text: 'SR 스냅샷을 찾지 못했어요 — 새 제안이 만들어지지 않아요.' });
  else if (ageNewest > v.maxAgeH) warnings.push({ tone: 'bad', text: `가장 새 SR 스냅샷도 ${fmtAge(ageNewest)}에 만든 것이에요 (한도 ${v.maxAgeH}시간) — 새 제안이 멈춰 있어요.` });
  if (ageOps === null) { if (ageNewest !== null) warnings.push({ tone: 'warn', text: '운영 SR 스냅샷을 읽지 못했어요.' }); }
  else if (ageOps > SR_PAPER_FRESH_H) warnings.push({ tone: ageOps > v.maxAgeH ? 'bad' : 'warn', text: `운영 SR은 ${fmtAge(ageOps)} 값이에요 (한 시간마다 갱신돼야 해요). 갱신이 복구되기 전까지 SR 구간을 쓰는 화면은 이 시점 기준이에요.` });
  const bad = warnings.some((w) => w.tone === 'bad');
  const loopOk = ageLoop !== null && ageLoop <= v.maxAgeH;
  if (ageOps !== null && ageOps > v.maxAgeH && loopOk) warnings.push({ tone: 'warn', text: `페이퍼 루프는 자체 스냅샷(${fmtAge(ageLoop)})으로 계속 제안해요.` });
  const state = ageNewest === null || ageNewest > v.maxAgeH ? '제안 멈춤' : ageOps === null ? '운영 SR 없음' : ageOps > v.maxAgeH ? '운영 SR 낡음' : ageOps > SR_PAPER_FRESH_H ? '갱신 늦음' : '정상';
  return { tone: bad ? 'bad' : warnings.length ? 'warn' : 'ok', state, warnings, ageOps, ageLoop, ageNewest };
}

/* ───────── 조각 ───────── */
function SnapRow({ label, hint, snap, ageH, maxAgeH }: { label: string; hint: string; snap: SrPaperView['snapshots']['ops']; ageH: number | null; maxAgeH: number }) {
  const s = snapVerdict(ageH, maxAgeH);
  return (
    <li className="sp-snap" data-tone={s.tone} data-testid={`sp-snap-${label}`}>
      <span className="sp-snap-k"><b>{label}</b><span className="sp-dim">{hint}</span></span>
      <span className="sp-snap-v num">{snap ? `${fmtStamp(snap.createdAt)} · ${fmtAge(ageH)}` : '파일 없음'}</span>
      <span className={`sp-word ${s.tone}`}><i aria-hidden="true" />{s.word}</span>
    </li>
  );
}

/** 「루프 자체」 = 예비 파일. 운영 SR 이 26시간 넘게 끊겼을 때만 빨강, 그 전에는 중립(파랑 점)으로 조용히 둔다. */
function LoopBackupRow({ snap, ageOpsH }: { snap: SrPaperView['snapshots']['loop']; ageOpsH: number | null }) {
  const line = loopBackupLine(ageOpsH, snap ? kstDay(snap.createdAt) : null);
  const tone = line.tone === 'bad' ? 'bad' : 'neutral';
  return (
    <li className="sp-snap" data-tone={tone} data-kind={line.kind} data-testid="sp-snap-루프 자체">
      <span className="sp-snap-k"><b>루프 자체</b><span className="sp-dim">운영 SR이 끊기면 대신 쓰는 예비 파일</span></span>
      <span className="sp-snap-v">{line.text}</span>
      <span className={`sp-word ${tone}`}><i aria-hidden="true" />{line.word}</span>
    </li>
  );
}

function Progress({ n, target }: { n: number; target: number }) {
  const pct = Math.min(100, Math.round((n / target) * 100));
  return <span className="sp-bar" role="img" aria-label={`전진 체결 ${n}건 / ${target}건`}><i style={{ width: `${pct}%` }} /></span>;
}

function BookCard({ b }: { b: SrPaperBook }) {
  const few = b.filled < 30;
  return (
    <article className="sp-book" data-testid={`sp-book-${b.book}`} aria-label={b.label}>
      <header className="sp-book-h"><h4>{b.label}</h4>{b.stage && <span className={`sp-stage ${b.stage}`} data-testid={`sp-stage-${b.book}`}>{STAGE_KO[b.stage]}</span>}</header>
      <p className="sp-rule">{b.rule}</p>
      {!b.journal && b.proposals === 0 ? (
        <p className="sp-empty" data-testid={`sp-book-${b.book}-empty`}>아직 제안·체결 기록이 없어요.{b.runNote ? ` 쉬는 이유: ${b.runNote}` : ''}</p>
      ) : (
        <>
          <p className="sp-fig"><span className="sp-fig-v num">{b.filled}</span><span className="sp-fig-k">체결 건 / 목표 {b.target}건</span></p>
          <Progress n={b.filled} target={b.target} />
          <dl className="sp-stats">
            <div><dt>승률</dt><dd className="num">{fmtPct(b.winPct)}</dd></div>
            <div><dt>평균</dt><dd className={`num ${tone(b.meanR)}`}>{fmtR(b.meanR)}</dd></div>
            <div><dt>합계</dt><dd className={`num ${tone(b.sumR)}`}>{fmtR(b.sumR)}</dd></div>
            <div><dt>손익 범위</dt><dd className="num">{b.bestR === null ? '—' : `${fmtR(b.worstR)} ~ ${fmtR(b.bestR)}`}</dd></div>
          </dl>
          <p className="sp-counts num">제안 {fmtN(b.proposals)}{b.groups > 0 ? ` (2분할 ${b.groups}묶음, 통계는 다리별)` : ''} · 체결 {fmtN(b.filled)} · 미체결 만료 {fmtN(b.expired)} · 진행 중 {fmtN(b.pending)}</p>
          {few && <p className="sp-sample" data-testid={`sp-book-${b.book}-few`}>표본 부족 — 체결 {b.filled}건뿐이라 평균은 아직 참고만 해요 (판단은 {b.target}건 뒤).</p>}
        </>
      )}
    </article>
  );
}

function ProposalRow({ row, now }: { row: SrPaperRow; now: number }) {
  const p = row.legs[0]!;
  const multi = row.legs.length > 1;
  const when = p.tsKst ? p.tsKst.replace(/^\d{4}-/, '').replace(/ KST$/, '').replace('-', '/') : '—';
  /** 다리별 값을 ` / ` 로 이어 붙인다. 줄이 모자라면 `/` 에서만 꺾이게 값 하나는 덩어리로. */
  const joined = (f: (x: SrPaperProposal) => string) => row.legs.map((x, i) => <span key={x.id}>{i > 0 && ' / '}<span className="sp-nb">{f(x)}</span></span>);
  const states = [...new Set(row.legs.map((x) => x.state))];
  const eta = etaLine(p, now);
  return (
    <li className="sp-prop" data-state={p.state} data-testid="sp-prop" data-legs={row.legs.length}>
      <div className="sp-prop-row">
        <span className="sp-p-sym"><b>{p.symbol.replace(/USDT$/, '')}</b><span className={`sp-side ${p.side}`}>{SIDE_KO[p.side]}</span>{multi && <span className="sp-leg" data-testid="sp-legs">{row.legs.length}분할</span>}</span>
        <span className="sp-p-px num"><span className="k">진입</span>{joined((x) => fmtPx(x.entry))}</span>
        <span className="sp-p-px num"><span className="k">손절</span>{fmtPx(p.sl)}</span>
        <span className="sp-p-px num"><span className="k">목표</span>{fmtPx(p.tp)}</span>
        <span className="sp-p-rr num"><span className="k">손익비</span>{joined((x) => (x.rr === null ? '—' : fix(x.rr, 2)))}</span>
        <span className={`sp-p-st ${p.state}`}>
          {states.length === 1
            ? <>{STATE_KO[p.state]}{p.netR !== null && !multi && <b className={`num ${tone(p.netR)}`}> {fmtR(p.netR)}</b>}</>
            : row.legs.map((x, i) => <span key={x.id} className="sp-p-leg">{i + 1}번 {STATE_KO[x.state]}{x.netR !== null && <b className={`num ${tone(x.netR)}`}> {fmtR(x.netR)}</b>}</span>)}
        </span>
        <span className="sp-p-at num">{when}</span>
      </div>
      {eta && <p className="sp-p-eta num" data-testid="sp-eta">{eta}</p>}
    </li>
  );
}

function Proposals({ books, stale, now }: { books: SrPaperBook[]; stale: boolean; now: number }) {
  return (
    <div className="sp-props" data-testid="sp-props">
      {books.map((b) => (
        <section key={b.book} className="sp-prop-sec" data-testid={`sp-props-${b.book}`}>
          <h4>{b.label.replace(/ \(.*\)$/, '')} · {b.shownDay === null ? '제안 없음' : b.shownIsToday ? `오늘 제안 (${fmtDay(b.shownDay)})` : `오늘은 제안이 없어요 · 가장 최근 ${fmtDay(b.shownDay)}`}</h4>
          {b.shown.length > 0 ? <ul className="sp-prop-list">{groupProposals(b.shown).map((r) => <ProposalRow key={r.id} row={r} now={now} />)}</ul>
            : <p className="sp-empty">{b.runNote ? `제안이 없어요 — ${b.runNote}` : stale && b.stage === 'control' ? '제안이 없어요 — SR 스냅샷이 낡아 제안이 막혔을 수 있어요.' : '제안이 없어요.'}</p>}
          {b.shown.length > 0 && !b.shownIsToday && b.runNote && <p className="sp-why" data-testid={`sp-why-${b.book}`}><span className="sp-dim">오늘 관망 사유</span> {b.runNote}</p>}
        </section>
      ))}
    </div>
  );
}

/* ───────── 자가개선 루프 ───────── */
const VERDICT_KO = { pass: '통과', fail: '탈락', pending: '대기' } as const;
const statsText = (s: SrLoopStats | null): string => (s ? `${fmtN(s.n)} · 평균 ${fmtR(s.meanR)}` : '—');
/** 루프 상태가 이만큼 넘게 묵으면 말해 준다 (루프는 매일 한 번 돈다). */
export const SR_LOOP_STALE_H = 36;

function LoopSection({ loop, books, now }: { loop: SrLoopStatus | null; books: SrPaperBook[]; now: number }) {
  if (!loop) return <p className="sp-empty" data-testid="sp-loop-empty">루프 상태 기록이 아직 없어요. 루프가 한 번 돌고 나면 여기에 나와요.</p>;
  const t = loop.generatedAt ? Date.parse(loop.generatedAt) : NaN;
  const ageH = Number.isFinite(t) ? Math.max(0, (now - t) / 3_600_000) : null;
  const c = loop.candidate; const g = loop.gate; const top = loop.topCause;
  const active = books.filter((b) => b.stage === 'forward_trial' || b.stage === 'forward_pass');
  const evalOpened = g !== null && (g.evalBase !== null || g.evalCand !== null || g.evalCiLow !== null);
  return (
    <div className="sp-loop" data-testid="sp-loop">
      {ageH !== null && ageH > SR_LOOP_STALE_H && <p className="sp-warn warn" role="status" data-testid="sp-loop-stale">루프 상태가 {fmtAge(ageH)} 값이에요 — 루프가 오늘 안 돌았을 수 있어요.</p>}
      <dl className="sp-loop-list">
        <div data-testid="sp-loop-top">
          <dt>최대 손실 원인</dt>
          <dd>{top ? <><b>{top.cause}</b><span className="sp-dim num"> · {top.book} 북 · {fmtN(top.n)} · <span className={tone(top.sumR)}>{fmtR(top.sumR)}</span></span></> : <span className="sp-dim">아직 손실 원인이 쌓이지 않았어요.</span>}</dd>
        </div>
        <div data-testid="sp-loop-cand">
          <dt>이번 주 후보{c?.week ? <span className="sp-dim"> · {c.week}</span> : ''}</dt>
          <dd>
            {c ? (
              <>
                <span className="sp-cand-line"><code className="sp-code">{c.change ?? '변경 내용 없음'}</code><span className={`sp-verdict-chip ${c.verdict}`}>{VERDICT_KO[c.verdict]}</span></span>
                <span className="sp-dim">{c.baseBook ? `${c.baseBook} 북 기준` : ''}{c.cause ? ` · 원인: ${c.cause}` : ''}</span>
                {c.reason && <span className="sp-reason">{c.reason}</span>}
                {c.newBook && <span className="sp-dim">새 북 {c.newBook} 생성</span>}
              </>
            ) : <span className="sp-dim">이번 주 후보가 아직 없어요 (월요일에 하나를 검증해요).</span>}
          </dd>
        </div>
        {g && (
          <div data-testid="sp-loop-gate">
            <dt>게이트 결과</dt>
            <dd>
              <span className="num"><span className="sp-dim">학습 </span>기준 {statsText(g.trainBase)} <span className="sp-dim">/</span> 후보 {statsText(g.trainCand)}<span className={`sp-verdict-chip ${g.trainPassed === null ? 'pending' : g.trainPassed ? 'pass' : 'fail'}`}>{g.trainPassed === null ? '대기' : g.trainPassed ? '통과' : '탈락'}</span></span>
              <span className="num">{evalOpened
                ? <><span className="sp-dim">평가 </span>기준 {statsText(g.evalBase)} <span className="sp-dim">/</span> 후보 {statsText(g.evalCand)} · 구간 {fmtR(g.evalCiLow)} ~ {fmtR(g.evalCiHigh)}{g.ciUnit ? <span className="sp-dim"> ({g.ciUnit} 단위{g.alpha !== null ? `, 유의수준 ${g.alpha}` : ''})</span> : ''}</>
                : <span className="sp-dim">평가 구간은 학습 게이트를 넘어야 열어요 (아직 안 열림).</span>}</span>
            </dd>
          </div>
        )}
        <div data-testid="sp-loop-active">
          <dt>활성 루프 북</dt>
          <dd>{active.length > 0
            ? active.map((b) => <span key={b.book} className="sp-active">{b.book} <span className="sp-dim">· {b.stage ? STAGE_KO[b.stage] : ''} · 체결 {fmtN(b.filled)}</span></span>)
            : <span className="sp-dim">없음 — 통과한 후보가 없어 새 북이 아직 안 생겼어요.</span>}</dd>
        </div>
        {loop.nextStep && <div data-testid="sp-loop-next"><dt>다음 단계</dt><dd>{loop.nextStep}</dd></div>}
      </dl>
      {loop.history.length > 1 && (
        <details className="tr-fold sp-var-fold" data-testid="sp-loop-history">
          <summary>지난 후보 {loop.history.length}개</summary>
          <ul className="sp-vars">
            {loop.history.map((h, i) => (
              <li key={`${h.week ?? ''}-${i}`} className="sp-hist">
                <span className="sp-var-n num">{h.week ?? '—'}</span>
                <code className="sp-code">{h.change ?? '—'}</code>
                <span className={`sp-verdict-chip ${h.verdict}`}>{VERDICT_KO[h.verdict]}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      <p className="sp-dim sp-upd">{loop.generatedAt ? `루프 상태 갱신 ${fmtStamp(loop.generatedAt)}` : '루프 상태 갱신 시각을 몰라요'} · 모의 기록만</p>
    </div>
  );
}

function Research({ v }: { v: NonNullable<SrPaperView['research']> }) {
  return (
    <div className="sp-research" data-testid="sp-research">
      <p className="sp-verdict"><b>{v.verdict}</b>{v.testOpens !== null && <span className="sp-dim"> · 같은 검증 구간 열람 {v.testOpens}회{v.testOpens >= 8 ? ' (더 열지 않기로 함)' : ''}</span>}</p>
      {v.nextStep && <p className="sp-next"><span className="sp-dim">다음</span> {v.nextStep}</p>}
      {v.variants.length > 0 && (
        <details className="tr-fold sp-var-fold" data-testid="sp-var-fold">
          <summary>후보별 결과 {v.variants.length}개</summary>
          <ul className="sp-vars">
            {v.variants.map((x) => (
              <li key={x.name} className="sp-var">
                <span className="sp-var-n">{x.name}</span>
                <span className={`sp-var-r num ${tone(x.meanR)}`}>{fmtR(x.meanR)}</span>
                <span className="sp-var-ci num">{x.ciLow !== null && x.ciHigh !== null ? `구간 ${fmtR(x.ciLow)} ~ ${fmtR(x.ciHigh)}` : '구간 없음'}</span>
                <span className="sp-var-c num">{fmtN(x.n)}</span>
                <span className={`sp-var-p ${x.passed ? 'ok' : ''}`}>{x.passed ? '통과' : '탈락'}</span>
              </li>
            ))}
          </ul>
          <p className="sp-dim sp-var-note">구간 = 95% 신뢰구간(주 단위 묶음 재표집). 0을 포함하면 우연과 구분되지 않아요. 통과한 후보가 없으면 실거래 후보도 없어요.</p>
        </details>
      )}
      {v.updated && <p className="sp-dim sp-upd">연구 상태 갱신 {v.updated} (수기)</p>}
    </div>
  );
}

/**
 * 카드 하나. `view` undefined = 첫 답 전(자리만), null = 읽지 못함(한 줄), 값 = 위 네 덩어리.
 * `now` 는 허브가 1초마다 주는 현재 시각(테스트에서 고정).
 */
export function SrPaperCard({ view, now }: { view: SrPaperView | null | undefined; now: number }) {
  if (view === undefined) return <section id="hub-sr-paper" className="sec open-static tr-sec tc sp" aria-label="SR · 켈리 페이퍼" aria-busy="true" data-testid="sr-paper"><CardHead title="SR · 켈리 페이퍼" state="불러오는 중…" /></section>;
  if (view === null) {
    return (
      <section id="hub-sr-paper" className="sec open-static tr-sec tc sp" aria-label="SR · 켈리 페이퍼" data-testid="sr-paper">
        <CardHead title="SR · 켈리 페이퍼" state="응답 없음" tone="bad"><span className="sp-badge" title="실거래 꺼짐 · 읽기 전용">모의 거래만</span></CardHead>
        <p className="sp-empty">페이퍼 기록을 읽지 못했어요. 잠시 뒤 다시 확인해요.</p>
      </section>
    );
  }
  const v = view;
  const h = srPaperHealth(v, now);
    return (
    <section id="hub-sr-paper" className="sec open-static tr-sec tc sp" aria-label="SR · 켈리 페이퍼" data-testid="sr-paper">
      <CardHead id="sr-paper-title" title="SR · 켈리 페이퍼" state={h.state} tone={h.tone} time={fmtStamp(v.generatedAt)} timeLabel="기준">
        <span className="sp-badge" title="실거래 꺼짐 · 읽기 전용 · 주문 없음" data-testid="sp-paper-only">모의 거래만</span>
      </CardHead>
      {h.warnings.map((w) => <p key={w.text} className={`sp-warn ${w.tone}`} role={w.tone === 'bad' ? 'alert' : 'status'} data-testid="sp-warn">{w.text}</p>)}
      <section className="sp-sec" aria-label="SR 스냅샷">
        <h3 className="sp-h">SR 스냅샷 나이 <span className="sp-dim">· 시각은 한국시간</span></h3>
        <ul className="sp-snaps">
          <SnapRow label="운영 SR" hint="허브·타점이 읽는 파일" snap={v.snapshots.ops} ageH={h.ageOps} maxAgeH={v.maxAgeH} />
          <LoopBackupRow snap={v.snapshots.loop} ageOpsH={h.ageOps} />
        </ul>
      </section>
      <section className="sp-sec" aria-label="페이퍼 북">
        <h3 className="sp-h">페이퍼 북 <span className="sp-dim">· 전진 기록만, 비용(수수료·슬리피지) 반영한 R</span></h3>
        <div className="sp-books">{v.books.map((b) => <BookCard key={b.book} b={b} />)}</div>
      </section>
      <section className="sp-sec" aria-label="오늘 제안">
        <h3 className="sp-h">오늘 제안</h3>
        <Proposals books={v.books} stale={h.ageNewest === null || h.ageNewest > v.maxAgeH} now={now} />
      </section>
      <section className="sp-sec" aria-label="자가개선 루프" data-testid="sp-loop-sec">
        <h3 className="sp-h">자가개선 루프 <span className="sp-badge" title="실거래 꺼짐 · 읽기 전용 · 주문 없음" data-testid="sp-loop-paper">모의 거래만</span></h3>
        <LoopSection loop={v.loop} books={v.books} now={now} />
      </section>
      {v.research && (
        <section className="sp-sec" aria-label="연구 상태">
          <h3 className="sp-h">연구 상태</h3>
          <Research v={v.research} />
        </section>
      )}
      {v.notes.length > 0 && <p className="sp-warn warn" role="status" data-testid="sp-notes">{v.notes.join(' · ')}</p>}
      <Notes testid="sr-paper-notes" count={3}>
        <p>체결 = 지정가가 닿아 들어간 뒤 손절·익절·시간 종료로 끝난 건. 24시간 안에 안 닿으면 「미체결 만료」로 통계에서 뺍니다.</p>
        <p>R = 손절 폭을 1로 본 손익. 비용(편도 수수료 4bp · 슬리피지 5bp)을 뺀 값이에요. 북끼리 합치지 않습니다 ({v.books.map((b) => `${b.book} ${b.filled}건`).join(' · ')}).</p>
        <p>모의 기록만 · 실제 주문 없음 · 이 카드는 읽기 전용. 병렬 북과 루프 북은 전진 체결이 {v.books[0]?.target ?? 100}건 쌓이기 전에는 판단하지 않아요.</p>
      </Notes>
    </section>
  );
}
