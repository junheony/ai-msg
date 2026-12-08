import { describe, expect, it } from 'vitest';
import { diskName, quantNames } from './quant-names';
import { quantText } from '../ui/hub/quantText';
import { devStringsIn } from './owner-screen-text';

describe('QUANT 화면 이름', () => {
  it('디스크 경로를 한국어 이름으로', () => {
    expect(diskName('/data')).toBe('수집 서버 데이터 디스크');
    expect(diskName('/mnt/data')).toBe('서버 데이터 디스크');
    expect(diskName('/mnt/data2')).toBe('데이터 디스크 2');
    expect(diskName('/mnt/t7')).toBe('T7 외장 디스크');
    for (const n of [1, 2, 3, 4, 5]) expect(diskName(`/mnt/qbk${n}`)).toBe(`보관 디스크 ${n}`);
    expect(diskName('/mnt/other')).toBe('디스크');
  });
  it('문장 속 경로와 내부 이름도 바꾼다 (하위 폴더는 뺀다)', () => {
    expect(quantNames('지금 /mnt/data=77% /mnt/data2=95%')).toBe('지금 서버 데이터 디스크 77% 데이터 디스크 2 95%');
    expect(quantNames('x → /mnt/qbk3/retry/a.db 로 옮김')).toBe('x → 보관 디스크 3 로 옮김');
    expect(quantNames('ioc → qbk2 로 옮기고')).toBe('ioc → 보관 디스크 2 로 옮기고');
    expect(quantNames('/data 38% · 남은 1.3TB')).toBe('수집 서버 데이터 디스크 38% · 남은 1.3TB');
    expect(quantNames('kr_trades 체결로 바꿨고')).toBe('한국 체결 기록 체결로 바꿨고');
    expect(quantNames('upbit_acct1 IOC')).toBe('업비트 계정 1 IOC');
    expect(quantNames('가설 (v4-xex), 시작')).toBe('가설 (거래소 간 신호 4안), 시작');
  });
  it('QUANT 문장은 개발자 글자 없이 나온다', () => {
    for (const s of ['/data 38% · 남은 1.3TB', '/mnt/qbk5', 'upbit_acct1 IOC: 미설명 59% 트리거 찾기', '옛 체결 DB가 지워져서 kr_trades 체결로 바꿨고', '다른 거래소 호가를 선행 신호로 쓰는 IOC 트리거 가설 (v4-xex)']) {
      expect(devStringsIn(quantText(s)), quantText(s)).toEqual([]);
    }
  });
});
