/**
 * 같은 실수 방지 guard (scripts/guards): 각 규칙은 일부러 틀린 예를 실패시키고 올바른 예는 통과시킨다.
 * 규칙을 추가하면 여기에 "나쁜 예 / 좋은 예"를 같이 넣는다 (docs/GUARDS.md).
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs script, no types
import { applyBaseline, loadRules, runRule, waiver } from '../scripts/guards/run.mjs';
// @ts-expect-error plain .mjs script, no types
import { drift } from '../scripts/guards/dist-drift.mjs';

type Rule = { id: string; ratchet: boolean; evidence: string[]; title: string };
type V = { file: string; line?: number; found: string; fix: string };
const rules = (await loadRules()) as Rule[];
const rule = (id: string): Rule => rules.find((r) => r.id === id)!;
/** 가상 파일 하나(경로 → 내용)에 규칙 하나를 돌린다. 저장소 단위 규칙은 파일 목록 전체를 본다. */
const run = (id: string, files: Record<string, string>): V[] => runRule(rule(id), Object.keys(files), (p: string) => files[p] ?? null, Object.keys(files));
const ids = (id: string, files: Record<string, string>) => run(id, files).map((v) => v.found);

describe('guard 규칙 목록', () => {
  it('모든 규칙에 제목·근거가 있고, 위반마다 "고치는 법"이 있다', () => {
    expect(rules.map((r) => r.id).sort()).toEqual(['case-collision', 'font-floor', 'hub-readonly', 'no-clip', 'no-dist', 'no-gray', 'no-infra-ids', 'no-secrets', 'raw-color']);
    for (const r of rules) { expect(r.title).toBeTruthy(); expect(r.evidence.length).toBeGreaterThan(0); }
    for (const v of run('no-gray', { 'src/ui/hub/x.css': 'a{color:#888888}' })) expect(v.fix).toMatch(/토큰/);
  });
});

describe('no-gray', () => {
  const bad = (css: string) => run('no-gray', { 'src/ui/hub/new.css': css });
  it('회색 hex(6·3자리)·회색 rgb·흰색 반투명(rgba·공백 문법·8자리 hex)·hsl 0%·이름 회색·흰색 섞기를 잡는다', () => {
    for (const c of ['a{color:#888888}', 'a{color:#999}', 'a{border:1px solid rgba(255,255,255,.1)}', 'a{background:rgb(255 255 255 / 12%)}', 'a{color:#ffffff1a}', 'a{color:rgb(120,120,120)}', 'a{color:hsl(0 0% 60%)}', 'a{color:gray}', 'a{background:color-mix(in srgb, var(--accent), white)}']) expect(bad(c).length, c).toBe(1);
  });
  it('토큰·남색 hex·불투명 흰색·검정 반투명·클래스 이름 gray 는 통과', () => {
    for (const c of ['a{color:var(--muted)}', 'a{color:#8FAEF2}', 'a{color:#ffffff}', 'a{background:rgba(3,6,14,.4)}', 'a:disabled{opacity:.45}', '@keyframes k{50%{opacity:.4}}', 'a::before{opacity:.5}', '.gray{color:var(--fg)}', 'a{--gray-1:var(--muted)}', '/* #888888 */ a{}']) expect(bad(c), c).toEqual([]);
  });
  it('검정 반투명·white/black 이름 색·grayscale·Tailwind 회색·글자 opacity·oklch 무채색도 잡는다', () => {
    for (const c of ['a{background:rgba(0,0,0,.4)}', 'a{box-shadow:0 0 4px rgb(0 0 0 / .3)}', 'a{color:white}', 'a{background:black}', 'a{filter:grayscale(1)}', 'a{color:oklch(60% 0 0)}', 'a{color:#e5e7eb}', 'a{color:#1f2937}', 'a{color:hsl(220 5% 50%)}', '.s{color:var(--fg);opacity:.7}', '.x{opacity:.82}']) expect(bad(c).length, c).toBeGreaterThanOrEqual(1);
    expect(run('no-gray', { 'src/ui/hub/Foo.tsx': 'const c = <p className="text-gray-500 bg-slate-100">x</p>' }).length).toBeGreaterThanOrEqual(1);
    expect(run('no-gray', { 'src/ui/hub/Foo.tsx': 'const c = <p style={{ opacity: 0.7 }}>x</p>' })).toHaveLength(1);
    expect(run('no-gray', { 'src/ui/hub/Foo.tsx': 'const c = <p style={{ opacity: 0 }}>x</p>' })).toEqual([]);
  });
  it('옛 테마 파일(lacquer · hub-themes · styles · mini)·서버 HTML 문자열·manifest·service worker 도 예외 없이 본다', () => {
    for (const p of ['src/ui/hub/lacquer.css', 'src/ui/hub/hub-themes.css', 'src/ui/styles.css', 'src/ui/mini/mini.css', 'src/ui/nexus/desk/desk.css']) expect(run('no-gray', { [p]: 'a{color:#888888}' }), p).toHaveLength(1);
    expect(run('no-gray', { 'src/server/hub/proxy.ts': 'const h = `<style>b{color:#9aa3ad}</style>`' })).toHaveLength(1);
    expect(run('no-gray', { 'src/ui/public/manifest.webmanifest': '{"theme_color": "#111215"}' })).toHaveLength(1);
    expect(run('no-gray', { 'src/ui/public/sw.js': 'const p = "<style>body{background:#1f1e1c}</style>"' })).toHaveLength(1);
  });
  it('기준치(baseline)에 no-gray 항목이 없다 — 래칫으로 눈감지 않는다', async () => {
    expect(rule('no-gray').ratchet).toBe(false);
    const { readFileSync } = await import('node:fs');
    const base = JSON.parse(readFileSync(join(process.cwd(), 'scripts/guards/baseline.json'), 'utf8')) as Record<string, unknown>;
    expect(base['no-gray']).toBeUndefined();
  });
  it('TSX 인라인 색과 새 파일(studio-arcade.css · quant-game.css)도 본다', () => {
    expect(run('no-gray', { 'src/ui/hub/gamestudio/studio-arcade.css': '.s{box-shadow:0 0 4px rgba(255,255,255,.3)}' })).toHaveLength(1);
    expect(run('no-gray', { 'src/ui/hub/Foo.tsx': 'const s = { color: "#8a8a8a" }; const id = "#123"' })).toHaveLength(1);
    expect(run('no-gray', { 'src/ui/hub/Foo.tsx': "const s = { fill: '#808080' }" })).toHaveLength(1);
  });
  it('guard-ok(이유) 로 면제하고, 이유가 없으면 면제가 아니다', () => {
    expect(bad('/* guard-ok(no-gray): 사진 위 하이라이트 */\na{color:#888888}')).toEqual([]);
    expect(bad('/* guard-ok(no-gray) */\na{color:#888888}')[0]?.found).toMatch(/이유가 없음/);
    expect(waiver(['x', 'guard-ok(no-gray): y'], 2, 'no-gray')).toBe('ok');
  });
});

describe('raw-color', () => {
  it('ink.css 팔레트 밖 #hex 를 잡고, 팔레트 안 색·var()는 통과', () => {
    expect(run('raw-color', { 'src/ui/hub/new.css': 'a{color:#12ab34}' })).toHaveLength(1);
    expect(run('raw-color', { 'src/ui/hub/new.css': 'a{color:var(--fg);background:#111A2E}' })).toEqual([]);
    expect(run('raw-color', { 'src/ui/hub/Foo.tsx': 'const c = "#12ab34"' })).toHaveLength(1);
  });
});

describe('no-clip', () => {
  it('말줄임·line-clamp 를 잡는다 (허브/NEXUS UI 만)', () => {
    for (const c of ['a{overflow:hidden;text-overflow:ellipsis}', 'a{-webkit-line-clamp:2}', 'a{line-clamp:3}']) expect(run('no-clip', { 'src/ui/hub/new.css': c }), c).toHaveLength(1);
    expect(run('no-clip', { 'src/ui/hub/Foo.tsx': "const s = { textOverflow: 'ellipsis' }" })).toHaveLength(1);
    expect(run('no-clip', { 'src/ui/components/x.css': 'a{text-overflow:ellipsis}' })).toEqual([]);
    expect(run('no-clip', { 'src/ui/hub/new.css': 'a{white-space:normal;overflow-wrap:anywhere}' })).toEqual([]);
  });
});

describe('hub-readonly', () => {
  it('트레이딩 화면의 POST·제어 API·제어 버튼 문구를 잡는다', () => {
    expect(run('hub-readonly', { 'src/ui/hub/TradingLab.tsx': "fetch('/x', { method: 'POST' })" })).toHaveLength(1);
    expect(run('hub-readonly', { 'src/ui/hub/lab/Foo.tsx': "import { api } from '../controls/api';" })).toHaveLength(1);
    expect(run('hub-readonly', { 'src/ui/hub/QuantHero.tsx': '<button type="button">실거래 시작</button>' })).toHaveLength(1);
    expect(run('hub-readonly', { 'src/server/hub/tradingRoom.ts': "await fetch(u, { method: 'DELETE' })" })).toHaveLength(1);
    expect(run('hub-readonly', { 'src/server/hub/trading.ts': "await writeFile(join(dir, 'halt.json'), '{}')" })).toHaveLength(1);
  });
  it('읽기 전용 문구·GET·MSG 루프 제어(controls)·상태 문장은 통과', () => {
    expect(run('hub-readonly', { 'src/ui/hub/TradingLab.tsx': "fetch('/x', { method: 'GET' }); <b>PAPER ONLY</b>" })).toEqual([]);
    expect(run('hub-readonly', { 'src/ui/hub/controls/api.ts': "fetch(p, { method: 'POST' })" })).toEqual([]);
    expect(run('hub-readonly', { 'src/ui/nexus/homeNow.ts': "title: 'KILL 스위치가 켜져 있다', why: '리스크·킬스위치'" })).toEqual([]);
  });
});

describe('no-dist · dist-drift', () => {
  it('git 에 들어온 번들을 잡는다', () => {
    expect(run('no-dist', { 'dist/assets/index-abc12345.js': 'x', 'src/a.ts': '' })).toHaveLength(1);
    expect(run('no-dist', { 'src/a.ts': '' })).toEqual([]);
  });
  it('라이브 dist 가 소스 빌드와 다르면(손패치) 잡고, 같으면 통과', () => {
    const mk = (files: Record<string, string>) => { const d = mkdtempSync(join(tmpdir(), 'drift-')); for (const [p, c] of Object.entries(files)) { mkdirSync(join(d, p, '..'), { recursive: true }); writeFileSync(join(d, p), c); } return d; };
    const built = mk({ 'assets/index-AAAAAAAA.js': 'src-build', 'index.html': '<html>' });
    expect(drift(mk({ 'assets/index-AAAAAAAA.js': 'src-build', 'index.html': '<html>' }), built)).toEqual([]);
    expect(drift(mk({ 'assets/index-BBBBBBBB.js': 'src-build', 'index.html': '<html>' }), built)).toEqual([]); // 해시 이름만 다름
    expect(drift(mk({ 'assets/index-AAAAAAAA.js': 'src-build + hand patch', 'index.html': '<html>' }), built).map((x: { file: string }) => x.file)).toEqual(['assets/index-*.js']);
    expect(drift(mk({ 'assets/index-AAAAAAAA.js': 'src-build', 'index.html': '<html>', 'hotfix.js': 'x' }), built).map((x: { file: string }) => x.file)).toEqual(['hotfix.js']);
  });
});

describe('case-collision', () => {
  it('같은 폴더·같은 모듈 계열에서 대소문자만 다른 이름을 잡는다 (css 와 tsx 는 괜찮다)', () => {
    expect(run('case-collision', { 'src/ui/hub/Foo.tsx': '', 'src/ui/hub/foo.ts': '' })).toHaveLength(1);
    expect(run('case-collision', { 'src/ui/nexus/HomeHero.tsx': '', 'src/ui/nexus/homeHero.ts': '' })).toEqual([]); // main 에 이미 있는 9건(KNOWN)
    expect(run('case-collision', { 'src/ui/nexus/HomeHero.tsx': '', 'src/ui/nexus/homeHero.ts': '', 'src/ui/nexus/Homehero.ts': '' })).toHaveLength(1); // 새 멤버가 끼면 새 위반
    expect(run('case-collision', { 'src/ui/hub/Glance.tsx': '', 'src/ui/hub/glance.css': '' })).toEqual([]);
    expect(run('case-collision', { 'src/ui/hub/A.tsx': '', 'src/ui/hub/A.test.tsx': '' })).toEqual([]);
  });
});

describe('no-infra-ids', () => {
  it('UI 코드의 IP·AWS ID 를 잡고, 로컬·문서용 주소는 통과', () => {
    expect(run('no-infra-ids', { 'src/ui/hub/Foo.tsx': "const h = '10.20.30.40'" })).toHaveLength(1);
    expect(run('no-infra-ids', { 'src/ui/hub/Foo.tsx': "const id = 'i-0a1b2c3d4e5f60718'" })).toHaveLength(1);
    expect(run('no-infra-ids', { 'src/ui/hub/Foo.tsx': "const a = '127.0.0.1'; const v = 'v1.2.3'; const d = '192.0.2.7'" })).toEqual([]);
    expect(run('no-infra-ids', { 'src/server/hub/x.ts': "const h = '10.20.30.40'" })).toEqual([]); // 서버는 이 규칙 밖 (UI 로 내려보내는 값은 서버 테스트가 본다)
  });
});

describe('no-secrets', () => {
  it('토큰 모양·시크릿 파일 이름을 잡고, 가짜 표시·면제는 통과', () => {
    const fakeGh = `ghp_${'a1B2'.repeat(10)}`;
    expect(run('no-secrets', { 'scripts/x.ts': `const t = '${fakeGh}'` })).toHaveLength(1);
    expect(run('no-secrets', { 'scripts/x.ts': `const k = 'AKIA${'ABCDEFGH12345678'}'` })).toHaveLength(1);
    expect(run('no-secrets', { '.env': 'A=1' })).toHaveLength(1);
    expect(run('no-secrets', { '.env.example': 'A=' })).toEqual([]);
    expect(run('no-secrets', { 'docs/x.md': 'token: ghp_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' })).toEqual([]);
    expect(run('no-secrets', { 'scripts/x.ts': `// guard-ok(no-secrets): 가짜 예시\nconst t = '${fakeGh}'` })).toEqual([]);
    const out = ids('no-secrets', { 'scripts/x.ts': `const t = '${fakeGh}'` }).join('');
    expect(out).not.toContain(fakeGh); // 메시지에 값을 찍지 않는다
  });
});

describe('래칫(baseline)', () => {
  it('기준치 이하는 통과, 넘으면 그 파일의 위반 전부 실패', () => {
    const r = rule('no-clip');
    const v = [{ file: 'a.css', line: 1, found: 'x', fix: 'f' }, { file: 'a.css', line: 2, found: 'x', fix: 'f' }];
    expect(applyBaseline(r, v, { 'no-clip': { 'a.css': 2 } }).failing).toEqual([]);
    expect(applyBaseline(r, v, { 'no-clip': { 'a.css': 1 } }).failing).toHaveLength(2);
    expect(applyBaseline(r, v, {}).failing).toHaveLength(2);
  });
});
