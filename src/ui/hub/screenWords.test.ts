import { describe, expect, it } from 'vitest';
import { particle, screenTabView, screenWords } from './screenWords';
import type { TabView } from '../../server/hub/controls/tabnext.types';

describe('screenWords — no path, address or data key on screen', () => {
  it('drops a path aside and a bare path (블로그 단계표 문장)', () => {
    const s = screenWords('네이버 블로그 자동 운영봇 하나가 맡음 (~/wiki/blog-handoff-merged-20261111.md). 발행 안전장치: 하루 1편·18시간 간격·정각 예약 경고 — 매일 09시 점검(~/.msg/blog/guard.json).');
    expect(s).toBe('네이버 블로그 자동 운영봇 하나가 맡음. 발행 안전장치: 하루 1편·18시간 간격·정각 예약 경고 — 매일 09시 점검.');
    expect(screenWords('문서 `~/wiki/research/stable-kr-legal-sources-verified.md` 작성')).toBe('문서 작성');
  });
  it('says another job folder as 다른 작업', () => {
    expect(screenWords('토큰이 없어 멈춤 — ~/jobs/msg-unblock-all-20261111 이 보는 중, 로그인은 정하실 일 카드.')).toBe('토큰이 없어 멈춤 — 다른 작업이 보는 중, 로그인은 정하실 일 카드.');
  });
  it('drops mail addresses', () => {
    expect(screenWords('계정 someone.x@gmail.com 로그인 필요')).not.toMatch(/@/);
  });
  it('says data keys in Korean with the right particle (AI 아티스트 할 일)', () => {
    expect(screenWords('라운드가 끝나면 metrics 로 lessons 를 쓰고, references 에 출처')).toBe('라운드가 끝나면 성과 기록으로 배운 점을 쓰고, 참고 곡 목록 에 출처');
    expect(screenWords('metrics 와 함께')).toBe('성과 기록과 함께');
  });
  it('particle follows 받침', () => {
    expect(particle('배운 점', '를')).toBe('을');
    expect(particle('성과 기록', '로')).toBe('으로');
    expect(particle('참고 곡 목록', '와')).toBe('과');
    expect(particle('프롬프트 목록', '를')).toBe('을');
    expect(particle('메일', '으로')).toBe('로');
  });
  it('leaves ordinary text alone', () => {
    expect(screenWords('하루 1편 · 18시간 간격 (예약)')).toBe('하루 1편 · 18시간 간격 (예약)');
    expect(screenWords(null)).toBeNull();
  });
  it('screenTabView cleans every shown sentence and keeps briefs raw', () => {
    const v: TabView = {
      mode: 'artist', now: '정상', recs: [{ id: 'a', title: 'metrics 정리', why: 'lessons 를 씀', eta: '30분', lane: 'go', brief: 'write metrics.json', from: 'goal' }],
      auto: [], timeline: [{ at: '2026-11-15T00:00:00Z', text: '(~/x/y.md) 작성', kind: 'launched' }], score: null, acts: [], decisions: {}, held: [], by: 'rule', locked: false,
      pipe: { rate: 0, stages: [{ key: 's', label: '발행', status: '수동', last: null, trigger: null, human: '점검(~/.msg/blog/guard.json)', owner: false }], blocked: null, next: null, note: '맡음 (~/wiki/a.md)' },
    };
    const out = screenTabView(v);
    expect(JSON.stringify({ ...out, recs: out.recs.map((r) => ({ ...r, brief: '' })) })).not.toMatch(/~\/|metrics|lessons/);
    expect(out.recs[0]!.brief).toBe('write metrics.json');
  });
});
