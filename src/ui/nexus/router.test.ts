// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { carrySym, currentSym, nativeHref, normalizeHistoryUrl, type NexusLoc } from './router';
import { parseNexusNative, nexusNativeHref } from '../../shared/nexus-native';

const at = (path: string, search = '', hash = ''): NexusLoc => ({ path, search: new URLSearchParams(search), hash, params: {} } as NexusLoc);

describe('허브 안 NEXUS 주소', () => {
  it('대시보드 href ↔ 허브 주소 (질의·해시 보존)', () => {
    expect(nexusNativeHref('/crime?sym=GMT&dtab=wallet#x')).toBe('/?hub=nexus&nx=/crime&sym=GMT&dtab=wallet#x');
    const loc = parseNexusNative(new URL('http://h/?nx=%2Fcrime&sym=GMT&dtab=wallet#x'));
    expect(loc.path).toBe('/crime'); expect(loc.search.get('sym')).toBe('GMT'); expect(loc.search.get('dtab')).toBe('wallet'); expect(loc.hash).toBe('#x');
  });
  it('옛 `nx=/a?b=1` 도 읽는다', () => {
    const loc = parseNexusNative(new URL('http://h/?hub=nexus&nx=' + encodeURIComponent('/crime?sym=YGG')));
    expect(loc.path).toBe('/crime'); expect(loc.search.get('sym')).toBe('YGG');
  });
  it('nativeHref: 화면은 허브 주소로, 데이터·자원은 프록시로, 바깥은 그대로', () => {
    expect(nativeHref('/coins/team?sym=GMT')).toBe('/?nx=/coins/team&sym=GMT');
    expect(nativeHref('/api/v2/home')).toBe('/hub/p/nexus/api/v2/home');
    expect(nativeHref('/logos/binance.png')).toBe('/hub/p/nexus/logos/binance.png');
    expect(nativeHref('https://example.com/x')).toBe('https://example.com/x');
    expect(nativeHref('#alert-score')).toBe('#alert-score');
    expect(nativeHref('?tab=liq', at('/market', 'sym=BTC'))).toBe('/?nx=/market&tab=liq');
  });
  it('history 주소 정리: 대시보드가 쓰는 /path?q 를 허브 주소로', () => {
    expect(String(normalizeHistoryUrl('/crime?sym=BTC&dtab=wallet', '/crime'))).toBe('/?nx=/crime&sym=BTC&dtab=wallet');
    expect(String(normalizeHistoryUrl('?sym=BTC', '/crime'))).toBe('/?nx=/crime&sym=BTC');
  });
});

describe('같은 종목 건네기(carrySym)', () => {
  it('지금 종목은 ?sym= 또는 /coin/:sym·/pools/:sym 에서 읽는다', () => {
    expect(currentSym(at('/crime', 'sym=GMT'))).toBe('GMT');
    expect(currentSym(at('/coin/GMT'))).toBe('GMT');
    expect(currentSym(at('/pools/BTC'))).toBe('BTC');
    expect(currentSym(at('/coins'))).toBeNull();
  });
  it('/coin/GMT 의 "크라임 →"(/crime) 은 /crime?sym=GMT 로 — 원본이 종목을 떨어뜨린 자리', () => {
    expect(carrySym('/crime', at('/coin/GMT'))).toBe('/crime?sym=GMT');
    expect(carrySym('/listing', at('/crime', 'sym=BTC'))).toBe('/listing?sym=BTC');
    expect(carrySym('/smallcap#top', at('/crime', 'sym=BTC'))).toBe('/smallcap?sym=BTC#top');
  });
  it('이미 종목이 있거나, 종목을 안 받는 화면이거나, 지금 종목이 없으면 그대로', () => {
    expect(carrySym('/crime?sym=YGG', at('/coin/GMT'))).toBe('/crime?sym=YGG');
    expect(carrySym('/coins', at('/coin/GMT'))).toBe('/coins');
    expect(carrySym('/kol', at('/coin/GMT'))).toBe('/kol');
    expect(carrySym('/crime', at('/coins'))).toBe('/crime');
    expect(carrySym('https://x.y/crime', at('/coin/GMT'))).toBe('https://x.y/crime');
    expect(carrySym('/hub/p/nexus/api/x', at('/coin/GMT'))).toBe('/hub/p/nexus/api/x');
  });
});
