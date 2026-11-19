/**
 * QUANT job cards in the owner's words (owner 2026-11-11: "카드 제목은 잡 ID 대신 쉬운 한국어 제목", "근거 경로는 접기/툴팁에만").
 * Each job of the agent feed becomes: a plain title, what it checked, the conclusion in one word (찾음 · 못 찾음 · 통과 ·
 * 실패 · 일부만 · 막힘 · 진행 중) and one line, the key numbers with their units, which strategy, and what to do next.
 * Everything is read from the feed and the job's own REPORT (bounded, never executed) by rule — no model. A title, once
 * made, is kept in `~/.msg/quant-card-titles.json` so a later rule change never renames a card the owner already knows.
 * Agent tokens (job folders, file names, identifiers, "REPORT 첫 문장 인용") never reach a visible line; the raw name,
 * the evidence path and the status/account basis go to the card's folded 근거.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { isAgentText, scrubAgent } from '../../shared/human-text';

export type Conclusion = '찾음' | '못 찾음' | '통과' | '실패' | '일부만' | '막힘' | '진행 중' | '완료' | '폐기됨';
export const CONCLUSION_TONE: Record<Conclusion, 'ok' | 'warn' | 'bad' | 'info'> = { 찾음: 'ok', 통과: 'ok', '못 찾음': 'warn', 일부만: 'warn', 실패: 'bad', 막힘: 'bad', '진행 중': 'info', 완료: 'info', 폐기됨: 'bad' };

/** `curated` = what the registry's own hand-written line says (title, numbers, next step, owner decision, strategy): it wins over anything read out of a REPORT. */
export interface Curated { title?: string; numbers?: string[]; next?: string; decide?: string; strategy?: string }
export interface PlainInput { id: string; name: string; status: '진행중' | '완료' | '실패'; statusBasis: string; what: string; result: string; curated?: Curated }
export interface PlainJob { title: string; checked: string; conclusion: Conclusion; line: string | null; numbers: string[]; strategy: string | null; next: string | null; decide: string | null }

/** A name a person cannot read as a title: a job id, a folder slug, a date stamp, English. */
export const isIdLike = (name: string): boolean => /\d{8}/.test(name) || /^[\w.-]+$/.test(name.trim()) || isAgentText(name);

/** Job-name words → Korean. A name with a word not here gets no rule title (the REPORT heading is used instead). */
const WORD: Record<string, string> = {
  ioc: 'IOC', trigger: '발사 규칙', triggers: '발사 규칙', bt: '백테스트', backtest: '백테스트', cost: '원가', basis: '', costbasis: '원가',
  analysis: '분석', paper: '페이퍼', verify: '검증', hold: '보유', criteria: '기준', crime: '크라임', basket: '바스켓', realopp: '실제 기회',
  inv: '재고', gap: '갭', g1: 'G1', g2: 'G2', orderbook: '호가', taker: '시장가', follow: '추종', next: '후속', split: '분할', msg: 'MSG',
  cards: '카드', plain: '쉬운말', precrime: '크라임 전조', live: '실시간', check: '점검', audit: '감사', research: '연구', fix: '수정',
};
/** Words that only say where the job came from. */
const DROP = new Set(['quant', 'job', 'run', 'claude', 'codex', 'opus', 'sonnet', 'haiku', 'a', 'b', 'c']);

/** `20261110-1-2-ioc-cost-basis-analysis-quant` → `빗썸 IOC 원가 분석`; null when a word is unknown. */
export function ruleTitle(name: string): string | null {
  const words = name.toLowerCase().split(/[-_\s]+/).filter((w) => w && !/^\d+$/.test(w) && !DROP.has(w));
  if (!words.length || words.some((w) => !(w in WORD))) return null;
  const ko = [...new Set(words.map((w) => WORD[w]!).filter(Boolean))];
  if (!ko.length) return null;
  let t = ko.join(' ');
  if (/^원가$|원가$/.test(t) && !ko.includes('분석')) t += ' 분석';
  // the friend's IOC orders are Bithumb's (every IOC study on this server is the Bithumb taker)
  if (ko.includes('IOC') && !/빗썸|업비트|OKX|바이낸스/.test(t)) t = `빗썸 ${t}`;
  return t;
}

/** A REPORT's first heading without the job id it often carries (`… — ioc-trigger-20261110`, `(paper-verify-20261110)`). */
export function headingTitle(report: string | null): string | null {
  const h = report?.split('\n').map((l) => l.trim()).find((l) => /^#\s/.test(l));
  if (!h) return null;
  const t = h.replace(/^#+\s*/, '').replace(/\s*[—–-]\s*[\w.-]*\d{8}[\w.-]*\s*$/, '').replace(/\s*\([^()]*\d{8}[^()]*\)/g, '').replace(/\bREPORT\b/g, '').trim();
  return scrubAgent(t);
}

/** `REPORT 첫 문장 인용 — …`, `결론:`, markdown → the sentence alone. */
const unquote = (s: string): string => s.replace(/^REPORT 첫 문장 인용\s*[—–-]\s*/, '').replace(/\*\*|`/g, '').replace(/^\s*(?:결론|요약|판정)\s*[:：]\s*/, '').trim();
/** Identifiers a person does not read: `PS_ALL_ASK`, `causal_hs_n4_v3`, backticked code. */
const dropIds = (s: string): string => s.replace(/`[^`]*\.(?:py|json|txt|md|csv|parquet|pkl|npz|log|sh|ts)`|[\w./~{},-]*\.(?:py|json|txt|md|csv|parquet|pkl|npz|log|sh|ts)\b/g, '파일').replace(/`[^`]*`/g, '').replace(/\b[A-Za-z]+[A-Za-z0-9]*(?:_[A-Za-z0-9]+){1,}\b/g, '').replace(/\b(?:sha256\s*)?[0-9a-f]{12,}\b…?/gi, '').replace(/\bSTATUS:\s*(?:DONE|BLOCKED|FAILED)?\s*/g, '').replace(/\s{2,}/g, ' ').trim();
/** The first sentence: ends at . ! ? followed by a space (not the dot of 2.13%), or a Korean sentence ending; a cut that leaves a stub keeps the line. */
const firstSentence = (s: string, max = 150): string => {
  const m = /^(.+?(?:[!?。]|\.(?=\s|$))|.+?(?:니다|어요|아요|습니다)(?=[\s.,]|$))/.exec(s);
  let t = (m?.[1] ?? s).trim();
  if (t.length < 12 && s.length > t.length) t = s.trim();
  t = t.replace(/[\s,·:]+\.?$/, '').replace(/,\.$/, '.');
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};
const tidy = (s: string): string => s.replace(/\s+([:,)])/g, '$1').replace(/\b([PR])\s*\.(\d)/g, '$1 .$2').replace(/^\d+\.\s+/, '').replace(/\s{2,}/g, ' ').trim();
const plain = (s: string | null | undefined): string | null => { const t = s ? scrubAgent(dropIds(unquote(s))) : null; return t ? tidy(t) : null; };
const hangul = (s: string): number => (s.match(/[가-힣]/g) ?? []).length;

/** The conclusion word: the feed's status first (running, failed), then the words of the result and the REPORT. */
const VERDICTS: [RegExp, Conclusion][] = [
  [/NOT[\s_-]*FOUND|못\s*찾|FOUND\s*실패/i, '못 찾음'], [/\bFOUND|찾음/, '찾음'], [/\bPARTIAL\b|일부만/i, '일부만'], [/\bBLOCKED\b/i, '막힘'],
  [/\bFAIL(?:ED)?\b|실패|불통과|NO-GO|\bDROP\b|손실입니다/i, '실패'], [/\bPASS(?:ED)?\b|통과/i, '통과'],
];
/** The verdict said first in a text (`파동 NOT FOUND · 제외 예측 FOUND` → 못 찾음); null when it says none. */
/** `BLOCKED 아님`, `실패 없음`, `막힘이 아닙니다`: a verdict word the text denies is not the verdict. */
const NEGATED = /(?:NOT[\s_-]*FOUND|BLOCKED|FAIL(?:ED)?|PASS(?:ED)?|FOUND|막힘|실패|불통과|통과|못\s*찾음|찾음)\s*(?:\*\*|`|")?\s*(?:이|은|는|가)?\s*(?:아님|아닙니다|아니다|아니며|아니고|없음|없습니다|없었|아니었)/gi;
function firstVerdict(t0: string, reportLine = false): Conclusion | null {
  const t = t0.replace(NEGATED, ' ');
  if (reportLine && !/못\s*(?:찾|발견)|발견하지|발견되지/.test(t)) { const f = /발견/.exec(t); const w = firstVerdictWords(t); if (f && (!w || f.index < w.at)) return '찾음'; return w?.c ?? null; }
  return firstVerdictWords(t)?.c ?? null;
}
function firstVerdictWords(t: string): { at: number; c: Conclusion } | null {
  let best: { at: number; c: Conclusion } | null = null;
  for (const [re, c] of VERDICTS) { const m = re.exec(t); if (m && (!best || m.index < best.at)) best = { at: m.index, c }; }
  return best;
}
/** The conclusion word: the feed's status (running, failed), then the result line, then the REPORT's own 판정/결론/STATUS lines. */
export function conclusionOf(j: PlainInput, report: string | null): Conclusion {
  if (j.status === '진행중') return '진행 중';
  if (j.status === '실패') return /BLOCKED|막힘/i.test(`${j.statusBasis}\n${j.result}`) ? '막힘' : '실패';
  const said = firstVerdict(unquote(j.result));
  if (said) return said;
  // the 판정 line is the verdict; a 결론 line may only be a remark (`결론: BLOCKED 아님`), so it comes second
  const lines = (report ?? '').slice(0, 6000).split('\n').filter((l) => /^[\s>*-]*\**\s*(?:판정|결론|verdict|STATUS|최종)\s*\**\s*[:：]/i.test(l) && !/STATUS:\s*DONE\s*$/i.test(l));
  lines.sort((a, b) => Number(/판정|verdict/i.test(b.slice(0, 20))) - Number(/판정|verdict/i.test(a.slice(0, 20))));
  for (const l of lines) { const v = firstVerdict(l.replace(/STATUS:\s*DONE/i, ''), true); if (v) return v; }
  return '완료';
}

/** The REPORT's summary lines: the first section's bullets (or the top of the file). */
function summaryLines(report: string | null): string[] {
  if (!report) return [];
  const lines = report.split('\n');
  const start = lines.findIndex((l) => /^#{2,3}\s*.*(?:요약|결론|summary)/i.test(l));
  const from = start >= 0 ? start + 1 : 0;
  const out: string[] = [];
  for (let i = from; i < Math.min(lines.length, from + 60); i++) {
    const l = lines[i]!;
    if (i > from && /^#{1,3}\s/.test(l)) break;
    if (/^\s*(?:[-*]|\d+\.)\s+/.test(l) || (start < 0 && l.trim() && !/^[#|`]/.test(l.trim()))) out.push(l.replace(/^\s*(?:[-*]|\d+\.)\s+/, '').trim());
  }
  return out;
}

const NUM = /(?:\b[PR]\s*\.\d{2,4}\b)|(?:[+−-]?\d[\d,]*(?:\.\d+)?\s?(?:%|bp|만원|억|원|건|ms|초|종목|배|M\b|일))/;
const BANNED_STAT = /평균|중앙값|\bmean\b|\bmedian\b|\bavg\b/i;

/** Up to three short lines that carry a number with its unit (P/R, %, bp, 원, 건 …); none that says 평균/중앙값. */
export function keyNumbers(report: string | null, result: string): string[] {
  const out: string[] = [];
  // P/R scores and verdict lines first: they are the result; the rest is how it was measured
  const rank = (l: string): number => (/\b[PR]\s*\*{0,2}\s*\.\d/.test(l) ? 0 : /FOUND|통과|실패|PASS|FAIL/.test(l) ? 1 : 2);
  const lines = [...summaryLines(report), unquote(result)].map((l, i) => ({ l, i })).sort((a, b) => rank(a.l) - rank(b.l) || a.i - b.i).map((x) => x.l);
  for (const raw of lines) {
    if (out.length >= 3) break;
    if (BANNED_STAT.test(raw)) continue;
    const t = firstSentence(tidy(dropIds(raw.replace(/\*\*/g, '')).replace(/\s*\([^()]*\)/g, '').replace(/\s*→\s*/g, ' → ').replace(/^[:·,\s]+/, '')), 200);
    if (/^결론|^오너용/.test(t)) continue;
    if (/(?:면|로|서|은|는|을|를|와|과|도)$/.test(t)) continue; // a clause that stops before its point (`… 비교하면`)
    if (!NUM.test(t) || /\d{4}-\d{2}-\d{2}/.test(t) && !/[PR]\s*\.\d/.test(t)) continue;
    // a score line is short on words (`매도: P .185, R .310 → 찾음`): kept as is when it carries no agent token
    const clean = (isAgentText(t) ? scrubAgent(t) : t)?.replace(/\bNOT[\s_-]*FOUND\b/g, '못 찾음').replace(/\bFOUND\b/g, '찾음') ?? null;
    if (!clean || clean.length > 90) continue;
    if (!out.includes(clean)) out.push(clean);
  }
  return out;
}

const STRATEGY: [RegExp, string][] = [
  [/\bG2\b/, 'G2 (청산 60분판 모의 거래)'], [/\bG1\b|G0b/i, 'G1 (7일 모의 거래)'], [/HS[_\s]?N4/i, 'HS_N4 재현'], [/IOC|빗썸|bithumb/i, '빗썸 IOC'],
  [/크라임|crime|펌프/i, '크라임 감시'], [/\bSR\b|Trading ROOM|트레이딩룸/i, '트레이딩룸 SR'], [/OKX/, 'OKX'], [/업비트|upbit/i, '업비트'], [/MSG/, 'MSG 화면'],
];
/** Which strategy a job is about (at most two), from its name, what it did and its result. */
export function strategyOf(...texts: string[]): string | null {
  const t = texts.join('\n');
  const hit = STRATEGY.filter(([re]) => re.test(t)).map(([, s]) => s);
  return hit.length ? hit.slice(0, 2).join(' · ') : null;
}

/** The REPORT's own next step: the first line under a heading that says 다음/next. */
export function nextOf(report: string | null): string | null {
  if (!report) return null;
  const lines = report.split('\n');
  const at = lines.findIndex((l) => /^#{2,4}\s*.*(?:다음|next|권장|후속)/i.test(l));
  if (at < 0) return null;
  for (const l of lines.slice(at + 1, at + 15)) {
    if (/^#{1,4}\s/.test(l)) break;
    const t = plain(l.replace(/^\s*(?:[-*]|\d+\.)\s+/, ''));
    if (t && t.length >= 8 && hangul(t) >= 6 && !/^(?:완료|DONE)(?![\w가-힣])/i.test(t)) return firstSentence(t, 140); // an English line with a word or two of Korean, or a 'done' stamp is not a next step the owner can read
  }
  return null;
}

/** `REPORT_claude (SQL 집계 + 대시보드 대조)` → `SQL 집계 + 대시보드 대조`; `` `x` / (재실행) `` → `재실행`. */
function cleanTitle(name: string): string | null {
  let t = (scrubAgent(dropIds(name)) ?? '').replace(/^[\s/—–·:-]+|[\s/—–·:-]+$/g, '');
  const only = /^\(([^()]+)\)$/.exec(t); if (only) t = only[1]!;
  return t.length >= 3 ? t : null;
}
/** Next steps that are the owner's call (live orders, keys, deploys, installs): shown, never started from a button. */
export const OWNER_STEP = /승인|실거래|실주문|라이브|배포|머지|merge|키\b|API\s*키|삭제|설치|타이머|원장/i;

/** A lead-in label (`결론 한 줄.`, `무엇이 좋아졌나.`) is not part of the sentence; a real first sentence (ends 다/요) stays. */
const stripLabel = (s: string): string => s.replace(/^[^.!?:]{2,14}[.:]\s+(?=\S)/, (m) => (/(?:다|요)[.:]\s*$/.test(m) ? m : ''));
/** The verdict word the registry's line starts with (`찾음 — …`) comes off the sentence: the badge already says it. */
const unverdict = (s: string): string => s.replace(/^(?:찾음|못 찾음|통과|실패|일부만|막힘|완료)\s*[—–-]\s*/, '');
/** The REPORT's own `정하실 일:` line (none / the owner's call) — 없음 when it says 없음. */
export function decideOf(report: string | null): string | null {
  const l = (report ?? '').slice(0, 6000).split('\n').find((x) => /^[\s>*-]*\**\s*정하실 일\s*[:：]?\s*\**\s*[:：]?/.test(x) && /정하실 일/.test(x));
  if (!l) return null;
  const t = plain(l.replace(/^[\s>*-]*\**\s*정하실 일\s*[:：]?\s*\**\s*[:：]?\s*/, '').replace(/\*\*/g, '')) ?? '';
  if (!t) return null;
  return /^없음/.test(t) ? '없음' : firstSentence(t, 400);
}

/** No title anywhere: the first words of what the job did, so cards do not all read 「QUANT 연구 작업」. */
const shortWhat = (what: string): string | null => { const t = plain(what.replace(/^[^:：]{0,60}\)\s*[:：]\s*/, '')); if (!t || t === '요약 미작성' || hangul(t) < 4) return null; return t.length > 36 ? `${t.slice(0, 35).trimEnd()}…` : t; };

/** A title from the REPORT's first summary line: its first clause, short. */
const fromSummary = (report: string | null): string | null => { const l = summaryLines(report).map((x) => plain(stripLabel(x.replace(/\*\*/g, '')))).find((x) => !!x && hangul(x) >= 6); return l ? shortWhat(l.split(/[.,;—]|\s-\s/)[0]!) : null; };

/** One job in the owner's words. `report`: the job's REPORT text (bounded), null when there is none. */
export const GENERIC_TITLE = 'QUANT 연구 작업';

export function plainJob(j: PlainInput, report: string | null, saved?: string | null): PlainJob {
  const c = j.curated ?? {};
  if (saved === GENERIC_TITLE) saved = null; // the fallback was once saved for a job whose real title the rules can now find
  const named = !isIdLike(j.name) ? cleanTitle(j.name) : null;
  const title = c.title || saved || named || ruleTitle(j.name) || cleanTitle(headingTitle(report) ?? '') || cleanTitle(j.name) || shortWhat(j.what) || fromSummary(report) || GENERIC_TITLE;
  const checked = plain(j.what) ?? headingTitle(report) ?? title;
  const conclusion = conclusionOf(j, report);
  // a cut result (the feed keeps a limited length and ends it with …) is replaced by the REPORT's own first summary line
  const cut = /…$/.test(j.result.trim());
  let said = plain(cut ? summaryLines(report).map((l) => plain(stripLabel(l.replace(/\*\*/g, '')))).find((l) => !!l && hangul(l) >= 6) ?? j.result : unverdict(unquote(j.result)));
  // a result line that is only ids once they are dropped (`승인 대기: Z-…`) → the REPORT's first summary line
  if (said && hangul(said) < 6) said = plain(summaryLines(report).find((l) => hangul(l) >= 6) ?? '') || said;
  if (said) said = stripLabel(said);
  const line = said && !/^(?:REPORT 없이 종료|요약 미작성)/.test(said) && !(conclusion === '진행 중' && /^진행\s?중/.test(said)) ? (said.length <= 300 && !/…$/.test(said) ? said : firstSentence(said, 600)) : conclusion === '진행 중' ? '아직 끝나지 않음 — 끝나면 보고서에서 결론을 읽어 옵니다' : said;
  return {
    title: title.replace(/^QUANT\s*[|:·]\s*(?:QUANT\s*)?/, '').slice(0, 60), checked: firstSentence(checked, 160), conclusion, line,
    numbers: conclusion === '진행 중' ? [] : c.numbers?.length ? c.numbers : keyNumbers(report, j.result),
    strategy: c.strategy ?? strategyOf(j.name, j.what, j.result, report?.slice(0, 1500) ?? ''),
    next: conclusion === '진행 중' ? null : c.next ?? nextOf(report), decide: c.decide ?? decideOf(report),
  };
}

/* ───────── saved titles ───────── */

export const TITLES_FILE = '.msg/quant-card-titles.json';

/** Titles made once and kept: id → title. Reading never throws; writing is best effort (the hub is read-mostly). */
export function createTitleStore(home: string) {
  const file = path.join(home, TITLES_FILE);
  let map: Record<string, string> | null = null;
  let dirty = false;
  return {
    async load(): Promise<Record<string, string>> {
      if (map) return map;
      try { const o = JSON.parse(await fs.readFile(file, 'utf8')) as unknown; map = o && typeof o === 'object' && !Array.isArray(o) ? Object.fromEntries(Object.entries(o as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string')) : {}; } catch { map = {}; }
      return map;
    },
    keep(id: string, title: string): void { if (map && !map[id]) { map[id] = title; dirty = true; } },
    async flush(): Promise<void> {
      if (!map || !dirty) return;
      dirty = false;
      try {
        await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
        const tmp = `${file}.${process.pid}.tmp`;
        await fs.writeFile(tmp, JSON.stringify(map, null, 1) + '\n', { mode: 0o600 });
        await fs.rename(tmp, file);
      } catch { dirty = true; }
    },
  };
}
