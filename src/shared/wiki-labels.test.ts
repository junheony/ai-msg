import { describe, expect, it } from 'vitest';
import { changeLine, cleanSnippet, isAutoCommit, isAutoPage, viewOf, wikiTitle } from './wiki-labels';

describe('wikiTitle', () => {
  it('gives the Korean name of a known page, whatever its heading says', () => {
    expect(wikiTitle('00-start-here-rules.md', 'START HERE - standing rules')).toBe('시작 규칙');
    expect(wikiTitle('bots/trading-room.md', 'Trading Room')).toBe('Trading Room 봇 노트');
    expect(wikiTitle('work/open-decisions.md')).toBe('열린 결정');
  });
  it('names the automatic pages by their date, in Korean', () => {
    expect(wikiTitle('log/digest/2026-12-08.md')).toBe('아침 요약 12월 8일');
    expect(wikiTitle('xtip-20261207.md')).toBe('X 팁 12월 7일');
    expect(wikiTitle('log/autopilot/2026-12-01.md')).toBe('자동 운영 기록 12월 1일');
    expect(wikiTitle('evals/hub-ui-preview/cases/2026-11-11-nexus-readability/input.md')).toBe('NEXUS 가독성 평가 입력 11월 11일');
  });
  it('uses a heading only when it is Korean and has no developer string, else the folder name', () => {
    expect(wikiTitle('projects/unknown-thing.md', '알려지지 않은 프로젝트 메모')).toBe('알려지지 않은 프로젝트 메모');
    expect(wikiTitle('projects/unknown-thing.md', 'Disk layout and rebalancing')).toBe('프로젝트');
    expect(wikiTitle('projects/unknown-thing.md', '입력 (실제 잡 ~/jobs/msg-readability-20261111/)')).toBe('프로젝트');
    expect(wikiTitle('bots/foo.md', 'foo_bar notes')).toBe('봇별 노트');
  });
});

describe('automatic pages', () => {
  it('knows the script-made pages and commits', () => {
    for (const p of ['log/digest/2026-12-08.md', 'handoff/HANDOFF-latest.md', 'xtip-20261127.md', 'evals/hub-ui-preview/grader.md', 'log/rsi/2026-12-01.md', 'goals/blog.md.bak-1']) expect(isAutoPage(p), p).toBe(true);
    for (const p of ['bots/ai-msg.md', 'work/decisions.md', 'handoff/HANDOFF-2026-11-22.md']) expect(isAutoPage(p), p).toBe(false);
    expect(isAutoCommit('digest: 2026-12-08 morning digest (auto, tools/morning-digest.sh)')).toBe(true);
    expect(isAutoCommit('bots/trading-room: Bot notes — SR paper self-improvement loop')).toBe(false);
  });
  it('puts the automatic pages in their own folders', () => {
    expect(viewOf('log/digest/2026-12-08.md')).toBe('daily');
    expect(viewOf('xtip-20261208.md')).toBe('tips');
    expect(viewOf('evals/hub-ui-preview/grader.md')).toBe('evals');
    expect(viewOf('log/2026-12.md')).toBe('log');
    expect(viewOf('README.md')).toBe('');
  });
});

describe('changeLine', () => {
  it('says what changed in plain Korean and never repeats the commit text', () => {
    expect(changeLine('digest: 2026-12-08 morning digest (auto, tools/morning-digest.sh)', 'log/digest/2026-12-08.md')).not.toMatch(/digest|auto/i);
    expect(changeLine('bots/trading-room: Bot notes — SR paper self-improvement loop (2026-12-08)', 'bots/trading-room.md')).toBe('봇 노트가 추가됐어요.');
    expect(changeLine('docs: Trading Room 2026-12-03 인수인계 (다른 계정 이어받기)', 'handoff/x.md')).toBe('인수인계 내용이 새로 정리됐어요.');
    expect(changeLine('docs: artist 목표·open-decisions #23 중단(오너 12/6)', 'work/decisions.md')).toBe('결정 기록이 갱신됐어요.');
    expect(changeLine('docs: Isenberg 가이드 반영 — BRIEF 템플릿·결정 메모리·taste·허브 UI 스킬', '00-start-here-rules.md')).toBe('기본 규칙이 바뀌었어요.');
    expect(changeLine('anything', 'projects/x.md')).toBe('프로젝트 문서가 갱신됐어요.');
  });
});

describe('cleanSnippet', () => {
  it('takes paths, file names, identifiers and commit prefixes out of a search result line', () => {
    expect(cleanSnippet('… :50 KST 에 release-1121b(41c3ab9) 배포 완료 (`~/wiki/products/bbai.md` lastDeploy, 로그 `~/bbai/jobs/x/logs/deploy.log`).')).not.toMatch(/[~`]|\.md|lastDeploy/);
    expect(cleanSnippet('digest: 2026-12-08 morning digest (auto, tools/morning-digest.sh)')).not.toMatch(/digest:|\.sh|~/);
    expect(cleanSnippet('STATUS: DONE 작업 보고 bots/ai-msg.md')).not.toMatch(/STATUS|\.md/);
    expect(cleanSnippet('… trading_status and quantOwnerView …')).not.toMatch(/trading_status|quantOwnerView/);
  });
  it('keeps the readable words, and gives nothing when only developer strings were there', () => {
    expect(cleanSnippet('… 배포 뒤에 서버를 한 번만 다시 시작했어요.')).toContain('배포 뒤에 서버를 한 번만 다시 시작했어요.');
    expect(cleanSnippet('`~/a/b.md` bots/c.md')).toBe('');
  });
});
