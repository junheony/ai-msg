/** tabnext.ts's wire types, kept import-free so the UI bundle can take them without the server module. */
export interface TabRec { id: string; title: string; why: string; eta: string; lane: 'go' | 'owner'; brief: string; from: 'goal' | 'alert' | 'loop' | 'model'; auto?: boolean }
export interface TabTimelineItem { at: string; text: string; kind: 'launched' | 'graded' | 'sent-back' | 'repair' | 'owner'; score?: number | null; delta?: number | null; pass?: boolean | null; runId?: string | null }
export interface TabAct { id: string; mode: string; key: string; kind: 'run' | 'decide' | 'hold' | 'other'; at: string; runId?: string; queued?: string; choice?: string; title?: string }
export interface TabDecision { choice: string; at: string; note?: string; question?: string; runId?: string; queued?: string }
export interface TabView {
  mode: string; now: string; recs: TabRec[]; auto: TabRec[]; timeline: TabTimelineItem[];
  score: { last: number | null; delta: number | null; runs: number } | null;
  acts: TabAct[]; decisions: Record<string, TabDecision>; held: string[]; by: 'model' | 'rule'; locked: boolean;
}
/** 201 = `run` started, 202 = `queued` to 정하실 일, 200 = held/skipped/recorded. `say`: the sentence the card shows. */
export interface TabActResult { say: string; act?: TabAct; run?: { id: string }; jobDir?: string; queued?: string; decision?: TabDecision }
