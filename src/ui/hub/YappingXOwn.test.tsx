// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { YappingXOwn } from './YappingXOwn';
import { buildXOwn } from '../../server/hub/yapping-xown';
import { summaryFixture } from '../../../tests/fixtures/yapping-hub-summary';
import { XOWN_NOW, xOwnFixture } from '../../../tests/fixtures/yapping-xown';
afterEach(cleanup);

const AT_SUMMARY = Date.parse('2026-11-06T15:14:00Z');
const DEV_TEXT = /\/api\/|hub_summary|x_own|lane_posts|summary_json|systemd|yapping-bot|\.py\b|\.ts\b|null|undefined|NaN/;
const figures = (root: HTMLElement) => [...root.querySelectorAll('.tg-figure')].map((f) => f.querySelector('strong')!.textContent);

describe('YappingXOwn', () => {
  it('today’s summary without x_own: every count, stage and reaction reads plain 미수집; the schedule still shows', () => {
    render(<YappingXOwn xOwn={buildXOwn({ raw: summaryFixture(), now: AT_SUMMARY })} now={AT_SUMMARY} />);
    const root = screen.getByTestId('yapping-xown');
    expect(figures(root)).toEqual(['미수집', '미수집', '미수집', '미수집']);
    expect(root.textContent).not.toMatch(/\d+건/);
    expect(root.querySelector('.tg-bar')!.textContent).toContain('미수집');
    expect(root.querySelector('.tg-bar .tg-fix')).toBeNull();
    expect([...root.querySelectorAll('.xo-metrics dd')].map((d) => d.textContent)).toEqual(['미수집', '미수집', '미수집', '미수집']);
    expect([...root.querySelectorAll('.xo-slots li')].map((li) => li.getAttribute('data-state'))).toEqual(['prepared', 'planned']);
    expect(root.querySelector('.xo-slots li[data-state="prepared"] .xo-slot-state')!.textContent).toBe('초안 준비 · 게시 전');
    expect(root.textContent).not.toMatch(DEV_TEXT);
    expect(root.querySelectorAll('button, form, input')).toHaveLength(0);
  });
  it('planned section: stage track, prepared vs posted kept apart, only sent numbers shown', () => {
    const raw = summaryFixture(); raw.x_own = xOwnFixture();
    render(<YappingXOwn xOwn={buildXOwn({ raw, now: XOWN_NOW })} now={XOWN_NOW} />);
    const root = screen.getByTestId('yapping-xown');
    expect(root.querySelector('.tg-bar .tg-fix-label')!.textContent).toBe('테스트');
    expect(root.querySelectorAll('.tg-bar [data-on="true"]')).toHaveLength(2);
    expect(figures(root)).toEqual(['1건', '1건', '0건', '1,840회']);
    expect([...root.querySelectorAll('.xo-slots .xo-slot-state')].map((s) => s.textContent)).toEqual(['게시됨', '초안 준비 · 게시 전']);
    expect(root.querySelector('.xo-slots li[data-state="posted"] a')!.getAttribute('href')).toBe('https://x.com/cblabx/status/2118950000000000001');
    expect(root.querySelector('.xo-slots li[data-state="prepared"] a')).toBeNull();
    expect([...root.querySelectorAll('.xo-metrics dd')].map((d) => d.textContent)).toEqual(['1,840', '12', '미수집', '1']);
    expect([...root.querySelectorAll('.xo-tests .tg-fix-label')].map((l) => l.textContent)).toEqual(['테스트', '운영']);
    expect(root.textContent).not.toMatch(DEV_TEXT);
  });
  it('posted known but cap null: the cap reads 미수집, never 0', () => {
    const raw = summaryFixture(); raw.x_own = { today: { posted: 1, cap: null } };
    render(<YappingXOwn xOwn={buildXOwn({ raw, now: AT_SUMMARY })} now={AT_SUMMARY} />);
    const root = screen.getByTestId('yapping-xown');
    expect(root.querySelector('.tg-figure p')!.textContent).toBe('하루 한도 미수집');
    expect(root.textContent).not.toMatch(DEV_TEXT);
  });
  it('posted sent but cap key missing: 하루 한도 미수집, not the lane cap', () => {
    const raw = summaryFixture(); raw.x_own = { today: { posted: 1 } };
    render(<YappingXOwn xOwn={buildXOwn({ raw, now: AT_SUMMARY })} now={AT_SUMMARY} />);
    const root = screen.getByTestId('yapping-xown');
    expect(figures(root)).toEqual(['1건', '미수집', '미수집', '미수집']);
    expect(root.querySelector('.tg-figure p')!.textContent).toBe('하루 한도 미수집');
    expect(root.textContent).not.toMatch(DEV_TEXT);
  });
  it('no summary at all: the reason once, every figure 미수집, no zero', () => {
    render(<YappingXOwn xOwn={buildXOwn({ raw: null, reason: 'SNS 성과 요약 API 대기 중', now: AT_SUMMARY })} now={AT_SUMMARY} />);
    const root = screen.getByTestId('yapping-xown');
    expect(root.textContent).toContain('SNS 성과 요약 API 대기 중 · 모든 수치 미수집');
    expect(figures(root)).toEqual(['미수집', '미수집', '미수집', '미수집']);
    expect(root.textContent).not.toMatch(/\b0(건|회)/);
  });
});
