import { appendFile, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { PushPayload } from './PushNotifier';

/**
 * 웹푸시 옆 텔레그램 사본 (2026-11-15 tg-agentic-connect): 정하실 일·운영 알림을 Agentic 슈퍼그룹의 MSG 전용 토픽 2개로.
 * 발송 전용 — getUpdates 는 하지 않는다(Hermes 와 같은 그룹이라 업데이트를 훔치지 않게).
 * 봇은 NEXUS 알람 봇(dwf_pattern_bot)과 같다. 토큰은 저장소·로그에 두지 않고 보낼 때 env 로 읽는다:
 *   MSG_TG_BOT_TOKEN · MSG_TG_CHAT_ID 가 있으면 그것, 없으면 MSG_TG_ENV_FILE(기본 ~/arbitrage-nexus/.env)의
 *   TELEGRAM_BOT_TOKEN · TELEGRAM_AGENTIC_CHAT_ID. 토픽은 MSG_TG_THREAD_DECISIONS · MSG_TG_THREAD_OPS 로 바꿀 수 있다.
 * 끄기: MSG_TG_TOPICS=0.
 */

export type TopicKey = 'decisions' | 'ops';

/** Agentic 에 dwf_pattern_bot 이 만든 MSG 토픽(11-15). General(1)·Hermes 토픽으로는 보내지 않는다. */
export const DEFAULT_THREADS: Record<TopicKey, number> = { decisions: 6344, ops: 6345 };
const MIN_THREAD = 2; // 1 = General(Hermes 대화)
const DEDUP_MS = 10 * 60_000;
const HOURLY_CAP = 30;

/**
 * kind → 토픽 (pure). null = 텔레그램으로 안 보냄.
 * 정하실 일: 질문 · 권한 요청(승인함 카드는 TelegramDecideSync). 운영: 실패한 턴 · 실패/중지된 백그라운드 작업 · 사령탑 판정.
 * 조용히 끝난 턴·성공한 작업·테스트는 보내지 않는다(하루 100건 안팎이라 토픽이 묻힌다 — MSG_INPUT 2·3).
 */
export function topicFor(p: PushPayload): TopicKey | null {
  switch (p.kind) {
    case 'question':
    case 'permission':
      return 'decisions';
    // 승인함 카드는 TelegramDecideSync 가 보낸다(정하실 일 규칙 하나 · message_id 를 기억해 상태가 바뀌면 같은 메시지를 고침)
    case 'approval':
      return null;
    case 'commander':
    case 'notice':
      return 'ops';
    case 'task':
      return /작업 (실패|중지)/.test(p.body) ? 'ops' : null;
    case 'turn':
      return /^실패|자동 재시도|실패 요약/.test(p.body) ? 'ops' : null;
    default:
      return null;
  }
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** "질문 · 무엇" → ["질문", "무엇"]. 앞말이 없으면 ["", 전체]. */
function splitHead(body: string): [string, string] {
  const i = body.indexOf(' · ');
  return i > 0 && i <= 16 ? [body.slice(0, i), body.slice(i + 3)] : ['', body];
}

export function linkFor(p: PushPayload, baseUrl: string): string {
  const base = baseUrl.replace(/\/+$/, '');
  if (p.kind === 'approval') return `${base}/?hub=home`;
  if (p.kind === 'notice') return `${base}/?hub=trading#entry`;
  return p.sessionId ? `${base}/?session=${encodeURIComponent(p.sessionId)}` : `${base}/`;
}

/** 카드 한 장(HTML): 무엇이 / 왜 / 다음 행동 / MSG 링크. pure. */
export function formatCard(p: PushPayload, topic: TopicKey, baseUrl: string): string {
  const [head, rest] = splitHead(p.body);
  const what = rest || p.body;
  const remind = /아직 답을 기다립니다/.test(p.body);
  let tag: string;
  let why: string;
  let next: string;
  if (p.kind === 'approval') {
    tag = '승인함';
    why = '오너 승인 없이는 진행하지 않는 일(머지·재시작·배포·키·실거래 등)이 승인함에 올라왔습니다';
    next = 'MSG 홈 승인함에서 승인 또는 거절';
  } else if (p.kind === 'permission') {
    tag = '권한 요청';
    why = remind ? '권한 요청에 아직 답이 없어 작업이 멈춰 있습니다' : '에이전트가 이 도구를 쓰기 전에 허락을 기다리며 멈췄습니다';
    next = '세션을 열어 허용 또는 거부';
  } else if (p.kind === 'question') {
    tag = '질문';
    why = remind ? '질문에 아직 답이 없어 작업이 멈춰 있습니다' : '에이전트가 답을 받아야 다음 단계로 갈 수 있습니다';
    next = '세션을 열어 답하기';
  } else if (p.kind === 'notice') {
    tag = head || '알림';
    why = '자동으로 돌던 계산이 끝났습니다';
    next = '할 일 없음 — 궁금하면 MSG 에서 숫자 보기';
  } else if (p.kind === 'commander') {
    tag = '사령탑';
    why = '총사령탑이 자동 턴을 판정했습니다(사람 필요·완료·정지)';
    next = '세션을 열어 판정 이유를 보고 이어갈지 정하기';
  } else if (p.kind === 'task') {
    tag = head || '백그라운드 작업';
    why = '백그라운드 작업이 성공으로 끝나지 않았습니다';
    next = '세션을 열어 실패 원인을 보고 다시 돌리거나 멈추기';
  } else {
    tag = /자동 재시도/.test(p.body) ? '턴 실패 · 재시도 예정' : '턴 실패';
    why = /자동 재시도/.test(p.body) ? '턴이 실패해 정해진 시각에 자동으로 다시 시도합니다' : '에이전트 턴이 오류로 끝났습니다';
    next = /자동 재시도/.test(p.body) ? '그대로 두면 자동 재시도 — 같은 실패가 반복되면 세션을 열어 확인' : '세션을 열어 오류를 보고 다시 보내기';
  }
  const icon = topic === 'decisions' ? '🙋' : '🛠';
  return [
    `${icon} <b>${esc(tag)}${remind ? ' · 재알림' : ''}</b> — ${esc(p.title)}`,
    `무엇이: ${esc(what)}`,
    `왜: ${esc(why)}`,
    `다음 행동: ${esc(next)}`,
    `<a href="${esc(linkFor(p, baseUrl))}">MSG 에서 열기</a>`,
  ].join('\n');
}

export type TgConfig = { token: string; chatId: string; threads: Record<TopicKey, number> } | null;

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

/** env → 설정. 토큰·chat 이 없거나 꺼져 있으면 null(보내지 않음). 매 발송마다 읽어 .env 를 고치면 재시작 없이 먹는다. */
export function loadTgConfig(env: NodeJS.ProcessEnv = process.env, home = os.homedir()): TgConfig {
  if (env.MSG_TG_TOPICS === '0') return null;
  const file = env.MSG_TG_ENV_FILE ?? path.join(home, 'arbitrage-nexus', '.env');
  const dot = env.MSG_TG_BOT_TOKEN && env.MSG_TG_CHAT_ID ? {} : readDotenv(file);
  const token = env.MSG_TG_BOT_TOKEN || dot.TELEGRAM_BOT_TOKEN || '';
  const chatId = env.MSG_TG_CHAT_ID || dot.TELEGRAM_AGENTIC_CHAT_ID || '';
  if (!token || !chatId) return null;
  const num = (v: string | undefined, d: number) => { const n = Number(v); return Number.isInteger(n) && n >= MIN_THREAD ? n : d; };
  return { token, chatId, threads: { decisions: num(env.MSG_TG_THREAD_DECISIONS, DEFAULT_THREADS.decisions), ops: num(env.MSG_TG_THREAD_OPS, DEFAULT_THREADS.ops) } };
}

export type TgFetch = (url: string, init: { method: 'POST'; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number }>;

export class TelegramTopicNotifier {
  private readonly lastByTag = new Map<string, number>();
  private sentAt: number[] = [];

  constructor(private readonly opts: {
    baseUrl: string;
    config?: () => TgConfig;
    fetch?: TgFetch;
    now?: () => number;
    /** 보낸 결과 한 줄씩(ts·topic·thread·kind·tag·ok·status — 글자·토큰 없음). 토픽별 도착 건수를 세는 데 쓴다. */
    ledgerFile?: string;
    /** 네트워크 오류 뒤 한 번 다시 보내기 전 대기(기본 2초, 테스트는 0). */
    retryDelayMs?: number;
  }) {}

  private record(row: Record<string, unknown>): void {
    if (!this.opts.ledgerFile) return;
    appendFile(this.opts.ledgerFile, `${JSON.stringify(row)}\n`, () => {});
  }

  /** Fire-and-forget. true = 텔레그램이 받았다. 어떤 오류도 웹푸시를 막지 않는다. */
  async send(p: PushPayload): Promise<boolean> {
    try {
      const topic = topicFor(p);
      if (!topic) return false;
      const cfg = (this.opts.config ?? loadTgConfig)();
      if (!cfg) return false;
      const thread = cfg.threads[topic];
      if (!Number.isInteger(thread) || thread < MIN_THREAD) return false;
      const now = this.opts.now?.() ?? Date.now();
      // 같은 카드(tag)는 10분에 한 번, 전체는 한 시간 30장까지 — 폭주가 토픽을 묻지 않게.
      const key = `${topic}:${p.tag}:${p.body}`;
      const last = this.lastByTag.get(key);
      if (last !== undefined && now - last < DEDUP_MS) return false;
      this.sentAt = this.sentAt.filter((t) => now - t < 3600_000);
      if (this.sentAt.length >= HOURLY_CAP) return false;
      this.lastByTag.set(key, now);
      for (const [k, t] of this.lastByTag) if (now - t > DEDUP_MS) this.lastByTag.delete(k);
      this.sentAt.push(now);
      const f: TgFetch = this.opts.fetch ?? ((url, init) => fetch(url, init));
      const init = {
        method: 'POST' as const,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: cfg.chatId, message_thread_id: thread, text: formatCard(p, topic, this.opts.baseUrl), parse_mode: 'HTML', disable_web_page_preview: true }),
      };
      const url = `https://api.telegram.org/bot${cfg.token}/sendMessage`;
      let r: { ok: boolean; status: number };
      try {
        r = await f(url, init);
      } catch (err) {
        // 네트워크 순간 끊김(undici "fetch failed" = TypeError, 11-15 09:04 1건)은 한 번만 다시 보낸다. 오류는 이름·cause 코드만(토큰·글자 없음).
        console.error(`deck telegram: 전송 실패 — 다시 시도 (${topic}, ${errCode(err)})`);
        await new Promise((res) => setTimeout(res, this.opts.retryDelayMs ?? 2000));
        try {
          r = await f(url, init);
        } catch (err2) {
          console.error(`deck telegram: 전송 실패 (${topic}, ${errCode(err2)})`);
          this.record({ ts: now, topic, thread, kind: p.kind, tag: p.tag, ok: false, status: 0, err: errCode(err2) });
          return false;
        }
      }
      if (!r.ok) console.error(`deck telegram: 전송 실패 (${topic}, HTTP ${r.status})`);
      this.record({ ts: now, topic, thread, kind: p.kind, tag: p.tag, ok: r.ok, status: r.status });
      return r.ok;
    } catch (err) {
      console.error(`deck telegram: 전송 실패 (${errCode(err)})`);
      return false;
    }
  }
}

/** 오류 → "TypeError/ETIMEDOUT" 같은 짧은 코드. message 는 쓰지 않는다(URL 에 토큰이 있을 수 있다). */
export function errCode(err: unknown): string {
  if (!(err instanceof Error)) return 'error';
  const c = (err as { cause?: { code?: unknown } }).cause?.code;
  return typeof c === 'string' && /^[A-Z0-9_]{2,40}$/.test(c) ? `${err.name}/${c}` : err.name;
}
