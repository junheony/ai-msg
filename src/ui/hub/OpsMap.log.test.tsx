// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { Log, LOG_GROUPS, LOG_GROUPS_MAX } from './OpsMap';
import type { LogEntry } from './opsmap';

const T = Date.parse('2026-11-21T00:00:00Z');
const entries = (n: number): LogEntry[] => Array.from({ length: n }, (_, i) => ({ key: `w:${i}`, at: new Date(T - i * 60_000).toISOString(), stage: 'work', who: 'MSG', subject: `작업 ${i}`, verb: '시작', text: '', tone: 'info' }));

afterEach(cleanup);

describe('작업 일지 접힘 숫자', () => {
  it('접힘 제목의 숫자는 접힌 안에 실제로 든 줄 수와 같다 (상한 안)', () => {
    render(<Log log={entries(20)} now={T} />);
    const fold = screen.getByTestId('om-log').querySelector('details')!;
    expect(fold.querySelector('summary')!.textContent).toBe(`+${20 - LOG_GROUPS}`);
    expect(fold.querySelectorAll('li.om-log-row')).toHaveLength(20 - LOG_GROUPS);
  });

  it('상한을 넘으면 제목 숫자는 담긴 줄 수이고 못 담은 수는 따로 말한다', () => {
    render(<Log log={entries(400)} now={T} />);
    const fold = screen.getByTestId('om-log').querySelector('details')!;
    const shown = fold.querySelectorAll('li.om-log-row').length;
    expect(shown).toBe(LOG_GROUPS_MAX - LOG_GROUPS);
    expect(fold.querySelector('summary')!.textContent).toBe(`+${shown}`);
    expect(fold.textContent).toContain(`더 오래된 기록 ${400 - LOG_GROUPS_MAX}건`);
  });
});
