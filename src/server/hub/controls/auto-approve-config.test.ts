import { describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { autoApproveFile, autoApproveOn, readAutoApprove } from './auto-approve-config';
import { autoBrief } from './autopilot';
import { forbiddenReason, hasSecret } from './guard';

describe('자동 승인 스위치', () => {
  it('no file is on (the default); on/off as JSON or a yaml line; anything else is off', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'aa-'));
    expect(await readAutoApprove(root)).toBe(true);
    await fs.writeFile(autoApproveFile(root), '{ "auto_approve": "off" }');
    expect(await readAutoApprove(root)).toBe(false);
    await fs.writeFile(autoApproveFile(root), '{ "auto_approve": "on" }');
    expect(await readAutoApprove(root)).toBe(true);
    expect(autoApproveOn('auto_approve: on')).toBe(true);
    expect(autoApproveOn('auto_approve: off')).toBe(false);
    expect(autoApproveOn('{"auto_approve": true}')).toBe(true);
    expect(autoApproveOn('{ broken')).toBe(false);
    expect(autoApproveOn('')).toBe(false);
  });

  it('the 자동 처리 brief passes the job guard (it names no protected unit, key or trading word)', () => {
    const b = autoBrief({ id: 'x1', title: 'Merge feat/x-tips-1115 (flags default 0)', detail: 'Branch feat/x-tips-1115 @7daecae; tests: 974 passed' }, '머지 (테스트·빌드 통과 후)');
    expect(forbiddenReason('자동 처리: Merge feat/x-tips-1115', b)).toBeNull();
    expect(hasSecret(b)).toBe(false);
    expect(b).toMatch(/x1/);
  });
});
