import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { count, createArtistService, docNameOk, docTitle, lessonsOf, metricsOf, redact, safeUrl } from './artist';

describe('artist parsing helpers', () => {
  it('reads counts as numbers or comma digits, and nothing else', () => {
    expect([count(12), count('4,194,867'), count(-1), count('약 8.3만'), count(undefined)]).toEqual([12, 4194867, null, null, null]);
  });
  it('lets only http(s) links through', () => {
    expect([safeUrl('https://suno.com/song/1'), safeUrl('javascript:alert(1)'), safeUrl('file:///etc/passwd'), safeUrl(3)]).toEqual(['https://suno.com/song/1', null, null, null]);
  });
  it('reads metrics as the contract map or as a list, with missing counts left null', () => {
    let skipped = 0;
    const skip = () => { skipped++; };
    expect(metricsOf({ 'A': { plays: 10, as_of: '2026-11-12' }, 'B': 'oops' }, skip)).toEqual([{ title: 'A', plays: 10, likes: null, comments: null, asOf: '2026-11-12' }]);
    expect(metricsOf([{ title: 'C', likes: '3' }], skip)[0]).toMatchObject({ title: 'C', likes: 3, plays: null });
    expect(skipped).toBe(1);
  });
  it('reads lessons as strings or objects', () => {
    expect(lessonsOf(['a', { lesson: 'b' }, 7, ''], () => {})).toEqual(['a', 'b', '7']);
    expect(lessonsOf('one', () => {})).toEqual(['one']);
  });
  it('names a document by its first heading and refuses names that could leave the folder', () => {
    expect(docTitle('lyrics-a-b.md', 'intro\n# 남겨진 사람\n')).toBe('남겨진 사람');
    expect(docTitle('lyrics-a-b.md', 'no heading')).toBe('lyrics a b');
    expect(['ok.md', '../x.md', 'a/b.md', 'x.txt', '..md'].map(docNameOk)).toEqual([true, false, false, false, false]);
  });
  it('masks credential shapes and leaves prose alone', () => {
    expect(redact('token: abcdef123456 and sk-AAAAAAAAAAAAAAAAAAAA')).toBe('token: •••• and ••••');
    expect(redact('Authorization: Bearer abcdefghijklmnopqrstuvwxyz')).toBe('Authorization: ••••');
    expect(redact('토큰 수와 쿠키 정책은 공식 문서를 따른다.')).toBe('토큰 수와 쿠키 정책은 공식 문서를 따른다.');
  });
});

describe('createArtistService', () => {
  let root: string;
  const write = async (rel: string, body: string) => { const f = path.join(root, rel); await fs.mkdir(path.dirname(f), { recursive: true }); await fs.writeFile(f, body); };
  beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), 'artist-test-')); });
  afterEach(async () => { await fs.rm(root, { recursive: true, force: true }); });

  it('says missing when nothing is there yet', async () => {
    const r = await createArtistService(root).get();
    expect(r).toMatchObject({ rounds: [], round: null, roundState: 'missing', playbook: { state: 'missing', markdown: null }, pipeline: { state: 'missing', docs: [] } });
  });

  it('reads a round like the bot writes it: concepts, prompts joined to lyrics, docs rendered, empty stages empty', async () => {
    await write('index.json', JSON.stringify({ updated_at: '2026-11-10T16:46:42+09:00', rounds: ['round1'] }));
    await write('playbook.md', '# 플레이북\n\n## 1. 핵심 교훈\n');
    await write('rounds/round1/round.json', JSON.stringify({
      id: 'round1', title: '1라운드', started_at: '2026-11-10T16:39:00+09:00', stage: 'concept',
      references: [{ artist: '머무르', track: '꿈', url: 'https://example.com/a', notes: 'n' }, 'junk'],
      concepts: [{ name: '남겨진 사람', summary: 's', chosen: false }],
      prompts: [{ concept: '남겨진 사람', style_prompt: 'Midtempo', lyrics_file: 'lyrics-a.md' }],
      docs: ['round1.md', 'round.json', 'lyrics-a.md', '../../secret.md', 'gone.md'],
      suno_cookie: 'should never leave',
    }));
    await write('rounds/round1/round1.md', '# 1라운드 정리\n본문');
    await write('rounds/round1/lyrics-a.md', '# 남겨진 사람\n[Verse]\n가사');
    await write('secret.md', 'outside');
    const r = await createArtistService(root).get();
    const round = r.round!;
    expect(r.rounds).toEqual([{ id: 'round1', title: '1라운드' }]);
    expect(r.updatedAt).toBe('2026-11-10T16:46:42+09:00');
    expect(round.stage).toBe('concept');
    expect(round.updatedAt).toBeNull();
    expect(round.references).toHaveLength(1);
    expect(round.prompts[0]).toEqual({ concept: '남겨진 사람', stylePrompt: 'Midtempo', lyricsDoc: 'lyrics-a.md' });
    expect(round.docs.map((d) => [d.name, d.title])).toEqual([['round1.md', '1라운드 정리'], ['lyrics-a.md', '남겨진 사람']]);
    expect([round.tracks, round.metrics, round.lessons]).toEqual([[], [], []]);
    // the junk reference, the escaping name and the missing file are counted, round.json is not
    expect(round.skipped).toBe(3);
    expect(JSON.stringify(r)).not.toMatch(/should never leave|outside|suno_cookie/);
    expect(r.playbook).toEqual({ state: 'ok', markdown: '# 플레이북\n\n## 1. 핵심 교훈\n' });
  });

  it('survives a broken round file and an unknown stage', async () => {
    await write('index.json', JSON.stringify({ rounds: ['r1', 'r2'] }));
    await write('rounds/r1/round.json', JSON.stringify({ title: 'one', stage: 'mixing', concepts: 'x', metrics: 5, lessons: null }));
    await write('rounds/r2/round.json', '{ not json');
    const svc = createArtistService(root);
    expect(await svc.get()).toMatchObject({ round: null, roundState: 'invalid' });
    const one = (await svc.get('r1')).round!;
    expect(one).toMatchObject({ id: 'r1', title: 'one', stage: null, concepts: [], metrics: [], lessons: [] });
  });

  it('reads the files again on every request, and finds rounds without an index', async () => {
    const svc = createArtistService(root);
    await write('rounds/round1/round.json', JSON.stringify({ stage: 'concept' }));
    expect((await svc.get()).round?.id).toBe('round1');
    await write('rounds/round2/round.json', JSON.stringify({ stage: 'generate', tracks: [{ title: 'T', status: '생성 완료', suno_url: 'https://suno.com/s/1' }] }));
    const r = await svc.get();
    expect(r.rounds.map((x) => x.id)).toEqual(['round1', 'round2']);
    expect(r.round).toMatchObject({ id: 'round2', stage: 'generate', tracks: [{ title: 'T', status: '생성 완료', sunoUrl: 'https://suno.com/s/1', publishedUrl: null }] });
  });

  it('ignores an asked round that is not on the list', async () => {
    await write('index.json', JSON.stringify({ rounds: ['round1', '../etc'] }));
    await write('rounds/round1/round.json', JSON.stringify({ stage: 'learn' }));
    const r = await createArtistService(root).get('../etc');
    expect(r.rounds.map((x) => x.id)).toEqual(['round1']);
    expect(r.round?.id).toBe('round1');
  });

  it('reads pipeline operating docs by title when the folder is there, and stays empty when it is not', async () => {
    const svc = createArtistService(root);
    expect((await svc.get()).pipeline).toEqual({ state: 'missing', docs: [] });
    await write('pipeline/README.md', '# Suno AI 아티스트 재귀 개선 파이프라인\n\n이 문서의 위치: `pipeline/README.md`.\n');
    await write('pipeline/scoring.md', '# 테이크 선별 루브릭\n\n점수는 사람 귀로 매긴다.\n');
    await write('pipeline/checklist-generate.md', '# 내일용 Suno Pro 생성 체크리스트\n\n오너가 직접 만든다.\n');
    await write('pipeline/templates/concept.md', '# 컨셉: {제목}\n\n- 라운드: {roundN}\n');
    await write('pipeline/templates/round.template.json', '{\n  "id": "",\n  "title": ""\n}\n');
    await write('pipeline/templates/../escape.md', '# 밖으로\n');
    const r = await svc.get();
    expect(r.pipeline.state).toBe('ok');
    expect(r.pipeline.docs.map((d) => d.title)).toEqual([
      'Suno AI 아티스트 재귀 개선 파이프라인',
      '테이크 선별 루브릭',
      '내일용 Suno Pro 생성 체크리스트',
      '컨셉: {제목}',
      '라운드 기록 양식',
    ]);
    expect(r.pipeline.docs.some((d) => d.name === 'escape.md' || d.title.includes('밖으로'))).toBe(false);
    expect(JSON.stringify(r.pipeline)).not.toMatch(/suno_cookie|sk-[A-Za-z0-9]/);
  });

});
