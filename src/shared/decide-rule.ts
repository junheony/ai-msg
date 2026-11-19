/**
 * 정하실 일 규칙 하나 (owner 2026-11-15 23:20 "왜 동기화가 안 되고 따로 노는 거 같지?"): which bucket one open approval
 * card falls in. The 개요 (ui/hub/glance.ts) lists the `owner` bucket as 정하실 일 and the Telegram mirror
 * (server/push/TelegramDecideSync.ts) sends exactly that bucket, so the two places read the same rule.
 *   locked — decided in its own chat (trading/quant), never on the 개요 or in Telegram
 *   auto   — an agent carries it on (msg-autopilot ships it, it is not one of the owner's six kinds, or the server
 *            marked it 자동 승인 — shared/auto-approve.ts: msg-autopilot approves and does it)
 *   past   — 지난 일: the owner's sessions already moved past it (server approvals-settled.ts)
 *   held   — 보류: the owner put it aside
 *   owner  — 정하실 일
 */
import { ownerOnlyWhy } from './auto-approve';
import { heldMergeBranch, ownerShareOf, resultShareOf, type OwnerShare, type ShareInput } from './owner-share';

export type DecideBucket = 'locked' | 'auto' | 'past' | 'held' | 'owner';

export interface DecideRuleInput extends ShareInput {
  id: string;
  from?: string;
  locked?: string | null;
  autopilot?: string;
  settled?: { reason: string } | undefined;
  /** 자동 승인 (server, switch on): msg-autopilot approves and does it — never the owner's. */
  autoOk?: string;
}

/** The owner's share of a card and, for msg-autopilot's held merge, its branch. Null = an agent carries it on. */
export function ownerOfCard(a: DecideRuleInput): { share: OwnerShare; branch: string | null } | null {
  const share = ownerShareOf(a);
  if (!share) return null;
  const branch = a.from === 'msg-autopilot' ? heldMergeBranch({ kind: a.kind, title: a.title, from: a.from }) : null;
  // a merge is the owner's only when the autopilot holds it for them; another agent's merge ask is shipped after review
  if (share === '머지' && !branch) return null;
  // who decides stays the gate above; what the card says will happen is its result (a 'live' branch merge is a merge)
  return { share: resultShareOf(a) ?? share, branch };
}

export function decideBucketOf(a: DecideRuleInput, held: Readonly<Record<string, unknown>>): { bucket: DecideBucket; share: OwnerShare | null; branch: string | null } {
  if (a.locked) return { bucket: 'locked', share: null, branch: null };
  if (a.autoOk) return { bucket: 'auto', share: null, branch: null };
  const own = a.autopilot ? null : ownerOfCard(a);
  if (!own) return { bucket: 'auto', share: null, branch: null };
  if (a.settled) return { bucket: 'past', ...own };
  if (held[a.id]) return { bucket: 'held', ...own };
  return { bucket: 'owner', ...own };
}

/** 자동 승인's owner-only reasons that also take the Telegram buttons away (the brief's list; a login stays one press). */
const OPEN_ONLY = new Set(['실거래·주문·돈', '키·비밀 값', '삭제', '강제 재시작·종료', 'ARMED·FSD', '보호된 서비스·포트', 'NEXUS·트레이딩 쪽 변경']);

/** What only the owner may confirm one by one — real trading, keys, deleting, a forced restart, a NEXUS live change. */
const OWNER_ONLY = /실거래|실전|실주문|라이브|\blive\b|무장|\barm(?:ed|ing)?\b|(?:API|비밀|개인|거래소|지갑)\s*키|\b(?:api|secret|private|signing)[\s_-]*keys?\b|시크릿|\bsecret\b|\bmnemonic\b|삭제|지우기|지워|\bdelet\w*|\bremov\w*|\bpurge\b|\brm\s+-|강제|\bforce\w*|\bkill\w*|\bsudo\b|NEXUS|넥서스|arbitrage-nexus|운영\s*반영/i;

/**
 * A Telegram card's buttons: `decide` = 승인 · 보류 · MSG에서 열기, `open` = MSG에서 열기 only. Anything that starts work by
 * itself on approve (an executor hook), or names one of the owner-only risks anywhere in its title or first lines, is
 * `open` — unsure is `open` too.
 */
export function buttonsOf(a: DecideRuleInput & { hook?: boolean; humanSummary?: string | null }, share: OwnerShare | null): 'decide' | 'open' {
  if (!share || share === '실거래' || share === '키' || share === '삭제') return 'open';
  if (a.hook) return 'open';
  // what stays the owner's under 자동 승인 (money, keys, deletes, protected units…) is opened in MSG, never a button
  const why = ownerOnlyWhy(a);
  if (why && OPEN_ONLY.has(why)) return 'open';
  const text = `${a.title}\n${a.humanTitle ?? ''}\n${(a.detail ?? '').slice(0, 2000)}`;
  return OWNER_ONLY.test(text) ? 'open' : 'decide';
}
