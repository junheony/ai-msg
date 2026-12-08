/**
 * 위키 탭: the plain Korean names the owner reads for a wiki page, a folder and a change. The wiki's own headings and its commits are written by
 * and for the bots (English headings, `bots/trading-room: Bot notes — …`, file names with dates and slugs). The tab never shows those in its
 * lists, titles, breadcrumbs, search results or pills: it shows `wikiTitle()` (a Korean name), a relative time and `changeLine()` (a short Korean
 * sentence about what changed). Opened doc bodies are the wiki as written and are not rewritten.
 *
 * A page with no Korean name yet gets one built from its path when that is safe, else from its heading when the heading is Korean and clean, else
 * the folder's Korean name. The unit test renders the tab and fails on any developer string in its chrome, so a new page with a bot-style heading
 * cannot leak one.
 */
import { findDevText } from './devtext';
import { devStringsIn } from './owner-screen-text';

export const DASH = ' · ';

/** A page's Korean name, by its path. The headings of many pages are English or bot-style; this is what the owner sees. */
export const DOC_KO: Record<string, string> = {
  '00-start-here-rules.md': '시작 규칙',
  'README.md': '위키 소개',
  'REPORT.md': '위키 작성 보고',
  'blog-handoff-merged-20261111.md': '네이버 블로그 자동 운영봇 통합 인수인계',
  // work
  'work/decisions.md': '결정 기록',
  'work/open-decisions.md': '열린 결정',
  'work/decisions-triage-20261109.md': '결정 44건 분류',
  'work/decisions-2026-12-03-gemini-neon-auto.md': '제미나이 네온 자동 배정 결정',
  'work/brief-template.md': '작업 지시서 표준 양식',
  'work/handoff-template.md': '세션 인계 양식',
  'work/in-flight.md': '진행 중인 작업',
  'work/in-flight-archive.md': '끝난 작업 보관',
  'work/sessions-handover.md': '모든 봇 세션 진행 상황',
  'work/taste.md': '안목 (디자인 취향)',
  // handoff
  'handoff/HANDOFF-latest.md': '자동 인수인계 최신판',
  'handoff/HANDOFF-2026-11-08.md': '인수인계 11월 8일',
  'handoff/HANDOFF-2026-11-15.md': '인수인계 11월 15일',
  'handoff/HANDOFF-2026-11-21.md': '전 세션 인수인계 11월 21일',
  'handoff/HANDOFF-2026-11-22.md': '전 세션 인수인계 11월 22일',
  'handoff/HANDOFF-2026-12-03-nexus.md': 'NEXUS 인수인계 12월 3일',
  'handoff/HANDOFF-green-lin-forest-2026-11-28.md': '그린린포레스트 커피 이벤트 인수인계',
  'handoff/ASSIGN-2026-11-26.md': '세션 작업 배정 11월 26일',
  'handoff/bot-profiles.md': '팀메이트 봇 프로필',
  'handoff/trading-room-sr_split-fix-proposal-2026-11-26.md': 'Trading Room 수정 제안서',
  // bots
  'bots/index.md': '봇 목록',
  'bots/ai-msg.md': 'Ai-MSG 봇 노트',
  'bots/ai-msg-handoff-20261108.md': 'Ai-MSG 인수인계 11월 8일',
  'bots/ai-crypto-research.md': 'AI 크립토 리서치 봇 노트',
  'bots/arbitrage-nexus.md': '아비트라지 NEXUS 봇 노트',
  'bots/artist.md': '아티스트 봇 노트',
  'bots/blog-automation.md': '블로그 자동화 봇 인수인계',
  'bots/creditscend.md': 'CreditScend 봇 노트',
  'bots/dd-manager.md': 'DD 매니저 봇 노트',
  'bots/english.md': '영어 튜터 봇 노트',
  'bots/game-studio.md': '게임 스튜디오 봇 노트',
  'bots/jeongdo-export.md': '정도수출 봇 노트',
  'bots/marketing.md': '마케팅 봇 노트',
  'bots/naver-blog.md': '네이버 블로그 자동 운영 봇 노트',
  'bots/nft.md': 'NFT 봇 노트',
  'bots/opencheck.md': 'OpenCheck 봇 노트',
  'bots/payback-referral.md': '페이백 레퍼럴 봇 노트',
  'bots/quant.md': 'QUANT 봇 노트',
  'bots/quant-handoff-20261203.md': 'QUANT 인수인계 12월 3일',
  'bots/quant-tuning-log.md': '계정별 엔진 튜닝 이력',
  'bots/rea.md': '리버스 엔지니어링 봇 노트',
  'bots/registry.md': '그록봇과 MSG 고정 세션 목록',
  'bots/risex.md': 'RiseX 봇 노트',
  'bots/trading-room.md': 'Trading Room 봇 노트',
  'bots/trading-room-ver2.md': 'Trading Room 2판 봇 노트',
  'bots/trading-room-ver2-good-entry-zones.md': '좋은자리 후보 인수인계',
  'bots/updown.md': 'UPDOWN 봇 노트',
  'bots/video-automation.md': '영상 자동화 봇 노트',
  'bots/web3-aipet.md': 'Web3 Aipet 봇 노트',
  'bots/web3-bbai.md': 'Web3 BBai 봇 노트',
  'bots/web3-soh.md': 'Web3 Soh 봇 노트',
  'bots/x-bot.md': 'X 봇 노트',
  // infra / ops / design
  'infra/accounts-and-workers.md': '계정과 작업자',
  'infra/infra-board.md': '인프라 상태판',
  'infra/machines.md': '기기와 접속 방법',
  'infra/ports.md': '사용 중인 포트',
  'infra/services.md': '서버 서비스와 타이머',
  'ops/cleanup-20261126.md': '디스크와 서비스 정리 11월 26일',
  'ops/cleanup-survey-20261203.md': '정리 후보 조사',
  'ops/quant-backup-disks.md': 'QUANT 백업 디스크',
  'design/msg-references.md': 'MSG 디자이너 레퍼런스 모음',
  // products
  'products/README.md': '라이브 프로덕트 상태',
  'products/aipet.md': '마이 펫 (PetClaw)',
  'products/bbai.md': 'BoredBrain (BBai)',
  'products/soh.md': 'Savior of Health',
  'products/green-lin-forest.md': '그린린포레스트',
  'products/seoulbox-cloud.md': 'SeoulBox Cloud',
  // goals
  'goals/README.md': '탭별 목표 모음',
  'goals/artist.md': '아티스트 목표',
  'goals/blog.md': '블로그 목표',
  'goals/design.md': '디자인 갤러리 목표',
  'goals/game.md': '게임 목표',
  'goals/home.md': '개요 목표',
  'goals/msg.md': 'MSG 목표',
  'goals/nexus.md': 'NEXUS 목표',
  'goals/nexus-live-ready.md': 'NEXUS 라이브 준비 체크리스트',
  'goals/ops.md': 'OPS 목표',
  'goals/payback.md': '페이백 목표',
  'goals/products.md': '라이브 프로덕트 목표',
  'goals/quant.md': 'QUANT 목표',
  'goals/research.md': '리서치 목표',
  'goals/stable.md': '스테이블 후원 목표',
  'goals/stable-launch.md': '스테이블 후원 출시 체크리스트',
  'goals/stock.md': '주식 목표',
  'goals/trading.md': '트레이딩 목표',
  'goals/video.md': '영상 목표',
  'goals/yapping.md': 'X 봇 목표',
  // research / tools / skills
  'research/arb-accounts.md': '볼 만한 차익과 초단타 계정',
  'research/design-references.md': '디자인 레퍼런스 모음',
  'research/stable-coin-chain-compare.md': '스테이블 후원 코인과 체인 비교',
  'research/stable-kr-legal-memo.md': '스테이블 후원 한국 영업 법률 검토 메모',
  'research/stable-kr-legal-questions.md': '스테이블 후원 법률 검토 질문지',
  'research/stable-kr-legal-sources-verified.md': '스테이블 후원 법률 질문지 근거 확인',
  'research/stable-lawyer-brief.md': '스테이블 후원 변호사 의견서 의뢰 요약서',
  'research/stable-redlines.md': '스테이블 후원 하면 안 되는 기능 목록',
  'tools/mythos.md': '미토스 사용법',
  'tools/self-improve-loop.md': '자기개선 루프 1단계',
  'skills/hub-ui-preview/SKILL.md': '허브 화면 수정과 미리보기 스크린샷 보고',
  // projects
  'projects/_repos.md': '서버의 모든 저장소와 작업 사본',
  'projects/agentic-harness.md': '에이전틱 하네스와 MSG 대시보드 분리',
  'projects/ai-msg.md': 'Ai-MSG (MSG 허브)',
  'projects/arbitrage-nexus.md': '아비트라지 NEXUS 프로젝트',
  'projects/bbai-updown.md': 'BBai 앱과 UPDOWN',
  'projects/boredbrain.md': 'BoredBrain (예전 저장소)',
  'projects/cblabx-lab.md': 'CBLabx 연구소',
  'projects/disk-layout.md': '디스크 배치와 재조정',
  'projects/feeback-risex.md': 'Feeback 과 RiseX 도구',
  'projects/fleet-control.md': 'Hermes 플릿 대시보드',
  'projects/game-studio.md': '게임 스튜디오 프로젝트',
  'projects/green-lin-forest.md': '그린린포레스트 커피 이벤트',
  'projects/jobs-nexus-onchain.md': 'NEXUS 와 온체인 단발 작업',
  'projects/misc-projects.md': '기타 단발 프로젝트',
  'projects/msg-studio.md': 'MSG 게임 스튜디오 화면',
  'projects/nexus-listing-board-retire.md': '상장 보드 자동 내림',
  'projects/nexus-systemd-fleet.md': 'NEXUS 서버 서비스 묶음',
  'projects/onchain-forensics-misc.md': '온체인 포렌식과 감시',
  'projects/onchain-radar.md': '온체인 레이더',
  'projects/petclaw.md': 'PetClaw (마이 펫)',
  'projects/petclaw-worktrees.md': 'PetClaw 작업 사본',
  'projects/prediction-polymarket.md': '예측 시장 리서치',
  'projects/quant.md': 'QUANT 프로젝트',
  'projects/re-reverse-engineering.md': '트레이딩 봇 리버스 엔지니어링',
  'projects/referral-payback.md': '레퍼럴과 페이백',
  'projects/seoulbox-cloud.md': 'SeoulBox Cloud (컴퓨팅 임대)',
  'projects/shorts-video.md': '쇼츠와 영상 자동화',
  'projects/soh.md': 'SoH (Savior of Health)',
  'projects/space-desk.md': 'SPACE 데스크',
  'projects/stable-donation.md': '스테이블 후원 플랫폼',
  'projects/stock-arb-semicon.md': '주식 차익 엔진과 반도체 분석',
  'projects/telegram-agentic-routing.md': '텔레그램 토픽 라우팅',
  'projects/trading-research-misc.md': '트레이딩 리서치 기타',
  'projects/trading-room.md': 'Trading Room 프로젝트',
  'projects/trading-room-handoff-20261203.md': 'Trading Room 인수인계 12월 3일',
  'projects/usage-deck.md': '사용량 덱',
  'projects/x402.md': 'x402 에이전트 결제',
  'projects/yapping-bot.md': '야핑 봇',
};

/** The open decisions, said in Korean by their number (the page itself is written in English for the bots). */
export const OPEN_DECISION_KO: Record<number, { text: string; area: string }> = {
  1: { text: 'MSG 판매 모델과 라이선스, 출시 체크리스트', area: 'Ai-MSG' },
  2: { text: '추천 스킬 4개 설치', area: '도구' },
  3: { text: '산사 절 아이디어', area: '오너 아이디어' },
  4: { text: 'QUANT AWS 서버 업그레이드', area: 'QUANT' },
  5: { text: 'UPDOWN 스테이징 재시작과 인증 비밀값, 감시 설정', area: 'UPDOWN · Web3 BBai' },
  6: { text: '2판 v6 디자인과 v5 이관', area: 'Trading Room 2판' },
  7: { text: 'BBai 한글 제거와 BBai 게임 PR', area: 'Web3 BBai' },
  8: { text: 'Grok 과 Gemini 다시 로그인', area: '계정' },
  9: { text: 'Typecast 키', area: '영상 자동화' },
  10: { text: '폰 푸시', area: 'Ai-MSG' },
  11: { text: 'NEXUS 엔진 다시 불러오기', area: '아비트라지 NEXUS · Ai-MSG' },
  12: { text: '오래된 Ai-MSG 병합 요청 4건 닫기', area: 'Ai-MSG' },
  13: { text: '질문 3개 (서버에 내용이 기록되지 않음)', area: '블로그 자동화' },
  14: { text: '질문 3개와 메일 발송 승인', area: '정도수출 봇' },
  15: { text: '로그인 연동, 메일 발송, 데이터베이스, 약관', area: '페이백 레퍼럴' },
  16: { text: '프로필 소개글', area: 'X 봇' },
  17: { text: '시즌 2', area: 'Web3 Soh' },
  18: { text: '시즌 3 서명 10개', area: 'Web3 Aipet' },
  19: { text: '결정 7건과 실제 주문, 상업용 MVP 결정 11건', area: '아비트라지 NEXUS' },
  20: { text: 'Claude 계정 c 해지 여부', area: 'QUANT' },
  21: { text: 'BscScan API 키', area: 'DD 매니저' },
  22: { text: '키보드 모델과 표시 방식', area: '영어 튜터' },
  23: { text: 'MSG 연동 선택', area: '아티스트' },
  24: { text: 'TradingView 지표 판매 여부', area: 'Trading Room' },
  25: { text: '서버 축소 (월 75달러 안팎)', area: 'Web3 BBai' },
  26: { text: 'Tailscale 공유 사용자가 관리자 권한을 가진 문제', area: '인프라 · 보안' },
  27: { text: 'Grok Bot 박스 디스크 88퍼센트 (오너 허락 없이 지우지 않음)', area: '인프라' },
  28: { text: '텔레그램 음성 채팅 봇 진행 여부', area: '새 봇' },
  29: { text: 'QUANT MSG 카드에서 빗썸 계정 3개 빼기, 업비트 포함 자동 카드', area: 'Ai-MSG · QUANT' },
  30: { text: '11월 3일 누락 항목 다시 배정', area: 'Ai-MSG' },
  31: { text: '독도 이후 계획 (수수료 소모 중단, 레퍼럴 프로모 코드)', area: 'RiseX' },
  32: { text: 'Trading Room SR 갱신 실행', area: 'Trading Room' },
};

const FOLDERS: Record<string, string> = {
  '': '기본 문서', bots: '봇별 노트', work: '작업 · 결정', handoff: '인수인계', log: '월별 기록', goals: '목표', projects: '프로젝트', infra: '인프라', design: '디자인', evals: '평가 자료', ops: '운영', products: '프로덕트', research: '리서치', skills: '스킬', tools: '도구',
  // the folders that are the owner's views (a sub-folder key is `top/sub`)
  daily: '아침 요약', autorec: '자동 기록', tips: 'X 팁',
};
export const folderLabel = (f: string): string => FOLDERS[f] ?? (hasHangul(f) ? f : '기타 문서');
const hasHangul = (s: string) => /[가-힯]/.test(s);

/** Text a person would not write for the owner: a path, a file name, an identifier, a commit prefix, a report word. */
export function hasDevString(s: string): boolean {
  return devStringsIn(s).length > 0 || findDevText(s).length > 0 || /[~\/]\w/.test(s) || /(^|\s)[a-z][a-z-]*:\s/i.test(s.replace(/^https?:/, ''));
}

const md = (m: number, d: number) => `${m}월 ${d}일`;

/** A Korean name built from a date-shaped file name in the automatic folders, else null. */
function datedName(rel: string): string | null {
  let m: RegExpExecArray | null;
  if ((m = /^xtip-(\d{4})(\d{2})(\d{2})\.md$/.exec(rel))) return `X 팁 ${md(Number(m[2]), Number(m[3]))}`;
  if ((m = /^log\/digest\/(\d{4})-(\d{2})-(\d{2})\.md$/.exec(rel))) return `아침 요약 ${md(Number(m[2]), Number(m[3]))}`;
  if ((m = /^log\/(\d{4})-(\d{2})(?:-(\d{2})-[\w-]+)?\.md$/.exec(rel))) return m[3] ? `${Number(m[2])}월 ${Number(m[3])}일 영상 주제 점검` : `${Number(m[2])}월 기록`;
  if ((m = /^log\/(autopilot|rsi)\/(\d{4})-(\d{2})-(\d{2})\.md$/.exec(rel))) return `${m[1] === 'autopilot' ? '자동 운영 기록' : '자동 점검 기록'} ${md(Number(m[3]), Number(m[4]))}`;
  if ((m = /^log\/(boss|usage-audit)\/(\d{4})-(\d{2})-(\d{2})\.md$/.exec(rel))) return `${m[1] === 'boss' ? '보스 주간 요약' : '사용량 감사'} ${md(Number(m[3]), Number(m[4]))}`;
  if ((m = /^log\/lessons\/proposals-(\d{4})-(\d{2})-(\d{2})\.md$/.exec(rel))) return `주간 제안 ${md(Number(m[2]), Number(m[3]))}`;
  if ((m = /^log\/lessons\/weekly-(\d{4})-W(\d{2})\.md$/.exec(rel))) return `교훈 장부 주간 표 ${Number(m[2])}주차`;
  if (rel === 'log/lessons/weekly-top.md') return '교훈 장부 주간 표 (최신)';
  if ((m = /^evals\/hub-ui-preview\/cases\/(\d{4})-(\d{2})-(\d{2})-([\w-]+)\/(\w+)\.md$/.exec(rel))) {
    const kind = ({ great: '좋은 예', input: '입력', notes: '메모' } as Record<string, string>)[m[5]!] ?? '자료';
    return `${EVAL_CASE[m[4]!] ?? '평가'} ${kind} ${md(Number(m[2]), Number(m[3]))}`;
  }
  if (rel === 'evals/hub-ui-preview/grader.md') return '채점기 지시문';
  return null;
}
const EVAL_CASE: Record<string, string> = { 'nexus-readability': 'NEXUS 가독성 평가', 'trading-design': '트레이딩 디자인 평가', 'hub-bottleneck': '허브 병목 평가', 'terminal-design': '터미널 디자인 평가', 'quant-layout': 'QUANT 레이아웃 평가' };

/** The Korean name the owner reads for a page. */
export function wikiTitle(rel: string, heading?: string): string {
  const known = DOC_KO[rel];
  if (known) return known;
  const dated = datedName(rel);
  if (dated) return dated;
  const h = (heading ?? '').replace(/[`*_]/g, '').trim();
  if (h && hasHangul(h) && !hasDevString(h)) return h.slice(0, 80);
  const top = rel.includes('/') ? rel.slice(0, rel.indexOf('/')) : '';
  return folderLabel(viewOf(rel) === top ? top : viewOf(rel));
}

/* ───────── folders as the owner sees them ───────── */

/** Where a page is listed: the automatic pages (digests, auto records, X tips, evaluation cases) get their own folder, apart from the hand-written ones. */
export function viewOf(rel: string): string {
  if (/^log\/digest\//.test(rel)) return 'daily';
  if (/^xtip-\d{8}\.md$/.test(rel)) return 'tips';
  if (/^log\/(autopilot|rsi)\//.test(rel)) return 'autorec';
  if (/^evals\//.test(rel)) return 'evals';
  return rel.includes('/') ? rel.slice(0, rel.indexOf('/')) : '';
}

/** The order of the folders in the left column. */
export const VIEW_ORDER = ['', 'work', 'handoff', 'bots', 'goals', 'projects', 'log', 'infra', 'ops', 'products', 'design', 'research', 'skills', 'tools', 'daily', 'tips', 'autorec', 'evals'];

/** Pages the home list must not lead with: written by a script every day, or for the bots' own evaluation. */
export function isAutoPage(rel: string): boolean {
  return /^log\/(digest|autopilot|rsi)\//.test(rel) || /^xtip-\d{8}\.md$/.test(rel) || /^evals\//.test(rel) || /^handoff\/HANDOFF-latest\.md$/.test(rel) || /\.bak/i.test(rel);
}

/** A commit a script made (the morning digest and the automatic handoff), by its subject. */
export const isAutoCommit = (subject: string): boolean => /^digest:/i.test(subject.trim()) || /\(auto[,)]/i.test(subject) || /morning digest|자동 갱신/i.test(subject);

/* ───────── what changed, said plainly ───────── */

/**
 * A short Korean sentence about the change. The commit text itself is never shown; only its kind is read from it, and a subject that is itself
 */
export function changeLine(subject: string, rel: string): string {
  const s = subject.trim();
  const added = /추가|added|new\b/i.test(s);
  if (rel === 'work/decisions.md' || rel === 'work/open-decisions.md' || rel.startsWith('work/decisions-')) return '결정 기록이 갱신됐어요.';
  if (rel === '00-start-here-rules.md') return '기본 규칙이 바뀌었어요.';
  if (rel === 'work/taste.md') return '디자인 안목 기록이 갱신됐어요.';
  if (rel === 'work/brief-template.md' || rel === 'work/handoff-template.md') return '작업 지시서와 인수인계 양식이 정리됐어요.';
  if (rel.startsWith('bots/')) return added || /Bot notes/i.test(s) ? '봇 노트가 추가됐어요.' : '봇 노트가 갱신됐어요.';
  if (rel.startsWith('handoff/') || /인수인계|handoff/i.test(s)) return '인수인계 내용이 새로 정리됐어요.';
  if (rel.startsWith('goals/')) return '목표 문서가 갱신됐어요.';
  if (rel.startsWith('projects/')) return '프로젝트 문서가 갱신됐어요.';
  if (rel.startsWith('skills/')) return '작업 요령 문서가 갱신됐어요.';
  if (rel.startsWith('infra/')) return '서버와 계정 문서가 갱신됐어요.';
  if (rel.startsWith('work/')) return '작업 문서가 갱신됐어요.';
  if (rel.startsWith('design/')) return '디자인 문서가 갱신됐어요.';
  if (rel.startsWith('research/')) return '조사 자료가 갱신됐어요.';
  if (rel.startsWith('log/')) return '월별 기록이 갱신됐어요.';
  return '내용이 바뀌었어요.';
}

/**
 * A search result's line of context, with the developer strings taken out: paths, file names, `key=value`, identifiers, commit prefixes,
 * report words. What is left is the words around the match. Returns '' when nothing readable is left, and the row shows the title alone.
 */
export function cleanSnippet(snippet: string): string {
  let s = snippet;
  // code spans and quotes around them
  s = s.replace(/`[^`]*`/g, ' ');
  // a commit prefix at the start of a line inside the snippet ("digest: 2026-…")
  s = s.replace(/(^|\s)(?:digest|docs|wiki|quant|quant-tuning-log|handoff|bots?|rules|tools|design|bbai|stable|research|goals|log|assign|products(?:\([\w-]+\))?|nexus-live-ready|creditscend|payback-referral|x-bot|handover|ai-msg|secret guard):/gi, '$1 ');
  s = s.replace(/(?:~|\.{1,2}\/|\/home\/|(?<![\w.-])\/)[\w.\/@-]+/g, ' ');
  s = s.replace(/\b(?:[\w.-]+\/)+[\w.-]+/g, (m) => /^[\d.\/]+$/.test(m) ? m : ' ');
  s = s.replace(/\b[\w-]+\.(?:md|sh|tsx?|mjs|jsx?|py|jsonl?|ya?ml|toml|log|csv|env|bak)\b/gi, ' ');
  s = s.replace(/\b[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)+\b/g, ' ');
  s = s.replace(/\b[a-z]+(?:[A-Z][a-z0-9]*)+\b/g, ' ');
  s = s.replace(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g, ' ');
  s = s.replace(/\bSTATUS:\s*\w+|\b(?:REPORT|BRIEF|DONE|BLOCKED)\b/g, ' ');
  s = s.replace(/[*#>|]+/g, ' ').replace(/\(\s*\)|\[\s*\]|（\s*）/g, ' ').replace(/\s+([,.)\]])/g, '$1').replace(/\s{2,}/g, ' ').replace(/^[\s…,.;:-]+|[\s,;:-]+$/g, '').trim();
  // 홀로 남은 물결표("ls ~")는 집 폴더 표시라 개발자 글자다.
  s = s.replace(/(^|\s)~(?=\s|$)/g, '$1 ').replace(/\s{2,}/g, ' ').replace(/^[\s…,.;:-]+|[\s,;:-]+$/g, '').trim();
  const words = s.replace(/[…\s]/g, '');
  if (words.length < 4) return '';
  // 다 지운 뒤에도 개발자 글자가 남아 있으면 줄을 통째로 뺀다 (제목만 보인다).
  return devStringsIn(s).length > 0 ? '' : s;
}
