import { expect, setSystemTime, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { admitBackgroundWork, settleAdmissionLease } from "../src/store/admission.js";
import { resolveCapacityScopePaths } from "../src/store/profile.js";
import { parseAgyUsageJson, type FirstPartyQuotaSnapshot } from "../src/store/quota.js";
import { applyQuotaAutopilotCommand } from "../src/store/quotaAutopilot.js";
import { enableShadowRollout } from "../src/store/reserveRollout.js";
import { setWeeklyBackgroundBudget } from "../src/store/reservations.js";
import { RoutineCostStore } from "../src/store/routineCost.js";

const NOW = Date.parse("2026-12-18T16:00:00Z");
const RESET = "2026-12-20T00:00:00Z";
const NEW_RESET = "2026-12-27T00:00:00Z";
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const MODEL = "gemini-3-pro";
const SHORT = { id: "gemini-5h", window: "5h", remaining_fraction: 0.9 };
const WEEKLY = { id: "gemini-weekly", window: "weekly", remaining_fraction: 0.8 };

function rawQuota(nowMs: number, buckets: Record<string, unknown>[]) {
  return parseAgyUsageJson(JSON.stringify({ command: { data: { groups: [{ name: "Gemini", buckets }] } } }), nowMs);
}

function reading(nowMs: number, resetTime?: string, remaining = 0.8, short = 0.9) {
  return rawQuota(nowMs, [{ ...SHORT, remaining_fraction: short },
    { ...WEEKLY, reset_time: resetTime, remaining_fraction: remaining }]);
}

function fixture(run: (dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), "aeolus-quota-guard-"));
  try { run(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}

function request(dir: string, quota: FirstPartyQuotaSnapshot, runId: string) {
  return { dir, quota, runId, routineId: runId, modelId: MODEL, entryPath: "schedule", nowMs: quota.fetchedAt };
}

function book(dir: string, quota: FirstPartyQuotaSnapshot, runId: string, weekKey?: string) {
  return admitBackgroundWork({ ...request(dir, quota, runId), upperOverrideBps: [300, 300], weekKey });
}

function preview(dir: string, quota: FirstPartyQuotaSnapshot) {
  return applyQuotaAutopilotCommand("preview gemini", {
    dir, quota, nowMs: quota.fetchedAt,
    queue: [{ id: "next", label: "Priced task", mode: "background", upper: [300, 300] }],
  }).message;
}

function checkCap(dir: string, quota: FirstPartyQuotaSnapshot, expected: "run" | "hold:budget") {
  const message = preview(dir, quota);
  const decision = book(dir, quota, "next");
  expect({ verdict: decision.verdict, preview: message }).toMatchObject({
    verdict: expected, preview: expect.stringContaining(`Priced task: ${expected}`),
  });
  expect(decision.projectedWeeklySpentBps).toBe(expected === "run" ? 300 : 600);
}

test.each([
  ["equivalent reset spelling", "2026-12-20T00:00:00+00:00", 0.77],
  ["disappearing reset deadline", undefined, 0.8],
  ["rising balance with unchanged reset deadline", RESET, 0.85],
  ["changed future deadline before the old deadline elapses", NEW_RESET, 0.77],
] as const)("a 300 bps booking survives %s in preview and admission", (_label, afterReset, afterRemaining) => fixture((dir) => {
  expect(setWeeklyBackgroundBudget("gemini", 500, { dir, nowMs: NOW }).ok).toBe(true);
  const first = book(dir, reading(NOW, RESET), "first");
  expect(first.lease?.bookedWeeklyBps).toBe(300);
  const after = reading(NOW + 1, afterReset, afterRemaining, 0.87);
  const settlement = settleAdmissionLease(first.lease!, { outcome: "completed", postQuota: after });
  const message = preview(dir, after);
  const second = book(dir, after, "second");
  expect({ settlement, verdict: second.verdict, spent: second.projectedWeeklySpentBps, preview: message }).toMatchObject({
    settlement: { settled: true, bookedWeeklyBps: 300 }, verdict: "hold:budget", spent: 600,
    preview: expect.stringContaining("Priced task: hold:budget"),
  });
}));

test("a fresh later week releases a dated booking only after its previous deadline elapses", () => fixture((dir) => {
  setWeeklyBackgroundBudget("gemini", 500, { dir, nowMs: NOW });
  const first = book(dir, reading(NOW, RESET), "first");
  expect(settleAdmissionLease(first.lease!, {
    outcome: "completed", postQuota: reading(NOW + 1, RESET),
  }).bookedWeeklyBps).toBe(300);
  const rollover = Date.parse(RESET);
  const waiting = reading(rollover, RESET);
  expect(preview(dir, waiting)).toContain("Priced task: hold:unknown");
  expect(book(dir, waiting, "waiting").verdict).toBe("hold:unknown");
  checkCap(dir, reading(rollover, NEW_RESET), "run");
}));

test("a changed deadline observed before rollover does not confirm a reset when the old deadline elapses", () => fixture((dir) => {
  setWeeklyBackgroundBudget("gemini", 500, { dir, nowMs: NOW });
  const first = book(dir, reading(NOW, RESET), "first");
  expect(settleAdmissionLease(first.lease!, {
    outcome: "completed", postQuota: reading(NOW + 1, RESET),
  }).bookedWeeklyBps).toBe(300);
  const rollover = Date.parse(RESET);
  const quota = reading(rollover - 1, NEW_RESET);
  const snapshot = applyQuotaAutopilotCommand("preview gemini", {
    dir, nowMs: rollover, quota,
    queue: [{ id: "next", label: "Priced task", mode: "background", upper: [300, 300] }],
  });
  const launch = admitBackgroundWork({ ...request(dir, quota, "next"), nowMs: rollover, upperOverrideBps: [300, 300] });
  expect({ verdict: launch.verdict, preview: snapshot.message }).toMatchObject({
    verdict: "hold:budget", preview: expect.stringContaining("Priced task: hold:budget"),
  });
}));

test("a finished shadow run with a missing post-run deadline is charged provisionally and releases on rollover", () => fixture((dir) => {
  setSystemTime(new Date(NOW + 2));
  try {
    setWeeklyBackgroundBudget("gemini", 500, { dir, nowMs: NOW });
    enableShadowRollout(dir);
    const before = rawQuota(NOW, [{ ...SHORT, reset_time: "2026-12-18T21:00:00Z" }, { ...WEEKLY, reset_time: RESET }]);
    const first = book(dir, before, "first");
    const after = rawQuota(NOW + 1, [{ ...SHORT, reset_time: "2026-12-18T21:00:00Z" }, WEEKLY]);
    expect(settleAdmissionLease(first.lease!, { outcome: "completed", postQuota: after, finishedAtMs: NOW + 1 }))
      .toMatchObject({ settled: true, sampleClass: "missing", bookedWeeklyBps: 300 });
    expect(preview(dir, reading(NOW + 2, RESET))).toContain("Priced task: hold:budget");
    checkCap(dir, reading(Date.parse(RESET), NEW_RESET), "run");
  } finally { setSystemTime(); }
}));

test("a completed but unsettled booking ages out of budget accounting without declaring its sample clean", () => fixture((dir) => {
  setWeeklyBackgroundBudget("gemini", 500, { dir, nowMs: NOW });
  const first = book(dir, reading(NOW, RESET), "first");
  expect(settleAdmissionLease(first.lease!, { outcome: "completed", postQuota: null, finishedAtMs: NOW + 1 }).settled).toBe(false);
  expect(preview(dir, reading(NOW + 2, RESET))).toContain("Priced task: hold:budget");
  checkCap(dir, reading(Date.parse(RESET), NEW_RESET), "run");
}));

test("an omitted deadline cannot revive a charge from a rollover already confirmed at admission", () => fixture((dir) => {
  setWeeklyBackgroundBudget("gemini", 500, { dir, nowMs: NOW });
  const first = book(dir, reading(NOW, RESET), "first");
  settleAdmissionLease(first.lease!, { outcome: "completed", postQuota: reading(NOW + 1, RESET) });
  const boundary = Date.parse(RESET);
  const second = admitBackgroundWork({ ...request(dir, reading(boundary + 1, NEW_RESET), "second"), upperOverrideBps: [100, 100] });
  expect(second).toMatchObject({ verdict: "run", projectedWeeklySpentBps: 100 });
  expect(settleAdmissionLease(second.lease!, { outcome: "completed", postQuota: reading(boundary + 2, NEW_RESET, 0.79) }).bookedWeeklyBps).toBe(100);
  const undated = reading(boundary + 3);
  const message = preview(dir, undated);
  const next = book(dir, undated, "next");
  expect({ verdict: next.verdict, projected: next.projectedWeeklySpentBps, preview: message }).toMatchObject({
    verdict: "run", projected: 400, preview: expect.stringContaining("weekly spent=1%"),
  });
}));

test("a read-only preview does not establish a durable rollover", () => fixture((dir) => {
  setWeeklyBackgroundBudget("gemini", 500, { dir, nowMs: NOW });
  const first = book(dir, reading(NOW, RESET), "first");
  settleAdmissionLease(first.lease!, { outcome: "completed", postQuota: reading(NOW + 1, RESET) });
  const boundary = Date.parse(RESET);
  expect(preview(dir, reading(boundary + 1, NEW_RESET))).toContain("Priced task: run");
  const undated = reading(boundary + 2);
  expect(preview(dir, undated)).toContain("Priced task: hold:budget");
  expect(book(dir, undated, "next").verdict).toBe("hold:budget");
}));

test("an in-flight booking is not aged out by the finished-run expiry rules", () => fixture((dir) => {
  setWeeklyBackgroundBudget("gemini", 500, { dir, nowMs: NOW });
  expect(book(dir, reading(NOW, RESET), "inflight").allow).toBe(true);
  const later = reading(NOW + 2 * WEEK_MS);
  expect(preview(dir, later)).toContain("Priced task: hold:budget");
  expect(book(dir, later, "next").verdict).toBe("hold:budget");
}));

test("undated bookings survive a new deadline and expire after the conservative seven-day interval", () => fixture((dir) => {
  setWeeklyBackgroundBudget("gemini", 500, { dir, nowMs: NOW });
  const first = book(dir, reading(NOW), "first");
  expect(settleAdmissionLease(first.lease!, {
    outcome: "completed", postQuota: reading(NOW + 1, undefined, 0.8, 0.87),
  }).bookedWeeklyBps).toBe(300);
  checkCap(dir, reading(NOW + WEEK_MS - 1, NEW_RESET), "hold:budget");
  checkCap(dir, reading(NOW + WEEK_MS), "run");
}));

test("absence of a current deadline is not evidence that a recently charged week rolled over", () => fixture((dir) => {
  setWeeklyBackgroundBudget("gemini", 500, { dir, nowMs: NOW });
  const first = book(dir, reading(NOW, RESET), "first");
  expect(settleAdmissionLease(first.lease!, {
    outcome: "completed", postQuota: reading(NOW + 1, RESET),
  }).bookedWeeklyBps).toBe(300);
  checkCap(dir, reading(Date.parse(RESET)), "hold:budget");
  checkCap(dir, reading(NOW + WEEK_MS), "run");
}));

test.each(["reset_crossed", "clean with missing deadline"] as const)("previously zeroed %s rows are accounted without rewriting history", (kind) => fixture((dir) => {
  setWeeklyBackgroundBudget("gemini", 500, { dir, nowMs: NOW });
  const path = resolveCapacityScopePaths({ baseDir: dir, scope: "default" }).costLedgerPath;
  const store = new RoutineCostStore(path);
  const priorKey = RESET.replace("Z", "+00:00");
  try {
    store.commitPendingSpend({
      runId: "historical", routineId: "historical", routineRevision: "v1", pool: "gemini", effectiveModel: MODEL,
      estimated5hBps: 300, estimatedWeeklyBps: 300, before5hBps: 9000, beforeWeeklyBps: 8000,
      beforeResetWeekly: priorKey, startedAtMs: NOW,
    });
    expect(store.settleRunSpend({
      runId: "historical", outcome: "completed", after5hBps: 9000, afterWeeklyBps: 8500,
      afterResetWeekly: priorKey, settledAtMs: NOW + 1,
    }).sampleClass).toBe("reset_crossed");
    const historical = new Database(path);
    try {
      if (kind === "reset_crossed") {
        historical.run("UPDATE routine_cost_runs SET booked_weekly_bps = 0 WHERE run_id = 'historical'");
      } else {
        historical.run(`UPDATE routine_cost_runs SET booked_weekly_bps = 0, sample_class = 'clean',
          after_reset_weekly = NULL, observed_5h_bps = 300, observed_weekly_bps = 0 WHERE run_id = 'historical'`);
      }
    } finally { historical.close(); }
    checkCap(dir, reading(NOW + 2, RESET), "hold:budget");
    expect(store.getRun("historical")).toMatchObject({ week_key: priorKey, booked_weekly_bps: 0 });
  } finally { store.close(); }
}));

test("an explicit weekKey still selects the caller's exact accounting bucket", () => fixture((dir) => {
  setWeeklyBackgroundBudget("gemini", 500, { dir, nowMs: NOW });
  const first = book(dir, reading(NOW, RESET), "first", "explicit-week-a");
  expect(settleAdmissionLease(first.lease!, {
    outcome: "completed", postQuota: reading(NOW + 1, RESET),
  }).bookedWeeklyBps).toBe(300);
  expect(book(dir, reading(NOW + 2, RESET), "same", "explicit-week-a").verdict).toBe("hold:budget");
  expect(book(dir, reading(NOW + 3, RESET), "other", "explicit-week-b").verdict).toBe("run");
}));

test.each([
  ["weekly ID paired with a 5h window", [{ ...WEEKLY, window: "5h" }]],
  ["5h ID paired with a weekly window", [{ ...SHORT, window: "weekly" }]],
  ["invalid window type", [SHORT, { ...WEEKLY, window: 5 }]],
  ["invalid window label", [SHORT, { ...WEEKLY, window: "day" }]],
  ["numeric reset", [SHORT, { ...WEEKLY, reset_time: 2099 }]],
  ["coercible partial reset string", [SHORT, { ...WEEKLY, reset_time: "2099" }]],
  ["invalid calendar reset", [SHORT, { ...WEEKLY, reset_time: "2099-02-30T00:00:00Z" }]],
  ["null reset", [SHORT, { ...WEEKLY, reset_time: null }]],
] as [string, Record<string, unknown>[]][])("priced preview and launch reject raw telemetry with %s", (_label, buckets) => fixture((dir) => {
  const quota = rawQuota(NOW, buckets);
  expect({ preview: preview(dir, quota), launch: book(dir, quota, "priced"), legacy: admitBackgroundWork(request(dir, quota, "legacy")) })
    .toMatchObject({ preview: expect.stringContaining("Priced task: hold:unknown"),
      launch: { verdict: "hold:unknown", allow: false }, legacy: { verdict: "hold:unknown", allow: false } });
}));

test("a synthetic snapshot cannot pass preview or admission if it aliases the two windows", () => fixture((dir) => {
  const quota = reading(NOW, RESET);
  quota.gemini!.fiveHour = quota.gemini!.weekly;
  expect({ preview: preview(dir, quota), launch: book(dir, quota, "priced") }).toMatchObject({
    preview: expect.stringContaining("Priced task: hold:unknown"), launch: { verdict: "hold:unknown", allow: false },
  });
}));

test("a legitimate 5h-only pool remains usable only with legacy protection", () => fixture((dir) => {
  const quota = rawQuota(NOW, [{ id: SHORT.id, remaining_fraction: 0.9 }]);
  expect(admitBackgroundWork(request(dir, quota, "legacy"))).toMatchObject({ verdict: "run", allow: true });
  expect(book(dir, quota, "priced")).toMatchObject({ verdict: "hold:unknown", allow: false });
  expect(preview(dir, quota)).toContain("Priced task: hold:unknown");
}));

test.each([false, true])("multiple raw Gemini groups are ambiguous regardless of order (reverse=%s)", (reverse) => fixture((dir) => {
  const groups = [
    { name: "Gemini", buckets: [SHORT, WEEKLY] },
    { name: "Gemini", buckets: [SHORT, { ...WEEKLY, remaining_fraction: 0.01 }] },
  ];
  const quota = parseAgyUsageJson(JSON.stringify({ command: { data: { groups: reverse ? groups.reverse() : groups } } }), NOW);
  expect({ preview: preview(dir, quota), launch: book(dir, quota, "priced"), legacy: admitBackgroundWork(request(dir, quota, "legacy")) })
    .toMatchObject({ preview: expect.stringContaining("Priced task: hold:unknown"),
      launch: { verdict: "hold:unknown", allow: false }, legacy: { verdict: "hold:unknown", allow: false } });
}));
