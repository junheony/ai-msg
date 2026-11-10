// @vitest-environment jsdom
/** The sentence on top and the 정하실 일 card read one set, and the card sits right under the sentence (boss:count-mismatch, boss:decision-far). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { HubView } from './HubView';
import { hubStatusFixture } from './__fixtures__/status';
import type { HubFeed } from './useHubStatus';
import type { CtlApi } from './controls/api';
import type { ApprovalItem, ControlsState } from './controls/types';

const NOW = Date.now();
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();
const appr = (id: string, o: Partial<ApprovalItem> = {}): ApprovalItem => ({ id, from: 'shorts-bot', mode: 'video', kind: 'generic', title: '5화 업로드 확인', detail: '', links: [], createdAt: ago(20), locked: null, hook: false, ...o });

function ctlApi(pending: ApprovalItem[]): CtlApi {
  const st = {
    csrf: 'c'.repeat(64), home: '/home/u', lockedLabel: '해당 채팅에서만 승인', lockedModes: ['quant'], bots: [], suggested: 'claude', modes: {},
    engines: [{ id: 'claude', label: 'Claude', available: true, limitedUntil: null, reason: null, quota: 'anthropic', detail: '' }],
    approvals: { pending, decided: [] },
  } as unknown as ControlsState;
  const no = vi.fn(async () => { throw new Error('read only'); });
  return { state: vi.fn(async () => st), runs: vi.fn(async () => []), read: vi.fn(async () => ({ text: '' })), decide: no, launch: no, task: no, stop: no, rerun: no, crosspost: no, factory: no } as unknown as CtlApi;
}

async function home(pending: ApprovalItem[]) {
  localStorage.clear();
  const feed: HubFeed = { status: { ...hubStatusFixture(NOW), modes: hubStatusFixture(NOW).modes.map((m) => ({ ...m, alerts: [] })) }, error: null, fetchedAt: NOW, loading: false, refresh: () => {} };
  render(<HubView mode="home" onChangeMode={() => {}} feed={feed} pushOn={false} controls={ctlApi(pending)} />);
  await waitFor(() => expect(screen.getByTestId('ov-decide').textContent).not.toContain('읽지 못했어요'));
  return { headline: screen.getByTestId('hub-lead').querySelector('h1')!.textContent!, decide: screen.getByTestId('ov-decide') };
}

afterEach(cleanup);

describe('개요: 헤드라인 숫자와 정하실 일 칸', () => {
  it('3 open requests: the sentence says 3 and the card lists the same 3, right under the sentence', async () => {
    const { headline, decide } = await home([appr('a'), appr('b'), appr('c'), appr('o1', { createdAt: ago(30 * 60) }), appr('q', { mode: 'quant', locked: 'mode quant' })]);
    expect(headline).toBe('정하실 일 3건만 보시면 돼요');
    expect(decide.querySelector('.ov-decide-list')!.children.length).toBe(3);
    expect(screen.getByTestId('hub-lead').nextElementSibling).toBe(screen.getByTestId('ov-top'));
    expect(screen.getByTestId('ov-top').contains(decide)).toBe(true);
  });

  it('nothing open but requests waiting elsewhere: the sentence names them instead of "정하실 일은 없고"', async () => {
    const { headline, decide } = await home([appr('o1', { createdAt: ago(30 * 60) }), appr('o2', { createdAt: ago(31 * 60) }), appr('q', { mode: 'quant', locked: 'mode quant' })]);
    expect(headline).toBe('새로 정하실 일은 없고, 24시간 넘은 요청 2건 · 다른 곳에서 정하는 일 1건이 승인함에 따로 있어요');
    expect(decide.textContent).toContain('24시간 넘은 요청 2건');
    expect(decide.querySelectorAll('[data-testid="ov-decide-locked"] [data-decide]').length).toBe(1);
  });
});
