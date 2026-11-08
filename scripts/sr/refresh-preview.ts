/**
 * SR PREVIEW refresh — runs the room's own SR writer (`~/tr_inputs/sr_vpvr/vpvr_sr_mtf.py`, public Binance klines, no
 * keys, no orders) into MSG's PREVIEW directory (`~/.local/state/ai-msg/sr-preview/`), never into the room's production
 * snapshot dir. The hub (`/api/hub/sr`) picks the newest preview file up within a minute and shows it as 미검증 material
 * in a closed fold. Run by hand only — nothing schedules this.
 *
 *   node --import tsx scripts/sr/refresh-preview.ts --symbols BTC,ETH,ARIA [--out DIR] [--tag preview_x] [--workers 4] [--no-1m] [--dry-run]
 *
 * `--dry-run` prints the exact command, the writer's Python dependency check (numpy + matplotlib: the writer draws a
 * chart per symbol inside its per-symbol try, so a missing matplotlib silently yields ZERO ranges) and the current
 * preview state, without starting the writer. Exit codes: 0 ok, 2 bad arguments, 3 writer or its dependencies missing,
 * 4 writer failed, 5 writer finished but no preview file appeared.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { buildRefreshArgs, defaultSrPreviewDir, isProductionSrPath, newestPreviewFile, readSrPreview, SR_WRITER_REL } from '../../src/server/hub/srPreview';

function parse(argv: string[]): { symbols: string[]; out: string; tag: string | null; workers: number | null; no1m: boolean; dryRun: boolean; writer: string } {
  const o = { symbols: [] as string[], out: defaultSrPreviewDir(), tag: null as string | null, workers: null as number | null, no1m: false, dryRun: false, writer: join(homedir(), SR_WRITER_REL) };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const next = () => { const v = argv[++i]; if (v === undefined) throw new Error(`${a} 뒤에 값이 필요함`); return v; };
    if (a === '--symbols') o.symbols = next().split(',');
    else if (a === '--out') o.out = next();
    else if (a === '--tag') o.tag = next();
    else if (a === '--workers') o.workers = Number(next());
    else if (a === '--writer') o.writer = next();
    else if (a === '--no-1m') o.no1m = true;
    else if (a === '--dry-run') o.dryRun = true;
    else if (a === '-h' || a === '--help') { console.log('usage: refresh-preview.ts --symbols BTC,ETH [--out DIR] [--tag T] [--workers N] [--no-1m] [--dry-run] [--writer PATH]'); process.exit(0); }
    else throw new Error(`모르는 옵션 ${a}`);
  }
  return o;
}

/** The writer's imports, checked with the same interpreter flags; a plain reason when one is missing (nothing is installed here). */
const depsCheck = (): string | null => {
  const r = spawnSync('python3', ['-c', 'import numpy, matplotlib; print(numpy.__version__, matplotlib.__version__)'], { encoding: 'utf8' });
  if (r.status === 0) return null;
  const err = (r.stderr || '').trim().split('\n').pop() || `exit ${r.status}`;
  return `${err} · writer 가 심볼마다 차트를 그리므로 matplotlib 없이는 구간 0개 · 설치는 소유자 결정 (예: python3 -m pip install --user matplotlib)`;
};

const state = (dir: string): string => {
  const f = newestPreviewFile(dir);
  if (!f) return `프리뷰 파일 없음 (${dir})`;
  const p = readSrPreview(dir, Date.now());
  return p ? `${f.name} · ${p.rangeCount}구간 · ${p.symbols.length}심볼 · ${p.ageHours?.toFixed(1)}시간 전 · ${p.validation}` : `${f.name} · 형식 오류 (읽을 수 없음)`;
};

try {
  const o = parse(process.argv.slice(2));
  if (isProductionSrPath(o.out)) throw new Error(`--out 이 운영 경로 · 거부: ${o.out}`);
  const args = buildRefreshArgs({ symbols: o.symbols, outDir: o.out, tag: o.tag, workers: o.workers, no1m: o.no1m });
  const cmd = ['python3', o.writer, ...args];
  console.log(`현재 프리뷰: ${state(o.out)}`);
  console.log(`실행 명령: ${cmd.map((x) => (/\s/.test(x) ? JSON.stringify(x) : x)).join(' ')}`);
  const missing = depsCheck();
  console.log(`writer 의존성: ${missing ?? 'numpy · matplotlib 있음'}`);
  if (o.dryRun) { console.log('dry-run · 실행 안 함'); process.exit(0); }
  if (!existsSync(o.writer)) { console.error(`writer 없음: ${o.writer}`); process.exit(3); }
  if (missing) { console.error(`writer 의존성 부족 · 실행 안 함: ${missing}`); process.exit(3); }
  mkdirSync(o.out, { recursive: true });
  const before = newestPreviewFile(o.out);
  // cwd = the writer's dir so its sibling `vpvr_sr.py` imports (the writer is the owner's own code, so the user site stays on: numpy lives there).
  const r = spawnSync(cmd[0]!, cmd.slice(1), { cwd: dirname(o.writer), stdio: 'inherit', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
  if (r.status !== 0) { console.error(`writer 종료 코드 ${r.status ?? r.signal}`); process.exit(4); }
  const after = newestPreviewFile(o.out);
  if (!after || (before && after.path === before.path && after.mtimeMs === before.mtimeMs)) { console.error('writer 는 끝났지만 새 프리뷰 파일이 없음'); process.exit(5); }
  console.log(`새 프리뷰: ${state(o.out)}`);
  console.log('운영 스냅샷(~/trading-status/snapshot/sr)은 건드리지 않음 · 허브는 1분 안에 이 파일을 읽음 (미검증 접기)');
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(2);
}
