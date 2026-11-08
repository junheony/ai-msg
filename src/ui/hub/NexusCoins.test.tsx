// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { NexusPanel } from '../../shared/hub-types';
import { KIND_QUALITY, mergeCoins } from './NexusCoins';

const BOARD = '2026-11-08T21:00:00.000Z'; // 06:00 KST 11-09
const BOOK = '2026-11-06T08:34:00.000Z';
function panel(over: Partial<NexusPanel> = {}): NexusPanel {
  return {
    engineMode: '모의 실행', engineNote: '', scanNote: '',
    crimeDriving: [{ sym: 'JCT', px: 0.0021, ret1h: 1.2, ret24h: 35, stage: '운전', target1: 0.0025, target2: 0.003, invalid: 0.0018, why: '하루 +35%', channelAt: '2026-11-08T20:10:00.000Z', channelUrl: 'https://t.me/chan/123', channelN: 2 }],
    crimeWaiting: [{ sym: 'MPLX', px: 1, ret1h: null, ret24h: 0.5, stage: '대기', target1: null, target2: null, invalid: null, why: '아직 안 움직임' }],
    signalFirst: [{ sym: 'MERL', label: '먼저 켜짐', ret1h: 0.1, ret24h: -3, why: '', firstOnAt: '2026-11-08T22:00:00.000Z', kinds: ['거래량', '미결제약정'] }],
    small: [{ sym: 'JCT', stage: '매매 금지', card: '급등 후 거래량 감소\n둘째 줄', ret1h: 1.3, ret24h: 36, px: 0.00211, score: 60, band: 'B', lastSignalAt: '2026-11-08T21:01:00.000Z' }],
    book: [{ sym: 'JCT', stage: '⑤조정', direction: '매수' }, { sym: 'LSK', stage: '⑤조정', direction: '' }],
    asof: { signalFirst: BOARD, board: BOARD, small: '2026-11-08T21:01:00.000Z', book: BOOK },
    opps: [], oppsAsof: '', lab: [], labN: 0, strategies: [],
    ...over,
  };
}

describe('mergeCoins', () => {
  it('folds every source onto one row per ticker, keeping each source as its own dated line', () => {
    const rows = mergeCoins(panel());
    expect(rows.map((r) => r.sym)).toEqual(['JCT', 'MERL', 'MPLX', 'LSK']); // drive, signal, wait, book-only
    const jct = rows[0]!;
    expect(jct.kinds).toEqual(['drive', 'small', 'book']);
    expect(jct.px).toBe(0.0021);
    expect(jct.pxFrom).toBe('신호판');          // first non-null source wins, named
    expect(jct.smallStage).toBe('매매 금지');
    expect(jct.bookStage).toBe('⑤조정');
    expect(jct.target1).toBe(0.0025);
    expect(jct.invalid).toBe(0.0018);
    // the book is stale by design: it never pushes 'latest' forward
    expect(jct.latestAt).toBe('2026-11-08T21:01:00.000Z');
    const kinds = jct.signals.map((s) => s.kind);
    expect(kinds).toEqual(['drive', 'drive', 'small', 'book']); // channel mention rides under the drive line
    expect(jct.signals.find((s) => s.label === '채널 언급')!.url).toBe('https://t.me/chan/123');
    expect(jct.signals[2]!.detail).toBe('점수 60 · 구간 B · 급등 후 거래량 감소');
    expect(jct.signals[3]!.at).toBe(BOOK);
    for (const q of Object.values(KIND_QUALITY)) expect(q).not.toMatch(/입증됨|확정|검증됨/);
  });
  it('treats an old-style ⑤조정 stage on a drive entry as the book phase, and sorts by source then |하루| then symbol', () => {
    const rows = mergeCoins(panel({
      crimeDriving: [
        { sym: 'BIRB', px: 0.11, ret1h: 0.8, ret24h: 28.7, stage: '⑤조정', target1: 0.12, target2: null, invalid: 0.06, why: 'x' },
        { sym: 'AAA', px: 1, ret1h: 0, ret24h: 2, stage: '', target1: null, target2: null, invalid: null, why: '' },
        { sym: 'ZZZ', px: 1, ret1h: 0, ret24h: -2, stage: '', target1: null, target2: null, invalid: null, why: '' },
      ],
      crimeWaiting: [], signalFirst: [], small: [], book: [],
    }));
    expect(rows.map((r) => r.sym)).toEqual(['BIRB', 'AAA', 'ZZZ']);
    expect(rows[0]!.bookStage).toBe('⑤조정');
    expect(rows[0]!.kinds).toEqual(['drive']);
    expect(rows[0]!.signals[0]!.at).toBe(BOARD);
  });
  it('survives a panel without asof / book (older server) and an empty panel', () => {
    const p = panel({ book: undefined, asof: undefined });
    const rows = mergeCoins(p);
    expect(rows.find((r) => r.sym === 'MPLX')!.signals[0]!.at).toBeNull();
    expect(mergeCoins(panel({ crimeDriving: [], crimeWaiting: [], signalFirst: [], small: [], book: [] }))).toEqual([]);
  });
});
