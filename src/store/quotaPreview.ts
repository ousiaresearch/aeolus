import { Database } from "bun:sqlite";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { isEstopActive } from "../remote/remoteConfig.js";
import { formatBps, type WindowPair } from "./admissionCore.js";
import { getScheduleRoutineRevision, isBriefingSchedule, matchesCronExpression, type ScheduledAutomation } from "./scheduleSpec.js";
import { resolveCapacityScopePaths } from "./profile.js";
import { classifyModelPoolStrict, getBucketRemainingBps, isFreshQuotaTimestamp, readQuotaGroupWindows, type FirstPartyQuotaSnapshot } from "./quota.js";
import {
  getActiveReservation, getEffectiveReserveBps, getEffectiveWeeklyBudgetBps, previewReservationQueue,
  type QueuedRoutinePreviewItem, type ReservationPool, type ReservationPolicyFile, type ValidatedReservation,
} from "./reservations.js";

import { MAX_RECENT_SAMPLES_WINDOW, MIN_CLEAN_SAMPLES_FOR_ESTIMATE, readPendingScopeSpend, readWeeklySpentBps, type CapacityWindowSelection } from "./routineCost.js";

const MINUTE_MS = 60_000;
const PREVIEW_HORIZON_MS = 24 * 60 * MINUTE_MS;

type StoredSchedule = ScheduledAutomation & { owner?: string; profile?: string };
type PreviewSchedule = QueuedRoutinePreviewItem & { model?: string; effort?: string; costSamples?: number };

function readSchedules(dir: string): StoredSchedule[] | null {
  try {
    const raw: unknown = JSON.parse(readFileSync(join(dir, "schedules.json"), "utf8"));
    if (!Array.isArray(raw) || raw.some((s) => !s || typeof s.id !== "string" ||
      typeof s.name !== "string" || typeof s.cron !== "string" || typeof s.prompt !== "string" ||
      typeof s.model !== "string" || typeof s.enabled !== "boolean")) return null;
    return raw as StoredSchedule[];
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ENOENT" ? [] : null;
  }
}

function readQuotaPreviewSchedules(opts: {
  dir: string;
  profile: string;
  owner: string;
  pool: ReservationPool;
  nowMs: number;
  endAtMs?: number;
}): { queue: PreviewSchedule[]; note: string; known: boolean } {
  const schedules = readSchedules(opts.dir);
  if (!schedules) return { queue: [], note: "Cannot verify: this profile's schedules could not be read.", known: false };
  const minute = Math.floor(opts.nowMs / MINUTE_MS) * MINUTE_MS;
  const last = Math.min(minute + PREVIEW_HORIZON_MS + MINUTE_MS, opts.endAtMs ?? Infinity);
  const queue: PreviewSchedule[] = [];
  const candidates = schedules.flatMap((job) => {
    if (!job.enabled || job.paused || (job.owner && job.owner !== opts.owner) ||
      (job.profile && job.profile !== opts.profile)) return [];
    const local = isBriefingSchedule(job);
    const pool = classifyModelPoolStrict(job.model);
    if (!local && pool !== "unknown" && pool !== opts.pool) return [];
    return [{ job, local, pool }];
  });
  // The scheduler uses the host clock, not the reservation's timezone. Visit
  // slots chronologically and preserve the scheduler's file order within each slot.
  const pending = new Set(candidates);
  for (let at = minute + MINUTE_MS; at < last && pending.size > 0; at += MINUTE_MS) {
    const slot = new Date(at);
    for (const candidate of pending) {
      const { job, local, pool } = candidate;
      if (!matchesCronExpression(job.cron, slot)) continue;
      pending.delete(candidate);
      const revision = getScheduleRoutineRevision(job);
      queue.push({
        id: job.id, label: job.name, revision, slot: slot.toISOString(),
        mode: local ? "local" : "background", upper: local ? [0, 0] : [null, null],
        model: !local && pool === opts.pool ? job.model : undefined, effort: job.effort,
        limitation: local ? undefined : pool === "unknown" ? "Model pool unknown." : "Learning routine cost.",
      });
    }
  }
  const note = `Scope: next occurrence per enabled schedule (host cron clock, through ${new Date(last).toISOString()}, end exclusive). ` +
    (pending.size > 0 ? `${pending.size} enabled schedule(s) have no slot in this horizon. ` : "") +
    "Excludes repeats, current/past slots, and other routine types. This is a policy simulation, not a launch forecast.";
  return { queue, note, known: true };
}

interface PreviewCosts {
  committedBps: WindowPair<number>;
  weeklySpentBps: number;
  unsettledCount: number;
}

function readPreviewCosts(opts: CapacityWindowSelection & {
  dir: string; scope: string; profile: string; pool: ReservationPool; nowMs: number;
}, queue: PreviewSchedule[]): PreviewCosts | null {
  const { costLedgerPath } = resolveCapacityScopePaths({ baseDir: opts.dir, scope: opts.scope });
  let db: Database | undefined;
  try {
    try {
      statSync(costLedgerPath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return { committedBps: [0, 0], weeklySpentBps: 0, unsettledCount: 0 };
      throw err;
    }
    // The writable store initializes/migrates the ledger. Preview uses a read
    // transaction on the existing schema instead, never trains or books spend.
    db = new Database(costLedgerPath, { readonly: true });
    const conn = db;
    return conn.transaction((): PreviewCosts => {
      const totals = readPendingScopeSpend(conn, opts.scope, opts.pool, opts);
      const weeklySpentBps = readWeeklySpentBps(conn, opts.scope, opts.pool, opts);
      const recent = conn.query<{ fiveHour: number; weekly: number }, [string, string, string, string, string, string, string, number]>(`
        SELECT observed_5h_bps AS fiveHour, observed_weekly_bps AS weekly FROM routine_cost_runs
         WHERE scope = ? AND profile = ? AND routine_id = ? AND routine_revision = ? AND pool = ?
           AND effective_model = ? AND effort = ? AND input_size_band = 'medium'
           AND settled = 1 AND sample_class = 'clean' AND outcome = 'completed'
           AND observed_5h_bps IS NOT NULL AND observed_weekly_bps IS NOT NULL
         ORDER BY settled_at DESC LIMIT ?
      `);
      for (const job of queue) {
        if (!job.model || !job.revision) continue;
        const rows = recent.all(opts.scope, opts.profile, job.id, job.revision, opts.pool, job.model, job.effort ?? "default", MAX_RECENT_SAMPLES_WINDOW);
        job.costSamples = rows.length;
        if (rows.length >= MIN_CLEAN_SAMPLES_FOR_ESTIMATE) {
          job.upper = [Math.max(...rows.map((r) => r.fiveHour)), Math.max(...rows.map((r) => r.weekly))];
          job.limitation = undefined;
        } else {
          job.limitation = `Learning routine cost (${rows.length}/${MIN_CLEAN_SAMPLES_FOR_ESTIMATE} clean runs).`;
        }
      }
      return { committedBps: [totals.committed5hBps, totals.committedWeeklyBps], weeklySpentBps, unsettledCount: totals.unsettledCount };
    })();
  } catch {
    return null;
  } finally {
    db?.close();
  }
}

export interface QuotaPreviewSources {
  profile?: string;
  owner?: string;
  quota?: FirstPartyQuotaSnapshot | null;
  modelId?: string;
  queue?: ReadonlyArray<QueuedRoutinePreviewItem>;
  weeklySpentBps?: number;
  committedBps?: WindowPair<number>;
  weeklyPromisedBps?: number;
}

export function buildQuotaPreview(opts: QuotaPreviewSources & {
  dir: string;
  scope: string;
  owner: string;
  profile: string;
  pool: ReservationPool;
  target?: ValidatedReservation;
  policy: ReservationPolicyFile;
  floorBps: WindowPair<number>;
  nowMs: number;
  maxAgeMs: number;
}): { message: string; token?: string } {
  if (opts.policy.unreadable) return { message: "Cannot verify: reservation policy is unreadable." };
  const active = getActiveReservation(opts.policy, opts.pool, opts.nowMs);
  const reservation = opts.target ?? active;
  const schedules = opts.queue ? { queue: opts.queue, known: true, note: "" }
    : readQuotaPreviewSchedules({ ...opts, endAtMs: reservation?.endAtMs });
  const reserveBps: WindowPair<number> = opts.target
    ? opts.target.protectedWindow === "weekly" ? [0, opts.target.targetBps] : [opts.target.targetBps, 0]
    : getEffectiveReserveBps(opts.policy, opts.pool, opts.nowMs);
  const poolGroup = opts.pool === "gemini" ? opts.quota?.gemini : opts.quota?.thirdParty;
  const windows = readQuotaGroupWindows(poolGroup);
  const fetchedAt = opts.quota?.fetchedAt;
  const remainingBps: WindowPair<number | null> = [getBucketRemainingBps(windows.fiveHour), getBucketRemainingBps(windows.weekly)];
  const stale = opts.quota != null && !isFreshQuotaTimestamp(fetchedAt, opts.nowMs, opts.maxAgeMs);
  const dataOK = Boolean(opts.quota && !opts.quota.error && windows.valid &&
    remainingBps[0] !== null && remainingBps[1] !== null);
  const { resetAt } = windows;
  const resetPending = opts.nowMs >= resetAt;
  const queue: PreviewSchedule[] = schedules.queue.map((job) => ({ ...job }));
  const observedAt = dataOK && !stale && !resetPending ? fetchedAt : undefined;
  const costs = readPreviewCosts({
    ...opts,
    currentFiveHourWindow: observedAt === undefined ? undefined : { resetAtMs: windows.reset5hAt, fetchedAtMs: observedAt },
    currentWeeklyWindow: observedAt === undefined ? undefined : { resetAtMs: windows.resetWeeklyAt, fetchedAtMs: observedAt },
  }, queue);
  const candidateToken = Boolean(opts.target && schedules.known && costs);
  const weeklyBudgetBps = getEffectiveWeeklyBudgetBps(opts.policy, opts.pool);
  const committedBps = opts.committedBps ?? costs?.committedBps ?? [0, 0];
  const weeklySpentBps = opts.weeklySpentBps ?? costs?.weeklySpentBps ?? 0;
  const estop = isEstopActive(join(opts.dir, "ESTOP"));
  const preview = previewReservationQueue({
    pool: opts.pool, modelId: opts.modelId, policyRevision: opts.policy.revision, remainingBps,
    floorBps: opts.floorBps, reserveBps, committedBps, weeklyBudgetBps, weeklySpentBps,
    weeklyPromisedBps: opts.weeklyPromisedBps ?? committedBps[1], dataOK: dataOK && Boolean(costs),
    stale, resetPending, estop, showToken: candidateToken,
    queue: queue.map((job) => ({ ...job, resetPending: job.resetPending || Boolean(job.slot && Date.parse(job.slot) >= resetAt) })),
    tokenContext: {
      clockMinute: Math.floor(opts.nowMs / MINUTE_MS), hostClock: Intl.DateTimeFormat().resolvedOptions().timeZone,
      dir: opts.dir, profile: opts.profile, owner: opts.owner, scope: opts.scope, target: opts.target,
      active, savedReservation: opts.policy.reservations[opts.pool], policyUpdatedAt: opts.policy.updatedAt,
      telemetry: [fetchedAt, opts.quota?.error, poolGroup?.fiveHour, poolGroup?.weekly],
      costSamples: queue.map((job) => job.costSamples), unsettledCount: costs?.unsettledCount,
    },
  });
  const message = [
    preview.summaryText,
    reservation && `Local target window: ${reservation.date} ${reservation.startLocal} → ${reservation.endDate} ${reservation.endLocal} ${reservation.timeZone}. When enforced, the target applies from save until the end time.`,
    resetAt === -Infinity ? "Cannot verify provider capacity: a quota reset timestamp is invalid."
      : !dataOK ? "Cannot verify provider capacity: no valid quota telemetry for both windows."
      : stale ? "Cannot verify provider capacity: quota telemetry is stale."
      : resetPending ? "Cannot verify provider capacity: a quota window reset is awaiting a new observation."
      : "Uses the last available quota reading; no future replenishment is assumed.",
    costs ? `Scope commitments: 5h=${formatBps(committedBps[0])}, weekly=${formatBps(committedBps[1])}; weekly spent=${formatBps(weeklySpentBps)}; weekly cap=${Number.isFinite(weeklyBudgetBps) ? formatBps(weeklyBudgetBps) : "none"}.`
      : "Cannot verify commitments or learned costs: the local cost ledger is unreadable.",
    schedules.note,
    candidateToken && "To apply this snapshot, replace --dry-run with --preview-token=<token> before the clock minute or any inputs change.",
  ].filter(Boolean).join("\n");
  return { message, token: candidateToken ? preview.previewToken : undefined };
}
