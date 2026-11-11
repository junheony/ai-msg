/**
 * 디자인 갤러리: the design reference list kept in the wiki (design-references.json). Read on every GET so a new entry
 * needs no restart; nothing here writes. A bad entry is left out and counted; only http(s) links get through because the
 * UI puts them in an href.
 */
import fs from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import type { DesignRef, DesignRefsResponse } from '../../shared/design-types';

export const DESIGN_REFS_PREFIX = '/api/hub/design-refs';
const MAX_FILE_BYTES = 2_000_000;

const text = z.string().trim().min(1);
const webUrl = text.refine((v) => { try { return /^https?:$/.test(new URL(v).protocol); } catch { return false; } }, 'http(s) URL');

/** The file's own snake_case keys (desc_ko …) become the page's camelCase. */
export const designRefSchema = z.object({
  name: text,
  url: webUrl,
  stars: z.number().int().nonnegative().nullable().default(null),
  license: z.string().trim().min(1).nullable().default(null),
  category: text,
  desc_ko: text,
  use_ko: z.string().trim().default(''),
  source: z.string().trim().default(''),
  thumbnail_url: webUrl.optional(),
}).transform((r): DesignRef => ({
  name: r.name, url: r.url, stars: r.stars, license: r.license, category: r.category, descKo: r.desc_ko, useKo: r.use_ko, source: r.source,
  ...(r.thumbnail_url ? { thumbnailUrl: r.thumbnail_url } : {}),
}));

export const designRefsFile = (home: string = os.homedir()): string => process.env.MSG_DESIGN_REFS ?? path.join(home, 'wiki', 'research', 'design-references.json');

/** Most-starred first; entries without a star count (sites) follow, in the file's order. */
export function sortRefs(items: DesignRef[]): DesignRef[] {
  return items.map((r, i) => ({ r, i })).sort((a, b) => (b.r.stars ?? -1) - (a.r.stars ?? -1) || a.i - b.i).map((x) => x.r);
}

export interface DesignRefsService { get(): Promise<DesignRefsResponse> }

export function createDesignRefsService(file: string): DesignRefsService {
  return {
    async get() {
      let raw: unknown;
      try {
        if ((await fs.stat(file)).size > MAX_FILE_BYTES) return { items: [], file: 'invalid', skipped: 0 };
        raw = JSON.parse(await fs.readFile(file, 'utf8'));
      } catch (e) {
        return { items: [], file: (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'invalid', skipped: 0 };
      }
      if (!Array.isArray(raw)) return { items: [], file: 'invalid', skipped: 0 };
      const seen = new Set<string>();
      const items: DesignRef[] = [];
      for (const entry of raw) {
        const r = designRefSchema.safeParse(entry);
        if (!r.success || seen.has(r.data.url)) continue;
        seen.add(r.data.url);
        items.push(r.data);
      }
      return { items: sortRefs(items), file: 'ok', skipped: raw.length - items.length };
    },
  };
}

export async function serveDesignRefs(service: DesignRefsService, method: string | undefined, res: ServerResponse): Promise<void> {
  res.setHeader('Allow', 'GET');
  const send = (status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  if (method !== 'GET') { send(405, { error: 'method not allowed' }); return; }
  send(200, await service.get());
}
