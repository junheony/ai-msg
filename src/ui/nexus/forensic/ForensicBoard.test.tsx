// @vitest-environment jsdom
/** 포렌식·대량이동 — 헤드라인 숫자 = 표 행 수(같은 배열), 정하실 일은 제목 바로 아래, 한 항목은 한 곳에만, 거르기. */
import { existsSync, readFileSync } from 'node:fs';
import { findDevText } from '../../../shared/devtext';
import { homedir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ForensicView, meaningful, touchesUnlabeled, updatedAt, windowDays, type ForensicData, type Move, type MoveType } from './ForensicBoard';
import { matchRoute } from '../routes';
import { HUB_SUBS, locateWithHint } from '../NexusNav';

afterEach(cleanup);

let seq = 0;
const mv = (coin: string, type: MoveType, usd: number, o: Partial<Move> = {}): Move => ({
  id: `r${seq++}`, coin, kst: `2026-11-1${seq % 7} 0${seq % 10}:00`, chain: 'ethereum', type,
  from: '0xaaaa000000000000000000000000000000000001', from_label: 'Bybit 5', from_unl: false,
  to: '0xbbbb000000000000000000000000000000000002', to_label: 'unlabeled', to_unl: true,
  amount: usd * 10, usd, pct_supply: null, link: `https://etherscan.io/tx/0x${seq}`, link_kind: 'tx', note: '', src: 't', ...o,
});

const SELLER = '0xf975e7e240c59146e67971e2aa5497f0f22441ff';
function fixture(): ForensicData {
  seq = 0;
  const tl: Move[] = [
    mv('ELSA', 'cex_out', 3_639_350),
    mv('XAN', 'cex_in', 148_776),
    mv('XAN', 'cex_in', 72_424),
    mv('SPACE', 'bridge', 10_480, { to_unl: false, to_label: 'Wormhole NTT (ETH → BSC)' }),
    mv('SPACE', 'dex_sell', 6_170, { link_kind: 'tx', to: '', to_label: 'DEX 풀', to_unl: false, from_unl: true, from_label: 'unlabeled' }),
    mv('YGG', 'transfer', 46_045, { to_unl: false, to_label: '실탄창고 5281' }),
    ...Array.from({ length: 50 }, () => mv('YGG', 'internal', 30_000, { to_unl: false, to_label: 'Upbit' })),
    ...Array.from({ length: 45 }, () => mv('SPACE', 'cex_out', 20_000)),
  ];
  return {
    ver: 'forensic-board-1', generated_kst: '2026-11-17 21:30', window: ['2026-11-10 21:00', '2026-11-17 20:53'], audit_kst: '2026-11-17 21:06',
    sources: ['forensic-audit-elsa-ygg-xan-20261117'],
    headline: '진짜 놓친 건 무라벨 0x4e19',
    decisions: [{ text: '0x4e19 를 감시 대상에 넣을지', src: 'a', approval: 'APPROVAL-1' }],
    coins: [
      { sym: 'ELSA', chain: 'Base', grade: 'D', grade_why: 'w', verdict: 'ELSA 판정 문장', watch: 'w', gaps: ['Base 감시 없음'], flow: { title: 't', bars: [{ label: '0x4e19', pct: 5.5 }], facts: ['f1'], unknown: '홀더 분포' } },
      { sym: 'XAN', chain: 'ETH', grade: 'F', grade_why: 'w', verdict: 'XAN 판정 문장', watch: 'w', gaps: [], flow: { title: 't', bars: [], facts: ['f2'], unknown: '' } },
      { sym: 'YGG', chain: 'ETH', grade: 'B', grade_why: 'w', verdict: 'YGG 판정 문장', watch: 'w', gaps: [], flow: { title: 't', bars: [], facts: ['f3'], unknown: '' } },
      {
        sym: 'SPACE', chain: 'ETH · BSC', grade: null, grade_why: 'w', verdict: 'SPACE 판정 문장', watch: 'w', gaps: [],
        confirmed: [{ claim: 'c1', src: 's' }], contradicted: [{ claim: 'x1', src: 's' }], unverified: [{ claim: 'u1', src: 's' }],
        dwf: { wallets: [{ n: 1, addr: '0x554e…5e8a', bal: 217.8 }, { n: 2, addr: '0xb517…b34e', bal: 478.8 }], total: 1713.0, pct_supply: 8.16, still_since: '07-08',
          waterfall: [{ label: '팀 직송 4회', v: 1874 }, { label: 'OKX 181', v: 100 }, { label: '6월 BSC 매도', v: -200 }, { label: 'Bitget 입금', v: -61 }], june_relays: [{ addr: '0x5234', usd: 614000 }], src: 's' },
        concentration: { base: '온체인', parts: [{ label: 'MM', pct: 36 }, { label: '거래소', pct: 35.5 }, { label: '팀', pct: 20.7, was: 53.7 }], top10: 76.2, src: 's' },
        bithumb: { confirmed: '78.85M', collector: '0xcdf2', unverified: '129.9M 스윕 — 근거 없음', src: 's' },
        crash: { kst: '11-17 08:00', drop_pct: -19.2, px_from: 0.00443, px_to: 0.003579, fut_usd: 8_070_000, oi_from: 4_180_000, oi_to: 3_220_000, taker: 0.46, dex_net_sell: 16_400_000, dex_usd: 62_000, src: 's',
          sellers: [{ addr: SELLER, label: 'unlabeled', amount: 3_470_207, usd: 13_128, note: '그 시간 DEX 순매도의 21%', link: 'https://bscscan.com/address/' + SELLER }] },
      },
    ],
    verify: {
      YGG: { confirmed: [{ claim: 'y1', src: 's' }, { claim: 'y2', src: 's' }], contradicted: [], unverified: [{ claim: 'y3', src: 's' }] },
      ELSA: { confirmed: [{ claim: 'e1', src: 's' }], contradicted: [{ claim: 'e2', src: 's' }], unverified: [] },
    },
    spark: { ELSA: { t0: 0, step: 3600, close: [1, 2, 1.5], chg: 50 } },
    misses: { detectors: [{ name: 'bsc_whale_buy', why: 'USD1 없음' }], leads: [{ who: 'a', h: 14 }, { who: 'b', h: 0 }], similar: ['s'], proposals: [{ n: 1, title: 'p', rule: 'r', fp: '0.14/일' }], ops: ['o'] },
    common_gaps: ['거래소 내부 체결'],
    timeline: tl,
  };
}

const num = (el: HTMLElement) => Number(el.querySelector('b')!.textContent);
const showAll = () => { for (let b = screen.queryByText(/건 더 보기/); b; b = screen.queryByText(/건 더 보기/)) fireEvent.click(b); };

describe('ForensicView', () => {
  it('헤드라인 대형 이동 수 = 타임라인 기본 행 수 (거래소 내부 제외, 같은 배열)', () => {
    const b = fixture();
    render(<ForensicView b={b} />);
    const stats = screen.getByTestId('fx-stats');
    const big = meaningful(b.timeline).length;
    expect(Number(stats.querySelector('li b')!.textContent)).toBe(big);
    expect(num(screen.getByTestId('fx-tl-count'))).toBe(big);
    expect(screen.getAllByTestId('fx-row').length).toBe(40); // 한 번에 40
    showAll();
    expect(screen.getAllByTestId('fx-row').length).toBe(big);
    expect(stats.querySelectorAll('li b')[1]!.textContent).toBe(String(meaningful(b.timeline).filter(touchesUnlabeled).length));
  });

  it('재검증 숫자 = 카드 안 재검증 줄 수 (확인·반박·미확인 각각)', () => {
    render(<ForensicView b={fixture()} />);
    const t = screen.getByTestId('fx-stats').textContent!;
    expect(t).toContain('5 재검증');
    expect(t).toContain('확인 3 · 반박 1 · 미확인 1');
    const board = screen.getByTestId('fx-board');
    expect(board.querySelectorAll('li[data-v="ok"]').length).toBe(3);
    expect(board.querySelectorAll('li[data-v="no"]').length).toBe(1);
    expect(board.querySelectorAll('li[data-v="q"]').length).toBe(1);
  });

  it('정하실 일은 제목 바로 아래', () => {
    render(<ForensicView b={fixture()} />);
    const head = screen.getByTestId('fx-board').querySelector('.fx-head')!;
    expect(head.nextElementSibling).toBe(screen.getByTestId('fx-decide'));
    expect(screen.getByTestId('fx-decide').textContent).toContain('APPROVAL-1');
  });

  it('판정 문장·SPACE 급락 매도자·빗썸 129.9M 은 화면에 한 번씩', () => {
    render(<ForensicView b={fixture()} />);
    const all = screen.getByTestId('fx-board').textContent!;
    for (const s of ['SPACE 판정 문장', 'ELSA 판정 문장', '129.9M']) expect(all.split(s).length - 1).toBe(1);
    expect(within(screen.getByTestId('fx-crash')).getByText('0xf975…41ff')).toBeTruthy();
    expect(screen.getByTestId('fx-board').querySelectorAll(`a[href$="${SELLER}"]`).length).toBe(1);
  });

  it('코인·유형·최소 $ 로 거르고, 건수는 거른 행과 같다', () => {
    render(<ForensicView b={fixture()} />);
    fireEvent.click(screen.getByRole('radio', { name: 'XAN' }));
    expect(num(screen.getByTestId('fx-tl-count'))).toBe(2);
    expect(screen.getAllByTestId('fx-row').every((r) => r.textContent!.includes('XAN'))).toBe(true);
    fireEvent.change(screen.getByLabelText('최소 금액'), { target: { value: '100000' } });
    expect(screen.getAllByTestId('fx-row').length).toBe(1);
    fireEvent.click(screen.getByRole('radio', { name: '전체' }));
    fireEvent.change(screen.getByLabelText('최소 금액'), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: /^브리지/ }));
    expect(num(screen.getByTestId('fx-tl-count'))).toBe(1);
    expect(screen.getAllByTestId('fx-row').length).toBe(1);
  });

  it('거래소 내부 이동은 기본 숨김, 켜면 전부', () => {
    const b = fixture();
    render(<ForensicView b={b} />);
    expect(screen.getByTestId('fx-tl-count').textContent).toContain('거래소 내부 50건 숨김');
    fireEvent.click(screen.getByLabelText(/거래소 내부 이동도/));
    expect(num(screen.getByTestId('fx-tl-count'))).toBe(b.timeline.length);
  });

  it('무라벨 지갑이 낀 행은 강조, 무라벨 주소는 짧게', () => {
    render(<ForensicView b={fixture()} />);
    const rows = screen.getAllByTestId('fx-row');
    const elsa = rows.find((r) => r.textContent!.includes('ELSA'))!;
    expect(elsa.className).toContain('unl');
    expect(elsa.textContent).toContain('무라벨 0xbbbb…0002');
    expect(elsa.querySelector('a')!.getAttribute('href')).toMatch(/^https:\/\/etherscan\.io\/tx\//);
  });

  it('업데이트 시각은 generated_at(KST) 에서 맨 위 줄에 한 번, 바닥에는 다시 안 적음', () => {
    const b = { ...fixture(), generated_at: '2026-11-18T10:00:05+09:00' };
    render(<ForensicView b={b} />);
    const up = screen.getByTestId('fx-updated');
    expect(up.textContent).toMatch(/^업데이트 시각 11-18 10:00 KST/);
    expect(up.closest('.fx-head')).toBeTruthy();
    expect(screen.getByTestId('fx-board').textContent!.split('11-18 10:00').length - 1).toBe(1);
  });

  it('업데이트 시각: 옛 파일은 generated_kst, 2시간 넘게 안 바뀌면 표시', () => {
    const now = Date.parse('2026-11-18T13:30:00+09:00');
    expect(updatedAt({ generated_at: '2026-11-18T13:00:00+09:00', generated_kst: 'x' }, now)).toEqual({ text: '11-18 13:00', staleH: 0 });
    expect(updatedAt({ generated_at: '2026-11-18T10:00:00+09:00', generated_kst: 'x' }, now)).toEqual({ text: '11-18 10:00', staleH: 3 });
    expect(updatedAt({ generated_kst: '2026-11-17 21:56' }, Date.parse('2026-11-17T22:00:00+09:00'))).toEqual({ text: '11-17 21:56', staleH: 0 });
  });

  it('창 길이(일)는 window 에서 — 헤드라인과 표 제목이 같은 수', () => {
    expect(windowDays(['2026-11-10 21:00', '2026-11-17 20:53'])).toBe(7);
    expect(windowDays(['2026-11-10 21:00', '2026-11-18 23:10'])).toBe(8);
    render(<ForensicView b={{ ...fixture(), window: ['2026-11-10 21:00', '2026-11-18 23:10'] }} />);
    expect(screen.getByTestId('fx-stats').textContent).toContain('8일 대형 이동');
    expect(screen.getByRole('heading', { name: '8일 대형 이동' })).toBeTruthy();
  });

  it('등급 없는 코인은 — 와 참고 표시(지어내지 않음)', () => {
    render(<ForensicView b={fixture()} />);
    const sp = screen.getByTestId('fx-card-SPACE');
    expect(sp.querySelector('.fx-grade')!.textContent).toBe('—');
    expect(sp.textContent).toContain('등급 없음(참고)');
  });
});

describe('주소·메뉴', () => {
  it('/forensic 은 허브 화면, 지갑·온체인 줄 맨 앞 알약', () => {
    expect(matchRoute('/forensic')!.route.file).toBe('hub:nexus/forensic/ForensicBoard.tsx');
    const at = locateWithHint('/forensic', null, undefined);
    expect(at.sec.key).toBe('coins');
    expect(at.sub!.label).toBe('포렌식·대량이동');
    expect(HUB_SUBS.coins![0]!.href).toBe('/forensic');
  });
});

// 실제 생성 파일(잡 폴더)이 있으면 같은 규칙으로 한 번 더 — 헤드라인과 표가 같은 집합인지
const REAL = `${homedir()}/jobs/msg-forensic-board-20261117/forensic-board.json`;
describe.skipIf(!existsSync(REAL))('실데이터 forensic-board.json', () => {
  it('헤드라인 = 표, 재검증 21건, SPACE 08시 매도자는 타임라인에 없음', () => {
    const b = JSON.parse(readFileSync(REAL, 'utf8')) as ForensicData;
    render(<ForensicView b={b} />);
    const big = meaningful(b.timeline).length;
    expect(num(screen.getByTestId('fx-tl-count'))).toBe(big);
    showAll();
    expect(screen.getAllByTestId('fx-row').length).toBe(big);
    expect(screen.getByTestId('fx-stats').textContent).toContain('21 재검증');
    expect(screen.getByTestId('fx-board').querySelectorAll('li[data-v]').length).toBe(21);
    expect(b.timeline.some((r) => r.coin === 'SPACE' && r.kst === '2026-11-17 08:00')).toBe(false);
    const tx = b.timeline.filter((r) => r.link_kind === 'tx').map((r) => r.link);
    expect(new Set(tx).size).toBe(tx.length); // 같은 tx 두 번 없음
    expect(screen.getByTestId('fx-board').textContent!.split('129.9M').length - 1).toBe(1);
  });

  it('잡 이름·감지기 이름 같은 개발자 글자는 접힌 칸 밖에 없다 (screen-verify 와 같은 규칙)', () => {
    const b = JSON.parse(readFileSync(REAL, 'utf8')) as ForensicData;
    render(<ForensicView b={b} />);
    showAll();
    const hits: string[] = [];
    for (const el of screen.getByTestId('fx-board').querySelectorAll<HTMLElement>('*')) {
      const d = el.closest('details');
      if (d && !d.open && !el.closest('summary')) continue;
      const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' ');
      for (const t of [own, el.getAttribute('title') ?? '']) for (const h of findDevText(t)) hits.push(`${h.text} ← ${t.slice(0, 60)}`);
    }
    expect(hits).toEqual([]);
  });
});
