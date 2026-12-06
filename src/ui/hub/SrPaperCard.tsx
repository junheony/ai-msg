/**
 * 트레이딩 요약 「SR · 켈리 페이퍼」 카드 (2026-12-04 오너: 「MSG 탭도 보기 좋게」). 위에서 아래로 한 번에 읽히게 네 덩어리:
 *   ① 머리 — 모의 거래만 배지 · 데이터가 낡았으면 경고 한 줄 (조용히 낡은 숫자를 보이지 않는다)
 *   ② SR 스냅샷 나이 — 운영 SR / 루프 자체 스냅샷, 각각 몇 시간 전인지
 *   ③ 페이퍼 북 v1 · v3a — 체결 건수 / 100 (전진 기록만), 승률 · 평균 R · 합계 R
 *   ④ 오늘 제안 — 없으면 가장 최근 제안 날, 그리고 연구 상태 한 줄
 * 숫자 모양은 한 가지: R 은 `+0.12R` / `−1.02R` (소수 둘, 진짜 마이너스 기호), 비율은 `47%`, 건수는 `3건`, 시각은 `12/04 09:14` (한국시간).
 * 읽기 전용: 버튼·폼·주문 없음. 파일 경로 · 서비스 이름은 화면에 나오지 않는다.
 */
import type { SrPaperBook, SrPaperProposal, SrPaperState, SrPaperView } from '../../shared/sr-paper';
import { SR_PAPER_FRESH_H, newestSnapshot, snapshotAgeH } from '../../shared/sr-paper';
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
/** 시간 단위 나이: 1시간 미만은 분, 2일 넘으면 일. */
export const fmtAge = (h: number | null): string => (h === null ? '나이 모름' : h < 1 ? `${Math.max(1, Math.round(h * 60))}분 전` : Math.round(h) < 48 ? `${Math.round(h)}시간 전` : `${Math.floor(Math.round(h) / 24)}일 전`);
const tone = (v: number | null | undefined): '' | 'up' | 'down' => (v === null || v === undefined || v === 0 ? '' : v > 0 ? 'up' : 'down');
const SIDE_KO = { long: '롱', short: '숏' } as const;
export const STATE_KO: Record<SrPaperState, string> = { pending: '진행 중', expired: '미체결 만료', sl: '손절', tp: '익절', time: '시간 종료' };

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

function Progress({ n, target }: { n: number; target: number }) {
  const pct = Math.min(100, Math.round((n / target) * 100));
  return <span className="sp-bar" role="img" aria-label={`전진 체결 ${n}건 / ${target}건`}><i style={{ width: `${pct}%` }} /></span>;
}

function BookCard({ b }: { b: SrPaperBook }) {
  const few = b.filled < 30;
  return (
    <article className="sp-book" data-testid={`sp-book-${b.book}`} aria-label={b.label}>
      <header className="sp-book-h"><h4>{b.label}</h4></header>
      <p className="sp-rule">{b.rule}</p>
      {!b.journal && b.proposals === 0 ? (
        <p className="sp-empty" data-testid={`sp-book-${b.book}-empty`}>아직 제안·체결 기록이 없어요. {b.book === 'v3a' ? 'BTC 일봉이 200일선 아래면 제안 없이 쉬는 규칙이에요.' : ''}</p>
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
          <p className="sp-counts num">제안 {fmtN(b.proposals)} · 체결 {fmtN(b.filled)} · 미체결 만료 {fmtN(b.expired)} · 진행 중 {fmtN(b.pending)}</p>
          {few && <p className="sp-sample" data-testid={`sp-book-${b.book}-few`}>표본 부족 — 체결 {b.filled}건뿐이라 평균은 아직 참고만 해요 (판단은 {b.target}건 뒤).</p>}
        </>
      )}
    </article>
  );
}

function ProposalRow({ p }: { p: SrPaperProposal }) {
  const when = p.tsKst ? p.tsKst.replace(/^\d{4}-/, '').replace(/ KST$/, '').replace('-', '/') : '—';
  return (
    <li className="sp-prop" data-state={p.state} data-testid="sp-prop">
      <span className="sp-p-sym"><b>{p.symbol.replace(/USDT$/, '')}</b><span className={`sp-side ${p.side}`}>{SIDE_KO[p.side]}</span></span>
      <span className="sp-p-px num"><span className="k">진입</span>{fmtPx(p.entry)}</span>
      <span className="sp-p-px num"><span className="k">손절</span>{fmtPx(p.sl)}</span>
      <span className="sp-p-px num"><span className="k">목표</span>{fmtPx(p.tp)}</span>
      <span className="sp-p-rr num"><span className="k">손익비</span>{p.rr === null ? '—' : `${fix(p.rr, 2)}`}</span>
      <span className={`sp-p-st ${p.state}`}>{STATE_KO[p.state]}{p.netR !== null && <b className={`num ${tone(p.netR)}`}> {fmtR(p.netR)}</b>}</span>
      <span className="sp-p-at num">{when}</span>
    </li>
  );
}

function Proposals({ books, stale }: { books: SrPaperBook[]; stale: boolean }) {
  return (
    <div className="sp-props" data-testid="sp-props">
      {books.map((b) => (
        <section key={b.book} className="sp-prop-sec" data-testid={`sp-props-${b.book}`}>
          <h4>{b.book === 'v1' ? '기준 북 v1' : '병렬 북 v3a'} · {b.shownDay === null ? '제안 없음' : b.shownIsToday ? `오늘 제안 (${fmtDay(b.shownDay)})` : `오늘은 제안이 없어요 · 가장 최근 ${fmtDay(b.shownDay)}`}</h4>
          {b.shown.length > 0 ? <ul className="sp-prop-list">{b.shown.map((p) => <ProposalRow key={p.id} p={p} />)}</ul>
            : <p className="sp-empty">{stale && b.book === 'v1' ? '제안이 없어요 — SR 스냅샷이 낡아 제안이 막혔을 수 있어요.' : b.book === 'v3a' ? '제안이 없어요 — BTC가 200일선 아래면 쉬는 북이에요.' : '제안이 없어요.'}</p>}
        </section>
      ))}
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
  const v3 = v.books.find((b) => b.book === 'v3a');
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
          <SnapRow label="루프 자체" hint="이 페이퍼 루프가 따로 만든 것" snap={v.snapshots.loop} ageH={h.ageLoop} maxAgeH={v.maxAgeH} />
        </ul>
      </section>
      <section className="sp-sec" aria-label="페이퍼 북">
        <h3 className="sp-h">페이퍼 북 <span className="sp-dim">· 전진 기록만, 비용(수수료·슬리피지) 반영한 R</span></h3>
        <div className="sp-books">{v.books.map((b) => <BookCard key={b.book} b={b} />)}</div>
      </section>
      <section className="sp-sec" aria-label="오늘 제안">
        <h3 className="sp-h">오늘 제안</h3>
        <Proposals books={v.books} stale={h.ageNewest === null || h.ageNewest > v.maxAgeH} />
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
        <p>R = 손절 폭을 1로 본 손익. 비용(편도 수수료 4bp · 슬리피지 5bp)을 뺀 값이에요. 북끼리 합치지 않습니다{v3 ? ` (v3a 체결 ${v3.filled}건)` : ''}.</p>
        <p>모의 기록만 · 실제 주문 없음 · 이 카드는 읽기 전용. 병렬 북 v3a는 전진 체결이 {v3?.target ?? 100}건 쌓이기 전에는 판단하지 않아요.</p>
      </Notes>
    </section>
  );
}
