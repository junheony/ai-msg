/**
 * 게임 스튜디오 · 게임마다 "다음 단계" (owner 2026-11-10 23:18: "너가 알아서 추천해서 다음작업 실행을 누를 수 있게 해줘야지").
 * Rule-based, from what the studio already reads: the manifest's stages (evidence found), its pending approvals, the
 * game's newest job and its REPORT, and whether a playable build exists. Manifests are never written here.
 *   - run      → the card's [실행]: a brief an agent can start right away (no merge/deploy/push/delete words outside the
 *                "금지:" line, so tab/run starts it, 201).
 *   - approval → [출시 승인 요청] / [승인 요청]: the title and brief say 출시(배포) / 합치기(머지) 승인 요청 on purpose, so
 *                tab/run files it to 정하실 일 (202) instead of starting anything.
 *   - working  → an agent is on it; no button.
 */
import type { StudioAgent, StudioGame, StudioNext, StudioStage } from '../../shared/hub-types';
import { risksOf } from './controls/next';

/** The Saltline quality analysis every game brief points to (read first). */
export const QUALITY_DOC = '~/jobs/fable-artifact-1110/ANALYSIS.md';
export const QUALITY_STANDARD = '~/jobs/_standards/GAME-QUALITY-BRIEF.md';
/** The studio manifests' folder as an agent reads it (the live checkout). */
export const MANIFEST_DIR = '~/ai-msg/studio/games';

const QUALITY_LINES = [
  `- 품질 기준: 시작 전에 ${QUALITY_DOC} (Saltline 역분석, 특히 9·10절)와 ${QUALITY_STANDARD} 를 먼저 읽고 그 기준을 따른다. 핵심:`,
  '  · 범위는 작게: 한 판·한 화면·한 보상 순간에 집중하고, 빈 화면·임시 UI·"준비 중" 칸은 남기지 않는다.',
  '  · 아트 방향 한 문장, 색 5~6개, 글꼴 2개를 먼저 적고 모든 화면에서 지킨다. 타이틀·로비는 실제 게임 장면 위의 가벼운 오버레이.',
  '  · 캡처 → 비평 → 수정을 3회 이상 돌린다 (1440×900, 390×844). 정지 화면 한 장이 "진짜 게임 같다"가 될 때까지.',
  '  · 화질 단계(저·중·고)와 휴대폰 자동 선택, 프레임 시간 측정. 핵심 동작마다 손맛(소리·흔들림·빛) 피드백.',
  '  · 고정 시드, 캡처용 주소, 간단한 벤치 같은 자기 검증 장치를 코드에 남기고 결과 숫자를 보고서에 적는다.',
];
const FENCE_LINE = '- 금지: 배포·push·main 머지·스토어 제출·삭제·실결제·외부 게시. 꼭 필요하면 msg-approve request 로 승인함에 올리고 보고서 둘째 줄에 `승인 대기: <id>` 를 적는다.';

/** Status words for a brief: no 출시 (a run brief must not read as a deploy ask). */
const STATUS_KO: Record<StudioGame['status'], string> = { live: '공개 중', candidate: '공개 후보', building: '제작 중', concept: '기획 중', paused: '보류', unknown: '상태 미상' };
const STAGE_STEP: Partial<Record<StudioStage['id'], { step: string; todo: string[]; done: string }>> = {
  concept: { step: '기획 마무리: 핵심 재미 한 줄과 한 판 흐름 정하기', todo: ['핵심 동작·목표·보상 순간을 한 쪽짜리 기획서로 쓴다', '참고 게임 화면 3장과 우리 게임 목표 화면 스케치를 남긴다'], done: '기획서와 목표 화면이 게임 폴더에 있고 보고서에 요약됨' },
  assets: { step: '게임 자료 만들기: 그림·소리를 기준 품질로 채우기', todo: ['임시 그림·소리를 직접 생성한 자료로 바꾼다', '자료마다 출처·사용 권한을 표로 남긴다'], done: '임시 자료 0개, 자료 출처 표가 보고서에 있음' },
  build: { step: '플레이 가능한 빌드 만들기', todo: ['처음부터 끝까지 한 판이 도는 빌드를 만든다', '빌드 명령과 결과 숫자를 보고서에 적는다'], done: '빌드가 성공하고 한 판을 끝까지 플레이한 캡처가 있음' },
  test: { step: '플레이 점검 통과시키기: 자동 테스트와 화면 캡처 비교', todo: ['자동 테스트를 돌려 실패를 고친다', '1440·390 캡처로 겹침·잘림을 확인하고 고친다'], done: '테스트 실패 0, 1440·390 캡처에 겹침·잘림 없음' },
  preview: { step: '미리보기 만들기: 휴대폰 폭에서 바로 열리는 플레이 화면과 캡처', todo: ['로컬에서 바로 열리는 미리보기 빌드를 만든다 (공개 주소 금지)', '타이틀·플레이 중·결과 화면을 1440·390 으로 캡처한다'], done: '미리보기 빌드 파일과 캡처 6장 이상이 보고서에 경로로 있음' },
};

/** Words in a manifest note that point at a concrete next step (first match wins for the card's line). */
const TOPICS: { re: RegExp; step: string; todo: string; done: string }[] = [
  { re: /실기기|휴대폰|모바일|phone|GPU|성능|PHONE-STEP/i, step: '휴대폰 점검 준비: 설치 파일, 5분 점검표, 자동 성능 측정', todo: '오너가 휴대폰에서 5분 안에 끝낼 수 있는 점검표 1장과 설치 파일 위치를 준비하고, 에뮬레이터·브라우저로 프레임 시간을 재서 느린 화면을 먼저 고친다', done: '점검표 1장 + 설치 파일 경로 + 프레임 시간(p50/p90) 숫자가 보고서에 있음' },
  { re: /라이선스|license|OFL|폰트|글꼴|CC[\s-]?BY|상표|\bIP\b/i, step: '자료 사용 권한 점검: 글꼴·그림·소리·차량 모델 출처 표', todo: '게임에 들어간 글꼴·그림·소리·3D 모델의 출처와 사용 조건을 표로 정리하고, 위험한 항목은 직접 만든 대체안을 준비한다', done: '모든 자료의 출처 표 + 위험 항목 대체안(캡처 포함)이 보고서에 있음' },
  { re: /AdMob|광고/i, step: '광고 연동 확인: 테스트 광고로 흐름 점검', todo: '테스트 광고 단위로만 광고 표시·보상 흐름을 확인한다 (실제 광고 ID 금지)', done: '테스트 광고 흐름 캡처와 로그가 보고서에 있음' },
];

export interface GameNextInput {
  game: Pick<StudioGame, 'id' | 'title' | 'status' | 'stages' | 'approvals' | 'nextAction' | 'play'>;
  /** The manifest's file name in studio/games. */
  file: string;
  /** Repo paths as the manifest lists them (`~/…`). */
  repos: { path: string | null; readonly: boolean }[];
  agents: StudioAgent[];
  /** Job folders whose report is worth reading first (newest first, `~/…/`). Never the report file path itself. */
  reports: string[];
}

const RELEASE_RE = /출시|공개|라이브|release|배포|스토어/i;
const MERGE_RE = /머지|merge|합치/i;
/** Job ids, branches, approval ids and paths out of a note before it goes in a brief. */
const plainNote = (t: string): string => t.replace(/\(\s*(?:queue-\d+\s*\/?\s*)?\d*\s*\)/g, '').replace(/queue-\d+\s+\S+:?/g, '').replace(/STATUS:\s*\w+\s*·?/g, '').replace(/승인 대기:\s*\S+/g, '').replace(/\s+/g, ' ').trim();
const lastAt = (a: StudioAgent): string => [a.lineAt, a.reportAt].filter(Boolean).sort().reverse()[0] ?? '';

/**
 * A game's name in a run brief. "Brain Merge" would read as a merge ask to the risk words, so a name that trips them
 * carries a "없이" in its own clause (the guard reads a clause with it as a constraint, not an ask).
 */
export const runName = (title: string): string => (risksOf(title).length ? `"${title}" (게임 이름일 뿐 합치기·배포 없이)` : title);

/** A path or name list that trips the risk words ("~/bbai-codex/proto-merge") gets the same "없이" marker, kept in one clause. */
const mark = (text: string): string => (risksOf(text).length ? `${text} (이름·경로일 뿐 합치기·배포 없이)` : text);

function common(i: GameNextInput, stageLine: string, name = i.game.title): string[] {
  const repos = i.repos.filter((r) => r.path).slice(0, 3).map((r) => `${r.path}${r.readonly ? ' (원본 읽기만)' : ''}`);
  return [
    `- 게임: ${name} (${STATUS_KO[i.game.status]})`,
    `- 게임 폴더: ${repos.length ? mark(repos.join(' · ')) : '매니페스트의 repos 참고'}`,
    `- 매니페스트: ${mark(`${MANIFEST_DIR}/${i.file}`)} — 스튜디오 카드의 근거. 단계 증거·nextAction 은 이번 결과에 맞게 고쳐도 되고 다른 필드는 그대로 둔다`,
    ...(i.reports.length ? [`- 먼저 읽을 최근 보고서(폴더 안 보고서 파일): ${mark(i.reports.slice(0, 2).join(' · '))}`] : []),
    `- 지금 상태: ${stageLine}`,
  ];
}

/** Stage words without 출시 (a run brief must not read as a deploy ask): the release stage reads 공개본 있음. */
const STAGE_WORD: Record<StudioStage['id'], string> = { concept: '기획', assets: '게임 자료', build: '빌드', test: '플레이 점검', preview: '미리보기', approval: '오너 승인', release: '공개본 있음' };
function stageLine(stages: StudioStage[]): string {
  const done = stages.filter((s) => s.state === 'done').map((s) => STAGE_WORD[s.id]);
  const cur = stages.find((s) => s.state === 'active' || s.state === 'blocked');
  return `${done.length ? `${done.join('·')} 완료` : '완료 단계 없음'}${cur ? ` · 지금 ${STAGE_WORD[cur.id]}${cur.state === 'blocked' ? ' (막힘)' : ''}` : ''}`;
}

/** A plain run (no merge/deploy word may reach risksOf outside the 금지 line). */
function runNext(i: GameNextInput, step: string, why: string, todo: string[], done: string, note: string | null): StudioNext {
  const memo = note && !risksOf(note).length ? [`- 매니페스트 메모: ${note}`] : [];
  const brief = [
    ...common(i, stageLine(i.game.stages), runName(i.game.title)), ...memo,
    `- 다음 단계: ${step}`,
    '- 할 일:', ...todo.map((t) => `  · ${t}`),
    `- 완료 조건: ${done}`,
    ...QUALITY_LINES,
    '- 보고서: 맨 위에 쉬운 한국어 요약, 실제로 돌린 테스트·빌드 명령과 끝줄 숫자, 캡처 경로. 마지막 줄은 STATUS: DONE 또는 STATUS: BLOCKED: <이유>.',
    FENCE_LINE,
  ].join('\n');
  return { kind: 'run', step, why, done, title: `${runName(i.game.title)} · ${step}`.slice(0, 160), brief, release: false };
}

/** The game's next step (null: nothing to suggest, e.g. paused). */
export function gameNext(i: GameNextInput): StudioNext | null {
  const g = i.game;
  if (g.status === 'paused') return null;
  const agents = i.agents.slice().sort((a, b) => lastAt(b).localeCompare(lastAt(a)));
  if (agents.some((a) => a.state === 'working')) return { kind: 'working', step: '에이전트가 작업 중이에요. 끝나면 다음 단계를 다시 추천해요', why: '진행 중인 작업과 겹치지 않게 기다려요', done: '작업이 끝나고 보고서가 올라옴', title: g.title, brief: '', release: false };
  const note = g.nextAction ? plainNote(g.nextAction.text) || null : null;
  const pending = g.approvals.filter((a) => a.state === 'pending');
  const approvalStage = g.stages.find((s) => s.id === 'approval');
  const releaseDone = g.stages.find((s) => s.id === 'release')?.state === 'done';
  const beforeApprovalDone = g.stages.filter((s) => s.id !== 'approval' && s.id !== 'release').every((s) => s.state === 'done' || s.total === 0);

  // 1. Pending approvals the track has reached → ask the owner (release when it is a 출시, otherwise a 합치기).
  const release = pending.length > 0 && !releaseDone && (g.status === 'candidate' || pending.some((a) => RELEASE_RE.test(a.what)));
  const merge = pending.some((a) => MERGE_RE.test(a.what));
  if ((release || merge) && (g.status === 'candidate' || approvalStage?.state === 'active' || approvalStage?.state === 'blocked')) {
    const word = release ? '출시(배포) 승인 요청' : merge ? '합치기(머지) 승인 요청' : '승인 요청';
    const step = release ? '출시 준비 끝 — 오너에게 출시(배포) 승인을 요청해요' : merge ? '고친 내용을 본 게임에 합칠지 오너 승인을 요청해요' : '오너 승인을 요청해요';
    const brief = [
      `- ${g.title} ${word}. 승인 전에는 아무것도 바꾸지 않는다.`,
      release ? `- 요청 내용: ${g.title} 공개 빌드를 출시(배포)한다` : '- 요청 내용: 고친 브랜치를 본 게임 브랜치에 머지한다',
      ...common(i, stageLine(g.stages)),
      '- 승인 대기 항목:', ...pending.map((a) => `  · ${a.what}`),
      ...(note ? [`- 최근 작업 메모: ${note}`] : []),
      '- 승인되면 할 일: 최근 보고서의 절차대로 진행하고, 끝나면 매니페스트 approvals 를 approved 로 바꾸고 결과(주소·버전·캡처)를 보고서에 적는다.',
      `- 완료 조건: 오너 승인 기록 + ${release ? '공개 주소에서 플레이 확인 캡처(1440·390)' : '합친 뒤 테스트·빌드 통과 숫자'}`,
      ...QUALITY_LINES,
    ].join('\n');
    return { kind: 'approval', step, why: release ? '앞 단계가 모두 끝나 오너 승인만 남았어요' : '작업은 끝났고 합치려면 오너 승인이 필요해요', done: '오너가 승인하거나 반려함', title: `${g.title} ${word}`.slice(0, 150), brief, release };
  }

  // 2. The newest job stopped on something → clear it.
  const stuck = agents.find((a) => a.state === 'blocked' || a.state === 'needs-owner' || a.state === 'stopped');
  if (stuck && agents[0] === stuck) {
    const reason = stuck.reason ? plainNote(stuck.reason) : '보고서에 적힌 이유';
    return runNext(i, '멈춘 작업의 막힌 곳 풀기', '마지막 작업이 끝까지 가지 못했어요', [`막힌 이유를 확인하고 풀 수 있는 부분을 해결한다: ${risksOf(reason).length ? '최근 보고서 참고' : reason}`, '오너만 풀 수 있는 부분은 msg-approve request 로 올리고 나머지를 끝낸다'], '막힌 이유가 해결됐거나, 오너 몫만 승인함에 남음', note);
  }

  // 3. A concept waiting for the owner's pick → build the candidates so the pick is easy.
  if (g.status === 'concept') {
    const raw = pending[0]?.what ?? note ?? '콘셉트 선택';
    const pick = risksOf(raw).length ? '매니페스트의 승인 대기 항목' : raw;
    return runNext(i, '후보 콘셉트를 각각 맛보기 한 판으로 만들어 비교하기', '오너가 글이 아니라 직접 해 보고 고를 수 있게', [`대상: ${pick}`, '후보마다 30초 안에 핵심 재미가 보이는 맛보기 빌드를 만든다', '후보별 캡처(1440·390)와 장단점 비교표를 만들고, 고를 선택지를 승인함에 올린다'], '후보마다 맛보기 빌드 + 캡처 + 비교표가 보고서에 있음', note);
  }

  // 4. The first stage with evidence still missing.
  const stage = g.stages.find((s) => s.state !== 'done' && s.total > 0 && STAGE_STEP[s.id]);
  if (stage) { const s = STAGE_STEP[stage.id]!; return runNext(i, s.step, `${stage.label} 단계 증거가 ${stage.found}/${stage.total}개만 있어요`, s.todo, s.done, note); }

  // 5. A note that names something concrete (phone QA, licences, ads).
  const topics = note ? TOPICS.filter((t) => t.re.test(note)) : [];
  if (topics.length) return runNext(i, topics[0]!.step, '최근 보고서가 남긴 다음 할 일이에요', topics.map((t) => t.todo), topics.map((t) => t.done).join(' / '), note);

  // 6. Not out yet and nothing to play → a preview; out already → the next update.
  if (!releaseDone && g.status !== 'live') {
    if (!g.play) { const s = STAGE_STEP.preview!; return runNext(i, s.step, '아직 바로 플레이해 볼 화면이 없어요', s.todo, s.done, note); }
    if (beforeApprovalDone) return runNext(i, '출시 전 마지막 점검: 품질 기준 체크리스트 채우기', '앞 단계는 끝났고 승인 요청 전 근거가 필요해요', ['품질 기준 체크리스트를 하나씩 확인해 빠진 것을 고친다', '타이틀·플레이 중·결과 화면 캡처(1440·390)를 남긴다'], '체크리스트 전부 통과 + 캡처 6장 이상', note);
  }
  return runNext(i, '다음 업데이트: 가장 약한 화면 하나를 품질 기준대로 다듬기', '공개 중인 게임의 다음 개선이에요', ['플레이하며 1440·390 캡처를 찍고 가장 약한 화면 하나를 고른다', '그 화면을 캡처 → 비평 → 수정 3회 이상으로 다듬는다'], '고친 화면의 전후 캡처와 테스트 결과 숫자가 보고서에 있음', note);
}
