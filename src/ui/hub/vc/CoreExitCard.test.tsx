// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { buildExitLadder } from '../../../shared/otc-exit-ladder';
import type { EdgeVcView } from './api';
import { CoreExitCard } from './CoreExitCard';

afterEach(cleanup);
const asks: [number, number][] = Array.from({ length: 30 }, (_, i) => [1 + i * 0.01, 5000]);
const card = (symbol: string, holding: number | null, withBook = true): EdgeVcView['core'][number] => ({ symbol, fdv: { mcapUsd: 18e6, fdvUsd: 100e6, circRatio: 0.18, unlockedPct: 18, unlockedLabel: '유통 18%', lowFloat: true, label: '유통 18% · FDV 대비 시총 낮음' }, fdvNote: null, unlock: null, holdingQty: holding, price: 1,
  ladder: withBook ? buildExitLadder({ symbol, price: 1, holdingQty: holding, recentHigh: 1.25, recentLow: 0.8, bookAsks: asks }) : null, ladderNote: withBook ? null : '선물 시세를 못 읽음 (선물에 없거나 일시 오류)' });
const view = (core: EdgeVcView['core']): EdgeVcView => ({ generatedAt: '2026-11-11T14:00:00Z', core, tokens: [], unlock: { source: '없음', events: 0, covered: [], missing: ['ARIA'], note: '무료 공개 소스로 언락 일정을 못 구함' }, policyNote: '계획 카드' });

describe('CoreExitCard', () => {
  it('3종 카드 + 주문 없음 문구 + 단계표는 접힘, 버튼·입력 없음', () => {
    const { container } = render(<CoreExitCard feed={{ view: view([card('ARIA', 1000), card('YGG', null), card('ELSA', 50, false)]), error: null }} />);
    expect(screen.getByTestId('vc-card').textContent).toContain('실제 매도 주문은 나가지 않습니다');
    expect(screen.getByTestId('vc-ARIA').textContent).toContain('보유 1,000개 (실측)');
    expect(screen.getByTestId('vc-YGG').textContent).toContain('잔고를 못 읽음');
    expect(screen.getByTestId('vc-ELSA').textContent).toContain('시세를 못 읽음');
    expect(screen.getByTestId('vc-fdv-ARIA').textContent).toContain('유통 18%');
    expect((screen.getByTestId('vc-steps') as HTMLDetailsElement).open).toBe(false);
    expect(container.querySelectorAll('button, input, select, textarea, form, a[href], [role="button"]')).toHaveLength(0);
    expect(screen.getByTestId('vc-unlock-note').textContent).toContain('못 구함');
  });
  it('보조 줄은 두 줄까지, 나머지는 접힘 · 핵심 숫자는 --td-fs-key(18/700 tabular), 보조 줄 13px', () => {
    const c = { ...card('ARIA', 1000), unlock: '다음 언락 12-01' };
    render(<CoreExitCard feed={{ view: view([c]), error: null }} />);
    const m = screen.getByTestId('vc-ARIA');
    expect(m.querySelectorAll(':scope > small')).toHaveLength(2);
    const more = m.querySelector(':scope > details.vc-more') as HTMLDetailsElement;
    expect(more.open).toBe(false);
    expect(more.querySelector('summary')!.textContent).toBe('2줄 더 보기');
    expect(more.textContent).toContain('유통 18%');
    expect(more.textContent).toContain('다음 언락 12-01');
    const css = readFileSync(join(__dirname, 'vc.css'), 'utf8');
    expect(css).toMatch(/\.vc-m b \{[^}]*font-size: var\(--td-fs-key, 18px\);[^}]*font-weight: 700;[^}]*tabular-nums/);
    expect(css).toMatch(/\.vc-m small, \.vc-more > summary \{[^}]*font-size: var\(--td-fs-label, 13px\)/);
    expect(readFileSync(join(__dirname, 'CoreExitCard.tsx'), 'utf8')).toContain("import '../trading-tokens.css';");
  });
  it('값 없음 + 오류면 오류만, 둘 다 없으면 아무것도', () => {
    render(<CoreExitCard feed={{ view: null, error: '요청 실패 (500)' }} />);
    expect(screen.getByTestId('vc-card').textContent).toContain('요청 실패');
    cleanup();
    const { container } = render(<CoreExitCard feed={{ view: null, error: null }} />);
    expect(container.innerHTML).toBe('');
  });
  it('css: 색 리터럴 없음', () => { expect(readFileSync(join(__dirname, 'vc.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/#[0-9a-f]{3,8}\b/i); });
});
