/**
 * GET /api/hub/ctl/state behind a short cache (read-only, like the route): a value younger than `ttlMs` is served as is;
 * an older one starts a rebuild in the background and is served — marked `stale` with its age — when the rebuild takes
 * longer than `waitMs`. With no value yet, or right after a mutation (`invalidate`), the caller waits for the rebuild:
 * a decision the owner just made is never answered with the screen from before it. A failed rebuild keeps the last value.
 */
export type StaleMark = { stale?: { ageMs: number } };

export function createStateCache<T extends object>(load: () => Promise<T>, o: { ttlMs: number; waitMs: number; now?: () => number }) {
  const now = o.now ?? Date.now;
  let value: T | null = null;
  let at = 0;
  /** Bumped by `invalidate`; `built` is the one the current value was started at. */
  let version = 0;
  let built = -1;
  const dirty = () => built !== version;
  let running: Promise<T> | null = null;
  let runningAt = -1;

  const rebuild = (): Promise<T> => {
    if (running && runningAt === version) return running;
    // One started before the latest mutation: wait it out, then build again.
    if (running) return running.catch(() => undefined).then(() => rebuild());
    // A mutation that lands while this rebuild runs still needs the next one: the value is stamped with the version it started at.
    const started = version;
    const p = load().then((v) => {
      value = v;
      at = now();
      built = started;
      return v;
    });
    running = p;
    runningAt = started;
    void p.finally(() => { if (running === p) running = null; }).catch(() => undefined);
    return p;
  };

  async function get(): Promise<T & StaleMark> {
    if (value && !dirty() && now() - at < o.ttlMs) return value;
    const p = rebuild();
    if (!value || dirty()) return p;
    const last = value;
    const lastAt = at;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<null>((r) => { timer = setTimeout(() => r(null), o.waitMs); });
    try {
      const fresh = await Promise.race([p.catch(() => null), timeout]);
      return fresh ?? { ...last, stale: { ageMs: Math.max(0, now() - lastAt) } };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    get,
    /** After a mutation: the next `get` waits for a rebuild instead of serving the old value. */
    invalidate(): void { version++; },
  };
}
