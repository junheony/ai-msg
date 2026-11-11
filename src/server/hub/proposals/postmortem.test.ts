import { describe, expect, it } from 'vitest';
import type { Proposal, PropResult } from '../../../shared/proposal-types';
import { postmortem, TAG } from './postmortem';
import { aProposal } from './testkit';

const res = (o: Partial<PropResult>): PropResult => ({ outcome: 'stopped', fill: 100, exit: 99, r: -1.1, grossR: -1, costR: 0.1, fundingR: 0, mfeR: 0.1, maeR: -1, holdBars: 2, firedAt: 0, closedAt: 0, ...o });
const withRes = (r: PropResult | null, over: Partial<Proposal> = {}): Proposal => ({ ...aProposal(), result: r, ...over });
const view = { flow: null, oiChg: null, wallGone: null };

describe('postmortem', () => {
  it('a fast stop with no excursion is a whipsaw', () => {
    const m = postmortem(withRes(res({ holdBars: 2, mfeR: 0.1 })), view);
    expect(m.verdict).toBe('loss'); expect(m.tags).toContain(TAG.whipsaw);
  });
  it('flow flipping against a long, OI falling and a pulled wall each add their tag', () => {
    const m = postmortem(withRes(res({ holdBars: 10, mfeR: 0.8 })), { flow: 0.35, oiChg: -0.02, wallGone: true });
    expect(m.tags).toEqual(expect.arrayContaining([TAG.flow, TAG.oi, TAG.wall])); expect(m.tags).not.toContain(TAG.whipsaw);
    expect(m.note).toContain('손절');
  });
  it('the wall tag is never guessed: wallGone=null adds nothing', () => {
    expect(postmortem(withRes(res({ holdBars: 10, mfeR: 0.8 })), { flow: 0.6, oiChg: 0.01, wallGone: null }).tags).not.toContain(TAG.wall);
  });
  it('flow against is mirrored for a short', () => {
    const p = withRes(res({ holdBars: 10, mfeR: 0.8 }), { dir: 'SHORT' });
    expect(postmortem(p, { flow: 0.65, oiChg: null, wallGone: null }).tags).toContain(TAG.flow);
    expect(postmortem(p, { flow: 0.35, oiChg: null, wallGone: null }).tags).not.toContain(TAG.flow);
  });
  it('a loss with no recognised cause is labelled unclassified rather than blamed on something', () => {
    expect(postmortem(withRes(res({ holdBars: 10, mfeR: 0.8 })), view).tags).toEqual(['기타(원인 미분류)']);
  });
  it('timeout = not reached in time', () => {
    const m = postmortem(withRes(res({ outcome: 'timeout', r: 0.1 })), view);
    expect(m.verdict).toBe('noreach'); expect(m.tags).toEqual([TAG.noreach]);
  });
  it('never fired (expired / invalidated) is unfired with the not-reached tag', () => {
    expect(postmortem(withRes(null, { status: 'expired' }), view)).toMatchObject({ verdict: 'unfired', tags: [TAG.noreach] });
    expect(postmortem(withRes(null, { status: 'invalidated' }), view).note).toContain('무효');
  });
  it('a win records what worked: flow agreement, OI growth, quick T1', () => {
    const p = withRes(res({ outcome: 'target', r: 1.1, holdBars: 4, mfeR: 1.4 }), { ctx: { flow: 0.62, oiChg: 0.012, atrPct: 0.01, wall: null } });
    const m = postmortem(p, view);
    expect(m.verdict).toBe('win'); expect(m.tags.join(' ')).toMatch(/플로우 합의 62%/); expect(m.tags.join(' ')).toMatch(/OI 증가/); expect(m.tags).toContain('T1 빠른 도달');
  });
});
