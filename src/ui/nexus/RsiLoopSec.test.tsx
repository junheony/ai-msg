// @vitest-environment jsdom
/** 홈 > 자기개선 루프 — /rsi-loop.json 한 장을 축 한 줄씩, 정하실 일은 제목 바로 아래, 오류는 ▸ 접힘, 파일 없으면 '갱신 대기'. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { RsiLoopSec, RsiLoopView, type RsiBoard } from './RsiLoopSec';

const NOW = 1_794_250_000_000;
const st = (on: number) => Object.fromEntries(['detect', 'outcome', 'score', 'propose', 'validate', 'shadow', 'approve'].map((k, i) => [k, [i < on, i < on ? 'x' : 'MISSING']]));
const board: RsiBoard = {
  ts: NOW / 1000 - 120, ver: 'rsi-loop-1', stages: ['detect', 'outcome', 'score', 'propose', 'validate', 'shadow', 'approve'],
  axes: [
    { axis: 'a1_ddari', title: '따리 기회 판별', ts: 0, headline: { name: '🔴 피한 손실', value: 0.2668, unit: '%p/카드' }, trend: [{ ts: 1, v: 0.2 }, { ts: 2, v: 0.27 }], stages: st(7) as never, proposals: { holdout_fail: 2 }, latest: [], errors: [] },
    { axis: 'a4_mm', title: 'MM 지갑 움직임', ts: 0, headline: { name: '7일 MM 세트 이벤트', value: 41, unit: '건' }, trend: [], stages: st(2) as never, proposals: {}, latest: [], errors: ['score: KeyError'] },
    { axis: 'a6_label', title: '지갑 라벨 정확도', ts: 0, headline: { name: '라벨 정밀도', value: 0.936 }, trend: [{ ts: 1, v: 0.93 }], stages: st(7) as never, proposals: { shadow: 1, holdout_fail: 1 },
      latest: [{ id: 'p1', title: '라벨 정정 7건 — Dune 거래소 주소인데 행위자 라벨', status: 'shadow', card_id: 'rsi-a6_label-p1' }], errors: [] },
  ],
};

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('RsiLoopView', () => {
  it('축마다 한 줄 · 단계 점 7개 · 닫힌 루프 수', () => {
    render(<RsiLoopView b={board} now={NOW} />);
    expect(screen.getByTestId('nx-rsi').textContent).toContain('3축 · 닫힌 루프 2 · 2분 전 갱신');
    const a4 = screen.getByTestId('nx-rsi-a4_mm');
    expect(a4.querySelectorAll('.rsi-dots i').length).toBe(7);
    expect(a4.querySelectorAll('.rsi-dots i.on').length).toBe(2);
    expect(screen.getByTestId('nx-rsi-a1_ddari').textContent).toContain('검증 실패 2');
  });
  it('정하실 일은 제목 바로 아래 한 줄, 카드 제목은 한 번만', () => {
    render(<RsiLoopView b={board} now={NOW} />);
    const dec = screen.getByTestId('nx-rsi-decide');
    expect(dec.textContent).toContain('승인함 카드 1장');
    expect(dec.textContent).toContain('(초안·섀도 중)');
    expect(screen.getByTestId('nx-rsi').textContent!.split('Dune 거래소 주소인데').length - 1).toBe(1);
  });
  it('오류는 배너가 아니라 ▸ 접힘', () => {
    render(<RsiLoopView b={board} now={NOW} />);
    const e = screen.getByTestId('nx-rsi-err');
    expect(e.tagName).toBe('DETAILS');
    expect(e.hasAttribute('open')).toBe(false);
    expect(e.textContent).toContain('오류 1건');
  });
  it('3시간 넘게 안 바뀌면 낡음', () => {
    render(<RsiLoopView b={{ ...board, ts: NOW / 1000 - 4 * 3600 }} now={NOW} />);
    expect(screen.getByTestId('nx-rsi').textContent).toContain('낡음');
  });
});

describe('RsiLoopSec', () => {
  it('파일 없음(404) → 갱신 대기 한 줄', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({}) })));
    render(<RsiLoopSec now={NOW} />);
    await waitFor(() => expect(screen.getByTestId('nx-rsi').textContent).toContain('갱신 대기'));
  });
  it('파일 있으면 축 줄을 그림', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => board })));
    render(<RsiLoopSec now={NOW} />);
    await waitFor(() => expect(screen.getByTestId('nx-rsi-a6_label')).toBeTruthy());
  });
});
