/**
 * The Trading 요약's one research block, after 내 바이낸스 and 좋은자리 후보: a single compact status row for the paper
 * engine (PAPER ONLY / LIVE OFF verdict, realized and unrealized kept apart, freshness, errors, ledger check) and a short
 * list of the few books that matter now, each with a status word derived only from what the feeds already say. Nothing
 * is ever called 통과 / 검증 완료 / PASS: legacy promotion is withheld (an external audit found interval-PnL, gap and
 * survivorship issues), so the only words are 검증 보류 (with what is pending), 표본부족 (n) and 실패. A passed backtest is
 * 「검증 보류 (백테스트만)」, and a book with fewer than 30 trades is 표본부족 whatever its return. The full boards (gate ladders, every book with its sparkline, bot table,
 * KPI tiles, room/engine detail) live once in the 전체 보기 fold below, and the 연구소 tabs (장부 · 페이퍼 · 검증) are linked.
 * Read-only; nothing here sums books from different engines.
 */
import type { LabGateFamily, ResearchFreshRow, TradingMerged, Ver2Book, Ver2Ledger, Ver2LedgerStat } from '../../shared/hub-types';
import type { LabState } from '../../shared/lab-types';
import type { LabFeed } from './lab/useLabFeed';
import { LabPanel } from './lab/LabPanel';
import type { LabApi } from './lab/api';
import { LedgerPart } from './TradingHome';
import { stallLine } from '../../shared/engine-stall';
import { activeBooks, retiredBooks } from './TradingGlance';
import { bookKind } from './TradingLab';
import { plain, saidError } from './plain';
import { fmtKstFull } from './time';
import { labHash } from './tradingViews';
import { ownerText, sessionName } from '../../shared/devtext';
import { Notes } from './TradingCard';

export const LAB_STATE_KO: Record<LabState, string> = { ok: '정상', partial: '일부 오류', loading: '엔진 준비 중', stale: '이전 값', error: '오류', offline: '오프라인', 'verify-failed': '원장 검증 실패' };

/** Below this many closed trades a paper record is only 표본부족, the lab's own PASS floor (labDesk PASS_MIN_N). */
export const MIN_SAMPLE = 30;
/** Books listed on the 요약 before the rest fold away. */
export const SHORTLIST = 5;

const ok = (v: number | null | undefined): v is number => v !== null && v !== undefined && Number.isFinite(v);
const fix = (v: number, d: number): string => v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const usdSigned = (v: number | null): string => (v === null ? '없음' : `${v > 0 ? '+' : v < 0 ? '−' : ''}$${fix(Math.abs(v), 2)}`);
const pctSigned = (v: number | null): string => (v === null ? '없음' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${fix(Math.abs(v), 2)}%`);

/** 북 이름의 영어 낱말을 한국어로 (2026-12-03 오너 규칙 「영어 용어도 한국어로」): 「(forward)」 → 「(전진 기록)」, carry → 캐리. 나머지는 sessionName 그대로. */
export const bookLabelKo = (label: string): string => sessionName(label.replace(/\(forward\)/gi, '(전진 기록)').replace(/\bcarry\b/gi, '캐리'));

export type BookStatusKind = 'sample' | 'failed' | 'more' | 'pass-bt' | 'paper' | 'candidate';
/** Words that would read as certification; no shortlist label may contain them (tested). */
export const FORBIDDEN_STATUS_WORDS = /PASS|통과|검증 완료|인증 완료|검증됨|인증됨/;
export interface BookStatus { kind: BookStatusKind; label: string; tone: '' | 'ok' | 'warn' | 'bad' }

/**
 * The one status word a book earns from the data at hand:
 *  - a hypothesis book follows its gate: a passed backtest is only 「검증 보류 (백테스트만 · 실거래 인증 아님)」, a blocked
 *    gate step is 실패 (with the count), an active shadow is 검증 보류 (섀도우), otherwise 검증 보류 (후보);
 *  - any book with under 30 closed trades is 표본부족 (n), whatever its return;
 *  - a legacy book with enough trades is 검증 보류 (원장 인증 a/b) while its ledger certification is short of its target,
 *    else 검증 보류 (페이퍼 진행) — never 검증 완료 / 통과 / PASS, which no feed states and which promotion withholds.
 */
export function bookStatus(b: Ver2Book, stat: Ver2LedgerStat | undefined, gate: LabGateFamily | undefined): BookStatus {
  const n = ok(b.nTrades) ? b.nTrades : 0;
  if (gate) {
    const pass = gate.steps.find((s) => s.id === 'pass');
    if (gate.backtest && gate.backtest.pass > 0 && pass?.state === 'done') return { kind: 'pass-bt', label: '검증 보류 (백테스트만 · 실거래 인증 아님)', tone: 'warn' };
    if (pass?.state === 'blocked') return { kind: 'failed', label: `실패 (백테스트 기준 미달 ${gate.backtest ? `${gate.backtest.pass}/${gate.backtest.variants}` : ''})`.replace(' )', ')'), tone: 'bad' };
    if (gate.shadow?.ok) return { kind: 'more', label: '검증 보류 (섀도우)', tone: 'warn' };
    return { kind: 'candidate', label: '검증 보류 (후보 · 섀도우 전)', tone: '' };
  }
  if (n < MIN_SAMPLE) return { kind: 'sample', label: `표본부족 (거래 ${n}건)`, tone: 'warn' };
  const prog = stat?.progress ? /^(\d+)\s*\/\s*(\d+)$/.exec(stat.progress) : null;
  if (prog && Number(prog[1]) < Number(prog[2])) return { kind: 'more', label: `검증 보류 (원장 인증 ${stat!.progress})`, tone: 'warn' };
  return { kind: 'paper', label: '검증 보류 (페이퍼 진행 · 인증 아님)', tone: '' };
}

/** Books that matter now: open positions first, then the most traded, then the largest move; the first `SHORTLIST`. */
export function shortlist(books: readonly Ver2Book[], n = SHORTLIST): { shown: Ver2Book[]; rest: number } {
  const ret = (b: Ver2Book): number => (b.cashStart && ok(b.equity) ? Math.abs((b.equity - b.cashStart) / b.cashStart) : 0);
  const sorted = [...books].sort((a, b) => b.openN - a.openN || (b.nTrades ?? 0) - (a.nTrades ?? 0) || ret(b) - ret(a) || a.id.localeCompare(b.id));
  return { shown: sorted.slice(0, n), rest: Math.max(0, sorted.length - n) };
}

/** Realized and unrealized over the ver2 books only, each on its own; null when no book reports it. */
export function ver2Totals(books: readonly Ver2Book[]): { realized: number | null; unrealized: number | null; counted: number } {
  const r = books.filter((b) => ok(b.realized)), u = books.filter((b) => ok(b.unrealized));
  return { realized: r.length ? r.reduce((s, b) => s + b.realized!, 0) : null, unrealized: u.length ? u.reduce((s, b) => s + b.unrealized!, 0) : null, counted: Math.max(r.length, u.length) };
}

/** The paper engine's one verdict word, from its own `live` flag — never assumed. */
export function engineVerdict(p: TradingMerged['ver2']['paper']): { text: string; tone: 'ok' | 'warn' | 'bad' } {
  if (!p.ok) return { text: '페이퍼 엔진 응답 없음', tone: 'bad' };
  if (p.live === true) return { text: '실전 표시 켜짐 · 확인 필요', tone: 'bad' };
  if (p.live === false) return { text: '모의 거래만 · 실전 꺼짐', tone: 'ok' };
  return { text: '모의 · 모드 미보고', tone: 'warn' };
}

/**
 * 요약 머리의 「정하실 일」 한 줄 (2026-12-03 오너: 상단 헤드라인은 뺀다). 예전 결론 줄(「모의 거래만 돌아요 · 정하실 일 없어요」)은
 * 사라지고, 결론 줄이 하던 일 중 배지(PaperOnly)가 말하지 않는 것만 남긴다 — 방의 결정과 페이퍼 엔진 멈춤. 실전 플래그 · 엔진 무응답은
 * 바로 옆 배지가 이미 말하므로 여기서 다시 쓰지 않는다. 할 말이 없으면 null (줄을 그리지 않는다).
 */
export function tradingAsk(p: TradingMerged['ver2']['paper'], decision: string): { decision: string | null; stall: string | null } | null {
  const ask = decision && decision !== '조치 없음' && !/^정하실 일 없/.test(decision) ? ownerText(decision) : null;
  const stall = p.ok && p.stall ? stallLine('페이퍼 엔진', p.stall) : null;
  return ask || stall ? { decision: ask, stall } : null;
}

export function TradingAsk({ t, decision }: { t: TradingMerged; decision: string }) {
  const a = tradingAsk(t.ver2.paper, decision);
  if (!a) return null;
  return (
    <p className="tr-ask" data-testid="tr-ask" role="status">
      {a.decision && <><span className="tr-ask-k">정하실 일</span><span className="tr-ask-v">{a.decision}</span></>}
      {a.stall && <span className="tr-ask-stall bad">{a.stall}</span>}
    </p>
  );
}

/**
 * 화면 전체에 한 번만 (2026-12-03): 모의 거래만 · 실전 꺼짐 표시. 카드마다 붙던 「모의 · 실제 주문 없음」 · 「주문 잠김」 ·
 * 엔진 · 원장 머리 배지를 여기 하나로 모은다. 글자는 페이퍼 엔진이 보고한 live 플래그에서만 — 모르면 모른다고.
 */
export function PaperOnly({ p }: { p: TradingMerged['ver2']['paper'] }) {
  const v = engineVerdict(p);
  return (
    <p className={`tr-ro-strip ${v.tone}`} data-testid="tr-paper-only" role="note">
      <span className="tr-ro-mark" data-testid="lab-paper" title="페이퍼 엔진이 보고한 실전 표시에서 읽음">{v.text}</span>
      <span className="tr-ro-say">{p.ok && p.live === false ? '실제 주문 없음 · ' : ''}이 화면은 읽기만</span>
    </p>
  );
}

/**
 * 엔진 · 원장 카드의 핵심 숫자 (2026-12-03 오너: 「큰 숫자는 검증 원장 건수로」). 서버가 이미 주는 원장 검증 결과
 * `ver2.ledger.verify` 의 `n`(해시 체인 검증이 센 기록 수)을, 검증이 통과(`ok === true`)했을 때만 그대로 올린다 — 더하거나 고치지 않는다.
 * 검증 실패 · 미정 · 원장 응답 없음 · 값 없음이면 숫자 대신 「확인 불가」와 이유 한 줄.
 */
export function ledgerFigure(l: Ver2Ledger): { n: number | null; caption: string; state: string; tone: 'ok' | 'warn' | 'bad' } {
  const v = l.verify;
  if (!l.ok) return { n: null, caption: `원장 ${saidError(l.error)}`, state: '원장 응답 없음', tone: 'bad' };
  if (v === null) return { n: null, caption: '원장 검증 기록이 아직 없어요', state: '원장 검증 없음', tone: 'warn' };
  if (v.ok === false) return { n: null, caption: '원장 검증이 실패해 건수를 올리지 않아요', state: '원장 검증 실패', tone: 'bad' };
  if (v.ok !== true) return { n: null, caption: '원장 검증 결과가 정해지지 않았어요', state: '원장 검증 미정', tone: 'warn' };
  if (!ok(v.n)) return { n: null, caption: '검증은 통과했지만 건수가 보고되지 않았어요', state: '원장 검증 통과', tone: 'ok' };
  return { n: v.n, caption: '검증 통과한 원장 기록', state: '원장 검증 통과', tone: 'ok' };
}

export function LedgerFigure({ f }: { f: ReturnType<typeof ledgerFigure> }) {
  return (
    <p className="tc-fig" data-testid="tr-ledger-fig">
      <span className={`tc-fig-v num${f.n === null ? ' none' : ''}`} data-testid="tr-ledger-n">{f.n === null ? '확인 불가' : `${f.n.toLocaleString('en-US')}건`}</span>
      <span className="tc-fig-k">{f.caption}</span>
    </p>
  );
}

export function ResearchStatus({ t, lab }: { t: TradingMerged; lab: LabFeed | null }) {
  const p = t.ver2.paper;
  const labState = lab ? (lab.clientError ?? (lab.response ? LAB_STATE_KO[lab.response.state] : '불러오는 중…')) : null;
  const labTone = !lab ? '' : lab.clientError || (lab.response && (lab.response.state === 'error' || lab.response.state === 'offline' || lab.response.state === 'verify-failed')) ? 'bad' : lab.response?.state === 'ok' ? 'ok' : 'warn';
  return (
    <div className="tr-rs" data-testid="tr-research-status" role="group" aria-label="연구 상태">
      <dl className="tr-rs-rows">
        <div><dt>엔진 확인</dt><dd data-testid="tr-rs-fresh">{p.ok ? <>{p.lastPollKst ?? '시각 없음'}{p.stall && <span className="bad" data-testid="tr-rs-stall"> · {stallLine('페이퍼 엔진', p.stall)}</span>}<PastError p={p} /></> : <span className="bad">{saidError(p.error)}</span>}</dd></div>
        {lab && <div><dt>연구 증빙</dt><dd className={labTone} data-testid="tr-rs-lab">{labState}{lab.response?.snapshot?.generated_at ? ` · ${fmtKstFull(lab.response.snapshot.generated_at)}` : ''}</dd></div>}
      </dl>
      <ResearchFresh rows={t.lab?.fresh ?? null} now={Date.now()} />
    </div>
  );
}

/** A responding engine's error is history, not an outage: 지난 오류 N건 · <시각>, the engine's own sentence on hover. */
export function PastError({ p }: { p: TradingMerged['ver2']['paper'] }) {
  const n = ok(p.errors) && p.errors > 0 ? p.errors : p.lastError ? null : 0;
  if (n === 0) return null;
  return (
    <span className="tr-dim" data-testid="tr-rs-past-error" title={p.lastError ? plain(p.lastError) : undefined}>
      {' · '}지난 오류 {n === null ? '있음' : `${n}건`} · {p.lastErrorKst ?? '시각 미기록'}
    </span>
  );
}

/** Age words for a research row: "N시간 전" under two days, else "N일 전". */
export function ageWords(h: number | null): string {
  if (h === null) return '시각 없음';
  if (h < 1) return '1시간 안';
  return h < 48 ? `${Math.floor(h)}시간 전` : `${Math.floor(h / 24)}일 전`;
}

/**
 * 연구 출처 한 줄의 이름 · 판정을 쉬운 말로 (2026-12-03 오너: 영어 용어도 한국어로). ownerText 는 모르는 상태어(PASS)를 지워
 * 「PASS 0개」가 「0개」로 뜻이 바뀌므로, 그 전에 PASS → 통과로 먼저 바꾼다. 전략 · 실험 이름(v11-confirm-v1 등)은 이름이라 그대로.
 */
export function researchWords(text: string): string {
  return ownerText(text.replace(/\bPASS\b/g, '통과').replace(/\s*\(trial log\)/g, ' 기록').replace(/\(owner /g, '(오너 '));
}

/** 연구 상태 freshness: each research source's own verdict, when it was written (KST), and a stale flag past its threshold.
 *  Read-only; the recommendation gate stays fail-closed whatever these rows say. */
export function ResearchFresh({ rows, now }: { rows: readonly ResearchFreshRow[] | null; now: number }) {
  if (!rows) return null;
  const stale = rows.filter((r) => r.stale).length;
  // 한 줄 = 상태 점 · 이름 · 나이 (오래됨·파일 없음은 글자로도). 판정 문장과 KST 시각은 그 줄을 열면 — 키보드·터치 모두 <details>.
  return (
    <div className="tr-rf" data-testid="tr-research-fresh">
      <p className="tr-sl-h"><b>연구 출처 {rows.length}개</b><span className={stale ? 'warn' : 'tr-dim'} data-testid="tr-rf-stale-n"> · 오래됨 {stale}</span></p>
      <ul className="tr-rf-list">
        {rows.map((r) => {
          const age = r.at ? (now - Date.parse(r.at)) / 3_600_000 : r.ageH;
          const tone = !r.verdict ? 'bad' : r.stale ? 'warn' : 'ok';
          return (
            <li key={r.id} data-testid={`tr-rf-${r.id}`} data-stale={r.stale ? '1' : '0'}>
              <details className="tr-rf-row">
                <summary>
                  <i className={`tr-rf-dot ${tone}`} aria-hidden="true" />
                  <span className="tr-rf-name">{researchWords(r.label)}</span>
                  <span className={`tr-rf-age num ${tone === 'ok' ? '' : tone}`}>{r.verdict ? ageWords(age) : '파일 없음'}{r.stale && r.at ? ' · 오래됨' : ''}</span>
                </summary>
                <p className="tr-rf-body">
                  {r.verdict ? researchWords(r.verdict) : <span className="bad">파일 없음</span>}
                  <span className="tr-dim"> · {r.oneShot && r.at ? '1회 실행 결과 · ' : ''}{r.at ? fmtKstFull(r.at) : '시각 없음'} ({ageWords(age)})</span>
                  {r.stale && r.at && <span className="warn"> · 오래됨 ({r.staleAfterH >= 48 ? `${r.staleAfterH / 24}일` : `${r.staleAfterH}시간`} 넘음)</span>}
                </p>
              </details>
            </li>
          );
        })}
      </ul>
      <Notes label="오래됨 기준" testid="tr-rf-notes">
        <p className="tr-rule">오래됨 기준: 게이트·좋은자리 피드 24시간 · 시도 기록 7일 · 연구 보고서는 타이머 없이 1회 돈 결과라 오래됨으로 세지 않음 · OI 12h −15% 변형은 연구 기록에만 있고(실패) 화면 규칙 아님 · 추천은 증거 게이트가 막는 한 0 (증거가 없으면 막음)</p>
      </Notes>
    </div>
  );
}

export function Shortlist({ t }: { t: TradingMerged }) {
  const p = t.ver2.paper;
  const act = activeBooks(p.books), ret0 = retiredBooks(p.books);
  const { shown, rest } = shortlist(act);
  const stats = new Map(t.ver2.ledger.stats.map((s) => [s.book, s]));
  const families = t.lab?.gate.families ?? [];
  const ret = (b: Ver2Book): number | null => (b.cashStart && ok(b.equity) ? ((b.equity - b.cashStart) / b.cashStart) * 100 : null);
  const fails = act.filter((b) => bookStatus(b, stats.get(b.id), families.find((f) => f.book === b.id)).kind === 'failed').length;
  const thin = act.filter((b) => bookStatus(b, stats.get(b.id), families.find((f) => f.book === b.id)).kind === 'sample').length;
  return (
    <div className="tr-sl" data-testid="tr-shortlist">
      <p className="tr-sl-h">
        <b>전략 {Math.min(shown.length, act.length)}개{rest > 0 ? ` (전체 ${act.length})` : ''}</b>
        <span className="tr-dim"> · 열린 포지션·체결 많은 순 · 실패 {fails} · 표본부족 {thin}</span>
      </p>
      {!p.ok && <p className="tr-err">페이퍼 엔진 {saidError(p.error)} · 전략 목록 없음</p>}
      {p.ok && shown.length === 0 && <p className="sec-empty">돌고 있는 페이퍼 북 없음</p>}
      {shown.length > 0 && (
        <ol className="tr-sl-list">
          {shown.map((b) => {
            const st = bookStatus(b, stats.get(b.id), families.find((f) => f.book === b.id));
            const r = ret(b);
            return (
              <li key={b.id} className={`tr-sl-row ${bookKind(b.id)}`} data-testid={`tr-sl-${b.id}`} data-status={st.kind}>
                <span className="tr-sl-name"><b>{bookLabelKo(b.label)}</b><span className="tr-dim"> · {b.tf}{b.openN > 0 ? ` · 열린 ${b.openN}` : ''}</span></span>
                <span className={`tr-sl-st ${st.tone}`}>{st.label}</span>
                <span className="tr-sl-fig"><span className="k">체결</span> {ok(b.nTrades) ? b.nTrades : '없음'}</span>
                <span className={`tr-sl-fig ${r === null ? '' : r > 0 ? 'ok' : r < 0 ? 'bad' : ''}`}><span className="k">수익률</span> {pctSigned(r)}</span>
                <span className="tr-sl-fig"><span className="k">원장 인증</span> {stats.get(b.id)?.progress ?? '없음'}</span>
              </li>
            );
          })}
        </ol>
      )}
      {ret0.length > 0 && (
        <p className="tr-sl-h" data-testid="tr-sl-retired"><b>은퇴 북 {ret0.length}개</b><span className="tr-dim"> · 합계에서 뺌 · {ret0.map((b) => bookLabelKo(b.label)).join(', ')}{ret0.some((b) => b.openN > 0) ? ` · 열린 포지션 ${ret0.reduce((n, b) => n + b.openN, 0)}건` : ''}</span></p>
      )}
      <p className="tr-sl-links">
        <a className="hub-open" href={labHash('ledger')}>장부</a>
        <a className="hub-open" href={labHash('live')}>페이퍼</a>
        <a className="hub-open" href={labHash('verify')}>검증</a>
        <a className="hub-open" href="#hub-lab" onClick={openParts}>원장 · 연구 증빙 ↓</a>
        {rest > 0 && <span className="tr-dim">나머지 {rest}개 북은 아래 전체 보기에</span>}
      </p>
    </div>
  );
}

/** 「↓」 링크는 접힌 원장 · 연구 증빙을 연 뒤 내려간다 — 닫힌 접힘으로 뛰어 아무것도 안 보이는 일 없게 */
const openParts = () => { const d = document.getElementById('tr-parts-fold'); if (d instanceof HTMLDetailsElement) d.open = true; };

/**
 * The one 「엔진 · 원장」 section (2026-11-25): engine freshness (with a stall line), the ledger's hash-chain check and per-book
 * stats, the lab evidence and the book list (active, then retired). It replaces the old 연구 상태 engine row and the
 * separate 원장 · 연구 증빙 section; `#hub-lab` still lands here.
 */
export function TradingSummary({ t, lab, labApi, now }: { t: TradingMerged; lab: LabFeed | null; labApi?: LabApi; now?: number }) {
  const fig = ledgerFigure(t.ver2.ledger);
  return (
    <section id="hub-lab" className="sec open-static tr-sec tr-summary tc" aria-label="엔진 · 원장" data-testid="tr-summary">
      {/* 모의 거래만 배지는 화면 맨 위 한 곳(PaperOnly)에만 — 여기서 다시 붙이지 않는다 */}
      <div className="sh tc-head"><span className="sec-title tc-title">엔진 · 원장</span><span className={`tc-state ${fig.tone}`} data-testid="tr-ledger-state"><i aria-hidden="true" />{fig.state}</span></div>
      <LedgerFigure f={fig} />
      <div className="b">
        <ResearchStatus t={t} lab={lab} />
        <Shortlist t={t} />
        {/* 원장 · 연구 증빙 상세는 접힘 하나 안으로 — 지우지 않고 닫아 둔다 (위 상태 줄이 이 카드의 한 줄 결론) */}
        <details id="tr-parts-fold" className="tr-fold tr-parts-fold" data-testid="tr-parts-fold">
          <summary>원장 · 연구 증빙 자세히</summary>
          <div className="tr-parts" data-testid="hub-ledger">
            <LedgerPart l={t.ver2.ledger} />
            <LabPanel api={labApi} now={now} feed={lab ?? undefined} part />
          </div>
        </details>
      </div>
      <Notes testid="tr-summary-notes" count={2}>
        <p className="tr-note">페이퍼 엔진 신선도 · 원장 검증 · 북 목록(은퇴 포함) · 연구 증빙 · 읽기 전용</p>
        <p className="tr-rule">실현·평가 합계는 위 ver2 페이퍼 북 카드 한 곳에서만 · 은퇴 북은 합계에 안 넣음 · 읽기 전용</p>
      </Notes>
    </section>
  );
}
