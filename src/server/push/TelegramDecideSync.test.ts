import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ApprovalItem } from '../hub/controls/approvals';
import { loadSyncConfig, render, TelegramDecideSync, type DecideSnapshot, type SyncConfig, type TgCall } from './TelegramDecideSync';

const T = Date.parse('2026-11-15T14:00:00Z');
const OWNER = '111';
const card = (o: Partial<ApprovalItem>): ApprovalItem => ({ id: 'a', from: 'bot', mode: 'msg', kind: 'generic', title: 'T', detail: '', links: [], createdAt: new Date(T - 60_000).toISOString(), locked: null, hook: false, ...o } as ApprovalItem);
// 로그인 = one of the owner's six kinds and not an owner-only risk → 승인·보류 buttons
const login = (id: string, o: Partial<ApprovalItem> = {}) => card({ id, title: 'Artist: Suno account login', humanTitle: '음원 계정 로그인 정하기', ...o });
const cfg = (buttons: boolean): SyncConfig => ({ tg: { token: 'shared', chatId: '-100', threads: { decisions: 6344, ops: 1 } }, buttonToken: buttons ? 'button' : null, ownerId: OWNER });

interface Call { bot: string; method: string; body: Record<string, unknown> }
function fakeTg() {
  const calls: Call[] = [];
  let mid = 7000;
  const call: TgCall = async (bot, method, body) => {
    calls.push({ bot, method, body });
    if (method === 'sendMessage') return { ok: true, status: 200, result: { message_id: ++mid } };
    return { ok: true, status: 200, result: {} };
  };
  return { calls, call };
}

let dir = '';
beforeEach(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tg-decide-')); });
afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }); });

function sync(snap: () => DecideSnapshot, tg: ReturnType<typeof fakeTg>, o: { buttons?: boolean; approved?: string[]; held?: string[]; ledger?: boolean; onApprove?: (id: string) => void } = {}) {
  return new TelegramDecideSync({
    snapshot: async () => snap(),
    approve: async (id) => { o.approved?.push(id); o.onApprove?.(id); },
    hold: async (id) => { o.held?.push(id); },
    mapFile: path.join(dir, 'map.json'),
    ...(o.ledger === false ? {} : { ledgerFile: path.join(dir, 'ledger.jsonl') }),
    baseUrl: 'https://msg.example',
    config: () => cfg(o.buttons ?? true),
    call: tg.call,
    now: () => T,
  });
}

describe('정하실 일 ↔ 텔레 6344 거울', () => {
  it('sends 정하실 일 once; a state change edits the same message and never sends a new one', async () => {
    const tg = fakeTg();
    let snap: DecideSnapshot = { pending: [login('c1')], decided: [], held: {} };
    const s = sync(() => snap, tg);
    await s.tick();
    expect(tg.calls.map((c) => c.method)).toEqual(['sendMessage']);
    expect(tg.calls[0]!.body.message_thread_id).toBe(6344);
    expect(s.status()).toMatchObject({ on: true, decide: 1, same: 1, sameIds: ['c1'] });

    await s.tick();
    expect(tg.calls).toHaveLength(1); // nothing changed → nothing sent or edited

    snap = { pending: [], decided: [{ ...login('c1'), decision: { status: 'approved', at: '2026-11-15T14:15:00Z', note: '' } } as ApprovalItem], held: {} };
    await s.tick();
    expect(tg.calls.map((c) => c.method)).toEqual(['sendMessage', 'editMessageText']);
    const edit = tg.calls[1]!;
    expect(edit.body.message_id).toBe(7001);
    expect(String(edit.body.text)).toMatch(/^<b>✅ 승인됨 23:15<\/b>/);
    expect(edit.body.reply_markup).toEqual({ inline_keyboard: [] });

    // the decided card ages out of the list: its message keeps 「승인됨」, nothing is edited again
    snap = { pending: [], decided: [], held: {} };
    await s.tick();
    expect(tg.calls).toHaveLength(2);
  });

  it('보류 and 지난 일 edit the same message with their own line', async () => {
    const tg = fakeTg();
    const a = login('c1');
    let snap: DecideSnapshot = { pending: [a], decided: [], held: {} };
    const s = sync(() => snap, tg);
    await s.tick();
    snap = { pending: [a], decided: [], held: { c1: { at: '2026-11-15T14:20:00Z' } } };
    await s.tick();
    expect(String(tg.calls[1]!.body.text)).toMatch(/^<b>⏸ 보류 23:20<\/b>/);
    snap = { pending: [{ ...a, settled: { by: 'later-work', reason: '서울 작업이 이어서 다뤘어요' } } as ApprovalItem], decided: [], held: {} };
    await s.tick();
    expect(tg.calls.map((c) => c.method)).toEqual(['sendMessage', 'editMessageText', 'editMessageText']);
    expect(tg.calls.every((c) => c.method === 'sendMessage' || c.body.message_id === 7001)).toBe(true);
    expect(String(tg.calls[2]!.body.text)).toMatch(/^<b>📁 지난 일로 정리됨 · 서울 작업이 이어서 다뤘어요<\/b>/);
  });

  it('never sends 지난 일, 자동 처리, 해당 채팅 or 보류 cards', async () => {
    const tg = fakeTg();
    const snap: DecideSnapshot = {
      pending: [
        login('past', { settled: { by: 'later-work', reason: '이미 다뤘어요' } } as Partial<ApprovalItem>),
        card({ id: 'auto', title: 'stable 법률 근거 문서 갱신' }),
        login('locked', { mode: 'quant', locked: 'mode quant' }),
        login('held'),
      ],
      decided: [],
      held: { held: { at: '2026-11-15T13:00:00Z' } },
    };
    const s = sync(() => snap, tg);
    await s.tick();
    expect(tg.calls.filter((c) => c.method === 'sendMessage')).toHaveLength(0);
    expect(s.status()).toMatchObject({ decide: 0, same: 0 });
  });

  it('a card the old path already sent (no message number) is not sent again and is not counted as same', async () => {
    const tg = fakeTg();
    await fs.writeFile(path.join(dir, 'ledger.jsonl'), `${JSON.stringify({ ts: T - 1000, topic: 'decisions', thread: 6344, kind: 'approval', tag: 'approval-old', ok: true, status: 200 })}\n`);
    const s = sync(() => ({ pending: [login('old')], decided: [], held: {} }), tg);
    await s.tick();
    expect(tg.calls).toHaveLength(0);
    expect(s.status().same).toBe(0);
    expect(s.status().issues[0]).toMatchObject({ id: 'old', why: expect.stringContaining('메시지 번호를 몰라요') });
  });

  it('a send whose map row was lost (crash before save) is rebuilt from the ledger, never sent twice', async () => {
    const tg = fakeTg();
    const snap: DecideSnapshot = { pending: [login('c1')], decided: [], held: {} };
    await sync(() => snap, tg).tick();
    await fs.rm(path.join(dir, 'map.json'));
    const again = sync(() => snap, tg);
    await again.tick();
    expect(tg.calls.filter((c) => c.method === 'sendMessage')).toHaveLength(1);
  });

  it('a pass that cannot read MSG says so instead of keeping an old 「같음」', async () => {
    const tg = fakeTg();
    let fail = false;
    const s = sync(() => { if (fail) throw new Error('timeout'); return { pending: [login('c1')], decided: [], held: {} }; }, tg);
    await s.tick();
    expect(s.status().same).toBe(1);
    fail = true;
    await s.tick();
    expect(s.status()).toMatchObject({ failed: true, same: 0 });
  });

  describe('buttons', () => {
    it('a non-owner press gets a popup and changes nothing', async () => {
      const tg = fakeTg();
      const approved: string[] = [];
      const s = sync(() => ({ pending: [login('c1')], decided: [], held: {} }), tg, { approved });
      await s.tick();
      const ok = (tg.calls[0]!.body.reply_markup as { inline_keyboard: { callback_data?: string }[][] }).inline_keyboard[0]![0]!.callback_data!;
      expect(ok).toMatch(/^msg:ok:[0-9a-f]{12}$/);
      const out = await s.onCallback({ id: 'q1', from: { id: 999 }, data: ok });
      expect(out).toBe('ignored');
      expect(approved).toEqual([]);
      const ans = tg.calls.find((c) => c.method === 'answerCallbackQuery')!;
      expect(ans.body).toMatchObject({ callback_query_id: 'q1', show_alert: true, text: expect.stringContaining('오너만') });
      expect(tg.calls.filter((c) => c.method === 'editMessageText')).toHaveLength(0);
    });

    it('the owner press goes to the 승인함 first, then edits the same message', async () => {
      const tg = fakeTg();
      const approved: string[] = [];
      let snap: DecideSnapshot = { pending: [login('c1')], decided: [], held: {} };
      // the 승인함 records the decision; the next snapshot reads it
      const onApprove = () => { snap = { pending: [], decided: [{ ...login('c1'), decision: { status: 'approved', at: '2026-11-15T14:15:00Z', note: '' } } as ApprovalItem], held: {} }; };
      const s = sync(() => snap, tg, { approved, onApprove });
      await s.tick();
      const ok = (tg.calls[0]!.body.reply_markup as { inline_keyboard: { callback_data?: string }[][] }).inline_keyboard[0]![0]!.callback_data!;
      expect(await s.onCallback({ id: 'q2', from: { id: Number(OWNER) }, data: ok })).toBe('approved');
      expect(approved).toEqual(['c1']);
      const edit = tg.calls.find((c) => c.method === 'editMessageText')!;
      expect(edit.body.message_id).toBe(7001);
      expect(String(edit.body.text)).toContain('✅ 승인됨');
    });

    it('real trading, keys, deletes, force restarts and NEXUS get 「MSG에서 열기」 only, and a forged press is refused', async () => {
      for (const title of ['실거래 주문 켜기', 'API 키 교체', '오래된 로그 삭제', 'force restart listing-hedged-ddari.service', 'NEXUS 운영 반영']) {
        const r = render({ id: 'x', item: card({ id: 'x', title, kind: 'deploy' }), target: { state: 'open' }, baseUrl: 'https://msg.example', buttons: true });
        expect(r.markup.inline_keyboard).toEqual([[{ text: 'MSG에서 열기', url: expect.any(String) }]]);
      }
      const tg = fakeTg();
      const approved: string[] = [];
      const s = sync(() => ({ pending: [login('k', { title: 'Suno account login + API 키 저장' })], decided: [], held: {} }), tg, { approved });
      await s.tick();
      const { createHash } = await import('node:crypto');
      const key = createHash('sha256').update('k').digest('hex').slice(0, 12);
      expect(await s.onCallback({ id: 'q3', from: { id: Number(OWNER) }, data: `msg:ok:${key}` })).toBe('refused');
      expect(approved).toEqual([]);
    });

    it('an open card says what 승인 changes, its scope and undo, in the 개요\'s words (X 팁 2026-11-16); a closed one does not', () => {
      const r = render({ id: 'x', item: card({ id: 'x', title: 'Deploy video-factory', humanTitle: '배포 승인: 영상 공장 새 버전', kind: 'deploy' }), target: { state: 'open' }, baseUrl: 'https://msg.example', buttons: false });
      const lines = r.text.split('\n');
      expect(lines[1]).toBe('누르면: 영상 공장 새 버전을 승인하면 실제 서버에 올라가요');
      expect(lines[2]).toBe('범위: 이 요청 1건만 · 되돌리기 가능');
      const done = render({ id: 'x', item: card({ id: 'x', title: 'Deploy video-factory', humanTitle: '배포 승인: 영상 공장 새 버전', kind: 'deploy' }), target: { state: 'approved', at: '2026-11-16T01:00:00Z' }, baseUrl: 'https://msg.example', buttons: false });
      expect(done.text).not.toContain('누르면:');
    });

    it('without MSG\'s own button bot the shared bot sends 「MSG에서 열기」 only and never reads updates', async () => {
      const tg = fakeTg();
      const s = sync(() => ({ pending: [login('c1')], decided: [], held: {} }), tg, { buttons: false });
      await s.tick();
      expect(tg.calls[0]!.bot).toBe('shared');
      expect((tg.calls[0]!.body.reply_markup as { inline_keyboard: unknown[][] }).inline_keyboard).toEqual([[{ text: 'MSG에서 열기', url: expect.any(String) }]]);
      expect(tg.calls.some((c) => c.method === 'getUpdates')).toBe(false);
    });

    it('start() with no button bot (or one equal to the shared token) never calls getUpdates; a message is ignored', async () => {
      const tg = fakeTg();
      const s = sync(() => ({ pending: [login('c1')], decided: [], held: {} }), tg, { buttons: false });
      s.start();
      await new Promise((r) => setTimeout(r, 50));
      s.stop();
      expect(tg.calls.some((c) => c.method === 'getUpdates')).toBe(false);
      expect(await s.onMessage({ text: '승인 1', from: { id: Number(OWNER) }, chat: { id: -100 }, message_thread_id: 6344 })).toBe('ignored');
      expect(tg.calls.some((c) => c.method === 'sendMessage' && c.body.text === undefined)).toBe(false);
      expect(loadSyncConfig({ MSG_TG_BOT_TOKEN: 'same', MSG_TG_CHAT_ID: '-100', MSG_TG_BUTTON_BOT_TOKEN: 'same' }, '/nonexistent').buttonToken).toBeNull();
    });
  });
});

describe('자동 처리 digest: one line an hour at most', () => {
  const autoDone = (id: string, atMs: number) => ({ ...card({ id, title: `문구 고치기 ${id}` }), decision: { status: 'approved', by: 'msg-auto', at: new Date(atMs).toISOString(), note: '', hook: 'none' } } as ApprovalItem);
  it('sends one line for what msg-auto approved, nothing more within the hour, then the newer ones only', async () => {
    const tg = fakeTg();
    let now = T;
    let decided: ApprovalItem[] = [autoDone('a1', T - 10 * 60_000), autoDone('a2', T - 5 * 60_000), autoDone('old', T - 3 * 3600_000), { ...autoDone('own', T - 60_000), decision: { status: 'approved', by: 'owner(hub)', at: new Date(T - 60_000).toISOString(), note: '', hook: 'none' } } as ApprovalItem];
    const s = new TelegramDecideSync({ snapshot: async () => ({ pending: [], decided, held: {} }), approve: async () => {}, hold: async () => {}, mapFile: path.join(dir, 'map.json'), baseUrl: 'https://msg.example', config: () => cfg(false), call: tg.call, now: () => now });
    await s.tick();
    const sends = () => tg.calls.filter((c) => c.method === 'sendMessage');
    expect(sends()).toHaveLength(1);
    expect(String(sends()[0]!.body.text)).toMatch(/^🤖 자동 처리 2건 — /);
    expect(String(sends()[0]!.body.text)).not.toContain('old');
    expect(sends()[0]!.body.reply_markup).toBeUndefined();
    decided = [...decided, autoDone('a3', T + 60_000)];
    now = T + 30 * 60_000;
    await s.tick();
    expect(sends()).toHaveLength(1); // within the hour: nothing
    now = T + 61 * 60_000;
    await s.tick();
    expect(sends()).toHaveLength(2);
    expect(String(sends()[1]!.body.text)).toMatch(/^🤖 자동 처리 1건 — 문구 고치기 a3/);
    now = T + 130 * 60_000;
    await s.tick();
    expect(sends()).toHaveLength(2); // nothing new: no line
    expect(JSON.parse(await fs.readFile(path.join(dir, 'map.json'), 'utf8')).digestAt).toBe(T + 61 * 60_000);
  });
});
