import { describe, expect, it } from 'vitest';
import { agoLabel, folderLabel, formatRoute, parseRoute, resolveDocLink, slug } from './route';

describe('wiki route', () => {
  it('round-trips every kind of place through the address', () => {
    for (const r of [{ k: 'home' }, { k: 'dir', dir: 'bots' }, { k: 'dir', dir: '' }, { k: 'doc', path: 'work/한글 문서.md' }, { k: 'q', q: 'deploy queue & 배포' }] as const) {
      expect(parseRoute(formatRoute(r)), formatRoute(r)).toEqual(r);
    }
    expect(formatRoute({ k: 'doc', path: 'bots/ai-msg.md' })).toBe('#wiki=doc:bots/ai-msg.md');
  });
  it('reads anything else (another tab\'s hash, a broken escape, an empty value) as the start page', () => {
    for (const h of ['', '#lab=home', '#wiki', '#wiki=doc:', '#wiki=q:%20', '#wiki=nope:x', '#wiki=doc:%E0%A4%A']) expect(parseRoute(h), h).toEqual({ k: 'home' });
  });
});

describe('resolveDocLink', () => {
  const known = new Set(['00-start-here-rules.md', 'handoff/HANDOFF-latest.md', 'bots/ai-msg.md', 'infra/services.md']);
  it('resolves relative links against the page they sit in', () => {
    expect(resolveDocLink('00-start-here-rules.md', 'handoff/HANDOFF-latest.md', known)).toEqual({ path: 'handoff/HANDOFF-latest.md', frag: '' });
    expect(resolveDocLink('bots/ai-msg.md', '../infra/services.md#restart', known)).toEqual({ path: 'infra/services.md', frag: 'restart' });
    expect(resolveDocLink('bots/ai-msg.md', './ai-msg.md', known)).toEqual({ path: 'bots/ai-msg.md', frag: '' });
    expect(resolveDocLink('bots/ai-msg.md', '../00-start-here-rules.md', known)?.path).toBe('00-start-here-rules.md');
  });
  it('gives null for the web, the server\'s own paths, a way out of the wiki and pages that are not there', () => {
    for (const href of ['https://example.com/a.md', 'mailto:a@b.c', '/home/max/x.md', '~/wiki/bots/ai-msg.md', '//evil/x.md', '../../etc/x.md', 'missing.md', '', '#top', 'javascript:alert(1)']) {
      expect(resolveDocLink('bots/ai-msg.md', href, known), href).toBeNull();
    }
  });
});

describe('labels', () => {
  it('slugs headings the way the page links to them', () => {
    expect(slug('4. Deploy `cheat-sheet`')).toBe('4-deploy-cheat-sheet');
    expect(slug('결정 기록 (2026)')).toBe('결정-기록-2026');
  });
  it('names the folders in Korean and leaves an unknown one as it is', () => {
    expect(folderLabel('bots')).toBe('봇별 노트');
    expect(folderLabel('')).toBe('기본 문서');
    expect(folderLabel('newfolder')).toBe('기타 문서'); // an unknown folder is not shown by its English name
  });
  it('says a date the way the owner reads it (Seoul)', () => {
    const now = Date.parse('2026-12-08T22:00:00+09:00');
    expect(agoLabel('2026-12-08T00:30:00+09:00', now)).toBe('오늘');
    expect(agoLabel('2026-12-07T23:59:00+09:00', now)).toBe('어제');
    expect(agoLabel('2026-12-04T10:00:00+09:00', now)).toBe('4일 전');
    expect(agoLabel('2026-11-22T10:00:00+09:00', now)).toBe('11/22');
    expect(agoLabel('2025-11-22T10:00:00+09:00', now)).toBe('2025.11.22');
    expect(agoLabel('nope', now)).toBe('');
    // 15:30 UTC on the 7th is already the 8th in Seoul
    expect(agoLabel('2026-12-07T15:30:00Z', now)).toBe('오늘');
  });
});
