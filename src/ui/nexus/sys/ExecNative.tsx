/**
 * /exec 「실행·감시·화면」 — 원본 실행·무장 화면(components/v2/ExecPage, 그대로) + 원본 감시기 현황(#watchers) + 원본 화면 건강(#health).
 * 원본 세 화면을 그대로 세로로 잇는다(요약 아님 · 정보 손실 없음). 옛 주소 /watchers(시그널 정본)·/health 는 그대로 열린다.
 * 화면 건강의 Head 는 윗줄 자리(#obs-navhead)로 portal 하는데, /exec 에서는 NexusApp 이 그 자리를 비워 두어 구획 안에 제자리 그림이 된다.
 */
import ExecPage from '@nexus-dash/components/v2/ExecPage';
import ScreenHealth from '@nexus-dash/components/obs/ScreenHealth';
import { WatchersOriginal } from './WatchersNative';
import ViewStrip from './ViewStrip';
import Link from '../shims/link';

export const EXEC_STRIP = [
  { id: 'exec-top', label: '실행·무장', old: '실행·무장' },
  { id: 'watchers', label: '감시기 현황', old: '감시기 현황' },
  { id: 'health', label: '화면 건강', old: '화면 건강' },
];

export default function ExecNative() {
  return (
    <>
      <ViewStrip view="실행·감시·화면" path="/exec" items={EXEC_STRIP} />
      <div id="exec-top" className="nx-embed" style={{ borderTop: 0 }}><ExecPage /></div>
      <section id="watchers" className="nx-embed" aria-label="감시기 현황" data-testid="exec-watchers">
        <div className="nx-embed-h"><b>감시기 현황</b><span>옛 하위탭 그대로 · 정본은 시그널 › <Link href="/watchers" carry={false} sec="signal">감시기 현황</Link></span></div>
        <WatchersOriginal />
      </section>
      <section id="health" className="nx-embed" aria-label="화면 건강" data-testid="exec-health">
        <div className="nx-embed-h"><b>화면 건강</b><span>옛 하위탭 그대로 · 옛 주소 <Link href="/health" carry={false} sec="sys">/health</Link> 도 열린다</span></div>
        <ScreenHealth on="/health" />
      </section>
    </>
  );
}
