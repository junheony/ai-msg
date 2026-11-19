/**
 * 루프 기록 한 줄의 쉬운 요약 (디자이너 검수 P0-2, 2026-11-20): the timeline row shows one or two plain sentences built
 * from the loop line's own fields (act · score · learned · the sent-back round), and the grader's raw words go under
 * 「자세히」 as the original log. The reason sentence is picked from a fixed list by what the grader complained about;
 * when nothing matches there is no reason sentence at all (never a made-up one) and the raw log still holds the words.
 */

export const PASS_SCORE = 70;

/** What the grader found wrong, first match wins. Each sentence is plain Korean with no paths, names or times. */
const REASONS: [RegExp, string][] = [
  [/비밀값처럼 보이는/, '보고서에 비밀번호처럼 보이는 글자가 있었어요.'],
  [/화면 자가검증 실패/, '화면 자가 점검을 통과하지 못했어요.'],
  [/절차 누락|필수 절차|조언[^.]*(?:생략|0번|못 해)/, '정해진 절차를 건너뛰었어요.'],
  [/STATUS 줄 없이|다른 작업 폴더/, '보고서가 이 작업의 결과와 맞지 않았어요.'],
  [/미완인데 완료|완료로 닫|STATUS[^.]*모순/, '끝나지 않은 일을 완료로 보고했어요.'],
  [/테스트[^.]*끝줄|끝줄[^.]*(?:불일치|옮기지)|실행 출력/, '테스트 결과를 실제로 돌린 그대로 옮기지 않았어요.'],
  [/(?:^|[—·]\s*)형식\s*:|형식 문제|형식이 깨|형식(?:이|과|을)?\s*(?:다르|달라|틀|맞지 않|어긋|위반)|\(형식/, '보고서 형식이 지시서와 달랐어요.'],
  [/확인되지 않은 추정|추정(?:을|이|으로)?[^.]{0,20}(?:사실|단정|확정|쓰였|적었)/, '확인되지 않은 추정을 사실처럼 썼어요.'],
  [/(?:evidence|근거|증거)[\s\S]{0,80}?(?:없|확인되지|댈 수 없|남지 않|부족|그침|한 곳뿐)|(?:없|확인되지 않)[\s\S]{0,40}?(?:evidence|근거|증거)|원문에서 확인되지|\.txt\s*에서 확인되지|증거 대조가 불완전|대조되지 않|원본 명령 기록|출력 파일 없이/, '보고서 숫자를 근거 파일에서 확인할 수 없었어요.'],
  [/어긋|원문에는|다르(?:다|게)|달라|맞지 않/, '보고서 내용이 근거 원문과 달랐어요.'],
  [/원인 추적이 얕|근본적 원인/, '원인을 끝까지 확인하지 않았어요.'],
  [/확인하지 못|직접 확인(?:되지|이|은|을)|확인되지 않았|기준 일부가 비어|미확인/, '일부 상태를 직접 확인하지 못했어요.'],
  [/브리프[^.]*(?:하지 않|안 했|미완|달성하지 못|빠졌|부족|대조하지 않)|못 찾음|시도가 부족/, '지시서가 요구한 일 일부를 끝내지 못했어요.'],
];

export const reasonOf = (why: string): string | null => REASONS.find(([re]) => re.test(why))?.[1] ?? null;

/** 「오너가 새 코드로 다시 채점」: the owner re-graded the run. */
export const isRegrade = (why: string): boolean => /다시\s*채점|재채점/.test(why);

/** 「검증 38점 → 돌려보냄 2/2 (읽기 전용)」 — the loop's own sent-back wording. */
export function sentBackOf(why: string): { score: number; round: number; max: number } | null {
  const m = /검증\s*(\d+)\s*점\s*→\s*돌려보냄\s*(\d+)\s*\/\s*(\d+)/.exec(why);
  return m ? { score: Number(m[1]), round: Number(m[2]), max: Number(m[3]) } : null;
}

export interface LoopLine { act: string; why?: string; score?: number | null; learned?: number | null; goal?: boolean; name?: string | null }

/** The row's summary sentence(s). `name` is the run's plain title when it has one (else null). */
export function loopSummary(l: LoopLine): string {
  const why = l.why ?? '';
  const learned = typeof l.learned === 'number' && l.learned > 0 ? ` 교훈 ${l.learned}건을 남겼어요.` : '';
  if (l.act === 'graded') {
    const reason = reasonOf(why);
    const s = typeof l.score === 'number' ? l.score : null;
    const re = isRegrade(why) ? '오너가 다시 채점했어요. ' : '';
    if (!reason) {
      // 지적이 문장표에 없으면 이유를 지어내지 않고 줄의 점수로 (기준과의 차이) — 지적 원문은 자세히에
      if (s === null) return `${re || '채점했어요.'}${learned}`.trim();
      const by = s >= PASS_SCORE ? (s === PASS_SCORE ? '기준 점수 그대로 통과했어요.' : `통과했어요. 기준보다 ${s - PASS_SCORE}점 높았어요.`)
        : `기준 ${PASS_SCORE}점에 ${PASS_SCORE - s}점 모자랐어요. 지적 내용은 자세히에 있어요.`;
      return `${re}${by}${learned}`;
    }
    const head = re ? re.trim()
      : s === null ? '채점했어요.'
      : s >= PASS_SCORE ? '통과했어요.' : `기준 ${PASS_SCORE}점에 못 미쳤어요.`;
    const tail = s !== null && s >= PASS_SCORE ? ` 남은 지적: ${reason}` : ` ${reason}`;
    return `${head}${tail}${learned}`;
  }
  if (l.act === 'sent-back') {
    const s = sentBackOf(why);
    return s ? `점수가 낮아 다시 하도록 돌려보냈어요. ${s.round}번째 (최대 ${s.max}번).` : '다시 하도록 돌려보냈어요.';
  }
  if (l.act === 'launched') {
    if (l.goal || /목표\s*점검/.test(l.name ?? '')) return '목표와 지금의 차이를 점검하기 시작했어요.';
    return '작업을 시작했어요.';
  }
  if (l.act === 'tick') {
    if (/오너\s*몫|승인함에 이미/.test(why)) return '오너가 정할 일이라 승인함에서 답을 기다려요.';
    return '루프가 자동으로 처리했어요.';
  }
  return '루프가 고쳤어요.';
}

/** The raw log line shown under 「자세히」: when · what · which run · the grader's words, as written. */
export const loopRaw = (o: Record<string, unknown>, extra: (string | null | undefined)[] = []): string =>
  [o.ts, o.act, o.run, o.score !== undefined ? `score=${String(o.score)}` : null, ...extra, o.why]
    .filter((x): x is string => typeof x === 'string' && x.length > 0).join(' · ').slice(0, 800);
