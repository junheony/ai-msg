/**
 * 손님(guest) 권한: 오너가 다른 사람에게 MSG 를 열어 줄 때, 허용된 탭(기본 nexus·trading·quant)만 읽기 전용으로 보이게 한다.
 * 서버가 강제한다 — UI 가 탭을 숨기는 것은 편의일 뿐이다. 기본은 거부(deny by default): 아래 표에 없는 경로, GET/HEAD 가
 * 아닌 요청, 웹소켓(터미널) 은 모두 403.
 *
 * 신원 두 가지: (1) 손님 토큰 로그인 → 오너와 다른 쿠키 값, (2) `tailscale serve` 가 넣는 `Tailscale-User-Login` 헤더(루프백으로
 * 들어온 요청에서만 믿는다)에 적힌 로그인이 `guest-scope.json` 의 `owners` 에 없으면 손님 — 토큰 없이. 오너 계정은 헤더만으로
 * 아무 권한도 얻지 못하고(기존 토큰·쿠키 로그인 그대로), 어느 쪽도 오너 권한을 주지 않는다.
 */
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { COOKIE_NAME, isAuthed, parseCookies } from './auth';

export type Role = 'owner' | 'guest';

export const DEFAULT_GUEST_TABS = ['nexus', 'trading', 'quant'] as const;
export const DEFAULT_OWNER_LOGINS = ['hwangmc88@gmail.com'] as const;
export interface GuestScope { tabs: string[]; owners: string[] }

export function guestScopeFile(home: string): string { return path.join(home, '.msg', 'guest-scope.json'); }
export function guestTokenFile(configDir: string): string { return path.join(configDir, 'guest-token'); }

export function parseGuestScope(raw: string | null): GuestScope {
  const fallback: GuestScope = { tabs: [...DEFAULT_GUEST_TABS], owners: [...DEFAULT_OWNER_LOGINS] };
  if (!raw) return fallback;
  try {
    const j = JSON.parse(raw) as { tabs?: unknown; owners?: unknown };
    const strs = (v: unknown): string[] | null => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length < 200) : null);
    // `msg`(터미널) 와 제어 탭은 설정으로도 열 수 없다.
    const tabs = (strs(j.tabs) ?? fallback.tabs).filter((t) => /^[a-z][a-z0-9-]*$/.test(t) && !NEVER_TABS.has(t));
    // 오너 목록이 비거나 잘못되면 기본값 — 비어 있으면 오너 본인이 손님으로 분류돼 버린다.
    const owners = (strs(j.owners) ?? []).map((l) => l.trim().toLowerCase()).filter(Boolean);
    return { tabs, owners: owners.length ? owners : fallback.owners };
  } catch { return fallback; }
}
const NEVER_TABS = new Set(['msg', 'home', 'ops', 'wiki']);

/** The scope file is re-read at most every 5 s, so an edit takes effect without a restart. */
export function createGuestScopeReader(file: string, ttlMs = 5000): () => GuestScope {
  let at = 0;
  let cur = parseGuestScope(null);
  return () => {
    const now = Date.now();
    if (now - at < ttlMs) return cur;
    at = now;
    let raw: string | null = null;
    try { raw = fs.readFileSync(file, 'utf8'); } catch { /* absent = defaults */ }
    cur = parseGuestScope(raw);
    return cur;
  };
}

/** 손님 토큰: 파일에만 저장, 값은 출력하지 않는다. 없으면 null (= 손님 로그인 꺼짐). */
export async function readGuestToken(file: string): Promise<string | null> {
  try {
    const t = (await fsp.readFile(file, 'utf8')).trim();
    return /^[0-9a-f]{64}$/.test(t) ? t : null;
  } catch { return null; }
}

export async function writeGuestToken(file: string): Promise<void> {
  await fsp.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await fsp.writeFile(file, randomBytes(32).toString('hex') + '\n', { mode: 0o600 });
  await fsp.chmod(file, 0o600);
}

export function guestCookieValueFor(guestToken: string): string {
  return createHash('sha256').update(`deck-guest-cookie:${guestToken}`).digest('hex');
}

export function guestLoginCookieHeader(guestToken: string, secure = false): string {
  return `${COOKIE_NAME}=${guestCookieValueFor(guestToken)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${30 * 24 * 3600}${secure ? '; Secure' : ''}`;
}

export interface RoleInput { cookie: string | undefined; tsLogin: string | string[] | undefined; remoteAddress: string | undefined }

const isLoopback = (a: string | undefined): boolean => a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';

/** Owner cookie wins; then a guest cookie; then a non-owner Tailscale identity from the local `tailscale serve` front. null = not signed in. */
export function roleOf(input: RoleInput, ownerToken: string, guestToken: string | null, scope: GuestScope): Role | null {
  if (isAuthed(input.cookie, ownerToken)) return 'owner';
  if (guestToken) {
    const v = parseCookies(input.cookie)[COOKIE_NAME];
    if (typeof v === 'string' && v === guestCookieValueFor(guestToken)) return 'guest';
  }
  const login = Array.isArray(input.tsLogin) ? input.tsLogin[0] : input.tsLogin;
  const who = login?.trim().toLowerCase();
  if (who && isLoopback(input.remoteAddress) && !scope.owners.includes(who)) return 'guest';
  return null;
}

// --- 허용 경로 표 -------------------------------------------------------------------------------------------------------
// 탭별로 그 화면이 실제로 부르는 읽기 경로만. 오너의 바이낸스 계좌(/api/hub/binance*), 제어(/api/hub/ctl/), 운영 고리(/api/hub/org),
// 터미널 데이터(bootstrap·search·file·sessions…) 는 어느 탭에도 넣지 않는다.
const COMMON: RegExp[] = [/^\/api\/(me|build|health|version|logout|hub\/status)$/];
const TAB_API: Record<string, RegExp[]> = {
  nexus: [/^\/api\/hub\/aws-health$/, /^\/hub\/p\/nexus(\/|$)/],
  trading: [
    /^\/api\/hub\/(sr|edge-vc|risk|flow|flow\/universe|entry|entry\/cycle|entry\/proposals|pump|crime-ledger|lab)$/,
    /^\/api\/hub\/(pump\/chart|crime-ledger\/chart|crime-ledger\/case)\/[^/]+$/,
    /^\/api\/replay\/[A-Za-z0-9/_-]+$/,
    /^\/lab(\/|$)/,
  ],
  quant: [/^\/hub\/p\/quant(\/|$)/, /^\/api\/hub\/file\/sjobs\/q\//, /^\/api\/hub\/file\/qreports\//],
};

/** True when a request of `role` guest may pass. Everything else about a guest is a 403. */
export function guestMayRequest(method: string, pathname: string, scope: GuestScope): boolean {
  if (method !== 'GET' && method !== 'HEAD') return pathname === '/api/logout' && method === 'POST';
  if (!pathname.startsWith('/api/') && !pathname.startsWith('/hub/p/') && !pathname.startsWith('/lab')) return true; // static UI
  if (pathname.includes('..')) return false;
  if (COMMON.some((r) => r.test(pathname))) return true;
  return scope.tabs.some((t) => (TAB_API[t] ?? []).some((r) => r.test(pathname)));
}

/** Rail entries a guest sees: the allowed tabs only (home/msg are never among them). */
export function guestTabs(scope: GuestScope): string[] { return scope.tabs; }

/** The guest token file, re-read at most every 5 s (issuing or revoking a token needs no restart). */
export function createGuestTokenReader(file: string, ttlMs = 5000): () => string | null {
  let at = 0;
  let cur: string | null = null;
  return () => {
    const now = Date.now();
    if (now - at < ttlMs) return cur;
    at = now;
    try { const t = fs.readFileSync(file, 'utf8').trim(); cur = /^[0-9a-f]{64}$/.test(t) ? t : null; } catch { cur = null; }
    return cur;
  };
}

/** `/api/hub/status` for a guest: only the allowed tabs' modes (the overview of the others stays with the owner). */
export function filterHubStatusForGuest<T extends { modes?: Array<{ id: string }> }>(status: T, scope: GuestScope): T {
  return Array.isArray(status.modes) ? { ...status, modes: status.modes.filter((m) => scope.tabs.includes(m.id)) } : status;
}
