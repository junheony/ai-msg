/**
 * Stock Terminal: two tracks kept apart. Semicon Alpha (macro/semiconductor research, data only) and Compass (funding
 * carry and copy-leader forward recording, paper). Read on every request from the project note, the Compass handoff,
 * its rules, the pre-registration and the alert file's text, the two loopback health endpoints, git state and the
 * `sae-*` / `semicon-*` jobs' systemd state. Never read: the forward config, the leader list, keys, the execution
 * package. Alert lines carry wallet prefixes; only their time, area and HTTP status are kept.
 */
import path from 'node:path';
import type { Alert, Blocker, Built, Decision, ExecutionMode, Metric, Milestone, ProductResponse, Track } from '../../../shared/product-types';
import { type Obj, type ProductDeps, Sources, docDate, dropAsides, emptyCode, gitState, isObj, jobsOf, latest, listItems, numOf, plain, readUnits, sameThing, section, type UnitDef } from './common';

const SEMICON_UNITS: UnitDef[] = [
  { unit: 'semicon-backend', label: '앱 서버', cadence: '상시' },
  { unit: 'semicon-frontend', label: '웹 화면', cadence: '상시' },
  { unit: 'semicon-public-backend', label: '공개 데이터 서버', cadence: '상시' },
  { unit: 'semicon-tunnel', label: '외부 공개 연결', cadence: '상시' },
  { unit: 'semicon-pipeline', label: '시장 데이터 갱신', cadence: null },
  { unit: 'semicon-news', label: '뉴스 갱신', cadence: null },
  { unit: 'semicon-daily', label: '장 마감 측정', cadence: null },
];
const SAE_UNITS: UnitDef[] = [
  { unit: 'sae-api', label: '기록 조회 서버', cadence: '상시' },
  { unit: 'sae-stream', label: '실시간 체결·호가 기록기', cadence: '상시' },
  { unit: 'sae-forward-leaders', label: '카피 리더 기록', cadence: null },
  { unit: 'sae-forward-carry', label: '펀딩 캐리 기록', cadence: null },
  { unit: 'sae-forward-daily', label: '일일 요약', cadence: null },
];

const SEMICON_HEALTH = 'http://127.0.0.1:8002/health';
const SAE_HEALTH = 'http://127.0.0.1:8790/health';

/** Short engineer words in the notes, said for a person. */
const GLOSSARY: [RegExp, string][] = [
  [/\bxcarry\b/gi, '거래소 간 캐리'],
  [/\bHL\b/g, 'Hyperliquid'],
  [/\bsim\s*미러/gi, '모의 미러'],
  [/주문 상태\/대사/g, '주문 상태 대사'],
  [/\bregime classification\b/gi, '거시 국면 분류'],
  [/\breport alerts\b/gi, '리포트 알림'],
  [/\bconsensus tracking\b/gi, '컨센서스 추적'],
  [/\bJWT users\b/gi, '회원 로그인'],
  [/\bdaily 18:00 summary mail\b/gi, '매일 18시 요약 메일'],
];
const gloss = (s: string): string => GLOSSARY.reduce((t, [re, w]) => t.replace(re, w), s);

/** "2026-11-10 19:49:48 KST" → ISO. */
export function kstToIso(s: unknown): string | null {
  if (typeof s !== 'string') return null;
  const m = /(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?\s*KST/.exec(s);
  if (!m) return null;
  const t = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]! - 9, +m[5]!, +(m[6] ?? 0));
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

async function health(deps: ProductDeps, url: string): Promise<Obj | null> {
  try { const v = await deps.fetchJson(url, 3_000); return isObj(v) ? v : null; } catch { return null; }
}

/* ───────── Semicon Alpha ───────── */

/** The wiki's purpose line for semicon-alpha: "…platform (…): a, b, c." → the features after the colon. */
export function semiconFeatures(note: string | null): Built[] {
  const line = (note ?? '').split('\n').find((l) => /semicon-alpha/i.test(l) && /rule-based|규칙/i.test(l));
  if (!line) return [];
  const out: Built[] = [{ text: '규칙 기반 신호 (언어 모델 없이 판단)' }];
  const after = /\)\s*:\s*(.+)$/.exec(line)?.[1] ?? '';
  for (const raw of after.split(/,\s*/)) {
    const t = gloss(raw.replace(/\.$/, '').trim());
    if (/DRAM|NAND|HBM/.test(t)) { out.push({ text: '메모리 반도체 가격 데이터 (DRAM·NAND·HBM)' }); continue; }
    const p = plain(t, 60);
    if (p) out.push({ text: p });
  }
  return out;
}

export function readSemicon(note: string | null, h: Obj | null, units: Awaited<ReturnType<typeof readUnits>>, now: number): { track: Track; decisions: Decision[] } {
  const nowIso = new Date(now).toISOString();
  const up = h ? /healthy|ok/i.test(String(h.status ?? '')) : false;
  const env = h && typeof h.env === 'string' ? h.env : null;
  const dataOnly = /DATA-ONLY[^\n]*403|data-only/i.test(note ?? '');
  const handoffDate = /semicon[^\n]*HANDOFF[^\n]*?(\d{4}-\d{2}-\d{2})/i.exec(note ?? '')?.[1] ?? null;
  const jobs = jobsOf(SEMICON_UNITS, units);

  const modes: ExecutionMode[] = [
    { kind: 'off', text: '주문 기능 없음' },
    { kind: 'readonly', text: dataOnly ? '공개 화면은 데이터만 (계정·주문 요청은 거절)' : '데이터 조회만' },
  ];
  const gatesLine = /Needs owner OK[:*\s]*([^\n]+)/i.exec(note ?? '')?.[1] ?? '';
  const gates = gatesLine ? [
    /order/i.test(gatesLine) ? '주문 가능한 실행 기능 켜기' : null,
    /API key/i.test(gatesLine) ? '거래소 키 연결' : null,
    /tunnel/i.test(gatesLine) ? '외부 공개 주소 알리기' : null,
  ].filter((x): x is string => !!x) : [];

  const metrics: Metric[] = [
    { label: '서비스 응답', value: h ? (up ? '정상' : '이상') : null, note: env ? (env === 'production' ? '운영 설정' : '개발 설정으로 실행 중') : null, asOf: h ? nowIso : null, live: true },
    { label: '회원 수', value: null, note: '이 화면에서 회원 데이터는 읽지 않음', asOf: null, live: true },
    { label: '신호 적중률', value: null, note: '측정 기록 없음', asOf: null, live: false },
  ];

  const blockers: Blocker[] = [];
  if (env && env !== 'production') blockers.push({ text: '운영 설정이 아니라 개발 설정으로 돌고 있음', effort: null, ownerInput: null });
  if (/quick tunnel|URL changes on restart/i.test(note ?? '')) blockers.push({ text: '외부 공개 주소가 재시작마다 바뀜 (고정 주소 필요)', effort: null, ownerInput: '도메인' });
  if (handoffDate) blockers.push({ text: `마지막 인수인계가 ${handoffDate.slice(0, 4)}년 ${Number(handoffDate.slice(5, 7))}월이라 현재 상태 점검 필요`, effort: null, ownerInput: null });
  if (/three\*?\*?\s*locations|세 군데/i.test(note ?? '')) blockers.push({ text: '코드가 세 곳에 나뉘어 있어 어느 쪽이 기준인지 정해야 함', effort: null, ownerInput: null });
  if (jobs.some((j) => j.state === 'failed')) blockers.push({ text: '멈춘 백그라운드 작업이 있음', effort: null, ownerInput: null });

  const track: Track = {
    id: 'semicon',
    name: 'Semicon Alpha',
    tagline: '반도체·거시 국면 리서치 터미널',
    stage: note || h ? 'internal' : null,
    modes,
    gates,
    capabilities: [],
    effort: null,
    metrics,
    built: semiconFeatures(note),
    blockers,
    milestones: [],
    alerts: [],
    jobs,
    code: emptyCode(),
    updatedAt: latest(h ? nowIso : null, handoffDate),
  };
  return { track, decisions: [] };
}

/* ───────── Compass ───────── */

/** PREREG: registered, then the two-week and four-week verdicts. The criteria are frozen by a hash. */
export function milestonesOf(prereg: string | null, now: number): Milestone[] {
  if (!prereg) return [];
  const today = new Date(now + 9 * 3600_000).toISOString().slice(0, 10);
  const stateFor = (d: string | null): Milestone['state'] => (!d ? 'next' : d < today ? 'done' : d === today ? 'now' : 'next');
  const out: Milestone[] = [];
  const reg = /등록 시각\s*[:：]\s*(\d{4}-\d{2}-\d{2})/.exec(prereg)?.[1] ?? null;
  const frozen = /sha256\s*[:：]\s*[0-9a-f]{64}/i.test(prereg);
  if (reg) out.push({ label: '판정 기준 사전 등록', date: reg, state: 'done', detail: frozen ? '기준을 고정하고 이후 바꾸지 않음' : null, result: null });
  const leaders = section(prereg, /카피 리더/) ?? '';
  const carry = section(prereg, /펀딩 캐리/) ?? '';
  const nTargets = /(\d+)개/.exec(leaders)?.[1];
  const minWin = /지갑 수\s*>=\s*(\d+)/.exec(leaders)?.[1];
  const leaderRule = nTargets && minWin ? `리더 ${nTargets}명 중 ${minWin}명 이상 비용 후 플러스, 합계도 플러스면 통과` : null;
  const ratio = />=\s*(\d+)%/.exec(carry)?.[1];
  const carryRule = ratio ? `주 종목 쌍 순가치 플러스, 실현 펀딩이 기대의 ${ratio}% 이상이면 통과` : null;
  const two = /2주 시점\s*\((\d{4}-\d{2}-\d{2})\)/.exec(leaders)?.[1] ?? null;
  const four = /4주 시점\s*\((\d{4}-\d{2}-\d{2})\)/.exec(leaders + carry)?.[1] ?? null;
  if (two) out.push({ label: '카피 리더 중간 판정 (2주)', date: two, state: stateFor(two), detail: leaderRule, result: null });
  if (four) out.push({ label: '카피 리더 최종 · 펀딩 캐리 판정 (4주)', date: four, state: stateFor(four), detail: [leaderRule ? '리더 기준 동일' : null, carryRule].filter(Boolean).join(', ') || null, result: null });
  return out;
}

/** ALERT lines → time, area and why, nothing else (the middle segment can be a wallet). */
export function alertsOf(text: string | null): Alert[] {
  if (!text) return [];
  const out: Alert[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const at = kstToIso(line);
    const area = /\bleaders:/.test(line) ? '카피 리더 기록' : /\bcarry:/.test(line) ? '펀딩 캐리 기록' : /\bstream/.test(line) ? '실시간 기록기' : '기록';
    const venue = /\bcarry:([a-z]+):/i.exec(line)?.[1];
    const venueName = venue ? ({ binance: '바이낸스', bybit: '바이비트', okx: 'OKX', lighter: 'Lighter', hyperliquid: 'Hyperliquid', gate: 'Gate', kucoin: 'KuCoin', bitget: '비트겟', aster: 'Aster' } as Record<string, string>)[venue.toLowerCase()] ?? null : /hyperliquid/i.test(line) ? 'Hyperliquid' : null;
    const code = /HTTP Error (\d{3})/.exec(line)?.[1];
    const why = code === '429' ? '요청 한도 초과' : code === '418' ? '거래소가 일시 차단' : code ? `거래소 오류 ${code}` : '연속 실패';
    const times = /consecutive_failures=(\d+)/.exec(line)?.[1];
    out.push({ at, text: `${area}${venueName ? ` (${venueName})` : ''}: ${why}${times ? `, ${times}회 연속` : ''}` });
  }
  return out.slice(-5).reverse();
}

/** HANDOFF "④ 다음 3단계": owner calls become decisions, the rest blockers (the leader verdict is a milestone already). */
export function nextStepsOf(handoff: string | null, milestones: Milestone[], asOf: string | null): { decisions: Decision[]; blockers: Blocker[] } {
  const decisions: Decision[] = [];
  const blockers: Blocker[] = [];
  for (const raw of listItems(section(handoff, /다음\s*\d*\s*단계/))) {
    const owner = /(?:사용자|오너|Max)\s*결정|결정\s*필요/.test(raw);
    let t = gloss(dropAsides(raw)).replace(/^\s*\d+차\s*[:：]\s*/, '');
    if (owner) t = t.replace(/\s*(?:은|는)\s*(?:사용자|오너|Max)\s*결정.*$/, '').trim();
    t = plain(t, 110) ?? '';
    t = t.replace(/(\S)·\s+/g, '$1·').replace(/^머지·배포$/, '리더·캐리 화면 머지와 운영 배포');
    if (!t) continue;
    if (owner) { decisions.push({ text: /여부|할지/.test(t) ? t : `${t} 여부`, track: 'Compass', asOf }); continue; }
    if (milestones.some((m) => sameThing(m.label, t))) continue;
    blockers.push({ text: t, effort: null, ownerInput: null });
  }
  return { decisions, blockers };
}

export function compassMetrics(h: Obj | null, now: number): Metric[] {
  const s = h && isObj(h.stream) ? h.stream : null;
  const gaps = s && isObj(s.gaps) ? s.gaps : null;
  const nowIso = new Date(now).toISOString();
  const n = (v: unknown): string | null => { const x = numOf(v); return x === null ? null : x.toLocaleString('ko-KR'); };
  const markets = numOf(s?.markets), subscribed = numOf(s?.subscribed);
  const g24 = numOf(gaps?.last_24h), gsec = numOf(gaps?.last_24h_sec);
  return [
    { label: '실시간 기록', value: s ? (s.connected === true ? '연결됨' : '끊김') : null, note: markets !== null ? `종목 ${subscribed ?? '?'}/${markets} 구독` : null, asOf: s ? (kstToIso(s.last_msg) ?? nowIso) : null, live: true },
    { label: '최근 1시간 체결', value: n(s?.trades_1h), note: s ? `호가 ${n(s.book_1h) ?? '미수집'}건` : null, asOf: s ? nowIso : null, live: true },
    { label: '리더 체결 포착 (1시간)', value: n(s?.leader_hits_1h), note: null, asOf: s ? nowIso : null, live: true },
    { label: '최근 24시간 끊김', value: g24 === null ? null : `${g24}회`, note: gsec !== null ? `합계 ${gsec}초` : null, asOf: s ? nowIso : null, live: true },
    { label: '판정 결과', value: null, note: '판정일 산출 전', asOf: null, live: false },
  ];
}

export function readCompass(handoff: string | null, rules: string | null, note: string | null, prereg: string | null, alertText: string | null, h: Obj | null, units: Awaited<ReturnType<typeof readUnits>>, code: Track['code'], now: number): { track: Track; decisions: Decision[] } {
  const handoffDate = docDate(/지금 상태\s*\(([^)]*)\)/.exec(handoff ?? '')?.[1] ?? null, now);
  const milestones = milestonesOf(prereg, now);
  const steps = nextStepsOf(handoff, milestones, handoffDate);
  const jobs = jobsOf(SAE_UNITS, units);
  const dry = /DRY_RUN\s*=\s*true/i.test(rules ?? '');
  const noKeys = /execution\/?`?\s*stays disabled|no keys/i.test(note ?? '');
  const readsOnly = /공개 API 읽기만/.test(prereg ?? '');

  const modes: ExecutionMode[] = [
    { kind: 'off', text: dry || noKeys ? '실매매 꺼짐 (기본값이 모의, 키 없음)' : '실매매 미확인 (꺼진 것으로 다룸)' },
    { kind: 'paper', text: '펀딩 캐리는 가상 진입으로만 기록' },
    ...(readsOnly ? [{ kind: 'readonly' as const, text: '거래소 공개 데이터 읽기만 (주문·서명 없음)' }] : []),
  ];

  const blockers = [...steps.blockers];
  if (code.hasRemote === false) blockers.push({ text: '코드의 원격 사본이 없음 (이 서버에만 있음)', effort: null, ownerInput: '저장소 위치' });
  if (code.uncommitted) blockers.push({ text: `저장되지 않은 변경 ${code.uncommitted}건`, effort: null, ownerInput: null });
  if (h && h.stale === true) blockers.push({ text: '기록 일부가 제때 갱신되지 않음', effort: null, ownerInput: null });
  if (jobs.some((j) => j.state === 'failed')) blockers.push({ text: '멈춘 기록 작업이 있음', effort: null, ownerInput: null });

  const built: Built[] = [
    rules ? { text: '8개 거래소 주식 퍼프 시세 비교' } : null,
    prereg ? { text: '판정 기준 사전 등록 (바꿀 수 없게 고정)' } : null,
    /recorder|기록기/i.test(note ?? '') || h ? { text: '실시간 체결·호가 기록기' } : null,
    prereg ? { text: '카피 리더 손익 추적' } : null,
    prereg ? { text: '펀딩 캐리 가상 포지션 기록' } : null,
    /gap-convergence|갭.*판정/i.test(note ?? '') ? { text: '가격 갭 차익 검증 (존재하지 않음으로 결론)' } : null,
  ].filter((x): x is Built => !!x);

  const track: Track = {
    id: 'compass',
    name: 'Compass',
    tagline: '펀딩 캐리·카피 리더 전진 기록',
    stage: handoff || h ? 'internal' : null,
    modes,
    gates: noKeys ? ['주문 실행 기능 켜기', '거래소 키 연결'] : [],
    capabilities: [],
    effort: null,
    metrics: compassMetrics(h, now),
    built,
    blockers,
    milestones,
    alerts: alertsOf(alertText),
    jobs,
    code,
    updatedAt: latest(h ? new Date(now).toISOString() : null, handoffDate, code.lastCommit),
  };
  return { track, decisions: steps.decisions };
}

export async function readStock(deps: ProductDeps): Promise<ProductResponse> {
  const now = deps.now();
  const src = new Sources();
  const sae = path.join(deps.home, 'stock-arb-engine');
  const [note, handoff, rules, prereg, alertText, semiconH, saeH, units, code] = await Promise.all([
    src.text(deps, '프로젝트 노트', path.join(deps.home, 'wiki', 'projects', 'stock-arb-semicon.md')),
    src.text(deps, 'Compass 인수인계', path.join(sae, 'docs', 'HANDOFF.md')),
    src.text(deps, 'Compass 운영 규칙', path.join(sae, 'CLAUDE.md')),
    src.text(deps, '사전 등록 기준', path.join(sae, 'forward', 'PREREG.md')),
    deps.readText(path.join(sae, 'forward', 'ALERT')).catch(() => null),
    health(deps, SEMICON_HEALTH),
    health(deps, SAE_HEALTH),
    readUnits(deps, ['sae-*', 'semicon-*']),
    gitState(deps, sae),
  ]);
  src.note('기록 경보', alertText === null ? 'missing' : 'ok');
  src.note('Semicon 서비스 응답', semiconH ? 'ok' : 'missing');
  src.note('Compass 기록 응답', saeH ? 'ok' : 'missing');
  src.note('백그라운드 작업 상태', units ? 'ok' : 'missing');
  src.note('Compass 코드 상태', code ? 'ok' : 'missing');

  const semi = readSemicon(note, semiconH, units, now);
  const comp = readCompass(handoff, rules, note, prereg, alertText, saeH, units, code ?? emptyCode(), now);
  const decisions = [...semi.decisions, ...comp.decisions];
  const nowMs = comp.track.milestones.find((m) => m.state === 'now');
  const headline = nowMs
    ? `오늘은 ${nowMs.label.replace(/\s*\(.*\)$/, '')} 날입니다. 주문은 꺼져 있습니다.`
    : '두 제품 모두 리서치·기록 단계, 주문은 꺼져 있습니다.';
  const subline = 'Semicon Alpha는 데이터만 보여 주고, Compass는 가상 포지션으로 기록합니다.';
  return { product: 'stock', name: 'Stock Terminal', headline, subline, decisions, tracks: [semi.track, comp.track], sources: src.all(), generatedAt: new Date(now).toISOString() };
}
