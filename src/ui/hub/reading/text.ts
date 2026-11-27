/** Small Korean helpers shared by the 읽을거리 index screens. */

/** 받침이 있으면 `withFinal`, 없으면 `without` (이/가, 은/는, 으로/로 …). A non-Hangul last letter reads as 받침 없음. */
export function josa(word: string, withFinal: string, without: string): string {
  const last = word.trim().slice(-1);
  const code = last.charCodeAt(0) - 0xac00;
  if (code < 0 || code > 11171) return without;
  return code % 28 === 0 ? without : withFinal;
}

/** 2026-11-23 → 11월 23일 (the year only when it is not this year). */
export function koDate(iso: string, now = new Date()): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  const [, y, mo, d] = m;
  return `${Number(y) !== now.getFullYear() ? `${y}년 ` : ''}${Number(mo)}월 ${Number(d)}일`;
}

/** A tag as read: "AI Infra / IPO" → "AI Infra·IPO", "pre-IPO-perp-arb" → "pre IPO perp arb". */
export const tagText = (tag: string): string => tag.replace(/\s*\/\s*/g, '·').replace(/(?<=\w)-(?=\w)/g, ' ');
