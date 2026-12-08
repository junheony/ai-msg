/**
 * NEXUS 허브만: 서버 잡·유닛 고장과 깨진 알람은 '주의'로 띄우지 않는다(2026-11-10 오너 원칙 — 실패한 서버 잡/점검은 배너·히어로·빨간 칩 금지,
 * 시스템 탭 접힌 줄에서만). 서버(src/server/hub/nexus.ts)는 그대로 두고 화면에서 고친다 — 허브 재시작 없이 번들 교체로 반영.
 * - 그 주의 항목(유닛 실패 N · 할 일 고장·알람 N)은 지우지 않고 level 을 'info' 로 낮춘다 → 홈 '주의 원문' 접힘 안에 그대로 있다.
 * - 남은 warn/bad 가 없으면 NEXUS 상태 warn → ok (상단 '정상/주의/장애' 수 · 허브 머리 상태 알약 · 왼쪽 점).
 * 다른 허브는 손대지 않는다. 순수 함수(테스트: nexusCalm.test.ts).
 */
import type { HubAlert, HubMode, HubStatus, NexusAction } from '../../shared/hub-types';

/** 고칠 것(서버 잡/점검 실패) 카드인가: 대시보드가 fold=fix 로 접은 것 + 접지 않았어도 유닛 고장 카드(verdict '고장', 예: binance-fut-listing). */
export const isFixAction = (a: NexusAction): boolean => a.fold === 'fix' || a.verdict === '고장' || /^고장 · /.test(a.title);

/** 서버가 만드는 고장 주의 문구: `NEXUS 유닛 실패 7 (전체 19)` · `할 일 고장·알람 8건`. */
export const isFailAlert = (a: HubAlert): boolean => /^NEXUS 유닛 실패 \d|^할 일 고장·알람 \d/.test(a.text);

export function calmNexusMode(m: HubMode): HubMode {
  if (m.id !== 'nexus') return m;
  // '할 일 고장·알람' 은 tone=bad 카드 수 — 그 카드가 전부 고칠 것(유닛·깨진 알람)일 때만 낮춘다. 다른 bad 카드(기회 등)가 섞이면 그대로.
  const badOpen = (m.nexus?.actions ?? []).some((a) => a.tone === 'bad' && !isFixAction(a));
  const quiet = (a: HubAlert) => a.level !== 'info' && isFailAlert(a) && !(badOpen && /^할 일 /.test(a.text));
  if (!m.alerts.some(quiet)) return m;
  const alerts = m.alerts.map((a) => (quiet(a) ? { ...a, level: 'info' as const } : a));
  const state = m.state === 'warn' && !alerts.some((a) => a.level !== 'info') ? 'ok' : m.state;
  return { ...m, alerts, state };
}

export function calmNexus(s: HubStatus): HubStatus {
  if (!s.modes.some((m) => m.id === 'nexus')) return s;
  return { ...s, modes: s.modes.map(calmNexusMode) };
}

/**
 * r13: 유닛 실패 수 — 머리 알약 '주의' 판정과 히어로 숫자 강조가 같은 값을 본다.
 * 홈 자료의 failed_nexus 가 있으면 그것, 없으면 서버 주의 문구 `NEXUS 유닛 실패 N` 에서 읽는다. 값이 없으면 null(그리지 않음).
 */
export function nexusFailCount(m: HubMode): number | null {
  const n = m.nexus?.head?.failed_nexus;
  if (typeof n === 'number') return n;
  for (const a of m.alerts) {
    const hit = /^NEXUS 유닛 실패 (\d+)/.exec(a.text);
    if (hit) return Number(hit[1]);
  }
  return null;
}

/** 머리 상태 알약: 평온 처리(calmNexus)로 'ok' 가 된 NEXUS 라도 유닛 실패가 1건 이상이면 '주의'(warn). 그 밖에는 그대로. */
export function nexusPill(m: HubMode): { state: HubMode['state']; label: string | undefined } {
  const fails = m.id === 'nexus' ? nexusFailCount(m) : null;
  if (fails !== null && fails >= 1 && m.state === 'ok') return { state: 'warn', label: '주의' };
  return { state: m.state, label: m.stateLabel };
}
