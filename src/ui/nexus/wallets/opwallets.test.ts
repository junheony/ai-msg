import { describe, expect, it } from 'vitest';
import { pct1, walletEvidence, walletName } from './opwallets';

const ROLE_KO = { operator_suspect: '운전 의심', treasury: '트레저리', loan: '미확인(라벨 위생 대상)', cohort: '코호트(BSC 고래매수)', kol: 'KOL' };

describe('opwallets 허브판 계산', () => {
  it('확신 칩은 줄마다 하나 — 위생 대상·옛 DWF 계열은 미확인, proven 만 확인', () => {
    expect(walletEvidence({ role: 'treasury', grade: 'proven' })).toBe('확인');
    expect(walletEvidence({ role: 'operator_suspect', grade: 'inferred' })).toBe('추정');
    expect(walletEvidence({ role: 'treasury', grade: 'observed' })).toBe('추정');
    expect(walletEvidence({ role: 'loan', grade: 'proven' })).toBe('미확인');
    expect(walletEvidence({ role: 'treasury', grade: 'proven', hygiene: '재검 — gate deposit' })).toBe('미확인');
    expect(walletEvidence({ role: 'book', grade: 'book' })).toBe('미확인');
  });
  it('긴 라벨은 짧은 이름 먼저, 옛 라벨·근거는 둘째 줄', () => {
    const un = walletName({ role: 'dwf_labs', grade: 'proven', label: 'DWF Labs · Loan', source: '운전주체' }, ROLE_KO);
    expect(un.name).toBe('미확인 지갑');
    expect(un.sub).toContain('옛 라벨 DWF Labs · Loan');
    expect(walletName({ role: 'treasury', grade: 'proven', label: 'YGG Treasury multisig', source: '운전주체', hygiene: '재검 — upbit deposit' }, ROLE_KO, { upbit: '업비트' }).sub).toContain('업비트');
    const op = walletName({ role: 'operator_suspect', grade: 'inferred', label: '', source: '운전주체' }, ROLE_KO);
    expect(op).toEqual({ name: '운전 의심', sub: '라벨 원문 없음', tone: 'down' });
    expect(walletName({ role: 'cohort', grade: 'inferred', label: '', source: '코호트' }, ROLE_KO)).toMatchObject({ name: '코호트', sub: 'BSC 고래매수' });
  });
  it('% 는 한 자리, 아주 작은 몫은 <0.1%', () => {
    expect(pct1(16.6667)).toBe('16.7%');
    expect(pct1(0)).toBe('0.0%');
    expect(pct1(0.01)).toBe('<0.1%');
    expect(pct1(-2)).toBe('0.0%');
  });
});
