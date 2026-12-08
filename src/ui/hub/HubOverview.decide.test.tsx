// @vitest-environment jsdom
/**
 * 한눈에: the sentence on top and the owner's list read one set, the list sits right under the sentence
 * (boss:count-mismatch, boss:decision-far), every button calls the existing API, and a guest sees no buttons.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { HubView } from './HubView';
import { hubStatusFixture } from './__fixtures__/status';
import type { HubFeed } from './useHubStatus';
import type { CtlApi } from './controls/api';
import type { ApprovalItem, ControlsState, RunItem } from './controls/types';

const NOW = Date.now();
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();
const appr = (id: string, o: Partial<ApprovalItem> = {}): ApprovalItem => ({ id, from: 'shorts-bot', mode: 'video', kind: 'generic', title: '5화 업로드 확인', detail: '', links: [], createdAt: ago(20), locked: null, hook: false, ...o });
const run = (o: Partial<RunItem>): RunItem => ({ id: 'jobs:x', root: 'jobs', name: 'x', path: '~/jobs/x', title: '작업', mode: 'msg', engine: 'claude', account: 'b', launchedByMsg: true, pids: [], alive: false, startedAt: ago(180), endedAt: ago(120), elapsedMs: 60 * 60_000, status: 'DONE', statusKind: 'done', limitHit: false, hasReport: true, hasLog: true, locked: null, cwd: null, updatedAt: ago(120), ...o });

const OWNER = [
  appr('login', { title: '유튜브 채널 로그인 필요', createdAt: ago(1) }),
  appr('deploy', { title: '배포 승인: 영상 공장 새 버전', createdAt: ago(2) }),
  appr('held', { from: 'msg-autopilot', mode: 'msg', kind: 'pr-merge', title: '머지 승인 필요: fix/entry-cards-1115', createdAt: ago(3) }),
];
const AUTO = [appr('a1'), appr('a2', { title: '썸네일 문구 다듬기' }), appr('agentmerge', { kind: 'pr-merge', title: 'Merge hitrun-20261115' })];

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

// the 개요 as it is with the 경보판 off (OverviewBoard.test.tsx has it on)
beforeEach(() => { vi.stubEnv('VITE_HUB_OVERVIEW_BOARD', ''); });
afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

describe('한눈에: 헤드라인 숫자와 오너 결정 목록', () => {
  it('only the owner\'s cards are listed, the sentence says the same number, and the list sits right under it', async () => {
    const g = await home(ctlApi([...OWNER, ...AUTO, appr('q', { mode: 'quant', locked: 'mode quant' })]));
    const rows = within(g).getByTestId('gl-decide').querySelectorAll('[data-decide]');
    expect([...rows].map((r) => r.getAttribute('data-decide'))).toEqual(['login', 'deploy', 'held']);
    expect(screen.getByTestId('gl-say').textContent).toBe(`정하실 일 ${rows.length}건, 로그인 1건부터 보세요`);
    // the headline's row (sentence + time · refresh) is right above the decisions
    expect(screen.getByTestId('gl-say').parentElement!.nextElementSibling).toBe(screen.getByTestId('gl-decide'));
    // the rest is a count, never a second list
    // agents' cards are not MSG's own 자동 처리: they are counted apart
    expect(screen.getByTestId('gl-tally').textContent).toContain('자동 승인 대기 0건');
    expect(screen.getByTestId('gl-tally').textContent).toContain('다른 에이전트 몫 3건');
    expect(screen.getByTestId('gl-tally').textContent).toContain('해당 채팅에서 정함 1건');
    // no id, path or branch on the line itself
    expect(rows[2]!.querySelector('.gl-own-t')!.textContent).not.toContain('fix/entry-cards-1115');
    // one primary button: only the pinned quest card has 승인; the others show 보기 and approve inside it
    expect(rows[0]!.getAttribute('data-testid')).toBe('hud-quest');
    expect(within(rows[0] as HTMLElement).getByRole('button', { name: '승인' })).toBeTruthy();
    expect(g.querySelectorAll('.gl-decide .hud-btn.primary').length).toBe(1);
    expect(within(rows[2] as HTMLElement).queryByRole('button', { name: '머지 승인' })).toBeNull();
    fireEvent.click(within(rows[2] as HTMLElement).getByRole('button', { name: '보기' }));
    expect(within(rows[2] as HTMLElement).getByRole('button', { name: '머지 승인' })).toBeTruthy();
    // T1/T4 (HUD): the headline, the quest + 나머지 tiles and the loop ring's 감지 count the same rows
    const tiles = [...g.querySelectorAll('.hud-rest .tile b')].reduce((n, b) => n + Number(b.textContent), 0);
    expect(1 + tiles).toBe(rows.length);
    expect(g.querySelector('[data-testid="hud-loop"] [data-stage="감지"] b')!.textContent).toBe(String(rows.length));
    // the ring's 자동 is the 자동 처리 fold's number: MSG's own, not the agents' 3
    expect(g.querySelector('[data-testid="hud-loop-auto"]')!.textContent).toBe('0');
  });

  it('nothing for the owner: the sentence says so and the agents\' cards stay a number', async () => {
    await home(ctlApi(AUTO));
    expect(screen.getByTestId('gl-say').textContent).toBe('정하실 일도, 멈춘 작업도 없어요');
    expect(screen.getByTestId('gl-decide').querySelectorAll('[data-decide]').length).toBe(0);
    // agents' cards are not MSG's own 자동 처리: they are counted apart
    expect(screen.getByTestId('gl-tally').textContent).toContain('자동 승인 대기 0건');
    expect(screen.getByTestId('gl-tally').textContent).toContain('다른 에이전트 몫 3건');
  });

  it('승인 대기: the 개요 lists at most 3 — newest first, a near-identical request once, nothing older than 48h, nothing it cannot decide; the rest is a number', async () => {
    const t = (id: string, title: string, min: number, o: Partial<ApprovalItem> = {}) => appr(id, { title, createdAt: ago(min), ...o });
    const pending = [
      t('p1', 'PR 머지 결정 · EVAA 가드 #12', 5, { kind: 'pr-merge', mode: 'msg' }),
      t('p2', 'PR 머지 결정 · EVAA 가드 #13', 9, { kind: 'pr-merge', mode: 'msg' }), // same request, filed again
      t('d1', '요청 결정 · 영상 공장 새 버전', 20),
      t('l1', '유튜브 채널 로그인 필요', 30),
      t('l2', '썸네일 문구 다듬기', 40),
      t('stale', '3일 묵은 요청', 60 * 50),
      appr('q', { mode: 'quant', locked: 'mode quant', title: '트레이딩 요청', createdAt: ago(2) }),
      t('auto', '자동 머지 대상', 3, { autopilot: 'msg-autopilot' }),
      t('done', '이미 지난 일', 4, { settled: { by: 'later-work', reason: '그 뒤 작업이 있었어요' } }),
    ];
    await home(ctlApi(pending, { approvals: { pending, decided: [] } }));
    const box = screen.getByTestId('approval-inbox');
    expect(box.hasAttribute('data-top')).toBe(true);
    const rows = [...box.querySelectorAll('ul.ctl-top-rows > li')].map((li) => li.getAttribute('data-testid'));
    expect(rows).toEqual(['approval-p1', 'approval-d1', 'approval-l1']);
    expect(box.querySelector('.sh .n')!.textContent).toBe(`외 ${pending.length - 3}건`);
    expect(box.querySelector('.sh .cnt')!.textContent).toBe('3');
    // no 승인함 전체 list on the 개요 any more
    expect(document.getElementById('ov-fold-inbox')).toBe(box);
    expect(box.querySelectorAll('article.ctl-slip').length).toBe(0);
  });

  it('승인 대기: nothing to decide here → the section is not drawn', async () => {
    const pending = [appr('q', { mode: 'quant', locked: 'mode quant' }), appr('old', { createdAt: ago(60 * 70) })];
    await home(ctlApi(pending, { approvals: { pending, decided: [] } }));
    expect(screen.queryByTestId('approval-inbox')).toBeNull();
  });

  it('루프 건강 shows the lengths of the server\'s lists; branch names only in the fold', async () => {
    await home(ctlApi([]));
    const loop = screen.getByTestId('gl-loop');
    expect(loop.querySelector('.gl-nums')!.textContent).toBe('자동 머지2건막힌 브랜치1개머지 보류1개');
    expect(loop.querySelector('details')!.open).toBe(false);
  });
});

describe('한눈에: 버튼', () => {
  it('「머지 승인」 confirms, then calls the merge route (it is queued, never merged here) and re-reads', async () => {
    const mergeApprove = vi.fn(async () => ({ item: OWNER[2]!, queued: true as const, say: '다음 자동 점검 때 머지해요' }));
    await home(ctlApi(OWNER, {}, [], { mergeApprove }));
    const held = screen.getByTestId('gl-decide').querySelector('[data-decide="held"]') as HTMLElement;
    fireEvent.click(within(held).getByRole('button', { name: '보기' }));
    fireEvent.click(within(held).getByRole('button', { name: '머지 승인' }));
    expect(mergeApprove).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('alertdialog');
    // the dialog's title is what 승인 changes (X 팁 2026-11-16): not merged now — after the next check passes
    expect(within(dialog).getByRole('heading').textContent).toBe('이 변경을 승인하면 검사 통과 시 메인에 합쳐져요');
    fireEvent.click(within(dialog).getByRole('button', { name: '머지 승인' }));
    await waitFor(() => expect(mergeApprove).toHaveBeenCalledWith('held'));
    expect(await screen.findByText('다음 자동 점검 때 머지해요')).toBeTruthy();
  });

  it('승인 of a deploy goes through the confirm to the existing decide route', async () => {
    const decide = vi.fn(async () => {});
    await home(ctlApi(OWNER, {}, [], { decide }));
    const row = screen.getByTestId('gl-decide').querySelector('[data-decide="deploy"]') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: '보기' }));
    fireEvent.click(within(row).getByRole('button', { name: '승인' }));
    expect(decide).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(dialog).getByRole('button', { name: '승인' }));
    await waitFor(() => expect(decide).toHaveBeenCalledWith('deploy', 'approve', ''));
  });

  it('the requester is the bot glyph on the quest card, never a name repeated on each row (HUD; ALL-TABS 개요 P0-3)', async () => {
    await home(ctlApi([appr('d1', { title: '배포 승인: 하나', createdAt: ago(1) }), appr('d2', { title: '배포 승인: 둘', createdAt: ago(2) })]));
    expect(screen.getByTestId('hud-quest').querySelector('.q-meta .hud-glyph')).toBeTruthy();
    for (const r of screen.getByTestId('gl-decide').querySelectorAll('.gl-own-t, .q-title')) expect(r.textContent).not.toMatch(/영상 스튜디오|shorts-bot/);
    expect(screen.getByTestId('gl-say').textContent).toBe('정하실 일 2건, 모두 배포 요청이에요');
  });

  it('보류 takes the card off the list at once, records it on the server, and 다시 꺼내기 brings it back', async () => {
    const holdApproval = vi.fn(async () => ({ ok: true as const, held: true }));
    await home(ctlApi(OWNER, {}, [], { holdApproval }));
    const row = screen.getByTestId('gl-decide').querySelector('[data-decide="login"]') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: '보류' }));
    // the pinned card fades out first (320ms), then leaves
    await waitFor(() => expect(holdApproval).toHaveBeenCalledWith('login'));
    expect(screen.getByTestId('gl-decide').querySelector('[data-decide="login"]')).toBeNull();
    expect(screen.getByTestId('gl-say').textContent).toBe('정하실 일 2건, 배포 1건부터 보세요');
    fireEvent.click(within(screen.getByTestId('gl-tally')).getByRole('button', { name: '다시 꺼내기' }));
    expect(screen.getByTestId('gl-decide').querySelector('[data-decide="login"]')).toBeTruthy();
  });

  it('다시 보기 opens the details (the branch and the request id live only there)', async () => {
    await home(ctlApi(OWNER));
    const row = screen.getByTestId('gl-decide').querySelector('[data-decide="held"]') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: '보기' }));
    expect(row.querySelector('.gl-raw')!.textContent).toContain('fix/entry-cards-1115');
    expect(row.querySelector('.gl-detail')!.textContent).not.toContain('held');
  });

  it('실거래 is never approved on the 개요 (buttonsOf, the Telegram rule): 열어서 정하기 opens the lock line and the terminal', async () => {
    const decide = vi.fn(async () => {});
    const live = appr('live', { from: 'quant-bot', mode: 'msg', title: '실거래 전환 승인: 업다운 봇', createdAt: ago(0.5) });
    await home(ctlApi([live, ...OWNER], {}, [], { decide }));
    const row = screen.getByTestId('gl-decide').querySelector('[data-decide="live"]') as HTMLElement;
    expect(row.getAttribute('data-locked')).toBe('1');
    expect(row.querySelector('.chip')!.textContent).toContain('실거래');
    expect(within(row).queryByRole('button', { name: '승인' })).toBeNull();
    fireEvent.click(within(row).getByRole('button', { name: /^승인 대기 \d+ · 보기$/ }));
    expect(row.querySelector('.q-lock')!.textContent).toBe('실거래는 터미널에서만');
    expect(within(row).queryByRole('button', { name: '승인' })).toBeNull();
    expect(decide).not.toHaveBeenCalled();
  });

  it('바로 시키기 sends one line to the ask route and re-reads so the job shows in 진행 중', async () => {
    const ask = vi.fn(async () => ({ record: {}, say: '영상 탭에 작업으로 넘겼어요', mode: 'video' }));
    const api = ctlApi([], {}, [], { ask } as unknown as Partial<CtlApi>);
    await home(api);
    fireEvent.click(screen.getByRole('button', { name: '시키기' }));
    const box = screen.getByTestId('gl-ask');
    fireEvent.change(within(box).getByRole('textbox'), { target: { value: '쇼츠 썸네일 3개 다시 뽑아줘' } });
    const before = (api.runs as ReturnType<typeof vi.fn>).mock.calls.length;
    fireEvent.click(within(box).getByRole('button', { name: '시키기' }));
    await waitFor(() => expect(ask).toHaveBeenCalledWith('쇼츠 썸네일 3개 다시 뽑아줘'));
    expect(await screen.findByText('영상 탭에 작업으로 넘겼어요')).toBeTruthy();
    await waitFor(() => expect((api.runs as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(before));
  });

  it('a refused ask says the server\'s words and keeps the line', async () => {
    const ask = vi.fn(async () => { throw new Error('실주문은 버튼으로 할 수 없어요'); });
    await home(ctlApi([], {}, [], { ask } as unknown as Partial<CtlApi>));
    fireEvent.click(screen.getByRole('button', { name: '시키기' }));
    const box = screen.getByTestId('gl-ask');
    fireEvent.change(within(box).getByRole('textbox'), { target: { value: '실주문 넣어' } });
    fireEvent.click(within(box).getByRole('button', { name: '시키기' }));
    expect((await within(box).findByRole('alert')).textContent).toContain('실주문은 버튼으로 할 수 없어요');
    expect((within(box).getByRole('textbox') as HTMLInputElement).value).toBe('실주문 넣어');
  });

  it('멈춤 → 다시 시키기 confirms, then reruns the same job through the card route', async () => {
    const cardAct = vi.fn(async () => ({ record: {}, say: '다시 띄웠어요' }));
    const dead = run({ id: 'jobs:dead', title: '영상 자막 맞추기', mode: 'video', statusKind: 'none', status: null, endedAt: null, updatedAt: ago(90), movedAt: ago(90), hasReport: false } as Partial<RunItem>);
    await home(ctlApi([], {}, [dead], { cardAct } as unknown as Partial<CtlApi>));
    const flow = await screen.findByTestId('gl-flow');
    await waitFor(() => expect(flow.textContent).toContain('영상 자막 맞추기'));
    expect(screen.getByTestId('gl-say').textContent).toBe('정하실 일은 없고, 멈춘 작업 1건만 다시 시키면 돼요');
    fireEvent.click(within(flow).getByRole('button', { name: '다시 시키기' }));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '다시 시키기' }));
    await waitFor(() => expect(cardAct).toHaveBeenCalledWith({ action: 'retry', card: expect.objectContaining({ runId: 'jobs:dead' }) }));
  });

  it('a finished result: 펼치기 shows the rows and 다음 단계 시키기 opens the existing 다음 작업 dialog', async () => {
    const r = run({ id: 'jobs:done1', title: '쇼츠 5화 편집', mode: 'video', endedAt: ago(30), updatedAt: ago(30) });
    const nextDraft = vi.fn(() => new Promise(() => {}));
    await home(ctlApi([], {}, [r], { nextDraft, next: vi.fn() } as Partial<CtlApi>));
    const res = await screen.findByTestId('gl-results');
    await waitFor(() => expect(res.textContent).toContain('쇼츠 5화 편집'));
    fireEvent.click(within(res).getByRole('button', { name: '펼치기' }));
    fireEvent.click(within(res).getByRole('button', { name: '다음 단계 시키기' }));
    await waitFor(() => expect(nextDraft).toHaveBeenCalled());
  });
});

describe('한눈에: 게스트', () => {
  it('without controls (a tailnet guest) it reads, but there is no button and no ask box', async () => {
    const g = await home(null);
    expect(within(g).queryByTestId('gl-ask')).toBeNull();
    expect(g.querySelectorAll('[data-glance-act]:not([data-glance-act="review"])').length).toBe(0);
    expect(within(g).queryByRole('button', { name: /승인|보류|시키기|멈추기/ })).toBeNull();
  });
});

describe('개요: 지난 날짜 줄', () => {
  it('a boss / usage-audit line from an earlier day is a grey 지난 N chip on the 시간이 새는 곳 line; today\'s stays plain', async () => {
    await home(ctlApi([], { weekly: { boss: { at: ago(3 * 24 * 60), line: '보스 11-09 — 반복 실수 3건', path: 'a.md' }, audit: { at: ago(0), line: '사용량 감사 오늘 — 이상 없음', path: 'b.md' } } }));
    const w = await screen.findByTestId('ov-weekly');
    // today's line stays plain under the card; the old one is no longer there
    expect(w.querySelectorAll('span')).toHaveLength(1);
    const audit = w.querySelector('span')!;
    expect(audit.getAttribute('data-old')).toBeNull();
    expect(audit.textContent).toBe('사용량 감사 오늘 — 이상 없음');
    // older than 24 hours: a chip inside the 시간이 새는 곳 title line, closed until tapped; tapping it does not open the leak list
    const fold = screen.getByTestId('ov-leak-fold') as HTMLDetailsElement;
    const chip = within(fold.querySelector('summary')!).getByTestId('ov-weekly-old');
    expect(chip.textContent).toBe('지난 1');
    expect(chip.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByTestId('ov-weekly-old-lines')).toBeNull();
    fireEvent.click(chip);
    expect(fold.open).toBe(false);
    const lines = screen.getByTestId('ov-weekly-old-lines');
    const boss = lines.querySelector('span')!;
    expect(boss.getAttribute('data-old')).toBe('1');
    expect(boss.textContent).toBe('보스 11-09 — 반복 실수 3건');
    // the chip's number and the lines it opens are the same set
    expect(lines.querySelectorAll('span[data-old]')).toHaveLength(Number(chip.querySelector('b')!.textContent));
  });

  it('지난 일 is folded by default: three one-line rows, the rest behind 나머지 N건', async () => {
    const settled = { by: 'later-work' as const, reason: '그 뒤 다른 작업이 이어서 다뤘어요' };
    const past = [1, 2, 3, 4, 5].map((n) => appr(`p${n}`, { title: `배포 승인: 지난 카드 ${n}`, createdAt: ago(30 + n), settled } as Partial<ApprovalItem>));
    const g = await home(ctlApi([...OWNER, ...past]));
    const box = within(g).getByTestId('gl-past');
    expect(box.querySelector('.gl-past-h')!.textContent).toContain('지난 일 5건');
    expect(box.querySelectorAll(':scope > .gl-past-list > li')).toHaveLength(3);
    const rest = box.querySelector('details')!;
    expect(rest.open).toBe(false);
    expect(rest.querySelector('summary')!.textContent).toBe('나머지 2건');
    expect(rest.querySelectorAll('li')).toHaveLength(2);
  });
});

describe('한눈에: 승인 카드는 결과를 보여 준다 (X 팁 2026-11-16)', () => {
  const DEV = /[/\\_`{}<>=]|\b[a-z0-9]+(?:-[a-z0-9]+)+\b|\b[0-9a-f]{7,}\b|\b(?:DONE|BLOCKED|pending|approved|undefined|null)\b|\w+\(\)/;
  const REAL = [
    appr('unity', { mode: 'msg', title: 'Unity Hub 로그인 부탁드려요', createdAt: ago(1) }),
    appr('dep', { kind: 'deploy', title: 'Deploy video-factory to seoul', humanTitle: '배포 승인: 영상 공장 새 버전', deploy: { target: 'seoul /home/ubuntu/jobs/video-factory-20261115', version: 'deploy.tar sha256 4b10242085c7' }, createdAt: ago(2) }),
    appr('rs', { title: 'Restart hermes-gateway to apply TELEGRAM_IGNORED_THREADS', humanTitle: 'Hermes 재시작으로 새 알림 토픽 무시하게 하기', createdAt: ago(3) }),
    appr('held', { from: 'msg-autopilot', mode: 'msg', kind: 'pr-merge', title: '머지 승인 필요: grok/msg-game-tab-1112', createdAt: ago(4) }),
  ];

  it('the pinned card\'s title is what 승인 changes, with this card\'s scope and undo', async () => {
    await home(ctlApi(REAL));
    const q = screen.getByTestId('hud-quest');
    expect(within(q).getByTestId('q-then').textContent).toBe('Unity Hub 로그인을 승인하면 터미널의 기다리던 작업이 이어져요');
    // owner 2026-12-08: the card is the title, the wait and one action — no scope/undo chips
    expect(within(q).queryByTestId('q-scope')).toBeNull();
    expect(within(q).queryByTestId('q-undo')).toBeNull();
    expect(within(q).getByTestId('q-wait').textContent).toMatch(/대기$/);
  });

  it('the other rows read the result, this card\'s scope and undo too, and no path, branch, id or status code shows outside the folded detail', async () => {
    await home(ctlApi(REAL));
    const rows = [...screen.getByTestId('gl-decide').querySelectorAll('.gl-own-t')].map((r) => r.textContent);
    expect(rows).toEqual([
      expect.stringMatching(/^영상 공장 새 버전을 승인하면 실제 서버에 올라가요 · 이 요청 1건만 · 되돌리기 가능 · /),
      expect.stringMatching(/^Hermes를 승인하면 한 번 다시 켜져요 · 이 요청 1건만 · 되돌리기 가능 · /),
      expect.stringMatching(/^이 변경을 승인하면 검사 통과 시 메인에 합쳐져요 · 이 요청 1건만 · 되돌리기 가능 · /),
    ]);
    const shown = [...screen.getByTestId('gl-decide').querySelectorAll('.q-title, .q-chips, .gl-own-t')].map((e) => e.textContent).join('\n');
    expect(shown).not.toMatch(DEV);
    expect(shown).not.toMatch(/승인할까요|될까요/);
  });

  it('the confirm\'s title is the result, never 「승인할까요?」', async () => {
    await home(ctlApi(REAL));
    const row = screen.getByTestId('gl-decide').querySelector('[data-decide="dep"]') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: '보기' }));
    fireEvent.click(within(row).getByRole('button', { name: '승인' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByRole('heading').textContent).toBe('영상 공장 새 버전을 승인하면 실제 서버에 올라가요');
    expect(within(dialog).getByTestId('confirm-scope').textContent).toBe('이 요청 1건만 · 되돌리기 가능');
  });

  it('진행 줄 칩: 승인 기다림 only where a 정하실 일 card names the job, 방금 바뀜 in place of the time, nothing guessed', async () => {
    const work = (name: string, title: string, min: number) => run({ id: `jobs:${name}`, name, title, statusKind: 'none', status: null, working: true, endedAt: null, hasReport: false, movedAt: ago(min), updatedAt: ago(min) } as Partial<RunItem>);
    const pending = [
      // the owner's deploy card filed from inside its job (msg-approve: from = the job folder)
      appr('dep', { kind: 'deploy', from: 'msg-xtip-20261116', mode: 'msg', title: 'Deploy ai-msg main b3bb1bda', humanTitle: '배포 승인: 나머지 줄 범위 화면', createdAt: ago(5) }),
      // an agent's card from another job: not a 정하실 일, so that job is not waiting on the owner
      appr('agent', { from: 'scrap-improve-r45', title: '썸네일 문구 다듬기', createdAt: ago(6) }),
    ];
    await home(ctlApi(pending, {}, [work('msg-xtip-20261116', '나머지 줄 범위 화면', 20), work('scrap-improve-r45', '스크랩 무대 조명', 20), work('x-tips-1117', '오늘 팁 영상', 1)]));
    const flow = await screen.findByTestId('gl-flow');
    await waitFor(() => expect(flow.querySelectorAll('.gl-flow').length).toBe(3));
    const row = (t: string) => [...flow.querySelectorAll('.gl-flow')].find((r) => r.textContent!.includes(t)) as HTMLElement;
    const chip = (t: string) => row(t).querySelector('[data-flow-chip]')?.textContent ?? null;
    // X 팁 2026-11-19: the pause says whose answer and how long, and opens that card
    expect(chip('나머지 줄 범위 화면')).toBe('내 답 기다리는 중 · 5분째');
    expect(row('나머지 줄 범위 화면').querySelector('.chip')!.className).toContain('r-mid');
    fireEvent.click(row('나머지 줄 범위 화면').querySelector('button[data-flow-chip]')!);
    expect(document.activeElement!.closest('[data-decide]')?.getAttribute('data-decide')).toBe('dep');
    // the live rail (default screen) carries the same pause on the bot's cell, in place of its line
    const cell = screen.getByTestId('hud-live-bots').querySelector('[data-bot="msg"]') as HTMLElement;
    expect(within(cell).getByTestId('hud-wait').textContent).toBe('내 답 기다리는 중 · 5분째');
    expect(chip('스크랩 무대 조명')).toBeNull();
    expect(chip('오늘 팁 영상')).toBe('방금 바뀜');
    // the chip says when: no second 「… 마지막 변화」 beside it
    expect(row('오늘 팁 영상').querySelector('.gl-at')!.textContent).toBe('방금 바뀜');
    expect(row('오늘 팁 영상').querySelector('[data-flow-chip]')!.getAttribute('title')).toMatch(/마지막 변화$/);
    expect(row('스크랩 무대 조명').querySelector('.gl-at')!.textContent).toBe('20분 전 마지막 변화');
    const words = [...flow.querySelectorAll('.gl-flow .gl-at')].map((e) => e.textContent).join('\n');
    expect(words).not.toMatch(DEV);
  });

  it('the card styles have no font under 12px', async () => {
    // @ts-expect-error plain .mjs script, no types
    const { lint } = await import('../../../scripts/lint-font-size.mjs');
    const { join } = await import('node:path');
    const hits = (lint([join(process.cwd(), 'src/ui/hub')]) as { file: string }[]).filter((h) => /(?:hud|glance)\.css$|Glance\.tsx$/.test(h.file));
    expect(hits).toEqual([]);
  });
});
