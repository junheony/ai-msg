import { oldestWait } from './game/rates';
import { Ring } from './game/Ring';
import { spanText } from './time';
import './game/game.css';
import { useState } from 'react';
import { ATTN_ORDER, ATTN_STATUS_WORD, ATTN_TITLE, DECIDE_HASH, attentionHeadline, leftLine, type Attention, type AttnGo, type AttnRow } from './attention';
import { useCtl } from './controls/context';
import { RunViewer } from './controls/Runs';
import type { RunItem } from './controls/types';
import { ChevronRightIcon, HubIcon } from './HubIcons';
import type { HubModeKey } from './modes';
import { relTime } from './time';
import './attention.css';

const GO_WORD: Record<AttnGo['to'], string> = { session: '대화 열기', terminal: '터미널 열기', report: '보고서 보기', card: '카드 보기', mode: '탭 보기' };

/** A row's count, only where it says something the line does not (반복 횟수, 같은 이유로 멈춘 건수). */
const countWord = (r: AttnRow): string | null => (r.kind === 'repeat' ? `${r.count}번` : r.kind === 'stuck' && r.count > 1 ? `${r.count}건` : null);

/**
 * 확인 필요: one list of what only the owner can move now (attention.ts says what is in it and what is left out). Every row
 * only opens the place it is about — the session, the report, the request card, the tab. Nothing is approved, rejected or
 * started from here.
 */
export function AttentionPage({ a, now, onOpenMode, resolvedToday }: { /** The one list (HubView builds it; the rail badge reads its length). */ a: Attention; now: number; onOpenMode: (m: HubModeKey) => void; /** 오늘 비운 확인 수 (HubGame.resolvedToday). 없으면 고리를 그리지 않음. */ resolvedToday?: number | null }) {
  const ctl = useCtl();
  const runs = ctl?.feed.runs ?? null;
  const [report, setReport] = useState<RunItem | null>(null);
  const unread = !a.ctlRead;
  const left = leftLine(a.left);
  // 가장 오래 기다린 일: the oldest `since` among the rows that carry one (a row with no time is left out, not guessed)
  const oldest = oldestWait(a.rows.filter((r) => r.since).map((r) => ({ createdAt: r.since!, title: r.who + ' · ' + r.text })), now);

  const go = (g: AttnGo) => {
    if (g.to === 'session') { if (ctl?.openSession) ctl.openSession(g.sessionId); else onOpenMode('msg'); return; }
    if (g.to === 'terminal') return onOpenMode('msg');
    if (g.to === 'report') { const r = runs?.find((x) => x.id === g.runId); if (r) setReport(r); return; }
    if (g.to === 'card') { try { window.history.replaceState(null, '', `${DECIDE_HASH}${encodeURIComponent(g.approvalId)}`); } catch { /* no history: the 개요 still opens */ } return onOpenMode('home'); }
    onOpenMode(g.mode as HubModeKey);
  };
  // a report row whose run is not in the feed (older than the list) opens the place it is about instead
  const canGo = (g: AttnGo) => g.to !== 'report' || !!runs?.some((x) => x.id === g.runId);

  const row = (r: AttnRow) => {
    const n = countWord(r);
    const since = r.since ? relTime(r.since, now) : null;
    const ok = canGo(r.go);
    return (
      <li key={r.key} data-attn={r.kind}>
        <button type="button" className="attn-row" onClick={() => go(r.go)} disabled={!ok} aria-label={`${r.who}, ${ATTN_STATUS_WORD[r.status]}: ${r.text}. ${ok ? GO_WORD[r.go.to] : '보고서 없음'}`}>
          <span className="attn-main">
            <span className="attn-who">{r.who}<span className={`attn-st ${r.status}`} data-testid="attn-status">{ATTN_STATUS_WORD[r.status]}</span></span>
            <span className="attn-text">{r.text}</span>
            {r.sub && <span className="attn-sub">{r.sub}</span>}
          </span>
          <span className="attn-side">
            {n && <span className="attn-n num" data-testid="attn-count">{n}</span>}
            {since && <span className="attn-at">{since}</span>}
            {ok && <span className="attn-go">{GO_WORD[r.go.to]}<ChevronRightIcon /></span>}
          </span>
        </button>
      </li>
    );
  };

  return (
    <div className="hub-page" data-testid="hub-mode-attn" data-mode="attn">
      <header className="ph">
        <span className="mode-ico"><HubIcon name="flag" size={18} /></span>
        <h1>확인 필요</h1>
      </header>
      <div className="attn" data-testid="attention-page">
        <p className="attn-head" data-testid="attn-head" role="status">{unread && !a.rows.length ? '승인함과 루프 기록을 읽는 중이에요' : attentionHeadline(a)}</p>
        {oldest && <p className="gm-oldest" data-testid="attn-oldest">가장 오래 기다린 일 <b className="num">{spanText(oldest.ms)}</b> · {oldest.title}</p>}
        {resolvedToday !== undefined && resolvedToday !== null && (() => {
          const remain = a.rows.length;
          const total = resolvedToday + remain;
          const pct = total > 0 ? (resolvedToday / total) * 100 : null;
          return <Ring value={pct} goal={100} label="오늘 비운 확인" sub={total > 0 ? `${resolvedToday} / ${total}건` : undefined} emptyText="오늘 비운 확인이 아직 없어요" size={56} pulseKey="attn.cleared" testId="gm-attn-cleared" />;
        })()}
        {unread && a.rows.length > 0 && <p className="attn-note">승인함과 루프 기록은 아직 확인 안 됨 — 터미널 대기만 보여요.</p>}
        {!unread && !a.rows.length && <p className="attn-note" data-testid="attn-empty">터미널 승인, 직접 정하실 일, 예상 못 한 정지, 멈춘 작업, 반복 알림이 모두 없어요.</p>}
        {ATTN_ORDER.map((k) => {
          const rows = a.byKind[k];
          if (!rows.length) return null;
          return (
            <section key={k} className="attn-sec" aria-labelledby={`attn-h-${k}`} data-testid={`attn-sec-${k}`}>
              <h2 id={`attn-h-${k}`}>{ATTN_TITLE[k]}<span className="attn-sec-n num">{rows.length}</span></h2>
              <ul className="attn-list">{rows.map(row)}</ul>
            </section>
          );
        })}
        {left && <p className="attn-quiet" data-testid="attn-paused">{left}</p>}
      </div>
      {report && <RunViewer run={report} what="report" onClose={() => setReport(null)} />}
    </div>
  );
}
