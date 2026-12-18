// B01 local routine cost ledger & estimator contract
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveCapacityScopePaths } from "../src/store/profile.js";
import {
  classifyInputSizeBand,
  MIN_CLEAN_SAMPLES_FOR_ESTIMATE,
  RoutineCostStore,
  ROUTINE_COST_DB_FILENAME,
} from "../src/store/routineCost.js";

test("unmeasured routine stays Learning (never 0), learns median/upper after 5 clean samples, and survives restart", () => {
  const dir = mkdtempSync(join(tmpdir(), "b01-learn-"));
  try {
    const dbPath = join(dir, ROUTINE_COST_DB_FILENAME);
    const series = {
      scope: "acct-main",
      routineId: "digest-a",
      routineRevision: "rev1",
      pool: "gemini" as const,
      effectiveModel: "gemini-4-hydrogen",
      effort: "low",
      inputSizeBand: classifyInputSizeBand(1200),
    };

    const store1 = new RoutineCostStore(dbPath);
    // 0 observations -> Learning, never 0
    const emptyEst = store1.getEstimate(series);
    expect(emptyEst.status).toBe("learning");
    expect(emptyEst.upper5hBps).toBeNull();
    expect(emptyEst.upperWeeklyBps).toBeNull();

    // Feed 5 clean samples: 5h deltas [400, 500, 600, 450, 550], weekly [100, 150, 200, 120, 180]
    const deltas: Array<[number, number]> = [
      [400, 100],
      [500, 150],
      [600, 200],
      [450, 120],
      [550, 180],
    ];
    for (let i = 0; i < deltas.length; i++) {
      const [d5, dw] = deltas[i]!;
      const runId = `run_${i}`;
      store1.commitPendingSpend({
        runId,
        ...series,
        profile: "work",
        estimated5hBps: 500,
        estimatedWeeklyBps: 150,
        before5hBps: 8000,
        beforeWeeklyBps: 5000,
        weekKey: "wk-2026-51",
        startedAtMs: 1_000 + i * 100,
      });
      const settled = store1.settleRunSpend({
        runId,
        after5hBps: 8000 - d5,
        afterWeeklyBps: 5000 - dw,
        outcome: "completed",
        settledAtMs: 1_050 + i * 100,
      });
      expect(settled.settled).toBe(true);
      expect(settled.sampleClass).toBe("clean");
      if (i < MIN_CLEAN_SAMPLES_FOR_ESTIMATE - 1) {
        expect(store1.getEstimate(series).status).toBe("learning");
      }
    }
    store1.close();

    // Restart: reopen SQLite store and confirm persisted median + upper + forecast misses
    const store2 = new RoutineCostStore(dbPath);
    const est = store2.getEstimate(series);
    expect(est.status).toBe("ready");
    expect(est.cleanSampleCount).toBe(5);
    expect(est.median5hBps).toBe(500);
    expect(est.upper5hBps).toBe(600);
    expect(est.medianWeeklyBps).toBe(150);
    expect(est.upperWeeklyBps).toBe(200);
    expect(est.meanMiss5hBps).toBe(0);

    // Changing routineRevision starts a fresh Learning series
    const newRevEst = store2.getEstimate({ ...series, routineRevision: "rev2" });
    expect(newRevEst.status).toBe("learning");
    expect(newRevEst.upper5hBps).toBeNull();
    store2.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("cross-window reset, overlapping activity, censored zero, and failed calls never make next run look cheaper", () => {
  const dir = mkdtempSync(join(tmpdir(), "b01-classes-"));
  try {
    const store = new RoutineCostStore(join(dir, ROUTINE_COST_DB_FILENAME));
    const series = {
      scope: "acct-main",
      routineId: "digest-b",
      routineRevision: "rev1",
      pool: "gemini" as const,
      effectiveModel: "gemini-4-neon",
      effort: "medium",
      inputSizeBand: "medium" as const,
    };

    // Seed 5 clean samples at 600 / 200 bps
    for (let i = 0; i < 5; i++) {
      store.commitPendingSpend({
        runId: `clean_${i}`,
        ...series,
        estimated5hBps: 600,
        estimatedWeeklyBps: 200,
        before5hBps: 7200,
        beforeWeeklyBps: 3600,
        beforeReset5h: "2026-12-18T20:00Z",
        beforeResetWeekly: "2026-12-22T00:00Z",
        weekKey: "2026-12-22T00:00Z",
        startedAtMs: 1_000 + i,
      });
      store.settleRunSpend({
        runId: `clean_${i}`,
        after5hBps: 6600,
        afterWeeklyBps: 3400,
        afterReset5h: "2026-12-18T20:00Z",
        afterResetWeekly: "2026-12-22T00:00Z",
        outcome: "completed",
        settledAtMs: 2_000 + i,
      });
    }

    // 1. Cross-window reset (after > before) -> reset_crossed
    store.commitPendingSpend({
      runId: "reset_run",
      ...series,
      estimated5hBps: 600,
      estimatedWeeklyBps: 200,
      before5hBps: 1000,
      beforeWeeklyBps: 3400,
      beforeReset5h: "2026-12-18T20:00Z",
      beforeResetWeekly: "2026-12-22T00:00Z",
      weekKey: "2026-12-22T00:00Z",
    });
    const rReset = store.settleRunSpend({
      runId: "reset_run",
      after5hBps: 9800,
      afterWeeklyBps: 3200,
      afterReset5h: "2026-12-19T01:00Z",
      afterResetWeekly: "2026-12-22T00:00Z",
      outcome: "completed",
    });
    expect(rReset.sampleClass).toBe("reset_crossed");

    // 2. Overlapping foreground activity -> mixed (provisional weekly charge preserved, not trained)
    store.commitPendingSpend({
      runId: "mixed_run",
      ...series,
      estimated5hBps: 600,
      estimatedWeeklyBps: 200,
      before5hBps: 9000,
      beforeWeeklyBps: 3200,
      weekKey: "2026-12-22T00:00Z",
    });
    const rMixed = store.settleRunSpend({
      runId: "mixed_run",
      after5hBps: 8900,
      afterWeeklyBps: 3150,
      outcome: "completed",
      overlappingActivity: true,
    });
    expect(rMixed.sampleClass).toBe("mixed");
    expect(rMixed.bookedWeeklyBps).toBe(200);

    // 3. Rounded zero on model-consuming run -> censored (not free!)
    store.commitPendingSpend({
      runId: "zero_run",
      ...series,
      estimated5hBps: 600,
      estimatedWeeklyBps: 200,
      before5hBps: 8900,
      beforeWeeklyBps: 3150,
      weekKey: "2026-12-22T00:00Z",
    });
    const rCensored = store.settleRunSpend({
      runId: "zero_run",
      after5hBps: 8900,
      afterWeeklyBps: 3150,
      outcome: "completed",
    });
    expect(rCensored.sampleClass).toBe("censored");

    // 4. Failed call tracked separately
    store.commitPendingSpend({
      runId: "fail_run",
      ...series,
      estimated5hBps: 600,
      estimatedWeeklyBps: 200,
      before5hBps: 8900,
      beforeWeeklyBps: 3150,
      weekKey: "2026-12-22T00:00Z",
    });
    store.settleRunSpend({
      runId: "fail_run",
      after5hBps: 8800,
      afterWeeklyBps: 3100,
      outcome: "failed",
    });

    const est = store.getEstimate(series);
    expect(est.upper5hBps).toBe(600);
    expect(est.upperWeeklyBps).toBe(200);
    expect(est.failedSampleCount).toBe(1);
    store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("late telemetry settles once, child runs do not double-book, and scope aggregates hide profile content", () => {
  const dir = mkdtempSync(join(tmpdir(), "b01-late-"));
  try {
    const scopePaths = resolveCapacityScopePaths({ scope: "shared-sub", baseDir: dir });
    const store = new RoutineCostStore(scopePaths.costLedgerPath);

    // Profile A commits parent run (600 / 200 bps)
    store.commitPendingSpend({
      runId: "parent_1",
      scope: scopePaths.scope,
      profile: "work",
      routineId: "digest-a",
      routineRevision: "r1",
      pool: "gemini",
      effectiveModel: "gemini",
      estimated5hBps: 600,
      estimatedWeeklyBps: 200,
      before5hBps: 7200,
      beforeWeeklyBps: 3600,
      weekKey: "wk-1",
    });

    // Nested child run referencing parent_1 must NOT double-book pending capacity
    store.commitPendingSpend({
      runId: "child_1",
      parentRunId: "parent_1",
      scope: scopePaths.scope,
      profile: "work",
      routineId: "sub-step",
      routineRevision: "r1",
      pool: "gemini",
      effectiveModel: "gemini",
      estimated5hBps: 300,
      estimatedWeeklyBps: 100,
      before5hBps: 7200,
      beforeWeeklyBps: 3600,
      weekKey: "wk-1",
    });

    // Profile B checks aggregate scope totals -> sees 600 / 200 committed (not 900 / 300)
    const agg1 = store.getScopeAggregateTotals({
      scope: scopePaths.scope,
      pool: "gemini",
      weekKey: "wk-1",
    });
    expect(agg1.committed5hBps).toBe(600);
    expect(agg1.committedWeeklyBps).toBe(200);

    // Missing post-telemetry leaves parent_1 unsettled (NOT released as free!)
    const missingRes = store.settleRunSpend({
      runId: "parent_1",
      after5hBps: null,
      afterWeeklyBps: null,
      outcome: "completed",
    });
    expect(missingRes.settled).toBe(false);
    expect(missingRes.reason).toBe("telemetry_unavailable");
    expect(
      store.getScopeAggregateTotals({ scope: scopePaths.scope, pool: "gemini", weekKey: "wk-1" })
        .committed5hBps,
    ).toBe(600);

    // Late telemetry arrives -> settles ONCE
    const settled1 = store.settleRunSpend({
      runId: "parent_1",
      after5hBps: 6600,
      afterWeeklyBps: 3400,
      outcome: "completed",
    });
    expect(settled1.settled).toBe(true);
    expect(settled1.observed5hBps).toBe(600);
    expect(settled1.observedWeeklyBps).toBe(200);

    // Duplicate settlement is rejected cleanly (never double-booked!)
    const settled2 = store.settleRunSpend({
      runId: "parent_1",
      after5hBps: 6600,
      afterWeeklyBps: 3400,
      outcome: "completed",
    });
    expect(settled2.settled).toBe(false);
    expect(settled2.reason).toBe("already_settled");

    const agg2 = store.getScopeAggregateTotals({
      scope: scopePaths.scope,
      pool: "gemini",
      weekKey: "wk-1",
    });
    expect(agg2.committed5hBps).toBe(0);
    expect(agg2.weeklySpentBps).toBe(200);
    store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
