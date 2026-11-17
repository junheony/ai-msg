import { describe, expect, it } from 'vitest';
import { designerFooter, isUiWork, rulesFooter, RULES_MARKER } from './jobs';
import { restoreBrief } from './approved-resume';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

describe('디자이너 역할 (화면 작업 기본 규칙)', () => {
  it('detects UI briefs and leaves plain code/ops briefs alone', () => {
    for (const b of ['빗썸 화면을 다시 정리', '탭 레이아웃 고치기 1440 390', 'src/ui/hub/x.css 수정', 'Redesign the card', 'studio/games/a.html 손봄']) expect(isUiWork(b), b).toBe(true);
    for (const b of ['원장 재계산 스크립트 고치기', '디스크 정리', 'API 타임아웃 수정']) expect(isUiWork(b), b).toBe(false);
  });
  it('does not read the rules footer itself as a UI signal', () => {
    const plain = '디스크 정리\n' + rulesFooter('/h/jobs/j', '/h/x', '/h');
    expect(plain).toContain(RULES_MARKER);
    expect(plain).not.toMatch(/디자이너 역할/);
    expect(isUiWork(plain)).toBe(false);
  });
  it('adds the designer step, before/after shots and unslop to a UI brief footer', () => {
    const f = rulesFooter('/h/jobs/j', '/h/x', '/h', '메인 화면 리디자인');
    expect(f).toMatch(/## 디자이너 역할/);
    expect(f).toMatch(/unslop/);
    expect(f).toMatch(/frontend-design/);
    expect(f).toMatch(/전 샷/);
    expect(f).toMatch(/후 샷/);
    expect(f).toMatch(/~\/jobs\/j\/shots/);
    expect(f).toMatch(/디자이너 점검:/);
    // the steps footer (level11) follows the designer block, so the designer block is the start of the tail, not all of it
    expect(f.slice(f.indexOf('## 디자이너 역할'))).toContain(designerFooter('/h/jobs/j', '/h').join('\n'));
  });
  it('a UI brief runs the design lint before the shots go to review; a plain brief does not get it', () => {
    const f = rulesFooter('/h/jobs/j', '/h/jobs/j/wt', '/h', '메인 화면 리디자인');
    expect(f).toMatch(/npm run test:design -- --tabs <바꾼 탭> --out ~\/jobs\/j\/design-lint/);
    expect(f).toMatch(/violations\.json/);
    expect(f).toMatch(/디자인 린트: 위반 <n>건/);
    // before the screen check and the review, not after
    expect(f.indexOf('npm run test:design')).toBeLessThan(f.indexOf('npm run screen:verify'));
    expect(designerFooter('/h/jobs/j', '/h').join('\n')).toMatch(/측정 항목.*npm run test:design/);
    expect(rulesFooter('/h/jobs/j', '/h/jobs/j/wt', '/h', '디스크 정리')).not.toMatch(/test:design/);
  });
  it('a restored UI brief gets the designer block too', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dr-'));
    await fs.writeFile(path.join(dir, 'msg-job.json'), JSON.stringify({ brief: '화면 카드 정리', cwd: '/h/x' }));
    expect(await restoreBrief(dir, (cwd, brief) => rulesFooter(dir, cwd, '/h', brief))).toBe(true);
    expect(await fs.readFile(path.join(dir, 'BRIEF.md'), 'utf8')).toMatch(/## 디자이너 역할/);
  });
});
