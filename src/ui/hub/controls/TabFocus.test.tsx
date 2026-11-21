// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { TabFocus } from './TabFocus';

afterEach(cleanup);

describe('TabFocus hero slot', () => {
  it('renders the page hero right after the headline, before the meta line', () => {
    render(<TabFocus mode="products" facts={{ say: '결론', hero: <div data-testid="hero">h</div>, meta: '메타' }} />);
    const say = screen.getByTestId('tab-say');
    const hero = screen.getByTestId('hero');
    expect(say.nextElementSibling).toBe(hero);
    expect(hero.nextElementSibling?.className).toBe('tf-meta');
  });
  it('no hero, nothing extra', () => {
    render(<TabFocus mode="products" facts={{ say: '결론' }} />);
    expect(screen.getByTestId('tab-say').nextElementSibling).toBeNull();
  });
});
