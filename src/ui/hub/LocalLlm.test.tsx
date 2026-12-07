// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LocalLlm, localLlmLine } from './LocalLlm';

afterEach(cleanup);
const view = { days: 7, calls: 12, ok: 10, fallback: 2, tokensSaved: 48_000, breaker: false, enabled: true, jobs: [{ job: 'human', calls: 8, ok: 7, fallback: 1, avgMs: 17_000, tokens: 40_000 }, { job: 'route', calls: 4, ok: 3, fallback: 1, avgMs: 1500, tokens: 8000 }] };

describe('LocalLlm', () => {
  it('says how many calls moved, the tokens kept and the hand-backs in one line', () => {
    expect(localLlmLine(view)).toBe('7일간 10건 대신 처리 · 약 48k 토큰 아낌 · Claude 로 되돌림 2건');
    expect(localLlmLine({ ...view, calls: 0, ok: 0, fallback: 0 })).toBe('아직 호출 없음');
    expect(localLlmLine({ ...view, enabled: false })).toBe('꺼져 있어요');
  });
  it('lists each job with its own numbers and notes a skipped box', () => {
    render(<LocalLlm view={{ ...view, breaker: true }} />);
    expect(screen.getByText('카드 문구')).toBeTruthy();
    expect(screen.getByText('7건 로컬 · 1건 되돌림')).toBeTruthy();
    expect(screen.getByText(/17\.0초/)).toBeTruthy();
    expect(screen.getByText(/잠시 건너뛰고/)).toBeTruthy();
  });
});
