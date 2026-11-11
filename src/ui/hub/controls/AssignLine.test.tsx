// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { CtlProvider } from './context';
import { AssignLine } from './AssignLine';
import type { ControlsState } from './types';

const as = (o: object) => ({ key: 'video x', mode: 'video', owner: '영상 자동화', at: '2026-11-11T14:00:00Z', state: 'running', tries: 1, stopped: false, line: '담당: 영상 자동화 · 맡김 3분 전 · 진행 중', ...o });
const draw = (assigns: object[] | undefined, mode = 'video') => {
  const state = { loop: assigns ? { assigns } : {}, cards: { acts: [], mutes: {}, tidied: {} } } as unknown as ControlsState;
  const value = { feed: { state, runs: [], api: { cardAct: async () => ({}) }, refresh: () => {} }, compose: () => {} } as unknown as Parameters<typeof CtlProvider>[0]['value'];
  render(<CtlProvider value={value}><AssignLine mode={mode} name="영상 스튜디오" /></CtlProvider>);
};

describe('<AssignLine>', () => {
  afterEach(cleanup);
  it('running: shows 담당 · 맡김 · 진행 중 and no second button', () => {
    draw([as({})]);
    expect(screen.getByRole('status').textContent).toBe('담당: 영상 자동화 · 맡김 3분 전 · 진행 중');
    expect(screen.queryByRole('button', { name: '담당에게 맡기기' })).toBeNull();
  });
  it('fixed or blocked: the 담당에게 맡기기 button is there again', () => {
    draw([as({ state: 'blocked', line: '담당: 영상 자동화 · 맡김 1시간 전 · 막힘' })]);
    expect(screen.getByRole('status').textContent).toContain('막힘');
    expect(screen.getByRole('button', { name: '담당에게 맡기기' })).toBeTruthy();
  });
  it('stopped after two failures: says so, no button', () => {
    draw([as({ state: 'blocked', stopped: true })]);
    expect(screen.getByRole('status').textContent).toContain('두 번 막혀 멈춤');
    expect(screen.queryByRole('button')).toBeNull();
  });
  it('nothing handed over yet: only the button; another field\'s line is not shown', () => {
    draw([as({})], 'game');
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByRole('button', { name: '담당에게 맡기기' })).toBeTruthy();
  });
  it('no controls feed: nothing', () => {
    draw(undefined);
    expect(screen.queryByTestId('om-assign-video')).toBeNull();
  });
});
