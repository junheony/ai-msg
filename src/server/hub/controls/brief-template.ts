/**
 * The five parts of every automatic BRIEF (wiki work/brief-template.md, owner 2026-12-07): 목표(+이유) · 맥락(먼저 읽을
 * 파일) · 완료 기준 · 피할 것 · 검수. Generators fill the parts with what they already said — no new prose — so a brief
 * does not get longer. Design briefs state results and constraints only (no layout or colour orders); that stays with
 * `designerFooter` in jobs.ts.
 */
export interface BriefParts { goal: string[]; context: string[]; done: string[]; avoid: string[]; check: string[] }

export const BRIEF_HEADS = ['## 목표', '## 맥락', '## 완료 기준', '## 피할 것', '## 검수'] as const;

/** The five headed parts, in order; an empty part reads `- 없음` so the shape never changes. */
export function briefSections(p: BriefParts): string[] {
  const parts = [p.goal, p.context, p.done, p.avoid, p.check];
  return BRIEF_HEADS.flatMap((h, i) => [h, ...(parts[i]!.some((l) => l.trim()) ? parts[i]! : ['- 없음']), '']);
}

/** True when `brief` has the five heads in this order (used by tests and the dry run). */
export function followsBriefTemplate(brief: string): boolean {
  let at = -1;
  for (const h of BRIEF_HEADS) {
    const i = brief.indexOf(`\n${h}\n`, at + 1);
    if (i < 0) return false;
    at = i;
  }
  return true;
}
