/** app/coins/team/page.tsx 대체 — 허브 팀 물량 카드(TeamCards, 손대지 않음) 그대로 + 위에 "코인 작업대" 띠. */
import TeamCards from '../team/TeamCards';
import LegacyStrip, { readSymParam } from './LegacyStrip';

export default function TeamLegacy() {
  return <><LegacyStrip from="팀 물량" sym={readSymParam()} /><TeamCards /></>;
}
