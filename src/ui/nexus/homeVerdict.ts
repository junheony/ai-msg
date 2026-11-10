/**
 * 홈 > 지금 의 "지금 볼 것" 한 줄 — 숫자 벽(서버 헤드라인) 대신 판정 하나와 다음 행동 하나. 순수 함수(테스트: homeVerdict.test.ts).
 * 순서: KILL·엔진 응답 없음 → 대시보드 홈 계산 멈춤(30분+) → 지금 실행 가능한 갭 → 정하실 일 → 특이사항 없음(조용한 한 줄, quiet).
 * 유닛 고장·깨진 알람(서버 잡/점검 실패)은 판정 후보가 아니다 — 시스템 탭 접힌 줄에서만 보인다(2026-11-10 오너 원칙, 두 번째 지적).
 * 빨강(bad)은 진짜 장애(KILL·엔진 응답 없음)에만. 데이터 지연은 주황 — 이 판정 한 곳이 지연 배너이고 나머지 칸은 작은 '지연' 배지만(2026-11-10 오너 "왜 죄다 빨간색").
 * 고장 주의 항목(유닛 실패·고장·알람 건수)은 화면이 '주의 원문'으로 접는다(coveredAlert).
 */
import type { HubAlert, HubKpi, HubMode, NexusAction, NexusHome } from '../../shared/hub-types';
import { ageOf, kstDay, ms } from '../hub/nexusFmt';
import { isFixAction } from '../hub/nexusCalm';

export type VerdictLevel = 'bad' | 'warn' | 'ok';
export interface Verdict {
  level: VerdictLevel;
  /** 한 줄 판정. */
  text: string;
  /** 왜 그렇게 봤는지 한 줄(출처·나이). */
  why: string;
  next: { label: string; href: string };
  /** 판정 다음으로 볼 것(짧게, 최대 2). */
  also: string[];
  /** 특이사항 없음 — 큰 카드 대신 작은 한 줄로 그린다. */
  quiet?: boolean;
}

/** 대시보드 홈 스냅샷이 이보다 늙으면 '멈춤'으로 본다 — 대시보드는 20초마다 다시 계산한다(home_shape makeSwr 20s). */
export const HOME_STALE_MS = 30 * 60_000;

export const homeAgeMs = (home: NexusHome | undefined, now: number): number | null => {
  const t = ms(home?.ts ?? null);
  return t === null ? null : Math.max(0, now - t);
};
export const homeStale = (home: NexusHome | undefined, now: number): boolean => {
  const a = homeAgeMs(home, now);
  return a !== null && a > HOME_STALE_MS;
};

/** 할 일 나누기: 열린 카드 / 정하실 일(결정 필요) / 고칠 것(고장 유닛 · 깨진 알람 — 홈 숫자에는 안 넣고 시스템 탭 접힌 줄로). */
export function splitActions(actions: NexusAction[]) {
  const fix = actions.filter(isFixAction);
  const units = fix.filter((a) => a.source !== 'alert_broken');
  const alarms = fix.filter((a) => a.source === 'alert_broken');
  const rest = actions.filter((a) => !isFixAction(a));
  const decide = rest.filter((a) => /결정/.test(a.verdict));
  const open = rest.filter((a) => !decide.includes(a));
  return { fix, units, alarms, decide, open };
}

/** 고장 수 한 가지 말: "NEXUS 유닛 3 (서버 전체 13)". */
export const brokenText = (home: NexusHome): string | null => {
  const n = home.head.failed_nexus;
  if (n === null || n === 0) return null;
  return `NEXUS 유닛 ${n}개 고장${home.head.failed_all !== null && home.head.failed_all !== n ? ` (서버 전체 ${home.head.failed_all})` : ''}`;
};

/** 고장 주의 항목인가(유닛 실패·고장·알람 건수) — 홈에 펼치지 않고 '주의 원문'으로 접는다. */
export const coveredAlert = (a: HubAlert): boolean => /유닛 실패|고장·알람|고장 · /.test(a.text);

export function verdictOf(mode: HubMode, now: number): Verdict | null {
  const home = mode.nexus;
  if (!home) return null;
  const { decide, open } = splitActions(home.actions); // 정하실 일 목록은 판정 바로 아래에 따로 보인다 — 판정은 건수만
  const age = homeAgeMs(home, now);
  const stale = age !== null && age > HOME_STALE_MS;
  const pass = home.funnel.pass ?? 0;
  const also: string[] = [];
  if (open.length) also.push(`할 일 ${open.length}`);
  const pick = (v: Omit<Verdict, 'also'>): Verdict => ({ ...v, also: also.slice(0, 2) });

  if (home.head.kill === true) return pick({ level: 'bad', text: 'KILL 스위치가 켜져 있다 — 엔진 자동 실행 멈춤', why: '엔진 상태 · 리스크·킬스위치', next: { label: '시스템에서 확인', href: '/sys' } });
  if (!home.panel) return pick({ level: 'bad', text: '엔진이 응답하지 않는다', why: '엔진 /api/status 응답 없음', next: { label: '시스템에서 확인', href: '/sys' } });
  if (stale) {
    return pick({
      level: 'warn',
      text: `대시보드 홈 계산이 ${kstDay(home.ts, now)} 에 멈췄다 (${ageOf(home.ts, now)})`,
      why: '시장 한 줄 · 할 일 · 지갑 흐름 · 12시간 띠는 그때 값이다. 엔진·코인 관측·검증 파일은 따로 읽어 최신.',
      next: { label: '시스템에서 대시보드 상태 보기', href: '/sys' },
    });
  }
  if (pass > 0) return pick({ level: 'ok', text: `지금 실행 가능한 갭 ${pass}건`, why: '국내갭 깔때기 통과 (수수료·깊이 뒤)', next: { label: '갭 보기', href: '/arb' } });
  if (decide.length) return pick({ level: 'ok', text: `정하실 일 ${decide.length}건`, why: '승인·결정이 필요한 카드 — 바로 아래 목록', next: { label: '할 일 보기', href: '/notify' } });
  return pick({ level: 'ok', quiet: true, text: '특이사항 없음', why: `국내갭 통과 0 · ${mode.nexus?.panel?.engineMode ?? '엔진'}`, next: { label: '코인 작업대', href: '/coins' } });
}

/** 빈 값은 '미측정' — `—`·빈칸·`null` 을 0 이나 줄표로 보이지 않는다. */
export const MISSING = '미측정';
export const isMissing = (v: string | null | undefined): boolean => v === null || v === undefined || /^\s*(—|-|–|null|undefined|NaN)?\s*$/.test(v);

/**
 * 서버 KPI(src/server/hub/nexus.ts)를 홈 모양으로 다듬는다 — 서버는 안 건드린다(허브 재시작 없이 반영).
 * 빈 값 → 미측정, 신호/체결 → 모의 표시, 일간 손익 + 열린 포지션 → '실전 계좌' 한 칸, 할 일 → 열린 것 / 정하실 일(고칠 것은 빼서 시스템 탭으로).
 */
export interface HomeKpi extends HubKpi { tag?: '모의' | '실전' | '미측정' | '지연'; href?: string; bar?: { parts: { n: number; cls: string; label: string }[]; total: number } }
/** now 를 주면 홈 스냅샷이 멈춘 동안 그 스냅샷에서 센 칸(할 일)에 '지연' 배지를 단다. */
export function homeKpis(kpis: HubKpi[], home: NexusHome | undefined, engineMode: string | null, now?: number): HomeKpi[] {
  const paper = !engineMode || /모의|DRY|paper/i.test(engineMode);
  const out: HomeKpi[] = [];
  let pnl: HubKpi | undefined, pos: HubKpi | undefined;
  for (const k of kpis) {
    if (k.label === '일간 손익') { pnl = k; continue; }
    if (k.label === '열린 포지션') { pos = k; continue; }
    if (isMissing(k.value)) { out.push({ ...k, value: MISSING, unit: undefined, status: 'info', tag: '미측정' }); continue; }
    if (k.label === '할 일' && home) {
      // 고칠 것(유닛 고장·깨진 알람)은 이 숫자에 안 넣는다 — 시스템 탭 접힌 줄에서 본다(2026-11-10 오너 원칙).
      const s = splitActions(home.actions);
      const total = s.open.length + s.decide.length;
      out.push({
        ...k, value: String(total), unit: '건', status: s.open.some((a) => a.tone === 'bad') ? 'warn' : 'info', href: '/notify', ...(now !== undefined && homeStale(home, now) ? { tag: '지연' as const } : {}),
        hint: `열린 ${s.open.length} · 정하실 일 ${s.decide.length}`,
        bar: { total, parts: [{ n: s.decide.length, cls: 'warn', label: '정하실 일' }, { n: s.open.length, cls: 'info', label: '열린' }] },
      });
      continue;
    }
    if (k.label === '전략 실행') {
      const m = /^(\d+)\s*\/\s*(\d+)$/.exec(k.value);
      if (m) {
        const run = Number(m[1]), all = Number(m[2]);
        out.push({ ...k, hint: `중지 ${all - run}`, href: '/sys', bar: { total: all, parts: [{ n: run, cls: 'ok', label: '실행' }, { n: all - run, cls: 'idle', label: '중지' }] } });
        continue;
      }
    }
    if (/신호/.test(k.label) && /체결/.test(k.label)) { out.push({ ...k, label: paper ? '신호 / 모의 체결' : k.label, tag: paper ? '모의' : '실전', href: '/paper-pnl' }); continue; }
    out.push(k);
  }
  if (pnl || pos) {
    const posN = pos ? Number(pos.value) : NaN;
    const flat = paper && (!pos || posN === 0);
    out.push({
      label: '실전 계좌',
      value: flat ? '거래 없음' : `${pnl?.value ?? MISSING}`,
      status: flat ? 'info' : pnl?.status,
      tag: paper ? '모의' : '실전',
      href: '/paper-pnl',
      hint: `${paper ? `${engineMode ?? '모의 실행'} · ` : ''}일간 손익 ${pnl && !isMissing(pnl.value) ? pnl.value : MISSING} · 열린 포지션 ${pos && !isMissing(pos.value) ? pos.value : MISSING}`,
    });
  }
  return out;
}
