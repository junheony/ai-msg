/**
 * 홈 > 지금 의 "지금 볼 것" 한 줄 — 숫자 벽(서버 헤드라인) 대신 판정 하나와 다음 행동 하나. 순수 함수(테스트: homeVerdict.test.ts).
 * 순서: KILL·엔진 응답 없음 → 대시보드 홈 계산 멈춤(30분+) → NEXUS 유닛 고장 → 지금 실행 가능한 갭 → 조용함.
 * 빨강(bad)은 진짜 장애(KILL·엔진 응답 없음)에만. 데이터 지연은 주황 — 이 판정 한 곳이 지연 배너이고 나머지 칸은 작은 '지연' 배지만(2026-11-10 오너 "왜 죄다 빨간색").
 * 같은 사실을 두 번 안 쓰려고, 판정이 이미 말한 주의 항목(유닛 실패·고장·알람)은 `covered` 로 돌려준다 — 화면은 그것을 접는다.
 */
import type { HubAlert, HubKpi, HubMode, NexusAction, NexusHome } from '../../shared/hub-types';
import { ageOf, kstDay, ms } from '../hub/nexusFmt';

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

/** 할 일 나누기: 열린 카드 / 정하실 일(결정 필요) / 고칠 것(고장 유닛 · 깨진 알람). */
export function splitActions(actions: NexusAction[]) {
  const fix = actions.filter((a) => a.fold === 'fix');
  const units = fix.filter((a) => a.source !== 'alert_broken');
  const alarms = fix.filter((a) => a.source === 'alert_broken');
  const rest = actions.filter((a) => a.fold !== 'fix');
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

/** 판정이 이미 말한 주의 항목인가(유닛 실패·고장·알람 건수) — 화면은 '주의 원문'으로 접는다. */
export const coveredAlert = (a: HubAlert): boolean => /유닛 실패|고장·알람|고장 · /.test(a.text);

export function verdictOf(mode: HubMode, now: number): Verdict | null {
  const home = mode.nexus;
  if (!home) return null;
  const { units, alarms, open } = splitActions(home.actions); // 정하실 일은 판정 바로 아래 목록이 따로 보인다 — also 에 안 넣음
  const broken = brokenText(home);
  const age = homeAgeMs(home, now);
  const stale = age !== null && age > HOME_STALE_MS;
  const pass = home.funnel.pass ?? 0;
  const also: string[] = [];
  if (broken) also.push(broken);
  if (open.length) also.push(`할 일 ${open.length}`);
  const pick = (v: Omit<Verdict, 'also'>, drop?: string): Verdict => ({ ...v, also: also.filter((x) => x !== drop).slice(0, 2) });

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
  if (broken) {
    const first = units[0]?.title.replace(/^고장 · /, '');
    return pick({ level: 'warn', text: broken, why: `${first ? `${first}${units.length > 1 ? ` 외 ${units.length - 1}` : ''}` : '유닛 이름은 시스템 화면'}${alarms.length ? ` · 깨진 알람 ${alarms.length}` : ''}`, next: { label: '고장 유닛 보기', href: '/sys' } }, broken);
  }
  if (pass > 0) return pick({ level: 'ok', text: `지금 실행 가능한 갭 ${pass}건`, why: '국내갭 깔때기 통과 (수수료·깊이 뒤)', next: { label: '갭 보기', href: '/arb' } });
  return pick({ level: 'ok', text: '조용함 — 고칠 것·실행할 갭 없음', why: `국내갭 깔때기 통과 0 · ${mode.nexus?.panel?.engineMode ?? '엔진'}`, next: { label: '코인 작업대', href: '/coins' } });
}

/** 빈 값은 '미측정' — `—`·빈칸·`null` 을 0 이나 줄표로 보이지 않는다. */
export const MISSING = '미측정';
export const isMissing = (v: string | null | undefined): boolean => v === null || v === undefined || /^\s*(—|-|–|null|undefined|NaN)?\s*$/.test(v);

/**
 * 서버 KPI(src/server/hub/nexus.ts)를 홈 모양으로 다듬는다 — 서버는 안 건드린다(허브 재시작 없이 반영).
 * 빈 값 → 미측정, 신호/체결 → 모의 표시, 일간 손익 + 열린 포지션 → '실전 계좌' 한 칸, 할 일 → 열린 것 / 고칠 것 나눔.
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
      const s = splitActions(home.actions);
      const total = s.open.length + s.decide.length + s.fix.length;
      out.push({
        ...k, value: String(total), unit: '건', href: '/notify', ...(now !== undefined && homeStale(home, now) ? { tag: '지연' as const } : {}),
        hint: `열린 ${s.open.length} · 정하실 일 ${s.decide.length} · 고칠 것 ${s.fix.length} (유닛 ${s.units.length} · 알람 ${s.alarms.length})`,
        bar: { total, parts: [{ n: s.fix.length, cls: 'bad', label: '고칠 것' }, { n: s.decide.length, cls: 'warn', label: '정하실 일' }, { n: s.open.length, cls: 'info', label: '열린' }] },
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
