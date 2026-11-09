/** /health 옛 주소 — 원본 화면 건강 그대로 + 「실행·감시·화면 뷰에 합쳐졌다」 한 줄. 주소 삭제 없음. /system?tab=health 는 불변. */
import ScreenHealth from '@nexus-dash/components/obs/ScreenHealth';
import { MergedNote } from './ViewStrip';

export default function HealthNative() {
  return (
    <>
      <MergedNote from="화면 건강" view="실행·감시·화면" href="/exec#health" />
      <ScreenHealth on="/health" />
    </>
  );
}
