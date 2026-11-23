// @vitest-environment jsdom
// 터미널 R4 (2026-11-23): the header's 정상 / 주의 / 장애 and the rail's dots come from one set — a mode on hold has no
// dot, so it is not counted either.
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { HubStatus } from '../../shared/hub-types';
import { HubRail, railDotModes } from './HubRail';
import { HubSummary } from './ModeSwitcher';

afterEach(cleanup);

const status = {
  host: 'h', generated_at: '2026-11-23T00:00:00Z',
  modes: [
    { id: 'msg', state: 'ok' }, { id: 'nexus', state: 'warn' }, { id: 'trading', state: 'ok', paused: true },
    { id: 'video', state: 'ok' }, { id: 'game', state: 'warn' }, { id: 'ops', state: 'down' }, { id: 'quant', state: 'warn', paused: true },
  ],
} as unknown as HubStatus;

describe('header counts = rail dots', () => {
  it('counts what the rail marks, never a mode on hold', () => {
    const { container } = render(<><HubSummary status={status} fetchedAt={1} error={null} /><HubRail mode="msg" status={status} onChange={() => {}} mac={false} /></>);
    const dots = container.querySelectorAll('.rail .hub-dot').length;
    const line = container.querySelector('.hub-sum-line')!.textContent!;
    const sum = [...line.matchAll(/\d+/g)].reduce((a, m) => a + Number(m[0]), 0);
    expect(dots).toBe(railDotModes(status).length);
    expect(sum).toBe(dots);
    expect(line).not.toContain('정상 3');
  });
});
