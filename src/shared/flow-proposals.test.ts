import { describe, expect, it } from 'vitest';
import { activeProposals, parseProposals, parseProposalTime } from './flow-proposals';

const P2 = '{"id":"P2","symbol":"ARIAUSDT","side":"short","type":"reject","entry":0.28,"stop":0.2885,"t1":0.27,"t2":0.255,"valid_until":"2026-11-12 02:40 KST","status":"대기","created":"2026-11-12 00:05 KST"}';
const P1 = '{"id":"P1","symbol":"ARIAUSDT","side":"range","type":"range","box_lo":0.255,"box_hi":0.28,"pivot":0.27,"status":"대기"}';
const KST = (s: string) => Date.parse(`${s}+09:00`);

describe('parseProposalTime', () => {
  it('reads KST / offset / Z, and takes a zone-less time as KST', () => {
    const t = KST('2026-11-12T02:40:00');
    expect(parseProposalTime('2026-11-12 02:40 KST')).toBe(t);
    expect(parseProposalTime('2026-11-12T02:40:00+09:00')).toBe(t);
    expect(parseProposalTime('2026-11-11T17:40:00Z')).toBe(t);
    expect(parseProposalTime('2026-11-12 02:40')).toBe(t);
    expect(parseProposalTime('tomorrow')).toBeNull(); expect(parseProposalTime(undefined)).toBeNull();
  });
});

describe('parseProposals', () => {
  it('reads the owner fields, the range box, and skips broken lines', () => {
    const list = parseProposals(`${P2}\nnot json\n\n{"id":"X"}\n{"id":"Y","side":"flat"}\n${P1}\n`);
    expect(list.map((p) => p.id)).toEqual(['P2', 'P1']);
    expect(list[0]).toMatchObject({ side: 'short', type: 'reject', entry: 0.28, stop: 0.2885, t1: 0.27, t2: 0.255, status: '대기', symbol: 'ARIAUSDT', validUntil: KST('2026-11-12T02:40:00'), box: null });
    expect(list[1]).toMatchObject({ side: 'range', entry: null, box: { lo: 0.255, hi: 0.28, pivot: 0.27 }, validUntil: null });
  });
  it('a repeated id: the later (append-only) line wins', () => {
    const list = parseProposals(`${P2}\n${P2.replace('"대기"', '"발동"')}\n`);
    expect(list).toHaveLength(1); expect(list[0]!.status).toBe('발동');
  });
});

describe('activeProposals', () => {
  const list = parseProposals(`${P2}\n${P1}\n{"id":"P3","symbol":"BTCUSDT","side":"long","status":"대기"}\n{"id":"P4","symbol":"ARIAUSDT","side":"long","status":"손절"}\n`);
  it('hides expired, closed and other-symbol ones', () => {
    const at = (s: string) => activeProposals(list, 'ARIAUSDT', KST(s)).map((p) => p.id);
    expect(at('2026-11-12T00:10:00')).toEqual(['P2', 'P1']);
    expect(at('2026-11-12T02:39:59')).toEqual(['P2', 'P1']);
    expect(at('2026-11-12T02:40:00')).toEqual(['P1']); // valid_until passed → P2 hidden, the no-expiry range call stays
  });
});
