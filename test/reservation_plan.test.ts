import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decideAdmissionVector,
  type AdmissionVectorInput,
  type AdmissionVerdict,
} from "../src/store/admissionCore.js";
import { applyQuotaAutopilotCommand } from "../src/store/quotaAutopilot.js";
import {
  cancelTimedReservation,
  computePreviewToken,
  getActiveReservation,
  getEffectiveReserveBps,
  isPreviewTokenFresh,
  loadReservationPolicy,
  previewReservationQueue,
  releaseTimedReservation,
  saveTimedReservation,
  setWeeklyBackgroundBudget,
} from "../src/store/reservations.js";

function withTmpDir<T>(fn: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "aeolus-b02-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const BASE_VECTOR: AdmissionVectorInput = {
  remaining: [7200, 3600],
  floor: [1500, 1500],
  reserve: [6000, 0],
  committed: [0, 0],
  upper: [600, 200],
  margin: [100, 100],
  weeklyBudget: 2000,
  weeklySpent: 1200,
  weeklyPromised: 0,
  stale: false,
  resetPending: false,
  estop: false,
  mode: "background",
  dataOK: true,
  unknownOutcome: false,
  duplicate: false,
  changed: true,
  changeOnly: true,
  cacheExpired: false,
  enabled: true,
};

describe("B02 · Save a session and preview trade-offs", () => {
  test("validates canonical V01–V15 and V28–V29 admission outcomes", () => {
    const cases: Array<[string, Partial<AdmissionVectorInput>, AdmissionVerdict]> = [
      ["V01", {}, "run"],
      ["V02", { upper: [1200, 200] }, "hold:5h"],
      ["V03", { remaining: [8000, 300] }, "hold:weekly"],
      ["V04", { remaining: [300, 8000], reserve: [0, 0] }, "hold:5h"],
      ["V05", { remaining: [6700, 1800] }, "run"],
      ["V06", { remaining: [6699, 1800] }, "hold:5h"],
      ["V07", { remaining: [null, 3600] }, "hold:unknown"],
      ["V08", { stale: true }, "hold:unknown"],
      ["V09", { resetPending: true }, "hold:unknown"],
      ["V10", { dataOK: false }, "hold:unknown"],
      ["V11", { committed: [600, 200], weeklyPromised: 200 }, "hold:5h"],
      ["V12", { remaining: [6600, 3400], weeklySpent: 1400 }, "hold:5h"],
      ["V13", { weeklySpent: 1900, upper: [600, 200], reserve: [0, 0] }, "hold:budget"],
      ["V14", { remaining: [500, 300], mode: "interactive" }, "run:interactive"],
      ["V15", { remaining: [500, 300], mode: "local" }, "run:local"],
      ["V28", { upper: [null, 200] }, "hold:unknown"],
      ["V29", { remaining: [6600, 3400], reserve: [0, 0], weeklySpent: 1400 }, "run"],
    ];

    for (const [id, overrides, expected] of cases) {
      const actual = decideAdmissionVector({ ...BASE_VECTOR, ...overrides });
      expect(actual, `${id} should be ${expected}`).toBe(expected);
    }
  });

  test("ambiguous local time without explicit date requires confirmation and mutates nothing", () => {
    withTmpDir((dir) => {
      const nowMs = Date.parse("2026-12-18T16:00:00Z");
      const res = saveTimedReservation(
        {
          pool: "gemini",
          targetBps: 6000,
          timeZone: "America/New_York",
          startLocal: "20:00",
          endLocal: "23:00",
          nowMs,
        },
        { dir },
      );
      expect(res.ok).toBe(false);
      expect(res.needsDateConfirmation).toBe(true);
      expect(res.suggestedDate).toBe("2026-12-18");

      const policy = loadReservationPolicy({ dir });
      expect(policy.revision).toBe(0);
      expect(policy.reservations.gemini).toBeUndefined();
    });
  });

  test("save, edit, release, cancel and weekly budget work via /quota without model calls", () => {
    withTmpDir((dir) => {
      const nowMs = Date.parse("2026-12-18T16:00:00Z");
      const saved = applyQuotaAutopilotCommand(
        "reserve gemini 60 20:00-23:00 America/New_York date=2026-12-18",
        { dir, nowMs },
      );
      expect(saved.ok).toBe(true);
      expect(saved.mutated).toBe(true);

      const budget = applyQuotaAutopilotCommand("budget gemini 20", { dir, nowMs });
      expect(budget.ok).toBe(true);
      expect(budget.mutated).toBe(true);

      let policy = loadReservationPolicy({ dir });
      expect(policy.revision).toBe(2);
      expect(getEffectiveReserveBps(policy, "gemini", nowMs)).toEqual([6000, 0]);
      expect(policy.weeklyBudgets.gemini?.budgetBps).toBe(2000);

      // Edit target to 65%
      const edited = applyQuotaAutopilotCommand(
        "reserve gemini 65 20:00-23:30 America/New_York date=2026-12-18",
        { dir, nowMs },
      );
      expect(edited.ok).toBe(true);
      policy = loadReservationPolicy({ dir });
      expect(getEffectiveReserveBps(policy, "gemini", nowMs)).toEqual([6500, 0]);

      // Release immediately frees held work
      const released = applyQuotaAutopilotCommand("release gemini", { dir, nowMs });
      expect(released.ok).toBe(true);
      expect(released.mutated).toBe(true);
      policy = loadReservationPolicy({ dir });
      expect(getActiveReservation(policy, "gemini", nowMs)).toBeNull();
      expect(getEffectiveReserveBps(policy, "gemini", nowMs)).toEqual([0, 0]);

      // Cancel deletes entry cleanly
      const cancelled = cancelTimedReservation("gemini", { dir, nowMs });
      expect(cancelled.ok).toBe(true);
      expect(cancelled.cancelled).toBe(true);
      expect(loadReservationPolicy({ dir }).reservations.gemini).toBeUndefined();
    });
  });

  test("expired timed reservation automatically deactivates and cannot strand work", () => {
    withTmpDir((dir) => {
      const beforeStart = Date.parse("2026-12-18T16:00:00Z");
      const saved = saveTimedReservation(
        {
          pool: "gemini",
          targetBps: 6000,
          date: "2026-12-18",
          timeZone: "UTC",
          startLocal: "18:00",
          endLocal: "21:00",
          nowMs: beforeStart,
        },
        { dir },
      );
      expect(saved.ok).toBe(true);

      const policy = loadReservationPolicy({ dir });
      expect(getEffectiveReserveBps(policy, "gemini", Date.parse("2026-12-18T19:00:00Z"))).toEqual([6000, 0]);

      // After endAtMs (21:00 UTC), reservation is expired and must NOT hold work
      const afterEnd = Date.parse("2026-12-18T21:00:01Z");
      expect(getActiveReservation(policy, "gemini", afterEnd)).toBeNull();
      expect(getEffectiveReserveBps(policy, "gemini", afterEnd)).toEqual([0, 0]);
    });
  });

  test("dry-run ordered queue preview applies cushion once, names first hold, compares deferral, and mutates nothing", () => {
    withTmpDir((dir) => {
      const nowMs = Date.parse("2026-12-18T16:00:00Z");
      setWeeklyBackgroundBudget("gemini", 2000, { dir, nowMs });
      const beforePolicy = readFileSync(join(dir, "reservations.json"), "utf8");

      // Command-level --dry-run makes zero policy mutation
      const dryCmd = applyQuotaAutopilotCommand(
        "reserve gemini 60 20:00-23:00 America/New_York date=2026-12-18 --dry-run",
        {
          dir,
          nowMs,
          quota: {
            fetchedAt: nowMs,
            groups: [],
            gemini: {
              name: "Gemini",
              pool: "gemini",
              buckets: [],
              fiveHour: { id: "g5", name: "Gemini 5h", window: "5h", remainingFraction: 0.72, remainingPct: 72 },
              weekly: { id: "gw", name: "Gemini Weekly", window: "weekly", remainingFraction: 0.36, remainingPct: 36 },
            },
          },
          queue: [
            { id: "digest-a", label: "Digest A", mode: "background", upper: [600, 200] },
            { id: "digest-b", label: "Digest B", mode: "background", upper: [600, 200] },
          ],
          weeklySpentBps: 1200,
        },
      );
      expect(dryCmd.ok).toBe(true);
      expect(dryCmd.mutated).toBe(false);
      expect(readFileSync(join(dir, "reservations.json"), "utf8")).toBe(beforePolicy);
      expect(dryCmd.message).toContain("First hold: Digest B (hold:5h)");

      // Direct queue simulation matches Section 13 (verification/check_queue.py) exactly:
      // Digest A runs (after: 65% 5h, 33% wk); Digest B holds (after: 59% 5h < 60%, hold:5h).
      // Margin (100 bps) is applied ONCE per window, NOT twice.
      const preview = previewReservationQueue({
        pool: "gemini",
        modelId: "gemini-3-pro",
        policyRevision: 1,
        remainingBps: [7200, 3600],
        floorBps: [1500, 1500],
        reserveBps: [6000, 0],
        weeklyBudgetBps: 2000,
        weeklySpentBps: 1200,
        queue: [
          { id: "digest-a", label: "Digest A", mode: "background", upper: [600, 200] },
          { id: "digest-b", label: "Digest B", mode: "background", upper: [600, 200] },
        ],
      });

      expect(preview.dryRun).toBe(true);
      expect(preview.admittedIds).toEqual(["digest-a"]);
      expect(preview.heldIds).toEqual(["digest-b"]);
      expect(preview.items[0]?.projectedRemainingBps).toEqual([6500, 3300]);
      expect(preview.items[1]?.projectedRemainingBps).toEqual([5900, 3100]);
      expect(preview.firstHold?.id).toBe("digest-b");
      expect(preview.firstHold?.verdict).toBe("hold:5h");
      expect(preview.withoutReservation.admittedIds).toEqual(["digest-a", "digest-b"]);
      expect(preview.withoutReservation.newlyAdmittedIfDeferredIds).toEqual(["digest-b"]);
    });
  });

  test("stale preview token is invalidated when another device spends balance or policy/model changes", () => {
    withTmpDir((dir) => {
      const nowMs = Date.parse("2026-12-18T16:00:00Z");
      const baseInputs = {
        pool: "gemini" as const,
        modelId: "gemini-3-pro",
        policyRevision: 0,
        remainingBps: [7200, 3600] as [number, number],
        floorBps: [1500, 1500] as [number, number],
        reserveBps: [6000, 0] as [number, number],
        committedBps: [0, 0] as [number, number],
        weeklyBudgetBps: 2000,
        weeklySpentBps: 1200,
        weeklyPromisedBps: 0,
        queue: [{ id: "digest-a", revision: "r1", mode: "background" as const, upper: [600, 200] as [number, number] }],
      };

      const token = computePreviewToken(baseInputs);
      expect(isPreviewTokenFresh(token, baseInputs)).toBe(true);

      // Another device spends 5% from 5h balance -> preview token must become stale
      const afterExternalSpend = computePreviewToken({
        ...baseInputs,
        remainingBps: [6700, 3500],
      });
      expect(isPreviewTokenFresh(token, { ...baseInputs, remainingBps: [6700, 3500] })).toBe(false);

      // Model change -> stale
      expect(isPreviewTokenFresh(token, { ...baseInputs, modelId: "gemini-3-flash" })).toBe(false);

      // Saving with a stale preview token is refused
      const rejected = saveTimedReservation(
        {
          pool: "gemini",
          targetBps: 6000,
          date: "2026-12-18",
          timeZone: "UTC",
          startLocal: "20:00",
          endLocal: "23:00",
          nowMs,
          expectedPreviewToken: token,
          currentPreviewToken: afterExternalSpend,
        },
        { dir },
      );
      expect(rejected.ok).toBe(false);
      expect(rejected.stalePreview).toBe(true);
      expect(loadReservationPolicy({ dir }).reservations.gemini).toBeUndefined();
    });
  });

  test("releaseTimedReservation is idempotent when nothing is active", () => {
    withTmpDir((dir) => {
      const res = releaseTimedReservation("third_party", { dir });
      expect(res.ok).toBe(true);
      expect(res.released).toBe(false);
    });
  });
});
