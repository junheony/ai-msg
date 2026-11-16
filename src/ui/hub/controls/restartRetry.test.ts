import { describe, expect, it } from 'vitest';
import { CtlError, onCtlRestarting, RESTARTING_TEXT, RESTART_RETRY_MS, withRestartRetry } from './api';

const noSleep = async () => {};

describe('approval press while the server restarts', () => {
  it('retries 502/503/dropped connection, then goes through once', async () => {
    const errs = [new CtlError(502, 'HTTP 502'), new CtlError(503, 'HTTP 503'), new TypeError('fetch failed')];
    let calls = 0;
    const seen: boolean[] = [];
    const off = onCtlRestarting((w) => seen.push(w));
    const r = await withRestartRetry(async () => { calls++; const e = errs.shift(); if (e) throw e; return 'ok'; }, 'done', noSleep);
    off();
    expect(r).toBe('ok');
    expect(calls).toBe(4);
    expect(seen.at(0)).toBe(true);
    expect(seen.at(-1)).toBe(false);
  });
  it('gives the plain restart text, not HTTP 502, when it never comes back', async () => {
    let calls = 0;
    const e = await withRestartRetry(async () => { calls++; throw new CtlError(502, 'HTTP 502'); }, 'done', noSleep).catch((x: unknown) => x);
    expect(calls).toBe(RESTART_RETRY_MS.length + 1);
    expect((e as Error).message).toBe(RESTARTING_TEXT);
  });
  it('409 after a retry = the first press went through (no second approval); 409 on the first try is an error', async () => {
    let n = 0;
    expect(await withRestartRetry(async () => { if (n++ === 0) throw new TypeError('fetch failed'); throw new CtlError(409, '이미 처리된 요청입니다'); }, 'done', noSleep)).toBe('done');
    await expect(withRestartRetry(async () => { throw new CtlError(409, '이미 처리된 요청입니다'); }, 'done', noSleep)).rejects.toThrow('이미 처리된');
  });
  it('the retries last longer than the measured 2m14s boot', () => {
    expect(RESTART_RETRY_MS.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(150_000);
  });
  it('other errors are not retried', async () => {
    let calls = 0;
    await expect(withRestartRetry(async () => { calls++; throw new CtlError(403, 'no'); }, 'done', noSleep)).rejects.toThrow('no');
    expect(calls).toBe(1);
  });
});
