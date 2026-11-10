/** @cblabx auto-growth: read-only state projection, never call mutating GET /api/autopilot. */
import path from 'node:path';
import type { HubAlert, HubKpi, HubMode, HubSection, HubSource } from '../../shared/hub-types';
import { fmtKst, isObj, num, objs, scrub, showUnit, toIso, type HubDeps } from './shared';
import { YAPPING_READ_SCRIPT } from './yapping-read';
import { collectRising } from './yapping-rising';
import { collectDaily } from './yapping-daily';
import { collectSummary } from './yapping-summary';
import { collectTelegram } from './yapping-telegram';
import { buildXOwn } from './yapping-xown';
import { buildSelfImprove } from './yapping-selfimprove';
import { YAPPING_TAB_LABEL, yappingDailyDeltas } from '../../shared/yapping';

export const YAPPING_UNITS = { service: 'yapping-bot.service' } as const;
const CACHE_MS = 30_000;
const cache = new WeakMap<HubDeps, { at: number; data: Record<string, unknown> }>();
const pending = new WeakMap<HubDeps, Promise<Record<string, unknown> | null>>();
const obj = (v: unknown): Record<string, unknown> => isObj(v) ? v : {};
const nonnegative = (v: unknown): number | null => { const n = num(v); return n !== null && n >= 0 ? n : null; };
const dateKst = (ms: number): string => new Date(ms + 9 * 3_600_000).toISOString().slice(0, 10);
const publicId = (v: unknown): string | null => typeof v === 'string' && /^\d+$/.test(v) ? v : typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? String(v) : null;
const clean = (v: unknown, max = 160): string => scrub(v, max).replace(/\s+/g, ' ').trim();

async function read(deps: HubDeps): Promise<Record<string, unknown> | null> {
  let task = pending.get(deps);
  if (!task) {
    task = (async () => {
      try {
        const raw = await deps.exec?.('python3', ['-c', YAPPING_READ_SCRIPT, path.join(deps.home, 'yapping-bot'), String(deps.now())], { timeoutMs: 1800 });
        const parsed: unknown = raw ? JSON.parse(raw) : null;
        return isObj(parsed) ? parsed : null;
      } catch { return null; }
    })();
    pending.set(deps, task);
  }
  try { return await task; } finally { pending.delete(deps); }
}

export async function collectYapping(deps: HubDeps): Promise<HubMode> {
  const now = deps.now();
  const saved = cache.get(deps);
  const freshCache = !!saved && now - saved.at < CACHE_MS;
  // /api/rising is still read beside the summary: it covers Rising whenever the summary is missing or its list is malformed.
  const summaryTask = collectSummary(deps);
  // tg_status is read alongside the summary; only the merge waits for hub_summary.telegram.
  const [readData, service, risingFeed, dailyResult, summaryResult, telegramResult] = await Promise.all([freshCache ? Promise.resolve(saved.data) : read(deps), showUnit(deps, YAPPING_UNITS.service), collectRising(deps), collectDaily(deps), summaryTask, collectTelegram(deps, summaryTask.then((s) => s.telegram))]);
  const summary = summaryResult.summary;
  const rising = summaryResult.rising ?? risingFeed.rising;
  if (readData && !freshCache && toIso(readData.at) && isObj(readData.plan) && isObj(readData.caps) && (!Array.isArray(readData.errors) || readData.errors.length === 0)) cache.set(deps, { at: now, data: readData });
  // Retain a known good projection after transport failure; its original timestamp remains visible.
  const data = readData ?? saved?.data ?? {};
  const stale = readData === null && !!saved;
  const at = toIso(data.at);
  const plan = obj(data.plan), caps = obj(data.caps);
  const day = dateKst(now - 3 * 3_600_000);
  const planCurrent = plan.day === day;
  const errors = Array.isArray(data.errors) ? data.errors.filter((x): x is string => typeof x === 'string').map((s) => clean(s, 30)) : [];
  const sources: HubSource[] = [
    { name: '자동 성장 기록', ok: !!readData && !!at && isObj(data.plan) && isObj(data.caps) && !errors.length, ms: 0, ...(!readData || !at || !isObj(data.plan) || !isObj(data.caps) || errors.length ? { error: !readData ? '로컬 상태 읽기 실패' : errors.length ? errors.join(' · ') : '운영 기록 없음' } : {}) },
    { name: 'systemd', ok: service.active === 'active', ms: 0, ...(service.active !== 'active' ? { error: service.active === 'missing' ? '서비스 확인 불가' : '서비스 정지' } : {}) },
    summaryResult.source,
    risingFeed.source,
    dailyResult.source,
    telegramResult.source,
  ];
  const known = (name: string, n: number | null, cap: number | null, hint: string): HubKpi => ({ label: name, value: n === null || cap === null ? '데이터 없음' : `${n} / ${cap}`, status: stale ? 'info' : n !== null && cap !== null && n > cap ? 'warn' : 'info', hint: `${stale ? `마지막 정상 ${fmtKst(at)} · ` : ''}${cap === null ? '운영 한도 설정을 읽을 수 없음' : n === null && !hint.includes('기록') ? '완료 기록을 읽을 수 없음' : hint}` });
  const laneHint = planCurrent ? `운영일 ${day} · 완료+예약` : '오늘 레인 계획이 아직 기록되지 않음';
  const total = planCurrent && nonnegative(plan.posted) !== null && nonnegative(plan.reserved) !== null ? Number(plan.posted) + Number(plan.reserved) : null;
  // The bot's own summary wins for 속보 and 답글 when it answers; the local projection stays the fallback, so a cap is shown once.
  const fromSummary = (label: string, n: number | null, cap: number | null, hint: string): HubKpi | null => n === null || cap === null ? null : { label, value: `${n} / ${cap}`, status: n > cap ? 'warn' : 'info', hint };
  const breaking = summary.posts.ok ? summary.posts.data.breaking : null;
  const replies = summary.replies.ok ? summary.replies.data : null;
  const kpis: HubKpi[] = [
    (breaking && fromSummary('속보', breaking.today, breaking.cap, breaking.lastAt ? `마지막 속보 ${fmtKst(breaking.lastAt)}` : '채널 성장 요약 기준 · 오늘 속보 없음')) ?? known('속보', planCurrent ? nonnegative(plan.breaking) : null, nonnegative(caps.breaking), laneHint),
    known('리포트', planCurrent ? nonnegative(plan.report) : null, nonnegative(caps.report), laneHint),
    known('전체 게시', total, nonnegative(caps.total), planCurrent ? `완료 ${plan.posted} · 예약 ${plan.reserved} (일반 QT 포함)` : laneHint),
    (replies && fromSummary('답글', replies.doneToday, replies.dailyCap, `오늘 ${dateKst(now)} · 자정 기준`)) ?? known('답글', at !== null && dateKst(Date.parse(at)) === dateKst(now) ? nonnegative(data.replies) : null, nonnegative(caps.replies), `오늘 ${dateKst(now)} · 자정 기준`),
  ];
  const deltas = yappingDailyDeltas(dailyResult.daily.rows, now);
  const signed = (value: number | null) => value === null ? '데이터 없음' : `${value > 0 ? '+' : ''}${value.toLocaleString('ko-KR')}`;
  const missing = dailyResult.daily.reason ? ` · ${dailyResult.daily.reason}` : '';
  kpis.push({ label: '팔로워 변화', value: signed(deltas.followers.day), status: 'info', hint: `오늘 − 어제 · 7일 전 대비 ${signed(deltas.followers.week)} · KST ${deltas.date}${missing}` });
  kpis.push({ label: '조회수 변화', value: signed(deltas.views.day), status: 'info', hint: `오늘 − 어제 · 7일 전 대비 ${signed(deltas.views.week)} · 날짜별 원글 조회수 차이 · 오늘 집계 중${missing}` });
  const posts = objs(data.posts).filter((p) => publicId(p.tweet_id) !== null).slice(0, 3);
  const channel = typeof data.channel === 'string' && /^[A-Za-z][A-Za-z0-9_]{3,}$/.test(data.channel) ? data.channel : null;
  const mirrors = objs(data.mirrors).filter((p) => publicId(p.tg_message_id) !== null).slice(0, 3);
  const sections: HubSection[] = [
    { kind: 'table', title: 'X 최근 게시', open: true, columns: ['시각', '게시물', '링크'], rows: posts.map((p) => [toIso(p.posted_at) ?? '', clean(p.text, 180), `https://x.com/cblabx/status/${p.tweet_id}`]), note: posts.length ? '@cblabx 최근 3건' : '데이터 없음 · 게시 완료 기록을 읽을 수 없음' },
    { kind: 'table', title: 'Telegram 미러', open: true, columns: ['시각', '게시물', '링크'], rows: channel ? mirrors.map((p) => [toIso(p.tg_posted_at) ?? '', clean(p.headline, 180), `https://t.me/${channel}/${p.tg_message_id}`]) : [], note: channel && mirrors.length ? `@${channel} 최근 3건` : '데이터 없음 · 공개 채널 또는 미러 게시 기록 없음' },
    { kind: 'kv', title: '소스 상태', open: false, rows: [['수집 방식', '로컬 운영 기록 · 읽기 전용'], ['기록 조회', at ? fmtKst(at) : '데이터 없음'], ['게시 운영일', `${day} (03:00 KST 초기화)`], ['답글 운영일', `${dateKst(now)} (00:00 KST 초기화)`], ['채널 성장 요약', summary.generatedAt ? `${fmtKst(summary.generatedAt)} 집계` : summary.reason ?? '데이터 없음'], ['갱신 주기', '요약 20초 · Rising 30초 · 텔레그램 30초 · 일별 지표 60초 · 게시 기록은 이 서버에서 직접 읽음'], ['일별 지표', 'KST 날짜별 원글 조회수·게시 수 (답글·리포스트 제외) · 팔로워 기록은 14일치']] },
  ];
  const alerts: HubAlert[] = service.active !== 'active' && service.active !== 'missing' ? [{ level: 'bad', text: '채널 성장 서비스 정지' }] : [];
  if (total !== null && nonnegative(caps.total) !== null && total > Number(caps.total)) alerts.push({ level: 'bad', text: `전체 게시 ${total}건 · 현재 한도 ${caps.total}건 초과` });
  if (summary.health.ok && summary.health.data.llm === false) alerts.push({ level: 'warn', text: '글쓰기 엔진 연결 끊김 · 새 게시·답글 작성이 멈출 수 있음' });
  const state = service.active !== 'active' && service.active !== 'missing' ? 'down' : !at ? 'unknown' : stale || errors.length || !planCurrent || alerts.length ? 'warn' : 'ok';
  const activity = [toIso(posts[0]?.posted_at), summary.health.ok ? summary.health.data.lastPostAt : null, summary.health.ok ? summary.health.data.lastReplyAt : null].filter((x): x is string => !!x).sort().at(-1) ?? null;
  const xOwn = buildXOwn({ raw: summaryResult.raw, reason: summary.reason, now });
  return { rising, daily: dailyResult.daily, summary, telegram: telegramResult.telegram, xOwn, selfImprove: buildSelfImprove(data.self_improve), id: 'yapping', name: YAPPING_TAB_LABEL, state, tag: '자동 성장', lastActivity: activity, metrics: { '전체 게시': kpis[2]!.value, '답글': kpis[3]!.value, '팔로워 변화': deltas.followers.day }, alerts, links: [{ label: '@cblabx', href: 'https://x.com/cblabx' }], sources, page: { headline: '@cblabx 자동 성장', decision: '속보 · 리포트 · 답글 운영 현황', kpis, sections } };
}
