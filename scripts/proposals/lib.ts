import os from 'node:os';
import path from 'node:path';

/** Where the proposal feature keeps its files: <MSG_ENTRY_STATE_DIR | ~/.local/state/ai-msg>/entry-proposals (0600 files). */
export const stateDir = (): string => path.join(process.env.MSG_ENTRY_STATE_DIR || path.join(os.homedir(), '.local', 'state', 'ai-msg'), 'entry-proposals');
/** The collector's flow history starts 2026-07-27 20:40 KST; backtests never reach before the next midnight. */
export const DATA_START = Date.parse('2026-07-28T00:00:00+09:00');
export const kst = (ms: number): string => new Date(ms + 9 * 3_600_000).toISOString().slice(0, 16).replace('T', ' ');
export const f3 = (v: number): string => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(3)}`;
