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
  classifyModelPool,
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

export interface QuotaAutopilotDecision {
  allowBackground: boolean;
  activePool: "gemini" | "third_party";
  activePoolPct: number | null;
  belowFloor: boolean;
  belowWarn: boolean;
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
 */
export function evaluateQuotaAutopilot(opts: {
  quota: FirstPartyQuotaSnapshot | null;
  currentModelId: string;
  models?: AcpModelInfo[];
  dir?: string;
}): QuotaAutopilotDecision {
  const cfg = loadQuotaAutopilotConfig(opts.dir);
  const activePool = classifyModelPool(opts.currentModelId || "gemini");
  const poolGroup = activePool === "gemini" ? opts.quota?.gemini : opts.quota?.thirdParty;
  const activePoolPct =
    typeof poolGroup?.fiveHour?.remainingPct === "number"
      ? poolGroup.fiveHour.remainingPct
      : typeof poolGroup?.weekly?.remainingPct === "number"
        ? poolGroup.weekly.remainingPct
        : null;

  if (!cfg.enabled || activePoolPct === null) {
    return {
      allowBackground: true,
      activePool,
      activePoolPct,
      belowFloor: false,
      belowWarn: false,
      pivotSuggestion: null,
    };
  }

  const belowFloor = activePoolPct < cfg.reserveFloorPct;
  const belowWarn = activePoolPct < cfg.warnThresholdPct;
  const pivotSuggestion =
    belowWarn && opts.models && opts.models.length > 0
      ? suggestPivotModel(opts.quota, opts.currentModelId, opts.models)
      : null;

  const allowBackground = !(belowFloor && cfg.pauseBackgroundBelowFloor);
  const reason = !allowBackground
    ? `Paused background work: ${activePool} pool at ${Math.round(activePoolPct)}% (< ${cfg.reserveFloorPct}% reserve floor).`
    : belowWarn
      ? `Heads-up: ${activePool} pool at ${Math.round(activePoolPct)}% (< ${cfg.warnThresholdPct}% warn threshold).`
      : undefined;

  return {
    allowBackground,
    activePool,
    activePoolPct,
    belowFloor,
    belowWarn,
    pivotSuggestion,
    ...(reason ? { reason } : {}),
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
