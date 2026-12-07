// 주간 봇 감사 — 장부·타이머·위키를 스크립트로만 훑어 「고를 목록」을 만든다 (LLM 없음, 자동 적용 없음).
//
//   빈 실행 · 돌려보내기 반복 · 같은 일을 하는 봇 · 낡은 위키 · 타이머와 위키 주기 불일치 · 토큰 많이 쓰는 곳
//
// Facts in → items out. The collectors are in collectBotFacts; the weekly msg-usage-audit run and the hub read the same function.
import fs from 'node:fs/promises';
import path from 'node:path';
import { type LedgerFacts, type LedgerJob, collectLedger, fmtTok, groups, rank, repeatedInputs, tokensPerMinute } from './tokenLedger';
import { type TimerFact, collectTimers } from './usageAudit';

export type BotFindingKind = '빈 실행' | '돌려보내기 반복' | '역할 겹침' | '낡은 위키' | '주기 불일치' | '토큰 상위';

export interface BotFinding {
  /** stable across runs: the same problem keeps its id (used as the approvals key) */
  id: string;
  kind: BotFindingKind;
  /** one plain Korean line: what is wrong */
  problem: string;
  /** numbers or file names that back it */
  evidence: string;
  /** expected weekly saving, plain text ('' when it is a correctness issue, not a saving) */
  saving: string;
  /** what we propose — never applied by the audit */
  action: string;
  /** sort key: weekly tokens (or token-equivalent) the fix would remove */
  weight: number;
}

export interface WikiBot { name: string; updated: string | null; /** timer names the page mentions */ timers: string[]; /** lines that give a period for a timer */ cadence: { timer: string; everySec: number; line: string }[] }

export interface BotFacts { now: number; ledger: LedgerFacts; wiki: WikiBot[]; timers: TimerFact[] }

const DAY = 86400_000;
export const STALE_DAYS = 30;
const EMPTY_MIN_JOBS = 5;
const EMPTY_MIN_RATIO = 0.4;
const SENTBACK_MIN = 3;

/** `절약` 줄 — Claude jobs have no token record, so minutes × the Codex rate is only an estimate. */
const est = (tokens: number, minutes: number, tpm: number) => (tokens > 0 ? tokens : minutes * tpm);

export function botFindings(f: BotFacts): BotFinding[] {
  const out: BotFinding[] = [];
  const tpm = tokensPerMinute(f.ledger.jobs);
  const gs = rank(groups(f.ledger.jobs), tpm);

  // 1) empty runs — a group that mostly changed nothing
  for (const g of gs) {
    if (g.jobs < EMPTY_MIN_JOBS) continue;
    const ratio = (g.noChange + g.noOutput) / g.jobs;
    if (ratio < EMPTY_MIN_RATIO) continue;
    const w = est(g.saveTokens, g.saveMinutes, tpm);
    out.push({
      id: `empty:${g.kind}:${g.engine}:${g.tab}`, kind: '빈 실행',
      problem: `${g.tab} 탭의 ${g.kind} ${g.jobs}번 중 ${Math.round(ratio * 100)}%가 바꾼 것 없이 끝났어요`,
      evidence: `일 ${g.jobs}건 · 변화 없음 ${g.noChange} · 결과물 없음 ${g.noOutput} · ${g.engine}`,
      saving: w > 0 ? `주 ${fmtTok(w)} 토큰 안팎` : '',
      action: '입력이 같으면 건너뛰는 설정을 켜고, 일을 시키는 주기를 늘려요',
      weight: w,
    });
  }

  // 2) sent-back loops — the same root sent back many times
  const byRoot = new Map<string, LedgerJob[]>();
  for (const j of f.ledger.jobs) if (j.kind === '돌려보냄' && j.root) { const a = byRoot.get(j.root) ?? []; a.push(j); byRoot.set(j.root, a); }
  for (const [root, js] of byRoot) {
    if (js.length < SENTBACK_MIN) continue;
    const tokens = js.reduce((s, j) => s + (j.tokens ?? 0), 0);
    const minutes = js.reduce((s, j) => s + (j.minutes ?? 0), 0);
    const w = est(tokens, minutes, tpm);
    out.push({
      id: `sentback:${root}`, kind: '돌려보내기 반복',
      problem: `같은 일이 ${js.length}번 돌려보내졌어요 (${js[0]!.tab} 탭)`,
      evidence: `「${js[0]!.title.replace(/^[^:]*:\s*/, '').slice(0, 40)}」 돌려보냄 ${js.length}건 · ${Math.round(minutes)}분 · ${tokens ? `${fmtTok(tokens)} 토큰` : '토큰 기록 없음'}`,
      saving: w > 0 ? `주 ${fmtTok(w)} 토큰 안팎` : '',
      action: '세 번째부터는 보내기 전에 사람이 목표나 기준을 다시 보게 해요',
      weight: w,
    });
  }

  // 3) role duplication — the same title asked many times
  for (const r of repeatedInputs(f.ledger.jobs).filter((x) => x.n >= 8).slice(0, 5)) {
    const w = est(r.tokens, r.minutes, tpm);
    out.push({
      id: `dup:${r.title.slice(0, 60)}`, kind: '역할 겹침',
      problem: `같은 제목의 일이 ${r.n}번 따로 돌았어요`,
      evidence: `「${r.title.slice(0, 40)}」 ${r.n}건 · ${Math.round(r.minutes)}분${r.tokens ? ` · ${fmtTok(r.tokens)} 토큰` : ''}`,
      saving: w > 0 ? `절반만 줄여도 주 ${fmtTok(w / 2)} 토큰` : '',
      action: '하나로 합치거나 한 담당만 남겨요',
      weight: w / 2,
    });
  }
  // …and two timers that run the same command
  const byExec = new Map<string, TimerFact[]>();
  for (const t of f.timers) if (t.exec) { const a = byExec.get(t.exec) ?? []; a.push(t); byExec.set(t.exec, a); }
  for (const [exec, ts] of byExec) if (ts.length > 1) out.push({
    id: `dupexec:${ts.map((t) => t.timer).sort().join('+')}`, kind: '역할 겹침',
    problem: `타이머 ${ts.length}개가 같은 명령을 돌려요`, evidence: ts.map((t) => t.timer).join(' · ') + ` → ${exec.slice(0, 60)}`,
    saving: '', action: '하나만 남기고 나머지는 멈춰요', weight: 0,
  });

  // 4) stale wiki
  for (const b of f.wiki) {
    if (!b.updated) { out.push({ id: `nodate:${b.name}`, kind: '낡은 위키', problem: `${b.name} 인수인계 문서에 갱신 날짜가 없어요`, evidence: `~/wiki/bots/${b.name}.md`, saving: '', action: '날짜와 현재 사실을 다시 적어요', weight: 0 }); continue; }
    const age = Math.floor((f.now - Date.parse(b.updated)) / DAY);
    if (age >= STALE_DAYS) out.push({ id: `stale:${b.name}`, kind: '낡은 위키', problem: `${b.name} 인수인계 문서가 ${age}일째 그대로예요`, evidence: `~/wiki/bots/${b.name}.md · 갱신 ${b.updated}`, saving: '', action: '현재 사실을 확인해 갱신하거나 보관으로 옮겨요', weight: 0 });
    // a timer the page names that no longer exists
    const have = new Set(f.timers.map((t) => t.timer));
    const gone = b.timers.filter((t) => !have.has(t));
    if (gone.length) out.push({ id: `ghost:${b.name}`, kind: '낡은 위키', problem: `${b.name} 문서가 지금 없는 타이머를 적고 있어요`, evidence: `${gone.slice(0, 3).join(' · ')} — 실제 타이머 목록에 없음`, saving: '', action: '문서에서 지우거나 타이머가 왜 없는지 확인해요', weight: 0 });
  }

  // 5) schedule mismatch — wiki period vs the timer's period
  for (const b of f.wiki) for (const c of b.cadence) {
    const t = f.timers.find((x) => x.timer === c.timer);
    if (!t || t.everySec == null) continue;
    if (Math.abs(t.everySec - c.everySec) / c.everySec > 0.2) out.push({
      id: `cadence:${b.name}:${c.timer}`, kind: '주기 불일치',
      problem: `${b.name} 문서의 주기와 실제 타이머가 달라요`,
      evidence: `문서 ${human(c.everySec)} · 실제 ${human(t.everySec)} (${c.timer})`,
      saving: t.everySec < c.everySec ? `실제가 ${Math.round(c.everySec / t.everySec)}배 더 자주 돌아요` : '', action: '어느 쪽이 맞는지 정하고 한쪽을 고쳐요', weight: t.everySec < c.everySec ? 1 : 0,
    });
  }

  // 6) top token consumers
  for (const g of gs.slice(0, 3)) {
    const w = est(g.tokens, g.tokenJobs ? 0 : g.minutes, tpm);
    out.push({
      id: `top:${g.kind}:${g.engine}:${g.tab}`, kind: '토큰 상위',
      problem: `${g.tab} 탭의 ${g.kind}(${g.engine})이 이번 주 가장 많이 써요`,
      evidence: `${g.jobs}건 · ${g.tokens ? `${fmtTok(g.tokens)} 토큰` : `${Math.round(g.minutes)}분`}`,
      saving: '', action: '이 일이 매번 필요한지 보고 주기나 모델을 낮출지 정해요', weight: Math.round(w / 10),
    });
  }

  return out.sort((a, b) => b.weight - a.weight || a.kind.localeCompare(b.kind));
}

function human(sec: number): string { return sec % 86400 === 0 ? `${sec / 86400}일마다` : sec % 3600 === 0 ? `${sec / 3600}시간마다` : `${Math.round(sec / 60)}분마다`; }

/** `updated: 2026-11-08, source: …` on the first lines, the timers a page names, and the periods it states for them. */
export function parseWikiBot(name: string, text: string): WikiBot {
  const head = text.split('\n').slice(0, 8).join('\n');
  const updated = /^updated:\s*(\d{4}-\d{2}-\d{2})/m.exec(head)?.[1] ?? null;
  const timers = [...new Set([...text.matchAll(/\b([a-z][a-z0-9-]{2,40}\.timer)\b/g)].map((m) => m[1]!))];
  const cadence: WikiBot['cadence'] = [];
  for (const line of text.split('\n')) {
    const t = /\b([a-z][a-z0-9-]{2,40}\.timer)\b/.exec(line)?.[1];
    if (!t) continue;
    const m = /(\d+)\s*(분|시간)\s*(?:마다|간격)|매\s*(\d+)\s*(분|시간)|every\s*(\d+)\s*(m|min|h|hour)/i.exec(line);
    if (!m) continue;
    const n = Number(m[1] ?? m[3] ?? m[5]);
    const unit = (m[2] ?? m[4] ?? m[6])!;
    cadence.push({ timer: t, everySec: n * (/시간|h/i.test(unit) ? 3600 : 60), line: line.slice(0, 120) });
  }
  return { name, updated, timers, cadence };
}

export async function collectBotFacts(home: string, now = Date.now(), ledger?: LedgerFacts): Promise<BotFacts> {
  const dir = path.join(home, 'wiki', 'bots');
  const wiki: WikiBot[] = [];
  for (const file of (await fs.readdir(dir).catch(() => [] as string[])).filter((x) => x.endsWith('.md') && !/^(index|registry)\.md$/.test(x)).sort()) {
    const text = await fs.readFile(path.join(dir, file), 'utf8').catch(() => '');
    wiki.push(parseWikiBot(file.replace(/\.md$/, ''), text));
  }
  return { now, ledger: ledger ?? await collectLedger(home, now), wiki, timers: await collectTimers().catch(() => [] as TimerFact[]) };
}

export function botAuditMarkdown(items: BotFinding[], day: string, top = items.length): string {
  const rows = items.slice(0, top);
  return [
    `# 봇 감사 ${day}`, '',
    '스크립트만으로 모았어요(모델 호출 없음). 제안만 있고 아무것도 바꾸지 않았어요.', '',
    `전체 ${items.length}건 중 ${rows.length}건:`, '',
    ...rows.flatMap((i, n) => [
      `### ${n + 1}. [${i.kind}] ${i.problem}`,
      `- 근거: ${i.evidence}`,
      `- 예상 절감: ${i.saving || '—'}`,
      `- 제안: ${i.action}`, '',
    ]),
  ].join('\n');
}
