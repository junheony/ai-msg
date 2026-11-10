import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StudioAgent, StudioGame, StudioStage } from '../../shared/hub-types';
import { risksOf } from './controls/next';
import { createTabNext } from './controls/tabnext';
import { gameNext, QUALITY_DOC, runName, type GameNextInput } from './gameNext';

const IDS = ['concept', 'assets', 'build', 'test', 'preview', 'approval', 'release'] as const;
const LABEL = ['콘셉트', '에셋', '빌드', '테스트·검증', '미리보기', '오너 승인', '출시'];
/** `d` done · `a` active · `t` todo · `b` blocked; `0` after a letter = no evidence listed for that stage. */
const track = (spec: string): StudioStage[] => spec.split(' ').map((x, i) => ({ id: IDS[i]!, label: LABEL[i]!, state: ({ d: 'done', a: 'active', t: 'todo', b: 'blocked' } as const)[x[0] as 'd']!, found: x[0] === 'd' ? 1 : 0, total: x[1] === '0' ? 0 : 1, at: null }));
const agent = (over: Partial<StudioAgent>): StudioAgent => ({ job: 'j1', title: null, account: 'c', model: 'opus', state: 'done', alive: false, line: null, lineAt: '2026-11-10T00:00:00Z', reportAt: '2026-11-10T00:00:00Z', reason: null, successor: null, game: 'g', gameTitle: 'G', ...over });
const input = (g: Partial<GameNextInput['game']>, over: Partial<GameNextInput> = {}): GameNextInput => ({
  game: { id: 'g', title: 'Neon Stack', status: 'building', stages: track('d d d d a0 t0 t0'), approvals: [], nextAction: null, play: null, ...g },
  file: 'g.json', repos: [{ path: '~/bbai-codex/g', readonly: false }], agents: [], reports: ['~/jobs/j1/'], ...over,
});
const asks = (n: { title: string; brief: string }) => risksOf(`${n.title}\n${n.brief}`);

describe('gameNext (rule-made next step)', () => {
  it('a release candidate asks for 출시(배포) approval, and the ask reads as a deploy to the guard', () => {
    const n = gameNext(input({ title: 'BBAI UpDown Race', status: 'candidate', stages: track('d d d d d a0 t0'), approvals: [{ what: '실기기·24시간 운영 증거 검토 후 출시', state: 'pending', at: null }], nextAction: { text: 'queue-1110 01-updown-race: STATUS: DONE · 승인 대기: 20261109T175342Z-x', owner: false } }))!;
    expect(n.kind).toBe('approval');
    expect(n.release).toBe(true);
    expect(n.title).toContain('출시(배포) 승인 요청');
    expect(asks(n)).toContain('deploy');
    expect(n.brief).toContain(QUALITY_DOC);
    expect(n.brief).toContain('~/ai-msg/studio/games/g.json');
    expect(n.brief).not.toContain('20261109T175342Z');
  });

  it('a live game with a pending merge asks for a 합치기(머지) approval', () => {
    const n = gameNext(input({ title: 'Scrap Synapse', status: 'live', stages: track('d d d d d a0 d'), approvals: [{ what: 'polish → main 머지', state: 'pending', at: null }] }))!;
    expect(n).toMatchObject({ kind: 'approval', release: false });
    expect(n.title).toContain('머지');
    expect(asks(n)).toContain('merge');
  });

  it('every run brief starts right away: no merge/deploy ask, even for a game called "Brain Merge" in a proto-merge folder', () => {
    const cases: GameNextInput[] = [
      input({ title: 'Brain Merge', nextAction: { text: '에뮬 회귀 통과(1110) · 오너 실기기 QA는 PHONE-STEP.md', owner: true } }, { file: 'proto-merge.json', repos: [{ path: '~/bbai-codex/proto-merge', readonly: false }], reports: ['~/jobs/proto-merge/'] }),
      input({ title: 'BBAI Brawl', status: 'live', stages: track('d d d d d d0 d'), nextAction: { text: 'env 라이브 완료 · 적 v6/v7 교체는 용량 확보 후', owner: false } }, { repos: [{ path: '~/jobs/brawl-release/rc2/repo', readonly: true }] }),
      input({ title: 'NEON APEX', status: 'live', stages: track('d d d d d d0 d'), nextAction: { text: 'NEON APEX — 출시 폴리시 · 실물 휴대폰 GPU 검증', owner: true } }),
      input({ title: 'BBAI Concepts', status: 'concept', stages: track('d a0 t0 t0 t0 t0 t0'), approvals: [{ what: '신규 독립 게임 콘셉트·범위 선택', state: 'pending', at: null }] }),
      input({ title: 'Game Kit', nextAction: { text: '실기기 소리·AdMob·Workers 검증, 데모 폰트 OFL 허용 검토', owner: false } }),
    ];
    for (const c of cases) {
      const n = gameNext(c)!;
      expect(n.kind, c.game.title).toBe('run');
      expect(asks(n), c.game.title).toEqual([]);
      expect(n.brief).toContain(QUALITY_DOC);
      expect(n.brief).toMatch(/완료 조건: \S/);
      expect(n.brief).toContain('- 금지:');
    }
    expect(runName('Brain Merge')).toContain('없이');
    expect(runName('Neon Stack')).toBe('Neon Stack');
  });

  it('picks a concrete step from the evidence and notes, never the old "확인해 주세요" filler', () => {
    const phone = gameNext(input({ nextAction: { text: '에뮬 회귀 통과(1110) · 오너 실기기 QA는 PHONE-STEP.md', owner: true } }))!;
    expect(phone.step).toContain('휴대폰 점검 준비');
    const kit = gameNext(input({ nextAction: { text: '실기기 소리·AdMob·Workers 검증, 데모 폰트 OFL 허용 검토', owner: false } }))!;
    expect(kit.brief).toContain('사용 조건');
    expect(kit.brief).toContain('테스트 광고');
    const build = gameNext(input({ stages: track('d d a t t0 t0 t0') }))!;
    expect(build.step).toBe('플레이 가능한 빌드 만들기');
    const preview = gameNext(input({}))!;
    expect(preview.step).toContain('미리보기');
    const concept = gameNext(input({ status: 'concept', stages: track('d a0 t0 t0 t0 t0 t0') }))!;
    expect(concept.step).toContain('맛보기');
    for (const n of [phone, kit, build, preview, concept]) expect(n.step).not.toContain('확인해 주세요');
  });

  it('waits while an agent works; a stopped newest job is cleared first', () => {
    expect(gameNext(input({}, { agents: [agent({ state: 'working', alive: true })] }))!.kind).toBe('working');
    const stuck = gameNext(input({ stages: track('d d a t t0 t0 t0') }, { agents: [agent({ state: 'blocked', reason: 'Unity 빌드 도구 없음' })] }))!;
    expect(stuck.step).toContain('막힌 곳');
    expect(stuck.brief).toContain('Unity 빌드 도구 없음');
    expect(gameNext(input({ status: 'paused' }))).toBeNull();
  });
});

describe('tab/run with a game next step', () => {
  let root = '';
  afterEach(async () => { if (root) await fs.rm(root, { recursive: true, force: true }); });

  async function tabs() {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'gamenext-'));
    const create = vi.fn(async () => ({ run: { id: 'run-1' }, jobDir: '/tmp/x' }));
    const request = vi.fn(async () => 'appr-1');
    const t = createTabNext({ root, home: root, jobs: { create, list: async () => [] } as never, approvals: { request } as never, engines: async () => [{ id: 'claude', available: true }] as never, modes: ['game'], now: () => Date.parse('2026-11-10T14:00:00Z') });
    return { t, create, request };
  }

  it('[출시 승인 요청] files to 정하실 일 (the 202 path), never starts a job', async () => {
    const { t, create, request } = await tabs();
    const n = gameNext(input({ title: 'BBAI UpDown Race', status: 'candidate', stages: track('d d d d d a0 t0'), approvals: [{ what: '출시', state: 'pending', at: null }] }))!;
    const out = await t.run('game', { key: 'game:bbai-updown-race', title: n.title, why: n.why, brief: n.brief });
    expect(out.queued).toBe('appr-1');
    expect(out.run).toBeUndefined();
    expect(create).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ key: 'tab:game:game:bbai-updown-race', title: expect.stringContaining('배포') }));
  });

  it('[실행] starts a job (the 201 path) with the quality doc in the brief', async () => {
    const { t, create, request } = await tabs();
    const n = gameNext(input({ title: 'Brain Merge', nextAction: { text: '오너 실기기 QA', owner: true } }, { repos: [{ path: '~/bbai-codex/proto-merge', readonly: false }] }))!;
    const out = await t.run('game', { key: 'game:proto-merge', title: n.title, why: n.why, brief: n.brief });
    expect(out.run).toEqual({ id: 'run-1' });
    expect(request).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ mode: 'game', brief: expect.stringContaining(QUALITY_DOC) }));
  });
});
