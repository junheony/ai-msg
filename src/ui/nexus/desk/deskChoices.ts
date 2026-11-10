/**
 * NEXUS 책상(/desk)의 '결정 대기' — 원천은 ~/.local/state/desk_verdicts.json(사람이 적는 파일)을 대시보드 /api/obs/desk 가
 * 읽어 준 decisions[] (기다린 날 `days` = 서울 자정 기준 since 부터 지난 날수, 대시보드가 계산).
 * 여기서는 그 선택지를 허브 버튼(TabChoice)으로 바꿀 때 쓰는 것만 둔다:
 *  - 선택지마다 '고르면 실제로 바뀌어야 할 것'(apply = 에이전트 지시). 아는 결정만 적는다 — 모르는 결정은 기록만.
 *  - 실거래·키·입금 같은 무거운 결정은 apply 없이 기록만(서버도 위험 단어면 정하실 일로 돌린다).
 *  - 기다리는 것과 정한 것 나누기(책상에서 decided 이거나 허브 버튼으로 이미 정한 것 → 정한 것).
 * 순수 함수(테스트: deskChoices.test.ts).
 */
import type { ChoiceOpt } from '../../hub/controls/TabButtons';

export interface DeskDecision { id: string; since: string; q: string; why?: string; options: string[]; status: 'open' | 'decided'; answer?: string; days: number | null }
/** 허브 버튼으로 정한 답(GET tab/nexus 의 decisions[key]) — 모양만. */
export interface HubPick { choice: string; at: string }

export const MODE = 'nexus';
/** 허브 결정 키 — 책상 id 그대로(같은 결정을 홈·책상 어디서 눌러도 같은 답). */
export const deskKey = (id: string): string => `nexus:desk:${id}`;
/** 홈 할 일 카드 id(`ops:desk:<id>`, 대시보드 inbox_actions) → 책상 id. */
export const deskIdOfAction = (actionId: string): string | null => { const m = /^ops:desk:(.+)$/.exec(actionId); return m ? m[1]! : null; };

/** 실거래·키·입출금·주문을 켜는 결정 — 버튼은 기록만(반영 작업을 띄우지 않는다). */
export const isWeighty = (d: Pick<DeskDecision, 'q' | 'options'>): boolean => /LIVE|실거래|실전|키 |키$|주문|입금|출금|켠다|\$\d/i.test(`${d.q} ${d.options.join(' ')}`);

const JUDGE = '~/arbitrage-nexus/scripts/ignite_judge.py';
const PREREG = '~/arbitrage-nexus/docs/PREREG_dump_20260916.md';
const DESK_FILE = '~/.local/state/desk_verdicts.json';
const closeDesk = (id: string, answer: string) =>
  `- ${DESK_FILE} 의 decisions 중 id "${id}" 한 줄만 고친다: status "decided", decided 오늘 날짜, answer "${answer} (오너 허브 버튼)". 다른 줄·verdicts 는 손대지 않는다(JSON 형식 유지, 고친 뒤 json 으로 다시 읽어 확인).`;
const NO_DEPLOY = '- arbitrage-nexus 저장소에 커밋만 한다. 서비스 재시작·배포·실주문 경로는 건드리지 않는다(채점기는 타이머 다음 회차에 새 규칙으로 돈다).';

/**
 * 결정별 선택지 뜻과 반영 지시. 키 = 책상 id, 안쪽 키 = 선택지 글 그대로.
 * kr_bottom_rule_fix: 덤핑·점화 채점기 = ignite_judge.py(국내 dump_watch 장부 = 덤핑 사전등록 채점 + 퍼프 점화 장부).
 *   2026-10-11 개정(be2ec36·611ef62)으로 되감김(롱: 국내 바닥·퍼프 덤프) 통과에는 이미 '비용 뒤 중앙 > 0' 이 들어가 있다
 *   ('보류(중앙≤0)'). 남은 질문은 페이드(퍼프 펌프 숏)까지 넓히느냐, 아니면 강등을 풀고 표시만 하느냐다.
 */
export const DESK_CHOICES: Record<string, Record<string, Omit<ChoiceOpt, 'label'>>> = {
  kr_bottom_rule_fix: {
    '추가한다': {
      recommended: true,
      hint: '롱(되감김) 쪽은 10월 11일에 이미 들어갔어요. 숏(펌프 뒤 페이드)까지 넓혀요. 지금 통과한 숏 둘은 비용 뒤에도 플러스라 판정은 그대로예요.',
      apply: [
        `- 대상: ${JUDGE} main() 의 판정 블록('★개정 10-11★' 주석, mnet 계산 줄 근처).`,
        '- 지금은 direction == "bounce"(국내 바닥·퍼프 덤프)만 비용 뒤 중앙 > 0 이 없으면 "보류(중앙≤0)" 로 내린다. 이것을 퍼프 페이드(펌프 숏)에도 적용한다: 숏 순수익 = −중앙 − PERP_RT_FEE_PCT, 이 값이 0 이하면 ★통과★ 대신 "보류(중앙≤0)".',
        '- 국내 탈출(kr|탈출, virtual_short = 거래 가능한 손익 아님)은 바꾸지 않는다. 표시 글에 "통과" 글자를 새로 넣지 않는다(레인 성적표가 그 글자로 센다).',
        `- ${PREREG} 끝에 "개정 — 비용 뒤 순수익>0 을 숏 통과에도 (오너 결정, 날짜)" 한 단락을 더한다(본문·문턱은 그대로).`,
        '- 확인: `python3 scripts/ignite_judge.py --quiet` 한 번 돌려 ~/.local/state/ignite_verdict.json rows 의 status 변화(전/후)를 보고서에 적는다.',
        closeDesk('kr_bottom_rule_fix', '추가한다'),
        NO_DEPLOY,
      ].join('\n'),
    },
    '표시만 따로 단다': {
      hint: '판정은 분위만으로 하고, 비용 뒤 손익이 마이너스인 부류에 표시만 붙여요. 10월 11일의 롱 강등은 풀려요.',
      apply: [
        `- 대상: ${JUDGE} main() 의 판정 블록('★개정 10-11★' 주석, mnet 계산 줄 근처).`,
        '- "보류(중앙≤0)" 강등을 없애고 분위만으로 ★통과★/★폐기★/보류(경계)를 정한다. 대신 verdict 행에 "net_med"(비용 뒤 중앙, 퍼프는 왕복 수수료 PERP_RT_FEE_PCT 를 뺀 값; 숏은 부호를 뒤집어 잰다)와 "net_ok"(net_med > 0) 를 더하고, lines 요약 줄 끝에 net_ok 가 거짓이면 " · 비용 뒤 ≤0" 을 붙인다.',
        '- 국내 탈출(virtual_short)에는 net_ok 를 달지 않는다(거래 가능한 손익 아님).',
        `- ${PREREG} 끝에 "개정 — 비용 뒤 순수익은 판정이 아니라 표시로 (오너 결정, 날짜)" 한 단락을 더한다.`,
        '- 확인: `python3 scripts/ignite_judge.py --quiet` 한 번 돌려 ignite_verdict.json rows 의 status·net_ok 를 보고서에 적는다.',
        closeDesk('kr_bottom_rule_fix', '표시만 따로 단다'),
        NO_DEPLOY,
      ].join('\n'),
    },
    '그대로 둔다': { hint: '지금 규칙(롱만 비용 뒤 중앙>0, 10월 11일 개정)을 그대로 둬요. 답만 기록해요.' },
  },
};

/** 책상 결정 하나의 버튼들. 아는 결정이면 뜻·반영 지시를 붙이고, 무거운 결정은 기록만. */
export function deskOptions(d: Pick<DeskDecision, 'id' | 'q' | 'options'>): ChoiceOpt[] {
  const known = DESK_CHOICES[d.id] ?? {};
  const heavy = isWeighty(d);
  return d.options.map((label) => {
    const k = known[label] ?? {};
    const o: ChoiceOpt = { label };
    if (k.hint) o.hint = k.hint;
    if (k.recommended) o.recommended = true;
    if (k.apply && !heavy) o.apply = k.apply;
    return o;
  });
}

/** 기다리는 것(오래 기다린 순)과 정한 것. 허브 버튼으로 정한 것도 정한 것 — 책상 파일은 반영 작업이 고친다. */
export function splitDesk(rows: DeskDecision[], picks: Record<string, HubPick | undefined>): { waiting: DeskDecision[]; done: (DeskDecision & { picked: HubPick | null })[] } {
  const waiting: DeskDecision[] = [];
  const done: (DeskDecision & { picked: HubPick | null })[] = [];
  for (const d of rows) {
    const p = picks[deskKey(d.id)] ?? null;
    if (d.status === 'open' && !p) waiting.push(d);
    else done.push({ ...d, picked: p });
  }
  waiting.sort((a, b) => (b.days ?? -1) - (a.days ?? -1));
  return { waiting, done };
}

/** `2026-09-29` → `9월 29일`. */
export const sinceKo = (iso: string): string => { const m = /^\d{4}-(\d{2})-(\d{2})/.exec(iso); return m ? `${Number(m[1])}월 ${Number(m[2])}일` : iso; };
