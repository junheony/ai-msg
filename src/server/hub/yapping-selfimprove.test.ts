import { describe, expect, it } from 'vitest';
import { buildSelfImprove } from './yapping-selfimprove';

const raw = { enabled: true, last_run: '2026-11-10T03:15:32.803463+09:00', mode: 'real', followers_delta_24h: 7, active_experiments: 1, top_insight: '  mid 답글 노출이\n가장 높다 ', kill_switch: 'config/targets.yaml self_improve.enabled', file: 'data/improve/latest.json' };

describe('buildSelfImprove', () => {
  it('projects the watchdog block', () => {
    expect(buildSelfImprove(raw)).toEqual({ enabled: true, lastRun: expect.stringMatching(/^2026-11-09T18:15:32/), followersDelta24h: 7, activeExperiments: 1, topInsight: 'mid 답글 노출이 가장 높다', killSwitch: 'config/targets.yaml self_improve.enabled', file: 'data/improve/latest.json' });
  });
  it('is absent until the bot writes the block', () => {
    expect(buildSelfImprove(undefined)).toBeUndefined();
    expect(buildSelfImprove(null)).toBeUndefined();
    expect(buildSelfImprove('x')).toBeUndefined();
  });
  it('reports unknown fields as null, never a made-up zero', () => {
    expect(buildSelfImprove({})).toEqual({ enabled: null, lastRun: null, followersDelta24h: null, activeExperiments: null, topInsight: null, killSwitch: null, file: null });
    expect(buildSelfImprove({ enabled: 'yes', active_experiments: -1, followers_delta_24h: 'many', last_run: 'soon' })).toMatchObject({ enabled: null, activeExperiments: null, followersDelta24h: null, lastRun: null });
  });
  it('counts a list of experiments and keeps a negative follower delta', () => {
    expect(buildSelfImprove({ active_experiments: [{ id: 'a' }, { id: 'b' }], followers_delta_24h: -3 })).toMatchObject({ activeExperiments: 2, followersDelta24h: -3 });
  });
  it('removes home paths from free text', () => {
    expect(JSON.stringify(buildSelfImprove({ kill_switch: '/home/max/yapping-bot/config/targets.yaml' }))).not.toContain('/home/max');
  });
});
