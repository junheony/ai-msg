import { describe, expect, it } from 'vitest';
import { lessonBriefSection, lessonFamily, pickLessons, repeatStats, stripLessons, warnedFamilies } from './lesson-pick';
import type { Lesson } from './loop-learn';

let n = 0;
const g = (run: string, title: string, rule?: string, ts?: string): Lesson => ({
  ts: ts ?? new Date(Date.UTC(2026, 10, 1, 0, n++)).toISOString(), kind: 'graded', ref: `${run}#1#${n}`, title, note: '', ...(rule ? { rule } : {}),
});
const owner = (title: string, note = ''): Lesson => ({ ts: new Date(Date.UTC(2026, 10, 2, 0, n++)).toISOString(), kind: 'rejected', ref: `ap-${n}`, title, note });
const END = '테스트 evidence 끝줄 불일치';

describe('lessonFamily', () => {
  it('puts the same mistake in other words in one family', () => {
    expect(lessonFamily({ title: END })).toBe('test-evidence');
    expect(lessonFamily({ title: '채점 지적', rule: 'REPORT 의 테스트 줄에 evidence 끝줄을 그대로 붙인다' })).toBe('test-evidence');
    expect(lessonFamily({ title: '테스트 3건 실패' })).toBe('test-failed');
    expect(lessonFamily({ title: '테스트 12건 실패' })).toBe('test-failed');
    expect(lessonFamily({ title: '화면 라이브 샷 부족' })).toBe('live-shot');
  });
  it('an unknown lesson is its title without numbers and brackets', () => {
    expect(lessonFamily({ title: '표 행 12개가 (390) 에서 잘림' })).toBe(lessonFamily({ title: '표 행 3개가 (1440) 에서 잘림' }));
    expect(lessonFamily({ title: '표 행 3개가 잘림' })).toMatch(/^x:/);
  });
});

describe('pickLessons', () => {
  it('a family seen in two runs is banned with its concrete rule, not the title', () => {
    const p = pickLessons([g('jobs:a', END), g('jobs:b', '채점 지적', '끝줄을 고쳐 쓰지 말 것')], { title: '로그 정리' });
    expect(p.banned).toHaveLength(1);
    expect(p.banned[0]).toMatchObject({ id: 'test-evidence', runs: 2 });
    expect(p.banned[0]!.rule).toContain('마지막 줄 그대로');
    expect(p.related).toEqual([]);
  });
  it('the same run twice is not a repeat', () => {
    const p = pickLessons([g('jobs:a', END), g('jobs:a', END)], { title: '로그 정리' });
    expect(p.banned).toEqual([]);
    expect(p.related.map((l) => l.title)).toEqual([END]);
  });
  it('a screen rule only reaches a screen job', () => {
    const ls = [g('jobs:a', '화면 라이브 샷 부족'), g('jobs:b', '화면 라이브 샷 부족')];
    expect(pickLessons(ls, { title: '크론 로그 회전' }).banned).toEqual([]);
    expect(pickLessons(ls, { title: '대시보드 카드 정렬' }).banned.map((b) => b.id)).toEqual(['live-shot']);
    expect(pickLessons(ls, { title: '정리', cwd: '/x/web/app' }).banned.map((b) => b.id)).toEqual(['live-shot']);
  });
  it('an unknown lesson goes in only when it shares words with the brief or came from the run it continues', () => {
    const l = g('jobs:a', '환율 캐시 만료를 무시함', '환율 캐시는 10분 뒤 만료시킨다');
    expect(pickLessons([l], { title: '블로그 글 교정' }).related).toEqual([]);
    expect(pickLessons([l], { title: '환율 캐시 고치기' }).related).toEqual([l]);
    expect(pickLessons([l], { title: '블로그 글 교정', runs: ['jobs:a'] }).related).toEqual([l]);
  });
  it('particles do not hide a shared word', () => {
    const l = g('jobs:a', '환율을 캐시에서 읽음', '환율은 캐시에서 읽지 않는다');
    expect(pickLessons([l], { title: '환율이 캐시로 들어감' }).related).toEqual([l]);
  });
  it('an old repeat stays banned when twenty newer lessons came after it', () => {
    const ls = [g('jobs:a', END), g('jobs:b', END), ...Array.from({ length: 20 }, (_, i) => g(`jobs:n${i}`, `무관한 지적 ${'가나다라마바사아자차'[i % 10]}${i}`))];
    expect(pickLessons(ls, { title: '아무 일' }).banned.map((b) => b.id)).toEqual(['test-evidence']);
  });
  it("the owner's rejections always go in, newest first, capped", () => {
    const os = Array.from({ length: 8 }, (_, i) => owner(`거절 ${i}`));
    const p = pickLessons(os, { title: '무관' });
    expect(p.owner.map((l) => l.title)).toEqual(['거절 7', '거절 6', '거절 5', '거절 4', '거절 3', '거절 2']);
  });
  it('one lesson per family in related', () => {
    const p = pickLessons([g('jobs:a', '산출물 없음'), g('jobs:a', '산출물 없음')], { title: 'x' });
    expect(p.related).toHaveLength(1);
  });
});

describe('lessonBriefSection', () => {
  it('writes the 금지 section on top, the related lessons after, and a marker of the banned families', () => {
    const s = lessonBriefSection([g('jobs:a', END), g('jobs:b', END), g('jobs:c', '남긴 프로세스 누락'), owner('대시보드 방향 거절', '색이 너무 많다')], { title: '정리' });
    const lines = s.split('\n');
    expect(lines[0]).toBe('## 같은 실수 반복 — 금지 (자동 포함)');
    expect(s).toContain('- 금지: 테스트 evidence 끝줄 불일치 (2개 작업에서 반복) → `테스트:` 줄은');
    expect(s).toContain('## 지난 거절·되돌림·채점 지적 (이 작업과 관련된 것, 자동 포함)');
    expect(s).toContain('- 오너가 거절: 대시보드 방향 거절 — 색이 너무 많다');
    expect(s).toContain('- 채점 지적: 남긴 프로세스 누락');
    expect(s.indexOf('금지:')).toBeLessThan(s.indexOf('오너가 거절'));
    expect(lines.at(-1)).toBe('<!-- msg-lessons: test-evidence -->');
    expect(warnedFamilies(s)).toEqual(['test-evidence']);
  });
  it("'' when nothing applies", () => {
    expect(lessonBriefSection([g('jobs:a', '환율 캐시 만료를 무시함')], { title: '블로그 글 교정' })).toBe('');
    expect(lessonBriefSection([], { title: 'x' })).toBe('');
  });
  it('leaves out a lesson the brief guard would refuse (a trading ask, a secret shape)', () => {
    const s = lessonBriefSection([
      owner('실거래 주문을 넣는다'), owner(`토큰 ${['gh', 'p_'].join('')}${'abcdefghij'.repeat(4)} 노출`), owner('색을 줄인다'),
    ], { title: 'x' });
    expect(s).toContain('색을 줄인다');
    expect(s).not.toContain('실거래');
    expect(s).not.toContain('ghp_');
  });
});

describe('warnedFamilies / stripLessons', () => {
  it('reads the last marker (a fix brief quotes the run it fixes, then adds its own)', () => {
    expect(warnedFamilies('a\n<!-- msg-lessons: no-output -->\nb\n<!-- msg-lessons: test-evidence,left-process -->')).toEqual(['test-evidence', 'left-process']);
    expect(warnedFamilies('<!-- msg-lessons:  -->')).toEqual([]);
    expect(warnedFamilies('없음')).toEqual([]);
  });
  it('takes out the sections an earlier launch added, and only those', () => {
    const sec = lessonBriefSection([g('jobs:a', END), g('jobs:b', END)], { title: 'x' });
    const brief = `# 일\n\n본문\n\n${sec}\n\n## 끝\n남김`;
    const out = stripLessons(brief);
    expect(out).toContain('본문');
    expect(out).toContain('## 끝\n남김');
    expect(out).not.toContain('금지');
    expect(out).not.toContain('msg-lessons');
  });
});

describe('stripLessons with an older unmarked section (Codex critic, 2026-11-23)', () => {
  it('takes out only the section itself: the brief between it and a later marked one stays', () => {
    const legacy = '## 지난 거절·되돌림·채점 지적 (자동 포함)\n같은 방향을 다시 제안하지 말고.\n- 채점 지적: 옛 지적\n- 오너가 거절: 옛 거절';
    const marked = lessonBriefSection([g('jobs:a', END), g('jobs:b', END)], { title: 'x' });
    const brief = `# 일\n본문\n\n${legacy}\n\n## 제약 (이전 브리프에서 그대로)\n- 금지: push, 재시작\n\n## 할 일\n1. 고친다\n\n${marked}\n`;
    const out = stripLessons(brief);
    expect(out).toContain('## 제약 (이전 브리프에서 그대로)\n- 금지: push, 재시작');
    expect(out).toContain('## 할 일\n1. 고친다');
    expect(out).not.toContain('옛 지적');
    expect(out).not.toContain('끝줄');
    expect(out).not.toContain('msg-lessons');
    // a plain paragraph right after an unmarked section ends it
    expect(stripLessons(`${legacy}\n\n원래 문단은 남는다`)).toContain('원래 문단은 남는다');
  });
});

describe('multi-line lessons (Codex critic 2nd pass, 2026-11-23)', () => {
  it('a rule or note on several lines is one line in the brief, and the whole marked section comes out again', () => {
    const s = lessonBriefSection([owner('색 방향 거절', '첫 줄\n1440 스크린샷을 확인한다.'), g('jobs:a', '산출물 없음')], { title: 'x' });
    expect(s).toContain('- 오너가 거절: 색 방향 거절 — 첫 줄 1440 스크린샷을 확인한다.');
    const out = stripLessons(`# 일\n본문\n\n${s}\n\n## 끝\n남김`);
    expect(out).not.toContain('스크린샷');
    expect(out).toContain('## 끝\n남김');
    // an older brief whose marked section already holds a broken line: removed up to the marker
    const old = '## 지난 거절·되돌림·채점 지적 (이 작업과 관련된 것, 자동 포함)\n설명\n- 오너 메모: 첫 줄\n1440 스크린샷을 확인한다.\n- 채점 지적: y\n<!-- msg-lessons:  -->';
    expect(stripLessons(`본문\n\n${old}\n\n## 끝`)).toBe('본문\n\n## 끝');
  });
});

describe('repeatStats', () => {
  it('counts each (run, family) once, and a repeat is a family an earlier run had', () => {
    const s = repeatStats([g('jobs:a', END), g('jobs:a', END), g('jobs:b', END), g('jobs:c', '남긴 프로세스 누락'), g('jobs:d', END), owner('x')]);
    expect(s).toMatchObject({ occurrences: 4, repeats: 2, rate: 0.5 });
    expect(s.top).toEqual([{ id: 'test-evidence', label: END, runs: 3 }]);
  });
  it('lessons before `since` only count as seen', () => {
    const old = g('jobs:a', END, undefined, '2026-10-01T00:00:00.000Z');
    const s = repeatStats([old, g('jobs:b', END, undefined, '2026-11-20T00:00:00.000Z'), g('jobs:c', '산출물 없음', undefined, '2026-11-21T00:00:00.000Z')], { since: Date.parse('2026-11-15T00:00:00Z') });
    expect(s).toMatchObject({ occurrences: 2, repeats: 1, rate: 0.5 });
    expect(s.top).toEqual([]);
  });
  it('0 when nothing was graded', () => {
    expect(repeatStats([])).toEqual({ occurrences: 0, repeats: 0, rate: 0, top: [] });
  });
});
