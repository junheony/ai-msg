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

function ctlApi(pending: ApprovalItem[], extra: object = {}): CtlApi {
  const st = {
    csrf: 'c'.repeat(64), home: '/home/u', lockedLabel: '해당 채팅에서만 승인', lockedModes: ['quant'], bots: [], suggested: 'claude', modes: {},
    engines: [{ id: 'claude', label: 'Claude', available: true, limitedUntil: null, reason: null, quota: 'anthropic', detail: '' }],
    approvals: { pending, decided: [] },
    ...extra,
  } as unknown as ControlsState;
  const no = vi.fn(async () => { throw new Error('read only'); });
  return { state: vi.fn(async () => st), runs: vi.fn(async () => []), read: vi.fn(async () => ({ text: '' })), decide: no, launch: no, task: no, stop: no, rerun: no, crosspost: no, factory: no } as unknown as CtlApi;
}

async function home(pending: ApprovalItem[], extra: object = {}) {
  localStorage.clear();
  const feed: HubFeed = { status: { ...hubStatusFixture(NOW), modes: hubStatusFixture(NOW).modes.map((m) => ({ ...m, alerts: [] })) }, error: null, fetchedAt: NOW, loading: false, refresh: () => {} };
  render(<HubView mode="home" onChangeMode={() => {}} feed={feed} pushOn={false} controls={ctlApi(pending, extra)} />);
  await waitFor(() => expect(screen.getByTestId('ov-decide').textContent).not.toContain('읽지 못했어요'));
  return { headline: screen.getByTestId('hub-lead').querySelector('h1')!.textContent!, decide: screen.getByTestId('ov-decide') };
}

afterEach(cleanup);

describe('개요: 헤드라인 숫자와 정하실 일 칸', () => {
  it('3 open owner requests: the sentence says 3, the card lists the same 3 right under it, and 지금 상태 says 3 too', async () => {
    const { headline, decide } = await home([appr('a'), appr('b'), appr('o1', { createdAt: ago(30 * 60) }), appr('m', { kind: 'pr-merge' }), appr('q', { mode: 'quant', locked: 'mode quant' })]);
    expect(headline).toBe('정하실 일 3건만 보시면 돼요');
    expect(decide.querySelector('.ov-decide-list')!.children.length).toBe(3);
    expect(screen.getByTestId('ov-now').textContent).toContain('정하실 일 3건');
    // a merge is the asking job's, counted on one quiet line, never a card
    expect(decide.querySelector('[data-decide="m"]')).toBeNull();
    expect(screen.getByTestId('ov-decide-merges').textContent).toContain('합치기 요청 1건');
    expect(screen.getByTestId('hub-lead').nextElementSibling).toBe(screen.getByTestId('ov-top'));
    expect(screen.getByTestId('ov-top').contains(decide)).toBe(true);
  });

  it('nothing open but requests waiting elsewhere: the sentence names them instead of "정하실 일은 없고"', async () => {
    const { headline, decide } = await home([appr('m1', { kind: 'pr-merge' }), appr('q', { mode: 'quant', locked: 'mode quant' })]);
    expect(headline).toBe('새로 정하실 일은 없고, 다른 곳에서 정하는 일 1건이 승인함에 따로 있어요');
    expect(decide.querySelectorAll('[data-testid="ov-decide-locked"] [data-decide]').length).toBe(1);
  });
});

describe('개요: 지난 날짜 줄', () => {
  it('a boss / usage-audit line from an earlier day is dimmed and labelled 지난 기록; today\'s stays plain', async () => {
    await home([], { weekly: { boss: { at: ago(3 * 24 * 60), line: '보스 11-09 — 반복 실수 3건', path: 'a.md' }, audit: { at: ago(0), line: '사용량 감사 오늘 — 이상 없음', path: 'b.md' } } });
    const w = screen.getByTestId('ov-weekly');
    const [boss, audit] = [...w.querySelectorAll('span')];
    expect(boss!.getAttribute('data-old')).toBe('1');
    expect(boss!.textContent).toBe('지난 기록 · 보스 11-09 — 반복 실수 3건');
    expect(audit!.getAttribute('data-old')).toBeNull();
    expect(audit!.textContent).toBe('사용량 감사 오늘 — 이상 없음');
  });
});
