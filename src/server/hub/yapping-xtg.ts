/**
 * Data for the 「X」 and 「Telegram」 tabs, read-only from the bot's own records (yb.db opened `mode=ro`, a fixed script, nothing written):
 * the bot's scored news (ai_news_items), its public-post watch ranking (rising_posts), the drafts / reply / job tables for "지금 작업 중",
 * and the per-lane Telegram logs (kv tg_*_log) that name every post that went to our channels and where it came from.
 * No new collector: forwarding of outside channels is switched off in the bot (targets.yaml tg_forward.enabled), so its log is old.
 */
import path from 'node:path';
import type { XtgData, XtgWatchPost, XtgWorkRow } from '../../shared/hub-types';
import { foldTg, koHeadline, koWhy, pickMustKnow, topicOf, watchKind, type XtgTgRaw } from '../../shared/xtg';
import { isObj, type HubDeps } from './shared';

const DAYS = 14;
const CACHE_MS = 30_000;
const DAY = 86_400_000;

export const XTG_READ_SCRIPT = String.raw`
import ast, html, json, pathlib, re, sqlite3, sys
from datetime import datetime, timedelta, timezone
root = pathlib.Path(sys.argv[1])
now = datetime.fromtimestamp(float(sys.argv[2])/1000, timezone(timedelta(hours=9)))
since = (now - timedelta(days=int(sys.argv[3]))).isoformat()
news_since = (now - timedelta(hours=72)).isoformat()
out = {'news': [], 'rising': [], 'risingAt': None, 'work': {}, 'tg': [], 'forwardOn': None}
c = sqlite3.connect((root/'data/yb.db').as_uri()+'?mode=ro', uri=True, timeout=.5)
c.row_factory = sqlite3.Row
c.execute('PRAGMA query_only=ON')
def rows(sql, args=()): return [dict(r) for r in c.execute(sql, args)]
def kv(key):
    r = c.execute('SELECT value FROM kv WHERE key=?', (key,)).fetchone()
    try: return json.loads(r[0]) if r else None
    except Exception: return None
def clean(t, n=240):
    t = html.unescape(re.sub(r'<[^>]+>', '', str(t or '')))
    t = re.sub(r'\s+', ' ', t).strip()
    return t[:n]
def first_line(t, n=140):
    t = html.unescape(re.sub(r'<br\s*/?>', '\n', str(t or '')))
    for ln in re.sub(r'<[^>]+>', '', t).split('\n'):
        ln = re.sub(r'\s+', ' ', ln).strip()
        if ln: return ln[:n]
    return ''
for r in rows("SELECT id, created_at, company, headline, x_text, tg_text, link, sources, score, importance, minor FROM ai_news_items WHERE created_at>=? AND minor=0 AND link<>'' ORDER BY created_at DESC LIMIT 200", (news_since,)):
    try: src = json.loads(r['sources'] or '[]')
    except Exception: src = []
    first = (src[0] if src else {}) or {}
    out['news'].append({'id': str(r['id']), 'at': r['created_at'], 'company': r['company'], 'headline': clean(r['headline'], 160), 'why': clean(r['x_text'], 200), 'tgText': str(r['tg_text'] or '')[:800], 'link': r['link'],
        'from': first.get('from'), 'official': any(s.get('kind') in ('x_official', 'official', 'official_page') for s in src), 'sources': len(src), 'score': r['score'], 'importance': r['importance']})
rp = rows("SELECT rank, post_id, author, followers, text, url, views, velocity_vph, age_h, topic, generated_at FROM rising_posts ORDER BY rank LIMIT 60")
out['rising'] = [{'id': r['post_id'], 'author': r['author'], 'text': clean(r['text'], 280), 'url': r['url'], 'views': r['views'], 'vph': r['velocity_vph'], 'age': r['age_h'], 'topic': r['topic']} for r in rp]
out['risingAt'] = rp[0]['generated_at'] if rp else None
w = out['work']
d = rows("SELECT status, COUNT(*) n FROM post_drafts WHERE created_at>=? GROUP BY status", ((now - timedelta(days=3)).isoformat(),))
w['drafts'] = {r['status']: r['n'] for r in d}
w['repliesTodo'] = (c.execute("SELECT COUNT(*) FROM reply_items WHERE status='todo'").fetchone() or [0])[0]
w['postedToday'] = (c.execute("SELECT COUNT(*) FROM post_drafts WHERE status='posted' AND posted_at>=?", (now.replace(hour=0, minute=0, second=0, microsecond=0).isoformat(),)).fetchone() or [0])[0]
jobs = {}
for r in rows("SELECT job, started, finished, ok, summary FROM job_runs WHERE job IN ('news','rising','inbox_ingest','reply_drafts','tg_forward') AND id IN (SELECT MAX(id) FROM job_runs WHERE job IN ('news','rising','inbox_ingest','reply_drafts','tg_forward') GROUP BY job)"):
    try: s = ast.literal_eval(r['summary']) if r['summary'] else {}
    except Exception: s = {}
    if not isinstance(s, dict): s = {}
    jobs[r['job']] = {'at': r['finished'] or r['started'], 'ok': bool(r['ok']), 'new': s.get('rss_new'), 'summarized': s.get('summarized'), 'ranked': s.get('ranked')}
w['jobs'] = jobs
try:
    import yaml
    out['forwardOn'] = bool(((yaml.safe_load((root/'config/targets.yaml').read_text()) or {}).get('tg_forward') or {}).get('enabled'))
except Exception: pass
def author_of(u):
    m = re.search(r'(?:x|twitter)\.com/([A-Za-z0-9_]+)/status', str(u or ''))
    return '@' + m.group(1) if m else None
def ours(sent):
    res = []
    if isinstance(sent, dict):
        for ch, v in sent.items():
            m = re.match(r'^(\d+)\s*\(', str(v))
            if m and re.fullmatch(r'@[A-Za-z][A-Za-z0-9_]{3,}', str(ch)): res.append({'channel': ch, 'id': m.group(1)})
    return res
def add(lane, e, source, title, href, topic, forwarded=False, sent=None):
    if not e.get('at') or str(e['at']) < since or not title: return
    out['tg'].append({'id': lane + ':' + str(e.get('ref') or e.get('url') or e['at']), 'at': e['at'], 'lane': lane, 'source': source, 'title': title, 'href': href, 'ours': ours(sent if sent is not None else e.get('sent')), 'topic': topic if topic is not None else e.get('topic'), 'forwarded': forwarded})
for e in kv('tg_forward_log') or []: add('forward', e, '@' + str(e.get('channel_src')), first_line(e.get('text')), e.get('url'), e.get('topic'), True)
for e in kv('tg_gn_log') or []: add('geeknews', e, '긱뉴스', first_line(e.get('text')), e.get('orig') or e.get('url'), e.get('topic'))
for e in kv('tg_report_log') or []: add('report', e, re.split(r'\s[–—|-]\s', str(e.get('source') or '리포트'))[0], first_line(e.get('text')), e.get('url'), e.get('topic'))
for e in kv('tg_hot_log') or []: add('hot', e, author_of(e.get('quote_url')) or '속보 감시', first_line(e.get('text')), e.get('quote_url'), e.get('topic'))
for e in kv('tg_viral_log') or []: add('viral', e, author_of(e.get('url')) or '화제 글', first_line(e.get('headline') or e.get('text')), e.get('url'), e.get('topic'))
for e in kv('tg_storyline_log') or []: add('storyline', e, author_of(e.get('url')) or '@' + str(e.get('subject')), first_line(e.get('text')), e.get('url'), e.get('topic'))
for e in kv('tg_daily_log') or []: add('daily', e, 'AI 뉴스 데일리', first_line(e.get('text')), None, e.get('topic'))
for e in kv('tg_sent_log') or []:
    if e.get('ok') and e.get('headline') and e.get('lane') not in ('viral',):
        sent = {e['channel']: str(e.get('message_id')) + ' (sent)'} if e.get('message_id') else {}
        host = re.sub(r'^www\.', '', (re.search(r'//([^/]+)', str(e.get('url') or '')) or [0, ''])[1])
        add(str(e.get('lane') or 'breaking'), e, {'binance.com': 'Binance 공지'}.get(host) or author_of(e.get('url')) or host or '속보', e['headline'], e.get('url'), e.get('topic'), False, sent)
main = None
try: main = ((yaml.safe_load((root/'config/targets.yaml').read_text()) or {}).get('ai_news') or {}).get('tg_channel')
except Exception: pass
for r in rows("SELECT id, created_at, tg_posted_at, tg_message_id, headline, link, sources, company FROM ai_news_items WHERE tg_message_id IS NOT NULL AND tg_message_id<>'' AND tg_posted_at<>'pending' AND tg_posted_at>=?", (since,)):
    try: src = (json.loads(r['sources'] or '[]') or [{}])[0] or {}
    except Exception: src = {}
    add('ai_news', {'at': r['tg_posted_at'], 'ref': 'ai:' + str(r['id'])}, ('@' + src['from']) if src.get('from') else (r['company'] or 'AI 뉴스'), clean(r['headline'], 140), r['link'], 'ai', False, {main: r['tg_message_id'] + ' (ai)'} if main else {})
c.close()
print(json.dumps(out, ensure_ascii=False))
`;

const str = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const num = (v: unknown): number | null => typeof v === 'number' && Number.isFinite(v) ? v : null;
const list = (v: unknown): Record<string, unknown>[] => Array.isArray(v) ? v.filter(isObj) : [];
const httpUrl = (v: unknown): string | null => { if (!str(v)) return null; try { const u = new URL(v); return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null; } catch { return null; } };

/** Whatever does not look like a record is dropped, so one odd row cannot hide the rest. */
export function parseXtg(value: unknown, now: number): XtgData | null {
  if (!isObj(value)) return null;
  const newsRows = list(value.news).flatMap((r) => {
    const href = httpUrl(r.link);
    if (!str(r.id) || !str(r.at) || !str(r.headline) || !href) return [];
    const from = str(r.from) ? `@${r.from.replace(/^@/, '')}` : str(r.company) ? r.company : '출처 미확인';
    const n = num(r.sources) ?? 0;
    const proof = [r.official === true ? '공식 발표' : null, n > 1 ? `${n}곳 확인` : null].filter(Boolean).join(' · ') || '단일 출처';
    const tgText = str(r.tgText) ? r.tgText : null;
    return [{ id: r.id, headline: koHeadline(r.headline, tgText), why: koWhy(str(r.why) ? r.why : null, tgText), source: from, at: r.at, href, importance: num(r.importance), proof, score: num(r.score) }];
  }).filter((r) => (r.importance ?? 0) >= 4);
  const risingAt = str(value.risingAt) ? value.risingAt : null;
  const watch: XtgWatchPost[] = list(value.rising).flatMap((r) => {
    const href = httpUrl(r.url);
    if (!str(r.id) || !str(r.author) || !str(r.text) || !href) return [];
    const age = num(r.age);
    const posted = risingAt && age !== null ? new Date(Date.parse(risingAt) - age * 3_600_000).toISOString() : null;
    return [{ id: r.id, author: `@${r.author.replace(/^@/, '')}`, text: r.text, href, at: posted, kind: watchKind(String(r.topic ?? ''), r.text), views: num(r.views), perHour: num(r.vph) }];
  });
  const work = isObj(value.work) ? value.work : {};
  const jobs = isObj(work.jobs) ? work.jobs : {};
  const job = (k: string) => (isObj(jobs[k]) ? jobs[k] : null) as Record<string, unknown> | null;
  const drafts = isObj(work.drafts) ? work.drafts : {};
  const rows: XtgWorkRow[] = [];
  const nd = num(drafts.draft), nr = num(drafts.lane_ready);
  rows.push({ label: '게시 준비', state: nd === null && nr === null ? '기록을 읽지 못했어요' : `초안 ${nd ?? 0}개 · 게시 직전 ${nr ?? 0}개 (최근 3일)`, at: null });
  const todo = num(work.repliesTodo);
  rows.push({ label: '답글 후보', state: todo === null ? '기록을 읽지 못했어요' : todo === 0 ? '대기 중인 후보 없음' : `손볼 후보 ${todo}개 대기`, at: null });
  const news = job('news'), rising = job('rising');
  rows.push({ label: '뉴스 수집·요약', state: news ? (news.ok ? `새 기사 ${num(news.new) ?? 0}건 · 요약 ${num(news.summarized) ?? 0}건` : '마지막 실행이 실패했어요') : '실행 기록 없음', at: news && str(news.at) ? news.at : null });
  rows.push({ label: '확산 글 스캔', state: rising ? (rising.ok ? `감시 글 ${num(rising.ranked) ?? 0}개 순위 매김` : '마지막 실행이 실패했어요') : '실행 기록 없음', at: rising && str(rising.at) ? rising.at : null });
  const tg = foldTg(list(value.tg).flatMap((r) => {
    if (!str(r.id) || !str(r.at) || !str(r.title) || !Number.isFinite(Date.parse(r.at)) || now - Date.parse(r.at) > DAYS * DAY + DAY) return [];
    const ours = list(r.ours).flatMap((o) => str(o.channel) && /^@[A-Za-z][A-Za-z0-9_]{3,}$/.test(o.channel) && str(o.id) && /^\d+$/.test(o.id) ? [{ channel: o.channel, href: `https://t.me/${o.channel.slice(1)}/${o.id}` }] : []);
    return [{ id: r.id, at: r.at, lane: str(r.lane) ? r.lane : 'hot', source: str(r.source) ? r.source.replace(/^@+/, '@') : '출처 미확인', title: r.title, href: httpUrl(r.href), ours, topic: topicOf(r.topic), forwarded: r.forwarded === true } satisfies XtgTgRaw];
  }));
  const lastForward = tg.filter((i) => i.forwarded).map((i) => i.at).sort().at(-1) ?? null;
  return {
    ok: true, reason: null, asOf: new Date(now).toISOString(), scannedAt: risingAt,
    news: pickMustKnow(newsRows, 8), watch, work: rows, tg,
    forwardOn: typeof value.forwardOn === 'boolean' ? value.forwardOn : null, lastForwardAt: lastForward,
  };
}

const cache = new WeakMap<HubDeps, { at: number; data: XtgData | null }>();
export async function collectXtg(deps: HubDeps): Promise<XtgData> {
  const now = deps.now();
  const saved = cache.get(deps);
  if (saved?.data && now - saved.at < CACHE_MS) return saved.data;
  let data: XtgData | null = null;
  try {
    const out = await deps.exec?.('python3', ['-I', '-c', XTG_READ_SCRIPT, path.join(deps.home, 'yapping-bot'), String(now), String(DAYS)], { timeoutMs: 4_000 });
    data = out ? parseXtg(JSON.parse(out), now) : null;
  } catch { data = null; }
  if (data) { cache.set(deps, { at: now, data }); return data; }
  // A failed read keeps the last good one for a while, so one slow pass does not blank the page.
  if (saved?.data && now - saved.at < 10 * 60_000) return saved.data;
  return { ok: false, reason: '운영 기록을 읽지 못했어요', asOf: new Date(now).toISOString(), scannedAt: null, news: [], watch: [], work: [], tg: [], forwardOn: null, lastForwardAt: null };
}
