import { useState, type ReactNode } from 'react';
import { ExternalIcon } from '../HubIcons';
import { modeLabel } from '../modes';
import { relTime } from '../time';
import { CtlConfirm } from './Confirm';
import { useCtl } from './context';
import { isOldApproval, isStaleApproval, routeText, type ApprovalItem } from './types';
import { say, sayOrNull } from '../../../shared/human-text';
import { consequenceOf, type Consequence } from '../../../shared/consequence';
import { decideBucketOf } from '../../../shared/decide-rule';
import { hubModeOf } from '../../../shared/run-hub-mode';
import { BOT_LOOK } from '../hud';

const KIND_LABEL: Record<ApprovalItem['kind'], string> = { generic: '일반', 'pr-merge': 'PR 머지', deploy: '배포' };
const APPROVE_RUNS: Record<ApprovalItem['kind'], string> = { generic: '승인하면 요청한 작업이 바로 시작돼요.', 'pr-merge': '승인하면 머지가 바로 시작돼요.', deploy: '승인하면 배포가 바로 시작돼요.' };
export const modeName = (m: string): string => modeLabel(m);

/**
 * X 팁 2026-11-16 "Show the consequence, not the permission" (https://x.com/ixdesigner/status/2120941855546454495), here
 * too: what 승인 changes, its scope and undo — the same lines as the 개요 card (shared/consequence.ts, Glance.tsx thenOf).
 * Null = not one of the owner's six kinds (an agent's card), so the confirm keeps its own words.
 */
export function approveConsequenceOf(item: ApprovalItem): Consequence | null {
  const b = decideBucketOf(item, {});
  return b.share ? consequenceOf(item, b.share, { branch: b.branch, who: BOT_LOOK[hubModeOf(item.mode) ?? 'msg'].label }) : null;
}

/** Unit/engine names a person reads in words. */
const PLAIN_NAME: [RegExp, string][] = [[/\bstock-arb-engine(\.service)?\b/g, '주식 차익 엔진']];
const SHORT_MAX = 40;

/**
 * The slip's head in a person's words: the request before its reason (` — `), no (parentheses), no `.service`,
 * known unit names in Korean, and `승인` once at the end while it is waiting. The filed title stays under 자세히.
 */
export function shortTitle(item: Pick<ApprovalItem, 'title' | 'decision'> & Partial<Pick<ApprovalItem, 'humanTitle' | 'mode'>>): string {
  // the server's words (human.ts) when it has them; else the filed title, with anything agent-only taken out
  if (item.humanTitle && sayOrNull(item.humanTitle)) return item.humanTitle;
  let t = item.title.split(/\s+[—–]\s+|\s+-\s+|:\s+/)[0] ?? item.title;
  t = t.replace(/\s*\([^)]*\)/g, '');
  for (const [re, plain] of PLAIN_NAME) t = t.replace(re, plain);
  t = t.replace(/(\S+)\.service\b/g, '$1').replace(/\s+/g, ' ').trim() || item.title;
  t = say(t, item.mode ? modeName(item.mode) : null);
  if (t.length > SHORT_MAX) t = `${t.slice(0, SHORT_MAX - 1).trimEnd()}…`;
  return !item.decision && !/승인|정리 중$/.test(t) ? `${t} 승인` : t;
}


/** The 개요 shows at most this many requests; the rest wait in each tab's 승인함. */
export const INBOX_TOP = 3;

/** Same request filed twice reads the same once the filing prefix ("PR 머지 결정 · ", "요청 결정 · ") and numbers are gone. */
export function approvalKey(a: Pick<ApprovalItem, 'title' | 'decision'> & Partial<Pick<ApprovalItem, 'humanTitle' | 'mode' | 'kind'>>): string {
  const t = shortTitle(a).replace(/^[^·]{0,12}결정\s*·\s*/, '').replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().toLowerCase();
  return `${a.mode ?? ''}|${a.kind ?? ''}|${t}`;
}

/**
 * What the 개요 shows of a long pending list: only what the owner can decide here (not locked, not the autopilot's,
 * not already settled), nothing waiting longer than 48 hours, the newest of each near-identical request, the newest
 * first, at most `n`. Nothing is deleted — `hidden` counts what stays in the tabs' own lists.
 */
export function topApprovals(pending: ApprovalItem[], now: number, n = INBOX_TOP): { shown: ApprovalItem[]; hidden: number } {
  const seen = new Set<string>();
  const shown: ApprovalItem[] = [];
  const live = pending
    .filter((a) => !a.locked && !a.autopilot && !a.autoOk && !a.settled && !isStaleApproval(a, now))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  for (const a of live) {
    const k = approvalKey(a);
    if (seen.has(k)) continue;
    seen.add(k);
    if (shown.length < n) shown.push(a);
  }
  return { shown, hidden: pending.length - shown.length };
}

/** A PR request's facts a person reads: the diff stat and the link (base ← head is under 자세히(에이전트용)). */
function PrFacts({ pr }: { pr: NonNullable<ApprovalItem['pr']> }) {
  const stat = pr.files !== undefined || pr.additions !== undefined || pr.deletions !== undefined;
  if (!stat && !pr.url) return null;
  return (
    <div className="ctl-pr">
      {stat && (
        <span className="ctl-diff" aria-label="변경 규모">
          {pr.files !== undefined && <span>파일 {pr.files}</span>}
          {pr.additions !== undefined && <span className="add">+{pr.additions}</span>}
          {pr.deletions !== undefined && <span className="del">−{pr.deletions}</span>}
        </span>
      )}
      {pr.url && <a className="ctl-link" href={pr.url} target="_blank" rel="noopener noreferrer">PR 열기 <ExternalIcon /></a>}
    </div>
  );
}

/**
 * One request as a decision slip: who asks for what, the facts, then the decision bar. A trading request keeps its
 * slip but trades the bar for a hatched lock band — it is decided in its own chat, never here.
 */
export function ApprovalSlip({ item, lockedLabel, now, onDecide }: { item: ApprovalItem; lockedLabel: string; now: number; onDecide?: (item: ApprovalItem, d: 'approve' | 'reject', note: string) => void }) {
  const [note, setNote] = useState('');
  const decided = item.decision;
  const recordsOnly = (item.kind === 'pr-merge' || item.kind === 'deploy') && !item.hook;
  const short = shortTitle(item);
  const target = item.deploy && (item.deploy.target || item.deploy.version);
  const summary = sayOrNull(item.humanSummary) ?? (item.detail ? sayOrNull(item.detail.replace(/\s+/g, ' ').slice(0, 160)) : null);
  return (
    <article className={`ctl-slip${item.locked ? ' locked' : ''}${decided ? ` decided ${decided.status}` : ''}`} data-mode={item.mode} data-testid={`approval-${item.id}`} aria-label={short}>
      <div className="ctl-slip-head">
        <span className="ctl-kind">{KIND_LABEL[item.kind]}</span>
        <h4>{short}</h4>
        <span className="ctl-meta">{modeName(item.mode)} · {relTime(item.createdAt, now)}</span>
      </div>
      {summary && <p className="ctl-sum">{summary}</p>}
      <details className="ctl-more agent-detail" data-testid="approval-more">
        <summary>자세히(에이전트용)</summary>
        <p className="ctl-full-title">{item.title}</p>
        <p className="ctl-from">요청한 곳: {item.from}</p>
        {item.detail && <p className="ctl-detail">{item.detail}</p>}
        {item.route && <span className="ctl-route-chip" data-testid="approval-route" title={item.route.why}>라우터: {routeText(item.route)}</span>}
        {item.pr && (item.pr.base || item.pr.head) && <span className="ctl-branch"><code>{item.pr.base ?? '?'}</code> ← <code>{item.pr.head ?? '?'}</code></span>}
        {target && <div className="ctl-pr"><span>대상 <b>{item.deploy!.target ?? '?'}</b></span>{item.deploy!.version && <span>버전 <b>{item.deploy!.version}</b></span>}</div>}
      </details>
      {item.pr && <PrFacts pr={item.pr} />}
      {item.links.length > 0 && <div className="ctl-links">{item.links.map((l) => <a key={l.href} className="ctl-link" href={l.href} target="_blank" rel="noopener noreferrer">{l.label} <ExternalIcon /></a>)}</div>}
      {decided ? (
        <div className="ctl-verdict">
          <b>{decided.status === 'approved' ? '승인됨' : '거절됨'}</b>
          <span>{decided.by} · {relTime(decided.at, now)}{decided.hook === 'launched' ? ' · 실행 시작됨' : decided.hook === 'failed' ? ' · 실행 실패' : ''}</span>
          {decided.note && <q>{decided.note}</q>}
        </div>
      ) : item.locked ? (
        <div className="ctl-lockband" role="note" data-testid="approval-locked">
          <b>{item.lockedLabel ?? lockedLabel}</b>
          <span title={item.locked}>허브에서는 볼 수만 있어요</span>
        </div>
      ) : onDecide ? (
        <div className="ctl-decide">
          <input className="ctl-input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="메모 (선택)" aria-label={`${short} 메모`} maxLength={1000} />
          {recordsOnly && <span className="ctl-hint">승인해도 바로 실행되지 않고 기록만 남아요</span>}
          <span className="ctl-decide-btns">
            <button type="button" className="ctl-btn ghost danger-text" onClick={() => onDecide(item, 'reject', note)}>거절</button>
            <button type="button" className="ctl-btn solid" onClick={() => onDecide(item, 'approve', note)}>승인</button>
          </span>
        </div>
      ) : null}
    </article>
  );
}

/** 승인함: pending requests (all, or one mode's), and the last few decisions folded under them. A request waiting more
 *  than 24 hours folds under 오래됨 (still decidable there) and is not counted as 결정할 것 — each request is in one list.
 *  On a mode page it is always a folded one-line strip (`승인 N건 ›`) — the slips open on a press, so a request never
 *  pushes the mode home down. The 개요 inbox (no mode) keeps hub-decidable slips open; with nothing to decide it folds too. */
/** A mode's own decisions shown in the same one line (NEXUS 정하실 일 · 할 일, 2026-11-11 오너 "세 군데 반복 → 한 줄"):
 *  `count` adds to the strip's number, `note` goes beside it, `body` opens first under the strip. */
/** 승인함 전체 shows this many 최근 결정 under its 대기 list — the 개요 fold's headline reads the same number. */
export const INBOX_DECIDED_SHOWN = 6;

/** The 개요 '승인함 전체' fold's one line: 대기 N건 are the pending cards, 최근 결정 M건 the decided ones under them (both listed inside). */
export function inboxFoldNote(pending: number, decided: number): string {
  const shown = Math.min(decided, INBOX_DECIDED_SHOWN);
  return `${pending ? `대기 ${pending}건` : '대기 없음'}${shown ? ` · 최근 결정 ${shown}건` : ''}`;
}

export interface ApprovalExtra { count: number; note: string; body: ReactNode }

function Strip({ n, note, open, bare, children }: { n: number; note: string; open: number; bare?: boolean; children: ReactNode }) {
  // bare: NEXUS 홈 안에 들어갈 때 — 허브 공용 .sec 는 대시보드 CSS 와 부딪혀 뺀다
  return (
    <details className={`${bare ? '' : 'sec '}ctl-inbox ctl-inbox-strip`} aria-label="승인함" data-testid="approval-inbox" data-open-count={open}>
      <summary className="ctl-strip" data-testid="approval-strip">
        <b>{n ? `승인 ${n}건` : '승인함'}</b>
        {note && <span className="n">{note}</span>}
        <span className="chev" aria-hidden="true">›</span>
      </summary>
      {children}
    </details>
  );
}

export function ApprovalInbox({ mode, now, extra, top }: { mode?: string; now: number; extra?: ApprovalExtra; top?: number }) {
  const ctl = useCtl();
  const [ask, setAsk] = useState<{ item: ApprovalItem; d: 'approve' | 'reject'; note: string } | null>(null);
  const st = ctl?.feed.state;
  // 제어가 없는 허브(읽기 전용)에서도 모드 자기 결정은 같은 한 줄로 보인다.
  if (!ctl || !st) return mode && extra ? <Strip n={extra.count} note={extra.note} open={0} bare><div className="b">{extra.body}</div></Strip> : null;
  const pending = st.approvals.pending.filter((a) => !mode || a.mode === mode);
  const decided = st.approvals.decided.filter((a) => !mode || a.mode === mode).slice(0, INBOX_DECIDED_SHOWN);
  if (mode && pending.length === 0 && decided.length === 0 && !extra) return null;
  const old = pending.filter((a) => isOldApproval(a, now));
  const fresh = pending.filter((a) => !isOldApproval(a, now));
  const openable = fresh.filter((a) => !a.locked);
  const locked = fresh.filter((a) => !!a.locked);
  const open = openable.length;
  const idle = open === 0;
  const headNote = open ? `결정할 것 ${open}건${old.length ? ` · 오래됨 ${old.length}건` : ''}` : pending.length ? `허브에서 새로 결정할 것 없음${old.length ? ` · 오래됨 ${old.length}건` : ''}` : '대기 중인 요청 없음';
  const chipNote = `승인함 ${open}${locked.length ? ` · 다른 곳 ${locked.length}건` : ''}${old.length ? ` · 오래됨 ${old.length}건` : ''}${decided.length ? ` · 최근 결정 ${decided.length}건` : ''}`;
  const stripNote = [extra?.note ?? '', locked.length ? `다른 곳 ${locked.length}건` : '', old.length ? `오래됨 ${old.length}건` : '', decided.length ? `최근 결정 ${decided.length}건` : ''].filter(Boolean).join(' · ');

  const then = ask?.d === 'approve' ? approveConsequenceOf(ask.item) : null;
  const confirm = ask && (
    <CtlConfirm
      title={ask.d === 'approve' ? then?.then ?? '이 요청을 승인할까요?' : '이 요청을 거절할까요?'}
      confirmLabel={ask.d === 'approve' ? '승인' : '거절'}
      tone={ask.d === 'approve' ? 'primary' : 'danger'}
      onClose={() => setAsk(null)}
      onConfirm={async () => { await ctl.feed.api.decide(ask.item.id, ask.d, ask.note); ctl.feed.refresh(); }}
    >
      {then && <p className="ctl-muted" data-testid="confirm-scope">{then.scope} · {then.undo}</p>}
      {/* the result line already names the card in its own words: say it once, as the 개요 card does */}
      {then?.then && then.subjectFrom === 'card' ? null : <p><b>{shortTitle(ask.item)}</b></p>}
      <p className="ctl-muted">{modeName(ask.item.mode)} · {KIND_LABEL[ask.item.kind]}</p>
      {ask.note && <p>메모: {ask.note}</p>}
      <p className="ctl-muted">{ask.d === 'approve' && ask.item.hook ? APPROVE_RUNS[ask.item.kind] : '결정은 기록으로 남고, 요청은 최근 결정으로 옮겨져요.'}</p>
    </CtlConfirm>
  );

  if (top && !mode) {
    const { shown, hidden } = topApprovals(pending, now, top);
    if (!shown.length) return null;
    return (
      <section className="sec open-static ctl-inbox ctl-inbox-top" id="ov-fold-inbox" aria-label="승인 대기" data-testid="approval-inbox" data-top="">
        <div className="sh">
          <span className="sec-title">승인 대기</span>
          {hidden > 0 && <span className="n">외 {hidden}건</span>}
          <span className="cnt">{shown.length}</span>
        </div>
        <div className="b" id="hub-inbox">
          <ul className="ctl-top-rows">
            {shown.map((a) => (
              <li key={a.id} data-testid={`approval-${a.id}`}>
                <span className="who">{modeName(a.mode)}</span>
                <span className="what">{shortTitle(a)}</span>
                <time className="num" dateTime={a.createdAt}>{relTime(a.createdAt, now)}</time>
                <span className="ctl-decide-btns">
                  <button type="button" className="ctl-btn ghost danger-text" onClick={() => setAsk({ item: a, d: 'reject', note: '' })}>거절</button>
                  <button type="button" className="ctl-btn solid" onClick={() => setAsk({ item: a, d: 'approve', note: '' })}>승인</button>
                </span>
              </li>
            ))}
          </ul>
        </div>
        {confirm}
      </section>
    );
  }
  const body = (
    <div className="b">
      {extra?.body}
      {openable.length > 0 && (
        <div className="ctl-slips">{openable.map((a) => <ApprovalSlip key={a.id} item={a} lockedLabel={st.lockedLabel} now={now} onDecide={(item, d, note) => setAsk({ item, d, note })} />)}</div>
      )}
      {locked.length > 0 && (
        idle ? (
          <div className="ctl-slips" data-testid="approval-locked-list">{locked.map((a) => <ApprovalSlip key={a.id} item={a} lockedLabel={st.lockedLabel} now={now} />)}</div>
        ) : (
          <details className="ctl-history" data-testid="approval-locked-fold">
            <summary>다른 곳에서만 결정 {locked.length}건</summary>
            <div className="ctl-slips">{locked.map((a) => <ApprovalSlip key={a.id} item={a} lockedLabel={st.lockedLabel} now={now} />)}</div>
          </details>
        )
      )}
      {/* 오래된 것만 남았으면 접힘 속 접힘 대신 바로 보인다 — 펼쳤는데 빈 칸처럼 보이던 것 (오너 11-15) */}
      {old.length > 0 && fresh.length === 0 && (
        <div data-testid="approval-old-list">
          <p className="ctl-muted ctl-old-cap">24시간 넘게 기다린 요청 {old.length}건</p>
          <div className="ctl-slips">{old.map((a) => <ApprovalSlip key={a.id} item={a} lockedLabel={st.lockedLabel} now={now} onDecide={(item, d, note) => setAsk({ item, d, note })} />)}</div>
        </div>
      )}
      {old.length > 0 && fresh.length > 0 && (
        <details className="ctl-history" data-testid="approval-old-fold">
          <summary>오래됨 {old.length}건 · 24시간 넘게 대기</summary>
          <div className="ctl-slips">{old.map((a) => <ApprovalSlip key={a.id} item={a} lockedLabel={st.lockedLabel} now={now} onDecide={(item, d, note) => setAsk({ item, d, note })} />)}</div>
        </details>
      )}
      {pending.length === 0 && !extra && <p className="ctl-empty">지금 결정할 요청이 없어요. 봇이 승인을 요청하면 여기에 올라와요.</p>}
      {decided.length > 0 && (
        <details className="ctl-history">
          <summary>최근 결정 {decided.length}건</summary>
          <div className="ctl-slips">{decided.map((a) => <ApprovalSlip key={a.id} item={a} lockedLabel={st.lockedLabel} now={now} />)}</div>
        </details>
      )}
    </div>
  );

  if (mode) {
    return (
      <Strip n={open + (extra?.count ?? 0)} note={stripNote} open={open} bare={!!extra}>
        {body}
        {confirm}
      </Strip>
    );
  }

  if (idle) {
    return (
      <details className="sec ctl-inbox ctl-inbox-idle" aria-label="승인함" data-testid="approval-inbox" data-idle="">
        <summary className="sh ctl-inbox-chip">
          <span className="sec-title">승인함</span>
          <span className="n">{chipNote} ▸</span>
          <span className="cnt">{pending.length}</span>
        </summary>
        {body}
        {confirm}
      </details>
    );
  }

  return (
    <section className="sec open-static ctl-inbox" aria-label="승인함" data-testid="approval-inbox">
      <div className="sh">
        <span className="sec-title">승인함</span>
        <span className="n">{headNote}</span>
        <span className="cnt">{pending.length}</span>
      </div>
      {body}
      {confirm}
    </section>
  );
}
