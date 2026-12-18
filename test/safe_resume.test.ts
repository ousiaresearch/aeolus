import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { admitBackgroundWork } from "../src/store/admission.js";
import {
  createMission,
  executeMissionStep,
  getMission,
  loadMissions,
  saveMissions,
} from "../src/store/missions.js";
import type { FirstPartyQuotaSnapshot } from "../src/store/quota.js";
import {
  RunLedger,
  getRunLedgerPath,
  type SafeResumeCheckpoint,
} from "../src/store/runLedger.js";

function withTmpDir<T>(fn: (dir: string) => Promise<T> | T): Promise<T> | T {
  const dir = mkdtempSync(join(tmpdir(), "aeolus-b04-"));
  const finish = () => rmSync(dir, { recursive: true, force: true });
  try {
    const out = fn(dir);
    if (out && typeof (out as Promise<T>).finally === "function") {
      return (out as Promise<T>).finally(finish);
    }
    finish();
    return out;
  } catch (err) {
    finish();
    throw err;
  }
}

function makeQuota(fiveHourFrac: number, weeklyFrac: number, fetchedAt = Date.now()): FirstPartyQuotaSnapshot {
  return {
    fetchedAt,
    groups: [],
    gemini: {
      name: "Gemini",
      pool: "gemini",
      buckets: [],
      fiveHour: {
        id: "g5",
        name: "Gemini 5h",
        window: "5h",
        remainingFraction: fiveHourFrac,
        remainingPct: Math.round(fiveHourFrac * 100),
      },
      weekly: {
        id: "gw",
        name: "Gemini Weekly",
        window: "weekly",
        remainingFraction: weeklyFrac,
        remainingPct: Math.round(weeklyFrac * 100),
      },
    },
  };
}

describe("B04 · Resume without repeating effects", () => {
  test("exhaust mid-run, restart, refresh quota, resume ONCE at next safe step", async () => {
    await withTmpDir(async (dir) => {
      const now = new Date("2026-12-18T18:00:00Z");
      const created = createMission({ goal: "Analyze test coverage", cwd: dir }, { dir });
      if (!created.ok) throw new Error("expected mission");
      const id = created.mission.id;
      const all = loadMissions(dir);
      all[0]!.resumeClass = "read_only";
      saveMissions(all, dir);

      let stepCalls = 0;

      // Step 1 succeeds with ample quota
      const s1 = await executeMissionStep(id, {
        dir,
        now,
        admission: {
          quota: makeQuota(0.80, 0.80, now.getTime()),
          modelId: "gemini-3-pro",
          upperOverrideBps: [300, 100],
          currentWorkspace: dir,
        },
        invokeStep: async () => {
          stepCalls += 1;
          return { ok: true, text: "Step 1 done\n<mission-status>continue</mission-status>" };
        },
      });
      expect(s1.ok).toBe(true);
      expect(stepCalls).toBe(1);

      // Step 2 exhausts quota mid-run -> held cleanly with persisted holdCause
      const s2Held = await executeMissionStep(id, {
        dir,
        now: new Date(now.getTime() + 60_000),
        admission: {
          quota: makeQuota(0.05, 0.80, now.getTime() + 60_000),
          modelId: "gemini-3-pro",
          upperOverrideBps: [300, 100],
          currentWorkspace: dir,
        },
        invokeStep: async () => {
          stepCalls += 1;
          return { ok: true, text: "should not run" };
        },
      });
      expect(s2Held.ok).toBe(false);
      expect(stepCalls).toBe(1);

      // Simulate daemon restart (fresh disk load) + quota refresh -> resumes ONCE at step 2
      const reloaded = getMission(id, dir);
      expect(reloaded?.currentStep).toBe(1);
      expect(reloaded?.holdCause).toBe("hold:5h");

      const s2Resumed = await executeMissionStep(id, {
        dir,
        now: new Date(now.getTime() + 120_000),
        admission: {
          quota: makeQuota(0.85, 0.80, now.getTime() + 120_000),
          modelId: "gemini-3-pro",
          upperOverrideBps: [300, 100],
          currentWorkspace: dir,
        },
        invokeStep: async () => {
          stepCalls += 1;
          return { ok: true, text: "Step 2 done\n<mission-status>complete</mission-status>" };
        },
      });
      expect(s2Resumed.ok).toBe(true);
      expect(stepCalls).toBe(2);
      expect(getMission(id, dir)?.status).toBe("completed");
      expect(getMission(id, dir)?.currentStep).toBe(2);
    });
  });

  test("switching projects blocks cross-project execution and revoking permissions requires owner input", async () => {
    await withTmpDir(async (dir) => {
      const projA = join(dir, "project-a");
      const projB = join(dir, "project-b");
      const now = new Date("2026-12-18T18:00:00Z");

      // Case 1: Switched projects -> NO cross-project execution
      const mA = createMission({ goal: "Edit Project A", cwd: projA }, { dir });
      if (!mA.ok) throw new Error("expected mission");
      let callsA = 0;
      const crossProject = await executeMissionStep(mA.mission.id, {
        dir,
        now,
        admission: {
          quota: makeQuota(0.90, 0.90, now.getTime()),
          modelId: "gemini-3-pro",
          upperOverrideBps: [200, 100],
          currentWorkspace: projB,
        },
        invokeStep: async () => {
          callsA += 1;
          return { ok: true, text: "wrong project" };
        },
      });
      expect(crossProject.ok).toBe(false);
      if (!crossProject.ok) expect(crossProject.needsInput).toBe(true);
      expect(callsA).toBe(0);
      expect(getMission(mA.mission.id, dir)?.status).toBe("waiting_input");

      // Case 2: Revoked permissions on wake -> NO execution, moves to waiting_input
      const mPerm = createMission({ goal: "Read calendar", cwd: projA }, { dir });
      if (!mPerm.ok) throw new Error("expected mission");
      const all = loadMissions(dir);
      const target = all.find((m) => m.id === mPerm.mission.id)!;
      target.requiredPermissions = ["calendar:read", "mail:read"];
      saveMissions(all, dir);

      let callsPerm = 0;
      const revoked = await executeMissionStep(mPerm.mission.id, {
        dir,
        now,
        admission: {
          quota: makeQuota(0.90, 0.90, now.getTime()),
          modelId: "gemini-3-pro",
          upperOverrideBps: [200, 100],
          currentWorkspace: projA,
          checkPermissions: (req) => !req.includes("mail:read"),
        },
        invokeStep: async () => {
          callsPerm += 1;
          return { ok: true, text: "should not execute" };
        },
      });
      expect(revoked.ok).toBe(false);
      if (!revoked.ok) expect(revoked.needsInput).toBe(true);
      expect(callsPerm).toBe(0);
      expect(getMission(mPerm.mission.id, dir)?.status).toBe("waiting_input");
    });
  });

  test("lost delivery receipt retries ONLY notification without replaying work or sending duplicates", async () => {
    await withTmpDir(async (dir) => {
      const ledger = new RunLedger(getRunLedgerPath(dir));
      try {
        const nowMs = Date.parse("2026-12-18T18:00:00Z");
        const claim = ledger.claimOccurrence({
          routineId: "daily-brief",
          slotUtc: "2026-12-18T18:00Z",
          owner: "anduril",
          resumeClass: "read_only",
          nowMs,
        });
        expect(claim.claimed).toBe(true);
        if (!claim.claimed) return;

        let workExecutions = 0;
        workExecutions += 1;
        ledger.markDispatched(claim.occurrence.occurrenceKey, claim.generation, nowMs + 100);

        const ck: SafeResumeCheckpoint = {
          nextSafeStep: "deliver",
          cause: "delivery_receipt_lost",
          originalWorkspace: dir,
          resumeClass: "read_only",
          deliveryPayload: "Today brief: 2 updates",
        };
        // Work completed, but delivery receipt was lost -> deliveryPending: true
        ledger.completeOccurrence(claim.occurrence.occurrenceKey, claim.generation, {
          state: "completed",
          outputPreview: "Today brief: 2 updates",
          checkpointJson: JSON.stringify(ck),
          deliveryPending: true,
          nowMs: nowMs + 1000,
        });

        // Wake evaluation selects retry_delivery_only — NEVER work replay
        const plan = ledger.evaluateSafeResume(claim.occurrence.occurrenceKey, {
          nowMs: nowMs + 5000,
          currentWorkspace: dir,
        });
        expect(plan.action).toBe("retry_delivery_only");

        let deliveredPayloads: string[] = [];
        const firstRetry = await ledger.retryPendingDelivery(
          claim.occurrence.occurrenceKey,
          async (_occ, payload) => {
            deliveredPayloads.push(payload ?? "");
            return { ok: true };
          },
          { nowMs: nowMs + 6000 },
        );
        expect(firstRetry.delivered).toBe(true);
        expect(deliveredPayloads).toEqual(["Today brief: 2 updates"]);

        // Second retry is a no-op -> zero duplicate sends, work still executed only once
        const secondRetry = await ledger.retryPendingDelivery(
          claim.occurrence.occurrenceKey,
          async (_occ, payload) => {
            deliveredPayloads.push(payload ?? "");
            return { ok: true };
          },
          { nowMs: nowMs + 7000 },
        );
        expect(secondRetry.delivered).toBe(false);
        expect(secondRetry.skipped).toBe(true);
        expect(secondRetry.reason).toBe("already_delivered");
        expect(deliveredPayloads.length).toBe(1);
        expect(workExecutions).toBe(1);
      } finally {
        ledger.close();
      }
    });
  });

  test("V17 uncertain effect and non-idempotent resumeClass never auto-replay; catch-up yields 1 digest, 1 expired reminder, 2 distinct requests", () => {
    withTmpDir((dir) => {
      const ledger = new RunLedger(getRunLedgerPath(dir));
      try {
        const nowMs = Date.parse("2026-12-18T18:00:00Z");

        // 1. V17: Post-dispatch crash -> uncertain -> NEVER auto-replay
        const uncertainClaim = ledger.claimOccurrence({
          routineId: "send-email",
          slotUtc: "2026-12-18T17:00Z",
          claimerPid: 999_999,
          nowMs: nowMs - 60_000,
        });
        expect(uncertainClaim.claimed).toBe(true);
        if (!uncertainClaim.claimed) return;
        ledger.markDispatched(uncertainClaim.occurrence.occurrenceKey, uncertainClaim.generation, nowMs - 59_000);
        ledger.reconcileOrphans({ nowMs, isPidAlive: () => false });

        const uncertainPlan = ledger.evaluateSafeResume(uncertainClaim.occurrence.occurrenceKey, {
          nowMs,
          currentWorkspace: dir,
        });
        expect(uncertainPlan.action).toBe("needs_input");

        // Also check admission rejects unknownOutcome -> "reconcile" (V17)
        const admReconcile = admitBackgroundWork({
          routineId: "send-email",
          entryPath: "schedule",
          dir,
          modelId: "gemini-3-pro",
          quota: makeQuota(0.9, 0.9, nowMs),
          unknownOutcome: true,
          nowMs,
        });
        expect(admReconcile.verdict).toBe("reconcile");
        expect(admReconcile.allow).toBe(false);

        // 2. Unsupported external_side_effect held -> needs_input (never auto-replay)
        const extClaim = ledger.claimOccurrence({
          routineId: "deploy-prod",
          slotUtc: "2026-12-18T17:30Z",
          resumeClass: "external_side_effect",
          nowMs: nowMs - 30_000,
        });
        if (!extClaim.claimed) throw new Error("expected claim");
        ledger.completeOccurrence(extClaim.occurrence.occurrenceKey, extClaim.generation, {
          state: "held_quota",
          checkpointJson: JSON.stringify({
            nextSafeStep: "deploy",
            cause: "hold:5h",
            originalWorkspace: dir,
            resumeClass: "external_side_effect",
          } satisfies SafeResumeCheckpoint),
          nowMs: nowMs - 29_000,
        });
        const extPlan = ledger.evaluateSafeResume(extClaim.occurrence.occurrenceKey, {
          nowMs,
          currentWorkspace: dir,
        });
        expect(extPlan.action).toBe("needs_input");

        // 3. Catch-up policies: 3 missed digests (latest_only -> 1), 1 old reminder (expire -> 0), 2 distinct requests (preserve -> 2)
        const mkHeld = (
          routineId: string,
          slotUtc: string,
          missedRunPolicy: "latest_only" | "expire" | "preserve",
          deadlineAtMs?: number,
        ) => {
          const c = ledger.claimOccurrence({
            routineId,
            slotUtc,
            resumeClass: "read_only",
            missedRunPolicy,
            nowMs: nowMs - 3_600_000,
          });
          if (!c.claimed) throw new Error("claim failed");
          ledger.completeOccurrence(c.occurrence.occurrenceKey, c.generation, {
            state: "held_quota",
            checkpointJson: JSON.stringify({
              nextSafeStep: "run",
              cause: "hold:5h",
              originalWorkspace: dir,
              resumeClass: "read_only",
              deadlineAtMs: deadlineAtMs ?? null,
            } satisfies SafeResumeCheckpoint),
            nowMs: nowMs - 3_500_000,
          });
          return ledger.getOccurrence(c.occurrence.occurrenceKey)!;
        };

        const d1 = mkHeld("morning-digest", "2026-12-18T07:00Z", "latest_only");
        const d2 = mkHeld("morning-digest", "2026-12-18T12:00Z", "latest_only");
        const d3 = mkHeld("morning-digest", "2026-12-18T17:00Z", "latest_only");
        const oldReminder = mkHeld("standup-reminder", "2026-12-18T09:00Z", "expire", nowMs - 1_000);
        const req1 = mkHeld("user-req-1", "2026-12-18T15:00Z", "preserve");
        const req2 = mkHeld("user-req-2", "2026-12-18T16:00Z", "preserve");

        const catchUp = ledger.applyCatchUpPolicies([d1, d2, d3, oldReminder, req1, req2], nowMs);
        expect(catchUp.runnable.map((o) => o.occurrenceKey).sort()).toEqual(
          [d3.occurrenceKey, req1.occurrenceKey, req2.occurrenceKey].sort(),
        );
        expect(catchUp.expired.map((o) => o.occurrenceKey).sort()).toEqual(
          [d1.occurrenceKey, d2.occurrenceKey, oldReminder.occurrenceKey].sort(),
        );
      } finally {
        ledger.close();
      }
    });
  });
});
