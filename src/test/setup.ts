/**
 * Unit tests assert the full (non-concise) chrome by default. Concise mode is on for real users
 * (`DEFAULT_PREFS.conciseMode`); tests that cover it set the pref explicitly.
 */
import { configure } from '@testing-library/react';
import { beforeEach } from 'vitest';
import { DEFAULT_PREFS, PREFS_KEY } from '../ui/prefs';

// 공유 호스트(16코어에 load 100+)에서 무거운 허브 화면은 첫 렌더만 1초를 넘긴다 — findBy/waitFor 기본 1초를 넉넉히 늘린다(통과 시에는 지연 없음).
configure({ asyncUtilTimeout: 8_000 });

beforeEach(() => {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ ...DEFAULT_PREFS, conciseMode: false }));
    }
  } catch { /* node env without localStorage */ }
});
