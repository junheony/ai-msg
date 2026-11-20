import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { consequenceOf } from '../../shared/consequence';
import { buttonsOf, decideBucketOf } from '../../shared/decide-rule';
import { AUTO_BY, type ApprovalItem } from '../hub/controls/approvals';
import { approvalPayload } from './ApprovalPush';
import { gateMessage, MSG_DIRECT, parseCommand, resolveRef, type Candidate, type TgMessage, type Verb } from './TelegramCommands';
import { errCode, formatCard, linkFor, loadTgConfig, type TgConfig } from './TelegramTopics';

/**
 * 정하실 일 ↔ 텔레그램 '🙋 MSG 정하실 일'(6344) 거울 (owner 2026-11-15 23:20 "왜 동기화가 안 되고 따로 노는 거 같지?").
 * The 승인함 card is the source; the Telegram message is its mirror:
 *   - sent only for what the 개요 lists as 정하실 일 (shared/decide-rule.ts — never 지난 일, 자동 처리, 해당 채팅, 보류)
 *   - card id ↔ message_id kept in `<configDir>/telegram-decide-map.json`
 *   - a state change (승인·거절·보류·지난 일·해당 채팅·자동 처리) edits the same message with one result line on top;
 *     nothing is sent again and nothing is ever deleted
 *   - 승인·보류 buttons only from the owner's Telegram user id, and only on cards that are not owner-only risks
 * Button presses need a bot whose updates MSG may read. The shared alarm bot's updates belong to the NEXUS engine
 * (packages/core/telegram_commands.py long-polls getUpdates for /panic·/stop), so MSG never polls it: 승인·보류 buttons
 * appear only once a bot of MSG's own is set (MSG_TG_BUTTON_BOT_TOKEN); until then each card has 「MSG에서 열기」 only.
 */

export type MirrorState = 'open' | 'held' | 'approved' | 'rejected' | 'past' | 'locked' | 'auto';
type Bot = 'shared' | 'button';

export interface MirrorRow {
  id: string;
  messageId: number;
  thread: number;
  bot: Bot;
  sentAt: number;
  /** What the Telegram message shows now. */
  shown: MirrorState;
  shownKey: string;
  /** Short key in callback_data (64 bytes max; a card id can be 80). */
  key: string;
  /** Edit failures in a row (network); at EDIT_TRIES it stops trying and says so. */
  fails?: number;
  /** Telegram says the message is gone or not editable: never tried again. */
  lost?: boolean;
}
/** `digestAt`: when the last 자동 처리 digest line went out (at most one an hour). */
interface Store { v: 1; rows: Record<string, MirrorRow>; digestAt?: number }

export interface DecideSnapshot { pending: ApprovalItem[]; decided: ApprovalItem[]; held: Record<string, { at: string }> }
export interface TgResult { ok: boolean; status: number; result?: { message_id?: number } & Record<string, unknown>; description?: string }
export type TgCall = (bot: Bot, method: 'sendMessage' | 'editMessageText' | 'answerCallbackQuery' | 'getUpdates', body: Record<string, unknown>) => Promise<TgResult>;
export interface CallbackQuery { id: string; from?: { id?: number | string }; data?: string; message?: { chat?: { id?: number | string }; message_thread_id?: number } }

export interface SyncIssue { id: string; title: string; why: string }
/** 개요 「텔레와 같음 n/m」: m = 정하실 일 (the 개요's own list), n = those whose Telegram card shows them open, now. */
/** `failed`: this pass could not read MSG or Telegram — the numbers are not a comparison then and the 개요 says so. */
export interface TgSyncView { on: boolean; buttons: boolean; decide: number; same: number; sameIds: string[]; issues: SyncIssue[]; oldUnknown: number; at: string | null; failed?: boolean }

export interface SyncConfig { tg: TgConfig; buttonToken: string | null; ownerId: string | null }

const SEND_PER_TICK = 5;
const EDIT_PER_TICK = 10;
const HOURLY_SENDS = 30;
const DIGEST_EVERY = 3600_000;

/**
 * 자동 처리 digest (owner 2026-11-16): what msg-autopilot approved by itself since the last line, as ONE line — never a
 * card each. Null = nothing new.
 */
export function digestLine(decided: readonly ApprovalItem[], since: number, baseUrl: string): string | null {
  const done = decided.filter((a) => a.decision?.by === AUTO_BY && a.decision.status === 'approved' && Date.parse(a.decision.at) > since);
  if (!done.length) return null;
  const names = done.map((a) => approvalPayload(a).title.replace(/\s+/g, ' ').slice(0, 40)).join(' · ');
  const list = names.length > 240 ? `${names.slice(0, 239)}…` : names;
  return `🤖 자동 처리 ${done.length}건 — ${esc(list)} · <a href="${esc(baseUrl)}">MSG에서 보기</a>`;
}
const EDIT_TRIES = 5;
const LEDGER_MAX = 2 * 1024 * 1024;

const kst = (iso: string | number | undefined): string => {
  const t = typeof iso === 'number' ? iso : Date.parse(iso ?? '');
  return Number.isFinite(t) ? new Date(t + 9 * 3600_000).toISOString().slice(11, 16) : '';
};
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const keyOfId = (id: string): string => createHash('sha256').update(id).digest('hex').slice(0, 12);

/** Where one card stands, by the 개요's rule. `gone` = not pending and not decided: put away (치우기) or replaced. */
export function targetOf(id: string, snap: DecideSnapshot): { state: MirrorState; at?: string; reason?: string; item?: ApprovalItem } {
  const a = snap.pending.find((x) => x.id === id);
  if (a) {
    const b = decideBucketOf(a, snap.held);
    if (b.bucket === 'owner') return { state: 'open', item: a };
    if (b.bucket === 'held') return { state: 'held', at: snap.held[a.id]?.at, item: a };
    if (b.bucket === 'past') return { state: 'past', reason: a.settled?.reason, item: a };
    if (b.bucket === 'locked') return { state: 'locked', item: a };
    return { state: 'auto', item: a };
  }
  const d = snap.decided.find((x) => x.id === id);
  if (d?.decision) return { state: d.decision.status === 'approved' ? 'approved' : 'rejected', at: d.decision.at, item: d };
  return { state: 'past' };
}

/** The one result line on top of an edited card. Null = still open (no line). */
export function headLine(t: { state: MirrorState; at?: string; reason?: string }): string | null {
  switch (t.state) {
    case 'approved': return `✅ 승인됨 ${kst(t.at)}`.trim();
    case 'rejected': return `❌ 거절됨 ${kst(t.at)}`.trim();
    case 'held': return `⏸ 보류 ${kst(t.at)}`.trim();
    case 'past': return t.reason ? `📁 지난 일로 정리됨 · ${t.reason}` : '📁 지난 일로 정리됨';
    case 'locked': return '💬 해당 채팅에서 정함';
    case 'auto': return '🤖 자동 처리로 넘어감';
    default: return null;
  }
}

/** Card text + buttons for one state (pure). Closed states carry no buttons; 보류 keeps 승인 so it can still be approved. */
export function render(o: { id: string; item?: ApprovalItem; target: { state: MirrorState; at?: string; reason?: string }; baseUrl: string; buttons: boolean; title?: string }): { text: string; markup: { inline_keyboard: unknown[][] } } {
  const p = o.item ? approvalPayload(o.item) : { kind: 'approval' as const, title: o.title ?? '정하실 일', body: '승인함에서 정리됐어요', sessionId: null, tag: `approval-${o.id}` };
  const head = headLine(o.target);
  const share = o.item ? decideBucketOf(o.item, {}).share : null;
  let body = formatCard(p, 'decisions', o.baseUrl);
  // 결과 한 줄 (X 팁 2026-11-16, same words as the 개요 quest card — shared/consequence.ts): what 승인 changes, under the title
  if (o.item && share && (o.target.state === 'open' || o.target.state === 'held')) {
    const c = consequenceOf(o.item, share, { branch: decideBucketOf(o.item, {}).branch });
    const [first, ...rest] = body.split('\n');
    body = [first, ...(c.then ? [`누르면: ${esc(c.then)}`] : []), `범위: ${esc(c.scope)} · ${c.undo}`, ...rest].join('\n');
  }
  const text = head ? `<b>${esc(head)}</b>\n${body}` : body;
  const open = { text: 'MSG에서 열기', url: linkFor(p, o.baseUrl) };
  const can = o.buttons && o.item && buttonsOf(o.item, share) === 'decide';
  const key = keyOfId(o.id);
  let rows: unknown[][];
  const ok = { text: '승인', callback_data: `msg:ok:${key}` };
  const no = { text: '반려', callback_data: `msg:no:${key}` };
  if (o.target.state === 'open') rows = can ? [[ok, no, { text: '보류', callback_data: `msg:hold:${key}` }], [open]] : [[open]];
  else if (o.target.state === 'held') rows = can ? [[ok, no], [open]] : [[open]];
  else rows = [];
  return { text, markup: { inline_keyboard: rows } };
}

function readDotenv(file: string): Record<string, string> {
  const out: Record<string, string> = {};
  let raw = '';
  try { raw = readFileSync(file, 'utf8'); } catch { return out; }
  for (const line of raw.split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m) out[m[1]!] = m[2]!.trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

/**
 * The shared bot (loadTgConfig), MSG's own button bot (MSG_TG_BUTTON_BOT_TOKEN, or that key in
 * `~/.config/deck/telegram-buttons.env`), and the owner's Telegram user id (MSG_TG_OWNER_ID, else Hermes's single
 * TELEGRAM_ALLOWED_USERS). Read on every use; never logged.
 */
export function loadSyncConfig(env: NodeJS.ProcessEnv = process.env, home = os.homedir()): SyncConfig {
  const tg = loadTgConfig(env, home);
  const own = readDotenv(path.join(home, '.config', 'deck', 'telegram-buttons.env'));
  const buttonToken = env.MSG_TG_BUTTON_BOT_TOKEN || own.MSG_TG_BUTTON_BOT_TOKEN || null;
  let ownerId = env.MSG_TG_OWNER_ID || own.MSG_TG_OWNER_ID || '';
  if (!ownerId) {
    const users = (readDotenv(path.join(home, '.hermes', '.env')).TELEGRAM_ALLOWED_USERS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    if (users.length === 1) ownerId = users[0]!;
  }
  return { tg, buttonToken: buttonToken && tg && buttonToken !== tg.token ? buttonToken : null, ownerId: /^\d{3,20}$/.test(ownerId) ? ownerId : null };
}

/** The Bot API over fetch: one retry on a network error, errors as codes only (the URL has the token). */
export function defaultTgCall(config: () => SyncConfig, f: typeof fetch = fetch, retryMs = 2000): TgCall {
  return async (bot, method, body) => {
    const c = config();
    const token = bot === 'button' ? c.buttonToken : c.tg?.token;
    if (!token) return { ok: false, status: 0, description: 'no-config' };
    const url = `https://api.telegram.org/bot${token}/${method}`;
    const init = { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
    const once = async (): Promise<TgResult> => {
      const r = await f(url, init);
      const j = (await r.json().catch(() => ({}))) as { ok?: boolean; result?: TgResult['result']; description?: string };
      return { ok: r.ok && j.ok === true, status: r.status, result: j.result, description: typeof j.description === 'string' ? j.description.slice(0, 200) : undefined };
    };
    try { return await once(); } catch (err) {
      if (method === 'getUpdates') return { ok: false, status: 0, description: errCode(err) };
      await new Promise((res) => setTimeout(res, retryMs));
      try { return await once(); } catch (err2) { return { ok: false, status: 0, description: errCode(err2) }; }
    }
  };
}

export class TelegramDecideSync {
  private store: Store | null = null;
  private sentBefore: Set<string> | null = null;
  /** Sends the ledger kept a message_id for: a map row lost to a crash between send and save is rebuilt, never sent again. */
  private sentWithMid = new Map<string, { mid: number; bot: Bot }>();
  private sendsAt: number[] = [];
  private busy: Promise<void> | null = null;
  private view: TgSyncView = { on: false, buttons: false, decide: 0, same: 0, sameIds: [], issues: [], oldUnknown: 0, at: null };
  private timer: ReturnType<typeof setInterval> | null = null;
  private polling = false;
  private offset = 0;
  /** Card ids of the last 「상태」 list: 「승인 2」 means that list's second line. */
  private lastList: string[] = [];
  private hintAt = 0;

  constructor(private readonly o: {
    snapshot: () => Promise<DecideSnapshot>;
    /** 승인 from Telegram: the same path the 개요 uses (a held merge releases the hold), recorded as owner(telegram). */
    approve: (id: string) => Promise<void>;
    hold: (id: string) => Promise<void>;
    /** 반려 / 보류 풀기 / 할 일 / 루프: absent = that text command answers 「MSG에서 직접」. All recorded as owner(telegram). */
    reject?: (id: string) => Promise<void>;
    unhold?: (id: string) => Promise<void>;
    ask?: (text: string) => Promise<{ mode: string; started: boolean; queued: boolean }>;
    loop?: (on: boolean | null) => Promise<{ enabled: boolean; killed: boolean; today: number; dailyCap: number } | null>;
    mapFile: string;
    baseUrl: string;
    /** `telegram-topics.jsonl`: what went to 6344 before this map existed (no message_id there), and every send/edit after. */
    ledgerFile?: string;
    config?: () => SyncConfig;
    call?: TgCall;
    now?: () => number;
    everyMs?: number;
  }) {}

  private cfg(): SyncConfig { return (this.o.config ?? loadSyncConfig)(); }
  private api(): TgCall { return this.o.call ?? defaultTgCall(() => this.cfg()); }
  private now(): number { return this.o.now?.() ?? Date.now(); }

  private async load(): Promise<Store> {
    if (this.store) return this.store;
    try {
      const raw = JSON.parse(await fs.readFile(this.o.mapFile, 'utf8')) as Store;
      this.store = raw && raw.v === 1 && raw.rows && typeof raw.rows === 'object' ? raw : { v: 1, rows: {} };
    } catch { this.store = { v: 1, rows: {} }; }
    return this.store;
  }

  private async save(): Promise<void> {
    if (!this.store) return;
    const tmp = `${this.o.mapFile}.${process.pid}.tmp`;
    await fs.mkdir(path.dirname(this.o.mapFile), { recursive: true });
    await fs.writeFile(tmp, `${JSON.stringify(this.store, null, 2)}\n`, { mode: 0o600 });
    await fs.rename(tmp, this.o.mapFile);
  }

  /** Card ids the old path sent to 6344 (ok) — their message_id was never kept, so they are not sent again. */
  private async oldSent(thread: number): Promise<Set<string>> {
    if (this.sentBefore) return this.sentBefore;
    const out = new Set<string>();
    const sent = new Map<string, { mid: number; bot: Bot }>();
    if (this.o.ledgerFile) {
      try {
        const st = await fs.stat(this.o.ledgerFile);
        const raw = await fs.readFile(this.o.ledgerFile, 'utf8');
        for (const line of (st.size > LEDGER_MAX ? raw.slice(-LEDGER_MAX) : raw).split('\n')) {
          try {
            const r = JSON.parse(line) as { tag?: string; ok?: boolean; thread?: number; mid?: number; op?: string; bot?: string };
            if (!r.ok || r.thread !== thread || typeof r.tag !== 'string' || !r.tag.startsWith('approval-')) continue;
            const id = r.tag.slice('approval-'.length);
            if (r.mid === undefined) out.add(id);
            else if (r.op === 'send' && typeof r.mid === 'number') sent.set(id, { mid: r.mid, bot: r.bot === 'button' ? 'button' : 'shared' });
          } catch { /* a torn line */ }
        }
      } catch { /* no ledger yet */ }
    }
    this.sentBefore = out;
    this.sentWithMid = sent;
    return out;
  }

  private record(row: Record<string, unknown>): void {
    if (!this.o.ledgerFile) return;
    void fs.appendFile(this.o.ledgerFile, `${JSON.stringify(row)}\n`).catch(() => {});
  }

  /** One pass: send what is newly 정하실 일, edit what changed, count. Never throws; a second call waits for the first. */
  tick(): Promise<void> {
    if (this.busy) return this.busy;
    this.busy = this.run().catch((err) => {
      console.error(`deck telegram 정하실 일: 동기화 실패 (${errCode(err)})`);
      // a pass that could not read is not a comparison: never leave an old 「같음」 standing
      this.view = { ...this.view, same: 0, sameIds: [], issues: [], failed: true, at: new Date(this.now()).toISOString() };
    }).finally(() => { this.busy = null; });
    return this.busy;
  }

  private async run(): Promise<void> {
    const cfg = this.cfg();
    const snap = await this.o.snapshot();
    const store = await this.load();
    const now = this.now();
    const owner = snap.pending.filter((a) => decideBucketOf(a, snap.held).bucket === 'owner');
    const issues: SyncIssue[] = [];
    const titleOf = (a: ApprovalItem | undefined, id: string): string => (a ? approvalPayload(a).title : id.slice(0, 40));
    if (!cfg.tg) {
      this.view = { on: false, buttons: false, decide: owner.length, same: 0, sameIds: [], issues: owner.map((a) => ({ id: a.id, title: titleOf(a, a.id), why: '텔레그램 보내기가 꺼져 있어요' })), oldUnknown: 0, at: new Date(now).toISOString() };
      return;
    }
    const thread = cfg.tg.threads.decisions;
    const bot: Bot = cfg.buttonToken ? 'button' : 'shared';
    const buttons = cfg.buttonToken !== null && cfg.ownerId !== null;
    const old = await this.oldSent(thread);
    const call = this.api();
    let dirty = false;
    for (const [id, { mid, bot: by }] of this.sentWithMid) {
      if (store.rows[id]) continue;
      store.rows[id] = { id, messageId: mid, thread, bot: by, sentAt: now, shown: 'open', shownKey: 'recovered', key: keyOfId(id) };
      dirty = true;
    }

    // 1) new 정하실 일 → one message each (old-path cards are not sent twice)
    this.sendsAt = this.sendsAt.filter((t) => now - t < 3600_000);
    let sends = 0;
    for (const a of [...owner].sort((x, y) => x.createdAt.localeCompare(y.createdAt))) {
      if (store.rows[a.id] || old.has(a.id)) continue;
      if (sends >= SEND_PER_TICK || this.sendsAt.length >= HOURLY_SENDS) break;
      const target = targetOf(a.id, snap);
      const r = render({ id: a.id, item: a, target, baseUrl: this.o.baseUrl, buttons });
      sends++;
      this.sendsAt.push(now);
      const res = await call(bot, 'sendMessage', { chat_id: cfg.tg.chatId, message_thread_id: thread, text: r.text, parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: r.markup });
      const mid = res.result?.message_id;
      this.record({ ts: now, topic: 'decisions', thread, kind: 'approval', tag: `approval-${a.id}`, ok: res.ok, status: res.status, op: 'send', bot, ...(typeof mid === 'number' ? { mid } : {}), ...(res.ok ? {} : { err: res.description ?? '' }) });
      if (res.ok && typeof mid === 'number') {
        store.rows[a.id] = { id: a.id, messageId: mid, thread, bot, sentAt: now, shown: 'open', shownKey: shownKey(target, buttons), key: keyOfId(a.id) };
        dirty = true;
      } else console.error(`deck telegram 정하실 일: 보내기 실패 (HTTP ${res.status})`);
    }

    // 2) every mapped card whose state moved → edit the same message (never a new one)
    let edits = 0;
    for (const row of Object.values(store.rows)) {
      if (row.lost || (row.fails ?? 0) >= EDIT_TRIES) continue;
      const target = targetOf(row.id, snap);
      // a card that left both lists (decided ones age out) keeps the result its message already shows
      if (!target.item && row.shown !== 'open' && row.shown !== 'held') continue;
      const k = shownKey(target, buttons && row.bot === 'button');
      if (row.shownKey === k) continue;
      if (edits >= EDIT_PER_TICK) break;
      edits++;
      const r = render({ id: row.id, item: target.item, target, baseUrl: this.o.baseUrl, buttons: buttons && row.bot === 'button' });
      const res = await call(row.bot, 'editMessageText', { chat_id: cfg.tg.chatId, message_id: row.messageId, text: r.text, parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: r.markup });
      const same = !res.ok && /message is not modified/i.test(res.description ?? '');
      this.record({ ts: now, topic: 'decisions', thread: row.thread, kind: 'approval', tag: `approval-${row.id}`, ok: res.ok || same, status: res.status, op: 'edit', mid: row.messageId, state: target.state, ...(res.ok || same ? {} : { err: res.description ?? '' }) });
      if (res.ok || same) { row.shown = target.state; row.shownKey = k; row.fails = 0; }
      else if (/message to edit not found|message can't be edited|MESSAGE_ID_INVALID/i.test(res.description ?? '')) row.lost = true;
      else row.fails = (row.fails ?? 0) + 1;
      dirty = true;
    }
    // 3) 자동 처리: one digest line an hour at most, of what msg-auto approved since the last one
    if (store.digestAt === undefined || now - store.digestAt >= DIGEST_EVERY) {
      const line = digestLine(snap.decided, store.digestAt ?? now - DIGEST_EVERY, this.o.baseUrl);
      if (line) {
        const res = await call(bot, 'sendMessage', { chat_id: cfg.tg.chatId, message_thread_id: thread, text: line, parse_mode: 'HTML', disable_web_page_preview: true });
        this.record({ ts: now, topic: 'decisions', thread, kind: 'auto-digest', tag: 'auto-digest', ok: res.ok, status: res.status, op: 'send', bot, ...(res.ok ? {} : { err: res.description ?? '' }) });
        // a failed send waits for the next hour too: the digest never becomes a stream
        store.digestAt = now;
        dirty = true;
      }
    }
    if (dirty) await this.save();

    // 4) the 개요 line: same rule, same list
    const sameIds: string[] = [];
    for (const a of owner) {
      const row = store.rows[a.id];
      if (row && !row.lost && row.shown === 'open') { sameIds.push(a.id); continue; }
      const why = row?.lost ? '텔레 메시지를 찾지 못해 고칠 수 없어요'
        : row ? '텔레 카드를 아직 고치지 못했어요. 다음 확인 때 다시 고쳐요'
        : old.has(a.id) ? '이 기능 전에 보낸 카드라 텔레 메시지 번호를 몰라요. 그 메시지에는 결과를 붙일 수 없어요'
        : '아직 텔레로 보내지 못했어요. 다음 확인 때 보내요';
      issues.push({ id: a.id, title: titleOf(a, a.id), why });
    }
    for (const row of Object.values(store.rows)) {
      const t = targetOf(row.id, snap);
      if (t.state === 'open' || (!t.item && row.shown !== 'open' && row.shown !== 'held')) continue;
      const k = shownKey(t, buttons && row.bot === 'button');
      if (row.shownKey !== k) issues.push({ id: row.id, title: titleOf(t.item, row.id), why: row.lost ? '텔레 메시지를 찾지 못해 결과를 적지 못했어요' : `텔레 카드에 '${headLine(t)}' 표시를 아직 못 붙였어요` });
    }
    // old-path cards that are no longer 정하실 일: their Telegram message still reads as open and cannot be found to fix
    const ownerIds = new Set(owner.map((a) => a.id));
    const oldUnknown = [...old].filter((id) => !store.rows[id] && !ownerIds.has(id)).length;
    this.view = { on: true, buttons, decide: owner.length, same: sameIds.length, sameIds, issues: issues.slice(0, 30), oldUnknown, at: new Date(now).toISOString() };
  }

  status(): TgSyncView { return this.view; }

  /**
   * A button press. Not the owner → a popup only, nothing changes. Otherwise the card must still be open (or 보류) and
   * not an owner-only risk; the result goes to the 승인함 first, then the same message is edited by tick().
   */
  async onCallback(cb: CallbackQuery): Promise<'ignored' | 'refused' | 'approved' | 'rejected' | 'held' | 'stale'> {
    const cfg = this.cfg();
    const call = this.api();
    const answer = (text: string, alert = false) => call('button', 'answerCallbackQuery', { callback_query_id: cb.id, text, show_alert: alert }).catch(() => undefined);
    if (!cfg.ownerId || String(cb.from?.id ?? '') !== cfg.ownerId) { await answer('오너만 누를 수 있어요. 아무것도 바뀌지 않았어요.', true); return 'ignored'; }
    // a press on a message outside the Agentic chat / 정하실 일 thread is ignored too (the owner's id alone is not enough)
    if (cb.message && (String(cb.message.chat?.id ?? '') !== String(cfg.tg?.chatId ?? '') || (cb.message.message_thread_id !== undefined && cb.message.message_thread_id !== cfg.tg?.threads.decisions))) { await answer('이 토픽의 카드만 누를 수 있어요'); return 'ignored'; }
    const m = /^msg:(ok|no|hold):([0-9a-f]{12})$/.exec(cb.data ?? '');
    const store = await this.load();
    const row = m ? Object.values(store.rows).find((r) => r.key === m[2]) : undefined;
    if (!m || !row) { await answer('이 카드는 MSG에서 열어 주세요'); return 'stale'; }
    const snap = await this.o.snapshot();
    const t = targetOf(row.id, snap);
    if (t.state !== 'open' && t.state !== 'held') { await answer(`이미 정리됐어요 · ${headLine(t) ?? ''}`); await this.tick(); return 'stale'; }
    if (!t.item || buttonsOf(t.item, decideBucketOf(t.item, {}).share) !== 'decide') { await answer('이 일은 MSG에서 직접 정해 주세요', true); return 'refused'; }
    try {
      if (m[1] === 'ok') await this.o.approve(row.id);
      else if (m[1] === 'no') { if (!this.o.reject) { await answer('이 일은 MSG에서 직접 정해 주세요', true); return 'refused'; } await this.o.reject(row.id); } else await this.o.hold(row.id);
    } catch (err) {
      await answer(`처리하지 못했어요 · ${err instanceof Error ? err.message.slice(0, 80) : ''}`, true);
      return 'refused';
    }
    await answer(m[1] === 'ok' ? '승인했어요' : m[1] === 'no' ? '반려했어요' : '보류했어요');
    await this.tick();
    return m[1] === 'ok' ? 'approved' : m[1] === 'no' ? 'rejected' : 'held';
  }

  /** The decide list as the owner sees it: 열린 것 first, then 보류 — one order for 「상태」 and for numbers. */
  private async decideList(snap: DecideSnapshot): Promise<{ c: Candidate; held: boolean; item: ApprovalItem }[]> {
    const store = await this.load();
    const out: { c: Candidate; held: boolean; item: ApprovalItem }[] = [];
    for (const want of ['owner', 'held'] as const) {
      for (const a of [...snap.pending].sort((x, y) => x.createdAt.localeCompare(y.createdAt))) {
        if (decideBucketOf(a, snap.held).bucket !== want) continue;
        out.push({ c: { id: a.id, title: approvalPayload(a).title.replace(/\s+/g, ' ').slice(0, 60), key: store.rows[a.id]?.key ?? keyOfId(a.id) }, held: want === 'held', item: a });
      }
    }
    return out;
  }

  private async say(cfg: SyncConfig, text: string): Promise<void> {
    if (!cfg.tg) return;
    await this.api()('button', 'sendMessage', { chat_id: cfg.tg.chatId, message_thread_id: cfg.tg.threads.decisions, text, parse_mode: 'HTML', disable_web_page_preview: true }).catch(() => undefined);
  }

  /**
   * A text message to MSG's own bot. Only the owner's id, in the Agentic chat's 정하실 일 thread, runs anything
   * (TelegramCommands.gateMessage); the owner in another thread gets one short hint at most every ten minutes.
   */
  async onMessage(m: TgMessage): Promise<'ignored' | 'hint' | 'replied'> {
    const cfg = this.cfg();
    if (!cfg.tg || !cfg.buttonToken) return 'ignored';
    const gate = gateMessage(m, { ownerId: cfg.ownerId, chatId: String(cfg.tg.chatId), thread: cfg.tg.threads.decisions });
    if (gate === 'ignore') return 'ignored';
    if (gate === 'wrong-topic') {
      if (this.now() - this.hintAt < 600_000) return 'ignored';
      this.hintAt = this.now();
      await this.api()('button', 'sendMessage', { chat_id: cfg.tg.chatId, ...(typeof m.message_thread_id === 'number' ? { message_thread_id: m.message_thread_id } : {}), text: '이 토픽의 오너만 시킬 수 있어요. 명령은 🙋 MSG 정하실 일 토픽에서 보내 주세요.' }).catch(() => undefined);
      return 'hint';
    }
    const cmd = parseCommand(m.text ?? '');
    if (cmd.kind === 'unknown') return 'ignored';
    const reply = async (t: string) => { await this.say(cfg, t); return 'replied' as const; };
    if (cmd.kind === 'refuse') return reply(esc(cmd.why));
    try {
      if (cmd.kind === 'loop') {
        if (!this.o.loop) return reply(esc(MSG_DIRECT));
        const st = await this.o.loop(cmd.on);
        if (!st) return reply('루프가 설정되지 않았어요');
        if (!cmd.on) return reply('⏸ 루프를 멈췄어요 (일시 정지). 「다시 돌려」로 켜요');
        return reply(st.killed ? '▶ 루프를 켰어요. 다만 KILL이 남아 있어 MSG에서 해제해야 해요' : '▶ 루프를 다시 켰어요');
      }
      if (cmd.kind === 'ask') {
        if (!this.o.ask) return reply(esc(MSG_DIRECT));
        try {
          const r = await this.o.ask(cmd.text);
          return reply(`📝 접수했어요 · ${esc(r.mode)} 탭 · ${r.started ? '바로 시작' : r.queued ? '정하실 일로 올림' : '기록'}`);
        } catch (err) { return reply(`받지 못했어요 · ${esc(err instanceof Error ? err.message.slice(0, 120) : '')}`); }
      }
      const snap = await this.o.snapshot();
      const list = await this.decideList(snap);
      if (cmd.kind === 'status') {
        const st = this.o.loop ? await this.o.loop(null).catch(() => null) : null;
        this.lastList = list.map((x) => x.c.id);
        const head = st ? `루프 ${st.enabled ? '켜짐' : '꺼짐'}${st.killed ? ' (KILL)' : ''} · 오늘 ${st.today}/${st.dailyCap}` : '루프 상태를 모르겠어요';
        const lines = list.map((x, i) => `${i + 1}. ${x.held ? '⏸ ' : ''}${esc(x.c.title)}`);
        return reply([head, lines.length ? `정하실 일 ${list.length}건` : '정하실 일 없음', ...lines, ...(lines.length ? ['「승인 1」 「반려 2」 「다시 3」(보류 풀기)'] : [])].join('\n'));
      }
      return await this.decideBy(cmd.verb, cmd.ref, list, reply);
    } catch (err) { return reply(`처리하지 못했어요 · ${esc(err instanceof Error ? err.message.slice(0, 80) : '')}`); }
  }

  private async decideBy(verb: Verb, ref: string, list: { c: Candidate; held: boolean; item: ApprovalItem }[], reply: (t: string) => Promise<'replied'>): Promise<'replied'> {
    // 「다시」 only reopens 보류. A number is a place in the last 「상태」 list and keeps that place when a card leaves
    // (a stale 「반려 1」 must never land on whatever moved up); with no 「상태」 yet it counts the current list.
    const pool = verb === 'again' ? list.filter((x) => x.held) : list;
    let r: ReturnType<typeof resolveRef>;
    if (/^#?\d{1,3}$/.test(ref) && this.lastList.length) {
      const id = this.lastList[Number(ref.replace('#', '')) - 1];
      r = id ? { ok: true, id } : { ok: false, why: 'none', candidates: [] };
    } else r = resolveRef(ref, pool.map((x) => x.c));
    if (!r.ok) {
      if (r.why === 'ambiguous') return reply(`어느 것인지 모르겠어요. 번호나 더 긴 이름으로 다시 보내 주세요\n${r.candidates.map((c) => `· ${esc(c.title)} (${c.key.slice(0, 6)})`).join('\n')}`);
      return reply('그런 정하실 일을 찾지 못했어요. 「상태」로 목록을 보세요');
    }
    const hit = list.find((x) => x.c.id === r.id);
    if (!hit) return reply('이미 정해졌거나 없는 일이에요');
    if (verb === 'again' && !hit.held) return reply('보류된 일만 다시 열 수 있어요');
    if (buttonsOf(hit.item, decideBucketOf(hit.item, {}).share) !== 'decide') return reply(esc(`「${hit.c.title}」 — ${MSG_DIRECT}`));
    if (verb === 'ok') await this.o.approve(hit.c.id);
    else if (verb === 'no') { if (!this.o.reject) return reply(esc(MSG_DIRECT)); await this.o.reject(hit.c.id); } else { if (!this.o.unhold) return reply(esc(MSG_DIRECT)); await this.o.unhold(hit.c.id); }
    await this.tick();
    return reply(`${verb === 'ok' ? '✅ 승인했어요' : verb === 'no' ? '❌ 반려했어요' : '↩ 보류를 풀었어요'} · ${esc(hit.c.title)}`);
  }

  /** Long-polls MSG's own button bot for callback_query and message. Never started for the shared bot (NEXUS reads its updates). */
  private async poll(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      while (this.timer) {
        const cfg = this.cfg();
        if (!cfg.buttonToken || !cfg.ownerId) { await new Promise((res) => setTimeout(res, 60_000)); continue; }
        const res = await this.api()('button', 'getUpdates', { offset: this.offset, timeout: 25, allowed_updates: ['callback_query', 'message'] });
        if (!res.ok) { await new Promise((r) => setTimeout(r, 5_000)); continue; }
        const list = (res.result as unknown as { update_id: number; callback_query?: CallbackQuery; message?: TgMessage }[] | undefined) ?? [];
        for (const u of Array.isArray(list) ? list : []) {
          if (u.update_id < this.offset) continue;
          this.offset = u.update_id + 1;
          if (u.message) await this.onMessage(u.message).catch(() => undefined);
          if (u.callback_query) await this.onCallback(u.callback_query).catch(() => undefined);
        }
      }
    } finally { this.polling = false; }
  }

  start(): void {
    if (this.timer) return;
    void this.tick();
    this.timer = setInterval(() => { void this.tick(); }, this.o.everyMs ?? 30_000);
    this.timer.unref?.();
    void this.poll();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

/** What decides whether a message needs an edit: the state, its time, and whether it carries buttons. */
function shownKey(t: { state: MirrorState; at?: string; reason?: string }, buttons: boolean): string {
  return `${t.state}|${t.at ?? ''}|${t.state === 'past' ? t.reason ?? '' : ''}|${buttons && (t.state === 'open' || t.state === 'held') ? 'b' : ''}`;
}
