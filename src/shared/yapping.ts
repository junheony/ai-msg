import type { HubSource, YappingDailyRow } from './hub-types';

/** The tab's display name (rail, mode card, page); renaming the tab is this one line. Ids, routes and test ids stay `yapping`. */
export const YAPPING_TAB_LABEL = 'SNS 성과';

const DAY_MS = 86_400_000;
export const yappingDateKst = (now: number): string => new Date(now + 9 * 3_600_000).toISOString().slice(0, 10);

export type YappingDailyPoint = Omit<YappingDailyRow, 'views' | 'posts'> & { views: number | null; posts: number | null };
/** Include missing calendar dates explicitly so chart lines cannot bridge absent observations. */
export function yappingDailyWindow(rows: YappingDailyRow[], now: number, days = 30): YappingDailyPoint[] {
  const byDate = new Map(rows.map(row => [row.date, row]));
  return Array.from({ length: days }, (_, index) => {
    const date = yappingDateKst(now - (days - 1 - index) * DAY_MS);
    return byDate.get(date) ?? { date, followers: null, following: null, views: null, posts: null };
  });
}

/** Exact calendar comparisons: a missing day or null observation never becomes zero. */
export function yappingDailyDeltas(rows: YappingDailyRow[], now: number) {
  const date = yappingDateKst(now);
  const byDate = new Map(rows.map(row => [row.date, row]));
  const current = byDate.get(date);
  const difference = (field: 'followers' | 'views', days: number): number | null => {
    const previous = byDate.get(yappingDateKst(now - days * DAY_MS));
    const a = current?.[field], b = previous?.[field];
    return a == null || b == null ? null : a - b;
  };
  return { date, followers: { day: difference('followers', 1), week: difference('followers', 7) }, views: { day: difference('views', 1), week: difference('views', 7) } };
}
/** Only public X post permalinks; discard tracking queries and fragments. */
export function risingPostUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !/^https:\/\/(?:x|twitter)\.com\/(?:[A-Za-z0-9_]{1,15}\/status|i\/web\/status)\/\d+\/?(?:[?#].*)?$/.test(value)) return null;
  const url = new URL(value);
  return `${url.origin}${url.pathname.replace(/\/$/, '')}`;
}
/** One summary in the collapsed source panel, including old-server API failures; the hub summary is named when it is the gap. */
/** Owner-facing names for the 소스 상태 panel; the server keeps its own names for logs and the summary line. */
const SOURCE_LABEL: Record<string, string> = {
  '/api/hub_summary': 'SNS 성과 요약', '/api/tg_status': '텔레그램 발송 상태', '/api/rising': 'Rising 피드', '/api/metrics/daily': '일별 지표', systemd: 'SNS 성과 서비스',
};
export const yappingSourceLabel = (name: string): string => SOURCE_LABEL[name] ?? (name.startsWith('/') ? 'SNS 성과 데이터' : name);
/** A source error without transport codes (HTTP 404, …); the plain reason already says what it means. */
export const yappingSourceError = (error: string | undefined): string => (error ?? '').replace(/\s*·\s*HTTP \d{3}$/, '').replace(/^HTTP \d{3}$/, '응답 오류').trim() || '확인 필요';

export function yappingSourceSummary(sources: HubSource[]): string {
  const summary = sources.find((s) => s.name === '/api/hub_summary' && !s.ok);
  const rest = sources.filter((s) => s !== summary && !s.ok);
  if (summary) {
    const head = /시간 초과|응답 느림/.test(summary.error ?? '') ? 'SNS 성과 요약 API 응답 느림' : /404|대기 중/.test(summary.error ?? '') ? 'SNS 성과 요약 API 대기 중' : 'SNS 성과 요약 API 확인 필요';
    return rest.length ? `${head} · 그 외 소스 확인 필요 (${rest.length}/${sources.length - 1})` : `${head} · 나머지 소스 연결됨`;
  }
  const api = sources.filter((s) => s.name.startsWith('/api/'));
  const slow = api.filter((s) => !s.ok && /시간 초과|timeout/i.test(s.error ?? ''));
  if (slow.length) return `SNS 성과 API 응답 느림 (${slow.length}/${api.length})`;
  const failed = sources.filter((s) => !s.ok);
  if (failed.length) return `소스 확인 필요 (${failed.length}/${sources.length})`;
  return sources.some((s) => s.name === '/api/hub_summary') ? 'SNS 성과 요약 API · 로컬 운영 기록 연결됨' : '로컬 운영 기록 연결됨';
}

const WORDS: Record<string, string> = {
  skip: '건너뜀', skipped: '건너뜀', reason: '사유', 'outside window': '운영 시간 밖', unchanged: '변화 없음', summarized: '요약', archived: '보관',
  posted: '게시', candidates: '후보', checked: '확인', usernames: '계정', queries: '검색', 'paid X API reads off': '유료 X API 읽기 꺼짐',
  error: '오류', errors: '오류', sent: '보냄', dropped: '버림', kept: '유지', new: '새 항목', files: '파일', posts: '글', users: '계정', cards: '카드',
  gathered: '수집', ranked: '순위 집계', feed_items: '피드 항목', pool: '후보', enabled: '켜짐', news_new: '새 뉴스', news_eligible: '쓸 만한 뉴스',
  rss_seen: '읽은 RSS', rss_new: '새 RSS', yap_drafted: '초안', replies_refreshed: '답글 지표 갱신', self_replies: '내 답글', matched: '매칭',
  with_metrics: '지표 있음', cards_done: '완료 카드', cards_boosted: '부스트 카드', n_posts: '글', n_subjects: '주제', follow_candidates: '팔로우 후보',
  self_posts: '내 글', bad_lines: '깨진 줄', added: '추가', updated: '갱신', top: '1위', fxembed: '임베드 지표', would_send: '보낼 예정', trigger: '실행',
  schedule: '예약', manual: '수동', tried: '시도', by_kind: '종류별', feed: '피드', card_obs: '카드 관측', summarized_count: '요약',
};
const word = (w: string) => WORDS[w] ?? w.replace(/_/g, ' ');
/** Only facts the page can say in Korean: an unknown English key or value is left out, not shown raw. */
const sayable = (w: string) => w in WORDS || /[가-힯]/.test(w);
type Py = string | number | boolean | null | Py[] | { [k: string]: Py };
/**
 * The subset of Python repr the bot writes (dict, list, str, number, True/False/None). The bot cuts long summaries, so a
 * top-level dict keeps the entries read before the cut; anything else that does not parse throws.
 */
function pyLiteral(text: string): Py {
  let i = 0;
  const ws = () => { while (/\s/.test(text[i] ?? '')) i++; };
  const value = (top = false): Py => {
    ws();
    const c = text[i];
    if (c === '{' || c === '[') {
      const close = c === '{' ? '}' : ']'; i++;
      const out: Py[] = []; const dict: Record<string, Py> = {};
      ws();
      while (text[i] !== close) {
        if (i >= text.length) { if (top && c === '{') return dict; throw new Error('cut'); }
        try {
          const v = value(); ws();
          if (c === '{') { if (text[i++] !== ':') throw new Error('colon'); const item = value(); dict[String(v)] = item; } else out.push(v);
        } catch (e) { if (top && c === '{') return dict; throw e; }
        ws(); if (text[i] === ',') { i++; ws(); }
      }
      i++;
      return c === '{' ? dict : out;
    }
    if (c === "'" || c === '"') { const end = text.indexOf(c, i + 1); if (end < 0) throw new Error('cut'); const s = text.slice(i + 1, end); i = end + 1; return s; }
    const m = /^(True|False|None|-?\d+(?:\.\d+)?)/.exec(text.slice(i));
    if (!m) throw new Error('token');
    i += m[0].length;
    return m[0] === 'True' ? true : m[0] === 'False' ? false : m[0] === 'None' ? null : Number(m[0]);
  };
  return value(true);
}
/** Up to three top-level facts that read as words or counts; ids, paths, links and nested dumps never show. */
function jobFacts(parsed: Record<string, unknown>): string {
  const facts: string[] = [];
  for (const [k, v] of Object.entries(parsed)) {
    if (facts.length >= 3) break;
    if (!sayable(k) || k === 'ok' || k === 'id' || k === 'at' || k === 'ms' || /_id$|_at$|^rc$|^out$|^plan$/.test(k)) continue;
    if (typeof v === 'number' && Number.isFinite(v)) facts.push(`${word(k)} ${v.toLocaleString('ko-KR')}`);
    else if (typeof v === 'boolean') facts.push(k === 'enabled' ? (v ? '켜짐' : '꺼짐') : `${word(k)} ${v ? '예' : '아니오'}`);
    else if (v === null) facts.push(`${word(k)} 없음`);
    else if (Array.isArray(v)) facts.push(`${word(k)} ${v.length ? `${v.length}건` : '없음'}`);
    else if (typeof v === 'string' && v.length <= 32 && sayable(v) && !/[/\\]|https?:/.test(v)) facts.push(`${word(k)} ${word(v)}`);
  }
  return facts.join(' · ');
}
/**
 * A job's summary as one short plain line: {usernames: 80, queries: 17} → "계정 80 · 검색 17". The bot's parsed
 * `summary_json` wins; without it the Python-repr text is read, and a plain sentence is cut short. Braces never show.
 */
export function yappingJobSummary(raw: string, json?: unknown): string {
  if (json !== null && typeof json === 'object' && !Array.isArray(json)) return jobFacts(json as Record<string, unknown>);
  if (typeof json === 'number' && Number.isFinite(json)) return `${json.toLocaleString('ko-KR')}건`;
  const text = raw.replace(/\s+/g, ' ').trim();
  if (!text) return '';
  if (/^-?\d+$/.test(text)) return `${Number(text).toLocaleString('ko-KR')}건`;
  let parsed: Py;
  try { parsed = pyLiteral(text); } catch { return /^[{[]/.test(text) ? '' : text.length > 50 ? `${text.slice(0, 49)}…` : text; }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return '';
  return jobFacts(parsed);
}

const JOBS: Record<string, string> = {
  following_file: '팔로잉 파일 읽기', following_refresh: '팔로잉 목록 갱신', inbox_targets: '답글 대상 불러오기', import_static_queue: '고정 대기열 가져오기',
  tg_engage: '텔레그램 반응 확인', tg_report: '텔레그램 리포트', tg_macro: '텔레그램 매크로 소식', news_summarize: '뉴스 요약', news_fetch: '뉴스 수집',
  inbox_ingest: '받은 글 정리', tg_queue: '텔레그램 대기열', binance_ann: '바이낸스 공지 확인', tg_engage_draft: '텔레그램 반응 초안', ai_news: 'AI 뉴스 수집',
  reply_drafts: '답글 초안', expire: '오래된 항목 정리', lane_posts: '게시 계획 실행', tg_geeknews: '긱뉴스 소식', reply_feedback_match: '답글 성과 매칭',
  static_export: '확장 대기열 내보내기', tg_weekly: '주간 텔레그램', tg_storyline: '스토리라인 추적', tg_forward: '텔레그램 전달', tg_trends: '트렌드 확인',
  news: '뉴스 수집', compose: '글 작성', metrics_posts: '게시 지표 수집',
  reply_auto: '자동 답글', replies_auto: '자동 답글', breaking: '속보 확인', qt_auto: '인용 게시', metrics: '지표 수집', rising: 'Rising 집계', watchdog: '상태 감시',
};
/** "startup:inbox_targets" → "시작 · 답글 대상 불러오기"; unknown names lose their underscores, not their meaning. */
export function yappingJobLabel(name: string): string {
  const startup = name.startsWith('startup:');
  const base = startup ? name.slice(8) : name;
  const label = JOBS[base] ?? base.replace(/[_:]+/g, ' ').trim();
  return startup ? `시작 · ${label}` : label;
}

const ENTITY: Record<string, string> = { openai: 'OpenAI', binance: 'Binance', google: 'Google', anthropic: 'Anthropic', hyperliquid: 'Hyperliquid', solana: 'Solana', cursor: 'Cursor', bitcoin: 'Bitcoin', ethereum: 'Ethereum', coinbase: 'Coinbase', upbit: 'Upbit', bithumb: 'Bithumb', nvidia: 'NVIDIA', xai: 'xAI', meta: 'Meta', microsoft: 'Microsoft' };
const EVENT: Record<string, string> = { launch: '출시', update: '업데이트', hack: '해킹', pricing: '가격', regulation: '규제', listing: '상장', delisting: '상장 폐지', outage: '장애', funding: '투자 유치', partnership: '제휴', acquisition: '인수', lawsuit: '소송', exploit: '공격', airdrop: '에어드랍', etf: 'ETF', earnings: '실적' };
/** Breaking topic key "binance:hack" → "Binance 해킹". */
export function yappingTopicLabel(key: string): string {
  const [who = '', what = ''] = key.split(':');
  const name = ENTITY[who.toLowerCase()] ?? (who ? who[0]!.toUpperCase() + who.slice(1) : '');
  const event = EVENT[what.toLowerCase()] ?? what.replace(/_/g, ' ');
  return [name, event].filter(Boolean).join(' ');
}
const RISING_TOPIC: Record<string, string> = { ai: 'AI', crypto: '크립토', macro: '매크로', dev: '개발 도구', devtools: '개발 도구', stocks: '주식', politics: '정치', tech: '테크' };
/** Rising topic chips in owner words; already-Korean or unknown topics pass through. */
export const yappingRisingTopic = (topic: string): string => RISING_TOPIC[topic.toLowerCase()] ?? topic;
