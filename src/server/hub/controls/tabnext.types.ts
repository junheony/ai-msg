/** tabnext.ts's wire types, kept import-free so the UI bundle can take them without the server module. */
export interface TabRec { id: string; title: string; why: string; eta: string; lane: 'go' | 'owner'; brief: string; from: 'goal' | 'alert' | 'loop' | 'model'; auto?: boolean }
export interface TabTimelineItem { at: string; text: string; kind: 'launched' | 'graded' | 'sent-back' | 'repair' | 'owner'; score?: number | null; delta?: number | null; pass?: boolean | null; runId?: string | null;
  /** plain 1~2 sentence summary from the line's fields (loopSummary.ts), the raw log for 「자세히」, an owner re-grade */
  summary?: string; detail?: string | null; regrade?: boolean }
export interface TabAct { id: string; mode: string; key: string; kind: 'run' | 'decide' | 'hold' | 'other'; at: string; runId?: string; queued?: string; choice?: string; title?: string }
export interface TabDecision { choice: string; at: string; note?: string; question?: string; runId?: string; queued?: string }
/** 콘텐츠 탭 파이프라인 (pipeline.ts): one stage, and the tab's 자동화율 · 막힌 단계 · 다음 할 일. */
export interface PipeStage { key: string; label: string; status: '자동' | '반자동' | '수동' | '멈춤'; last: string | null; trigger: string | null; human: string | null; owner: boolean }
export interface PipeView {
  rate: number; stages: PipeStage[]; blocked: { key: string; label: string; status: PipeStage['status'] } | null;
  next: { key: string; title: string; why: string; brief: string; owner: boolean } | null; note: string | null;
}
export interface TabView {
  mode: string; now: string; pipe?: PipeView | null; recs: TabRec[]; auto: TabRec[]; timeline: TabTimelineItem[];
  score: { last: number | null; delta: number | null; runs: number } | null;
  acts: TabAct[]; decisions: Record<string, TabDecision>; held: string[]; by: 'model' | 'rule'; locked: boolean;
}
/** 201 = `run` started, 202 = `queued` to 정하실 일, 200 = held/skipped/recorded. `say`: the sentence the card shows. */
export interface TabActResult { say: string; act?: TabAct; run?: { id: string }; jobDir?: string; queued?: string; decision?: TabDecision }
