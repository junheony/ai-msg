/**
 * 빌드가 옛 해시 chunk 를 바로 지우지 않게 하는 Vite 플러그인(vite.config.ts). 재배포 전에 열린 탭은 옛 index 가 가리키는
 * `assets/page-5aV2Hknh.js` 를 나중에 lazy 로 받는다 — `emptyOutDir: true` 가 그 파일을 지우면 화면이 멈췄다(2026-11-10 홈 > 알림).
 *
 * 규칙: outDir 을 비우지 않는다. `assets/` 안 파일마다 "마지막으로 빌드에 들어 있던 시각"을 `.assets-seen.json` 에 적고,
 * 이번 빌드에 없는 파일은 그 시각에서 `graceMs`(기본 7일)가 지나면 지운다. 장부에 처음 보는 파일은 지금 본 것으로 친다(바로 안 지움).
 * 해시 이름은 내용이 같으면 같으므로 같은 이름 덮어쓰기는 안전하다. `assets/` 밖(index.html·sw.js·아이콘)은 손대지 않는다.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';
import { rewriteKeptAsset } from './noGray';

export const ASSET_GRACE_MS = 7 * 24 * 3600_000;
export const SEEN_FILE = '.assets-seen.json';

export interface PruneResult { kept: string[]; removed: string[]; seen: Record<string, number> }

/**
 * 순수 판정: 지금 빌드의 assets 이름들(current), 디스크에 있는 assets 이름들(onDisk), 이전 장부(seen) → 남길 것·지울 것·새 장부.
 * 이름은 `assets/` 기준 상대 경로(`page-5aV2Hknh.js`).
 */
export function planPrune(current: Iterable<string>, onDisk: Iterable<string>, seen: Record<string, number>, now: number, graceMs = ASSET_GRACE_MS): PruneResult {
  const cur = new Set(current);
  const next: Record<string, number> = {};
  const kept: string[] = [], removed: string[] = [];
  for (const f of cur) next[f] = now;
  for (const f of onDisk) {
    if (cur.has(f)) continue;
    const at = typeof seen[f] === 'number' && Number.isFinite(seen[f]) ? seen[f]! : now;
    if (now - at > graceMs) removed.push(f);
    else { kept.push(f); next[f] = at; }
  }
  return { kept: kept.sort(), removed: removed.sort(), seen: next };
}

function readSeen(file: string): Record<string, number> {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;
    return j && typeof j === 'object' ? (j as Record<string, number>) : {};
  } catch { return {}; }
}

/** `emptyOutDir` 을 끄고, 빌드가 파일을 다 쓴 뒤 유예가 지난 옛 assets 만 지운다. */
export function keepOldAssets(opts: { graceMs?: number; now?: () => number } = {}): Plugin {
  const graceMs = opts.graceMs ?? ASSET_GRACE_MS;
  const now = opts.now ?? Date.now;
  return {
    name: 'msg-keep-old-assets',
    apply: 'build',
    config: () => ({ build: { emptyOutDir: false } }),
    writeBundle(options, bundle) {
      const outDir = options.dir;
      if (!outDir) return;
      const assetsDir = path.join(outDir, 'assets');
      const current = Object.keys(bundle).filter((f) => f.startsWith('assets/')).map((f) => f.slice('assets/'.length));
      let onDisk: string[] = [];
      try { onDisk = fs.readdirSync(assetsDir); } catch { onDisk = []; }
      // 빌드 하나가 여러 번 writeBundle 할 수 있다(입력 여럿이어도 보통 한 번) — 장부는 이번 것까지 합쳐 판정한다.
      const seenFile = path.join(outDir, SEEN_FILE);
      const plan = planPrune(current, onDisk, readSeen(seenFile), now(), graceMs);
      for (const f of plan.removed) {
        try { fs.rmSync(path.join(assetsDir, f), { force: true }); } catch { /* 다음 빌드에 다시 */ }
      }
      // 유예로 남긴 옛 chunk 도 회색 값 없이 (오너가 dist 를 훑을 때 나오던 옛 회색, 12/8)
      for (const f of plan.kept) {
        if (!/\.(?:css|js)$/.test(f)) continue;
        const file = path.join(assetsDir, f);
        try {
          const text = fs.readFileSync(file, 'utf8');
          const next = rewriteKeptAsset(f, text);
          if (next !== text) fs.writeFileSync(file, next);
        } catch { /* 읽지 못하면 그대로 */ }
      }
      fs.writeFileSync(seenFile, JSON.stringify(plan.seen));
      this.info?.(`옛 assets 유지 ${plan.kept.length}개 · 유예(${Math.round(graceMs / 86_400_000)}일) 지나 지움 ${plan.removed.length}개`);
    },
  };
}
