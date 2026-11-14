import { describe, expect, it, vi } from 'vitest';
import type { ApprovalRequest } from '../hub/controls/approvals';
import { ApprovalPushWatch, approvalPayload, plainLine, selectApprovalPushes } from './ApprovalPush';
import type { PushPayload } from './PushNotifier';

const card = (id: string, o: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id, from: 'job-x', mode: 'msg', kind: 'generic', title: 'deploy the build to prod now please', detail: '', links: [], createdAt: '2026-11-15T00:00:00.000Z',
  humanTitle: '새 화면을 배포할지', humanSummary: '화면을 고쳤고 시험도 통과했어요.\n둘째 줄', ...o,
});

function setup(initial: ApprovalRequest[]) {
  let cards = initial;
  const pushes: PushPayload[] = [];
  const w = new ApprovalPushWatch({ read: async () => cards, sendPush: (p) => { pushes.push(p); } });
  return { w, pushes, set: (c: ApprovalRequest[]) => { cards = c; } };
}

describe('ApprovalPushWatch', () => {
  it('the first scan (a restart with 23 pending) rings nothing; one new card rings once', async () => {
    const old = Array.from({ length: 23 }, (_, i) => card(`old-${i}`));
    const { w, pushes, set } = setup(old);
    await w.scan();
    expect(pushes).toHaveLength(0);
    await w.scan();
    expect(pushes).toHaveLength(0);
    set([...old, card('new-1')]);
    await w.scan();
    await w.scan();
    expect(pushes).toHaveLength(1);
    expect(pushes[0]).toMatchObject({ kind: 'approval', title: '새 화면을 배포할지', body: '화면을 고쳤고 시험도 통과했어요.', tag: 'approval-new-1' });
  });

  it('a card replacing one by key or supersedes is silent', async () => {
    const { w, pushes, set } = setup([card('a', { key: 'k1' })]);
    await w.scan();
    set([card('a', { key: 'k1' }), card('b', { key: 'k1' }), card('c', { supersedes: ['a'] })]);
    await w.scan();
    expect(pushes).toHaveLength(0);
    set([card('b', { key: 'k1' }), card('c'), card('d', { key: 'k1' })]);
    await w.scan();
    expect(pushes).toHaveLength(0);
  });

  it('five at once → one bundle; two → two singles', async () => {
    const { w, pushes, set } = setup([]);
    await w.scan();
    set([card('1'), card('2')]);
    await w.scan();
    expect(pushes.map((p) => p.tag)).toEqual(['approval-1', 'approval-2']);
    pushes.length = 0;
    set(['1', '2', '3', '4', '5', '6', '7'].map((i) => card(i)));
    await w.scan();
    expect(pushes).toHaveLength(1);
    expect(pushes[0]).toMatchObject({ title: '정하실 일 5건', tag: 'approval-bundle' });
  });

  it('a failing sender or reader never throws, and zero subscribers is just a sender that does nothing', async () => {
    const sendPush = vi.fn(() => { throw new Error('boom'); });
    let fail = false;
    let cards: ApprovalRequest[] = [];
    const w = new ApprovalPushWatch({ read: async () => { if (fail) throw new Error('disk'); return cards; }, sendPush });
    await w.scan();
    cards = [card('x')];
    await expect(w.scan()).resolves.toBe(1);
    expect(sendPush).toHaveBeenCalledTimes(1);
    fail = true;
    await expect(w.scan()).resolves.toBe(0);
  });
});

describe('approvalPayload text', () => {
  it('drops paths, hashes, sk- keys and English commands', () => {
    const hash = 'a'.repeat(20) + '1'.repeat(20);
    const p = approvalPayload(card('t', {
      humanTitle: '/home/max/ai-msg/secret.txt 를 지울지',
      humanSummary: `sk-abcdef1234567890 와 ${hash} 가 보여요. git push origin main 후 npm run build`,
    }));
    for (const s of [p.title, p.body]) {
      expect(s).not.toMatch(/\/home|sk-|[0-9a-f]{40}|git push|npm run/);
    }
    expect(p.body.length).toBeLessThanOrEqual(140);
  });

  it('English-only title and summary become plain wording', () => {
    const p = approvalPayload(card('t', { humanTitle: undefined, humanSummary: 'run systemctl restart msg-deck.service now' }));
    expect(p.title).toBe('정하실 일이 올라왔어요');
    expect(p.body).toBe('승인함을 열어 확인해 주세요');
  });

  it('a trading card reads 확인만; a 140+ summary is clipped', () => {
    const t = approvalPayload(card('t', { mode: 'trading', humanSummary: '가'.repeat(300) }));
    expect(t.body.startsWith('확인만 · ')).toBe(true);
    expect(t.body.length).toBeLessThanOrEqual(140);
    expect(approvalPayload(card('n')).body.startsWith('확인만')).toBe(false);
  });

  it('plainLine keeps an ordinary Korean line', () => {
    expect(plainLine('다음 주 일정을 정해 주세요', 'x')).toBe('다음 주 일정을 정해 주세요');
  });

  it('a bundle with read-only cards says so', () => {
    const [p] = selectApprovalPushes([card('1', { mode: 'trading' }), card('2'), card('3')]);
    expect(p?.body).toBe('그중 1건은 확인만 하시면 돼요');
  });
});
