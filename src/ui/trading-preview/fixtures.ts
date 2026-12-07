/**
 * 타점 개편 미리보기용 예시 자료 (synthetic). 값은 오너 스크린샷(2026-12-04 21:11)의 모양을 따라 만든 것이고
 * 실제 서버·거래소·원장을 읽지 않는다. 라이브 서버가 없는 미리보기 전용.
 */
import type { NexusPanel } from '../../shared/hub-types';
import type { FrozenMeta } from '../../shared/entry-plan';
import { netR } from '../../shared/entry-plan';
import type { EntriesResponse, EntryCoin, EntryRow, EntryScenario } from '../hub/entry/entryModel';
import { ENTRY_CFG, fcvFixture, wvpFixture } from '../../test/entryFixture';

export const PREVIEW_NOW = Date.parse('2026-12-04T21:11:00+09:00');
const H = 3_600_000;

const scen = (dir: 'LONG' | 'SHORT', entry: number, sl: number, t1: number, t2: number | null, warn: string[] = [], frozen?: FrozenMeta): EntryScenario => {
  const n1 = netR(dir, entry, sl, t1) ?? 0, n2 = t2 === null ? null : netR(dir, entry, sl, t2);
  return { dir, entry, sl, t1, t2, R1: n1, R2: n2, warn, Rbest: n2 ?? n1, ok: n1 >= 2, frozen };
};
const frozen = (status: FrozenMeta['status'], entry: number, sl: number, dir: 'LONG' | 'SHORT', ageH: number, type: FrozenMeta['triggerType'] = 'zone_touch'): FrozenMeta => ({
  key: `${entry}:${dir}`, zoneId: `Z${entry}`, tf: '4h', createdAt: PREVIEW_NOW - ageH * H, signalBarClose: PREVIEW_NOW - (ageH + 2.7) * H, triggerType: type, triggerPrice: entry, expiryBars: 6,
  expiresAt: PREVIEW_NOW - ageH * H + 24 * H - 0.4 * H, invalidation: { side: dir === 'LONG' ? 'close_below' : 'close_above', level: sl }, status, statusAt: PREVIEW_NOW - (ageH - 1) * H, t1Hit: false,
});
const coin = (c: Partial<EntryCoin> & Pick<EntryCoin, 'sym' | 'price' | 'scenarios'>): EntryCoin => ({
  ch24: 0, atr: c.price * 0.04, atr_pct: 4, rsi4h: 50, rsi1h: 50, trend: 'flat', poc: null, val: null, vah: null, sup: [], res: [], funding: 0.01, oi_chg_24h: 0, best: c.scenarios[0] ?? null, no_setup: !c.scenarios.length, hot: false, scannedAt: PREVIEW_NOW - 40_000, ...c,
});

export const SELECTED = 'SKYAIUSDT';
const rows: EntryRow[] = [
  coin({ sym: SELECTED, price: 0.0731, ch24: -1.4, atr_pct: 3.7, rsi4h: 42, rsi1h: 39, trend: 'down', poc: 0.08167, val: 0.07242, vah: 0.09774, sup: [0.07242, 0.0689], res: [0.07681, 0.08167], funding: 0.005, oi_chg_24h: -4.9,
    scenarios: [scen('LONG', 0.07242, 0.07034, 0.07681, 0.08167, ['추세 역행'], frozen('triggered', 0.07242, 0.07034, 'LONG', 17.5))] }),
  coin({ sym: 'BROCCOLIF3BUSDT', price: 0.003921, ch24: 4.4, atr_pct: 3.7, rsi4h: 42, trend: 'up', poc: 0.0036, val: 0.0034, vah: 0.0042, sup: [0.003686, 0.0034], res: [0.004045, 0.0044], funding: -0.012, oi_chg_24h: 8.1,
    scenarios: [scen('SHORT', 0.004045, 0.004151, 0.003686, 0.003420, [], frozen('pending', 0.004045, 0.004151, 'SHORT', 3.2))] }),
  coin({ sym: 'GRASSUSDT', price: 1.842, ch24: -3.1, atr_pct: 5.2, rsi4h: 36, trend: 'down', poc: 1.9, val: 1.78, vah: 2.1, sup: [1.78, 1.62], res: [2.04, 2.31], funding: 0.0100, oi_chg_24h: -2.2,
    scenarios: [scen('SHORT', 1.9, 1.99, 1.78, 1.62, [], frozen('triggered', 1.9, 1.99, 'SHORT', 9.1, 'close_rejection'))] }),
  coin({ sym: 'ZROUSDT', price: 2.915, ch24: 2.2, atr_pct: 4.4, rsi4h: 61, trend: 'up', poc: 2.8, val: 2.6, vah: 3.2, sup: [2.84, 2.6], res: [3.18, 3.4], funding: 0.0150, oi_chg_24h: 5.4,
    scenarios: [scen('LONG', 2.84, 2.71, 3.18, 3.4, [], frozen('pending', 2.84, 2.71, 'LONG', 6.4))] }),
  coin({ sym: 'AIXBTUSDT', price: 0.0884, ch24: 6.8, atr_pct: 6.1, rsi4h: 73, trend: 'up', poc: 0.081, val: 0.072, vah: 0.095, sup: [0.0821], res: [0.0965, 0.104], funding: 0.0300, oi_chg_24h: 14.2, hot: true,
    scenarios: [scen('LONG', 0.0821, 0.0762, 0.0965, 0.104, ['RSI 70+'], frozen('pending', 0.0821, 0.0762, 'LONG', 1.9))] }),
  coin({ sym: 'LDOUSDT', price: 0.842, ch24: -7.9, atr_pct: 5.8, rsi4h: 29, rsi1h: 24, trend: 'down', poc: 0.93, val: 0.8, vah: 1.02, sup: [0.82, 0.74], res: [0.93, 1.02], funding: -0.0210, oi_chg_24h: -11.3,
    scenarios: [Object.assign(scen('LONG', 0.82, 0.756, 0.93, 1.02, ['추세 역행'], frozen('pending', 0.82, 0.756, 'LONG', 2.1)), {
      // 예약 슬롯 시연: 새 생성기(초안)의 추가 필드. 라이브에는 아직 없다.
      family: 'liq_flush', verify: 'shadow', holdH: 72,
      score: { expNetPct: 3.6, lo95Pct: 1.2, maePctP80: 4.1, rr: 1.9, nHist: 1722 },
      reasons: ['1h −4.2 ATR 급락 + OI −3.1% → 강제 청산성', 'BTC 하락장 버킷 과거 +3.6%/건 (1,722건)', '펀딩 z −1.2 (숏 쏠림 아님)'],
    })] }),
  coin({ sym: 'NEARUSDT', price: 2.312, ch24: -0.6, atr_pct: 3.1, rsi4h: 47, trend: 'flat', poc: 2.3, val: 2.2, vah: 2.5, sup: [2.25, 2.1], res: [2.46, 2.61], funding: 0.0090, oi_chg_24h: 0.4,
    scenarios: [scen('LONG', 2.25, 2.16, 2.46, 2.61, [], frozen('pending', 2.25, 2.16, 'LONG', 12.2))] }),
  coin({ sym: 'PENGUUSDT', price: 0.0212, ch24: 1.1, atr_pct: 4.9, rsi4h: 52, trend: 'down', poc: 0.02, val: 0.0185, vah: 0.0241, sup: [0.0203, 0.0186], res: [0.0224, 0.0241], funding: 0.0100, oi_chg_24h: -1.2,
    scenarios: [scen('LONG', 0.0203, 0.0189, 0.0224, 0.0241, ['추세 역행'])] }),
  coin({ sym: 'TIAUSDT', price: 3.12, ch24: -2.2, atr_pct: 4.0, rsi4h: 44, trend: 'down', poc: 3.0, val: 2.9, vah: 3.4, sup: [3.0], res: [3.31, 3.5],
    scenarios: [scen('LONG', 3.0, 2.87, 3.31, 3.5, [], frozen('invalidated', 3.0, 2.87, 'LONG', 30))] }),
  coin({ sym: 'WIFUSDT', price: 0.812, ch24: 0.2, atr_pct: 5.5, scenarios: [], sup: [0.7], res: [] }),
  { sym: 'MEMEUSDT', error: 'klines 4h: HTTP 400' },
];
export const previewEntries = (): EntriesResponse => ({
  ts_kst: '2026-12-04 21:10:42 KST', paper_only: true, note: '제안일 뿐 주문 기능 없음', cfg: ENTRY_CFG, data: rows,
  universe: { total: 214, crime: 38, crimeEligible: 22, base: 176, scanned: 214 }, scanned: 214,
});
export { fcvFixture, wvpFixture };

/** NEXUS 첫 화면 패널: 두 번째 코인(BROCCOLIF3B)에만 관측이 있다 — 선택 코인은 「관측 없음」 상태를 보여 준다. */
export const previewNexus = (): NexusPanel => ({
  engineMode: 'paper', engineNote: '', scanNote: '', opps: [], oppsAsof: null, lab: [], labN: 0, strategies: [],
  crimeDriving: [{ sym: 'BROCCOLIF3B', px: 0.003921, ret1h: 2.1, ret24h: 4.4, stage: '③', target1: 0.00405, target2: 0.0044, invalid: 0.0035, why: '거래량이 평소의 4배로 늘고 호가가 얇아짐' }], crimeWaiting: [],
  signalFirst: [{ sym: 'BROCCOLIF3B', label: '우리 신호 먼저', ret1h: 2.1, ret24h: 4.4, why: '미결제약정이 1시간 사이 급증', firstOnAt: new Date(PREVIEW_NOW - 3 * H).toISOString(), kinds: ['미결제약정 급증'] }],
  small: [{ sym: 'BROCCOLIF3B', stage: '매매 금지', card: '소형주 점수 71', ret1h: 2.1, ret24h: 4.4, score: 71, band: 'B' }],
  asof: { signalFirst: new Date(PREVIEW_NOW - 60_000).toISOString(), board: new Date(PREVIEW_NOW - 60_000).toISOString(), small: new Date(PREVIEW_NOW - 120_000).toISOString(), book: null },
});
