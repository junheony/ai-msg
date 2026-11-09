import { lazy, Suspense, useState, type ComponentType } from 'react';
import { withChunkRetry } from './chunkReload';

export type LazyNamed<P> = ComponentType<P> & { preload: () => Promise<unknown> };

/**
 * Load a named export on first render so it stays out of the entry chunk. `preload()` fetches it ahead of time (on
 * idle); once loaded, it renders straight away instead of suspending — a suspended boundary is revealed on React's
 * ~300ms throttle, which was most of a first tab switch. A chunk the server no longer has (a tab left open across a
 * deploy) reloads the page once instead of breaking the view (chunkReload.ts); a failed load is not cached.
 */
export function lazyNamed<P extends object>(load: () => Promise<ComponentType<P>>): LazyNamed<P> {
  let loaded: ComponentType<P> | null = null;
  let pending: Promise<ComponentType<P>> | null = null;
  const guarded = withChunkRetry(load);
  const get = () => (pending ??= guarded().then((C) => (loaded = C), (err: unknown) => { pending = null; throw err; }));
  const Comp = lazy(() => get().then((C) => ({ default: C }))) as ComponentType<P>;
  function LazyBoundary(props: P) {
    // decided once per mount: switching paths later would remount the subtree and drop its state
    const [Direct] = useState(() => loaded);
    if (Direct) return <Direct {...props} />;
    return (
      <Suspense fallback={null}>
        <Comp {...props} />
      </Suspense>
    );
  }
  return Object.assign(LazyBoundary, { preload: () => get().catch(() => undefined) });
}

/** Run `fn` once the page is idle (after the first screen), or after `timeout` ms at the latest. */
export function whenIdle(fn: () => void, timeout = 2500): () => void {
  if (typeof window === 'undefined') return () => {};
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(fn, { timeout });
    return () => window.cancelIdleCallback(id);
  }
  const id = window.setTimeout(fn, 1200);
  return () => window.clearTimeout(id);
}
