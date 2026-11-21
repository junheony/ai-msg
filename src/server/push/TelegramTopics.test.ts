import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { PushNotifier, type PushPayload } from './PushNotifier';
import { DEFAULT_THREADS, TelegramTopicNotifier, formatCard, linkFor, loadTgConfig, topicFor, type TgConfig } from './TelegramTopics';

const P = (o: Partial<PushPayload>): PushPayload => ({ kind: 'turn', title: '세션', body: '완료 · 끝', sessionId: 's-1', tag: 't', ...o });
const BASE = 'https://msg.example';
const CFG: TgConfig = { token: 'TOKEN-x', chatId: '-100AGENTIC', threads: { ...DEFAULT_THREADS } };

function setup(config: () => TgConfig = () => CFG, ok = true) {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  let now = 1_000_000;
  const n = new TelegramTopicNotifier({
    baseUrl: BASE,
    config,
    now: () => now,
    fetch: async (url, init) => { calls.push({ url, body: JSON.parse(init.body) as Record<string, unknown> }); return { ok, status: ok ? 200 : 403 }; },
  });
  return { n, calls, tick: (ms: number) => { now += ms; } };
}

describe('topicFor', () => {
  it('정하실 일 = 질문·권한(승인함은 TelegramDecideSync), 운영 = 실패 턴·실패/중지 작업·사령탑, 나머지는 안 보냄', () => {
    expect(topicFor(P({ kind: 'question', body: '질문 · 어느 쪽?' }))).toBe('decisions');
    expect(topicFor(P({ kind: 'permission', body: '권한 요청 · Bash: rm' }))).toBe('decisions');
    expect(topicFor(P({ kind: 'approval', body: '배포할지' }))).toBeNull();
    expect(topicFor(P({ kind: 'commander', body: '사람 필요' }))).toBe('ops');
    expect(topicFor(P({ kind: 'turn', body: '실패 · 429' }))).toBe('ops');
    expect(topicFor(P({ kind: 'turn', body: '실패 요약 · 14:05 자동 재시도 예정' }))).toBe('ops');
    expect(topicFor(P({ kind: 'task', body: '백그라운드 작업 실패 · build' }))).toBe('ops');
    expect(topicFor(P({ kind: 'task', body: '백그라운드 작업 중지 · x' }))).toBe('ops');
    expect(topicFor(P({ kind: 'task', body: '백그라운드 작업 완료 · ok' }))).toBeNull();
    expect(topicFor(P({ kind: 'turn', body: '완료 · 다 했습니다' }))).toBeNull();
    expect(topicFor(P({ kind: 'test', body: '테스트 알림입니다' }))).toBeNull();
  });
});

describe('formatCard', () => {
  it('무엇이 / 왜 / 다음 행동 / MSG 링크 네 줄과 제목을 담고 HTML 을 이스케이프한다', () => {
    const c = formatCard(P({ kind: 'question', title: 'a<b>', body: '질문 · x & y?', sessionId: 's 1' }), 'decisions', BASE + '/');
    const lines = c.split('\n');
    expect(lines[0]).toBe('🙋 <b>질문</b> — a&lt;b&gt;');
    expect(lines[1]).toBe('무엇이: x &amp; y?');
    expect(lines[2]).toMatch(/^왜: /);
    expect(lines[3]).toBe('다음 행동: 세션을 열어 답하기');
    expect(lines[4]).toBe('<a href="https://msg.example/?session=s%201">MSG 에서 열기</a>');
  });

  it('승인함은 홈 승인함 링크, 재알림은 표시가 붙는다', () => {
    expect(linkFor(P({ kind: 'approval', sessionId: null }), BASE)).toBe('https://msg.example/?hub=home');
    const r = formatCard(P({ kind: 'permission', body: '아직 답을 기다립니다 · 5분 뒤 14:00 · Bash' }), 'decisions', BASE);
    expect(r.split('\n')[0]).toContain('권한 요청 · 재알림');
    expect(r).toContain('아직 답이 없어');
  });
});

describe('TelegramTopicNotifier', () => {
  it('정하실 일은 6344, 운영은 6345 로 같은 chat 에 HTML 로 보낸다', async () => {
    const { n, calls } = setup();
    expect(await n.send(P({ kind: 'question', body: '질문 · q', tag: 'ask-1' }))).toBe(true);
    expect(await n.send(P({ kind: 'turn', body: '실패 · boom', tag: 'turn-1' }))).toBe(true);
    expect(calls.map((c) => [c.body.chat_id, c.body.message_thread_id, c.body.parse_mode])).toEqual([
      ['-100AGENTIC', 6344, 'HTML'], ['-100AGENTIC', 6345, 'HTML']]);
    expect(calls[0]!.url).toBe('https://api.telegram.org/botTOKEN-x/sendMessage');
  });

  it('보내지 않는 kind·설정 없음·General(1) 은 0장', async () => {
    const { n, calls } = setup();
    expect(await n.send(P({ kind: 'task', body: '백그라운드 작업 완료 · ok' }))).toBe(false);
    expect(await setup(() => null).n.send(P({ kind: 'question', body: '질문 · q' }))).toBe(false);
    const g = setup(() => ({ ...CFG, threads: { decisions: 1, ops: 0 } }));
    expect(await g.n.send(P({ kind: 'question', body: '질문 · q' }))).toBe(false);
    expect(await g.n.send(P({ kind: 'commander', body: '정지' }))).toBe(false);
    expect(calls).toHaveLength(0);
    expect(g.calls).toHaveLength(0);
  });

  it('같은 카드는 10분에 한 번, 한 시간 30장 상한', async () => {
    const { n, calls, tick } = setup();
    const q = P({ kind: 'question', body: '질문 · q', tag: 'ask-1' });
    await n.send(q); await n.send(q);
    expect(calls).toHaveLength(1);
    tick(10 * 60_000);
    await n.send(q);
    expect(calls).toHaveLength(2);
    for (let i = 0; i < 40; i++) await n.send(P({ kind: 'question', body: `질문 · ${i}`, tag: `ask-${i}` }));
    expect(calls).toHaveLength(30);
  });

  it('텔레그램 오류·fetch 예외는 false 로 끝나고 던지지 않는다', async () => {
    expect(await setup(() => CFG, false).n.send(P({ kind: 'question', body: 'x' }))).toBe(false);
    let tries = 0;
    const boom = new TelegramTopicNotifier({ baseUrl: BASE, config: () => CFG, retryDelayMs: 0, fetch: async () => { tries++; throw new Error('net TOKEN-x'); } });
    expect(await boom.send(P({ kind: 'question', body: 'x' }))).toBe(false);
    expect(tries).toBe(2);
  });

  it('네트워크 오류(fetch failed)는 한 번 다시 보내 받으면 true, 로그엔 이름·코드만', async () => {
    let tries = 0;
    const logs: string[] = [];
    const orig = console.error;
    console.error = (m: string) => { logs.push(m); };
    try {
      const n = new TelegramTopicNotifier({
        baseUrl: BASE, config: () => CFG, retryDelayMs: 0,
        fetch: async () => { if (++tries === 1) throw Object.assign(new TypeError('fetch failed TOKEN-x'), { cause: { code: 'ECONNRESET' } }); return { ok: true, status: 200 }; },
      });
      expect(await n.send(P({ kind: 'question', body: '질문 · q' }))).toBe(true);
    } finally { console.error = orig; }
    expect(tries).toBe(2);
    expect(logs).toEqual(['deck telegram: 전송 실패 — 다시 시도 (decisions, TypeError/ECONNRESET)']);
  });
});

describe('loadTgConfig', () => {
  it('env 가 우선, 없으면 .env 파일의 TELEGRAM_BOT_TOKEN·TELEGRAM_AGENTIC_CHAT_ID, 토픽은 env 로 바꿀 수 있다', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'tgt-'));
    const f = path.join(dir, '.env');
    writeFileSync(f, 'OTHER=1\nTELEGRAM_BOT_TOKEN="abc"\nTELEGRAM_AGENTIC_CHAT_ID=-1001\n');
    expect(loadTgConfig({ MSG_TG_ENV_FILE: f })).toEqual({ token: 'abc', chatId: '-1001', threads: { decisions: 6344, ops: 6345 } });
    expect(loadTgConfig({ MSG_TG_ENV_FILE: f, MSG_TG_THREAD_OPS: '77', MSG_TG_THREAD_DECISIONS: '1' })?.threads).toEqual({ decisions: 6344, ops: 77 });
    expect(loadTgConfig({ MSG_TG_BOT_TOKEN: 'e', MSG_TG_CHAT_ID: '-2', MSG_TG_ENV_FILE: f })).toMatchObject({ token: 'e', chatId: '-2' });
    expect(loadTgConfig({ MSG_TG_ENV_FILE: f, MSG_TG_TOPICS: '0' })).toBeNull();
    expect(loadTgConfig({ MSG_TG_ENV_FILE: path.join(dir, 'none') })).toBeNull();
  });
});

describe('PushNotifier mirror', () => {
  it('sendAll 마다 사본 훅을 부르고, 훅이 던져도 웹푸시는 계속된다', async () => {
    const seen: PushPayload[] = [];
    const store = { list: () => [], remove: async () => {} } as unknown as ConstructorParameters<typeof PushNotifier>[0]['store'];
    const push = new PushNotifier({ store, vapid: { publicKey: 'p', privateKey: 'k' }, subject: 'mailto:x@y', titleOf: () => 'T', mirror: (p) => { seen.push(p); throw new Error('x'); } });
    const r = await push.sendAll(P({ kind: 'question', body: '질문 · q' }));
    expect(r).toEqual({ sent: 0, removed: 0 });
    expect(seen).toHaveLength(1);
  });
});

describe('ledger', () => {
  it('보낸 결과를 한 줄씩 남기고 토큰·글자는 적지 않는다', async () => {
    const f = path.join(mkdtempSync(path.join(os.tmpdir(), 'tgl-')), 'l.jsonl');
    const n = new TelegramTopicNotifier({ baseUrl: BASE, config: () => CFG, ledgerFile: f, now: () => 5, fetch: async () => ({ ok: true, status: 200 }) });
    await n.send(P({ kind: 'question', body: '질문 · 비밀 아님', tag: 'ask-9' }));
    // the ledger line is written without waiting (fire-and-forget): wait for the file, not a fixed 50ms
    const raw = await vi.waitFor(() => { const t = readFileSync(f, 'utf8'); if (!t.endsWith('\n')) throw new Error('not yet'); return t; }, { timeout: 5000, interval: 20 });
    expect(JSON.parse(raw.trim())).toEqual({ ts: 5, topic: 'decisions', thread: 6344, kind: 'question', tag: 'ask-9', ok: true, status: 200 });
    expect(raw).not.toContain('TOKEN-x');
    expect(raw).not.toContain('비밀 아님');
  });
});
