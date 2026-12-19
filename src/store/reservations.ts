import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
  DEFAULT_ADMISSION_MARGIN_BPS,
  evaluateAdmissionVector,
  formatBps,
  type AdmissionMode,
  type AdmissionVerdict,
  type WindowPair,
} from "./admissionCore.js";
import { AEOLUS_DIR } from "./discovery.js";
import { resolveCapacityScopePaths } from "./profile.js";

export type ReservationPool = "gemini" | "third_party";
export type ProtectedWindow = "5h" | "weekly";

export interface TimedReservation {
  id: string;
  pool: ReservationPool;
  protectedWindow: ProtectedWindow;
  /** Target balance to keep protected, in basis points (0..10000; 100 = 1%). */
  targetBps: number;
  /** Explicit YYYY-MM-DD local start date. */
  date: string;
  /** Explicit YYYY-MM-DD local end date (may be next day when crossing midnight). */
  endDate: string;
  /** Validated IANA time zone (e.g. "America/New_York", "UTC"). */
  timeZone: string;
  /** Local wall-clock start time "HH:MM". */
  startLocal: string;
  /** Local wall-clock end time "HH:MM". */
  endLocal: string;
  /** Resolved UTC epoch milliseconds for start/end. */
  startAtMs: number;
  endAtMs: number;
  label?: string;
  /** Optional opt-in expiring-capacity backlog allowance (D02 — off by default). */
  allowExpiringBacklog?: boolean;
  releasedAtMs?: number | null;
  cancelledAtMs?: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface WeeklyBackgroundBudget {
  pool: ReservationPool;
  /** Local weekly background allowance in basis points (0..10000). */
  budgetBps: number;
  updatedAt: string;
}

export interface ReservationPolicyFile {
  version: 1;
  scope: string;
  revision: number;
  reservations: Partial<Record<ReservationPool, TimedReservation>>;
  weeklyBudgets: Partial<Record<ReservationPool, WeeklyBackgroundBudget>>;
  updatedAt: string;
  corruptQuarantinedPath?: string;
  unreadable?: true;
}

export interface ReservationStoreOptions {
  dir?: string;
  scope?: string;
  baseDir?: string;
  homeDir?: string;
}

export interface SaveReservationInput {
  pool: ReservationPool;
  targetBps: number;
  protectedWindow?: ProtectedWindow;
  /** Explicit YYYY-MM-DD date. Required when a local time would otherwise be ambiguous. */
  date?: string;
  endDate?: string;
  timeZone: string;
  startLocal: string;
  endLocal: string;
  label?: string;
  /** If true, caller confirmed the date explicitly when using relative/date-less text. */
  dateConfirmed?: boolean;
  nowMs?: number;
  /** Optional preview token to verify nothing changed since dry-run preview. */
  expectedPreviewToken?: string;
  currentPreviewToken?: string;
  expectedPolicyRevision?: number;
}

export interface SaveReservationResult {
  ok: boolean;
  reservation?: TimedReservation;
  policy?: ReservationPolicyFile;
  needsDateConfirmation?: boolean;
  suggestedDate?: string;
  stalePreview?: boolean;
  error?: string;
}

export interface QueuedRoutinePreviewItem {
  id: string;
  label: string;
  revision?: string;
  slot?: string;
  limitation?: string;
  resetPending?: boolean;
  mode: AdmissionMode;
  upper: WindowPair<number | null>;
  changeOnly?: boolean;
  changed?: boolean;
  cacheExpired?: boolean;
  unknownOutcome?: boolean;
  duplicate?: boolean;
  enabled?: boolean;
}

export interface PreviewQueueItemOutcome {
  id: string;
  label: string;
  verdict: AdmissionVerdict;
  allow: boolean;
  reason: string;
  projectedRemainingBps: WindowPair<number | null>;
  committedBeforeBps: WindowPair<number>;
  committedAfterBps: WindowPair<number>;
  weeklyPromisedAfterBps: number;
}

export interface QueuePreviewSummary {
  /** Pure dry-run marker: preview never mutates persisted policy. */
  dryRun: true;
  pool: ReservationPool;
  modelId?: string;
  policyRevision: number;
  previewToken: string;
  reserveBps: WindowPair<number>;
  floorBps: WindowPair<number>;
  marginBps: WindowPair<number>;
  weeklyBudgetBps: number;
  items: PreviewQueueItemOutcome[];
  admittedIds: string[];
  heldIds: string[];
  firstHold: PreviewQueueItemOutcome | null;
  /** Comparison against releasing / deferring the reservation (reserve = [0, 0]). */
  withoutReservation: {
    admittedIds: string[];
    heldIds: string[];
    firstHold: PreviewQueueItemOutcome | null;
    newlyAdmittedIfDeferredIds: string[];
  };
  summaryText: string;
}

export function resolveReservationsPath(opts?: ReservationStoreOptions): string {
  if (opts?.scope || opts?.baseDir || opts?.homeDir) {
    return resolveCapacityScopePaths({
      scope: opts.scope,
      baseDir: opts.baseDir,
      homeDir: opts.homeDir,
    }).reservationsPath;
  }
  return join(opts?.dir ?? AEOLUS_DIR, "reservations.json");
}

export function isValidIanaTimeZone(tz: string): boolean {
  if (!tz || typeof tz !== "string" || !tz.trim() || /^[+-]/.test(tz.trim())) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz.trim() }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

export function parseHhMm(raw: string): { hour: number; minute: number; normalized: string } | null {
  const m = raw.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const hour = Number.parseInt(m[1]!, 10);
  const minute = Number.parseInt(m[2]!, 10);
  if (!Number.isFinite(hour) || !Number.isFinite(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    return null;
  }
  return {
    hour,
    minute,
    normalized: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
  };
}

export function parseIsoDate(raw: string): { year: number; month: number; day: number; normalized: string } | null {
  const m = raw.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const year = Number.parseInt(m[1]!, 10);
  const month = Number.parseInt(m[2]!, 10);
  const day = Number.parseInt(m[3]!, 10);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() + 1 !== month ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  return {
    year,
    month,
    day,
    normalized: `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
  };
}

export function addDaysToIsoDate(isoDate: string, days: number): string {
  const parsed = parseIsoDate(isoDate);
  if (!parsed) return isoDate;
  const d = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day + days));
  return `${String(d.getUTCFullYear()).padStart(4, "0")}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

export function formatLocalDateInZone(nowMs: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(nowMs));
  const y = parts.find((p) => p.type === "year")?.value ?? "1970";
  const m = parts.find((p) => p.type === "month")?.value ?? "01";
  const d = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${y}-${m}-${d}`;
}

function getZonedWallParts(utcMs: number, timeZone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
} {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(utcMs));
  const num = (t: string) => Number.parseInt(parts.find((p) => p.type === t)?.value ?? "0", 10);
  const hour = num("hour") % 24;
  return {
    year: num("year"),
    month: num("month"),
    day: num("day"),
    hour,
    minute: num("minute"),
  };
}

/**
 * Converts a local wall time `(YYYY-MM-DD, HH:MM, IANA timeZone)` into UTC ms.
 * Detects nonexistent spring-forward wall times and ambiguous fall-back wall times.
 */
export function resolveLocalWallTimeToUtcMs(
  isoDate: string,
  hhmm: string,
  timeZone: string,
): { ok: true; utcMs: number; ambiguousDst: boolean } | { ok: false; error: string } {
  if (!isValidIanaTimeZone(timeZone)) {
    return { ok: false, error: `Invalid IANA time zone: "${timeZone}".` };
  }
  const d = parseIsoDate(isoDate);
  if (!d) {
    return { ok: false, error: `Invalid date "${isoDate}". Expected YYYY-MM-DD.` };
  }
  const t = parseHhMm(hhmm);
  if (!t) {
    return { ok: false, error: `Invalid time "${hhmm}". Expected HH:MM (24-hour).` };
  }

  const targetAsUtc = Date.UTC(d.year, d.month - 1, d.day, t.hour, t.minute, 0, 0);
  // Fixed-point refinement for timezone offset
  let guess = targetAsUtc;
  for (let i = 0; i < 4; i += 1) {
    const p = getZonedWallParts(guess, timeZone);
    const seenAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, 0, 0);
    const diff = targetAsUtc - seenAsUtc;
    if (diff === 0) break;
    guess += diff;
  }

  const check = getZonedWallParts(guess, timeZone);
  if (
    check.year !== d.year ||
    check.month !== d.month ||
    check.day !== d.day ||
    check.hour !== t.hour ||
    check.minute !== t.minute
  ) {
    return {
      ok: false,
      error: `Local wall time ${d.normalized} ${t.normalized} does not exist in ${timeZone} (DST gap).`,
    };
  }

  // Check if ±1 hour also maps to the exact same wall clock (fall-back DST ambiguity)
  const earlier = getZonedWallParts(guess - 3_600_000, timeZone);
  const later = getZonedWallParts(guess + 3_600_000, timeZone);
  const sameAs = (p: typeof check) =>
    p.year === d.year &&
    p.month === d.month &&
    p.day === d.day &&
    p.hour === t.hour &&
    p.minute === t.minute;
  const ambiguousDst = sameAs(earlier) || sameAs(later);

  return { ok: true, utcMs: guess, ambiguousDst };
}

function defaultPolicyFile(scope = "default"): ReservationPolicyFile {
  return {
    version: 1,
    scope,
    revision: 0,
    reservations: {},
    weeklyBudgets: {},
    updatedAt: new Date(0).toISOString(),
  };
}

function quarantineCorruptPolicyFile(path: string, err: unknown): string | undefined {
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
      `[reservations] Corrupt reservation policy JSON at ${path} quarantined to ${quarantinePath} (${detail}); returning empty safe policy.`,
    );
    return quarantinePath;
  } catch (qErr) {
    const detail = qErr instanceof Error ? qErr.message : String(qErr);
    console.warn(
      `[reservations] Corrupt reservation policy JSON at ${path} could not be quarantined (${detail}); returning empty safe policy.`,
    );
    return undefined;
  }
}

export function loadReservationPolicy(opts?: ReservationStoreOptions, readOnly = false): ReservationPolicyFile {
  const path = resolveReservationsPath(opts);
  const scope = opts?.scope ?? "default";
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Expected JSON object at root");
    }
    const raw = parsed as Partial<ReservationPolicyFile>;
    return {
      version: 1,
      scope: typeof raw.scope === "string" && raw.scope ? raw.scope : scope,
      revision: typeof raw.revision === "number" && Number.isFinite(raw.revision) ? raw.revision : 0,
      reservations: raw.reservations && typeof raw.reservations === "object" ? raw.reservations : {},
      weeklyBudgets: raw.weeklyBudgets && typeof raw.weeklyBudgets === "object" ? raw.weeklyBudgets : {},
      updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date(0).toISOString(),
    };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return defaultPolicyFile(scope);
    if (readOnly) return { ...defaultPolicyFile(scope), unreadable: true };
    const quarantinedPath = quarantineCorruptPolicyFile(path, err);
    return {
      ...defaultPolicyFile(scope),
      ...(quarantinedPath ? { corruptQuarantinedPath: quarantinedPath } : {}),
    };
  }
}

function writePolicyAtomic(policy: ReservationPolicyFile, opts?: ReservationStoreOptions): ReservationPolicyFile {
  const path = resolveReservationsPath(opts);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const { corruptQuarantinedPath: _ignored, ...persistable } = policy;
  const tmp = `${path}.tmp.${process.pid}.${Date.now()}.${randomBytes(6).toString("hex")}`;
  writeFileSync(tmp, `${JSON.stringify(persistable, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  renameSync(tmp, path);
  try {
    chmodSync(path, 0o600);
  } catch {
    // ignore chmod restrictions
  }
  return persistable;
}

/**
 * Returns the active timed reservation for a pool, or null when absent, released,
 * cancelled, or expired (`nowMs >= endAtMs`). Expired reservations NEVER strand work.
 */
export function getActiveReservation(
  policy: ReservationPolicyFile,
  pool: ReservationPool,
  nowMs = Date.now(),
): TimedReservation | null {
  const res = policy.reservations[pool];
  if (!res) return null;
  if (typeof res.releasedAtMs === "number" && res.releasedAtMs > 0) return null;
  if (typeof res.cancelledAtMs === "number" && res.cancelledAtMs > 0) return null;
  if (nowMs >= res.endAtMs) return null;
  return res;
}

/**
 * Returns the active reserve vector `[5hBps, weeklyBps]` for admission checks.
 * Returns `[0, 0]` when no reservation is active or when the reservation has expired.
 */
export function getEffectiveReserveBps(
  policy: ReservationPolicyFile,
  pool: ReservationPool,
  nowMs = Date.now(),
): WindowPair<number> {
  const active = getActiveReservation(policy, pool, nowMs);
  if (!active) return [0, 0];
  return active.protectedWindow === "weekly" ? [0, active.targetBps] : [active.targetBps, 0];
}

export function getEffectiveWeeklyBudgetBps(
  policy: ReservationPolicyFile,
  pool: ReservationPool,
): number {
  const entry = policy.weeklyBudgets[pool];
  if (!entry || !Number.isFinite(entry.budgetBps)) return Number.POSITIVE_INFINITY;
  return entry.budgetBps;
}

export type ValidatedReservation = Omit<TimedReservation,
  "id" | "allowExpiringBacklog" | "releasedAtMs" | "cancelledAtMs" | "createdAt" | "updatedAt">;

/** Resolve and validate a proposed reservation without reading or writing state. */
export function validateTimedReservation(input: SaveReservationInput):
  { ok: true; target: ValidatedReservation } | (Omit<SaveReservationResult, "ok"> & { ok: false }) {
  const nowMs = input.nowMs ?? Date.now();
  if (input.pool !== "gemini" && input.pool !== "third_party") {
    return { ok: false, error: `Invalid pool "${String(input.pool)}". Use "gemini" or "third_party".` };
  }
  if (!isValidIanaTimeZone(input.timeZone)) {
    return { ok: false, error: `Invalid IANA time zone "${input.timeZone}".` };
  }
  if (input.protectedWindow !== undefined && input.protectedWindow !== "5h" && input.protectedWindow !== "weekly") {
    return { ok: false, error: "Invalid protected window. Use 5h or weekly." };
  }
  if (!Number.isInteger(input.targetBps) || input.targetBps < 0 || input.targetBps > 10_000) {
    return { ok: false, error: `Target must be between 0% and 100% (got ${input.targetBps} bps).` };
  }
  const startParsed = parseHhMm(input.startLocal);
  const endParsed = parseHhMm(input.endLocal);
  if (!startParsed || !endParsed) {
    return { ok: false, error: "Start and end times must use 24-hour HH:MM format (e.g. 20:00-23:00)." };
  }

  // Ambiguous local time without explicit date requires confirmation before persisting
  if (!input.date || !input.date.trim()) {
    const suggestedDate = formatLocalDateInZone(nowMs, input.timeZone);
    return {
      ok: false,
      needsDateConfirmation: true,
      suggestedDate,
      error: `Please confirm the explicit date (YYYY-MM-DD) for ${startParsed.normalized}–${endParsed.normalized} ${input.timeZone} (e.g. date=${suggestedDate}).`,
    };
  }

  const parsedDate = parseIsoDate(input.date);
  if (!parsedDate) {
    return { ok: false, error: `Invalid date "${input.date}". Expected YYYY-MM-DD.` };
  }

  const startRes = resolveLocalWallTimeToUtcMs(parsedDate.normalized, startParsed.normalized, input.timeZone);
  if (!startRes.ok) return { ok: false, error: startRes.error };

  const wrapsMidnight =
    endParsed.hour < startParsed.hour ||
    (endParsed.hour === startParsed.hour && endParsed.minute <= startParsed.minute);
  const resolvedEndDate = input.endDate?.trim()
    ? input.endDate.trim()
    : wrapsMidnight
      ? addDaysToIsoDate(parsedDate.normalized, 1)
      : parsedDate.normalized;

  const endRes = resolveLocalWallTimeToUtcMs(resolvedEndDate, endParsed.normalized, input.timeZone);
  if (!endRes.ok) return { ok: false, error: endRes.error };
  if (endRes.utcMs <= startRes.utcMs) {
    return { ok: false, error: "Reservation end time must be after start time." };
  }
  if (endRes.utcMs <= nowMs) {
    return { ok: false, error: "Reservation end time is already in the past." };
  }

  return { ok: true, target: {
    pool: input.pool,
    protectedWindow: input.protectedWindow ?? "5h",
    targetBps: input.targetBps,
    date: parsedDate.normalized,
    endDate: resolvedEndDate,
    timeZone: input.timeZone.trim(),
    startLocal: startParsed.normalized,
    endLocal: endParsed.normalized,
    startAtMs: startRes.utcMs,
    endAtMs: endRes.utcMs,
    label: input.label?.trim() || undefined,
  } };
}

/** Save a validated local balance target. Does not invoke a model. */
export function saveTimedReservation(
  input: SaveReservationInput,
  opts?: ReservationStoreOptions,
): SaveReservationResult {
  const nowMs = input.nowMs ?? Date.now();
  const validated = validateTimedReservation({ ...input, nowMs });
  if (!validated.ok) return validated;
  if (input.expectedPreviewToken !== undefined &&
    (!/^[0-9a-f]{20}$/.test(input.expectedPreviewToken) || input.expectedPreviewToken !== input.currentPreviewToken)) {
    return {
      ok: false,
      stalePreview: true,
      error: "Preview token is invalid or stale. Re-run preview before saving.",
    };
  }

  const policy = loadReservationPolicy(opts, input.expectedPreviewToken !== undefined);
  if (input.expectedPolicyRevision !== undefined && (policy.unreadable || policy.revision !== input.expectedPolicyRevision)) {
    return { ok: false, stalePreview: true, error: "Preview token is stale: reservation policy changed. Re-run preview before saving." };
  }
  const existing = policy.reservations[input.pool];
  const isoNow = new Date(nowMs).toISOString();
  const reservation: TimedReservation = {
    id: existing?.id ?? `res_${randomUUID().slice(0, 8)}`,
    ...validated.target,
    allowExpiringBacklog: existing?.allowExpiringBacklog ?? false,
    releasedAtMs: null,
    cancelledAtMs: null,
    createdAt: existing?.createdAt ?? isoNow,
    updatedAt: isoNow,
  };

  policy.reservations[input.pool] = reservation;
  policy.revision += 1;
  policy.updatedAt = isoNow;
  writePolicyAtomic(policy, opts);

  return { ok: true, reservation, policy };
}

export function releaseTimedReservation(
  pool: ReservationPool,
  opts?: ReservationStoreOptions & { nowMs?: number },
): { ok: boolean; released: boolean; policy: ReservationPolicyFile; message: string } {
  const policy = loadReservationPolicy(opts);
  const existing = policy.reservations[pool];
  const nowMs = opts?.nowMs ?? Date.now();
  if (!existing || existing.releasedAtMs || existing.cancelledAtMs || nowMs >= existing.endAtMs) {
    return {
      ok: true,
      released: false,
      policy,
      message: `No active timed reservation to release for ${pool}.`,
    };
  }
  existing.releasedAtMs = nowMs;
  existing.updatedAt = new Date(nowMs).toISOString();
  policy.revision += 1;
  policy.updatedAt = existing.updatedAt;
  writePolicyAtomic(policy, opts);
  return {
    ok: true,
    released: true,
    policy,
    message: `Released timed reservation for ${pool} (${formatBps(existing.targetBps)} ${existing.protectedWindow}). Held routines may re-check immediately.`,
  };
}

export function cancelTimedReservation(
  pool: ReservationPool,
  opts?: ReservationStoreOptions & { nowMs?: number },
): { ok: boolean; cancelled: boolean; policy: ReservationPolicyFile; message: string } {
  const policy = loadReservationPolicy(opts);
  const existing = policy.reservations[pool];
  const nowMs = opts?.nowMs ?? Date.now();
  if (!existing) {
    return {
      ok: true,
      cancelled: false,
      policy,
      message: `No timed reservation configured for ${pool}.`,
    };
  }
  delete policy.reservations[pool];
  policy.revision += 1;
  policy.updatedAt = new Date(nowMs).toISOString();
  writePolicyAtomic(policy, opts);
  return {
    ok: true,
    cancelled: true,
    policy,
    message: `Cancelled timed reservation for ${pool}.`,
  };
}

export function setWeeklyBackgroundBudget(
  pool: ReservationPool,
  budgetBps: number,
  opts?: ReservationStoreOptions & { nowMs?: number },
): { ok: boolean; policy?: ReservationPolicyFile; error?: string; message?: string } {
  if (!Number.isInteger(budgetBps) || budgetBps < 0 || budgetBps > 10_000) {
    return { ok: false, error: `Weekly background cap must be 0%–100% (got ${budgetBps} bps).` };
  }
  const nowMs = opts?.nowMs ?? Date.now();
  const isoNow = new Date(nowMs).toISOString();
  const policy = loadReservationPolicy(opts);
  policy.weeklyBudgets[pool] = { pool, budgetBps, updatedAt: isoNow };
  policy.revision += 1;
  policy.updatedAt = isoNow;
  writePolicyAtomic(policy, opts);
  return {
    ok: true,
    policy,
    message: `Local weekly background cap for ${pool} set to ${formatBps(budgetBps)}.`,
  };
}

export function clearWeeklyBackgroundBudget(
  pool: ReservationPool,
  opts?: ReservationStoreOptions & { nowMs?: number },
): { ok: boolean; policy: ReservationPolicyFile; message: string } {
  const nowMs = opts?.nowMs ?? Date.now();
  const policy = loadReservationPolicy(opts);
  delete policy.weeklyBudgets[pool];
  policy.revision += 1;
  policy.updatedAt = new Date(nowMs).toISOString();
  writePolicyAtomic(policy, opts);
  return {
    ok: true,
    policy,
    message: `Cleared local weekly background cap for ${pool}.`,
  };
}

export interface PreviewTokenInputs {
  pool: ReservationPool;
  modelId?: string;
  policyRevision: number;
  remainingBps: WindowPair<number | null>;
  floorBps: WindowPair<number>;
  reserveBps: WindowPair<number>;
  committedBps: WindowPair<number>;
  weeklyBudgetBps: number;
  weeklySpentBps: number;
  weeklyPromisedBps: number;
  context?: unknown;
  queue: ReadonlyArray<Omit<QueuedRoutinePreviewItem, "label"> & { label?: string }>;
}

/**
 * Deterministic token over the exact inputs that determine queue preview outcomes.
 * Any balance drop (e.g. another device spending quota), policy edit, model switch,
 * or routine revision/cost change invalidates the token.
 */
export function computePreviewToken(inputs: PreviewTokenInputs): string {
  const canonical = JSON.stringify({
    pool: inputs.pool,
    modelId: inputs.modelId ?? "",
    policyRevision: inputs.policyRevision,
    remainingBps: inputs.remainingBps,
    floorBps: inputs.floorBps,
    reserveBps: inputs.reserveBps,
    committedBps: inputs.committedBps,
    weeklyBudgetBps: Number.isFinite(inputs.weeklyBudgetBps) ? inputs.weeklyBudgetBps : "inf",
    weeklySpentBps: inputs.weeklySpentBps,
    weeklyPromisedBps: inputs.weeklyPromisedBps,
    context: inputs.context,
    queue: inputs.queue.map((q) => ({
      id: q.id,
      label: q.label,
      rev: q.revision ?? "",
      mode: q.mode,
      upper: q.upper,
      slot: q.slot,
      limitation: q.limitation,
      resetPending: q.resetPending,
      changeOnly: q.changeOnly,
      changed: q.changed,
      cacheExpired: q.cacheExpired,
      unknownOutcome: q.unknownOutcome,
      duplicate: q.duplicate,
      enabled: q.enabled,
    })),
  });
  return createHash("sha256").update(canonical).digest("hex").slice(0, 20);
}

export function isPreviewTokenFresh(expectedToken: string, currentInputs: PreviewTokenInputs): boolean {
  return expectedToken === computePreviewToken(currentInputs);
}

function simulateOrderedQueue(opts: {
  remainingBps: WindowPair<number | null>;
  floorBps: WindowPair<number>;
  reserveBps: WindowPair<number>;
  committedBps: WindowPair<number>;
  marginBps: WindowPair<number>;
  weeklyBudgetBps: number;
  weeklySpentBps: number;
  weeklyPromisedBps: number;
  stale: boolean;
  resetPending: boolean;
  estop: boolean;
  dataOK: boolean;
  queue: ReadonlyArray<QueuedRoutinePreviewItem>;
}): {
  items: PreviewQueueItemOutcome[];
  admittedIds: string[];
  heldIds: string[];
  firstHold: PreviewQueueItemOutcome | null;
} {
  let committed: WindowPair<number> = [opts.committedBps[0], opts.committedBps[1]];
  let weeklyPromised = opts.weeklyPromisedBps;
  const items: PreviewQueueItemOutcome[] = [];
  const admittedIds: string[] = [];
  const heldIds: string[] = [];
  let firstHold: PreviewQueueItemOutcome | null = null;

  for (const job of opts.queue) {
    const committedBefore: WindowPair<number> = [committed[0], committed[1]];
    // Section 13: margin cushion is applied ONCE per window (not multiplied per job in the queue)
    const detail = evaluateAdmissionVector({
      remaining: opts.remainingBps,
      floor: opts.floorBps,
      reserve: opts.reserveBps,
      committed: committedBefore,
      upper: job.upper,
      margin: opts.marginBps,
      weeklyBudget: opts.weeklyBudgetBps,
      weeklySpent: opts.weeklySpentBps,
      weeklyPromised,
      stale: opts.stale,
      resetPending: opts.resetPending || job.resetPending === true,
      estop: opts.estop,
      mode: job.mode,
      dataOK: opts.dataOK,
      unknownOutcome: job.unknownOutcome ?? false,
      duplicate: job.duplicate ?? false,
      changed: job.changed ?? true,
      changeOnly: job.changeOnly ?? false,
      cacheExpired: job.cacheExpired ?? false,
      enabled: job.enabled ?? true,
    });

    if (detail.verdict === "run" && job.upper[0] !== null && job.upper[1] !== null) {
      committed = [committed[0] + job.upper[0], committed[1] + job.upper[1]];
      weeklyPromised += job.upper[1];
      admittedIds.push(job.id);
    } else if (detail.verdict === "run:interactive" || detail.verdict === "run:local") {
      admittedIds.push(job.id);
    } else if (detail.verdict.startsWith("hold:")) {
      heldIds.push(job.id);
    }

    const row: PreviewQueueItemOutcome = {
      id: job.id,
      label: job.label,
      verdict: detail.verdict,
      allow: detail.allow,
      reason: detail.reason,
      projectedRemainingBps: detail.projectedRemainingBps,
      committedBeforeBps: committedBefore,
      committedAfterBps: [committed[0], committed[1]],
      weeklyPromisedAfterBps: weeklyPromised,
    };
    if (!firstHold && detail.verdict.startsWith("hold:")) {
      firstHold = row;
    }
    items.push(row);
  }

  return { items, admittedIds, heldIds, firstHold };
}

/**
 * Pure dry-run preview of an ordered routine queue against a proposed or active reservation.
 * Never mutates persisted policy or cost ledgers.
 */
export function previewReservationQueue(opts: {
  pool: ReservationPool;
  modelId?: string;
  policyRevision?: number;
  remainingBps: WindowPair<number | null>;
  floorBps: WindowPair<number>;
  reserveBps: WindowPair<number>;
  committedBps?: WindowPair<number>;
  marginBps?: WindowPair<number>;
  weeklyBudgetBps?: number;
  weeklySpentBps?: number;
  weeklyPromisedBps?: number;
  stale?: boolean;
  resetPending?: boolean;
  estop?: boolean;
  dataOK?: boolean;
  tokenContext?: unknown;
  showToken?: boolean;
  queue: ReadonlyArray<QueuedRoutinePreviewItem>;
}): QueuePreviewSummary {
  const committedBps: WindowPair<number> = opts.committedBps ?? [0, 0];
  const marginBps: WindowPair<number> = opts.marginBps ?? DEFAULT_ADMISSION_MARGIN_BPS;
  const weeklyBudgetBps = opts.weeklyBudgetBps ?? Number.POSITIVE_INFINITY;
  const weeklySpentBps = opts.weeklySpentBps ?? 0;
  const weeklyPromisedBps = opts.weeklyPromisedBps ?? 0;
  const policyRevision = opts.policyRevision ?? 0;

  const baseParams = {
    remainingBps: opts.remainingBps,
    floorBps: opts.floorBps,
    committedBps,
    marginBps,
    weeklyBudgetBps,
    weeklySpentBps,
    weeklyPromisedBps,
    stale: opts.stale ?? false,
    resetPending: opts.resetPending ?? false,
    estop: opts.estop ?? false,
    dataOK: opts.dataOK ?? true,
    queue: opts.queue,
  };

  const withReserve = simulateOrderedQueue({
    ...baseParams,
    reserveBps: opts.reserveBps,
  });

  const withoutReserve = simulateOrderedQueue({
    ...baseParams,
    reserveBps: [0, 0],
  });

  const withAdmittedSet = new Set(withReserve.admittedIds);
  const newlyAdmittedIfDeferredIds = withoutReserve.admittedIds.filter((id) => !withAdmittedSet.has(id));

  const previewToken = computePreviewToken({
    pool: opts.pool,
    modelId: opts.modelId,
    policyRevision,
    remainingBps: opts.remainingBps,
    floorBps: opts.floorBps,
    reserveBps: opts.reserveBps,
    committedBps,
    weeklyBudgetBps,
    weeklySpentBps,
    weeklyPromisedBps,
    context: [opts.tokenContext, marginBps, opts.stale, opts.resetPending, opts.estop, opts.dataOK],
    queue: opts.queue,
  });

  const lines: string[] = [
    `Dry-run preview (${opts.pool}, reserve 5h=${formatBps(opts.reserveBps[0])} / wk=${formatBps(opts.reserveBps[1])}${opts.showToken === false ? "" : `, token=${previewToken}`}):`,
  ];
  for (const [index, item] of withReserve.items.entries()) {
    const job = opts.queue[index]!;
    const detail = item.verdict === "run:local" ? "zero model quota"
      : item.verdict === "run" ? `Projected after costs and cushion: 5h=${formatBps(item.projectedRemainingBps[0])}, weekly=${formatBps(item.projectedRemainingBps[1])}.`
      : item.verdict === "hold:unknown" && job.limitation ? `${item.reason} ${job.limitation}`
      : item.reason;
    lines.push(
      `• ${item.label}: ${item.verdict}${job.slot ? ` at ${job.slot}` : ""} — ${detail}`,
    );
  }
  if (withReserve.firstHold) {
    lines.push(
      `First hold: ${withReserve.firstHold.label} (${withReserve.firstHold.verdict}).`,
    );
  } else {
    lines.push(withReserve.items.length ? "First hold: none in the simulated rows." : "No occurrences to simulate; this does not verify capacity.");
  }
  if (newlyAdmittedIfDeferredIds.length > 0) {
    const labels = new Map(opts.queue.map((job) => [job.id, job.label]));
    lines.push(
      `If reservation is released/deferred: ${newlyAdmittedIfDeferredIds.map((id) => labels.get(id) ?? id).join(", ")} would also fit in this simulation.`,
    );
  }

  return {
    dryRun: true,
    pool: opts.pool,
    modelId: opts.modelId,
    policyRevision,
    previewToken,
    reserveBps: opts.reserveBps,
    floorBps: opts.floorBps,
    marginBps,
    weeklyBudgetBps,
    items: withReserve.items,
    admittedIds: withReserve.admittedIds,
    heldIds: withReserve.heldIds,
    firstHold: withReserve.firstHold,
    withoutReservation: {
      admittedIds: withoutReserve.admittedIds,
      heldIds: withoutReserve.heldIds,
      firstHold: withoutReserve.firstHold,
      newlyAdmittedIfDeferredIds,
    },
    summaryText: lines.join("\n"),
  };
}

export function formatReservationStatusLines(
  policy: ReservationPolicyFile,
  nowMs = Date.now(),
): string[] {
  const lines: string[] = [];
  for (const pool of ["gemini", "third_party"] as const) {
    const rawRes = policy.reservations[pool];
    const active = getActiveReservation(policy, pool, nowMs);
    const budget = policy.weeklyBudgets[pool];
    if (active) {
      lines.push(
        `• Timed reserve (${pool}): keep **${formatBps(active.targetBps)}** (${active.protectedWindow}) for ${active.date} ${active.startLocal}–${active.endLocal} ${active.timeZone}`,
      );
    } else if (rawRes && nowMs >= rawRes.endAtMs && !rawRes.releasedAtMs && !rawRes.cancelledAtMs) {
      lines.push(
        `• Timed reserve (${pool}): _expired_ (${rawRes.date} ${rawRes.startLocal}–${rawRes.endLocal} ${rawRes.timeZone}) — inactive, not holding work`,
      );
    }
    if (budget) {
      lines.push(`• Weekly background cap (${pool}): **${formatBps(budget.budgetBps)}**`);
    }
  }
  return lines;
}
