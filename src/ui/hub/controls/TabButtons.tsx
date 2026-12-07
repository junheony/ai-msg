import { useEffect, useState, useSyncExternalStore } from 'react';
import type { TabAct, TabView } from '../../../server/hub/controls/tabnext.types';
import type { CtlApi } from './api';
import { CtlConfirm } from './Confirm';
import { useCtl } from './context';
import { RunViewer } from './Runs';
import type { RunItem } from './types';
import { screenTabView } from '../screenWords';

/**
 * 탭 버튼 (owner 2026-11-10 23:18: "저기서 실행을 할 수 있게 해줘야하는거 아님?"): the pieces every tab uses to act.
 *   - useTab(mode): the tab's view from GET tab/<mode> (추천, 루프 기록, 결정, 누른 기록), shared by every piece on the
 *     page and read again every 20 s and after each press.
 *   - <TabRunButton>: a tab's own [실행] — the tab writes the brief, a confirm says what happens, the button then says
 *     진행 중 → 끝남 · 보고서 from the runs feed.
 *   - <TabChoice>: a 정하실 일 answered with buttons; once answered it shows 정함 · <답> with 바꾸기.
 * Without controls (read-only hub, tests without a provider) they render nothing / the plain text.
 */

type Entry = { view: TabView | null; error: string | null; at: number; subs: Set<() => void>; timer: ReturnType<typeof setInterval> | null; inflight: Promise<void> | null; /** 진행 중 요청을 시작한 시각 */ since: number };
const store = new Map<string, Entry>();
const entry = (mode: string): Entry => { let e = store.get(mode); if (!e) { e = { view: null, error: null, at: 0, subs: new Set(), timer: null, inflight: null, since: 0 }; store.set(mode, e); } return e; };

/** 요청이 이 시간 넘게 안 끝나면 멈춘 것으로 보고, 다음 호출(자동 갱신 · 다시 불러오기)이 새로 부른다. 그러지 않으면 한 번 멈춘 요청이 「고르는 중…」을 영원히 붙든다. */
export const LOAD_STALE_MS = 15_000;
export function loadTab(api: CtlApi, mode: string, force = false): Promise<void> {
  const e = entry(mode);
  if (!api.tab) return Promise.resolve();
  if (e.inflight && !force && Date.now() - e.since < LOAD_STALE_MS) return e.inflight;
  e.since = Date.now();
  const p: Promise<void> = e.inflight = api.tab(mode).then((v) => { if (!v || !Array.isArray(v.recs) || !Array.isArray(v.timeline)) throw new Error('다음 할 일을 읽지 못했어요'); e.view = screenTabView({ ...v, acts: v.acts ?? [], decisions: v.decisions ?? {}, auto: v.auto ?? [], held: v.held ?? [] }); e.error = null; }).catch((err: unknown) => { e.error = err instanceof Error ? err.message : '불러오지 못했어요'; })
    .finally(() => { if (e.inflight !== p) return; e.at = Date.now(); e.inflight = null; e.subs.forEach((f) => f()); });
  return p;
}

/** The tab's view, shared by every piece on the page. */
export const HUB_REREAD = 'hub-reread';
export function rereadHubTabs(): void { window.dispatchEvent(new Event(HUB_REREAD)); }

export function useTab(mode: string): { view: TabView | null; error: string | null; refresh: () => void } {
  const ctl = useCtl();
  const api = ctl?.feed.api;
  const e = entry(mode);
  const subscribe = (f: () => void) => {
    e.subs.add(f);
    if (api && !e.timer) e.timer = setInterval(() => { if (document.visibilityState !== 'hidden') void loadTab(api, mode); }, 20_000);
    return () => { e.subs.delete(f); if (!e.subs.size && e.timer) { clearInterval(e.timer); e.timer = null; } };
  };
  const snap = useSyncExternalStore(subscribe, () => e.at);
  useEffect(() => { if (api && Date.now() - e.at > 5_000) void loadTab(api, mode); }, [api, mode, e]);
  void snap;
  const refresh = () => { if (api) void loadTab(api, mode, true); };
  useEffect(() => {
    const on = () => refresh();
    window.addEventListener(HUB_REREAD, on);
    return () => window.removeEventListener(HUB_REREAD, on);
  }, [api, mode]);
  return { view: e.view, error: e.error, refresh };
}

/** The newest press on an item of this tab. */
export function lastTabAct(view: TabView | null, key: string): TabAct | null {
  const acts = view?.acts ?? [];
  for (let i = acts.length - 1; i >= 0; i--) if (acts[i]!.key === key && (acts[i]!.kind === 'run' || acts[i]!.kind === 'decide')) return acts[i]!;
  return null;
}

/** How a started job is going, in a word. */
export function runWord(act: TabAct | null, runs: RunItem[] | null): { word: string; tone: 'go' | 'ok' | 'bad' | 'info'; run: RunItem | null } | null {
  if (!act) return null;
  if (act.queued) return { word: '정하실 일에 올림', tone: 'info', run: null };
  if (!act.runId) return null;
  const r = runs?.find((x) => x.id === act.runId) ?? null;
  if (!r) return { word: '시작함', tone: 'go', run: null };
  if (r.live ?? r.alive) return { word: '진행 중', tone: 'go', run: r };
  if (r.statusKind === 'done') return { word: '끝남', tone: 'ok', run: r };
  if (r.statusKind === 'blocked') return { word: '막힘', tone: 'bad', run: r };
  if (r.statusKind === 'partial') return { word: '일부만 끝남', tone: 'bad', run: r };
  return { word: r.hasReport ? '끝남' : '멈춤', tone: r.hasReport ? 'ok' : 'bad', run: r };
}

const errText = (err: unknown): string => (err instanceof Error && /[가-힣]/.test(err.message) ? err.message : '보내지 못했어요');

/** The 진행 중 / 끝남 · 보고서 chip of a key (rec card, tab button). */
export function TabRunState({ mode, itemKey }: { mode: string; itemKey: string }) {
  const ctl = useCtl();
  const { view } = useTab(mode);
  const [report, setReport] = useState<RunItem | null>(null);
  const st = runWord(lastTabAct(view, itemKey), ctl?.feed.runs ?? null);
  if (!st) return null;
  return (
    <span className={`cb-state ${st.tone}`} role="status" data-tab-state={st.word}>
      {st.tone === 'go' && <i className="ov-pulse" aria-hidden="true" />}{st.word}
      {st.run?.hasReport && <button type="button" className="ov-link" onClick={() => setReport(st.run)}>결과 보기</button>}
      {report && <RunViewer run={report} what="report" onClose={() => setReport(null)} />}
    </span>
  );
}

/**
 * A tab's own [실행]: `brief` is what the agent does (bullets), `why` one line. Merge/deploy/delete/key/trade words in it
 * file it to 정하실 일 instead (server rule). `what`: the confirm's sentence (default: an agent starts on it).
 */
export function TabRunButton({ mode, itemKey, title, why, brief, label = '실행', what, solid = true }: {
  mode: string; itemKey: string; title: string; why?: string; brief: string; label?: string; what?: string; solid?: boolean;
}) {
  const ctl = useCtl();
  const { view, refresh } = useTab(mode);
  const [ask, setAsk] = useState(false);
  const [said, setSaid] = useState<{ text: string; tone: 'ok' | 'bad' } | null>(null);
  const api = ctl?.feed.api;
  if (!ctl || !api?.tabRun) return null;
  const st = runWord(lastTabAct(view, itemKey), ctl.feed.runs);
  const busy = st?.tone === 'go';
  return (
    <span className="cb tb" data-tab-item={itemKey}>
      <span className="cb-row">
        <button type="button" className={`cb-btn${solid ? ' solid' : ''}`} data-tab-run={itemKey} disabled={busy} title={what ?? '에이전트가 이 일을 시작해요'} onClick={() => setAsk(true)}>{busy ? '진행 중' : label}</button>
        <TabRunState mode={mode} itemKey={itemKey} />
      </span>
      {said && !st && <span className={`cb-said ${said.tone}`} role="status">{said.text}</span>}
      {ask && (
        <CtlConfirm title={`${label}: ${title}`.slice(0, 90)} confirmLabel="시작" onClose={() => setAsk(false)} onConfirm={async () => {
          try { const out = await api.tabRun!({ mode, key: itemKey, title, ...(why ? { why } : {}), brief }); setSaid({ text: out.say, tone: 'ok' }); refresh(); ctl.feed.refresh(); } catch (err) { setSaid({ text: errText(err), tone: 'bad' }); throw err; }
        }}>
          <p>{what ?? '에이전트가 이 일을 시작하고, 끝나면 여기서 결과를 볼 수 있어요.'}</p>
          {why && <p className="ctl-muted">왜: {why}</p>}
          <p className="ctl-muted">합치기·배포·삭제·키·실거래가 들어 있으면 시작하지 않고 정하실 일로 올려요.</p>
        </CtlConfirm>
      )}
    </span>
  );
}

export interface ChoiceOpt {
  label: string;
  /** What choosing it changes, as bullets for the agent; absent = the answer is only recorded. */
  apply?: string;
  /** One line under the button (what it means). */
  hint?: string;
  recommended?: boolean;
}

/** A 정하실 일 answered with buttons. Answered → 정함 · <답> (+ 반영 작업 상태) · 바꾸기. */
export function TabChoice({ mode, itemKey, question, options, fallback }: { mode: string; itemKey: string; question: string; options: ChoiceOpt[]; fallback?: string }) {
  const ctl = useCtl();
  const { view, refresh } = useTab(mode);
  const [pick, setPick] = useState<ChoiceOpt | null>(null);
  const [change, setChange] = useState(false);
  const [note, setNote] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const api = ctl?.feed.api;
  if (!ctl || !api?.tabDecide) return fallback ? <span className="ctl-muted">{fallback}</span> : null;
  const d = view?.decisions[itemKey];
  if (d && !change) {
    return (
      <span className="tbc tbc-done" data-tab-choice={itemKey} data-decided={d.choice}>
        <span className="cb-row">
          <span className="tbc-chip">정함 · {d.choice}</span>
          <TabRunState mode={mode} itemKey={itemKey} />
          <button type="button" className="cb-btn more" onClick={() => setChange(true)}>바꾸기</button>
        </span>
      </span>
    );
  }
  return (
    <span className="tbc" data-tab-choice={itemKey}>
      <span className="cb-row" role="group" aria-label={question}>
        {options.map((o) => (
          <button key={o.label} type="button" className={`cb-btn${o.recommended ? ' solid' : ''}`} data-choice={o.label} title={o.hint ?? ''} onClick={() => setPick(o)}>
            {o.label}{o.recommended ? ' (추천)' : ''}
          </button>
        ))}
        {change && <button type="button" className="cb-btn more" onClick={() => setChange(false)}>취소</button>}
      </span>
      {err && <span className="cb-said bad" role="status">{err}</span>}
      {pick && (
        <CtlConfirm title={`${question}`.slice(0, 90)} confirmLabel={`'${pick.label}'로 정하기`} onClose={() => setPick(null)} onConfirm={async () => {
          try { await api.tabDecide!({ mode, key: itemKey, question, choice: pick.label, ...(note.trim() ? { note: note.trim() } : {}), ...(pick.apply ? { apply: pick.apply } : {}) }); setChange(false); setErr(null); refresh(); ctl.feed.refresh(); } catch (e) { setErr(errText(e)); throw e; }
        }}>
          <p>고른 답: <b>{pick.label}</b></p>
          {pick.hint && <p className="ctl-muted">{pick.hint}</p>}
          <p className="ctl-muted">{pick.apply ? '정하면 에이전트가 이 결정을 설정·문서에 반영하는 작업을 시작해요.' : '정한 답을 기록하고, 루프가 다음 작업에서 이 답을 따라요.'}</p>
          <input type="text" className="tbc-note" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="덧붙일 말 (선택)" aria-label="덧붙일 말" />
        </CtlConfirm>
      )}
    </span>
  );
}
