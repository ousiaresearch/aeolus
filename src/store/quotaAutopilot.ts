import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type { AcpModelInfo } from "../acp/types.js";
import { AEOLUS_DIR } from "./discovery.js";
import {
  classifyModelPoolStrict,
  getBucketRemainingBps,
  getBucketRemainingFraction,
  readQuotaGroupWindows,
  suggestPivotModel,
  type FirstPartyQuotaSnapshot,
  type PivotSuggestion,
} from "./quota.js";
import {
  cancelTimedReservation,
  clearWeeklyBackgroundBudget,
  formatLocalDateInZone,
  formatReservationStatusLines,
  getEffectiveReserveBps,
  getEffectiveWeeklyBudgetBps,
  loadReservationPolicy,
  parseHhMm,
  releaseTimedReservation,
  saveTimedReservation,
  setWeeklyBackgroundBudget,
  validateTimedReservation,
  type ProtectedWindow,
  type ReservationPool,
  type ValidatedReservation,
} from "./reservations.js";
import { getActiveProfile, resolveCapacityScopePaths } from "./profile.js";
import { buildQuotaPreview, type QuotaPreviewSources } from "./quotaPreview.js";
import {
  enableShadowRollout,
  evaluatePilotGate,
  loadReserveRollout,
  optInRoutineRollout,
  optInScopeRollout,
  safeDisableReserveRollout,
} from "./reserveRollout.js";

export const QUOTA_AUTOPILOT_FILENAME = "quota-autopilot.json";

export interface QuotaAutopilotConfig {
  version: 1;
  enabled: boolean;
  /** Pause background missions/dreams/presence when active pool 5h remaining drops below this % (default: 15). */
  reserveFloorPct: number;
  /** Warn & offer 1-tap pool pivot when active pool 5h remaining drops below this % (default: 25). */
  warnThresholdPct: number;
  /** Automatically pivot pools on floor hit (default: false — offers 1-tap button instead unless opted in). */
  autoPivotOnFloor: boolean;
  /** Pause background tasks below floor (default: true). */
  pauseBackgroundBelowFloor: boolean;
  updatedAt: string;
}

export const DEFAULT_QUOTA_MAX_AGE_MS = 120_000;

export type QuotaHoldReason = "hold:unknown" | "hold:5h" | "hold:weekly";

export interface QuotaAutopilotDecision {
  allowBackground: boolean;
  /** Foreground interactive turns are NEVER blocked by background quota autopilot. */
  allowInteractive: boolean;
  activePool: "gemini" | "third_party" | "unknown";
  /** Display-rounded percentage of the limiting window, or null when unknown. */
  activePoolPct: number | null;
  /** Exact validated fraction [0, 1] of the limiting window, or null when unknown. */
  activePoolFraction: number | null;
  fiveHourFraction: number | null;
  weeklyFraction: number | null;
  limitingWindow: "5h" | "weekly" | null;
  belowFloor: boolean;
  belowWarn: boolean;
  holdReason?: QuotaHoldReason;
  pivotSuggestion: PivotSuggestion | null;
  reason?: string;
}

export interface QuotaAutopilotCommandOutcome {
  ok: boolean;
  message: string;
  mutated?: boolean;
}

const DEFAULT_CONFIG: QuotaAutopilotConfig = {
  version: 1,
  enabled: true,
  reserveFloorPct: 15,
  warnThresholdPct: 25,
  autoPivotOnFloor: false,
  pauseBackgroundBelowFloor: true,
  updatedAt: new Date(0).toISOString(),
};

export function getQuotaAutopilotPath(dir = AEOLUS_DIR): string {
  return join(dir, QUOTA_AUTOPILOT_FILENAME);
}

export function loadQuotaAutopilotConfig(dir = AEOLUS_DIR): QuotaAutopilotConfig {
  const path = getQuotaAutopilotPath(dir);
  if (!existsSync(path)) return { ...DEFAULT_CONFIG };
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as Partial<QuotaAutopilotConfig>;
    return {
      version: 1,
      enabled: typeof raw.enabled === "boolean" ? raw.enabled : true,
      reserveFloorPct:
        typeof raw.reserveFloorPct === "number" && raw.reserveFloorPct >= 0 && raw.reserveFloorPct <= 80
          ? Math.round(raw.reserveFloorPct)
          : 15,
      warnThresholdPct:
        typeof raw.warnThresholdPct === "number" && raw.warnThresholdPct >= 5 && raw.warnThresholdPct <= 90
          ? Math.round(raw.warnThresholdPct)
          : 25,
      autoPivotOnFloor: typeof raw.autoPivotOnFloor === "boolean" ? raw.autoPivotOnFloor : false,
      pauseBackgroundBelowFloor:
        typeof raw.pauseBackgroundBelowFloor === "boolean" ? raw.pauseBackgroundBelowFloor : true,
      updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date().toISOString(),
    };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function saveQuotaAutopilotConfig(
  patch: Partial<Omit<QuotaAutopilotConfig, "version" | "updatedAt">>,
  dir = AEOLUS_DIR,
): QuotaAutopilotConfig {
  const current = loadQuotaAutopilotConfig(dir);
  const next: QuotaAutopilotConfig = {
    version: 1,
    enabled: patch.enabled ?? current.enabled,
    reserveFloorPct: Math.max(0, Math.min(80, Math.round(patch.reserveFloorPct ?? current.reserveFloorPct))),
    warnThresholdPct: Math.max(5, Math.min(90, Math.round(patch.warnThresholdPct ?? current.warnThresholdPct))),
    autoPivotOnFloor: patch.autoPivotOnFloor ?? current.autoPivotOnFloor,
    pauseBackgroundBelowFloor: patch.pauseBackgroundBelowFloor ?? current.pauseBackgroundBelowFloor,
    updatedAt: new Date().toISOString(),
  };
  const path = getQuotaAutopilotPath(dir);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.tmp.${process.pid}.${Date.now()}`;
  writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  renameSync(tmp, path);
  try {
    chmodSync(path, 0o600);
  } catch {
    // ignore chmod restrictions
  }
  return next;
}

/**
 * Deterministic zero-token evaluation of whether background tasks should run
 * and whether a pool pivot should be suggested or executed.
 *
 * Rules (A01):
 * - Interactive owner turns are never held by background policy.
 * - Unknown pool, missing/malformed/stale telemetry, or pending resets fail closed for protected background work.
 * - Both applicable windows (5h and weekly) are evaluated independently at full precision before display rounding.
 */
export function evaluateQuotaAutopilot(opts: {
  quota: FirstPartyQuotaSnapshot | null;
  currentModelId: string;
  models?: AcpModelInfo[];
  dir?: string;
  mode?: "background" | "interactive" | "local";
  nowMs?: number;
  maxAgeMs?: number;
  resetPending?: boolean;
  expectedWindows?: ReadonlyArray<"5h" | "weekly">;
}): QuotaAutopilotDecision {
  const cfg = loadQuotaAutopilotConfig(opts.dir);
  const activePool = classifyModelPoolStrict(opts.currentModelId ?? "");
  const nowMs = opts.nowMs ?? Date.now();
  const maxAgeMs = opts.maxAgeMs ?? DEFAULT_QUOTA_MAX_AGE_MS;

  // Owner foreground turns and proven local non-inference tasks are never held by quota autopilot
  if (opts.mode === "interactive" || opts.mode === "local") {
    return {
      allowBackground: true,
      allowInteractive: true,
      activePool,
      activePoolPct: null,
      activePoolFraction: null,
      fiveHourFraction: null,
      weeklyFraction: null,
      limitingWindow: null,
      belowFloor: false,
      belowWarn: false,
      pivotSuggestion: null,
    };
  }

  if (!cfg.enabled) {
    return {
      allowBackground: true,
      allowInteractive: true,
      activePool,
      activePoolPct: null,
      activePoolFraction: null,
      fiveHourFraction: null,
      weeklyFraction: null,
      limitingWindow: null,
      belowFloor: false,
      belowWarn: false,
      pivotSuggestion: null,
    };
  }

  const holdUnknown = (reason: string): QuotaAutopilotDecision => ({
    allowBackground: !cfg.pauseBackgroundBelowFloor,
    allowInteractive: true,
    activePool,
    activePoolPct: null,
    activePoolFraction: null,
    fiveHourFraction: null,
    weeklyFraction: null,
    limitingWindow: null,
    belowFloor: false,
    belowWarn: false,
    holdReason: "hold:unknown",
    pivotSuggestion: null,
    reason,
  });

  if (activePool === "unknown") {
    return holdUnknown(`Held background work: unknown model pool "${opts.currentModelId}".`);
  }

  if (!opts.quota || opts.quota.error) {
    return holdUnknown(
      `Held background work: quota telemetry unavailable${opts.quota?.error ? ` (${opts.quota.error})` : ""}.`,
    );
  }

  if (opts.resetPending) {
    return holdUnknown("Held background work: provider window reset pending observation.");
  }

  if (
    typeof opts.quota.fetchedAt === "number" &&
    opts.quota.fetchedAt > 0 &&
    Number.isFinite(maxAgeMs) &&
    nowMs - opts.quota.fetchedAt > maxAgeMs
  ) {
    return holdUnknown("Held background work: quota telemetry is stale; refresh required.");
  }

  const poolGroup = activePool === "gemini" ? opts.quota.gemini : opts.quota.thirdParty;
  if (!poolGroup) {
    return holdUnknown(`Held background work: missing ${activePool} quota group.`);
  }

  const windows = readQuotaGroupWindows(poolGroup);
  if (!windows.valid) return holdUnknown(`Held background work: invalid quota window identity or reset deadline for ${activePool} pool.`);
  if (nowMs >= windows.resetAt) return holdUnknown("Held background work: provider window reset pending observation.");

  const hasFiveHourBucket = windows.fiveHour !== undefined;
  const hasWeeklyBucket = windows.weekly !== undefined;
  const expected = opts.expectedWindows ?? [];

  if (
    (!hasFiveHourBucket && !hasWeeklyBucket) ||
    (expected.includes("5h") && !hasFiveHourBucket) ||
    (expected.includes("weekly") && !hasWeeklyBucket)
  ) {
    return holdUnknown(`Held background work: required quota window missing for ${activePool} pool.`);
  }

  const fiveHourFraction = getBucketRemainingFraction(windows.fiveHour);
  const weeklyFraction = getBucketRemainingFraction(windows.weekly);

  if ((hasFiveHourBucket && fiveHourFraction === null) || (hasWeeklyBucket && weeklyFraction === null)) {
    return {
      allowBackground: !cfg.pauseBackgroundBelowFloor,
      allowInteractive: true,
      activePool,
      activePoolPct: null,
      activePoolFraction: null,
      fiveHourFraction,
      weeklyFraction,
      limitingWindow: null,
      belowFloor: false,
      belowWarn: false,
      holdReason: "hold:unknown",
      pivotSuggestion: null,
      reason: `Held background work: invalid or missing remaining fraction in ${activePool} quota window.`,
    };
  }

  const floorFrac = cfg.reserveFloorPct / 100;
  const warnFrac = cfg.warnThresholdPct / 100;
  const EPS = 1e-12;

  const fiveHourBelowFloor = fiveHourFraction !== null && fiveHourFraction < floorFrac - EPS;
  const weeklyBelowFloor = weeklyFraction !== null && weeklyFraction < floorFrac - EPS;
  const fiveHourBelowWarn = fiveHourFraction !== null && fiveHourFraction < warnFrac - EPS;
  const weeklyBelowWarn = weeklyFraction !== null && weeklyFraction < warnFrac - EPS;

  let limitingWindow: "5h" | "weekly" | null = null;
  let activePoolFraction: number | null = null;
  if (fiveHourFraction !== null && weeklyFraction !== null) {
    if (fiveHourBelowFloor && !weeklyBelowFloor) {
      limitingWindow = "5h";
      activePoolFraction = fiveHourFraction;
    } else if (weeklyBelowFloor && !fiveHourBelowFloor) {
      limitingWindow = "weekly";
      activePoolFraction = weeklyFraction;
    } else if (fiveHourFraction <= weeklyFraction) {
      limitingWindow = "5h";
      activePoolFraction = fiveHourFraction;
    } else {
      limitingWindow = "weekly";
      activePoolFraction = weeklyFraction;
    }
  } else if (fiveHourFraction !== null) {
    limitingWindow = "5h";
    activePoolFraction = fiveHourFraction;
  } else if (weeklyFraction !== null) {
    limitingWindow = "weekly";
    activePoolFraction = weeklyFraction;
  }

  const activePoolPct = activePoolFraction === null ? null : Math.round(activePoolFraction * 100);
  const belowFloor = fiveHourBelowFloor || weeklyBelowFloor;
  const belowWarn = fiveHourBelowWarn || weeklyBelowWarn;
  const holdReason: QuotaHoldReason | undefined = !belowFloor
    ? undefined
    : fiveHourBelowFloor
      ? "hold:5h"
      : "hold:weekly";

  const pivotSuggestion =
    belowWarn && opts.models && opts.models.length > 0
      ? suggestPivotModel(opts.quota, opts.currentModelId, opts.models)
      : null;

  const allowBackground = !(belowFloor && cfg.pauseBackgroundBelowFloor);
  const pctLabel =
    activePoolFraction === null ? "unknown" : `${(activePoolFraction * 100).toFixed(2).replace(/\.00$/, "")}%`;
  const reason = !allowBackground
    ? `Paused background work: ${activePool} ${limitingWindow ?? "pool"} at ${pctLabel} (< ${cfg.reserveFloorPct}% reserve floor).`
    : belowWarn
      ? `Heads-up: ${activePool} ${limitingWindow ?? "pool"} at ${pctLabel} (< ${cfg.warnThresholdPct}% warn threshold).`
      : undefined;

  return {
    allowBackground,
    allowInteractive: true,
    activePool,
    activePoolPct,
    activePoolFraction,
    fiveHourFraction,
    weeklyFraction,
    limitingWindow,
    belowFloor,
    belowWarn,
    ...(holdReason ? { holdReason } : {}),
    pivotSuggestion,
    ...(reason ? { reason } : {}),
  };
}

export interface AutopilotGateResult {
  allowBackground: boolean;
  pivoted: boolean;
  effectiveModelId: string;
  decision: QuotaAutopilotDecision;
  pivotMessage?: string;
  pivotError?: string;
}

/**
 * Evaluates background admission and, only if explicitly enabled and safe, attempts a pivot.
 * Never announces a failed pivot as success and always re-checks the effective model post-pivot.
 */
export async function resolveAutopilotBackgroundGate(opts: {
  quota: FirstPartyQuotaSnapshot | null;
  currentModelId: string;
  models?: AcpModelInfo[];
  dir?: string;
  bridgeBusy?: boolean;
  nowMs?: number;
  maxAgeMs?: number;
  pivotModel?: (hint?: string) => Promise<{ ok: boolean; message: string; modelId?: string }>;
  getSnapshot?: () => { quota: FirstPartyQuotaSnapshot | null; currentModelId: string; models?: AcpModelInfo[] };
}): Promise<AutopilotGateResult> {
  const initialDecision = evaluateQuotaAutopilot({
    quota: opts.quota,
    currentModelId: opts.currentModelId,
    models: opts.models,
    dir: opts.dir,
    nowMs: opts.nowMs,
    maxAgeMs: opts.maxAgeMs,
  });

  if (initialDecision.allowBackground) {
    return {
      allowBackground: true,
      pivoted: false,
      effectiveModelId: opts.currentModelId,
      decision: initialDecision,
    };
  }

  const cfg = loadQuotaAutopilotConfig(opts.dir);
  if (
    !cfg.autoPivotOnFloor ||
    !initialDecision.pivotSuggestion ||
    opts.bridgeBusy ||
    !opts.pivotModel
  ) {
    return {
      allowBackground: false,
      pivoted: false,
      effectiveModelId: opts.currentModelId,
      decision: initialDecision,
    };
  }

  let pivotRes: { ok: boolean; message: string; modelId?: string };
  try {
    pivotRes = await opts.pivotModel(initialDecision.pivotSuggestion.targetModel.modelId);
  } catch (err) {
    return {
      allowBackground: false,
      pivoted: false,
      effectiveModelId: opts.currentModelId,
      decision: initialDecision,
      pivotError: err instanceof Error ? err.message : String(err),
    };
  }

  if (!pivotRes.ok) {
    return {
      allowBackground: false,
      pivoted: false,
      effectiveModelId: opts.currentModelId,
      decision: initialDecision,
      pivotError: pivotRes.message,
    };
  }

  const postSnap = opts.getSnapshot ? opts.getSnapshot() : undefined;
  const effectiveModelId =
    postSnap?.currentModelId ?? pivotRes.modelId ?? initialDecision.pivotSuggestion.targetModel.modelId;
  const postDecision = evaluateQuotaAutopilot({
    quota: postSnap ? postSnap.quota : opts.quota,
    currentModelId: effectiveModelId,
    models: postSnap?.models ?? opts.models,
    dir: opts.dir,
    nowMs: opts.nowMs,
    maxAgeMs: opts.maxAgeMs,
  });

  return {
    allowBackground: postDecision.allowBackground,
    pivoted: true,
    effectiveModelId,
    decision: postDecision,
    pivotMessage: pivotRes.message,
  };
}

export function formatQuotaAutopilotStatus(dir = AEOLUS_DIR, nowMs = Date.now()): string {
  const cfg = loadQuotaAutopilotConfig(dir);
  const policy = loadReservationPolicy({ dir }, true);
  const resLines = policy.unreadable ? ["• Reservation policy unreadable; background inference is held until repaired."] : formatReservationStatusLines(policy, nowMs);
  const rollout = loadReserveRollout(dir);
  const gate = evaluatePilotGate(rollout);
  const rolloutLine =
    rollout.stage === "disabled"
      ? "• Reserve rollout stage: **disabled** (explicit timed targets and weekly caps still apply)"
      : `• Reserve rollout stage: **${rollout.stage}** (evals: ${rollout.counters.totalEvaluations} · admitted: ${rollout.counters.admitted} · shadow holds: ${rollout.counters.shadowHolds} · enforced holds: ${rollout.counters.enforcedHolds} · local scope gate: ${gate.readyForScopeExpansion ? "READY" : "warming up"})`;
  return [
    "🔋 **Smart Quota & Pool Autopilot** (first-party `agy` protection)",
    `• Status: **${cfg.enabled ? "ON" : "OFF"}**`,
    `• Background reserve floor: **${cfg.reserveFloorPct}%** (${cfg.pauseBackgroundBelowFloor ? "pauses missions/dreams below floor" : "advisory only"})`,
    `• Pool-pivot warning threshold: **${cfg.warnThresholdPct}%**`,
    `• Silent auto-pivot on floor: **${cfg.autoPivotOnFloor ? "ON" : "OFF"}**`,
    rolloutLine,
    ...resLines,
    "",
    "Commands: `/quota floor <pct>` · `/quota reserve <pool> <pct> <HH:MM>-<HH:MM> <tz> date=<YYYY-MM-DD>` · `/quota preview` · `/quota rollout shadow|optin <id>|scope <name>|off` · `/quota release <pool>` · `/quota budget <pool> <pct|off>`",
  ].join("\n");
}

function parsePoolArg(raw: string | undefined): ReservationPool | null {
  const norm = (raw ?? "").trim().toLowerCase();
  if (norm === "gemini") return "gemini";
  if (norm === "third_party" || norm === "third-party" || norm === "claude" || norm === "gpt") {
    return "third_party";
  }
  return null;
}

function parsePctToBps(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/%$/, "");
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0 || num > 100) return null;
  return Math.round(num * 100);
}

function resolveDateKeyword(
  raw: string,
  nowMs: number,
  timeZone: string,
): string | null {
  const lower = raw.trim().toLowerCase();
  if (lower === "today" || lower === "tonight") {
    try {
      return formatLocalDateInZone(nowMs, timeZone);
    } catch {
      return null;
    }
  }
  if (lower === "tomorrow") {
    try {
      return formatLocalDateInZone(nowMs + 24 * 60 * 60_000, timeZone);
    } catch {
      return null;
    }
  }
  return null;
}

function resolveDefaultLocalTimeZone(dir?: string): string {
  if (dir) {
    try {
      const presencePath = join(dir, "presence.json");
      if (existsSync(presencePath)) {
        const parsed = JSON.parse(readFileSync(presencePath, "utf8")) as { timezone?: unknown };
        if (typeof parsed.timezone === "string" && parsed.timezone.trim()) {
          return parsed.timezone.trim();
        }
      }
    } catch {
      // fall through
    }
  }
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

function parseReserveCommandTokens(
  tokens: string[],
  opts?: { nowMs?: number; defaultTimeZone?: string },
): {
  ok: true;
  pool: ReservationPool;
  targetBps: number;
  startLocal: string;
  endLocal: string;
  timeZone: string;
  date?: string;
  endDate?: string;
  protectedWindow: ProtectedWindow;
  dryRun: boolean;
  label?: string;
  previewToken?: string;
} | { ok: false; error: string } {
  const positional: string[] = [];
  let date: string | undefined;
  let dateKeyword: string | undefined;
  let endDate: string | undefined;
  let protectedWindow: ProtectedWindow = "5h";
  let dryRun = false;
  let label: string | undefined;
  let previewToken: string | undefined;

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]!;
    if (tok === "--preview-token" || tok.startsWith("--preview-token=")) {
      const value = tok === "--preview-token" ? tokens[++i] : tok.slice("--preview-token=".length);
      if (previewToken || !value || !/^[0-9a-f]{20}$/.test(value)) {
        return { ok: false, error: "Preview token is invalid. Use --preview-token=<token> from a fresh dry-run." };
      }
      previewToken = value;
      continue;
    }
    if (tok === "--dry-run" || tok === "--preview") {
      dryRun = true;
      continue;
    }
    if (tok.startsWith("date=")) {
      if (date !== undefined || dateKeyword) return { ok: false, error: "Specify only one reservation date." };
      const rawDate = tok.slice(5).trim();
      const lower = rawDate.toLowerCase();
      if (lower === "today" || lower === "tonight" || lower === "tomorrow") {
        dateKeyword = lower;
      } else {
        date = rawDate;
      }
      continue;
    }
    if (tok.startsWith("end-date=")) {
      endDate = tok.slice(9).trim();
      continue;
    }
    if (tok.startsWith("--window=") || tok.startsWith("window=")) {
      const w = tok.slice(tok.indexOf("=") + 1).trim().toLowerCase();
      if (w === "5h" || w === "weekly") {
        protectedWindow = w;
        continue;
      }
      return { ok: false, error: `Invalid window "${w ?? ""}". Use 5h or weekly.` };
    }
    if (tok.startsWith("label=")) {
      label = tok.slice(6).trim();
      continue;
    }
    const lowerTok = tok.toLowerCase();
    if (lowerTok === "today" || lowerTok === "tonight" || lowerTok === "tomorrow") {
      if (date !== undefined || dateKeyword) return { ok: false, error: "Specify only one reservation date." };
      dateKeyword = lowerTok;
      continue;
    }
    if (tok.startsWith("--") || tok.includes("=")) return { ok: false, error: `Unknown reservation option "${tok}".` };
    positional.push(tok);
  }

  const pool = parsePoolArg(positional[0]);
  if (!pool) {
    return {
      ok: false,
      error:
        "Usage: `/quota reserve <gemini|third_party> <pct> <HH:MM>-<HH:MM> [IANA-tz] <tonight|tomorrow|date=YYYY-MM-DD> [--window=5h|weekly] [--dry-run | --preview-token=<token>]`",
    };
  }
  const targetBps = parsePctToBps(positional[1]);
  if (targetBps === null) {
    return { ok: false, error: `Invalid target percentage "${positional[1] ?? ""}". Expected 0–100%.` };
  }
  const rangeTok = positional[2] ?? "";
  const [rawStart, rawEnd, trailing] = rangeTok.split("-");
  const startParsed = rawStart ? parseHhMm(rawStart) : null;
  const endParsed = rawEnd ? parseHhMm(rawEnd) : null;
  if (!startParsed || !endParsed || trailing !== undefined) {
    return { ok: false, error: `Invalid time range "${rangeTok}". Expected HH:MM-HH:MM (24-hour).` };
  }

  let timeZone = positional[3] ?? "";
  if (timeZone && /^\d{4}-\d{2}-\d{2}$/.test(timeZone) && date === undefined && !dateKeyword) {
    date = timeZone;
    timeZone = "";
  }
  if (!timeZone) {
    if (dateKeyword || date) {
      timeZone = opts?.defaultTimeZone ?? "UTC";
    } else {
      return { ok: false, error: "Missing IANA time zone (e.g. America/New_York or UTC)." };
    }
  }
  if (positional.length === 5 && date === undefined && !dateKeyword && /^\d{4}-\d{2}-\d{2}$/.test(positional[4]!)) {
    date = positional[4];
  } else if (positional.length > 4) {
    return { ok: false, error: "Unexpected arguments after time zone or reservation date." };
  }
  if (!date && dateKeyword) {
    const resolved = resolveDateKeyword(dateKeyword, opts?.nowMs ?? Date.now(), timeZone);
    if (!resolved) {
      return { ok: false, error: `Invalid IANA time zone "${timeZone}".` };
    }
    date = resolved;
  }

  return {
    ok: true,
    pool,
    targetBps,
    startLocal: startParsed.normalized,
    endLocal: endParsed.normalized,
    timeZone,
    date,
    endDate,
    protectedWindow,
    dryRun,
    label,
    previewToken,
  };
}

export function applyQuotaAutopilotCommand(
  rawArg: string,
  opts?: QuotaPreviewSources & {
    dir?: string;
    scope?: string;
    nowMs?: number;
  },
): QuotaAutopilotCommandOutcome {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const scope = resolveCapacityScopePaths({ scope: opts?.scope, baseDir: dir }).scope;
  const storeOpts = scope === "default" ? { dir } : { scope, baseDir: dir };
  const nowMs = opts?.nowMs ?? Date.now();
  const trimmed = rawArg.trim();
  const parts = trimmed.split(/\s+/).filter(Boolean);
  const first = (parts[0] ?? "").toLowerCase();
  const sub = first === "autopilot" ? (parts[1] ?? "").toLowerCase() : first;
  const rest = first === "autopilot" ? parts.slice(2) : parts.slice(1);
  const val = rest[0] ?? "";

  if (!sub || sub === "status" || sub === "help") {
    return { ok: true, message: formatQuotaAutopilotStatus(dir, nowMs) };
  }
  if (sub === "on" || sub === "enable") {
    saveQuotaAutopilotConfig({ enabled: true }, dir);
    return { ok: true, mutated: true, message: "🔋 Quota Autopilot: **ON**." };
  }
  if (sub === "off" || sub === "disable") {
    saveQuotaAutopilotConfig({ enabled: false }, dir);
    return { ok: true, mutated: true, message: "🔋 Quota Autopilot: **OFF**." };
  }
  if (sub === "floor") {
    const pct = Number.parseInt(val.replace(/%$/, ""), 10);
    if (!Number.isFinite(pct) || pct < 0 || pct > 80) {
      return { ok: false, message: "Usage: `/quota floor <0-80>` (e.g. `/quota floor 15`)" };
    }
    saveQuotaAutopilotConfig({ reserveFloorPct: pct }, dir);
    return { ok: true, mutated: true, message: `🔋 Background reserve floor set to **${pct}%**.` };
  }
  if (sub === "warn") {
    const pct = Number.parseInt(val.replace(/%$/, ""), 10);
    if (!Number.isFinite(pct) || pct < 5 || pct > 90) {
      return { ok: false, message: "Usage: `/quota warn <5-90>` (e.g. `/quota warn 25`)" };
    }
    saveQuotaAutopilotConfig({ warnThresholdPct: pct }, dir);
    return { ok: true, mutated: true, message: `🔋 Pool-pivot warning threshold set to **${pct}%**.` };
  }
  if (sub === "autopivot") {
    const on = val.toLowerCase() === "on" || val.toLowerCase() === "true";
    const off = val.toLowerCase() === "off" || val.toLowerCase() === "false";
    if (!on && !off) return { ok: false, message: "Usage: `/quota autopivot on|off`" };
    saveQuotaAutopilotConfig({ autoPivotOnFloor: on }, dir);
    return { ok: true, mutated: true, message: `🔋 Silent auto-pivot on floor: **${on ? "ON" : "OFF"}**.` };
  }

  if (sub === "budget") {
    const pool = parsePoolArg(rest[0]);
    if (!pool) {
      return { ok: false, message: "Usage: `/quota budget <gemini|third_party> <0-100|off>`" };
    }
    const rawCap = (rest[1] ?? "").toLowerCase();
    if (rawCap === "off" || rawCap === "clear" || rawCap === "none") {
      const res = clearWeeklyBackgroundBudget(pool, { ...storeOpts, nowMs });
      return { ok: true, mutated: true, message: `🔋 ${res.message}` };
    }
    const budgetBps = parsePctToBps(rest[1]);
    if (budgetBps === null) {
      return { ok: false, message: "Usage: `/quota budget <gemini|third_party> <0-100|off>`" };
    }
    const res = setWeeklyBackgroundBudget(pool, budgetBps, { ...storeOpts, nowMs });
    return res.ok
      ? { ok: true, mutated: true, message: `🔋 ${res.message}` }
      : { ok: false, message: res.error ?? "Failed to update weekly background budget." };
  }

  if (sub === "release") {
    const poolRaw = rest[0]?.trim();
    const pool = poolRaw ? parsePoolArg(poolRaw) : "gemini";
    if (!pool) {
      return {
        ok: false,
        message: `Unknown pool "${poolRaw}". Expected: gemini or third_party (aliases: third-party, claude, gpt).`,
      };
    }
    const res = releaseTimedReservation(pool, { ...storeOpts, nowMs });
    return { ok: true, mutated: res.released, message: `🔋 ${res.message}` };
  }

  if (sub === "cancel") {
    const poolRaw = rest[0]?.trim();
    const pool = poolRaw ? parsePoolArg(poolRaw) : "gemini";
    if (!pool) {
      return {
        ok: false,
        message: `Unknown pool "${poolRaw}". Expected: gemini or third_party (aliases: third-party, claude, gpt).`,
      };
    }
    const res = cancelTimedReservation(pool, { ...storeOpts, nowMs });
    return { ok: true, mutated: res.cancelled, message: `🔋 ${res.message}` };
  }

  if (sub === "rollout") {
    const action = (rest[0] ?? "status").toLowerCase();
    if (action === "status") {
      const r = loadReserveRollout(dir);
      const g = evaluatePilotGate(r);
      return {
        ok: true,
        mutated: false,
        message: [
          `🔋 **Reserve Rollout Status:** \`${r.stage}\``,
          `• Opted-in routines: ${r.optedInRoutineIds.length > 0 ? r.optedInRoutineIds.join(", ") : "none"}`,
          `• Opted-in scopes: ${r.optedInScopes.length > 0 ? r.optedInScopes.join(", ") : "none"}`,
          `• Counters: evals=${r.counters.totalEvaluations}, admitted=${r.counters.admitted}, shadowHolds=${r.counters.shadowHolds}, enforcedHolds=${r.counters.enforcedHolds}, uncertain=${r.counters.uncertainCount}`,
          `• Local scope gate: **${g.readyForScopeExpansion ? "READY" : "NOT READY"}**${g.reasons.length > 0 ? ` (${g.reasons.join("; ")})` : ""}`,
        ].join("\n"),
      };
    }
    if (action === "shadow") {
      enableShadowRollout(dir, nowMs);
      return {
        ok: true,
        mutated: true,
        message: "🔋 Reserve rollout set to **shadow mode**. Observes eligible work without enforcing the timed target; stop, freshness, legacy floors and explicit weekly caps still apply.",
      };
    }
    if (action === "optin" || action === "routine") {
      const routineId = rest[1]?.trim();
      if (!routineId) return { ok: false, message: "Usage: `/quota rollout optin <routineId>`" };
      optInRoutineRollout(routineId, dir, nowMs);
      return {
        ok: true,
        mutated: true,
        message: `🔋 Opted routine \`${routineId}\` into enforced reserve admission (other routines stay in shadow mode).`,
      };
    }
    if (action === "scope") {
      const scopeName = rest[1]?.trim() || "default";
      const out = optInScopeRollout(scopeName, dir, { nowMs });
      if (!out.ok) {
        return {
          ok: false,
          mutated: false,
          message: `🔋 Local scope gate blocked expansion: ${out.gate.reasons.join("; ")}`,
        };
      }
      return {
        ok: true,
        mutated: true,
        message: `🔋 Expanded enforced reserve admission to scope \`${scopeName}\`.`,
      };
    }
    if (action === "off" || action === "disable" || action === "rollback") {
      const rb = safeDisableReserveRollout({ dir, nowMs });
      return {
        ok: true,
        mutated: true,
        message: `🔋 Reserve rollout safely disabled (cancelled ${rb.cancelledHeldCount} held item(s) with zero auto-replay; all schedules preserved).`,
      };
    }
    return { ok: false, message: "Usage: `/quota rollout [status|shadow|optin <routineId>|scope <name>|off]`" };
  }

  if (sub === "preview" || sub === "reserve") {
    const isPreviewOnly = sub === "preview";
    const buildPreview = (pool: ReservationPool, target?: ValidatedReservation) => {
      const cfg = loadQuotaAutopilotConfig(dir);
      const policy = loadReservationPolicy(storeOpts, true);
      return {
        ...buildQuotaPreview({
          ...opts, dir, scope, pool, target, policy, nowMs, maxAgeMs: DEFAULT_QUOTA_MAX_AGE_MS,
          owner: opts?.owner ?? "local", profile: opts?.profile ?? getActiveProfile() ?? "default",
          floorBps: cfg.enabled && cfg.pauseBackgroundBelowFloor
            ? [cfg.reserveFloorPct * 100, cfg.reserveFloorPct * 100] : [0, 0],
        }),
        policyRevision: policy.revision,
        ok: !policy.unreadable,
      };
    };
    if (isPreviewOnly && rest.length <= 1) {
      const pool = rest.length ? parsePoolArg(rest[0]) : "gemini";
      if (!pool) return { ok: false, message: "Usage: `/quota preview [gemini|third_party]`" };
      const preview = buildPreview(pool);
      return { ok: preview.ok, mutated: false, message: preview.message };
    }

    const parsed = parseReserveCommandTokens(rest, {
      nowMs,
      defaultTimeZone: resolveDefaultLocalTimeZone(dir),
    });
    if (!parsed.ok) return { ok: false, message: parsed.error };
    const previewOnly = isPreviewOnly || parsed.dryRun;
    if (previewOnly && parsed.previewToken) {
      return { ok: false, message: "Preview token is only valid when saving, not during a dry-run." };
    }
    let preview: ReturnType<typeof buildPreview> | undefined;
    if (previewOnly || parsed.previewToken) {
      const validated = validateTimedReservation({ ...parsed, nowMs });
      if (!validated.ok) return { ok: false, message: validated.error ?? "Invalid reservation." };
      preview = buildPreview(parsed.pool, validated.target);
      if (previewOnly) return { ok: preview.ok, mutated: false, message: preview.message };
    }

    const saved = saveTimedReservation({
      ...parsed, nowMs,
      expectedPreviewToken: parsed.previewToken,
      currentPreviewToken: preview?.token,
      expectedPolicyRevision: preview?.policyRevision,
    }, storeOpts);
    if (!saved.ok || !saved.reservation) {
      return { ok: false, mutated: false, message: saved.error ?? "Could not save reservation." };
    }
    const r = saved.reservation;
    return {
      ok: true,
      mutated: true,
      message: `🔋 Saved local balance target for **${r.pool}**: keep **${(r.targetBps / 100).toFixed(2).replace(/\.?0+$/, "")}%** (${r.protectedWindow}) for **${r.date} ${r.startLocal}–${r.endLocal} ${r.timeZone}** (note: local Aeolus policy only; provider windows remain external).`,
    };
  }

  return { ok: false, message: formatQuotaAutopilotStatus(dir, nowMs) };
}

// ── D01 Opt-In Lower-Cost Route Comparison (zero grading inference) ─────────

export interface RoutineRouteSpec {
  modelId: string;
  effort: "none" | "low" | "medium" | "high";
  pool: "gemini" | "third_party";
}

export interface MatchedRouteObservation {
  taskId: string;
  completed: boolean;
  /** Total 5h basis points spent INCLUDING all retries for this task. */
  totalCost5hBps: number;
  /** Total weekly basis points spent INCLUDING all retries for this task. */
  totalCostWeeklyBps: number;
  retries: number;
}

export interface LowerCostRouteTrialInput {
  /** Must be explicitly opted in per routine class; default false keeps baseline untouched. */
  optIn: boolean;
  routineClass: string;
  /** Owner's active foreground model — NEVER rewritten by background route trials. */
  ownerForegroundModelId: string;
  permittedModelIds: ReadonlyArray<string>;
  baseline: RoutineRouteSpec;
  candidate: RoutineRouteSpec;
  baselineObservations: ReadonlyArray<MatchedRouteObservation>;
  candidateObservations: ReadonlyArray<MatchedRouteObservation>;
  /** Minimum matched task pairs before promotion (default 5). */
  minMatchedTasks?: number;
  /** Maximum allowed weekly cap bps if candidate escalates back to baseline. */
  escalationCapWeeklyBps?: number;
}

export interface LowerCostRouteTrialDecision {
  adoptCandidate: boolean;
  selectedRoute: RoutineRouteSpec;
  /** Always equals `ownerForegroundModelId` — foreground default is NEVER rewritten. */
  ownerForegroundModelId: string;
  matchedTaskCount: number;
  baselineCompletionRate: number;
  candidateCompletionRate: number;
  baselineMean5hBps: number;
  candidateMean5hBps: number;
  baselineMeanWeeklyBps: number;
  candidateMeanWeeklyBps: number;
  reason: string;
}

/**
 * Compares an opt-in candidate `(modelId, effort)` against a routine class's baseline
 * using matched historical task observations (including retries) with ZERO extra grading inference.
 * Keeps the previous route whenever opt-in is off, completion rate drops, cost is not lower
 * after retries, or matched sample size is insufficient.
 */
export function evaluateLowerCostRouteTrial(
  input: LowerCostRouteTrialInput,
): LowerCostRouteTrialDecision {
  const minMatched = Math.max(1, input.minMatchedTasks ?? 5);
  const baseByTask = new Map(input.baselineObservations.map((o) => [o.taskId, o]));
  const matchedPairs: Array<[MatchedRouteObservation, MatchedRouteObservation]> = [];
  for (const cand of input.candidateObservations) {
    const base = baseByTask.get(cand.taskId);
    if (base) matchedPairs.push([base, cand]);
  }

  const keep = (
    reason: string,
    stats?: {
      baseRate: number;
      candRate: number;
      base5h: number;
      cand5h: number;
      baseWk: number;
      candWk: number;
    },
  ): LowerCostRouteTrialDecision => ({
    adoptCandidate: false,
    selectedRoute: input.baseline,
    ownerForegroundModelId: input.ownerForegroundModelId,
    matchedTaskCount: matchedPairs.length,
    baselineCompletionRate: stats?.baseRate ?? 0,
    candidateCompletionRate: stats?.candRate ?? 0,
    baselineMean5hBps: stats?.base5h ?? 0,
    candidateMean5hBps: stats?.cand5h ?? 0,
    baselineMeanWeeklyBps: stats?.baseWk ?? 0,
    candidateMeanWeeklyBps: stats?.candWk ?? 0,
    reason,
  });

  if (!input.optIn) {
    return keep("Lower-cost route trial is off by default (opt-in required).");
  }
  if (!input.permittedModelIds.includes(input.candidate.modelId)) {
    return keep(`Candidate model "${input.candidate.modelId}" is not in permitted models.`);
  }
  const candPool = classifyModelPoolStrict(input.candidate.modelId);
  if (candPool === "unknown" || candPool !== input.candidate.pool) {
    return keep(`Candidate pool mismatch or unknown pool for "${input.candidate.modelId}".`);
  }
  if (matchedPairs.length < minMatched) {
    return keep(
      `Uncertain comparison: need at least ${minMatched} matched tasks (have ${matchedPairs.length}); keeping previous route.`,
    );
  }

  const n = matchedPairs.length;
  const baseRate = matchedPairs.filter(([b]) => b.completed).length / n;
  const candRate = matchedPairs.filter(([, c]) => c.completed).length / n;
  const base5h = matchedPairs.reduce((s, [b]) => s + b.totalCost5hBps, 0) / n;
  const cand5h = matchedPairs.reduce((s, [, c]) => s + c.totalCost5hBps, 0) / n;
  const baseWk = matchedPairs.reduce((s, [b]) => s + b.totalCostWeeklyBps, 0) / n;
  const candWk = matchedPairs.reduce((s, [, c]) => s + c.totalCostWeeklyBps, 0) / n;
  const stats = { baseRate, candRate, base5h, cand5h, baseWk, candWk };

  if (candRate < baseRate) {
    return keep(
      `Candidate completion rate (${(candRate * 100).toFixed(1)}%) is lower than baseline (${(baseRate * 100).toFixed(1)}%); keeping previous route.`,
      stats,
    );
  }
  if (
    typeof input.escalationCapWeeklyBps === "number" &&
    candWk > input.escalationCapWeeklyBps
  ) {
    return keep(
      `Candidate weekly cost with retries (${candWk.toFixed(1)} bps) exceeds cap (${input.escalationCapWeeklyBps} bps).`,
      stats,
    );
  }
  if (!(cand5h < base5h && candWk <= baseWk)) {
    return keep(
      `Candidate does not reduce total cost after retries (5h: ${cand5h.toFixed(1)} vs ${base5h.toFixed(1)} bps; wk: ${candWk.toFixed(1)} vs ${baseWk.toFixed(1)} bps); keeping previous route.`,
      stats,
    );
  }

  return {
    adoptCandidate: true,
    selectedRoute: input.candidate,
    ownerForegroundModelId: input.ownerForegroundModelId,
    matchedTaskCount: n,
    baselineCompletionRate: baseRate,
    candidateCompletionRate: candRate,
    baselineMean5hBps: base5h,
    candidateMean5hBps: cand5h,
    baselineMeanWeeklyBps: baseWk,
    candidateMeanWeeklyBps: candWk,
    reason: `Adopted opt-in route ${input.candidate.modelId} (${input.candidate.effort}) for ${input.routineClass}; foreground model "${input.ownerForegroundModelId}" unchanged.`,
  };
}

/**
 * Rechecks the effective model and pool right before a background launch so a failed
 * switch or silent fallback cannot spend from an unintended or unknown pool.
 */
export function verifyEffectiveRouteBeforeLaunch(opts: {
  expectedModelId: string;
  expectedPool: "gemini" | "third_party";
  effectiveModelId: string;
}): { ok: boolean; effectivePool: "gemini" | "third_party" | "unknown"; reason: string } {
  const effectivePool = classifyModelPoolStrict(opts.effectiveModelId);
  if (effectivePool === "unknown") {
    return {
      ok: false,
      effectivePool,
      reason: `Effective model "${opts.effectiveModelId}" has an unknown quota pool; launch held.`,
    };
  }
  if (opts.effectiveModelId !== opts.expectedModelId || effectivePool !== opts.expectedPool) {
    return {
      ok: false,
      effectivePool,
      reason: `Effective route mismatch: expected ${opts.expectedModelId} (${opts.expectedPool}), observed ${opts.effectiveModelId} (${effectivePool}).`,
    };
  }
  return { ok: true, effectivePool, reason: "Effective model and pool verified before launch." };
}
