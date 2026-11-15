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
});
