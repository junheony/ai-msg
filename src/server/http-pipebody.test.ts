// 2026-11-16 hotfix: a client that left while the file was being opened made pipeline() throw ERR_STREAM_UNABLE_TO_PIPE,
// answered 500 and dropped the read stream unclosed ("Closing file descriptor N on garbage collection").
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pipeBody } from './http';

describe('pipeBody', () => {
  it('closes the file stream instead of throwing when the response is already gone', async () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pipebody-')), 'a.txt');
    fs.writeFileSync(file, 'x'.repeat(1024));
    const fds = () => fs.readdirSync('/proc/self/fd').length;
    const before = fds();
    for (let i = 0; i < 50; i++) {
      const res = new http.ServerResponse(new http.IncomingMessage(null as never));
      res.destroy();
      const src = fs.createReadStream(file);
      const closed = new Promise<void>((r) => src.on('close', () => r()));
      expect(() => pipeBody(src, res, 'test')).not.toThrow();
      await closed;
    }
    expect(fds() - before).toBeLessThanOrEqual(2);
  });
});
