import { randomUUID } from "node:crypto";
import {
  DEFAULT_ADMISSION_MARGIN_BPS,
  decideAdmissionVector,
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
  type FirstPartyQuotaSnapshot,
} from "./quota.js";
import {
  DEFAULT_QUOTA_MAX_AGE_MS,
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
  /** When true, evaluate & record decision without blocking execution (B06 shadow rollout). */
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
  booked5hBps: number;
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
  /** Whether the caller is permitted to execute the work (respects shadowMode for non-ESTOP holds). */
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

function isProtectionEnabled(req: AdmissionRequest, autopilotEnabled: boolean, reserveBps: WindowPair<number>, weeklyBudgetBps: number): boolean {
  if (req.mode === "interactive" || req.mode === "local") return false;
  return (
    autopilotEnabled ||
    reserveBps[0] > 0 ||
    reserveBps[1] > 0 ||
    Number.isFinite(weeklyBudgetBps)
  );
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
  const policy = loadReservationPolicy(storage.reservationStoreOpts);
  const pool = classifyModelPoolStrict(req.modelId ?? "");
  const estop = req.estop === true;
  const enabled = req.enabled ?? true;

  const defaultFloorBps: WindowPair<number> = autopilotCfg.enabled && autopilotCfg.pauseBackgroundBelowFloor
    ? [autopilotCfg.reserveFloorPct * 100, autopilotCfg.reserveFloorPct * 100]
    : [0, 0];
  const floorBps: WindowPair<number> = req.floorOverrideBps ?? defaultFloorBps;
  const reserveBps: WindowPair<number> =
    req.reserveOverrideBps ??
    (pool === "unknown" ? [0, 0] : getEffectiveReserveBps(policy, pool, nowMs));
  const weeklyBudgetBps =
    req.weeklyBudgetOverrideBps ??
    (pool === "unknown" ? Number.POSITIVE_INFINITY : getEffectiveWeeklyBudgetBps(policy, pool));
  const marginBps: WindowPair<number> = req.marginBps ?? DEFAULT_ADMISSION_MARGIN_BPS;
  const protectionOn = isProtectionEnabled(req, autopilotCfg.enabled, reserveBps, weeklyBudgetBps);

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

  // Unknown billable path or unknown pool MUST wait while protection is active
  const entryPathKnown = KNOWN_BACKGROUND_ENTRY_PATHS.has(req.entryPath as BackgroundEntryPath);
  if ((!entryPathKnown || pool === "unknown") && protectionOn) {
    const detail = !entryPathKnown
      ? `Held: unknown billable background path "${req.entryPath}" while quota protection is active.`
      : `Held: unknown model pool for "${req.modelId}" while quota protection is active.`;
    return recordDecisionCounter({
      verdict: "hold:unknown",
      allow: resolvedShadow,
      shadowHeld: resolvedShadow || undefined,
      reason: detail,
      entryPath: req.entryPath,
      pool,
      projectedRemainingBps: [null, null],
      effectiveTargetBps: [Math.max(floorBps[0], reserveBps[0]), Math.max(floorBps[1], reserveBps[1])],
      projectedWeeklySpentBps: null,
    });
  }

  // If protection is completely off and no overrides force protection, allow without holding
  if (!protectionOn) {
    return {
      verdict: "run",
      allow: true,
      reason: "Background quota protection is disabled.",
      entryPath: req.entryPath,
      pool,
      projectedRemainingBps: [null, null],
      effectiveTargetBps: [0, 0],
      projectedWeeklySpentBps: null,
    };
  }

  // Extract validated dual-window balances and freshness
  const maxAgeMs = req.maxQuotaAgeMs ?? DEFAULT_QUOTA_MAX_AGE_MS;
  const quota = req.quota;
  const stale = Boolean(
    quota &&
      typeof quota.fetchedAt === "number" &&
      quota.fetchedAt > 0 &&
      Number.isFinite(maxAgeMs) &&
      nowMs - quota.fetchedAt > maxAgeMs,
  );
  const poolGroup = quota && !quota.error ? (pool === "gemini" ? quota.gemini : quota.thirdParty) : undefined;
  const rem5h = getBucketRemainingBps(poolGroup?.fiveHour);
  const remWeekly = getBucketRemainingBps(poolGroup?.weekly);
  const dataOK = Boolean(quota && !quota.error && poolGroup && rem5h !== null && remWeekly !== null);
  const reset5h = poolGroup?.fiveHour?.resetTime;
  const resetWeekly = poolGroup?.weekly?.resetTime;
  const weekKey = req.weekKey ?? resetWeekly ?? "current-week";

  const store = new RoutineCostStore(storage.costDbPath);
  try {
    return store.runAtomic<AdmissionDecision>(() => {
      const totals = store.getScopeAggregateTotals({
        scope: storage.scope,
        pool: pool as QuotaPoolId,
        weekKey,
      });

      const parentAlreadyBooked = Boolean(parentRunId && store.hasRun(parentRunId));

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

      const detail: AdmissionEvaluationDetail = evaluateAdmissionVector({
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
        resetPending: req.resetPending ?? false,
        estop,
        mode,
        dataOK,
        unknownOutcome: req.unknownOutcome ?? false,
        duplicate: req.duplicate ?? false,
        changed: req.changed ?? true,
        changeOnly: req.changeOnly ?? false,
        cacheExpired: req.cacheExpired ?? false,
        enabled,
      });

      if (detail.verdict !== "run") {
        const allowViaShadow = Boolean(resolvedShadow && detail.verdict.startsWith("hold:"));
        return recordDecisionCounter({
          verdict: detail.verdict,
          allow: allowViaShadow,
          shadowHeld: allowViaShadow || undefined,
          reason: detail.reason,
          entryPath: req.entryPath,
          pool,
          projectedRemainingBps: detail.projectedRemainingBps,
          effectiveTargetBps: detail.effectiveTargetBps,
          projectedWeeklySpentBps: detail.projectedWeeklySpentBps,
        });
      }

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
        verdict: "run",
        allow: true,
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
          booked: true,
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
  if (!lease.booked || lease.pool === "unknown") {
    return { settled: false, reason: "not_found" };
  }
  const poolGroup =
    opts.postQuota && !opts.postQuota.error
      ? lease.pool === "gemini"
        ? opts.postQuota.gemini
        : opts.postQuota.thirdParty
      : undefined;
  const after5hBps = getBucketRemainingBps(poolGroup?.fiveHour);
  const afterWeeklyBps = getBucketRemainingBps(poolGroup?.weekly);

  const store = new RoutineCostStore(lease.dbPath);
  try {
    return store.settleRunSpend({
      runId: lease.runId,
      outcome: opts.outcome,
      after5hBps,
      afterWeeklyBps,
      afterReset5h: poolGroup?.fiveHour?.resetTime,
      afterResetWeekly: poolGroup?.weekly?.resetTime,
      stale: opts.stale,
      overlappingActivity: opts.overlappingActivity,
      localNoModel: opts.localNoModel,
      finishedAtMs: opts.finishedAtMs,
    });
  } finally {
    store.close();
  }
}

export function abortAdmissionLease(lease: AdmissionLease): boolean {
  if (!lease.booked) return false;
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
 * Guarantees ZERO provider calls on hold/stop/skip/reconcile, with no silent fallback
 * or paid spill, and settles booked spend cleanly after execution.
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
    if (decision.lease?.booked) {
      settlement = settleAdmissionLease(decision.lease, {
        outcome: "failed",
        postQuota: null,
        stale: true,
      });
    }
    throw err;
  } finally {
    if (!threw && decision.lease?.booked) {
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
