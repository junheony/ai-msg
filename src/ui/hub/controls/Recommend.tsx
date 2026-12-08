import { useEffect, useMemo, useState } from 'react';
import type { HubMode } from '../../../shared/hub-types';
import { ChevronRightIcon } from '../HubIcons';
import { HUB_MODES, serverModeId } from '../modes';
import { untilTime } from '../time';
import { useCtl } from './context';
import { pickEngine, recommend, soonestBack, type Lane, type Rec } from './recommend';
import { RunViewer } from './Runs';
import type { ControlsState, RunItem } from './types';

const HELD_KEY = 'deck.hub.recHeld';
type Held = Record<string, string>;
function readHeld(): Held {
  try { const v = JSON.parse(localStorage.getItem(HELD_KEY) ?? '{}') as unknown; return v && typeof v === 'object' ? (v as Held) : {}; } catch { return {}; }
}
function writeHeld(h: Held) { try { localStorage.setItem(HELD_KEY, JSON.stringify(h)); } catch { /* private mode: 보류 lasts the page */ } }

const LANE: Record<Lane, { title: string; note: string }> = {
  go: { title: '바로 진행', note: '읽기, 초안, 내부 작업이라 누르면 바로 시작' },
  ask: { title: '승인 필요', note: '머지, 배포, 재시작, 외부 발송, 설정 변경은 확인한 뒤에만 실행' },
};

type Outcome = { ok: true; text: string } | { ok: false; text: string };

/** Why 진행 cannot start this card right now (every engine at its limit), or null. */
function blockedWhy(rec: Rec, st: ControlsState, now: number): string | null {
  if (rec.action.kind !== 'launch' && rec.action.kind !== 'rerun') return null;
  if (pickEngine(st, rec.action.kind === 'rerun' ? rec.action.avoid : null)) return null;
  const back = untilTime(soonestBack(st), now);
  return `지금은 모든 계정이 한도${back ? ` · ${back} 후 가능` : ''}`;
}

/**
 * One item of the queue. Open, it reads as a decision: its number, who, what, 근거, what 진행 does, then 보류 / 진행.
 * Closed, it is one line — number, who, what, its first piece of evidence — that opens in place.
 */
function RecCard({ rec, n, open, st, now, busy, outcome, onToggle, onGo, onHold }: { rec: Rec; n: number; open: boolean; st: ControlsState; now: number; busy: boolean; outcome: Outcome | undefined; onToggle: () => void; onGo: () => void; onHold: () => void }) {
  const ctl = useCtl();
  const blocked = blockedWhy(rec, st, now);
  const goLabel = rec.action.kind === 'approval' ? '승인함에서 결정' : rec.action.kind === 'report' ? '보고서 열기' : '진행';
  const expanded = open || !!outcome;
  return (
    <article className={`rec-card ${rec.tone}${expanded ? ' open' : ''}`} data-rec={rec.id} data-lane={rec.lane} aria-label={`${rec.who} · ${rec.title}`}>
      <button type="button" className="rec-top" aria-expanded={expanded} onClick={onToggle}>
        <span className="rec-n" aria-hidden="true">{n}</span>
        <span className="rec-head">
          <span className="rec-who-l"><i className={`hub-dot ${rec.tone === 'info' ? 'ok' : rec.tone}`} /><b className="hub-who">{rec.who}</b></span>
          <span className="rec-title">{rec.title}</span>
          {!expanded && rec.why[0] && <span className="rec-peek">{rec.why[0]}</span>}
        </span>
        <span className={`rec-lane ${rec.lane}`}>{LANE[rec.lane].title}</span>
      </button>
      {expanded && (
        <div className="rec-body">
          <ul className="rec-why" aria-label="근거">{rec.why.map((w, i) => <li key={i}>{w}</li>)}</ul>
          <p className="rec-plan"><span className="rec-plan-l">{rec.lane === 'go' ? '진행하면' : '결정하면'}</span>{rec.plan.join(', ')}</p>
          {outcome ? (
            <div className={`rec-out ${outcome.ok ? 'ok' : 'bad'}`} role={outcome.ok ? 'status' : 'alert'}>
              <span>{outcome.text}</span>
              {outcome.ok && ctl?.openRuns && <button type="button" className="ctl-btn ghost sm" onClick={ctl.openRuns}>진행 상황 보기</button>}
            </div>
          ) : (
            <div className="rec-acts">
              {blocked && <span className="rec-blocked">{blocked}</span>}
              <button type="button" className="ctl-btn ghost sm" onClick={onHold} disabled={busy}>보류</button>
              <button type="button" className="ctl-btn solid sm" onClick={onGo} disabled={busy || !!blocked}>{busy ? '시작하는 중…' : goLabel}{!busy && rec.action.kind === 'approval' && <ChevronRightIcon />}</button>
            </div>
          )}
        </div>
      )}
    </article>
  );
}

/**
 * 추천 다음 작업 on the 개요: the hub's own suggestions as cards, each with its evidence, in two lanes. The owner presses
 * 진행 or 보류 — nothing else. 승인 필요 comes first, then 바로 진행. A `go` card starts at once (look-and-draft work only); an `ask` card only takes the owner
 * to its slip in the 승인함, whose confirm is the one place a risky action can be started. Writing a brief by hand is
 * folded under 직접 입력, and the engine, folder and rules stay out of sight unless asked for there.
 */
export function Recommendations({ modes, now, focus = null, top }: { modes: HubMode[]; now: number; focus?: { id: string; n: number } | null; top?: number }) {
  const ctl = useCtl();
  const [held, setHeld] = useState<Held>(readHeld);
  const [busy, setBusy] = useState<string | null>(null);
  const [out, setOut] = useState<Record<string, Outcome>>({});
  const [report, setReport] = useState<RunItem | null>(null);
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  const st = ctl?.feed.state ?? null;
  const runs = ctl?.feed.runs ?? null;
  const recs = useMemo(() => (st ? recommend({ modes, ctl: st, runs, now }) : []), [modes, st, runs, now]);
  // the 개요 asked for one card (a 새는 곳 row's 원인 조사 맡기기): open it and bring it into view
  useEffect(() => {
    if (!focus) return;
    setPicked(focus.id);
    const t = setTimeout(() => {
      const card = document.querySelector<HTMLElement>(`[data-rec="${CSS.escape(focus.id)}"]`);
      card?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      card?.querySelector<HTMLElement>('.ctl-btn.solid, button')?.focus({ preventScroll: true });
    }, 60);
    return () => clearTimeout(t);
  }, [focus]);
  if (!ctl || !st) return null;

  const isHeld = (r: Rec) => held[r.id] === r.sig;
  const shown = recs.filter((r) => !isHeld(r) || out[r.id]);
  const hidden = recs.filter((r) => isHeld(r) && !out[r.id]);
  const hold = (r: Rec) => { const h = { ...held, [r.id]: r.sig }; setHeld(h); writeHeld(h); };
  const unhold = (r: Rec) => { const h = { ...held }; delete h[r.id]; setHeld(h); writeHeld(h); };

  const go = async (r: Rec) => {
    const a = r.action;
    if (a.kind === 'approval') {
      const slip = document.querySelector<HTMLElement>(`[data-testid="approval-${CSS.escape(a.approvalId)}"]`);
      // the 승인함 may be folded on the 개요: open it first, or there is nothing to scroll to
      const fold = slip?.closest('details');
      if (fold && !fold.open) fold.open = true;
      slip?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      slip?.querySelector<HTMLElement>('input, button')?.focus({ preventScroll: true });
      return;
    }
    if (a.kind === 'report') { const run = runs?.find((x) => x.id === a.runId); if (run) setReport(run); return; }
    const engine = pickEngine(st, a.kind === 'rerun' ? a.avoid : null);
    if (!engine) return;
    setBusy(r.id);
    try {
      if (a.kind === 'launch') await ctl.feed.api.launch({ mode: a.mode, engine: engine.id, brief: a.brief, title: a.title, ...(st.modes[a.mode]?.cwd ? { cwd: st.modes[a.mode]!.cwd! } : {}) });
      else await ctl.feed.api.rerun(a.runId, engine.id);
      setOut((o) => ({ ...o, [r.id]: { ok: true, text: '시작했어요 · 끝나면 결과 확인 카드가 올라와요' } }));
      ctl.feed.refresh();
    } catch (err) {
      setOut((o) => ({ ...o, [r.id]: { ok: false, text: `시작하지 못했어요 · ${err instanceof Error ? err.message : '알 수 없는 오류'}` } }));
    } finally { setBusy(null); }
  };

  // one queue, 승인 필요 first: the first item stands open, the rest are one line each until opened
  // `top` (the 개요): only what can be started, the first `top` of them — 승인 requests are the 승인 대기 list above, and a 180-line
  // queue of near-identical 「PR 머지 결정 · …」 cards is not a queue anyone reads (owner 2026-12-08)
  const wanted = top ? shown.filter((r) => r.lane === 'go') : shown;
  const later = top ? Math.max(0, wanted.length - top) : 0;
  const order = [...wanted.filter((r) => r.lane === 'ask'), ...wanted.filter((r) => r.lane === 'go')].slice(0, top ?? Infinity);
  const openId = picked === undefined ? (order[0]?.id ?? null) : picked;
  const lane = (l: Lane) => {
    const items = order.filter((r) => r.lane === l);
    return (
      <div className={`rec-lane-col ${l}`} data-testid={`rec-lane-${l}`}>
        <div className="rec-lane-h"><b>{LANE[l].title}</b><span>{LANE[l].note}</span><span className="cnt">{items.length}</span></div>
        {items.length === 0
          ? <p className="rec-none">{l === 'go' ? '지금 바로 할 만한 일 없음' : '승인을 기다리는 일 없음'}</p>
          : <div className="rec-cards">{items.map((r) => <RecCard key={r.id} rec={r} n={order.indexOf(r) + 1} open={openId === r.id} st={st} now={now} busy={busy === r.id} outcome={out[r.id]} onToggle={() => setPicked(openId === r.id ? null : r.id)} onGo={() => void go(r)} onHold={() => hold(r)} />)}</div>}
      </div>
    );
  };
  const manual = HUB_MODES.filter((d) => d.id !== 'telegram' && d.id !== 'attn').map((d) => ({ id: serverModeId(d.id), label: d.id === 'x' ? 'X · Telegram' : d.label })).filter((d) => st.modes[d.id] && !st.modes[d.id]!.locked);

  return (
    <section className="rec ov-queue" aria-label="추천 다음 작업" data-testid="recommendations">
      <header className="ov-h"><h2>추천 다음 작업</h2>{!top && <span className="n">근거가 있는 것만, 급한 순서로</span>}<span className="cnt">{top ? order.length : shown.length}</span></header>
      {recs.length === 0
        ? <p className="rec-empty">지금 추천할 작업 없음. 알림, 승인 요청, 끝난 작업 중 근거가 될 것이 없어요</p>
        : <div className="rec-lanes" data-top={top ? '' : undefined}>{top ? null : lane('ask')}{lane('go')}{later > 0 && <p className="rec-later">외 {later}건</p>}</div>}
      {hidden.length > 0 && (
        <details className="rec-held">
          <summary>보류 {hidden.length}건</summary>
          <ul>{hidden.map((r) => <li key={r.id}><span><b className="hub-who">{r.who}</b>{r.title}</span><button type="button" className="ctl-btn ghost sm" onClick={() => unhold(r)}>다시 꺼내기</button></li>)}</ul>
        </details>
      )}
      <details className="rec-manual">
        <summary>직접 입력</summary>
        <p className="ctl-muted">추천에 없는 일을 직접 적어 맡겨요. 어느 쪽 일인가요?</p>
        <div className="rec-manual-modes">{manual.map((d) => <button key={d.id} type="button" className="ctl-btn ghost sm" onClick={() => ctl.compose(d.id)}>{d.label}</button>)}</div>
      </details>
      {report && <RunViewer run={report} what="report" onClose={() => setReport(null)} />}
    </section>
  );
}
