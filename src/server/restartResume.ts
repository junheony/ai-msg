import fs from 'node:fs';
import type { ServerMessage } from '../shared/protocol';
import { SHUTDOWN_ABORTED } from './turn/TurnRunner';

/** Sessions whose turn the server cut at a restart come back on their own; one older than this is left for the owner. */
export const RESUME_MAX_AGE_MS = 6 * 3600_000;
const MAX_ENTRIES = 20;

export const RESUME_TEXT = '서버 재시작으로 방금 하던 작업이 끊겼습니다. 끊긴 지점부터 이어서 진행하세요. 이미 끝난 단계는 반복하지 말고, 끝나면 평소처럼 보고하세요. (자동 재개 — 사람이 보낸 메시지가 아닙니다)';

export type ResumeEntry = { sessionId: string; cwd: string; at: number };

/**
 * A turn that ends with SHUTDOWN_ABORTED (the drain deadline or a forced restart cut it) is written to `file`
 * synchronously (the process is about to exit); the next server start sends each such session one "이어서 진행" turn.
 * The file is removed as it is read, so a session is resumed at most once per cut.
 */
export class RestartResume {
  constructor(private readonly file: string, private readonly now: () => number = () => Date.now()) {}

  observe(m: ServerMessage): void {
    if (m.type !== 'turn_result' || m.ok || m.errorText !== SHUTDOWN_ABORTED || !m.sessionId || !m.cwd) return;
    const list = this.read().filter((e) => e.sessionId !== m.sessionId);
    list.push({ sessionId: m.sessionId, cwd: m.cwd, at: this.now() });
    try { fs.writeFileSync(this.file, JSON.stringify(list.slice(-MAX_ENTRIES)), { mode: 0o600 }); } catch (err) { console.error('deck: 재개 목록 쓰기 실패', err instanceof Error ? err.message : err); }
  }

  /** The sessions to resume (fresh ones only); the file is gone afterwards. */
  take(): ResumeEntry[] {
    const list = this.read();
    try { fs.rmSync(this.file, { force: true }); } catch { /* nothing to remove */ }
    return list.filter((e) => this.now() - e.at <= RESUME_MAX_AGE_MS);
  }

  private read(): ResumeEntry[] {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8')) as unknown;
      if (!Array.isArray(raw)) return [];
      return raw.filter((e): e is ResumeEntry => !!e && typeof e.sessionId === 'string' && typeof e.cwd === 'string' && typeof e.at === 'number');
    } catch { return []; }
  }
}
