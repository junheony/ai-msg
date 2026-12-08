// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { WikiDoc, WikiIndex } from '../../../shared/wiki-types';
import type { WikiApi } from './api';
import { WikiPage } from './WikiPage';
import { devStringsIn, scanVisible } from '../../../shared/owner-screen-text';

/**
 * 반복 실수 방지 (오너 2026-12-08 "뭔 함수 이름같은거 보이게 하지 말라니깐? 그건 너나봐"): the wiki tab is rendered with a wiki full of the strings
 * the owner complained about, and every visible line outside an opened page's body must be free of developer strings.
 */

const NOW = Date.parse('2026-12-08T22:00:00+09:00');
const meta = (path: string, title: string) => ({ path, title, folder: path.includes('/') ? path.split('/')[0]! : '', mtime: NOW - 86_400_000, size: 100, updated: null });
const INDEX: WikiIndex = {
  file: 'ok',
  docs: [
    meta('00-start-here-rules.md', 'START HERE - standing rules'), meta('README.md', 'Server handoff wiki - max-linuxserver'),
    meta('bots/trading-room.md', 'Trading Room'), meta('bots/ai-msg.md', 'Ai-MSG'),
    meta('work/decisions.md', '확정 결정 (무엇을 · 언제 · 왜)'), meta('work/open-decisions.md', 'Open owner decisions'),
    meta('log/digest/2026-12-08.md', '아침 다이제스트 2026-12-08'), meta('handoff/HANDOFF-latest.md', '인수인계 최신판 (매일 자동 갱신)'),
    meta('xtip-20261208.md', 'X tips'), meta('evals/hub-ui-preview/cases/2026-11-11-nexus-readability/great.md', '훌륭한 결과 (같은 잡 REPORT, STATUS: DONE)'),
    meta('projects/unknown-thing.md', '입력 (실제 잡 ~/jobs/msg-readability-20261111/)'),
  ],
  recent: [
    { path: 'bots/trading-room.md', at: '2026-12-08T16:30:22+09:00', line: '봇 노트가 추가됐어요.' },
  ],
  pinned: [{ path: 'work/decisions.md', label: '결정 기록' }, { path: 'work/open-decisions.md', label: '열린 결정' }, { path: 'handoff/HANDOFF-latest.md', label: '자동 인수인계 최신판' }, { path: 'work/taste.md', label: '안목 (디자인 취향)' }],
  openDecisions: [{ n: 1, text: 'MSG 판매 모델과 라이선스, 출시 체크리스트', area: 'Ai-MSG' }, { n: 6, text: '2판 v6 디자인과 v5 이관', area: 'Trading Room 2판' }],
  settled: [{ date: '2026-12-06', text: '아티스트 프로젝트 중단' }],
};
const BODY = 'updated: 2026-12-07, source: ~/jobs/wiki/WIKI.md\n\n# Ai-MSG\n\n`~/ai-msg`, unit ai-msg.service, STATUS: DONE. digest: bots/trading-room.md\n';
const doc = (path: string): WikiDoc => ({ path, title: path, body: BODY, mtime: NOW, truncated: false, hidden: 0, lastAt: '2026-12-08T09:00:00+09:00' });
const api: WikiApi = {
  index: async () => INDEX,
  doc: async (p) => doc(p),
  search: async (q) => ({ q, total: 2, hits: [
    { path: 'bots/ai-msg.md', title: 'Ai-MSG', folder: 'bots', snippet: '… :50 KST 에 배포 완료 (`~/wiki/products/bbai.md` lastDeploy, 로그 `~/bbai/jobs/x/logs/deploy.log`). 오너 메모', score: 9 },
    { path: 'log/2026-12.md', title: '2026-12', folder: 'log', snippet: '… digest: 2026-12-08 morning digest (auto, tools/morning-digest.sh) trading_status quantOwnerView', score: 3 },
  ] }),
};

beforeEach(() => { history.replaceState(null, '', '/'); });
afterEach(cleanup);

const root = () => screen.getByTestId('hub-mode-wiki');
const fmt = (hits: ReturnType<typeof scanVisible>) => hits.map((h) => `${h.kind}: "${h.text}" ← "${h.line}"`).join('\n');

describe('developer-string detector', () => {
  it('finds paths, extensions, identifiers, commit prefixes and report words', () => {
    for (const s of ['bots/trading-room.md', '~/jobs/x', '/mnt/data2/x', 'log/digest/2026-12-08', 'file.md', 'run.sh', 'a.json', 'trading_status', 'quantOwnerView', 'digest: 2026-12-08 morning digest', 'docs: 인수인계', 'STATUS: DONE', 'REPORT']) {
      expect(devStringsIn(s).length, s).toBeGreaterThan(0);
    }
  });
  it('leaves plain Korean sentences, Korean dates, Korean names and the product names alone', () => {
    for (const s of ['오늘', '3일 전', '11/22', '아침 요약 12월 8일', 'Trading Room 봇 노트', 'Ai-MSG', 'NEXUS', '읽기 전용이라 여기서 고칠 수 없어요', '봇 노트가 추가됐어요.', '열린 결정 6건 모두 보기', '결정 기록', 'M4 Max']) {
      expect(devStringsIn(s), s).toEqual([]);
    }
  });
});

describe('wiki tab shows no developer string in its chrome', () => {
  it('home', async () => {
    render(<WikiPage api={api} now={NOW} />);
    await screen.findByTestId('wiki-recent');
    expect(fmt(scanVisible(root()))).toBe('');
  });
  it('folder lists, including the folders of the automatic pages', async () => {
    for (const dir of ['bots', 'daily', 'tips', 'evals', 'projects']) {
      history.replaceState(null, '', `#wiki=dir:${dir}`);
      const r = render(<WikiPage api={api} now={NOW} />);
      await screen.findByTestId('wiki-folder').catch(() => null);
      expect(fmt(scanVisible(root())), dir).toBe('');
      r.unmount();
    }
  });
  it('an opened page: the header, breadcrumb and time are clean, the body may hold anything', async () => {
    history.replaceState(null, '', '#wiki=doc:bots/ai-msg.md');
    render(<WikiPage api={api} now={NOW} />);
    const article = await screen.findByTestId('wiki-doc');
    expect(article.querySelector('[data-wiki-body]')?.textContent).toContain('STATUS: DONE'); // the body is the wiki as written
    expect(fmt(scanVisible(root()))).toBe('');
  });
  it('search results', async () => {
    history.replaceState(null, '', '#wiki=q:배포');
    render(<WikiPage api={api} now={NOW} />);
    await screen.findByTestId('wiki-hits');
    expect(fmt(scanVisible(root()))).toBe('');
  });
  it('the shortcuts and folder names in the left column', async () => {
    render(<WikiPage api={api} now={NOW} />);
    await screen.findByTestId('wiki-recent');
    const nav = within(root()).getByRole('navigation', { name: '위키 탐색' });
    expect(fmt(scanVisible(nav))).toBe('');
    fireEvent.keyDown(screen.getByPlaceholderText('위키에서 찾기'), { key: 'Escape' });
  });
});

describe('규칙: 날짜·범위 표시는 개발자 글자가 아니다', () => {
  it('leaves dates, ratios and ranges alone, and still catches paths', () => {
    for (const ok of ['11/2, qwen 제거(오너)', '오늘 1/12회', '31/24시간', '7~8배', '12/06 22:20~12/07 07:00']) expect(devStringsIn(ok), ok).toEqual([]);
    for (const bad of ['bots/trading-room.md', '~/jobs/x', 'ls ~ 확인', 'digest: 2026-12-08 morning digest', 'trading_status', 'quantOwnerView', 'STATUS: DONE']) expect(devStringsIn(bad).length, bad).toBeGreaterThan(0);
  });
});
