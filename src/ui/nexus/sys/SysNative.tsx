/**
 * /sys — 원본 SysPage(components/v2/SysPage, 그대로) 아래에 허브가 두 구획을 덧붙인다:
 *  1) 감시기 현황 요약 한 줄 + 딥링크(/watchers 는 시그널 정본, 시스템 줄에서도 보임 — 복제 화면이 아니라 요약+링크)
 *  2) AWS 수집기·노드 상태(#aws-health) — 메뉴 "AWS·노드" 알약이 여기로 온다.
 * 원본 화면은 손대지 않는다(nexus-native.vite.ts OVERRIDES 가 app/sys/page.tsx 만 이 파일로 바꾼다).
 */
import SysPage from '@nexus-dash/components/v2/SysPage';
import { useJson as _useJson } from '@nexus-dash/components/v2/ui';
import Link from '../shims/link';
import { AwsHealth } from './AwsHealth';

const useJson = _useJson as <T>(url: string | null, everyMs?: number) => { data: T | null; err: string | null; at: number | null; loading: boolean };
type WatcherRow = { id: string; label: string; status: 'fresh' | 'stale' | 'none'; ageMin?: number | null };

export function WatcherSummary() {
  const d = useJson<{ rows?: WatcherRow[] }>('/api/watchers', 30_000);
  const rows = d.data?.rows ?? [];
  const bad = rows.filter((r) => r.status !== 'fresh');
  return (
    <div className="nx-sys-watch" data-testid="sys-watchers-summary">
      <b>감시기 현황</b>
      {d.err && !d.data ? <span className="bad">불러오기 실패 · {d.err}</span> : !d.data ? <span>불러오는 중…</span> : (
        <span>{rows.length}개 중 <b>{rows.length - bad.length}개 정상</b>{bad.length ? <span className="bad"> · {bad.length}개 멈춤/없음: {bad.slice(0, 6).map((r) => r.label).join(', ')}{bad.length > 6 ? ' …' : ''}</span> : null}</span>
      )}
      <Link href="/watchers" sec="sys" carry={false} className="nx-xl" data-testid="sys-watchers-link">전체 감시기 화면 →</Link>
      <small>정본은 시그널 구역의 같은 화면(복제 아님) · 30초 갱신</small>
    </div>
  );
}

export default function SysNative() {
  return (
    <>
      <SysPage />
      <div className="v2 nx-flat nx-sys-extra">
        <div className="v2-main">
          <WatcherSummary />
          <AwsHealth />
        </div>
      </div>
    </>
  );
}
