/**
 * What the owner reads vs. what agents write for each other (owner, 2026-11-10: "난 기계가 아니잖아 너네끼리 써").
 * Job folders, branches, unit names, card ids, commit hashes, versions and English command lines are for agents: they
 * live under 자세히(에이전트용) or in a tooltip, never in a line on the screen. One list, used by the server's
 * humanizer (to reject a model's answer), the hub's display gate (`say`) and the screen-text tests.
 */
import { ALLOW, ownerText } from './devtext';

/** Brand and tool names the owner reads (devtext ALLOW: "yt-dlp", "DESIGN.md") are not agent tokens. */
const ALLOWED_RE = new RegExp(`(?<![\\w.-])(?:${[...ALLOW].map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\w-])`, 'g');
const unallowed = (text: string): string => text.replace(ALLOWED_RE, (m) => '\u0000'.repeat(m.length));

/** The owner's floor (BRIEF 2026-11-10 §3): any of these in a visible line fails the screen-text test. */
export const SCREEN_BAN = /\.(timer|service)\b|\d{8}T\d{6}|[a-z]+-[a-z]+-\d{8}|「/;

/** Every kind of agent token, each with what it is (for a test's failure message). */
export const AGENT_TOKENS: [string, RegExp][] = [
  ['banned', SCREEN_BAN],
  ['unit', /\b[\w@.-]+\.(?:timer|service|socket)\b/],
  ['file', /\b[\w.-]+\.(?:py|ts|tsx|mjs|js|sh|jsonl?|md|log|env|ya?ml|toml|csv|db)\b/],
  ['path', /(?:~|\/home)\/|(?:^|\s)\.{0,2}\/[a-z][\w.-]*(?:\/[\w./-]*)?/],
  ['stamp', /\b\d{8}T?\d{0,6}Z?\b|\b\d{8}\b/],
  ['branch', /\b(?:feat|fix|release|chore|polish|ui|hotfix|qa|triage|review|studio|wip)\/[\w./-]+/],
  ['slug', /\b[a-z][a-z0-9]*(?:[-_][a-z0-9]+){1,}\b/],
  ['hash', /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/],
  ['version', /\bv?\d+\.\d+\.\d+\b/],
  ['command', /\b(?:gh|git|npm|npx|pnpm|systemctl|sudo|python3?|bash|node|claude|codex|curl|ssh)\s+(?:[a-z][\w-]*|-{1,2}\w)/],
  ['id', /\bid\b\s*[:=]?\s*[A-Za-z0-9]{6,}/],
  // an English sentence: four lowercase words in a row (a capitalised name like "ROT SIGNAL visual overhaul" is not one)
  ['english', /\b[a-z]{2,}\s+[a-z]{2,}\s+[a-z]{2,}\s+[a-z]{2,}\b/],
];

const SCRUB_KINDS = ['unit', 'file', 'path', 'branch', 'slug', 'banned', 'stamp', 'hash', 'version', 'command', 'id', 'english'];
const SCRUB_ORDER = SCRUB_KINDS.map((k) => AGENT_TOKENS.find(([n]) => n === k)!);

/** The kinds of agent token in a line ([] = a line a person can read). */
export function agentTokens(text: string | null | undefined): string[] {
  if (!text) return [];
  const t = unallowed(text);
  return AGENT_TOKENS.filter(([, re]) => re.test(t)).map(([k]) => k);
}
export const isAgentText = (text: string | null | undefined): boolean => agentTokens(text).length > 0;

const HANGUL = /[가-힯]/g;

/**
 * The line with its agent tokens taken out, or null when what is left is not a sentence (fewer than four Hangul
 * letters, or still agent text). Parentheses holding a token go whole; "id …", "(「…」)" and the like go with them.
 */
export function scrubAgent(text: string | null | undefined): string | null {
  if (!text) return null;
  // the shared layer first: a name it knows is said, a key is gone, a name it drops takes its particle along
  // an aside that carries a token goes whole first, while its token still reads as one: "사후 승인(id 2026…)" → "사후 승인"
  const said = ownerText(text.replace(/\s*\([^()]*\)/g, (m) => (isAgentText(m) ? '' : m)));
  let t = said.replace(/[「」]/g, '');
  // allowed names held aside so the token rules below do not take them: "yt-dlp(공개 데이터)" stays
  const kept: string[] = [];
  t = t.replace(ALLOWED_RE, (m) => { kept.push(m); return `\u0001${kept.length - 1}\u0002`; });
  // an aside that carries a token goes whole: "사후 승인(id 2026…)" → "사후 승인"
  t = t.replace(/\s*\([^()]*\)/g, (m) => (isAgentText(m) ? '' : m));
  // whole names first (a unit, a file, a path, a branch, a slug), so no half of one is left: "failed-units-fix-2026…"
  for (const [, re] of SCRUB_ORDER) t = t.replace(new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`), ' ');
  t = t.replace(/\(\s*\)/g, '').replace(/\s+([,.·)])/g, '$1').replace(/([(·])\s+/g, '$1')
    .replace(/(?:^|\s)[·:—–-](?=\s|$)/g, ' ').replace(/\s{2,}/g, ' ').replace(/^[\s·,:—–-]+|[\s·,:—–-]+$/g, '').trim()
    // a particle left at the start once the name before it went: "는 BSC 공용 …" → "BSC 공용 …"
    .replace(/^(?:은|는|이|가|을|를|의|에|에서|로|으로|와|과)\s+/, '');
  t = t.replace(/\u0001(\d+)\u0002/g, (_m, i: string) => kept[Number(i)]!);
  if ((t.match(HANGUL) ?? []).length < 4 || isAgentText(t)) return null;
  return t;
}

/** When nothing readable is left: the tab's name and that the line is being written ("NEXUS 작업 정리 중"). */
export const pendingLine = (tab: string | null | undefined): string => `${tab ? `${tab} ` : ''}작업 정리 중`;

/** A line for the screen: as is when a person can read it, else scrubbed, else the tab's pending line. */
export function say(raw: string | null | undefined, tab?: string | null): string {
  // 개발자 글자 (2026-11-15): names, ids, paths and status codes are said in Korean or dropped first
  const text = raw ? ownerText(raw) : raw;
  if (text && !isAgentText(text)) return text;
  return scrubAgent(text) ?? pendingLine(tab);
}
/** As say(), but null instead of the pending line (for an optional second line). */
export const sayOrNull = (raw: string | null | undefined): string | null => { const text = raw ? ownerText(raw) : raw; return text && !isAgentText(text) ? text : scrubAgent(text); };
