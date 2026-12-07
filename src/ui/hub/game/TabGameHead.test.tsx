// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { HubMode } from '../../../shared/hub-types';
import { TabGameHead } from './TabGameHead';
import { nexusDayTone, nexusHit, parseFraction, stageCellFill } from './tabHead';

afterEach(cleanup);

const base = { name: 'x', state: 'ok' as const, lastActivity: null, metrics: {}, alerts: [], links: [], sources: [] };

describe('tabHead helpers', () => {
  it('parseFraction only accepts n/d', () => {
    expect(parseFraction('8/8')).toEqual({ n: 8, d: 8 });
    expect(parseFraction('6 / 8')).toEqual({ n: 6, d: 8 });
    expect(parseFraction('—')).toBeNull();
    expect(parseFraction('35.5%')).toBeNull();
    expect(parseFraction('8/0')).toBeNull();
  });
  it('nexusHit: 합산, 표본 부족, 빈 행은 지어내지 않음', () => {
    expect(nexusHit([])).toEqual({ pct: null, hit: 0, scored: 0, thin: false });
    expect(nexusHit([{ hit: null, scored: null, hit_pct: null }]).pct).toBeNull();
    const thin = nexusHit([{ hit: 3, scored: 5, hit_pct: 60 }]);
    expect(thin).toEqual({ pct: 60, hit: 3, scored: 5, thin: true });
    const full = nexusHit([{ hit: 8, scored: 10, hit_pct: 80 }, { hit: 2, scored: 5, hit_pct: 40 }]);
    expect(full.scored).toBe(15);
    expect(full.thin).toBe(false);
    expect(full.pct).toBeCloseTo((10 / 15) * 100);
  });
  it('nexusDayTone / stageCellFill', () => {
    expect(nexusDayTone({ hit: 0, miss: 0, wait: 3 })).toBe('empty');
    expect(nexusDayTone({ hit: 2, miss: 0, wait: 1 })).toBe('ok');
    expect(nexusDayTone({ hit: 0, miss: 2, wait: 0 })).toBe('bad');
    expect(nexusDayTone({ hit: 1, miss: 1, wait: 0 })).toBe('mix');
    expect(stageCellFill(3, 8)).toEqual({ cells: 8, filled: 3 });
    expect(stageCellFill(10, 20, 12)).toEqual({ cells: 12, filled: 6 });
    expect(stageCellFill(0, 0)).toEqual({ cells: 0, filled: 0 });
  });
});

describe('TabGameHead uses only real fields', () => {
  it('ops: 가동 프린터 8/8 → 100%', () => {
    const mode = { ...base, id: 'ops' as const, page: { kpis: [{ label: '가동 프린터', value: '8/8' }] } } as unknown as HubMode;
    render(<TabGameHead mode={mode} />);
    const el = screen.getByTestId('gm-ops-printers');
    expect(el.getAttribute('aria-label')).toContain('100%');
    expect(el.textContent).toContain('8 / 8대');
  });
  it('ops: 값 없으면 고리 없이 못 읽음 칩 하나', () => {
    const mode = { ...base, id: 'ops' as const, page: { kpis: [] } } as unknown as HubMode;
    const { container } = render(<TabGameHead mode={mode} />);
    expect(container.querySelector('.gm-ring')).toBeNull();
    expect(screen.getByTestId('gm-ops-printers').textContent).toBe('가동 프린터 못 읽음');
  });
  it('quant: 낙폭은 숫자만, 한도 막대·빈 문구 없음', () => {
    const mode = { ...base, id: 'quant' as const, page: { kpis: [{ label: '최악 낙폭 (mid)', value: '−184만 원' }] } } as unknown as HubMode;
    const { container } = render(<TabGameHead mode={mode} />);
    expect(screen.getByTestId('gm-quant-dd').textContent).toContain('−184만 원');
    expect(screen.getByTestId('gm-quant-dd').textContent).not.toContain('한도 정보 없음');
    expect(container.querySelector('[role="meter"]')).toBeNull();
  });
  it('quant: 값 없으면 최악 낙폭·한도 정보 없음 행을 그리지 않는다', () => {
    const mode = { ...base, id: 'quant' as const, page: { kpis: [] } } as unknown as HubMode;
    const { container } = render(<TabGameHead mode={mode} />);
    expect(container.querySelector('[data-testid="gm-quant-dd"]')).toBeNull();
    expect(container.textContent).not.toContain('최악 낙폭');
    expect(container.textContent).not.toContain('한도 정보 없음');
  });
  it('nexus: 표본 부족이면 적중률을 비우고 7일 띠는 그림', () => {
    const mode = {
      ...base, id: 'nexus' as const,
      nexus: {
        score: { ok: true, age_s: 0, rows: [{ sig: 'a', name: 'a', hit: 3, scored: 5, hit_pct: 60, med_usd_1k: null, verdict: '', policy: '' }] },
        week: { days: [
          { d: '2026-12-01', hit: 2, miss: 0, wait: 0, sigUsd: null, ddariUsd: null, ddariN: 0, ddariFixed: 0 },
          { d: '2026-12-02', hit: 0, miss: 1, wait: 0, sigUsd: null, ddariUsd: null, ddariN: 0, ddariFixed: 0 },
        ], families: [] },
      },
    } as unknown as HubMode;
    const { container } = render(<TabGameHead mode={mode} />);
    expect(screen.getByTestId('gm-nexus-hit').textContent).toBe('표본 부족');
    expect(container.querySelector('.gm-ring')).toBeNull();
    expect(screen.getByTestId('gm-nexus-week').querySelector('.ok')).not.toBeNull();
    expect(screen.getByTestId('gm-nexus-week').querySelector('.bad')).not.toBeNull();
  });
  it('telegram: 성공/시도, 목표 95%', () => {
    const mode = { ...base, id: 'yapping' as const, telegram: { today: { attempts: 20, success: 19, failure: 1, rows: [], complete: true } } } as unknown as HubMode;
    render(<TabGameHead mode={mode} view="telegram" />);
    const el = screen.getByTestId('gm-tg-success');
    expect(el.getAttribute('aria-label')).toContain('목표 95%');
    expect(el.textContent).toContain('19 / 20건');
  });
  it('x: 값이 없으면 고리 없이 못 읽음 칩 하나', () => {
    const mode = { ...base, id: 'yapping' as const } as unknown as HubMode;
    const { container } = render(<TabGameHead mode={mode} view="x" />);
    expect(container.querySelector('.gm-ring')).toBeNull();
    expect(screen.getByTestId('gm-x-unread').textContent).toContain('오늘 답글·게시 못 읽음');
  });
  it('x: 답글·게시 한도. 값이 있으면 고리', () => {
    const mode = {
      ...base, id: 'yapping' as const,
      summary: { replies: { ok: true, data: { doneToday: 10, dailyCap: 35, gateOpen: true, withViews: null, avgImpressions: null, maxImpressions: null, top: [] } } },
      xOwn: { today: { posted: { value: 2, reason: null }, cap: { value: 4, reason: null }, prepared: { value: null, reason: 'x' }, failed: { value: 0, reason: null } } },
    } as unknown as HubMode;
    render(<TabGameHead mode={mode} view="x" />);
    expect(screen.getByTestId('gm-x-replies').textContent).toContain('10 / 35건');
    expect(screen.getByTestId('gm-x-posts').textContent).toContain('2 / 4건');
  });

  it('telegram: 값 없으면 고리 없이 못 읽음 칩, 0건은 점선 고리', () => {
    const empty = { ...base, id: 'yapping' as const } as unknown as HubMode;
    const { container, rerender } = render(<TabGameHead mode={empty} view="telegram" />);
    expect(container.querySelector('.gm-ring')).toBeNull();
    expect(screen.getByTestId('gm-tg-success').textContent).toContain('오늘 전송 성공 못 읽음');
    const zero = { ...base, id: 'yapping' as const, telegram: { today: { attempts: 0, success: 0, failure: 0, rows: [], complete: true } } } as unknown as HubMode;
    rerender(<TabGameHead mode={zero} view="telegram" />);
    expect(container.querySelector('.gm-ring-track.dashed')).not.toBeNull();
    expect(screen.getByTestId('gm-tg-success').textContent).toContain('0건');
  });
});
