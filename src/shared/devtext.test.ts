import { describe, expect, it } from 'vitest';
import { findBrokenKo, findDevText, hasDevText, hasSecret, nameWord, ownerLine, ownerText, sessionName } from './devtext';
import { scrubAgent } from './human-text';
import { screenWords } from '../ui/hub/screenWords';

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
  it('uses the exact owner-facing alias for the agent work project', () => {
    expect(sessionName('agentic-harness')).toBe('에이전트 작업');
    expect(sessionName('agentic-harness review')).toBe('agentic-harness review');
    expect(sessionName('my-agentic-harness')).toBe('my-agentic-harness');
    expect(sessionName('Agentic Harness')).toBe('Agentic Harness');
  });
});

describe('quoted labels', () => {
  it('says a quoted English label the dictionary knows', () => {
    expect(ownerText("훅 모양 'statement': 채널 중앙값 대비 1.48x (n=18)")).toBe("훅 모양 '서술형': 채널 중앙값 대비 1.48x (표본 18개)");
  });
});

// P0-1 (2026-11-15): a key or its folder is not shown at all — not masked, not as "키 경로" — and a line around it is
// said without it.
describe('keys and secret places', () => {
  const SSH = 'demo.pem 10.1.2.3서버접속해보자 ssh -i ~/.ssh/demo.pem ubuntu@10.1.2.3';
  it.each([SSH, '~/.ssh/id_ed25519 로 접속', 'id_rsa.pub 를 붙여 넣기', '/home/u/.config/deck/token 을 읽음', '.env.local 에 넣음', 'api_key=sk-abc123 그대로'])('finds %s', (line) => {
    expect(hasSecret(line)).toBe(true);
    expect(findDevText(line).map((h) => h.kind)).toContain('secret');
  });
  it.each(['BTC 키 레벨 3개', '열쇠 모양 버튼', 'keynote 발표', 'monkey.png 그림'])('passes %s', (line) => {
    expect(hasSecret(line)).toBe(false);
  });
  it('says the readable part, with no trace of the key, the command or the server it opened', () => {
    for (const out of [ownerText(SSH), sessionName(SSH)]) {
      expect(out).toBe('서버접속해보자');
      expect(out).not.toMatch(/ssh|pem|10\.1|ubuntu|\*{2,}|숨김/);
    }
    expect(ownerText('~/.ssh/id_ed25519 로 접속')).toBe('접속');
  });
});

// P0-6 (2026-11-15): a name taken out leaves no particle behind ("성과 기록 에 와 함께", "는 없어서( 없음) 만 읽었어요").
describe('no broken sentence once names go', () => {
  it.each([
    ['성과 기록 에 와 함께 적는', '조사 두 개'],
    ['(일부만 확인): 는 없어서 만 읽었어요', '조사로 시작'],
    ['는 없어서 만 읽었어요', '조사로 시작'],
    ['opentape 에 , 두 페이지', '조사 뒤 쉼표'],
    ['없어서( 없음) 읽음', '빈 괄호'],
    ['일부러 멈춘 2곳()은 빼고', '빈 괄호'],
  ])('findBrokenKo %s → %s', (line, kind) => {
    expect(findBrokenKo(line).map((b) => b.kind)).toContain(kind);
  });
  it.each(['기존 PRO 를 찾아 설계안을 고쳤어요', '이 파일은 11/02 작성', 'BTC 가 올랐다.', '24h / 7d / 28d', '(공개 데이터, 로그인 없음)로', '목표는 3개 · 남은 일 2개', 'ETH/USDT 1시간'])('passes %s', (line) => {
    expect(findBrokenKo(line)).toEqual([]);
  });

  it.each([
    // a name with a particle on it keeps a stand-in noun, with the particle agreeing
    ['SUCCESS (일부만 확인): ~/wiki/bots/a.md 는 없어서(~/wiki/b.md 없음) ~/wiki/c.md 만 읽었어요.', '완료 · (일부만 확인): 문서는 없어서(문서 없음) 문서만 읽었어요.'],
    ['src/x.ts 로 옮김', '파일로 옮김'],
    ['opentape 에 /artists, /tracks 두 페이지가 생겼고', 'opentape 에 artists, tracks 두 페이지가 생겼고'],
    // a name the layer knows is said; a name it does not know goes with its particle
    ['round.json metrics 에 as_of 와 함께 적는다', 'metrics 에 확인 시각과 함께 적는다'],
    ['zz_unknown_field 를 고침', '고침'],
  ])('ownerText %s', (raw, said) => {
    expect(ownerText(raw)).toBe(said);
    expect(findBrokenKo(ownerText(raw))).toEqual([]);
  });

  it('the AI 아티스트 goal line reads as a whole sentence on its card (server scrub → screen words)', () => {
    const goal = '발행 주소(published_url)가 있는 곡의 조회수·좋아요·댓글을 yt-dlp(공개 데이터, 로그인 없음)로 하루 한 번 모아 round.json metrics 에 as_of 와 함께 적는 수집기를 만든다';
    const shown = screenWords(scrubAgent(goal)!);
    expect(shown).toBe('발행 주소가 있는 곡의 조회수·좋아요·댓글을 yt-dlp(공개 데이터, 로그인 없음)로 하루 한 번 모아 성과 기록에 확인 시각과 함께 적는 수집기를 만든다');
    expect(findBrokenKo(shown)).toEqual([]);
    expect(findDevText(shown)).toEqual([]);
  });
});

// 2026-11-19 (영상 탭 루프 기록): grader lines said in the owner's words
describe('grader lines', () => {
  it.each([
    ['보고서는 2026-11-17T17:07:16 으로 적음', '보고서는 11/17 17:07 으로 적음'],
    ['채점 2026-11-17T08:00:00Z 기준', '채점 11/17 17:00 기준'],
    ["'47편 max 1700' 등", "'47편 최고 1700' 등"],
    ['`msg-report-line test` 실제 실행 출력이 없다(PATH 문제로', '보고 형식 검사 실제 실행 출력이 없다(실행 경로 문제로'],
    ['`.command` 파일 저장', '명령 기록 파일 저장'],
    ['REPORT에 STATUS 줄 외', '작업 보고에 상태 줄 외'],
    ['다시 채점: haiku@c 8점 미달', '다시 채점: 8점 미달'],
    ['목표 점검: video — 목표와 지금의 차이', '목표 점검: 영상 — 목표와 지금의 차이'],
    ['meta 파일이 비어 있음', '기본 정보 파일이 비어 있음'],
    ['guard 가 막음', '안전장치가 막음'],
    ['journal 에 warn 3건', '시스템 기록에 경고 3건'],
  ])('ownerText %s', (raw, said) => {
    expect(ownerText(raw)).toBe(said);
    expect(findDevText(ownerText(raw))).toEqual([]);
  });
  it('an English sentence keeps its words (alert / scheduled are words there)', () => {
    expect(ownerText('The alert was scheduled for noon')).toBe('The alert was scheduled for noon');
  });
  it('tickers still pass', () => {
    expect(findDevText('BTC 가 올랐다')).toEqual([]);
  });
});
