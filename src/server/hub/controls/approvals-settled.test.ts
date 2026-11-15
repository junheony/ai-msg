import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ApprovalItem } from './approvals';
import { createSettleFacts, SETTLE_AGE_MS, settledVerdicts, type SettleBrief, type SettleCard } from './approvals-settled';

const T = Date.parse('2026-11-15T12:00:00Z');
const H = 3600_000;
const iso = (ms: number) => new Date(ms).toISOString();
const card = (o: Partial<ApprovalItem>): ApprovalItem => ({ id: '20261114T171725Z-deploy-ioc', from: 'ioc-c123-live-20261115', mode: 'msg', kind: 'deploy', title: 'Deploy ioc', detail: '', links: [], createdAt: iso(T - 18 * H), locked: null, hook: false, ...o });
const brief = (name: string, at: number, text: string): SettleBrief => ({ name, at, title: `${name} 제목`, text });

describe('지난 일 판정', () => {
  it('later work: a brief written after the card that names its job settles it, with the later brief as the reason', () => {
    const v = settledVerdicts([card({})], { now: T, cards: [], briefs: [brief('seoul-ioc-opt-20261115', T - 2 * H, '- data/ioc-c123-live-20261115/ — 같은 계좌의 이전 세션(02:38~08:16)')] });
    expect(v.get('20261114T171725Z-deploy-ioc')).toEqual({ by: 'later-work', reason: '그 뒤 다른 작업이 이어서 다뤘어요 · seoul-ioc-opt-20261115 제목', job: 'seoul-ioc-opt-20261115' });
  });

  it('not later work: a fence line, a still-waiting line, a longer name, the filing job itself, or a brief from the first 30 minutes', () => {
    const pending = [card({})];
    const v = settledVerdicts(pending, { now: T, cards: [], briefs: [
      brief('a', T - 2 * H, '- 라이브 서울 IOC(~/jobs/ioc-c123-live-20261115) 절대 건드리지 말 것'),
      brief('w', T - 2 * H, '- ioc-c123-live-20261115 배포는 아직 승인 대기, 보류 중'),
      brief('b', T - 2 * H, '- ~/jobs/msg-ioc-c123-live-20261115-x/ 참고'),
      brief('ioc-c123-live-20261115', T - 2 * H, 'ioc-c123-live-20261115'),
      brief('c', T - 18 * H + 10 * 60_000, '이어서: ioc-c123-live-20261115'),
    ] });
    expect(v.size).toBe(0);
  });

  it('a merged card is carried by later work on any card it merged; a brief listing many open cards is a tidy job and counts for none', () => {
    const merged = card({ id: '20261114T142520Z-han-live-merged', from: 'msg-owner-cards-clear', detail: '합친 카드: 20261113T071229Z-han-live-path(…), 20261114T105208Z-han-config.' });
    const parts: SettleCard[] = [{ id: '20261113T071229Z-han-live-path', from: 'bithumb-han-live-20261113', createdAt: iso(T - 40 * H), title: 'p', detail: '' }];
    expect(settledVerdicts([merged], { now: T, cards: parts, briefs: [brief('han-opt-20261115', T - 5 * H, '이전: ~/jobs/bithumb-han-live-20261113/REPORT.md')] }).get(merged.id)?.by).toBe('later-work');
    const others = [card({ id: '20261114T000000Z-x' }), card({ id: '20261114T000001Z-y' })];
    const tidy = brief('msg-owner-cards-merge', T - 5 * H, `${merged.id} 20261114T000000Z-x 20261114T000001Z-y msg-owner-cards-clear`);
    expect(settledVerdicts([merged, ...others], { now: T, cards: parts, briefs: [tidy] }).has(merged.id)).toBe(false);
  });

  it('a newer ask from a job of the same topic settles the older one', () => {
    const old = card({ id: '20261114T210949Z-install-han-loop', from: 'han-opt-20261115', createdAt: iso(T - 15 * H) });
    const newer: SettleCard = { id: '20261115T095854Z-han-pm-retune', from: 'han-opt-20261115-pm', createdAt: iso(T - 2 * H), title: 'Han PM retune', humanTitle: '한 봇 설정 그대로 두기', detail: '' };
    expect(settledVerdicts([old], { now: T, cards: [newer], briefs: [] }).get(old.id)).toEqual({ by: 'newer-card', reason: '같은 일의 더 나중 요청이 있어요 · 한 봇 설정 그대로 두기', job: newer.id });
  });

  it('age: two days without an answer; locked and fresh cards stay', () => {
    const v = settledVerdicts([
      card({ id: 'old', from: 'content-autopilot', createdAt: iso(T - SETTLE_AGE_MS - H) }),
      card({ id: 'fresh', from: 'content-autopilot', createdAt: iso(T - H) }),
      card({ id: 'locked', from: 'content-autopilot', createdAt: iso(T - 5 * SETTLE_AGE_MS), locked: '해당 채팅에서' }),
    ], { now: T, cards: [], briefs: [] });
    expect([...v.keys()]).toEqual(['old']);
    expect(v.get('old')!.by).toBe('age');
  });

  it('live facts read briefs newer than the oldest card and every card folder, writing nothing', async () => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'settle-'));
    const root = path.join(home, '.msg');
    await fs.mkdir(path.join(home, 'jobs', 'later'), { recursive: true });
    await fs.writeFile(path.join(home, 'jobs', 'later', 'BRIEF.md'), '# 이어서 하는 일\nioc-c123-live-20261115 결과 보기\n');
    await fs.mkdir(path.join(root, 'approvals', 'superseded'), { recursive: true });
    await fs.writeFile(path.join(root, 'approvals', 'superseded', 'p.json'), JSON.stringify({ id: 'p', from: 'f', createdAt: iso(T), title: 't', detail: '' }));
    const pending = [card({ createdAt: iso(Date.now() - 18 * H) })];
    const facts = await createSettleFacts({ home, root })(pending);
    expect(facts.briefs.map((b) => [b.name, b.title])).toEqual([['later', '이어서 하는 일']]);
    expect(facts.cards.map((c) => c.id)).toEqual(['p']);
    expect(settledVerdicts(pending, facts).get(pending[0]!.id)?.by).toBe('later-work');
    await fs.rm(home, { recursive: true, force: true });
  });
});
