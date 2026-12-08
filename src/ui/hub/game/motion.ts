/**
 * 게이미피케이션 모션의 공통 부분 (스펙 M1~M14): 숫자 올라감(M1)은 rAF, 하루 1회 표시(M2·M4)는 localStorage 에만 남긴다
 * (보이는 연출 여부일 뿐 기록이 아니다 — 업적 본 기록은 서버). 모션 줄임이면 모든 것이 최종 값으로 바로 간다.
 */
import { useEffect, useRef, useState } from 'react';
import { kstDay } from '../../../shared/hub-game';

export const EASE = 'cubic-bezier(.2, .8, .2, 1)';
/** The same curve as EASE, for the rAF counter (ease-out quart: close enough that the figure and the arc finish together). */
export const easeOut = (t: number): number => 1 - (1 - t) ** 4;

export function reducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Counts up to `target` in `ms` (M1); null stays null. Reduced motion / no rAF: the target at once. */
export function useCountUp(target: number | null, ms = 900): number | null {
  const [n, setN] = useState<number | null>(() => (target === null || reducedMotion() || typeof requestAnimationFrame !== 'function' ? target : 0));
  const from = useRef<number>(0);
  useEffect(() => {
    if (target === null) { setN(null); return; }
    if (reducedMotion() || typeof requestAnimationFrame !== 'function') { setN(target); from.current = target; return; }
    const start = from.current, t0 = performance.now();
    let raf = 0;
    const tick = (t: number) => {
      // a rAF stamp is the frame start and can be earlier than t0: k < 0 drew "-6%" in the OPS ring
      const k = Math.max(0, Math.min(1, (t - t0) / ms));
      const v = start + (target - start) * easeOut(k);
      // a whole-number target never shows a fraction mid-count: "29.1419167712" wrapped into a stack of digits in the 56px ring
      setN(Number.isInteger(target) ? Math.round(v) : v);
      from.current = v;
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return n;
}

/** True the first time `key` is asked today (KST), false afterwards; storage that cannot be read counts as "already shown". */
export function firstTodayOnce(key: string, now = Date.now()): boolean {
  try {
    const day = kstDay(now);
    const k = `msg.gx.${key}`;
    if (window.localStorage.getItem(k) === day) return false;
    window.localStorage.setItem(k, day);
    return true;
  } catch { return false; }
}

/** Flips true shortly after mount so a CSS transition has a "from" state to run from (arcs, bars); instantly true under reduced motion. */
export function useGrown(delay = 30): boolean {
  const [on, setOn] = useState(() => reducedMotion());
  useEffect(() => {
    if (on) return;
    const t = setTimeout(() => setOn(true), delay);
    return () => clearTimeout(t);
  }, [on, delay]);
  return on;
}

/** M12: a skeleton shows only when the wait passes 300 ms; a fast answer never flashes one. */
export function useDelayedFlag(pending: boolean, ms = 300): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!pending) { setOn(false); return; }
    const t = setTimeout(() => setOn(true), ms);
    return () => clearTimeout(t);
  }, [pending, ms]);
  return on;
}
