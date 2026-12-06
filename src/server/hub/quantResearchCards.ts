/**
 * QUANT 탭 연구 카드 (오너: Quant 결과를 탭에 붙이기). `~/quant-status/research-cards.json` 만 읽는다.
 * 쓰기 · 명령 실행은 없다. 없거나 빈 목록이면 빈 뷰, 깨진 파일은 why 만 남긴다.
 * 필드 이름에 key 를 쓰지 않는다 — 허브 비밀 필터가 지운다.
 */
import path from 'node:path';
import type { QrCard, QrTone, QuantResearchView } from '../../shared/quant-research';
import { isObj, scrub, toIso, type HubDeps } from './shared';

export const QR_CARDS_FILE = 'quant-status/research-cards.json';
const MAX_BYTES = 4_000_000;
const MAX_CARDS = 20;
const MAX_FINDINGS = 12;

const text = (v: unknown, max = 400): string => (typeof v === 'string' ? scrub(v, max).replace(/\s+/g, ' ').trim() : '');

/** 상태 글자의 점 색. 「검증 중」은 주의(노란 점)이고, 아직 결론이 아니므로 초록을 쓰지 않는다. */
export function toneOf(status: string): QrTone {
  const s = status.replace(/\s+/g, '');
  if (/주의|위험|실패/.test(s)) return 'bad';
  if (/검증\s*중|검토\s*중|진행\s*중/.test(s)) return 'warn';
  return 'none';
}

const empty = (ok: boolean, why: string | null): QuantResearchView => ({ ok, why, cards: [] });

function cardOf(o: unknown, i: number): QrCard | null {
  if (!isObj(o)) return null;
  const title = text(o.title, 160);
  const conclusion = text(o.conclusion, 600);
  if (!title && !conclusion) return null;
  const findings = (Array.isArray(o.findings) ? o.findings : []).map((x) => text(x, 800)).filter(Boolean).slice(0, MAX_FINDINGS);
  const status = text(o.status, 40);
  const id = text(o.id, 80) || `card-${i + 1}`;
  return {
    id,
    title: title || '제목 없음',
    strategy: text(o.strategy, 40),
    status,
    tone: toneOf(status),
    conclusion,
    findings,
    next: text(o.next, 600),
    source: text(o.source, 80),
    at: toIso(o.at),
  };
}

/** Pure: the Quant JSON → the view. */
export function researchView(data: unknown): QuantResearchView {
  const list = Array.isArray(data) ? data : isObj(data) && Array.isArray(data.cards) ? data.cards : null;
  if (list === null) return empty(false, '연구 카드 자료의 형식이 맞지 않아요.');
  const cards = list.map((row, i) => cardOf(row, i)).filter((c): c is QrCard => c !== null);
  const dated = cards.filter((c) => c.at);
  const undated = cards.filter((c) => !c.at);
  dated.sort((a, b) => Date.parse(b.at!) - Date.parse(a.at!));
  return { ok: true, why: null, cards: [...dated, ...undated].slice(0, MAX_CARDS) };
}

/** Reads the Quant file fresh each call. Never throws, never writes. */
export async function readQuantResearch(deps: HubDeps): Promise<QuantResearchView> {
  try {
    const raw = await deps.readText(path.join(deps.home, QR_CARDS_FILE));
    if (raw === null) return empty(true, null);
    if (raw.length > MAX_BYTES) return empty(false, '연구 카드 자료가 너무 커서 읽지 못했어요.');
    return researchView(JSON.parse(raw) as unknown);
  } catch {
    return empty(false, '연구 카드 자료를 읽지 못했어요.');
  }
}

