import { describe, expect, it } from 'vitest';
import { easyAlert, isTechnical, loadErrorText, plain, plainLine } from './plain';

describe('plain', () => {
  it('puts units, files, config keys, ports and English enums into words', () => {
    expect(plain('wallet-intel.service 실패')).toBe('자동 실행 작업 실패');
    expect(plain('X API 꺼짐 (x_api.enabled=false)')).toBe('X API 꺼짐');
    expect(plain('v9pp-ex 실패 (exit-code)')).toBe('v9pp-ex 실패');
    expect(plain('DRY RUN')).toBe('모의 실행');
    expect(plain('트레이딩룸 warn')).toBe('트레이딩룸 주의');
    expect(plain('트레이딩룸 :8830')).toBe('트레이딩룸');
    expect(plain('box snapshot stale >24h')).toBe('box snapshot 오래됨 >24h');
    expect(plain('codex-cli 0.159.2')).toBe('설치됨');
    expect(plain('~/.config/nexus/trade.env 확인')).toBe('설정 파일 확인');
    expect(plain('설정 파일에 키 입력 → python3 scripts/keys.py keys-check')).toBe('설정 파일에 키 입력 → 스크립트 실행');
    expect(plain('~/.config/keys.env 에 키 입력')).toBe('설정 파일에 키 입력');
    expect(plain('서버 2대는 systemd')).toBe('서버 2대는 자동 실행');
    expect(plain('TYPECAST_API_KEY 없음')).toBe('설정값 없음');
    expect(plain("'sprinkler-independent-activation' 무음 시각 초과")).toBe('「sprinkler independent activation」 무음 시각 초과');
    expect(plain('vf-alba-theater-20261104-151 렌더 실패')).toBe('「vf alba theater」 렌더 실패');
    expect(plain('neon-apex-supercar.bak-20261031 v3.1.0 후보')).toBe('neon-apex-supercar 백업 v3.1.0 후보');
  });
  it('leaves a plain sentence and its separators alone, and is idempotent', () => {
    const s = '프린터 4대 중 3대 가동 · sub1 정지';
    expect(plain(s)).toBe(s);
    expect(plain(plain('wallet-intel.service 실패'))).toBe('자동 실행 작업 실패');
  });
});

describe('isTechnical / plainLine', () => {
  it('flags traces, URLs and identifier lists, not sentences', () => {
    expect(isTechnical('yb.sched: job ai_news failed: RuntimeError')).toBe(true);
    expect(isTechnical('temporary-express-draco-uifscon.vercel.app https://x.dev')).toBe(true);
    expect(isTechnical('flash_crash, dwf_setup, gap_fill 외 11')).toBe(true);
    expect(isTechnical('전원·네트워크 확인')).toBe(false);
  });
  it('keeps the raw text for 자세히 only when something was rewritten or hidden', () => {
    expect(plainLine('정상 운영 중', '조치 없음')).toEqual({ text: '정상 운영 중', hint: '조치 없음', detail: null });
    const p = plainLine('wallet-intel.service 실패', 'yb.sched: job failed: RuntimeError');
    expect(p.text).toBe('자동 실행 작업 실패');
    expect(p.hint).toBeNull();
    expect(p.detail).toContain('wallet-intel.service');
  });
});

describe('plain: ports and CLI asides', () => {
  it('drops a bare port after 대시보드 and a parenthesised CLI aside', () => {
    expect(plain('프린터 상태 불러오는 중 (대시보드 8765 응답 10초+)')).toBe('프린터 상태 불러오는 중 (대시보드 응답 10초+)');
    expect(plain('터미널 모드 상단 칩 → Gemini → 다시 로그인 (agy TUI, 끝나면 q)')).toBe('터미널 모드 상단 칩 → Gemini → 다시 로그인');
  });
});

describe('loadErrorText', () => {
  it('a browser timeout is said in plain Korean; the panel\'s own sentence stays', () => {
    const t = new DOMException('signal timed out', 'TimeoutError');
    expect(loadErrorText(t)).toBe('상태를 늦게 받아 다시 시도해요. 잠시 뒤 새로고침해 보세요.');
    expect(loadErrorText(new Error('signal timed out'))).not.toMatch(/signal|timed/);
    expect(loadErrorText(new TypeError('Failed to fetch'))).toBe('서버에 연결하지 못했어요. 잠시 뒤 다시 불러와 보세요.');
    expect(loadErrorText(new Error('서버가 응답하지 않았어요 (503). 잠시 뒤 다시 불러와 보세요.'))).toBe('서버가 응답하지 않았어요 (503). 잠시 뒤 다시 불러와 보세요.');
  });
  it('says an HTTP call failure in words, the route and urlopen text left for 자세히 (2026-11-18 디자인 린트)', () => {
    expect(plain('ver2 페이퍼 엔진 오류 1건 · BTC 15m: OKX GET failed /api/v5/market/candles error: <urlopen error [Errno 101] Network is unreachable>')).toBe('ver2 페이퍼 엔진 오류 1건 · BTC 15m: OKX 요청 실패');
    expect(plain('OKX GET failed /api/v5/market/candles error')).toBe('OKX 요청 실패');
  });
});

describe('easyAlert (OPS 주의: 경로 없이 쉬운 말)', () => {
  it('/api/ops 응답 없음 → 쉬운 문장, 경로는 raw 에만', () => {
    const e = easyAlert('/api/ops 응답 없음 · 오류 — 7일 비용 버킷 없음')!;
    expect(e.text).toBe('OPS 자료를 못 받았어요 · 7일 비용을 계산 못 해요');
    expect(e.text).not.toMatch(/\/api|오류|버킷/);
    expect(e.raw).toContain('/api/ops');
  });
  it('프린터 상태 응답 없음 (미러 값 표시) 만 바꾸고, 미러도 없을 때는 그대로 둔다', () => {
    expect(easyAlert('프린터 상태 응답 없음 · 오류 — 미러 파일 값 표시')!.text).toBe('프린터 상태를 못 받았어요 · 저장해 둔 값을 보여줘요');
    expect(easyAlert('프린터 상태 응답 없음 · 오류')).toBeNull();
    expect(easyAlert('sub1 하트비트 정지')).toBeNull();
  });
});
