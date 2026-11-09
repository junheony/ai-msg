/**
 * `GET /api/hub/aws-health` — the shape the hub serves to the NEXUS 시스템 화면 (AWS 오더북 수집기 · ETH/Base/BSC 노드 · NEXUS 소비).
 * Everything here is a *re-read of one local, sanitized snapshot file* written by the producer (collect.sh, user systemd timer every 5 min)
 * (~/jobs/nexus-aws-health-20261109/collect.sh). The hub never SSHes, never touches S3, never scans.
 * Field-level: contract ~/jobs/nexus-aws-health-20261109/METRICS-CONTRACT.md (schema nexus-aws-health/1).
 */
export const AWS_HEALTH_SCHEMA = 'nexus-aws-health/1';

/** One metric as the producer writes it (`error` non-null ⇒ `value` is not to be trusted). `note` is free evidence. */
export interface AwsMetric {
  value: unknown;
  unit: string | null;
  as_of_utc: string | null;
  as_of_kst: string | null;
  source: string | null;
  error: string | null;
  note?: unknown;
}

export interface AwsSnapshot {
  schema: string;
  generated_utc: string;
  generated_kst: string | null;
  read_only: boolean | null;
  /** host key → sanitized label (never an address). */
  hosts: Record<string, string>;
  metrics: Record<string, AwsMetric>;
}

export type AwsFreshness = 'fresh' | 'stale' | 'old' | 'none';

export interface AwsHealthView {
  /** A snapshot is loaded (possibly stale). false ⇒ `snapshot` is null and `error` says why. */
  ready: boolean;
  snapshot: AwsSnapshot | null;
  /** Snapshot envelope age vs the hub clock, and the thresholds the hub applies to it (not the per-metric node/channel thresholds). */
  generated_age_s: number | null;
  freshness: AwsFreshness;
  stale_after_s: number;
  old_after_s: number;
  /** The producer runs on a 5-min user systemd timer (nexus-aws-health-collect.timer); 'manual' remains for a hub reading a snapshot no timer writes. */
  producer: { mode: 'manual' | 'scheduled'; scheduled: boolean; note: string };
  /** The file the hub read (basename + scrubbed dir; never the home path), its mtime and size. */
  file: { name: string; dir: string; mtime_utc: string | null; bytes: number | null };
  /** The hub-side cache: when it last loaded, how long it keeps a read, whether the last read failed (value kept). */
  cache: { at_utc: string | null; ttl_s: number; stale: boolean; error: string | null };
  /** Counts after sanitising. `dropped` = metric entries the hub refused (shape/key). */
  counts: { metrics: number; errored: number; dropped: number };
  error: string | null;
  server_now_utc: string;
}
