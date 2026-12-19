import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exportEncryptedBackup, verifyEncryptedBackup } from "../src/store/backup.js";
import { admitBackgroundWork } from "../src/store/admission.js";
import { applyQuotaAutopilotCommand } from "../src/store/quotaAutopilot.js";
import { loadSchedules, saveSchedules, type ScheduledAutomation } from "../src/store/orchestration.js";
import { resolveCapacityScopePaths } from "../src/store/profile.js";
import {
  computePreviewToken,
  getActiveReservation,
  loadReservationPolicy,
  saveTimedReservation,
} from "../src/store/reservations.js";
import {
  enableShadowRollout,
  evaluatePilotGate,
  loadReserveRollout,
  optInRoutineRollout,
  optInScopeRollout,
  recordRolloutCounter,
  resolveRolloutPolicyForRoutine,
  safeDisableReserveRollout,
} from "../src/store/reserveRollout.js";
import { RoutineCostStore } from "../src/store/routineCost.js";
import { RunLedger, getRunLedgerPath } from "../src/store/runLedger.js";
import { buildOwnerWorkView, formatOwnerWorkView } from "../src/store/workView.js";

function withTmpDir<T>(fn: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "aeolus-b06-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("B06 · Opt-in rollout, backup privacy & rollback drill", () => {
  test("dry upgrade, daemon restart, and safe disable preserve all schedules with zero auto-replay", () => {
    withTmpDir((dir) => {
      const nowMs = Date.parse("2026-12-18T18:00:00Z");
      const schedulesPath = join(dir, "schedules.json");
      const ledgerPath = getRunLedgerPath(dir);

      // 1. Pre-upgrade legacy schedule (no `paused` field)
      const legacySchedules: ScheduledAutomation[] = [
        {
          id: "legacy-brief-1",
          name: "Morning Brief",
          cron: "0 8 * * *",
          prompt: "aeolus briefing",
          cwd: dir,
          model: "gemini-3-flash",
          effort: "low",
          enabled: true,
          createdAt: "2026-12-01T08:00:00.000Z",
          lastRunAt: null,
          lastStatus: "idle",
          lastOutputPreview: "",
        },
      ];
      saveSchedules(legacySchedules, schedulesPath);

      // 2. Staged opt-in: shadow -> single routine -> local gate blocks -> explicit force for rollback fixture
      enableShadowRollout(dir, nowMs);
      expect(resolveRolloutPolicyForRoutine(loadReserveRollout(dir), { routineId: "legacy-brief-1" })).toEqual({
        active: true,
        shadowMode: true,
      });

      optInRoutineRollout("legacy-brief-1", dir, nowMs + 1000);
      expect(resolveRolloutPolicyForRoutine(loadReserveRollout(dir), { routineId: "legacy-brief-1" })).toEqual({
        active: true,
        shadowMode: false,
      });
      expect(resolveRolloutPolicyForRoutine(loadReserveRollout(dir), { routineId: "other-routine" })).toEqual({
        active: true,
        shadowMode: true,
      });

      const premature = optInScopeRollout("default", dir, { nowMs: nowMs + 2000 });
      expect(premature.ok).toBe(false);
      expect(premature.gate.readyForScopeExpansion).toBe(false);

      recordRolloutCounter({ totalEvaluations: 6, admitted: 5, enforcedHolds: 1 }, dir, nowMs + 3000);
      expect(evaluatePilotGate(loadReserveRollout(dir)).readyForScopeExpansion).toBe(false);
      const expanded = optInScopeRollout("default", dir, { force: true, nowMs: nowMs + 4000 });
      expect(expanded.ok).toBe(true);

      // 3. Create active reservation & held occurrence in ledger
      saveTimedReservation(
        {
          pool: "gemini",
          targetBps: 6000,
          date: "2026-12-18",
          timeZone: "UTC",
          startLocal: "19:00",
          endLocal: "22:00",
          nowMs,
        },
        { dir },
      );
      const ledger = new RunLedger(ledgerPath);
      let heldKey = "";
      try {
        const c = ledger.claimOccurrence({
          routineId: "legacy-brief-1",
          slotUtc: "2026-12-18T18:00Z",
          owner: "anduril",
          nowMs,
        });
        if (!c.claimed) throw new Error("expected claim");
        heldKey = c.occurrence.occurrenceKey;
        ledger.completeOccurrence(heldKey, c.generation, {
          state: "held_quota",
          holdReason: "hold:5h",
          nowMs: nowMs + 50,
        });
      } finally {
        ledger.close();
      }

      // 4. Safe disable / rollback drill (simulating downgrade + daemon restart)
      const rb = safeDisableReserveRollout({ dir, ledgerPath, nowMs: nowMs + 10_000 });
      expect(rb.ok).toBe(true);
      expect(rb.cancelledHeldCount).toBe(1);

      // Verify: rollout disabled, reservation gone, schedules 100% intact, held occurrence cancelled (NO auto-replay!)
      expect(loadReserveRollout(dir).stage).toBe("disabled");
      expect(getActiveReservation(loadReservationPolicy({ dir }), "gemini", nowMs + 10_000)).toBeNull();
      const afterSchedules = loadSchedules(schedulesPath);
      expect(afterSchedules.length).toBe(1);
      expect(afterSchedules[0]?.id).toBe("legacy-brief-1");

      const ledgerAfter = new RunLedger(ledgerPath);
      try {
        const occ = ledgerAfter.getOccurrence(heldKey);
        expect(occ?.state).toBe("cancelled");
        const wake = ledgerAfter.evaluateSafeResume(heldKey, {
          nowMs: nowMs + 20_000,
          currentWorkspace: dir,
        });
        expect(wake.action).toBe("skip");
      } finally {
        ledgerAfter.close();
      }
    });
  });

  test("portable encrypted backup excludes raw cost/run history by default, includes only on explicit opt-in", () => {
    withTmpDir((dir) => {
      // Seed normal config + raw operational ledgers
      writeFileSync(join(dir, "MEMORY.md"), "# Memory\n", "utf8");
      const ledger = new RunLedger(getRunLedgerPath(dir));
      ledger.claimOccurrence({ routineId: "r1", slotUtc: "2026-12-18T18:00Z", owner: "anduril" });
      ledger.close();

      const scopePaths = resolveCapacityScopePaths({ scope: "default", baseDir: dir });
      const costStore = new RoutineCostStore(scopePaths.costLedgerPath);
      costStore.commitPendingSpend({
        runId: "run-1",
        scope: "default",
        profile: "default",
        routineId: "r1",
        routineRevision: "v1",
        pool: "gemini",
        effectiveModel: "gemini-3-pro",
        estimated5hBps: 200,
        estimatedWeeklyBps: 100,
        before5hBps: 8000,
        beforeWeeklyBps: 7000,
      });
      costStore.close();

      const portablePath = join(dir, "out-portable.aeolus-backup");
      const expDefault = exportEncryptedBackup({
        outPath: portablePath,
        passphrase: "correct-horse-battery-staple",
        dir,
      });
      expect(expDefault.ok).toBe(true);

      const verDefault = verifyEncryptedBackup({
        inPath: portablePath,
        passphrase: "correct-horse-battery-staple",
      });
      expect(verDefault.ok).toBe(true);
      expect(verDefault.files).toContain("MEMORY.md");
      expect(verDefault.files).not.toContain("routine-cost.db");
      expect(verDefault.files).not.toContain("run-ledger.db");

      // Explicit opt-in includes raw history
      const fullPath = join(dir, "out-full.aeolus-backup");
      const expFull = exportEncryptedBackup({
        outPath: fullPath,
        passphrase: "correct-horse-battery-staple",
        dir,
        includeRawHistory: true,
      });
      expect(expFull.ok).toBe(true);
      const verFull = verifyEncryptedBackup({
        inPath: fullPath,
        passphrase: "correct-horse-battery-staple",
      });
      expect(verFull.ok).toBe(true);
      expect(verFull.files).toContain("routine-cost.db");
      expect(verFull.files).toContain("run-ledger.db");
    });
  });

  test("exercises profile separation, late telemetry once-settlement, and stale preview after another device spends", () => {
    withTmpDir((dir) => {
      const nowMs = Date.parse("2026-12-18T18:00:00Z");
      const scope = "acct-main";
      const scopePaths = resolveCapacityScopePaths({ scope, baseDir: dir });
      const costStore = new RoutineCostStore(scopePaths.costLedgerPath);
      try {
        costStore.commitPendingSpend({
          runId: "late-1",
          scope,
          profile: "personal",
          routineId: "private-journal-prompt",
          routineRevision: "v1",
          pool: "gemini",
          effectiveModel: "gemini-3-pro",
          estimated5hBps: 500,
          estimatedWeeklyBps: 200,
          before5hBps: 8000,
          beforeWeeklyBps: 6000,
          startedAtMs: nowMs,
        });
        // Missing post-telemetry -> remains unsettled
        const unsettled = costStore.settleRunSpend({
          runId: "late-1",
          outcome: "completed",
          after5hBps: null,
          afterWeeklyBps: null,
        });
        expect(unsettled.settled).toBe(false);
        // Late telemetry arrives -> settles ONCE
        const settled1 = costStore.settleRunSpend({
          runId: "late-1",
          outcome: "completed",
          after5hBps: 7600,
          afterWeeklyBps: 5850,
        });
        expect(settled1.settled).toBe(true);
        // Duplicate settlement rejected
        const settled2 = costStore.settleRunSpend({
          runId: "late-1",
          outcome: "completed",
          after5hBps: 7600,
          afterWeeklyBps: 5850,
        });
        expect(settled2.settled).toBe(false);
        expect(settled2.reason).toBe("already_settled");
      } finally {
        costStore.close();
      }

      // Profile separation: work profile sees aggregate totals ONLY, never personal routine ID
      const view = buildOwnerWorkView({
        actorOwner: "anduril",
        owner: "anduril",
        profile: "work",
        dir,
        capacityScope: scope,
        baseDir: dir,
        schedulesPath: join(dir, "schedules.json"),
        nowMs,
      });
      expect(view.ok).toBe(true);
      if (view.ok) {
        const rendered = formatOwnerWorkView(view.snapshot);
        expect(rendered).not.toContain("private-journal-prompt");
        expect(rendered).toContain("acct-main/gemini");
      }

      // Stale preview after another device spends balance
      const tokenBefore = computePreviewToken({
        pool: "gemini",
        modelId: "gemini-3-pro",
        policyRevision: 0,
        remainingBps: [7600, 5850],
        floorBps: [1500, 1500],
        reserveBps: [6000, 0],
        committedBps: [0, 0],
        weeklyBudgetBps: 2000,
        weeklySpentBps: 150,
        weeklyPromisedBps: 0,
        queue: [{ id: "digest", mode: "background", upper: [500, 200] }],
      });
      const tokenAfterOtherDevice = computePreviewToken({
        pool: "gemini",
        modelId: "gemini-3-pro",
        policyRevision: 0,
        remainingBps: [6900, 5600],
        floorBps: [1500, 1500],
        reserveBps: [6000, 0],
        committedBps: [0, 0],
        weeklyBudgetBps: 2000,
        weeklySpentBps: 150,
        weeklyPromisedBps: 0,
        queue: [{ id: "digest", mode: "background", upper: [500, 200] }],
      });
      const rejected = saveTimedReservation(
        {
          pool: "gemini",
          targetBps: 6000,
          date: "2026-12-18",
          timeZone: "UTC",
          startLocal: "20:00",
          endLocal: "23:00",
          nowMs,
          expectedPreviewToken: tokenBefore,
          currentPreviewToken: tokenAfterOtherDevice,
        },
        { dir },
      );
      expect(rejected.ok).toBe(false);
      expect(rejected.stalePreview).toBe(true);
    });
  });

  test("admitBackgroundWork honors persisted shadow mode automatically and increments local rollout counters", () => {
    withTmpDir((dir) => {
      const nowMs = Date.parse("2026-12-18T18:00:00Z");
      const cmd = applyQuotaAutopilotCommand("rollout shadow", { dir, nowMs });
      expect(cmd.ok).toBe(true);
      expect(cmd.mutated).toBe(true);

      // Above the legacy floor, but below the new Reserve goal: observe the staged hold.
      const decision = admitBackgroundWork({
        routineId: "proactive_presence",
        entryPath: "proactive_presence",
        dir,
        modelId: "gemini-3-pro",
        quota: {
          fetchedAt: nowMs,
          groups: [],
          gemini: {
            name: "Gemini",
            pool: "gemini",
            buckets: [],
            fiveHour: { id: "g5", name: "5h", window: "5h", remainingFraction: 0.55, remainingPct: 55 },
            weekly: { id: "gw", name: "wk", window: "weekly", remainingFraction: 0.80, remainingPct: 80 },
          },
        },
        upperOverrideBps: [200, 100],
        reserveOverrideBps: [6000, 0],
        nowMs,
      });

      expect(decision.verdict).toBe("hold:5h");
      expect(decision.allow).toBe(true);
      expect(decision.shadowHeld).toBe(true);

      const state = loadReserveRollout(dir);
      expect(state.stage).toBe("shadow");
      expect(state.counters.totalEvaluations).toBe(1);
      expect(state.counters.shadowHolds).toBe(1);
      expect(state.counters.enforcedHolds).toBe(0);

      const status = applyQuotaAutopilotCommand("rollout status", { dir, nowMs });
      expect(status.ok).toBe(true);
      expect(status.message).toContain("shadow");
      expect(status.message).toContain("shadowHolds=1");
    });
  });
});
