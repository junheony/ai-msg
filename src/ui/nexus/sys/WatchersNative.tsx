/**
 * /watchers — 원본 감시기 현황(app/watchers/page.tsx, 그대로) 위에 교차 링크 띠만 얹는다.
 * 이 화면은 시그널 구역 정본이면서 시스템 줄에도 보인다(menu.ts mirror). 시스템 줄에서는 「실행·감시·화면」 뷰(/exec#watchers)에 같은 화면이 끼워져 있다.
 * ExecNative 가 원본을 빌릴 때는 여기서 다시 내보낸 WatchersOriginal 을 쓴다(OVERRIDES 가 app/watchers/page 를 이 파일로 바꾸므로).
 */
import WatchersPage from '@nexus-dash/app/watchers/page';
import Link from '../shims/link';
import './aws-health.css';

/** 원본 감시기 현황(끼워 넣기용) */
export const WatchersOriginal = WatchersPage;

export default function WatchersNative() {
  return (
    <>
      <div className="v2 nx-flat"><div className="v2-main nx-xlink" data-testid="watchers-xlink">
        <span>이 화면은 <b>시그널 › 감시기 현황</b>(정본)이고 <b>시스템 › 실행·감시·화면</b> 뷰 안에도 같은 화면이 들어 있다 — 복제 아님.</span>
        <Link href="/sys" sec="sys" carry={false}>시스템 한눈에 →</Link>
        <Link href="/scanners#aws-health" sec="sys" carry={false}>수집·노드(AWS) →</Link>
        <Link href="/exec#watchers" sec="sys" carry={false}>실행·감시·화면 뷰 →</Link>
        <Link href="/signal" sec="signal" carry={false}>시그널 →</Link>
      </div></div>
      <WatchersPage />
    </>
  );
}
