// 대소문자만 다른 모듈 이름 금지. Repeat: 12/8 Mac 빌드에서 HomeHero.tsx / homeHero.ts 가 일반 macOS 볼륨(대소문자 무시)에서 tsc 를 깼고(그래서 case-sensitive 150G 볼륨을 따로 만듦),
// 같은 폴더에 같은 이름·다른 대소문자가 이미 main 에 있다(src/ui/nexus). 새 충돌은 막고 기존 1건만 baseline.
// 근거는 1건(12/8)이지만 오너가 반복 후보로 지정 + 비용 거의 0이라 포함.
// main 에 이미 있는 충돌 목록(2026-12-08). 줄이기만 한다 — 새 멤버가 끼면(파일 목록이 달라지면) 새 위반이다. 하나를 고치면 여기서도 지운다.
const KNOWN = new Set([
  'src/ui/hub/Glance.tsx | src/ui/hub/glance.ts',
  'src/ui/hub/OpsMap.tsx | src/ui/hub/opsmap.ts',
  'src/ui/hub/controls/Recommend.tsx | src/ui/hub/controls/recommend.ts',
  'src/ui/nexus/HomeHero.tsx | src/ui/nexus/homeHero.ts',
  'src/ui/nexus/HomeNow.tsx | src/ui/nexus/homeNow.ts',
  'src/ui/nexus/crime/CrimeMx.tsx | src/ui/nexus/crime/crimeMx.ts',
  'src/ui/nexus/sys/AwsHealth.test.tsx | src/ui/nexus/sys/awsHealth.test.ts',
  'src/ui/nexus/sys/AwsHealth.tsx | src/ui/nexus/sys/awsHealth.ts',
  'src/ui/nexus/sys/SysOverview.tsx | src/ui/nexus/sys/sysOverview.ts',
]);

export default {
  id: 'case-collision',
  title: '같은 폴더에서 모듈 이름이 대소문자만 다른 파일 금지 (Mac/Windows 빌드 깨짐) — 기존 9건은 KNOWN 목록',
  evidence: ['12/8 Mac 빌드: HomeHero.tsx vs homeHero.ts (mac-offload PLAN.md, msg-mac-build 가 case-sensitive 볼륨 필요)'],
  ratchet: false,
  scanRepo(files) {
    const groups = new Map(); // 소문자 키 → { 대소문자 구분 stem 들, 파일들 }
    for (const p of files) {
      // import './homeHero' 가 대소문자를 무시하는 볼륨에서 HomeHero.tsx 로 잡히는 것은 같은 "모듈 계열"(ts·tsx·js·mjs) 안에서만 일어난다 (Glance.tsx 와 glance.css 는 문제 없음)
      const fam = /\.(?:d\.)?[cm]?[jt]sx?$/.test(p) ? 'code' : (/\.([\w]+)$/.exec(p)?.[1] ?? '');
      const stem = p.replace(/\.(?:d\.)?(?:[cm]?[jt]sx?)$/, '');
      const key = `${fam}:${stem.toLowerCase()}`;
      const g = groups.get(key) ?? { stems: new Set(), paths: [] };
      g.stems.add(stem);
      g.paths.push(p);
      groups.set(key, g);
    }
    const out = [];
    for (const [key, g] of groups) {
      if (g.stems.size > 1 && !KNOWN.has([...g.paths].sort().join(' | '))) out.push({ file: key.replace(/^code:/, ''), found: `대소문자만 다른 이름: ${g.paths.join(', ')}`, fix: '하나를 다른 이름으로 바꿔라 (예: homeHero.ts → homeHeroModel.ts). git mv 로 이름만 바꾸고 import 수정.' });
    }
    return out;
  },
};
