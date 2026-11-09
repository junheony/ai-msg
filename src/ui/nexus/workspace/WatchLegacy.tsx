/** app/watch/page.tsx 대체 — 원본 감시 통합 그대로 + 위에 "코인 작업대" 띠. 원천 칩(SourceHealth)은 EXPOSE 로 꺼내 다시 내보낸다. */
import Orig from '@nexus-dash/app/watch/page';
import LegacyStrip from './LegacyStrip';
export { SourceHealth } from '@nexus-dash/app/watch/page';

export default function WatchLegacy() {
  return <><LegacyStrip from="감시 통합" /><Orig /></>;
}
