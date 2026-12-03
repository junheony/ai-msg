import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GROK_ACCOUNTS, geminiStateDir as agyStateDir, grokSeatHome, type Account, type AccountNames, type AccountRegistry, type AccountRoot, type GrokAccount } from '../shared/accounts';
import type { UsageMode } from '../shared/usage-types';
import { loadAccountRegistry } from './accounts';
import { resolveCodexBin } from './engine/CodexEngine';
import { resolveClaudeBin, type ClaudeBin } from './engine/claudeCli/version';
import { resolveHermesBin } from './engine/HermesEngine';
import { resolveGeminiBin } from './engine/GeminiEngine';
import { legacyIntegrations } from './integrations';
import { resolveConfigDir } from './paths';

export type DeckConfig = {
  home: string;
  configDir: string;
  tokenFile: string;
  pinnedFile: string;
  stateFile: string;
  auditFile: string;
  deckUrl: string;
  /** Claude accounts: `<configDir>/accounts.json`, else the profiles found in the home dir. */
  accounts: AccountRegistry;
  protectedAccount: Account | null;
  cooldownDir: string;
  port: number;
  loopbackOnly: boolean;
  devOrigins: string[];
  /** `projects` dir of every configured account (retired included), in configured order. */
  projectsRoots: readonly AccountRoot[];
  uiDir: string;
  /** Deviation (added per review I5): extra Host-header names (e.g. Tailscale MagicDNS) allowed in addition to loopback/CGNAT. */
  extraHosts: string[];
  /** The user's own `claude` (version-gated). Not ok = Claude turns fail with a Korean hint; the rest of deck runs. */
  claudeBin: ClaudeBin;
  /** D11: null = Codex disabled (no `codex` binary found). */
  codexBin: string | null;
  /** null = Gemini disabled (no `agy` Antigravity CLI found). agy keeps its own keychain login; deck never logs in. */
  geminiBin: string | null;
  /** null = Grok disabled (no `grok` Grok Build CLI found). Grok keeps its own login under GROK_HOME; deck never logs in. */
  grokBin: string | null;
  hermesBin: string | null;
  /** Each Grok seat's GROK_HOME (`grokSeatHome`, real path when it exists): x1 `<home>/.grok`, x2 `<home>/.grok-x2`. The shell's GROK_HOME is never used (design §5). */
  grokHomes: Record<GrokAccount, string>;
  /** agy's g1 state dir: `<home>/.gemini/antigravity-cli`. g2 is `<home>/.agy-g2/.gemini/antigravity-cli`. Copied, never opened in place. */
  geminiStateDir: string;
  /** Where the Gemini summaries db copies are read (imports design §1.2); swept at start. */
  importTmpDir: string;
  /** The Grok Bot app's local cache folder (macOS); null elsewhere. Read-only, allowlisted blobs only. */
  grokBotDir: string | null;
  /** `$CODEX_HOME/sessions` (rollout files; read-only for deck). */
  codexSessionsRoot: string;
  /** `$CODEX_HOME/archived_sessions` (threads archived in Codex; read-only for deck, listed under 보관됨). */
  codexArchivedRoot: string;
  /** D7: private attachment dir (0700) under the config dir. */
  attachmentsDir: string;
  /** F1: folders opened with 폴더 열기 (newest first, max 20). */
  recentFoldersFile: string;
  /** F2: pinned session ids. */
  pinsFile: string;
  /** Server settings (자동 승인). */
  settingsFile: string;
  /** F1: a new session's cwd must lie inside one of these: home, plus `DECK_EXTRA_CWD_ROOTS` (E2E temp dirs; loopback-only servers, never `/`). */
  cwdRoots: string[];
  /** Claude Desktop's Code-tab session records (read-only; titles/recency of Desktop sessions). */
  desktopSessionsRoot: string;
  /** Graceful restart (SIGTERM/SIGUSR2): how long running turns and background work may finish (`DECK_DRAIN_MAX_MIN`; default, 0 or empty: Infinity — wait until they end; a second signal or SIGINT still exits at once). */
  drainMaxMs: number;
  /** The deck source root (src/server, src/shared): scanned for code edited since start (serverUpdate.ts). */
  repoRoot: string;
  /**
   * Who claims to restart this server: `DECK_SUPERVISOR` (`systemd` | `launchd`, set by the package's unit / LaunchAgent),
   * else `relaunch` when `DECK_SUPERVISED=1` (relaunch.sh / run.sh under the loop), else null. A claim only: the live
   * check is serverUpdate.ts supervisionCheck, the start-time one startSupervisor.
   */
  supervisor: 'relaunch' | 'systemd' | 'launchd' | null;
  /** `supervisor !== null`: required before 지금 재시작 is offered. */
  supervised: boolean;
  /** How long a CLI process is held open for background tasks after its turn (`DECK_BG_MAX_MIN`; default, 0 or empty: Infinity — held until the work ends. Long analyses and multi-hour subagents are normal; a cut loses their results, and the model only hears of it through TurnRunner.continueAfterCap). */
  bgMaxMs: number;
  /** Messages typed while a Claude turn runs go into it at the next tool boundary (`DECK_STEER=0` turns it off: queued for after the turn). */
  steer: boolean;
  /** Claude's next-prompt suggestion after a turn, shown greyed in the input (`DECK_PROMPT_SUGGEST=0` turns it off). */
  promptSuggestions: boolean;
  /** `cli` usage mode: read each Claude account's limits with `claude -p /usage` (no turn, no tokens) when its last observation is old (`DECK_CLAUDE_USAGE_POLL=0` turns it off). */
  claudeUsagePoll: boolean;
  /** 개발용(총사령탑 3단계 검증): DECK_DEV_COMMANDER_GATE=1 이면 사용자가 보낸 Claude 턴도 자동 턴 도구 차단으로 돌린다. */
  devCommanderGate: boolean;
  /** Fork backups (`<profile>/session-backups/`) and 삭제 trash (`<profile>/session-trash/`) older than this many days are deleted (`DECK_BACKUP_RETENTION_DAYS`, default 30). */
  backupRetentionDays: number;
  /** Web Push: VAPID keypair (0600, generated once) and browser subscriptions (0600). */
  vapidFile: string;
  pushSubscriptionsFile: string;
  /** 사용량 view: token usage aggregates + per-file read offsets (index format 2). */
  /** `{"deckSeenAt": "<ISO>"}`: written once, the first time usage-deck answers (see UsageService). */
  usageSourceFile: string;
  /** `DECK_USAGE_STRICT`: `1` = always treat unknown usage as with usage-deck (Fable → Opus), `0` = never; null = by `usageSourceFile`. */
  usageStrict: boolean | null;
  /** The usage-deck address was set by the user (`DECK_URL`, or `~/.config/claude-pick/deck_url`), not the default: an install that expects usage-deck. */
  deckUrlConfigured: boolean;
  /** `DECK_USAGE_SOURCE` (`cli` | `usage-deck`); unset or junk → `usage-deck` when the address was set by the user or usage-deck has answered before (`usageSourceFile`), else `cli` (see usageModeOf). */
  usageMode: UsageMode;
  /** `cli` mode: the last `rate_limit_event` windows per Claude account and when they were observed (0600). */
  claudeUsageFile: string;
  usageIndexFile: string;
  /** The format-1 index a build before configurable accounts wrote: converted once into `usageIndexFile`, never written. */
  usageIndexV1File: string;
  /** VAPID `sub` claim override (`DECK_VAPID_SUBJECT`, https: or mailto:); default derived from the MagicDNS name. */
  vapidSubject: string | null;
};

/** `<configDir>/protect` (or offload's ~/.config/offload/protect): comment lines start with '#'; the first non-blank token must be a configured account — any other is no protection, and `warn` is told once. */
export function readProtect(file: string, accounts: AccountNames, warn: (line: string) => void = () => {}): Account | null {
  try {
    for (const raw of fs.readFileSync(file, 'utf8').split('\n')) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const tok = line.split(/\s+/)[0];
      if (accounts.has(tok)) return tok;
      warn(`deck: 보호 계정 "${tok}"(${file})는 설정에 없는 계정이라 무시합니다 — 보호 계정 없이 시작합니다 (계정: ${accounts.all().join(', ')})`);
      return null;
    }
  } catch {
    // missing file
  }
  return null;
}

const DEFAULT_DECK_URL = 'http://127.0.0.1:9310';

export function readDeckUrl(file: string, fallback = DEFAULT_DECK_URL): string {
  try {
    const first = fs.readFileSync(file, 'utf8').split('\n')[0]?.trim() ?? '';
    return first || fallback;
  } catch {
    return fallback;
  }
}

/**
 * Where Claude usage comes from. An explicit `DECK_USAGE_SOURCE` wins; otherwise an install that expects usage-deck
 * (`deckExpected`: the user set its address, or it has answered this install before — usage-source.json) keeps
 * usage-deck, and any other install (the public default) reads only the CLI's own `rate_limit_event` — no call to a
 * private usage endpoint (spec 2026-10-15 §3 rule 2).
 */
export function usageModeOf(env: NodeJS.ProcessEnv, deckExpected: boolean): UsageMode {
  const v = env.DECK_USAGE_SOURCE?.trim();
  if (v === 'cli' || v === 'usage-deck') return v;
  return deckExpected ? 'usage-deck' : 'cli';
}

/** usage-source.json (UsageService's record) says usage-deck has answered: a readable `deckSeenAt`. Anything else: false. */
export function readDeckSeen(file: string): boolean {
  try {
    const at = (JSON.parse(fs.readFileSync(file, 'utf8')) as { deckSeenAt?: unknown } | null)?.deckSeenAt;
    return typeof at === 'string' && !Number.isNaN(Date.parse(at));
  } catch {
    return false;
  }
}

/** Review fix 2: extra new-session roots exist for the E2E harnesses only — honoured on a loopback-only server, and `/` is never a root. */
function extraCwdRoots(env: NodeJS.ProcessEnv): string[] {
  if (env.DECK_LOOPBACK_ONLY !== '1') return [];
  return (env.DECK_EXTRA_CWD_ROOTS ?? '').split(',').map((s) => s.trim()).filter((s) => s.startsWith('/') && path.resolve(s) !== '/');
}

/** A limit in minutes → ms; unset, empty, 0 or junk → Infinity (no limit). */
function limitMinutes(v: string | undefined): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n * 60_000 : Infinity;
}

export function repoRootDefault(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
}

function isExecutable(p: string): boolean {
  try { fs.accessSync(p, fs.constants.X_OK); return fs.statSync(p).isFile(); } catch { return false; }
}

function realOr(p: string): string {
  try { return fs.realpathSync(p); } catch { return p; }
}

/**
 * `DECK_GROK_BIN` (as-is when absolute and executable) → each `PATH` entry → `~/.grok/bin/grok` (the installer's dir).
 * Null = Grok disabled. A refused `DECK_GROK_BIN` says why in one `log` line (its path only).
 */
export function resolveGrokBin(env: NodeJS.ProcessEnv, home: string, existsFn: (p: string) => boolean = isExecutable, log: (line: string) => void = () => {}): string | null {
  const bin = env.DECK_GROK_BIN;
  if (bin) {
    if (!path.isAbsolute(bin)) { log(`deck: DECK_GROK_BIN=${JSON.stringify(bin)} 는 절대경로가 아니라 무시합니다 — Grok 꺼짐`); return null; }
    if (!existsFn(bin)) { log(`deck: DECK_GROK_BIN=${JSON.stringify(bin)} 는 실행할 수 있는 파일이 아니라 무시합니다 — Grok 꺼짐`); return null; }
    return bin;
  }
  for (const dir of (env.PATH ?? '').split(':')) {
    if (!dir) continue;
    const p = path.join(dir, 'grok');
    if (existsFn(p)) return p;
  }
  const installed = path.join(home, '.grok', 'bin', 'grok');
  return existsFn(installed) ? installed : null;
}

/** Throws `AccountsFileError` when `<configDir>/accounts.json` is there and cannot be used. `log`: startup notes (skipped profile dirs, an unknown protected account). */
export function supervisorOf(env: NodeJS.ProcessEnv): DeckConfig['supervisor'] {
  if (env.DECK_SUPERVISOR === 'systemd' || env.DECK_SUPERVISOR === 'launchd') return env.DECK_SUPERVISOR;
  return env.DECK_SUPERVISED === '1' ? 'relaunch' : null;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env, home: string = os.homedir(), repoRoot: string = repoRootDefault(), log: (line: string) => void = (l) => console.error(l)): DeckConfig {
  const configDir = resolveConfigDir(env, home);
  const legacy = legacyIntegrations(env, home, configDir);
  const accounts = loadAccountRegistry({ configDir, homeDir: home, log, env });
  // CLAUDE_PROTECT wins over the file; a value that is not a configured account falls through to the file, with a warning.
  if (env.CLAUDE_PROTECT && !accounts.has(env.CLAUDE_PROTECT)) log(`deck: CLAUDE_PROTECT="${env.CLAUDE_PROTECT}" 는 설정에 없는 계정이라 무시합니다 (계정: ${accounts.all().join(', ')})`);
  const deckUrlFromFile = legacy.deckUrlFile ? readDeckUrl(legacy.deckUrlFile, '') : '';
  const deckUrlConfigured = !!env.DECK_URL || deckUrlFromFile !== '';
  // A usage-deck at the default address (no DECK_URL, no deck_url) that has answered before still counts as expected.
  const deckExpected = deckUrlConfigured || readDeckSeen(path.join(configDir, 'usage-source.json'));
  if (env.DECK_USAGE_SOURCE && !['cli', 'usage-deck'].includes(env.DECK_USAGE_SOURCE.trim())) log(`deck: DECK_USAGE_SOURCE="${env.DECK_USAGE_SOURCE}" 는 cli 나 usage-deck 이 아니라 무시합니다 — ${usageModeOf({}, deckExpected)} 로 시작합니다`);
  const protectedAccount = accounts.has(env.CLAUDE_PROTECT) ? env.CLAUDE_PROTECT : legacy.protectFile ? readProtect(legacy.protectFile, accounts, log) : null;
  return {
    home,
    configDir,
    accounts,
    tokenFile: path.join(configDir, 'token'),
    pinnedFile: path.join(configDir, 'projects.json'),
    stateFile: path.join(configDir, 'session-state.json'),
    auditFile: path.join(configDir, 'audit.log'),
    deckUrl: env.DECK_URL || deckUrlFromFile || DEFAULT_DECK_URL,
    protectedAccount,
    cooldownDir: legacy.cooldownDir,
    port: Number(env.DECK_PORT) || 9320,
    loopbackOnly: env.DECK_LOOPBACK_ONLY === '1',
    devOrigins: (env.DECK_DEV_ORIGIN ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    projectsRoots: accounts.projectsRoots(),
    uiDir: env.DECK_UI_DIR || path.join(repoRoot, 'dist', 'ui'),
    extraHosts: (env.DECK_EXTRA_HOSTS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    claudeBin: resolveClaudeBin(env, home),
    codexBin: resolveCodexBin(env, home),
    geminiBin: resolveGeminiBin(env, home),
    hermesBin: resolveHermesBin(env, home, isExecutable),
    grokBin: resolveGrokBin(env, home, isExecutable, log),
    grokHomes: Object.fromEntries(GROK_ACCOUNTS.map((a) => [a, realOr(grokSeatHome(a, home))])) as Record<GrokAccount, string>,
    geminiStateDir: agyStateDir('g1', home),
    importTmpDir: path.join(configDir, 'tmp', 'gemini-import'),
    grokBotDir: process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support', 'Grok Bot', 'sand-client-persistence') : null,
    codexSessionsRoot: path.join(env.CODEX_HOME || path.join(home, '.codex'), 'sessions'),
    codexArchivedRoot: path.join(env.CODEX_HOME || path.join(home, '.codex'), 'archived_sessions'),
    attachmentsDir: path.join(configDir, 'attachments'),
    recentFoldersFile: path.join(configDir, 'recent-folders.json'),
    pinsFile: path.join(configDir, 'pins.json'),
    settingsFile: path.join(configDir, 'settings.json'),
    cwdRoots: [home, ...extraCwdRoots(env)],
    // Claude Desktop's session store is a macOS app path. On Linux it is off unless DECK_DESKTOP_SESSIONS_DIR is set
    // (an empty string is "no Desktop list" — SessionIndex skips a falsy root).
    desktopSessionsRoot: env.DECK_DESKTOP_SESSIONS_DIR || (process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support', 'Claude', 'claude-code-sessions') : ''),
    drainMaxMs: limitMinutes(env.DECK_DRAIN_MAX_MIN),
    repoRoot,
    supervisor: supervisorOf(env),
    supervised: supervisorOf(env) !== null,
    bgMaxMs: limitMinutes(env.DECK_BG_MAX_MIN),
    steer: env.DECK_STEER !== '0',
    promptSuggestions: env.DECK_PROMPT_SUGGEST !== '0',
    claudeUsagePoll: env.DECK_CLAUDE_USAGE_POLL !== '0',
    devCommanderGate: env.DECK_DEV_COMMANDER_GATE === '1',
    backupRetentionDays: Number(env.DECK_BACKUP_RETENTION_DAYS) > 0 ? Number(env.DECK_BACKUP_RETENTION_DAYS) : 30,
    vapidFile: path.join(configDir, 'vapid.json'),
    pushSubscriptionsFile: path.join(configDir, 'push-subscriptions.json'),
    usageSourceFile: path.join(configDir, 'usage-source.json'),
    usageStrict: env.DECK_USAGE_STRICT === '1' ? true : env.DECK_USAGE_STRICT === '0' ? false : null,
    deckUrlConfigured,
    usageMode: usageModeOf(env, deckExpected),
    claudeUsageFile: path.join(configDir, 'claude-usage-observed.json'),
    usageIndexFile: path.join(configDir, 'usage-index-v2.json'),
    usageIndexV1File: path.join(configDir, 'usage-index.json'),
    vapidSubject: /^(https:|mailto:)/.test(env.DECK_VAPID_SUBJECT ?? '') ? env.DECK_VAPID_SUBJECT! : null,
  };
}
