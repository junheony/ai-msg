// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { researchView } from '../../server/hub/quantResearchCards';
import { QuantResearchCards, barWidth, eventPhase, pctLabel } from './QuantResearch';
import type { QrCard, QrEvent } from '../../shared/quant-research';

afterEach(cleanup);

const example = JSON.parse(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../docs/quant-research-cards.example.json'), 'utf8')) as unknown;
const NOW = Date.parse('2026-12-07T09:00:00+09:00');

function baseCard(): QrCard {
  const card = researchView(example).cards[0];
  if (!card) throw new Error('example card missing');
  return card;
}

describe('QuantResearchCards', () => {
  it('renders the example card: title, 검증 중 badge, numbers, no file names', () => {
    const v = researchView(example);
    const { container } = render(<QuantResearchCards v={v} now={NOW} />);
    const text = container.textContent ?? '';
    expect(screen.getByRole('heading', { name: 'QUANT 지금' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: '업비트 갭 가설 중간 점검' })).toBeTruthy();
    expect(text).toContain('검증 중');
    expect(text).toContain('업비트');
    expect(text).toContain('32.9%');
    expect(text).toContain('0.56%');
    expect(text).toContain('86ms');
    expect(text).toMatch(/12\/0?6 23:34/);
    expect(text).toContain('다음');
    expect(text).toContain('갭');
    expect(text).not.toContain('갤');
    expect(text).not.toMatch(/research-cards|\.json|schema_version/);
    expect(screen.getByTestId('quant-research-card').querySelector('.qr-badge')?.className).toContain('warn');
  });

  it('puts the status badge in front of the conclusion, then number cards, coin bars, and folds long findings', () => {
    const v = researchView(example);
    render(<QuantResearchCards v={v} now={NOW} />);
    const card = screen.getByTestId('quant-research-card');
    const concl = card.querySelector('.qr-conclusion');
    expect(concl?.textContent).toContain('7~8배');
    expect(concl?.querySelector('.qr-badge')?.textContent).toBe('검증 중');
    expect(concl?.textContent?.startsWith('검증 중')).toBe(true);
    const metrics = [...card.querySelectorAll('.qr-metric')].map((el) => el.textContent ?? '');
    expect(metrics.some((t) => t.includes('재현율') && t.includes('32.9%') && t.includes('반대 방향 4.8%'))).toBe(true);
    expect(metrics.some((t) => t.includes('쏘기까지') && t.includes('86ms'))).toBe(true);
    expect(within(card).getByText('코인별 재현율')).toBeTruthy();
    expect(card.querySelector('.qr-bars')?.textContent).toContain('BTC');
    expect(card.querySelector('.qr-bars')?.textContent).toMatch(/21\.0%/);
    expect(card.querySelector('.qr-bars')?.textContent).toContain('대조');
    const more = [...card.querySelectorAll('.qr-more')].find((d) => d.querySelector('summary')?.textContent === '자세히') as HTMLDetailsElement;
    expect(more).toBeTruthy();
    expect(more.open).toBe(false);
    expect(more.querySelector('summary')?.textContent).toContain('자세히');
    expect(textCode(card)).toBe(false);
  });

  it('keeps the bar axis at 0–100% and puts the number at the bar end', () => {
    const v = researchView(example);
    render(<QuantResearchCards v={v} now={NOW} />);
    const card = screen.getByTestId('quant-research-card');
    const btc = [...card.querySelectorAll('.qr-bars li')].find((el) => (el.querySelector('.qr-bar-lab')?.textContent ?? '') === 'BTC');
    expect(btc).toBeTruthy();
    const sig = btc?.querySelector('i.sig') as HTMLElement;
    const n = [...(btc?.querySelectorAll('.qr-bar-n') ?? [])].find((el) => el.textContent === '21.0%') as HTMLElement;
    expect(sig.style.width).toBe('21%');
    expect(n.style.left).toBe('21%');
    const ctl = btc?.querySelector('i.ctl') as HTMLElement;
    expect(ctl.style.width).toBe('1.9%');
  });

  it('shows a missing coin as gray text without an empty bar', () => {
    const cardData = { ...baseCard(), bars: [{ label: 'XYZ', signal_pct: null, control_pct: null, note: '호가 없어 못 봄' }] };
    render(<QuantResearchCards v={{ ok: true, why: null, cards: [cardData] }} now={NOW} />);
    const card = screen.getByTestId('quant-research-card');
    expect(card.querySelector('.qr-bar-axis')).toBeNull();
    expect(card.querySelector('.qr-bar-miss')?.textContent).toBe('호가 없어 못 봄');
  });

  it('renders precision as a small table, not a filled bar', () => {
    const v = researchView(example);
    render(<QuantResearchCards v={v} now={NOW} />);
    const card = screen.getByTestId('quant-research-card');
    const table = card.querySelector('.qr-prec-table');
    expect(table).toBeTruthy();
    expect(table?.textContent).toContain('32.9%');
    expect(table?.textContent).toContain('4.8%');
    expect(card.querySelector('.qr-prec .qr-bar-axis')).toBeNull();
    expect(card.querySelector('.qr-prec .qr-track')).toBeNull();
  });

  it('colors money numbers by sign only; a warn tone becomes a chip, not an amber number', () => {
    const cardData = { ...baseCard(), metrics: [
      { label: '실현 손익', value: '+12,866원', compare: '', note: '', tone: 'ok' as const },
      { label: 'ERA', value: '−1,805원', compare: '', note: '중간값', tone: 'warn' as const },
      { label: '체결율', value: '34%', compare: '', note: '', tone: 'none' as const },
    ] };
    render(<QuantResearchCards v={{ ok: true, why: null, cards: [cardData] }} now={NOW} />);
    const card = screen.getByTestId('quant-research-card');
    expect(card.querySelectorAll('.qr-metric-val.warn, .qr-metric-val.ok, .qr-metric-val.bad').length).toBe(0);
    const era = [...card.querySelectorAll('.qr-metric')].find((el) => (el.textContent ?? '').includes('ERA'))!;
    expect(era.querySelector('.qr-metric-val')?.className).toMatch(/\bdown\b/);
    expect(era.querySelector('.qr-metric-val')?.textContent).toContain('1,805원');
    expect(era.querySelector('.qr-badge.warn')?.textContent).toBe('주의');
    const gain = [...card.querySelectorAll('.qr-metric')].find((el) => (el.textContent ?? '').includes('실현 손익'))!;
    expect(gain.querySelector('.qr-metric-val')?.className).toMatch(/\bup\b/);
    const rate = [...card.querySelectorAll('.qr-metric')].find((el) => (el.textContent ?? '').includes('체결율'))!;
    expect(rate.querySelector('.qr-metric-val')?.className).not.toMatch(/\b(up|down|warn|ok|bad)\b/);
    expect(rate.querySelector('.qr-badge')).toBeFalsy();
  });

  it('draws a horizontal timeline with past, now, and next', () => {
    const events: QrEvent[] = [
      { label: '채점 시작', at: '2026-12-07T08:00:00+09:00' },
      { label: '채점 종료', at: '2026-12-10T08:00:00+09:00' },
      { label: '최종을 서버가 자동으로 기록', at: '2026-12-10T08:10:00+09:00' },
      { label: '24시간 중간은 봉인', at: null },
    ];
    expect(eventPhase(events[0]!, NOW, events)).toBe('past');
    expect(eventPhase(events[3]!, NOW, events)).toBe('now');
    expect(eventPhase(events[1]!, NOW, events)).toBe('next');
    const cardData = { ...baseCard(), events, next: '' };
    render(<QuantResearchCards v={{ ok: true, why: null, cards: [cardData] }} now={NOW} />);
    const items = [...screen.getByTestId('quant-research-card').querySelectorAll('.qr-times li')];
    expect(items.map((el) => el.getAttribute('data-phase'))).toEqual(['past', 'now', 'next', 'next']);
    expect(items[0]!.textContent).toContain('지나감');
    expect(items[1]!.textContent).toContain('지금');
    expect(items[2]!.textContent).toContain('예정');
  });

  it('renders nothing when there are no cards', () => {
    const { container } = render(<QuantResearchCards v={{ ok: true, why: null, cards: [] }} />);
    expect(container.textContent).toBe('');
    expect(screen.queryByTestId('quant-research')).toBeNull();
  });

  it('pctLabel keeps the digits that were written, and does not invent a value', () => {
    expect(pctLabel(21.0)).toBe('21.0%');
    expect(pctLabel(0.085)).toBe('0.085%');
    expect(pctLabel(0.39)).toBe('0.39%');
    expect(barWidth(21.0)).toBe('21%');
    expect(barWidth(50.4)).toBe('50.4%');
    expect(barWidth(1.9)).toBe('1.9%');
  });
});

function textCode(root: HTMLElement): boolean {
  const t = root.textContent ?? '';
  return /V[1-6]\b|Mythos|Fable|FREEZE|holdout/.test(t);
}
