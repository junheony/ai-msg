import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ServerMessage } from '../shared/protocol';
import { RESUME_MAX_AGE_MS, RestartResume } from './restartResume';
import { SHUTDOWN_ABORTED } from './turn/TurnRunner';

const result = (over: Record<string, unknown>) => ({ type: 'turn_result', turnId: 't', sessionId: 's1', cwd: '/w/p', ok: false, text: '', badge: null, errorText: SHUTDOWN_ABORTED, ...over }) as unknown as ServerMessage;
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'deck-resume-')), 'resume.json');

describe('RestartResume', () => {
  it('records only turns the shutdown cut, and hands them back once', () => {
    const file = tmp();
    const r = new RestartResume(file);
    r.observe(result({ ok: true, errorText: null }));
    r.observe(result({ errorText: '중지됨' }));
    r.observe(result({ sessionId: null }));
    expect(fs.existsSync(file)).toBe(false);
    r.observe(result({}));
    r.observe(result({}));
    expect(r.take()).toEqual([expect.objectContaining({ sessionId: 's1', cwd: '/w/p' })]);
    expect(r.take()).toEqual([]);
    expect(fs.existsSync(file)).toBe(false);
  });
  it('leaves a cut older than six hours to the owner', () => {
    const file = tmp();
    let now = 1_000_000;
    const r = new RestartResume(file, () => now);
    r.observe(result({}));
    now += RESUME_MAX_AGE_MS + 1;
    expect(r.take()).toEqual([]);
  });
});
