/**
 * 결과를 보여 주는 승인 카드 (X 팁 2026-11-16, https://x.com/ixdesigner/status/2120941855546454495 "Show the consequence,
 * not the permission"): what pressing 승인 actually changes, from the card's own facts — its kind (share), what it names,
 * a deploy target, a PR's file count, a bundle's card count. One line for the result, one for the scope (this card only,
 * https://x.com/fiona_novesai/status/2121297216501428645), and whether it can be undone. The 개요 quest card and the
 * Telegram '정하실 일' card read the same lines. Nothing is guessed: a downtime, a service name the card does not carry,
 * an auto deploy after a merge are never said. When the card's words are not plain Korean (a branch, a slug, a path) the
 * subject is 「이 변경」/「이 요청」 and `subjectFrom` says so.
 */
import type { OwnerShare } from './owner-share';

export type UndoWord = '되돌리기 가능' | '되돌리기 불가' | '되돌릴 것 없음';

export interface ConsequenceInput {
  kind?: string;
  title: string;
  humanTitle?: string | null;
  /** An executor hook runs on approve (the request starts by itself). */
  hook?: boolean;
  pr?: { files?: number } | null;
  deploy?: { target?: string; version?: string } | null;
}

export interface Consequence {
  /** 「영상 공장 새 버전을 승인하면 실제 서버에 올라가요」; null = the card asks the owner to choose (「어떻게 할지 정하기」), so no
   *  single result follows from 승인 — the card keeps its own words. */
  then: string | null;
  /** 「이 요청 1건만」, 「묶음 4건 함께」, 「파일 3개」 */
  scope: string;
  undo: UndoWord;
  /** `card` = the card's own words name it; `generic` = they were not plain, so 「이 변경」/「이 요청」. */
  subjectFrom: 'card' | 'generic';
}

const UNDO_OF: Record<OwnerShare, UndoWord> = {
  실거래: '되돌리기 불가', 키: '되돌리기 불가', 삭제: '되돌리기 불가',
  배포: '되돌리기 가능', 머지: '되돌리기 가능', 로그인: '되돌릴 것 없음',
};

const HANGUL = /[가-힣]/;
/** A word the owner should not have to read: a path, a branch, a slug, a file, a hash, an id. */
const DEV = /[/\\_`{}<>=]|\.(?:ts|tsx|js|json|py|sh|md|service|timer)\b|\b[a-z0-9]+(?:-[a-z0-9]+){1,}\b|\b[0-9a-f]{7,}\b|\d{6,}/i;

/** The permission words around what a card names: 「배포 승인: 영상 공장 새 버전」 → 「영상 공장 새 버전」. */
export function subjectOf(text: string): string | null {
  let s = text.replace(/\s+/g, ' ').trim()
    .replace(/\((?:merged \d+ cards?)\)/gi, '')
    .replace(/^(?:정하실 일|승인 요청|승인|머지|배포|병합|재시작)(?:\s*승인)?(?:\s*필요)?\s*[:·—-]\s*/, '')
    .replace(/\s*(?:을|를)?\s*(?:해도 될까요|할까요|될까요|부탁드려요|부탁해요|부탁합니다|해 주세요|해주세요)\s*\??$/, '')
    .replace(/\s*(?:승인 필요|승인 요청|승인|결정 필요|정하기)\s*$/, '')
    .replace(/[\s:·—-]+$/, '')
    .trim();
  if (!s || !HANGUL.test(s) || DEV.test(s) || s.length > 40 || /^(?:승인|머지|배포|병합|재시작|삭제|로그인|정하실 일)$/.test(s)) return null;
  return s;
}

/** A card that asks for a choice, not one action: 승인 has no one result to name. */
const CHOICE = /어떻게|할지|정하기|결정|선택|고르|\bor\b|\bvs\.?\b|\bdecision\b|\bdecide\b/i;

const RESTART = /재시작|다시 켜|\brestart\w*|\breload\b/i;

/** What pressing 승인 changes. `who` is the asking tab's name (터미널, 영상…), already plain. */
export function consequenceOf(a: ConsequenceInput, share: OwnerShare, o: { branch?: string | null; who?: string } = {}): Consequence {
  const words = a.humanTitle || a.title;
  const named = subjectOf(words);
  const subjectFrom = named ? 'card' : 'generic';
  const restart = share === '배포' && RESTART.test(`${a.title} ${a.humanTitle ?? ''}`);
  // a restart card's subject is the thing restarted: 「Hermes 재시작으로 …」 → 「Hermes」
  const restartName = restart && named ? /^(.+?)(?:을|를)?\s*(?:한 번\s*)?(?:재시작|다시 켜)/.exec(named)?.[1] ?? null : null;
  const subject = restartName ?? named ?? (share === '머지' ? '이 변경' : '이 요청');
  let effect: string;
  if (a.hook) effect = '요청한 쪽이 바로 실행해요';
  else switch (share) {
    case '실거래': effect = '실제 돈으로 거래가 나가요'; break;
    case '키': effect = '키가 바뀌어요'; break;
    case '삭제': effect = '실제로 지워져요'; break;
    case '배포': effect = restart ? '한 번 다시 켜져요' : '실제 서버에 올라가요'; break;
    // msg-autopilot's held merge: 승인 releases it, the next tick merges it once the checks pass (autopilot.ts)
    case '머지': effect = o.branch ? '검사 통과 시 메인에 합쳐져요' : '메인에 합쳐져요'; break;
    case '로그인': effect = `${o.who ? `${o.who}의 ` : ''}기다리던 작업이 이어져요`; break;
  }
  const choice = CHOICE.test(`${a.title}\n${a.humanTitle ?? ''}`.replace(/\(merged \d+ cards?\)/gi, ''));
  return { then: choice ? null : `${subject}${eulreul(subject)} 승인하면 ${effect}`, scope: scopeOf(a), undo: UNDO_OF[share], subjectFrom };
}


/** 받침 있으면 을, 없으면 를 (한글이 없으면 를). */
function eulreul(word: string): '을' | '를' {
  const ch = [...word].reverse().find((c) => c >= '가' && c <= '힣');
  if (!ch) return '를';
  return ((ch.codePointAt(0)! - 0xac00) % 28) ? '을' : '를';
}

function scopeOf(a: ConsequenceInput): string {
  const bundle = /\(merged (\d+) cards?\)/i.exec(a.title);
  if (bundle) return `묶음 ${bundle[1]}건 함께`;
  const target = a.deploy?.target?.trim();
  if (target && HANGUL.test(target) && !DEV.test(target) && target.length <= 24) return `${target}에만`;
  if (a.pr?.files) return `파일 ${a.pr.files}개`;
  return '이 요청 1건만';
}
