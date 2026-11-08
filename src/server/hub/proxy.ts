/**
 * MSG Hub embed proxy: `/hub/p/<id>/…` → a fixed localhost upstream, GET/HEAD only, for the logged-in page. The proxied
 * page becomes same-origin (so the hub's `frame-src 'self'` stays), gets its own CSP, and never sees MSG's cookie.
 * Absolute `/api/…`-style paths inside HTML/JS/CSS are rewritten under the prefix so the page keeps working.
 */
import http from 'node:http';
import { NEXUS_PASS_RE, nexusNativeHref } from '../../shared/nexus-native';

export const HUB_PROXY_PREFIX = '/hub/p/';

export interface ProxyTarget {
  port: number;
  host?: string;
  /** What `/hub/p/<id>/` itself maps to upstream (default `/`). */
  root?: string;
  /**
   * A Next.js app-router upstream: its RSC request headers travel upstream, `text/x-component` payloads are rewritten
   * like HTML, and every HTML page gets a small inline script that keeps the page's own fetches, history entries and
   * links under the prefix (the router builds root-absolute URLs the text rewrite cannot see).
   */
  next?: boolean;
  /** Paths refused for this upstream (default `PROXY_DENY_RE`). */
  deny?: RegExp;
  /** How long one upstream answer may take (default 20 s; a server-rendered dashboard page can be slower). */
  timeoutMs?: number;
}

/** Upstream paths that look like they hand out credentials are refused (the StandX dashboard has a `…/key` route). */
export const PROXY_DENY_RE = /(^|[/._-])(key|keys|token|tokens|secret|secrets|vault|wallet|password|credential|credentials|login|logout)(?=$|[/._?-])/i;
/**
 * The NEXUS dashboard's `wallet…` and `token…` pages are on-chain analytics (지갑 흐름, 코인), not credentials, so they
 * stay reachable; key/secret/login-looking paths (`/accounts/keys`, `/api/auth/login`, …) are still refused.
 */
export const NEXUS_DENY_RE = /(^|[/._-])(key|keys|secret|secrets|vault|password|credential|credentials|login|logout|auth)(?=$|[/._?-])/i;

export const HUB_PROXY_TARGETS: Record<string, ProxyTarget> = {
  quant: { port: 8810 },
  ops: { port: 8765, root: '/ops' },
  /** The NEXUS dashboard (nexus-dashboard-internal.service, loopback only): the MSG NEXUS tab opens its pages through here. */
  nexus: { port: 3005, next: true, deny: NEXUS_DENY_RE, timeoutMs: 60_000 },
};

export const HUB_PROXY_CSP = "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'; frame-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'; object-src 'none'";

/** Request headers that may travel upstream. Cookie and authorization never do. */
const PASS_REQ = new Set(['accept', 'accept-language', 'user-agent', 'range', 'if-modified-since', 'if-none-match']);
/** The Next.js app router's own request headers (a `next` target only): without them every client navigation gets a full HTML page. */
const PASS_REQ_NEXT = new Set(['rsc', 'next-router-state-tree', 'next-router-prefetch', 'next-url']);
/** Response headers passed back. Set-Cookie, CSP and X-Frame-Options from upstream are dropped. */
const PASS_RES = new Set(['content-type', 'content-length', 'last-modified', 'etag', 'content-range', 'accept-ranges', 'location']);
const TEXT_RE = /^(text\/html|text\/css|application\/javascript|text\/javascript|application\/x-javascript|module|text\/x-component)\b/i;
const HTML_RE = /^text\/html\b/i;
const MAX_REWRITE_BYTES = 8 * 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 20_000;

/** `/hub/p/quant/api/x` → `{ id: 'quant', rest: '/api/x' }`; `/hub/p/quant` (no slash) → rest ''. Null outside the prefix. */
export function parseHubProxyPath(pathname: string): { id: string; rest: string } | null {
  if (!pathname.startsWith(HUB_PROXY_PREFIX)) return null;
  const tail = pathname.slice(HUB_PROXY_PREFIX.length);
  const slash = tail.indexOf('/');
  const id = slash < 0 ? tail : tail.slice(0, slash);
  if (!/^[a-z][a-z0-9-]*$/.test(id)) return null;
  return { id, rest: slash < 0 ? '' : tail.slice(slash) };
}

/** The upstream path for a hub path's tail (`rest`, '' or '/…'). */
export function upstreamPath(target: ProxyTarget, rest: string): string {
  if (rest === '' || rest === '/') return target.root ?? '/';
  return rest;
}

const REWRITE_ALL_RE = /(["'(])\/(?=(?:api|ops|css|js|static|assets|img|images|icons|logos|fonts|font|data|media|public|_next|favicon|manifest)(?:[/"'?)#]|\.))/g;
// Scripts and RSC payloads of a `next` target: only the asset roots. Their API paths are left alone — the page's own
// code builds them by concatenation (`"/api/engine" + "/api/paper-pnl"`), which two prefixed literals would break
// (`/api/engine/hub/p/nexus/api/…`), and the nav shim prefixes the finished URL at fetch/XHR/EventSource time anyway.
const REWRITE_ASSETS_RE = /(["'(`])\/(?=(?:css|js|static|assets|img|images|icons|logos|fonts|font|media|public|_next|favicon|manifest)(?:[/"'`?)#]|\.))/g;

/**
 * Rewrites root-absolute `"/api/…"`, `'/css/…'`, `url(/img/…)` references so they resolve under the hub prefix.
 * `assetsOnly` (a `next` target's non-HTML text) keeps API paths as they are.
 */
export function rewriteProxiedText(text: string, prefix: string, assetsOnly = false): string {
  return text.replace(assetsOnly ? REWRITE_ASSETS_RE : REWRITE_ALL_RE, `$1${prefix}`);
}

/**
 * An upstream `Location`: a root-relative path (`/crime`) or an absolute URL back to the upstream itself
 * (`http://127.0.0.1:3005/crime`, as Next's redirects are written) lands under the prefix; anything else is left as is.
 */
export function rewriteLocation(location: string, prefix: string, target: ProxyTarget): string {
  if (location.startsWith('/') && !location.startsWith('//')) return location.startsWith(prefix) ? location : `${prefix}${location.slice(1)}`;
  try {
    const u = new URL(location);
    const own = new Set([`127.0.0.1:${target.port}`, `localhost:${target.port}`, `${target.host ?? '127.0.0.1'}:${target.port}`]);
    if ((u.protocol === 'http:' || u.protocol === 'https:') && own.has(u.host)) return `${prefix}${u.pathname.slice(1)}${u.search}${u.hash}`;
  } catch { /* not a URL: left as is */ }
  return location;
}

/**
 * The inline script a `next` target's HTML carries, before any of the page's own scripts. It keeps the page inside the
 * prefix: fetch/XHR/EventSource targets, pushState/replaceState addresses and plain `<a href="/…">` clicks gain the
 * prefix; the service worker is not registered (its scope would be the hub's own root); and the parent window hears
 * which page the frame is on (`{ type: 'nexus-embed:nav', path }`), so the tab's own bar can follow.
 *
 * The address bar trick: Next.js takes its canonical URL from `window.location` when it hydrates and on popstate, while
 * the upstream rendered the page for the bare path (`/crime`). So the shim shows the bare path at exactly those moments
 * (native replaceState, before any app script runs; a capturing popstate listener) and Next's own history writes bring
 * the prefix straight back through the patched pushState/replaceState. Without this every page hydrates against the
 * wrong pathname (React #425: text mismatch), the nav highlights nothing and the dashboard shows its "unknown screen"
 * row. `window.__hubEmbed` marks a shimmed document so the parent can tell a transiently bare address from a real
 * escape (a script that set `location.href = '/x'`).
 */
export function embedNavShim(prefix: string): string {
  const p = prefix.replace(/\/$/, '');
  return `<script data-hub-embed="nav">(function(){var P=${JSON.stringify(p)};var O=location.origin;window.__hubEmbed=P;
function fix(u){if(typeof u!=='string')return u;if(u.indexOf(O+'/')===0)u=u.slice(O.length);if(u.charAt(0)!=='/'||u.charAt(1)==='/'||u===P||u.indexOf(P+'/')===0)return u;return P+u;}
function fixURL(u){try{if(u.origin!==O)return u;var n=fix(u.pathname);return n===u.pathname?u:new URL(n+u.search+u.hash,O);}catch(e){return u;}}
function bare(p){return p===P?'/':p.indexOf(P+'/')===0?p.slice(P.length):p;}
var oR=History.prototype.replaceState;
function unprefix(){try{var b=bare(location.pathname);if(b!==location.pathname)oR.call(history,history.state,'',b+location.search+location.hash);}catch(e){}}
unprefix();window.addEventListener('popstate',unprefix,true);
var of=window.fetch;if(of){window.fetch=function(i,o){try{if(typeof i==='string')i=fix(i);else if(i instanceof URL)i=fixURL(i);else if(typeof Request!=='undefined'&&i instanceof Request){var u=new URL(i.url);var n=fixURL(u);if(n!==u)i=new Request(n.href,i);}}catch(e){}return of.call(this,i,o);};}
['pushState','replaceState'].forEach(function(k){var o=History.prototype[k];History.prototype[k]=function(s,t,u){try{if(typeof u==='string')u=fix(u);else if(u instanceof URL)u=fixURL(u).href;}catch(e){}var r=o.call(this,s,t,u);tell();return r;};});
var ox=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(m,u){var a=Array.prototype.slice.call(arguments);try{if(typeof u==='string')a[1]=fix(u);else if(u instanceof URL)a[1]=fixURL(u).href;}catch(e){}return ox.apply(this,a);};
if(window.EventSource){var OE=window.EventSource;var NE=function(u,c){return new OE(fix(String(u)),c);};NE.prototype=OE.prototype;window.EventSource=NE;}
if(navigator.serviceWorker){try{Object.defineProperty(navigator.serviceWorker,'register',{configurable:true,value:function(){return Promise.reject(new Error('embedded'));}});}catch(e){}}
document.addEventListener('click',function(e){var t=e.target;var a=t&&t.closest?t.closest('a[href]'):null;if(!a)return;var h=a.getAttribute('href');if(h){var n=fix(h);if(n!==h)a.setAttribute('href',n);}},true);
function tell(){try{if(parent===window)return;var path=location.pathname;if(path.indexOf(P+'/')===0)path=path.slice(P.length);else if(path===P)path='/';parent.postMessage({type:'nexus-embed:nav',path:path+location.search},O);}catch(e){}}
window.addEventListener('popstate',tell);window.addEventListener('DOMContentLoaded',tell);tell();})();</script>`;
}

/** Puts the shim at the top of `<head>` (or at the very start when a page has none). */
export function injectShim(html: string, shim: string): string {
  const m = /<head\b[^>]*>/i.exec(html);
  return m ? `${html.slice(0, m.index + m[0].length)}${shim}${html.slice(m.index + m[0].length)}` : shim + html;
}

/** The page a refused path answers with when a browser asks for HTML: a sentence inside the frame, not a JSON blob. */
export function deniedPage(): string {
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>MSG</title><style>html{color-scheme:light dark}body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font:15px/1.6 -apple-system,"Pretendard","Apple SD Gothic Neo","Noto Sans KR",system-ui,sans-serif;color:#9aa3ad;background:transparent;text-align:center;padding:24px}b{display:block;color:#e6e9ee;font-size:17px;font-weight:600;margin-bottom:4px}</style></head><body><div><b>이 화면은 MSG 안에서 열지 않아요</b>열쇠·로그인 쪽 화면이라 막아 뒀어요. 다른 화면은 위 탭으로 이동하세요.</div></body></html>`;
}

/**
 * The path as the upstream will see it, for the deny-list: each segment percent-decoded (twice, so `%256B` cannot hide
 * a `k` from a double-decoding upstream; both spellings are returned, newline-joined). Null when a segment does not decode
 * or decodes to a slash/backslash.
 */
export function decodedProxyPath(path: string): string | null {
  if (path.includes('\\')) return null;
  /** One decoding pass: the decoded path, 'bad' for an undecodable segment, 'sep' for an encoded separator. */
  const once = (p: string): string | 'bad' | 'sep' => {
    const out: string[] = [];
    for (const seg of p.split('/')) {
      let d: string;
      try { d = decodeURIComponent(seg); } catch { return 'bad'; }
      if (d.includes('/') || d.includes('\\')) return 'sep';
      out.push(d);
    }
    return out.join('/');
  };
  const a = once(path);
  if (a === 'bad' || a === 'sep') return null;
  // A second pass may fail on a literal `%` in a name (fine); a separator hidden under two encodings is refused.
  const b = once(a);
  if (b === 'sep') return null;
  return b === 'bad' || b === a ? a : `${a}\n${b}`;
}

const typeOf = (headers: http.IncomingHttpHeaders): string => String(headers['content-type'] ?? '');

/**
 * Serves one proxied request. The caller has already checked the method (GET/HEAD) and the login cookie.
 * Answers 404 for an unknown id, 403 for a refused path, 502 when the upstream is unreachable or too slow.
 */
export function proxyHubRequest(req: http.IncomingMessage, res: http.ServerResponse, url: URL, targets: Record<string, ProxyTarget> = HUB_PROXY_TARGETS): Promise<void> {
  return new Promise((resolve) => {
    const json = (status: number, body: unknown) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); resolve(); };
    const parsed = parseHubProxyPath(url.pathname);
    const target = parsed ? targets[parsed.id] : undefined;
    if (!parsed || !target) return json(404, { error: 'not found' });
    if (parsed.rest === '') { res.writeHead(302, { location: `${HUB_PROXY_PREFIX}${parsed.id}/${url.search}`, 'cache-control': 'no-store' }); res.end(); return resolve(); }
    const path = upstreamPath(target, parsed.rest);
    const decoded = decodedProxyPath(path);
    if (decoded === null) return json(400, { error: '잘못된 경로입니다' });
    const deny = target.deny ?? PROXY_DENY_RE;
    if (decoded.split('\n').some((p) => deny.test(p))) {
      if (String(req.headers.accept ?? '').includes('text/html')) {
        const body = Buffer.from(deniedPage(), 'utf8');
        res.writeHead(403, { 'content-type': 'text/html; charset=utf-8', 'content-length': String(body.length), 'cache-control': 'no-store', 'content-security-policy': HUB_PROXY_CSP, 'x-content-type-options': 'nosniff' });
        res.end(req.method === 'HEAD' ? undefined : body);
        return resolve();
      }
      return json(403, { error: '허용되지 않은 경로입니다' });
    }
    // A `next` target's screens live natively inside the hub now (NEXUS mode): a page URL through the proxy — a bookmark, an old
    // link — goes to the native address. Only data and assets (/api, /_next, /icons…) are still fetched through here.
    const screen = parsed.rest.startsWith('/') ? parsed.rest : `/${parsed.rest}`;
    if (target.next && (req.method === 'GET' || req.method === 'HEAD') && !NEXUS_PASS_RE.test(screen) && String(req.headers.accept ?? '').includes('text/html')) {
      res.writeHead(302, { location: nexusNativeHref(`${screen}${url.search}`), 'cache-control': 'no-store' });
      res.end();
      return resolve();
    }
    const prefix = `${HUB_PROXY_PREFIX}${parsed.id}/`;
    const headers: Record<string, string> = { host: `127.0.0.1:${target.port}`, 'accept-encoding': 'identity' };
    for (const [k, v] of Object.entries(req.headers)) if ((PASS_REQ.has(k) || (target.next && PASS_REQ_NEXT.has(k))) && typeof v === 'string') headers[k] = v;
    const method = req.method === 'HEAD' ? 'HEAD' : 'GET';
    const up = http.request({ host: target.host ?? '127.0.0.1', port: target.port, method, path: path + url.search, headers, timeout: target.timeoutMs ?? UPSTREAM_TIMEOUT_MS }, (ur) => {
      const out: Record<string, string> = { 'content-security-policy': HUB_PROXY_CSP, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' };
      for (const [k, v] of Object.entries(ur.headers)) if (PASS_RES.has(k) && typeof v === 'string') out[k] = v;
      if (out.location) out.location = rewriteLocation(out.location, prefix, target);
      // The router's own Vary keeps a browser from showing an RSC payload where it asked for a page.
      if (target.next && typeof ur.headers.vary === 'string') out.vary = ur.headers.vary;
      const status = ur.statusCode ?? 502;
      const ctype = typeOf(ur.headers);
      const rewrite = method === 'GET' && TEXT_RE.test(ctype) && Number(ur.headers['content-length'] ?? 0) <= MAX_REWRITE_BYTES;
      if (!rewrite) {
        res.writeHead(status, out);
        if (method === 'HEAD') { ur.resume(); res.end(); return resolve(); }
        ur.on('error', () => { res.destroy(); resolve(); });
        ur.pipe(res).on('finish', resolve).on('close', resolve);
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0; let over = false;
      ur.on('data', (c: Buffer) => {
        if (over) return;
        size += c.length;
        if (size <= MAX_REWRITE_BYTES) { chunks.push(c); return; }
        // An un-sized body past the cap: a clear error beats a silently truncated 200.
        over = true; chunks.length = 0; ur.destroy();
        json(502, { error: '업스트림 응답이 너무 큽니다' });
      });
      ur.on('error', () => { if (over) return; if (!res.headersSent) json(502, { error: '업스트림 오류' }); else { res.destroy(); resolve(); } });
      ur.on('end', () => {
        if (over) return;
        const html = HTML_RE.test(ctype);
        let text = rewriteProxiedText(Buffer.concat(chunks).toString('utf8'), prefix, Boolean(target.next) && !html);
        if (target.next && html) text = injectShim(text, embedNavShim(prefix));
        const body = Buffer.from(text, 'utf8');
        delete out['content-length'];
        res.writeHead(status, { ...out, 'content-length': String(body.length) });
        res.end(body);
        resolve();
      });
    });
    up.on('timeout', () => up.destroy(new Error('timeout')));
    up.on('error', () => { if (res.writableEnded) return resolve(); if (!res.headersSent) json(502, { error: '업스트림 연결 실패' }); else { res.destroy(); resolve(); } });
    req.on('close', () => { if (!up.destroyed) up.destroy(); });
    up.end();
  });
}
