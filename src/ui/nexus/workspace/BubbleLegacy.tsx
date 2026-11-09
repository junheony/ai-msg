/** app/coins/bubble/page.tsx 대체 — 원본 보유자 지도 그대로 + 위에 "코인 작업대" 띠. 작업대가 빌려 쓰는 부품(useGraph·Graph·Sheet·Legend·LiveCard)은 EXPOSE 로 꺼내 다시 내보낸다. */
import Orig from '@nexus-dash/app/coins/bubble/page';
import LegacyStrip, { readSymParam } from './LegacyStrip';
export { useGraph, Graph, Sheet, Legend, LiveCard } from '@nexus-dash/app/coins/bubble/page';

export default function BubbleLegacy() {
  return <><LegacyStrip from="보유자 지도" sym={readSymParam()} /><Orig /></>;
}
