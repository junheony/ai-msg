import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { agentTokens } from '../../../shared/human-text';
import type { ProductResponse } from '../../../shared/product-types';
import { cadenceOf, docDate, jobsOf, plain, section, tableRows, type ProductDeps } from './common';
import { createProductTabsService, PAYBACK_PREFIX, STOCK_PREFIX, serveProductTab } from './index';
import { botDecisions, builtOf, capabilitiesOf, effortOf, gapsOf, handoffMetrics } from './payback';
import { alertsOf, kstToIso, milestonesOf, nextStepsOf } from './stock';

const NOW = Date.parse('2026-11-10T10:50:00Z'); // 19:50 KST
const HOME = '/h';

const AUDIT = `# Feeback / CBLabs 라이브 트레이딩 준비도 감사 (READ-ONLY, 2026-11-01)

## 1. Feeback 제품 라이브 준비도 감사

### 1.1 "오늘 실주문이 나갈 수 있는가?" — **아니오**
| 증거 | 경로 |
|---|---|
| 막힘 | \`packages/x/venue.py:488\` |

### 1.2 역량별 상태표
| 역량 | 상태 | 경로 | 1줄 증거 |
|---|---|---|---|
| 키 입력 UI+API | **DONE** | \`apps/web/onboarding.tsx:26\` | 스테퍼 |
| 키 암호화(저장) | **PARTIAL** | \`security/envelope.py:15\` | AES |
| 전략 러너 A/B/C | **DONE(페이퍼)** | \`engine/printer.py\` | 페이퍼 |
| 포지션/PnL 대사 | **MISSING** | \`managed_tick.py:376\` | 없음 |
| 이상한 행 | ??? | x | y |

### 1.3 데이터 모델

## 4. 클로즈드 베타까지의 갭 목록 (오너 1계정 → 5~10명)
| # | 작업 | 산출물/경로 | 일수 | 오너 입력 |
|---|---|---|---|---|
| 0 | **결정**: 약관·면책 법률 검토, RISEx ToS(워시트레이딩·레퍼럴 셀프) 확인 | 문서 | — | **필수**(이 전엔 \`RISEX_MANAGED_ENABLED\` 금지, HANDOFF 26차 ①) |
| 1 | 테스트넷 계정·자금, 응답 스키마 녹음(place/cancel ack) → \`contracts/fixtures/risex\` | \`venue.py:11\` | 2 | 테스트넷 지갑 |
| 2 | **라이브 브로커**: \`engine/broker.py\` 브리지 | x | 5 | — |
| 5 | 잔고 기반 사이징: 비율 산출 | \`engine/params.py\` | 2 | 전략별 비율·상한 결정 |
| 15 | (선택) 프린터 코어 라이브러리화 | \`~/StandX_volume/risex_printer\` | 3 | 프린터 세션과 조율 |

합계: 오너 계정 라이브(0~6,8,10,12) ≈ **22~26일**, 5~10명 베타(7,9,11,13,14 포함) ≈ **35~45일**. 디스크는 91%.
`;

const HANDOFF = `# HANDOFF

**23차 상태 (10-26):** **35곳 카탈로그 전부 공개 "운영 중"** — CEX 16 · DEX 18 + RISEx(포인트).

**지금 상태 (10-30, 25차 갱신):** \`feat/kol-verify\` 에 커밋. 테스트: pytest 전체 1272(+xfail 1) · 웹 vitest 1289 · lint 통과

### 한 일 (25차 — KOL 2단계)
- **테스트**: 웹 vitest 8(관리자 패널 5)
- **라이브 스모크**(\`scripts/kol_smoke.py\`, 읽기 전용, 10-30): okx ok → 키 없이 데이터 나오는 곳: 5/5(바이비트는 추적 불가).
- **라이브 시드 드라이런**(10-30): 50명 중 **통과 3명(전부 OKX)**, 걸러짐 47.

### 한 일 (24차 — KOL 1단계)
### 한 일 (20차 — 수수료 조회기 v2, 13곳)
### 한 일 (13차 갱신분 — 기록용)
`;

const BOT = `updated: 2026-11-02
**오너 결정 대기**
- kol-p3 와 PR #2 의 GitHub push/merge
- OKX/HL/Binance 레퍼럴 코드
- 세션 로그에 노출된 테스트 DB 비밀번호 교체
- RISEx 7D #2 증빙 스크린샷

**건드리면 안 되는 규칙**
- 금지
`;

const WIKI_STOCK = `# stock-arb-engine (SAE) + semicon-alpha
- **semicon-alpha (MR/SA)**: rule-based (0% LLM for signals) macro-regime trading intelligence platform (FastAPI + Next.js 14): regime classification, report alerts, consensus tracking, DRAM/NAND/HBM data, JWT users, daily 18:00 summary mail.
- semicon: DATA-ONLY public backend 127.0.0.1:8002 (execution/account endpoints return 403) exposed via Cloudflare quick tunnel.
- **Needs owner OK:** any order-capable execution, enabling API keys, publishing the tunnel URL.
- semicon: HANDOFF is dated 2026-05-04; actual current state unknown.
- SAE \`execution/\` stays disabled; no keys.
`;

const SAE_HANDOFF = `# HANDOFF — stock-arb-engine

**지금 상태 (2026-10-27 08:20):** 43차 끝.

## ④ 다음 3단계
1. wave42 머지·3100 배포는 사용자 결정(리뷰 수정 반영됨).
2. 44차: xcarry HL 어댑터(주문 비활성), sim 미러·주문 상태/대사.
3. 11-10 리더 중간 판정 준비(daily_summary 가 09:10 부터 쌓이는지 확인).

## ⑤ 실패·반복 금지
- 없음
`;

const PREREG = `# 사전등록 (전진 기록 2건)

등록 시각: 2026-10-27 06:08:26 KST
데이터 원천: 공개 API 읽기만(주문·키·서명 없음).

## 1. 카피 리더 추적 (forward/leaders)
- 대상: competent==True 11개. 0xabcdef12 와 0x123456ab 은 같은 운용자 의심 쌍.
- **판정: 2주 시점(2026-11-10)과 4주 시점(2026-11-24) 각각에서 '팔로워 추정 손익 > 0 인 지갑 수 >= 5 그리고 11개 합계 > 0' 이면 통과.**

## 2. 펀딩 캐리 페이퍼 (forward/carry)
- **판정: 4주 시점(2026-11-24) 주 META 쌍의 순가치 > 0 그리고 (실현 펀딩 / 기대 펀딩) >= 70% 이면 통과.**

## 공통
sha256: ${'a'.repeat(64)}
`;

const ALERT = `2026-11-02 11:51:52 KST leaders:ch:0x560a2e:vntl consecutive_failures=3 err=https://api.hyperliquid.xyz/info: HTTP Error 429: Too Many Requests
garbage line without a time
2026-11-10 17:00:16 KST carry:binance:GOLD consecutive_failures=3 err=https://fapi.binance.com/x?symbol=XAUUSDT: HTTP Error 418: I'm a teapot
`;

const units = (rows: { unit: string; active: string; sub: string }[]) => JSON.stringify(rows.map((r) => ({ ...r, load: 'loaded', description: 'secret description /home/x' })));
const UNITS = units([
  { unit: 'feeback-kol-collect.service', active: 'inactive', sub: 'dead' }, { unit: 'feeback-kol-collect.timer', active: 'active', sub: 'waiting' },
  { unit: 'feeback-kol-track.service', active: 'failed', sub: 'failed' }, { unit: 'feeback-kol-track.timer', active: 'active', sub: 'waiting' },
  { unit: 'sae-api.service', active: 'active', sub: 'running' }, { unit: 'sae-stream.service', active: 'active', sub: 'running' },
  { unit: 'sae-forward-carry.timer', active: 'active', sub: 'waiting' }, { unit: 'sae-forward-carry.service', active: 'inactive', sub: 'dead' },
  { unit: 'semicon-backend.service', active: 'active', sub: 'running' },
]);
const us = (iso: string) => Date.parse(iso) * 1000;
const TIMERS = JSON.stringify([
  { unit: 'feeback-kol-collect.timer', activates: 'feeback-kol-collect.service', last: us('2026-11-10T10:45:00Z'), next: us('2026-11-10T11:00:00Z') },
  { unit: 'sae-forward-carry.timer', activates: 'sae-forward-carry.service', last: us('2026-11-10T10:00:00Z'), next: us('2026-11-10T11:00:00Z') },
]);
const SAE_HEALTH = {
  stream: { connected: true, markets: 62, subscribed: 62, trades_1h: 89421, book_1h: 33861, leader_hits_1h: 340, last_msg: '2026-11-10 19:49:48 KST', gaps: { total: 89, last_24h: 9, last_24h_sec: 11.4, recent: [{ reason: 'wallet 0xdeadbeef01 at /home/max' }] }, quarantined: ['0xfeedface99'] },
  carry_last_snap_ms: 1794304800000, stale: false,
};

interface Fake { files: Record<string, string>; exec?: (cmd: string, args: string[]) => string | null; health?: Record<string, unknown>; reads?: string[]; urls?: string[] }
function fakeDeps(f: Fake): ProductDeps {
  return {
    home: HOME,
    now: () => NOW,
    readText: async (file) => { f.reads?.push(file); return f.files[file] ?? null; },
    exec: async (cmd, args) => (f.exec ? f.exec(cmd, args) : null),
    fetchJson: async (url) => { f.urls?.push(url); if (f.health && url in f.health) return f.health[url]; throw new Error('down'); },
  };
}
const FILES: Record<string, string> = {
  '/h/feeback-runs/live-readiness/REPORT.md': AUDIT,
  '/h/feeback/docs/HANDOFF.md': HANDOFF,
  '/h/wiki/bots/payback-referral.md': BOT,
  '/h/wiki/projects/feeback-risex.md': '# feeback',
  '/h/feeback/README.md': '# Rebound',
  '/h/wiki/projects/referral-payback.md': '# 페이백',
  '/h/wiki/projects/stock-arb-semicon.md': WIKI_STOCK,
  '/h/stock-arb-engine/docs/HANDOFF.md': SAE_HANDOFF,
  '/h/stock-arb-engine/CLAUDE.md': '1. **DRY_RUN=true 기본** — 실매매 아님',
  '/h/stock-arb-engine/forward/PREREG.md': PREREG,
  '/h/stock-arb-engine/forward/ALERT': ALERT,
};
const exec = (cmd: string, args: string[]): string | null => {
  if (cmd === 'systemctl' && args.includes('list-units')) return UNITS;
  if (cmd === 'systemctl' && args.includes('list-timers')) return TIMERS;
  if (cmd !== 'git') return null;
  if (args.includes('for-each-ref')) return args[1] === '/h/feeback'
    ? 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678\t2026-11-04T22:23:54+09:00\torigin/x\t[ahead 8, behind 1]\nb1b2c3d4e5f60718293a4b5c6d7e8f9012345678\t2026-11-01T10:00:00+09:00\t\t\n'
    : 'c1b2c3d4e5f60718293a4b5c6d7e8f9012345678\t2026-10-27T07:53:02+09:00\t\t\n';
  if (args.includes('merge-base')) return 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678\nb1b2c3d4e5f60718293a4b5c6d7e8f9012345678\n';
  if (args.includes('remote')) return args[1] === '/h/feeback' ? 'origin\n' : '';
  if (args.includes('status')) return args[1] === '/h/stock-arb-engine' ? ' M a.py\n?? b.py\n' : '';
  if (args.includes('worktree')) return 'worktree /h/feeback\nHEAD abc\n\nworktree /h/feeback-wt\nHEAD def\n';
  return null;
};
const HEALTH = { 'http://127.0.0.1:8002/health': { status: 'healthy', app: 'SEMICON ALPHA', env: 'development' }, 'http://127.0.0.1:8790/health': SAE_HEALTH };

/** Every line a person reads in the answer (not ISO dates or enum values). */
function visibleText(r: ProductResponse): string[] {
  const out: string[] = [r.name, r.headline, r.subline ?? '', ...r.decisions.flatMap((d) => [d.text, d.track]), ...r.sources.map((s) => s.label)];
  for (const t of r.tracks) {
    out.push(t.name, t.tagline, t.effort ?? '', ...t.gates, ...t.modes.map((m) => m.text), ...t.capabilities.map((c) => c.name));
    out.push(...t.metrics.flatMap((m) => [m.label, m.value ?? '', m.note ?? '']), ...t.built.map((b) => b.text), ...t.blockers.flatMap((b) => [b.text, b.effort ?? '', b.ownerInput ?? '']));
    out.push(...t.milestones.flatMap((m) => [m.label, m.detail ?? '', m.result ?? '']), ...t.alerts.map((a) => a.text), ...t.jobs.flatMap((j) => [j.label, j.cadence ?? '']));
  }
  return out.filter(Boolean);
}
const LEAK = /0x[0-9a-f]{4,}|127\.0\.0\.1|localhost|:\d{4}\b|\b(?:8002|8790|3100)\b|\/h\/|\/home|\.(?:md|py|ts|service|timer)\b|wave\s?\d|\bsae-|semicon-|feeback-kol|레퍼럴\s*코드|비밀번호|ROI|PnL|[—–]|https?:/i;

describe('product text helpers', () => {
  it('plain() drops code, hosts, wallets, ports and session counters, and gives up on non-sentences', () => {
    expect(plain('**라이브 브로커**: `engine/broker.py` 브리지')).toBe('라이브 브로커: 브리지');
    expect(plain('지갑 0xabcdef1234 확인 127.0.0.1:8002 에서')).toBe('지갑 확인 에서');
    expect(plain('wave42 머지·3100 배포')).toBe('머지· 배포');
    expect(plain('전략 C 정책 — 베타 제외')).toBe('전략 C 정책, 베타 제외');
    expect(plain('`a.py`')).toBeNull();
    expect(plain(null)).toBeNull();
  });
  it('reads sections and tables leniently', () => {
    expect(section('# a\n## B\nx\n## C\ny', /B/)).toBe('x');
    expect(section(null, /B/)).toBeNull();
    expect(tableRows('| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |')).toEqual([['1', '2'], ['3', '4']]);
    expect(tableRows('no table')).toEqual([]);
  });
  it('dates and cadences read the way a person says them', () => {
    expect(docDate('(10-30, 25차)', NOW)).toBe('2026-10-30');
    expect(docDate('(12-30)', NOW)).toBe('2025-12-30');
    expect(docDate('nothing', NOW)).toBeNull();
    expect(cadenceOf(600)).toBe('10분');
    expect(cadenceOf(3595)).toBe('1시간');
    expect(cadenceOf(86400)).toBe('매일');
    expect(kstToIso('2026-11-10 17:00:16 KST')).toBe('2026-11-10T08:00:16.000Z');
  });
  it('a job is unknown when systemd did not answer, failed when it failed', () => {
    expect(jobsOf([{ unit: 'x', label: '작업', cadence: null }], null)[0]!.state).toBe('unknown');
    expect(jobsOf([{ unit: 'x', label: '작업', cadence: null }], { units: [{ unit: 'x.service', active: 'failed', sub: 'failed' }], timers: [] })[0]!.state).toBe('failed');
  });
});

describe('Payback parsing', () => {
  it('capabilities keep only the name and status, never the evidence column', () => {
    const caps = capabilitiesOf(AUDIT);
    expect(caps.map((c) => [c.name, c.state, c.paperOnly])).toEqual([
      ['키 입력 UI+API', 'done', false], ['키 암호화', 'partial', false], ['전략 러너 A/B/C', 'done', true], ['포지션·손익 대사', 'missing', false],
    ]);
  });
  it('splits the gap table into owner decisions and blockers, skipping the optional printer work', () => {
    const { decisions, blockers } = gapsOf(AUDIT, '2026-11-01');
    expect(decisions.map((d) => d.text)).toEqual(['약관·면책 법률 검토, RISEx ToS 확인', '잔고 기반 사이징: 전략별 비율·상한 결정']);
    expect(blockers).toEqual([
      { text: '테스트넷 계정 · 자금, 응답 형식 녹음', effort: '2일', ownerInput: '오너 준비' },
      { text: '라이브 브로커', effort: '5일', ownerInput: null },
    ]);
    expect(effortOf(AUDIT)).toBe('오너 계정 라이브까지 약 22~26일, 5~10명 베타까지 약 35~45일');
  });
  it('bot decisions drop codes and passwords and read in Korean', () => {
    const d = botDecisions(BOT, [], '2026-11-02').map((x) => x.text);
    expect(d).toEqual(['트레이더 검증 3단계와 열린 검토 요청 원격 푸시·머지 여부', 'RISEx 7D #2 증빙 스크린샷']);
  });
  it('handoff gives the built list and dated figures', () => {
    expect(builtOf(HANDOFF).map((b) => b.text)).toEqual(['트레이더 검증 2단계', '트레이더 검증 1단계', '수수료 조회기 v2 13곳']);
    const m = Object.fromEntries(handoffMetrics(HANDOFF, NOW).map((x) => [x.label, x]));
    expect(m['연결된 거래소']).toMatchObject({ value: '35곳', note: '중앙화 16 · 탈중앙 18', asOf: '2026-10-26' });
    expect(m['키 없이 읽히는 트레이더 출처']!.value).toBe('5/5');
    expect(m['검증 통과 트레이더']!.value).toBe('3명');
    expect(m['자동 테스트']).toMatchObject({ value: '2,561개', note: '서버 1,272 · 화면 1,289' });
    expect(handoffMetrics(null, NOW).every((x) => x.value === null)).toBe(true);
  });
});

describe('Stock parsing', () => {
  it('milestones come from the pre-registration, today is "now", results are not invented', () => {
    const ms = milestonesOf(PREREG, NOW);
    expect(ms.map((m) => [m.date, m.state])).toEqual([['2026-10-27', 'done'], ['2026-11-10', 'now'], ['2026-11-24', 'next']]);
    expect(ms[1]!.detail).toBe('리더 11명 중 5명 이상 비용 후 플러스, 합계도 플러스면 통과');
    expect(ms.every((m) => m.result === null)).toBe(true);
    expect(milestonesOf(null, NOW)).toEqual([]);
  });
  it('alerts keep time, area and reason; never the wallet', () => {
    const a = alertsOf(ALERT);
    expect(a[0]).toEqual({ at: '2026-11-10T08:00:16.000Z', text: '펀딩 캐리 기록 (바이낸스): 거래소가 일시 차단, 3회 연속' });
    expect(a.find((x) => x.at === '2026-11-02T02:51:52.000Z')!.text).toBe('카피 리더 기록 (Hyperliquid): 요청 한도 초과, 3회 연속');
    expect(JSON.stringify(a)).not.toMatch(/0x|560a2e|XAU|binance\.com/);
  });
  it('next steps: the owner call is a decision, the verdict prep is the milestone already', () => {
    const { decisions, blockers } = nextStepsOf(SAE_HANDOFF, milestonesOf(PREREG, NOW), '2026-10-27');
    expect(decisions.map((d) => d.text)).toEqual(['리더·캐리 화면 머지와 운영 배포 여부']);
    expect(blockers.map((b) => b.text)).toEqual(['거래소 간 캐리 Hyperliquid 어댑터, 모의 미러·주문 상태 대사']);
  });
});

describe('createProductTabsService', () => {
  it('Payback: off and paper said plainly, 미수집 left null, nothing forbidden on screen', async () => {
    const r = await createProductTabsService(fakeDeps({ files: FILES, exec })).get('payback');
    const t = r.tracks[0]!;
    expect(r.headline).toBe('내부 검증 단계, 실거래는 꺼져 있습니다.');
    expect(t.modes.map((m) => m.kind)).toEqual(['off', 'paper', 'readonly']);
    expect(t.stage).toBe('internal');
    expect(t.metrics.find((m) => m.label === '가입자')!.value).toBeNull();
    expect(t.jobs.find((j) => j.label === '트레이더 기록 수집')).toMatchObject({ state: 'waiting', cadence: '15분' });
    expect(t.jobs.find((j) => j.label === '일일 평가·기록 체인')!.state).toBe('failed');
    expect(t.code).toMatchObject({ lines: 2, unpushed: 2, hasRemote: true, uncommitted: 0 });
    for (const line of visibleText(r)) {
      expect(line, line).not.toMatch(LEAK);
      expect(agentTokens(line), line).toEqual([]);
    }
  });
  it('Stock: two tracks kept apart, execution off, the wallet-bearing parts of health never used', async () => {
    const urls: string[] = [];
    const reads: string[] = [];
    const r = await createProductTabsService(fakeDeps({ files: FILES, exec, health: HEALTH, urls, reads })).get('stock');
    expect(r.tracks.map((t) => t.name)).toEqual(['Semicon Alpha', 'Compass']);
    expect(r.headline).toBe('오늘은 카피 리더 중간 판정 날입니다. 주문은 꺼져 있습니다.');
    for (const t of r.tracks) expect(t.modes[0]!.kind).toBe('off');
    expect(r.tracks[1]!.modes.map((m) => m.kind)).toEqual(['off', 'paper', 'readonly']);
    expect(r.tracks[0]!.blockers.map((b) => b.text)).toContain('운영 설정이 아니라 개발 설정으로 돌고 있음');
    expect(r.tracks[1]!.metrics.find((m) => m.label === '판정 결과')!.value).toBeNull();
    expect(r.tracks[1]!.metrics.find((m) => m.label === '최근 1시간 체결')!.value).toBe('89,421');
    expect(urls.sort()).toEqual(['http://127.0.0.1:8002/health', 'http://127.0.0.1:8790/health']);
    expect(reads.some((f) => /config\.json|wallets|\.env|execution/.test(f))).toBe(false);
    const json = JSON.stringify(r);
    expect(json).not.toMatch(/0x[0-9a-f]{4}|deadbeef|feedface|secret description/);
    for (const line of visibleText(r)) {
      expect(line, line).not.toMatch(LEAK);
      expect(agentTokens(line), line).toEqual([]);
    }
  });
  it('nothing to read: still answers, with gaps as 미수집 and every source marked missing', async () => {
    for (const id of ['payback', 'stock'] as const) {
      const r = await createProductTabsService(fakeDeps({ files: {} })).get(id);
      expect(r.product).toBe(id);
      expect(r.sources.every((s) => s.state === 'missing')).toBe(true);
      expect(r.tracks.every((t) => t.jobs.every((j) => j.state === 'unknown'))).toBe(true);
    }
  });
  it('odd shapes do not crash: junk health, junk systemd JSON, a table with no rows', async () => {
    const deps = fakeDeps({ files: { ...FILES, '/h/feeback-runs/live-readiness/REPORT.md': '# x\n### 1.2 역량별 상태표\n| a |\n' }, exec: () => '{not json', health: { 'http://127.0.0.1:8002/health': 'nope', 'http://127.0.0.1:8790/health': { stream: 5, stale: 'x' } } });
    const p = await createProductTabsService(deps).get('payback');
    expect(p.tracks[0]!.capabilities).toEqual([]);
    expect(p.sources.find((s) => s.label === '라이브 준비도 감사 표')!.state).toBe('invalid');
    const s = await createProductTabsService(deps).get('stock');
    expect(s.tracks[1]!.metrics.find((m) => m.label === '실시간 기록')!.value).toBeNull();
  });
  it('reads again on every request (a changed file shows without a restart)', async () => {
    const files = { ...FILES };
    const svc = createProductTabsService(fakeDeps({ files, exec }));
    expect((await svc.get('payback')).headline).toBe('내부 검증 단계, 실거래는 꺼져 있습니다.');
    delete files['/h/feeback-runs/live-readiness/REPORT.md'];
    expect((await svc.get('payback')).headline).toBe('준비도 감사를 읽지 못했습니다.');
  });
});

describe('serveProductTab', () => {
  let server: http.Server | null = null;
  afterEach(() => { server?.close(); server = null; });
  const start = async () => {
    const svc = createProductTabsService(fakeDeps({ files: FILES, exec, health: HEALTH }));
    server = http.createServer((req, res) => { void serveProductTab(svc, new URL(req.url ?? '/', 'http://x'), req.method ?? 'GET', res); });
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
  };
  it('GET answers no-store JSON; other methods 405 with Allow: GET; unknown ids 404', async () => {
    const base = await start();
    const ok = await fetch(`${base}${STOCK_PREFIX}`);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('cache-control')).toBe('no-store');
    expect(((await ok.json()) as ProductResponse).product).toBe('stock');
    const post = await fetch(`${base}${PAYBACK_PREFIX}`, { method: 'POST' });
    expect(post.status).toBe(405);
    expect(post.headers.get('allow')).toBe('GET');
    expect((await fetch(`${base}/api/hub/wallets`)).status).toBe(404);
  });
});
