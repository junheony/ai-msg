// @vitest-environment jsdom
/**
 * The embed skin against the real gateway's HTML (tests/fixtures/lab-html/*.html: read-only GETs of :8792 on 2026-11-08,
 * no secrets): the selectors it hides exist there, every page its hidden nav offered is a Trading tab, and a page that is
 * not framed by MSG (opened directly, or through 새 창) keeps its nav and title — the skin is never applied to it.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { neutralizeLabLinks } from '../../../server/hub/labEmbed';
import { labSegOfPath, LAB_HOME_SEG, TRADING_LAB_TABS } from '../tradingViews';
import { LAB_CSS, LAB_SKIN_ID, plainLabWords, skinLab } from './labSkin';

const DIR = join(__dirname, '../../../../tests/fixtures/lab-html');
const PAGES = readdirSync(DIR).filter((f) => f.endsWith('.html')).sort();
const html = (f: string): string => readFileSync(join(DIR, f), 'utf8');
const parse = (src: string): Document => new DOMParser().parseFromString(src, 'text/html');
const NAV = 'nav.tabs[aria-label="화면"]';

describe('the real gateway HTML', () => {
  it('has the six pages captured', () => { expect(PAGES).toEqual(['chart.html', 'coach.html', 'home.html', 'ledger.html', 'live.html', 'oi.html']); });
  it.each(PAGES)('%s: top bar (brand · nav.tabs 화면 · 모의 전용 chip) and a page title the skin addresses', (f) => {
    const doc = parse(html(f));
    expect(doc.querySelector('.top > .bar > a.brand')!.textContent).toContain('연구소');
    const nav = doc.querySelector(`.top > .bar > ${NAV}`)!;
    expect([...nav.querySelectorAll('a')].map((a) => a.textContent)).toEqual(['홈', '차트', '타점', '인증 원장', '모의 거래', '검증', 'OI 스캔', '포지션 코치', '내 포지션']);
    expect(nav.querySelectorAll('a.on[aria-current="page"]')).toHaveLength(1);
    expect(doc.querySelector('.top > .bar > .bar-end .chip.paper')!.textContent).toBe('모의 전용');
    expect(doc.querySelector('.top > .tape#tape')).toBeTruthy();
    expect(doc.querySelector('.page > .head > h1')!.textContent!.length).toBeGreaterThan(0);
  });
  it('every page of the hidden nav is a Trading tab (#lab=<seg>), the coach included; the Trading tabs offer nothing the gateway lacks', () => {
    const navSegs = [...parse(html('home.html')).querySelectorAll(`${NAV} a`)].map((a) => labSegOfPath(a.getAttribute('href')!));
    expect(navSegs).toEqual(['home', 'chart', 'entry', 'ledger', 'live', 'verify', 'oi', 'coach', 'positions']);
    const tabSegs = TRADING_LAB_TABS.map((t) => t.seg);
    // The gateway's 타점 page is the one nav entry without a relay tab: the room renders its own `#entry` view from the
    // same feeds (src/ui/hub/entry/EntryView.tsx) and links the original page from there.
    for (const seg of navSegs) if (seg !== 'entry') expect(tabSegs).toContain(seg);
    expect(tabSegs).not.toContain('entry');
    for (const seg of tabSegs) expect(navSegs).toContain(seg);
    expect(TRADING_LAB_TABS.find((t) => t.seg === 'coach')!.label).toBe('포지션 코치');
    expect(tabSegs).toContain(LAB_HOME_SEG);
  });
});

describe('inside the Trading room (skinned frame)', () => {
  it('the skin hides the whole top bar and takes the page title out of view, keeping both in the DOM for the gateway scripts and screen readers', () => {
    expect(LAB_CSS).toContain('html:root .top .bar{display:none}');
    expect(LAB_CSS).toMatch(/html:root \.head h1\{position:absolute;width:1px;height:1px;[^}]*clip-path:inset\(50%\)/);
    expect(LAB_CSS).not.toContain('.tape{display:none'); // the status tape is not a duplicate: it stays
    document.body.style.setProperty('--bg', '#101418');
    const doc = parse(html('coach.html'));
    skinLab(doc);
    const style = doc.getElementById(LAB_SKIN_ID)!;
    expect(style).toBeTruthy();
    expect(style.textContent).toContain('.top .bar{display:none}');
    expect(doc.querySelector(`${NAV} a[href="/lab/coach"]`)).toBeTruthy(); // still there, only unseen
    expect(doc.querySelector('.head h1')!.textContent).toBe('포지션 코치');
  });
  it('the word pass on the real home page hides its 연구소 title and the 터미널에서 검사 panel only', () => {
    const doc = parse(html('home.html'));
    document.body.innerHTML = doc.body.innerHTML;
    const stop = plainLabWords(document);
    const h1 = document.querySelector('.head h1') as HTMLElement;
    expect(h1.hidden).toBe(true);
    expect(document.querySelector(NAV)).toBeTruthy();
    expect(document.querySelector('.tape')).toBeTruthy();
    stop();
    document.body.innerHTML = '';
  });
});

describe('outside the Trading room (standalone /lab, direct or 새 창)', () => {
  it.each(PAGES)('%s: the relay changes no nav link and adds no skin; the brand, nav, chip and title all stay', (f) => {
    const src = html(f);
    const out = neutralizeLabLinks(src);
    const a = parse(src), b = parse(out);
    expect([...b.querySelectorAll(`${NAV} a`)].map((x) => `${x.getAttribute('href')} ${x.textContent}`)).toEqual([...a.querySelectorAll(`${NAV} a`)].map((x) => `${x.getAttribute('href')} ${x.textContent}`));
    expect(b.querySelector('.top > .bar > a.brand[href="/lab"]')).toBeTruthy();
    expect(b.querySelector('.bar-end .chip.paper')!.textContent).toBe('모의 전용');
    expect(b.querySelector('.head h1')!.textContent).toBe(a.querySelector('.head h1')!.textContent);
    expect(b.getElementById(LAB_SKIN_ID)).toBeNull();
    expect(out).not.toContain(LAB_SKIN_ID);
    expect(out).not.toContain('.top .bar{display:none}');
  });
});
