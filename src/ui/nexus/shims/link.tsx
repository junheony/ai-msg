/** next/link 대신 — 같은 글자(href)를 허브 주소(`/?hub=nexus&nx=…`)로 바꿔 그린다. 누르면 화면 안에서 이동. */
import { forwardRef, useContext, type AnchorHTMLAttributes, type MouseEvent } from 'react';
import { NexusRouterContext, carrySym, nativeHref, isPlainClick } from '../router';

type UrlObject = { pathname?: string | null; query?: Record<string, string | number | boolean | null | undefined> | string | null; hash?: string | null };
type Props = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & {
  href: string | UrlObject;
  prefetch?: boolean | null;
  replace?: boolean;
  scroll?: boolean;
  shallow?: boolean;
  passHref?: boolean;
  legacyBehavior?: boolean;
  locale?: string | false;
  /** 지금 보는 종목을 ?sym= 로 끌고 간다(기본 켬). 메뉴 링크는 끈다. */
  carry?: boolean;
  /** 메뉴 줄에서 여는 링크: 그 구역 키를 history.state 에 적어 두 구역에 보이는 화면도 연 줄에 머문다. */
  sec?: string;
};

function hrefString(h: string | UrlObject): string {
  if (typeof h === 'string') return h;
  let s = h.pathname ?? '';
  if (h.query && typeof h.query === 'object') {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(h.query)) if (v !== null && v !== undefined) q.set(k, String(v));
    const qs = q.toString();
    if (qs) s += '?' + qs;
  } else if (typeof h.query === 'string' && h.query) s += '?' + h.query;
  if (h.hash) s += h.hash.startsWith('#') ? h.hash : '#' + h.hash;
  return s;
}

const Link = forwardRef<HTMLAnchorElement, Props>(function Link(
  { href, prefetch: _p, replace, scroll: _s, shallow: _sh, passHref: _ph, legacyBehavior: _lb, locale: _lc, carry, sec, onClick, children, ...rest },
  ref,
) {
  const ctx = useContext(NexusRouterContext);
  const plain = hrefString(href);
  const raw = ctx && carry !== false ? carrySym(plain, ctx.loc) : plain;
  const native = nativeHref(raw);
  const click = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented || !ctx || !isPlainClick(e) || rest.target) return;
    if (native === raw) return; // 바깥 주소 — 브라우저에 맡긴다
    e.preventDefault();
    ctx.navigate(raw, { replace: !!replace, ...(sec ? { sec } : {}) });
  };
  return (
    <a ref={ref} {...rest} href={native} data-nx-href={raw} onClick={click}>
      {children}
    </a>
  );
});
export default Link;
