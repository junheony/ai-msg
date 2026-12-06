// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { researchView } from '../../server/hub/quantResearchCards';
import { QuantResearchCards } from './QuantResearch';

afterEach(cleanup);

const example = JSON.parse(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../docs/quant-research-cards.example.json'), 'utf8')) as unknown;

describe('QuantResearchCards', () => {
  it('renders the example card: title, 검증 중 badge, numbers, no file names', () => {
    const v = researchView(example);
    const { container } = render(<QuantResearchCards v={v} />);
    const text = container.textContent ?? '';
    expect(screen.getByRole('heading', { name: '연구 점검' })).toBeTruthy();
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

  it('renders nothing when there are no cards', () => {
    const { container } = render(<QuantResearchCards v={{ ok: true, why: null, cards: [] }} />);
    expect(container.textContent).toBe('');
    expect(screen.queryByTestId('quant-research')).toBeNull();
  });
});
