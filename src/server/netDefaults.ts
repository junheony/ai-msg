// Outgoing connections: give each address family 2 s before trying the next one. Node's 250 ms default dropped IPv4
// connects to api.telegram.org (≈230 ms from this server) and fell back to IPv6, which has no route here — the 🙋
// 정하실 일 topic lost 5 of 11 cards on 2026-11-15 as `TypeError/ETIMEDOUT`. A slower first family now just waits.
import net from 'node:net';

export const FAMILY_ATTEMPT_MS = 2000;

/** Raises the per-family connect attempt timeout; never lowers one set higher (NODE_OPTIONS). Returns the value in effect. */
export function setNetDefaults(n: Pick<typeof net, 'getDefaultAutoSelectFamilyAttemptTimeout' | 'setDefaultAutoSelectFamilyAttemptTimeout'> = net): number {
  if (n.getDefaultAutoSelectFamilyAttemptTimeout() < FAMILY_ATTEMPT_MS) n.setDefaultAutoSelectFamilyAttemptTimeout(FAMILY_ATTEMPT_MS);
  return n.getDefaultAutoSelectFamilyAttemptTimeout();
}
