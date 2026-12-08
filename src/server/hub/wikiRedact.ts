/**
 * 위키 탭: what the reader hides before any wiki text leaves the server. The wiki promises to hold no secrets, but a page is
 * written by many sessions, so the reader is the second lock: tokens and keys, passwords, IP addresses and cloud instance
 * IDs, private-key blocks, login/Tailscale links. Pure and cheap; the same function covers a page, a search snippet and a
 * commit subject, so nothing is searchable that is not also readable.
 *
 * What it leaves alone on purpose (the wiki's own conventions): commit hashes (7–40 hex), 0x wallet addresses, loopback
 * (127.x, 0.0.0.0), approval IDs and URL slugs.
 */
export const HIDDEN = '[가림]';

/** Names that say "the value is a secret" outright, and names that do only when the value is long (a cookie, a session). */
const STRONG_KEY = '(?:api[_-]?key|apikey|secret(?:[_-]?key)?|access[_-]?key|private[_-]?key|token|passwd|password|pwd)';
const LONG_KEY = '(?:cookie|session[_-]?id|authorization|credential)';
const NOT_A_VALUE = `(?![\\s"'\\[<{(*$~/…]|x{3,}|\\.\\.\\.)`;

interface Rule { re: RegExp; to: string | ((m: string) => string) }

const RULES: Rule[] = [
  // a whole private-key / certificate block
  { re: /-----BEGIN [A-Z0-9 ]*(?:PRIVATE KEY|CERTIFICATE)-----[\s\S]*?(?:-----END [A-Z0-9 ]*(?:PRIVATE KEY|CERTIFICATE)-----|$)/g, to: HIDDEN },
  // user:password@host in a URL
  { re: /(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:[^\s/@]+@/gi, to: `$1${HIDDEN}@` },
  // login and Tailscale links and hostnames
  { re: /\bhttps?:\/\/(?:[\w-]+\.)*(?:login\.tailscale\.com|tailscale\.com\/a)\S*/gi, to: HIDDEN },
  { re: /\btskey-[A-Za-z0-9_-]{8,}/g, to: HIDDEN },
  { re: /\b(?:[a-z0-9-]+\.)+ts\.net\b/gi, to: HIDDEN },
  // provider-shaped tokens
  { re: /\bsk-(?:ant-|proj-|live-|or-)?[A-Za-z0-9_-]{16,}/g, to: HIDDEN },
  { re: /\bgh[pousr]_[A-Za-z0-9]{20,}/g, to: HIDDEN },
  { re: /\bgithub_pat_[A-Za-z0-9_]{20,}/g, to: HIDDEN },
  { re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, to: HIDDEN },
  { re: /\bAKIA[0-9A-Z]{16}\b/g, to: HIDDEN },
  { re: /\bAIza[0-9A-Za-z_-]{30,}/g, to: HIDDEN },
  { re: /\bhttps:\/\/(?:hooks\.slack\.com\/services|discord(?:app)?\.com\/api\/webhooks)\/\S+/gi, to: HIDDEN },
  { re: /\b\d{8,10}:[A-Za-z0-9_-]{30,}/g, to: HIDDEN }, // Telegram bot token
  { re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, to: HIDDEN }, // JWT
  { re: /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/g, to: `Bearer ${HIDDEN}` },
  // a private key as one long hex string (0x + 64), or 64+ hex on its own
  { re: /\b(?:0x)?[0-9a-fA-F]{64,}\b/g, to: HIDDEN },
  // key = value, key: value, "key": "value" (the value is what goes; the name stays so the page still reads)
  { re: new RegExp(`(\\b[\\w.-]*${STRONG_KEY}[\\w.-]*["']?\\s*[:=]\\s*["']?)${NOT_A_VALUE}[^\\s"',;)]{4,}`, 'gi'), to: `$1${HIDDEN}` },
  { re: new RegExp(`(\\b[\\w.-]*${LONG_KEY}[\\w.-]*["']?\\s*[:=]\\s*["']?)${NOT_A_VALUE}[^\\s"',;)]{16,}`, 'gi'), to: `$1${HIDDEN}` },
  // 비밀번호는 abc1 / 비밀번호: abc1 (a Korean word after it is prose, not the secret)
  { re: /((?:비밀번호|패스워드|암호|시크릿)\s*(?:[:=]|은|는)\s*)(?=[^\s,;)」]*[A-Za-z0-9])[^\s,;)」]{3,}/g, to: `$1${HIDDEN}` },
  // AWS-style ids: instance, image, volume, network
  { re: /\b(?:i|ami|vol|sg|subnet|vpc|eni|eipalloc|igw|rtb|snap|nat)-[0-9a-f]{8}(?:[0-9a-f]{9})?\b/g, to: HIDDEN },
  { re: /\barn:aws[a-z-]*:[a-z0-9-]*:[a-z0-9-]*:\d{0,12}:\S+/g, to: HIDDEN },
  // IPv4 (a loopback or 0.0.0.0 stays: it names no machine)
  { re: /(?<![\w.])(?:\d{1,3}\.){3}\d{1,3}(?![\w]|\.\d)/g, to: (m) => (isOkIpv4(m) ? m : HIDDEN) },
  // IPv6, the full eight-group form and the common fe80 / fd7a (Tailscale) shapes
  { re: /(?<![\w:])(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}(?![\w:])/gi, to: HIDDEN },
  { re: /(?<![\w:])(?:fe80|fd7a|fd[0-9a-f]{2}):[0-9a-f:]{2,}(?![\w:])/gi, to: HIDDEN },
  // a long mixed upper/lower/digit run is a key in all but name
  { re: /(?<![\w/.-])(?=[A-Za-z0-9_-]{40,}(?![\w-]))(?=[A-Za-z0-9_-]*[A-Z])(?=[A-Za-z0-9_-]*[a-z])(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{40,}/g, to: HIDDEN },
];

function isOkIpv4(s: string): boolean {
  const p = s.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true; // not an address (a version, a date)
  return p[0] === 127 || (p[0] === 0 && p[1] === 0 && p[2] === 0 && p[3] === 0);
}

/** The text with every secret-looking piece replaced by `[가림]`, and how many pieces that was. */
export function redactWiki(text: string): { text: string; hidden: number } {
  let hidden = 0;
  let out = text;
  for (const r of RULES) {
    if (typeof r.to === 'string') {
      hidden += (out.match(r.re) ?? []).length;
      out = out.replace(r.re, r.to);
    } else {
      const fn = r.to;
      out = out.replace(r.re, (m: string) => { const rep = fn(m); if (rep !== m) hidden += 1; return rep; });
    }
  }
  return { text: out, hidden };
}

export const redactLine = (s: string): string => redactWiki(s).text;
