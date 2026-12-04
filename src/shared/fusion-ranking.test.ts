import { describe, expect, it } from 'vitest';
import { parseFusionRanking } from './fusion-ranking';

describe('parseFusionRanking', () => {
  const row = { rank: 2, coin: 'SIGN', dir: 'SHORT', setup: 'sweep_reclaim', status: '대기', score: 0.09, pWin: 0.59, rr1: 1.1, rr2: 1.6, kelly: 0.0025, riskUsd: 100, entry: 1, stop: 1.03, t1: 0.97, t2: 0.95, ageMin: 5, why: ['스윕 회복형', 7] };
  it('keeps well-formed rows sorted by rank and drops broken ones', () => {
    const r = parseFusionRanking({ schema: 'tr_fusion_ranking_v1', at: 1000, rows: [row, { ...row, rank: 1, coin: 'BAS' }, { coin: 'X' }, null] }, 2000);
    expect(r.state).toBe('ready');
    expect(r.rows.map((x) => x.coin)).toEqual(['BAS', 'SIGN']);
    expect(r.rows[0]!.why).toEqual(['스윕 회복형']);
  });
  it('flags a stale file and rejects another schema', () => {
    expect(parseFusionRanking({ schema: 'tr_fusion_ranking_v1', at: 0, rows: [] }, 3 * 3_600_000).state).toBe('stale');
    expect(parseFusionRanking({ schema: 'other', rows: [row] }, 0).rows).toEqual([]);
  });
});
