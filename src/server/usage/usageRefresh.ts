/**
 * `/api/usage?refresh=1` (the header popover or the usage sheet opening): read every engine's usage again, not only
 * Codex's. Claude `/usage` per active account, Gemini's `/usage`, each Grok seat's billing — each one shared with a
 * poll already running and kept to a minimum gap, so opening and closing the panel does not spawn a CLI every time.
 * The request waits at most `waitMs`; reads still running go on and reach the UI over the socket. A failed read
 * keeps the old value and its real age (the pollers never stamp a time they did not read).
 */
export type UsageRefreshParts = {
  codex: { pollOnce(): Promise<unknown> };
  /** Re-ages the snapshot once the reads are in. */
  usage: { pollOnce(): Promise<void> };
  claude?: { refresh(minAgeMs: number): Promise<void> } | null;
  gemini?: { pollOnce(): Promise<void> } | null;
  grok?: () => Array<{ refresh(minGapMs: number): Promise<void> }>;
  now?: () => number;
  waitMs?: number;
  log?: (line: string) => void;
};

export const USAGE_REFRESH_GAP = { claudeMs: 60_000, geminiMs: 60_000, grokMs: 3 * 60_000 } as const;
const WAIT_MS = 12_000;

export function createUsageRefresh(p: UsageRefreshParts): () => Promise<void> {
  const now = p.now ?? Date.now;
  const log = p.log ?? ((line) => console.error(line));
  let geminiAt = Number.NEGATIVE_INFINITY;
  let geminiRun: Promise<void> | null = null;
  const gemini = (): Promise<void> => {
    if (!p.gemini) return Promise.resolve();
    if (geminiRun) return geminiRun;
    if (now() - geminiAt < USAGE_REFRESH_GAP.geminiMs) return Promise.resolve();
    geminiAt = now();
    geminiRun = p.gemini.pollOnce().finally(() => { geminiRun = null; });
    return geminiRun;
  };
  const quiet = (what: string, run: () => Promise<unknown>) => run().catch((e: unknown) => { log(`deck: 사용량 새로고침 (${what}) 실패 — ${e instanceof Error ? e.message : String(e)}`); });
  return async () => {
    const reads = Promise.all([
      quiet('codex', () => p.codex.pollOnce()),
      quiet('claude', () => p.claude?.refresh(USAGE_REFRESH_GAP.claudeMs) ?? Promise.resolve()),
      quiet('gemini', gemini),
      ...(p.grok?.() ?? []).map((g) => quiet('grok', () => g.refresh(USAGE_REFRESH_GAP.grokMs))),
    ]);
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([reads, new Promise<void>((r) => { timer = setTimeout(r, p.waitMs ?? WAIT_MS); timer.unref?.(); })]);
    clearTimeout(timer);
    await quiet('usage', () => p.usage.pollOnce());
  };
}
