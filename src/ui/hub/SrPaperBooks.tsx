/**
 * 「전 북 페이퍼 기록」 (SR 페이퍼 카드, 2026-12-10 오너: 모든 페이퍼 북을 MSG 에 기록).
 * 한눈에: 북마다 한 줄 — 체결 수(표본 30건까지 막대) · 승률 · 합계 R(0 기준 좌우 막대) · 평균 R · 만료 · 열린 수. 감시기도 같은 줄 모양으로 한 줄(열린 목록은 위 감시 화면에 있어 되풀이하지 않는다).
 * 북 줄을 펼치면 열린 건 · 최근 종료 · 손실 원인 3개. 맨 아래 접힘: 규칙 변경 기록 최근 5건.
 * 읽기 전용: 주문 · 청산 버튼, 키, 알림 대상 없음. 낡음(26시간 넘음) · 파일 없음은 띠로 말한다.
 */
import type { SrPaperBooksView, SrPbBook, SrPbProvisional, SrPbWatcher } from '../../shared/sr-paper-books';
import { SR_BOOKS_TARGET, booksAgeH, booksStale, watcherCounts } from '../../shared/sr-paper-books';
import { watchStamp } from './SrWatchSection';
import { fmtAge, fmtPct, fmtPx, fmtR, tone } from './srFmt';
import './sr-books.css';

const SIDE_KO = { long: '롱', short: '숏' } as const;
const EXIT_KO = { tp: '목표 도달', sl: '손절', time: '보유 만료' } as const;
const PROV_KO: Record<SrPbProvisional['state'], string> = { sl: '손절', tp: '목표 도달', time: '보유 만료', expired: '미체결 만료', pending: '아직 체결 전', open: '체결됨 · 진행 중' };
/** 열린 건의 임시 결과 한 줄 (일일 판정 전). R 이 있으면 숫자까지. */
export function provisionalText(p: SrPbProvisional): string { return `${PROV_KO[p.state]}${p.r !== null && p.state !== 'pending' && p.state !== 'open' ? ` ${fmtR(p.r)}` : ''}`; }
const pct = (v: number | null): string => (v === null ? '—' : fmtPct(v * 100));

/** 0 기준 좌우 막대: 이익은 오른쪽 초록, 손실은 왼쪽 빨강. 가장 큰 쪽이 반쪽 폭 가득. */
export function sumBar(r: number | null, maxAbs: number): { side: 'gain' | 'loss' | null; w: number } {
  if (r === null || r === 0 || maxAbs <= 0) return { side: null, w: 0 };
  return { side: r > 0 ? 'gain' : 'loss', w: Math.min(1, Math.abs(r) / maxAbs) * 50 };
}

function Samples({ n, thin }: { n: number; thin: boolean }) {
  return (
    <span className="pb-sample" data-testid="pb-sample">
      <b className="num">체결 {n}</b>
      <i className="pb-meter" aria-hidden="true"><u style={{ width: `${Math.min(100, (n / SR_BOOKS_TARGET) * 100)}%` }} /></i>
      <span className="pb-thin">{thin ? `표본 부족 ${n}/${SR_BOOKS_TARGET}` : '표본 충분'}</span>
    </span>
  );
}

function SumR({ r, maxAbs, net }: { r: number | null; maxAbs: number; net?: number | null }) {
  const b = sumBar(r, maxAbs);
  return (
    <span className="pb-sum" data-testid="pb-sum">
      <i className="pb-axis" aria-hidden="true">{b.side && <u className={b.side} style={b.side === 'gain' ? { left: '50%', width: `${b.w}%` } : { right: '50%', width: `${b.w}%` }} />}</i>
      <b className={`num ${tone(r)}`}>{fmtR(r)}</b>
      {net !== undefined && net !== null && <span className="pb-net num" data-testid="pb-net">수수료 뺀 <b className={tone(net)}>{fmtR(net)}</b></span>}
    </span>
  );
}

function Cols({ k, children }: { k: string; children: React.ReactNode }) { return <span className="pb-c num" data-k={k}>{children}</span>; }

function BookDetail({ b }: { b: SrPbBook }) {
  return (
    <div className="pb-detail" data-testid="pb-detail">
      <p className="pb-desc">{b.desc}</p>
      <div className="pb-cols">
        <div data-testid="pb-open">
          <h5>열린 건 <span className="num">{b.openN}</span></h5>
          {b.open.length > 0 ? <ul>{b.open.map((o, i) => (
            <li key={`${i}-${o.base}-${o.proposedKst}-${o.side}`}><b>{o.base}</b> <span className={`sp-side ${o.side}`}>{SIDE_KO[o.side]}</span> <span className="num">진입 {fmtPx(o.entry)} · 손절 {fmtPx(o.sl)} · 목표 {fmtPx(o.tp)}</span>
              {o.provisional && <span className="pb-prov" data-testid="pb-prov" title="일일 판정 전에 지금 가격으로 임시 계산한 값이라 확정이 아니에요"><i>잠정</i> {provisionalText(o.provisional)}</span>}</li>
          ))}</ul> : <p className="sp-empty">열린 건이 없어요.</p>}
        </div>
        <div data-testid="pb-closed">
          <h5>최근 종료 <span className="pb-at">수수료 뺀 R</span></h5>
          {b.closed.length > 0 ? <ul>{b.closed.map((c, i) => (
            <li key={`${i}-${c.base}-${c.exitKst}`}><b>{c.base}</b> <span className={`sp-side ${c.side}`}>{SIDE_KO[c.side]}</span> {EXIT_KO[c.status]} <b className={`num ${tone(c.r)}`}>{fmtR(c.r)}</b> <span className="pb-at num">{watchStamp(c.exitKst)}</span></li>
          ))}</ul> : <p className="sp-empty">끝난 건이 없어요.</p>}
        </div>
        <div data-testid="pb-causes">
          <h5>손익 원인 3개</h5>
          {b.causes.length > 0 ? <ul>{b.causes.map((c, i) => (
            <li key={`${i}-${c.ko}`}>{c.ko} · <span className="num">{c.n}건</span> · <b className={`num ${tone(c.sumR)}`}>{fmtR(c.sumR)}</b></li>
          ))}</ul> : <p className="sp-empty">아직 기록이 없어요.</p>}
        </div>
      </div>
    </div>
  );
}

function WatcherRow({ w, maxAbs }: { w: SrPbWatcher; maxAbs: number }) {
  const { active, filled, dups } = watcherCounts(w);
  return (
    <li className="pb-row pb-watcher" data-testid="pb-watcher">
      <div className="pb-sum-row">
        <span className="pb-name"><b>감시기</b><span className="pb-sub">가상 지정가 · 열린 목록은 위 감시 화면에</span></span>
        <Samples n={filled} thin={filled < SR_BOOKS_TARGET} />
        <Cols k="승률">{pct(w.winRate)}</Cols>
        <SumR r={w.totalR} maxAbs={maxAbs} net={w.totalNetR} />
        <Cols k="평균 R">{fmtR(w.meanR)}</Cols>
        <Cols k="만료">{w.expired}건</Cols>
        <Cols k="열린">{active}건{dups > 0 && <span className="pb-dup" data-testid="pb-dup">중복 {dups}개 제외</span>}</Cols>
      </div>
    </li>
  );
}

export function SrPaperBooks({ data, now }: { data: SrPaperBooksView | null | undefined; now: number }) {
  if (data === undefined) return null; // 이 필드를 모르는 예전 서버
  const head = (extra?: React.ReactNode) => (
    <header className="pb-h"><h3 className="sp-h">전 북 페이퍼 기록 <span className="sp-badge" title="실거래 꺼짐 · 읽기 전용 · 주문 없음" data-testid="pb-paper">모의 거래만</span>{extra}</h3></header>
  );
  if (data === null) {
    return (
      <section className="sp-sec pb" aria-label="전 북 페이퍼 기록" data-testid="pb" data-stale="1">
        {head()}
        <p className="sp-warn bad" role="alert" data-testid="pb-stale">낡음 — 전 북 기록을 읽지 못했어요. 파일이 아직 없거나 읽는 중 문제가 있어요. 숫자를 보여주지 않아요.</p>
      </section>
    );
  }
  const stale = booksStale(data, now);
  const age = booksAgeH(data, now);
  const rs = [...data.books.map((b) => b.sumR), data.watcher?.totalR ?? null].filter((x): x is number => x !== null);
  const maxAbs = Math.max(1, ...rs.map((x) => Math.abs(x)));
  const btc = data.btc;
  return (
    <section className="sp-sec pb" aria-label="전 북 페이퍼 기록" data-testid="pb" data-stale={stale ? '1' : '0'}>
      {head(<span className="pb-time num" data-testid="pb-time">기록 {watchStamp(data.generatedAtKst)}</span>)}
      {stale && <p className="sp-warn bad" role="alert" data-testid="pb-stale">낡음 — 전 북 기록이 {age === null ? '언제 만든 건지 몰라요' : `${fmtAge(age)} 값이에요`}. 갱신이 멈췄을 수 있어요. 아래는 그때 기준이에요.</p>}
      {btc && (
        <p className="pb-btc" data-testid="pb-btc">
          <span className="k">BTC</span><b className={btc.regime === 'down' ? 'down' : btc.regime === 'up' ? 'up' : ''}>{btc.label}</b>
          <span className="num">종가 {fmtPx(btc.close)} · 200일선 {fmtPx(btc.sma200)}</span>
        </p>
      )}
      <div className="pb-head" aria-hidden="true"><span>북</span><span>표본</span><span>승률</span><span>합계 R (수수료 뺀 · 0 기준)</span><span>평균 R</span><span>만료</span><span>열린</span></div>
      <ul className="pb-rows" data-testid="pb-rows">
        {data.books.map((b) => (
          <li key={b.name} className="pb-row" data-testid="pb-book" data-book={b.name}>
            <details>
              <summary className="pb-sum-row">
                <span className="pb-name"><b>{b.name}</b><span className="pb-sub" title={b.desc}>{b.desc}</span></span>
                <Samples n={b.filled} thin={b.thin} />
                <Cols k="승률">{pct(b.winRate)}</Cols>
                <SumR r={b.sumR} maxAbs={maxAbs} />
                <Cols k="평균 R">{fmtR(b.meanR)}</Cols>
                <Cols k="만료">{b.expired}건</Cols>
                <Cols k="열린">{b.openN}건</Cols>
              </summary>
              <BookDetail b={b} />
            </details>
          </li>
        ))}
        {data.watcher && <WatcherRow w={data.watcher} maxAbs={maxAbs} />}
      </ul>
      {data.books.length === 0 && !data.watcher && <p className="sp-empty">북 기록이 아직 없어요.</p>}
      {data.changelog.length > 0 && (
        <details className="pb-log" data-testid="pb-log">
          <summary>규칙 변경 기록 · 최근 {data.changelog.length}건</summary>
          <ul>{data.changelog.map((c, i) => (
            <li key={`${c.dateKst}-${i}`}><span className="num pb-at">{c.dateKst.slice(5).replace('-', '/')}</span><span className="sw-phase">{c.book}</span><span><b>{c.change}</b>{c.why ? <span className="pb-why"> — {c.why}</span> : null}</span></li>
          ))}</ul>
        </details>
      )}
    </section>
  );
}
