/**
 * /scanners 「수집·노드」 — 원본 스캐너 화면(app/scanners/page.tsx, 그대로) 아래에 AWS 수집기·노드 상태(#aws-health)를 붙인다.
 * 옛 하위탭 「수집기」 + 허브 알약 「AWS·노드」 를 한 뷰로. /system?tab=scanners 는 불변.
 */
import ScannersPage from '@nexus-dash/app/scanners/page';
import ViewStrip, { useHashRescroll } from './ViewStrip';
import { AwsHealth } from './AwsHealth';
import './aws-health.css';

export const SCANNERS_STRIP = [
  { id: 'scanners-top', label: '엔진 스캐너·뒷단 유닛', old: '수집기' },
  { id: 'aws-collector', label: '오더북 수집기(AWS)', old: 'AWS·노드' },
  { id: 'aws-nodes', label: 'ETH·Base·BSC 노드', old: 'AWS·노드' },
  { id: 'aws-nexus', label: 'NEXUS 소비', old: 'AWS·노드' },
];

export default function ScannersNative() {
  useHashRescroll(['aws-health']); // 옛 알약 주소(/sys#aws-health → 여기)는 띠 항목이 아니라 따로 민다
  return (
    <>
      <ViewStrip view="수집·노드" path="/scanners" items={SCANNERS_STRIP} />
      <div id="scanners-top" className="nx-embed" style={{ borderTop: 0 }}><ScannersPage /></div>
      <section id="aws-health-wrap" className="nx-embed" aria-label="AWS 수집기·노드 상태">
        <div className="nx-embed-h"><b>AWS 수집기 · 노드 상태</b><span>옛 「AWS·노드」 알약(/sys#aws-health) 이 여기로 왔다</span></div>
        <div className="v2 nx-flat nx-sys-extra"><div className="v2-main"><AwsHealth /></div></div>
      </section>
    </>
  );
}
