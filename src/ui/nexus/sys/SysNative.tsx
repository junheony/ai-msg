/**
 * /sys 「한눈에」(2026-11-10 시스템 탭 합치기, t300c) — 허브 카드 띠(수집기·AWS 노드·수집 채널·감시기·화면 건강 → 각 뷰 구획) + 원본 SysPage 전체.
 * 옛 「AWS·노드」 알약 주소 /sys#aws-health 는 수집·노드 뷰(/scanners#aws-health)로 간다(삭제 아님 · 이동).
 * 원본 화면은 손대지 않는다(nexus-native.vite.ts OVERRIDES 가 app/sys/page.tsx 만 이 파일로 바꾼다).
 */
import { useEffect } from 'react';
import SysPage from '@nexus-dash/components/v2/SysPage';
import { useNexusRouter } from '../router';
import ViewStrip from './ViewStrip';
import SysOverview from './SysOverview';
import SysLoopFold from './SysLoopFold';
import './aws-health.css';

export default function SysNative() {
  const { loc, navigate } = useNexusRouter();
  const awsHash = loc.hash === '#aws-health';
  useEffect(() => { if (awsHash) navigate('/scanners#aws-health', { replace: true, sec: 'sys' }); }, [awsHash, navigate]);
  if (awsHash) return <div className="nx-note">AWS 수집기·노드 상태는 수집·노드 뷰로 옮겨졌다 — 이동 중…</div>;
  return (
    <>
      <ViewStrip view="한눈에" path="/sys" items={[]} note="시스템 · 수집기·AWS 노드·감시기·화면 건강 요약 → 각 뷰로" />
      <SysOverview />
      <SysLoopFold />
      <SysPage />
    </>
  );
}
