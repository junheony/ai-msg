/**
 * Unit tests assert the full (non-concise) chrome by default. Concise mode is on for real users
 * (`DEFAULT_PREFS.conciseMode`); tests that cover it set the pref explicitly.
 */
import { beforeEach } from 'vitest';
import { DEFAULT_PREFS, PREFS_KEY } from '../ui/prefs';

// TR-3 signal policy: unit tests must not read the live ~/.config/deck/signal-policy.json (it pauses long signals, which
// changed the expectations of entryPlan/proposals tests on this machine). signalPolicy.test.ts sets its own file.
process.env.MSG_SIGNAL_POLICY ??= '/nonexistent/ai-msg-signal-policy-test.json';

beforeEach(() => {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ ...DEFAULT_PREFS, conciseMode: false }));
    }
  } catch { /* node env without localStorage */ }
});
