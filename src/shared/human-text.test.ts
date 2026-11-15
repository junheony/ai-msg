import { describe, expect, it } from 'vitest';
import { agentTokens, isAgentText, say, sayOrNull, SCREEN_BAN, scrubAgent } from './human-text';
import { OWNER_EXAMPLES } from './human-text.fixtures';


describe('human-text', () => {
  it('flags every owner example as agent text', () => {
    for (const x of OWNER_EXAMPLES) expect(isAgentText(x), x).toBe(true);
  });

  it('leaves a sentence a person reads alone', () => {
    for (const x of ['BSC 노드 저장공간 늘리기', 'ROT SIGNAL visual overhaul', 'PR 머지 승인', '이번 주 한도 97% 사용', '아티스트 탭 화면 붙이기']) {
      expect(agentTokens(x), x).toEqual([]);
      expect(say(x)).toBe(x);
    }
  });

  it('scrubs the tokens and keeps the words, or gives up', () => {
    expect(scrubAgent('자동 수리 — 막힘: 오너: watch-any-token.timer 사후 승인(id 20261109T170048Z-watch-any-token-enable) 승인 또는 거절')).toBe('자동 수리 막힘: 오너: 사후 승인 승인 또는 거절');
    expect(scrubAgent('watch-any-token.timer')).toBeNull();
    expect(scrubAgent('2.3.6 2.3.5')).toBeNull();
    expect(scrubAgent('failed-units-fix-20261109 는 BSC 공용 노드가 느려서 멈췄어요')).toBe('작업은 BSC 공용 노드가 느려서 멈췄어요'); // the job's name goes, the sentence keeps its subject (P0-6)
  });

  it('say(): never returns a banned line; with nothing left, the tab and 작업 정리 중', () => {
    for (const x of OWNER_EXAMPLES) {
      const out = say(x, 'NEXUS');
      expect(out).not.toMatch(SCREEN_BAN);
      expect(isAgentText(out), out).toBe(false);
    }
    expect(say('20261110T010540-f30f816835d4', 'NEXUS')).toBe('NEXUS 작업 정리 중');
    expect(say('msg-loop · msg-approvals-triage-20261110')).toBe('작업 정리 중');
    expect(sayOrNull('watch-any-token.timer')).toBeNull();
  });
});
