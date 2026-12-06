import { describe, expect, it } from 'vitest';
import { BRIEF_HEADS, briefSections, followsBriefTemplate } from './brief-template';
import { fixBrief, repairBrief } from './verify';
import { assignBrief } from './assign';
import { tabBrief } from './tabnext';
import { goalBrief, goalExecBrief } from './goals';

describe('brief template (목표+이유 / 맥락 / 완료 기준 / 피할 것 / 검수)', () => {
  it('briefSections writes the five heads in order and skips nothing', () => {
    const s = briefSections({ goal: ['- g'], context: ['- c'], done: ['- d'], avoid: ['- a'], check: ['- k'] });
    const heads = s.filter((l) => l.startsWith('## '));
    expect(heads).toEqual([...BRIEF_HEADS]);
    expect(followsBriefTemplate(['# t', '', ...s].join('\n'))).toBe(true);
    expect(followsBriefTemplate('# t\n## 할 일\n- x')).toBe(false);
  });
  it('a fix brief keeps the original on top and then follows the template', () => {
    const b = fixBrief({ original: '# 원래\n## 할 일\n- x', verdict: { attempt: 0, grader: 'g', score: 5, issues: ['빠짐'], fixes: ['A 를 만든다'], kind: 'work' } as never, reportPath: '/r', readOnly: false });
    expect(b.startsWith('# 원래')).toBe(true);
    expect(b).toContain('검증에서 돌려보냄 (1/');
    expect(followsBriefTemplate(b)).toBe(true);
    expect(b).toContain('1. A 를 만든다');
  });
  it('a repair brief follows the template and ends with the original', () => {
    const b = repairBrief({ title: 't', original: '# 원래', reason: '멈춤', verdict: null, reportPath: '/r', readOnly: false } as never);
    expect(followsBriefTemplate(b)).toBe(true);
    expect(b.trimEnd().endsWith('# 원래')).toBe(true);
  });
  it('a tab-next brief follows the template and stays short', () => {
    const b = tabBrief('ops', '펍덱 점검', '알림이 열려 있다', '- 알림 확인');
    expect(followsBriefTemplate(b)).toBe(true);
    expect(b.length).toBeLessThan(2500);
    if (process.env.PRINT_BRIEF) console.log(b);
  });
  it('other generators are exported with the template (smoke)', () => {
    expect(typeof assignBrief).toBe('function');
    expect(typeof goalBrief).toBe('function');
    expect(typeof goalExecBrief).toBe('function');
  });
});
