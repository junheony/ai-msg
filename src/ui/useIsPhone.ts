import { useEffect, useState } from 'react';

/** D10: below this width the sidebar is a drawer and one pane is shown. */
export const PHONE_QUERY = '(max-width: 720px)';
/** R4 (2026-11-23): a tablet / small laptop — the session list is an overlay drawer too, the chat keeps the width. */
export const NARROW_QUERY = '(min-width: 721px) and (max-width: 1100px)';

function useMedia(query: string): boolean {
  const read = () => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(query).matches : false);
  const [on, setOn] = useState(read);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(query);
    const sync = () => setOn(mq.matches);
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, [query]);
  return on;
}

export function useIsPhone(): boolean {
  return useMedia(PHONE_QUERY);
}

export function useIsNarrow(): boolean {
  return useMedia(NARROW_QUERY);
}
