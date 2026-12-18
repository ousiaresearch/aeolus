// A01 quota window integrity contract — retains all 8 starter cases plus stale, unknown-pool,
// reset-pending, failed-pivot, and interactive foreground-bypass checks.
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseAgyUsageJson } from "../src/store/quota.js";
import {
  evaluateQuotaAutopilot,
  resolveAutopilotBackgroundGate,
  saveQuotaAutopilotConfig,
} from "../src/store/quotaAutopilot.js";

// Both windows are known to apply in these fixtures. The configured floor defaults to 15%.
function check(short: number | null | undefined, weekly: number | undefined) {
  const dir = mkdtempSync(join(tmpdir(), "quota-window-"));
  try {
    const buckets = [
      { id: "gemini-5h", window: "5h", remaining_fraction: short },
      { id: "gemini-weekly", window: "weekly", remaining_fraction: weekly },
    ];
    const quota = parseAgyUsageJson(
      JSON.stringify({ command: { data: { groups: [{ name: "gemini", buckets }] } } }),
    );
    const decision = evaluateQuotaAutopilot({ quota, currentModelId: "gemini", dir });
    return { quota, decision };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("missing short fraction is not a full bucket", () => {
  const { quota } = check(undefined, 0.8);
  expect(quota.gemini?.fiveHour?.remainingFraction == null).toBe(true);
});

test("missing weekly fraction holds protected background work", () => {
  expect(check(0.8, undefined).decision.allowBackground).toBe(false);
});

test("explicit zero is preserved and holds background work", () => {
  const { quota, decision } = check(0, 0.8);
  expect(quota.gemini?.fiveHour?.remainingFraction).toBe(0);
  expect(decision.allowBackground).toBe(false);
});

test("a rounded 15% is not enough if the actual fraction is 0.1499", () => {
  expect(check(0.1499, 0.8).decision.allowBackground).toBe(false);
});

test("equality at both floors is allowed", () => {
  expect(check(0.15, 0.15).decision.allowBackground).toBe(true);
});

test("weekly window vetoes an ample short balance", () => {
  expect(check(0.8, 0.03).decision.allowBackground).toBe(false);
});

test("short window vetoes an ample weekly balance", () => {
  expect(check(0.03, 0.8).decision.allowBackground).toBe(false);
});

test("null is not a provider observation", () => {
  expect(check(null, 0.8).decision.allowBackground).toBe(false);
});

test("V07/V08/V09/V10: malformed, missing expected window, resetPending, and stale telemetry hold background", () => {
  const dir = mkdtempSync(join(tmpdir(), "quota-v07-"));
  try {
    const now = 1_750_000_000_000;
    const validQuota = parseAgyUsageJson(
      JSON.stringify({
        command: {
          data: {
            groups: [
              {
                name: "gemini",
                buckets: [
                  { id: "gemini-5h", window: "5h", remaining_fraction: 0.72 },
                  { id: "gemini-weekly", window: "weekly", remaining_fraction: 0.36 },
                ],
              },
            ],
          },
        },
      }),
      now,
    );

    // V09: resetPending holds
    const resetDecision = evaluateQuotaAutopilot({
      quota: validQuota,
      currentModelId: "gemini",
      dir,
      nowMs: now + 10_000,
      resetPending: true,
    });
    expect(resetDecision.allowBackground).toBe(false);
    expect(resetDecision.holdReason).toBe("hold:unknown");

    // V10: stale telemetry (> 2 minutes old) holds
    const staleDecision = evaluateQuotaAutopilot({
      quota: validQuota,
      currentModelId: "gemini",
      dir,
      nowMs: now + 180_000,
    });
    expect(staleDecision.allowBackground).toBe(false);
    expect(staleDecision.holdReason).toBe("hold:unknown");

    // V08: missing weekly window when dual-window is expected holds
    const singleWindowQuota = parseAgyUsageJson(
      JSON.stringify({
        command: {
          data: {
            groups: [
              {
                name: "gemini",
                buckets: [{ id: "gemini-5h", window: "5h", remaining_fraction: 0.72 }],
              },
            ],
          },
        },
      }),
      now,
    );
    const missingExpected = evaluateQuotaAutopilot({
      quota: singleWindowQuota,
      currentModelId: "gemini",
      dir,
      nowMs: now + 10_000,
      expectedWindows: ["5h", "weekly"],
    });
    expect(missingExpected.allowBackground).toBe(false);
    expect(missingExpected.holdReason).toBe("hold:unknown");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("unknown model pool holds protected background work", () => {
  const dir = mkdtempSync(join(tmpdir(), "quota-unknown-pool-"));
  try {
    const quota = parseAgyUsageJson(
      JSON.stringify({
        command: {
          data: {
            groups: [
              {
                name: "gemini",
                buckets: [
                  { id: "gemini-5h", window: "5h", remaining_fraction: 0.9 },
                  { id: "gemini-weekly", window: "weekly", remaining_fraction: 0.9 },
                ],
              },
            ],
          },
        },
      }),
    );
    const decision = evaluateQuotaAutopilot({
      quota,
      currentModelId: "mystery-vendor/custom-v1",
      dir,
    });
    expect(decision.activePool).toBe("unknown");
    expect(decision.allowBackground).toBe(false);
    expect(decision.holdReason).toBe("hold:unknown");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("V25: owner interactive turn bypasses background holds even with depleted or missing telemetry", () => {
  const dir = mkdtempSync(join(tmpdir(), "quota-interactive-"));
  try {
    const depleted = parseAgyUsageJson(
      JSON.stringify({
        command: {
          data: {
            groups: [
              {
                name: "gemini",
                buckets: [
                  { id: "gemini-5h", window: "5h", remaining_fraction: 0.01 },
                  { id: "gemini-weekly", window: "weekly", remaining_fraction: 0.01 },
                ],
              },
            ],
          },
        },
      }),
    );
    const d1 = evaluateQuotaAutopilot({
      quota: depleted,
      currentModelId: "gemini",
      dir,
      mode: "interactive",
    });
    expect(d1.allowInteractive).toBe(true);
    expect(d1.allowBackground).toBe(true);

    const d2 = evaluateQuotaAutopilot({
      quota: null,
      currentModelId: "mystery-vendor/custom-v1",
      dir,
      mode: "interactive",
    });
    expect(d2.allowInteractive).toBe(true);
    expect(d2.allowBackground).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("failed auto-pivot never announces success or allows background, and post-pivot low pool still holds", async () => {
  const dir = mkdtempSync(join(tmpdir(), "quota-pivot-"));
  try {
    saveQuotaAutopilotConfig({ autoPivotOnFloor: true, reserveFloorPct: 15 }, dir);
    const models = [
      { modelId: "gemini-2.5-pro", name: "Gemini 2.5 Pro" },
      { modelId: "claude-sonnet-4", name: "Claude Sonnet 4" },
    ];
    const quota = parseAgyUsageJson(
      JSON.stringify({
        command: {
          data: {
            groups: [
              {
                name: "gemini",
                buckets: [
                  { id: "gemini-5h", window: "5h", remaining_fraction: 0.05 },
                  { id: "gemini-weekly", window: "weekly", remaining_fraction: 0.8 },
                ],
              },
              {
                name: "claude",
                buckets: [
                  { id: "3p-5h", window: "5h", remaining_fraction: 0.9 },
                  { id: "3p-weekly", window: "weekly", remaining_fraction: 0.04 },
                ],
              },
            ],
          },
        },
      }),
    );

    // 1. Pivot RPC fails -> must hold and NOT report pivoted
    let activeModel = "gemini-2.5-pro";
    const failedGate = await resolveAutopilotBackgroundGate({
      quota,
      currentModelId: activeModel,
      models,
      dir,
      pivotModel: async () => ({ ok: false, message: "ACP rejected model switch" }),
      getSnapshot: () => ({ quota, currentModelId: activeModel, models }),
    });
    expect(failedGate.pivoted).toBe(false);
    expect(failedGate.allowBackground).toBe(false);
    expect(failedGate.pivotError).toContain("ACP rejected");
    expect(activeModel).toBe("gemini-2.5-pro");

    // 2. Pivot succeeds into a pool whose weekly balance is 4% -> re-check must still hold
    const lowTargetGate = await resolveAutopilotBackgroundGate({
      quota,
      currentModelId: activeModel,
      models,
      dir,
      pivotModel: async (hint) => {
        activeModel = hint ?? "claude-sonnet-4";
        return { ok: true, modelId: activeModel, message: "Switched" };
      },
      getSnapshot: () => ({ quota, currentModelId: activeModel, models }),
    });
    expect(lowTargetGate.pivoted).toBe(true);
    expect(lowTargetGate.allowBackground).toBe(false);
    expect(lowTargetGate.decision.holdReason).toBe("hold:weekly");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
