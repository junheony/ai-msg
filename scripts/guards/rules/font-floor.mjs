// 글자 12px 미만 금지는 이미 scripts/lint-font-size.mjs 가 한다(6ac26c18 11/15). guard 한 곳에서 같이 돌도록 감싼다.
import { lint } from '../../lint-font-size.mjs';
import { ROOT } from '../lib.mjs';
import { join } from 'node:path';

export default {
  id: 'font-floor',
  title: '글자 크기 12px 미만 금지 (기존 lint-font-size 래핑)',
  evidence: ['6ac26c18 11/15 글자 스케일 12px 미만 0건 (오너 "텍스트가 너무 작아졌다")'],
  ratchet: false,
  slow: true, // src/ 전체를 읽는다: pre-commit 에서는 빼고 guard · pre-push 에서만
  scanRepo() {
    return lint([join(ROOT, 'src')]).map((h) => ({ file: String(h.file).replace(`${ROOT}/`, ''), line: h.line, found: `${h.px}px — 글자 12px 미만`, fix: '12px 이상으로. 정말 작아야 하면 그 줄에 `font-floor-ok: 이유`.' }));
  },
};
