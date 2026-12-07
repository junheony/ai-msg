/**
 * 라우터: before anything runs, a new task or a 다음 작업 draft gets one verdict — which project/bot it belongs to (from
 * ~/wiki/bots/registry.md), how urgent (1-3), what kind of work (코드/리서치/디자인/운영), which engine should do it
 * (Sonnet/Opus/Fable/Codex — never Grok) and whether it needs the owner (merge·deploy·push·delete·restart·key·trading).
 *
 * Cheap first: the rules below decide alone when they are sure. Only a low-confidence verdict asks a small model
 * (Haiku via `claude -p` — engines.ts MODEL_TIER.route — or hermes) — and that answer can fill in project/kind/urgency/engine and ADD risks, never
 * remove one the rules found. Every verdict carries a one-line reason (`why`). The verdict is attached to the draft
 * (next.ts), used by the loop (engine, urgency order, approval) and shown with 승인함 requests.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { claudeOnce, DEFAULT_HUB_MODEL, explicitModel, MODEL_TIER, type ClaudeAccount } from './engines';
import { RISK_LABEL, risksOf, type Risk } from './next';

export const ROUTE_KINDS = ['code', 'research', 'design', 'ops'] as const;
export type RouteKind = (typeof ROUTE_KINDS)[number];
export const KIND_LABEL: Record<RouteKind, string> = { code: '코드', research: '리서치', design: '디자인', ops: '운영' };

export const ROUTE_ENGINES = ['sonnet', 'opus', 'fable', 'codex'] as const;
export type RouteEngine = (typeof ROUTE_ENGINES)[number];
export const ENGINE_LABEL: Record<RouteEngine, string> = { sonnet: 'Sonnet', opus: 'Opus', fable: 'Fable', codex: 'Codex' };

export interface RouteVerdict {
  /** The registry row's 프로젝트 cell, or null when nothing matched. */
  project: string | null;
  bot: string | null;
  /** The pinned MSG session (title · id8), when the registry has one. */
  session: string | null;
  urgency: 1 | 2 | 3;
  kind: RouteKind;
  engine: RouteEngine;
  risk: { needsApproval: boolean; reasons: Risk[] };
  /** One line: why this verdict. */
  why: string;
  by: 'rules' | 'haiku' | 'fable' | 'sonnet' | 'hermes' | 'local';
  /** 0..1, how sure the rules were (a model's answer keeps the rules' number). */
  confidence: number;
}

export interface RegistryRow { project: string; bot: string | null; session: string | null; sessionId: string | null; folders: string[]; tokens: string[] }

const UNKNOWN = /^\(?(?:확인\s*필요|미확인|없음|-|—)\)?$/;
const STOP = new Set(['확인', '필요', '없음', '추정', '운영', '신규', '세션만', '봇만', 'bm', 'the', 'and', 'dev', 'cwd', '그룹', '계정', '레포', '서버', '폴더', '세션', '고정', '봇', '앱', '페이퍼', '리서치', '자동', '자동화']);

const cells = (line: string) => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

/** Words worth matching in a cell: latin ≥3 letters, Korean ≥2, `$TICKER` without the `$`. */
function tokensOf(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.replace(/\([^)]*\)/g, ' ').matchAll(/\$?([A-Za-z][A-Za-z0-9-]{2,}|[가-힣]{2,})/g)) {
    const t = m[1]!.toLowerCase();
    if (!STOP.has(t) && !/^\d/.test(t)) out.add(t);
  }
  return [...out];
}

/** The 매핑 표 of ~/wiki/bots/registry.md → one row per project. Unparsable lines are skipped. */
export function parseRegistry(md: string): RegistryRow[] {
  const out: RegistryRow[] = [];
  for (const line of md.split('\n')) {
    if (!/^\s*\|/.test(line) || /^\s*\|\s*-{3}/.test(line)) continue;
    const c = cells(line);
    if (c.length < 6 || c[0] === '프로젝트') continue;
    const [project, bot, sess, work] = c as [string, string, string, string];
    const sid = /·\s*([0-9a-f]{8})\b/.exec(sess)?.[1] ?? null;
    const folders = [...(work + ' ' + sess).matchAll(/~\/[\w./*-]+/g)].map((m) => m[0].replace(/[*/.]+$/, '')).filter((f) => f !== '~/dev' && f.length > 3);
    const botName = UNKNOWN.test(bot) || /^확인/.test(bot) ? null : bot;
    const sessName = sess.startsWith('없음') ? null : sess.replace(/\s*\(cwd[^)]*\)/g, '').split(';')[0]!.trim();
    out.push({
      project, bot: botName, session: sessName, sessionId: sid, folders: [...new Set(folders)],
      tokens: [...new Set([...tokensOf(project), ...(botName ? tokensOf(botName) : []), ...(sessName ? tokensOf(sessName.replace(/·.*$/, '')) : []), ...folders.map((f) => path.basename(f).toLowerCase())])],
    });
  }
  return out;
}

export interface RouteInput {
  title: string;
  /** The brief or the items: what is asked. */
  text: string;
  /** Where it will run (`~/x`), when known. */
  cwd?: string | null;
  /** The previous run's status, when this continues one. */
  statusKind?: 'done' | 'blocked' | 'partial' | 'other' | 'none';
}

/** What the seats have left; the engine choice avoids an exhausted one. */
export interface RouteQuota { claudeWeeklyMinPct?: number | null; fableFull?: boolean; codexLimited?: boolean }

const count = (re: RegExp, s: string) => (s.match(new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g')) ?? []).length;

const KIND_RE: Record<RouteKind, RegExp> = {
  design: /디자인|\bUI\b|\bUX\b|\bvisual|redesign|재디자인|구린|예쁘|화면|레이아웃|스크린샷|anti-slop|슬롭|타이포|폰트|색상|frontend-design|\bCSS\b|모바일|반응형|1440|390px|\b390\b|카드|레일|상단바|대화상자|모달/gi,
  research: /리서치|조사|분석|비교|\bresearch|investigat|\baudit|read-?only|읽기\s*전용|재계산|recomput|provenance|근거|출처|맞는지|정확한지|레퍼런스|백테스트|논문|시장|검증\s*리포트|원인\s*파악|알아보|탐색|평가/gi,
  ops: /타이머|systemd|서비스|재시작|디스크|\bdisk|마운트|\bmount|\bmove\b|옮기|로그\s*정리|프로세스|\bcron\b|모니터링|감시|포트|백업|서버|운영|설치|배포|인프라|권한|용량|사용량|감사/gi,
  code: /코드|구현|버그|\bfix|테스트|리팩터|\bAPI\b|함수|컴포넌트|빌드|타입|\.tsx?\b|\bnpm\b|커밋|엔드포인트|스크립트|파서|모듈|워크트리|브랜치/gi,
};
const URGENT = /장애|다운|\bdown\b|막힘|막혔|긴급|\burgent|즉시|당장|오늘\s*안|손실|\boutage|크래시|crash|500\s*에러|오너\s*지적|방치|멈춤|죽은|안\s*됨|깨짐|broken/i;
const LOW = /나중에|여유|아이디어|로드맵|문서\s*정리|\bnice\s+to\s+have|선택\s*사항|옵션|검토만|제안만|천천히/i;
const WANT_CODEX = /\bcodex\b|코덱스/i;

/** The rules' verdict. Pure: the same input, registry and quota → the same verdict. */
/**
 * The part of a brief that says what to do: clauses that forbid or fence ("push 금지", "Do NOT edit ~/x", the protected
 * unit list), STATUS boilerplate and the reading list are dropped, so they do not pick the project, kind or urgency.
 */
export function focusText(text: string): string {
  const FENCE = /금지|하지\s*(?:말|않|마)|말\s*것|건드리지|절대|\bdo\s+not\b|\bdon'?t\b|\bnever\b|\bno\s+\w+|^\s*(?:STATUS|읽기|참고|read)\s*[:：]|STATUS:\s*DONE\s*\|/i;
  const HEAD = /^\s*(?:[-*]\s*)?(?:\*\*)?(?:금지|하지\s*말\s*것|forbidden|never|do\s+not|don'?t)(?:\*\*)?\s*[:：]/i;
  return text.split('\n').filter((line) => !HEAD.test(line)).map((line) => line.split(/[.;。]\s+|,\s+/).filter((c) => c.trim() && !FENCE.test(c)).join(', ')).filter(Boolean).join('\n');
}

export function routeRules(input: RouteInput, registry: RegistryRow[], quota: RouteQuota = {}): RouteVerdict {
  const title = input.title.toLowerCase();
  const all = `${input.title}\n${focusText(input.text)}\n${input.cwd ?? ''}`;
  const low = all.toLowerCase();
  const cwd = (input.cwd ?? '').replace(/\/+$/, '');

  // project: the folder it runs in beats a folder it names, which beats words in the title, then words in the text
  let best: { row: RegistryRow; score: number; hit: string } | null = null;
  let second = 0;
  for (const row of registry) {
    let score = 0;
    let hit = '';
    // one folder hit per row (~/ai-msg and ~/ai-msg- are one mention), the folder it runs in first
    const inCwd = cwd ? row.folders.find((f) => cwd === f || cwd.startsWith(f + '/') || cwd.startsWith(f + '-')) : undefined;
    const named = row.folders.find((f) => low.includes(f.toLowerCase()));
    if (inCwd) { score += 6; hit = `작업 폴더 ${inCwd}`; } else if (named) { score += 3; hit = `${named} 언급`; }
    if (row.sessionId && low.includes(row.sessionId)) { score += 4; hit ||= `세션 ${row.sessionId}`; }
    for (const t of row.tokens) {
      if (t.length < 3 && !/[가-힣]/.test(t)) continue;
      const re = new RegExp(`(?:^|[^\\p{L}\\p{N}])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|[^\\p{L}\\p{N}])`, 'u');
      // a word in the title counts 2; in the text, 1 per mention up to 3 (a brief about NEXUS says NEXUS often)
      const n = count(new RegExp(re.source, 'gu'), low);
      if (re.test(title)) { score += 2; hit ||= `제목의 "${t}"`; } else if (n) { score += Math.min(3, n); hit ||= `"${t}" ${n}회`; }
    }
    if (score > (best?.score ?? 0)) { second = best?.score ?? 0; best = { row, score, hit }; } else if (score > second) second = score;
  }
  const proj = best && best.score >= 2 && best.score > second ? best : null;

  // kind: the most keyword hits; ties go to code (title hits count double)
  const scores = Object.fromEntries(ROUTE_KINDS.map((k) => [k, count(KIND_RE[k], all) + count(KIND_RE[k], input.title)])) as Record<RouteKind, number>;
  const ranked = [...ROUTE_KINDS].sort((a, b) => scores[b] - scores[a] || (a === 'code' ? -1 : b === 'code' ? 1 : 0));
  const kind = scores[ranked[0]!] > 0 ? ranked[0]! : 'code';
  const kindMargin = scores[ranked[0]!] - scores[ranked[1]!];

  const blocked = input.statusKind === 'blocked' || input.statusKind === 'partial';
  // urgency from the title and the opening of the ask (a word deep in the background is not the ask's urgency)
  const head = `${input.title}\n${all.slice(input.title.length, input.title.length + 600)}`;
  const urgency: 1 | 2 | 3 = URGENT.test(head) || blocked ? 3 : LOW.test(head) || kind === 'research' ? 1 : 2;

  let engine: RouteEngine;
  let engWhy: string;
  if (WANT_CODEX.test(input.title) && !quota.codexLimited) { engine = 'codex'; engWhy = '제목이 Codex 지정'; }
  else if ((quota.claudeWeeklyMinPct ?? 0) >= 85 && !quota.codexLimited) { engine = 'codex'; engWhy = `Claude 주간 최소 ${quota.claudeWeeklyMinPct}%`; }
  // the hub default (Opus since 2026-11-26) unless the brief names a model on a line of its own (owner, 2026-11-10 21:35: Fable only for `-m fable`);
  // a named Fable on a seat whose Fable is spent runs Opus at launch (jobs.launch)
  else {
    const named = explicitModel(`${input.title}\n${input.text}`);
    engine = named === 'fable' && quota.fableFull ? 'opus' : named ?? DEFAULT_HUB_MODEL;
    engWhy = named ? `${KIND_LABEL[kind]}, 브리프가 ${ENGINE_LABEL[named]} 지정${engine !== named ? ' (Fable 한도 → Opus)' : ''}` : `${KIND_LABEL[kind]} → ${ENGINE_LABEL[engine]} (기본)`;
  }

  const reasons = risksOf(`${input.title}\n${input.text}`);
  // a close runner-up (two projects both named) makes the project a guess
  const projPart = proj ? Math.min(1, proj.score / 6) * (proj.score - second >= 2 ? 0.6 : 0.2) : 0.1;
  const confidence = Math.round(Math.min(1, projPart + (kindMargin >= 2 ? 0.35 : kindMargin === 1 ? 0.2 : 0.05)) * 100) / 100;
  const riskWord = reasons.length ? `승인 필요(${reasons.map((r) => RISK_LABEL[r]).join('·')})` : '승인 불필요';
  const why = [proj ? `${proj.row.project}: ${proj.hit}` : '프로젝트 못 찾음', `${KIND_LABEL[kind]} ${scores[kind]}건`, `긴급 ${urgency}${blocked ? '(막힌 작업)' : ''}`, engWhy, riskWord].join(' · ');
  return {
    project: proj?.row.project ?? null, bot: proj?.row.bot ?? null, session: proj?.row.session ?? null,
    urgency, kind, engine, risk: { needsApproval: reasons.length > 0, reasons }, why: why.slice(0, 300), by: 'rules', confidence,
  };
}

/* ───────── the cheap model, only when the rules are unsure ───────── */

export const LLM_THRESHOLD = 0.6;

export function judgePrompt(input: RouteInput, registry: RegistryRow[]): string {
  return [
    '너는 작업 라우터다. 아래 작업을 읽고 JSON 한 줄만 출력한다. 설명·코드펜스 금지.',
    '형식: {"project": 아래 목록의 이름 그대로 또는 null, "urgency": 1|2|3, "kind": "code"|"research"|"design"|"ops", "engine": "sonnet"|"opus"|"fable"|"codex", "risks": ["merge"|"deploy"|"push"|"delete"|"restart"|"key"|"trading"...], "why": "한국어 한 줄"}',
    '기준: 긴급 3=장애·막힘·돈 손실, 2=보통 작업, 1=리서치·정리. 엔진: 기본 opus(모든 종류). fable·sonnet 은 작업 내용에 `-m fable`/`-m sonnet` 줄이 있을 때만. Claude 한도일 때만 codex. grok 금지.',
    `프로젝트 목록: ${registry.map((r) => r.project).join(' / ')}`,
    `작업 제목: ${input.title.slice(0, 200)}`,
    `작업 폴더: ${input.cwd ?? '모름'}`,
    '작업 내용:',
    input.text.slice(0, 4000),
  ].join('\n');
}

/** A model's reply → the fields it may set. Anything malformed is dropped (the rules' value stays). */
export function parseJudge(reply: string, registry: RegistryRow[]): Partial<Pick<RouteVerdict, 'project' | 'urgency' | 'kind' | 'engine' | 'why'>> & { risks?: Risk[] } {
  const m = /\{[\s\S]*\}/.exec(reply);
  if (!m) return {};
  let o: Record<string, unknown>;
  try { o = JSON.parse(m[0]) as Record<string, unknown>; } catch { return {}; }
  const out: ReturnType<typeof parseJudge> = {};
  if (typeof o.project === 'string' && registry.some((r) => r.project === o.project)) out.project = o.project;
  if (o.urgency === 1 || o.urgency === 2 || o.urgency === 3) out.urgency = o.urgency;
  if (typeof o.kind === 'string' && (ROUTE_KINDS as readonly string[]).includes(o.kind)) out.kind = o.kind as RouteKind;
  if (typeof o.engine === 'string' && (ROUTE_ENGINES as readonly string[]).includes(o.engine)) out.engine = o.engine as RouteEngine;
  if (typeof o.why === 'string' && o.why.trim()) out.why = o.why.trim().slice(0, 200);
  if (Array.isArray(o.risks)) out.risks = o.risks.filter((r): r is Risk => typeof r === 'string' && r in RISK_LABEL);
  return out;
}

/** Rules first; below the threshold, the model's fields on top. Risks only ever grow. */
export function mergeJudge(base: RouteVerdict, j: ReturnType<typeof parseJudge>, registry: RegistryRow[], by: 'haiku' | 'fable' | 'sonnet' | 'hermes' | 'local'): RouteVerdict {
  if (!Object.keys(j).length) return base;
  const row = j.project ? registry.find((r) => r.project === j.project) : null;
  const reasons = [...new Set([...base.risk.reasons, ...(j.risks ?? [])])];
  const order: Risk[] = ['merge', 'deploy', 'push', 'delete', 'restart', 'key', 'trading'];
  reasons.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return {
    ...base,
    ...(row ? { project: row.project, bot: row.bot, session: row.session } : {}),
    urgency: j.urgency ?? base.urgency, kind: j.kind ?? base.kind,
    // the model never raises the tier (Fable/Opus come only from the brief's own `-m`): it may move the work to Codex
    engine: j.engine === 'codex' ? 'codex' : base.engine,
    risk: { needsApproval: reasons.length > 0, reasons },
    why: `${by}: ${j.why ?? '판정'} (규칙: ${base.why})`.slice(0, 300), by,
  };
}

export type Judge = (prompt: string) => Promise<string>;
/** A router judge's answer: the text, or the text with who really answered (the local box answers first, Haiku after it). */
export type JudgeOut = string | { text: string; by: 'haiku' | 'fable' | 'sonnet' | 'hermes' | 'local' };

/** True when a reply is a JSON object the router can use: a known kind, an urgency 1..3 and a why (the local box's sanity check). */
export function judgeShape(reply: string): boolean {
  const m = /\{[\s\S]*\}/.exec(reply);
  if (!m) return false;
  try {
    const o = JSON.parse(m[0]) as Record<string, unknown>;
    return (ROUTE_KINDS as readonly string[]).includes(String(o.kind)) && (o.urgency === 1 || o.urgency === 2 || o.urgency === 3) && typeof o.why === 'string';
  } catch { return false; }
}

/** `claude -p` on Haiku (MODEL_TIER.route) with no tools, one answer, no saved session. Rejects on timeout. */
export const cheapJudge = (o: { home: string; account?: ClaudeAccount; timeoutMs?: number }): Judge => async (prompt) =>
  (await claudeOnce({ home: o.home, prompt, model: MODEL_TIER.route, ...(o.account ? { account: o.account } : {}), timeoutMs: o.timeoutMs ?? 60_000, maxBuffer: 256 * 1024 })).text;

/** hermes -z (gpt via the Codex login — shares Codex's quota). */
export const hermesJudge = (o: { home: string; timeoutMs?: number }): Judge => (prompt) => new Promise((resolve, reject) => {
  execFile(path.join(o.home, '.local', 'bin', 'hermes'), ['-z', prompt], { timeout: o.timeoutMs ?? 90_000, maxBuffer: 256 * 1024 }, (err, stdout) => (err ? reject(err) : resolve(String(stdout))));
});

export interface RouterDeps {
  home: string;
  /** `~/.msg` */
  root: string;
  /** The registry markdown; default ~/wiki/bots/registry.md. */
  registry?: () => Promise<string | null>;
  quota?: () => Promise<RouteQuota>;
  /** The cheap model; none = rules only. */
  judge?: { by: 'haiku' | 'fable' | 'sonnet' | 'hermes'; run: (prompt: string) => Promise<JudgeOut> } | null;
  now?: () => number;
}

export function routerPaths(root: string) {
  const dir = path.join(root, 'router');
  return { dir, verdicts: path.join(dir, 'verdicts.jsonl'), cache: path.join(dir, 'cache.json') };
}

export function createRouter(d: RouterDeps) {
  const p = routerPaths(d.root);
  const now = d.now ?? Date.now;
  const readReg = d.registry ?? (() => fs.readFile(path.join(d.home, 'wiki', 'bots', 'registry.md'), 'utf8').catch(() => null));
  let regCache: { at: number; rows: RegistryRow[] } | null = null;
  const registry = async (): Promise<RegistryRow[]> => {
    if (regCache && now() - regCache.at < 60_000) return regCache.rows;
    const rows = parseRegistry((await readReg()) ?? '');
    regCache = { at: now(), rows };
    return rows;
  };
  const key = (i: RouteInput) => createHash('sha256').update(`${i.title}\n${i.text}\n${i.cwd ?? ''}\n${i.statusKind ?? ''}`).digest('hex').slice(0, 24);
  const readCache = async (): Promise<Record<string, RouteVerdict>> => { try { return JSON.parse(await fs.readFile(p.cache, 'utf8')) as Record<string, RouteVerdict>; } catch { return {}; } };

  return {
    paths: p,
    registry,
    /** Rules only, no I/O beyond the registry: fast enough for the hub's draft request. */
    async quick(input: RouteInput): Promise<RouteVerdict> {
      const q = d.quota ? await d.quota().catch(() => ({})) : {};
      return routeRules(input, await registry(), q);
    },
    /**
     * The full verdict: rules, then — only when unsure and a judge is set — the cheap model (cached per text so the same
     * draft is never paid for twice). Appended to ~/.msg/router/verdicts.jsonl. A model error keeps the rules' verdict.
     */
    async route(input: RouteInput, o: { log?: boolean; ref?: string } = {}): Promise<RouteVerdict> {
      const rows = await registry();
      const q = d.quota ? await d.quota().catch(() => ({})) : {};
      let v = routeRules(input, rows, q);
      if (v.confidence < LLM_THRESHOLD && d.judge) {
        const k = key(input);
        const cache = await readCache();
        if (cache[k]) v = { ...cache[k]!, risk: { needsApproval: [...new Set([...cache[k]!.risk.reasons, ...v.risk.reasons])].length > 0, reasons: [...new Set([...cache[k]!.risk.reasons, ...v.risk.reasons])] } };
        else {
          try {
            const out = await d.judge.run(judgePrompt(input, rows));
            v = mergeJudge(v, parseJudge(typeof out === 'string' ? out : out.text, rows), rows, typeof out === 'string' ? d.judge.by : out.by);
            cache[k] = v;
            const keep = Object.fromEntries(Object.entries(cache).slice(-300));
            await fs.mkdir(p.dir, { recursive: true, mode: 0o700 });
            await fs.writeFile(p.cache, JSON.stringify(keep) + '\n', { mode: 0o600 });
          } catch { /* the rules' verdict stands */ }
        }
      }
      if (o.log !== false) {
        await fs.mkdir(p.dir, { recursive: true, mode: 0o700 });
        await fs.appendFile(p.verdicts, JSON.stringify({ ts: new Date(now()).toISOString(), ref: o.ref ?? null, title: input.title.slice(0, 160), ...v }) + '\n', { mode: 0o600, flag: 'a' });
      }
      return v;
    },
  };
}

export type RouterService = ReturnType<typeof createRouter>;

/** One line for a person: "MSG 허브 · 코드 · 긴급 2 · Sonnet · 승인 불필요". */
export function routeLine(v: RouteVerdict): string {
  return [v.project ?? '프로젝트 미정', KIND_LABEL[v.kind], `긴급 ${v.urgency}`, ENGINE_LABEL[v.engine], v.risk.needsApproval ? `승인 필요: ${v.risk.reasons.map((r) => RISK_LABEL[r]).join('·')}` : '승인 불필요'].join(' · ');
}

/** The launch the loop makes for a verdict: Claude with a model, or Codex. */
export function launchFor(engine: RouteEngine): { engine: 'claude' | 'codex'; model?: 'sonnet' | 'opus' | 'fable' } {
  return engine === 'codex' ? { engine: 'codex' } : { engine: 'claude', model: engine };
}

/** Seat state from the usage-deck snapshot (~/.local/state/usage-deck/state.json): the lowest weekly %, Fable full on every seat. */
export function quotaFromDeck(raw: unknown): RouteQuota {
  const cards = ((raw as { providers?: { claude?: { cards?: { status?: string; rows?: { label?: string; used?: number; cap?: number }[] }[] }; codex?: { cards?: { rows?: { label?: string; used?: number; cap?: number }[] }[] } } })?.providers);
  const claude = (cards?.claude?.cards ?? []).filter((c) => c.status === 'ok');
  const pct = (c: { rows?: { label?: string; used?: number; cap?: number }[] }, re: RegExp) => { const r = c.rows?.find((x) => re.test(x.label ?? '')); return r && typeof r.used === 'number' && r.cap ? (r.used / r.cap) * 100 : null; };
  const weekly = claude.map((c) => pct(c, /^weekly/i)).filter((x): x is number => x !== null);
  const fable = claude.map((c) => pct(c, /^fable/i)).filter((x): x is number => x !== null);
  const codex = (cards?.codex?.cards ?? []).map((c) => pct(c, /^weekly/i)).filter((x): x is number => x !== null);
  return {
    claudeWeeklyMinPct: weekly.length ? Math.round(Math.min(...weekly)) : null,
    fableFull: fable.length > 0 && fable.every((x) => x >= 95),
    codexLimited: codex.length > 0 && codex.every((x) => x >= 95),
  };
}
