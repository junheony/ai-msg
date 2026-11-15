/**
 * 화면 글자 (2026-11-15 전역 P0): what a collector writes for an agent — a file path, a mail address, a data-file key —
 * never reaches the owner's screen. `screenWords()` drops paths and addresses and says the keys in Korean, with the
 * particle after them fixed (`metrics 로` → `성과 기록으로`). The raw text stays in the API; only the display changes.
 */
import type { TabView } from '../../server/hub/controls/tabnext.types';
import { ownerText } from '../../shared/devtext';

/** Does the last syllable have a final consonant (받침)? Non-Hangul ends read as vowels. */
const hasBatchim = (word: string): boolean => {
  const c = word.charCodeAt(word.length - 1);
  return c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 !== 0;
};
const rieulEnd = (word: string): boolean => {
  const c = word.charCodeAt(word.length - 1);
  return c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 === 8;
};

/** The particle that fits after `word`. */
export function particle(word: string, p: string): string {
  const b = hasBatchim(word);
  switch (p) {
    case '을': case '를': return b ? '을' : '를';
    case '이': case '가': return b ? '이' : '가';
    case '은': case '는': return b ? '은' : '는';
    case '과': case '와': return b ? '과' : '와';
    case '으로': case '로': return b && !rieulEnd(word) ? '으로' : '로';
    default: return p;
  }
}

/** Data-file keys the loops write into their sentences → the Korean name of what they hold. */
const KEYS: Record<string, string> = {
  metrics: '성과 기록',
  lessons: '배운 점',
  references: '참고 곡 목록',
  concepts: '컨셉 목록',
  prompts: '프롬프트 목록',
};
const KEY_RE = new RegExp(`\\b(${Object.keys(KEYS).join('|')})\\b(\\s*(?:으로|로|을|를|이|가|은|는|과|와|에서|에|의|만)(?![가-힣]))?`, 'g');

const PATH = String.raw`(?:~|\/home\/[\w.-]+)\/[\w.\/-]*[\w-]`;
const RULES: [RegExp, string | ((...m: string[]) => string)][] = [
  // `(~/wiki/x.md)` / `(경로)` as an aside: drop it with the space before it
  [new RegExp(String.raw`\s*[(（]\s*\`?${PATH}\`?\s*[)）]`, 'g'), ''],
  // another job's folder doing something: "~/jobs/msg-x 이 보는 중" → "다른 작업이 보는 중"
  [new RegExp(String.raw`\`?(?:~|\/home\/[\w.-]+)\/jobs\/[\w.-]+\/?\`?\s*(?:이|가)?(?![가-힣])`, 'g'), '다른 작업이'],
  // a written document: "문서 `~/wiki/a.md` 작성" → "문서 작성"
  [new RegExp(String.raw`\s*\`?${PATH}\`?`, 'g'), ''],
  // mail addresses
  [/\s*[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, ''],
];

export function screenWords(text: string): string;
export function screenWords(text: string | null | undefined): string | null;
export function screenWords(text: string | null | undefined): string | null {
  if (text == null) return null;
  let s = text;
  for (const [re, to] of RULES) s = s.replace(re, to as string);
  s = s.replace(KEY_RE, (_m, key: string, tail?: string) => {
    const ko = KEYS[key]!;
    return tail ? `${ko}${particle(ko, tail.trim())}` : ko;
  });
  // tidy only where something was taken out
  // 개발자 글자 (2026-11-15): names, ids and codes the KEYS above do not know go through the shared layer
  return ownerText(s === text ? s : s.replace(/\s+([.,)])/g, '$1').replace(/\s{2,}/g, ' ').trim());
}

/** A tab's 다음 할 일 view with every sentence the screen shows run through screenWords (briefs stay raw: they go back to the server). */
export function screenTabView(v: TabView): TabView {
  const w = (t: string) => screenWords(t);
  return {
    ...v,
    now: w(v.now),
    recs: v.recs.map((r) => ({ ...r, title: w(r.title), why: w(r.why) })),
    auto: v.auto.map((r) => ({ ...r, title: w(r.title), why: w(r.why) })),
    timeline: v.timeline.map((t) => ({ ...t, text: w(t.text) })),
    pipe: v.pipe ? {
      ...v.pipe,
      note: screenWords(v.pipe.note),
      next: v.pipe.next ? { ...v.pipe.next, title: w(v.pipe.next.title), why: w(v.pipe.next.why) } : null,
      stages: v.pipe.stages.map((st) => ({ ...st, trigger: screenWords(st.trigger), human: screenWords(st.human) })),
    } : v.pipe,
  };
}
