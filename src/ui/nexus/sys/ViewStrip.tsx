/**
 * 합친 뷰의 구획 띠 — "이 뷰 안: A · B · C" 점프 링크 + 옛 주소 안내. 세 뷰(/sys·/scanners·/exec) 머리 바로 아래 한 줄.
 * 해시로 들어오면(#watchers 등) 구획 자료가 늦게 와도 자리로 다시 민다(라우터는 80ms 한 번만 민다).
 */
import { useEffect } from 'react';
import Link from '../shims/link';
import { useNexusRouter } from '../router';
import './sys-merge.css';

export type StripItem = { id: string; label: string; old?: string };

export function useHashRescroll(ids: string[]) {
  const { loc } = useNexusRouter();
  useEffect(() => {
    const id = loc.hash ? decodeURIComponent(loc.hash.slice(1)) : '';
    if (!id || !ids.includes(id)) return undefined;
    const go = () => document.getElementById(id)?.scrollIntoView({ block: 'start' });
    const t1 = setTimeout(go, 400); const t2 = setTimeout(go, 1200);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [loc.path, loc.hash, ids.join('|')]);
}

export default function ViewStrip({ view, path, items, note }: { view: string; path: string; items: StripItem[]; note?: string }) {
  const { loc } = useNexusRouter();
  useHashRescroll(items.map((i) => i.id));
  const cur = loc.hash ? loc.hash.slice(1) : '';
  return (
    <nav className="nx-vstrip" aria-label={`${view} 뷰 구획`} data-testid="view-strip">
      <b>{view}</b>
      {items.map((i) => (
        <Link key={i.id} href={`${path}#${i.id}`} carry={false} sec="sys" className={'nx-vs-it' + (cur === i.id ? ' on' : '')} aria-current={cur === i.id ? 'location' : undefined} title={i.old ? `옛 하위탭 「${i.old}」 — 이 뷰 안 구획` : undefined}>
          {i.label}{i.old && i.old !== i.label ? <small>옛 {i.old}</small> : null}
        </Link>
      ))}
      {note ? <span className="nx-vs-note">{note}</span> : null}
    </nav>
  );
}

/** 옛 주소 위 한 줄 — "이 화면은 ○○ 뷰에 합쳐졌다". 옛 주소는 지우지 않는다(브리프: 삭제 금지). */
export function MergedNote({ from, view, href }: { from: string; view: string; href: string }) {
  return (
    <div className="nx-vstrip nx-merged" role="note" data-testid="merged-note">
      <span><b>{from}</b> 은 시스템 › <b>{view}</b> 뷰에 합쳐졌다 — 이 옛 주소는 그대로 열린다(같은 자료·같은 화면).</span>
      <Link href={href} carry={false} sec="sys" className="nx-vs-it">{view} 뷰에서 보기 →</Link>
    </div>
  );
}
