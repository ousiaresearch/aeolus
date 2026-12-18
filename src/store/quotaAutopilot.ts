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
  getBucketRemainingFraction,
  suggestPivotModel,
  type FirstPartyQuotaSnapshot,
  type PivotSuggestion,
} from "./quota.js";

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

  const hasFiveHourBucket = poolGroup.fiveHour !== undefined;
  const hasWeeklyBucket = poolGroup.weekly !== undefined;
  const expected = opts.expectedWindows ?? [];

  if (
    (!hasFiveHourBucket && !hasWeeklyBucket) ||
    (expected.includes("5h") && !hasFiveHourBucket) ||
    (expected.includes("weekly") && !hasWeeklyBucket)
  ) {
    return holdUnknown(`Held background work: required quota window missing for ${activePool} pool.`);
  }

  const fiveHourFraction = hasFiveHourBucket ? getBucketRemainingFraction(poolGroup.fiveHour) : null;
  const weeklyFraction = hasWeeklyBucket ? getBucketRemainingFraction(poolGroup.weekly) : null;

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

export function formatQuotaAutopilotStatus(dir = AEOLUS_DIR): string {
  const cfg = loadQuotaAutopilotConfig(dir);
  return [
    "🔋 **Smart Quota & Pool Autopilot** (first-party `agy` protection)",
    `• Status: **${cfg.enabled ? "ON" : "OFF"}**`,
    `• Background reserve floor: **${cfg.reserveFloorPct}%** (${cfg.pauseBackgroundBelowFloor ? "pauses missions/dreams below floor" : "advisory only"})`,
    `• Pool-pivot warning threshold: **${cfg.warnThresholdPct}%**`,
    `• Silent auto-pivot on floor: **${cfg.autoPivotOnFloor ? "ON" : "OFF"}**`,
    "",
    "Commands: `/quota floor <pct>` · `/quota warn <pct>` · `/quota autopivot on|off` · `/quota on|off`",
  ].join("\n");
}

export function applyQuotaAutopilotCommand(
  rawArg: string,
  opts?: { dir?: string },
): QuotaAutopilotCommandOutcome {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const trimmed = rawArg.trim();
  const parts = trimmed.split(/\s+/);
  const first = (parts[0] ?? "").toLowerCase();
  const sub = first === "autopilot" ? (parts[1] ?? "").toLowerCase() : first;
  const val = first === "autopilot" ? (parts[2] ?? "") : (parts[1] ?? "");

  if (!sub || sub === "status" || sub === "help") {
    return { ok: true, message: formatQuotaAutopilotStatus(dir) };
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

  return { ok: false, message: formatQuotaAutopilotStatus(dir) };
}
