import { describe, expect, it } from 'vitest';
import { gateMessage, parseCommand, resolveRef, type Candidate } from './TelegramCommands';

describe('parseCommand', () => {
  it.each([
    ['상태', { kind: 'status' }],
    ['  상태  ', { kind: 'status' }],
    ['/상태', { kind: 'status' }],
    ['ㅅㅌ', { kind: 'status' }],
    ['STATUS', { kind: 'status' }],
    ['승인 2', { kind: 'decide', verb: 'ok', ref: '2' }],
    ['ㅅㅇ 2', { kind: 'decide', verb: 'ok', ref: '2' }],
    ['반려   로그인', { kind: 'decide', verb: 'no', ref: '로그인' }],
    ['ㅂㄹ 3', { kind: 'decide', verb: 'no', ref: '3' }],
    ['다시 1', { kind: 'decide', verb: 'again', ref: '1' }],
    ['할 일 로그인 문구 고쳐줘', { kind: 'ask', text: '로그인 문구 고쳐줘' }],
    ['할일: 로그인 문구 고쳐줘', { kind: 'ask', text: '로그인 문구 고쳐줘' }],
    ['멈춰', { kind: 'loop', on: false }],
    ['다시 돌려', { kind: 'loop', on: true }],
    ['다시돌려', { kind: 'loop', on: true }],
  ])('%s', (text, want) => { expect(parseCommand(text)).toEqual(want); });

  it('「다시」 alone, a bare verb and chatter are not commands', () => {
    for (const t of ['', '다시', '승인', '반려', '할 일', '안녕하세요', '상태가 어때?']) expect(parseCommand(t).kind).toBe('unknown');
  });

  it('trading, money, key and public-deploy asks are refused, never run', () => {
    for (const t of ['할 일 BTC 매수해줘', '할 일 실거래 켜줘', '할 일 입금 처리', '할 일 api 키 바꿔줘', '할 일 공개 배포해']) {
      const c = parseCommand(t);
      expect(c.kind).toBe('refuse');
      expect(JSON.stringify(c)).toContain('MSG에서 직접 정해 주세요');
    }
  });
});

describe('gateMessage', () => {
  const g = { ownerId: '111', chatId: '-100', thread: 6344 };
  const m = { text: '상태', from: { id: 111 }, chat: { id: -100 }, message_thread_id: 6344 };
  it('accepts the owner in the 정하실 일 thread of the Agentic chat', () => { expect(gateMessage(m, g)).toBe('accept'); });
  it('ignores another person, a bot, another chat, an edit, a reply to a card, a missing owner id', () => {
    expect(gateMessage({ ...m, from: { id: 222 } }, g)).toBe('ignore');
    expect(gateMessage({ ...m, from: { id: 111, is_bot: true } }, g)).toBe('ignore');
    expect(gateMessage({ ...m, chat: { id: -200 } }, g)).toBe('ignore');
    expect(gateMessage({ ...m, edit_date: 1 }, g)).toBe('ignore');
    expect(gateMessage({ ...m, reply_to_message: { message_id: 7001 } }, g)).toBe('ignore');
    expect(gateMessage(m, { ...g, ownerId: null })).toBe('ignore');
  });
  it('the owner in another thread is told once, not obeyed', () => {
    expect(gateMessage({ ...m, message_thread_id: 6345 }, g)).toBe('wrong-topic');
    expect(gateMessage({ ...m, message_thread_id: undefined }, g)).toBe('wrong-topic');
  });
});

describe('resolveRef', () => {
  const list: Candidate[] = [
    { id: '2026-login-a', title: 'Suno 로그인 정하기', key: 'aaaaaaaaaaaa' },
    { id: '2026-login-b', title: 'Suno 로그인 문구', key: 'bbbbbbbbbbbb' },
    { id: '2026-merge-c', title: '브랜치 머지', key: 'cccccccccccc' },
  ];
  it('number, key, id, unique title part', () => {
    expect(resolveRef('3', list)).toEqual({ ok: true, id: '2026-merge-c' });
    expect(resolveRef('#1', list)).toEqual({ ok: true, id: '2026-login-a' });
    expect(resolveRef('bbbbbbbbbbbb', list)).toEqual({ ok: true, id: '2026-login-b' });
    expect(resolveRef('2026-login-a', list)).toEqual({ ok: true, id: '2026-login-a' });
    expect(resolveRef('머지', list)).toEqual({ ok: true, id: '2026-merge-c' });
  });
  it('an ambiguous part lists candidates and picks nothing; unknown is none', () => {
    const r = resolveRef('로그인', list);
    expect(r.ok).toBe(false);
    if (!r.ok) { expect(r.why).toBe('ambiguous'); expect(r.candidates).toHaveLength(2); }
    expect(resolveRef('9', list)).toMatchObject({ ok: false, why: 'none' });
    expect(resolveRef('없는일', list)).toMatchObject({ ok: false, why: 'none' });
  });
});
