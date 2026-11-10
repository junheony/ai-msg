import { describe, expect, it } from 'vitest';
import type { HubMode, HubStatus } from '../../shared/hub-types';
import { applyHold, openWaits, parseHold } from './hold';

const mode = (o: Partial<HubMode>): HubMode => ({ id: 'updown', name: 'UPDOWN', state: 'warn', lastActivity: null, metrics: {}, alerts: [], links: [], sources: [], ...o });
const status = (modes: HubMode[]): HubStatus => ({ modes } as unknown as HubStatus);

describe('hub-hold.json (owner, 2026-11-11)', () => {
  it('parses modes and waits; a wait with neither approval nor until, or a broken file, is nothing', () => {
    expect(parseHold(null)).toEqual({ modes: {}, waits: [] });
    expect(parseHold('x')).toEqual({ modes: {}, waits: [] });
    const h = parseHold({ modes: { updown: { since: '2026-11-10T00:00:00Z', why: '오너 보류' }, x: 1 }, waits: [{ key: 'alert:video', why: 'w', approval: 'a1' }, { key: 'k', why: 'no target' }, { key: 'alert:nexus', why: 'w', until: '2026-11-11T05:40:00+09:00' }, 3] });
    expect(h.modes).toEqual({ updown: { since: '2026-11-10T00:00:00Z', why: '오너 보류' }, x: { since: null } });
    expect(h.waits.map((w) => w.key)).toEqual(['alert:video', 'alert:nexus']);
  });

  it('a held mode reads 보류: idle, paused, its bad and warn alerts kept as info; a mode already paused keeps its own reading', () => {
    const own = { since: '2026-11-01T00:00:00Z', signal: '스스로 멈춤' };
    const out = applyHold(status([mode({ alerts: [{ level: 'bad', text: '앱 연결 끊김' }] }), mode({ id: 'quant', paused: own }), mode({ id: 'nexus' })]), parseHold({ modes: { updown: {}, quant: {} } }));
    expect(out.modes[0]).toMatchObject({ state: 'idle', stateLabel: '보류', paused: { since: null, signal: '오너 보류' }, alerts: [{ level: 'info', text: '앱 연결 끊김' }] });
    expect(out.modes[1]!.paused).toBe(own);
    expect(out.modes[2]!.state).toBe('warn');
  });

  it('a wait is open only while its approval is pending or before its until — then the row comes back by itself', () => {
    const h = parseHold({ waits: [{ key: 'a', why: 'w', approval: 'p1' }, { key: 'b', why: 'w', until: '2026-11-11T05:40:00+09:00' }] });
    const before = Date.parse('2026-11-11T05:00:00+09:00');
    expect(openWaits(h, new Set(['p1']), before).map((w) => w.key)).toEqual(['a', 'b']);
    expect(openWaits(h, new Set(), Date.parse('2026-11-11T06:00:00+09:00'))).toEqual([]);
  });
});
