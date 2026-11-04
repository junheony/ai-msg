import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ensureGrokSeatHome } from './grokSeatHome';

const dirs: string[] = [];
const tmpHome = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'grok-seat-')); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

describe('ensureGrokSeatHome', () => {
  it('makes ~/.grok-x2 (0700) and seeds config.toml from x1 once, never over an existing one', () => {
    const home = tmpHome();
    fs.mkdirSync(path.join(home, '.grok'));
    fs.writeFileSync(path.join(home, '.grok', 'config.toml'), '[cli]\ninstaller = "internal"\n');
    const r = ensureGrokSeatHome('x2', home);
    expect(r).toEqual({ ok: true, home: path.join(home, '.grok-x2') });
    expect(fs.statSync(path.join(home, '.grok-x2')).mode & 0o777).toBe(0o700);
    const cfg = path.join(home, '.grok-x2', 'config.toml');
    expect(fs.readFileSync(cfg, 'utf8')).toContain('installer');
    expect(fs.statSync(cfg).mode & 0o777).toBe(0o600);
    fs.writeFileSync(cfg, '# mine\n');
    ensureGrokSeatHome('x2', home);
    expect(fs.readFileSync(cfg, 'utf8')).toBe('# mine\n');
  });
  it('without an x1 config the home is still made; x1 itself is left alone', () => {
    const home = tmpHome();
    expect(ensureGrokSeatHome('x2', home).ok).toBe(true);
    expect(fs.existsSync(path.join(home, '.grok-x2', 'config.toml'))).toBe(false);
    expect(ensureGrokSeatHome('x1', home)).toEqual({ ok: true, home: path.join(home, '.grok') });
    expect(fs.existsSync(path.join(home, '.grok'))).toBe(false);
  });
});
