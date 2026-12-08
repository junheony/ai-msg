// 허브 카드 글자를 …로 자르지 않기. Repeats: 오너 12/8 인프라 구조도 "PAPER ONL"·"메모리 ..." 잘림(두 번 지적), 6de2def4 11/18 · d22223f4 11/17 · 96bb3977 11/15 · 7fb569c7 11/21 · f4b9fdbc 11/23(제목 9자 잘림).
// 이미 있는 말줄임은 기준치(baseline.json), 새로 늘리면 실패. 꼭 필요하면 title 툴팁 + `guard-ok(no-clip): 이유`.
import { isUiSource, matchLines, stripComments } from '../lib.mjs';

export default {
  id: 'no-clip',
  title: '허브 화면 글자 말줄임(…)·line-clamp 새로 추가 금지',
  evidence: ['오너 12/8 인프라 구조도 "PAPER ONL"·"메모리 ..." 잘림 두 번 지적', '6de2def4 11/18 · d22223f4 11/17 · 96bb3977 11/15 · 7fb569c7 11/21 · f4b9fdbc 11/23 잘림 수정 반복'],
  ratchet: true,
  appliesTo: (p) => isUiSource(p) && /\.(css|tsx)$/.test(p) && /^src\/ui\/(hub|nexus)\//.test(p),
  scan(path, raw) {
    const text = stripComments(raw, path);
    const out = [];
    for (const { line, m } of matchLines(text, /text-overflow\s*:\s*ellipsis|textOverflow\s*:\s*['"`]ellipsis|-webkit-line-clamp\s*:|WebkitLineClamp\s*:|(?<![\w-])line-clamp\s*:/g)) {
      out.push({ line, found: `${m[0]} — 글자가 잘려 보임`, fix: '칸을 넓히거나 줄바꿈(white-space: normal; overflow-wrap: anywhere)으로 전체를 보여라. 긴 값은 라벨 아래 줄로. 정말 잘라야 하면 title 툴팁 + `guard-ok(no-clip): 이유`.' });
    }
    return out;
  },
};
