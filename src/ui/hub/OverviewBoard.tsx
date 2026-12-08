import type { HubModeKey } from './modes';
import { koWords } from './decisionClarity';
import type { Seats } from './board';
import { ACT_WORD, atText, DRIVE_WORD, NO_FEED, type ActCounts, type ActRow, type ActState, type Unblocker } from './tabActivity';
import './board.css';
import './activity.css';

const AT_WORD: Record<NonNullable<ActRow['atKind']>, string> = { started: '시작', last: '마지막', asked: '요청' };
const WHO_LINE: Record<Unblocker, string> = { 오너: '오너가 정해야 풀려요', 봇: '봇이 이어서 풀어요', 시간: '시간이 지나면 풀려요' };
/** The header's counts, in board order; a state with no rows is left out (the rows say the rest). */
const COUNT_ORDER: readonly ActState[] = ['owner', 'blocked', 'running', 'warn', 'idle', 'none'];

function SeatsLine({ s }: { s: Seats }) {
  if (!s.engines && !s.use) return <dd className="ob-none">데이터 없음 · 제어 정보를 읽지 못했어요</dd>;
  return (
    <dd>
      {s.engines?.map((e) => <span key={e.id} className="ob-item" data-ok={e.ok ? '1' : '0'}><b>{e.label}</b> {e.line}</span>)}
      {s.use
        ? <span className="ob-item">이번 주 {s.use.map((u) => `${u.name} ${u.pct === null ? '—' : `${u.pct}%`}`).join(', ')}</span>
        : <span className="ob-item ob-none">좌석별 사용량 데이터 없음</span>}
    </dd>
  );
}

function Row({ r, now, onOpen }: { r: ActRow; now: number; onOpen: (id: HubModeKey) => void }) {
  const at = atText(r.at, now);
  const doing = koWords(r.doing ?? `데이터 없음 · ${r.noData ?? '기록 없음'}`) || '기록 없음';
  const why = r.why ? koWords(r.why) : r.why;
  const lastKo = r.last ? koWords(r.last) || null : r.last;
  const stop = r.state === 'blocked' || r.state === 'owner' || r.state === 'warn';
  const whoLine = stop && r.state !== 'warn' ? (r.who ? WHO_LINE[r.who] : '누가 풀지 기록 없음') : null;
  const label = [r.name, r.word, doing, stop && why ? `이유 ${why}` : null, whoLine].filter(Boolean).join(', ');
  return (
    <li className="ta-row" data-state={r.state} data-testid={`ta-row-${r.key}`}>
      <button type="button" className="ta-btn" onClick={() => onOpen(r.open)} aria-label={`${label}. ${r.name} 탭 열기`}>
        <span className="ta-state"><i className="ta-mark" aria-hidden="true" />{r.word}</span>
        <span className="ta-name">
          <span className="ta-tab">{r.name}</span>
          <span className="ta-sub">{r.drive ? DRIVE_WORD[r.drive] : '주체 기록 없음'}{r.tag ? ` · ${r.tag}` : ''}</span>
        </span>
        <span className="ta-doing">
          <span className="ta-line" title={doing}>{doing}</span>
          {r.doing && r.noData && <span className="ta-sub">상태 데이터 없음 · {koWords(r.noData)}</span>}
          {r.nums.length > 0 && <span className="ta-nums" data-testid="ta-nums">{r.nums.map((n) => <span key={n.label}>{n.label} <b className="num">{n.value}</b>{n.unit ?? ''}</span>)}</span>}
          {stop && <span className="ta-why" data-testid="ta-why">{why ? `${why}${/[.!?。요]$/.test(why) ? ' ' : ' · '}` : r.state === 'warn' ? '이유 기록 없음 · ' : ''}{whoLine}</span>}
        </span>
        <span className="ta-eng"><span className="ta-k">엔진</span>{r.engine ?? '기록 없음'}</span>
        <span className="ta-at"><span className="ta-k">{r.atKind ? AT_WORD[r.atKind] : '시각'}</span>{at ? <time dateTime={r.at!} title={at.abs}>{at.rel}</time> : '기록 없음'}</span>
        <span className="ta-last"><span className="ta-k">지난 결과</span><span className="ta-line" title={lastKo ?? undefined}>{lastKo ?? '기록 없음'}</span></span>
      </button>
    </li>
  );
}

/** A folded row, 36px: the tab name and when it last moved. Nothing is repeated per row (the fold line says the state). */
function CompactRow({ r, now, onOpen, silent }: { r: ActRow; now: number; onOpen: (id: HubModeKey) => void; silent?: boolean }) {
  const at = atText(r.at, now);
  const doing = [r.doing && r.doing !== r.name ? r.doing : null, ...r.nums.map((n) => `${n.label} ${n.value}${n.unit ?? ''}`), r.last].filter(Boolean).map((x) => `, ${x}`).join('');
  return (
    <li className="ta-row ta-crow" data-state={r.state} data-testid={`ta-row-${r.key}`}>
      <button type="button" className="ta-btn ta-cbtn" onClick={() => onOpen(r.open)} aria-label={`${r.name}, ${silent ? ACT_WORD.none : r.word}${doing}${at ? `, ${at.rel}` : ''}. ${r.name} 탭 열기`}>
        <span className="ta-tab">{r.name}</span>
        <span className="ta-cat">{at ? <time dateTime={r.at!} title={at.abs}>{at.rel}</time> : '시각 기록 없음'}</span>
      </button>
    </li>
  );
}

/**
 * 개요 「탭마다 지금 하는 일」 (evolved from the 경보판 tiles, 2026-12-04): one row per rail tab and per background worker
 * (loop · autopilot · 그록봇·서버 작업), what waits on the owner first. The counts above are the rows counted
 * (tabActivity.ts countsOfRows). Tabs with nothing to report fold under one line, each still its own row and link.
 * The worker seats stay as the footer line.
 */
export function OverviewBoard({ rows, counts, seats, now, onOpenMode }: { rows: readonly ActRow[]; counts: ActCounts; seats: Seats; now: number; onOpenMode: (m: HubModeKey) => void }) {
  // 5th review P0-2: open only 오너 확인 대기 · 막힘 · 주의 (and 실행 중); 대기 folds into one line; rows whose tab has no
  // status feed join the 데이터 없음 fold even when their state reads 대기.
  const noFeed = (r: ActRow) => r.state === 'none' || r.noData === NO_FEED;
  const shown = rows.filter((r) => !noFeed(r) && r.state !== 'idle');
  const idle = rows.filter((r) => !noFeed(r) && r.state === 'idle');
  const silent = rows.filter(noFeed);
  // the header counts the same groups the table shows (a 대기 row whose tab has no status feed is counted as 데이터 없음)
  const shownCounts: ActCounts = { ...counts, idle: idle.length, none: silent.length };
  return (
    <section className="ob ta" data-testid="ov-board" aria-labelledby="ta-h">
      <div className="ta-head">
        <h2 id="ta-h" className="ta-h">탭마다 지금 하는 일</h2>
        <p className="ta-counts" data-testid="ta-counts">
          {COUNT_ORDER.filter((k) => shownCounts[k] > 0).map((k) => <span key={k} data-state={k}><i className="ta-mark" aria-hidden="true" />{ACT_WORD[k]} <b className="num">{shownCounts[k]}</b>{k === 'owner' ? '곳' : ''}{k === 'owner' && counts.ownerItems > 0 ? <> · <b className="num">{counts.ownerItems}</b>건</> : null}</span>)}
        </p>
      </div>
      {rows.length === 0
        ? <p className="ob-empty" data-testid="ob-empty">탭 상태 데이터 없음 · 서버가 상태를 보내지 않았어요</p>
        : (
          <div className="ta-table">
            <div className="ta-cols" aria-hidden="true"><span>상태</span><span>탭</span><span>지금 하는 일</span><span>엔진</span><span>시각</span><span>지난 결과</span></div>
            <ul className="ta-list" data-testid="ta-list">{shown.map((r) => <Row key={r.key} r={r} now={now} onOpen={onOpenMode} />)}</ul>
            {idle.length > 0 && (
              <details className="ta-silent ta-fold" data-testid="ta-idle">
                <summary><span>{ACT_WORD.idle} <b className="num">{idle.length}</b>곳</span><span className="ta-fold-x"><span className="ta-fold-w">펼치기</span> <i aria-hidden="true">▸</i></span></summary>
                <ul className="ta-list ta-compact">{idle.map((r) => <CompactRow key={r.key} r={r} now={now} onOpen={onOpenMode} />)}</ul>
              </details>
            )}
            {silent.length > 0 && (
              <details className="ta-silent" data-testid="ta-silent">
                <summary>{ACT_WORD.none} <b className="num">{silent.length}</b>곳 · {silent.map((r) => r.name).join(', ')}</summary>
                <ul className="ta-list ta-compact">{silent.map((r) => <CompactRow key={r.key} r={r} now={now} onOpen={onOpenMode} silent />)}</ul>
              </details>
            )}
          </div>
        )}
      <dl className="ob-lines">
        <div className="ob-line" data-testid="ob-seats"><dt>일꾼 좌석</dt><SeatsLine s={seats} /></div>
      </dl>
    </section>
  );
}
