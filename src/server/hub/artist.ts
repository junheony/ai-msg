/**
 * AI 아티스트 (Suno 작곡): the artist bot's rounds, read from ~/artist on every GET so a new round or an edited document
 * needs no restart; nothing here writes. The contract is the bot's round.json, read leniently: a missing or odd value
 * becomes null (the page says 미수집), a bad list entry is left out and counted, and nothing in it is fatal. Only the
 * contract's fields leave the server, documents only by a plain name inside the round's own folder, links only when
 * http(s), and anything shaped like a credential is masked on the way out.
 */
import fs from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  ARTIST_STAGES, type ArtistConcept, type ArtistDoc, type ArtistFileState, type ArtistMetric, type ArtistPrompt,
  type ArtistReference, type ArtistResponse, type ArtistRound, type ArtistRoundLink, type ArtistStage, type ArtistTrack,
} from '../../shared/artist-types';

export const ARTIST_PREFIX = '/api/hub/artist';
const MAX_JSON_BYTES = 1_000_000;
const MAX_DOC_BYTES = 400_000;
const MAX_DOCS = 24;
const ROUND_ID = /^[\w.-]{1,80}$/;
const DOC_NAME = /^[^/\\\0]{1,160}\.md$/i;

/** Credential shapes the bot should never write; if one slips in, the page shows a mask instead. */
const SECRET_PATTERNS: RegExp[] = [
  /\b(sk|pk|rk)-[A-Za-z0-9_-]{16,}/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/gi,
  /\b(eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})/g,
  /\b((?:api[_-]?key|access[_-]?token|refresh[_-]?token|session[_-]?token|client[_-]?secret|secret|password|passwd|cookie|token)\s*[:=]\s*)["']?[^\s"',;]{6,}/gi,
];
export function redact(text: string): string {
  return SECRET_PATTERNS.reduce((s, re) => s.replace(re, (m, lead: string | undefined) => (typeof lead === 'string' && /[:=]\s*$/.test(lead) ? `${lead}••••` : '••••')), text);
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
/** A trimmed, masked string; numbers are written as text so `"plays": 12` and `"track": 2026` both survive. */
export function text(v: unknown): string | null {
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v !== 'string') return null;
  const s = v.trim();
  return s ? redact(s) : null;
}
export function safeUrl(v: unknown): string | null {
  if (typeof v !== 'string' || !v.trim()) return null;
  try { return /^https?:$/.test(new URL(v.trim()).protocol) ? v.trim() : null; } catch { return null; }
}
const safeDate = (v: unknown): string | null => (typeof v === 'string' && v.trim() && !Number.isNaN(Date.parse(v.trim())) ? v.trim() : null);
/** A count: a non-negative number, or digits with commas ("4,194,867"). Anything else is not collected yet. */
export function count(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? v : null;
  if (typeof v === 'string' && /^\s*\d[\d,]*\s*$/.test(v)) return Number(v.replace(/[,\s]/g, ''));
  return null;
}
const truthy = (v: unknown): boolean => v === true || (typeof v === 'string' && /^(true|yes|y|1|선택)$/i.test(v.trim()));
const stageOf = (v: unknown): ArtistStage | null => {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return (ARTIST_STAGES as readonly string[]).includes(s) ? s as ArtistStage : null;
};

/** A list field may come as an array, a single object, or be missing; each entry is mapped or counted as skipped. */
function listOf<T>(v: unknown, map: (o: Obj) => T | null, skip: () => void): T[] {
  const items = Array.isArray(v) ? v : isObj(v) ? [v] : [];
  return items.flatMap((item) => {
    const r = isObj(item) ? map(item) : null;
    if (r === null) skip();
    return r === null ? [] : [r];
  });
}
const anyOf = (o: Obj, ...keys: string[]): unknown => keys.map((k) => o[k]).find((v) => v !== undefined && v !== null);

const reference = (o: Obj): ArtistReference | null => {
  const r = { artist: text(o.artist), track: text(anyOf(o, 'track', 'title')), url: safeUrl(o.url), notes: text(anyOf(o, 'notes', 'note')) };
  return r.artist ?? r.track ?? r.notes ?? r.url ? r : null;
};
const concept = (o: Obj): ArtistConcept | null => {
  const r = { name: text(anyOf(o, 'name', 'title')), summary: text(anyOf(o, 'summary', 'description')), chosen: truthy(o.chosen) };
  return r.name ?? r.summary ? r : null;
};
const track = (o: Obj): ArtistTrack | null => {
  const r = { title: text(o.title), status: text(o.status), sunoUrl: safeUrl(o.suno_url), publishedUrl: safeUrl(o.published_url) };
  return r.title ?? r.status ?? r.sunoUrl ?? r.publishedUrl ? r : null;
};

/** `metrics` is `{title: {...}}` in the contract; a list of `{title, ...}` is read too. */
export function metricsOf(v: unknown, skip: () => void): ArtistMetric[] {
  const entries: [string | null, unknown][] = Array.isArray(v) ? v.map((m) => [isObj(m) ? text(m.title) : null, m]) : isObj(v) ? Object.entries(v).map(([k, m]) => [text(k), m]) : [];
  return entries.flatMap(([title, m]) => {
    if (title === null || !isObj(m)) { skip(); return []; }
    return [{ title, plays: count(anyOf(m, 'plays', 'views')), likes: count(m.likes), comments: count(m.comments), asOf: safeDate(anyOf(m, 'as_of', 'asOf')) }];
  });
}
export function lessonsOf(v: unknown, skip: () => void): string[] {
  const items = Array.isArray(v) ? v : v === undefined || v === null ? [] : [v];
  return items.flatMap((l) => {
    const s = isObj(l) ? text(anyOf(l, 'lesson', 'text', 'summary')) : text(l);
    if (s === null) skip();
    return s === null ? [] : [s];
  });
}

const isMissing = (e: unknown): boolean => (e as NodeJS.ErrnoException).code === 'ENOENT';
async function readCapped(file: string, max: number): Promise<{ state: ArtistFileState; text: string | null }> {
  try {
    const st = await fs.stat(file);
    if (!st.isFile() || st.size > max) return { state: 'invalid', text: null };
    return { state: 'ok', text: await fs.readFile(file, 'utf8') };
  } catch (e) { return { state: isMissing(e) ? 'missing' : 'invalid', text: null }; }
}
async function readJson(file: string): Promise<{ state: ArtistFileState; data: unknown }> {
  const r = await readCapped(file, MAX_JSON_BYTES);
  if (r.text === null) return { state: r.state, data: null };
  try { return { state: 'ok', data: JSON.parse(r.text) }; } catch { return { state: 'invalid', data: null }; }
}

/** The page names a document by its first heading; a file name is only the fallback, without its extension or dashes. */
export function docTitle(name: string, markdown: string): string {
  const h = /^#\s+(.+?)\s*#*\s*$/m.exec(markdown);
  return h ? h[1]!.trim() : name.replace(/\.md$/i, '').replace(/[-_]+/g, ' ').trim();
}

/** A plain name inside the round's own folder: no separators, no dot-dot, markdown only. */
export const docNameOk = (name: string): boolean => DOC_NAME.test(name) && !name.includes('..') && path.basename(name) === name;

async function readDocs(dir: string, names: string[], skip: () => void): Promise<ArtistDoc[]> {
  const docs: ArtistDoc[] = [];
  for (const name of [...new Set(names)].slice(0, MAX_DOCS)) {
    if (!docNameOk(name)) { if (!/\.json$/i.test(name)) skip(); continue; } // round.json is the data itself, not a document
    const r = await readCapped(path.join(dir, name), MAX_DOC_BYTES);
    if (r.text === null) { skip(); continue; }
    const markdown = redact(r.text);
    docs.push({ name, title: redact(docTitle(name, r.text)), markdown });
  }
  return docs;
}

const PIPELINE_TOP: { file: string; fallback: string }[] = [
  { file: 'README.md', fallback: '파이프라인' },
  { file: 'scoring.md', fallback: '채점 기준' },
  { file: 'checklist-generate.md', fallback: '생성 체크리스트' },
];
const TEMPLATE_TITLE: Record<string, string> = {
  'concept.md': '컨셉 양식',
  'generation-log.md': '생성 로그 양식',
  'lyrics.md': '가사 양식',
  'metrics.md': '지표 시트 양식',
  'retro.md': '회고 양식',
  'style-prompt.md': '스타일 프롬프트 양식',
  'round.template.json': '라운드 기록 양식',
};
const PIPE_NAME = /^[^/\\\0]{1,160}\.(md|json)$/i;

/** Operating docs in the pipeline folder. A missing folder is not an error (state missing, no docs). Names are plain basenames only. */
export async function readPipeline(root: string): Promise<{ state: ArtistFileState; docs: ArtistDoc[] }> {
  const dir = path.join(root, 'pipeline');
  try {
    const st = await fs.stat(dir);
    if (!st.isDirectory()) return { state: 'invalid', docs: [] };
  } catch (e) { return { state: isMissing(e) ? 'missing' : 'invalid', docs: [] }; }
  const docs: ArtistDoc[] = [];
  const add = async (abs: string, name: string, fallback: string): Promise<void> => {
    if (!PIPE_NAME.test(name) || name.includes('..') || path.basename(name) !== name) return;
    const r = await readCapped(abs, MAX_DOC_BYTES);
    if (r.text === null) return;
    const raw = r.text;
    const markdown = redact(/\.json$/i.test(name) ? '```json\n' + raw.trimEnd() + '\n```' : raw);
    const title = redact(/\.json$/i.test(name) ? fallback : (docTitle(name, raw) || fallback));
    docs.push({ name, title, markdown });
  };
  for (const { file, fallback } of PIPELINE_TOP) await add(path.join(dir, file), file, fallback);
  try {
    const entries = await fs.readdir(path.join(dir, 'templates'), { withFileTypes: true });
    const names = entries
      .filter((e) => e.isFile() && PIPE_NAME.test(e.name) && !e.name.startsWith('.') && !e.name.includes('..'))
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b, 'en'));
    for (const name of names.slice(0, MAX_DOCS)) {
      await add(path.join(dir, 'templates', name), name, TEMPLATE_TITLE[name] ?? name.replace(/\.(md|json)$/i, '').replace(/[-_]+/g, ' ').trim());
    }
  } catch (e) { if (!isMissing(e)) { /* keep whatever top-level docs we already read */ } }
  return { state: 'ok', docs };
}

export async function readRound(dir: string, id: string): Promise<{ state: ArtistFileState; round: ArtistRound | null }> {
  const { state, data } = await readJson(path.join(dir, 'round.json'));
  if (state !== 'ok' || !isObj(data)) return { state: state === 'ok' ? 'invalid' : state, round: null };
  let skipped = 0;
  const skip = () => { skipped++; };
  const docNames = (Array.isArray(data.docs) ? data.docs : []).filter((d): d is string => typeof d === 'string').map((d) => d.trim());
  const prompts = listOf(data.prompts, (o): Omit<ArtistPrompt, 'lyricsDoc'> & { lyricsFile: string | null } | null => {
    const r = { concept: text(o.concept), stylePrompt: text(anyOf(o, 'style_prompt', 'style')), lyricsFile: typeof o.lyrics_file === 'string' ? o.lyrics_file.trim() : null };
    return r.concept ?? r.stylePrompt ?? r.lyricsFile ? r : null;
  }, skip);
  // a lyrics file the bot forgot to list under docs is still the prompt's lyrics
  const docs = await readDocs(dir, [...docNames, ...prompts.flatMap((p) => (p.lyricsFile ? [p.lyricsFile] : []))], skip);
  const round: ArtistRound = {
    id: text(data.id) ?? id,
    title: text(data.title),
    startedAt: safeDate(data.started_at),
    updatedAt: safeDate(data.updated_at),
    stage: stageOf(data.stage),
    references: listOf(data.references, reference, skip),
    concepts: listOf(data.concepts, concept, skip),
    prompts: prompts.map(({ lyricsFile, ...p }) => ({ ...p, lyricsDoc: lyricsFile !== null && docs.some((d) => d.name === lyricsFile) ? lyricsFile : null })),
    tracks: listOf(data.tracks, track, skip),
    metrics: metricsOf(data.metrics, skip),
    lessons: lessonsOf(data.lessons, skip),
    docs,
    skipped,
  };
  return { state: 'ok', round };
}

/** The index's list when it has one, else the round folders on disk; ids that could reach outside are dropped. */
async function roundIds(root: string): Promise<{ ids: string[]; updatedAt: string | null }> {
  const { data } = await readJson(path.join(root, 'index.json'));
  const listed = isObj(data) && Array.isArray(data.rounds)
    ? data.rounds.map((r) => (typeof r === 'string' ? r : isObj(r) && typeof r.id === 'string' ? r.id : '')).map((r) => r.trim())
    : [];
  const updatedAt = isObj(data) ? safeDate(data.updated_at) : null;
  let ids = listed.filter((r) => ROUND_ID.test(r) && r !== '.' && r !== '..');
  if (ids.length === 0) {
    try {
      ids = (await fs.readdir(path.join(root, 'rounds'), { withFileTypes: true }))
        .filter((e) => e.isDirectory() && ROUND_ID.test(e.name) && !e.name.startsWith('.')).map((e) => e.name)
        .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    } catch { ids = []; }
  }
  return { ids: [...new Set(ids)], updatedAt };
}

export const artistDir = (home: string = os.homedir()): string => process.env.MSG_ARTIST_DIR ?? path.join(home, 'artist');

export interface ArtistService { get(roundId?: string | null): Promise<ArtistResponse> }

export function createArtistService(root: string): ArtistService {
  return {
    async get(asked) {
      const { ids, updatedAt } = await roundIds(root);
      const pick = asked && ids.includes(asked) ? asked : ids[ids.length - 1] ?? null;
      const [picked, others, playbook, pipeline] = await Promise.all([
        pick === null ? Promise.resolve({ state: 'missing' as const, round: null }) : readRound(path.join(root, 'rounds', pick), pick),
        // the other rounds only lend their titles to the picker
        Promise.all(ids.map(async (id): Promise<ArtistRoundLink> => {
          if (id === pick) return { id, title: null };
          const { data } = await readJson(path.join(root, 'rounds', id, 'round.json'));
          return { id, title: isObj(data) ? text(data.title) : null };
        })),
        readCapped(path.join(root, 'playbook.md'), MAX_DOC_BYTES),
        readPipeline(root),
      ]);
      const rounds = others.map((r) => (r.id === pick ? { id: r.id, title: picked.round?.title ?? null } : r));
      return {
        rounds,
        round: picked.round,
        roundState: picked.state,
        playbook: { state: playbook.state, markdown: playbook.text === null ? null : redact(playbook.text) },
        pipeline,
        updatedAt: updatedAt ?? picked.round?.updatedAt ?? null,
      };
    },
  };
}

export async function serveArtist(service: ArtistService, url: URL, method: string | undefined, res: ServerResponse): Promise<void> {
  res.setHeader('Allow', 'GET');
  const send = (status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  if (method !== 'GET') { send(405, { error: 'method not allowed' }); return; }
  send(200, await service.get(url.searchParams.get('round')));
}
