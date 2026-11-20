// 버튼 경로 전체 (토큰이 생겼을 때): owner press → the real 승인함 (createControls) → the same Telegram message edited.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HUB_MODE_IDS } from '../../shared/hub-types';
import { createApprovals } from '../hub/controls/approvals';
import { createControls } from '../hub/controls/http';
import { createBotTasks, createJobs } from '../hub/controls/jobs';
import { TelegramDecideSync, type TgCall } from './TelegramDecideSync';

const OWNER = '111';
const TOKEN = 'c'.repeat(64);

let home = '';
let root = '';
beforeEach(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'tg-decide-ctl-'));
  root = path.join(home, '.msg');
  await fs.mkdir(path.join(root, 'approvals', 'pending'), { recursive: true });
});
afterEach(async () => { await fs.rm(home, { recursive: true, force: true }); });

async function setup() {
  const at = new Date(Date.now() - 60_000).toISOString();
  for (const id of ['c1', 'c2']) await fs.writeFile(path.join(root, 'approvals', 'pending', `${id}.json`), JSON.stringify({ id, from: 'bot', mode: 'msg', kind: 'generic', title: 'Artist: Suno account login', humanTitle: '음원 계정 로그인 정하기', createdAt: at }));
  let sync: TelegramDecideSync | null = null;
  const controls = createControls({
    root, home, token: TOKEN, modes: HUB_MODE_IDS, seats: () => [],
    approvals: createApprovals({ root }),
    tasks: createBotTasks({ root }),
    jobs: createJobs({ home, secrets: [TOKEN], pickClaude: async () => 'b', proc: async () => null, kill: () => undefined, spawnDetached: async () => { throw new Error('no job'); } }),
    onApprovalChange: () => { void sync?.tick(); },
  });
  const calls: { bot: string; method: string; body: Record<string, unknown> }[] = [];
  let mid = 7000;
  const call: TgCall = async (bot, method, body) => {
    calls.push({ bot, method, body });
    return { ok: true, status: 200, result: method === 'sendMessage' ? { message_id: ++mid } : {} };
  };
  sync = new TelegramDecideSync({
    snapshot: () => controls.decideSnapshot(),
    approve: (id) => controls.approveFromTelegram(id),
    hold: (id) => controls.holdFromTelegram(id),
    reject: (id) => controls.rejectFromTelegram(id),
    unhold: (id) => controls.unholdFromTelegram(id),
    ask: (text) => controls.askFromTelegram(text),
    loop: (on) => controls.loopFromTelegram(on),
    mapFile: path.join(home, 'map.json'),
    baseUrl: 'https://msg.example',
    config: () => ({ tg: { token: 'shared', chatId: '-100', threads: { decisions: 6344, ops: 1 } }, buttonToken: 'button', ownerId: OWNER }),
    call,
  });
  return { sync, calls };
}
type Row = { messageId: number; key: string };
const rowsOf = async () => (JSON.parse(await fs.readFile(path.join(home, 'map.json'), 'utf8')) as { rows: Record<string, Row> }).rows;

describe('텔레 버튼 → 승인함 → 같은 메시지 수정 (실제 승인함)', () => {
  it('owner 승인: the card lands in decided/ as approved by owner(telegram), then its own message is edited, nothing new is sent', async () => {
    const { sync, calls } = await setup();
    await sync.tick();
    expect(calls.filter((c) => c.method === 'sendMessage')).toHaveLength(2);
    const rows = await rowsOf();
    expect(await sync.onCallback({ id: 'q1', from: { id: Number(OWNER) }, data: `msg:ok:${rows.c1!.key}` })).toBe('approved');

    const decided = JSON.parse(await fs.readFile(path.join(root, 'approvals', 'decided', 'c1.json'), 'utf8')) as { decision: { status: string } };
    expect(decided.decision.status).toBe('approved');
    expect(JSON.stringify(decided)).toContain('owner(telegram)');
    await expect(fs.access(path.join(root, 'approvals', 'pending', 'c1.json'))).rejects.toThrow();

    const edits = calls.filter((c) => c.method === 'editMessageText');
    expect(edits.map((e) => e.body.message_id)).toEqual([rows.c1!.messageId]);
    expect(String(edits[0]!.body.text)).toMatch(/^<b>✅ 승인됨 /);
    expect(edits[0]!.bot).toBe('button');
    expect(calls.filter((c) => c.method === 'sendMessage')).toHaveLength(2);
  });

  it('owner 보류: approvals-held.json gets the card, then its own message is edited with ⏸', async () => {
    const { sync, calls } = await setup();
    await sync.tick();
    const rows = await rowsOf();
    expect(await sync.onCallback({ id: 'q2', from: { id: Number(OWNER) }, data: `msg:hold:${rows.c2!.key}` })).toBe('held');

    const held = JSON.parse(await fs.readFile(path.join(root, 'approvals-held.json'), 'utf8')) as { held: Record<string, { by: string }> };
    expect(held.held.c2?.by).toBe('owner(telegram)');
    await fs.access(path.join(root, 'approvals', 'pending', 'c2.json'));

    const edits = calls.filter((c) => c.method === 'editMessageText');
    expect(edits.map((e) => e.body.message_id)).toEqual([rows.c2!.messageId]);
    expect(String(edits[0]!.body.text)).toMatch(/^<b>⏸ 보류 /);
    expect(calls.filter((c) => c.method === 'sendMessage')).toHaveLength(2);
  });

  it('owner 반려 button: decided/ gets rejected by owner(telegram), the same message is edited with ❌', async () => {
    const { sync, calls } = await setup();
    await sync.tick();
    const rows = await rowsOf();
    expect(await sync.onCallback({ id: 'q3', from: { id: Number(OWNER) }, data: `msg:no:${rows.c1!.key}` })).toBe('rejected');
    const decided = JSON.parse(await fs.readFile(path.join(root, 'approvals', 'decided', 'c1.json'), 'utf8')) as { decision: { status: string } };
    expect(decided.decision.status).toBe('rejected');
    expect(JSON.stringify(decided)).toContain('owner(telegram)');
    const edits = calls.filter((c) => c.method === 'editMessageText');
    expect(edits.map((e) => e.body.message_id)).toEqual([rows.c1!.messageId]);
    expect(String(edits[0]!.body.text)).toMatch(/^<b>❌ 거절됨 /);
  });

  const msg = (text: string, over: Record<string, unknown> = {}) => ({ message_id: 1, text, from: { id: Number(OWNER) }, chat: { id: -100 }, message_thread_id: 6344, ...over });
  const says = (calls: { method: string; body: Record<string, unknown> }[]) => calls.filter((c) => c.method === 'sendMessage').slice(2).map((c) => String(c.body.text));

  it('text 승인 / 반려 change the real 승인함 and edit the same messages; 상태 numbers them', async () => {
    const { sync, calls } = await setup();
    await sync.tick();
    const rows = await rowsOf();
    expect(await sync.onMessage(msg('상태'))).toBe('replied');
    expect(says(calls)[0]).toMatch(/정하실 일 2건\n1\. .*\n2\. /);
    expect(says(calls)[0]).not.toContain('c1');
    expect(await sync.onMessage(msg('승인 1'))).toBe('replied');
    expect(await sync.onMessage(msg('반려 1'))).toBe('replied'); // 번호는 바로 전 「상태」 목록: 1 = c1 (already gone) → 이미 정해짐
    const d1 = JSON.parse(await fs.readFile(path.join(root, 'approvals', 'decided', 'c1.json'), 'utf8')) as { decision: { status: string } };
    expect(d1.decision.status).toBe('approved');
    expect(says(calls).some((t) => t.includes('이미 정해졌거나'))).toBe(true);
    expect(await sync.onMessage(msg('반려 2'))).toBe('replied');
    const d2 = JSON.parse(await fs.readFile(path.join(root, 'approvals', 'decided', 'c2.json'), 'utf8')) as { decision: { status: string } };
    expect(d2.decision.status).toBe('rejected');
    const edits = calls.filter((c) => c.method === 'editMessageText');
    expect(edits.map((e) => e.body.message_id).sort()).toEqual([rows.c1!.messageId, rows.c2!.messageId].sort());
    expect(calls.filter((c) => c.method === 'sendMessage' && c.body.reply_markup)).toHaveLength(2); // only the two cards had buttons
  });

  it('an ambiguous title runs nothing and asks which; 다시 reopens a 보류', async () => {
    const { sync, calls } = await setup();
    await sync.tick();
    await sync.onMessage(msg('승인 로그인'));
    expect(says(calls)[0]).toContain('어느 것인지');
    await expect(fs.access(path.join(root, 'approvals', 'pending', 'c1.json'))).resolves.toBeUndefined();
    const rows = await rowsOf();
    await sync.onCallback({ id: 'q4', from: { id: Number(OWNER) }, data: `msg:hold:${rows.c2!.key}` });
    await sync.onMessage(msg('다시 ' + rows.c2!.key));
    const held = JSON.parse(await fs.readFile(path.join(root, 'approvals-held.json'), 'utf8')) as { held: Record<string, unknown> };
    expect(held.held.c2).toBeUndefined();
  });

  it('not the owner / another thread / a bot: nothing changes; the owner elsewhere gets one hint', async () => {
    const { sync, calls } = await setup();
    await sync.tick();
    expect(await sync.onMessage(msg('승인 1', { from: { id: 222 } }))).toBe('ignored');
    expect(await sync.onMessage(msg('승인 1', { from: { id: Number(OWNER), is_bot: true } }))).toBe('ignored');
    expect(await sync.onMessage(msg('승인 1', { message_thread_id: 6345 }))).toBe('hint');
    expect(await sync.onMessage(msg('승인 1', { message_thread_id: 6345 }))).toBe('ignored'); // no spam
    expect(says(calls)).toHaveLength(1);
    await fs.access(path.join(root, 'approvals', 'pending', 'c1.json'));
    await fs.access(path.join(root, 'approvals', 'pending', 'c2.json'));
  });

  it('trading words and 위험 카드 are answered 「MSG에서 직접」 and do nothing', async () => {
    const { sync, calls } = await setup();
    await fs.writeFile(path.join(root, 'approvals', 'pending', 'risk.json'), JSON.stringify({ id: 'risk', from: 'bot', mode: 'msg', kind: 'generic', title: 'Binance API key rotate', humanTitle: 'API 키 교체', detail: 'real money live trading', createdAt: new Date(Date.now() - 120_000).toISOString() }));
    await sync.tick();
    await sync.onMessage(msg('할 일 BTC 매수해줘'));
    expect(says(calls).pop()).toContain('MSG에서 직접 정해 주세요');
    const rows = await rowsOf();
    const key = rows.risk?.key;
    if (key) expect(await sync.onCallback({ id: 'q5', from: { id: Number(OWNER) }, data: `msg:ok:${key}` })).toBe('refused');
    await sync.onMessage(msg('승인 Binance'));
    await fs.access(path.join(root, 'approvals', 'pending', 'risk.json'));
  });

  it('a button press from a non-owner, or on a message of another chat / thread, changes nothing', async () => {
    const { sync } = await setup();
    await sync.tick();
    const rows = await rowsOf();
    const data = `msg:ok:${rows.c1!.key}`;
    expect(await sync.onCallback({ id: 'x1', from: { id: 222 }, data })).toBe('ignored');
    expect(await sync.onCallback({ id: 'x2', from: { id: Number(OWNER) }, data, message: { chat: { id: -999 }, message_thread_id: 6344 } })).toBe('ignored');
    expect(await sync.onCallback({ id: 'x3', from: { id: Number(OWNER) }, data, message: { chat: { id: -100 }, message_thread_id: 6345 } })).toBe('ignored');
    expect(await sync.onMessage(msg('승인 1', { chat: { id: -999 } }))).toBe('ignored');
    await fs.access(path.join(root, 'approvals', 'pending', 'c1.json'));
    expect(await sync.onCallback({ id: 'x4', from: { id: Number(OWNER) }, data, message: { chat: { id: -100 }, message_thread_id: 6344 } })).toBe('approved');
  });
});
