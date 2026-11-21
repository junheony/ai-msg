/**
 * Payback (Feeback, 크바연 CBLabs): read on every request from the readiness audit, the handoff, the project and bot
 * notes, git state and the KOL jobs' systemd state. What never reaches the page: our referral revenue, ROI or PnL,
 * referral codes, other users, the printer, keys and anything under `.env`. The audit's evidence column (file paths) is
 * not read into the answer at all; only a capability's name and status are.
 */
import path from 'node:path';
import type { Blocker, Built, Capability, CapabilityState, Decision, ExecutionMode, Metric, ProductResponse, Track } from '../../../shared/product-types';
import { type ProductDeps, Sources, docDate, dropAsides, emptyCode, gitState, jobsOf, latest, listAfter, plain, readUnits, sameThing, section, tableRows, worktreesOf, type UnitDef } from './common';

const KOL_UNITS: UnitDef[] = [
  { unit: 'feeback-kol-collect', label: '트레이더 기록 수집', cadence: null },
  { unit: 'feeback-kol-whale', label: '고래 포지션 갱신', cadence: null },
  { unit: 'feeback-kol-profile', label: '트레이더 프로필 갱신', cadence: null },
  { unit: 'feeback-kol-hl-earners', label: '상위 수익자 갱신', cadence: null },
  { unit: 'feeback-kol-track', label: '일일 평가·기록 체인', cadence: null },
];

/** Never on this page, whatever a document says: our money, codes, keys. */
const FORBIDDEN = /레퍼럴\s*코드|수익|ROI|PnL|손익|비밀번호|키\s*교체|지갑\s*키|\$\s*\d|USD\s*\d/i;

export function stateOf(cell: string): { state: CapabilityState; paperOnly: boolean } | null {
  const s = cell.replace(/\*/g, '').trim().toUpperCase();
  const m = /^(DONE|PARTIAL|MISSING)/.exec(s);
  if (!m) return null;
  return { state: m[1]!.toLowerCase() as CapabilityState, paperOnly: /페이퍼|PAPER/.test(s) };
}

export function capabilitiesOf(audit: string | null): Capability[] {
  return tableRows(section(audit, /역량별\s*상태/)).flatMap((r) => {
    const st = stateOf(r[1] ?? '');
    const name = plain(gloss(dropAsides(r[0] ?? '')).replace(/·(?=[A-Z])/g, '/'), 40);
    return st && name ? [{ name, ...st }] : [];
  });
}

interface GapRow { work: string; days: string | null; owner: string }
const gapRows = (audit: string | null): GapRow[] =>
  tableRows(section(audit, /갭\s*목록|베타까지/)).map((r) => ({ work: r[1] ?? '', days: (r[3] ?? '').trim(), owner: (r[4] ?? '').replace(/\*\*/g, '').trim() }))
    .filter((r) => r.work && !/^\(?\s*선택/.test(r.work.replace(/\*\*/g, '')))
    .map((r) => ({ ...r, days: r.days && /\d/.test(r.days) ? `${r.days.replace(/\s/g, '')}일` : null }));

const isDecisionRow = (r: GapRow): boolean => /결정|필수/.test(r.owner) || /^\*\*결정\*\*/.test(r.work);
/** The audit's work cell is "label: detail"; a short label reads better than the whole detail. */
/** The audit's engineer words, said for a person. */
const GLOSSARY: [RegExp, string][] = [
  [/\bPnL\b/g, '손익'],
  [/\bcancel\b/gi, '주문 취소'],
  [/플래튼/g, '포지션 정리'],
  [/\s*\/\s*/g, '·'],
  [/\s*\+\s*(?=[가-힣])/g, ' 후 '],
];
const gloss = (s: string): string => GLOSSARY.reduce((t, [re, w]) => t.replace(re, w), s);
const workLabel = (work: string): string | null => {
  const w = work.replace(/^\*\*결정\*\*\s*[:：]\s*/, '');
  const head = /^\**([^:：]{2,24}?)\**\s*[:：]/.exec(w)?.[1];
  return plain(gloss(head ?? dropAsides(w).replace(/\*\*/g, '')), 90);
};

export function gapsOf(audit: string | null, asOf: string | null): { decisions: Decision[]; blockers: Blocker[] } {
  const decisions: Decision[] = [];
  const blockers: Blocker[] = [];
  for (const r of gapRows(audit)) {
    if (isDecisionRow(r)) {
      const ownerBare = dropAsides(r.owner).replace(/[*\s]/g, '');
      const work = r.work.replace(/^\*\*결정\*\*\s*[:：]\s*/, '');
      const text = /^(결정|필수)$/.test(ownerBare) ? plain(dropAsides(work), 120) : (() => { const l = workLabel(r.work); const o = plain(dropAsides(r.owner), 60); return l && o ? `${l}: ${o}` : l ?? o; })();
      if (text && !FORBIDDEN.test(text)) decisions.push({ text, track: 'Feeback', asOf });
    } else {
      const text = workLabel(r.work);
      const own = r.owner && r.owner !== '—' && r.owner !== '-' ? '오너 준비' : null;
      if (text && !FORBIDDEN.test(text)) blockers.push({ text, effort: r.days, ownerInput: own });
    }
  }
  return { decisions, blockers };
}

/** "오너 계정 라이브(…) ≈ 22~26일, 5~10명 베타(…) ≈ 35~45일" → one readable line. */
export function effortOf(audit: string | null): string | null {
  const line = (audit ?? '').split('\n').find((l) => /^\s*합계\s*[:：]/.test(l));
  if (!line) return null;
  const parts = [...line.replace(/\*\*/g, '').matchAll(/([^,(:：]+?)\s*(?:\([^)]*\))?\s*≈\s*([\d~\-–]+\s*일)/g)].map((m) => `${m[1]!.trim()}까지 약 ${m[2]!.replace(/\s/g, '')}`);
  return parts.length ? parts.join(', ') : null;
}

/** The bot note's "오너 결정 대기" bullets, minus codes, keys and passwords (those are not for this page). */
export function botDecisions(note: string | null, already: Decision[], asOf: string | null): Decision[] {
  const out: Decision[] = [];
  for (const raw of listAfter(note, /오너\s*결정\s*대기/)) {
    if (FORBIDDEN.test(raw)) continue;
    let t = raw.replace(/\bkol-p3\b/gi, '트레이더 검증 3단계').replace(/\bPR\s*#\d+/g, '열린 검토 요청').replace(/\s*의\s*GitHub\s*push\/merge/i, ' 원격 푸시·머지 여부').replace(/\s+와\s+/, '와 ').replace(/\bgo\b/gi, '시작');
    t = plain(t, 120) ?? '';
    if (!t || [...already, ...out].some((d) => sameThing(d.text, t))) continue;
    out.push({ text: t, track: 'Feeback', asOf });
  }
  return out;
}

/** "### 한 일 (25차 — KOL 2단계)" → "KOL 2단계"; newest first, as the handoff is written. */
export function builtOf(handoff: string | null): Built[] {
  const seen = new Set<string>();
  const out: Built[] = [];
  for (const m of (handoff ?? '').matchAll(/^#{2,4}\s*한 일\s*\(\s*\d+차\s*[—–-]\s*([^)]+)\)/gm)) {
    const parts = m[1]!.split(/,\s*/).map((x) => x.trim()).filter((x) => x && !/기록용|갱신분/.test(x));
    const t = parts.join(' ');
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push({ text: builtName(t) });
  }
  return out;
}
const builtName = (t: string): string => {
  if (/^KOL/i.test(t)) return `트레이더 검증 ${t.replace(/^KOL\s*/i, '')}`.trim();
  if (/^\d+곳$/.test(t)) return `수수료 조회 ${t}로 확대`;
  return t;
};

export function handoffMetrics(handoff: string | null, now: number): Metric[] {
  const h = handoff ?? '';
  const statusDate = (re: RegExp): string | null => { const line = h.split('\n').find((l) => re.test(l)); return docDate(/\(([^)]*)\)/.exec(line ?? '')?.[1] ?? line ?? null, now); };
  const cat = /(\d+)곳\s*카탈로그/.exec(h);
  const cex = /CEX\s*(\d+)/.exec(h), dex = /DEX\s*(\d+)/.exec(h);
  const smoke = /키 없이 데이터 나오는 곳\s*[:：]\s*(\d+)\s*\/\s*(\d+)/.exec(h);
  const seed = /(\d+)명 중\s*\**통과\s*(\d+)명/.exec(h);
  const testLine = h.split('\n').find((l) => /pytest 전체/.test(l)) ?? '';
  const py = /pytest 전체\s*(\d+)/.exec(testLine), vt = /vitest\s*(\d{2,})/.exec(testLine);
  const lineDate = (re: RegExp): string | null => { const line = h.split('\n').find((l) => re.test(l)); return docDate(line ?? null, now); };
  return [
    { label: '연결된 거래소', value: cat ? `${cat[1]}곳` : null, note: cex && dex ? `중앙화 ${cex[1]} · 탈중앙 ${dex[1]}` : null, asOf: statusDate(/곳\s*카탈로그/), live: false },
    { label: '키 없이 읽히는 트레이더 출처', value: smoke ? `${smoke[1]}/${smoke[2]}` : null, note: smoke ? '공개 데이터 점검' : null, asOf: lineDate(/키 없이 데이터 나오는 곳/), live: false },
    { label: '검증 통과 트레이더', value: seed ? `${seed[2]}명` : null, note: seed ? `후보 ${seed[1]}명 중, 기록 없이 시험` : null, asOf: lineDate(/명 중\s*\**통과/), live: false },
    { label: '자동 테스트', value: py && vt ? `${(Number(py[1]) + Number(vt[1])).toLocaleString('ko-KR')}개` : null, note: py && vt ? `서버 ${Number(py[1]).toLocaleString('ko-KR')} · 화면 ${Number(vt[1]).toLocaleString('ko-KR')}` : null, asOf: statusDate(/pytest 전체/), live: false },
  ];
}

export async function readPayback(deps: ProductDeps): Promise<ProductResponse> {
  const now = deps.now();
  const src = new Sources();
  const home = deps.home;
  const repo = path.join(home, 'feeback');
  const [audit, handoff, bot] = await Promise.all([
    src.text(deps, '라이브 준비도 감사', path.join(home, 'feeback-runs', 'live-readiness', 'REPORT.md')),
    src.text(deps, '개발 인수인계', path.join(repo, 'docs', 'HANDOFF.md')),
    src.text(deps, '운영 봇 노트', path.join(home, 'wiki', 'bots', 'payback-referral.md')),
    src.text(deps, '프로젝트 노트', path.join(home, 'wiki', 'projects', 'feeback-risex.md')),
    src.text(deps, '제품 소개', path.join(repo, 'README.md')),
  ]);
  // the referral-payback note is on the allowed list but carries nothing this page shows beyond the bot note; it is
  // read for presence only so the footer is honest about what was looked at
  src.note('페이백 정책 노트', (await deps.readText(path.join(home, 'wiki', 'projects', 'referral-payback.md')).catch(() => null)) === null ? 'missing' : 'ok');

  const [trees, units] = await Promise.all([worktreesOf(deps, repo), readUnits(deps, ['feeback-kol-*'])]);
  const code = (await gitState(deps, repo, trees)) ?? emptyCode();
  src.note('코드 상태', code.lastCommit ? 'ok' : 'missing');
  src.note('백그라운드 작업 상태', units ? 'ok' : 'missing');

  const auditDate = docDate(/^#\s.*$/m.exec(audit ?? '')?.[0] ?? null, now);
  const capabilities = capabilitiesOf(audit);
  if (audit && capabilities.length === 0) src.note('라이브 준비도 감사 표', 'invalid');
  const liveOff = audit ? /실주문[^\n]*\*\*아니오\*\*|실주문이 나갈 수 있는 코드 경로는 없다/.test(audit) : null;
  const paper = capabilities.some((c) => c.paperOnly) || /페이퍼 전용/.test(audit ?? '');

  const modes: ExecutionMode[] = [];
  if (liveOff === true) modes.push({ kind: 'off', text: '실거래 꺼짐 (주문이 나갈 길 없음)' });
  else modes.push({ kind: 'off', text: '실거래 미확인 (꺼진 것으로 다룸)' });
  if (paper) modes.push({ kind: 'paper', text: '볼륨 전략은 페이퍼로만 돎' });
  modes.push({ kind: 'readonly', text: '트레이더 검증은 공개 데이터 읽기만' });

  const gaps = gapsOf(audit, auditDate);
  const decisions = [...gaps.decisions, ...botDecisions(bot, gaps.decisions, docDate(/updated:\s*(\S+)/.exec(bot ?? '')?.[1] ?? null, now))];

  const jobs = jobsOf(KOL_UNITS, units);
  const handoffDate = docDate(/지금 상태\s*\(([^)]*)\)/.exec(handoff ?? '')?.[1] ?? null, now);

  const metrics: Metric[] = [
    { label: '가입자', value: null, note: '서비스 데이터베이스는 이 화면에서 읽지 않음', asOf: null, live: true },
    { label: '실거래 계정', value: liveOff === true ? '0' : null, note: liveOff === true ? '실주문 경로 꺼짐' : null, asOf: auditDate, live: false },
    ...handoffMetrics(handoff, now),
  ];

  const blockers: Blocker[] = [...gaps.blockers];
  if (code.lines !== null && code.lines > 1) blockers.push({ text: `작업 갈래 ${code.lines}개가 하나로 합쳐지지 않음`, effort: null, ownerInput: null });
  if (code.unpushed) blockers.push({ text: `원격에 올라가지 않은 작업 갈래 ${code.unpushed}개`, effort: null, ownerInput: '오너 승인' });

  const track: Track = {
    id: 'feeback',
    name: 'Feeback',
    tagline: '크바연(CBLabs) 페이백·볼륨 플랫폼',
    stage: audit ? 'internal' : null,
    modes,
    gates: [],
    capabilities,
    effort: effortOf(audit),
    metrics,
    built: builtOf(handoff),
    blockers,
    milestones: [],
    alerts: [],
    jobs,
    code,
    updatedAt: latest(handoffDate, auditDate, code.lastCommit),
  };

  const headline = audit
    ? `내부 검증 단계, 실거래는 꺼져 있습니다.`
    : '준비도 감사를 읽지 못했습니다.';
  const subline = track.effort ? `${track.effort} 남았습니다.` : null;
  return { product: 'payback', name: 'Payback', headline, subline, decisions, tracks: [track], sources: src.all(), generatedAt: new Date(now).toISOString() };
}
