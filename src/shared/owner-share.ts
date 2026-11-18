/**
 * 한눈에 > 오너 결정 필요 (owner 2026-11-15 04:33 "좀 모아서 줘봐"): which open approval cards only the owner can decide.
 * Only six kinds are the owner's — a login, real trading, a key, a delete, a deploy (or a service restart), a merge.
 * Everything else is work an agent can carry on with, so the 개요 only counts it. Shared by the server (머지 승인) and
 * the 개요, so the headline number and the list read the same rule.
 */

export const OWNER_SHARES = ['실거래', '키', '로그인', '삭제', '배포', '머지'] as const;
export type OwnerShare = (typeof OWNER_SHARES)[number];

/** Weightiest first: a card that asks for both a merge and going live is a 실거래 card. */
const RULES: { share: OwnerShare; re: RegExp }[] = [
  { share: '실거래', re: /실거래(?!\s*(?:비교|기록|데이터|결과|대비|내역|와|과|에서))|실전(?!\s*(?:비교|기록|데이터|결과|대비))|실주문|라이브\s*(?:전환|매매|주문|켜|결정)|\bgo[\s_-]*live\b|\blive\b(?!\s*(?:monitor|재촬영|preview))|\bIOC\b[^\n]*\blive\b|\barm(?:ed|ing)?\b|무장/i },
  { share: '키', re: /(?:API|비밀|개인|거래소|지갑)\s*키|\b(?:api|secret|private|signing)[\s_-]*keys?\b|\bkeys?[\s_-]*(?:rotat\w*|swap|change)\b|시크릿|\bsecret\b|\bmnemonic\b|\bseed[\s_-]*phrase\b/i },
  { share: '로그인', re: /로그인|\blog[\s-]?in\b|계정|\baccount\b|\bsudo\b|\bssh(?:d)?\b|password|비밀번호|2FA|OTP|인증\s*(?:코드|번호)/i },
  { share: '삭제', re: /삭제|지우기|지워|\bdelet\w*|\bremov\w*|\bpurge\b|\bclean[\s-]?up\b|디스크\s*정리|프린터\s*정리/i },
  { share: '배포', re: /배포|\bdeploy\w*|재시작|\brestart\w*|\breload\b|타이머\s*설치|\binstall\b[^\n]*\btimers?\b/i },
  { share: '머지', re: /머지|병합|합치기|\bmerg(?:e|es|ed|ing)\b|\bPR\b/i },
];

export interface ShareInput { kind?: string; title: string; humanTitle?: string | null; detail?: string | null }

/** The owner's share of a card, or null when an agent can carry it on (the 개요 only counts those). */
export function ownerShareOf(a: ShareInput): OwnerShare | null {
  if (a.kind === 'deploy') return shareOfText(a) ?? '배포';
  const own = shareOfText(a);
  if (own) return own;
  return a.kind === 'pr-merge' ? '머지' : null;
}

/**
 * What the card's result is — the share its 개요 line, 결과 한 줄 and headline name (X 팁 2026-11-18,
 * https://x.com/RyanJLevy/status/2121996206138355842 "gate only where there is a consequence"). Same as `ownerShareOf`
 * but for one case: a merge whose only trading word sits inside a name (a branch, a path, a slug — 「머지 대기 4.3시간:
 * feat/live-rail-1116」) merges code, it does not send an order, so its result is 머지. Who decides is still
 * `ownerShareOf` (decide-rule.ts gates on it); a card with trading words outside a name, or that is not a merge, stays
 * 실거래 — unsure stays the weighty side.
 */
export function resultShareOf(a: ShareInput): OwnerShare | null {
  const gate = ownerShareOf(a);
  if (gate !== '실거래') return gate;
  const own = shareOfText(a, true);
  return own === '머지' || (!own && a.kind === 'pr-merge') ? '머지' : gate;
}

/** A branch, a path, a slug or a snake_case id — a name, not words (「go-live」 is words). */
const NAME = /\S*[/\\]\S*|\b(?!go-live\b)[a-z0-9]+(?:[-_][a-z0-9]+)+\b/gi;

function shareOfText(a: ShareInput, dropNames = false): OwnerShare | null {
  // the title says what is asked; the detail's first lines only back it up (a long detail names many things in passing)
  let text = plain(`${a.title}\n${a.humanTitle ?? ''}`);
  if (dropNames) text = text.replace(NAME, ' ');
  for (const r of RULES) if (r.re.test(text)) return r.share;
  return null;
}

/** Drop what a title says it will *not* do ("(no restart)", "배포 금지") and the inbox's "(merged 4 cards)" note. */
function plain(text: string): string {
  return text
    .replace(/\(merged \d+ cards?\)/gi, ' ')
    .replace(/\b(?:no|without|not|never|don'?t|do not)\s+[\w-]+/gi, ' ')
    .replace(/\S+\s*(?:금지|안\s*함|하지\s*말\S*|없이)/g, ' ');
}

/** A branch as git takes it — never an option (`-…`) or a range. */
export const BRANCH_RE = /^[A-Za-z0-9][A-Za-z0-9._/@-]{0,119}$/;

/** The branch of msg-autopilot's 「머지 승인 필요: <branch>」 card, or null for any other card. */
export function heldMergeBranch(a: { kind?: string; title: string; from?: string }): string | null {
  if (a.kind !== 'pr-merge') return null;
  const m = /^머지 승인 필요:\s*(\S+)\s*$/.exec(a.title.trim());
  const b = m?.[1] ?? null;
  return b && BRANCH_RE.test(b) && !b.includes('..') ? b : null;
}
