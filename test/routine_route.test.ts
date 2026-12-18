import { describe, expect, test } from "bun:test";
import {
  evaluateLowerCostRouteTrial,
  verifyEffectiveRouteBeforeLaunch,
  type MatchedRouteObservation,
} from "../src/store/quotaAutopilot.js";

describe("D01 · Opt-in lower-cost route trial", () => {
  const baseline = { modelId: "gemini-3-pro", effort: "medium" as const, pool: "gemini" as const };
  const candidate = { modelId: "gemini-3-flash", effort: "low" as const, pool: "gemini" as const };
  const permitted = ["gemini-3-pro", "gemini-3-flash"];

  const makeObs = (
    costs: Array<[number, number, boolean, number]>,
  ): MatchedRouteObservation[] =>
    costs.map(([c5, cw, ok, retries], i) => ({
      taskId: `t-${i + 1}`,
      completed: ok,
      totalCost5hBps: c5,
      totalCostWeeklyBps: cw,
      retries,
    }));

  test("keeps previous route when opt-in is off, sample size is uncertain, completion drops, or retries erase savings", () => {
    const baseObs = makeObs([
      [600, 200, true, 0],
      [600, 200, true, 0],
      [600, 200, true, 0],
      [600, 200, true, 0],
      [600, 200, true, 0],
    ]);
    const cheaperObs = makeObs([
      [250, 90, true, 0],
      [250, 90, true, 0],
      [250, 90, true, 0],
      [250, 90, true, 0],
      [250, 90, true, 0],
    ]);

    // 1. Off by default -> keeps baseline & preserves foreground model
    const off = evaluateLowerCostRouteTrial({
      optIn: false,
      routineClass: "digest",
      ownerForegroundModelId: "claude-opus-4-6",
      permittedModelIds: permitted,
      baseline,
      candidate,
      baselineObservations: baseObs,
      candidateObservations: cheaperObs,
    });
    expect(off.adoptCandidate).toBe(false);
    expect(off.selectedRoute).toEqual(baseline);
    expect(off.ownerForegroundModelId).toBe("claude-opus-4-6");

    // 2. Uncertain (<5 matched tasks) -> keeps baseline
    const uncertain = evaluateLowerCostRouteTrial({
      optIn: true,
      routineClass: "digest",
      ownerForegroundModelId: "claude-opus-4-6",
      permittedModelIds: permitted,
      baseline,
      candidate,
      baselineObservations: baseObs.slice(0, 3),
      candidateObservations: cheaperObs.slice(0, 3),
    });
    expect(uncertain.adoptCandidate).toBe(false);

    // 3. Lower completion rate -> keeps baseline
    const lowerCompletion = evaluateLowerCostRouteTrial({
      optIn: true,
      routineClass: "digest",
      ownerForegroundModelId: "claude-opus-4-6",
      permittedModelIds: permitted,
      baseline,
      candidate,
      baselineObservations: baseObs,
      candidateObservations: makeObs([
        [250, 90, true, 0],
        [250, 90, false, 2],
        [250, 90, true, 0],
        [250, 90, true, 0],
        [250, 90, true, 0],
      ]),
    });
    expect(lowerCompletion.adoptCandidate).toBe(false);

    // 4. Retries erase cost savings (candidate total cost with retries >= baseline) -> keeps baseline
    const retriesExpensive = evaluateLowerCostRouteTrial({
      optIn: true,
      routineClass: "digest",
      ownerForegroundModelId: "claude-opus-4-6",
      permittedModelIds: permitted,
      baseline,
      candidate,
      baselineObservations: baseObs,
      candidateObservations: makeObs([
        [650, 220, true, 2],
        [650, 220, true, 2],
        [650, 220, true, 2],
        [650, 220, true, 2],
        [650, 220, true, 2],
      ]),
    });
    expect(retriesExpensive.adoptCandidate).toBe(false);

    // 5. Matched tasks with equal completion and lower total cost after retries -> adopts candidate WITHOUT rewriting foreground model
    const adopted = evaluateLowerCostRouteTrial({
      optIn: true,
      routineClass: "digest",
      ownerForegroundModelId: "claude-opus-4-6",
      permittedModelIds: permitted,
      baseline,
      candidate,
      baselineObservations: baseObs,
      candidateObservations: cheaperObs,
      escalationCapWeeklyBps: 200,
    });
    expect(adopted.adoptCandidate).toBe(true);
    expect(adopted.selectedRoute).toEqual(candidate);
    expect(adopted.ownerForegroundModelId).toBe("claude-opus-4-6");
  });

  test("rechecks effective model and pool right before launch", () => {
    expect(
      verifyEffectiveRouteBeforeLaunch({
        expectedModelId: "gemini-3-flash",
        expectedPool: "gemini",
        effectiveModelId: "gemini-3-flash",
      }).ok,
    ).toBe(true);

    // Silent fallback to another pool or unknown model is caught and rejected
    expect(
      verifyEffectiveRouteBeforeLaunch({
        expectedModelId: "gemini-3-flash",
        expectedPool: "gemini",
        effectiveModelId: "claude-sonnet-4-6",
      }).ok,
    ).toBe(false);

    expect(
      verifyEffectiveRouteBeforeLaunch({
        expectedModelId: "gemini-3-flash",
        expectedPool: "gemini",
        effectiveModelId: "mystery-model-9",
      }).ok,
    ).toBe(false);
  });
});
