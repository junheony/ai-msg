import { describe, expect, it } from 'vitest';
import type { HubMode, HubStatus, NexusAction, NexusHome } from '../../shared/hub-types';
import { calmNexus, calmNexusMode, nexusFailCount, nexusPill } from './nexusCalm';

const act = (over: Partial<NexusAction>): NexusAction => ({ id: 'a', kind: 'ops', source: 'ops', verdict: '', tone: 'bad', title: '고장 · x.service', action: '', href: null, nums: [], detail: '', fold: 'fix', ...over });
const nx = (alerts: HubMode['alerts'], actions: NexusAction[] = [act({})], state: HubMode['state'] = 'warn'): HubMode =>
  ({ id: 'nexus', name: 'NEXUS', state, lastActivity: null, metrics: {}, alerts, links: [], sources: [], nexus: { actions } as unknown as NexusHome });
const UNIT = { level: 'warn' as const, text: 'NEXUS 유닛 실패 7 (전체 19)', hint: '대시보드 운영 메모 확인' };
const TODO = { level: 'warn' as const, text: '할 일 고장·알람 8건', hint: '고장 · roadmap-index-distort.service' };

describe('calmNexus — NEXUS 고장은 주의 색을 띄우지 않는다(2026-11-10)', () => {
  it('유닛 실패 · 할 일 고장·알람만 있으면 info 로 낮추고(지우지 않음) 상태 warn → ok', () => {
    const m = calmNexusMode(nx([UNIT, TODO]));
    expect(m.state).toBe('ok');
    expect(m.alerts.map((a) => a.level)).toEqual(['info', 'info']);
    expect(m.alerts.map((a) => a.text)).toEqual([UNIT.text, TODO.text]);
  });
  it('다른 주의(국내갭 낡음)가 남으면 warn 그대로', () => {
    const m = calmNexusMode(nx([UNIT, { level: 'warn', text: '국내갭 자료 낡음 · 12분 전' }]));
    expect(m.state).toBe('warn');
    expect(m.alerts[0]!.level).toBe('info');
    expect(m.alerts[1]!.level).toBe('warn');
  });
  it('down(엔진 응답 없음)·KILL 은 건드리지 않는다', () => {
    expect(calmNexusMode(nx([UNIT, { level: 'bad', text: 'KILL 스위치 활성' }], undefined, 'warn')).state).toBe('warn');
    expect(calmNexusMode(nx([UNIT], undefined, 'down')).state).toBe('down');
  });
  it('고칠 것 아닌 bad 카드가 섞이면 \'할 일 고장·알람\' 은 낮추지 않는다', () => {
    const m = calmNexusMode(nx([UNIT, TODO], [act({}), act({ id: 'b', fold: null, verdict: '숏 검토', title: 'ELSA 팀·MM → CEX' })]));
    expect(m.alerts[1]!.level).toBe('warn');
    expect(m.state).toBe('warn');
  });
  it('대시보드가 접지 않은(fold=null) 유닛 고장 카드도 고칠 것으로 본다', () => {
    const m = calmNexusMode(nx([UNIT, TODO], [act({}), act({ id: 'b', fold: null, verdict: '고장', title: '고장 · binance-fut-listing.service 실패' })]));
    expect(m.state).toBe('ok');
  });
  it('다른 허브는 그대로(같은 문구라도)', () => {
    const ops: HubMode = { ...nx([UNIT]), id: 'ops', name: 'OPS' };
    const s = { modes: [ops, nx([UNIT])], host: 'h', generated_at: '' } as HubStatus;
    const out = calmNexus(s);
    expect(out.modes[0]).toBe(ops);
    expect(out.modes[1]!.state).toBe('ok');
  });
});

describe('r13 — 실패가 1건 이상이면 머리 배지는 주의(warn)', () => {
  const FAIL9 = { level: 'warn' as const, text: 'NEXUS 유닛 실패 9' };
  it('평온 처리로 ok 가 된 NEXUS 도 유닛 실패 9 면 「주의」 warn', () => {
    const m = calmNexusMode(nx([FAIL9, TODO]));
    expect(m.state).toBe('ok');
    expect(nexusFailCount(m)).toBe(9);
    expect(nexusPill(m)).toEqual({ state: 'warn', label: '주의' });
  });
  it('실패 0 이거나 값이 없으면 정상 그대로(없는 값을 만들지 않는다)', () => {
    expect(nexusPill(calmNexusMode(nx([], undefined, 'ok')))).toEqual({ state: 'ok', label: undefined });
    expect(nexusFailCount(nx([]))).toBeNull();
    expect(nexusPill(calmNexusMode(nx([{ level: 'warn', text: 'NEXUS 유닛 실패 0' }]))).state).toBe('ok');
  });
  it('다른 허브는 건드리지 않는다', () => {
    const other = { ...nx([FAIL9]), id: 'ops' } as HubMode;
    expect(nexusPill({ ...other, state: 'ok' }).state).toBe('ok');
  });
});
