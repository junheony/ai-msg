// @vitest-environment jsdom
/** 서버 상태 (헬스 워치 latest.json → ctl/state glance.health): the HUD line, its numbers and the 개요 fold. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { HubView } from './HubView';
import { hubStatusFixture } from './__fixtures__/status';
import type { HubFeed } from './useHubStatus';
import type { CtlApi } from './controls/api';
import type { ApprovalItem, ControlsState, RunItem } from './controls/types';
import { healthViewOf } from '../../shared/health-view';

const NOW = Date.now();
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();
const appr = (id: string, o: Partial<ApprovalItem> = {}): ApprovalItem => ({ id, from: 'shorts-bot', mode: 'video', kind: 'generic', title: '5화 업로드 확인', detail: '', links: [], createdAt: ago(20), locked: null, hook: false, ...o });
const run = (o: Partial<RunItem>): RunItem => ({ id: 'jobs:x', root: 'jobs', name: 'x', path: '~/jobs/x', title: '작업', mode: 'msg', engine: 'claude', account: 'b', launchedByMsg: true, pids: [], alive: false, startedAt: ago(180), endedAt: ago(120), elapsedMs: 60 * 60_000, status: 'DONE', statusKind: 'done', limitHit: false, hasReport: true, hasLog: true, locked: null, cwd: null, updatedAt: ago(120), ...o });

function ctlApi(pending: ApprovalItem[], extra: object = {}, runs: RunItem[] = [], over: Partial<CtlApi> = {}): CtlApi {
  const st = {
    csrf: 'c'.repeat(64), home: '/home/u', lockedLabel: 'QUANT 채팅에서만 승인', lockedModes: ['quant'], bots: [], suggested: 'claude', modes: {},
    engines: [{ id: 'claude', label: 'Claude', available: true, limitedUntil: null, reason: null, quota: 'anthropic', detail: '' }],
    approvals: { pending, decided: [] },
    glance: { loop: { merged: ['feat/a', 'feat/b'], blocked: [{ branch: 'feat/c', why: 'tests failed' }], held: [{ branch: 'fix/entry-cards-1115', why: '오너 승인 필요' }], released: [] } },
    ...extra,
  } as unknown as ControlsState;
  const no = vi.fn(async () => { throw new Error('read only'); });
  return { state: vi.fn(async () => st), runs: vi.fn(async () => runs), read: vi.fn(async () => ({ text: '' })), decide: no, launch: no, task: no, stop: no, rerun: no, crosspost: no, factory: no, ...over } as unknown as CtlApi;
}

async function home(api: CtlApi | null) {
  localStorage.clear();
  const feed: HubFeed = { status: { ...hubStatusFixture(NOW), modes: hubStatusFixture(NOW).modes.map((m) => ({ ...m, alerts: [] })) }, error: null, fetchedAt: NOW, loading: false, refresh: () => {} };
  render(<HubView mode="home" onChangeMode={() => {}} feed={feed} pushOn={false} controls={api} />);
  const g = await screen.findByTestId('ov-glance');
  if (api) await waitFor(() => expect(within(g).getByTestId('gl-decide').textContent).not.toContain('읽지 못했어요'));
  return g;
}

afterEach(cleanup);


const check = (id: string, level: 'ok' | 'warn' | 'bad', label: string, say: string, raw: string) => ({ id, label, level, say, raw });
const LONG = '작업 기록 데이터가 25초 안에 오지 않았어요 — 서버가 바쁘거나 막혔을 수 있어요, 같은 일이 3분 넘게 이어지면 다시 봐 주세요';
function latest(level: 'ok' | 'warn' | 'bad', at = NOW) {
  const checks = [
    check('healthz', 'ok', '서버 응답', '빨라요 (40ms)', 'GET /healthz 200 40ms'),
    check('fd', level === 'bad' ? 'bad' : 'ok', '열린 파일', level === 'bad' ? '11600개 — 너무 많아요' : '300개', 'pid 4242 fd 11600 (warn 2000, bad 5000)'),
    check('runs', level === 'ok' ? 'ok' : 'warn', '작업 기록 데이터', level === 'ok' ? '80건' : LONG, 'GET /api/hub/ctl/runs timeout 25000ms ERR_TIMEOUT'),
  ];
  const say = level === 'ok' ? '모두 정상이에요' : checks.filter((c) => c.level !== 'ok').map((c) => `${c.label} ${c.say}`).join(' · ');
  return healthViewOf({ v: 1, at: new Date(at).toISOString(), level, word: '', say, checks, action: { act: 'none', why: '위험 아님', at: new Date(at).toISOString() }, approvals: null, incident: { restartAskedAt: null, requestId: null, cardId: null } }, NOW);
}
const OWNER = [
  appr('login', { title: '유튜브 채널 로그인 필요', createdAt: ago(1) }),
  appr('old', { title: '배포 승인: 영상 공장 새 버전', createdAt: ago(26 * 60) }),
];
const decided = [{ ...appr('d1'), decision: { by: 'msg-auto', status: 'approved', at: ago(30), note: '자동 승인: 머지 (테스트·빌드 통과 후)' } }];

describe('서버 상태 (헬스 워치)', () => {
  it('정상: one line under the decisions; 남은 승인 is the 정하실 일 list', async () => {
    const g = await home(ctlApi([...OWNER, appr('a1')], { approvals: { pending: [...OWNER, appr('a1')], decided }, glance: { loop: null, health: latest('ok') } }));
    const line = within(g).getByTestId('gl-health');
    expect(line.textContent).toContain('서버 정상');
    expect(line.textContent).not.toContain('모두 정상이에요');
    const rows = within(g).getByTestId('gl-decide').querySelectorAll('[data-decide]');
    expect(within(g).getByTestId('gl-health-tally').textContent).toBe(`자동 처리(24시간) 1건 · 남은 승인 ${rows.length}건 · 오래 기다린 것 1건`);
    // the decisions stay right under the headline; the server line comes after them
    expect(screen.getByTestId('gl-say').parentElement!.nextElementSibling).toBe(screen.getByTestId('gl-decide'));
    expect(within(g).getByTestId('gl-decide').compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('주의/위험: plain words on the line, every check in the 개요 fold, the raw facts only under 자세히', async () => {
    await home(ctlApi(OWNER, { glance: { loop: null, health: latest('bad') } }));
    const line = screen.getByTestId('gl-health');
    expect(line.textContent).toContain('서버 위험');
    expect(line.textContent).toContain('열린 파일 11600개');
    expect(line.textContent).not.toMatch(/GET \/|ERR_|pid /);
    const fold = screen.getByTestId('ov-health');
    expect(fold.querySelectorAll('.ov-health-list li')).toHaveLength(3);
    // worst first
    expect(fold.querySelector('.ov-health-list li')!.className).toBe('bad');
    expect(fold.querySelector('.ov-health-list')!.textContent).not.toMatch(/GET \/|ERR_/);
    expect(screen.getByTestId('ov-health-raw').textContent).toContain('ERR_TIMEOUT');
    expect(screen.getByTestId('hub-server').querySelector('summary')!.textContent).toContain('위험 · 점검 3개 · 위험 1 · 주의 1');
    // the line's sentence is not listed again as the fold's own headline sentence
    expect(screen.getAllByText((_, el) => el?.classList.contains('gl-health-say') ?? false)).toHaveLength(1);
  });

  it('배포 대기: the folded 서버 상태 line says how many and when (배포 큐 check)', async () => {
    const h = latest('ok');
    const withDeploy = { ...h!, checks: [...h!.checks, check('deploy', 'ok', '배포 큐', '배포 대기 2건 · 15:12 적용', 'pending 2')] };
    await home(ctlApi(OWNER, { glance: { loop: null, health: withDeploy } }));
    expect(document.body.textContent).toContain('서버 상태');
    expect(document.body.textContent).toMatch(/점검 \d+개 · 배포 대기 2건 · 15:12 적용/);
  });

  it('a watch that stopped writing is 주의, never an old 정상', async () => {
    await home(ctlApi(OWNER, { glance: { loop: null, health: latest('ok', NOW - 10 * 60_000) } }));
    expect(screen.getByTestId('gl-health').textContent).toContain('서버 주의');
    expect(screen.getByTestId('gl-health').textContent).toContain('점검이 10분 멈췄어요');
  });

  it('no watch file: no line', async () => {
    await home(ctlApi(OWNER));
    expect(screen.queryByTestId('gl-health')).toBeNull();
  });
});
