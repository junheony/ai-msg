import { Children, isValidElement, useMemo, type MouseEvent, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { resolveDocLink, slug } from './route';

const REMARK = [remarkGfm];

const textOf = (n: ReactNode): string => Children.toArray(n).map((c) => (typeof c === 'string' || typeof c === 'number' ? String(c) : isValidElement(c) ? textOf((c.props as { children?: ReactNode }).children) : '')).join('');

/**
 * One wiki page as reading text. Raw HTML is dropped, images never load (a page cannot make this screen call out), a link to another
 * wiki page stays inside the tab, a web link opens in a new tab, anything else (a path on the server, a mailto) is shown as plain words.
 */
export function WikiMarkdown({ body, from, known, onOpen }: { body: string; from: string; known: ReadonlySet<string>; onOpen: (path: string) => void }) {
  const components = useMemo<Components>(() => {
    const heading = (Tag: 'h1' | 'h2' | 'h3' | 'h4') => function H({ children }: { children?: ReactNode }) { return <Tag id={`wk-${slug(textOf(children))}`}>{children}</Tag>; };
    return {
      h1: heading('h1'), h2: heading('h2'), h3: heading('h3'), h4: heading('h4'),
      a({ href = '', children }) {
        if (href.startsWith('#')) {
          const id = `wk-${slug(decodeURIComponent(href.slice(1)))}`;
          return <a href={href} onClick={(e: MouseEvent<HTMLAnchorElement>) => { e.preventDefault(); document.getElementById(id)?.scrollIntoView({ block: 'start' }); }}>{children}</a>;
        }
        if (/^https?:\/\//i.test(href)) return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
        const hit = resolveDocLink(from, href, known);
        if (!hit) return <span className="wk-plain">{children}</span>;
        return <a href={`#wiki=doc:${hit.path}`} onClick={(e: MouseEvent<HTMLAnchorElement>) => { e.preventDefault(); onOpen(hit.path); }}>{children}</a>;
      },
      img: ({ alt }) => <span className="wk-plain">{alt ?? ''}</span>,
      table: ({ children }) => <div className="wk-tablewrap" tabIndex={0} role="region" aria-label="표"><table>{children}</table></div>,
    };
  }, [from, known, onOpen]);
  return <div className="wk-md"><ReactMarkdown remarkPlugins={REMARK} components={components} skipHtml>{body}</ReactMarkdown></div>;
}
