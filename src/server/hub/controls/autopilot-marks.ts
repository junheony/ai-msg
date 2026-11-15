// What msg-autopilot (autopilot.ts) has taken on, for the hub to read: a blocked run another run already replaced,
// or one a fix job is on, is not a 새는 곳; a merge request the autopilot is shipping under the owner's standing MSG
// merge approval is not a 정하실 일. Kept apart from autopilot.ts so jobs.ts and approvals.ts can read it without a cycle.
import fs from 'node:fs/promises';
import path from 'node:path';

export interface AutopilotRunMark {
  /** One line, Korean: what the autopilot did or is doing about this run. */
  note: string;
  /** Leave it off 새는 곳 (replaced by a later run, or a fix job is live on it). */
  hide: boolean;
  at: string;
}

export interface AutopilotMarks {
  runs: Record<string, AutopilotRunMark>;
  /** approval id → what the autopilot is doing with it instead of the owner. */
  approvals: Record<string, string>;
  /** approval id → why the autopilot kept it the owner's though its text reads as 자동 승인 (a merge's diff said so). */
  owner?: Record<string, string>;
}

export const marksFile = (root: string) => path.join(root, 'autopilot', 'marks.json');

export async function readMarks(root: string): Promise<AutopilotMarks> {
  try {
    const raw = JSON.parse(await fs.readFile(marksFile(root), 'utf8')) as Partial<AutopilotMarks>;
    return { runs: raw.runs && typeof raw.runs === 'object' ? raw.runs : {}, approvals: raw.approvals && typeof raw.approvals === 'object' ? raw.approvals : {}, owner: raw.owner && typeof raw.owner === 'object' ? raw.owner : {} };
  } catch {
    return { runs: {}, approvals: {} };
  }
}

export async function writeMarks(root: string, m: AutopilotMarks): Promise<void> {
  const file = marksFile(root);
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(m, null, 2) + '\n', { mode: 0o600 });
  await fs.rename(tmp, file);
}
