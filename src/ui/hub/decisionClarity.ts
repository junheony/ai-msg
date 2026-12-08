/**
 * 개요 결정 목록을 "무슨 일인지 · 왜 멈췄는지 · 왜 자동이 아닌지 · 승인하면 어떻게 되는지"가 다 읽히는 문장으로 (오너 12/8 22:12).
 * 데이터에 있는 것만 쓴다: 카드의 humanTitle/humanSummary, detail 안의 루프 초안 제목·"… 가 들어 있어 실행하지 않았습니다"·
 * STATUS: BLOCKED, 헬스 워치의 멈춘 작업 줄, 자동 승인 규칙(shared/auto-approve.ts). 이유가 없으면 "이유 기록 없음 — 로그 보기".
 */
import type { ApprovalItem } from '../../server/hub/controls/approvals';
import { autoApproveOf } from '../../shared/auto-approve';
import { consequenceOf, subjectOf } from '../../shared/consequence';
import { buttonsOf, decideBucketOf } from '../../shared/decide-rule';
import { OWNER_SHARES, ownerShareOf, type OwnerShare } from '../../shared/owner-share';
import { modeLabel } from './modes';
import { ownerText } from '../../shared/devtext';
import { say } from '../../shared/human-text';
import { approvalKey } from './controls/Approvals';
import { isStaleApproval } from './controls/types';

export const NO_REASON = '이유 기록 없음 — 로그 보기';
/** 개요 결정 목록에 한 번에 보이는 수. 나머지는 "외 N건 · 승인함 전체". */
export const DECISIONS_TOP = 3;

export interface DecisionLine {
  id: string;
  item: ApprovalItem;
  /** 어느 탭 */
  tab: string;
  /** 무슨 일인지 — 한 문장 */
  what: string;
  /** 왜 멈췄나 / 왜 오너가 필요한가 (데이터에 있을 때). 없으면 null → 화면은 NO_REASON */
  why: string | null;
  /** 왜 자동이 아닌가 — 막는 규칙 이름 */
  rule: string;
  /** 승인하면 어떻게 되나 */
  then: string;
  /** 이 항목의 버튼 하나 — 늘 구체적인 이름 */
  action: { label: string; kind: 'approve' | 'view' };
  /** 버튼이 '내용 보기'일 때: 여기서 승인 못 하는 이유 */
  viewWhy: string | null;
  share: OwnerShare | null;
  branch: string | null;
}

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const clean = (s: string): string => s.replace(/`/g, '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();

/** 자동 승인 규칙 이름 → 오너가 읽는 문장 */
const RULE_SAY: Record<string, string> = {
  '실거래·주문·돈': '실제 돈·주문이 걸린 일은 자동 승인하지 않는 규칙',
  '거래 엔진·거래소': '거래 엔진·거래소를 건드리는 일은 자동 승인하지 않는 규칙',
  '키·비밀 값': '키·비밀 값이 걸린 일은 자동 승인하지 않는 규칙',
  '로그인·계정': '로그인·계정은 오너가 직접 하는 규칙',
  '삭제': '삭제가 든 일은 자동 승인하지 않는 규칙',
  '강제 재시작·종료': '강제 재시작·종료는 자동 승인하지 않는 규칙',
  'ARMED·FSD': 'ARMED·FSD 는 자동 승인하지 않는 규칙',
  '보호된 서비스·포트': '보호된 서비스·포트를 건드리는 일은 자동 승인하지 않는 규칙',
  'NEXUS·트레이딩 쪽 변경': 'NEXUS·트레이딩 쪽 변경은 자동 승인하지 않는 규칙',
  '오너가 직접 보류한 브랜치': '오너가 직접 보류한 브랜치라 자동으로 합치지 않는 규칙',
  '자동 승인·잠금 규칙 자체를 바꿈': '자동 승인 규칙 자체를 바꾸는 일은 오너가 정하는 규칙',
  '오너가 골라야 하는 질문': '오너가 골라야 하는 질문이라 자동으로 답하지 않는 규칙',
  '공개 게시·외부 배포': '공개 게시·외부 배포는 자동 승인하지 않는 규칙',
  '다른 서버 배포': 'MSG 밖 서버 배포는 자동 승인하지 않는 규칙',
  '테스트·검사가 아직 실패': '테스트·검사가 실패한 머지는 자동으로 합치지 않는 규칙',
  'MSG 밖 서비스 재시작': 'MSG 밖 서비스 재시작은 자동 승인하지 않는 규칙',
  '자동 처리 목록에 없는 일': '자동 승인 목록(머지·문서·테스트·MSG 재시작)에 없는 종류의 일이라 자동으로 처리하지 않는 규칙',
};

/** 루프 초안 제목의 끝 괄호 "(머지·삭제)" 는 위험 표시라 제목에서 뗀다. */
const SHARE_RULE: Partial<Record<OwnerShare, string>> = {
  실거래: '실제 돈·주문이 걸린 일은 자동 승인하지 않는 규칙',
  키: '키·비밀 값이 걸린 일은 자동 승인하지 않는 규칙',
  로그인: '로그인·계정은 오너가 직접 하는 규칙',
  삭제: '삭제가 든 일은 자동 승인하지 않는 규칙',
};

const RISK_TAIL = /\s*\((?:머지|삭제|배포|키·시크릿|재시작|실거래|로그인)(?:·(?:머지|삭제|배포|키·시크릿|재시작|실거래|로그인))*\)\s*$/;

interface LoopItem { title: string; risk: string | null; blocked: string | null; held: string | null }

/** 루프 묶음 카드의 detail 에서 초안마다: 제목, 위험 표시, STATUS: BLOCKED 이유, "… 가 들어 있어 실행하지 않았습니다". */
export function loopItemsOf(detail: string): LoopItem[] {
  const out: LoopItem[] = [];
  const parts = detail.split(/^### (?=(?:다음 작업|목표 실행|수정 \d))/m).slice(1);
  for (const p of parts) {
    const head = clean(p.split('\n')[0] ?? '');
    const risk = RISK_TAIL.exec(head)?.[0]?.trim().replace(/^\(|\)$/g, '') ?? null;
    let title = head.replace(RISK_TAIL, '').replace(/^다음 작업\s*[—–-]\s*/, '').replace(/^(?:자동 처리|목표 실행)\s*[:：]\s*/, '').trim();
    const st = /STATUS: BLOCKED:\s*([^)\n]+)/.exec(p)?.[1]?.trim() ?? null;
    const held = /([^\n.]{1,40}?)\s*가 들어 있어 실행하지 않았습니다/.exec(p)?.[1]?.trim() ?? null;
    if (title) out.push({ title, risk, blocked: st && !st.startsWith('<') ? st : null, held });
  }
  return out;
}

/** 작업 폴더 이름을 사람이 읽는 말로: 날짜(20261208)를 빼고 하이픈을 띄어쓰기로. "msg-tabs-r13b-20261208" → "msg tabs r13b" */
function jobWords(job: string): string {
  return job.replace(/-?\b\d{8}(?:T\d{4,6}Z?)?\b-?/g, '-').replace(/^-+|-+$/g, '').replace(/-+/g, ' ').trim() || '이름 없는 작업';
}

/** 헬스 워치의 "보고 없이 멈춘 작업" 줄: "- 작업 · 담당 봇 X · 이유" */
function stalledJobsOf(detail: string): { job: string; bot: string; why: string }[] {
  const out: { job: string; bot: string; why: string }[] = [];
  for (const m of detail.matchAll(/^- (\S+) · 담당 봇 (\S+) · (.+)$/gm)) out.push({ job: m[1]!, bot: m[2]!, why: m[3]!.trim() });
  return out;
}

/** 오너 화면 규칙 (12/8 23:47): 개발자 글자(경로·확장자·함수/변수/슬러그·브랜치·커밋·STATUS/REPORT 같은 영어 내부 말)는 화면에 없다 — 한국어 문장만 */
const KEEP_CAPS = new Set(['QUANT', 'NEXUS', 'MSG', 'OPS', 'UPDOWN', 'AWS', 'PR', 'AI', 'X', 'EVAA', 'PAPER', 'LIVE', 'NAS', 'HDD', 'OKX', 'NOX', 'GPT', 'API', 'UI']);
const KEEP_WORDS = new Set(['Claude', 'Codex', 'Hermes', 'Payback', 'Stock', 'Telegram', 'YouTube', 'Unity', 'Hub', 'Vercel', 'Bithumb', 'Upbit']);
export function koWords(t: string): string {
  let o = t
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/(?:~|\.{0,2})\/[\w.\-/]+/g, ' ')       // 경로
    .replace(/\b[\w.\-]+\.(?:md|sh|ts|tsx|js|mjs|json|css|py|txt|log|service|tar|yml|yaml)\b/gi, ' ') // 파일 이름
    .replace(/\b[0-9a-f]{7,40}\b/g, ' ')                // 커밋
    .replace(/[「」『』]/g, '');
  o = o.replace(/[A-Za-z][A-Za-z0-9_]*(?:[\/\-_.][A-Za-z0-9_]+)*/g, (w) => {
    if (KEEP_CAPS.has(w) || KEEP_WORDS.has(w)) return w;
    return ' ';
  });
  o = o.replace(/\b\d{8,}\b/g, ' ')
    .replace(/(?:^|\s)~(?=\s|$)/g, ' ')
    .replace(/[·]\s*(?=\()/g, ' ')
    .replace(/[·]\s*$/g, '')
    .replace(/\(\s*[·,/\-—\s]*\)/g, ' ')
    .replace(/\s+([,.)])/g, '$1')
    .replace(/(?:^|\s)[—–-]\s+(?=[—–-]|$)/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  // 같은 낱말이 붙어서 두 번 (「머지 머지」)
  o = o.replace(/(\S{2,})(\s+\1)+/g, '$1');
  return o.replace(/^[\s:·—–\-/,]+|[\s:·—–\-/,]+$/g, '').trim();
}

/** 접어 둔 내용: 줄마다 koWords, 빈 줄·제목 줄 표시(#)·표 선은 뗀다 */
export function detailKo(t: string, max = 1400): string {
  return t.split('\n').map((l) => koWords(l.replace(/^[#>\-*\s|`]+/, ''))).filter((l) => l.length > 3).join('\n').slice(0, max);
}

/** 서버 작업 폴더 이름 → 한국어 작업 이름 (모르는 이름은 null) */
const JOB_KO: [RegExp, string][] = [
  [/^msg-tabs/, 'MSG 탭 정리'],
  [/^nox-verify/, 'NOX 검증'],
  [/^nox/, 'NOX'],
  [/quant/, 'QUANT 정리'],
  [/nexus/, 'NEXUS 정리'],
  [/ops|pubdeck|risex/, 'OPS 정리'],
  [/updown/, 'UPDOWN 점검'],
  [/video|shorts/, '영상 제작'],
  [/game/, '게임 제작'],
  [/blog/, '블로그 글쓰기'],
  [/x-?tip|xtip/, 'X 팁 적용'],
  [/brain/, '브레인 정리'],
];
function jobKorean(job: string): string {
  const j = job.toLowerCase().replace(/-?\b\d{8}(?:t\d{4,6}z?)?\b-?/g, '-');
  for (const [re, ko] of JOB_KO) if (re.test(j)) return ko;
  return '이름 없는 서버 작업';
}
/** "NOX 검증 3건 · MSG 탭 정리 1건" */
function jobGroupsKo(jobs: string[]): string {
  const n = new Map<string, number>();
  for (const j of jobs) n.set(jobKorean(j), (n.get(jobKorean(j)) ?? 0) + 1);
  return [...n].map(([k, c]) => `${k} ${c}건`).join(' · ');
}

/** 화면 금지 표시(「」)와 영어 앞머리("Owner action:") 를 뺀다 */
function plainWords(t: string): string {
  return t.replace(/[「」『』]/g, '').replace(/\bOwner action\s*[:：]\s*/gi, '').replace(/\s{2,}/g, ' ').trim();
}

/** 받침 있으면 이, 없으면 가 */
const iga = (word: string): '이' | '가' => {
  const ch = [...word].reverse().find((c) => c >= '가' && c <= '힣');
  return ch && (ch.codePointAt(0)! - 0xac00) % 28 ? '이' : '가';
};

const sentences = (s: string): string[] => clean(s).split(/(?<=[.!?。])\s+/).map((x) => x.trim()).filter(Boolean);

function firstSentences(s: string, n = 2, max = 170): string {
  return clip(sentences(s).slice(0, n).join(' '), max);
}

/** 제목에서 "정하실 일:" 같은 앞머리와 끝의 "승인" 을 뗀 것. */
/** 에이전트 영어 제목 「Merge hitrun-20261115」 은 날짜가 지워지면 「Merge」 한 낱말만 남는다 → 한국어 문장으로 */
function engTitleWords(t: string): string {
  const m = /^(Merge|Deploy|Restart)\s+(.+)$/i.exec(t.trim());
  if (!m) return t;
  const what = branchWords(m[2]!.trim()).replace(/ 브랜치$/, '');
  const verb = m[1]!.toLowerCase();
  if (verb === 'merge') return `${what} 변경 머지`;
  if (verb === 'deploy') return `${what} 배포`;
  return `${what} 재시작`;
}

function bareTitle(a: ApprovalItem): string {
  const t = engTitleWords(clean(a.humanTitle || a.title))
    .replace(/^(?:확인 필요|정하실 일|승인 요청)\s*[:：]\s*/, '')
    .replace(/\s*[—–-]\s*어떻게 할지 정해 주세요\s*$/, '')
    .replace(/\s*승인\s*$/, '');
  return t;
}

/** 브랜치 이름을 사람이 읽는 낱말로: fix/entry-cards-1115 → entry cards (오너 화면 글자 검사가 슬러그·날짜를 지운다) */
function branchWords(b: string): string {
  const tail = b.split('/').filter(Boolean).pop() ?? b;
  const w = jobWords(tail).replace(/\b[0-9a-f]{7,}\b/g, '').replace(/\s+/g, ' ').trim();
  return w ? `${w} 브랜치` : '이 변경';
}

/** 「머지 승인 필요: fix/entry-cards-1115」 처럼 제목에만 있는 브랜치 이름 */
function branchInTitle(t: string): string | null {
  const m = /(?:^|[\s:：(\[])((?:feat|fix|chore|grok|codex|claude|hotfix|release|refactor|docs|test)\/[A-Za-z0-9._\-/]+)/.exec(t);
  return m ? m[1]!.replace(/[.,)\]]+$/, '') : null;
}

export function clarityOf(a: ApprovalItem): DecisionLine {
  const b = decideBucketOf(a, {});
  const share = b.share ?? ownerShareOf(a);
  const detail = a.detail ?? '';
  const tab = modeLabel(a.mode) || a.mode;
  const loop = loopItemsOf(detail);
  const stalled = stalledJobsOf(detail);
  const branch = a.git?.head ?? b.branch ?? branchInTitle(a.humanTitle || a.title);

  // ── 무슨 일인지
  let what: string;
  if (loop.length) {
    const names = loop.map((l) => clip(koWords(l.title.split(/\s[—–]\s/)[0] ?? l.title), 60) || `${tab} 작업`);
    what = names.length === 1 ? `자가 개선 루프가 만든 다음 작업: ${names[0]}` : `자가 개선 루프가 만든 다음 작업 ${names.length}건: ${names.join(' / ')}`;
  } else if (stalled.length) {
    what = `보고 없이 멈춘 서버 작업 ${stalled.length}건 (${jobGroupsKo(stalled.map((s) => s.job))})`;
  } else {
    what = koWords(bareTitle(a));
    if (what.replace(/변경|머지|배포|재시작|승인|요청|\s/g, '').length < 2) what = branch || a.kind === 'pr-merge' ? `${tab} 변경을 메인 코드에 합치기` : a.kind === 'deploy' ? `${tab} 새 버전을 실제 서버에 올리기` : `${tab} 요청`;
  }

  // ── 왜 멈췄나
  let why: string | null = null;
  if (loop.length) {
    const bits = loop.map((l) => {
      const held = l.held ? `${l.held}${iga(l.held)} 들어 있어 루프가 실행하지 않았어요` : null;
      const blk = l.blocked ? `이전 작업 보고: ${l.blocked}` : null;
      return [held, blk].filter(Boolean).join('. ');
    }).filter(Boolean);
    why = bits.length ? clip([...new Set(bits)].join(' / '), 260) : null;
  } else if (stalled.length) {
    const reasons = [...new Set(stalled.map((s) => s.why))];
    why = `${reasons.join(' · ')}. 헬스 워치는 자동으로 다시 시작하지 않아요`;
  } else if (a.humanSummary?.trim()) {
    // 요약의 "승인하면 …" 문장은 '승인하면' 줄로 가므로 여기서 뺀다
    const keep = sentences(a.humanSummary).filter((s) => !/^승인(하면|하시면)/.test(s));
    why = keep.length ? clip(keep.slice(0, 2).join(' '), 220) : null;
  }
  if (!why) {
    const blk = /STATUS: BLOCKED:\s*([^)\n]+)/.exec(detail)?.[1]?.trim();
    if (blk && !blk.startsWith('<')) why = `작업 보고: ${clip(blk, 200)}`;
  }
  if (!why && a.still?.trim() && !/^올린 지/.test(a.still)) why = clip(clean(a.still), 200);

  // ── 왜 자동이 아닌가
  let rule: string;
  if (stalled.length) rule = '멈춘 작업을 다시 시작하거나 접는 일은 자동으로 하지 않는 규칙 (헬스 워치)';
  else {
    const risks = [...new Set(loop.flatMap((l) => (l.risk ?? l.held ?? '').split('·').map((x) => x.trim()).filter(Boolean)))];
    const routed = a.route?.risk?.needsApproval ? a.route.risk.reasons.map(String) : [];
    if (risks.length) rule = `이 작업에 ${risks.join('·')}${iga(risks.join('·'))} 들어 있어 루프가 스스로 실행하지 않는 규칙`;
    else if (share === '머지' || a.kind === 'pr-merge') rule = '메인 코드에 합치는 일은 오너가 직접 허락해야 하는 규칙 (머지·배포는 오너만)';
    else if (share === '배포' || a.kind === 'deploy') rule = '실제 서버에 올리는 일은 오너가 직접 허락해야 하는 규칙 (머지·배포는 오너만)';
    else if (share && SHARE_RULE[share]) rule = SHARE_RULE[share]!;
    else if (routed.length) rule = `라우터가 승인 필요로 표시한 일: ${routed.join('·')}`;
    else {
      const auto = autoApproveOf({ kind: a.kind, title: a.title, humanTitle: a.humanTitle, humanSummary: a.humanSummary, deploy: a.deploy });
      rule = auto.auto ? '자동 승인 대상이지만 아직 처리되지 않았어요' : (RULE_SAY[auto.why] ?? `자동 승인 규칙: ${auto.why}`);
    }
  }

  // ── 승인하면
  const cons = share ? consequenceOf(a, share, { branch: b.branch }) : null;
  const saidThen = a.humanSummary ? sentences(a.humanSummary).find((s) => /^승인(하면|하시면)/.test(s)) : undefined;
  let then: string;
  if (saidThen) then = saidThen;
  else if (/승인\s*=\s*이 묶음 전부 진행/.test(detail)) then = '승인하면 이 묶음의 다음 작업이 전부 진행돼요. 거절하면 전부 버려지고 교훈으로 남아요.';
  else if (stalled.length) then = '승인하면 결정만 기록돼요. 멈춘 작업은 담당 봇이 이어서 확인해요.';
  else if (cons?.then) then = cons.then;
  else if (a.hook) then = '승인하면 요청한 작업이 바로 시작돼요.';
  else if (a.kind === 'pr-merge') then = '승인하면 이 변경을 main 에 합쳐도 된다는 결정이 남고, 요청한 작업이 이어서 합쳐요.';
  else if (a.kind === 'deploy') then = '승인하면 배포해도 된다는 결정이 남고, 요청한 작업이 이어서 배포해요.';
  else then = '승인하면 결정이 기록되고, 기다리던 작업이 그 결정대로 이어서 진행해요.';

  // ── 버튼 하나
  const canApprove = buttonsOf(a, b.share) === 'decide';
  const subject = subjectOf(a.humanTitle || a.title);
  let label: string;
  let kind: 'approve' | 'view';
  let viewWhy: string | null = null;
  if (stalled.length) {
    label = `멈춘 작업 ${stalled.length}건 내용 보기`; kind = 'view';
    viewWhy = '어떻게 할지 고르는 일이라 여기서 승인하지 않아요';
  } else if (!canApprove) {
    kind = 'view';
    label = a.kind === 'pr-merge' ? 'PR 내용 보기' : loop.length ? `다음 작업 ${loop.length}건 내용 보기` : subject ? `${clip(subject, 26)} 내용 보기` : '요청 내용 보기';
    viewWhy = share === '실거래' || share === '키' || share === '삭제' || a.hook ? '되돌리기 어렵거나 바로 실행되는 일이라 내용을 보고 정해요' : '내용을 보고 정하는 일이에요';
  } else {
    kind = 'approve';
    if (loop.length) label = `다음 작업 ${loop.length}건 진행 승인`;
    else if (branch && (share === '머지' || a.kind === 'pr-merge')) label = `${clip(koWords(subject || '') || `${tab} 변경`, 28)} 머지 승인`;
    else if (subject) label = `${clip(subject, 30)} ${share === '머지' || a.kind === 'pr-merge' ? '머지 승인' : share === '배포' || a.kind === 'deploy' ? '배포 승인' : '승인'}`;
    else label = `${clip(bareTitle(a), 30)} 승인`;
  }
  // 오너 화면에는 에이전트 말(명령·작업 id·상태 코드)을 내보내지 않는다 (screen-text 검사)
  const said = (t: string): string => koWords(plainWords(say(t, tab)));
  const saidOrNull = (t: string | null): string | null => (t === null ? null : koWords(ownerText(t)) || null);
  return { id: a.id, item: a, tab, what: said(what), why: saidOrNull(why), rule: said(rule), then: said(then), action: { label: (said(label).length >= 5 ? said(label) : `${tab} ${kind === 'view' ? '요청 내용 보기' : '요청 승인'}`), kind }, viewWhy, share, branch };
}

/**
 * 개요 결정 목록 하나 (OPS 막힘 카드 + 승인 대기 합침): 여기서 정할 수 있는 것만, 48시간 넘은 건 숨김(삭제 아님),
 * 같은 요청은 한 번. 급한 순서 = 오너 몫의 무거운 종류(실거래 → 키 → 로그인 → 삭제 → 배포 → 머지) 먼저, 같은 종류면 오래 기다린 것 먼저.
 */
export function decisionsOf(pending: ApprovalItem[], now: number): DecisionLine[] {
  const seen = new Set<string>();
  const live = pending.filter((a) => !a.locked && !a.autopilot && !a.autoOk && !a.settled && !isStaleApproval(a, now));
  // 급한 순서: 실제 돈·키·로그인·삭제가 걸린 것 먼저, 그 다음 새로 올라온 것부터 (오래 묵은 배포·머지가 새 멈춤을 가리지 않게)
  const HEAVY: readonly OwnerShare[] = ['실거래', '키', '로그인', '삭제'];
  const rank = (a: ApprovalItem): number => {
    const s = decideBucketOf(a, {}).share ?? ownerShareOf(a);
    return s && HEAVY.includes(s) ? HEAVY.indexOf(s) : HEAVY.length;
  };
  const sorted = [...live].sort((x, y) => rank(x) - rank(y) || Date.parse(y.createdAt) - Date.parse(x.createdAt));
  const out: DecisionLine[] = [];
  for (const a of sorted) {
    const k = approvalKey(a);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(clarityOf(a));
  }
  return out;
}
