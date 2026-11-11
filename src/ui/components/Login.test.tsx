// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Login } from './Login';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('Login', () => {
  it('says so when the server cannot be reached instead of doing nothing', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    const onLoggedIn = vi.fn();
    render(<Login onLoggedIn={onLoggedIn} />);
    fireEvent.click(screen.getByRole('button', { name: '로그인' }));
    expect(await screen.findByText('서버에 닿지 않습니다')).toBeTruthy();
    expect(onLoggedIn).not.toHaveBeenCalled();
  });
});
