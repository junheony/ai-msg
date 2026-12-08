import { liveBuildId } from './buildId';
import { setNetDefaults } from './netDefaults';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import fs from 'node:fs/promises';
import path from 'node:path';
import { AttachmentStore } from './attachments/AttachmentStore';
import { loadOrCreateToken } from './auth';
import { createGuestScopeReader, createGuestTokenReader, guestScopeFile, guestTokenFile } from './guest';
import { bindAddresses, tailscaleDnsName, tailscaleIPv4s } from './bind';
import { quantReportRoot } from './hub/files';
import { loadConfig, repoRootDefault, type DeckConfig } from './config';
import { acquireInstanceLock, commandOfPid } from './instanceLock';
import { ChildRegistry, groupAlive, killGroup, processStartMs } from './childRegistry';
import { TEXTS } from './setup/texts';
import { SetupService } from './setup/SetupService';
import { SetupStore, existingInstall } from './setup/SetupStore';
import { ClaudeEngine } from './engine/ClaudeEngine';
import { childScript, snapshotChildScripts } from './engine/claudeCli/childScripts';
import { MIN_CLAUDE_VERSION, RECOMMENDED_CLAUDE_VERSION, type ClaudeBin } from './engine/claudeCli/version';
import { CodexEngine } from './engine/CodexEngine';
import { SlashCommandCache } from './engine/slashCommands';
import { FileLister } from './files';
import { GeminiEngine, GeminiLogin } from './engine/GeminiEngine';
import { HermesEngine } from './engine/HermesEngine';
import { forgetGrokSessionStamp, grokEngineLock, runGrokTurn } from './engine/GrokEngine';
import { runGrokInspect } from './engine/grokInspect';
import { probeGrokBilling } from './engine/grokBilling';
import { carryGrokSession, grokCarryFallbackPrompt } from './engine/grokCarry';
import { grokSeatLoggedIn } from './engine/grokSeatHome';
import { grokLock } from './engine/grokLock';
import { sweepShadowHomes } from './engine/shadowHome';
import { grokEnv } from './engine/grokEnv';
import { execFile } from 'node:child_process';
import { createRequestHandler, type ServerUpdateDeps } from './http';
import { hubSelfOf } from './hub/self';
import { createSrService, fetchSrJson } from './hub/sr';
import { createCycleService } from './hub/entryCycle';
import { createEntryPlanService, fetchEntryJson } from './hub/entryPlan';
import { createPaperbookService, PAPERBOOK_DIR, type PaperbookService } from './hub/paperbook';
import { createHitTimeService, HITTIME_DIR } from './hub/hitTimeService';
import { catchUpNotice } from './hub/scorecard';
import { createProposalService } from './hub/proposals/service';
import { createFusionRanking } from './hub/fusionRanking';
import { createEventProposals } from './hub/eventProposals';
import { DEFAULT_AWS_HEALTH_FILE, createAwsHealthService } from './hub/awsHealth';
import { DEFAULT_INFRA_OWN_FILE, DEFAULT_INFRA_QUANT_DIR, createInfraHealthService } from './hub/infraHealth';
import { DEFAULT_SR_LOOP_DIR, DEFAULT_SR_OPS_DIR, createSrPaperService } from './hub/srPaper';
import { DEFAULT_VERIFY_FEED_DIR, createVerifyFeedService } from './hub/verifyFeed';
import { DEFAULT_PREPUMP_DIR, createPrepumpService } from './hub/bithumbPrepump';
import { DEFAULT_UNDERWATER_FILE, createUnderwaterService } from './hub/underwater';
import { DEFAULT_LIVE_READY_FILES, createLiveReadyService } from './hub/live-ready';
import { createSrPreviewReader } from './hub/srPreview';
import { createEdgeVc } from './hub/edgeVc';
import { coinMetaFetch, coinMetaFileStore, createCoinMetaService } from './hub/coinMeta';
import { createRiskService, startRiskSampler } from './hub/riskView';
import { createBinanceAccountLive } from './hub/binanceAccount';
import { CACHE_TTL_MS, createBinancePool, hostsFromEnv, poolFetchJson, poolFetchLike, RELAY_PORT_DEFAULT, startRelay } from './hub/binancePool';
import { createIpBudget } from './hub/ipBudget';
import { BTC4H_DIR, createBtc4hService } from './hub/btcTrend';
import { createMarketService } from './replay/market';
import { createFlowWatch } from './hub/flowWatch';
import { createPumpCase } from './hub/pumpCase';
import { createCrimeLedger } from './hub/crimeLedger';
import { csrfFor } from './hub/controls/http';
import { createBinanceCoachLive } from './hub/binanceCoachLive';
import { createLabService, fetchLabJson } from './hub/lab';
import { blogPaths, createBlogService } from './hub/blog';
import { artistDir, createArtistService } from './hub/artist';
import { createStableService, stablePaths } from './hub/stable';
import { createProductsService, productsDir } from './hub/products';
import { createProductTabsService, liveProductTabDeps } from './hub/product-tabs';
import { createProductsMedia, mediaRoot } from './hub/products-media';
import { createDesignRefsService, designRefsFile } from './hub/designRefs';
import { createWikiService, wikiDir } from './hub/wiki';
import { createResearchService, researchDir } from './hub/research';
import { createOrgService, liveOrgActRunner, orgActLog, orgDir } from './hub/org';
import { studioFileRoots } from './hub/gameStudio';
import { createHubStatus, fetchJsonWithTimeout, liveHubDeps } from './hub/status';
import { readHold } from './hub/hold';
import { createHubHistory } from './hub/history';
import { AuthLoginHub } from './authLogin/hub';
import { writeLoginMarker } from './hub/controls/deployQueue';
import { createHubControlsLive } from './hub/controls/live';
import { openAuthPty } from './authLogin/pty';
import { ServerUpdateWatch, startSupervisor, supervisionCheck } from './serverUpdate';
import { flushThenExit, installGracefulShutdown } from './lifecycle';
import { EventLog } from './highlights';
import { ApprovalPushWatch, readPendingCards } from './push/ApprovalPush';
import { BottleneckWatch, type RetryRequest } from './push/BottleneckWatch';
import { PushNotifier } from './push/PushNotifier';
import { TelegramTopicNotifier } from './push/TelegramTopics';
import { TelegramDecideSync } from './push/TelegramDecideSync';
import { TaskRegistry } from './tasks/TaskRegistry';
import { readAllCooldownsMs } from './routing/cooldown';
import { SubscriptionStore } from './push/SubscriptionStore';
import { loadOrCreateVapid } from './push/vapid';
import { PinStore } from './sessions/PinStore';
import { MemoryStore } from './memory/MemoryStore';
import { pruneRootsOf, startBackupPruning } from './sessions/backupPrune';
import { SessionMetaStore } from './sessions/SessionMetaStore';
import { SessionIconStore } from './sessions/SessionIconStore';
import { AcceptedRefs } from './sessions/AcceptedRefs';
import { TranscriptSearch } from './sessions/search';
import { pruneTranscriptSnapshots, setTranscriptCacheDir } from './sessions/transcript';
import { SettingsStore } from './settings';
import { ProcessHolders } from './sessions/ProcessHolders';
import { SessionIndex } from './sessions/SessionIndex';
import { INDEX_CACHE_FILE } from './sessions/indexCache';
import { GeminiConversationIndex } from './sessions/GeminiImports';
import { GrokBotIndex } from './sessions/GrokBotImports';
import { GrokSessionIndex } from './sessions/GrokImports';
import { SessionStateStore } from './turn/SessionState';
import { TurnRunner } from './turn/TurnRunner';
import { ClaudeUsagePoller, claudePollBin } from './usage/ClaudeUsagePoller';
import { CodexUsagePoller } from './usage/CodexUsagePoller';
import { GeminiUsagePoller } from './usage/GeminiUsagePoller';
import { GrokUsageTracker } from './usage/GrokUsageTracker';
import { GrokBillingPoller } from './usage/GrokBillingPoller';
import { createUsageRefresh } from './usage/usageRefresh';
import { UsageIndex } from './usage/UsageIndex';
import { UsageService } from './usage/UsageService';
import { attachWebSocket, type ServerSend } from './ws';
import { recordAudit } from './audit';
import { RESUME_TEXT, RestartResume } from './restartResume';
import { Commander } from './commander/Commander';
import { judge } from './commander/Judge';
import { isOtherEngineState } from './turn/SessionState';
import { MiniTracker } from './mini/MiniTracker';
import { createMiniStatus } from './mini/status';
import { WidgetTokenStore } from './mini/widgetToken';
import { GEMINI_ACCOUNTS, GROK_ACCOUNTS, geminiStateDir, type GeminiAccount, type GrokAccount } from '../shared/accounts';
import { parseEdition } from '../shared/edition';
import type { PermMode } from '../shared/permission';
import type { GrokStatus, ServerMessage } from '../shared/protocol';

export class PortInUseError extends Error {
  override name = 'PortInUseError';
  constructor(readonly port: number) { super(`port ${port} is in use`); }
}

/**
 * Listen on every address; if any fails, close the ones already bound (waiting for close) and throw the original error
 * (`EADDRINUSE` → `PortInUseError`) — a partial start never stays half-open.
 */
export async function listenAll(servers: http.Server[], port: number, addresses: string[]): Promise<void> {
  const results = await Promise.allSettled(servers.map((server, i) => new Promise<void>((resolve, reject) => {
    const onError = (err: Error) => reject(err);
    server.once('error', onError);
    server.listen(port, addresses[i], () => { server.off('error', onError); resolve(); });
  })));
  const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (!failed) return;
  await Promise.all(servers.filter((s) => s.listening).map((s) => new Promise<void>((resolve) => s.close(() => resolve()))));
  if ((failed.reason as NodeJS.ErrnoException | null)?.code === 'EADDRINUSE') throw new PortInUseError(port);
  throw failed.reason;
}

/** The package.json version next to this code (repo root, or the installed package root for the bundle). */
export function packageVersion(): string {
  try { return String((JSON.parse(readFileSync(path.join(repoRootDefault(), 'package.json'), 'utf8')) as { version?: unknown }).version ?? '0.0.0'); } catch { return '0.0.0'; }
}

/** The process's peak resident memory so far (MB). */
const peakRssMb = (): number => Math.round(process.resourceUsage().maxRSS / 1024);

export type ListenInfo = { port: number; addresses: string[]; tokenFile: string; tokenCreated: boolean; lockFile: string };

/**
 * Start the server. Order (packaging plan Task 2): config (no writes) → config-dir lock → listen on every address (requests
 * get 503 until ready) → only then anything else is written to the config dir. A failure at any step closes what was
 * opened and releases the lock before the error is thrown.
 */
export async function startServer(o: { cfg?: DeckConfig; onListening?: (info: ListenInfo) => void } = {}): Promise<void> {
  // When this process started: code edited later is what a restart would bring in.
  const startedAt = Date.now() - Math.round(process.uptime() * 1000);
  // 기동 단계별 시간: 1초 넘게 걸린 단계만 남긴다 (재시작 뒤 준비 중 503 이 왜 길었는지 다음 재시작 로그로 보려고).
  const lap = <T>(label: string, p: Promise<T>): Promise<T> => { const t = Date.now(); return p.finally(() => { const ms = Date.now() - t; if (ms >= 1000) console.log(`deck: 기동 ${label} ${ms}ms (프로세스 시작 후 ${Math.round(process.uptime() * 1000)}ms)`); }); };
  // before anything connects out: a 230 ms IPv4 handshake must not fall back to IPv6 (netDefaults.ts)
  setNetDefaults();
  const cfg = o.cfg ?? loadConfig();
  const addresses = bindAddresses(os.networkInterfaces(), { loopbackOnly: cfg.loopbackOnly, tailscaleIps: tailscaleIPv4s() });
  // DECK_SUPERVISED / DECK_SUPERVISOR can be inherited by anything the server's tree starts: the manager's own markers and
  // the real parent must agree too (relaunch loop, systemd unit, our launchd label).
  const supervisor = startSupervisor({ supervisor: cfg.supervisor, env: process.env, commandOf: commandOfPid });
  const lock = await acquireInstanceLock(cfg.configDir, { pid: process.pid, port: cfg.port, version: packageVersion(), supervisor });
  // Placeholder until everything below is ready; swapped for the real handler at the end.
  let handler: http.RequestListener = (_req, res) => {
    res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8', 'retry-after': '2', 'cache-control': 'no-store' });
    res.end(TEXTS.starting);
  };
  const bound = addresses.map((address) => ({ address, server: http.createServer((req, res) => handler(req, res)) }));
  const servers = bound.map((b) => b.server);
  try {
    await listenAll(servers, cfg.port, addresses);
  } catch (err) {
    lock.release();
    throw err;
  }
  const port = cfg.port || (servers[0]?.address() as AddressInfo | null)?.port || cfg.port;
  const cleanup: Array<() => void> = [];
  try {
    await lock.update({ addresses, port });
    writeLoginMarker(cfg.configDir, null); // a login window of the previous process died with it
    // S5: detached children (grok) are recorded; after a crash (stale lock taken over) the previous server's are reaped.
    const runDir = path.join(cfg.configDir, 'run');
    const children = ChildRegistry.open(path.join(runDir, 'children.json'));
    if (lock.tookOverStale) await children.reapStale({ isAlive: groupAlive, commandOf: commandOfPid, kill: killGroup, startedAtOf: processStartMs, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) });
    else children.clear();
    // S7: a bundled run's Claude child scripts run from a copy, so an upgrade in place does not swap them under a live child.
    let claudeScripts: ReturnType<typeof snapshotChildScripts> | undefined;
    try { claudeScripts = snapshotChildScripts({ src: path.dirname(childScript('hookRelay')), runDir, version: packageVersion() }); } catch (err) {
      console.error('deck: 자식 스크립트 사본을 만들지 못해 원본을 씁니다', err instanceof Error ? err.message : err);
    }
    // Before any store writes its file: was this config dir in use already (no wizard for it)?
    const setupStore = await SetupStore.open(path.join(cfg.configDir, 'setup.json'), { existingInstall: existingInstall(cfg.configDir) });
    const transcriptCacheDir = path.join(cfg.configDir, 'transcript-cache');
    setTranscriptCacheDir(transcriptCacheDir);
    const pruneTranscriptCache = () => {
      pruneTranscriptSnapshots(transcriptCacheDir).then(
        (removed) => { if (removed.length) console.log(`deck: transcript 캐시 스냅샷 ${removed.length}개 정리`); },
        (err: unknown) => console.error('deck: transcript cache cleanup failed', err instanceof Error ? err.message : err),
      );
    };
    pruneTranscriptCache();
    const transcriptPruneTimer = setInterval(pruneTranscriptCache, 6 * 60 * 60 * 1000);
    transcriptPruneTimer.unref?.();
    cleanup.push(() => clearInterval(transcriptPruneTimer));
    const tokenCreated = !(await fs.readFile(cfg.tokenFile, 'utf8').then((t) => /^[0-9a-f]{64}$/.test(t.trim()), () => false));
    const token = await loadOrCreateToken(cfg.tokenFile);
    const guest = { token: createGuestTokenReader(guestTokenFile(cfg.configDir)), scope: createGuestScopeReader(guestScopeFile(cfg.home)) };
    const accounts = cfg.accounts;
    const usage = new UsageService({ mode: cfg.usageMode, observedFile: cfg.claudeUsageFile, gptSuccessFile: path.join(cfg.configDir, 'codex-usage-success.json'), deckUrl: cfg.deckUrl, accounts, usageSourceFile: cfg.usageSourceFile, strict: cfg.usageStrict, deckConfigured: cfg.deckUrlConfigured, log: (line) => console.error(line) });
    // Session rename / 보관 live in deck's own config (never in the Claude jsonl); loaded before the first scan.
    const meta = new SessionMetaStore(path.join(cfg.configDir, 'session-meta.json'));
    const sessionIcons = new SessionIconStore(path.join(cfg.configDir, 'session-icons.json'));
    await meta.load();
    // Sessions another `claude` process (Claude Desktop, a terminal) holds open: read-only `ps`, never deck's own CLI children.
    const holders = new ProcessHolders();
    // Conversations made outside deck (imports design): Grok CLI / agy only when deck can continue them; Grok Bot read-only (macOS).
    await fs.rm(cfg.importTmpDir, { recursive: true, force: true }).catch(() => undefined);
    const grokImports = cfg.grokBin ? new GrokSessionIndex(GROK_ACCOUNTS.map((account) => ({ account, home: cfg.grokHomes[account] }))) : null;
    const geminiImports = cfg.geminiBin ? new GeminiConversationIndex(GEMINI_ACCOUNTS.map((account) => ({ account, dir: geminiStateDir(account, cfg.home) })), cfg.importTmpDir) : null;
    const grokBotImports = new GrokBotIndex(cfg.grokBotDir, cfg.home);
    grokBotImports.onUsage = (u) => usage.applyGrokBot(u);
    const index = new SessionIndex({ grokImports, geminiImports, grokBotImports, holders, roots: cfg.projectsRoots, pinnedFile: cfg.pinnedFile, recentFile: cfg.recentFoldersFile, desktopRoot: cfg.desktopSessionsRoot, codexRoot: cfg.codexSessionsRoot, codexArchivedRoot: cfg.codexArchivedRoot, meta, home: accounts.home, cacheFile: path.join(cfg.configDir, INDEX_CACHE_FILE), log: (line) => console.error(line) });
    const store = new SessionStateStore(cfg.stateFile);
    const pins = new PinStore(cfg.pinsFile);
    const memory = new MemoryStore(path.join(cfg.configDir, 'memory.md'));
    const settings = new SettingsStore(cfg.settingsFile);
    const tasks = new TaskRegistry(path.join(cfg.configDir, 'tasks.json'));
    const pushSubs = new SubscriptionStore(cfg.pushSubscriptionsFile);
    // Codex rollouts (~1000 files) are read after listening; the sidebar is told when they are in.
    // 세션 목록(~10k 개 머리글 읽기, 부하 높을 때 40초~2분)은 listen·승인·상태 응답을 막지 않게 뒤로 미룬다: 끝나면 onChange 로 사이드바에 알린다.
    // 세션 목록 디스크 캐시: the last scan's lists are served at once (no empty sidebar while the scan below runs); it then re-reads only what moved.
    const fromCache = await lap('세션 목록 캐시(index cache)', index.loadCache());
    console.log(`deck: 세션 목록 캐시 ${'reason' in fromCache ? `없음(${fromCache.reason}) — 처음부터 읽습니다` : `${fromCache.sessions}개를 먼저 보여 줍니다`}`);
    // The scan starts once requests are answered (below, after the handler swap): run alongside the rest of the start it
    // held the first answer back (cold, no cache: 13.9 s instead of ~4 s). Until it ends the lists are the cache's, or empty.
    const startIndexScan = () => {
      const scanStart = Date.now();
      void lap('세션 목록(index)', holders.refresh().then(() => index.refresh({ codexInBackground: true }))).then(() => { index.regroup(); index.onChange?.(); }, (err: unknown) => console.error('deck: 세션 목록 읽기 실패', err instanceof Error ? err.message : err));
      void index.scanDone().then(() => console.log(`deck: 세션 목록 완성 ${Date.now() - scanStart}ms (프로세스 시작 후 ${Math.round(process.uptime() * 1000)}ms) · 메모리 최대 ${peakRssMb()}MB`));
    };
    await Promise.all([lap('상태 저장소(store)', store.load()), pins.load(), sessionIcons.load(), settings.load(), pushSubs.load(), tasks.load(), memory.load()]);
    // A pinned session never ages into 보관됨 (60일).
    index.setKeep((id) => pins.list().includes(id));
    const commands = new SlashCommandCache();
    const search = new TranscriptSearch({ sessions: () => index.projects(store.codexEntries(), { all: true }).flatMap((p) => p.sessions) });
    // /api/file never previews deck's own config (token, VAPID key, push subscriptions), even with the cwd at ~.
    const files = new FileLister({ home: cfg.home, roots: cfg.cwdRoots, denyRoots: [await fs.realpath(cfg.configDir).catch(() => cfg.configDir)] });
    usage.start();
    cleanup.push(() => usage.stop());
    // GPT live quota RPC (no inference), with timestamped rollout fallback, at start and every 60 s.
    const codexUsage = new CodexUsagePoller({ sessionsRoot: cfg.codexSessionsRoot, usage, bin: cfg.codexBin });
    codexUsage.start();
    cleanup.push(() => codexUsage.stop());
    // An account not observed (`cli` mode; usage-deck mode: only one whose dashboard card is not ok) for ~8 min (before it would turn stale) gets its real limits from `claude -p /usage` (no tokens), one at a time, checked every 5 min.
    const pollBin = claudePollBin(cfg);
    const claudeUsage = pollBin ? new ClaudeUsagePoller({ bin: pollBin, accounts, usage }) : null;
    claudeUsage?.start();
    cleanup.push(() => claudeUsage?.stop());
    // 사용량 view: incremental token usage index over every transcript/rollout; first scan runs in the background.
    const usageHistory = new UsageIndex({ projectsRoots: cfg.projectsRoots, codexSessionsRoot: cfg.codexSessionsRoot, indexFile: cfg.usageIndexFile, legacyIndexFile: cfg.usageIndexV1File });
    usageHistory.start();
    cleanup.push(() => usageHistory.stop());
    const attachments = new AttachmentStore(cfg.attachmentsDir);
    await lap('첨부 정리(attachments)', attachments.init());
    attachments.startPurgeTimer();
    cleanup.push(() => attachments.stop());
    // Fork backups (SessionFork) and the 삭제 trash (SessionTrash) live in each profile's config dir; only deck-named, expired entries go.
    const stopBackupPruning = startBackupPruning(accounts.all().flatMap((a) => pruneRootsOf(accounts.profileDir(a))), cfg.backupRetentionDays);
    cleanup.push(stopBackupPruning);
    // D11: Codex is optional; without the binary the UI hides the GPT option and 'auto' means Claude.
    const codex = cfg.codexBin ? new CodexEngine(cfg.codexBin) : null;
    // Gemini (agy): explicit engine only; logged in = an `agy models` probe exited 0 (cached 5 min, checked in the background).
    const geminiLogin = cfg.geminiBin ? new GeminiLogin(cfg.geminiBin, { realHome: cfg.home }) : null;
    void geminiLogin?.refresh();
    const gemini = cfg.geminiBin && geminiLogin ? { engine: new GeminiEngine(cfg.geminiBin, { realHome: cfg.home }), loggedIn: (a: GeminiAccount) => geminiLogin.get(a) } : null;
    // Gemini quota for each seat: `agy -p=/usage` with that seat's HOME, at start, every 5 min, and after each Gemini turn — only while that seat is logged in.
    const geminiUsage = cfg.geminiBin && geminiLogin ? new GeminiUsagePoller({ bin: cfg.geminiBin, usage, login: geminiLogin, realHome: cfg.home }) : null;
    geminiUsage?.start();
    cleanup.push(() => geminiUsage?.stop());
    const geminiStatus = () => {
      geminiLogin?.ensureFresh();
      return { available: gemini !== null, loggedIn: Object.fromEntries(GEMINI_ACCOUNTS.map((a) => [a, geminiLogin?.get(a) ?? false])) as Record<GeminiAccount, boolean> };
    };
    // Grok (Grok Build CLI over ACP): explicit engine only. Login is not checked up front (design §5): a logged-out turn ends
    // with "Grok 로그인 필요". GROK_HOME is the seat's (x1 ~/.grok, x2 ~/.grok-x2, real paths), never the shell's GROK_HOME.
    // A seat is logged in when its auth.json exists (stat only): new sessions skip one that is not; runGrok carries a
    // session to the other seat when its own is in cooldown or logged out (grokCarry).
    const hermes = cfg.hermesBin ? new HermesEngine({ bin: cfg.hermesBin }) : null;
    const grokBin = cfg.grokBin;
    // Each turn gets a fresh shadow HOME under here (§14.9-1); folders a crashed server left behind go at start — awaited,
    // so the sweep is over before any Grok turn can make its folder.
    const grokHomesDir = path.join(cfg.configDir, 'homes', 'grok');
    if (grokBin) await sweepShadowHomes(grokHomesDir).catch((err: unknown) => console.error('deck: sweeping Grok shadow homes failed', err instanceof Error ? err.message : err));
    const grokDeps = grokBin ? {
      bin: grokBin, grokHomes: cfg.grokHomes, homesDir: grokHomesDir, realHome: cfg.home,
      inspect: (env: Record<string, string>, cwd: string) => runGrokInspect(grokBin, env, cwd), children,
    } : null;
    const grok = grokDeps ? {
      run: (req: Parameters<typeof runGrokTurn>[0]) => runGrokTurn(req, grokDeps),
      loggedIn: (a: GrokAccount) => grokSeatLoggedIn(cfg.grokHomes[a]),
      carry: async (o: { from: GrokAccount; to: GrokAccount; sessionId: string }) => {
        const dir = await carryGrokSession({ fromHome: cfg.grokHomes[o.from], toHome: cfg.grokHomes[o.to], sessionId: o.sessionId });
        forgetGrokSessionStamp(path.dirname(path.dirname(path.dirname(dir))), o.sessionId);
        void grokImports?.refresh();
      },
      fallbackPrompt: (o: { from: GrokAccount; to: GrokAccount; sessionId: string; request: string }) => grokCarryFallbackPrompt({ ...o, fromHome: cfg.grokHomes[o.from] }),
    } : null;
    // Grok usage card (usage header design §4/§7-4): deck's own Grok turns, plus the subscription's usage (`_x.ai/billing`)
    // read at the end of each turn and, while idle, by the poller (same deps — shadow HOME, env, grok inspect — as a turn).
    const grokUsage = grokBin ? new GrokUsageTracker({ file: path.join(cfg.configDir, 'grok-usage.json'), usage, log: (line) => console.error(line) }) : null;
    // One poller per seat; x2 is not probed (and its card says 로그인) while ~/.grok-x2/auth.json does not exist.
    const grokBilling: Partial<Record<GrokAccount, GrokBillingPoller>> = {};
    if (grokDeps && grokUsage) {
      for (const account of GROK_ACCOUNTS) {
        grokBilling[account] = new GrokBillingPoller({
          account, probe: (signal) => probeGrokBilling(grokDeps, undefined, signal, account), tracker: grokUsage, busy: () => grokLock.size > 0,
          authFile: path.join(cfg.grokHomes[account], 'auth.json'), log: (line) => console.error(line), skipLoggedOut: account !== 'x1',
        });
      }
    }
    const grokPollers = () => Object.values(grokBilling);
    for (const p of grokPollers()) p.start();
    cleanup.push(() => { for (const p of grokPollers()) void p.stop(); });
    const grokStatusBase: GrokStatus = { bin: grok !== null };
    const grokStatus = (): GrokStatus => ({ ...grokStatusBase, locked: grokEngineLock.reason });
    if (grokBin) {
      execFile(grokBin, ['--version'], { timeout: 5_000, env: grokEnv(process.env, cfg.grokHomes.x1) }, (err, stdout) => {
        const v = String(stdout ?? '').trim().split('\n')[0];
        if (!err && v) grokStatusBase.version = v.slice(0, 120);
      });
    }

    // The socket layer is created after the HTTP handler; index changes made over HTTP (F1/F2) or by a fork reach it through this.
    let notifyIndex = () => {};
    let notifyPermissionMode: (sessionId: string, mode: PermMode) => void = () => {};
    const claude = new ClaudeEngine({ bin: cfg.claudeBin, accounts, ...(claudeScripts ? { scripts: claudeScripts } : {}), bgMaxMs: cfg.bgMaxMs, steer: cfg.steer, promptSuggestions: cfg.promptSuggestions, contextBreakdown: true, onCommands: (sessionId, cwd, list, terminal) => commands.record(sessionId, cwd, list, terminal) });
    cleanup.push(() => void claude.close().catch(() => undefined));
    const runner = new TurnRunner({
      engine: claude,
      memory: () => memory.get(),
      holders,
      codex,
      codexUsage,
      gemini,
      geminiUsage,
      grok,
      hermes,
      grokUsage,
      attachments,
      codexSessionsRoot: cfg.codexSessionsRoot,
      usage,
      index,
      store,
      cooldownDir: cfg.cooldownDir,
      protectedAccount: cfg.protectedAccount,
      auditFile: cfg.auditFile,
      defaultPermissionMode: () => settings.get().defaultPermissionMode,
      routingPolicy: () => settings.get().routingPolicy,
      sameVendorRotation: () => settings.get().sameVendorRotation,
      commandAllowlist: () => settings.get().commandAllowlist, autoRoute: () => { const c = settings.get(); return { autoEngines: c.autoEngines, autoConsent: c.autoConsent, grokFast: c.grokFast }; },
      devCommanderGate: cfg.devCommanderGate,
      routeLog: (line) => console.log(line),
      onPermissionMode: (sessionId, mode) => notifyPermissionMode(sessionId, mode),
      accounts,
      projectsRoots: cfg.projectsRoots,
      homeAccount: accounts.home,
      onIndexChanged: () => { index.regroup(); notifyIndex(); },
    });

    // Deviation (added per review I5): the addresses deck itself binds to double as the
    // Host allowlist (DNS-rebinding defence), plus any operator-configured extra names.
    // PWA: the MagicDNS name too, so `tailscale serve` (https://<name>/ → 127.0.0.1:port) is accepted without DECK_EXTRA_HOSTS.
    const dnsName = cfg.loopbackOnly ? null : tailscaleDnsName();
    const extraHosts = [...addresses, ...(dnsName ? [dnsName] : []), ...cfg.extraHosts];
    const titleOf = (sessionId: string | null, cwd: string) => (sessionId ? index.lookup(sessionId)?.title ?? index.codexOwned(store.codexEntries()).find((e) => e.sessionId === sessionId)?.title : undefined) ?? cwd.split('/').filter(Boolean).pop() ?? 'MSG';
    const tgTopics = new TelegramTopicNotifier({ ledgerFile: path.join(cfg.configDir, 'telegram-topics.jsonl'), baseUrl: process.env.MSG_PUBLIC_URL ?? (dnsName ? `https://${dnsName}` : 'https://max-linuxserver.tail88e649.ts.net') });
    const push = new PushNotifier({
      store: pushSubs,
      vapid: await loadOrCreateVapid(cfg.vapidFile),
      subject: cfg.vapidSubject ?? (dnsName ? `https://${dnsName}` : 'mailto:deck@localhost.localdomain'),
      titleOf,
      // 자동 턴 결과는 사령탑이 실제로 돌 때만 사령탑에 맡긴다(paused·stopped 뒤 끝난 자동 턴은 여느 턴처럼).
      commanderQuiet: (sessionId) => commander.quiet(sessionId),
      taskTurn: (turnId) => ws.isTaskTurn(turnId),
      conciseTurn: (turnId) => ws.isConciseTurn(turnId),
      // 정하실 일·운영 알림 → Agentic MSG 토픽 2개(발송 전용, 토큰은 env/.env 에서 보낼 때 읽음).
      mirror: (payload) => { void tgTopics.send(payload); },
    });
    // 하이라이트: what push would announce (plus restart cuts and server start/drain), kept 7 days in events.jsonl.
    const events = new EventLog(path.join(cfg.configDir, 'events.jsonl'), { titleOf });
    // 병목 알림: unanswered cards and failed turns pushed again later; 대안 계정 없음 retries fired through the socket layer's send path.
    let submitRetry: (r: RetryRequest) => void = () => {};
    // 재시작으로 끊긴 턴: 다음 서버가 뜬 뒤 그 세션에 "이어서 진행" 을 한 번 보낸다(오너가 다시 말하지 않아도).
    const resume = new RestartResume(path.join(cfg.configDir, 'resume.json'));
    const watch = new BottleneckWatch({
      sendPush: (payload) => { void push.sendAll(payload); },
      titleOf,
      store,
      earliestCooldownMs: () => { const v = Object.values(readAllCooldownsMs(cfg.cooldownDir, Date.now(), accounts.list())).filter((x): x is number => x !== undefined); return v.length ? Math.min(...v) : null; },
      retry: (r) => submitRetry(r),
      // 총사령탑이 맡은 세션의 실패는 사령탑이 사람 필요로 푸시한다(설계 §5 중복 푸시).
      quiet: (sessionId) => commander.quiet(sessionId),
    });
    cleanup.push(() => watch.stop());
    // 승인함 새 카드 → 폰 푸시(첫 스캔은 기록만: 재시작에 기존 카드는 울리지 않는다). 구독이 없으면 아무 데도 안 간다.
    const approvalWatch = new ApprovalPushWatch({ read: () => readPendingCards(path.join(cfg.home, '.msg')), sendPush: (payload) => { void push.sendAll(payload).catch(() => {}); } });
    approvalWatch.start();
    cleanup.push(() => approvalWatch.stop());
    // 총사령탑: ws 가 생긴 뒤 묶이는 전송·busy·방송.
    let serverSend: (r: ServerSend) => boolean = () => false;
    let sessionBusy: (sessionId: string) => boolean = () => true;
    let broadcastAll: (m: ServerMessage) => void = () => {};
    const commander = new Commander({
      store,
      judge: async (input, sessionId) => {
        const st = store.get(sessionId);
        if (!st || isOtherEngineState(st) || !cfg.claudeBin.ok) {
          return { verdict: { verdict: 'human', reason: '판정기를 실행할 수 없습니다', confidence: 'low' }, failed: true, usage: null, account: null };
        }
        // 고정 계정이 있거나 같은 계열 회전이 꺼져 있으면 세션 계정, 아니면 sonnet 라우팅이 고를 계정(§3).
        const account = st.accountPin || !settings.get().sameVendorRotation ? st.account : (runner.previewRoute(sessionId, 'sonnet')?.account ?? st.account);
        const r = await judge(input, accounts.env(account, process.env), { bin: cfg.claudeBin.bin, configDir: cfg.configDir });
        return { ...r, account };
      },
      send: (r) => serverSend(r),
      isBusy: (sessionId) => sessionBusy(sessionId),
      permissionModeOf: (sessionId) => runner.permissionModeOf(sessionId),
      push: (payload) => { void push.sendAll(payload); },
      record: (m) => events.record(m),
      audit: (e) => { void recordAudit(cfg.auditFile, e); },
      broadcast: (m) => broadcastAll(m),
      enabled: () => settings.get().commanderEnabled === true,
      limits: () => ({ maxTurns: settings.get().commanderMaxTurns ?? 20, tokenCap: settings.get().commanderTokenCap ?? 2_000_000 }),
      titleOf,
    });
    cleanup.push(() => commander.dispose());
    await lap('이벤트(events)', events.load());
    const updates = new ServerUpdateWatch({ root: cfg.repoRoot, startedAt, version: packageVersion() });
    await lap('업데이트 감시(updates)', updates.start());
    // Bound once installGracefulShutdown has run (after listening).
    let restartCtl: ReturnType<typeof installGracefulShutdown> = { draining: () => false, request: () => {}, force: () => false };
    const serverUpdate: ServerUpdateDeps = { check: () => updates.check(), supervised: supervisionCheck({ supervisor: cfg.supervisor, pidFile: path.join(cfg.configDir, 'relaunch.pid') }), draining: () => restartCtl.draining(), activeTurns: () => ws.activeTurns(), restart: () => restartCtl.request('UI 재시작'), forceRestart: () => restartCtl.force('UI 강제 재시작') };
    const setup = new SetupService({ cfg, accounts, store: setupStore, supervised: serverUpdate.supervised, addresses: [...addresses.map((a) => `http://${a.includes(':') ? `[${a}]` : a}:${port}`), ...(dnsName ? [`https://${dnsName}/`] : [])] });
    const authLogin = new AuthLoginHub({
      accounts, home: cfg.home,
      bins: { claude: cfg.claudeBin.ok ? cfg.claudeBin.bin : null, codex: cfg.codexBin, grok: cfg.grokBin, gemini: cfg.geminiBin },
      spawn: openAuthPty, baseEnv: process.env,
      onActive: (seat) => writeLoginMarker(cfg.configDir, seat),
      // A finished device login should show subscription usage without waiting out the auth backoff or restarting.
      onExit: (seat, code) => {
        if ((seat === 'x1' || seat === 'x2') && code === 0) grokBilling[seat]?.nudge();
        // agy is a TUI the owner quits after logging in; any exit is a reason to re-read that seat's quota soon.
        if (seat === 'g1' || seat === 'g2') geminiUsage?.bump();
      },
      // agy keeps running after a good code; the window asks the login probe and closes itself when it says yes.
      geminiLoggedIn: async (seat) => { if (!geminiLogin) return false; await geminiLogin.refresh(); return geminiLogin.get(seat); },
      log: (line) => console.log(`deck: ${line}`),
    });
    // 게임 스튜디오 (gamified view): the repo's studio/ manifests; DECK_GAME_STUDIO=0 keeps the plain ops page.
    const gameStudioDir = process.env.DECK_GAME_STUDIO === '0' ? null : path.join(cfg.repoRoot, 'studio');
    // MSG Hub: localhost-only, GET-only status reads; the WS handle below is bound by the time a request arrives.
    const hubSelf = () => hubSelfOf({ startedAt, sessions: () => index.sessions(), running: () => ws.running(), activeTurns: () => ws.activeTurns(), usage: () => usage.snapshot(), accounts });
    // 개요 게이미피케이션: the per-day 장애 / 해결 record beside the other per-host state (0600, atomic, 90 days).
    const hubHistory = createHubHistory({ file: path.join(cfg.configDir, 'hub-history.json'), seats: () => hubSelf().seats ?? [], inputs: async () => (hubControls ? hubControls.gameInputs() : null) });
    // SR PREVIEW: MSG's own rebuilt snapshot under ~/.local/state/ai-msg/sr-preview/ (scripts/sr/refresh-preview.ts, run by
    // hand) — 미검증 fold material only; the room's production file is never read from or written to by this.
    const tradingSr = createSrService({ fetchJson: fetchSrJson, preview: createSrPreviewReader({ home: cfg.home }) });
    // 타점: frozen setups + the crime-watch universe rotation (public data only), and the 4h prior-cycle profiles; both keep state beside SR's.
    // MSG_ENTRY_STATE_DIR moves every one of these files (a preview instance keeps its own and never touches the production state).
    const entryStateDir = process.env.MSG_ENTRY_STATE_DIR || path.join(cfg.home, '.local', 'state', 'ai-msg');
    // 공개 시세 IP 분산: public fapi GETs leave through AWS / Mac mini SOCKS tunnels first, this box last and capped (the
    // signed account reads keep this IP's minute); MSG_BINANCE_EGRESS=off → this box alone. The loopback relay lets the
    // lab's finder and the SR writer use the same hosts (MSG_BINANCE_RELAY_PORT, 0 = off).
    const linuxCap = Number(process.env.MSG_BINANCE_LINUX_CAP ?? NaN);
    // 공용 IP 예산 (NEXUS 와 같이): this box's IP calls ask ~/.local/state/binance-ip-budget/ first (MSG_IP_BUDGET_DIR; =off → the pool's own caps only)
    const budgetDir = process.env.MSG_IP_BUDGET_DIR;
    const ipBudget = budgetDir === 'off' ? undefined : createIpBudget({ ...(budgetDir ? { dir: budgetDir } : {}), legacyBanFile: path.join(entryStateDir, 'sr-ban-until.json') });
    // 공유 캔들 캐시 (hub/klineCache.ts): MSG_KLINE_CACHE_MAX_BARS total bars (default 1.2M ≈ 170 MB, 0 = off), MSG_KLINE_CACHE_ENTRY_BARS per symbol+interval (default 3000)
    const klineMax = Number(process.env.MSG_KLINE_CACHE_MAX_BARS ?? NaN), klineEntry = Number(process.env.MSG_KLINE_CACHE_ENTRY_BARS ?? NaN);
    const egress = createBinancePool({ hosts: hostsFromEnv(process.env.MSG_BINANCE_EGRESS), stateFile: path.join(entryStateDir, 'binance-egress.json'), cacheTtlMs: CACHE_TTL_MS, ...(klineMax >= 0 ? { klineMaxBars: klineMax } : {}), ...(klineEntry > 0 ? { klineEntryBars: klineEntry } : {}), ...(linuxCap >= 0 ? { linuxCap } : {}), ...(ipBudget ? { budget: ipBudget } : {}) });
    const relayPort = Number(process.env.MSG_BINANCE_RELAY_PORT ?? RELAY_PORT_DEFAULT);
    if (relayPort > 0) { const relay = startRelay(egress, relayPort); cleanup.push(() => relay.close()); }
    const binanceAccount = createBinanceAccountLive({ configDir: cfg.configDir, home: cfg.home, stateDir: entryStateDir, ip: egress });
    let paperbook: PaperbookService | null = null;
    const entryPlan = createEntryPlanService({
      stateDir: entryStateDir, fetchJson: poolFetchJson(egress, fetchEntryJson), egress: () => egress.status(),
      positions: () => binanceAccount.peek?.()?.data?.positions.map((p) => p.symbol.replace(/USDT$/, '')) ?? [],
      audit: (f) => paperbook?.auditOf(f),
    });
    entryPlan.start();
    // 모의장부 v2 (타점 카드 전용): its own folder <stateDir>/paperbook-entry-v2 (0600); reads copies of the frozen setups and
    // public 5m klines + funding through the same pool. No order path, no key; entry-frozen.json and the old books are never written.
    // 목표가 도달 시간 측정 줄: public 1m klines through the same pool (the shared IP budget), its own folder <stateDir>/paperbook-hittime
    const hitTime = createHitTimeService({ dir: path.join(entryStateDir, HITTIME_DIR), fetchJson: poolFetchJson(egress, fetchEntryJson) });
    hitTime.start();
    cleanup.push(() => hitTime.stop());
    // 기록 전용 btcDownShort 줄의 BTC 4h 봉 (오너 승인 2026-11-18 15:10): public klines through the same pool + a read-only look at
    // the shared IP budget before each read; its own folder <stateDir>/paperbook-btc4h (since_ms there). Only the scorecard reads it.
    const btc4h = createBtc4hService({ dir: path.join(entryStateDir, BTC4H_DIR), fetchJson: poolFetchJson(egress, fetchEntryJson), ...(ipBudget ? { budget: ipBudget } : {}) });
    btc4h.start();
    cleanup.push(() => btc4h.stop());
    paperbook = createPaperbookService({
      dir: path.join(entryStateDir, PAPERBOOK_DIR), fetchJson: poolFetchJson(egress, fetchEntryJson), cards: () => entryPlan.cards(), hitTime, btc4h,
      // 성적표 따라잡기가 끝나면 알림 한 번(웹푸시 + 텔레그램 운영 토픽): 결론 한 줄과 종가형 세 방식의 기대값
      onCatchUpDone: (sc) => { void push.sendAll(catchUpNotice(sc)).catch(() => {}); },
    });
    paperbook.start();
    cleanup.push(() => paperbook?.stop());
    // 타점 실시간 제안: 5m conditional proposals over the same universe (public GETs through the same pool; logs under <stateDir>/entry-proposals, 0600).
    const proposals = createProposalService({ stateDir: entryStateDir, fetchJson: poolFetchJson(egress, fetchEntryJson) });
    proposals.start();
    cleanup.push(() => proposals.stop());
    const entryCycle = createCycleService({ stateDir: entryStateDir, fetchJson: (url) => poolFetchJson(egress, fetchEntryJson)(url, 20_000) });
    const hubStatus = createHubStatus(liveHubDeps({ home: cfg.home, host: os.hostname(), configDir: cfg.configDir, ...(gameStudioDir ? { studioDir: gameStudioDir } : {}), self: hubSelf }), { history: hubHistory, hold: () => readHold(path.join(cfg.home, '.msg')) });
    const flowWatch = createFlowWatch({ pool: egress, file: path.join(cfg.configDir, 'flow-watch.json'), proposalsFile: path.join(cfg.configDir, 'predictions.jsonl'), universeFile: path.join(entryStateDir, 'entry-universe.json'), csrf: csrfFor(token) });
    cleanup.push(() => flowWatch.stop());
    // 정하실 일 ↔ 텔레그램 6344 거울: 개요와 같은 규칙으로 보내고, 승인함 상태가 바뀌면 같은 메시지를 고친다(push/TelegramDecideSync.ts).
    // 승인·보류 버튼은 MSG 전용 봇이 있을 때만 — 공용 알람 봇의 업데이트는 NEXUS 엔진이 읽는다.
    let tgDecide: TelegramDecideSync | null = null;
    const hubControls = process.env.DECK_HUB_CONTROLS === '0' ? null : createHubControlsLive({ home: cfg.home, markBadgesSeen: (ids) => hubHistory.markSeen(ids), tgSync: () => tgDecide?.status() ?? null, onApprovalChange: () => { void tgDecide?.tick(); }, token, usage: () => usage.snapshot(), hubStatus: () => hubStatus.status(), sessionOf: (cwd) => index.sessions().filter((s) => s.cwd === cwd && !s.archived).sort((a, b) => b.lastModified - a.lastModified)[0]?.sessionId ?? null });
    // ctl/state is slow to build cold (3~5 s under load): built once when the session list is complete.
    if (hubControls) void index.scanDone().then(() => hubControls.warmState());
    if (hubControls && process.env.MSG_TG_TOPICS !== '0') {
      tgDecide = new TelegramDecideSync({
        snapshot: () => hubControls.decideSnapshot(),
        approve: (id) => hubControls.approveFromTelegram(id),
        hold: (id) => hubControls.holdFromTelegram(id),
        unhold: (id) => hubControls.unholdFromTelegram(id),
        reject: (id) => hubControls.rejectFromTelegram(id),
        ask: (text) => hubControls.askFromTelegram(text),
        loop: (on) => hubControls.loopFromTelegram(on),
        mapFile: path.join(cfg.configDir, 'telegram-decide-map.json'),
        ledgerFile: path.join(cfg.configDir, 'telegram-topics.jsonl'),
        baseUrl: process.env.MSG_PUBLIC_URL ?? (dnsName ? `https://${dnsName}` : 'https://max-linuxserver.tail88e649.ts.net'),
      });
      tgDecide.start();
      const t = tgDecide;
      cleanup.push(() => t.stop());
    }
    // 리스크 자산 기록: 트레이딩 요약이 열려 있지 않아도 5분마다 한 점 (계정 캐시 읽기만 · 요청 제한이면 건너뜀). 표시 전용.
    const riskService = createRiskService({ account: binanceAccount, entry: entryPlan, stateDir: entryStateDir });
    cleanup.push(startRiskSampler(riskService));
    const hub = {
      status: hubStatus,
      // Read-only media the hub pages show (영상 renders, 게임 builds); see hub/files.ts for the allowlist.
      fileRoots: { video: path.join(cfg.home, 'engineering-shorts'), game: path.join(cfg.home, 'games'), qreports: quantReportRoot(cfg.repoRoot), ...(gameStudioDir ? studioFileRoots(cfg.home) : {}) },
      ...(gameStudioDir ? { pipelineDoc: path.join(cfg.repoRoot, 'docs', 'GAME_PIPELINE.md') } : {}),
      // Trading room SR zones (:8830 /api/sr), read once a minute, filtered per symbol server-side.
      sr: tradingSr,
      entryPlan,
      paperbook,
      proposals,
      // 융합 제안 랭킹: tr-fusion's ranking.json under <entryStateDir>/fusion (written by its own timer, read only here).
      fusion: createFusionRanking({ file: path.join(entryStateDir, 'fusion', 'ranking.json') }),
      // 이벤트 제안 (M2): tr-fusion's fusion-ev/events.json + the books in fusion/status.json (contract 02c8938) — score, reasons and verify state are tr-fusion's own, MSG only shows them.
      events: createEventProposals({ evDir: path.join(entryStateDir, 'fusion-ev'), fusionDir: path.join(entryStateDir, 'fusion'), preregDir: path.join(cfg.home, 'tr-fusion', 'prereg') }),
      entryCycle,
      // 실시간 플로우 감시: public streams through the same egress pool; the symbol list + levels live in <configDir>/flow-watch.json.
      flow: flowWatch,
      // 운전 역분해: ~/job-pump-casestudy read in place (never copied into config/state, never written).
      pump: createPumpCase({ root: path.join(cfg.home, 'job-pump-casestudy') }),
      // 운전 역분해 크라임 원장: ~/job-crime-driver-ledger read in place (never copied, never written).
      crime: createCrimeLedger({ root: path.join(cfg.home, 'job-crime-driver-ledger'), proposalsRoot: path.join(cfg.home, 'job-entry-live-proposals') }),
      // 내 바이낸스: read-only key from <configDir>/binance-readonly.env; nothing is read until the Trading room asks.
      binance: binanceAccount,
      // 리스크 바 · 권장 크기: 같은 계정 캐시 + 자산 시계열(risk-equity.json). 표시 전용.
      // 코어 홀드 출구 사다리 · FDV · 언락: 공개 시세(풀) + 기존 coinMeta; 계획 카드, 주문 없음.
      edgeVc: createEdgeVc({ account: binanceAccount, coins: createCoinMetaService({ http: coinMetaFetch, store: coinMetaFileStore() }), fetchJson: poolFetchJson(egress, fetchEntryJson), stateDir: entryStateDir }),
      risk: riskService,
      // 포지션 코칭: the same cached account view + public FDV (CoinGecko, allowlist) + public closed 4h candles + the SR snapshot.
      binanceCoach: await lap('바이낸스 코치', createBinanceCoachLive({ account: binanceAccount, sr: tradingSr, configDir: cfg.configDir, marketFetch: poolFetchLike(egress) })),
      lab: createLabService({ fetchJson: fetchLabJson }),
      // NEXUS 시스템 · AWS 수집기/노드: the manual producer's local sanitized snapshot (DECK_AWS_HEALTH_SNAPSHOT overrides the file); read-only, no SSH/S3.
      awsHealth: createAwsHealthService({ file: process.env.DECK_AWS_HEALTH_SNAPSHOT || DEFAULT_AWS_HEALTH_FILE(cfg.home) }),
      infra: createInfraHealthService({ ownFile: process.env.MSG_INFRA_FILE || DEFAULT_INFRA_OWN_FILE(cfg.home), quantDir: process.env.MSG_INFRA_QUANT_DIR || DEFAULT_INFRA_QUANT_DIR(cfg.home) }),
      // 트레이딩 요약 「SR · 켈리 페이퍼」: ~/jobs/sr-kelly-loop 저널 · 스냅샷 머리 · 연구 상태 파일을 읽기만 (SR_LOOP_DIR 로 폴더 변경 가능).
      srPaper: createSrPaperService({ loopDir: process.env.SR_LOOP_DIR || DEFAULT_SR_LOOP_DIR(cfg.home), opsDir: process.env.SR_OPS_DIR || DEFAULT_SR_OPS_DIR(cfg.home) }),
      // NEXUS 홈 「주장 검증」: verify_feed.py 의 판정 원장(VERIFY_FEED_DIR 이 있으면 그 폴더, 스크립트와 같은 규칙); 읽기만.
      verifyFeed: createVerifyFeedService({ dir: process.env.VERIFY_FEED_DIR || DEFAULT_VERIFY_FEED_DIR(cfg.home) }),
      // NEXUS 홈 「빗썸 펌핑 전조」: 워처 feed.json(BITHUMB_PREPUMP_DIR 이 있으면 그 폴더); 읽기만, 모의 기록만.
      bithumbPrepump: createPrepumpService({ dir: process.env.BITHUMB_PREPUMP_DIR || DEFAULT_PREPUMP_DIR(cfg.home) }),
      // NEXUS 「손실 큰손 입금」: 감지기가 쓰는 status.json(UW_STATUS_PATH 가 있으면 그 파일); 읽기만, 모의 거래만.
      underwater: createUnderwaterService({ file: process.env.UW_STATUS_PATH || DEFAULT_UNDERWATER_FILE(cfg.home) }),
      // NEXUS 「실거래 준비」: arbitrage-nexus 가 쓰는 점검표 · 입출금 상태 요약 · 모의 재실행 요약(LIVE_READY_* 로 바꿈); 읽기만.
      liveReady: createLiveReadyService({ files: (() => { const d = DEFAULT_LIVE_READY_FILES(cfg.home); return { checklist: process.env.LIVE_READY_CHECKLIST || d.checklist, venues: process.env.LIVE_READY_VENUES || d.venues, paper: process.env.LIVE_READY_PAPER || d.paper, recon: process.env.LIVE_READY_RECON || d.recon, latency: process.env.LIVE_READY_LATENCY || d.latency }; })() }),
      // 승인함 · 다음 작업 · 실행 관리 (~/.msg queues, ~/jobs); DECK_HUB_CONTROLS=0 leaves the hub read-only.
      ...(hubControls ? { controls: hubControls } : {}),
    };
    // The 개요 record must not depend on someone watching: a pass every 5 minutes keeps an unwatched day (and a 장애 that
    // came and went at night) in hub-history.json. It is the shared cached pass, so an open hub adds no extra work.
    const hubRecordTimer = setInterval(() => { hub.status.status().catch(() => undefined); }, 5 * 60 * 1000);
    hubRecordTimer.unref();
    cleanup.push(() => clearInterval(hubRecordTimer));
    // AWS health: keep the 1-min snapshot cache warm outside the request path (a local file read; nothing remote).
    const awsHealthTimer = setInterval(() => { hub.awsHealth.get().catch(() => undefined); }, 60 * 1000);
    awsHealthTimer.unref();
    cleanup.push(() => clearInterval(awsHealthTimer));
    // MSG mini (/mini, the lock-screen widget): read-only; the widget token file is made on its first use, never logged.
    const miniTracker = new MiniTracker();
    const mini = {
      status: createMiniStatus({ tracked: () => miniTracker.list(), running: () => ws.running(), usage: () => usage.snapshot(), accounts, hub: hub.status, titleOf: (sessionId) => (index.lookup(sessionId)?.title ?? index.codexOwned(store.codexEntries()).find((e) => e.sessionId === sessionId)?.title ?? store.get(sessionId)?.title) || null, home: cfg.home }),
      widgetToken: new WidgetTokenStore(path.join(cfg.configDir, 'widget-token')),
    };
    // 라이브 프로덕트 logos and first-screen pictures: served from ~/.msg/products-media, refreshed in the background
    const productsMedia = createProductsMedia({ root: mediaRoot(cfg.home) });
    const realHandler = createRequestHandler({ edition: parseEdition(process.env.MSG_EDITION), hub, replay: createMarketService(poolFetchLike(egress)), research: createResearchService(researchDir(cfg.home)), designRefs: createDesignRefsService(designRefsFile(cfg.home)), wiki: createWikiService(wikiDir(cfg.home)), blog: createBlogService(blogPaths(cfg.home)), artist: createArtistService(artistDir(cfg.home)), stable: createStableService(stablePaths(cfg.home)), products: createProductsService({ dir: productsDir(cfg.home), media: productsMedia }), productsMedia, productTabs: createProductTabsService(liveProductTabDeps(cfg.home)), org: createOrgService(orgDir(cfg.home), Date.now, path.join(cfg.home, '.msg', 'autopilot')), orgAct: { run: liveOrgActRunner({ root: orgDir(cfg.home) }), log: orgActLog(path.join(cfg.home, '.msg', 'msg-actions.log')) }, mini, guest, token, uiDir: cfg.uiDir, build: () => liveBuildId(cfg.uiDir), version: packageVersion(), usage, refreshUsage: createUsageRefresh({ codex: codexUsage, usage, claude: claudeUsage, gemini: geminiUsage, grok: grokPollers }), index, devOrigins: cfg.devOrigins, extraHosts, extraSessions: () => store.codexEntries(), attachments, home: cfg.home, onIndexChanged: () => { index.regroup(); notifyIndex(); }, pins, sessionIcons, memory, meta, search, files, commands, push: { notifier: push, store: pushSubs }, forks: runner, trash: runner, usageHistory, highlights: events, serverUpdate, setup, authLogin });
    const ws = attachWebSocket(servers, { guest, holders, grokHomes: cfg.grokBin ? cfg.grokHomes : null, build: () => liveBuildId(cfg.uiDir), token, devOrigins: cfg.devOrigins, runner, index, usage, store, extraHosts, codexAvailable: codex !== null, hermesAvailable: hermes !== null, accounts, geminiStatus, grokStatus, grokUnlock: () => grokEngineLock.unlock(), cwdRoots: cfg.cwdRoots, pins, sessionIcons, settings, notify: (m) => { push.notify(m); events.record(m); resume.observe(m); watch.observe(m); commander.observe(m); miniTracker.observe(m); }, onUserSend: (sessionId) => { watch.userSent(sessionId); commander.userIntervened(sessionId); }, commander, retryDue: (sessionId) => watch.retryDue(sessionId), attachments, meta, acceptedRefs: new AcceptedRefs(path.join(cfg.configDir, 'accepted-refs.json')), activityFile: path.join(cfg.configDir, 'activity.json'), tasks, pushTask: (p) => { void push.sendAll(p); }, setup: { needed: () => setupStore.needed() }, hub: hub.status, attention: process.env.MSG_HUB_ATTENTION === '1', overviewBoard: process.env.MSG_HUB_OVERVIEW_BOARD !== '0' });
    cleanup.push(() => ws.close());
    notifyIndex = () => ws.broadcastIndex();
    submitRetry = (r) => ws.submitRetry(r);
    serverSend = (r) => ws.submitServerSend(r);
    sessionBusy = (sessionId) => ws.isBusy(sessionId);
    broadcastAll = (m) => ws.broadcast(m);
    // 재시작 전 활성이던 사령탑은 재전송 없이 사람에게(§6) — 재시도 예약을 다시 걸기 전에.
    commander.restore(store.list());
    watch.rearm(store.list());
    const resumeTimer = setTimeout(() => {
      for (const e of resume.take()) {
        const ok = serverSend({ kind: 'retry', sessionId: e.sessionId, cwd: e.cwd, text: RESUME_TEXT, hop: 1 });
        console.log(`deck: 재시작으로 끊긴 세션 ${e.sessionId.slice(0, 8)} 이어서 진행 ${ok ? '시작' : '건너뜀(실행 중이거나 열 수 없음)'}`);
      }
    }, 15_000);
    resumeTimer.unref();
    cleanup.push(() => clearTimeout(resumeTimer));
    index.onChange = () => notifyIndex();
    notifyPermissionMode = (sessionId, mode) => ws.broadcast({ type: 'permission_mode', sessionId, mode });
    // §14.9-3: a tripped (or unlocked) Grok engine is shown in settings at once.
    const stopGrokLockWatch = grokEngineLock.onChange(() => ws.broadcast({ type: 'grok_status', grok: grokStatus() }));
    cleanup.push(stopGrokLockWatch);
    handler = realHandler;
    startIndexScan();

    console.log(`deck: 준비 완료 (프로세스 시작 후 ${Math.round(process.uptime() * 1000)}ms, 세션 목록은 이어서 읽는 중이면 0개로 보임) 세션 ${index.sessions().length}개 · 계정 ${accounts.all().map((a) => `${a}${accounts.isRetired(a) ? '(retired)' : ''}${accounts.isHome(a) ? '(home)' : ''}`).join(' ')} · 보호 계정 ${cfg.protectedAccount ?? '없음'} · 사용량 ${cfg.usageMode === 'cli' ? 'cli(턴 관측)' : `usage-deck ${cfg.deckUrl}`} · claude ${claudeLabel(cfg.claudeBin)} · codex ${cfg.codexBin ?? '없음'} · agy ${cfg.geminiBin ?? '없음'} · grok ${cfg.grokBin ?? '없음'}`);
    if (cfg.cwdRoots.length > 1) console.log(`deck: 새 세션 추가 허용 경로(DECK_EXTRA_CWD_ROOTS): ${cfg.cwdRoots.slice(1).join(', ')}`);
    for (const a of addresses) console.log(`deck: http://${a}:${port}`);
    if (dnsName) console.log(`deck: https://${dnsName}/ (tailscale serve 로 띄웠을 때 — 폰 앱·알림용)`);
    console.log(`deck: 로그인 토큰은 ${cfg.tokenFile} 에 있습니다 (내용은 출력하지 않음)`);
    events.recordServer('서버 시작');

    // SIGTERM / SIGUSR2 (`npm run restart`): drain, then exit for launchd to restart; SIGINT or a repeat: now.
    const shutdown = (reason: string) => {
      console.log(`deck: 종료 (${reason})`);
      stopGrokLockWatch(); ws.close(); watch.stop(); commander.dispose(); usage.stop(); codexUsage.stop(); claudeUsage?.stop(); geminiUsage?.stop(); usageHistory.stop(); attachments.stop(); stopBackupPruning(); clearInterval(transcriptPruneTimer); clearInterval(hubRecordTimer); for (const s of servers) s.close();
      // grokBilling.stop() aborts an in-progress billing probe; awaited below so shutdown does not race it (review item 5).
      // The permission bridge (unix socket + its temp dir) closes inside the same bounded wait as the event log.
      // The lock goes last: a new server may take the config dir only once this one has written everything.
      void flushThenExit(() => Promise.all([events.flush(), claude.close(), ...grokPollers().map((p) => p.stop())]).then(() => {}), () => { lock.release(); process.exit(0); });
    };
    restartCtl = installGracefulShutdown(process, ws, { maxMs: cfg.drainMaxMs, log: (m) => console.log(m), exit: shutdown, onDrain: () => events.recordServer('재시작 대기') });
    o.onListening?.({ port, addresses, tokenFile: cfg.tokenFile, tokenCreated, lockFile: lock.file });
  } catch (err) {
    // Whatever started is stopped in reverse order, so nothing keeps the process alive after the error.
    for (const stop of cleanup.reverse()) {
      try { stop(); } catch (e) { console.error('deck: 시작 실패 후 정리 중 오류', e instanceof Error ? e.message : e); }
    }
    await Promise.all(servers.map((s) => new Promise<void>((resolve) => { if (!s.listening) resolve(); else s.close(() => resolve()); })));
    lock.release();
    throw err;
  }
}

const claudeLabel = (b: ClaudeBin) => (b.ok ? `${b.version}${b.belowRecommended ? ` (${RECOMMENDED_CLAUDE_VERSION} 이상 권장)` : ''}` : b.reason === 'too_old' ? `${b.version} (너무 오래됨 — ${MIN_CLAUDE_VERSION} 이상 필요)` : '없음');
