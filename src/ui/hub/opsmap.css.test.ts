import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./opsmap.css', import.meta.url), 'utf8');

describe('OPS 프린터 카드 값 칸', () => {
  it('두 줄로 접힐 때 단위(bps) 한 단어만 다음 줄에 남지 않게 균형 줄바꿈', () => {
    expect(css).toMatch(/\.hub-page\[data-mode="ops"\] \.hs-rows:not\(\.stack\) dd \{[^}]*text-wrap: balance/);
  });

  it('긴 값(레인 티커)은 낱말 중간이 아니라 라벨 아래 줄로 내려간다', () => {
    expect(css).toMatch(/data-mode="ops"\] \.hs-rows:not\(\.stack\) > div \{[^}]*flex-wrap: wrap/);
    expect(css).toMatch(/data-mode="ops"\] \.hs-rows:not\(\.stack\) dd \{[^}]*overflow-wrap: break-word/);
  });
});
