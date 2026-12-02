export type ClaudeModel = 'sonnet' | 'opus' | 'fable';

/** Spec §4.2: Haiku and Luna are never used. */
export const CLAUDE_MODELS: readonly ClaudeModel[] = ['sonnet', 'opus', 'fable'];

/**
 * A new Claude session nobody picked a model for runs on Fable. Fable used ≥ FABLE_MAX_PCT (or unknown) on the account the
 * turn lands on → that turn runs on Opus (ModelPolicy.resolveModel); no Fable-eligible account at all → routed as Opus.
 */
export const DEFAULT_MODEL: ClaudeModel = 'fable';

/**
 * The stored default for a Claude session deck did not start (Claude Desktop / a terminal) when deck first records it.
 * Fable, like a new session (the user's call, 2026-10-06): Opus here kept every imported session's picker on Opus.
 * The first Fable turn of a session that last ran on Opus re-reads its context once (the prompt cache is per model).
 */
export const IMPORTED_DEFAULT_MODEL: ClaudeModel = DEFAULT_MODEL;

/**
 * D1: GPT models are Sol (default) and Astra. The deck id 'gpt-6-sol' is persisted (localStorage, session settings,
 * protocol enum) so it stays; the CLI gets CODEX_CLI_MODEL's slug (Sol = gpt-6.1-sol, codex-cli 0.159.2 models_cache).
 * Sol needs codex-cli >= 0.159 (0.146 was rejected with HTTP 400 "not supported when using Codex with a ChatGPT account").
 * Never luna, terra, gpt-5.x.
 */
export type CodexModel = 'gpt-6-sol' | 'gpt-6-astra';
export const CODEX_MODELS: readonly CodexModel[] = ['gpt-6-sol', 'gpt-6-astra'];
export const DEFAULT_CODEX_MODEL: CodexModel = 'gpt-6-sol';
/** The `-m` value codex gets for each deck id. */
export const CODEX_CLI_MODEL: Record<CodexModel, string> = { 'gpt-6-sol': 'gpt-6.1-sol', 'gpt-6-astra': 'gpt-6-astra' };

/**
 * Gemini, run through the Antigravity CLI `agy` (gemini-cli lost individual
 * accounts on 2026-06-18). Since 2026-12-03 Neon is also an auto-route overflow when Claude seats are full
 * (with Codex, by remaining quota). The deck ids `gemini-neon` / `gemini-pro` / `gemini-flash` are persisted in sessions;
 * `agy --model` gets the slugs below (agy 1.5.22, `agy models`; bare `gemini-4-neon` plus `--effort` verified 2026-12-03).
 * Effort goes in its own `--effort` flag (docs/gemini-spike.md). Neon also accepts `xhigh`.
 */
export type GeminiModel = 'gemini-neon' | 'gemini-pro' | 'gemini-flash';
export const GEMINI_MODELS: readonly GeminiModel[] = ['gemini-neon', 'gemini-pro', 'gemini-flash'];
/** New Gemini sessions start on Neon (Antigravity default; this account's `agy models` lists Neon, not Argon/Flash 3.8). */
export const DEFAULT_GEMINI_MODEL: GeminiModel = 'gemini-neon';
/** The `--model` value agy gets for each deck id. */
export const GEMINI_CLI_ALIAS: Record<GeminiModel, string> = { 'gemini-neon': 'gemini-4-neon', 'gemini-pro': 'gemini-4-argon', 'gemini-flash': 'gemini-3.8-flash' };

/**
 * Grok (explicit engine only, never chosen by 자동), run through the Grok Build CLI over ACP (`grok agent stdio`). The deck
 * ids are Grok's own modelIds (initialize `_meta.modelState`, docs/grok-spike.md); the model is always set per turn.
 */
export const GROK_MODELS = ['grok-4.7', 'grok-4.7-build-fast', 'grok-4.6', 'grok-4.5'] as const;
/** Derived from GROK_MODELS (isGrokModel, the protocol enum and GROK_CLI_ALIAS follow it too). */
export type GrokModel = (typeof GROK_MODELS)[number];
export const DEFAULT_GROK_MODEL: GrokModel = 'grok-4.7';
/** The modelId Grok gets for each deck id (the same names). */
export const GROK_CLI_ALIAS = Object.fromEntries(GROK_MODELS.map((m) => [m, m])) as Record<GrokModel, string>;

export const HERMES_MODELS = ['gpt-6-astra'] as const;
export type HermesModel = (typeof HERMES_MODELS)[number];
export const DEFAULT_HERMES_MODEL: HermesModel = 'gpt-6-astra';

export type AnyModel = ClaudeModel | CodexModel | GeminiModel | GrokModel;

export const MODEL_LABEL: Record<AnyModel, string> = { sonnet: 'Sonnet', opus: 'Opus', fable: 'Fable', 'gpt-6-sol': 'GPT Sol', 'gpt-6-astra': 'GPT Astra', 'gemini-neon': 'Gemini 4 Neon', 'gemini-pro': 'Gemini 4 Argon', 'gemini-flash': 'Gemini Flash', 'grok-4.7': 'Grok 4.7', 'grok-4.7-build-fast': 'Grok 4.7 Fast', 'grok-4.6': 'Grok 4.6', 'grok-4.5': 'Grok 4.5' };

/**
 * A turn's model for display: deck's aliases and the Codex CLI's slugs by MODEL_LABEL, a Claude model id as its family
 * and version ("claude-opus-5-5" → "Opus 5.5"); anything else as it is.
 */
export function modelLabelOf(model: string): string {
  if (Object.hasOwn(MODEL_LABEL, model)) return MODEL_LABEL[model as AnyModel];
  const codex = (Object.keys(CODEX_CLI_MODEL) as CodexModel[]).find((m) => CODEX_CLI_MODEL[m] === model);
  if (codex) return MODEL_LABEL[codex];
  const m = /(opus|sonnet|haiku|fable)(?:-(\d{1,2})(?!\d)(?:-(\d{1,2})(?!\d))?)?/i.exec(model);
  if (!m) return model;
  const family = m[1]!.charAt(0).toUpperCase() + m[1]!.slice(1).toLowerCase();
  return m[2] ? `${family} ${m[2]}${m[3] ? `.${m[3]}` : ''}` : family;
}

/**
 * Picker rows: exact versions. Claude names/ids from the SDK's `supportedModels()` (agent-sdk 0.3.285, account B,
 * 2026-10-01): opus → claude-opus-5-5 "Opus 5.5", sonnet → claude-sonnet-5-5 "Sonnet 5.5", claude-fable-5-1
 * "Fable 5.1" (Fable is claude-fable-5-2 "Fable 5.2" since 2026-11-10, ModelPolicy.MODEL_ARG). GPT names from codex-cli 0.159.2's ~/.codex/models_cache.json (display_name).
 */
export const MODEL_INFO: Record<AnyModel, { name: string; description: string }> = {
  opus: { name: 'Opus 5.5', description: '복잡한 작업과 일상 작업 모두에 · Fable 여유가 없을 때 대신 실행' },
  sonnet: { name: 'Sonnet 5.5', description: '간단한 작업에 가장 효율적' },
  fable: { name: 'Fable 5.2', description: '기본 모델 · 가장 뛰어난 추론 · Fable 주간 80% 넘으면 Opus 로' },
  'gpt-6-sol': { name: 'GPT-6.1-Sol', description: '코딩과 일상 작업의 주력 모델' },
  'gpt-6-astra': { name: 'GPT-6-Astra', description: '가장 까다로운 작업용 최상위 모델' },
  'gemini-neon': { name: 'Gemini 4 Neon', description: 'agy(Antigravity CLI) 의 gemini-4-neon · 빠른 프론티어 · 복잡한 코딩·지식 작업' },
  'gemini-pro': { name: 'Gemini 4 Argon', description: 'agy(Antigravity CLI) 의 gemini-4-argon · 가장 뛰어난 Gemini' },
  'gemini-flash': { name: 'Gemini Flash', description: 'agy(Antigravity CLI) 의 gemini-3.8-flash · 빠르고 가벼운 작업용' },
  'grok-4.7': { name: 'Grok 4.7', description: 'Grok Build CLI 의 기본 모델 · 최신 · 컨텍스트 256k' },
  'grok-4.7-build-fast': { name: 'Grok 4.7 Fast', description: '빠른 변형 · 2배 가격' },
  'grok-4.6': { name: 'Grok 4.6', description: 'Grok Build CLI 의 이전 모델' },
  'grok-4.5': { name: 'Grok 4.5', description: 'Grok Build CLI 의 이전 모델 · effort 엑스트라 없음' },
};

/**
 * Reasoning effort, sent per turn. Claude: SDK `Options.effort` (sdk.d.ts `EffortLevel`
 * = 'low'|'medium'|'high'|'xhigh'|'max'). GPT: `codex exec -c model_reasoning_effort="…"` (models_cache
 * supported_reasoning_levels low…max, ultra). Gemini: `agy --effort` (low…max). deck offers the four levels every listed model supports;
 * 'max'/'ultra' are left out on purpose.
 */
export type Effort = 'low' | 'medium' | 'high' | 'xhigh';
export const EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh'];
export const EFFORT_LABEL: Record<Effort, string> = { low: '낮음', medium: '중간', high: '높음', xhigh: '엑스트라' };
/** Per model: every Claude/GPT model reports all four (supportedEffortLevels / supported_reasoning_levels); Neon (and Hydrogen) take low…xhigh; Argon and Flash 3.8 take low/medium/high only. */
export const MODEL_EFFORTS: Record<AnyModel, readonly Effort[]> = { opus: EFFORTS, sonnet: EFFORTS, fable: EFFORTS, 'gpt-6-sol': EFFORTS, 'gpt-6-astra': EFFORTS, 'gemini-neon': EFFORTS, 'gemini-pro': ['low', 'medium', 'high'], 'gemini-flash': ['low', 'medium', 'high'], 'grok-4.7': EFFORTS, 'grok-4.7-build-fast': EFFORTS, 'grok-4.6': EFFORTS, 'grok-4.5': ['low', 'medium', 'high'] };
/** gemini: what a Gemini turn sends when nothing was picked (agy `--effort`). grok: Grok's own default (reasoning_effort high). */
export const DEFAULT_EFFORT: Record<EngineKind, Effort> = { claude: 'high', codex: 'medium', gemini: 'medium', grok: 'high', hermes: 'high' };

/**
 * 자동 (picker value 'auto'): the server picks the Claude model for the first turn of a new session from the prompt
 * (routing/AutoModel); later turns keep that model. Never a mid-session switch (prompt cache).
 */
export type ModelChoice = AnyModel | 'auto';
export const AUTO_MODEL_INFO = { name: '자동', description: '첫 턴 내용과 남은 한도로 엔진·모델 선택 (Claude·GPT·Gemini·Grok)' } as const;
/** Effort 자동 uses when the user did not set one explicitly. */
export const AUTO_EFFORT: Record<ClaudeModel, Effort> = { sonnet: 'medium', opus: 'high', fable: 'high' };

export function isEffort(x: unknown): x is Effort {
  return x === 'low' || x === 'medium' || x === 'high' || x === 'xhigh';
}

/** The effort to send with `model`: the requested one if the model supports it, else null (engine default). */
export function effortFor(model: AnyModel, effort: Effort | undefined): Effort | null {
  return effort !== undefined && MODEL_EFFORTS[model].includes(effort) ? effort : null;
}

export function isClaudeModel(x: unknown): x is ClaudeModel {
  return x === 'sonnet' || x === 'opus' || x === 'fable';
}

export function isCodexModel(x: unknown): x is CodexModel {
  return x === 'gpt-6-sol' || x === 'gpt-6-astra';
}

export function isGeminiModel(x: unknown): x is GeminiModel {
  return (GEMINI_MODELS as readonly unknown[]).includes(x);
}

export function isGrokModel(x: unknown): x is GrokModel {
  return (GROK_MODELS as readonly unknown[]).includes(x);
}

/** Fable (7d) usage at or above this is not Fable-eligible (routing) and downgrades to Opus (model policy). */
export const FABLE_MAX_PCT = 80;

/** Spec §4.3: the engine is fixed per session; 'auto' is resolved once when the session is created (chooseRoute: Claude, GPT, or — enabled and consented in settings — Gemini / Grok). */
export type EngineKind = 'claude' | 'codex' | 'gemini' | 'grok' | 'hermes';
export type EngineChoice = EngineKind | 'auto';

/** D2: codex exec cannot relay approvals, so the sandbox is the guard (changeable per session: set_sandbox). Never danger-full-access. */
export type CodexSandbox = 'read-only' | 'workspace-write';
export const CODEX_SANDBOXES: readonly CodexSandbox[] = ['read-only', 'workspace-write'];
/** "다 붙여" (2026-10-10): new GPT sessions start in workspace-write (network on) whatever the Claude permission default. */
export const DEFAULT_SANDBOX: CodexSandbox = 'workspace-write';
/** Gemini's server-side fallback when a client sends none: plan unless 자동 승인 (unchanged by the GPT default above). */
export function defaultGeminiSandbox(autoApprove: boolean): CodexSandbox {
  return autoApprove ? 'workspace-write' : 'read-only';
}
export const SANDBOX_LABEL: Record<CodexSandbox, string> = { 'read-only': '읽기 전용', 'workspace-write': '작업폴더 쓰기 · 네트워크' };
/** Gemini (agy): read-only = `--mode plan`; workspace-write = `--mode accept-edits --sandbox` (edits run, shell needs approval, which headless denies). */
export const GEMINI_SANDBOX_LABEL: Record<CodexSandbox, string> = { 'read-only': '읽기 전용', 'workspace-write': '파일 편집 허용(셸 거부)' };

export const DEFAULT_CONTEXT_WINDOW = 200_000;

/**
 * Context window for a deck id or wire model id (claude-opus-5-5, opus[1m]…), for when the SDK did not report one
 * (a reopened session). claude-api skill (2026-09-25): Opus 5.5, Sonnet 5.5, Fable 5.1 = 1M; Haiku 4.5 and
 * pre-4.6 Opus/Sonnet = 200k. Grok = 256k (totalContextTokens, docs/grok-spike.md S3). Anything else (GPT, Gemini, unknown) = 200k.
 */
export function contextWindowOf(model: string | null | undefined): number {
  if (!model) return DEFAULT_CONTEXT_WINDOW;
  if (/\[1m\]/i.test(model)) return 1_000_000;
  if (/^grok-/i.test(model)) return 256_000;
  // Antigravity CLI window for Neon (the API is 1M; MSG talks to agy).
  if (/gemini-4-neon|gemini-neon/i.test(model)) return 512_000;
  if (/haiku|claude-3|(opus|sonnet)-4-[0-5](?!\d)/i.test(model)) return DEFAULT_CONTEXT_WINDOW;
  if (/opus|sonnet|fable|mythos/i.test(model)) return 1_000_000;
  return DEFAULT_CONTEXT_WINDOW;
}

/** ⚡ 빠르게: the badge note of a turn run in fast mode (usage credits) — the ↯ chip's name too. */
export const FAST_NOTE = '빠르게 · 사용 크레딧';
/** ⚡ The badge note of a fast turn the CLI ran at standard speed (cooldown, credits, organization). */
export const FAST_FELL_BACK_NOTE = '빠르게 → 표준으로 돎';
