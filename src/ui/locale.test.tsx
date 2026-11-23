// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HubRail } from './hub/HubRail';
import { modeAt, readHubMode } from './hub/modes';
import { LOCALE_KEY, getLocale, resetLocale, setEdition, setLocale, tr } from './locale';

beforeEach(() => { localStorage.clear(); resetLocale('owner'); });
afterEach(cleanup);

const rail = () => render(<HubRail mode="msg" status={null} onChange={() => {}} mac={false} />);

describe('owner edition', () => {
  it('stays Korean and ignores a language choice', () => {
    setLocale('en');
    expect(getLocale()).toBe('ko');
    expect(tr('개요')).toBe('개요');
    rail();
    expect(screen.getByRole('button', { name: /Trading Room/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /QUANT/ })).toBeTruthy();
  });
});

describe('sale edition', () => {
  beforeEach(() => setEdition('sale'));
  it('is English first, with a Korean toggle that is remembered', () => {
    expect(getLocale()).toBe('en');
    expect(tr('개요')).toBe('Overview');
    act(() => setLocale('ko'));
    expect(tr('개요')).toBe('개요');
    expect(localStorage.getItem(LOCALE_KEY)).toBe('ko');
  });
  it('falls back to the Korean line for a string with no English yet, and fills placeholders', () => {
    expect(tr('아직 번역 없는 문장')).toBe('아직 번역 없는 문장');
    expect(tr('{n} items', { n: 3 })).toBe('3 items');
  });
  it('the rail has no trading / quant / updown / nexus tab and reads in English', () => {
    rail();
    const names = screen.getAllByRole('button').map((b) => b.getAttribute('data-mode'));
    for (const hidden of ['nexus', 'trading', 'updown', 'quant']) expect(names).not.toContain(hidden);
    expect(names).toContain('video');
    expect(screen.getByRole('button', { name: /Video/ })).toBeTruthy();
    expect(screen.queryByText('트레이딩')).toBeNull();
  });
  it('⌘n and a kept tab never land on a hidden tab', () => {
    expect(modeAt(3)).toBe('ops');
    expect(modeAt(4)).toBe('video');
    localStorage.setItem('deck.hubMode', 'trading');
    expect(readHubMode()).toBe('msg');
  });
});
