/**
 * /sys 「한눈에」 카드 띠 — 다른 두 뷰(수집·노드 / 실행·감시·화면)의 핵심 상태만 한 줄로, 누르면 그 구획으로.
 * 수·상태 로직은 전부 기존 API/스냅샷 읽기(sysOverview.ts). 원본 SysPage 가 이미 보여 주는 실행 요약·실패 유닛·디스크는 여기서 되풀이하지 않는다.
 */
import { useFeedAt as _useFeedAt } from '@nexus-dash/components/obs/kit';
import { useJson as _useJson } from '@nexus-dash/components/v2/ui';
import Link from '../shims/link';
import { useAwsHealth } from './AwsHealth';
import { awsCards, healthCard, scannerCard, watcherCard, type Card, type HubRowLite, type ScannerLite, type UnitsLite, type WatcherLite } from './sysOverview';
import './sys-merge.css';

const useFeedAt = _useFeedAt as <T>(url: string, ms: number) => { data: T | null; err: string | null; age: number | null };
const useJson = _useJson as <T>(url: string | null, everyMs?: number) => { data: T | null; err: string | null };

function CardView({ c }: { c: Card }) {
  return (
    <Link href={c.href} carry={false} sec="sys" className={`nx-gl ${c.tone}`} title={c.title} data-testid={`glance-${c.key}`}>
      <span className="k">{c.label}<i>→</i></span>
      <span className="v">{c.value}</span>
      <span className="s">{c.sub}</span>
    </Link>
  );
}

export default function SysOverview() {
  const sc = useFeedAt<{ strategies?: ScannerLite[] }>('/api/engine/api/scanners-live', 10_000);
  const un = useFeedAt<NonNullable<UnitsLite>>('/api/obs/scanner-units', 60_000);
  const wa = useJson<{ rows?: WatcherLite[] }>('/api/watchers', 30_000);
  const hb = useFeedAt<{ rows?: HubRowLite[]; checked?: number; total?: number }>('/api/hub', 30_000);
  const aws = useAwsHealth();
  const cards: Card[] = [
    scannerCard(sc.data?.strategies ?? null, un.data ?? null, sc.err),
    ...awsCards(aws.view, aws.err),
    watcherCard(wa.data?.rows ?? null, wa.err),
    healthCard(hb.data?.rows ?? null, hb.err, hb.data?.checked ?? null, hb.data?.total ?? null),
  ];
  return (
    <section aria-label="한눈에 — 수집·노드·감시·화면" data-testid="sys-glance">
      <div className="nx-glance">{cards.map((c) => <CardView key={c.key} c={c} />)}</div>
      <div className="nx-glance-foot">위 다섯 칸은 수집·노드 뷰(/scanners)·실행·감시·화면 뷰(/exec)의 요약이다 — 실행 요약·실패 유닛·부하·디스크는 아래 원본 시스템 화면에 있다. 감시기 정본은 시그널 › <Link href="/watchers" carry={false} className="nx-xl" data-testid="sys-watchers-link">감시기 현황</Link>.</div>
    </section>
  );
}
