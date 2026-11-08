/** One read, repeated every `ms` while a loader is given; the data resets when the loader changes (a new symbol or TF). */
import { useEffect, useState } from 'react';

export interface Polled<T> { data: T | null; error: string | null; /** The read that produced `data` or `error` finished at (ms). */ at: number | null }
const EMPTY = { data: null, error: null, at: null };

export function usePolled<T>(loader: (() => Promise<T>) | null, ms: number): Polled<T> {
  const [state, setState] = useState<Polled<T>>(EMPTY);
  useEffect(() => {
    setState(EMPTY);
    if (!loader) return;
    let alive = true, timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try { const data = await loader(); if (alive) setState({ data, error: null, at: Date.now() }); }
      catch (e: unknown) { if (alive) setState((s) => ({ data: s.data, error: e instanceof Error ? e.message : String(e), at: Date.now() })); }
      finally { if (alive && ms > 0) timer = setTimeout(() => { void poll(); }, ms); }
    };
    void poll();
    return () => { alive = false; clearTimeout(timer); };
  }, [loader, ms]);
  return state;
}
