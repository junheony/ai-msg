/**
 * The owner's words for every job and card the hub shows (owner, 2026-11-10: "사람이 보는걸 인지해서 자연어로 써").
 * Each run and approval card gets `humanTitle` (one short Korean line: what it is) and `humanSummary` (one 해요체
 * sentence: what it does, why it waits, what a press does). A model writes them — Haiku (engines.ts MODEL_TIER.human,
 * via claudeOnce) — in the background, a batch at a time, cached in `~/.msg/human-text.json` by what the card says. Until
 * the model has answered, or when it fails, the card's own title is used with its agent tokens taken out, and when
 * nothing readable is left, "<탭> 작업 정리 중". A model answer that still carries an agent token is thrown away.
 * The request never waits on a model; the raw fields stay as they were (자세히(에이전트용) shows them).
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isAgentText, pendingLine, scrubAgent } from '../../../shared/human-text';

export interface HumanFields {
  humanTitle: string;
  humanSummary: string | null;
  /** 'model' = written by the model; 'rule' = the raw title with its agent tokens taken out, or the pending line. */
  humanBy: 'model' | 'rule';
}

/** What one card says, as the model gets it. `kind` decides the summary's third clause (what a press does). */
export interface HumanInput {
  kind: 'run' | 'approval';
  tab: string | null;
  title: string;
  /** run: done/blocked/partial/working; approval: generic/pr-merge/deploy (+ ' 실행' when approving runs a hook). */
  state: string;
  reason?: string | null;
  detail?: string | null;
  /** A title the filer already wrote for people (approval file `humanTitle`); used as is when it passes. */
  given?: { title?: string | null; summary?: string | null };
}

/** One model call: the prompt in, the text out. Rejects on failure. */
export type HumanModel = (prompt: string) => Promise<string>;

const TITLE_MAX = 40;
const SUMMARY_MAX = 120;
const BATCH = 12;
const RETRY_MS = 30 * 60_000;
const KEEP = 3000;

/** Tab names as the rail says them (ui/hub/modes.ts), for the prompt and the pending line. */
export const TAB_LABEL: Record<string, string> = {
  msg: 'MSG 터미널', nexus: 'NEXUS', trading: 'Trading Room', video: '영상 스튜디오', game: '게임 스튜디오', ops: 'OPS · 펍덱',
  updown: 'UPDOWN', quant: 'QUANT', yapping: 'SNS 성과', blog: '블로그 자동화', research: '리서치', products: '라이브 프로덕트',
};
export const tabLabel = (mode: string | null | undefined): string | null => (mode ? TAB_LABEL[mode] ?? null : null);

export const keyOf = (i: HumanInput): string => createHash('sha256')
  .update([i.kind, i.tab ?? '', i.title, i.state, i.reason ?? '', (i.detail ?? '').slice(0, 600)].join('\u0001')).digest('hex').slice(0, 24);

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const clean = (s: unknown, n: number): string | null => {
  if (typeof s !== 'string') return null;
  const t = s.replace(/\s+/g, ' ').trim();
  return t && !isAgentText(t) && /[가-힯]/.test(t) ? clip(t, n) : null;
};

/** Without a model: the title as people can read it, else the tab's pending line; a summary only from a clean reason. */
export function ruleText(i: HumanInput): HumanFields {
  const title = clean(i.given?.title, TITLE_MAX) ?? (() => { const s = scrubAgent(i.title); return s ? clip(s, TITLE_MAX) : null; })() ?? pendingLine(i.tab);
  const summary = clean(i.given?.summary, SUMMARY_MAX) ?? (i.reason ? (() => { const s = scrubAgent(i.reason); return s ? clip(s, SUMMARY_MAX) : null; })() : null);
  return { humanTitle: title, humanSummary: summary, humanBy: 'rule' };
}

export function promptOf(items: { id: string; input: HumanInput }[]): string {
  const rows = items.map(({ id, input: i }) => ({
    id, 종류: i.kind === 'run' ? '에이전트 작업' : '승인 요청', 탭: i.tab ?? '', 상태: i.state,
    원문제목: clip(i.title, 300), ...(i.reason ? { 사유: clip(i.reason, 300) } : {}), ...(i.detail ? { 내용: clip(i.detail, 600) } : {}),
  }));
  return [
    '너는 대시보드 문구 편집자야. 아래는 AI 에이전트들이 서로 보려고 쓴 작업/승인 카드야. 사장님(사람)이 한눈에 읽을 한국어로 바꿔 줘.',
    '각 항목마다:',
    `- title: ${TITLE_MAX}자 이내 한 줄. 무엇에 관한 일인지 명사구나 짧은 문장. 예: "아티스트 탭 화면 붙이기", "BSC 노드 저장공간 늘리기"`,
    `- summary: ${SUMMARY_MAX}자 이내 해요체 한 문장. 에이전트 작업이면 무엇을 했는지/왜 멈췄는지, 승인 요청이면 무엇을 왜 기다리는지와 승인하면 무슨 일이 생기는지.`,
    '금지: 작업 폴더명, 브랜치명, 파일명, 경로, 타이머·서비스 이름(.timer/.service), 카드 id, 날짜 숫자열(20261110 등), 커밋 해시, 버전 번호(2.3.5 등), 영어 명령어(gh auth login 등), 영어 문장, 「」 괄호, 하이픈으로 이은 영문 이름(brain-raid 등). 고유명사는 한국어로 풀거나 대문자 약어(BSC, PR, SDK)만.',
    '모르면 지어내지 말고 원문에서 확실한 것만. 출력은 JSON 배열 하나만: [{"id":"...","title":"...","summary":"..."}]',
    '',
    JSON.stringify(rows, null, 1),
  ].join('\n');
}

/** The model's answer as id → fields; anything unparsable or still carrying an agent token is left out. */
export function parseAnswer(text: string): Map<string, { title: string; summary: string | null }> {
  const out = new Map<string, { title: string; summary: string | null }>();
  const m = /\[[\s\S]*\]/.exec(text);
  if (!m) return out;
  let arr: unknown;
  try { arr = JSON.parse(m[0]); } catch { return out; }
  if (!Array.isArray(arr)) return out;
  for (const x of arr) {
    const o = x as Record<string, unknown> | null;
    const id = typeof o?.id === 'string' ? o.id : null;
    const title = clean(o?.title, TITLE_MAX);
    if (!id || !title) continue;
    out.set(id, { title, summary: clean(o?.summary, SUMMARY_MAX) });
  }
  return out;
}

/**
 * Sanity check for the local box's answer (localLlm.ts): it must carry at least 80% of the batch's cards through parseAnswer's own
 * rules, and those summaries must be 해요체 (the box defaults to 합쇼체). Anything less goes to Haiku instead.
 */
export function localAnswerOk(text: string, expected: number): boolean {
  const got = parseAnswer(text);
  if (got.size < Math.ceil(0.8 * Math.max(1, expected))) return false;
  const withSummary = [...got.values()].filter((g) => g.summary);
  return withSummary.filter((g) => /(?:요|죠)[.!]?$/.test(g.summary!)).length >= Math.ceil(0.8 * withSummary.length);
}

interface Entry { t: string; s: string | null; at: number }

export function createHumanizer(o: { file: string; model?: HumanModel | null; now?: () => number; batch?: number; log?: (msg: string) => void }) {
  const now = o.now ?? Date.now;
  const batch = o.batch ?? BATCH;
  const cache = new Map<string, Entry>();
  const failedAt = new Map<string, number>();
  const queue = new Map<string, HumanInput>();
  let loaded: Promise<void> | null = null;
  let running: Promise<void> | null = null;
  let saveTimer: ReturnType<typeof setTimeout> | null = null;

  const load = () => (loaded ??= fs.readFile(o.file, 'utf8').then((raw) => {
    const obj = JSON.parse(raw) as Record<string, Entry>;
    for (const [k, v] of Object.entries(obj)) if (v && typeof v.t === 'string' && !isAgentText(v.t)) cache.set(k, v);
  }).catch(() => undefined));

  const save = async () => {
    const entries = [...cache.entries()].sort((a, b) => b[1].at - a[1].at).slice(0, KEEP);
    await fs.mkdir(path.dirname(o.file), { recursive: true, mode: 0o700 });
    const tmp = `${o.file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(Object.fromEntries(entries)), { mode: 0o600 });
    await fs.rename(tmp, o.file);
  };
  const saveSoon = () => {
    if (saveTimer) return;
    saveTimer = setTimeout(() => { saveTimer = null; save().catch((e) => o.log?.(`human-text save failed: ${e instanceof Error ? e.message : e}`)); }, 1000);
    saveTimer.unref?.();
  };

  async function drain(): Promise<void> {
    while (o.model && queue.size) {
      const items = [...queue.entries()].slice(0, batch).map(([id, input]) => ({ id, input }));
      for (const { id } of items) queue.delete(id);
      try {
        const got = parseAnswer(await o.model(promptOf(items)));
        for (const { id } of items) {
          const g = got.get(id);
          if (g) { cache.set(id, { t: g.title, s: g.summary, at: now() }); failedAt.delete(id); } else failedAt.set(id, now());
        }
        if (got.size) saveSoon();
      } catch (e) {
        for (const { id } of items) failedAt.set(id, now());
        o.log?.(`human-text model failed (${items.length}): ${e instanceof Error ? e.message.slice(0, 160) : e}`);
      }
    }
  }
  const kick = () => { if (!running && o.model && queue.size) running = drain().finally(() => { running = null; if (queue.size) kick(); }); };

  /** The fields for one card now (cache, else rules) — and, when the model has not written it yet, a place in its queue. */
  function text(i: HumanInput, want = true): HumanFields {
    const given = clean(i.given?.title, TITLE_MAX);
    if (given) return { humanTitle: given, humanSummary: clean(i.given?.summary, SUMMARY_MAX), humanBy: 'model' };
    const k = keyOf(i);
    const hit = cache.get(k);
    if (hit) return { humanTitle: hit.t, humanSummary: hit.s, humanBy: 'model' };
    const f = failedAt.get(k);
    if (want && o.model && (f === undefined || now() - f > RETRY_MS)) { queue.set(k, i); }
    return ruleText(i);
  }

  return {
    /** Read the cache file once before the first answer (so a restart does not show rule lines for a moment). */
    ready: () => load(),
    text,
    /** Start the model on what text() queued; returns at once. */
    kick,
    /** For tests: wait for the queue to empty. */
    idle: async () => { kick(); while (running) await running; },
    flush: () => save(),
    size: () => cache.size,
  };
}

export type Humanizer = ReturnType<typeof createHumanizer>;
