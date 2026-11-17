import { describe, expect, it } from 'vitest';
import { FEED_STALE_H, REPORT_STALE_H, TRIAL_DIR, conclusionOf, feedRow, readResearchFresh, settledWait } from './researchFresh';
import type { HubDeps } from './shared';

const NOW = Date.parse('2026-11-10T02:00:00Z'); // 11:00 KST
const HOME = '/Users/alice';
const H = 3_600_000;

/** Fake read-only deps: paths relative to HOME, each file with its own mtime. */
function deps(files: Record<string, { text: string; mtime: number }>, dirs: Record<string, string[]> = {}): HubDeps {
  const rel = (p: string): string => (p.startsWith(HOME + '/') ? p.slice(HOME.length + 1) : p);
  return {
    fetchJson: async () => { throw new Error('no network'); },
    latestRender: async () => null, countEntries: async () => null, gitLastCommit: async () => null,
    readText: async (f) => files[rel(f)]?.text ?? null,
    readTail: async (f) => files[rel(f)]?.text ?? null,
    listDir: async (d) => dirs[rel(d)] ?? null, fileMtime: async (f) => files[rel(f)]?.mtime ?? null, systemdShow: async () => null,
    now: () => NOW, self: () => ({ uptimeMs: 1000, sessions: 0, activeTurns: 0 }), host: 'h', home: HOME,
  };
}

describe('researchFresh', () => {
  it('reads the 결론 line in both report styles', () => {
    expect(conclusionOf('# x\n\n**결론: 검증 실패.** 나머지')).toBe('검증 실패.');
    expect(conclusionOf('## 결론: 추천 0건, 신규 페이퍼 북 0\n')).toBe('추천 0건, 신규 페이퍼 북 0');
    expect(conclusionOf('no verdict')).toBeNull();
  });

  it('gives every source its verdict, KST-able time and a stale flag past its threshold', async () => {
    const d = deps({
      [`${TRIAL_DIR}/FINAL_SUMMARY_KO.md`]: { text: '## 결론: 추천 0건, 신규 페이퍼 북 0', mtime: NOW - 40 * H },
      'job-entry-strategy/REPORT.md': { text: '**결론: 검증 실패.** OOS −0.024R, PASS 0개', mtime: NOW - 8 * H },
      'job-paper-tune/REPORT_OI.md': { text: '**결론: OI 4h ≤ −15 % 기준은 근거가 없습니다** (0/35 PASS)', mtime: NOW - 9 * 24 * H },
      [`${TRIAL_DIR}/trial_log_a.json`]: { text: JSON.stringify({ entries: [{ cumulative_trials: 1200, job: 'v4' }] }), mtime: NOW - 50 * H },
      [`${TRIAL_DIR}/trial_log_b.json`]: { text: JSON.stringify({ entries: [{ cumulative_trials: 1579, job: 'entry-strategy' }] }), mtime: NOW - 8 * H },
    }, { [TRIAL_DIR]: ['trial_log_a.json', 'trial_log_b.json', 'FINAL_SUMMARY_KO.md'] });
    const rows = await readResearchFresh(d);
    const by = Object.fromEntries(rows.map((r) => [r.id, r]));
    expect(by.v4!.verdict).toBe('추천 0건, 신규 페이퍼 북 0');
    expect(by.v4!.stale).toBe(false);
    expect(by.entry!.verdict).toContain('검증 실패');
    expect(by.oi!.verdict).toContain('0/35 PASS');
    expect(by.oi!.stale).toBe(false); // 9 days old, but a one-off job's report: 1회 실행 결과, never 오래됨
    expect(by.oi!.oneShot).toBe(true);
    expect(by.oi!.staleAfterH).toBe(REPORT_STALE_H);
    expect(by.trials!.oneShot).toBeUndefined();
    expect(by.trials!.verdict).toBe('누적 1579회 · 최근 entry-strategy');
    expect(by.trials!.at).toBe(new Date(NOW - 8 * H).toISOString()); // newest log
    expect(by.tune!.verdict).toBeNull(); // missing file → no verdict, stale
    expect(by.tune!.stale).toBe(true);
    expect(JSON.stringify(rows)).not.toContain(HOME); // paths never leave the server
  });

  it('승인 대기: <id> stays only while the card is in pending/; decided or superseded says no wait (2026-11-17)', async () => {
    const tune = (pending: boolean) => deps({
      'job-paper-tune/REPORT.md': { text: '# 튜닝\n승인 대기: paper-tune-20261110-zoo3-carry\n', mtime: NOW - 8 * 24 * H },
      ...(pending ? { '.msg/approvals/pending/paper-tune-20261110-zoo3-carry.json': { text: '{}', mtime: NOW } } : {}),
    });
    const settled = (await readResearchFresh(tune(false))).find((r) => r.id === 'tune')!;
    expect(settled.verdict).toBe('승인 대기 없음 (이미 처리됨)');
    expect(settled.stale).toBe(false);
    expect((await readResearchFresh(tune(true))).find((r) => r.id === 'tune')!.verdict).toBe('승인 대기: paper-tune-20261110-zoo3-carry');
    expect(await settledWait(tune(false), '승인 대기: 없음')).toBe('승인 대기: 없음'); // not an id → left alone
    expect(await settledWait(tune(false), '승인 대기: ../../etc/passwd')).toBe('승인 대기: ../../etc/passwd'); // never a path
  });

  it('a trial log past 7 days is still 오래됨 (only one-off reports are exempt)', async () => {
    const d = deps({ [`${TRIAL_DIR}/trial_log_a.json`]: { text: JSON.stringify({ entries: [{ cumulative_trials: 5, job: 'x' }] }), mtime: NOW - 8 * 24 * H } }, { [TRIAL_DIR]: ['trial_log_a.json'] });
    expect((await readResearchFresh(d)).find((r) => r.id === 'trials')!.stale).toBe(true);
  });

  it('feed rows go stale after a day; no timestamp is stale', () => {
    expect(feedRow('gate', 'g', 'x', new Date(NOW - 23 * H).toISOString(), NOW).stale).toBe(false);
    expect(feedRow('gate', 'g', 'x', new Date(NOW - (FEED_STALE_H + 1) * H).toISOString(), NOW).stale).toBe(true);
    expect(feedRow('gate', 'g', 'x', null, NOW).stale).toBe(true);
  });
});
