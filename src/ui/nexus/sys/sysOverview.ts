/** 「한눈에」 카드 띠의 순수 계산 — 기존 API 응답만 읽는다(수·상태 로직 새로 만들지 않음). 테스트 sysOverview.test.ts */
import type { AwsHealthView } from '../../../shared/aws-health-types';
import { collectorView, nodeRows, NODE_KO, type Tone } from './awsHealth';

export type Card = { key: string; label: string; value: string; sub: string; tone: Tone; href: string; title: string };

export type ScannerLite = { enabled?: boolean; running?: boolean; health?: string };
export type UnitsLite = { counts?: { drift?: number } } | null;
/** 엔진 스캐너(/api/scanners-live) — 원본 /scanners 초점 "가동 N/M · n개 멈춤"과 같은 셈 */
export function scannerCard(strategies: ScannerLite[] | null, units: UnitsLite, err: string | null): Card {
  const href = '/scanners'; const label = '엔진 스캐너'; const title = '수집·노드 뷰 — 스캐너별 표·뒷단 유닛·OTC 커버리지';
  if (!strategies) return { key: 'scan', label, value: err ? '못 닿음' : '…', sub: err ? `엔진 /api/scanners-live · ${err}` : '불러오는 중', tone: err ? 'bad' : 'dim', href, title };
  const running = strategies.filter((s) => s.running).length;
  const stale = strategies.filter((s) => s.enabled && s.health === 'stale').length;
  const off = strategies.filter((s) => !s.enabled).length;
  const drift = units?.counts?.drift ?? null;
  const parts = [`멈춤 ${strategies.length - running}`, stale ? `늦음 ${stale}` : '', off ? `꺼짐 ${off}` : '', drift !== null ? `뒷단 어긋남 ${drift}` : ''].filter(Boolean);
  return { key: 'scan', label, value: `가동 ${running}/${strategies.length}`, sub: parts.join(' · '), tone: stale || (drift ?? 0) > 0 ? 'warn' : 'ok', href, title };
}

export type WatcherLite = { label: string; status: 'fresh' | 'stale' | 'none' };
/** 감시기 현황(/api/watchers) — 원본 "N개 중 n개 정상" */
export function watcherCard(rows: WatcherLite[] | null, err: string | null): Card {
  const href = '/exec#watchers'; const label = '감시기'; const title = '실행·감시·화면 뷰 안 감시기 현황(정본은 시그널 › 감시기 현황)';
  if (!rows) return { key: 'watch', label, value: err ? '못 닿음' : '…', sub: err ? `/api/watchers · ${err}` : '불러오는 중', tone: err ? 'bad' : 'dim', href, title };
  const bad = rows.filter((r) => r.status !== 'fresh');
  return { key: 'watch', label, value: `${rows.length}개 중 ${rows.length - bad.length} 정상`, sub: bad.length ? `멈춤/없음 ${bad.length}: ${bad.slice(0, 4).map((r) => r.label).join(', ')}${bad.length > 4 ? ' …' : ''}` : '멈춘 감시기 없음', tone: bad.length ? 'bad' : 'ok', href, title };
}

export type HubRowLite = { state: string };
/** 화면 건강(/api/hub) — 원본 KPI 값 있음·비어 있음·못 닿음·느림·오래됨 */
export function healthCard(rows: HubRowLite[] | null, err: string | null, checked?: number | null, total?: number | null): Card {
  const href = '/exec#health'; const label = '화면 건강'; const title = '실행·감시·화면 뷰 안 화면 건강(허브 화면 표·보관 화면·이웃)';
  if (!rows) return { key: 'health', label, value: err ? '못 닿음' : '…', sub: err ? `/api/hub · ${err}` : '불러오는 중', tone: err ? 'bad' : 'dim', href, title };
  const n = (s: string) => rows.filter((r) => r.state === s).length;
  const empty = n('empty'), dead = n('unreachable'), slow = n('slow'), stale = n('stale');
  const look = empty + dead + slow + stale;
  const cov = checked != null && total != null ? ` · 점검 ${checked}/${total}` : '';
  return { key: 'health', label, value: `살펴볼 것 ${look}`, sub: `값 있음 ${n('live')} · 비어 ${empty} · 못 닿음 ${dead} · 느림 ${slow} · 오래됨 ${stale}${cov}`, tone: dead ? 'bad' : look ? 'warn' : 'ok', href, title };
}

/** AWS 노드·채널(허브 /api/hub/aws-health 스냅샷) — AwsHealth 구획과 같은 셈(nodeRows·collectorView) */
export function awsCards(v: AwsHealthView | null, err: string | null): Card[] {
  const nodesHref = '/scanners#aws-nodes', chHref = '/scanners#aws-collector';
  if (!v || !v.snapshot) {
    const t: Tone = err || v?.error ? 'bad' : 'dim'; const sub = err || v?.error || '불러오는 중';
    return [{ key: 'nodes', label: 'AWS 노드', value: t === 'bad' ? '못 닿음' : '…', sub, tone: t, href: nodesHref, title: '수집·노드 뷰 — ETH·Base·BSC 노드' },
      { key: 'ch', label: '수집 채널', value: t === 'bad' ? '못 닿음' : '…', sub, tone: t, href: chHref, title: '수집·노드 뷰 — 오더북 수집기 채널' }];
  }
  const m = v.snapshot.metrics;
  const nodes = nodeRows(m);
  const worst = (ts: Tone[]): Tone => (ts.includes('bad') ? 'bad' : ts.includes('warn') ? 'warn' : ts.includes('ok') ? 'ok' : 'dim');
  const oldNote = v.freshness === 'fresh' ? '' : ` · 관측 ${v.freshness === 'none' ? '없음' : '오래됨(수동 수집)'}`;
  const c = collectorView(m);
  const k = c.channelCounts;
  return [
    { key: 'nodes', label: 'AWS 노드', value: nodes.map((r) => `${r.label} ${NODE_KO[r.status]}`).join(' · ') || '노드 없음', sub: `${nodes.length}개 노드${oldNote}`, tone: v.freshness === 'fresh' ? worst(nodes.map((r) => r.tone)) : 'warn', href: nodesHref, title: '수집·노드 뷰 — ETH·Base·BSC 노드 카드' },
    { key: 'ch', label: '수집 채널', value: `실시간 ${k.live} · 지연 ${k.lagging} · 멈춤 ${k.stopped}`, sub: `채널 ${c.channels.length}개 · 거래소 ${c.exchanges.length}곳${oldNote}`, tone: v.freshness === 'fresh' ? (k.stopped ? 'bad' : k.lagging ? 'warn' : 'ok') : 'warn', href: chHref, title: '수집·노드 뷰 — 오더북 수집기(거래소·채널·저장소)' },
  ];
}
