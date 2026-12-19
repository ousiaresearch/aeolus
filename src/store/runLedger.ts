import { Database } from "bun:sqlite";
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { AEOLUS_DIR } from "./discovery.js";

export const RUN_LEDGER_FILENAME = "run-ledger.db";
export const RUN_LEDGER_SCHEMA_VERSION = 1;
export const DEFAULT_CLAIM_LEASE_MS = 10 * 60_000;

export type OccurrenceState =
  | "claimed"
  | "dispatched"
  | "completed"
  | "failed"
  | "deferred_busy"
  | "held_quota"
  | "waiting_input"
  | "uncertain"
  | "cancelled"
  | "expired"
  | "skipped_estop"
  | "skipped_unchanged";

export type ResumeClass =
  | "read_only"
  | "idempotent_write"
  | "opaque_prompt"
  | "external_side_effect";

export type MissedRunPolicy = "latest_only" | "expire" | "preserve";

export interface SafeResumeCheckpoint {
  nextSafeStep: string;
  cause: string;
  deadlineAtMs?: number | null;
  originalWorkspace: string;
  requiredPermissions?: string[];
  resumeClass: ResumeClass;
  stepIndex?: number;
  missionId?: string;
  deliveryPayload?: string;
}

export type SafeResumePlanAction =
  | { action: "resume"; occurrence: RunOccurrence; checkpoint: SafeResumeCheckpoint }
  | { action: "retry_delivery_only"; occurrence: RunOccurrence; deliveryPayload?: string }
  | { action: "expired"; occurrence: RunOccurrence; reason: string }
  | { action: "needs_input"; occurrence: RunOccurrence; reason: string }
  | { action: "stay_held"; occurrence: RunOccurrence; reason: string }
  | { action: "skip"; occurrence: RunOccurrence; reason: string };

export function parseSafeResumeCheckpoint(json?: string | null): SafeResumeCheckpoint | null {
  if (!json) return null;
  try {
    const raw = JSON.parse(json) as Partial<SafeResumeCheckpoint>;
    if (!raw || typeof raw !== "object") return null;
    if (typeof raw.nextSafeStep !== "string" || typeof raw.originalWorkspace !== "string") {
      return null;
    }
    return {
      nextSafeStep: raw.nextSafeStep,
      cause: typeof raw.cause === "string" ? raw.cause : "unknown",
      deadlineAtMs: typeof raw.deadlineAtMs === "number" ? raw.deadlineAtMs : null,
      originalWorkspace: raw.originalWorkspace,
      requiredPermissions: Array.isArray(raw.requiredPermissions)
        ? raw.requiredPermissions.filter((p): p is string => typeof p === "string")
        : undefined,
      resumeClass:
        raw.resumeClass === "read_only" ||
        raw.resumeClass === "idempotent_write" ||
        raw.resumeClass === "opaque_prompt" ||
        raw.resumeClass === "external_side_effect"
          ? raw.resumeClass
          : "opaque_prompt",
      stepIndex: typeof raw.stepIndex === "number" ? raw.stepIndex : undefined,
      missionId: typeof raw.missionId === "string" ? raw.missionId : undefined,
      deliveryPayload: typeof raw.deliveryPayload === "string" ? raw.deliveryPayload : undefined,
    };
  } catch {
    return null;
  }
}

export function isAutoResumableClass(cls: ResumeClass): boolean {
  return cls === "read_only" || cls === "idempotent_write";
}

export interface RunOccurrence {
  occurrenceKey: string;
  scope: string;
  profile: string;
  routineId: string;
  routineRevision: string;
  slotUtc: string;
  owner: string | null;
  workspace: string | null;
  destination: string | null;
  state: OccurrenceState;
  generation: number;
  claimerPid: number | null;
  claimerId: string | null;
  claimedAt: number;
  dispatchedAt: number | null;
  finishedAt: number | null;
  leaseExpiresAt: number | null;
  nextCheckAt: number | null;
  outcomeTag: string | null;
  outputPreview: string | null;
  resultRef: string | null;
  checkpointJson: string | null;
  resumeClass: ResumeClass;
  deadlineAt: number | null;
  missedRunPolicy: MissedRunPolicy;
  holdReason: string | null;
  deliveryPending: boolean;
  updatedAt: number;
}

export interface ClaimOccurrenceInput {
  scope?: string;
  profile?: string;
  /** Legacy identity for deduplication; the stored profile still controls visibility. */
  keyProfile?: string;
  routineId: string;
  routineRevision?: string;
  /** UTC slot string (e.g. YYYY-MM-DDTHH:MMZ) or explicit trigger/manual request ID. */
  slotUtc: string;
  requestId?: string;
  owner?: string;
  workspace?: string;
  destination?: string;
  claimerPid?: number;
  claimerId?: string;
  leaseMs?: number;
  resumeClass?: ResumeClass;
  deadlineAt?: number | null;
  missedRunPolicy?: MissedRunPolicy;
  nowMs?: number;
  /**
   * When true, a previous claim that died BEFORE dispatch (state='claimed', dispatched_at IS NULL)
   * and whose lease expired or PID is confirmed dead may be reclaimed with generation + 1.
   * Dispatched or terminal occurrences are NEVER automatically reclaimed.
   */
  allowPreDispatchRecovery?: boolean;
  isPidAlive?: (pid: number) => boolean;
}

export interface ClaimOccurrenceResult {
  claimed: boolean;
  occurrence: RunOccurrence;
  generation: number;
  recoveredPreDispatch?: boolean;
  reason?: "duplicate" | "uncertain" | "in_flight";
}

export interface CompleteOccurrenceInput {
  state: Exclude<OccurrenceState, "claimed" | "dispatched">;
  outcomeTag?: string;
  outputPreview?: string;
  resultRef?: string;
  checkpointJson?: string | null;
  holdReason?: string | null;
  nextCheckAt?: number | null;
  deliveryPending?: boolean;
  nowMs?: number;
}

export interface CompleteOccurrenceResult {
  accepted: boolean;
  reason?: "not_found" | "stale_generation" | "invalid_state";
  occurrence?: RunOccurrence;
}

export function getRunLedgerPath(dir = AEOLUS_DIR): string {
  return join(dir, RUN_LEDGER_FILENAME);
}

/** Canonical UTC minute slot (YYYY-MM-DDTHH:MMZ) independent of local timezone or schedule renames. */
export function computeScheduleSlotUtc(date: Date = new Date()): string {
  return `${date.toISOString().slice(0, 16)}Z`;
}

export function hashRoutineRevision(payload: unknown): string {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 16);
}

export function buildOccurrenceKey(opts: {
  scope?: string;
  profile?: string;
  routineId: string;
  slotUtc: string;
  requestId?: string;
}): string {
  const scope = (opts.scope || "default").trim();
  const profile = (opts.profile || "default").trim();
  const routine = opts.routineId.trim();
  const slot = opts.requestId ? `req:${opts.requestId.trim()}` : opts.slotUtc.trim();
  return `${scope}::${profile}::${routine}::${slot}`;
}

export function defaultIsPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    return code === "EPERM";
  }
}

interface RawRow {
  occurrence_key: string;
  scope: string;
  profile: string;
  routine_id: string;
  routine_revision: string;
  slot_utc: string;
  owner: string | null;
  workspace: string | null;
  destination: string | null;
  state: OccurrenceState;
  generation: number;
  claimer_pid: number | null;
  claimer_id: string | null;
  claimed_at: number;
  dispatched_at: number | null;
  finished_at: number | null;
  lease_expires_at: number | null;
  next_check_at: number | null;
  outcome_tag: string | null;
  output_preview: string | null;
  result_ref: string | null;
  checkpoint_json: string | null;
  resume_class: ResumeClass;
  deadline_at: number | null;
  missed_run_policy: MissedRunPolicy;
  hold_reason: string | null;
  delivery_pending: number;
  updated_at: number;
}

function rowToOccurrence(row: RawRow): RunOccurrence {
  return {
    occurrenceKey: row.occurrence_key,
    scope: row.scope,
    profile: row.profile,
    routineId: row.routine_id,
    routineRevision: row.routine_revision,
    slotUtc: row.slot_utc,
    owner: row.owner,
    workspace: row.workspace,
    destination: row.destination,
    state: row.state,
    generation: row.generation,
    claimerPid: row.claimer_pid,
    claimerId: row.claimer_id,
    claimedAt: row.claimed_at,
    dispatchedAt: row.dispatched_at,
    finishedAt: row.finished_at,
    leaseExpiresAt: row.lease_expires_at,
    nextCheckAt: row.next_check_at,
    outcomeTag: row.outcome_tag,
    outputPreview: row.output_preview,
    resultRef: row.result_ref,
    checkpointJson: row.checkpoint_json,
    resumeClass: row.resume_class,
    deadlineAt: row.deadline_at,
    missedRunPolicy: row.missed_run_policy,
    holdReason: row.hold_reason,
    deliveryPending: row.delivery_pending === 1,
    updatedAt: row.updated_at,
  };
}

export function openRunLedger(dbPath: string): Database {
  mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
  const db = new Database(dbPath, { create: true });
  // Set busy_timeout FIRST so concurrent processes opening a brand-new DB wait cleanly on WAL/DDL locks
  db.exec("PRAGMA busy_timeout = 5000;");
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      db.exec("PRAGMA journal_mode = WAL;");
      db.exec("PRAGMA synchronous = NORMAL;");
      db.exec(`
        CREATE TABLE IF NOT EXISTS ledger_meta (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS run_occurrences (
          occurrence_key TEXT PRIMARY KEY,
          scope TEXT NOT NULL,
          profile TEXT NOT NULL,
          routine_id TEXT NOT NULL,
          routine_revision TEXT NOT NULL,
          slot_utc TEXT NOT NULL,
          owner TEXT,
          workspace TEXT,
          destination TEXT,
          state TEXT NOT NULL,
          generation INTEGER NOT NULL DEFAULT 1,
          claimer_pid INTEGER,
          claimer_id TEXT,
          claimed_at INTEGER NOT NULL,
          dispatched_at INTEGER,
          finished_at INTEGER,
          lease_expires_at INTEGER,
          next_check_at INTEGER,
          outcome_tag TEXT,
          output_preview TEXT,
          result_ref TEXT,
          checkpoint_json TEXT,
          resume_class TEXT NOT NULL DEFAULT 'opaque_prompt',
          deadline_at INTEGER,
          missed_run_policy TEXT NOT NULL DEFAULT 'latest_only',
          hold_reason TEXT,
          delivery_pending INTEGER NOT NULL DEFAULT 0,
          updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_run_occ_routine_slot
          ON run_occurrences (scope, profile, routine_id, slot_utc);
        CREATE INDEX IF NOT EXISTS idx_run_occ_state
          ON run_occurrences (state, next_check_at);
        INSERT OR IGNORE INTO ledger_meta (key, value)
          VALUES ('schema_version', '${RUN_LEDGER_SCHEMA_VERSION}');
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
    // ignore chmod restrictions on some filesystems
  }
  return db;
}

function beginImmediateWithRetry(db: Database, maxAttempts = 8): void {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      db.exec("BEGIN IMMEDIATE");
      return;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (attempt < maxAttempts - 1 && /locked|busy/i.test(msg)) {
        Bun.sleepSync(15 * (attempt + 1));
        continue;
      }
      throw err;
    }
  }
}

export class RunLedger {
  readonly dbPath: string;
  private db: Database;

  constructor(dbPath = getRunLedgerPath()) {
    this.dbPath = dbPath;
    this.db = openRunLedger(dbPath);
  }

  close(): void {
    try {
      this.db.close();
    } catch {
      // already closed
    }
  }

  getOccurrence(occurrenceKey: string): RunOccurrence | null {
    const row = this.db
      .query<RawRow, [string]>("SELECT * FROM run_occurrences WHERE occurrence_key = ?")
      .get(occurrenceKey);
    return row ? rowToOccurrence(row) : null;
  }

  listOccurrences(opts?: {
    scope?: string;
    profile?: string;
    owner?: string;
    routineId?: string;
    states?: OccurrenceState[];
    limit?: number;
  }): RunOccurrence[] {
    const clauses: string[] = [];
    const params: Array<string | number> = [];
    if (opts?.scope) {
      clauses.push("scope = ?");
      params.push(opts.scope);
    }
    if (opts?.profile) {
      clauses.push("profile = ?");
      params.push(opts.profile);
    }
    if (opts?.owner) {
      clauses.push("owner = ?");
      params.push(opts.owner);
    }
    if (opts?.routineId) {
      clauses.push("routine_id = ?");
      params.push(opts.routineId);
    }
    if (opts?.states && opts.states.length > 0) {
      clauses.push(`state IN (${opts.states.map(() => "?").join(", ")})`);
      params.push(...opts.states);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const limit = Math.max(1, Math.min(500, opts?.limit ?? 100));
    params.push(limit);
    const rows = this.db
      .query<RawRow, Array<string | number>>(
        `SELECT * FROM run_occurrences ${where} ORDER BY updated_at DESC LIMIT ?`,
      )
      .all(...params);
    return rows.map(rowToOccurrence);
  }

  /**
   * Atomically claims a scheduled or manual occurrence inside a BEGIN IMMEDIATE transaction.
   * Concurrent CLI and daemon callers racing on the same slot yield exactly one winner.
   */
  claimOccurrence(input: ClaimOccurrenceInput): ClaimOccurrenceResult {
    const nowMs = input.nowMs ?? Date.now();
    const scope = (input.scope || "default").trim();
    const profile = (input.profile || "default").trim();
    const occurrenceKey = buildOccurrenceKey({
      scope,
      profile: input.keyProfile ?? profile,
      routineId: input.routineId,
      slotUtc: input.slotUtc,
      requestId: input.requestId,
    });
    const claimerPid = input.claimerPid ?? process.pid;
    const claimerId = input.claimerId ?? `proc_${process.pid}_${randomUUID().slice(0, 6)}`;
    const leaseExpiresAt = nowMs + Math.max(1_000, input.leaseMs ?? DEFAULT_CLAIM_LEASE_MS);
    const routineRevision = input.routineRevision ?? "v1";
    const resumeClass = input.resumeClass ?? "opaque_prompt";
    const missedRunPolicy = input.missedRunPolicy ?? "latest_only";
    const isPidAlive = input.isPidAlive ?? defaultIsPidAlive;

    beginImmediateWithRetry(this.db);
    try {
      const existingRow = this.db
        .query<RawRow, [string]>("SELECT * FROM run_occurrences WHERE occurrence_key = ?")
        .get(occurrenceKey);

      if (!existingRow) {
        this.db
          .query(
            `INSERT INTO run_occurrences (
              occurrence_key, scope, profile, routine_id, routine_revision, slot_utc,
              owner, workspace, destination, state, generation, claimer_pid, claimer_id,
              claimed_at, dispatched_at, finished_at, lease_expires_at, next_check_at,
              outcome_tag, output_preview, result_ref, checkpoint_json, resume_class,
              deadline_at, missed_run_policy, hold_reason, delivery_pending, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'claimed', 1, ?, ?, ?, NULL, NULL, ?, NULL, NULL, NULL, NULL, NULL, ?, ?, ?, NULL, 0, ?)`,
          )
          .run(
            occurrenceKey,
            scope,
            profile,
            input.routineId,
            routineRevision,
            input.slotUtc,
            input.owner ?? null,
            input.workspace ?? null,
            input.destination ?? null,
            claimerPid,
            claimerId,
            nowMs,
            leaseExpiresAt,
            resumeClass,
            input.deadlineAt ?? null,
            missedRunPolicy,
            nowMs,
          );
        const inserted = this.getOccurrence(occurrenceKey)!;
        this.db.exec("COMMIT");
        return { claimed: true, occurrence: inserted, generation: 1 };
      }

      const existing = rowToOccurrence(existingRow);

      // If previous winner died AFTER dispatch, transition to explicit uncertainty (never auto-replay!)
      if (existing.state === "dispatched") {
        const leaseExpired =
          existing.leaseExpiresAt !== null && existing.leaseExpiresAt <= nowMs;
        const pidDead =
          existing.claimerPid !== null &&
          existing.claimerPid !== process.pid &&
          !isPidAlive(existing.claimerPid);
        if (leaseExpired || pidDead) {
          this.db
            .query(
              `UPDATE run_occurrences
                 SET state = 'uncertain',
                     outcome_tag = 'uncertain_effect',
                     hold_reason = 'claimer_lost_after_dispatch',
                     updated_at = ?
               WHERE occurrence_key = ? AND generation = ? AND state = 'dispatched'`,
            )
            .run(nowMs, occurrenceKey, existing.generation);
          const updated = this.getOccurrence(occurrenceKey)!;
          this.db.exec("COMMIT");
          return {
            claimed: false,
            occurrence: updated,
            generation: updated.generation,
            reason: "uncertain",
          };
        }
        this.db.exec("COMMIT");
        return {
          claimed: false,
          occurrence: existing,
          generation: existing.generation,
          reason: "in_flight",
        };
      }

      // If previous winner died BEFORE dispatch (no side effects yet), safe pre-dispatch reclaim increments generation
      if (existing.state === "claimed" && existing.dispatchedAt === null) {
        const leaseExpired =
          existing.leaseExpiresAt !== null && existing.leaseExpiresAt <= nowMs;
        const pidDead =
          existing.claimerPid !== null &&
          existing.claimerPid !== process.pid &&
          !isPidAlive(existing.claimerPid);
        if ((input.allowPreDispatchRecovery ?? true) && (leaseExpired || pidDead)) {
          const nextGen = existing.generation + 1;
          this.db
            .query(
              `UPDATE run_occurrences
                 SET generation = ?,
                     claimer_pid = ?,
                     claimer_id = ?,
                     claimed_at = ?,
                     lease_expires_at = ?,
                     routine_revision = ?,
                     updated_at = ?
               WHERE occurrence_key = ? AND generation = ? AND state = 'claimed' AND dispatched_at IS NULL`,
            )
            .run(
              nextGen,
              claimerPid,
              claimerId,
              nowMs,
              leaseExpiresAt,
              routineRevision,
              nowMs,
              occurrenceKey,
              existing.generation,
            );
          const reclaimed = this.getOccurrence(occurrenceKey)!;
          this.db.exec("COMMIT");
          return {
            claimed: true,
            occurrence: reclaimed,
            generation: nextGen,
            recoveredPreDispatch: true,
          };
        }
        this.db.exec("COMMIT");
        return {
          claimed: false,
          occurrence: existing,
          generation: existing.generation,
          reason: "in_flight",
        };
      }

      this.db.exec("COMMIT");
      return {
        claimed: false,
        occurrence: existing,
        generation: existing.generation,
        reason: existing.state === "uncertain" ? "uncertain" : "duplicate",
      };
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  /** Transitions a claimed occurrence into 'dispatched' for the exact claim generation. */
  markDispatched(occurrenceKey: string, generation: number, nowMs = Date.now()): boolean {
    const res = this.db
      .query(
        `UPDATE run_occurrences
            SET state = 'dispatched',
                dispatched_at = ?,
                updated_at = ?
          WHERE occurrence_key = ? AND generation = ? AND state = 'claimed'`,
      )
      .run(nowMs, nowMs, occurrenceKey, generation);
    return res.changes === 1;
  }

  /**
   * Records a terminal or deferred outcome only if the caller still owns the active generation.
   * Late completions from a superseded generation are rejected.
   */
  completeOccurrence(
    occurrenceKey: string,
    generation: number,
    input: CompleteOccurrenceInput,
  ): CompleteOccurrenceResult {
    const nowMs = input.nowMs ?? Date.now();
    beginImmediateWithRetry(this.db);
    try {
      const row = this.db
        .query<RawRow, [string]>("SELECT * FROM run_occurrences WHERE occurrence_key = ?")
        .get(occurrenceKey);
      if (!row) {
        this.db.exec("ROLLBACK");
        return { accepted: false, reason: "not_found" };
      }
      if (row.generation !== generation) {
        this.db.exec("ROLLBACK");
        return { accepted: false, reason: "stale_generation", occurrence: rowToOccurrence(row) };
      }
      if (row.state !== "claimed" && row.state !== "dispatched") {
        this.db.exec("ROLLBACK");
        return { accepted: false, reason: "invalid_state", occurrence: rowToOccurrence(row) };
      }

      const isTerminal =
        input.state === "completed" ||
        input.state === "failed" ||
        input.state === "cancelled" ||
        input.state === "expired" ||
        input.state === "skipped_estop" ||
        input.state === "skipped_unchanged";

      this.db
        .query(
          `UPDATE run_occurrences
              SET state = ?,
                  outcome_tag = ?,
                  finished_at = ?,
                  output_preview = COALESCE(?, output_preview),
                  result_ref = COALESCE(?, result_ref),
                  checkpoint_json = CASE WHEN ? IS NOT NULL THEN ? ELSE checkpoint_json END,
                  hold_reason = ?,
                  next_check_at = ?,
                  delivery_pending = ?,
                  updated_at = ?
            WHERE occurrence_key = ? AND generation = ?`,
        )
        .run(
          input.state,
          input.outcomeTag ?? input.state,
          isTerminal ? nowMs : null,
          input.outputPreview ?? null,
          input.resultRef ?? null,
          input.checkpointJson !== undefined ? 1 : null,
          input.checkpointJson ?? null,
          input.holdReason ?? null,
          input.nextCheckAt ?? null,
          input.deliveryPending ? 1 : 0,
          nowMs,
          occurrenceKey,
          generation,
        );
      const updated = this.getOccurrence(occurrenceKey)!;
      this.db.exec("COMMIT");
      return { accepted: true, occurrence: updated };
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
   * Re-enters an existing held/deferred occurrence with a bumped attempt generation.
   * A resume NEVER creates a second initial claim row.
   */
  resumeOccurrence(
    occurrenceKey: string,
    opts?: {
      claimerPid?: number;
      claimerId?: string;
      leaseMs?: number;
      nowMs?: number;
      allowedStates?: OccurrenceState[];
    },
  ): { ok: true; occurrence: RunOccurrence; generation: number } | { ok: false; reason: string } {
    const nowMs = opts?.nowMs ?? Date.now();
    const allowed = opts?.allowedStates ?? ["held_quota", "deferred_busy", "waiting_input"];
    const claimerPid = opts?.claimerPid ?? process.pid;
    const claimerId = opts?.claimerId ?? `proc_${process.pid}_${randomUUID().slice(0, 6)}`;
    const leaseExpiresAt = nowMs + Math.max(1_000, opts?.leaseMs ?? DEFAULT_CLAIM_LEASE_MS);

    this.db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.db
        .query<RawRow, [string]>("SELECT * FROM run_occurrences WHERE occurrence_key = ?")
        .get(occurrenceKey);
      if (!row) {
        this.db.exec("ROLLBACK");
        return { ok: false, reason: "not_found" };
      }
      if (!allowed.includes(row.state)) {
        this.db.exec("ROLLBACK");
        return { ok: false, reason: `state_${row.state}_not_resumable` };
      }
      const nextGen = row.generation + 1;
      this.db
        .query(
          `UPDATE run_occurrences
              SET state = 'claimed',
                  generation = ?,
                  claimer_pid = ?,
                  claimer_id = ?,
                  claimed_at = ?,
                  dispatched_at = NULL,
                  lease_expires_at = ?,
                  hold_reason = NULL,
                  updated_at = ?
            WHERE occurrence_key = ? AND generation = ?`,
        )
        .run(
          nextGen,
          claimerPid,
          claimerId,
          nowMs,
          leaseExpiresAt,
          nowMs,
          occurrenceKey,
          row.generation,
        );
      const updated = this.getOccurrence(occurrenceKey)!;
      this.db.exec("COMMIT");
      return { ok: true, occurrence: updated, generation: nextGen };
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // ignore
      }
      throw err;
    }
  }

  /** Marks delivery completed without replaying the underlying work. */
  markDelivered(occurrenceKey: string, nowMs = Date.now()): boolean {
    const res = this.db
      .query(
        `UPDATE run_occurrences
            SET delivery_pending = 0,
                updated_at = ?
          WHERE occurrence_key = ?`,
      )
      .run(nowMs, occurrenceKey);
    return res.changes === 1;
  }

  /** Updates checkpoint metadata on an active or held occurrence. */
  updateCheckpoint(
    occurrenceKey: string,
    generation: number,
    checkpointJson: string,
    nowMs = Date.now(),
  ): boolean {
    const res = this.db
      .query(
        `UPDATE run_occurrences
            SET checkpoint_json = ?,
                updated_at = ?
          WHERE occurrence_key = ? AND generation = ?`,
      )
      .run(checkpointJson, nowMs, occurrenceKey, generation);
    return res.changes === 1;
  }

  /**
   * Reconciles orphaned occurrences after a crash or lease expiry:
   * - Dispatched runs become 'uncertain' (require reconciliation, never auto-replay).
   * - Pre-dispatch claims are reported as recoverable without duplicating effects.
   */
  reconcileOrphans(opts?: {
    nowMs?: number;
    isPidAlive?: (pid: number) => boolean;
  }): { markedUncertain: RunOccurrence[]; recoverablePreDispatch: RunOccurrence[] } {
    const nowMs = opts?.nowMs ?? Date.now();
    const isPidAlive = opts?.isPidAlive ?? defaultIsPidAlive;
    const markedUncertain: RunOccurrence[] = [];
    const recoverablePreDispatch: RunOccurrence[] = [];

    this.db.exec("BEGIN IMMEDIATE");
    try {
      const activeRows = this.db
        .query<RawRow, []>(
          "SELECT * FROM run_occurrences WHERE state IN ('claimed', 'dispatched')",
        )
        .all();

      for (const row of activeRows) {
        const expired = row.lease_expires_at !== null && row.lease_expires_at <= nowMs;
        const dead =
          row.claimer_pid !== null &&
          row.claimer_pid !== process.pid &&
          !isPidAlive(row.claimer_pid);
        if (!expired && !dead) continue;

        if (row.state === "dispatched") {
          this.db
            .query(
              `UPDATE run_occurrences
                  SET state = 'uncertain',
                      outcome_tag = 'uncertain_effect',
                      hold_reason = 'claimer_lost_after_dispatch',
                      updated_at = ?
                WHERE occurrence_key = ? AND generation = ? AND state = 'dispatched'`,
            )
            .run(nowMs, row.occurrence_key, row.generation);
          const updated = this.getOccurrence(row.occurrence_key);
          if (updated) markedUncertain.push(updated);
        } else if (row.state === "claimed" && row.dispatched_at === null) {
          recoverablePreDispatch.push(rowToOccurrence(row));
        }
      }

      this.db.exec("COMMIT");
      return { markedUncertain, recoverablePreDispatch };
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // ignore
      }
      throw err;
    }
  }

  /** Lists completed runs whose receipt/notification delivery is still pending. */
  listPendingDeliveries(owner?: string): RunOccurrence[] {
    const rows = owner
      ? this.db
          .query<RawRow, [string]>(
            "SELECT * FROM run_occurrences WHERE state = 'completed' AND delivery_pending = 1 AND owner = ? ORDER BY updated_at ASC",
          )
          .all(owner)
      : this.db
          .query<RawRow, []>(
            "SELECT * FROM run_occurrences WHERE state = 'completed' AND delivery_pending = 1 ORDER BY updated_at ASC",
          )
          .all();
    return rows.map(rowToOccurrence);
  }

  /**
   * Transitions a held/waiting/uncertain occurrence to a new non-executing state
   * (e.g., `expired`, `waiting_input`, `cancelled`) safely in SQLite.
   */
  transitionState(
    occurrenceKey: string,
    nextState: OccurrenceState,
    opts?: { holdReason?: string | null; outcomeTag?: string | null; nowMs?: number },
  ): RunOccurrence | null {
    const nowMs = opts?.nowMs ?? Date.now();
    const isTerminal =
      nextState === "completed" ||
      nextState === "failed" ||
      nextState === "cancelled" ||
      nextState === "expired";
    this.db
      .query(
        `UPDATE run_occurrences
            SET state = ?,
                outcome_tag = COALESCE(?, outcome_tag),
                hold_reason = ?,
                finished_at = CASE WHEN ? = 1 THEN COALESCE(finished_at, ?) ELSE finished_at END,
                updated_at = ?
          WHERE occurrence_key = ?`,
      )
      .run(
        nextState,
        opts?.outcomeTag ?? nextState,
        opts?.holdReason ?? null,
        isTerminal ? 1 : 0,
        nowMs,
        nowMs,
        occurrenceKey,
      );
    return this.getOccurrence(occurrenceKey);
  }

  /**
   * Retries ONLY notification/receipt delivery for a completed run whose receipt was lost.
   * Never replays underlying work; guarantees no duplicate send once delivered.
   */
  async retryPendingDelivery(
    occurrenceKey: string,
    deliver: (occ: RunOccurrence, payload?: string) => Promise<{ ok: boolean; error?: string }>,
    opts?: { nowMs?: number },
  ): Promise<{ delivered: boolean; skipped?: boolean; reason?: string; error?: string }> {
    const occ = this.getOccurrence(occurrenceKey);
    if (!occ) return { delivered: false, skipped: true, reason: "not_found" };
    if (occ.state !== "completed") {
      return { delivered: false, skipped: true, reason: `state_${occ.state}_not_completed` };
    }
    if (!occ.deliveryPending) {
      return { delivered: false, skipped: true, reason: "already_delivered" };
    }
    const ck = parseSafeResumeCheckpoint(occ.checkpointJson);
    const res = await deliver(occ, ck?.deliveryPayload ?? occ.outputPreview ?? undefined);
    if (!res.ok) {
      return { delivered: false, error: res.error ?? "delivery_failed" };
    }
    this.markDelivered(occurrenceKey, opts?.nowMs ?? Date.now());
    return { delivered: true };
  }

  /**
   * Evaluates a held/pending occurrence on wake without replaying uncertain or unsafe effects.
   * Validates: uncertain state (V17), delivery-only retry, deadline expiry, resumeClass,
   * original workspace match (blocks cross-project execution), and current permissions.
   */
  evaluateSafeResume(
    occurrenceKey: string,
    env: {
      nowMs?: number;
      currentWorkspace?: string;
      checkPermissions?: (required: string[]) => boolean;
      canAdmit?: (occ: RunOccurrence, checkpoint: SafeResumeCheckpoint) => { allow: boolean; reason: string };
    },
  ): SafeResumePlanAction {
    const nowMs = env.nowMs ?? Date.now();
    const occ = this.getOccurrence(occurrenceKey);
    if (!occ) {
      throw new Error(`Occurrence "${occurrenceKey}" not found.`);
    }

    // 1. Lost receipt after completed work -> retry delivery ONLY, never replay work
    if (occ.state === "completed" && occ.deliveryPending) {
      const ck = parseSafeResumeCheckpoint(occ.checkpointJson);
      return {
        action: "retry_delivery_only",
        occurrence: occ,
        deliveryPayload: ck?.deliveryPayload ?? occ.outputPreview ?? undefined,
      };
    }

    // 2. Uncertain effect after crash/lost worker -> NEVER auto-replay (V17)
    if (occ.state === "uncertain") {
      return {
        action: "needs_input",
        occurrence: occ,
        reason: "Previous run has an uncertain effect after dispatch; reconcile manually before retrying.",
      };
    }

    // 3. Only held/deferred occurrences are candidates for wake-up resume
    if (occ.state !== "held_quota" && occ.state !== "deferred_busy") {
      return {
        action: "skip",
        occurrence: occ,
        reason: `Occurrence state "${occ.state}" does not require wake-up resume.`,
      };
    }

    // 4. Unsupported or non-idempotent resumeClass -> needs explicit owner input
    const ck = parseSafeResumeCheckpoint(occ.checkpointJson);
    const effectiveClass: ResumeClass = ck?.resumeClass ?? occ.resumeClass;
    if (!isAutoResumableClass(effectiveClass)) {
      const updated =
        this.transitionState(occurrenceKey, "waiting_input", {
          holdReason: `needs_input:resume_class_${effectiveClass}`,
          nowMs,
        }) ?? occ;
      return {
        action: "needs_input",
        occurrence: updated,
        reason: `Resume class "${effectiveClass}" cannot be auto-replayed safely; owner confirmation required.`,
      };
    }

    // 5. Deadline check -> expire stale reminders or missed windows
    const deadlineAtMs = ck?.deadlineAtMs ?? null;
    if (deadlineAtMs !== null && nowMs > deadlineAtMs) {
      const updated =
        this.transitionState(occurrenceKey, "expired", {
          holdReason: "deadline_passed",
          outcomeTag: "expired",
          nowMs,
        }) ?? occ;
      return {
        action: "expired",
        occurrence: updated,
        reason: "Resume deadline passed; expired instead of replaying stale work.",
      };
    }

    if (!ck) {
      const updated =
        this.transitionState(occurrenceKey, "waiting_input", {
          holdReason: "missing_checkpoint",
          nowMs,
        }) ?? occ;
      return {
        action: "needs_input",
        occurrence: updated,
        reason: "Missing safe-resume checkpoint metadata; owner confirmation required.",
      };
    }

    // 6. Workspace verification -> NEVER execute across switched projects
    if (
      env.currentWorkspace &&
      resolve(env.currentWorkspace) !== resolve(ck.originalWorkspace)
    ) {
      const updated =
        this.transitionState(occurrenceKey, "waiting_input", {
          holdReason: "workspace_changed",
          nowMs,
        }) ?? occ;
      return {
        action: "needs_input",
        occurrence: updated,
        reason: `Workspace changed from "${ck.originalWorkspace}" to "${env.currentWorkspace}"; blocked cross-project resume.`,
      };
    }

    // 7. Permission re-verification on wake -> revoke access blocks auto-resume
    if (ck.requiredPermissions && ck.requiredPermissions.length > 0 && env.checkPermissions) {
      if (!env.checkPermissions(ck.requiredPermissions)) {
        const updated =
          this.transitionState(occurrenceKey, "waiting_input", {
            holdReason: "permissions_revoked",
            nowMs,
          }) ?? occ;
        return {
          action: "needs_input",
          occurrence: updated,
          reason: `Required permissions revoked (${ck.requiredPermissions.join(", ")}); owner action required.`,
        };
      }
    }

    // 8. Re-check fresh quota/admission on wake
    if (env.canAdmit) {
      const adm = env.canAdmit(occ, ck);
      if (!adm.allow) {
        return {
          action: "stay_held",
          occurrence: occ,
          reason: adm.reason,
        };
      }
    }

    return {
      action: "resume",
      occurrence: occ,
      checkpoint: ck,
    };
  }

  /**
   * Applies missed-run catch-up rules across a batch of held/pending occurrences:
   * - `latest_only`: collapses multiple missed slots for one routine into ONE catch-up run (marks older slots `expired`).
   * - `expire`: expires occurrences past their deadline (e.g. old reminders).
   * - `preserve`: keeps every distinct occurrence intact (e.g. two distinct user requests).
   */
  applyCatchUpPolicies(
    occurrences: RunOccurrence[],
    nowMs = Date.now(),
  ): {
    runnable: RunOccurrence[];
    expired: RunOccurrence[];
  } {
    const runnable: RunOccurrence[] = [];
    const expired: RunOccurrence[] = [];
    const latestOnlyByRoutine = new Map<string, RunOccurrence[]>();

    for (const occ of occurrences) {
      const ck = parseSafeResumeCheckpoint(occ.checkpointJson);
      if (occ.missedRunPolicy === "expire") {
        const deadline = ck?.deadlineAtMs ?? null;
        if (deadline !== null && nowMs > deadline) {
          const updated =
            this.transitionState(occ.occurrenceKey, "expired", {
              holdReason: "expired_missed_run",
              outcomeTag: "expired",
              nowMs,
            }) ?? occ;
          expired.push(updated);
          continue;
        }
        runnable.push(occ);
        continue;
      }

      if (occ.missedRunPolicy === "latest_only") {
        const list = latestOnlyByRoutine.get(occ.routineId) ?? [];
        list.push(occ);
        latestOnlyByRoutine.set(occ.routineId, list);
        continue;
      }

      // "preserve": keep each distinct occurrence
      runnable.push(occ);
    }

    for (const [, group] of latestOnlyByRoutine) {
      const sorted = [...group].sort((a, b) => a.slotUtc.localeCompare(b.slotUtc));
      const latest = sorted[sorted.length - 1]!;
      for (let i = 0; i < sorted.length - 1; i += 1) {
        const older = sorted[i]!;
        const updated =
          this.transitionState(older.occurrenceKey, "expired", {
            holdReason: "superseded_by_latest_only",
            outcomeTag: "expired",
            nowMs,
          }) ?? older;
        expired.push(updated);
      }
      runnable.push(latest);
    }

    return { runnable, expired };
  }
}

export function withRunLedger<T>(dbPath: string, fn: (ledger: RunLedger) => T): T {
  const ledger = new RunLedger(dbPath);
  try {
    return fn(ledger);
  } finally {
    ledger.close();
  }
}
