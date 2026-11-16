import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { recentDays, verifyStats } from '../../shared/verify-feed';
import { createVerifyFeedService, feedView, parsePending, parseVerdicts } from './verifyFeed';

const NOW = Date.parse('2026-11-16T10:30:00+09:00');
const rec = (id: string, verdict: string, date = '2026-11-16', extra: Record<string, unknown> = {}) => JSON.stringify({
  id, date, verified_at: null, source: { author: '@0xNoxxx', url: `https://x.com/0xNoxxx/status/${id.length}1`, posted_at: null },
  coin: 'bulla', claim: `주장 ${id}`, verdict, reason: `근거 ${id}`, action: false, action_note: '', job: `/home/max/jobs/nox-verify-${id}`, added_at: '2026-11-16T10:00:00+09:00', ...extra,
});

describe('parseVerdicts — verify_feed.py load() 와 같은 규칙', () => {
  it('같은 id 는 마지막 줄이 이긴다(자리는 처음 나온 순서)', () => {
    const { records, skipped } = parseVerdicts([rec('a', '미확인'), rec('b', '틀림'), rec('a', '맞음', '2026-11-16', { reason: '고친 근거' })].join('\n'));
    expect(skipped).toBe(0);
    expect(records.map((r) => [r.id, r.verdict])).toEqual([['a', '맞음'], ['b', '틀림']]);
    expect(records[0]!.reason).toBe('고친 근거');
  });

  it('빈 줄 · 깨진 JSON · id 없음 · 판정 값 밖 줄은 건너뛰고 센다', () => {
    const text = ['', rec('a', '맞음'), '{not json', JSON.stringify({ verdict: '맞음' }), rec('c', '아마도'), '   ', rec('d', '일부')].join('\n');
    const { records, skipped } = parseVerdicts(text);
    expect(records.map((r) => r.id)).toEqual(['a', 'd']);
    expect(skipped).toBe(3);
  });

  it('최근 순: date → verified_at → added_at 내림차순, 같으면 원래 순서', () => {
    const { records } = parseVerdicts([
      rec('old', '맞음', '2026-11-10'),
      rec('t1', '맞음', '2026-11-16', { verified_at: '2026-11-16T09:00:00+09:00' }),
      rec('t2', '틀림', '2026-11-16', { verified_at: '2026-11-16T11:00:00+09:00' }),
      rec('s1', '일부', '2026-11-12'), rec('s2', '일부', '2026-11-12'),
    ].join('\n'));
    expect(records.map((r) => r.id)).toEqual(['t2', 't1', 's1', 's2', 'old']);
  });

  it('경로·링크를 걸러 낸다: 잡은 폴더 이름만, http(s) 아닌 링크는 null, 코인은 대문자', () => {
    const { records } = parseVerdicts([rec('a', '맞음', '2026-11-16', { source: { url: 'javascript:alert(1)' }, coin: '$pepe', action_note: '감시 추가' })].join('\n'));
    const r = records[0]!;
    expect(r.job).toBe('nox-verify-a');
    expect(r.source.url).toBeNull();
    expect(r.coin).toBe('PEPE');
    expect(r.action).toBe(true); // action_note 가 있으면 액션(스크립트 validate 와 같다)
  });

  it('pending.json: 잡 이름 · 이유만, 모양이 다르면 빈 목록', () => {
    expect(parsePending({ jobs: [{ job: '/home/max/jobs/nox-verify-x/', why: 'REPORT.md 는 있는데 verdicts.json 없음' }] })).toEqual([{ job: 'nox-verify-x', why: 'REPORT.md 는 있는데 verdicts.json 없음' }]);
    expect(parsePending(null)).toEqual([]);
    expect(parsePending({ jobs: 'x' })).toEqual([]);
  });
});

describe('적중률 — verify_feed.py stats() 와 같은 식', () => {
  it('맞음 / (맞음 + 틀림), 일부·미확인은 분모 밖, 소수 4자리', () => {
    const s = verifyStats([{ verdict: '맞음', action: true }, { verdict: '맞음', action: false }, { verdict: '틀림', action: false }, { verdict: '일부', action: false }, { verdict: '미확인', action: true }]);
    expect(s).toEqual({ total: 5, counts: { 맞음: 2, 틀림: 1, 일부: 1, 미확인: 1 }, decided: 3, hit_rate: 0.6667, actions: 2 });
  });
  it('분모 0 이면 null', () => {
    expect(verifyStats([{ verdict: '일부', action: false }, { verdict: '미확인', action: false }]).hit_rate).toBeNull();
    expect(verifyStats([]).hit_rate).toBeNull();
  });
  it('최근 7일 = 오늘(KST) 포함 7일', () => {
    const recs = [{ date: '2026-11-16' }, { date: '2026-11-10' }, { date: '2026-11-09' }];
    expect(recentDays(recs, NOW).map((r) => r.date)).toEqual(['2026-11-16', '2026-11-10']);
  });
});

describe('헤드라인 셈 = 목록 셈 (count-mismatch 가드)', () => {
  it('feedView 의 stats·week 는 같은 records 배열에서 다시 센 값과 같다', () => {
    const lines = [rec('a', '맞음'), rec('b', '틀림'), rec('c', '일부', '2026-11-01'), rec('d', '미확인'), rec('a', '틀림'), rec('e', '맞음', '2026-10-30'), 'bad'];
    const { records, skipped } = parseVerdicts(lines.join('\n'));
    const v = feedView({ records, skipped, pending: [], now: NOW, file_mtime: null, ready: true, error: null });
    expect(v.stats).toEqual(verifyStats(v.records));
    expect(v.week).toEqual(verifyStats(recentDays(v.records, NOW)));
    const c = v.stats.counts;
    expect(c['맞음'] + c['틀림'] + c['일부'] + c['미확인']).toBe(v.records.length);
    expect(v.records.filter((r) => r.verdict === '틀림').length).toBe(c['틀림']);
    expect(v.stats).toMatchObject({ total: 5, decided: 3, counts: { 맞음: 1, 틀림: 2, 일부: 1, 미확인: 1 } });
  });
});

describe('createVerifyFeedService', () => {
  it('파일이 없으면 빈 목록(ready=false), 오류 아님', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'vf-'));
    const v = await createVerifyFeedService({ dir, now: () => NOW }).get();
    expect(v).toMatchObject({ ready: false, records: [], pending: [], error: null });
    expect(v.stats.hit_rate).toBeNull();
  });
  it('빈 파일 → ready, 0건', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'vf-'));
    writeFileSync(path.join(dir, 'verdicts.jsonl'), '');
    const v = await createVerifyFeedService({ dir, now: () => NOW }).get();
    expect(v.ready).toBe(true);
    expect(v.records).toEqual([]);
  });
  it('판정 · 미등록 잡을 읽고, 파일이 바뀌면 다시 읽는다', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'vf-'));
    writeFileSync(path.join(dir, 'verdicts.jsonl'), `${rec('a', '맞음')}\n`);
    writeFileSync(path.join(dir, 'pending.json'), JSON.stringify({ ts: 1, jobs: [{ job: '/home/max/jobs/nox-verify-q', why: 'REPORT.md 는 있는데 verdicts.json 없음' }] }));
    const svc = createVerifyFeedService({ dir, now: () => NOW });
    const v1 = await svc.get();
    expect(v1.records.map((r) => r.id)).toEqual(['a']);
    expect(v1.pending).toEqual([{ job: 'nox-verify-q', why: 'REPORT.md 는 있는데 verdicts.json 없음' }]);
    writeFileSync(path.join(dir, 'verdicts.jsonl'), `${rec('a', '맞음')}\n${rec('b', '틀림')}\n`);
    const v2 = await svc.get();
    expect(v2.records.map((r) => r.id)).toEqual(['a', 'b']);
    expect(v2.stats.hit_rate).toBe(0.5);
  });
});
