import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseLaunch } from '../../shared/launch-checklist';
import { risksOf } from './controls/next';
import { choicesOf, createStableService, eventOf, lines, optionOf, similarOf, stageOf, type StablePaths } from './stable';

const NOTE = [
  '# 스테이블 후원',
  '이름: 스테이블 후원',
  '한줄: 시청자 지갑에서 스트리머 지갑으로 바로 가는 스테이블코인 후원',
  '단계: 아이디어',
  '상태: 아직 코드는 없어요.',
  '구조: 후원 한 번이 컨트랙트 한 번',
  '최근: 2026-11-09 19:38 | 오너가 처음 제안',
  '최근: 2026-11-10 20:07 | 탭 추가 요청',
  '막힘: 법 검토 전',
  '정하실 일: 법인 국가',
  '브랜드 후보: 바로도네 | 바로 가는 후원 | 추천',
  '비슷한 서비스: Tonation | https://tonation.me/ | TON, 5%',
  '비슷한 서비스: Evil | javascript:alert(1) | x',
  '메모: api_key=abcdef123456 는 가린다',
].join('\n');

async function setup(o: { note?: string | null; loop?: unknown; report?: string } = {}): Promise<StablePaths> {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'stable-'));
  const p: StablePaths = { product: path.join(home, 'note.md'), goal: path.join(home, 'stable.md'), launch: path.join(home, 'stable-launch.md'), loopState: path.join(home, 'state.json'), home };
  if (o.note !== null) await fs.writeFile(p.product, o.note ?? NOTE);
  await fs.writeFile(p.goal, '탭: stable\n목표: 상용화 퀄리티로 실제 출시. 재귀적으로 검증·개선 — 오너 2026-11-10\n출처: x');
  await fs.writeFile(p.launch, '# 체크리스트\n## 법\n- [x] 구조 정리 — 비수탁\n- [ ] 법률 검토 — 변호사 의견서\n## 결제\n- [ ] 컨트랙트\n');
  if (o.loop !== undefined) await fs.writeFile(p.loopState, JSON.stringify(o.loop));
  if (o.report) { await fs.mkdir(path.join(home, 'jobs', 'g'), { recursive: true }); await fs.writeFile(path.join(home, 'jobs', 'g', 'REPORT.md'), o.report); }
  return p;
}

describe('stable note parsing', () => {
  it('reads stages in Korean or English, events with or without a time, and only http(s) links', () => {
    expect([stageOf('아이디어 (코드 없음)'), stageOf('build'), stageOf('뭔가'), stageOf(null)]).toEqual(['idea', 'build', null, null]);
    expect(eventOf('2026-11-09 19:38 | 제안')).toEqual({ when: '2026-11-09 19:38', text: '제안' });
    expect(eventOf('그냥 글')).toEqual({ when: null, text: '그냥 글' });
    expect(similarOf('Evil | javascript:alert(1) | x')).toEqual({ name: 'Evil', url: null, note: 'x' });
    expect(lines('메모: token=abcdef123456', '메모')).toEqual(['token=••••']);
  });
  it('the checklist: groups, notes, the first open item is next', () => {
    const c = parseLaunch('- [ ] 첫\n## 법\n- [x] 구조 — 비수탁\n- [ ] 검토\n아무 줄\n');
    expect(c).toMatchObject({ done: 1, total: 3, next: { group: '기타', text: '첫' } });
    expect(c.items[1]).toEqual({ group: '법', text: '구조', note: '비수탁', done: true, owner: false });
  });
  it('an [오너] item is the owner\'s: the loop skips it, it does not hold the rest back', () => {
    const c = parseLaunch('## 법\n- [x] 구조\n- [ ] [오너] 법인 국가 고르기 — 탭에서 고름\n- [ ] 정책 확인 — 원문 링크\n');
    expect(c.items[1]).toMatchObject({ text: '법인 국가 고르기', owner: true, done: false });
    expect(c.next).toMatchObject({ text: '정책 확인', owner: false });
    expect(parseLaunch('- [ ] [오너] 메인넷\n').next).toBeNull();
  });
  it('candidate answers: label | reason | 추천, per 정하실 일, no duplicates', () => {
    expect(optionOf('바로도네 | 바로 가는 후원 | 추천')).toEqual({ label: '바로도네', hint: '바로 가는 후원', recommended: true });
    expect(optionOf('달러도네')).toEqual({ label: '달러도네', hint: null, recommended: false });
    const c = choicesOf('브랜드 후보: A | a | 추천\n브랜드 후보: B | b\n브랜드 후보: B | dup\n수수료 후보: 3% · Base | 싸요 | 추천\n# 법인 후보: 주석은 아님\n');
    expect(c.brand.map((o) => o.label)).toEqual(['A', 'B']);
    expect(c.fee).toEqual([{ label: '3% · Base', hint: '싸요', recommended: true }]);
    expect(c.entity).toEqual([]);
    expect(c.start).toEqual([]);
  });
  it('a testnet deploy and the 출시 체크리스트 name are not owner asks; a mainnet deploy still is', () => {
    expect(risksOf('Base Sepolia 테스트넷에 배포하고 후원 3건')).toEqual([]);
    expect(risksOf('testnet deploy with forge')).toEqual([]);
    expect(risksOf('출시 체크리스트의 그 줄을 [x] 로 바꾼다')).toEqual([]);
    expect(risksOf('메인넷 배포')).toEqual(['deploy']);
    expect(risksOf('정식 출시')).toEqual(['deploy']);
    expect(risksOf('deploy to mainnet')).toEqual(['deploy']);
  });
});

describe('stable service', () => {
  it('builds the page from the note, the goal, the checklist and the loop report', async () => {
    const p = await setup({ loop: { goals: { stable: { day: '2026-11-11', job: '~/jobs/g', at: '2026-11-11T01:00:00Z' } } }, report: '# R\n현재: 체크리스트 1/3\n다음: 법률 검토 질문지\nSTATUS: DONE' });
    const r = await createStableService(p).get();
    expect(r).toMatchObject({ name: '스테이블 후원', stage: 'idea', status: '아직 코드는 없어요.', productState: 'ok', code: null, blocked: ['법 검토 전'], decisions: ['법인 국가'] });
    expect(r.choices.brand).toEqual([{ label: '바로도네', hint: '바로 가는 후원', recommended: true }]);
    expect(r.recent.map((e) => e.text)).toEqual(['탭 추가 요청', '오너가 처음 제안']);
    expect(r.similar).toEqual([{ name: 'Tonation', url: 'https://tonation.me/', note: 'TON, 5%' }, { name: 'Evil', url: null, note: 'x' }]);
    expect(r.goals).toEqual(['상용화 퀄리티로 실제 출시. 재귀적으로 검증·개선']);
    expect(r.launch).toMatchObject({ done: 1, total: 3 });
    expect(r.loop).toEqual({ at: '2026-11-11T01:00:00Z', now: '체크리스트 1/3', next: '법률 검토 질문지' });
    expect(JSON.stringify(r)).not.toMatch(/jobs\/g|note\.md|state\.json/);
  });
  it('no note, no loop state: missing, never a crash', async () => {
    const r = await createStableService(await setup({ note: null })).get();
    expect(r).toMatchObject({ productState: 'missing', name: null, loop: null, recent: [], updatedAt: null });
    expect(r.launch?.total).toBe(3);
  });
});
