/**
 * 입력이 같으면 워커를 띄우지 않는 게이트 (2026-12-07, 토큰 절감): a recurring job (목표 실행, 담당 점검) is asked again every
 * tick; when its inputs hash to what the last run saw, and that run said it changed nothing and found nothing wrong, another
 * worker only re-reads the same files. Everything else still runs: a changed input, an anomaly (an open `down` alert, a run that
 * blocked or has no REPORT, a REPORT that names a finding), a missing fingerprint, or a fingerprint older than the TTL (the world
 * outside the files moves too). Pure; loop.ts keeps the state and writes the `skipped-unchanged` decision.
 */
import { createHash } from 'node:crypto';

export interface GateRecord { /** input fingerprint of the run this record describes */ fp: string; at: string }

export const GATE_TTL_H = 24;

/** Stable short hash of the inputs (strings, numbers such as an mtime or a count; null = absent). */
export function fingerprint(parts: readonly (string | number | null | undefined)[]): string {
  const h = createHash('sha256');
  for (const p of parts) h.update(`${p ?? '∅'}\u0000`);
  return h.digest('hex').slice(0, 16);
}

const NO_CHANGE = /(?:변경|변화|이상|문제|새로\s*한\s*일|새\s*산출물|바뀐\s*(?:것|점))\s*(?:은\s*|이\s*|가\s*)?(?:전혀\s*)?(?:없|0(?!\d))|\bno (?:changes?|issues?|anomal)|nothing (?:changed|to do)|이전과 같음|그대로 정상/i;
const FINDING = /BLOCKED|막힘|이상\s*(?:발견|있음|감지)|경고\s*[1-9]|실패\s*[1-9]|새로\s*(?:발견|생김)|(?:down|장애)\b|승인 대기|오너 판단|고장/i;

/** The REPORT's top says nothing changed and nothing is wrong. Null (no report) is never "no change". */
export function reportNoChange(report: string | null): boolean {
  if (!report) return false;
  const top = report.split('\n').slice(0, 30).join('\n');
  if (/STATUS:\s*BLOCKED/i.test(report) || !/STATUS:\s*DONE/i.test(report)) return false;
  return NO_CHANGE.test(top) && !FINDING.test(top.replace(NO_CHANGE, ''));
}

export interface GateInput {
  enabled: boolean;
  /** fingerprint of today's inputs */
  fp: string;
  /** what the last run of this key saw (null: never) */
  prev: GateRecord | null;
  /** the last run ended (not still running) and its REPORT text; null report = none */
  prevEnded: boolean;
  prevStatus: 'done' | 'blocked' | 'none';
  prevReport: string | null;
  /** an open alert that is down / a fault the inputs point to: always run */
  anomaly: boolean;
  nowMs: number;
  ttlH?: number;
}
export interface GateResult { skip: boolean; why: string }

export function gateUnchanged(g: GateInput): GateResult {
  if (!g.enabled) return { skip: false, why: '게이트 꺼짐' };
  if (g.anomaly) return { skip: false, why: '이상 신호 있음 → 실행' };
  if (!g.prev) return { skip: false, why: '지난 지문 없음 → 실행' };
  if (g.prev.fp !== g.fp) return { skip: false, why: '입력이 바뀜 → 실행' };
  if (!g.prevEnded || g.prevStatus !== 'done' || g.prevReport === null) return { skip: false, why: '지난 실행이 정상 보고로 끝나지 않음 → 실행' };
  if (!reportNoChange(g.prevReport)) return { skip: false, why: '지난 보고에 변경·발견이 있음 → 실행' };
  const age = g.nowMs - Date.parse(g.prev.at);
  if (!(age >= 0 && age < (g.ttlH ?? GATE_TTL_H) * 3600_000)) return { skip: false, why: `지난 실행이 ${g.ttlH ?? GATE_TTL_H}시간 넘음 → 다시 확인` };
  return { skip: true, why: `입력이 지난 실행(${g.prev.at.slice(5, 16).replace('T', ' ')})과 같고 그때 변화·이상 없음 → 건너뜀` };
}
