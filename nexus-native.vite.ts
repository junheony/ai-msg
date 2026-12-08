/**
 * NEXUS 대시보드(Next.js 앱 라우터 소스)를 허브 Vite 번들에 "그대로" 넣는 빌드 플러그인.
 *
 * 원칙: 대시보드 소스는 한 글자도 복사하지 않는다. 배포본(release/internal/current/dashboard)에서
 * 그대로 읽어 컴파일하고, Next 전용 모듈(next/link·next/navigation·next/font/local)만 허브 쪽 shim 으로
 * 갈아 끼운다. 화면 공통 윗줄(TopNav·ObsNav·BuildWatch)은 허브가 하나로 맡으므로 빈 부품으로 바꾼다.
 *
 *  - `@nexus-dash/<경로>`  → <dash>/<경로>
 *  - `@/<경로>` (대시보드 파일 안에서) → <dash>/<경로>
 *  - 대시보드 .ts/.tsx:  "use client" 제거 · 맨 앞 fetch( → __nxFetch( (프록시 접두·읽기 전용 차단) ·
 *    process.env.NEXT_PUBLIC_* 상수화 · lib/api.ts 의 WebSocket 연결 끔(허브 원점에서는 닿지 않는다)
 *  - 대시보드 .css:  globals.css 만 tailwind 처리 · 모든 선택자를 `.nxr` 아래로 가둠(html/:root/body → .nxr) ·
 *    font-size 14px 바닥
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';
import { rewriteGrayColors } from './src/build/noGray.ts';

const HERE = path.dirname(new URL(import.meta.url).pathname);

function firstDir(cands: string[]): string | null {
  for (const c of cands) {
    try {
      if (fs.statSync(path.join(c, 'package.json')).isFile()) return fs.realpathSync(c);
    } catch { /* next */ }
  }
  return null;
}

/** 대시보드 소스 뿌리(실경로). `NEXUS_DASH_SRC` > 내부 배포본 > 저장소. */
export function nexusDashDir(): string {
  const home = process.env.HOME ?? '/home/max';
  const env = process.env.NEXUS_DASH_SRC;
  const found = firstDir([
    ...(env ? [env] : []),
    path.join(home, 'arbitrage-nexus/release/internal/current/dashboard'),
    path.join(home, 'arbitrage-nexus/dashboard'),
  ]);
  if (!found) throw new Error('NEXUS 대시보드 소스를 찾지 못했다 (NEXUS_DASH_SRC 를 지정하라)');
  return found;
}

/** 배포본의 release-version.json 커밋 · 빌드 날짜(없으면 git). 화면 꼬리말에 적는다.
 *  내부 배포본은 그 파일을 대시보드 폴더 **안**(build/<시각>/dashboard/release-version.json)에 둔다 — 위 폴더만 보던 때는
 *  늘 'unknown' 이었다(2026-11-10). 둘 다 본다. */
export function nexusDashCommit(dash: string): string {
  for (const dir of [dash, path.dirname(dash)]) {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(dir, 'release-version.json'), 'utf8')) as { commit?: string; built_at?: string };
      if (j.commit) {
        const day = typeof j.built_at === 'string' ? /^\d{4}-(\d{2})-(\d{2})T(\d{2}:\d{2})/.exec(j.built_at) : null;
        return day ? `${j.commit} · ${day[1]}-${day[2]} ${day[3]} 빌드` : j.commit;
      }
    } catch { /* next */ }
  }
  try {
    const head = fs.readFileSync(path.join(dash, '.git/HEAD'), 'utf8').trim();
    const ref = head.startsWith('ref:') ? fs.readFileSync(path.join(dash, '.git', head.slice(5)), 'utf8').trim() : head;
    return ref.slice(0, 7);
  } catch {
    return 'unknown';
  }
}

const SHIMS = path.join(HERE, 'src/ui/nexus/shims');
const NEXT_SHIMS: Record<string, string> = {
  'next/link': path.join(SHIMS, 'link.tsx'),
  'next/navigation': path.join(SHIMS, 'navigation.ts'),
  'next/font/local': path.join(SHIMS, 'font.ts'),
};
/** 대시보드 안에서 허브가 대신 맡는 부품 → 빈 shim (경로는 대시보드 뿌리 기준). */
const OVERRIDES: Record<string, string> = {
  'components/v2/TopNav.tsx': path.join(SHIMS, 'TopNav.tsx'),
  'components/obs/ObsNav.tsx': path.join(SHIMS, 'ObsNav.tsx'),
  'components/obs/BuildWatch.tsx': path.join(SHIMS, 'BuildWatch.tsx'),
  // 크라임 레이더 화면은 허브가 시각 근거판으로 대신 그린다(원본 radar.tsx 의 ChartPane/LiqPane/DetailPane 은 아래 EXPOSE 로 꺼내 재사용).
  'app/crime/radar.tsx': path.join(HERE, 'src/ui/nexus/crime/CrimeRadar.tsx'),
  // 팀 물량 화면은 허브가 라벨 근거·관찰·매도 확인을 갈라 그린다(원본 page.tsx 의 자료·링크는 그대로).
  'app/coins/team/page.tsx': path.join(HERE, 'src/ui/nexus/workspace/TeamLegacy.tsx'),
  // 코인 작업대(t296/t297): 운전 종목·팀 물량·감시·보유자 지도를 /coins 한 화면으로 합친다. 옛 화면은 ?legacy=1 과 옛 라우트(띠 한 줄 얹음)로 그대로 연다.
  'app/coins/page.tsx': path.join(HERE, 'src/ui/nexus/workspace/Workspace.tsx'),
  'app/coins/bubble/page.tsx': path.join(HERE, 'src/ui/nexus/workspace/BubbleLegacy.tsx'),
  'app/watch/page.tsx': path.join(HERE, 'src/ui/nexus/workspace/WatchLegacy.tsx'),
  // 시스템 화면: 원본 SysPage 그대로 + 감시기 요약 줄 + AWS 수집기·노드 구획(#aws-health). 감시기 화면: 원본 + 교차 링크 띠.
  'app/sys/page.tsx': path.join(HERE, 'src/ui/nexus/sys/SysNative.tsx'),
  'app/watchers/page.tsx': path.join(HERE, 'src/ui/nexus/sys/WatchersNative.tsx'),
  // 시스템 탭 합치기(2026-11-10 t300c): 수집·노드(/scanners = 수집기 + AWS·노드) · 실행·감시·화면(/exec = 실행·무장 + 감시기 현황 + 화면 건강) · /health 옛 주소 안내
  'app/scanners/page.tsx': path.join(HERE, 'src/ui/nexus/sys/ScannersNative.tsx'),
  'app/exec/page.tsx': path.join(HERE, 'src/ui/nexus/sys/ExecNative.tsx'),
  'app/health/page.tsx': path.join(HERE, 'src/ui/nexus/sys/HealthNative.tsx'),
  // 책상: 원본 그대로 + 맨 위 '정하실 일'을 허브 버튼(TabChoice)으로. 원본의 눌리지 않는 결정 표·'결정됨' 칩은 가린다(2026-11-10).
  'app/desk/page.tsx': path.join(HERE, 'src/ui/nexus/desk/DeskNative.tsx'),
  // 운전 지갑(오너 2026-11-11 가독성): 지갑 표를 열 6개 + 줄 펼침 상세로, 확신은 한국어 칩 하나. 위 숫자 칸은 원본 그대로 옮겨 옴(/opwallets · /drive 탭).
  'components/obs/screens/opwallets.tsx': path.join(HERE, 'src/ui/nexus/wallets/OpWalletsNative.tsx'),
  // KOL 레이더(오너 2026-11-17): 오른쪽 코인별 표가 칸에 잘림 → 칸을 넓히고 열 이름 한국어. 자료·칩·피드는 원본 그대로.
  'components/v2/KolPage.tsx': path.join(HERE, 'src/ui/nexus/kol/KolNative.tsx'),
};
/** 대체 화면이 원본에서 빌려 쓰는, 원본이 export 하지 않은 부품 — 변환 단계에서 named export 를 덧붙인다. */
const EXPOSE: Record<string, string[]> = {
  'app/crime/radar.tsx': ['ChartPane', 'LiqPane', 'DetailPane'],
  'app/coins/bubble/page.tsx': ['useGraph', 'Graph', 'Sheet', 'Legend', 'LiveCard'],
  'app/watch/page.tsx': ['SourceHealth'],
};
const ENV: Record<string, string | undefined> = {
  NEXT_PUBLIC_NEXUS_PROFILE: 'internal',
  NEXUS_PROFILE: 'internal',
  NEXT_PUBLIC_API_URL: '',
  NEXT_PUBLIC_WS_URL: undefined,
  NODE_ENV: 'production',
};

const strip = (id: string) => id.split('?')[0]!;

export function nexusNativePlugin(): Plugin {
  const dash = nexusDashDir();
  const under = (id: string) => id.startsWith(dash + path.sep);
  const fetchShim = path.join(SHIMS, 'fetch.ts');
  const styleShim = path.join(SHIMS, 'NxStyle.tsx');
  return {
    name: 'nexus-native',
    enforce: 'pre',
    async resolveId(source, importer) {
      const fromDash = !!importer && under(strip(importer));
      if (source.startsWith('@nexus-dash/')) {
        // 허브 쪽(routes.gen.ts)이 바로 여는 라우트 파일도 OVERRIDES 를 탄다. 단 대체 파일이 원본을 빌리려 여는 경우(CrimeRadar → @nexus-dash/app/crime/radar)는 원본 그대로.
        const r = await this.resolve(path.join(dash, source.slice('@nexus-dash/'.length)), importer, { skipSelf: true });
        if (!r) return r;
        const ov = OVERRIDES[path.relative(dash, strip(r.id))];
        return ov && ov !== strip(importer ?? '') ? { id: ov } : r;
      }
      if (!fromDash) return null;
      if (source in NEXT_SHIMS) return NEXT_SHIMS[source]!;
      if (source.startsWith('next/')) throw new Error(`nexus-native: 대시보드가 쓰는 ${source} 에 shim 이 없다 (${importer})`);
      const target = source.startsWith('@/') ? path.join(dash, source.slice(2)) : source;
      const r = await this.resolve(target, importer, { skipSelf: true });
      if (!r) return r;
      const rel = path.relative(dash, strip(r.id));
      const ov = OVERRIDES[rel];
      return ov ? { id: ov } : r;
    },
    transform(code, id) {
      const file = strip(id);
      if (!under(file) || !/\.tsx?$/.test(file) || file.endsWith('.d.ts')) return null;
      let out = code.replace(/^\s*(["'])use client\1;?/, '');
      if (/(^|[^.\w$])fetch\(/.test(out)) {
        out = out.replace(/(^|[^.\w$])fetch\(/g, '$1__nxFetch(');
        out = `import { __nxFetch } from ${JSON.stringify(fetchShim)};\n` + out;
      }
      out = out.replace(/process\.env\.([A-Z_][A-Z0-9_]*)/g, (_m, k: string) => JSON.stringify(ENV[k]) ?? 'undefined');
      // 화면 안 <img src="/api/…"> — 주소 하나뿐이지만 글자 그대로 접두한다.
      out = out.replace(/src=\{`\/api\//g, 'src={`/hub/p/nexus/api/');
      // 번들 로고·아이콘(public/logos, public/icons)도 허브 원점에는 없다 — 프록시로.
      out = out.replace(/([`'"])\/(logos|icons)\//g, '$1/hub/p/nexus/$2/');
      // inline <style> 은 허브 CSP 가 막는다 → CSSOM 으로 넣는 shim 으로(보안 설정은 손대지 않는다).
      if (/<style[\s>]/.test(out)) {
        out = out
          .replace(/<style dangerouslySetInnerHTML=\{\{\s*__html:\s*([^}]+?)\s*\}\}\s*\/>/g, '<__NxStyle css={$1} />')
          .replace(/<style>/g, '<__NxStyle>')
          .replace(/<\/style>/g, '</__NxStyle>');
        if (/<style[\s>]/.test(out)) throw new Error(`nexus-native: ${path.relative(dash, file)} 에 바꾸지 못한 <style> 가 있다`);
        out = `import { __NxStyle } from ${JSON.stringify(styleShim)};\n` + out;
      }
      const expose = EXPOSE[path.relative(dash, file)];
      if (expose) {
        for (const n of expose) {
          if (!new RegExp(`^function ${n}\\(`, 'm').test(out)) throw new Error(`nexus-native: ${path.relative(dash, file)} 에 ${n} 함수가 없다 — 허브 대체 화면이 빌려 쓰는 부품`);
        }
        out += `\nexport { ${expose.join(', ')} };\n`;
      }
      if (file === path.join(dash, 'app/crime/page.tsx')) {
        // 크라임 매트릭스(?legacy=1 "종목 × 라벨", 열 13개)를 허브판 6열 표 + 줄 펼침 상세로 바꿔 끼운다(오너 2026-11-11 가독성).
        // 원본 표 블록을 못 찾으면 조용히 원본을 그리지 않고 빌드를 멈춘다 — 원본이 바뀌면 이 자리부터 다시 맞춘다.
        const a = out.indexOf('<Tb>\n          <table className="obs-tb e2-tb cr-mx">');
        const b = a < 0 ? -1 : out.indexOf('</Tb>', a);
        if (a < 0 || b < 0) throw new Error('nexus-native: app/crime/page.tsx 에 "종목 × 라벨" 표(cr-mx) 블록이 없다 — 허브 크라임 매트릭스 패치 자리');
        out = out.slice(0, a)
          + '<__HubCrimeMx rows={allRows ? mShown : mShown.slice(0, M_LIMIT)} labels={LABELS} def={def} tierKo={TIER_KO} action={matrixAction} th={tm} now={now} detN={d.detHealth?.n} />'
          + out.slice(b + '</Tb>'.length);
        out = `import { HubCrimeMx as __HubCrimeMx } from ${JSON.stringify(path.join(HERE, 'src/ui/nexus/crime/CrimeMx.tsx'))};\n` + out;
      }
      if (file === path.join(dash, 'lib/api.ts')) {
        // ws://<허브 호스트>:8080 은 허브 원점에서 닿지 않는다 — 연결 자체를 하지 않는다(화면은 폴링으로 산다).
        out = out.replace('if (typeof window === "undefined") return noop;', 'return noop;');
      }
      return { code: out, map: null };
    },
  };
}

/* ────────────────────────────── CSS ────────────────────────────── */

type PostcssLike = { Root: unknown; Declaration: unknown };

/** 대시보드 CSS 전처리: globals.css 의 tailwind 지시어 처리 → `.nxr` 가두기 → 글자 바닥. */
export function nexusCssPlugin() {
  const dash = nexusDashDir();
  const req = createRequire(path.join(dash, 'package.json'));
  const postcss = req('postcss') as (plugins?: unknown[]) => { process: (root: unknown, o: { from: string }) => Promise<unknown> };
  const selectorParser = req('postcss-selector-parser') as SelectorParser;
  let tailwind: unknown | null = null;
  const tailwindFor = () => {
    if (tailwind) return tailwind;
    const tw = req('tailwindcss') as (c: unknown) => unknown;
    const loadConfig = req('tailwindcss/loadConfig') as (p: string) => { content: string[] };
    const cfg = loadConfig(path.join(dash, 'tailwind.config.ts'));
    cfg.content = cfg.content.map((g) => (g.startsWith('.') ? path.join(dash, g) : g));
    tailwind = tw(cfg);
    return tailwind;
  };
  const scope = scopeSelector(selectorParser);
  return {
    postcssPlugin: 'nexus-native-css',
    async Once(root: PostcssRoot, { result }: { result: { opts: { from?: string } } }) {
      const from = result.opts.from ? strip(result.opts.from) : '';
      // 대시보드·node_modules CSS 는 우리가 고칠 수 없다: 회색 값은 남색으로 (src/build/noGray.ts)
      if (from.includes(`${path.sep}node_modules${path.sep}`) && !from.startsWith(dash + path.sep)) { root.walkDecls(/./, (d) => { d.value = rewriteGrayColors(d.value, { css: true }); }); return; }
      if (!from.startsWith(dash + path.sep)) return;
      if (from === path.join(dash, 'app/globals.css')) {
        await postcss([tailwindFor()]).process(root, { from });
      }
      root.walkRules((rule) => {
        let p: PostcssNode | undefined = rule.parent;
        while (p) {
          if (p.type === 'atrule' && /^(keyframes|font-face|property|-webkit-keyframes)$/.test(p.name ?? '')) return;
          p = p.parent;
        }
        rule.selector = scope(rule.selector);
      });
      root.walkDecls(/^font-size$/i, (d) => {
        d.value = floorFont(d.value);
      });
      root.walkDecls(/./, (d) => {
        d.value = rewriteGrayColors(d.value, { css: true });
      });
    },
  };
}

interface PostcssNode { type: string; name?: string; parent?: PostcssNode }
interface PostcssRule extends PostcssNode { selector: string }
interface PostcssDecl extends PostcssNode { value: string }
interface PostcssRoot {
  walkRules(cb: (r: PostcssRule) => void): void;
  walkDecls(re: RegExp, cb: (d: PostcssDecl) => void): void;
}
interface SelNode { type: string; value: string; remove(): void; replaceWith(...n: SelNode[]): void; next(): SelNode | undefined; prev(): SelNode | undefined }
interface Selector extends SelNode { nodes: SelNode[]; first: SelNode; prepend(n: SelNode): void; insertAfter(a: SelNode, b: SelNode): void }
interface SelectorParser {
  (fn: (sels: { each(cb: (s: Selector) => void): void }) => void): { processSync(s: string): string };
  className(o: { value: string }): SelNode;
  combinator(o: { value: string }): SelNode;
}

const ROOTISH = (n: SelNode) => (n.type === 'tag' && /^(html|body)$/i.test(n.value)) || (n.type === 'pseudo' && n.value === ':root');

/** 선택자 하나를 `.nxr` 아래로. html/:root/body 는 .nxr 자신으로, 그 밖은 `.nxr ` 후손으로. */
export function scopeSelector(parser: SelectorParser): (sel: string) => string {
  const proc = parser((sels) => {
    sels.each((sel) => {
      const nodes = sel.nodes;
      const first = nodes.find((n) => n.type !== 'combinator');
      if (!first) return;
      if (first.type === 'pseudo' && /^::?(selection|-webkit-scrollbar|before|after|placeholder|-moz-|file-selector)/.test(first.value) && nodes.length === 1) {
        // `::-webkit-scrollbar` 같은 홀로 선 의사요소 — `.nxr ::-webkit-scrollbar`
        sel.prepend(parser.combinator({ value: ' ' }));
        sel.prepend(parser.className({ value: 'nxr' }));
        return;
      }
      const roots = nodes.filter(ROOTISH);
      if (roots.length === 0) {
        if (first.type === 'class' && first.value === 'nxr') return;
        sel.prepend(parser.combinator({ value: ' ' }));
        sel.prepend(parser.className({ value: 'nxr' }));
        return;
      }
      // 첫 뿌리 → .nxr ; `html body` / `html … body` 처럼 둘째 뿌리는 앞 결합자와 함께 지운다.
      const [head, ...rest] = roots;
      head!.replaceWith(parser.className({ value: 'nxr' }));
      for (const r of rest) {
        const prev = r.prev();
        const nx = r.next();
        if (prev && prev.type === 'combinator') prev.remove();
        else if (nx && nx.type === 'combinator') nx.remove();
        r.remove();
      }
    });
  });
  return (sel: string) => {
    try {
      // `html .obs body` 류가 `.nxr .obs .nxr` 로 남으면 뒤쪽을 뗀다 — 한 요소가 두 번 뿌리일 수는 없다.
      return proc.processSync(sel).replace(/(\.nxr)(\s+[^,]*?)\s+\.nxr(?![\w-])/g, '$1$2');
    } catch {
      return sel.includes('.nxr') ? sel : `.nxr ${sel}`;
    }
  };
}

/** 14px 바닥 — 사람 눈이 읽는 글자. px·rem 상수만 올린다(계산식은 두되 clamp 의 아래쪽 상수는 올린다). */
export function floorFont(v: string): string {
  const px = v.match(/^(\d*\.?\d+)px$/);
  if (px) return Number(px[1]) < 14 ? '14px' : v;
  const rem = v.match(/^(\d*\.?\d+)rem$/);
  if (rem) return Number(rem[1]) * 16 < 14 ? '.875rem' : v;
  return v.replace(/clamp\(\s*(\d*\.?\d+)px/g, (m, n: string) => (Number(n) < 14 ? 'clamp(14px' : m));
}

/** rolldown 코드 분할: 대시보드 node_modules 는 허브 vendor 와 섞지 않는다(각 500 KiB 아래). */
export const NEXUS_CHUNK_GROUPS = [
  { name: 'nexus-recharts', test: /arbitrage-nexus[\\/].*node_modules[\\/]recharts[\\/]/, priority: 30 },
  { name: 'nexus-d3', test: /arbitrage-nexus[\\/].*node_modules[\\/](d3-[a-z-]+|victory-vendor|internmap|delaunator|robust-predicates)[\\/]/, priority: 30 },
  { name: 'nexus-vendor', test: /arbitrage-nexus[\\/].*node_modules[\\/](?!(react|react-dom|scheduler|lightweight-charts)[\\/])/, priority: 20 },
];
