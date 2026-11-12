/**
 * 「SNS 성과」 data: what was posted, follower / subscriber changes and reactions, from the bot's own records.
 * Reads yb.db read-only (fixed script, no imports from the bot). The one thing it writes is its own small file of Telegram
 * subscriber counts (`getChatMemberCount`, the bot token is read inside the script and never printed or logged).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { SnsPerformance, YappingDaily } from '../../shared/hub-types';
import { buildSns, type SnsRaw, type SnsSubSnap } from '../../shared/sns';
import { isObj, type HubDeps } from './shared';

const DAYS = 62;
const READ_CACHE_MS = 60_000;
const SUB_EVERY_MS = 30 * 60_000;
const SUB_KEEP = 2_000;
export const SNS_CHANNELS = ['@cblaboratory', '@blockschool'] as const;

export const SNS_READ_SCRIPT = String.raw`
import json, pathlib, sqlite3, sys, re
from datetime import datetime, timedelta, timezone
root = pathlib.Path(sys.argv[1])
now = datetime.fromtimestamp(float(sys.argv[2])/1000, timezone(timedelta(hours=9)))
since = (now - timedelta(days=int(sys.argv[3]))).isoformat()
PUBLIC = ('@cblaboratory', '@blockschool')
out = {'xPosts': [], 'replies': [], 'tgPosts': [], 'followers': []}
c = sqlite3.connect((root/'data/yb.db').as_uri()+'?mode=ro', uri=True, timeout=.5)
c.row_factory = sqlite3.Row
c.execute('PRAGMA query_only=ON')
def rows(sql, args=()): return [dict(r) for r in c.execute(sql, args)]
def kv(key):
    r = c.execute('SELECT value FROM kv WHERE key=?', (key,)).fetchone()
    try: return json.loads(r[0]) if r else None
    except Exception: return None
plan = kv('qt_auto_plan') or {}
lane_of = {s.get('draft_id'): s.get('lane') for s in (plan.get('slots') or []) if s.get('draft_id') is not None}
for d in rows("""SELECT d.id, d.kind, d.tweet_id, d.posted_at, d.text, i.keys AS keys, p.impressions, p.likes, p.retweets, p.replies
                 FROM post_drafts d LEFT JOIN own_posts p ON p.tweet_id=d.tweet_id LEFT JOIN ai_news_items i ON i.x_draft_id=d.id
                 WHERE d.status='posted' AND d.tweet_id IS NOT NULL AND d.tweet_id<>'' AND d.posted_at>=? ORDER BY d.posted_at DESC""", (since,)):
    kind = 'post'
    if d['kind'] == 'ai_news_qt':
        lane = lane_of.get(d['id'])
        kind = 'report' if lane == 'report' or (lane is None and '"data"' in (d['keys'] or '')) else 'breaking'
    out['xPosts'].append({'id': d['tweet_id'], 'at': d['posted_at'], 'kind': kind, 'text': (d['text'] or '')[:300],
                          'imp': d['impressions'], 'likes': d['likes'], 'rt': d['retweets'], 'rep': d['replies']})
out['replies'] = [r['done_at'] for r in rows("SELECT done_at FROM reply_items WHERE status='done' AND done_at>=?", (since,))]
out['followers'] = [{'day': r['day'], 'n': r['followers']} for r in rows('SELECT day, followers FROM follower_snapshots WHERE followers IS NOT NULL ORDER BY day')]
seen = set()
def tg(at, channel, mid, kind, text):
    if channel not in PUBLIC or not at or at < since or not mid: return
    key = (channel, str(mid))
    if key in seen: return
    seen.add(key)
    out['tgPosts'].append({'id': str(mid), 'at': at, 'channel': channel, 'kind': kind, 'text': (text or '')[:300]})
KIND = {'tg_report_log': 'report', 'tg_weekly_log': 'report', 'tg_daily_log': 'report', 'tg_hot_log': 'breaking', 'tg_viral_log': 'breaking', 'tg_sent_log': 'breaking',
        'tg_gn_log': 'post', 'tg_storyline_log': 'post', 'tg_forward_log': 'post'}
for key, kind in KIND.items():
    for e in (kv(key) or []):
        if not isinstance(e, dict): continue
        sent = e.get('sent')
        if isinstance(sent, dict):
            for ch, v in sent.items():
                m = re.match(r'^(\d+)\s*\(', str(v))
                if m: tg(e.get('at'), ch, m.group(1), kind, e.get('text') or e.get('headline'))
        elif e.get('ok') and e.get('message_id'):
            tg(e.get('at'), e.get('channel'), e.get('message_id'), kind, e.get('headline'))
ids = kv('tg_msg_ids') or {}
main = None
try:
    import yaml
    main = ((yaml.safe_load((root/'config/targets.yaml').read_text()) or {}).get('ai_news') or {}).get('tg_channel')
except Exception: pass
for it in rows("SELECT id, tg_posted_at, tg_message_id, headline, company FROM ai_news_items WHERE tg_message_id IS NOT NULL AND tg_message_id<>'' AND tg_posted_at<>'pending' AND tg_posted_at>=?", (since,)):
    title = (it['company'] + ' ' if it['company'] else '') + (it['headline'] or '')
    if main: tg(it['tg_posted_at'], main, it['tg_message_id'], 'breaking', title)
    for ch, mid in (ids.get(str(it['id'])) or {}).items(): tg(it['tg_posted_at'], ch, mid, 'breaking', title)
c.close()
print(json.dumps(out, ensure_ascii=False))
`;

/** Prints {"@channel": count} for each public channel it could ask; the token never leaves the script. */
export const SNS_SUBS_SCRIPT = String.raw`
import json, pathlib, re, sys, urllib.request
env = pathlib.Path(sys.argv[1])/'secrets/tg-dm.env'
token = None
try:
    for line in env.read_text().splitlines():
        m = re.match(r'\s*TELEGRAM_DM_BOT_TOKEN\s*=\s*(\S+)', line)
        if m: token = m.group(1).strip('"\'')
except OSError: pass
out = {}
for ch in sys.argv[2:]:
    if not token or not re.fullmatch(r'@[A-Za-z][A-Za-z0-9_]{3,}', ch): continue
    try:
        r = json.load(urllib.request.urlopen('https://api.telegram.org/bot%s/getChatMemberCount?chat_id=%s' % (token, ch), timeout=6))
        if r.get('ok') and isinstance(r.get('result'), int) and r['result'] >= 0: out[ch] = r['result']
    except Exception: pass
print(json.dumps(out))
`;

const count = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const str = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const orNull = (v: unknown): number | null => count(v) ? v : null;
const KINDS = new Set(['post', 'breaking', 'report']);

/** Whatever does not look like a record is dropped, so one odd row cannot hide the rest. */
export function parseSnsRaw(value: unknown): SnsRaw | null {
  if (!isObj(value) || !Array.isArray(value.xPosts) || !Array.isArray(value.tgPosts)) return null;
  const list = (v: unknown): Record<string, unknown>[] => Array.isArray(v) ? v.filter(isObj) : [];
  return {
    xPosts: list(value.xPosts).flatMap((p) => str(p.id) && /^\d+$/.test(p.id) && str(p.at) && KINDS.has(String(p.kind)) ? [{ id: p.id, at: p.at, kind: p.kind as SnsRaw['xPosts'][number]['kind'], text: typeof p.text === 'string' ? p.text : '', imp: orNull(p.imp), likes: orNull(p.likes), rt: orNull(p.rt), rep: orNull(p.rep) }] : []),
    replies: Array.isArray(value.replies) ? value.replies.filter(str) : [],
    tgPosts: list(value.tgPosts).flatMap((p) => str(p.id) && /^\d+$/.test(p.id) && str(p.at) && str(p.channel) && KINDS.has(String(p.kind)) ? [{ id: p.id, at: p.at, channel: p.channel, kind: p.kind as SnsRaw['tgPosts'][number]['kind'], text: typeof p.text === 'string' ? p.text : '' }] : []),
    followers: list(value.followers).flatMap((f) => str(f.day) && count(f.n) ? [{ day: f.day, n: f.n }] : []),
  };
}

const subsFile = (deps: HubDeps) => path.join(deps.home, '.config', 'deck', 'sns-subscribers.json');
async function loadSubs(deps: HubDeps): Promise<SnsSubSnap[]> {
  try {
    const parsed: unknown = JSON.parse((await deps.readText(subsFile(deps))) ?? '[]');
    return Array.isArray(parsed) ? parsed.flatMap((s) => isObj(s) && str(s.at) && str(s.channel) && count(s.count) ? [{ at: s.at, channel: s.channel, count: s.count }] : []) : [];
  } catch { return []; }
}
const subsInflight = new WeakMap<HubDeps, Promise<SnsSubSnap[]>>();
/** Asks Telegram now and appends to the history file. Never throws. */
export function refreshSubscribers(deps: HubDeps): Promise<SnsSubSnap[]> {
  const running = subsInflight.get(deps);
  if (running) return running;
  const task = (async () => {
    const saved = await loadSubs(deps);
    if (!deps.exec) return saved;
    const raw = await deps.exec('python3', ['-I', '-c', SNS_SUBS_SCRIPT, path.join(deps.home, 'yapping-bot'), ...SNS_CHANNELS], { timeoutMs: 9_000 });
    let got: unknown = null;
    try { got = raw ? JSON.parse(raw) : null; } catch { got = null; }
    if (!isObj(got)) return saved;
    const at = new Date(deps.now()).toISOString();
    const fresh = SNS_CHANNELS.flatMap((channel) => count(got[channel]) ? [{ at, channel, count: got[channel] as number }] : []);
    if (!fresh.length) return saved;
    const next = [...saved, ...fresh].slice(-SUB_KEEP);
    try {
      const file = subsFile(deps), tmp = `${file}.${process.pid}.tmp`;
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(tmp, JSON.stringify(next), { mode: 0o600 });
      await fs.rename(tmp, file);
    } catch { /* the counts still show this pass */ }
    return next;
  })().catch((): SnsSubSnap[] => []).finally(() => subsInflight.delete(deps));
  subsInflight.set(deps, task);
  return task;
}
/** The saved subscriber history. When the newest count is older than 30 minutes a refresh starts behind the pass; the page never waits for Telegram. */
export async function collectSubscribers(deps: HubDeps): Promise<SnsSubSnap[]> {
  const saved = await loadSubs(deps);
  const newest = saved.reduce((m, s) => Math.max(m, Date.parse(s.at) || 0), 0);
  if (deps.exec && deps.now() - newest >= SUB_EVERY_MS) void refreshSubscribers(deps);
  return saved;
}

const cache = new WeakMap<HubDeps, { at: number; raw: SnsRaw | null; reason: string | null }>();
async function readRaw(deps: HubDeps): Promise<{ raw: SnsRaw | null; reason: string | null }> {
  const saved = cache.get(deps);
  if (saved && deps.now() - saved.at < READ_CACHE_MS) return saved;
  let value: { raw: SnsRaw | null; reason: string | null };
  try {
    const out = await deps.exec?.('python3', ['-c', SNS_READ_SCRIPT, path.join(deps.home, 'yapping-bot'), String(deps.now()), String(DAYS)], { timeoutMs: 4_000 });
    const raw = out ? parseSnsRaw(JSON.parse(out)) : null;
    value = { raw, reason: raw ? null : '게시 기록을 읽지 못했어요' };
  } catch { value = { raw: null, reason: '게시 기록을 읽지 못했어요' }; }
  // A failed read keeps the last good one for a while, so one slow pass does not blank the page.
  const kept = !value.raw && saved?.raw && deps.now() - saved.at < 10 * 60_000 ? { raw: saved.raw, reason: null } : value;
  cache.set(deps, { at: deps.now(), ...kept });
  return kept;
}

export async function collectSns(deps: HubDeps, daily: YappingDaily): Promise<SnsPerformance> {
  const [{ raw, reason }, subs] = await Promise.all([readRaw(deps), collectSubscribers(deps)]);
  return buildSns({ raw, reason, subs, daily: daily.rows, now: deps.now() });
}
