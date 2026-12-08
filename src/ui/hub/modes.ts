import { isModeShown } from '../../shared/edition';
import { serverTabKey } from '../../shared/tab-key';
import type { HubModeId, HubState } from '../../shared/hub-types';
import { getEdition, tr } from '../locale';
import { attentionOn } from '../features';

/**
 * The rail's entries: the 개요, 확인 필요 (what only the owner can move now), the nine modes, 라이브 프로덕트, 리서치 and 디자인 갤러리 (pages with no hub status). `msg` is the terminal (the existing
 * app, untouched). `lab` (the old 연구소 entry) is no longer in the rail: its pages live inside the Trading room as the
 * 연구소 views, and the key is kept only so old links and a kept choice land there (`legacyMode`).
 */
export type HubModeKey = 'home' | 'attn' | 'blog' | 'artist' | 'stable' | 'payback' | 'stock' | 'products' | 'research' | 'design' | 'wiki' | 'x' | 'telegram' | HubModeId;
export type LegacyHubModeKey = 'lab' | 'yapping';
export type HubIconName = 'grid' | 'terminal' | 'nodes' | 'candles' | 'clapper' | 'gamepad' | 'wrench' | 'updown' | 'bars' | 'bird' | 'growth' | 'book' | 'palette' | 'flask' | 'pen' | 'flag' | 'note' | 'coin' | 'pulse' | 'chart' | 'doc';

export interface HubModeDef { id: HubModeKey; label: string; short: string; icon: HubIconName }

export const HUB_MODES: readonly HubModeDef[] = [
  { id: 'home', label: '개요', short: '개요', icon: 'grid' },
  { id: 'attn', label: '확인 필요', short: '확인 필요', icon: 'flag' },
  { id: 'msg', label: 'MSG 터미널', short: '터미널', icon: 'terminal' },
  { id: 'quant', label: 'QUANT', short: 'QUANT', icon: 'bars' },
  { id: 'nexus', label: 'NEXUS', short: 'NEXUS', icon: 'nodes' },
  { id: 'ops', label: 'OPS · 펍덱', short: 'OPS', icon: 'wrench' },
  { id: 'trading', label: 'Trading Room', short: '트레이딩', icon: 'candles' },
  { id: 'video', label: '영상 스튜디오', short: '영상', icon: 'clapper' },
  { id: 'game', label: '게임 스튜디오', short: '게임', icon: 'gamepad' },
  { id: 'products', label: '라이브 프로덕트', short: '프로덕트', icon: 'pulse' },
  { id: 'updown', label: 'UPDOWN', short: 'UPDOWN', icon: 'updown' },
  { id: 'x', label: 'X', short: 'X', icon: 'growth' },
  { id: 'telegram', label: 'Telegram', short: 'Telegram', icon: 'growth' },
  { id: 'blog', label: '블로그 자동화', short: '블로그', icon: 'pen' },
  { id: 'artist', label: 'AI 아티스트 (Suno 작곡)', short: 'AI 아티스트', icon: 'note' },
  { id: 'stable', label: '스테이블 후원', short: '스테이블', icon: 'coin' },
  { id: 'payback', label: 'Payback', short: 'Payback', icon: 'coin' },
  { id: 'stock', label: 'Stock Terminal', short: 'Stock', icon: 'chart' },
  { id: 'research', label: '리서치', short: '리서치', icon: 'book' },
  { id: 'design', label: '디자인 갤러리', short: '디자인', icon: 'palette' },
  { id: 'wiki', label: '위키', short: '위키', icon: 'doc' },
];

/** Where a retired rail entry opens now: the Trading room, on its 연구소 view (the gateway's front page). */
export const LEGACY_MODES: Record<LegacyHubModeKey, { mode: HubModeKey; hash: string | null }> = { lab: { mode: 'trading', hash: '#lab=home' }, yapping: { mode: 'x', hash: null } };
export const isLegacyHubModeKey = (v: unknown): v is LegacyHubModeKey => typeof v === 'string' && Object.prototype.hasOwnProperty.call(LEGACY_MODES, v);
/** The mode a stored or linked key opens: itself, a retired key's new home, or null for anything else. */
export function resolveHubMode(v: unknown): { mode: HubModeKey; hash: string | null } | null {
  if (isHubModeKey(v)) return { mode: v, hash: null };
  if (isLegacyHubModeKey(v)) return { mode: LEGACY_MODES[v].mode, hash: LEGACY_MODES[v].hash };
  return null;
}

export const HUB_MODE_KEY = 'deck.hubMode';
export const DEFAULT_HUB_MODE: HubModeKey = 'msg';

export function isHubModeKey(v: unknown): v is HubModeKey {
  return typeof v === 'string' && HUB_MODES.some((m) => m.id === v);
}
export function modeDef(id: HubModeKey): HubModeDef {
  return HUB_MODES.find((m) => m.id === id) ?? (id === 'yapping' ? HUB_MODES.find((m) => m.id === 'x')! : HUB_MODES.find((m) => m.id === 'msg')!);
}
/**
 * The server's key for a tab: both 「X」 and 「Telegram」 read the one `yapping` mode (goals, approvals, controls and status use it).
 * 확인 필요 is a view over the 개요's feeds, not a working tab: its loop and goal are the 개요's.
 */
export const serverModeId = (id: string): string => (id === 'attn' ? 'home' : serverTabKey(id));
/** A tab or server key as a person reads it (the retired `yapping` key reads as both new tabs). */
export const modeLabel = (id: string): string => (id === 'yapping' ? 'X · Telegram' : HUB_MODES.find((m) => m.id === id)?.label ?? id);
/** The entries this edition shows (the sale edition leaves out the Korean-exchange trading tabs). */
export const shownModes = (): readonly HubModeDef[] => HUB_MODES.filter((m) => isModeVisible(m.id));
/** 확인 필요 sits behind its flag (features.ts attentionOn): off, the rail and the switcher are exactly as before it. */
export const isModeVisible = (id: string): boolean => (id !== 'attn' || attentionOn()) && isModeShown(getEdition(), id);
/** A mode's name as the current language reads it. */
export const modeName = (m: Pick<HubModeDef, 'label'>): string => tr(m.label);
export const modeShort = (m: Pick<HubModeDef, 'short'>): string => tr(m.short);
/** Entries that take no ⌘ digit, so the ten digits keep their tabs (확인 필요 · 라이브 프로덕트 · Payback · Stock Terminal came in after them). */
const NO_DIGIT: ReadonlySet<HubModeKey> = new Set(['attn', 'products', 'payback', 'stock']);
const digitModes = (): readonly HubModeDef[] => shownModes().filter((m) => !NO_DIGIT.has(m.id));
/** ⌘1 … ⌘9 → the first nine numbered entries; ⌘0 → the tenth (X). */
export function modeAt(digit: number): HubModeKey | null {
  return digitModes()[digit === 0 ? 9 : digit - 1]?.id ?? null;
}
/** The digit an entry is opened with, or null (past the tenth, or an entry that takes none). */
export function digitFor(id: HubModeKey): number | null {
  const i = digitModes().findIndex((m) => m.id === id);
  return i < 0 ? null : modeDigit(i);
}
/** The digit shown next to the nth entry (index 9 is ⌘0); the digits run out after the tenth. */
export function modeDigit(index: number): number | null {
  return index < 10 ? (index + 1) % 10 : null;
}

/** The last mode this browser was in; the shell when none was kept (or storage is unavailable). */
export function readHubMode(): HubModeKey {
  try {
    const v = localStorage.getItem(HUB_MODE_KEY);
    const m = resolveHubMode(v)?.mode ?? DEFAULT_HUB_MODE;
    return isModeVisible(m) ? m : DEFAULT_HUB_MODE;
  } catch { return DEFAULT_HUB_MODE; }
}
export function writeHubMode(mode: HubModeKey): void {
  try { localStorage.setItem(HUB_MODE_KEY, mode); } catch { /* storage unavailable: not kept */ }
}

const STATE_KO: Record<HubState, string> = { ok: '정상', warn: '주의', down: '장애', idle: '대기', unknown: '미확인' };
/** State words in the current language (read on use, so a language switch shows at once). */
export const STATE_LABEL = new Proxy(STATE_KO, { get: (t, k) => (typeof k === 'string' && k in t ? tr(t[k as HubState]) : undefined) });
/** The CSS class behind a state (down → bad, like alert levels). */
export const stateClass = (s: HubState): string => (s === 'down' ? 'bad' : s);
