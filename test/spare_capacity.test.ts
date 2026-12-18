import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { evaluateExpiringBacklogAdmission } from "../src/store/admission.js";
import type { FirstPartyQuotaSnapshot } from "../src/store/quota.js";
import { saveTimedReservation } from "../src/store/reservations.js";

function withTmpDir<T>(fn: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "aeolus-d02-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function makeQuota(fiveHourFrac: number, weeklyFrac: number, fetchedAt: number): FirstPartyQuotaSnapshot {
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

describe("D02 · Opt-in expiring capacity for saved backlog", () => {
  test("off by default, empty list launches nothing, foreground stops next step, predicted reset rejected", () => {
    withTmpDir((dir) => {
      const nowMs = Date.parse("2026-12-18T17:30:00Z");
      const resetAt = nowMs + 25 * 60_000;
      const task = {
        id: "tidy-docs",
        title: "Tidy docs",
        optInExpiringCapacity: true,
        estimatedCheckpointDurationMs: 5 * 60_000,
        upperBps: [400, 150] as [number, number],
      };
      const baseTemplate = {
        dir,
        modelId: "gemini-3-pro",
        quota: makeQuota(0.85, 0.80, nowMs),
      };

      // 1. Off by default
      expect(
        evaluateExpiringBacklogAdmission({
          enabled: false,
          tasks: [task],
          foregroundActive: false,
          observedFiveHourResetAtMs: resetAt,
          resetEvidenceFresh: true,
          nowMs,
          admissionTemplate: baseTemplate,
        }).verdict,
      ).toBe("skip:disabled");

      // 2. Empty opt-in list launches nothing
      expect(
        evaluateExpiringBacklogAdmission({
          enabled: true,
          tasks: [{ ...task, optInExpiringCapacity: false }],
          foregroundActive: false,
          observedFiveHourResetAtMs: resetAt,
          resetEvidenceFresh: true,
          nowMs,
          admissionTemplate: baseTemplate,
        }).verdict,
      ).toBe("skip:empty");

      // 3. Foreground use stops next step
      expect(
        evaluateExpiringBacklogAdmission({
          enabled: true,
          tasks: [task],
          foregroundActive: true,
          observedFiveHourResetAtMs: resetAt,
          resetEvidenceFresh: true,
          nowMs,
          admissionTemplate: baseTemplate,
        }).verdict,
      ).toBe("hold:foreground");

      // 4. Predicted (non-fresh) reset evidence is rejected
      expect(
        evaluateExpiringBacklogAdmission({
          enabled: true,
          tasks: [task],
          foregroundActive: false,
          observedFiveHourResetAtMs: resetAt,
          resetEvidenceFresh: false,
          nowMs,
          admissionTemplate: baseTemplate,
        }).verdict,
      ).toBe("hold:reset_evidence");
    });
  });

  test("near-reset 5h with low weekly holds; active target and protected start boundary are respected", () => {
    withTmpDir((dir) => {
      const nowMs = Date.parse("2026-12-18T17:30:00Z");
      const resetAt = nowMs + 25 * 60_000;
      const task = {
        id: "tidy-docs",
        title: "Tidy docs",
        optInExpiringCapacity: true,
        estimatedCheckpointDurationMs: 10 * 60_000,
        upperBps: [400, 150] as [number, number],
      };

      // 1. Ample 5h near reset, but low weekly -> MUST HOLD (hold:weekly)
      const lowWeekly = evaluateExpiringBacklogAdmission({
        enabled: true,
        tasks: [task],
        foregroundActive: false,
        observedFiveHourResetAtMs: resetAt,
        resetEvidenceFresh: true,
        nowMs,
        admissionTemplate: {
          dir,
          modelId: "gemini-3-pro",
          quota: makeQuota(0.85, 0.10, nowMs),
        },
      });
      expect(lowWeekly.admit).toBe(false);
      expect(lowWeekly.verdict).toBe("hold:weekly");

      // 2. Would cross protected session start -> MUST HOLD (hold:window_crossing)
      const crossesStart = evaluateExpiringBacklogAdmission({
        enabled: true,
        tasks: [task],
        foregroundActive: false,
        observedFiveHourResetAtMs: resetAt,
        resetEvidenceFresh: true,
        nowMs,
        nextProtectedStartAtMs: nowMs + 8 * 60_000,
        admissionTemplate: {
          dir,
          modelId: "gemini-3-pro",
          quota: makeQuota(0.85, 0.80, nowMs),
        },
      });
      expect(crossesStart.admit).toBe(false);
      expect(crossesStart.verdict).toBe("hold:window_crossing");

      // 3. Active reserve target stays respected even near reset!
      saveTimedReservation(
        {
          pool: "gemini",
          targetBps: 8000,
          date: "2026-12-18",
          timeZone: "UTC",
          startLocal: "18:00",
          endLocal: "22:00",
          nowMs,
        },
        { dir },
      );
      const heldByReserve = evaluateExpiringBacklogAdmission({
        enabled: true,
        tasks: [task],
        foregroundActive: false,
        observedFiveHourResetAtMs: resetAt,
        resetEvidenceFresh: true,
        nowMs,
        admissionTemplate: {
          dir,
          modelId: "gemini-3-pro",
          quota: makeQuota(0.82, 0.80, nowMs),
        },
      });
      expect(heldByReserve.admit).toBe(false);
      expect(heldByReserve.verdict).toBe("hold:5h");

      // 4. With room above reserve & weekly & before reset -> admitted!
      const admitted = evaluateExpiringBacklogAdmission({
        enabled: true,
        tasks: [task],
        foregroundActive: false,
        observedFiveHourResetAtMs: resetAt,
        resetEvidenceFresh: true,
        nowMs,
        admissionTemplate: {
          dir,
          modelId: "gemini-3-pro",
          quota: makeQuota(0.90, 0.80, nowMs),
        },
      });
      expect(admitted.admit).toBe(true);
      expect(admitted.selectedTask?.id).toBe("tidy-docs");
    });
  });
});
