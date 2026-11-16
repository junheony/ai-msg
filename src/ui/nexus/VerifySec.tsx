/**
 * 홈 > 주장 검증 — X 포스트 주장을 검증 잡이 판정한 원장(verify_feed.py → ~/.local/state/verify_feed/verdicts.jsonl) 한 장.
 *  - 원천: 허브 GET /api/hub/verify-feed(서버 hub/verifyFeed.ts, 읽기만). 5분마다 다시 읽는다.
 *  - 맨 위 한 줄 = 적중률(맞음 / (맞음 + 틀림), 일부·미확인은 분모 밖) · 일부·미확인 수 · 최근 7일. 셈은 아래 목록과 같은 배열에서.
 *  - 정하실 일은 '판정 미등록 n건' 하나 — 헤드라인 바로 아래.
 *  - 출처별 적중률: 출처가 하나면 헤드라인에 '출처 @x' 만(같은 숫자를 두 번 안 보임), 둘 이상이면 헤드라인 아래 표(합 = 헤드라인).
 *  - 판정 띠: 판정 하나 = 칸 하나(오래된 것 → 최근). 목록: 최근 8건, 나머지는 펼치기. 한 판정은 목록에 한 번만.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Empty, Sec } from '../hub/nexusParts';
import { byAuthor, hitPct, verifyStats, recentDays, type Verdict, type VerifyFeedView, type VerifyRecord } from '../../shared/verify-feed';
import './verify-feed.css';

export const VERIFY_FEED_URL = '/api/hub/verify-feed';
const POLL_MS = 5 * 60_000;
/** 목록 첫 화면 건수 — 나머지는 '더 보기'. */
export const VERIFY_FIRST = 8;
/** 판정 띠 칸 수 상한(폰 한 줄 반 정도). */
const STRIP_MAX = 60;

const TONE: Record<Verdict, string> = { 맞음: 'ok', 틀림: 'bad', 일부: 'warn', 미확인: 'na' };
/** 'YYYY-MM-DD' → '11/16'(올해가 아니면 '2025-11-16' 그대로). */
const day = (d: string, now: number): string => (d.slice(0, 4) === String(new Date(now + 9 * 3600_000).getUTCFullYear()) ? `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : d);

const Chip = ({ v }: { v: Verdict }) => <span className={`vf-chip ${TONE[v]}`}>{v}</span>;

/** 적중률 한 줄 — 같은 records 에서 셈(서버 stats 와 같은 함수). */
export function VerifyHead({ records, now }: { records: VerifyRecord[]; now: number }) {
  const s = verifyStats(records);
  const w = verifyStats(recentDays(records, now));
  const c = s.counts;
  const authors = byAuthor(records);
  return (
    <div className="vf-head" data-testid="nx-verify-head">
      <span className="vf-rate">적중률 <b className="vf-num">{hitPct(s.hit_rate)}</b></span>
      <span className="vf-split" data-testid="nx-verify-split">맞음 <b className="vf-num">{c['맞음']}</b> / 틀림 <b className="vf-num">{c['틀림']}</b></span>
      <span className="vf-rest" title="일부·미확인은 적중률 분모에서 뺍니다">일부 {c['일부']} · 미확인 {c['미확인']}</span>
      {authors.length === 1 && <span className="vf-src1" data-testid="nx-verify-src1" title="모든 판정이 이 출처 하나에서 — 출처별 적중률 = 위 적중률">출처 {authors[0]!.author}</span>}
      {w.total > 0 && w.total < s.total && (
        <span className="vf-week" title="오늘 포함 최근 7일(KST)">최근 7일 {hitPct(w.hit_rate)}{w.decided ? ` (${w.counts['맞음']}/${w.decided})` : ''}</span>
      )}
    </div>
  );
}

/** 출처별 적중률 표 — 출처가 둘 이상일 때만(하나면 헤드라인과 같은 숫자라 안 보인다). 셈은 같은 records. */
export function AuthorTable({ records }: { records: VerifyRecord[] }) {
  const rows = byAuthor(records);
  if (rows.length < 2) return null;
  return (
    <table className="vf-auth" data-testid="nx-verify-authors">
      <thead><tr><th scope="col">출처</th><th scope="col">적중률</th><th scope="col">맞음/틀림</th><th scope="col" title="일부·미확인 — 적중률 분모에서 뺀 수">제외</th></tr></thead>
      <tbody>
        {rows.map((a) => (
          <tr key={a.author} data-testid="nx-verify-author">
            <th scope="row" className="vf-auth-n" title={a.author}>{a.author}</th>
            <td className="vf-num">{hitPct(a.hit_rate)}</td>
            <td className="vf-num">{a.counts['맞음']}/{a.counts['틀림']}</td>
            <td className="vf-num">{a.counts['일부'] + a.counts['미확인']}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** 판정 띠 — 칸 하나가 판정 하나, 왼쪽이 오래된 것. 같은 판정의 글은 목록에만 있다(칸은 색과 툴팁뿐). */
function Strip({ records }: { records: VerifyRecord[] }) {
  const shown = records.slice(0, STRIP_MAX).reverse();
  if (shown.length < 2) return null;
  return (
    <div className="vf-strip" role="img" aria-label={`최근 판정 ${shown.length}건, 왼쪽이 오래된 것`} data-testid="nx-verify-strip">
      {shown.map((r) => <i key={r.id} className={TONE[r.verdict]} title={`${r.date} ${r.coin} ${r.verdict}`} />)}
    </div>
  );
}

function Row({ r, now }: { r: VerifyRecord; now: number }) {
  return (
    <li className="vf-row" data-testid="nx-verify-row">
      <Chip v={r.verdict} />
      <b className="vf-coin" title={r.coin}>{r.coin || '—'}</b>
      <div className="vf-txt">
        <p className="vf-claim">{r.claim}</p>
        {r.reason && <p className="vf-reason">{r.reason}</p>}
        {r.action && <p className="vf-act" title={r.action_note || '감시·라벨·포지션 판단을 바꿨어요'}><span className="vf-act-k">액션</span>{r.action_note && <span>{r.action_note}</span>}</p>}
      </div>
      <span className="vf-meta">
        <time dateTime={r.date}>{day(r.date, now)}</time>
        {r.source.url && <a className="vf-src" href={r.source.url} target="_blank" rel="noopener noreferrer" title={r.source.author ? `${r.source.author} 원문 (새 탭)` : 'X 원문 (새 탭)'}>원문</a>}
      </span>
    </li>
  );
}

export function VerifyView({ v, now }: { v: VerifyFeedView; now: number }) {
  const [all, setAll] = useState(false);
  const recs = v.records;
  const shown = all ? recs : recs.slice(0, VERIFY_FIRST);
  const pend = v.pending;
  const note: ReactNode = v.error ? '판정 원장 못 읽음' : recs.length ? `X 포스트 판정 ${recs.length}건 · 최근 ${day(recs[0]!.date, now)}` : '판정 0건';
  return (
    <Sec title="주장 검증" testid="nx-verify" note={note}>
      {recs.length > 0 && <VerifyHead records={recs} now={now} />}
      {pend.length > 0 && (
        <p className="vf-pend" data-testid="nx-verify-pending" title={pend.map((p) => `${p.job} — ${p.why}`).join('\n')}>
          <span className="vf-pend-n">판정 미등록 {pend.length}건</span><span className="vf-pend-j">{pend.map((p) => p.job).join(', ')}</span>
        </p>
      )}
      {v.error ? <Empty text={`판정 원장을 읽지 못했어요 (${v.error}). 다음 갱신에 다시 읽어요.`} />
        : recs.length === 0 ? <Empty text="아직 등록된 판정이 없어요. 검증 잡이 판정을 남기면 10분 안에 여기 쌓여요." />
        : (
          <>
            <AuthorTable records={recs} />
            <Strip records={recs} />
            <ul className="vf-list">{shown.map((r) => <Row key={r.id} r={r} now={now} />)}</ul>
            {recs.length > VERIFY_FIRST && <button type="button" className="nx-more" aria-expanded={all} onClick={() => setAll((x) => !x)}>{all ? '접기' : `판정 ${recs.length - VERIFY_FIRST}건 더 보기`}</button>}
          </>
        )}
    </Sec>
  );
}

/** 자료를 부르는 겉 — 어댑터가 없는 서버(404)·게스트(403)에서는 카드를 숨긴다. */
export function VerifySec({ now }: { now: number }) {
  const [v, setV] = useState<VerifyFeedView | null | 'none'>(null);
  useEffect(() => {
    let on = true;
    const load = () => fetch(VERIFY_FEED_URL, { credentials: 'same-origin', cache: 'no-store', headers: { accept: 'application/json' } })
      .then((r) => (r.ok ? r.json() : r.status === 404 || r.status === 403 || r.status === 401 ? 'none' : { error: `HTTP ${r.status}` }))
      .then((j) => {
        if (!on) return;
        if (j === 'none') setV('none');
        else if (j && Array.isArray(j.records)) setV(j as VerifyFeedView);
        else setV({ ready: false, records: [], stats: verifyStats([]), week: verifyStats([]), pending: [], file_mtime: null, skipped: 0, error: typeof j?.error === 'string' ? j.error : '응답 형식 오류' });
      })
      .catch(() => { if (on) setV((cur) => (cur && cur !== 'none' ? cur : 'none')); });
    load();
    const t = setInterval(load, POLL_MS);
    return () => { on = false; clearInterval(t); };
  }, []);
  if (v === null || v === 'none') return null;
  return <VerifyView v={v} now={now} />;
}
export default VerifySec;
