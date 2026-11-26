/**
 * TR-3 signal policy: missing file = every signal on; a present allow-list filters;
 * a broken file keeps the last good policy; mtime change hot-reloads.
 * Uses MSG_SIGNAL_POLICY so the live ~/.config/deck/signal-policy.json is never read or written.
 */
import { mkdirSync, writeFileSync, unlinkSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const dir = path.join(tmpdir(), `ai-msg-signal-policy-test-${process.pid}`);
const file = path.join(dir, "signal-policy.json");

async function load() {
  vi.resetModules();
  process.env.MSG_SIGNAL_POLICY = file;
  return import("./signalPolicy");
}

function writePolicy(obj: unknown) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(file, JSON.stringify(obj), { mode: 0o600 });
}

describe("signalPolicy", () => {
  beforeEach(() => {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    try { unlinkSync(file); } catch { /* missing */ }
  });
  afterEach(() => {
    delete process.env.MSG_SIGNAL_POLICY;
    rmSync(dir, { recursive: true, force: true });
  });

  it("missing file = every signal on", async () => {
    const m = await load();
    expect(m.signalPolicy()).toBeNull();
    expect(m.allowProposal("LONG", "breakout")).toBe(true);
    expect(m.allowProposal("SHORT", "sweep_reclaim")).toBe(true);
    expect(m.allowEntry4h("LONG")).toBe(true);
    expect(m.allowEntry4h("SHORT")).toBe(true);
  });

  it("allow-list filters proposals and 4h entries", async () => {
    writePolicy({
      proposals5m: { allow: ["SHORT:sweep_reclaim", "SHORT:retest_reject"] },
      entry4h: { allowDirs: ["SHORT"] },
    });
    const m = await load();
    expect(m.allowProposal("SHORT", "sweep_reclaim")).toBe(true);
    expect(m.allowProposal("SHORT", "breakout")).toBe(false);
    expect(m.allowProposal("LONG", "sweep_reclaim")).toBe(false);
    expect(m.allowEntry4h("SHORT")).toBe(true);
    expect(m.allowEntry4h("LONG")).toBe(false);
  });

  it("empty allowDirs turns all 4h entries off (same as a present empty list)", async () => {
    writePolicy({ entry4h: { allowDirs: [] } });
    const m = await load();
    expect(m.allowEntry4h("SHORT")).toBe(false);
    expect(m.allowEntry4h("LONG")).toBe(false);
  });

  it("broken JSON keeps the last good policy", async () => {
    writePolicy({ entry4h: { allowDirs: ["SHORT"] } });
    const m = await load();
    expect(m.allowEntry4h("SHORT")).toBe(true);
    expect(m.allowEntry4h("LONG")).toBe(false);
    writeFileSync(file, "{not json", { mode: 0o600 });
    // mtime must change; a same-ms write can be skipped by the cache
    const wait = Date.now() + 20; while (Date.now() < wait) { /* spin */ }
    writeFileSync(file, "{not json}", { mode: 0o600 });
    expect(m.allowEntry4h("SHORT")).toBe(true);
    expect(m.allowEntry4h("LONG")).toBe(false);
  });

  it("mtime change hot-reloads the file", async () => {
    writePolicy({ entry4h: { allowDirs: ["SHORT"] } });
    const m = await load();
    expect(m.allowEntry4h("LONG")).toBe(false);
    const wait = Date.now() + 20; while (Date.now() < wait) { /* spin */ }
    writePolicy({ entry4h: { allowDirs: ["LONG", "SHORT"] } });
    expect(m.allowEntry4h("LONG")).toBe(true);
  });
});
