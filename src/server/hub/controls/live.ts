/** The hub controls as the server runs them: `~/.msg` queues, `~/jobs`, the deck usage snapshot for Claude seats. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { HUB_MODE_IDS } from '../../../shared/hub-types';
import type { HubStatus } from '../../../shared/hub-types';
import type { UsageSnapshot } from '../../../shared/usage-types';
import { createApprovals } from './approvals';
import { liveCrosspostRunner } from './crosspost';
import { liveFactoryRunner } from './factory';
import { claudeOnce, MODEL_TIER, type SeatUsage } from './engines';
import { LOCAL_STYLE, LOCAL_STYLE_REC, viaLocal } from './localLlm';
import { recAnswerOk } from './tabnext';
import { createHumanizer, localAnswerOk } from './human';
import { liveDeployQueue } from './deployQueue';
import { createControls } from './http';
import { createBotTasks, createJobs } from './jobs';
import type { TgSyncView } from '../../push/TelegramDecideSync';
import { createBossLive, createLearnLive, createLoopLive, createRouterLive, weeklyLive } from './loop-live';
import type { LessonContext } from './lesson-pick';

export function seatsOf(snap: UsageSnapshot | null): SeatUsage[] {
  if (!snap) return [];
  return Object.entries(snap.accounts ?? {}).map(([id, u]) => ({ id, status: u.status, fiveHourPct: u.fiveHour?.usedPct ?? null, weeklyPct: u.weekly?.usedPct ?? null }));
}

/** A tab's facts for 지금 상태 and its rec cards: state, alerts, metrics as text (the hub status pass, cached there). */
export function tabFactsOf(st: HubStatus | null, mode: string) {
  const m = st?.modes.find((x) => x.id === mode);
  if (!m) return null;
  return {
    state: m.state, stateLabel: m.stateLabel ?? null, lastActivity: m.lastActivity,
    alerts: m.alerts.slice(0, 8).map((a) => ({ level: a.level, text: a.text })),
    metrics: Object.fromEntries(Object.entries(m.metrics).slice(0, 16).map(([k, v]) => [k, String(v)])),
  };
}

export function createHubControlsLive(o: { home: string; token: string; usage: () => UsageSnapshot | null; hubStatus?: () => Promise<HubStatus>; sessionOf?: (cwd: string) => string | null; tgSync?: () => TgSyncView | null; onApprovalChange?: () => void; markBadgesSeen?: (ids: string[]) => Promise<string[]> }) {
  const root = path.join(o.home, '.msg');
  const approvals = createApprovals({ root });
  // every 다음 작업 draft carries the owner's past rejections and reverts (loop-learn.ts)
  const learn = createLearnLive({ home: o.home, root, approvals });
  // the router's rules-only verdict on each draft (the hub request never waits on a model); the boss's open checks
  const router = createRouterLive({ home: o.home, root, judge: false });
  let boss: ReturnType<typeof createBossLive> | null = null;
  const lessons = async (ctx?: LessonContext) => [ctx ? await learn.lessonBrief(ctx) : await learn.lessonLines(), boss ? await boss.checksSection().catch(() => '') : ''].filter(Boolean).join('\n\n');
  const jobs = createJobs({ home: o.home, secrets: [o.token], lessons, route: (i) => router.quick(i), listReuseMs: 3_000 });
  boss = createBossLive({ home: o.home, root, jobs, approvals });
  // the owner's words for every run and card: Haiku (MODEL_TIER), a batch at a time, cached by content
  const human = createHumanizer({
    file: path.join(root, 'human-text.json'),
    // the EVO box first (localLlm.ts): its answer must carry most of the batch's cards in 해요체, else Haiku writes it as before
    model: (prompt) => viaLocal('human', prompt + LOCAL_STYLE, (t) => localAnswerOk(t, prompt.match(/"id": "/g)?.length ?? 1),
      async () => (await claudeOnce({ home: o.home, prompt, model: MODEL_TIER.human, timeoutMs: 180_000, maxBuffer: 512 * 1024 })).text, { root }),
    log: (m) => console.error(`deck: ${m}`),
  });
  return createControls({
    root, home: o.home, token: o.token, modes: HUB_MODE_IDS,
    // 탭 다음 할 일: the tab's facts from the hub status pass; cards ranked by Haiku (MODEL_TIER.human — never Fable)
    ...(o.hubStatus ? { tabFacts: async (mode: string) => tabFactsOf(await o.hubStatus!(), mode) } : {}),
    recModel: (prompt) => viaLocal('tabnext', prompt + LOCAL_STYLE_REC, recAnswerOk,
      async () => (await claudeOnce({ home: o.home, prompt, model: MODEL_TIER.human, timeoutMs: 120_000, maxBuffer: 256 * 1024 })).text, { root }),
    approvals, jobs, router, human,
    ...(o.sessionOf ? { sessionOf: o.sessionOf } : {}),
    ...(o.tgSync ? { tgSync: o.tgSync } : {}),
    ...(o.onApprovalChange ? { onApprovalChange: o.onApprovalChange } : {}),
    ...(o.markBadgesSeen ? { markBadgesSeen: o.markBadgesSeen } : {}),
    deploy: liveDeployQueue(root),
    weekly: weeklyLive({ home: o.home, root, jobs, approvals }),
    // the hub only flips the switch, writes KILL and shows the state; the ticks come from the systemd timer
    loop: createLoopLive({ home: o.home, root, jobs, approvals }),
    tasks: createBotTasks({ root }),
    seats: () => { try { return seatsOf(o.usage()); } catch { return []; } },
    crosspost: {
      readStatus: () => fs.readFile(path.join(o.home, 'shorts_status', 'status.json'), 'utf8').catch(() => null),
      run: liveCrosspostRunner({ home: o.home }),
    },
    factory: {
      readStatus: () => fs.readFile(path.join(o.home, 'shorts_status', 'status.json'), 'utf8').catch(() => null),
      run: liveFactoryRunner({ home: o.home }),
    },
  });
}
