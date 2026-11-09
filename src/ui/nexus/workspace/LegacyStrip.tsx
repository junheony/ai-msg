/** 옛 화면 위에 얹는 한 줄 — "이 화면은 코인 작업대에 합쳐졌다". 옛 라우트는 지우지 않는다(오너 확인 전까지 그대로 열린다). */
import Link from '../shims/link';
import './workspace.css';

export default function LegacyStrip({ from, sym }: { from: string; sym?: string | null }) {
  const href = '/coins' + (sym ? `?sym=${encodeURIComponent(sym)}` : '');
  return (
    <div className="ws-legacy" role="note" data-testid="legacy-strip">
      <span><b>{from}</b> 는 코인 작업대(종목·팀 물량·감시·보유자 지도 한 화면)에 합쳐졌다 — 이 옛 화면은 오너 확인 전까지 그대로 열린다.</span>
      <Link href={href} carry={false}>코인 작업대로 보기 →</Link>
    </div>
  );
}

/** ?sym= 을 허브 주소(nx= 안)에서도 읽는다 */
export function readSymParam(): string | null {
  try {
    const u = new URL(window.location.href);
    const d = u.searchParams.get('sym'); if (d) return d.toUpperCase();
    const nx = u.searchParams.get('nx');
    if (nx) { const i = nx.indexOf('?'); if (i >= 0) { const s = new URLSearchParams(nx.slice(i + 1)).get('sym'); if (s) return s.toUpperCase(); } }
  } catch { /* non-browser */ }
  return null;
}
