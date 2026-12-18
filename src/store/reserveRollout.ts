import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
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
  updatedAt: string;
}

export interface PilotGateEvaluation {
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

export function loadReserveRollout(dir = AEOLUS_DIR): ReserveRolloutState {
  const path = getReserveRolloutPath(dir);
  if (!existsSync(path)) return defaultRolloutState();
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as Partial<ReserveRolloutState>;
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
      updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : def.updatedAt,
    };
  } catch {
    return defaultRolloutState();
  }
}

export function saveReserveRollout(state: ReserveRolloutState, dir = AEOLUS_DIR): ReserveRolloutState {
  const path = getReserveRolloutPath(dir);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.tmp.${process.pid}.${Date.now()}`;
  writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  renameSync(tmp, path);
  try {
    chmodSync(path, 0o600);
  } catch {
    // ignore
  }
  return state;
}

/**
 * Resolves effective enforcement mode for a routine/scope under the staged rollout:
 * - `disabled`: existing schedules remain 100% compatible with no reserve enforcement.
 * - `shadow`: evaluates and counts decisions without blocking execution.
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
  const state = loadReserveRollout(dir);
  for (const key of Object.keys(delta) as Array<keyof ReserveRolloutCounters>) {
    const inc = delta[key];
    if (typeof inc === "number" && Number.isFinite(inc)) {
      state.counters[key] += inc;
    }
  }
  state.updatedAt = new Date(nowMs).toISOString();
  return saveReserveRollout(state, dir);
}

/**
 * Pilot gate required before expanding from single-routine opt-in to full account scope:
 * - At least 5 evaluated runs observed in shadow/routine pilot.
 * - Zero unresolved uncertain effects.
 */
export function evaluatePilotGate(state: ReserveRolloutState): PilotGateEvaluation {
  const reasons: string[] = [];
  if (state.counters.totalEvaluations < 5) {
    reasons.push(`Need at least 5 pilot evaluations (observed ${state.counters.totalEvaluations}).`);
  }
  if (state.counters.uncertainCount > 0) {
    reasons.push(`Resolve ${state.counters.uncertainCount} uncertain effect(s) before expanding.`);
  }
  return {
    readyForScopeExpansion: reasons.length === 0,
    reasons,
  };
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
  const gate = evaluatePilotGate(state);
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
