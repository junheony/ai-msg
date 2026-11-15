/**
 * 자동 승인 규칙 (owner 2026-11-16 00:24 "이런거 그냥 다 승인해 크리티컬이 아니잖아" / "알아서 좀 개선하는 자가 개선 루프
 * 돌리라구"): which open approval cards no longer wait for the owner. One rule for the server (approvals.list marks
 * `autoOk`), msg-autopilot (approves and carries them out) and the 개요 / Telegram mirror (decide-rule.ts: `auto` bucket).
 *
 * Order matters: the owner-only list is read first and wins; then a card is automatic only when it is one of the safe
 * kinds below; anything else (unsure) stays the owner's.
 *   owner-only — real trading / orders / money-moving account settings, deposits and withdrawals, keys and secrets,
 *                logins, any deletion, forced restarts, ARMED/FSD, the protected units and ports, trading engines and
 *                exchanges, other servers, a branch the owner put in hold.json, and changes to these rules themselves
 *   automatic  — merges (shipped only after test + typecheck + build + forbidden-text check), restarts of MSG's own
 *                services, file moves, loop/tool installs, design/text fixes, re-runs and retries
 */

export type AutoWhat = 'merge' | 'restart' | 'move' | 'install' | 'text' | 'rerun';

export const AUTO_LABEL: Record<AutoWhat, string> = {
  merge: '머지 (테스트·빌드 통과 후)',
  restart: 'MSG 서비스 재시작',
  move: '파일 옮기기',
  install: '루프·도구 설치',
  text: '디자인·문구 고치기',
  rerun: '다시 돌리기',
};

export type AutoVerdict = { auto: true; what: AutoWhat; label: string } | { auto: false; why: string };

export interface AutoInput {
  kind?: string;
  title: string;
  humanTitle?: string | null;
  humanSummary?: string | null;
  detail?: string | null;
  deploy?: { target?: string } | undefined;
  /** What a merge would bring in (commit subjects, changed files), when the caller read the branch. */
  extra?: string;
}

/** Weightiest first; the first that matches is the reason shown. */
const OWNER_ONLY: { why: string; re: RegExp }[] = [
  { why: '실거래·주문·돈', re: /실거래(?!\s*(?:비교|기록|데이터|결과|대비|내역))|실전|실주문|실계좌|라이브\s*(?:전환|매매|주문|켜|결정|시작|테스트)|\bgo[\s_-]*live\b|\blive\b(?!\s*(?:preview|재촬영|reload))|real[\s_-]*(?:order|money|account|trad\w*)|주문\s*(?:크기|수량|넣|내|켜)|\border(?:s|ing)?\b|입금|출금|입출금|송금|\bdeposit\w*|\bwithdraw\w*|\btransfer\w*\b(?![\s_-]*(?:learning|style))|증거금|\bmargin\b|레버리지|\bleverage\b|\bbalance\w*\b|잔고|\bpnl\b|손익/i },
  { why: '거래 엔진·거래소', re: /거래소|바이낸스|빗썸|업비트|\bbinance\b|\bbithumb\b|\bupbit\b|\bHan\b|한\s*(?:엔진|봇|계정)|\bIOC\b|따리|\bddari\b|\bperp\w*|퍼프|선물|\bfutures?\b|포지션|\bposition\w*\b|\bquant\b|퀀트|\bcheon\b|천억|\bhitrun\b|\bwallets?\b|지갑|\bonchain\b|온체인|\bstandx\b/i },
  { why: '키·비밀 값', re: /(?:API|비밀|개인|거래소|지갑|봇)\s*키|\b(?:api|secret|private|signing)[\s_-]*keys?\b|\bkeys?[\s_-]*(?:rotat\w*|swap|change)\b|시크릿|\bsecrets?\b|\bmnemonic\b|\bseed[\s_-]*phrase\b|토큰|\btoken\b|\.env\b|\benv\s*파일|password|비밀번호/i },
  { why: '로그인·계정', re: /로그인|\blog[\s-]?in\b|계정|\baccounts?\b|\bsudo\b|\bsshd?\b|2FA|\bOTP\b|BotFather|인증\s*(?:코드|번호)/i },
  { why: '삭제', re: /삭제|지우|지움|지워|\bdelet\w*|\bremov\w*|\bpurge\w*|\bprune\w*|\brm\s+-|\bunlink\w*|\bdrop\s+table\b|\btruncat\w*|\bclean[\s-]?up\b|디스크\s*정리|보관\s*(?:기간)?\s*줄|\bretention\b/i },
  { why: '강제 재시작·종료', re: /강제|\bforce\w*|\bkill\w*|SIGKILL|\bsystemctl\s+(?:stop|disable|mask)\b|멈추|정지/i },
  { why: 'ARMED·FSD', re: /\barm(?:ed|ing)?\b|무장|\bFSD\b|fsd[\s_-]/i },
  { why: '보호된 서비스·포트', re: /cblabx|trading-status|go-live-status|hermes|nexus-engine|fsd-supervisor|\bcollectors?\b|수집기|ob-collector|\b(?:8771|8783|8792|8793|8830)\b/i },
  { why: 'NEXUS·트레이딩 쪽 변경', re: /NEXUS|넥서스|arbitrage-nexus|risk\.ya?ml|ledger|장부|anchors\.jsonl/i },
  { why: '오너가 직접 보류한 브랜치', re: /hold\.json\s*·/ },
  { why: '자동 승인·잠금 규칙 자체를 바꿈', re: /auto-approve\.ts|decide-rule\.ts|owner-share\.ts|controls\/guard\.ts|approvals\.ts\b/ },
  // a job that stopped to ask (which branch, a or b) files a card whose title still says 머지; approving it answers nothing
  { why: '오너가 골라야 하는 질문', re: /자동\s*승인으로\s*답할\s*수\s*없|택\s*1|어느\s*(?:쪽|브랜치|것)|(?:대상|브랜치)[^\n]{0,12}(?:지정|선택)\s*필요|정해\s*(?:주|줘)|골라\s*(?:주|줘)|알려\s*주세요/ },
  { why: '공개 게시·외부 배포', re: /공개\s*(?:배포|게시|발행)|\bpublish\w*|발행|\bpush\b[^\n]*\b(?:origin|github|remote)\b|운영\s*반영|\bprod(?:uction)?\b/i },
];

/** The safe kinds, in order. A restart is MSG's own only when every unit it names is MSG's. */
const SAFE: { what: AutoWhat; re: RegExp }[] = [
  { what: 'merge', re: /머지|병합|합치기|합치|\bmerg(?:e|es|ed|ing)\b|\bPR\b/i },
  { what: 'restart', re: /재시작|다시\s*켜|\brestart\w*|\breload\b/i },
  { what: 'move', re: /옮기|옮겨|이동|\bmove\w*\b|\bmv\b|\brelocat\w*/i },
  { what: 'install', re: /설치|\binstall\w*|\benable\w*\b[^\n]*\b(?:timer|loop|tool)\b|타이머|\btimers?\b|\bcron\b|루프|\bloop\b|도구|\btool\w*/i },
  { what: 'text', re: /디자인|문구|글자|텍스트|레이아웃|폰트|\bfont\w*|\bcopy\b|\bwording\b|\btypo\w*|오타|번역|라벨|\blabels?\b|아이콘|\bicons?\b|색(?:상|깔)?\b|\bUI\b|화면|\bdesign\w*|\bdevtext\b|\bcss\b/i },
  { what: 'rerun', re: /다시\s*(?:돌리|시키|실행|찍)|재실행|재시도|재촬영|\bre-?run\w*|\bretr(?:y|ies|ied)\b/i },
];

/** The msg-autopilot 「머지 승인 필요」 boilerplate says how to lift a hold by hand ("항목을 지우고") — not a delete ask. */
const BOILERPLATE = /풀려면\s*~\/\.msg\/autopilot\/hold\.json 의 항목을 지우고 표식을 정리하면 됩니다\.?/g;

/** A merge is automatic only once its checks pass: a card that says a test or gate still fails stays the owner's. */
const FAILING = /(?<!\b0\s)\bfail(?:s|ed|ing|ure)?\b|실패|깨짐|\bbroken\b/i;

const unitNames = (text: string): string[] => [...text.matchAll(/\b([a-z][a-z0-9]*(?:[-_][a-z0-9]+)+)\.(?:service|timer)\b/gi)].map((m) => m[1]!.toLowerCase());
const msgUnit = (u: string) => /^(?:ai-msg|msg-[a-z0-9-]+)$/.test(u);

/** The owner-only reason in a card's text, or null. Exported for buttonsOf (Telegram: 「MSG에서 열기」 only). */
export function ownerOnlyWhy(a: AutoInput): string | null {
  const text = textOf(a);
  for (const r of OWNER_ONLY) if (r.re.test(text)) return r.why;
  if (a.kind === 'deploy' && !/^(?:ai-msg|msg)\b/i.test(a.deploy?.target ?? '')) return '다른 서버 배포';
  return null;
}

export function autoApproveOf(a: AutoInput): AutoVerdict {
  const owner = ownerOnlyWhy(a);
  if (owner) return { auto: false, why: owner };
  const head = `${a.title}\n${a.humanTitle ?? ''}`;
  const all = textOf(a);
  // what is asked is in the title; a pr-merge card is a merge whatever its title says
  const what: AutoWhat | undefined = a.kind === 'pr-merge' ? 'merge' : SAFE.find((s) => s.re.test(head))?.what;
  if (!what) return { auto: false, why: '자동 처리 목록에 없는 일' };
  if (what === 'merge' && FAILING.test(all)) return { auto: false, why: '테스트·검사가 아직 실패' };
  if (what === 'restart') {
    const units = unitNames(all);
    const mine = /\bai-msg\b|\bmsg-[a-z0-9-]+|\bMSG\b|허브/i.test(head);
    if (units.some((u) => !msgUnit(u)) || (!units.length && !mine)) return { auto: false, why: 'MSG 밖 서비스 재시작' };
  }
  return { auto: true, what, label: AUTO_LABEL[what] };
}

function textOf(a: AutoInput): string {
  return [a.title, a.humanTitle ?? '', a.humanSummary ?? '', (a.detail ?? '').slice(0, 2000), a.extra ?? '']
    .join('\n')
    .replace(BOILERPLATE, ' ');
}
