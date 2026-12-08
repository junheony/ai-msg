// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { Sidebar } from './Sidebar';
import { NewChat } from './NewChat';
import { findBrokenKo, findDevText, hasSecret } from '../../shared/devtext';

/**
 * P0-1 / P0-6 (2026-11-15): the session list is on every tab. A key's place in a title never reaches the screen — not
 * in the row, not in a tooltip, not masked — and a path or file name taken out of a preview leaves no broken sentence.
 */
const noop = () => {};
const at = Date.now();
const s = (id: string, title: string, preview?: string) => ({ sessionId: id, account: 'b' as const, cwd: '/home/u/work/demo', projectDir: '/p', file: '/f', title, lastModified: at - Number(id.slice(1)) * 1000, sizeBytes: 1, ...(preview ? { preview } : {}) });
const KEY_TITLE = 'demo.pem 10.1.2.3서버접속해보자 ssh -i ~/.ssh/demo.pem ubuntu@10.1.2.3';
const projects = [{
  cwd: '/home/u/work/demo', name: 'demo', pinned: false, sessions: [
    s('s1', KEY_TITLE),
    s('s2', '보고서 정리', 'SUCCESS (일부만 확인): `~/wiki/bots/a.md` 는 없어서(`~/wiki/b.md` 없음) `~/wiki/c.md` 만 읽었어요.'),
    s('s3', '배포 확인', '43차가 올라갔어요. opentape 에 `/artists`, `/tracks` 두 페이지가 생겼고'),
    s('s4', 'id_ed25519 키 다시 만들기'),
  ],
}];

/** Every text the screen shows: each element's own text, its whole sentence, and every tooltip. */
function screenText(root: Element): { own: string[]; sentences: string[]; tips: string[] } {
  const own: string[] = [], sentences: string[] = [], tips: string[] = [];
  for (const el of root.querySelectorAll('*')) {
    if (el.closest('script, style, input, textarea')) continue;
    const t = Array.from(el.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').replace(/\s+/g, ' ').trim();
    if (t) { own.push(t); sentences.push((el.textContent ?? '').replace(/\s+/g, ' ').trim()); }
    const tip = el.getAttribute('title') ?? el.getAttribute('aria-label');
    if (tip) tips.push(tip.replace(/\s+/g, ' ').trim());
  }
  return { own, sentences, tips };
}
function expectOwnerScreen(root: Element) {
  const { own, sentences, tips } = screenText(root);
  const all = [...own, ...tips];
  expect(all.filter(hasSecret), '키·비밀 경로가 화면이나 툴팁에 보임').toEqual([]);
  expect(all.join('\n')).not.toMatch(/\.ssh|\.pem|id_ed25519|10\.1\.2\.3|ubuntu@/);
  expect(all.flatMap((l) => findDevText(l).map((h) => `${h.kind}: ${h.text} ← ${l}`)), '경로·파일명이 화면에 보임').toEqual([]);
  expect([...new Set(sentences)].flatMap((l) => findBrokenKo(l).map((b) => `${b.kind}: ${b.text} ← ${l}`)), '깨진 문장').toEqual([]);
}

describe('session list: no key, no path, no broken sentence (P0-1, P0-6)', () => {
  afterEach(cleanup);

  it('the sidebar rows and their tooltips', () => {
    const { container, getByText } = render(<Sidebar projects={projects} currentSessionId={null} onOpen={noop} onNew={noop} onRefresh={noop} />);
    expectOwnerScreen(container);
    // the readable part of the title stays, the key and the command around it are gone
    expect(getByText('서버접속해보자')).toBeTruthy();
    expect(container.textContent).not.toContain('문서는 없어서');
    expect(getByText('보고서 정리').closest('li')!.querySelector('.session-meta')).toBeNull();
    expect(container.textContent).toContain('opentape 에 artists, tracks 두 페이지');
  });

  it('the new-chat cards', () => {
    const { container } = render(<NewChat projects={projects} onStart={noop} onOpenSession={noop} />);
    expectOwnerScreen(container);
  });
});
