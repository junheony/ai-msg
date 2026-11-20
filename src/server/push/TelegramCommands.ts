/**
 * 텔레그램 6344 한국어 명령 (owner 2026-11-20): pure parsing and target matching, no I/O.
 * Only messages from the owner's user id, in the Agentic chat, in the 정하실 일 thread reach `parseCommand`
 * (see `gateMessage`); everything else is ignored. Trading / money / key / public-deploy words are never run.
 */

export type Verb = 'ok' | 'no' | 'again';
export type Command =
  | { kind: 'status' }
  | { kind: 'decide'; verb: Verb; ref: string }
  | { kind: 'ask'; text: string }
  | { kind: 'loop'; on: boolean }
  | { kind: 'refuse'; why: string }
  | { kind: 'unknown' };

export interface TgMessage {
  message_id?: number;
  text?: string;
  from?: { id?: number | string; is_bot?: boolean };
  chat?: { id?: number | string };
  message_thread_id?: number;
  reply_to_message?: { message_id?: number; forum_topic_created?: unknown } & Record<string, unknown>;
  edit_date?: number;
}

/** 실거래·입금·키·공개 배포: said in Telegram, answered with 「MSG에서 직접」 and never executed. */
const DANGER = /(실거래|라이브\s*거래|주문|매수|매도|청산|레버리지|입금|출금|송금|결제|api\s*키|시크릿|비밀\s*번호|토큰|\bkey\b|배포|공개\s*배포|deploy|order|trade|trading|withdraw|deposit|panic|risk\.yaml|hold\.json)/i;
export const MSG_DIRECT = '이 일은 MSG에서 직접 정해 주세요';

const compact = (s: string): string => s.normalize('NFC').replace(/\s+/g, ' ').trim();
const noSpace = (s: string): string => s.replace(/\s+/g, '');

const OK_WORDS = ['승인', 'ㅅㅇ', 'ok', 'approve', '허락'];
const NO_WORDS = ['반려', 'ㅂㄹ', '거절', '거부', 'reject', 'no'];
const AGAIN_WORDS = ['다시', 'ㄷㅅ', '재시도', 'again'];

/** `/상태@bot` and a leading slash are accepted; the verb is compared lowercase without spaces. */
export function parseCommand(raw: string): Command {
  let t = compact(raw);
  if (!t) return { kind: 'unknown' };
  t = t.replace(/^\/(\S+?)(@\w+)?(?=\s|$)/, '$1');
  const low = t.toLowerCase();
  const head = low.split(' ')[0] ?? '';
  const rest = compact(t.split(' ').slice(1).join(' '));

  // 「다시 돌려」 / 「멈춰」 first: 「다시」 alone is the decision verb
  if (/^(멈춰|멈춤|정지|ㅁㅊ|stop|pause)$/.test(noSpace(low))) return { kind: 'loop', on: false };
  if (/^(다시돌려|다시돌려줘|재개|ㄷㅅㄷㄹ|resume|start)$/.test(noSpace(low))) return { kind: 'loop', on: true };
  if (/^(상태|ㅅㅌ|status|목록)$/.test(noSpace(low))) return { kind: 'status' };

  // 「할 일 <한 줄>」, also 「할일」
  const task = /^(새\s*)?(할\s*일|ㅎㅇ|todo)\s*[:：]?\s*(.*)$/i.exec(t);
  if (task) {
    const text = compact(task[3] ?? '');
    if (!text) return { kind: 'unknown' };
    if (DANGER.test(text)) return { kind: 'refuse', why: MSG_DIRECT };
    return { kind: 'ask', text: text.slice(0, 500) };
  }

  const verb: Verb | null = OK_WORDS.includes(head) ? 'ok' : NO_WORDS.includes(head) ? 'no' : AGAIN_WORDS.includes(head) ? 'again' : null;
  if (verb) {
    if (!rest) return { kind: 'unknown' };
    return { kind: 'decide', verb, ref: rest.slice(0, 120) };
  }
  return { kind: 'unknown' };
}

export interface Gate { ownerId: string | null; chatId: string; thread: number }
export type GateResult = 'accept' | 'ignore' | 'wrong-topic';

/** Who may command: the owner's id only; a bot, an edit or a reply is ignored; the owner elsewhere gets one short hint. */
export function gateMessage(m: TgMessage, g: Gate): GateResult {
  if (!g.ownerId || String(m.from?.id ?? '') !== g.ownerId) return 'ignore';
  if (m.from?.is_bot || typeof m.text !== 'string' || m.edit_date) return 'ignore';
  if (String(m.chat?.id ?? '') !== g.chatId) return 'ignore';
  if (m.message_thread_id !== g.thread) return 'wrong-topic';
  // a reply to a card is not a command (a reply to the topic's own first message is how forum replies look; allow it)
  if (m.reply_to_message && !m.reply_to_message.forum_topic_created && m.reply_to_message.message_id !== g.thread) return 'ignore';
  return 'accept';
}

export interface Candidate { id: string; title: string; key: string }
export type Resolve = { ok: true; id: string } | { ok: false; why: 'none' | 'ambiguous'; candidates: Candidate[] };

/**
 * `ref` → one card. A number is an index (1-based) into the list shown by the last 「상태」 (else the open list order);
 * otherwise the 12-hex key, an exact id, an id prefix, or a title part. More than one match → candidates, nothing runs.
 */
export function resolveRef(ref: string, list: readonly Candidate[]): Resolve {
  const r = compact(ref).replace(/^#/, '');
  if (/^\d{1,3}$/.test(r)) {
    const c = list[Number(r) - 1];
    return c ? { ok: true, id: c.id } : { ok: false, why: 'none', candidates: [] };
  }
  const low = r.toLowerCase();
  const exact = list.filter((c) => c.id === r || c.key === low);
  if (exact.length === 1) return { ok: true, id: exact[0]!.id };
  const byId = list.filter((c) => c.id.toLowerCase().startsWith(low) && low.length >= 6);
  if (byId.length === 1) return { ok: true, id: byId[0]!.id };
  const byTitle = list.filter((c) => c.title.toLowerCase().includes(low));
  const hit = byId.length ? byId : byTitle;
  if (hit.length === 1) return { ok: true, id: hit[0]!.id };
  return { ok: false, why: hit.length ? 'ambiguous' : 'none', candidates: hit.slice(0, 5) };
}
