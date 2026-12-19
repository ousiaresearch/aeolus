import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { admitBackgroundWork, runGuardedBackgroundWork, settleAdmissionLease } from "../src/store/admission.js";
import { resolveCapacityScopePaths } from "../src/store/profile.js";
import type { FirstPartyQuotaSnapshot } from "../src/store/quota.js";
import { saveQuotaAutopilotConfig } from "../src/store/quotaAutopilot.js";
import { saveTimedReservation, setWeeklyBackgroundBudget } from "../src/store/reservations.js";
import {
  enableShadowRollout,
  evaluatePilotGate,
  loadReserveRollout,
  optInRoutineRollout,
  optInScopeRollout,
} from "../src/store/reserveRollout.js";
import { RoutineCostStore } from "../src/store/routineCost.js";

const series = {
  routineId: "cold-digest", routineRevision: "v1", pool: "gemini", effectiveModel: "gemini-3-pro",
} as const;

test("shadow estimates count against the cap even when the timed balance target is bypassed", async () => {
  await withCostStore(async (dir, store) => {
    const nowMs = Date.now();
    enableShadowRollout(dir);
    const req = { dir, entryPath: "schedule", modelId: series.effectiveModel, quota: makeQuota(nowMs),
      nowMs, upperOverrideBps: [300, 300] as [number, number],
      reserveOverrideBps: [9500, 0] as [number, number], weeklyBudgetOverrideBps: 500 };
    const first = admitBackgroundWork({ ...req, runId: "shadow-capped-first", routineId: "a" });
    expect(first.allow).toBe(true);
    expect(first.shadowHeld).toBe(true);
    expect(store.getScopeAggregateTotals({ pool: "gemini" }).committedWeeklyBps).toBe(300);
    const second = admitBackgroundWork({ ...req, runId: "shadow-capped-second", routineId: "b" });
    expect(second).toMatchObject({ allow: false, verdict: "hold:budget" });
    await Bun.sleep(2);
    expect(settleAdmissionLease(first.lease!, {
      outcome: "completed", postQuota: makeQuota(Date.now(), 0.87, 0.77), overlappingActivity: true,
    })).toMatchObject({ settled: true, sampleClass: "mixed", bookedWeeklyBps: 300 });
    expect(admitBackgroundWork({ ...req, runId: "shadow-after-settlement", routineId: "c" }))
      .toMatchObject({ allow: false, verdict: "hold:budget" });
  });
});

test("shadow also reserves a known weekly cost while the short-window cost is still unknown", async () => {
  await withCostStore(async (dir, store) => {
    const nowMs = Date.now();
    enableShadowRollout(dir);
    const req = {
      dir, entryPath: "schedule", modelId: series.effectiveModel, quota: makeQuota(nowMs), nowMs,
      upperOverrideBps: [null, 300] as [null, number], weeklyBudgetOverrideBps: 500,
    };
    const first = admitBackgroundWork({ ...req, runId: "shadow-partial-first", routineId: "a" });
    expect(first).toMatchObject({ allow: true, shadowHeld: true });
    expect(store.getScopeAggregateTotals({ pool: "gemini" })).toMatchObject({
      committed5hBps: 0, committedWeeklyBps: 300, unsettledCount: 1,
    });
    expect(store.hasBookedRun("shadow-partial-first")).toBe(false); // not a full envelope for children
    expect(admitBackgroundWork({ ...req, runId: "shadow-partial-second", routineId: "b" }))
      .toMatchObject({ allow: false, verdict: "hold:budget" });
  });
});

function makeQuota(fetchedAt: number, remaining5h = 0.9, remainingWeekly = 0.8): FirstPartyQuotaSnapshot {
  return {
    fetchedAt,
    groups: [],
    gemini: {
      name: "Gemini", pool: "gemini", buckets: [],
      fiveHour: { id: "g5", name: "5h", window: "5h", remainingFraction: remaining5h,
        remainingPct: Math.round(remaining5h * 100), resetTime: "2099-01-01T05:00:00Z" },
      weekly: { id: "gw", name: "weekly", window: "weekly", remainingFraction: remainingWeekly,
        remainingPct: Math.round(remainingWeekly * 100), resetTime: "2099-01-08T00:00:00Z" },
    },
  };
}

async function withCostStore(fn: (dir: string, store: RoutineCostStore) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "aeolus-shadow-cost-"));
  const store = new RoutineCostStore(resolveCapacityScopePaths({ scope: "default", baseDir: dir }).costLedgerPath);
  try {
    await fn(dir, store);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test("cold shadow runs settle real cost measurements without promising a zero-cost commitment", async () => {
  await withCostStore(async (dir, store) => {
    enableShadowRollout(dir);
    let invocations = 0;
    for (let i = 0; i < 5; i++) {
      await Bun.sleep(2); // distinct fresh cache generations for sequential observations
      const nowMs = Date.now();
      const run = await runGuardedBackgroundWork({
        dir, runId: `shadow-${i}`, routineId: series.routineId, entryPath: "schedule",
        modelId: series.effectiveModel, quota: makeQuota(nowMs), nowMs,
      }, async () => {
        invocations++;
        expect(store.getScopeAggregateTotals({ pool: "gemini" })).toMatchObject({
          committed5hBps: 0, committedWeeklyBps: 0, unsettledCount: 0,
        });
        await Bun.sleep(2);
        return { result: "fixture output", postQuota: makeQuota(Date.now(), 0.87, 0.78) };
      });
      expect(run.executed).toBe(true);
      expect(run.decision).toMatchObject({ verdict: "hold:unknown", shadowHeld: true });
      expect(run.decision.lease?.booked).toBe(false);
      expect(run.settlement).toMatchObject({ settled: true, sampleClass: "clean", observed5hBps: 300, observedWeeklyBps: 200, forecastError5hBps: null });
    }
    expect(invocations).toBe(5);
    expect(store.getEstimate(series)).toMatchObject({ status: "ready", upper5hBps: 300, upperWeeklyBps: 200 });
    expect(evaluatePilotGate(loadReserveRollout(dir))).toMatchObject({
      readyForScopeExpansion: true, evidence: "local_scope_only",
    });
    expect(optInScopeRollout("other-account", dir).ok).toBe(false);
    expect(optInScopeRollout("default", dir).ok).toBe(true);
    optInRoutineRollout(series.routineId, dir);
    const nowMs = Date.now();
    const run = await runGuardedBackgroundWork({
      dir, runId: "enforced-with-price", routineId: series.routineId, entryPath: "schedule",
      modelId: series.effectiveModel, quota: makeQuota(nowMs), nowMs,
    }, async () => ({ result: "enforced and priced" }));
    expect(run.decision.lease).toMatchObject({ booked: true, booked5hBps: 300, bookedWeeklyBps: 200 });
  });
});

test("five shadow holds with no usable quota pairs cannot unlock the local scope", async () => {
  await withCostStore(async (dir, store) => {
    enableShadowRollout(dir);
    const nowMs = Date.now();
    for (let i = 0; i < 5; i++) {
      const run = await runGuardedBackgroundWork({
        dir, runId: `no-pair-${i}`, routineId: series.routineId, entryPath: "schedule",
        modelId: series.effectiveModel, quota: makeQuota(nowMs), nowMs,
      }, async () => ({ result: "fixture output", postQuota: null }));
      expect(run.executed).toBe(true);
      expect(run.settlement?.sampleClass).toBe("missing");
    }
    expect(store.getEstimate(series).cleanSampleCount).toBe(0);
    const state = loadReserveRollout(dir);
    expect(state.counters.shadowHolds).toBe(5);
    expect(evaluatePilotGate(state).readyForScopeExpansion).toBe(false);
    expect(optInScopeRollout("default", dir).ok).toBe(false);

    let invocations = 0;
    const request = {
      dir, routineId: series.routineId, entryPath: "schedule",
      modelId: series.effectiveModel, quota: makeQuota(nowMs), nowMs,
    };
    const execute = async () => ({ result: ++invocations });
    const stopped = await runGuardedBackgroundWork({ ...request, estop: true }, execute);
    expect(stopped.decision.verdict).toBe("stop");
    optInRoutineRollout(series.routineId, dir);
    const held = await runGuardedBackgroundWork(request, execute);
    expect(held.decision.verdict).toBe("hold:unknown");
    expect(held.decision.lease).toBeUndefined();
    expect(invocations).toBe(0);
  });
});

test("disabled staged rollout retains the legacy floor without forcing a price for ordinary work", async () => {
  await withCostStore(async (dir, store) => {
    const nowMs = Date.now();
    const request = {
      dir, routineId: series.routineId, entryPath: "schedule",
      modelId: series.effectiveModel, nowMs,
    };
    let invocations = 0;
    const execute = async () => ({ result: ++invocations });
    const allowed = await runGuardedBackgroundWork({ ...request, quota: makeQuota(nowMs) }, execute);
    expect(allowed.executed).toBe(true);
    expect(allowed.decision.lease).toBeUndefined();
    const lowWeekly = await runGuardedBackgroundWork({ ...request, quota: makeQuota(nowMs, 0.9, 0.14999) }, execute);
    expect(lowWeekly.decision.verdict).toBe("hold:weekly");
    const missing = await runGuardedBackgroundWork({ ...request, quota: null }, execute);
    expect(missing.decision.verdict).toBe("hold:unknown");
    expect(invocations).toBe(1);
    expect(store.getEstimate(series).cleanSampleCount).toBe(0);
  });
});

test.each(["future timed reservation", "weekly budget"])("unknown pool cannot bypass a %s when Autopilot is off", async (policy) => {
  await withCostStore(async (dir) => {
    const nowMs = Date.parse("2026-12-18T17:00:00Z");
    saveQuotaAutopilotConfig({ enabled: false }, dir);
    if (policy === "weekly budget") {
      setWeeklyBackgroundBudget("third_party", 500, { dir, nowMs });
    } else {
      expect(saveTimedReservation({
        pool: "gemini", targetBps: 6000, date: "2026-12-18",
        timeZone: "UTC", startLocal: "18:00", endLocal: "22:00", nowMs,
      }, { dir }).ok).toBe(true);
    }
    let invocations = 0;
    const run = await runGuardedBackgroundWork({
      dir, nowMs, routineId: series.routineId, entryPath: "schedule", modelId: "unclassified-model", quota: null,
    }, async () => ({ result: ++invocations }));
    expect(run.decision).toMatchObject({ verdict: "hold:unknown", allow: false });
    expect(invocations).toBe(0);
  });
});

test("shadow never dispatches below either legacy floor or against invalid quota", async () => {
  await withCostStore(async (dir, store) => {
    enableShadowRollout(dir);
    const nowMs = Date.now();
    const badReset = makeQuota(nowMs);
    badReset.gemini!.weekly!.resetTime = "unparseable reset";
    const cases = [
      [makeQuota(nowMs, 0.14999, 0.9), "hold:5h"],
      [makeQuota(nowMs, 0.9, 0.14999), "hold:weekly"],
      [makeQuota(nowMs - 121_000), "hold:unknown"],
      [makeQuota(0), "hold:unknown"],
      [null, "hold:unknown"],
      [badReset, "hold:unknown"],
    ] as const;
    let invocations = 0;
    for (const [quota, verdict] of cases) {
      const run = await runGuardedBackgroundWork({
        dir, nowMs, routineId: series.routineId, entryPath: "schedule", modelId: series.effectiveModel,
        quota, upperOverrideBps: [300, 200],
      }, async () => ({ result: ++invocations }));
      expect(run.decision).toMatchObject({ verdict, allow: false });
      expect(run.decision.lease).toBeUndefined();
    }
    expect(invocations).toBe(0);
    expect(store.getScopeAggregateTotals({ pool: "gemini" }).unsettledCount).toBe(0);
  });
});

test("stale, mixed, reset-crossed, censored and failed shadow observations do not train prices", async () => {
  await withCostStore(async (dir, store) => {
    enableShadowRollout(dir);
    const cases = [
      ["stale", "missing"], ["same-generation", "missing"], ["missing-window-id", "missing"],
      ["reset", "reset_crossed"], ["mixed", "mixed"], ["censored", "censored"], ["failed", "clean"],
    ] as const;
    for (const [kind, sampleClass] of cases) {
      await Bun.sleep(2);
      const nowMs = Date.now();
      const run = await runGuardedBackgroundWork({
        dir, nowMs, runId: kind, routineId: series.routineId, entryPath: "schedule",
        modelId: series.effectiveModel, quota: makeQuota(nowMs),
      }, async () => {
        await Bun.sleep(2);
        const postTime = kind === "stale" ? nowMs - 121_000 : kind === "same-generation" ? nowMs : Date.now();
        const postQuota = kind === "censored" ? makeQuota(postTime) : makeQuota(postTime, 0.87, 0.78);
        if (kind === "reset") postQuota.gemini!.weekly!.resetTime = "2099-01-15T00:00:00Z";
        if (kind === "missing-window-id") delete postQuota.gemini!.weekly!.resetTime;
        return { result: kind, postQuota, overlappingActivity: kind === "mixed",
          outcome: kind === "failed" ? "failed" : "completed" };
      });
      expect(run.executed).toBe(true);
      expect(run.settlement).toMatchObject({ settled: true, sampleClass });
      expect(settleAdmissionLease(run.decision.lease!, {
        outcome: "completed", postQuota: makeQuota(Date.now(), 0.87, 0.78),
      })).toMatchObject({ settled: false, reason: "already_settled" });
    }
    expect(store.getEstimate(series)).toMatchObject({ status: "learning", cleanSampleCount: 0, upperWeeklyBps: null });
    expect(evaluatePilotGate(loadReserveRollout(dir)).readyForScopeExpansion).toBe(false);
  });
});

test("simultaneous locally tracked shadow leases cannot attribute the same usage to both runs", async () => {
  await withCostStore(async (dir, store) => {
    enableShadowRollout(dir);
    const nowMs = Date.now();
    const request = {
      dir, nowMs, routineId: series.routineId, entryPath: "schedule",
      modelId: series.effectiveModel, quota: makeQuota(nowMs),
    };
    const a = admitBackgroundWork({ ...request, runId: "overlap-a" });
    const b = admitBackgroundWork({ ...request, runId: "overlap-b" });
    expect(a.lease?.observationOnly).toBe(true);
    expect(b.lease?.observationOnly).toBe(true);
    await Bun.sleep(2);
    const postQuota = makeQuota(Date.now(), 0.87, 0.78);
    for (const decision of [a, b]) {
      expect(settleAdmissionLease(decision.lease!, { outcome: "completed", postQuota }).sampleClass).toBe("mixed");
    }
    expect(store.getEstimate(series).cleanSampleCount).toBe(0);
  });
});
