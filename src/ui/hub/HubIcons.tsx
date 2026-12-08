import type { HubIconName } from './modes';

const svg = { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;

const PATHS: Record<HubIconName, string> = {
  grid: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  flag: 'M5 21V4M5 4h11l-2 4 2 4H5',
  terminal: 'M4 5h16v14H4zM7 9l3 3-3 3M12 15h5',
  nodes: 'M12 5a2 2 0 1 0 0 .01M6 18a2 2 0 1 0 0 .01M18 18a2 2 0 1 0 0 .01M12 7v3M12 10l-5 6M12 10l5 6',
  candles: 'M7 4v3M7 15v5M5 7h4v8H5zM17 3v4M17 14v7M15 7h4v7h-4z',
  clapper: 'M4 9h16v11H4zM4 9l2-5h14l-2 5M9 4l-2 5M14 4l-2 5',
  gamepad: 'M7 8h10a4 4 0 0 1 4 4v2a3 3 0 0 1-5 2l-1-1H9l-1 1a3 3 0 0 1-5-2v-2a4 4 0 0 1 4-4zM8 11v3M6.5 12.5h3M15.5 12h.01M17.5 13.5h.01',
  wrench: 'M14 6a4 4 0 0 1 5 5l-8 8-3-3 8-8M4 20l3-3',
  updown: 'M8 20V5M5 8l3-3 3 3M16 4v15M13 16l3 3 3-3',
  bars: 'M4 20h16M7 17v-5M12 17V7M17 17v-8',
  palette: 'M12 3a9 9 0 1 0 0 18c1.2 0 2-.8 2-1.8 0-.6-.3-1-.6-1.4-.3-.4-.4-.7-.4-1.1 0-.9.7-1.7 1.7-1.7H17a4 4 0 0 0 4-4C21 6.5 17 3 12 3zM7.5 11.5h.01M10 7.5h.01M14.5 7.5h.01',
  book: 'M12 6c-2-1.5-5-2-8-2v15c3 0 6 .5 8 2 2-1.5 5-2 8-2V4c-3 0-6 .5-8 2zM12 6v15',
  growth: 'M3 20h18M5 16l5-5 3 3 6-7M15 7h4v4',
  bird: 'M21 6l-3 1a4 4 0 0 0-7 3v1C8 11 5 9 3 6c-1 4 0 8 4 10-1 1-3 1-4 1 2 2 5 3 8 3 7 0 11-6 11-11v-1l1-2',
  pen: 'M4 20l1-4L16 5l3 3L8 19l-4 1M14 7l3 3',
  note: 'M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM9 9l11-2',
  pulse: 'M3 12h4l2.5-6 5 12 2.5-6h4',
  coin: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM15 9.5c-.5-1-1.6-1.5-3-1.5-1.7 0-3 .8-3 2s1.3 1.7 3 2 3 .8 3 2-1.3 2-3 2c-1.4 0-2.5-.5-3-1.5M12 6.5V8M12 16v1.5',
  chart: 'M4 4v16h16M7 15l4-5 3 3 5-6M16 7h3v3',
  doc: 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6M9 8h2',
  flask: 'M9 3h6M10 3v6l-5.5 9.5A1.7 1.7 0 0 0 6 21h12a1.7 1.7 0 0 0 1.5-2.5L14 9V3M7.5 15h9',
};

export function HubIcon({ name, size = 16, className }: { name: HubIconName; size?: number; className?: string }) {
  return <svg {...svg} width={size} height={size} className={className}><path d={PATHS[name]} /></svg>;
}
export const ChevronDownIcon = () => <svg {...svg} width={14} height={14}><path d="M6 9l6 6 6-6" /></svg>;
export const ChevronRightIcon = () => <svg {...svg} width={14} height={14}><path d="M9 6l6 6-6 6" /></svg>;
export const CheckMarkIcon = () => <svg {...svg} width={14} height={14}><path d="M5 12l4 4 10-10" /></svg>;
export const ExternalIcon = () => <svg {...svg} width={14} height={14}><path d="M14 4h6v6M20 4l-9 9M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5" /></svg>;
/** 더 보기 메뉴: three dots. */
export const MoreIcon = () => <svg {...svg} width={16} height={16}><path d="M5 12h.01M12 12h.01M19 12h.01" strokeWidth={2.6} /></svg>;
export const ReloadIcon = () => <svg {...svg} width={14} height={14}><path d="M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5" /></svg>;

/** 개요 game marks: the streak flame, a medal, a locked medal, a check burst (해결). */
const GAME_PATHS = {
  flame: 'M12 3c1 3.5 5 5.5 5 10a5 5 0 0 1-10 0c0-2.2 1-3.6 2.2-4.8.3 1.6 1.1 2.6 2.3 3.1C11 8.6 11.3 5.6 12 3z',
  medal: 'M8 3l2.5 5M16 3l-2.5 5M12 21a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM12 12.5l1 2 2.2.3-1.6 1.5.4 2.2-2-1.1-2 1.1.4-2.2-1.6-1.5 2.2-.3z',
  lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3M12 15v2',
  burst: 'M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2M8.5 12l2.5 2.5 4.5-5',
} as const;
export type GameIconName = keyof typeof GAME_PATHS;
export function GameIcon({ name, size = 16 }: { name: GameIconName; size?: number }) {
  return <svg {...svg} width={size} height={size}><path d={GAME_PATHS[name]} /></svg>;
}
