import { useEffect, useState } from 'react';
import type { InfraView } from '../../shared/infra-health';

const POLL_MS = 60_000;
/** 첫 읽기가 실패하면 1분 폴링을 기다리지 않고 금방 다시 읽는다 (5초 → 10초 → 20초, 그 뒤 1분). */
const RETRY_MS = [5_000, 10_000, 20_000];
/** 한 번의 읽기 제한. 서버 부하가 높을 때 7초로는 첫 읽기가 끊겼다 (12/8 22:10). */
const TIMEOUT_MS = 20_000;
const LAST_KEY = 'msg.infra.lastGood';

/** 개요 인프라 상태판 (GET /api/hub/infra). null = not read (no route, bad answer, or the hub is not this build). */
export async function fetchInfra(): Promise<InfraView | null> {
  if (typeof fetch !== 'function') return null;
  try {
    const r = await fetch('/api/hub/infra', { method: 'GET', credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: 'application/json' } });
    if (!r.ok) return null;
    const b = await r.json() as Partial<InfraView> | null;
    return b && Array.isArray(b.devices) && b.tailnet && Array.isArray(b.tailnet.devices) ? b as InfraView : null;
  } catch { return null; }
}

/** 마지막으로 읽은 실측 (이 브라우저). 새로 못 읽어도 빈 카드 대신 이 값을 "N분 전"과 같이 보여 준다. */
export function loadLastGood(): InfraView | null {
  try {
    const s = typeof localStorage !== 'undefined' ? localStorage.getItem(LAST_KEY) : null;
    if (!s) return null;
    const b = JSON.parse(s) as Partial<InfraView> | null;
    return b && Array.isArray(b.devices) && b.tailnet && Array.isArray(b.tailnet.devices) ? b as InfraView : null;
  } catch { return null; }
}
function saveLastGood(v: InfraView): void {
  try { localStorage.setItem(LAST_KEY, JSON.stringify(v)); } catch { /* private mode, quota */ }
}

export interface InfraState {
  view: InfraView | null | undefined;
  /** Reads again now (the 다시 읽기 button). */ retry: () => void;
  /** When the last read was tried (ms), null before the first. */ attemptAt: number | null;
  /** 마지막 읽기가 실패해서 지난 값을 보여 주는 중 */
  failed: boolean;
}

/** The board's data, polled every minute. undefined until the first answer, null = could not read and no earlier value. */
export function useInfraState(): InfraState {
  const [v, setV] = useState<InfraView | null | undefined>(undefined);
  const [attemptAt, setAt] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    let timer: number | undefined;
    let fails = 0;
    const pull = () => {
      setAt(Date.now());
      void fetchInfra().then((x) => {
        if (!live) return;
        if (x) {
          fails = 0;
          saveLastGood(x);
          setV(x);
          setFailed(false);
          timer = window.setTimeout(pull, POLL_MS);
        } else {
          setV((prev) => prev ?? loadLastGood() ?? null);
          setFailed(true);
          const wait = RETRY_MS[Math.min(fails, RETRY_MS.length - 1)]!;
          fails++;
          timer = window.setTimeout(pull, wait);
        }
      });
    };
    pull();
    return () => { live = false; if (timer !== undefined) window.clearTimeout(timer); };
  }, [tick]);
  return { view: v, retry: () => setTick((t) => t + 1), attemptAt, failed };
}

export function useInfra(): InfraView | null | undefined { return useInfraState().view; }
