import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { isAgentText, SCREEN_BAN } from '../../../shared/human-text';
import { OWNER_EXAMPLES } from '../../../shared/human-text.fixtures';
import { createHumanizer, localAnswerOk, parseAnswer, promptOf, ruleText, type HumanInput } from './human';

const card = (title: string, o: Partial<HumanInput> = {}): HumanInput => ({ kind: 'approval', tab: 'NEXUS', title, state: 'generic · 승인은 기록만 됨', ...o });
const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), 'human-'));

describe('human.ts', () => {
  it('with the model failing, no owner example reaches the screen as is', async () => {
    const h = createHumanizer({ file: path.join(await tmp(), 'h.json'), model: async () => { throw new Error('limit'); } });
    await h.ready();
    for (const x of OWNER_EXAMPLES) {
      const f = h.text(card(x, { reason: x }));
      expect(f.humanTitle).not.toMatch(SCREEN_BAN);
      expect(isAgentText(f.humanTitle), f.humanTitle).toBe(false);
      if (f.humanSummary) expect(isAgentText(f.humanSummary)).toBe(false);
    }
    await h.idle();
    expect(h.size()).toBe(0);
    expect(ruleText(card('20261110T010540-f30f816835d4')).humanTitle).toBe('NEXUS 작업 정리 중');
  });

  it('takes the model answer, rejects one still carrying agent text, caches and persists', async () => {
    const dir = await tmp();
    const file = path.join(dir, 'h.json');
    const a = card('watch-any-token.timer 사후 승인(id 20261109T170048Z-watch-any-token-enable)');
    const b = card('Owner action: gh auth login as myaipetdev on m4max so SDK 2.3.5 can publish');
    const model = vi.fn(async (prompt: string) => {
      const ids = [...prompt.matchAll(/"id": "([0-9a-f]+)"/g)].map((m) => m[1]);
      return JSON.stringify([
        { id: ids[0], title: '토큰 감시 자동 실행 켜기', summary: '토큰이 바뀌면 바로 알려 주는 감시를 켰어요. 승인하면 계속 켜 둬요.' },
        { id: ids[1], title: 'gh auth login 하기', summary: 'SDK 2.3.5 배포' },
      ]);
    });
    const h = createHumanizer({ file, model });
    await h.ready();
    expect(h.text(a).humanBy).toBe('rule');
    h.text(b);
    await h.idle();
    expect(model).toHaveBeenCalledTimes(1);
    expect(h.text(a)).toEqual({ humanTitle: '토큰 감시 자동 실행 켜기', humanSummary: '토큰이 바뀌면 바로 알려 주는 감시를 켰어요. 승인하면 계속 켜 둬요.', humanBy: 'model' });
    expect(h.text(b).humanBy).toBe('rule');
    await h.flush();
    const again = createHumanizer({ file, model: null });
    await again.ready();
    expect(again.text(a).humanTitle).toBe('토큰 감시 자동 실행 켜기');
    expect((await fs.stat(file)).mode & 0o777).toBe(0o600);
  });

  it('batches, does not retry a failed card at once, and honours a title the filer wrote', async () => {
    const model = vi.fn(async () => '[]');
    const h = createHumanizer({ file: path.join(await tmp(), 'h.json'), model, batch: 2 });
    for (let i = 0; i < 5; i++) h.text(card(`작업 ${i} 정리`));
    await h.idle();
    expect(model).toHaveBeenCalledTimes(3);
    h.text(card('작업 0 정리'));
    await h.idle();
    expect(model).toHaveBeenCalledTimes(3);
    expect(h.text(card('merge feat/x', { given: { title: '결제 화면 머지', summary: '승인하면 바로 머지돼요.' } }))).toEqual({ humanTitle: '결제 화면 머지', humanSummary: '승인하면 바로 머지돼요.', humanBy: 'model' });
  });

  it('the prompt asks for 해요체 JSON; parseAnswer keeps only clean rows', () => {
    const p = promptOf([{ id: 'x1', input: card('a') }]);
    expect(p).toMatch(/해요체/);
    expect(p).toContain('"id": "x1"');
    const got = parseAnswer('앞말 [{"id":"x1","title":"좋은 제목","summary":"해요."},{"id":"x2","title":"watch.timer"},{"id":"x3","title":"english only"}] 뒷말');
    expect([...got.keys()]).toEqual(['x1']);
  });
});

describe('localAnswerOk (the EVO box\'s sanity check)', () => {
  const rows = (n: number, end: string) => JSON.stringify(Array.from({ length: n }, (_, i) => ({ id: `c${i}`, title: `제목 ${i}번 작업`, summary: `이 작업을 마쳤${end}` })));
  it('takes a full 해요체 batch', () => expect(localAnswerOk(rows(10, '어요'), 10)).toBe(true));
  it('refuses 합쇼체 (the box defaults to it)', () => expect(localAnswerOk(rows(10, '습니다'), 10)).toBe(false));
  it('refuses a batch that dropped more than 20% of its cards', () => { expect(localAnswerOk(rows(7, '어요'), 10)).toBe(false); expect(localAnswerOk(rows(8, '어요'), 10)).toBe(true); });
  it('refuses prose or broken json', () => expect(localAnswerOk('죄송합니다, 알겠어요 [{"id":', 3)).toBe(false));
});
