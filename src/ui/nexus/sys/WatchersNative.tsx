/**
 * /watchers — 원본 감시기 현황(app/watchers/page.tsx, 그대로) 위에 교차 링크 띠만 얹는다.
 * 이 화면은 시그널 구역 정본이면서 시스템 줄에도 보인다(menu.ts mirror). 두 줄에서 같은 주소로 오므로 리다이렉트는 없다.
 */
import WatchersPage from '@nexus-dash/app/watchers/page';
import Link from '../shims/link';
import './aws-health.css';

export default function WatchersNative() {
  return (
    <>
      <div className="v2 nx-flat"><div className="v2-main nx-xlink" data-testid="watchers-xlink">
        <span>이 화면은 <b>시그널 › 감시기 현황</b>(정본)이고 <b>시스템</b> 줄에서도 열린다 — 같은 화면, 복제 아님.</span>
        <Link href="/sys" sec="sys" carry={false}>시스템 상태 →</Link>
        <Link href="/sys#aws-health" sec="sys" carry={false}>AWS 수집기·노드 →</Link>
        <Link href="/signal" sec="signal" carry={false}>시그널 →</Link>
      </div></div>
      <WatchersPage />
    </>
  );
}
