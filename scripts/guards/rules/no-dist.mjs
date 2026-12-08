// 소스 없이 dist 만 손으로 고치지 않기. Repeats: b21f375c 11/26 "port TR-3 signal policy from the 11-25 live dist patch"(라이브 dist 패치를 나중에 소스로 이식) ·
// 1b325eb4 12/7 "QUANT 연구 점검 숫자 카드를 소스에 반영"(dist 에만 있던 것). dist 가 git 에 들어오거나(소스 대신 번들 커밋) 라이브와 빌드가 다르면 안 된다.
// 배포 직전 `node scripts/guards/dist-drift.mjs <라이브 dist> <새 빌드 dist>` 로 라이브 손패치(소스에 없는 변경)를 잡는다.
export default {
  id: 'no-dist',
  title: '번들(dist/·release/·*.min.js)을 git 에 넣지 않기 — 고치려면 소스를 고치고 빌드',
  evidence: ['b21f375c 11/26 라이브 dist 패치를 소스로 이식', '1b325eb4 12/7 dist 에만 있던 QUANT 숫자 카드를 소스에 반영'],
  ratchet: false,
  scanRepo(files) {
    return files.filter((p) => /(^|\/)(dist|release)\/|\.min\.[cm]?js$|(^|\/)assets\/index-[\w-]+\.(js|css)$/.test(p)).map((p) => ({
      file: p,
      found: '빌드 산출물이 git 에 있음',
      fix: '소스(src/…)를 고치고 `npm run build`; 번들은 커밋하지 마라(.gitignore 의 dist/). 라이브 dist 를 직접 고쳤다면 같은 변경을 소스에 먼저 커밋하고 dist-drift 로 확인.',
    }));
  },
};
