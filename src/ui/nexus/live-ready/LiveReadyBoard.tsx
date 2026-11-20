/**
 * NEXUS > 시스템 > 실거래 준비 (허브 전용 화면, 2026-11-20).
 * 키만 빼고 실거래에 필요한 게 다 됐는지 한 장으로: 점검표(준비 끝 · 오너만 · 빈칸) · 거래소 입출금 상태 · 모의 손실 재실행.
 * 원천: 허브 GET /api/hub/live-ready(서버 hub/live-ready.ts, 상태 파일 세 장 읽기만). 1분마다 다시 읽는다. 실주문 없음.
 *
 * 순서(오너 규칙): 헤드라인 = 남은 일 수(오너만 + 빈칸, 크게) → 바로 아래 정하실 일(오너만 항목: 할 일 먼저)
 *   → 빈칸(아직 아무도 안 끝낸 것) → 거래소 입출금 상태 표 → 모의 재실행 전·후 → 준비 끝 항목(접힘) → 기준.
 * 한 항목은 한 곳에만(splitItems). 헤드라인 숫자는 화면 목록과 같은 items 에서 센다(countItems) — 테스트가 고정.
 */
import { useEffect, useState, type ReactNode } from 'react';
import './live-ready.css';
import { ownerText } from '../../../shared/devtext';
import { byGroup, countItems, countRecon, splitItems, type LrChange, type LrItem, type LrLatency, type LrPaper, type LrPaperSide, type LrRecon, type LrReconRow, type LrRouteSide, type LrVenue, type LrVenues, type LrView } from '../../../shared/live-ready';

export const LIVE_READY_URL = '/api/hub/live-ready';
const POLL_MS = 60_000;
/** 입출금 기록기는 1분마다 돈다 — 5분 넘게 안 바뀌면 늦은 것. */
export const VENUE_STALE_S = 300;
/** 점검표는 1시간마다 다시 쓴다 — 3시간 넘으면 낡음 표시. */
const CHECK_STALE_S = 3 * 3600;

// ── 숫자 · 말 ─────────────────────────────────────────────────────────
const KST = 9 * 3600;
export const when = (t: number | null): string => (t == null ? '—' : new Date((t + KST) * 1000).toISOString().slice(5, 16).replace('T', ' '));
export const ago = (s: number | null): string => {
  if (s == null) return '—';
  const t = Math.max(0, Math.round(s));
  if (t < 90) return `${t}초 전`;
  if (t < 5400) return `${Math.round(t / 60)}분 전`;
  if (t < 172_800) return `${Math.round(t / 3600)}시간 전`;
  return `${Math.round(t / 86400)}일 전`;
};
const int = (v: number): string => v.toLocaleString('en-US');
export const usd = (v: number | null): string => (v == null ? '—' : `${v < 0 ? '−' : v > 0 ? '+' : ''}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const pct = (v: number | null): string => (v == null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(2).replace('-', '−')}%`);
const share = (a: number, b: number): string => (b > 0 ? `${Math.round((a / b) * 100)}%` : '—');
const SRC: Record<string, string> = { public: '공개(키 없음)', engine_keyed: '엔진 키 조회' };
const srcName = (s: string | null): string => (s ? SRC[s] ?? s : '—');
const FIELD: Record<LrChange['field'], string> = { dep: '입금', wd: '출금' };
const onOff = (v: string | null): string => (v === '1' ? '열림' : v === '0' ? '막힘' : '모름');

/** 거래소 한 줄의 상태 도장. */
export function venueState(v: LrVenue): { cls: 'ok' | 'late' | 'bad'; text: string } {
  if (!v.ok) return { cls: 'bad', text: '못 읽음' };
  if (v.age_s == null || v.age_s > VENUE_STALE_S) return { cls: 'late', text: '늦음' };
  return { cls: 'ok', text: '정상' };
}

/** 최근 변화: 거래소들을 합쳐 최신순, 상위 n. */
export function recentChanges(vs: LrVenues, n = 12): (LrChange & { name: string })[] {
  return vs.venues.flatMap((v) => v.recent.map((c) => ({ ...c, name: v.name }))).sort((a, b) => b.ts - a.ts).slice(0, n);
}

// ── 조각 ─────────────────────────────────────────────────────────────
function Evidence({ text }: { text: string }) {
  // 근거는 file:line · 명령 그대로라 개발자 글자 — 접힌 칸 안에만.
  return text ? <details className="lr-ev"><summary>근거</summary><code>{text}</code></details> : null;
}

function OwnerCard({ it }: { it: LrItem }) {
  return (
    <li className="lr-card owner" data-testid="lr-owner-item">
      <p className="lr-card-g">{it.group}</p>
      <h4>{ownerText(it.title)}</h4>
      {/* 할 일은 명령·경로가 섞인 그대로 — 글자를 잘라내면 뜻이 깨지므로 접힌 칸에 원문으로. */}
      {it.action ? <details className="lr-ev lr-how"><summary>하는 법</summary><code>{it.action}</code></details> : null}
      <Evidence text={it.evidence} />
    </li>
  );
}

function RedRow({ it }: { it: LrItem }) {
  return (
    <li className="lr-card red" data-testid="lr-red-item">
      <p className="lr-card-g">{it.group}</p>
      <h4>{ownerText(it.title)}</h4>
      <Evidence text={it.evidence} />
    </li>
  );
}

function VenueTable({ vs, now }: { vs: LrVenues; now: number }) {
  const age = Math.max(0, now / 1000 - vs.ts);
  const changes = recentChanges(vs);
  return (
    <section className="lr-sec" data-testid="lr-venues">
      <h3>거래소 입출금 상태 <span className="lr-faint">망(네트워크)마다 1분 · 기록 {ago(age)}</span></h3>
      <div className="lr-tbl-wrap">
        <table className="lr-tbl">
          <thead>
            <tr><th>거래소</th><th>상태</th><th className="r">출금 가능</th><th className="r">입금 가능</th><th>마지막 수집</th><th>출처</th><th>키 조회와 대조</th><th className="r">24시간 변화</th></tr>
          </thead>
          <tbody>
            {vs.venues.map((v) => {
              const st = venueState(v);
              return (
                <tr key={v.ex} data-testid="lr-venue-row">
                  <th scope="row">{v.name}</th>
                  <td data-l="상태"><span className={`lr-stamp ${st.cls}`}>{st.text}</span>{v.err && !v.ok ? <span className="lr-err">{ownerText(v.err)}</span> : null}</td>
                  <td data-l="출금 가능" className="r lr-num">{v.n ? <><b>{int(v.wd)}</b><span className="lr-faint"> / {int(v.n)} · {share(v.wd, v.n)}</span></> : '—'}</td>
                  <td data-l="입금 가능" className="r lr-num">{v.n ? <><b>{int(v.dep)}</b><span className="lr-faint"> / {int(v.n)} · {share(v.dep, v.n)}</span></> : '—'}</td>
                  <td data-l="마지막 수집">{ago(v.age_s)}</td>
                  <td data-l="출처">{srcName(v.src)}</td>
                  <td data-l="키 조회와 대조">{v.xcheck_n ? <>{int(v.xcheck_n)}개 중 <b className={v.xcheck_dis ? 'dn' : ''}>{int(v.xcheck_dis ?? 0)}</b>개 다름</> : <span className="lr-faint">{v.src === 'engine_keyed' ? '키 조회 자체' : '대조 없음'}</span>}</td>
                  <td data-l="24시간 변화" className="r lr-num">{int(v.changes_24h)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="lr-small">망 수는 코인×네트워크. 바이낸스는 로그인 없는 공개 끝점으로 1분마다 모으고, 엔진의 키 조회와 망마다 대조한다. 바이빗·OKX 는 공개 끝점이 키를 요구해 엔진 스냅샷을 쓴다.</p>
      {changes.length ? (
        <details className="lr-more">
          <summary>최근 입출금 상태 변화 {changes.length}건</summary>
          <ul className="lr-chg">
            {changes.map((c, i) => (
              <li key={i}><span className="lr-num lr-faint">{when(c.ts)}</span> <b>{c.name}</b> <code>{c.coin}</code>{c.net ? <span className="lr-faint"> {c.net}</span> : null} {FIELD[c.field]} {onOff(c.old)} → <b className={c.new === '0' ? 'dn' : c.new === '1' ? 'up' : ''}>{onOff(c.new)}</b></li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

const VNAME: Record<string, string> = { bithumb: '빗썸', okx: 'OKX', upbit: '업비트', bybit: '바이빗', binance: '바이낸스' };
const vname = (v: string): string => VNAME[v] ?? v;
const qty = (v: number | null): string => (v == null ? '—' : v.toLocaleString('en-US', { maximumFractionDigits: Math.abs(v) >= 100 ? 0 : 6 }));
const RSTAT: Record<LrReconRow['status'], { cls: string; text: string }> = {
  ok: { cls: 'ok', text: '맞음' }, short: { cls: 'bad', text: '어긋남' }, unread: { cls: 'late', text: '못 읽음' },
};

function ReconRows({ rows }: { rows: LrReconRow[] }) {
  return (
    <div className="lr-tbl-wrap">
      <table className="lr-tbl">
        <thead><tr><th>거래소</th><th>자산</th><th className="r">장부</th><th className="r">거래소</th><th>판정</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.venue}:${r.coin}`} data-testid="lr-recon-row">
              <th>{vname(r.venue)}</th>
              <td data-l="자산"><code>{r.coin}</code></td>
              <td data-l="장부" className="r lr-num">{qty(r.expected)}</td>
              <td data-l="거래소" className="r lr-num">{qty(r.exchange)}</td>
              <td data-l="판정"><span className={`lr-stamp ${RSTAT[r.status].cls}`}>{RSTAT[r.status].text}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** 장부 ↔ 거래소 잔고. 헤드라인 숫자는 아래 줄과 같은 rows 에서(countRecon). 맞는 줄은 접는다. */
function ReconBlock({ r, now }: { r: LrRecon; now: number }) {
  const c = countRecon(r.rows);
  const bad = r.rows.filter((x) => x.status !== 'ok');
  const ok = r.rows.filter((x) => x.status === 'ok');
  return (
    <section className="lr-sec" data-testid="lr-recon">
      <h3>장부 대조 <span className="lr-faint">{r.source === 'sim' ? '모의 거래소(키 없음)' : '키로 읽은 잔고'}{r.mode ? ` · ${r.mode}` : ''} · {ago(now / 1000 - r.ts)}</span></h3>
      <p data-testid="lr-recon-head">맞음 <b>{c.ok}</b> · 어긋남 <b className={c.short ? 'dn' : ''}>{c.short}</b> · 못 읽음 <b>{c.unread}</b> <span className="lr-faint">/ 전체 {c.total}</span></p>
      {bad.length ? <ReconRows rows={bad} /> : null}
      {ok.length ? <details className="lr-more"><summary>맞는 {ok.length}개 보기</summary><ReconRows rows={ok} /></details> : null}
      <p className="lr-small">장부 = 시험대 원장(트랙 전부) + 엔진 장부, 거래소·자산별 합. 키가 들어오면 같은 명령의 --exchange real 로 실잔고를 읽습니다(읽기 전용).</p>
    </section>
  );
}

const secs = (v: number | null): string => (v == null ? '—' : v >= 90 ? `${Math.round(v / 60)}분` : `${v < 10 ? v.toFixed(1) : Math.round(v)}초`);
const openText = (s: LrRouteSide, f: 'dep' | 'wd'): { cls: string; text: string } => {
  const x = s[f];
  if (!s.seen || x == null) return { cls: 'late', text: '기록 없음' };
  return x ? { cls: 'ok', text: '열림' } : { cls: 'bad', text: '막힘' };
};

const EXP_STATE: Record<string, string> = { net_not_listed: '받는 곳 미지원', no_notice: '공지 없음', no_block_time: '블록 시간 없음' };
/** 받는 거래소 공지 확인 수 × 블록 평균. 못 구하면 이유. */
const expText = (r: LrLatency['rows'][number]): ReactNode =>
  r.expected_state === 'ok' && r.expected_s != null
    ? <span>{secs(r.expected_s)} <span className="lr-faint">({int(r.confirms ?? 0)}확인)</span></span>
    : <span className="lr-faint">{EXP_STATE[r.expected_state] ?? '—'}</span>;

/** 빗썸·OKX 경로 도착 지연 — 체인 확정 몫만 실측. */
function LatencyBlock({ l, now }: { l: LrLatency; now: number }) {
  return (
    <section className="lr-sec" data-testid="lr-latency">
      <h3>도착 지연 실측 <span className="lr-faint">체인 확정만 · 거래소 처리 미측정 · {ago(now / 1000 - l.ts)}</span></h3>
      <div className="lr-tbl-wrap">
        <table className="lr-tbl">
          <thead><tr><th>경로</th><th>망</th><th className="r">확정 p50</th><th className="r">확정 p90</th><th className="r">safe p50</th><th className="r">예상 도착</th><th className="r">블록 평균</th><th>출발 출금</th><th>도착 입금</th><th className="r">OKX→빗썸 30일</th></tr></thead>
          <tbody>
            {l.rows.map((r) => {
              const wd = openText(r.from, 'wd');
              const dep = openText(r.to, 'dep');
              return (
                <tr key={`${r.route}:${r.net}`} data-testid="lr-latency-row">
                  <th>{r.route.split('→').map(vname).join(' → ')}</th>
                  <td data-l="망"><code>{r.coin} {r.net}</code></td>
                  <td data-l="확정 p50" className="r lr-num">{r.chain_ok ? secs(r.p50) : <span className="lr-faint">못 잼</span>}</td>
                  <td data-l="확정 p90" className="r lr-num">{r.chain_ok ? secs(r.p90) : '—'}</td>
                  <td data-l="safe p50" className="r lr-num">{r.chain_ok ? secs(r.safe_p50) : '—'}</td>
                  <td data-l="예상 도착" className="r lr-num" data-testid="lr-latency-exp">{expText(r)}</td>
                  <td data-l="블록 평균" className="r lr-num">{secs(r.block_s)}</td>
                  <td data-l="출발 출금"><span className={`lr-stamp ${wd.cls}`}>{wd.text}</span></td>
                  <td data-l="도착 입금"><span className={`lr-stamp ${dep.cls}`}>{dep.text}</span></td>
                  <td data-l="OKX→빗썸 30일" className="r lr-num">{r.observed_30d == null ? '—' : `${int(r.observed_30d)}건`}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="lr-small">확정 = 최신 블록 − finalized(트론 solidified) 블록 시각, 자체 노드(ETH·Base·BSC)·TronGrid. safe = 최신 − safe 블록(L2 는 이쪽이 실제 입금 기준에 가까움). 예상 도착 = 받는 거래소 공지 확인 수 × 블록 평균(체인 몫만). 실제 도착 = 출금 처리 + 확정 + 입금 반영 — 우리 이송 도착 {int(l.own_arrived)}건이라 거래소 몫은 첫 실이송이 채웁니다. 30일 = 남이 이 망으로 OKX→빗썸 입금한 건수.</p>
    </section>
  );
}

function Side({ label, s }: { label: string; s: LrPaperSide | null }) {
  return (
    <div className="lr-side">
      <dt>{label}</dt>
      {s ? (
        <dd>
          <b className={`lr-num ${s.pnl_usd < 0 ? 'dn' : s.pnl_usd > 0 ? 'up' : ''}`}>{usd(s.pnl_usd)}</b>
          <span className="lr-faint"> {pct(s.pct)}</span>
          <span className="lr-sub">{int(s.n)}건 · 적중 {int(s.hits)}</span>
        </dd>
      ) : <dd className="lr-faint">—</dd>}
    </div>
  );
}

function PaperBlock({ p }: { p: LrPaper }) {
  return (
    <section className="lr-sec" data-testid="lr-paper">
      <h3>모의가 왜 졌나 · 고친 뒤 다시 돌림 <span className="lr-faint">{p.window ?? ''} · 모의</span></h3>
      <dl className="lr-sides">
        <Side label="고치기 전" s={p.before} />
        <Side label="고친 뒤" s={p.after} />
        {p.live_like ? <Side label="실거래처럼 거른 것" s={p.live_like} /> : null}
      </dl>
      {p.causes.length ? (
        <ol className="lr-causes">
          {p.causes.map((c, i) => (
            <li key={i}><span className="lr-cause-t">{c.title}</span><span className={`lr-num ${c.usd != null && c.usd < 0 ? 'dn' : ''}`}>{usd(c.usd)}</span><span className={`lr-tag ${c.fixed ? 'fixed' : ''}`}>{c.fixed ? '고침' : '전략 문제'}</span></li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}

// ── 화면 ─────────────────────────────────────────────────────────────
export function LiveReadyView({ v, now = Date.now() }: { v: LrView; now?: number }) {
  const cl = v.checklist.data;
  const items = cl?.items ?? [];
  const c = countItems(items);
  const parts = splitItems(items);
  const clAge = cl?.ts ? (now - Date.parse(cl.ts)) / 1000 : null;
  return (
    <div className="lr" data-testid="lr-board">
      <header className="lr-head">
        <p className="lr-kicker"><span>시스템 · 실거래 준비</span><span className="lr-badge">키 빼고 · 실주문 없음 · 무장 꺼짐</span>{cl?.scenario ? <span>{cl.scenario}</span> : null}</p>
        <div className="lr-hl">
          <b className={`lr-big ${cl ? (c.left ? '' : 'zero') : 'none'}`} data-testid="lr-headline">{cl ? c.left : '—'}</b>
          <div className="lr-hl-txt">
            <h2>실거래 전 남은 일</h2>
            {cl ? (
              <p data-testid="lr-headline-sub">오너만 할 일 <b>{c.owner}</b> · 빈칸 <b className={c.red ? 'dn' : ''}>{c.red}</b> · 준비 끝 <b>{c.done}</b> <span className="lr-faint">/ 전체 {c.total}</span></p>
            ) : <p>{v.checklist.error ? ownerText(v.checklist.error) : '점검표가 아직 없음 — 점검표 기록기가 돌면 1시간 안에 뜹니다'}</p>}
          </div>
        </div>
        {cl && c.total ? (
          <div className="lr-bar" aria-hidden="true">
            <i className="done" style={{ flexGrow: c.done }} /><i className="owner" style={{ flexGrow: c.owner }} /><i className="red" style={{ flexGrow: c.red }} />
          </div>
        ) : null}
        {cl ? <p className="lr-small">점검표 {cl.ts ? ago(clAge) : '—'}{clAge != null && clAge > CHECK_STALE_S ? <b className="lr-stale"> · 낡음</b> : null}</p> : null}
      </header>

      {cl ? (
        <section className="lr-dec" data-testid="lr-decide">
          <h3>정하실 일 · 오너만 {c.owner}</h3>
          {parts.owner.length ? <ul className="lr-cards">{parts.owner.map((it) => <OwnerCard key={it.id} it={it} />)}</ul> : <p className="lr-none">오너 몫으로 남은 일이 없습니다.</p>}
        </section>
      ) : null}

      {parts.red.length ? (
        <section className="lr-sec lr-redsec" data-testid="lr-red">
          <h3>아직 빈칸 {c.red} <span className="lr-faint">오너 일도 아니고 끝나지도 않음 — 다음 작업 후보</span></h3>
          <ul className="lr-cards">{parts.red.map((it) => <RedRow key={it.id} it={it} />)}</ul>
        </section>
      ) : null}

      {v.venues.data ? <VenueTable vs={v.venues.data} now={now} /> : (
        <section className="lr-sec" data-testid="lr-venues-empty"><h3>거래소 입출금 상태</h3><p className="lr-none">{v.venues.error ? ownerText(v.venues.error) : '입출금 기록기가 아직 요약을 쓰지 않음'}</p></section>
      )}

      {v.recon?.data ? <ReconBlock r={v.recon.data} now={now} /> : null}
      {v.latency?.data ? <LatencyBlock l={v.latency.data} now={now} /> : null}

      {v.paper.data ? <PaperBlock p={v.paper.data} /> : null}

      {parts.done.length ? (
        <details className="lr-more lr-sec" data-testid="lr-done">
          <summary>준비 끝 {c.done}개 · 근거 보기</summary>
          {byGroup(parts.done).map(([g, its]) => (
            <div key={g} className="lr-grp">
              <h4>{g} <span className="lr-faint">{its.length}</span></h4>
              <ul className="lr-done">{its.map((it) => <li key={it.id} data-testid="lr-done-item"><span className="lr-check">✓</span><div><b>{ownerText(it.title)}</b><Evidence text={it.evidence} /></div></li>)}</ul>
            </div>
          ))}
        </details>
      ) : null}

      <footer className="lr-foot">
        <p>기준 — 준비 끝: 코드·설정·데이터에 근거(시험·명령 결과)가 있음 · 오너만: 키 붙여넣기·입금·콘솔 등록·값 결정·무장 · 빈칸: 둘 다 아님. 이 화면은 읽기만 합니다(주문·출금·키 없음).</p>
      </footer>
    </div>
  );
}

export default function LiveReadyBoard() {
  const [v, setV] = useState<LrView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let on = true;
    const load = () => fetch(LIVE_READY_URL, { credentials: 'same-origin', cache: 'no-store', headers: { accept: 'application/json' } })
      .then((r) => (r.ok ? r.json() : { error: r.status === 404 ? '이 서버엔 실거래 준비 연결이 없음' : `HTTP ${r.status}` }))
      .then((j) => {
        if (!on) return;
        if (j && typeof j.checklist === 'object' && j.checklist) { setV(j as LrView); setErr(null); }
        else setErr(typeof j?.error === 'string' ? j.error : '응답 형식 오류');
      })
      .catch(() => { if (on) setErr('연결 실패'); });
    load();
    const t = setInterval(load, POLL_MS);
    return () => { on = false; clearInterval(t); };
  }, []);
  if (v === null) return <div className="lr lr-wait">{err ?? '불러오는 중…'}</div>;
  return <LiveReadyView v={v} />;
}
