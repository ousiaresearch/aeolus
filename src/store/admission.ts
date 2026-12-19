import { randomUUID } from "node:crypto";
import {
  DEFAULT_ADMISSION_MARGIN_BPS,
  decideAdmissionVector,
  describeWeeklyBudgetHold,
  evaluateAdmissionVector,
  type AdmissionEvaluationDetail,
  type AdmissionMode,
  type AdmissionVectorInput,
  type AdmissionVerdict,
  type WindowPair,
} from "./admissionCore.js";
import { AEOLUS_DIR } from "./discovery.js";
import { resolveCapacityScopePaths } from "./profile.js";
import {
  classifyModelPoolStrict,
  getBucketRemainingBps,
  isFreshQuotaTimestamp,
  quotaResetDeadlineMs,
  readQuotaGroupWindows,
  type FirstPartyQuotaSnapshot,
} from "./quota.js";
import {
  DEFAULT_QUOTA_MAX_AGE_MS,
  evaluateQuotaAutopilot,
  loadQuotaAutopilotConfig,
} from "./quotaAutopilot.js";
import {
  getEffectiveReserveBps,
  getEffectiveWeeklyBudgetBps,
  loadReservationPolicy,
} from "./reservations.js";
import {
  getReserveRolloutPath,
  loadReserveRollout,
  recordRolloutCounter,
  recordSettledCostObservation,
  resolveRolloutPolicyForRoutine,
} from "./reserveRollout.js";
import { existsSync } from "node:fs";
import {
  RoutineCostStore,
  type CostRunOutcome,
  type InputSizeBand,
  type QuotaPoolId,
  type SettleSpendResult,
} from "./routineCost.js";

export {
  DEFAULT_ADMISSION_MARGIN_BPS,
  decideAdmissionVector,
  evaluateAdmissionVector,
  type AdmissionEvaluationDetail,
  type AdmissionMode,
  type AdmissionVectorInput,
  type AdmissionVerdict,
  type WindowPair,
};

export type BackgroundEntryPath =
  | "schedule"
  | "watch_triage"
  | "mission_step"
  | "proactive_presence"
  | "dream"
  | "dream_spark"
  | "flow_prompt"
  | "webhook_prompt"
  | "unknown";

export const KNOWN_BACKGROUND_ENTRY_PATHS = new Set<BackgroundEntryPath>([
  "schedule",
  "watch_triage",
  "mission_step",
  "proactive_presence",
  "dream",
  "dream_spark",
  "flow_prompt",
  "webhook_prompt",
]);

export interface AdmissionRequest {
  runId?: string;
  /** Parent run ID for nested child jobs — child costs are never double-booked against an active parent. */
  parentRunId?: string | null;
  routineId: string;
  routineRevision?: string;
  entryPath: BackgroundEntryPath | string;
  profileId?: string;
  capacityScope?: string;
  /** Profile directory for quota-autopilot.json (and default reservations/cost DB when baseDir/scope omitted). */
  dir?: string;
  /** Base directory for shared capacity scopes (defaults to `dir` when scope is omitted, else `~/.gemini/aeolus`). */
  baseDir?: string;
  modelId: string;
  effort?: string;
  inputSizeBand?: InputSizeBand;
  quota: FirstPartyQuotaSnapshot | null;
  mode?: AdmissionMode;
  /** Explicit conservative upper cost bound `[5hBps, weeklyBps]`. If omitted, uses learned RoutineCostStore estimate. */
  upperOverrideBps?: WindowPair<number | null>;
  /** Floor override `[5hBps, weeklyBps]`. Defaults to `quota-autopilot.json` reserveFloorPct. */
  floorOverrideBps?: WindowPair<number>;
  /** Reserve override `[5hBps, weeklyBps]`. Defaults to active timed reservation for the pool. */
  reserveOverrideBps?: WindowPair<number>;
  /** Weekly background budget override (bps). Defaults to reservation policy weekly budget. */
  weeklyBudgetOverrideBps?: number;
  marginBps?: WindowPair<number>;
  weekKey?: string;
  estop?: boolean;
  enabled?: boolean;
  unknownOutcome?: boolean;
  duplicate?: boolean;
  changeOnly?: boolean;
  changed?: boolean;
  cacheExpired?: boolean;
  resetPending?: boolean;
  nowMs?: number;
  maxQuotaAgeMs?: number;
  /** Observe new Reserve decisions without bypassing baseline safety checks. */
  shadowMode?: boolean;
}

export interface AdmissionLease {
  runId: string;
  parentRunId: string | null;
  scope: string;
  profileId: string;
  pool: QuotaPoolId | "unknown";
  dbPath: string;
  booked: boolean;
  /** Incomplete estimate; any known window cost is still committed. */
  observationOnly?: true;
  requirePairedObservation?: true;
  beforeFetchedAtMs?: number;
  maxQuotaAgeMs?: number;
  booked5hBps: number;
  rolloutPolicyDir?: string;
  bookedWeeklyBps: number;
  before5hBps: number | null;
  beforeWeeklyBps: number | null;
  beforeReset5h?: string;
  beforeResetWeekly?: string;
  weekKey: string;
  startedAtMs: number;
}

export interface AdmissionDecision {
  verdict: AdmissionVerdict;
  /** Whether the caller is permitted to execute the work, after baseline and rollout checks. */
  allow: boolean;
  /** True when the underlying policy verdict was a hold, even if shadowMode allowed pass-through. */
  shadowHeld?: boolean;
  reason: string;
  entryPath: string;
  pool: QuotaPoolId | "unknown";
  projectedRemainingBps: WindowPair<number | null>;
  effectiveTargetBps: WindowPair<number>;
  projectedWeeklySpentBps: number | null;
  lease?: AdmissionLease;
}

export interface GuardedExecutionResult<T> {
  executed: boolean;
  decision: AdmissionDecision;
  result?: T;
  settlement?: SettleSpendResult;
}

function resolveAdmissionStorage(req: Pick<AdmissionRequest, "dir" | "baseDir" | "capacityScope">): {
  scope: string;
  costDbPath: string;
  reservationStoreOpts: { dir?: string; scope?: string; baseDir?: string };
  policyDir: string;
} {
  const policyDir = req.dir ?? AEOLUS_DIR;
  if (req.capacityScope || req.baseDir) {
    const scopePaths = resolveCapacityScopePaths({
      scope: req.capacityScope ?? "default",
      baseDir: req.baseDir ?? policyDir,
    });
    return {
      scope: scopePaths.scope,
      costDbPath: scopePaths.costLedgerPath,
      reservationStoreOpts: {
        scope: scopePaths.scope,
        baseDir: req.baseDir ?? policyDir,
      },
      policyDir,
    };
  }
  const scopePaths = resolveCapacityScopePaths({
    scope: "default",
    baseDir: policyDir,
  });
  return {
    scope: "default",
    costDbPath: scopePaths.costLedgerPath,
    reservationStoreOpts: { dir: policyDir },
    policyDir,
  };
}

/**
 * Unified final launch-boundary admission check + atomic pending-spend reservation.
 *
 * Guarantees:
 * - Evaluates ESTOP, unknown outcome, duplicate, interactive/local bypass, change-only,
 *   stale/missing/resetPending telemetry, dual-window bounds (5h & weekly), and weekly cap
 *   using the exact canonical decision function (`V01–V30`).
 * - Holds unknown billable entry paths and unknown model pools while protection is active.
 * - Atomically reads pending commitments and books new pending cost inside one SQLite
 *   `BEGIN IMMEDIATE` transaction (never holding DB locks around provider calls!).
 * - Prevents child double-booking when `parentRunId` is already booked in the cost ledger.
 */
export function admitBackgroundWork(req: AdmissionRequest): AdmissionDecision {
  const nowMs = req.nowMs ?? Date.now();
  const mode: AdmissionMode = req.mode ?? "background";
  const runId = req.runId ?? `adm_${randomUUID().slice(0, 12)}`;
  const parentRunId = req.parentRunId ?? null;
  const profileId = (req.profileId ?? "default").trim() || "default";
  const storage = resolveAdmissionStorage(req);

  const autopilotCfg = loadQuotaAutopilotConfig(storage.policyDir);
  const policy = loadReservationPolicy(storage.reservationStoreOpts, true);
  const pool = classifyModelPoolStrict(req.modelId ?? "");
  const estop = req.estop === true;
  const enabled = req.enabled ?? true;

  const defaultFloorBps: WindowPair<number> = autopilotCfg.enabled && autopilotCfg.pauseBackgroundBelowFloor
    ? [autopilotCfg.reserveFloorPct * 100, autopilotCfg.reserveFloorPct * 100]
    : [0, 0];
  const floorBps: WindowPair<number> = [
    Math.max(defaultFloorBps[0], req.floorOverrideBps?.[0] ?? 0),
    Math.max(defaultFloorBps[1], req.floorOverrideBps?.[1] ?? 0),
  ];
  const reserveBps: WindowPair<number> =
    req.reserveOverrideBps ??
    (pool === "unknown" ? [0, 0] : getEffectiveReserveBps(policy, pool, nowMs));
  const weeklyBudgetBps =
    req.weeklyBudgetOverrideBps ??
    (pool === "unknown" ? Number.POSITIVE_INFINITY : getEffectiveWeeklyBudgetBps(policy, pool));
  const marginBps: WindowPair<number> = req.marginBps ?? DEFAULT_ADMISSION_MARGIN_BPS;

  // Honor persisted reserve-rollout.json when present & active (shadow -> routine_opt_in -> scope_opt_in)
  const hasRolloutFile = existsSync(getReserveRolloutPath(storage.policyDir));
  const rolloutState = hasRolloutFile ? loadReserveRollout(storage.policyDir) : null;
  const rolloutActive = Boolean(rolloutState && rolloutState.stage !== "disabled");
  const resolvedShadow =
    req.shadowMode !== undefined
      ? req.shadowMode
      : rolloutState && rolloutActive
        ? resolveRolloutPolicyForRoutine(rolloutState, {
            routineId: req.routineId,
            scope: storage.scope,
          }).shadowMode
        : false;
  // An unclassified model must not turn an explicit target/cap into "no policy".
  const unspecifiedPoolProtection = pool === "unknown" && (["gemini", "third_party"] as const).some((candidate) =>
    getEffectiveReserveBps(policy, candidate, nowMs).some((target) => target > 0) ||
    Number.isFinite(getEffectiveWeeklyBudgetBps(policy, candidate)));
  const enhancedProtection = rolloutActive || resolvedShadow || unspecifiedPoolProtection ||
    reserveBps.some((target) => target > 0) || Number.isFinite(weeklyBudgetBps) ||
    req.upperOverrideBps !== undefined || req.floorOverrideBps !== undefined;
  const legacyProtection = autopilotCfg.enabled && autopilotCfg.pauseBackgroundBelowFloor;
  const protectionOn = enhancedProtection || legacyProtection;
  const recordDecisionCounter = (decision: AdmissionDecision): AdmissionDecision => {
    if (rolloutActive) {
      try {
        recordRolloutCounter(
          {
            totalEvaluations: 1,
            admitted: decision.verdict === "run" ? 1 : 0,
            shadowHolds: decision.shadowHeld ? 1 : 0,
            enforcedHolds: !decision.allow && decision.verdict.startsWith("hold:") ? 1 : 0,
            uncertainCount: decision.verdict === "reconcile" ? 1 : 0,
            duplicatePrevented: decision.verdict === "skip:duplicate" ? 1 : 0,
          },
          storage.policyDir,
          nowMs,
        );
      } catch {
        // non-fatal counter update
      }
    }
    return decision;
  };

  // Quick-path non-booking evaluations (stop, reconcile, duplicate, interactive, local, change-only skip)
  if (estop || !enabled) {
    return {
      verdict: "stop",
      allow: false,
      reason: estop ? "Stopped by emergency stop (ESTOP)." : "Routine or policy is disabled.",
      entryPath: req.entryPath,
      pool,
      projectedRemainingBps: [null, null],
      effectiveTargetBps: [Math.max(floorBps[0], reserveBps[0]), Math.max(floorBps[1], reserveBps[1])],
      projectedWeeklySpentBps: null,
    };
  }
  if (req.unknownOutcome) {
    return recordDecisionCounter({
      verdict: "reconcile",
      allow: false,
      reason: "Previous run has an uncertain outcome; reconcile before retrying.",
      entryPath: req.entryPath,
      pool,
      projectedRemainingBps: [null, null],
      effectiveTargetBps: [Math.max(floorBps[0], reserveBps[0]), Math.max(floorBps[1], reserveBps[1])],
      projectedWeeklySpentBps: null,
    });
  }
  if (req.duplicate) {
    return recordDecisionCounter({
      verdict: "skip:duplicate",
      allow: false,
      reason: "Occurrence was already claimed or completed.",
      entryPath: req.entryPath,
      pool,
      projectedRemainingBps: [null, null],
      effectiveTargetBps: [Math.max(floorBps[0], reserveBps[0]), Math.max(floorBps[1], reserveBps[1])],
      projectedWeeklySpentBps: null,
    });
  }
  if (mode === "interactive") {
    return {
      verdict: "run:interactive",
      allow: true,
      reason: "Interactive owner turn bypasses background quota holds.",
      entryPath: req.entryPath,
      pool,
      projectedRemainingBps: [null, null],
      effectiveTargetBps: [0, 0],
      projectedWeeklySpentBps: null,
    };
  }
  if (req.changeOnly) {
    if (req.cacheExpired) {
      return {
        verdict: "refresh:inputs",
        allow: false,
        reason: "Change-only input cache expired; refresh inputs before deciding.",
        entryPath: req.entryPath,
        pool,
        projectedRemainingBps: [null, null],
        effectiveTargetBps: [Math.max(floorBps[0], reserveBps[0]), Math.max(floorBps[1], reserveBps[1])],
        projectedWeeklySpentBps: null,
      };
    }
    if (req.changed === false) {
      return {
        verdict: "skip:unchanged",
        allow: false,
        reason: "No input changes detected; skipping inference.",
        entryPath: req.entryPath,
        pool,
        projectedRemainingBps: [null, null],
        effectiveTargetBps: [Math.max(floorBps[0], reserveBps[0]), Math.max(floorBps[1], reserveBps[1])],
        projectedWeeklySpentBps: null,
      };
    }
  }
  if (mode === "local") {
    return {
      verdict: "run:local",
      allow: true,
      reason: "Proven local non-inference action runs without provider quota.",
      entryPath: req.entryPath,
      pool,
      projectedRemainingBps: [null, null],
      effectiveTargetBps: [0, 0],
      projectedWeeklySpentBps: null,
    };
  }

  if (policy.unreadable) {
    return recordDecisionCounter({
      verdict: "hold:unknown",
      allow: false,
      reason: "Held: the reservation policy is unreadable. Repair or explicitly replace it before running background work.",
      entryPath: req.entryPath,
      pool,
      projectedRemainingBps: [null, null],
      effectiveTargetBps: floorBps,
      projectedWeeklySpentBps: null,
    });
  }

  // Unknown billable path or unknown pool MUST wait while protection is active
  const entryPathKnown = KNOWN_BACKGROUND_ENTRY_PATHS.has(req.entryPath as BackgroundEntryPath);
  if ((!entryPathKnown || pool === "unknown") && protectionOn) {
    const detail = !entryPathKnown
      ? `Held: unknown billable background path "${req.entryPath}" while quota protection is active.`
      : `Held: unknown model pool for "${req.modelId}" while quota protection is active.`;
    return recordDecisionCounter({
      verdict: "hold:unknown",
      allow: false,
      reason: detail,
      entryPath: req.entryPath,
      pool,
      projectedRemainingBps: [null, null],
      effectiveTargetBps: [Math.max(floorBps[0], reserveBps[0]), Math.max(floorBps[1], reserveBps[1])],
      projectedWeeklySpentBps: null,
    });
  }

  // Extract validated dual-window balances and freshness
  const maxAgeMs = req.maxQuotaAgeMs ?? DEFAULT_QUOTA_MAX_AGE_MS;
  const quota = req.quota;
  const stale = quota != null && !isFreshQuotaTimestamp(quota.fetchedAt, nowMs, maxAgeMs);
  const poolGroup = quota && !quota.error ? (pool === "gemini" ? quota.gemini : quota.thirdParty) : undefined;
  const windows = readQuotaGroupWindows(poolGroup);
  const rem5h = getBucketRemainingBps(windows.fiveHour);
  const remWeekly = getBucketRemainingBps(windows.weekly);
  const dataOK = windows.valid && rem5h !== null && remWeekly !== null;
  const reset5h = windows.fiveHour?.resetTime;
  const resetWeekly = windows.weekly?.resetTime;
  const resetPending = Boolean(req.resetPending || nowMs >= windows.resetAt);
  const weekKey = req.weekKey ?? resetWeekly ?? "current-week";

  // With staged policy disabled and no explicit Reserve controls, keep the existing
  // floor semantics (including valid single-window pools) without requiring a price.
  if (!enhancedProtection) {
    const baseline = legacyProtection ? evaluateQuotaAutopilot({
      quota, currentModelId: req.modelId, dir: storage.policyDir, nowMs, maxAgeMs, resetPending,
    }) : null;
    const verdict = legacyProtection && stale ? "hold:unknown"
      : baseline && !baseline.allowBackground ? baseline.holdReason ?? "hold:unknown" : "run";
    return {
      verdict,
      allow: verdict === "run",
      reason: verdict === "run" ? (legacyProtection ? "Admitted by the background quota floor." : "Background quota protection is disabled.")
        : baseline?.reason ?? "Held: quota telemetry unavailable or invalid.",
      entryPath: req.entryPath,
      pool,
      projectedRemainingBps: [null, null],
      effectiveTargetBps: floorBps,
      projectedWeeklySpentBps: null,
    };
  }

  const store = new RoutineCostStore(storage.costDbPath);
  try {
    return store.runAtomic<AdmissionDecision>(() => {
      const observedAt = dataOK && !stale && !resetPending ? quota?.fetchedAt : undefined;
      const selection = {
        scope: storage.scope,
        pool: pool as QuotaPoolId,
        weekKey: req.weekKey,
        nowMs,
        currentFiveHourWindow: observedAt === undefined ? undefined : { resetAtMs: windows.reset5hAt, fetchedAtMs: observedAt },
        currentWeeklyWindow: observedAt === undefined ? undefined : { resetAtMs: windows.resetWeeklyAt, fetchedAtMs: observedAt },
      };
      store.recordWindowObservationsInTx(selection.scope, selection.pool, selection);
      const totals = store.getScopeAggregateTotals(selection);

      const parentAlreadyBooked = Boolean(parentRunId && store.hasBookedRun(parentRunId));

      let upper: WindowPair<number | null>;
      if (parentAlreadyBooked) {
        // Child inherits parent's booked envelope; never double-book child costs
        upper = [0, 0];
      } else if (req.upperOverrideBps) {
        upper = req.upperOverrideBps;
      } else {
        const est = store.getEstimate({
          scope: storage.scope,
          routineId: req.routineId,
          routineRevision: req.routineRevision ?? "v1",
          pool: pool as QuotaPoolId,
          effectiveModel: req.modelId,
          effort: req.effort ?? "default",
          inputSizeBand: req.inputSizeBand ?? "medium",
        });
        upper =
          est.status === "ready"
            ? [est.upper5hBps, est.upperWeeklyBps]
            : [null, null];
      }

      const vector: AdmissionVectorInput = {
        remaining: [rem5h, remWeekly],
        floor: floorBps,
        reserve: reserveBps,
        committed: [totals.committed5hBps, totals.committedWeeklyBps],
        upper,
        margin: marginBps,
        weeklyBudget: weeklyBudgetBps,
        weeklySpent: totals.weeklySpentBps,
        weeklyPromised: totals.committedWeeklyBps,
        stale,
        resetPending,
        estop,
        mode,
        dataOK,
        unknownOutcome: req.unknownOutcome ?? false,
        duplicate: req.duplicate ?? false,
        changed: req.changed ?? true,
        changeOnly: req.changeOnly ?? false,
        cacheExpired: req.cacheExpired ?? false,
        enabled,
      };
      let detail = evaluateAdmissionVector(vector);
      const estimateMissing = upper.some((cost) => cost === null) &&
        upper.every((cost) => cost === null || (Number.isFinite(cost) && cost >= 0));
      let shadowHeld = false;
      if (resolvedShadow && detail.verdict.startsWith("hold:")) {
        // Shadow may relax new reserve/estimate checks, not the legacy floor or telemetry.
        // A zero in this floor-only comparison is not an estimate or a booked commitment.
        const baseline = evaluateAdmissionVector({
          ...vector, reserve: [0, 0], committed: [0, 0], upper: [0, 0], margin: [0, 0],
          weeklyBudget: Number.POSITIVE_INFINITY,
        });
        if (!baseline.allow) {
          detail = baseline;
        } else if (detail.verdict === "hold:5h" || detail.verdict === "hold:weekly" ||
          (detail.verdict === "hold:unknown" && estimateMissing)) {
          // Recheck the weekly cap without the balance veto that shadow is bypassing.
          // Missing weekly cost may only pass when no cap is in force.
          const projected = detail.projectedWeeklySpentBps;
          if (!Number.isFinite(weeklyBudgetBps) || (projected !== null && projected <= weeklyBudgetBps)) {
            shadowHeld = true;
          } else if (projected !== null) {
            detail = { ...detail, verdict: "hold:budget", reason: describeWeeklyBudgetHold(projected, weeklyBudgetBps) };
          }
        }
      }

      if (detail.verdict !== "run" && !shadowHeld) {
        return recordDecisionCounter({
          verdict: detail.verdict,
          allow: false,
          reason: detail.reason,
          entryPath: req.entryPath,
          pool,
          projectedRemainingBps: detail.projectedRemainingBps,
          effectiveTargetBps: detail.effectiveTargetBps,
          projectedWeeklySpentBps: detail.projectedWeeklySpentBps,
        });
      }

      const observationOnly = shadowHeld && estimateMissing;
      const booked5h = upper[0] ?? 0;
      const bookedWeekly = upper[1] ?? 0;
      const insert = store.insertPendingSpendInTx({
        runId,
        scope: storage.scope,
        profile: profileId,
        routineId: req.routineId,
        routineRevision: req.routineRevision ?? "v1",
        pool: pool as QuotaPoolId,
        effectiveModel: req.modelId,
        effort: req.effort ?? "default",
        inputSizeBand: req.inputSizeBand ?? "medium",
        parentRunId,
        weekKey,
        estimated5hBps: booked5h,
        estimatedWeeklyBps: bookedWeekly,
        observationOnly,
        before5hBps: rem5h,
        beforeWeeklyBps: remWeekly,
        beforeReset5h: reset5h,
        beforeResetWeekly: resetWeekly,
        startedAtMs: nowMs,
      });

      if (insert.duplicate) {
        return {
          verdict: "skip:duplicate",
          allow: false,
          reason: `Run "${runId}" was already booked in capacity scope "${storage.scope}".`,
          entryPath: req.entryPath,
          pool,
          projectedRemainingBps: detail.projectedRemainingBps,
          effectiveTargetBps: detail.effectiveTargetBps,
          projectedWeeklySpentBps: detail.projectedWeeklySpentBps,
        };
      }

      return recordDecisionCounter({
        verdict: detail.verdict,
        allow: true,
        shadowHeld: shadowHeld || undefined,
        reason: detail.reason,
        entryPath: req.entryPath,
        pool,
        projectedRemainingBps: detail.projectedRemainingBps,
        effectiveTargetBps: detail.effectiveTargetBps,
        projectedWeeklySpentBps: detail.projectedWeeklySpentBps,
        lease: {
          runId,
          parentRunId,
          scope: storage.scope,
          profileId,
          pool: pool as QuotaPoolId,
          dbPath: storage.costDbPath,
          booked: !observationOnly || booked5h > 0 || bookedWeekly > 0,
          observationOnly: observationOnly || undefined,
          requirePairedObservation: shadowHeld || undefined,
          beforeFetchedAtMs: quota?.fetchedAt,
          maxQuotaAgeMs: maxAgeMs,
          rolloutPolicyDir: rolloutActive ? storage.policyDir : undefined,
          booked5hBps: parentAlreadyBooked ? 0 : booked5h,
          bookedWeeklyBps: parentAlreadyBooked ? 0 : bookedWeekly,
          before5hBps: rem5h,
          beforeWeeklyBps: remWeekly,
          beforeReset5h: reset5h,
          beforeResetWeekly: resetWeekly,
          weekKey,
          startedAtMs: nowMs,
        },
      });
    });
  } finally {
    store.close();
  }
}

/**
 * Settles an active admission lease after execution finishes, replacing its pending
 * commitment with observed spend in a single SQLite transaction.
 */
export function settleAdmissionLease(
  lease: AdmissionLease,
  opts: {
    outcome: CostRunOutcome;
    postQuota?: FirstPartyQuotaSnapshot | null;
    stale?: boolean;
    overlappingActivity?: boolean;
    localNoModel?: boolean;
    finishedAtMs?: number;
  },
): SettleSpendResult {
  if ((!lease.booked && !lease.observationOnly) || lease.pool === "unknown") {
    return { settled: false, reason: "not_found" };
  }
  const poolGroup =
    opts.postQuota && !opts.postQuota.error
      ? lease.pool === "gemini"
        ? opts.postQuota.gemini
        : opts.postQuota.thirdParty
      : undefined;
  const windows = readQuotaGroupWindows(poolGroup);
  const after5hBps = windows.valid ? getBucketRemainingBps(windows.fiveHour) : null;
  const afterWeeklyBps = windows.valid ? getBucketRemainingBps(windows.weekly) : null;
  const afterFetchedAt = opts.postQuota?.fetchedAt;
  const beforeFetchedAt = lease.beforeFetchedAtMs;
  const paired = beforeFetchedAt !== undefined &&
    isFreshQuotaTimestamp(afterFetchedAt, Date.now(), lease.maxQuotaAgeMs ?? DEFAULT_QUOTA_MAX_AGE_MS) &&
    afterFetchedAt > beforeFetchedAt && afterFetchedAt > lease.startedAtMs &&
    (opts.finishedAtMs === undefined || afterFetchedAt >= opts.finishedAtMs);
  const hasResetEvidence = paired &&
    [lease.beforeReset5h, lease.beforeResetWeekly].every((reset) => reset && quotaResetDeadlineMs(reset) > beforeFetchedAt) &&
    [windows.fiveHour?.resetTime, windows.weekly?.resetTime].every((reset) => reset && quotaResetDeadlineMs(reset) > afterFetchedAt);
  const measurePair = Boolean(lease.observationOnly || lease.requirePairedObservation || lease.rolloutPolicyDir);

  const store = new RoutineCostStore(lease.dbPath);
  try {
    const result = store.settleRunSpend({
      runId: lease.runId,
      outcome: opts.outcome,
      after5hBps,
      afterWeeklyBps,
      afterReset5h: windows.fiveHour?.resetTime,
      afterResetWeekly: windows.weekly?.resetTime,
      stale: opts.stale || (measurePair && !paired),
      incompleteWindowEvidence: measurePair && !hasResetEvidence,
      overlappingActivity: opts.overlappingActivity,
      observationInterval: measurePair && paired ? [beforeFetchedAt, afterFetchedAt] : undefined,
      localNoModel: opts.localNoModel,
      finishedAtMs: opts.finishedAtMs,
    });
    if (lease.rolloutPolicyDir && hasResetEvidence && !opts.localNoModel && opts.outcome === "completed" &&
      result.settled && result.sampleClass === "clean") {
      try {
        recordSettledCostObservation(lease.scope, lease.rolloutPolicyDir);
      } catch {
        // The measurement is settled; missing rollout evidence fails the gate closed.
      }
    }
    return result;
  } finally {
    store.close();
  }
}

export function abortAdmissionLease(lease: AdmissionLease): boolean {
  if (!lease.booked && !lease.observationOnly) return false;
  const store = new RoutineCostStore(lease.dbPath);
  try {
    return store.abortUnstartedCommitment(lease.runId);
  } finally {
    store.close();
  }
}

/**
 * Mid-run checkpoint gate (e.g., before starting the next step of a multi-step mission).
 * Stops immediately if ESTOP fired or if fresh quota/policy no longer admits the next step.
 */
export function checkCheckpointAdmission(opts: {
  request: AdmissionRequest;
  freshQuota: FirstPartyQuotaSnapshot | null;
  estop: boolean;
  nowMs?: number;
}): AdmissionDecision {
  return admitBackgroundWork({
    ...opts.request,
    runId: `${opts.request.runId ?? "chk"}_${randomUUID().slice(0, 6)}`,
    quota: opts.freshQuota,
    estop: opts.estop,
    nowMs: opts.nowMs ?? Date.now(),
  });
}

/**
 * Enforces the unified admission gate at the final launch boundary.
 * Disallowed decisions never invoke the executor. Allowed shadow holds get an observation
 * lease, not a commitment. Both types of lease are settled after execution.
 */
export async function runGuardedBackgroundWork<T>(
  req: AdmissionRequest,
  execute: (lease?: AdmissionLease) => Promise<{
    result: T;
    outcome?: CostRunOutcome;
    postQuota?: FirstPartyQuotaSnapshot | null;
    overlappingActivity?: boolean;
  }>,
): Promise<GuardedExecutionResult<T>> {
  const decision = admitBackgroundWork(req);
  if (!decision.allow) {
    return { executed: false, decision };
  }

  let execOut:
    | {
        result: T;
        outcome?: CostRunOutcome;
        postQuota?: FirstPartyQuotaSnapshot | null;
        overlappingActivity?: boolean;
      }
    | undefined;
  let settlement: SettleSpendResult | undefined;
  let threw = false;

  try {
    execOut = await execute(decision.lease);
  } catch (err) {
    threw = true;
    if (decision.lease) {
      settlement = settleAdmissionLease(decision.lease, {
        outcome: "failed",
        postQuota: null,
        stale: true,
      });
    }
    throw err;
  } finally {
    if (!threw && decision.lease) {
      settlement = settleAdmissionLease(decision.lease, {
        outcome: execOut?.outcome ?? "completed",
        postQuota: execOut?.postQuota ?? null,
        overlappingActivity: execOut?.overlappingActivity,
        localNoModel: decision.verdict === "run:local",
      });
    }
  }

  return {
    executed: true,
    decision,
    result: execOut?.result,
    settlement,
  };
}

// ── D02 Opt-In Expiring Capacity Backlog Admission ──────────────────────────

export interface SavedBacklogTask {
  id: string;
  title: string;
  /** Must be explicitly opted in per task (never an unrestricted queue). */
  optInExpiringCapacity: boolean;
  /** Estimated duration to reach a safe checkpoint, in ms. */
  estimatedCheckpointDurationMs: number;
  upperBps: WindowPair<number>;
}

export interface ExpiringBacklogAdmissionInput {
  /** Master opt-in flag — OFF by default. */
  enabled: boolean;
  tasks: ReadonlyArray<SavedBacklogTask>;
  /** True when the owner is actively interacting in foreground — stops next backlog step immediately. */
  foregroundActive: boolean;
  /** Observed provider 5h reset timestamp in epoch ms (MUST be freshly observed, NEVER predicted). */
  observedFiveHourResetAtMs: number | null;
  /** True ONLY when reset timestamp came from fresh observed provider telemetry (not a predicted clock). */
  resetEvidenceFresh: boolean;
  /** Current timestamp in epoch ms. */
  nowMs: number;
  /** Maximum lead window before reset where expiring short capacity may be considered (default 45m). */
  nearResetWindowMs?: number;
  /** Safety buffer before reset or protected session start (default 5m). */
  checkpointMarginMs?: number;
  /** Optional next upcoming protected reservation start in epoch ms — no work crosses it unexamined. */
  nextProtectedStartAtMs?: number | null;
  /** Active reserve target stays intact even near reset! */
  admissionTemplate: Omit<AdmissionRequest, "routineId" | "entryPath" | "upperOverrideBps" | "nowMs">;
}

export interface ExpiringBacklogDecision {
  admit: boolean;
  selectedTask: SavedBacklogTask | null;
  verdict: AdmissionVerdict | "skip:disabled" | "skip:empty" | "hold:foreground" | "hold:reset_evidence" | "hold:window_crossing";
  reason: string;
  admissionDecision?: AdmissionDecision;
}

/**
 * Evaluates whether ONE explicitly opted-in saved backlog task may use expiring short-window
 * capacity without violating weekly capacity, active reserves, foreground priority, or
 * protected session boundaries (D02).
 */
export function evaluateExpiringBacklogAdmission(
  input: ExpiringBacklogAdmissionInput,
): ExpiringBacklogDecision {
  if (!input.enabled) {
    return {
      admit: false,
      selectedTask: null,
      verdict: "skip:disabled",
      reason: "Expiring-capacity backlog is off by default.",
    };
  }
  if (input.foregroundActive) {
    return {
      admit: false,
      selectedTask: null,
      verdict: "hold:foreground",
      reason: "Owner foreground activity detected; stopping next backlog step immediately.",
    };
  }
  const eligible = input.tasks.filter((t) => t.optInExpiringCapacity);
  if (eligible.length === 0) {
    return {
      admit: false,
      selectedTask: null,
      verdict: "skip:empty",
      reason: "Saved opt-in backlog is empty; launching nothing.",
    };
  }
  if (!input.resetEvidenceFresh || input.observedFiveHourResetAtMs === null) {
    return {
      admit: false,
      selectedTask: null,
      verdict: "hold:reset_evidence",
      reason: "Missing fresh observed reset evidence (predicted resets are never treated as observed).",
    };
  }

  const nearWindowMs = input.nearResetWindowMs ?? 45 * 60_000;
  const marginMs = input.checkpointMarginMs ?? 5 * 60_000;
  const timeUntilReset = input.observedFiveHourResetAtMs - input.nowMs;
  if (timeUntilReset <= 0 || timeUntilReset > nearWindowMs) {
    return {
      admit: false,
      selectedTask: null,
      verdict: "hold:reset_evidence",
      reason: "Short window is not in the verified near-reset window.",
    };
  }

  for (const task of eligible) {
    const finishAtMs = input.nowMs + task.estimatedCheckpointDurationMs + marginMs;
    if (finishAtMs > input.observedFiveHourResetAtMs) {
      continue;
    }
    if (
      typeof input.nextProtectedStartAtMs === "number" &&
      input.nextProtectedStartAtMs > input.nowMs &&
      finishAtMs > input.nextProtectedStartAtMs
    ) {
      return {
        admit: false,
        selectedTask: null,
        verdict: "hold:window_crossing",
        reason: `Task "${task.title}" would cross protected session start without re-examination; held.`,
      };
    }

    // Enforce full unified admission (keeps active reserve targets AND weekly/budget bounds intact!)
    const adm = admitBackgroundWork({
      ...input.admissionTemplate,
      routineId: `backlog:${task.id}`,
      entryPath: "mission_step",
      upperOverrideBps: task.upperBps,
      nowMs: input.nowMs,
    });
    if (!adm.allow) {
      return {
        admit: false,
        selectedTask: null,
        verdict: adm.verdict,
        reason: `Backlog task "${task.title}" held: ${adm.reason}`,
        admissionDecision: adm,
      };
    }
    return {
      admit: true,
      selectedTask: task,
      verdict: adm.verdict,
      reason: `Admitted opt-in backlog task "${task.title}" within expiring 5h window and weekly/reserve bounds.`,
      admissionDecision: adm,
    };
  }

  return {
    admit: false,
    selectedTask: null,
    verdict: "hold:window_crossing",
    reason: "No opt-in backlog task has enough time to checkpoint safely before reset.",
  };
}
