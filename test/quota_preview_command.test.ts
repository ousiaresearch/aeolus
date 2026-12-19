import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RemoteAcpBridge } from "../src/remote/acpBridge.js";
import { createMobileWebFetchHandler } from "../src/remote/webServer.js";
import { addSchedule, loadSchedules, saveSchedules } from "../src/store/orchestration.js";
import { applyQuotaAutopilotCommand } from "../src/store/quotaAutopilot.js";
import type { FirstPartyQuotaSnapshot } from "../src/store/quota.js";
import { loadReservationPolicy } from "../src/store/reservations.js";
import { hashRoutineRevision } from "../src/store/runLedger.js";
import { RoutineCostStore } from "../src/store/routineCost.js";

const NOW = Date.parse("2026-12-18T16:00:00Z");
const REQUEST = "reserve gemini 60 20:00-23:00 UTC date=2026-12-18";

function quota(remaining = 0.72, fetchedAt = NOW): FirstPartyQuotaSnapshot {
  return { fetchedAt, groups: [], gemini: {
    name: "Gemini", pool: "gemini", buckets: [],
    fiveHour: { id: "g5", name: "5h", window: "5h", remainingFraction: remaining, remainingPct: 72 },
    weekly: { id: "gw", name: "weekly", window: "weekly", remainingFraction: 0.36, remainingPct: 36 },
  } };
}

function fixture(run: (dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), "aeolus-quota-preview-"));
  try { run(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}

function schedule(dir: string, name: string, opts: { cron?: string; prompt?: string; model?: string; enabled?: boolean } = {}) {
  return addSchedule({
    name, cron: "* * * * *", prompt: "synthetic model task", cwd: dir,
    model: "gemini-3-flash", ...opts,
  }, join(dir, "schedules.json"));
}

test("reservation dry-run reads stored schedules without declaring unverified model work safe", () => fixture((dir) => {
  schedule(dir, "Synthetic digest");
  schedule(dir, "Daily brief", { prompt: "[AEOLUS_DAILY_BRIEFING]" });
  schedule(dir, "Disabled routine", { enabled: false });
  const paused = schedule(dir, "Paused routine");
  const otherOwner = schedule(dir, "Other owner's routine");
  const otherProfile = schedule(dir, "Other profile's routine");
  const schedulePath = join(dir, "schedules.json");
  saveSchedules(loadSchedules(schedulePath).map((job) => job.id === paused.id ? { ...job, paused: true }
    : job.id === otherOwner.id ? { ...job, owner: "other" }
    : job.id === otherProfile.id ? { ...job, profile: "separate" } : job), schedulePath);
  const preview = applyQuotaAutopilotCommand(`${REQUEST} --dry-run`, { dir, nowMs: NOW });
  expect(preview.ok).toBe(true);
  expect(preview.message).toContain("Synthetic digest: hold:unknown");
  expect(preview.message).toMatch(/cannot verify/i);
  expect(preview.message).toContain("Daily brief: run:local");
  expect(preview.message).not.toContain("Disabled routine");
  expect(preview.message).not.toMatch(/Paused routine|Other owner's routine|Other profile's routine/);
  expect(preview.message).not.toContain("all queued routines fit");
  expect(readdirSync(dir)).toEqual(["schedules.json"]);
}));

test.each([
  ["reserve gemini 60 20:00-23:00 Invalid/Zone date=2026-12-18", "Invalid IANA time zone"],
  ["reserve gemini 60 20:00-23:00 UTC date=2026-02-30", "Invalid date"],
  ["reserve gemini 60 20:00-23:00 UTC", "confirm the explicit date"],
  ["reserve gemini 60 20:00-23:00 UTC date=2026-12-17", "already in the past"],
  ["reserve gemini 60 20:00-23:00 UTC date=2026-12-18 --window=month", "Invalid window"],
  ["reserve gemini 60 20:00-23:00-junk UTC date=2026-12-18", "Invalid time range"],
  ["reserve gemini 120 20:00-23:00 UTC date=2026-12-18", "Invalid target percentage"],
])("dry-run and save reject the same invalid reservation: %s", (arg, reason) => fixture((dir) => {
  const config = { dir, nowMs: NOW };
  const preview = applyQuotaAutopilotCommand(`${arg} --dry-run`, config);
  expect(preview.ok).toBe(false);
  expect(preview.message).toContain(reason);
  expect(preview.message).toBe(applyQuotaAutopilotCommand(arg, config).message);
  expect(preview.message).not.toContain("token=");
  expect(readdirSync(dir)).toEqual([]);
}));

test("a dry-run does not quarantine unreadable policy or fabricate a price", () => fixture((dir) => {
  writeFileSync(join(dir, "reservations.json"), "broken");
  const preview = applyQuotaAutopilotCommand(`${REQUEST} --dry-run`, { dir, nowMs: NOW });
  expect(preview.ok).toBe(false);
  expect(preview.message).toMatch(/cannot verify.*policy/i);
  expect(readdirSync(dir)).toEqual(["reservations.json"]);
  expect(readFileSync(join(dir, "reservations.json"), "utf8")).toBe("broken");
}));

test("applying a preview checks changed input snapshots before writing the policy", () => fixture((dir) => {
  schedule(dir, "Synthetic digest");
  const opts = { dir, nowMs: NOW, quota: quota(), profile: "work", owner: "local", modelId: "gemini-3-pro" };
  const preview = () => applyQuotaAutopilotCommand(`${REQUEST} --dry-run`, opts).message.match(/token=([0-9a-f]{20})/)?.[1];
  const token = preview();
  expect(token).toBeDefined();
  const apply = `${REQUEST} --preview-token=${token}`;
  const changes = [
    [apply, { ...opts, quota: quota(0.71) }],
    [apply, { ...opts, quota: quota(0.72, NOW + 1), nowMs: NOW + 1 }],
    [apply, { ...opts, nowMs: NOW + 60_000 }],
    [apply, { ...opts, owner: "other" }],
    [apply, { ...opts, profile: "other" }],
    [apply, { ...opts, modelId: "gemini-3-flash" }],
    [apply.replace("2026-12-18", "2026-12-19"), opts],
    [`${REQUEST} --preview-token=garbage`, opts],
    [`${REQUEST} --preview-token`, opts],
    [`${REQUEST} --preview-token=`, opts],
  ] as const;
  for (const [arg, changed] of changes) {
    const out = applyQuotaAutopilotCommand(arg, changed);
    expect(out.ok).toBe(false);
    expect(out.message).toMatch(/preview token.*invalid|preview token.*stale/i);
  }
  schedule(dir, "New schedule");
  expect(applyQuotaAutopilotCommand(apply, opts).ok).toBe(false);
  expect(readdirSync(dir)).toEqual(["schedules.json"]);
  const beforeBudget = preview();
  expect(applyQuotaAutopilotCommand("budget gemini 30", opts).ok).toBe(true);
  const beforeSave = readFileSync(join(dir, "reservations.json"), "utf8");
  expect(applyQuotaAutopilotCommand(`${REQUEST} --preview-token=${beforeBudget}`, opts).ok).toBe(false);
  expect(readFileSync(join(dir, "reservations.json"), "utf8")).toBe(beforeSave);
  const fresh = preview();
  expect(applyQuotaAutopilotCommand(`${REQUEST} --preview-token=${fresh}`, { ...opts, nowMs: NOW + 1000 }).ok).toBe(true);
  expect(loadReservationPolicy({ dir }).reservations.gemini?.targetBps).toBe(6000);
}));

test("stored estimates and shared commitments drive the ordered preview and release comparison", () => fixture((dir) => {
  const opts = { dir, scope: "shared", profile: "work", nowMs: NOW, quota: quota() };
  const atMinute = (offset: number) => {
    const slot = new Date(NOW + offset * 60_000);
    return `${slot.getMinutes()} ${slot.getHours()} * * *`;
  };
  const later = schedule(dir, "Later digest", { cron: atMinute(2) });
  const earlier = schedule(dir, "Earlier digest", { cron: atMinute(1) });
  schedule(dir, "Other pool", { model: "claude-sonnet-4" });
  const path = join(dir, "scopes", "shared", "routine-cost.db");
  const costs = new RoutineCostStore(path);
  const pending = (runId: string, job = earlier, profile = "work") => costs.commitPendingSpend({
    runId, scope: "shared", profile, routineId: job.id, pool: "gemini",
    routineRevision: hashRoutineRevision({ cron: job.cron, prompt: job.prompt, model: job.model, effort: job.effort, cwd: job.cwd }),
    effectiveModel: job.model, effort: job.effort, inputSizeBand: "medium",
    estimated5hBps: 200, estimatedWeeklyBps: 100, before5hBps: 9000, beforeWeeklyBps: 8000,
  });
  try {
    for (const job of [earlier, later]) {
      for (let i = 0; i < 5; i++) {
        const runId = `${job.id}-${i}`;
        pending(runId, job);
        expect(costs.settleRunSpend({ runId, after5hBps: 8500, afterWeeklyBps: 7800, outcome: "completed" }).sampleClass).toBe("clean");
      }
    }
    pending("other-profile-commitment", earlier, "other");
    const preview = applyQuotaAutopilotCommand(`${REQUEST} --dry-run`, opts);
    expect(preview.message).toContain("Earlier digest: run at");
    expect(preview.message).toContain("Later digest: hold:5h at");
    expect(preview.message).not.toContain("Other pool");
    expect(preview.message).toContain("If reservation is released/deferred: Later digest would also fit");
    const token = preview.message.match(/token=([0-9a-f]{20})/)?.[1];
    expect(token).toBeDefined();
    pending("changed-commitment", earlier, "other");
    expect(applyQuotaAutopilotCommand(`${REQUEST} --preview-token=${token}`, opts).ok).toBe(false);
    expect(readdirSync(join(dir, "scopes", "shared"))).not.toContain("reservations.json");
    expect(applyQuotaAutopilotCommand(REQUEST, opts).ok).toBe(true);
    expect(applyQuotaAutopilotCommand("preview gemini", opts).message).toContain("Later digest: hold:5h");
    expect(applyQuotaAutopilotCommand("release gemini", opts).mutated).toBe(true);
    expect(applyQuotaAutopilotCommand("preview gemini", opts).message).toContain("Later digest: run at");
    const capped = applyQuotaAutopilotCommand("budget gemini 25", opts);
    expect(capped.ok).toBe(true);
    expect(applyQuotaAutopilotCommand("preview gemini", opts).message).toContain("Later digest: hold:budget");
    expect(applyQuotaAutopilotCommand("preview gemini", { ...opts, quota: quota(0.72, NOW - 121_000) }).message)
      .toContain("Earlier digest: hold:unknown");
    const resetSoon = quota();
    resetSoon.gemini!.fiveHour!.resetTime = new Date(NOW + 90_000).toISOString();
    const afterReset = applyQuotaAutopilotCommand("preview gemini", { ...opts, quota: resetSoon });
    expect(afterReset.message).toContain("Earlier digest: run at");
    expect(afterReset.message).toContain("Later digest: hold:unknown");
    const malformedReset = quota();
    malformedReset.gemini!.fiveHour!.resetTime = "not-a-provider-timestamp";
    expect(applyQuotaAutopilotCommand("preview gemini", { ...opts, quota: malformedReset }).message)
      .toContain("Earlier digest: hold:unknown");
  } finally {
    costs.close();
  }
}));

test.each([1, 2])("preview reads a closed v%i WAL ledger without migrating it or changing its bookings", (schemaVersion) => fixture((dir) => {
  const path = join(dir, "scopes", "shared", "routine-cost.db");
  const job = schedule(dir, "Digest");
  const store = new RoutineCostStore(path);
  try {
    expect(store.commitPendingSpend({
      runId: "fixture-pending", scope: "shared", profile: "work", routineId: job.id, routineRevision: "fixture-v1",
      pool: "gemini", effectiveModel: job.model, estimated5hBps: 400, estimatedWeeklyBps: 200,
      before5hBps: 9000, beforeWeeklyBps: 8000,
    }).committed).toBe(true);
  } finally {
    store.close();
  }
  if (schemaVersion === 1) {
    // v0.2.3 used the same tables and indexes without the v2 observation flag.
    const legacy = new Database(path);
    try {
      legacy.exec("ALTER TABLE routine_cost_runs DROP COLUMN observation_only");
      legacy.exec("UPDATE cost_meta SET value = '1' WHERE key = 'schema_version'");
    } finally {
      legacy.close();
    }
  }
  const before = readFileSync(path);
  const walPath = `${path}-wal`;
  const walBefore = existsSync(walPath) ? readFileSync(walPath) : null;
  const scopeDir = join(dir, "scopes", "shared");
  const nonWalFiles = (files: string[]) =>
    files.filter((file) => file !== "routine-cost.db-wal" && file !== "routine-cost.db-shm");
  // macOS SQLite may retain WAL/SHM coordination files after closing a WAL database.
  expect(nonWalFiles(readdirSync(scopeDir))).toEqual(["routine-cost.db"]);
  const preview = applyQuotaAutopilotCommand(`${REQUEST} --dry-run`, {
    dir, scope: "shared", profile: "work", nowMs: NOW, quota: quota(),
  });
  expect(preview.ok).toBe(true);
  expect(preview.message).toContain("Scope commitments: 5h=4%, weekly=2%");
  expect(preview.message).toMatch(/token=[0-9a-f]{20}/);
  expect(readFileSync(path).equals(before)).toBe(true);
  if (walBefore !== null) {
    expect(existsSync(walPath)).toBe(true);
    expect(readFileSync(walPath).equals(walBefore)).toBe(true);
  }
  // SQLite may create WAL coordination files on read-only open, but preview
  // must not write any application state or change the database itself.
  expect(nonWalFiles(readdirSync(scopeDir))).toEqual(["routine-cost.db"]);
}));

test("authenticated web quota action uses its profile queue and last telemetry without fetching quota", async () => {
  const dir = mkdtempSync(join(tmpdir(), "aeolus-quota-web-"));
  try {
    schedule(dir, "Web digest");
    let reading: FirstPartyQuotaSnapshot | null = quota(0.72, Date.now());
    const bridge = {
      getOnboardingDir: () => dir,
      getSnapshot: () => ({ quota: reading, currentModelId: "gemini-3-pro", cwd: dir }),
      refreshQuota: () => { throw new Error("Preview must not refresh quota"); },
    } as unknown as RemoteAcpBridge;
    const handler = createMobileWebFetchHandler({ token: "synthetic-ticket", bridge, html: "test" });
    const action = async () => (await handler(new Request("http://localhost/api/action", {
      method: "POST",
      headers: { authorization: "Bearer synthetic-ticket", origin: "http://localhost" },
      body: JSON.stringify({ type: "quota_cmd", args: "preview gemini" }),
    })))!.json() as Promise<{ ok: boolean; message: string }>;
    const fresh = await action();
    expect(fresh.ok).toBe(true);
    expect(fresh.message).toContain("Web digest: hold:unknown");
    expect(fresh.message).toContain("Uses the last available quota reading");
    reading = null;
    expect((await action()).message).toContain("Cannot verify provider capacity");
    expect(readdirSync(dir)).toEqual(["schedules.json"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
