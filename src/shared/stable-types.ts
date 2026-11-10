/** 스테이블 후원 탭 (GET /api/hub/stable): the product's own page, read from the wiki on every request. */
import type { LaunchItem } from './launch-checklist';

export const STABLE_STAGES = ['idea', 'design', 'build', 'test', 'launch'] as const;
export type StableStage = typeof STABLE_STAGES[number];

export interface StableEvent { when: string | null; text: string }
export interface StableSimilar { name: string; url: string | null; note: string | null }
export type StableFileState = 'ok' | 'missing' | 'invalid';
/** One answer to a 정하실 일 (the note's `<키> 후보: 답 | 근거 | 추천` lines): the button, its reason, the pick we suggest. */
export interface StableOption { label: string; hint: string | null; recommended: boolean }
/** Which 정하실 일 a candidate list answers: brand name, the country of the company, fee and coin/chain, when money starts. */
export const STABLE_CHOICE_KEYS = ['brand', 'entity', 'fee', 'start'] as const;
export type StableChoiceKey = typeof STABLE_CHOICE_KEYS[number];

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
  /** Candidate answers per 정하실 일 (empty until the note has them: 법인 후보 appear once the comparison ran). */
  choices: Record<StableChoiceKey, StableOption[]>;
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
