/** The hub's read of the 헬스 워치 file for ctl/state glance.health (shared/health-view.ts). Missing/unreadable → null. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { healthViewOf, type HealthView } from '../../shared/health-view';

export const healthDir = (home: string) => process.env.MSG_HEALTH_DIR || path.join(home, '.local', 'state', 'msg-health');

export async function readHealth(home: string, now: number): Promise<HealthView | null> {
  try { return healthViewOf(JSON.parse(await fs.readFile(path.join(healthDir(home), 'latest.json'), 'utf8')), now); } catch { return null; }
}
