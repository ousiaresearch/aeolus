import { randomBytes } from "node:crypto";
import {
  chmodSync,
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { AEOLUS_DIR } from "./discovery.js";
import { cancelTimedReservation } from "./reservations.js";
import { RunLedger, getRunLedgerPath } from "./runLedger.js";

export const RESERVE_ROLLOUT_FILENAME = "reserve-rollout.json";

export type ReserveRolloutStage = "disabled" | "shadow" | "routine_opt_in" | "scope_opt_in";

export interface ReserveRolloutCounters {
  totalEvaluations: number;
  admitted: number;
  shadowHolds: number;
  enforcedHolds: number;
  uncertainCount: number;
  duplicatePrevented: number;
  stalePreviewRejections: number;
  lateTelemetrySettled: number;
}

export interface ReserveRolloutState {
  version: 1;
  stage: ReserveRolloutStage;
  optedInRoutineIds: string[];
  optedInScopes: string[];
  counters: ReserveRolloutCounters;
  /** Clean completed model-cost pairs, not evaluation/admission counters. */
  settledCostObservationsByScope?: Record<string, number>;
  updatedAt: string;
  corruptQuarantinedPath?: string;
}

export interface PilotGateEvaluation {
  evidence: "local_scope_only";
  readyForScopeExpansion: boolean;
  reasons: string[];
}

function defaultRolloutState(): ReserveRolloutState {
  return {
    version: 1,
    stage: "disabled",
    optedInRoutineIds: [],
    optedInScopes: [],
    counters: {
      totalEvaluations: 0,
      admitted: 0,
      shadowHolds: 0,
      enforcedHolds: 0,
      uncertainCount: 0,
      duplicatePrevented: 0,
      stalePreviewRejections: 0,
      lateTelemetrySettled: 0,
    },
    updatedAt: new Date(0).toISOString(),
  };
}

export function getReserveRolloutPath(dir = AEOLUS_DIR): string {
  return join(dir, RESERVE_ROLLOUT_FILENAME);
}

function quarantineCorruptRolloutFile(path: string, err: unknown): string | undefined {
  const suffix = `${Date.now()}-${randomBytes(4).toString("hex")}`;
  const quarantinePath = `${path}.corrupt-${suffix}`;
  try {
    try {
      renameSync(path, quarantinePath);
    } catch {
      copyFileSync(path, quarantinePath);
    }
    const detail = err instanceof Error ? err.message : String(err);
    console.warn(
      `[reserveRollout] Corrupt rollout JSON at ${path} quarantined to ${quarantinePath} (${detail}); failing safe to shadow mode.`,
    );
    return quarantinePath;
  } catch (qErr) {
    const detail = qErr instanceof Error ? qErr.message : String(qErr);
    console.warn(
      `[reserveRollout] Corrupt rollout JSON at ${path} could not be quarantined (${detail}); failing safe to shadow mode.`,
    );
    return undefined;
  }
}

const ROLLOUT_LOCK_STALE_MS = 5_000;
const ROLLOUT_LOCK_TIMEOUT_MS = 250;
const SLEEP_CELL = new Int32Array(new SharedArrayBuffer(4));

function withRolloutLock<T>(dir: string, fn: () => T): T {
  const path = getReserveRolloutPath(dir);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const lockPath = `${path}.lock`;
  const deadline = Date.now() + ROLLOUT_LOCK_TIMEOUT_MS;
  let fd: number | null = null;

  while (fd === null) {
    try {
      fd = openSync(lockPath, "wx", 0o600);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | undefined)?.code;
      if (code !== "EEXIST") break;
      try {
        const ageMs = Date.now() - statSync(lockPath).mtimeMs;
        if (ageMs > ROLLOUT_LOCK_STALE_MS) {
          unlinkSync(lockPath);
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() >= deadline) break;
      Atomics.wait(SLEEP_CELL, 0, 0, 5);
    }
  }

  try {
    return fn();
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // ignore
      }
      try {
        unlinkSync(lockPath);
      } catch {
        // ignore
      }
    }
  }
}

export function loadReserveRollout(dir = AEOLUS_DIR): ReserveRolloutState {
  const path = getReserveRolloutPath(dir);
  if (!existsSync(path)) return defaultRolloutState();
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Expected JSON object at root");
    }
    const raw = parsed as Partial<ReserveRolloutState>;
    const def = defaultRolloutState();
    return {
      version: 1,
      stage:
        raw.stage === "shadow" ||
        raw.stage === "routine_opt_in" ||
        raw.stage === "scope_opt_in" ||
        raw.stage === "disabled"
          ? raw.stage
          : "disabled",
      optedInRoutineIds: Array.isArray(raw.optedInRoutineIds)
        ? raw.optedInRoutineIds.filter((x): x is string => typeof x === "string")
        : [],
      optedInScopes: Array.isArray(raw.optedInScopes)
        ? raw.optedInScopes.filter((x): x is string => typeof x === "string")
        : [],
      counters: {
        ...def.counters,
        ...(raw.counters && typeof raw.counters === "object" ? raw.counters : {}),
      },
      settledCostObservationsByScope: raw.settledCostObservationsByScope &&
        typeof raw.settledCostObservationsByScope === "object" && !Array.isArray(raw.settledCostObservationsByScope)
        ? raw.settledCostObservationsByScope
        : undefined,
      updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : def.updatedAt,
    };
  } catch (err) {
    const quarantinedPath = quarantineCorruptRolloutFile(path, err);
    return {
      ...defaultRolloutState(),
      stage: "shadow",
      ...(quarantinedPath ? { corruptQuarantinedPath: quarantinedPath } : {}),
    };
  }
}

export function saveReserveRollout(state: ReserveRolloutState, dir = AEOLUS_DIR): ReserveRolloutState {
  const path = getReserveRolloutPath(dir);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const { corruptQuarantinedPath: _ignored, ...persistable } = state;
  const tmp = `${path}.tmp.${process.pid}.${Date.now()}.${randomBytes(6).toString("hex")}`;
  writeFileSync(tmp, `${JSON.stringify(persistable, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  renameSync(tmp, path);
  try {
    chmodSync(path, 0o600);
  } catch {
    // ignore
  }
  return persistable;
}

/**
 * Resolves effective enforcement mode for a routine/scope under the staged rollout:
 * - `disabled`: no staged policy; independent floor/explicit quota settings still apply.
 * - `shadow`: observes staged decisions without relaxing existing safety checks.
 * - `routine_opt_in`: enforces ONLY for explicitly opted-in routines; others run shadow.
 * - `scope_opt_in`: enforces across opted-in capacity scopes.
 */
export function resolveRolloutPolicyForRoutine(
  state: ReserveRolloutState,
  opts: { routineId: string; scope?: string },
): { active: boolean; shadowMode: boolean } {
  if (state.stage === "disabled") return { active: false, shadowMode: false };
  if (state.stage === "shadow") return { active: true, shadowMode: true };
  if (state.stage === "routine_opt_in") {
    const optedIn = state.optedInRoutineIds.includes(opts.routineId);
    return { active: true, shadowMode: !optedIn };
  }
  const scope = opts.scope ?? "default";
  const optedIn = state.optedInScopes.includes(scope) || state.optedInRoutineIds.includes(opts.routineId);
  return { active: true, shadowMode: !optedIn };
}

export function recordRolloutCounter(
  delta: Partial<ReserveRolloutCounters>,
  dir = AEOLUS_DIR,
  nowMs = Date.now(),
): ReserveRolloutState {
  return withRolloutLock(dir, () => {
    const state = loadReserveRollout(dir);
    for (const key of Object.keys(delta) as Array<keyof ReserveRolloutCounters>) {
      const inc = delta[key];
      if (typeof inc === "number" && Number.isFinite(inc)) {
        state.counters[key] += inc;
      }
    }
    state.updatedAt = new Date(nowMs).toISOString();
    return saveReserveRollout(state, dir);
  });
}

/**
 * Local gate for enabling staged enforcement in one capacity scope; not pilot acceptance.
 * The separate external proof is a two-week opt-in pilot with at least five participants,
 * 20 protected starts and 30 eligible routines, with 90% protected starts and 80% on-time
 * routines, plus an actual upgrade/restart/rollback drill. Local samples prove none of that.
 */
export function evaluatePilotGate(state: ReserveRolloutState, scope = "default"): PilotGateEvaluation {
  const reasons: string[] = [];
  const observations = state.settledCostObservationsByScope;
  const count = observations && Object.hasOwn(observations, scope) ? observations[scope] : 0;
  const observed = typeof count === "number" && Number.isSafeInteger(count) && count > 0 ? count : 0;
  if (state.stage === "disabled") reasons.push("Enable shadow or routine opt-in first.");
  if (state.counters.totalEvaluations < 5) {
    reasons.push(`Need at least 5 local evaluations (observed ${state.counters.totalEvaluations}).`);
  }
  if (observed < 5) reasons.push(`Need at least 5 settled clean cost observations for scope "${scope}" (observed ${observed}).`);
  if (state.counters.uncertainCount > 0) {
    reasons.push(`Resolve ${state.counters.uncertainCount} uncertain effect(s) before expanding.`);
  }
  return {
    evidence: "local_scope_only",
    readyForScopeExpansion: reasons.length === 0,
    reasons: reasons.length ? reasons : ["Local scope evidence only; this is not multi-user pilot validation."],
  };
}

/** Records one new clean completed lease settlement, not a decision to run. */
export function recordSettledCostObservation(scope: string, dir: string, nowMs = Date.now()): void {
  withRolloutLock(dir, () => {
    const state = loadReserveRollout(dir);
    if (state.stage === "disabled") return;
    const observations = state.settledCostObservationsByScope ?? {};
    const count = Object.hasOwn(observations, scope) ? observations[scope] : 0;
    const previous = typeof count === "number" && Number.isSafeInteger(count) && count > 0 ? count : 0;
    state.settledCostObservationsByScope = { ...observations, [scope]: previous + 1 };
    state.updatedAt = new Date(nowMs).toISOString();
    saveReserveRollout(state, dir);
  });
}

export function enableShadowRollout(dir = AEOLUS_DIR, nowMs = Date.now()): ReserveRolloutState {
  const state = loadReserveRollout(dir);
  state.stage = "shadow";
  state.updatedAt = new Date(nowMs).toISOString();
  return saveReserveRollout(state, dir);
}

export function optInRoutineRollout(
  routineId: string,
  dir = AEOLUS_DIR,
  nowMs = Date.now(),
): ReserveRolloutState {
  const state = loadReserveRollout(dir);
  state.stage = "routine_opt_in";
  if (!state.optedInRoutineIds.includes(routineId)) {
    state.optedInRoutineIds.push(routineId);
  }
  state.updatedAt = new Date(nowMs).toISOString();
  return saveReserveRollout(state, dir);
}

export function optInScopeRollout(
  scope: string,
  dir = AEOLUS_DIR,
  opts?: { force?: boolean; nowMs?: number },
): { ok: boolean; state: ReserveRolloutState; gate: PilotGateEvaluation } {
  const state = loadReserveRollout(dir);
  const gate = evaluatePilotGate(state, scope);
  if (!gate.readyForScopeExpansion && !opts?.force) {
    return { ok: false, state, gate };
  }
  state.stage = "scope_opt_in";
  if (!state.optedInScopes.includes(scope)) {
    state.optedInScopes.push(scope);
  }
  state.updatedAt = new Date(opts?.nowMs ?? Date.now()).toISOString();
  saveReserveRollout(state, dir);
  return { ok: true, state, gate };
}

/**
 * Safe disable & rollback drill (B06):
 * - Disables reserve rollout enforcement.
 * - Cancels active timed reservations so nothing stays held.
 * - Preserves ALL existing schedules intact.
 * - Marks any `held_quota` occurrences in the RunLedger as `cancelled` (`rollback_disabled`)
 *   so disabling/downgrading NEVER triggers automatic replay of previously held work!
 */
export function safeDisableReserveRollout(opts?: {
  dir?: string;
  scope?: string;
  baseDir?: string;
  ledgerPath?: string;
  nowMs?: number;
}): {
  ok: true;
  cancelledHeldCount: number;
  preservedUncertainCount: number;
} {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const nowMs = opts?.nowMs ?? Date.now();
  const state = loadReserveRollout(dir);
  state.stage = "disabled";
  state.updatedAt = new Date(nowMs).toISOString();
  saveReserveRollout(state, dir);

  const resOpts = opts?.scope || opts?.baseDir
    ? { scope: opts.scope ?? "default", baseDir: opts.baseDir ?? dir, nowMs }
    : { dir, nowMs };
  cancelTimedReservation("gemini", resOpts);
  cancelTimedReservation("third_party", resOpts);

  let cancelledHeldCount = 0;
  let preservedUncertainCount = 0;
  const ledgerPath = opts?.ledgerPath ?? getRunLedgerPath(dir);
  if (existsSync(ledgerPath)) {
    const ledger = new RunLedger(ledgerPath);
    try {
      const rows = ledger.listOccurrences({ limit: 500 });
      for (const occ of rows) {
        if (occ.state === "held_quota" || occ.state === "deferred_busy") {
          ledger.transitionState(occ.occurrenceKey, "cancelled", {
            holdReason: "rollback_disabled_no_autoreplay",
            outcomeTag: "cancelled",
            nowMs,
          });
          cancelledHeldCount += 1;
        } else if (occ.state === "uncertain") {
          preservedUncertainCount += 1;
        }
      }
    } finally {
      ledger.close();
    }
  }

  return {
    ok: true,
    cancelledHeldCount,
    preservedUncertainCount,
  };
}
