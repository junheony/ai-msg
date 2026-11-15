import { describe, expect, it } from 'vitest';
import { findDevText, hasDevText, nameWord, ownerLine, ownerText, sessionName } from './devtext';

describe('findDevText', () => {
  it.each([
    ['today_pnl_krw 가 0', 'snake'],
    ['advanceSetup 이 실패', 'camel'],
    ['han.loop 재시작', 'dotted'],
    ['hold.json 을 확인', 'file'],
    ['mode=off 로 둠', 'assign'],
    ['src/ui/hub/QuantHero.tsx:108 에서', 'path'],
    ['~/jobs/x/BRIEF.md 참고', 'path'],
    ['커밋 a2c00f302423 배포', 'hash'],
    ['PID 12345 로 실행', 'pid'],
    ['포트 9320 에서', 'port'],
    ['max@example.com 으로', 'email'],
    ['chat_id -1001234567890', 'chatid'],
    ['thread 55 에 보냄', 'chatid'],
    ['STATUS: BLOCKED', 'status'],
    ['[DOWN] service is not running', 'log'],
    ['Tests 161 passed (161)', 'log'],
    ['테스트 끝줄 불일치', 'jargon'],
    ['검증 미달 3회', 'jargon'],
    ['ob-collector 가 멈춤', 'unit'],
  ])('%s → %s', (line, kind) => {
    expect(findDevText(line).map((h) => h.kind)).toContain(kind);
  });

  it.each([
    'BTCUSDT 1,234.5 · ETH/USDT', '1.5x 0.69x 4h 15m v6 2.59M', 'iPhone 15 · macOS · eBay', 'binance.com · x.com',
    '@gunggeum_bot 채널', 'OI 4h ≤ −15 % 기준', 'yt-dlp 로 받기', '오늘 손익 +12,300원',
  ])('passes %s', (line) => {
    expect(findDevText(line)).toEqual([]);
  });
});

describe('ownerText', () => {
  it.each([
    ['today_pnl_krw 가 0 이에요', '오늘 손익(원)이 0 이에요'],
    ['검증 미달 3회 · 테스트 끝줄 불일치', '검사를 3번 통과하지 못함 · 보고한 테스트 결과가 실제 실행 결과와 달라요'],
    ['[DOWN] service is not running', '꺼져 있어요 (프로그램이 돌지 않음)'],
    ['메인 watch DOWN · service is not running', '메인 꺼짐'],
    ['PAPER ONLY · LIVE OFF', '모의 거래만 · 실전 꺼짐'],
    ['collector inactive', '수집이 멈춤'],
    ['PARTIAL 새로고침으로 다시 받음', '일부만 끝남 · 새로고침으로 다시 받음'],
  ])('%s → %s', (line, want) => {
    expect(ownerText(line)).toBe(want);
  });

  it('takes out paths with their line, ports, pids and thread ids', () => {
    const out = ownerText('수익 계산 (src/ui/hub/QuantHero.tsx:108) PID 12345 포트 9320 thread 55');
    expect(out).toBe('수익 계산');
    expect(hasDevText(out)).toBe(false);
  });

  it('is idempotent and leaves plain Korean alone', () => {
    const plain = '오늘 손익 +12,300원 · BTC 4h 추세 유지';
    expect(ownerText(plain)).toBe(plain);
    const once = ownerText('research_v4 결과 PASS · n=13');
    expect(ownerText(once)).toBe(once);
    expect(hasDevText(once)).toBe(false);
  });

  it('keeps the raw line for the 개발자 보기 fold only when something changed', () => {
    expect(ownerLine('hold.json 을 확인')).toEqual({ text: '멈춤 설정을 확인', raw: 'hold.json 을 확인' });
    expect(ownerLine('그대로')).toEqual({ text: '그대로', raw: null });
  });
});

describe('names', () => {
  it('reads strategy ids as words', () => {
    expect(nameWord('kpb_15m')).toBe('KPB 15분');
    expect(nameWord('entry_finder_v1')).toBe('타점 찾기 1판');
    expect(nameWord('no_such_thing_here')).toBeNull();
  });

  it('a session name is never left as an identifier', () => {
    expect(hasDevText(sessionName('StandX_volume'))).toBe(false);
    expect(sessionName('맥 정리')).toBe('맥 정리');
  });
});

describe('quoted labels', () => {
  it('says a quoted English label the dictionary knows', () => {
    expect(ownerText("훅 모양 'statement': 채널 중앙값 대비 1.48x (n=18)")).toBe("훅 모양 '서술형': 채널 중앙값 대비 1.48x (표본 18개)");
  });
});
