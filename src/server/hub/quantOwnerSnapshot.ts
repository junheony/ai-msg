import type { HubCardItem, HubSection } from '../../shared/hub-types';
import { fmtClock, fmtDate, fmtInt, fmtKst, fmtNum, isObj, num, objs, scrub, sec, toIso } from './shared';

const NA = '확인 불가';
const ENGINE_NAMES = { han: '한', cheon: '천억', okx: 'OKX' } as const;
const line = (v: unknown, size = 120): string => scrub(v, size).split(/\r?\n/)[0]?.trim() ?? '';
const tone = (v: unknown): 'ok' | 'warn' | 'bad' | 'info' => v === 'ok' || v === 'bad' || v === 'info' ? v : 'warn';
const current = (at: string | null, now: number): boolean => at !== null && now - Date.parse(at) <= 30 * 60_000 && Date.parse(at) <= now + 60_000;
const observed = (at: string | null, now: number): string => at ? `관측 ${fmtKst(at)}${current(at, now) ? '' : ' · 이전 자료'}` : '관측 시각 확인 불가';
const join = (...parts: (string | undefined)[]): string => parts.filter(Boolean).join(' · ');
function period(from: unknown, to: unknown): string {
  const start = toIso(from), end = toIso(to);
  if (!start || !end) return '';
  const stamp = (at: string) => `${fmtDate(at).slice(5).split('-').map(Number).join('/')} ${fmtClock(at)}`;
  return `${stamp(start)}–${fmtDate(start) === fmtDate(end) ? fmtClock(end) : stamp(end)}`;
}
export function ownerSnapshotV2(snapshot: unknown): boolean {
  if (!isObj(snapshot)) return false;
  const tab = objs(snapshot.tabs).find(t => t.tab === 'now');
  return (num(tab?.schema_version) ?? num(snapshot.schema_version) ?? 1) >= 2;
}
export function gapValue(value: unknown): string {
  const seconds = num(value);
  if (seconds === null || seconds < 0) return '측정 불가';
  if (seconds === 0) return '공백 없음';
  const hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds % 3600 / 60);
  return hours ? `${hours}시간${minutes ? ` ${minutes}분` : ''}` : minutes ? `${minutes}분` : `${fmtNum(seconds, 0)}초`;
}
const money = (v: unknown, usd: boolean): string => {
  const n = num(v);
  return n === null ? NA : `${n < 0 ? '−' : n > 0 ? '+' : ''}${usd ? '$' : ''}${usd ? fmtNum(Math.abs(n), 2) : fmtInt(Math.abs(n))}${usd ? '' : '원'}`;
};
function value(v: unknown, format: unknown, unit: unknown): string {
  if (typeof v === 'string') return line(v) || NA;
  if (typeof v === 'boolean') return v ? '예' : '아니오';
  const n = num(v);
  if (n === null) return NA;
  if (format === 'krw') return money(n, false);
  if (format === 'pct') return `${fmtNum(n, 2)}%`;
  if (format === 'int') return `${fmtInt(n)}${line(unit, 10)}`;
  return `${fmtNum(n, 2)}${line(unit, 10) ? ` ${line(unit, 10)}` : ''}`;
}

/** The owner's now array is the presentation contract. Only known fields cross into the hub. */
export function ownerSnapshotSections(
  snapshot: unknown,
  now: number,
  feed: HubSection[],
  friends: (s: Record<string, unknown>) => HubSection,
): { sections: HubSection[]; past: HubSection[] } | null {
  if (!isObj(snapshot)) return null;
  const tabs = objs(snapshot.tabs);
  const nowTab = tabs.find(t => t.tab === 'now');
  const source = objs(nowTab?.sections).slice(0, 60);
  const v2 = ownerSnapshotV2(snapshot);
  const sourceAt = toIso(nowTab?.source_observed_at !== undefined ? nowTab.source_observed_at : snapshot.source_observed_at);
  const hasSourceAt = nowTab?.source_observed_at !== undefined || snapshot.source_observed_at !== undefined;
  // Old/partial snapshots have no engine-card contract; retain the status.json view.
  if (!source.some(s => s.id === 'engines' && s.kind === 'engine_cards')) return null;
  const feedAccounts = feed.find(s => s.kind === 'cards' && /^우리 계정/.test(s.title));
  const accounts = feedAccounts?.kind === 'cards' ? feedAccounts.items : [];
  const past: HubSection[] = [];
  let remaining = 180;
  const convert = (s: Record<string, unknown>, depth = 0, inHistory = false): HubSection | null => {
    if (depth > 5 || --remaining < 0) return null;
    if (depth > 0 && !inHistory && ((s.kind === 'group' && s.open === false) || ['c3_table', 'dwf_overview_tiles', 'history', 'history_research'].includes(String(s.id)))) {
      const archived = convert(s, depth, true);
      if (archived) past.push({ ...archived, open: false });
      return null;
    }
    const title = line(s.title, 100) || NA;
    const at = v2 && s.source_observed_at !== undefined ? toIso(s.source_observed_at) : v2 && hasSourceAt ? sourceAt : toIso(s.asof);
    const fresh = current(at, now);
    const common = { open: true, note: (v2 ? line(s.summary_ko) : '') || line(s.note) };
    if (s.kind === 'group') {
      const children = objs(s.sections).slice(0, 60).flatMap(child => {
        const result = convert(child, depth + 1, inHistory || s.open === false);
        return result ? [result] : [];
      });
      return { kind: 'group', title, ...common, open: s.open !== false, sections: children };
    }
    if (s.kind === 'engine_cards') {
      const items = objs(s.items);
      return sec.cards('우리 계정 3개', Object.entries(ENGINE_NAMES).map(([key, name]): HubCardItem => {
        const item = items.find(i => i.key === key);
        const fallback = accounts.find(a => a.title === name);
        if (!item) return (!v2 ? fallback : undefined) ?? { title: name, badge: NA, sub: '거래 방식 확인 불가 · PAPER ONLY · 읽기 전용', rows: [{ label: '오늘 손익', value: NA }] };
        const usd = item.currency === 'USD' || key === 'okx';
        const state = item.intentional_stop === true ? '의도적 정지' : ['돌아가는 중', '멈춤', '확인 불가'].includes(String(item.state)) ? String(item.state) : NA;
        const validState = state !== '돌아가는 중' || (v2 ? item.source_ok === true && item.state_ok !== false : item.state_ok === true);
        // An upstream collection failure must not override the status feed's explicit failure.
        const failed = item.error === '있음' || (v2 ? item.source_ok === false : fallback?.sub?.includes('수집 실패') ?? false);
        const stateAt = v2 ? toIso(item.state_observed_at) : at;
        const heartbeatAt = toIso(item.last_heartbeat_at);
        const engineFresh = v2 ? fresh && current(stateAt, now) && (state !== '돌아가는 중' || current(heartbeatAt, now)) : fresh && !fallback?.badge?.startsWith('이전 상태');
        const badge = failed || !validState ? NA : engineFresh ? state : `이전 상태 · ${state}`;
        const day = v2 ? (/^\d{4}-\d{2}-\d{2}$/.test(String(item.today_date_kst)) ? String(item.today_date_kst) : null) : at ? fmtDate(at) : null;
        const sameDay = day === fmtDate(new Date(now).toISOString());
        const trial = v2 && isObj(item.trial) ? item.trial : null;
        const trialPeriod = trial ? period(trial.from, trial.to) : '';
        const rows: HubCardItem['rows'] = [
          { label: v2 && !sameDay ? `마지막 기록 ${day ?? '날짜 확인 불가'}` : '오늘 손익', value: v2 || sameDay ? money(item.today, usd) : NA },
          { label: key === 'han' ? '누적 손익 · 시험 제외' : '누적 손익', value: money(item.total, usd) },
          // Preserve the separate trial accounting from the current status reader.
          ...(v2 ? trial && num(trial.today_pnl) !== null && trialPeriod ? [{ label: `시험 구간 ${trialPeriod}`, value: money(trial.today_pnl, trial.currency === 'USD') }] : [] : fallback?.rows.filter(r => r.label === '오늘 시험 손익') ?? []),
          { label: '보유 재고', value: line(item.inventory) || NA },
          ...(trial && num(trial.historical_pnl) !== null ? [{ label: '지난 시험 손익', value: money(trial.historical_pnl, trial.currency === 'USD') }] : []),
        ];
        return { title: name, badge, badgeTone: !engineFresh || failed || !validState || item.intentional_stop === true ? 'warn' : state === '돌아가는 중' ? 'ok' : state === '멈춤' ? 'bad' : 'warn',
          sub: v2 ? `${item.mode === 'live' ? '실계좌' : item.mode === 'paper' ? 'PAPER ONLY' : '거래 방식 확인 불가 · PAPER ONLY'} · 읽기 전용` : fallback?.sub ?? '거래 방식 확인 불가 · PAPER ONLY · 읽기 전용',
          rows: rows.map(r => ({ ...r, ...(/^[−-]/.test(r.value) ? { status: 'bad' as const } : /^\+/.test(r.value) ? { status: 'ok' as const } : {}) })),
          note: join(v2 ? line(item.missing_reason_ko) : '', line(item.focus), line(item.focus_line)) || undefined,
          ...(v2 ? { detail: join(`상태 ${observed(stateAt, now)}`, `심장박동 ${observed(heartbeatAt, now)}`, `손익 ${observed(toIso(item.today_observed_at), now)}`, item.pnl_basis === 'maker_only' ? '손익 기준: 메이커만 · 시험 제외' : item.pnl_basis === 'as_reported' ? '손익 기준: 원천 보고값' : '손익 기준 확인 불가') } : {}) };
      }), { cols: 3, open: true, note: join(v2 ? common.note : '', observed(at, now)) });
    }
    if (s.kind === 'friends') {
      const section = friends(s);
      return v2 ? { ...section, note: join(common.note, section.note) } : section;
    }
    if (s.id === 'aws' || s.id === 'archive_nodes') {
      const aws = s.id === 'aws';
      // QUANT 봇 요청 12/9: 10개 제한이 12줄 중 마지막 2줄(비트겟 현물·선물)을 잘라서 전부 보여요.
      const rows = objs(s.rows);
      return sec.cards(aws ? 'AWS 수집 상태' : title, rows.length ? rows.map((r): HubCardItem => ({
        title: line(aws ? r.exchange : r.chain, 40) || NA,
        badge: fresh ? line(r.state, 40) || NA : '이전 자료', badgeTone: fresh ? tone(r.status) : 'warn',
        rows: aws ? [{ label: '마지막 수신', value: line(r.last, 40) || NA }, { label: '오늘 빠진 시간', value: v2 ? gapValue(r.today_gap_seconds) : line(r.gap, 40) || NA }]
          : [{ label: '블록 지연', value: v2 ? num(r.lag_blocks) === null ? '—' : `${fmtInt(num(r.lag_blocks)!)}블록` : line(r.lag, 40) || NA }, { label: '디스크', value: v2 ? num(r.disk_used_pct) === null ? '—' : `${fmtNum(num(r.disk_used_pct)!, 1)}%` : line(r.disk, 40) || NA }],
      })) : [{ title: NA, badge: NA, rows: [] }], { cols: 3, open: true, note: join(v2 ? common.note : '', observed(at, now)) });
    }
    if (s.kind === 'tiles') return sec.kvgrid(title, objs(s.items).slice(0, 60).map(item => v2 && s.id === 'today_results' ? ({
      label: line(item.label, 80) || NA,
      value: item.missing === true || item.value === null ? '읽기 실패' : value(item.value, item.fmt, item.unit),
      ...(period(item.period_from, item.period_to) ? { sub: `구간 ${period(item.period_from, item.period_to)}` } : {}),
      ...((line(item.note_ko) || line(item.note)) ? { desc: line(item.note_ko) || line(item.note) } : {}),
      ...(item.missing === true || item.value === null ? { status: 'warn' as const } : item.status ? { status: tone(item.status) } : {}),
    }) : ({
      label: line(item.label, 80) || NA, value: value(item.value, item.fmt, item.unit),
      ...(line(item.note) ? { sub: line(item.note) } : {}),
      ...(item.status ? { status: tone(item.status) } : {}),
    })), common);
    if (v2 && s.id === 'pending_decisions') return sec.table(title, ['ID', '결정', '상태', '갱신 시각'], objs(s.rows).slice(0, 60).map(r => [
      line(r.id, 80) || NA, line(r.label_ko) || line(r.item) || NA,
      line(r.status_ko, 40) || (r.status === 'pending' ? '대기' : r.status === 'resolved' ? '해결' : line(r.status, 40) || NA),
      toIso(r.updated_at) ? fmtKst(toIso(r.updated_at)) : NA,
    ]), { ...common, wrap: [0, 1, 2, 3] });
    if (s.kind === 'table') {
      const columns = (Array.isArray(s.columns) ? s.columns : []).slice(0, 16).flatMap(c => {
        const key = typeof c === 'string' ? c : isObj(c) ? line(c.key, 40) : '';
        return key && !key.startsWith('_') && !['src', 'source', 'path'].includes(key) ? [{ key, label: isObj(c) ? line(c.label, 60) || key : key, fmt: isObj(c) ? c.fmt : '' }] : [];
      });
      return sec.table(title, columns.map(c => c.label), objs(s.rows).slice(0, 60).map(r => columns.map(c => value(r[c.key], c.fmt, ''))), { ...common, wrap: columns.map((_, i) => i) });
    }
    if (s.kind === 'text') return { kind: 'text', title, ...common, body: scrub(s.body, 1200) || NA };
    return { kind: 'text', title, open: false, body: NA };
  };
  const sections: HubSection[] = [];
  function append(s: Record<string, unknown>, forceHistory = false) {
    const old = forceHistory || (s.kind === 'group' && s.open === false) || ['c3_table', 'dwf_overview_tiles', 'history', 'history_research'].includes(String(s.id));
    const converted = convert(s, 0, old);
    if (converted) (old ? past : sections).push(old ? { ...converted, open: false } : converted);
  }
  source.forEach(s => append(s));
  // The recent tab's compact overview follows live facts; its old long tables stay archived.
  objs(tabs.find(t => t.tab === 'recent')?.sections).slice(0, 60).forEach(s => append(s, s.id !== 'dwf_overview_short'));
  return { sections, past };
}
