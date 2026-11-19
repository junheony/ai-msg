import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { goalPickRec, itemTexts, setItemDone, settleGoalItem } from './goals';

const MD = '# x\n목표: y\n\n## 루프가 할 일\n- [x] 글 목록 — out/posts.csv\n- [ ] [오너] 애드포스트 신청\n- 조회수 수집 — out/views.csv 18행\n';

describe('목표 항목 [x] (루프만 찍는다)', () => {
  it('reads item texts the way the picker keys them, a run-added 결과 left off', () => {
    expect(itemTexts(MD)).toEqual(['글 목록', '애드포스트 신청', '조회수 수집']);
    expect(itemTexts('## 루프가 할 일\n- [x] 텔레 복구 — 테스트 통과 → 결과: out/a.md\n')).toEqual(['텔레 복구']);
    // a bare `- 줄` outside 루프가 할 일 is not an item
    expect(itemTexts('## 메모\n- 그냥 메모\n')).toEqual([]);
  });

  it('ticks with 결과 (once), unticks dropping the run\'s 결과, and changes nothing else', () => {
    const on = setItemDone(MD, '조회수 수집', true, 'out/views.csv')!;
    expect(on).toContain('- [x] 조회수 수집 — out/views.csv 18행 → 결과: out/views.csv\n');
    expect(setItemDone(on, '조회수 수집', true, 'x')).toBeNull();
    const off = setItemDone(on, '조회수 수집', false)!;
    expect(off).toContain('- [ ] 조회수 수집 — out/views.csv 18행\n');
    expect(off.replace('- [ ] 조회수 수집', '- 조회수 수집')).toBe(MD);
    expect(setItemDone(MD, '없는 항목', true)).toBeNull();
  });

  it('with no item picked, a miss unticks only the items the run added; items there before are left', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'goal-items-'));
    const f = path.join(dir, 'yapping.md');
    await fs.writeFile(f, '## 루프가 할 일\n- [x] 옛 항목 — 이미 끝\n');
    const rec = await goalPickRec([f], null, new Date().toISOString());
    await fs.writeFile(f, '## 루프가 할 일\n- [x] 옛 항목 — 이미 끝\n- [x] 텔레 hot lane 복구 — 회귀 테스트 통과 → 결과: out/fix.md\n');
    expect(await settleGoalItem(rec, false, null)).toEqual({ ticked: [], unticked: ['yapping.md:텔레 hot lane 복구'] });
    expect(await fs.readFile(f, 'utf8')).toBe('## 루프가 할 일\n- [x] 옛 항목 — 이미 끝\n- [ ] 텔레 hot lane 복구 — 회귀 테스트 통과\n');
    expect(await settleGoalItem(rec, true, 'out/fix.md')).toEqual({ ticked: ['yapping.md:텔레 hot lane 복구'], unticked: [] });
    expect(await fs.readFile(f, 'utf8')).toContain('- [x] 텔레 hot lane 복구 — 회귀 테스트 통과 → 결과: out/fix.md\n');
  });
});
