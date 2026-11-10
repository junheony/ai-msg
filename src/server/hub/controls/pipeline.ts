/**
 * 콘텐츠 탭 자동화율 (owner 2026-11-11 02:02: "영상, 블로그, 아티스트, 채널성장 이부분은 완전 자동화로 벌써 다 가능한거 아냐?").
 * Each content tab's pipeline — 소재 수집 → 생성 → 검수 → 예약/발행 → 성과 수집 → 학습 반영 — is a list of stages in
 * ~/wiki/pipelines.json, read on every GET so the loop can fix a probe without a deploy. A stage says how it runs
 * (auto / semi / manual), which file marks its last success (newest mtime of a glob, or a time field inside it) and how
 * old that may get. From that the tab's top line says: 자동화율 N% · 막힌 단계 · 다음 할 일 [실행].
 *   - 자동: runs by timer/cron and its mark is fresh,  반자동: runs but a person starts or approves a step,
 *   - 수동: a person does it,  멈춤: meant to run but its mark is older than `maxAgeH` (or missing).
 * 자동화율 = (자동 1 + 반자동 ½) / stages. Nothing here writes or runs anything.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { PipeStage, PipeView } from './tabnext.types';

export interface PipeStageConf {
  key: string;
  label: string;
  mode: 'auto' | 'semi' | 'manual';
  /** One line: what starts it (timer, cron, button). */
  trigger?: string;
  /** `~/…` path, `*` allowed per segment. */
  probe?: string;
  /** A time field in the newest matching file (json: dotted key, `list[].key` = newest in a list; jsonl: the last line's key). Absent = the file's mtime. */
  field?: string;
  maxAgeH?: number;
  /** Why a person is still needed (semi / manual), one Korean line. */
  human?: string;
  /** What an agent does when this stage is the blocked one. */
  fix?: string;
  /** Unblocking needs the owner (login, account, payment, public policy): the button files it to 정하실 일. */
  owner?: boolean;
}
export interface PipeConf { stages: PipeStageConf[]; note?: string }

const MAX_MATCHES = 400;
const DEFAULT_MAX_AGE_H = 48;

const expand = (p: string, home: string) => (p.startsWith('~/') ? path.join(home, p.slice(2)) : p);
const segRe = (seg: string) => new RegExp(`^${seg.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`);

/** The paths a `*` pattern matches (one level per `*` segment, no `**`), capped. */
export async function globPaths(pattern: string, home: string): Promise<string[]> {
  const abs = expand(pattern, home);
  const segs = abs.split('/').filter(Boolean);
  let bases = ['/'];
  for (const seg of segs) {
    const next: string[] = [];
    if (!/[*?]/.test(seg)) for (const b of bases) next.push(path.join(b, seg));
    else {
      const re = segRe(seg);
      for (const b of bases) {
        const names = await fs.readdir(b).catch(() => [] as string[]);
        for (const n of names) if (re.test(n)) next.push(path.join(b, n));
        if (next.length > MAX_MATCHES) break;
      }
    }
    bases = next.slice(0, MAX_MATCHES);
    if (!bases.length) return [];
  }
  return bases;
}

const dig = (o: unknown, key: string): unknown => key.split('.').reduce<unknown>((v, k) => (v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined), o);
const toMs = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return v > 1e12 ? v : v * 1000;
  if (typeof v === 'string' && v.trim()) { const t = Date.parse(v.trim()); return Number.isNaN(t) ? null : t; }
  return null;
};

/** A stage's last success (ms): the newest match's mtime, or its `field` (json, or jsonl's last line). */
export async function lastMark(conf: PipeStageConf, home: string): Promise<number | null> {
  if (!conf.probe) return null;
  const hits = await globPaths(conf.probe, home);
  const stats = (await Promise.all(hits.map(async (p) => { try { return { p, m: (await fs.stat(p)).mtimeMs }; } catch { return null; } }))).filter((x): x is { p: string; m: number } => !!x);
  if (!stats.length) return null;
  stats.sort((a, b) => b.m - a.m);
  const top = stats[0]!;
  if (!conf.field) return top.m;
  try {
    const fh = await fs.open(top.p, 'r');
    try {
      const st = await fh.stat();
      const len = Math.min(st.size, 512_000);
      const buf = Buffer.alloc(len);
      await fh.read(buf, 0, len, st.size - len);
      const txt = buf.toString('utf8').trim();
      if (top.p.endsWith('.jsonl')) {
        const lines = txt.split('\n');
        for (let i = lines.length - 1; i >= 0; i--) { try { const t = toMs(dig(JSON.parse(lines[i]!), conf.field)); if (t !== null) return t; } catch { /* a cut first line */ } }
        return null;
      }
      const doc = JSON.parse(txt) as unknown;
      // `list[].key`: the newest time among the list's entries (a blog's posts[].published_at)
      const arr = /^(.*?)\[\]\.(.+)$/.exec(conf.field);
      if (arr) {
        const list = arr[1] ? dig(doc, arr[1]) : doc;
        const times = Array.isArray(list) ? list.map((x) => toMs(dig(x, arr[2]!))).filter((t): t is number => t !== null) : [];
        return times.length ? Math.max(...times) : null;
      }
      return toMs(dig(doc, conf.field));
    } finally { await fh.close(); }
  } catch { return null; }
}

/** One stage's word from how it runs and how fresh its mark is. */
export function stageStatus(conf: PipeStageConf, last: number | null, now: number): PipeStage['status'] {
  if (conf.mode === 'manual') return '수동';
  const max = (conf.maxAgeH ?? DEFAULT_MAX_AGE_H) * 3600_000;
  if (conf.probe && (last === null || now - last > max)) return '멈춤';
  return conf.mode === 'auto' ? '자동' : '반자동';
}

const SCORE: Record<PipeStage['status'], number> = { 자동: 1, 반자동: 0.5, 수동: 0, 멈춤: 0 };

/** 자동화율 · 막힌 단계 (멈춤 first, then 수동, then 반자동) · that stage's fix as the next job. */
export function pipeView(conf: PipeConf, marks: (number | null)[], now: number): PipeView {
  const stages: PipeStage[] = conf.stages.map((c, i) => {
    const last = marks[i] ?? null;
    return { key: c.key, label: c.label, status: stageStatus(c, last, now), last: last !== null ? new Date(last).toISOString() : null, trigger: c.trigger ?? null, human: c.human ?? null, owner: !!c.owner };
  });
  const rate = stages.length ? Math.round((100 * stages.reduce((s, x) => s + SCORE[x.status], 0)) / stages.length) : 0;
  const order: PipeStage['status'][] = ['멈춤', '수동', '반자동'];
  const idx = order.map((w) => stages.findIndex((s) => s.status === w)).find((i) => i >= 0) ?? -1;
  const b = idx >= 0 ? conf.stages[idx]! : null;
  const st = idx >= 0 ? stages[idx]! : null;
  const next = b && st ? {
    key: `pipe:${b.key}`,
    title: st.status === '멈춤' ? `${b.label} 다시 돌게 하기` : `${b.label} 사람 손 줄이기`,
    why: st.status === '멈춤' ? `${b.label} 단계가 ${st.last ? '오래 멈춰 있어요' : '한 번도 기록이 없어요'}` : (b.human ?? `${b.label} 단계에 사람 손이 남아 있어요`),
    brief: [
      `- 파이프라인 단계 '${b.label}' (${st.status}) 를 자동으로 돌게 만든다.`,
      b.trigger ? `- 돌리는 것: ${b.trigger}` : '',
      b.probe ? `- 성공 표시 파일: ${b.probe}${b.field ? ` (필드 ${b.field})` : ''} — 고친 뒤 이 표시가 새로 찍히는지 확인한다.` : '',
      b.fix ? `- ${b.fix}` : '',
      '- 계정 로그인·새 계정·결제·공개 노출 정책이 필요하면 하지 말고 msg-approve request 로 오너 카드(쉬운 한국어 한 줄)를 올린다.',
      '- 단계 정의가 실제와 다르면 ~/wiki/pipelines.json 의 그 단계를 고친다.',
    ].filter(Boolean).join('\n'),
    owner: !!b.owner,
  } : null;
  return { rate, stages, blocked: st ? { key: st.key, label: st.label, status: st.status } : null, next, note: conf.note ?? null };
}

/** The tab's pipeline from ~/wiki/pipelines.json; null when the tab has none. */
export async function readPipe(mode: string, home: string, now: number): Promise<PipeView | null> {
  let all: Record<string, PipeConf>;
  try { all = JSON.parse(await fs.readFile(path.join(home, 'wiki', 'pipelines.json'), 'utf8')) as Record<string, PipeConf>; } catch { return null; }
  const conf = all?.[mode];
  if (!conf || !Array.isArray(conf.stages) || !conf.stages.length) return null;
  const stages = conf.stages.filter((s) => s && typeof s.key === 'string' && typeof s.label === 'string' && ['auto', 'semi', 'manual'].includes(s.mode)).slice(0, 12);
  const marks = await Promise.all(stages.map((s) => lastMark(s, home).catch(() => null)));
  return pipeView({ ...conf, stages }, marks, now);
}
