/** Read-only view of `<configDir>/predictions.jsonl` (append-only, 0600, written elsewhere). A missing or unreadable file = no proposals. */
import { readFile } from 'node:fs/promises';
import type { FlowProposal } from '../../shared/flow-types';
import { parseProposals } from '../../shared/flow-proposals';

export async function readProposals(file: string): Promise<FlowProposal[]> {
  try { return parseProposals(await readFile(file, 'utf8')); } catch { return []; }
}
