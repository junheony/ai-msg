import fs from 'node:fs';
import path from 'node:path';
import { grokSeatHome, type GrokAccount } from '../../shared/accounts';

/**
 * Before x2's `grok login`: makes `~/.grok-x2` (0700) when it is missing. An existing one must be a directory owned by
 * this user (a symlink to one is fine — config uses its real path). x1's `~/.grok` is grok's own and is left alone.
 */
export function ensureGrokSeatHome(account: GrokAccount, realHome: string): { ok: true; home: string } | { ok: false; error: string } {
  const home = grokSeatHome(account, realHome);
  if (account === 'x1') return { ok: true, home };
  try {
    let st: fs.Stats;
    try {
      st = fs.statSync(home);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return { ok: false, error: 'Grok X2 홈을 확인하지 못했습니다' };
      fs.mkdirSync(home, { recursive: true, mode: 0o700 });
      fs.chmodSync(home, 0o700);
      st = fs.statSync(home);
    }
    if (!st.isDirectory()) return { ok: false, error: 'Grok X2 홈이 폴더가 아닙니다' };
    const me = typeof process.getuid === 'function' ? process.getuid() : null;
    if (me !== null && st.uid !== me) return { ok: false, error: 'Grok X2 홈의 소유자가 다릅니다' };
    return { ok: true, home };
  } catch {
    return { ok: false, error: 'Grok X2 홈을 준비하지 못했습니다' };
  }
}

/** A seat is logged in when `<seat home>/auth.json` exists. Stated only — the file is never opened. */
export function grokSeatLoggedIn(home: string): boolean {
  try {
    return fs.statSync(path.join(home, 'auth.json')).isFile();
  } catch {
    return false;
  }
}
