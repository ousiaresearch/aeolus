import { Database } from "bun:sqlite";
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { AEOLUS_DIR } from "./discovery.js";

export const ROUTINE_COST_DB_FILENAME = "routine-cost.db";
export const ROUTINE_COST_SCHEMA_VERSION = 1;
export const MIN_CLEAN_SAMPLES_FOR_ESTIMATE = 5;
export const MAX_RECENT_SAMPLES_WINDOW = 10;
export const DEFAULT_COST_RETENTION_DAYS = 30;

export type QuotaPoolId = "gemini" | "third_party";
export type InputSizeBand = "small" | "medium" | "large";
export type CostSampleClass =
  | "clean"
  | "mixed"
  | "censored"
  | "missing"
  | "unsettled"
  | "reset_crossed";

export type CostRunOutcome = "completed" | "failed" | "aborted";

export interface CostSeriesKey {
  scope?: string;
  routineId: string;
  routineRevision: string;
  pool: QuotaPoolId;
  effectiveModel: string;
  effort?: string;
  inputSizeBand?: InputSizeBand;
}

export interface PendingSpendInput {
  runId: string;
  scope?: string;
  profile?: string;
  routineId: string;
  routineRevision: string;
  pool: QuotaPoolId;
  effectiveModel: string;
  effort?: string;
  inputSizeBand?: InputSizeBand;
  /** Estimated upper cost in integer basis points (100 bps = 1%). */
  estimated5hBps: number;
  estimatedWeeklyBps: number;
  before5hBps: number | null;
  beforeWeeklyBps: number | null;
  beforeReset5h?: string | null;
  beforeResetWeekly?: string | null;
  weekKey?: string;
  parentRunId?: string | null;
  startedAtMs?: number;
}

export interface SettleSpendInput {
  runId: string;
  after5hBps: number | null;
  afterWeeklyBps: number | null;
  afterReset5h?: string | null;
  afterResetWeekly?: string | null;
  outcome: CostRunOutcome;
  /** True if overlapping foreground/other-client/concurrent activity occurred during the run. */
  overlappingActivity?: boolean;
  /** True if telemetry was stale at settlement time. */
  stale?: boolean;
  /** True if this run consumed no provider model (proven local deterministic path). */
  localNoModel?: boolean;
  finishedAtMs?: number;
  settledAtMs?: number;
}

export interface SettleSpendResult {
  settled: boolean;
  reason?: "not_found" | "already_settled" | "telemetry_unavailable";
  sampleClass?: CostSampleClass;
  observed5hBps?: number | null;
  observedWeeklyBps?: number | null;
  bookedWeeklyBps?: number;
  forecastError5hBps?: number | null;
  forecastErrorWeeklyBps?: number | null;
}

export interface RoutineCostEstimate {
  status: "learning" | "ready";
  cleanSampleCount: number;
  requiredCleanSamples: number;
  /** Median of up to 10 recent clean observations (null while learning). */
  median5hBps: number | null;
  medianWeeklyBps: number | null;
  /** Conservative upper estimate = max of up to 10 recent clean observations (null while learning). */
  upper5hBps: number | null;
  upperWeeklyBps: number | null;
  /** Observed failed-call count for this series (tracked separately so retries don't look free). */
  failedSampleCount: number;
  /** Average forecast error (actual - estimate) across clean settled runs. */
  meanMiss5hBps: number | null;
  meanMissWeeklyBps: number | null;
}

export interface ScopeAggregateTotals {
  scope: string;
  pool: QuotaPoolId;
  committed5hBps: number;
  committedWeeklyBps: number;
  unsettledCount: number;
  weeklySpentBps: number;
  weekKey: string;
}

export function getRoutineCostDbPath(dir = AEOLUS_DIR): string {
  return join(dir, ROUTINE_COST_DB_FILENAME);
}

export function classifyInputSizeBand(charCount: number): InputSizeBand {
  if (charCount <= 2_000) return "small";
  if (charCount <= 16_000) return "medium";
  return "large";
}

function medianInt(sortedAsc: number[]): number {
  const n = sortedAsc.length;
  if (n === 0) return 0;
  const mid = Math.floor(n / 2);
  if (n % 2 === 1) return sortedAsc[mid]!;
  return Math.round((sortedAsc[mid - 1]! + sortedAsc[mid]!) / 2);
}

function openCostDb(dbPath: string): Database {
  mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
  const db = new Database(dbPath, { create: true });
  db.exec("PRAGMA busy_timeout = 5000;");
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      db.exec("PRAGMA journal_mode = WAL;");
      db.exec("PRAGMA synchronous = NORMAL;");
      db.exec(`
        CREATE TABLE IF NOT EXISTS cost_meta (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS routine_cost_runs (
          run_id TEXT PRIMARY KEY,
          scope TEXT NOT NULL,
          profile TEXT NOT NULL,
          routine_id TEXT NOT NULL,
          routine_revision TEXT NOT NULL,
          pool TEXT NOT NULL,
          effective_model TEXT NOT NULL,
          effort TEXT NOT NULL,
          input_size_band TEXT NOT NULL,
          parent_run_id TEXT,
          week_key TEXT NOT NULL,
          estimated_5h_bps INTEGER NOT NULL,
          estimated_weekly_bps INTEGER NOT NULL,
          before_5h_bps INTEGER,
          before_weekly_bps INTEGER,
          before_reset_5h TEXT,
          before_reset_weekly TEXT,
          after_5h_bps INTEGER,
          after_weekly_bps INTEGER,
          after_reset_5h TEXT,
          after_reset_weekly TEXT,
          observed_5h_bps INTEGER,
          observed_weekly_bps INTEGER,
          booked_weekly_bps INTEGER NOT NULL DEFAULT 0,
          forecast_error_5h_bps INTEGER,
          forecast_error_weekly_bps INTEGER,
          sample_class TEXT NOT NULL DEFAULT 'unsettled',
          outcome TEXT,
          settled INTEGER NOT NULL DEFAULT 0,
          started_at INTEGER NOT NULL,
          finished_at INTEGER,
          settled_at INTEGER
        );
        CREATE INDEX IF NOT EXISTS idx_rc_series
          ON routine_cost_runs (scope, routine_id, routine_revision, pool, effective_model, effort, input_size_band, settled, settled_at);
        CREATE INDEX IF NOT EXISTS idx_rc_scope_pool_unsettled
          ON routine_cost_runs (scope, pool, settled);
        CREATE INDEX IF NOT EXISTS idx_rc_scope_week
          ON routine_cost_runs (scope, pool, week_key, settled);
        INSERT OR IGNORE INTO cost_meta (key, value)
          VALUES ('schema_version', '${ROUTINE_COST_SCHEMA_VERSION}');
      `);
      break;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (attempt < 4 && /locked|busy/i.test(msg)) {
        Bun.sleepSync(20 * (attempt + 1));
        continue;
      }
      throw err;
    }
  }
  try {
    if (existsSync(dbPath)) chmodSync(dbPath, 0o600);
  } catch {
    // ignore chmod restrictions
  }
  return db;
}

interface RawCostRunRow {
  run_id: string;
  scope: string;
  profile: string;
  routine_id: string;
  routine_revision: string;
  pool: QuotaPoolId;
  effective_model: string;
  effort: string;
  input_size_band: InputSizeBand;
  parent_run_id: string | null;
  week_key: string;
  estimated_5h_bps: number;
  estimated_weekly_bps: number;
  before_5h_bps: number | null;
  before_weekly_bps: number | null;
  before_reset_5h: string | null;
  before_reset_weekly: string | null;
  after_5h_bps: number | null;
  after_weekly_bps: number | null;
  after_reset_5h: string | null;
  after_reset_weekly: string | null;
  observed_5h_bps: number | null;
  observed_weekly_bps: number | null;
  booked_weekly_bps: number;
  forecast_error_5h_bps: number | null;
  forecast_error_weekly_bps: number | null;
  sample_class: CostSampleClass;
  outcome: CostRunOutcome | null;
  settled: number;
  started_at: number;
  finished_at: number | null;
  settled_at: number | null;
}

export class RoutineCostStore {
  readonly dbPath: string;
  private db: Database;

  constructor(dbPath = getRoutineCostDbPath()) {
    this.dbPath = dbPath;
    this.db = openCostDb(dbPath);
  }

  close(): void {
    try {
      this.db.close();
    } catch {
      // ignore
    }
  }

  /**
   * Executes a synchronous read+write sequence inside a single `BEGIN IMMEDIATE`
   * transaction with SQLITE_BUSY retries so concurrent profiles or jobs racing for
   * capacity observe each other's pending commitments atomically.
   */
  runAtomic<T>(fn: () => T): T {
    let lastErr: unknown;
    for (let attempt = 0; attempt < 8; attempt += 1) {
      try {
        this.db.exec("BEGIN IMMEDIATE");
        lastErr = undefined;
        break;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!/SQLITE_BUSY|database is locked/i.test(msg) || attempt === 7) {
          throw err;
        }
        lastErr = err;
        Bun.sleepSync(10 + attempt * 10);
      }
    }
    if (lastErr) throw lastErr;
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // ignore
      }
      throw err;
    }
  }

  /**
   * Checks whether a parent run is already recorded in this cost ledger.
   * Used inside atomic admission transactions to avoid double-booking child costs.
   */
  hasRun(runId: string): boolean {
    return Boolean(
      this.db
        .query<{ run_id: string }, [string]>("SELECT run_id FROM routine_cost_runs WHERE run_id = ?")
        .get(runId),
    );
  }

  /**
   * Inserts a pending spend row WITHOUT starting its own transaction — caller must hold `runAtomic`.
   */
  insertPendingSpendInTx(input: PendingSpendInput): { committed: boolean; duplicate?: boolean } {
    const scope = (input.scope || "default").trim();
    const profile = (input.profile || "default").trim();
    const effort = (input.effort || "default").trim();
    const band: InputSizeBand = input.inputSizeBand ?? "medium";
    const weekKey = input.weekKey ?? input.beforeResetWeekly ?? "current-week";
    const startedAt = input.startedAtMs ?? Date.now();

    if (this.hasRun(input.runId)) {
      return { committed: false, duplicate: true };
    }

    let est5h = Math.max(0, Math.round(input.estimated5hBps));
    let estWeekly = Math.max(0, Math.round(input.estimatedWeeklyBps));
    if (input.parentRunId && this.hasRun(input.parentRunId)) {
      est5h = 0;
      estWeekly = 0;
    }

    this.db
      .query(
        `INSERT INTO routine_cost_runs (
          run_id, scope, profile, routine_id, routine_revision, pool,
          effective_model, effort, input_size_band, parent_run_id, week_key,
          estimated_5h_bps, estimated_weekly_bps, before_5h_bps, before_weekly_bps,
          before_reset_5h, before_reset_weekly, sample_class, settled, started_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unsettled', 0, ?)`,
      )
      .run(
        input.runId,
        scope,
        profile,
        input.routineId,
        input.routineRevision,
        input.pool,
        input.effectiveModel,
        effort,
        band,
        input.parentRunId ?? null,
        weekKey,
        est5h,
        estWeekly,
        input.before5hBps,
        input.beforeWeeklyBps,
        input.beforeReset5h ?? null,
        input.beforeResetWeekly ?? null,
        startedAt,
      );
    return { committed: true };
  }

  /** Removes a pending commitment if a run aborted before dispatch (never removes settled runs). */
  abortUnstartedCommitment(runId: string): boolean {
    const res = this.db
      .query("DELETE FROM routine_cost_runs WHERE run_id = ? AND settled = 0")
      .run(runId);
    return res.changes > 0;
  }

  /**
   * Reserves estimated spend in SQLite when a run is admitted.
   * Child runs whose parent_run_id is already booked do NOT double-book capacity.
   */
  commitPendingSpend(input: PendingSpendInput): { committed: boolean; duplicate?: boolean } {
    const scope = (input.scope || "default").trim();
    const profile = (input.profile || "default").trim();
    const effort = (input.effort || "default").trim();
    const band: InputSizeBand = input.inputSizeBand ?? "medium";
    const weekKey = input.weekKey ?? input.beforeResetWeekly ?? "current-week";
    const startedAt = input.startedAtMs ?? Date.now();

    this.db.exec("BEGIN IMMEDIATE");
    try {
      const existing = this.db
        .query<{ run_id: string }, [string]>("SELECT run_id FROM routine_cost_runs WHERE run_id = ?")
        .get(input.runId);
      if (existing) {
        this.db.exec("COMMIT");
        return { committed: false, duplicate: true };
      }

      // If parent_run_id already exists and is unsettled in this scope, avoid double-counting child estimates
      let est5h = Math.max(0, Math.round(input.estimated5hBps));
      let estWeekly = Math.max(0, Math.round(input.estimatedWeeklyBps));
      if (input.parentRunId) {
        const parent = this.db
          .query<{ settled: number }, [string]>(
            "SELECT settled FROM routine_cost_runs WHERE run_id = ?",
          )
          .get(input.parentRunId);
        if (parent) {
          est5h = 0;
          estWeekly = 0;
        }
      }

      this.db
        .query(
          `INSERT INTO routine_cost_runs (
            run_id, scope, profile, routine_id, routine_revision, pool,
            effective_model, effort, input_size_band, parent_run_id, week_key,
            estimated_5h_bps, estimated_weekly_bps, before_5h_bps, before_weekly_bps,
            before_reset_5h, before_reset_weekly, sample_class, settled, started_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unsettled', 0, ?)`,
        )
        .run(
          input.runId,
          scope,
          profile,
          input.routineId,
          input.routineRevision,
          input.pool,
          input.effectiveModel,
          effort,
          band,
          input.parentRunId ?? null,
          weekKey,
          est5h,
          estWeekly,
          input.before5hBps,
          input.beforeWeeklyBps,
          input.beforeReset5h ?? null,
          input.beforeResetWeekly ?? null,
          startedAt,
        );
      this.db.exec("COMMIT");
      return { committed: true };
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // ignore
      }
      throw err;
    }
  }

  /**
   * Atomically replaces a pending commitment with settled observed spend in one transaction.
   * - Idempotent: settling the same runId twice is rejected cleanly (never double-counted).
   * - Missing/stale post-telemetry leaves the commitment unsettled rather than declaring it free.
   * - Cross-window resets, overlapping activity, and rounded-zero censored readings never train a cheaper estimate.
   */
  settleRunSpend(input: SettleSpendInput): SettleSpendResult {
    const nowMs = input.settledAtMs ?? Date.now();
    const finishedAt = input.finishedAtMs ?? nowMs;

    this.db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.db
        .query<RawCostRunRow, [string]>("SELECT * FROM routine_cost_runs WHERE run_id = ?")
        .get(input.runId);
      if (!row) {
        this.db.exec("ROLLBACK");
        return { settled: false, reason: "not_found" };
      }
      if (row.settled === 1) {
        this.db.exec("ROLLBACK");
        return { settled: false, reason: "already_settled" };
      }

      // Missing or stale post-telemetry keeps commitment unsettled (missing telemetry is unsettled, not free!)
      if (!input.localNoModel && (input.stale || input.after5hBps === null || input.afterWeeklyBps === null)) {
        this.db
          .query(
            `UPDATE routine_cost_runs
                SET outcome = ?,
                    finished_at = COALESCE(finished_at, ?),
                    sample_class = 'unsettled'
              WHERE run_id = ? AND settled = 0`,
          )
          .run(input.outcome, finishedAt, input.runId);
        this.db.exec("COMMIT");
        return { settled: false, reason: "telemetry_unavailable", sampleClass: "unsettled" };
      }

      const before5h = row.before_5h_bps;
      const beforeWeekly = row.before_weekly_bps;
      const after5h = input.after5hBps;
      const afterWeekly = input.afterWeeklyBps;

      let sampleClass: CostSampleClass = "clean";
      let observed5h: number | null = null;
      let observedWeekly: number | null = null;
      let bookedWeekly = row.estimated_weekly_bps;

      if (input.localNoModel) {
        sampleClass = "clean";
        observed5h = 0;
        observedWeekly = 0;
        bookedWeekly = 0;
      } else if (before5h === null || beforeWeekly === null || after5h === null || afterWeekly === null) {
        sampleClass = "missing";
        bookedWeekly = row.estimated_weekly_bps;
      } else {
        const resetChanged5h =
          Boolean(row.before_reset_5h && input.afterReset5h && row.before_reset_5h !== input.afterReset5h) ||
          after5h > before5h;
        const resetChangedWeekly =
          Boolean(
            row.before_reset_weekly &&
              input.afterResetWeekly &&
              row.before_reset_weekly !== input.afterResetWeekly,
          ) || afterWeekly > beforeWeekly;

        if (resetChanged5h || resetChangedWeekly) {
          sampleClass = "reset_crossed";
          // Preserve provisional charge against background cap if weekly window did not roll over
          bookedWeekly = resetChangedWeekly ? 0 : row.estimated_weekly_bps;
        } else {
          const delta5h = before5h - after5h;
          const deltaWeekly = beforeWeekly - afterWeekly;
          observed5h = delta5h;
          observedWeekly = deltaWeekly;

          if (input.overlappingActivity) {
            sampleClass = "mixed";
            // Do not learn from mixed delta; book conservative provisional estimate against background cap
            bookedWeekly = row.estimated_weekly_bps;
          } else if (delta5h === 0 && deltaWeekly === 0) {
            // Rounded zero on a model-consuming run is below measurement resolution, NOT proof of free inference
            sampleClass = "censored";
            bookedWeekly = Math.max(0, row.estimated_weekly_bps);
          } else {
            sampleClass = "clean";
            bookedWeekly = deltaWeekly;
          }
        }
      }

      const err5h =
        sampleClass === "clean" && observed5h !== null ? observed5h - row.estimated_5h_bps : null;
      const errWeekly =
        sampleClass === "clean" && observedWeekly !== null
          ? observedWeekly - row.estimated_weekly_bps
          : null;

      this.db
        .query(
          `UPDATE routine_cost_runs
              SET after_5h_bps = ?,
                  after_weekly_bps = ?,
                  after_reset_5h = ?,
                  after_reset_weekly = ?,
                  observed_5h_bps = ?,
                  observed_weekly_bps = ?,
                  booked_weekly_bps = ?,
                  forecast_error_5h_bps = ?,
                  forecast_error_weekly_bps = ?,
                  sample_class = ?,
                  outcome = ?,
                  settled = 1,
                  finished_at = COALESCE(finished_at, ?),
                  settled_at = ?
            WHERE run_id = ? AND settled = 0`,
        )
        .run(
          after5h,
          afterWeekly,
          input.afterReset5h ?? null,
          input.afterResetWeekly ?? null,
          observed5h,
          observedWeekly,
          bookedWeekly,
          err5h,
          errWeekly,
          sampleClass,
          input.outcome,
          finishedAt,
          nowMs,
          input.runId,
        );

      this.db.exec("COMMIT");
      return {
        settled: true,
        sampleClass,
        observed5hBps: observed5h,
        observedWeeklyBps: observedWeekly,
        bookedWeeklyBps: bookedWeekly,
        forecastError5hBps: err5h,
        forecastErrorWeeklyBps: errWeekly,
      };
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // ignore
      }
      throw err;
    }
  }

  /**
   * Computes the local cost estimate for a routine series.
   * - Requires >= 5 clean comparable completed samples before leaving "learning".
   * - Never returns a 0 estimate for an unmeasured routine.
   * - Uses max of up to 10 recent comparable clean observations as conservative upper bound.
   */
  getEstimate(key: CostSeriesKey): RoutineCostEstimate {
    const scope = (key.scope || "default").trim();
    const effort = (key.effort || "default").trim();
    const band: InputSizeBand = key.inputSizeBand ?? "medium";

    const cleanRows = this.db
      .query<
        {
          observed_5h_bps: number;
          observed_weekly_bps: number;
          forecast_error_5h_bps: number | null;
          forecast_error_weekly_bps: number | null;
        },
        [string, string, string, QuotaPoolId, string, string, InputSizeBand, number]
      >(
        `SELECT observed_5h_bps, observed_weekly_bps, forecast_error_5h_bps, forecast_error_weekly_bps
           FROM routine_cost_runs
          WHERE scope = ? AND routine_id = ? AND routine_revision = ?
            AND pool = ? AND effective_model = ? AND effort = ? AND input_size_band = ?
            AND settled = 1 AND sample_class = 'clean' AND outcome = 'completed'
            AND observed_5h_bps IS NOT NULL AND observed_weekly_bps IS NOT NULL
          ORDER BY settled_at DESC
          LIMIT ?`,
      )
      .all(
        scope,
        key.routineId,
        key.routineRevision,
        key.pool,
        key.effectiveModel,
        effort,
        band,
        MAX_RECENT_SAMPLES_WINDOW,
      );

    const failedRow = this.db
      .query<{ cnt: number }, [string, string, string, QuotaPoolId, string, string, InputSizeBand]>(
        `SELECT COUNT(*) AS cnt
           FROM routine_cost_runs
          WHERE scope = ? AND routine_id = ? AND routine_revision = ?
            AND pool = ? AND effective_model = ? AND effort = ? AND input_size_band = ?
            AND settled = 1 AND outcome = 'failed'`,
      )
      .get(
        scope,
        key.routineId,
        key.routineRevision,
        key.pool,
        key.effectiveModel,
        effort,
        band,
      );
    const failedSampleCount = failedRow?.cnt ?? 0;

    const cleanCount = cleanRows.length;
    if (cleanCount < MIN_CLEAN_SAMPLES_FOR_ESTIMATE) {
      return {
        status: "learning",
        cleanSampleCount: cleanCount,
        requiredCleanSamples: MIN_CLEAN_SAMPLES_FOR_ESTIMATE,
        median5hBps: null,
        medianWeeklyBps: null,
        upper5hBps: null,
        upperWeeklyBps: null,
        failedSampleCount,
        meanMiss5hBps: null,
        meanMissWeeklyBps: null,
      };
    }

    const vals5h = cleanRows.map((r) => r.observed_5h_bps).sort((a, b) => a - b);
    const valsWeekly = cleanRows.map((r) => r.observed_weekly_bps).sort((a, b) => a - b);
    const errs5h = cleanRows
      .map((r) => r.forecast_error_5h_bps)
      .filter((v): v is number => typeof v === "number");
    const errsWeekly = cleanRows
      .map((r) => r.forecast_error_weekly_bps)
      .filter((v): v is number => typeof v === "number");

    return {
      status: "ready",
      cleanSampleCount: cleanCount,
      requiredCleanSamples: MIN_CLEAN_SAMPLES_FOR_ESTIMATE,
      median5hBps: medianInt(vals5h),
      medianWeeklyBps: medianInt(valsWeekly),
      upper5hBps: Math.max(...vals5h),
      upperWeeklyBps: Math.max(...valsWeekly),
      failedSampleCount,
      meanMiss5hBps:
        errs5h.length > 0
          ? Math.round(errs5h.reduce((s, x) => s + x, 0) / errs5h.length)
          : null,
      meanMissWeeklyBps:
        errsWeekly.length > 0
          ? Math.round(errsWeekly.reduce((s, x) => s + x, 0) / errsWeekly.length)
          : null,
    };
  }

  /**
   * Returns aggregate commitment and weekly background spend totals for a shared capacity scope.
   * Exposes ONLY aggregate totals — never another profile's prompts, titles, or recipients.
   */
  getScopeAggregateTotals(opts: {
    scope?: string;
    pool: QuotaPoolId;
    weekKey?: string;
  }): ScopeAggregateTotals {
    const scope = (opts.scope || "default").trim();
    const weekKey = opts.weekKey ?? "current-week";

    const unsettled = this.db
      .query<{ c5: number | null; cw: number | null; cnt: number }, [string, QuotaPoolId]>(
        `SELECT SUM(estimated_5h_bps) AS c5, SUM(estimated_weekly_bps) AS cw, COUNT(*) AS cnt
           FROM routine_cost_runs
          WHERE scope = ? AND pool = ? AND settled = 0`,
      )
      .get(scope, opts.pool);

    const spent = this.db
      .query<{ spent: number | null }, [string, QuotaPoolId, string]>(
        `SELECT SUM(booked_weekly_bps) AS spent
           FROM routine_cost_runs
          WHERE scope = ? AND pool = ? AND settled = 1 AND week_key = ?`,
      )
      .get(scope, opts.pool, weekKey);

    return {
      scope,
      pool: opts.pool,
      committed5hBps: unsettled?.c5 ?? 0,
      committedWeeklyBps: unsettled?.cw ?? 0,
      unsettledCount: unsettled?.cnt ?? 0,
      weeklySpentBps: spent?.spent ?? 0,
      weekKey,
    };
  }

  getRun(runId: string): RawCostRunRow | null {
    return (
      this.db
        .query<RawCostRunRow, [string]>("SELECT * FROM routine_cost_runs WHERE run_id = ?")
        .get(runId) ?? null
    );
  }

  /** Prunes settled runs older than retentionDays while preserving live week totals and unsettled rows. */
  pruneOldSamples(opts?: { retentionDays?: number; activeWeekKey?: string; nowMs?: number }): number {
    const days = Math.max(1, opts?.retentionDays ?? DEFAULT_COST_RETENTION_DAYS);
    const cutoff = (opts?.nowMs ?? Date.now()) - days * 86_400_000;
    const activeWeek = opts?.activeWeekKey ?? "current-week";
    const res = this.db
      .query(
        `DELETE FROM routine_cost_runs
          WHERE settled = 1
            AND week_key != ?
            AND settled_at IS NOT NULL
            AND settled_at < ?`,
      )
      .run(activeWeek, cutoff);
    return res.changes;
  }
}

export function withRoutineCostStore<T>(dbPath: string, fn: (store: RoutineCostStore) => T): T {
  const store = new RoutineCostStore(dbPath);
  try {
    return fn(store);
  } finally {
    store.close();
  }
}
