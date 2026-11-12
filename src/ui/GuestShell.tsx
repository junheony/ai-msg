import { Suspense, useState } from 'react';
import { HubRail } from './hub/HubRail';
import { isHubModeKey, type HubModeKey } from './hub/modes';
import { useHubStatus } from './hub/useHubStatus';
import { HubView } from './lazyViews';

/**
 * 손님 화면: 허용된 탭(서버 /api/me 의 tabs)만 있는 레일과 그 탭의 보기 전용 페이지. 터미널·소켓·승인·실행 버튼은 없다
 * (controls={null}). 서버가 같은 목록을 강제하므로 이 화면은 편의일 뿐이다.
 */
export function GuestShell({ tabs }: { tabs: string[] }) {
  const allowed = tabs.flatMap((t) => (t === 'yapping' ? ['x', 'telegram'] : [t])).filter(isHubModeKey);
  const [mode, setMode] = useState<HubModeKey>(allowed[0] ?? 'nexus');
  const feed = useHubStatus(true, null, false);
  const logout = () => { void fetch('/api/logout', { method: 'POST' }).finally(() => location.reload()); };
  return (
    <div className="app" data-guest="true">
      <header className="topbar">
        <strong>MSG · 손님 (보기 전용)</strong>
        <span style={{ flex: 1 }} />
        <button type="button" className="text-btn" onClick={logout}>로그아웃</button>
      </header>
      <div className="body">
        <HubRail mode={mode} status={feed.status} onChange={setMode} mac={false} only={allowed} />
        <div className="shell-main">
          <div className="hub-overlay" data-testid="hub-overlay">
            <Suspense fallback={<div className="center">불러오는 중…</div>}>
              <HubView mode={mode} onChangeMode={setMode} feed={feed} pushOn={false} controls={null} />
            </Suspense>
          </div>
        </div>
      </div>
    </div>
  );
}
