/** 스테이블 후원 탭 (GET /api/hub/stable): the product's own page, read from the wiki on every request. */
import type { LaunchItem } from './launch-checklist';

export const STABLE_STAGES = ['idea', 'design', 'build', 'test', 'launch'] as const;
export type StableStage = typeof STABLE_STAGES[number];

export interface StableEvent { when: string | null; text: string }
export interface StableSimilar { name: string; url: string | null; note: string | null }
export type StableFileState = 'ok' | 'missing' | 'invalid';

export interface StableResponse {
  name: string | null;
  oneLine: string | null;
  stage: StableStage | null;
  status: string | null;
  /** How a donation moves, in plain words (one line each). */
  design: string[];
  recent: StableEvent[];
  blocked: string[];
  decisions: string[];
  similar: StableSimilar[];
  /** The code, when there is any: commit count and the last commit's time (no path, no subject). */
  code: { commits: number; lastAt: string | null } | null;
  goals: string[];
  launch: { items: LaunchItem[]; done: number; total: number } | null;
  /** The 자가 개선 루프's last goal check on this tab: when, and its `현재:` / `다음:` lines. */
  loop: { at: string | null; now: string | null; next: string | null } | null;
  productState: StableFileState;
  updatedAt: string | null;
}
