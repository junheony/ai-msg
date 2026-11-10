// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { GameStudio, HubMode, StudioAgent, StudioGame, StudioStage } from '../../../shared/hub-types';
import { CtlProvider, type CtlContext } from '../controls/context';
import { HubPage } from '../HubPage';
import { GameStudioHome, kst } from './GameStudioHome';

vi.mock('../sr/SrPanel', () => ({ SrPanel: () => null }));

const T = Date.parse('2026-11-01T03:00:00Z');
const iso = (minAgo: number) => new Date(T - minAgo * 60_000).toISOString();
const LABELS = ['콘셉트', '에셋', '빌드', '테스트·검증', '미리보기', '오너 승인', '출시'];
const IDS = ['concept', 'assets', 'build', 'test', 'preview', 'approval', 'release'] as const;
const stages = (states: StudioStage['state'][]): StudioStage[] => IDS.map((id, i) => ({ id, label: LABELS[i]!, state: states[i]!, found: 1, total: 1, at: iso(60) }));

const game = (over: Partial<StudioGame>): StudioGame => ({
  id: 'brawl', title: 'Bored Brawl', titleKo: '보어드 브롤', genre: '아레나', engine: 'Three.js', status: 'candidate', reference: null, referenceTitle: null, version: '3.0',
  cover: { src: '/api/hub/file/sjobs/q/a.png', kind: 'image', group: 'screenshots', name: 'a.png', at: iso(30), game: 'brawl', gameTitle: 'Bored Brawl', job: 'q' },
  stages: stages(['done', 'done', 'done', 'done', 'done', 'active', 'todo']), nextAction: { text: 'v1 공개 여부 결정', owner: true },
  approvals: [{ what: 'v1 공개', state: 'pending', at: null }], play: { label: '플레이', href: '/api/hub/file/scodex/brawl/dist/index.html' }, previews: [],
  repos: [{ label: 'web', branch: 'main', remote: null, readonly: true }], tests: [{ label: 'unit', at: iso(90), found: true }], jobs: ['q'], artifacts: [], lastAt: iso(5), facts: null, ...over,
});

const STUDIO: GameStudio = {
  games: [game({}), game({ id: 'neon-2', title: 'Neon 2', status: 'building', reference: 'brawl', referenceTitle: 'Bored Brawl', cover: null, play: null, approvals: [], nextAction: { text: '에셋 라이선스 정리', owner: false }, stages: stages(['done', 'blocked', 'todo', 'todo', 'todo', 'todo', 'todo']) })],
  agents: [
    { job: 'q', title: '브롤 QA', account: 'b', model: 'opus', state: 'working', alive: true, line: '스크린샷 캡처 중', lineAt: iso(2), reportAt: null, reason: null, successor: null, game: 'brawl', gameTitle: 'Bored Brawl' },
    { job: 'art', title: null, account: 'codex', model: null, state: 'blocked', alive: false, line: 'x', lineAt: iso(40), reportAt: iso(39), reason: '라이선스 확인 필요', successor: null, game: 'neon-2', gameTitle: 'Neon 2' },
  ],
  others: { count: 3, working: 1, names: ['a', 'b', 'c'] },
  loot: [
    { src: '/api/hub/file/sjobs/q/a.png', kind: 'image', group: 'screenshots', name: 'a.png', at: iso(30), game: 'brawl', gameTitle: 'Bored Brawl', job: 'q' },
    { src: '/api/hub/file/sjobs/art/c.png', kind: 'image', group: 'concept', name: 'c.png', at: iso(50), game: 'neon-2', gameTitle: 'Neon 2', job: 'art' },
  ],
  feed: [{ at: iso(2), game: 'brawl', job: 'q', kind: 'agent', text: 'Claude b · q 작업 중', level: 'info' }],
  summary: { working: 1, owner: 1, released: 0, blocked: 1, games: 2 },
  pipeline: { doc: '/api/hub/game-pipeline', template: true, manifests: 2 },
  generatedAt: iso(0),
};

afterEach(cleanup);

describe('GameStudioHome · 다음 단계 버튼', () => {
  const next = (kind: 'run' | 'approval', release = false) => ({ kind, step: kind === 'run' ? '휴대폰 점검 준비: 설치 파일, 5분 점검표, 자동 성능 측정' : '출시 준비 끝 — 오너에게 출시(배포) 승인을 요청해요', why: '이유', done: '점검표 1장이 보고서에 있음', title: kind === 'run' ? 'Neon 2 · 휴대폰 점검 준비' : 'Bored Brawl 출시(배포) 승인 요청', brief: '- 다음 단계: x', release });
  const studio: GameStudio = { ...STUDIO, games: [
    game({ nextAction: { text: 'x', owner: false }, next: next('approval', true) }),
    game({ id: 'neon-2', title: 'Neon 2', status: 'building', play: null, approvals: [], nextAction: { text: '에뮬 회귀 통과 · 오너 실기기 QA', owner: false }, next: next('run') }),
  ] };
  const ctl = () => {
    const tabRun = vi.fn(async () => ({ say: '정하실 일로 올렸어요', queued: 'q1' }));
    const value = { feed: { api: { tab: async () => ({ mode: 'game', now: '', recs: [], auto: [], timeline: [], score: null, acts: [], decisions: {}, held: [], by: 'rule', locked: false }), tabRun }, runs: [], refresh: () => {} }, compose: () => {} } as unknown as CtlContext;
    return { value, tabRun };
  };

  it('shows a concrete step per game instead of the "확인해 주세요" filler, with 실행 / 출시 승인 요청', () => {
    const { value } = ctl();
    render(<CtlProvider value={value}><GameStudioHome studio={studio} now={T} /></CtlProvider>);
    expect(screen.getByRole('heading', { name: '승인 요청할 게임 1개 · 바로 실행할 다음 단계 1개' })).toBeTruthy();
    expect(document.body.textContent).not.toContain('다음 작업 내용을 확인해 주세요');
    const [cand, build] = screen.getAllByTestId('gs-cart');
    expect(within(cand!).getByRole('button', { name: '출시 승인 요청' })).toBeTruthy();
    expect(within(build!).getByText(/휴대폰 점검 준비/)).toBeTruthy();
    expect(within(build!).getByText(/끝나면: 점검표 1장/)).toBeTruthy();
    expect(within(build!).getByRole('button', { name: '실행' }).getAttribute('data-tab-run')).toBe('game:neon-2');
  });

  it('출시 승인 요청 sends the release ask through tab/run under game:<slug>', async () => {
    const { value, tabRun } = ctl();
    render(<CtlProvider value={value}><GameStudioHome studio={studio} now={T} /></CtlProvider>);
    fireEvent.click(screen.getByRole('button', { name: '출시 승인 요청' }));
    fireEvent.click(await screen.findByRole('button', { name: '시작' }));
    await waitFor(() => expect(tabRun).toHaveBeenCalledWith(expect.objectContaining({ mode: 'game', key: 'game:brawl', title: 'Bored Brawl 출시(배포) 승인 요청' })));
  });
});

describe('GameStudioHome', () => {
  it('puts the owner queue before work, and expands only the first candidate', () => {
    render(<GameStudioHome studio={{ ...STUDIO, games: [...STUDIO.games, game({ id: 'second', title: 'Second' })] }} now={T} />);
    expect(screen.getByRole('heading', { name: '진행 전 확인할 게임 2개' })).toBeTruthy();
    const queue = screen.getByRole('list', { name: '오너 확인 목록' });
    expect(within(queue).getAllByRole('listitem')).toHaveLength(2);
    const carts = screen.getAllByTestId('gs-cart');
    expect(carts.map((c) => (c.querySelector('.gs-more') as HTMLDetailsElement).open)).toEqual([true, false, false]);
    expect(screen.getByTestId('gs-lobby').textContent).toContain('작업 중 1');
    expect(within(carts[0]!).getByRole('list', { name: '진행 단계 5/7' })).toBeTruthy();
    expect(carts[0]!.textContent).toContain('오너 승인 기다리는 중');
    expect(screen.getByRole('link', { name: /참고 게임 선택 안내/ }).getAttribute('href')).toBe('/api/hub/game-pipeline');
  });

  it('keeps released games folded away until their filter is chosen', () => {
    render(<GameStudioHome studio={{ ...STUDIO, games: [...STUDIO.games, game({ id: 'released', title: 'Released', status: 'live', nextAction: null })] }} now={T} />);
    expect(screen.queryByRole('heading', { name: 'Released' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '출시됨 (1)' }));
    const cart = screen.getByTestId('gs-cart');
    expect(cart.textContent).toContain('Released');
    expect((cart.querySelector('.gs-more') as HTMLDetailsElement).open).toBe(false);
    expect(screen.getByRole('button', { name: '출시됨 (1)' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: '기획·보류 (0)' }));
    expect(screen.getByText('선택한 상태의 게임이 없어요')).toBeTruthy();
  });

  it('does not claim completion for an empty stage array', () => {
    render(<GameStudioHome studio={{ ...STUDIO, games: [game({ stages: [] })] }} now={T} />);
    expect(screen.getByText('진행 단계 미등록')).toBeTruthy();
    expect(screen.queryByText('모든 단계 완료')).toBeNull();
    expect(screen.queryByText('0/0')).toBeNull();
  });

  it('distinguishes an empty catalog from failed collection and does not reassure with zeroes', () => {
    const empty = { ...STUDIO, games: [], agents: [], loot: [], feed: [], summary: { games: 0, working: 0, owner: 0, blocked: 0, released: 0 } };
    const { rerender } = render(<GameStudioHome studio={empty} now={T} />);
    expect(screen.getByText('등록된 게임 없음')).toBeTruthy();
    rerender(<GameStudioHome studio={{ ...empty, error: 'EACCES /secret/internal/file' }} now={T} />);
    expect(screen.getByText('게임 목록 확인 불가')).toBeTruthy();
    expect(screen.queryByText('등록된 게임 없음')).toBeNull();
    expect(screen.getByTestId('gs-lobby').textContent).toBe('작업 수 · 승인 요청 · 출시 수 확인 불가');
    const original = screen.getByText('EACCES /secret/internal/file').closest('details')!;
    expect(original.open).toBe(false);
    expect(screen.getByText('결과물 확인 불가')).toBeTruthy();
    expect(screen.getByText('활동 기록 확인 불가')).toBeTruthy();
  });

  it('shows absolute and relative activity times without relying on a tooltip', () => {
    render(<GameStudioHome studio={STUDIO} now={T} />);
    const cart = screen.getAllByTestId('gs-cart')[0]!;
    expect(within(cart).getByText('11-01 11:55 KST · 5분 전')).toBeTruthy();
    expect(screen.getByText('11-01 12:00 KST · 방금')).toBeTruthy();
    expect(kst('2026-11-01T03:05:00Z')).toBe('11-01 12:05');
    expect(kst(null)).toBe('기록 없음');
    expect(kst('invalid')).toBe('기록 없음');
  });

  it('labels missing activity time honestly', () => {
    render(<GameStudioHome studio={{ ...STUDIO, games: [game({ lastAt: null })] }} now={T} />);
    expect(within(screen.getByTestId('gs-cart')).getByText('시각 미보고')).toBeTruthy();
    expect(screen.queryByText(/기록 없음 KST/)).toBeNull();
  });

  it('preserves unknown instructions only behind an original disclosure', () => {
    render(<GameStudioHome studio={{ ...STUDIO, games: [game({ nextAction: { text: 'pnpm build /tmp/private/job-123', owner: true } })] }} now={T} />);
    const cart = screen.getByTestId('gs-cart');
    expect(within(cart).getByTestId('gs-next').textContent).toContain('다음 진행 여부를 결정');
    const text = within(cart).getByText(/pnpm build/);
    expect(text.closest('details')!.className).toBe('gs-original');
    expect(text.closest('details')!.open).toBe(false);
  });

  it('uses a named fallback and original link after an image fails', () => {
    render(<GameStudioHome studio={STUDIO} now={T} />);
    const cart = screen.getAllByTestId('gs-cart')[0]!;
    fireEvent.error(cart.querySelector('img')!);
    const fallback = within(cart).getByRole('status');
    expect(fallback.textContent).toContain('Bored Brawl');
    expect(fallback.textContent).toContain('미리보기를 불러오지 못했어요');
    expect(within(fallback).getByRole('link', { name: /원본 열기/ }).getAttribute('href')).toBe(STUDIO.games[0]!.cover!.src);
  });

  it('caps results and activity and opens a viewer with safe labels and focus restoration', () => {
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
    const loot = Array.from({ length: 9 }, (_, i) => ({ ...STUDIO.loot[i % 2]!, src: `/api/hub/file/sjobs/q/${i}.png`, name: `${i}.png` }));
    const feed = Array.from({ length: 8 }, (_, i) => ({ ...STUDIO.feed[0]!, text: `internal-job-${i}` }));
    render(<GameStudioHome studio={{ ...STUDIO, loot, feed }} now={T} />);
    const sec = screen.getByRole('region', { name: '결과물' });
    expect(sec.querySelectorAll('.gs-thumb')).toHaveLength(4);
    fireEvent.click(within(sec).getByRole('button', { name: '더 보기 (5)' }));
    expect(sec.querySelectorAll('.gs-thumb')).toHaveLength(9);
    const log = screen.getByRole('region', { name: '최근 활동' });
    expect(log.querySelectorAll('li')).toHaveLength(5);
    fireEvent.click(within(log).getByRole('button', { name: '더 보기 (3)' }));
    expect(log.querySelectorAll('li')).toHaveLength(8);
    expect(within(log).getByText('internal-job-0').closest('details')!.open).toBe(false);
    const trigger = within(sec).getAllByRole('button', { name: /크게 보기/ })[0]!;
    trigger.focus();
    fireEvent.click(trigger);
    const viewer = screen.getByRole('dialog');
    expect(viewer.getAttribute('aria-label')).toBe('Bored Brawl 개발 화면');
    expect(viewer.textContent).not.toContain('0.png');
    fireEvent.error(viewer.querySelector('img')!);
    expect(within(viewer).getByText('미리보기를 불러오지 못했어요')).toBeTruthy();
    fireEvent.click(within(viewer).getByRole('button', { name: '닫기' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('only asks for owner approval when the server action says so', () => {
    render(<GameStudioHome studio={{ ...STUDIO, games: [game({ nextAction: { text: '재빌드 후 재측정', owner: false } })] }} now={T} />);
    const cart = screen.getByTestId('gs-cart');
    expect(within(cart).getByTestId('gs-next').textContent).toContain('다음 행동');
    expect(cart.textContent).toContain('승인 요청 전');
    expect(screen.queryByRole('list', { name: '오너 확인 목록' })).toBeNull();
  });
});

describe('the party strip', () => {
  const agent = (over: Partial<StudioAgent>): StudioAgent => ({ ...STUDIO.agents[0]!, alive: false, state: 'done', line: null, ...over });
  const strip = (agents: StudioAgent[]) => render(<GameStudioHome studio={{ ...STUDIO, agents }} now={T} />);
  const AGENTS = [
    agent({ job: 'live', state: 'working', alive: true }),
    agent({ job: 'ask', state: 'needs-owner' }),
    agent({ job: 'fresh', state: 'blocked' }),
    agent({ job: 'old', state: 'stopped', reason: '라이선스 없음' }),
    agent({ job: 'web-3', state: 'superseded', successor: 'web-4' }),
    agent({ job: 'ok', state: 'done' }),
  ];
  it('shows game and understandable task names and keeps identifiers in originals', () => {
    strip(AGENTS);
    const current = screen.getAllByTestId('gs-agent');
    expect(current).toHaveLength(3);
    expect(current[0]!.querySelector('.gs-member-name')!.textContent).toBe('Bored Brawl · 플레이 점검');
    const detail = current[0]!.querySelector('details')!;
    expect(detail.open).toBe(false);
    fireEvent.click(detail.querySelector('summary')!);
    expect(detail.open).toBe(true);
    expect(within(current[0]!).getByText(/live/).closest('.gs-original')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '지난 작업 (3)' }));
    expect(within(screen.getByTestId('gs-past')).getAllByTestId('gs-agent')).toHaveLength(3);
    const states = screen.getAllByTestId('gs-agent').map((m) => m.querySelector('.gs-member-state b')!.textContent);
    expect(states).toEqual(['작업 중', '승인 필요', '막힘', '중단됨', '이어받음', '완료']);
  });
  it('keeps idle jobs with no activity report present and folds old idle work', () => {
    strip([agent({ job: 'queued', state: 'idle', lineAt: null }), agent({ job: 'quiet', state: 'idle', lineAt: iso(200) })]);
    expect(screen.getAllByTestId('gs-agent')).toHaveLength(1);
    expect(screen.getByRole('button', { name: '지난 작업 (1)' })).toBeTruthy();
  });
  it('says no work is running when all work is past', () => {
    strip([agent({ job: 'ok' })]);
    expect(screen.getByText('지금 작업 중인 에이전트 없음')).toBeTruthy();
  });
});

describe('HubPage with the studio', () => {
  it('keeps the old ops view under 상세 기록', () => {
    const mode: HubMode = { id: 'game', name: '게임 스튜디오', state: 'ok', lastActivity: iso(5), metrics: {}, alerts: [], links: [], sources: [], page: { headline: '옛 헤드라인', decision: '옛 결정', kpis: [], sections: [] }, studio: STUDIO };
    render(<HubPage modeKey="game" mode={mode} now={T} error={null} loading={false} onRefresh={() => {}} generatedAt={iso(0)} />);
    expect(screen.getByTestId('game-studio')).toBeTruthy();
    const detail = screen.getByTestId('gs-detail') as HTMLDetailsElement;
    expect(detail.open).toBe(false);
    expect(within(detail).getByTestId('hub-lead').textContent).toContain('옛 헤드라인');
  });
});
