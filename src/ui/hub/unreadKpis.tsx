import type { HubKpi } from '../../shared/hub-types';
import { plain } from './plain';
import './tabhero.css';

/** 값이 비었거나 대시뿐이면 못 읽은 지표 (Kpi 가 「못 읽음」으로 그리는 것과 같은 판정). */
export const isUnreadKpi = (k: HubKpi): boolean => {
  const v = (plain(k.value) || k.value || '').trim();
  return v === '' || /^[—–-]$/.test(v) || v === '못 읽음';
};

export function splitKpis(kpis: readonly HubKpi[]): { read: HubKpi[]; unread: HubKpi[] } {
  return { read: kpis.filter((k) => !isUnreadKpi(k)), unread: kpis.filter(isUnreadKpi) };
}

/** 못 읽은 지표는 상자로 두지 않고 44px 한 줄 「못 읽은 지표 N개 ›」 로 접는다. 펼치면 이름과 못 읽은 이유(hint)만. */
export function UnreadFold({ unread }: { unread: readonly HubKpi[] }) {
  if (!unread.length) return null;
  return <details className="unread-fold" data-testid="unread-kpis">
    <summary>못 읽은 지표 {unread.length}개</summary>
    <ul>{unread.map((k) => <li key={k.label}><b>{plain(k.label)}</b>{k.hint && <span>{plain(k.hint)}</span>}</li>)}</ul>
  </details>;
}
