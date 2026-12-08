import { describe, expect, it } from 'vitest';
import { HIDDEN, redactLine, redactWiki } from './wikiRedact';

// Secret-shaped fixtures are built from pieces: the repo's own hygiene scan must not see a key shape in this file.
const run = (n: number, s = 'aB3') => s.repeat(n);
const ANT = 'sk-' + 'ant-api03-' + run(14);
const GH = 'gh' + 'p_' + run(12, 'Xy7');
const SLACK = 'xo' + 'xb-' + '1234567890-' + run(6, 'ab9');
const AWS = 'AK' + 'IA' + 'ABCDEFGHIJKLMNOP';
const JWT = 'ey' + 'Jhbgcioij' + '.' + 'eyJzdWIiOiIxMjM0NTY3ODkwIn0' + '.' + 'abcDEF123456_-xyz';
const TG = '1234567890' + ':' + 'AAE' + run(11, 'xY_');
const HEX64 = 'a1'.repeat(32);
const IP_A = ['10', '0', '3', '27'].join('.');
const IP_B = ['100', '126', '25', '20'].join('.');
const INSTANCE = 'i-' + '0abc123def4567890';
const VOL = 'vol-' + '0123456789abcdef0';

const gone = (input: string, secret: string) => {
  const r = redactWiki(input);
  expect(r.text, input).not.toContain(secret);
  expect(r.text, input).toContain(HIDDEN);
  expect(r.hidden).toBeGreaterThan(0);
};

describe('wiki redaction', () => {
  it('hides provider tokens and keys wherever they sit in a line', () => {
    gone(`key: ${ANT} (rotated)`, ANT);
    gone(`push with ${GH} from the MacBook`, GH);
    gone(`slack ${SLACK}`, SLACK);
    gone(`aws ${AWS}`, AWS);
    gone(`jwt ${JWT}`, JWT);
    gone(`bot ${TG}`, TG);
    gone(`Authorization: Bearer ${run(12, 'q9Z')}`, run(12, 'q9Z'));
    gone(`wallet key 0x${HEX64}`, HEX64);
  });

  it('hides the value of a secret-named setting but keeps the name', () => {
    const r = redactWiki('API_KEY=hunter2hunter2\npassword: correct-horse\n"token": "abcd1234"\nSECRET_KEY = zzzzzz');
    expect(r.text).toBe(`API_KEY=${HIDDEN}\npassword: ${HIDDEN}\n"token": "${HIDDEN}"\nSECRET_KEY = ${HIDDEN}`);
    expect(r.hidden).toBe(4);
  });

  it('hides a password written in words, but not a Korean sentence about passwords', () => {
    expect(redactLine('비밀번호: abc123xyz')).toBe(`비밀번호: ${HIDDEN}`);
    expect(redactLine('비밀번호는 Zq8x2 입니다')).toBe(`비밀번호는 ${HIDDEN} 입니다`);
    expect(redactLine('비밀번호는 절대 채팅에 쓰지 않는다')).toBe('비밀번호는 절대 채팅에 쓰지 않는다');
  });

  it('hides IP addresses, but not loopback, versions or dates', () => {
    expect(redactLine(`ssh max@${IP_A} and ${IP_B}:8080`)).toBe(`ssh max@${HIDDEN} and ${HIDDEN}:8080`);
    expect(redactLine('serve 127.0.0.1:3005 or 0.0.0.0')).toBe('serve 127.0.0.1:3005 or 0.0.0.0');
    expect(redactLine('node 24.22.1 and v1.2.3.4-beta 2026.12.08')).toBe('node 24.22.1 and v1.2.3.4-beta 2026.12.08');
    expect(redactLine('fd7a:115c:a1e0:ab12:4843:cd96:6265:1a2b')).toBe(HIDDEN);
  });

  it('hides cloud instance, volume and network ids', () => {
    gone(`EC2 ${INSTANCE} is the collector`, INSTANCE);
    gone(`disk ${VOL}`, VOL);
    gone('sg-' + '0a1b2c3d4e5f60718 allows 22', '0a1b2c3d4e5f60718');
  });

  it('hides private-key blocks, login links, tailnet names and credentials inside a URL', () => {
    const block = ['-----BEGIN ' + 'PRIVATE KEY-----', 'MIIEvQIBADANBgkqhkiG9w0BAQEFAASC', '-----END ' + 'PRIVATE KEY-----'].join('\n');
    const r = redactWiki(`before\n${block}\nafter`);
    expect(r.text).toBe(`before\n${HIDDEN}\nafter`);
    gone('open https://login.tailscale.com/a/abcdef123456 to log in', 'abcdef123456');
    gone('host box.tail88e649.ts.net is up', 'tail88e649');
    gone('clone https://user:pa55word@example.com/repo.git', 'pa55word');
    gone('tskey-' + 'auth-kABCDEFGH1CNTRL-' + run(8), 'kABCDEFGH1CNTRL');
  });

  it('hides a long mixed-case key-looking run, and leaves commit hashes, slugs, wallet addresses and plain words', () => {
    gone(`value ${run(16, 'Kq7')}`, run(16, 'Kq7'));
    const keep = [
      'commit 902fcb7 and 9895f71d3c0e0e6a5b3f2a1d4c5e6f708192a3b4',
      'see work/decisions-2026-12-03-gemini-neon-auto.md',
      'addr 0x' + 'ab12'.repeat(10),
      '토큰을 아끼는 QMD 검색 색인',
      'token file: not printed',
      'password=<redacted> and token=***',
    ];
    for (const k of keep) expect(redactLine(k), k).toBe(k);
  });

  it('counts what it hid, and a clean page costs nothing', () => {
    expect(redactWiki('plain text, no secrets here')).toEqual({ text: 'plain text, no secrets here', hidden: 0 });
    expect(redactWiki(`a ${IP_A} b ${IP_B}`).hidden).toBe(2);
  });
});
