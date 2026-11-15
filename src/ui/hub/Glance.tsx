import { useMemo, useState, type FormEvent } from 'react';
import { isTechnical, plain } from './plain';
import { relTime } from './time';
import { approveWhat, type DecideHeld } from './briefing';
import { CtlConfirm } from './controls/Confirm';
import type { ControlsFeed } from './controls/useControls';
import type { ControlsState, RunItem } from './controls/types';
import { firstShareOf, flowOf, GLANCE_DECIDE_MAX, GLANCE_PAST_SHOWN, glanceHeadline, loopHealthOf, ownerDecisionsOf, resultsOf, tgSyncOf, type AutoRow, type FlowRow, type OwnerDecide, type PastDecide, type ResultGroup } from './glance';
import './glance.css';

/** Rows shown in 진행 중 before the fold. */
const MOVING_SHOWN = 3;

const errText = (err: unknown, what: string): string => {
  const m = err instanceof Error ? err.message : '';
  return m && !isTechnical(m) ? `${what} · ${plain(m)}` : what;
};

type Ask =
  | { kind: 'approve'; d: OwnerDecide }
  | { kind: 'rerun'; r: FlowRow }
  | { kind: 'stop'; r: FlowRow };

/**
 * 한눈에 (owner 2026-11-15 04:33 "좀 모아서 줘봐 msg 메인에 줘봐 그리고 바로바로 눌러서 시킬 수 있게"): one sentence, the
 * owner's decisions right under it, then what finished, what is moving or stuck, and the merge loop — every button on the
 * row it acts on. Without controls (a tailnet guest, an older server) it reads the same and shows no buttons.
 */
export function Glance({ st, feed, runs, now, held, onHold, onUnhold, onReport, onNext, onOpenInbox }: {
  st: ControlsState | null; feed: ControlsFeed | null; runs: RunItem[] | null; now: number;
  held: DecideHeld; onHold: (id: string) => void; onUnhold: () => void;
  onReport: (runId: string) => void; onNext: ((runId: string) => void) | null; onOpenInbox: () => void;
}) {
  const api = feed?.api ?? null;
  const decide = useMemo(() => ownerDecisionsOf(st, held), [st, held]);
  const tg = useMemo(() => tgSyncOf(st, decide?.items ?? []), [st, decide]);
  const results = useMemo(() => resultsOf(runs, now), [runs, now]);
  const flow = useMemo(() => flowOf(runs, now), [runs, now]);
  const loop = loopHealthOf(st?.glance?.loop);
  const resultN = results.reduce((n, g) => n + g.rows.length, 0);
  const say = glanceHeadline({ decide: decide ? decide.items.length : null, first: decide ? firstShareOf(decide.items) : null, stalled: flow.stalled.length, results: resultN, moving: flow.moving.length });
  // ALL-TABS 개요 P0-3: one requester for every row (usually MSG 터미널) is said once above the list, not on each row
  const oneWho = decide && decide.items.length > 1 && decide.items.every((d) => d.who === decide.items[0]!.who) ? decide.items[0]!.who : null;
  const [ask, setAsk] = useState<Ask | null>(null);
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  const done = (text: string) => { setNote({ tone: 'ok', text }); feed?.refresh(); };

  const hold = (id: string) => {
    onHold(id);
    // the server only records who put it aside and when; the list is the owner's own
    api?.holdApproval?.(id).catch(() => undefined);
  };
  const unhold = () => {
    onUnhold();
    for (const id of Object.keys(st?.approvals.held ?? {})) api?.holdApproval?.(id, true).catch(() => undefined);
    feed?.refresh();
  };
  const approve = async (d: OwnerDecide) => {
    if (!api) return;
    if (d.branch && api.mergeApprove) { const r = await api.mergeApprove(d.item.id); done(plain(r.say)); return; }
    await api.decide(d.item.id, 'approve', '');
    done('승인을 기록했어요. 기다리던 작업이 이어서 해요');
  };
  const rerun = async (r: FlowRow) => {
    if (!api?.cardAct) return;
    const res = await api.cardAct({ action: 'retry', card: { key: `glance:${r.runId}`, who: r.who, text: r.text, runId: r.runId } });
    done(plain(res.say));
  };
  const stop = async (r: FlowRow) => {
    if (!api) return;
    let n = 0, last: unknown = null;
    for (const pid of r.pids) { try { await api.stop(r.runId, pid); n++; } catch (err) { last = err; } }
    if (!n) throw last instanceof Error ? last : new Error('멈추지 못했어요');
    done(`${r.who} ${r.text}: 정지 신호를 보냈어요`);
  };

  // 전역 P0 (2026-11-15, ALL-TABS 개요 P0-2): only the first decision is a pinned card with the one primary button;
  // the others open with a ghost 보기 and their approve lives in that detail. 보류·다시 보기 are text links.
  // Anything but a login goes through the confirm; 실거래 also needs the checkbox ticked there.
  const askOrApprove = (d: OwnerDecide) => (d.weighty || d.branch ? setAsk({ kind: 'approve', d }) : void approve(d).catch((e) => setNote({ tone: 'bad', text: errText(e, '승인하지 못했어요') })));
  const approveBtn = (d: OwnerDecide) => api && <button type="button" className="cb-btn solid" data-glance-act={d.branch ? 'merge' : 'approve'} onClick={() => askOrApprove(d)}>{d.branch ? '머지 승인' : '승인'}</button>;
  const decideRow = (d: OwnerDecide, i: number) => {
    const id = `d:${d.item.id}`;
    const pinned = i === 0;
    return (
      <li key={d.item.id} className={`gl-own${pinned ? ' pinned' : ''}`} data-decide={d.item.id}>
        <span className="gl-share" data-share={d.share}>{d.share}</span>
        <p className="gl-own-t">{!oneWho && <b>{d.who}</b>}{!oneWho && ' '}{d.text}<span className="gl-at"> · {relTime(d.item.createdAt, now)}</span><span className="gl-why" data-testid="gl-why">{d.why}</span></p>
        <span className="gl-acts">
          {pinned ? approveBtn(d) : <button type="button" className="cb-btn" data-glance-act="review" aria-expanded={open === id} onClick={() => setOpen(open === id ? null : id)}>보기</button>}
          {api && <button type="button" className="gl-link quiet" data-glance-act="hold" onClick={() => hold(d.item.id)}>보류</button>}
          {pinned && <button type="button" className="gl-link quiet" data-glance-act="review" aria-expanded={open === id} onClick={() => setOpen(open === id ? null : id)}>다시 보기</button>}
        </span>
        {open === id && (
          <div className="gl-detail">
            <p>{d.branch ? '승인하면 묶어 둔 변경을 풀어요. 다음 자동 점검 때 검사를 다시 통과하면 main 에 합쳐요.' : approveWhat(d)}</p>
            {d.detail && <p className="gl-quiet">{d.detail}</p>}
            {d.branch && <p className="gl-raw">브랜치 {d.branch}</p>}
            {!pinned && api && <span className="gl-acts start">{approveBtn(d)}</span>}
          </div>
        )}
      </li>
    );
  };

  const groupRow = (g: ResultGroup) => {
    const id = `g:${g.who}`;
    const top = g.rows[0]!;
    return (
      <li key={g.who} className="gl-group">
        <p className="gl-line"><b>{g.who}</b><span className="gl-n">{g.rows.length}건</span><span className="gl-t">{top.text}</span></p>
        <button type="button" className="gl-more" aria-expanded={open === id} onClick={() => setOpen(open === id ? null : id)}>{open === id ? '접기' : '펼치기'}</button>
        {open === id && (
          <ul className="gl-rows">
            {g.rows.map((r) => (
              <li key={r.key}>
                <button type="button" className="gl-what" onClick={() => onReport(r.runId)} aria-label={`${r.text} 보고서 보기`}>{r.text}{r.partial && <span className="gl-quiet"> 일부만 끝남</span>}</button>
                <span className="gl-at">{relTime(r.at, now)}</span>
                {r.sub && <p className="gl-quiet gl-sub">{r.sub}</p>}
                {onNext && r.canNext && <button type="button" className="cb-btn" data-glance-act="next" onClick={() => onNext(r.runId)}>다음 단계 시키기</button>}
              </li>
            ))}
          </ul>
        )}
      </li>
    );
  };

  const flowRow = (r: FlowRow) => (
    <li key={r.key} className={`gl-flow${r.stalled ? ' stalled' : ''}`}>
      <p className="gl-line"><b>{r.who}</b><span className="gl-t">{r.text}</span></p>
      <span className="gl-at">{r.movedAt ? `${relTime(r.movedAt, now)} 마지막 변화` : '변화 기록 없음'}</span>
      {api && r.act === 'rerun' && api.cardAct && <button type="button" className="cb-btn solid" data-glance-act="rerun" onClick={() => setAsk({ kind: 'rerun', r })}>다시 시키기</button>}
      {api && r.act === 'stop' && r.pids.length > 0 && <button type="button" className="cb-btn" data-glance-act="stop" onClick={() => setAsk({ kind: 'stop', r })}>멈추기</button>}
      {r.stalled && !(api && ((r.act === 'rerun' && api.cardAct) || (r.act === 'stop' && r.pids.length > 0))) && <span className="gl-hint">{r.act === null ? '해당 채팅에서 다뤄요' : '허브가 멈출 수 있는 프로세스가 없어요'}</span>}
    </li>
  );

  const autoRow = (d: AutoRow) => (
    <li key={d.item.id} title={`${d.text} — ${d.line}`}><span className="gl-past-t">{d.text}</span><span className="gl-quiet"> · {d.line}</span></li>
  );
  const pastRow = (d: PastDecide) => (
    <li key={d.item.id} title={`${d.text} — ${d.reason}`}><span className="gl-past-t">{d.text}</span><span className="gl-at"> · {relTime(d.item.createdAt, now)}</span><span className="gl-quiet"> · {d.reason}</span></li>
  );

  return (
    <section className="gl" data-testid="ov-glance" aria-labelledby="gl-say">
      <h1 id="gl-say" className="gl-say" data-testid="gl-say">{say}</h1>

      <div className="gl-decide" data-testid="gl-decide" aria-label="오너 결정 필요">
        {!decide ? <p className="gl-quiet">승인 요청을 읽지 못했어요.</p> : (
          <>
            {oneWho && <p className="gl-who" data-testid="gl-who">모두 {oneWho} 요청</p>}
            {decide.items.length > 0 && <ul className="gl-owns">{decide.items.slice(0, GLANCE_DECIDE_MAX).map((d, i) => decideRow(d, i))}</ul>}
            {decide.items.length > GLANCE_DECIDE_MAX && (
              <details className="gl-fold"><summary>나머지 {decide.items.length - GLANCE_DECIDE_MAX}건</summary><ul className="gl-owns">{decide.items.slice(GLANCE_DECIDE_MAX).map((d, i) => decideRow(d, GLANCE_DECIDE_MAX + i))}</ul></details>
            )}
            <div className="gl-tally" data-testid="gl-tally">
              {decide.auto.length === 0 ? <span>자동 처리 <b>0</b>건</span> : (
                // 자동 처리: the number and the list are the same rows (glance.ts ownerDecisionsOf → auto)
                <details className="gl-fold gl-auto" data-testid="gl-auto"><summary>자동 처리 <b>{decide.auto.length}</b>건</summary>
                  <ul className="gl-past-list">{decide.auto.map(autoRow)}</ul>
                </details>
              )}
              {decide.locked.length > 0 && <span>해당 채팅에서 정함 <b>{decide.locked.length}</b>건</span>}
              {decide.held.length > 0 && <span>보류 <b>{decide.held.length}</b>건 <button type="button" className="gl-link" onClick={unhold}>다시 꺼내기</button></span>}
              {st && <button type="button" className="gl-link" onClick={onOpenInbox}>승인함 전체</button>}
            </div>
            {tg && (
              // 텔레와 같음: the Telegram '정하실 일' topic mirrors this list (server push/TelegramDecideSync.ts)
              <div className="gl-tg" data-testid="gl-tg">
                <span>{tg.state === 'failed' ? '텔레와 비교 못 함' : '텔레와 같음'} <b>{tg.same}/{tg.total}</b></span>
                {(tg.reasons.length > 0 || tg.oldUnknown > 0) && (
                  <details className="gl-fold"><summary>자세히</summary>
                    <ul className="gl-tg-why">
                      {tg.reasons.map((r) => <li key={r.why}>{r.n}건 · {r.why}</li>)}
                      {tg.oldUnknown > 0 && <li>{tg.oldUnknown}건 · 이 기능 전에 보낸 텔레 카드라 메시지 번호를 몰라, 이미 끝난 일인데도 텔레에는 결과가 안 붙어 있어요</li>}
                    </ul>
                  </details>
                )}
              </div>
            )}
            {decide.past.length > 0 && (
              // 지난 일: folded by default — three one-line rows, the rest behind 나머지 N건 (owner 2026-11-15)
              <div className="gl-past" data-testid="gl-past">
                <p className="gl-past-h">지난 일 <b>{decide.past.length}</b>건 · 이미 다뤘거나 자동으로 처리해 여기서 뺐어요</p>
                <ul className="gl-past-list">{decide.past.slice(0, GLANCE_PAST_SHOWN).map(pastRow)}</ul>
                {decide.past.length > GLANCE_PAST_SHOWN && (
                  <details className="gl-fold"><summary>나머지 {decide.past.length - GLANCE_PAST_SHOWN}건</summary><ul className="gl-past-list">{decide.past.slice(GLANCE_PAST_SHOWN).map(pastRow)}</ul></details>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {api?.ask && st && <AskBox ask={api.ask} onDone={(t) => done(t)} />}
      {note && <p className={`gl-note ${note.tone}`} role={note.tone === 'bad' ? 'alert' : 'status'}>{note.text}</p>}

      <div className="gl-grid">
        <section className="gl-part" aria-labelledby="gl-h-done" data-testid="gl-results">
          <h2 id="gl-h-done">최근 24시간 결과 <span className="gl-fig">{runs ? `${resultN}건` : '—'}</span></h2>
          {!runs ? <p className="gl-quiet">작업 기록을 읽지 못했어요.</p>
            : results.length === 0 ? <p className="gl-quiet">하루 사이 끝난 작업이 아직 없어요.</p>
            : <ul className="gl-list">{results.map(groupRow)}</ul>}
        </section>
        <section className="gl-part" aria-labelledby="gl-h-flow" data-testid="gl-flow">
          <h2 id="gl-h-flow">진행 중 <span className="gl-fig">{runs ? `${flow.moving.length}건` : '—'}</span> · 멈춤 <span className={`gl-fig${flow.stalled.length ? ' warn' : ''}`}>{runs ? `${flow.stalled.length}건` : '—'}</span></h2>
          {!runs && <p className="gl-quiet">작업 기록을 읽지 못했어요.</p>}
          {flow.stalled.length > 0 && <ul className="gl-list" aria-label="멈춤">{flow.stalled.map(flowRow)}</ul>}
          {flow.moving.length > 0 && <ul className="gl-list" aria-label="진행 중">{flow.moving.slice(0, MOVING_SHOWN).map(flowRow)}</ul>}
          {flow.moving.length > MOVING_SHOWN && <details className="gl-fold"><summary>진행 중 {flow.moving.length - MOVING_SHOWN}건 더</summary><ul className="gl-list">{flow.moving.slice(MOVING_SHOWN).map(flowRow)}</ul></details>}
          {runs && flow.moving.length + flow.stalled.length === 0 && <p className="gl-quiet">지금 하는 작업도, 30분 넘게 멈춘 작업도 없어요.</p>}
        </section>
        <section className="gl-part" aria-labelledby="gl-h-loop" data-testid="gl-loop">
          <h2 id="gl-h-loop">루프 건강 <span className="gl-quiet">24시간</span></h2>
          {!loop ? <p className="gl-quiet">자동 머지 기록을 읽지 못했어요.</p> : (
            <>
              <dl className="gl-nums">
                <div><dt>자동 머지</dt><dd><b>{loop.merged}</b>건</dd></div>
                <div className={loop.blocked ? 'warn' : ''}><dt>막힌 브랜치</dt><dd><b>{loop.blocked}</b>개</dd></div>
                <div><dt>머지 보류</dt><dd><b>{loop.held}</b>개</dd></div>
              </dl>
              {loop.released > 0 && <p className="gl-quiet">승인해서 다음 점검 때 합칠 것 {loop.released}개</p>}
              {st?.glance?.loop && loop.merged + loop.blocked + loop.held + loop.released > 0 && (
                <details className="gl-fold"><summary>브랜치 보기</summary>
                  <ul className="gl-raw-list">
                    {st.glance.loop.blocked.map((b) => <li key={`b${b.branch}`}>막힘 · {b.branch}<span className="gl-quiet"> {plain(b.why)}</span></li>)}
                    {st.glance.loop.held.map((b) => <li key={`h${b.branch}`}>보류 · {b.branch}<span className="gl-quiet"> {plain(b.why)}</span></li>)}
                    {st.glance.loop.released.map((b) => <li key={`r${b}`}>승인됨 · {b}</li>)}
                    {st.glance.loop.merged.map((b) => <li key={`m${b}`}>머지 · {b}</li>)}
                  </ul>
                </details>
              )}
            </>
          )}
        </section>
      </div>

      {ask?.kind === 'approve' && (
        <CtlConfirm title={ask.d.branch ? '이 변경을 머지해도 될까요?' : ask.d.share === '실거래' ? '실제 돈이 움직이는 승인이에요' : '이 요청을 승인할까요?'} confirmLabel={ask.d.branch ? '머지 승인' : '승인'} tone={ask.d.share === '실거래' ? 'danger' : 'primary'} disabled={ask.d.share === '실거래' && !sure} onClose={() => { setAsk(null); setSure(false); }} onConfirm={() => approve(ask.d)}>
          <p><b>{ask.d.text}</b></p>
          <p className="ctl-muted">{ask.d.who} 요청 · {ask.d.share}</p>
          <p className="ctl-muted">{ask.d.branch ? '바로 합치지 않아요. 묶어 둔 것을 풀고, 다음 자동 점검 때 검사를 통과하면 합쳐요.' : approveWhat(ask.d)}</p>
          {ask.d.share === '실거래' && <label className="gl-sure"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} /> 실제 돈이 움직이는 일임을 확인했어요</label>}
        </CtlConfirm>
      )}
      {ask?.kind === 'rerun' && (
        <CtlConfirm title="이 작업을 다시 시킬까요?" confirmLabel="다시 시키기" onClose={() => setAsk(null)} onConfirm={() => rerun(ask.r)}>
          <p><b>{ask.r.who} {ask.r.text}</b></p>
          <p className="ctl-muted">보고 없이 멈춘 작업을 같은 지시로 다시 띄워요.</p>
        </CtlConfirm>
      )}
      {ask?.kind === 'stop' && (
        <CtlConfirm title="이 작업을 멈출까요?" confirmLabel="멈추기" tone="danger" onClose={() => setAsk(null)} onConfirm={() => stop(ask.r)}>
          <p><b>{ask.r.who} {ask.r.text}</b></p>
          <p className="ctl-muted">30분 넘게 아무 변화가 없어요. 정지 신호를 보내요(강제 종료 아님).</p>
        </CtlConfirm>
      )}
    </section>
  );
}

/** 바로 시키기: one line → the server guesses the tab, writes the BRIEF and starts the job (or files it when it is risky). */
function AskBox({ ask, onDone }: { ask: (text: string) => Promise<{ say: string; run?: RunItem; queued?: string }>; onDone: (text: string) => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true); setErr(null);
    try {
      const r = await ask(t);
      setText('');
      onDone(r.queued ? `위험한 말이 있어 정하실 일로 올렸어요 · ${plain(r.say)}` : plain(r.say));
    } catch (er) { setErr(errText(er, '시키지 못했어요')); }
    finally { setBusy(false); }
  };
  return (
    <form className="gl-ask" onSubmit={(e) => void submit(e)} data-testid="gl-ask">
      <label htmlFor="gl-ask-in">바로 시키기</label>
      <input id="gl-ask-in" type="text" value={text} maxLength={500} placeholder="한 줄로 적으면 맞는 탭에 작업으로 넘겨요" onChange={(e) => setText(e.target.value)} disabled={busy} />
      <button type="submit" className="cb-btn solid" disabled={busy || !text.trim()}>{busy ? '보내는 중…' : '시키기'}</button>
      {err && <p className="gl-note bad" role="alert">{err}</p>}
    </form>
  );
}
