import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { researchView, toneOf, QR_CARDS_FILE } from './quantResearchCards';

const example = JSON.parse(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../docs/quant-research-cards.example.json'), 'utf8')) as unknown;

describe('toneOf', () => {
  it('marks 검증 중 as warn, never as ok', () => {
    expect(toneOf('검증 중')).toBe('warn');
    expect(toneOf('검증중')).toBe('warn');
    expect(toneOf('보류')).toBe('none');
    expect(toneOf('주의')).toBe('bad');
    expect(toneOf('결론')).toBe('none');
  });
});

describe('researchView', () => {
  it('parses the example card with exact numbers and 갭, not 갤', () => {
    const v = researchView(example);
    expect(v.ok).toBe(true);
    expect(v.cards).toHaveLength(1);
    const c = v.cards[0]!;
    expect(c.id).toBe('upbit-gap-interim-20261206');
    expect(c.title).toBe('업비트 갭 가설 중간 점검');
    expect(c.strategy).toBe('업비트');
    expect(c.status).toBe('검증 중');
    expect(c.tone).toBe('warn');
    expect(c.conclusion).toContain('7~8배');
    expect(c.findings).toHaveLength(4);
    expect(c.findings[0]).toContain('32.9%');
    expect(c.findings[0]).toContain('4.8%');
    expect(c.findings[0]).toContain('22.9%');
    expect(c.findings[0]).toContain('2.8%');
    expect(c.findings[0]).toContain('38.9%');
    expect(c.findings[0]).toContain('8.0%');
    expect(c.findings[0]).toContain('61~67%');
    expect(c.findings[1]).toContain('86ms');
    expect(c.findings[1]).toContain('54~269ms');
    expect(c.findings[2]).toContain('21.0%');
    expect(c.findings[2]).toContain('1.9%');
    expect(c.findings[2]).toContain('31.3%');
    expect(c.findings[2]).toContain('4.1%');
    expect(c.findings[2]).toContain('39.4%');
    expect(c.findings[2]).toContain('6.4%');
    expect(c.findings[2]).toContain('141건');
    expect(c.findings[3]).toContain('48.6만');
    expect(c.findings[3]).toContain('0.56%');
    expect(c.at).toBe('2026-12-06T14:34:00.000Z');
    const blob = [c.title, c.conclusion, ...c.findings, c.next].join('\n');
    expect(blob).toContain('갭');
    expect(blob).not.toContain('갤');
  });

  it('returns an empty ok view for a missing-shaped empty list', () => {
    expect(researchView({ schema_version: 1, cards: [] })).toEqual({ ok: true, why: null, cards: [] });
  });

  it('rejects a non-object and a missing cards list', () => {
    expect(researchView(null).ok).toBe(false);
    expect(researchView('nope').ok).toBe(false);
    expect(researchView({ schema_version: 1 }).ok).toBe(false);
  });

  it('skips blank entries, sorts by at newest first, and caps findings', () => {
    const v = researchView({
      cards: [
        { title: '옛', conclusion: '예전', at: '2026-12-01T00:00:00+09:00' },
        { title: '', conclusion: '' },
        { title: '새', conclusion: '최근', at: '2026-12-06T23:34:00+09:00', findings: Array.from({ length: 20 }, (_, i) => `n${i}`) },
      ],
    });
    expect(v.cards.map((c) => c.title)).toEqual(['새', '옛']);
    expect(v.cards[0]!.findings).toHaveLength(12);
  });

  it('accepts a bare array of cards', () => {
    const v = researchView([{ title: '단독', conclusion: '한 줄' }]);
    expect(v.ok).toBe(true);
    expect(v.cards[0]!.title).toBe('단독');
  });

  it('keeps the file path constant for Quant', () => {
    expect(QR_CARDS_FILE).toBe('quant-status/research-cards.json');
  });

  it('reads structured metrics, bars, precision and events when present, and leaves them empty when absent', () => {
    const v = researchView(example);
    const c = v.cards[0]!;
    expect(c.metrics[0]).toEqual({
      label: '재현율',
      value: '32.9%',
      compare: '반대 방향 4.8%',
      note: '직전 50~250ms, 해외 갭 8bp 이상',
      tone: 'ok',
    });
    expect(c.bars.find((b) => b.label === 'BTC')).toEqual({ label: 'BTC', signal_pct: 21.0, control_pct: 1.9, note: '' });
    expect(c.bars.find((b) => b.label === '해외에 없는 코인')).toEqual({
      label: '해외에 없는 코인',
      signal_pct: null,
      control_pct: null,
      note: '141건뿐이라 아직 결론 못 냄',
    });
    expect(c.precision[0]?.value).toBe('32.9%');
    expect(c.precision[0]?.mul).toBe('');
    expect(c.events[0]?.at).toBe('2026-12-06T19:30:00.000Z');
    const plain = researchView({ cards: [{ title: '옛 형식', conclusion: '한 줄만' }] });
    expect(plain.cards[0]!.metrics).toEqual([]);
    expect(plain.cards[0]!.bars).toEqual([]);
    expect(plain.cards[0]!.precision).toEqual([]);
    expect(plain.cards[0]!.events).toEqual([]);
    expect(plain.cards[0]!.period).toBe('');
  });

  it('drops a bar whose percent is not a finite number, never invents one', () => {
    const v = researchView({
      cards: [{
        title: '검사',
        conclusion: '값 확인',
        bars: [
          { label: '좋은 값', signal_pct: 10.5, control_pct: 2 },
          { label: '글자', signal_pct: '10.5', control_pct: 2 },
        ],
      }],
    });
    expect(v.cards[0]!.bars).toEqual([
      { label: '좋은 값', signal_pct: 10.5, control_pct: 2, note: '' },
      { label: '글자', signal_pct: null, control_pct: 2, note: '' },
    ]);
  });

});
