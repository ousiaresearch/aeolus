import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { writeTextAtomic } from "../setup/configBackup.js";
import { getAgentTypeSpec } from "./agentTypes.js";
import { AEOLUS_DIR } from "./discovery.js";
import {
  admitBackgroundWork,
  settleAdmissionLease,
  type AdmissionLease,
  type AdmissionRequest,
} from "./admission.js";
import type { AcpModelInfo } from "../acp/types.js";
import { resolvePreferredModelId, type FirstPartyQuotaSnapshot } from "./quota.js";
import { buildProactiveJournalCue } from "./journal.js";
import { compactIdleAgyConversations, type AgyCompactResult } from "./agyConversations.js";
import { fetchUpcomingCalendarAgenda } from "./mcpToolsServer.js";
import { getToolSecret } from "./toolVault.js";
import { readExplicitBoundaries, readOptionalChemistryHints } from "./chemistry.js";
import { readUnseenSparkCue, runDreamSparkCuriosity } from "./dreamSparks.js";
import {
  computeConversationFingerprint,
  readActiveOpenThreads,
  runDreamConsolidation,
  type DreamConsolidationResult,
  type DreamTrigger,
} from "./dream.js";
import type { AnchorMessageInput } from "./memory.js";
import { redactSecrets } from "./redact.js";

export const PROACTIVE_FILE_NAME = "proactive.json";

export interface QuietHoursWindow {
  /** 24-hour "HH:MM", e.g. "22:00" */
  start: string;
  /** 24-hour "HH:MM", e.g. "08:00" */
  end: string;
}

export type ProactiveTickStatus =
  | "idle"
  | "delivered"
  | "silent"
  | "skipped_disabled"
  | "skipped_estop"
  | "skipped_busy"
  | "skipped_quiet_hours"
  | "skipped_too_recent_user"
  | "skipped_interval"
  | "skipped_daily_cap"
  | "skipped_unanswered_cap"
  | "error";

export interface ProactivePresenceConfig {
  version: 1;
  enabled: boolean;
  /** Role preset driving pulse cadence & prompt tone ("companion" | "ops" | custom id) */
  mode: string;
  /** IANA timezone (e.g. "America/New_York"); falls back to host timezone */
  timezone: string;
  /** Optional quiet-hours window in `timezone` (null disables quiet hours) */
  quietHours: QuietHoursWindow | null;
  /** Minimum minutes since last human message before reaching out */
  minIdleMinutes: number;
  /** Minimum minutes between proactive evaluation ticks */
  intervalMinutes: number;
  /** Maximum delivered (non-silent) proactive messages per local calendar day */
  maxPerDay: number;
  /** Pause proactive check-ins after N unanswered deliveries until the human replies (0 = unlimited) */
  maxConsecutiveUnanswered: number;
  /** Optional custom guidance appended to the internal pulse prompt */
  customGuidance?: string;
  /** Quiet background dream consolidation into MEMORY.md with atomic backups & audit log (default: true) */
  dreamEnabled?: boolean;
  /** Automatically compact idle `agy` conversations overnight after dream consolidation (default: true, opt-out supported) */
  autoCompactConversations?: boolean;
  /** Minimum minutes of idle time before auto-dreaming (default: 45) */
  dreamMinIdleMinutes?: number;
  /** Minimum minutes between automatic dream consolidations (default: 360 = 6h) */
  dreamIntervalMinutes?: number;
  /** Allow `<aeolus-urgent />` P0 break-glass during quiet hours (default: true for ops, false for companion) */
  allowUrgentInQuietHours?: boolean;
  /** Maximum urgent quiet-hours break-glass pages per local day (default: 2) */
  maxUrgentPerDay?: number;
}

export interface ProactivePresenceRuntime {
  lastUserActivityAt?: string;
  lastTickAt?: string;
  lastDeliveredAt?: string;
  lastStatus: ProactiveTickStatus;
  lastReason?: string;
  lastPreview?: string;
  /** Local YYYY-MM-DD date string corresponding to deliveredToday */
  deliveredDay?: string;
  deliveredToday: number;
  /** Number of consecutive delivered check-ins with no intervening user message */
  consecutiveUnanswered: number;
  /** Consecutive transient error/timeout ticks (uses shorter retry backoff instead of burning intervalMinutes) */
  consecutiveErrors?: number;
  totalDelivered: number;
  totalSilent: number;
  lastDreamAt?: string;
  lastDreamFingerprint?: string;
  totalDreams?: number;
  urgentDeliveredDay?: string;
  urgentDeliveredToday?: number;
}

export interface ProactivePresenceFile {
  config: ProactivePresenceConfig;
  runtime: ProactivePresenceRuntime;
}

export interface ProactiveStatusSummary {
  configured: boolean;
  enabled: boolean;
  mode: string;
  timezone: string;
  quietHours: QuietHoursWindow | null;
  minIdleMinutes: number;
  intervalMinutes: number;
  deliveredToday: number;
  maxPerDay: number;
  consecutiveUnanswered: number;
  maxConsecutiveUnanswered: number;
  lastStatus: ProactiveTickStatus;
  lastDeliveredAt?: string;
  lastTickAt?: string;
  inQuietHours: boolean;
  dreamEnabled?: boolean;
  lastDreamAt?: string;
  openThreadCount?: number;
}

export interface ProactiveGateDecision {
  shouldRun: boolean;
  status: ProactiveTickStatus;
  reason: string;
  localDate: string;
  localTime: string;
  localWeekday: string;
  minutesSinceUser: number | null;
}

export interface ParsedProactiveReply {
  silent: boolean;
  text: string;
  urgent?: boolean;
}

export interface LocalClockParts {
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  weekday: string;
  minutesOfDay: number;
  timezone: string;
}

const TZ_ABBREV_MAP: Record<string, string> = {
  EST: "America/New_York",
  EDT: "America/New_York",
  ET: "America/New_York",
  CST: "America/Chicago",
  CDT: "America/Chicago",
  CT: "America/Chicago",
  MST: "America/Denver",
  MDT: "America/Denver",
  MT: "America/Denver",
  PST: "America/Los_Angeles",
  PDT: "America/Los_Angeles",
  PT: "America/Los_Angeles",
  AKST: "America/Anchorage",
  AKDT: "America/Anchorage",
  HST: "Pacific/Honolulu",
  UTC: "UTC",
  GMT: "UTC",
  BST: "Europe/London",
  CET: "Europe/Berlin",
  CEST: "Europe/Berlin",
  IST: "Asia/Kolkata",
  JST: "Asia/Tokyo",
  KST: "Asia/Seoul",
  AEST: "Australia/Sydney",
  AEDT: "Australia/Sydney",
  NZST: "Pacific/Auckland",
  NZDT: "Pacific/Auckland",
};

export function getProactiveFilePath(dir = AEOLUS_DIR): string {
  return join(dir, PROACTIVE_FILE_NAME);
}

export function isValidTimeZone(tz: string): boolean {
  const trimmed = tz.trim();
  if (!trimmed) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

export function resolveTimeZone(candidate?: string): string {
  if (candidate) {
    const trimmed = candidate.trim();
    const mapped = TZ_ABBREV_MAP[trimmed.toUpperCase()];
    if (mapped && isValidTimeZone(mapped)) return mapped;
    if (isValidTimeZone(trimmed)) return trimmed;
  }
  try {
    const sys = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (sys && isValidTimeZone(sys)) return sys;
  } catch {
    // ignore
  }
  return "UTC";
}

export function getLocalClockParts(date: Date, timeZone: string): LocalClockParts {
  const tz = resolveTimeZone(timeZone);
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "long",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const parts = fmt.formatToParts(date);
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? "";
  const year = get("year") || "1970";
  const month = get("month") || "01";
  const day = get("day") || "01";
  const weekday = get("weekday") || "Monday";
  const rawHour = Number.parseInt(get("hour"), 10);
  const hour = Number.isFinite(rawHour) ? rawHour % 24 : 0;
  const rawMinute = Number.parseInt(get("minute"), 10);
  const minute = Number.isFinite(rawMinute) ? rawMinute % 60 : 0;
  return {
    date: `${year}-${month}-${day}`,
    time: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
    weekday,
    minutesOfDay: hour * 60 + minute,
    timezone: tz,
  };
}

function parseClockTokenToHHMM(raw: string): string | null {
  const s = raw.trim().toLowerCase();
  // 12-hour format: 10pm, 10:30pm, 8 am, 7:15 am
  const m12 = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/.exec(s);
  if (m12) {
    let h = Number.parseInt(m12[1] ?? "", 10);
    const min = m12[2] ? Number.parseInt(m12[2], 10) : 0;
    const mer = m12[3];
    if (!Number.isFinite(h) || h < 1 || h > 12 || !Number.isFinite(min) || min < 0 || min > 59) {
      return null;
    }
    if (mer === "am") {
      h = h === 12 ? 0 : h;
    } else {
      h = h === 12 ? 12 : h + 12;
    }
    return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
  }
  // 24-hour format: 22:00, 8:30, 07:00
  const m24 = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (m24) {
    const h = Number.parseInt(m24[1] ?? "", 10);
    const min = Number.parseInt(m24[2] ?? "", 10);
    if (!Number.isFinite(h) || h < 0 || h > 23 || !Number.isFinite(min) || min < 0 || min > 59) {
      return null;
    }
    return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
  }
  return null;
}

export function parseQuietHoursInput(raw: string): QuietHoursWindow | null {
  const m =
    /(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s*(?:-|–|—|to)\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)/i.exec(
      raw.trim(),
    );
  if (!m) return null;
  const start = parseClockTokenToHHMM(m[1] ?? "");
  const end = parseClockTokenToHHMM(m[2] ?? "");
  if (!start || !end || start === end) return null;
  return { start, end };
}

function hhmmToMinutes(hhmm: string): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  const h = Number.parseInt(m[1] ?? "", 10);
  const min = Number.parseInt(m[2] ?? "", 10);
  if (!Number.isFinite(h) || h < 0 || h > 23 || !Number.isFinite(min) || min < 0 || min > 59) {
    return null;
  }
  return h * 60 + min;
}

export function isWithinQuietHours(
  now: Date,
  quietHours: QuietHoursWindow | null | undefined,
  timeZone: string,
): boolean {
  if (!quietHours) return false;
  const startMin = hhmmToMinutes(quietHours.start);
  const endMin = hhmmToMinutes(quietHours.end);
  if (startMin === null || endMin === null || startMin === endMin) return false;
  const { minutesOfDay } = getLocalClockParts(now, timeZone);
  if (startMin < endMin) {
    return minutesOfDay >= startMin && minutesOfDay < endMin;
  }
  // Overnight wrap (e.g. 22:00 -> 08:00)
  return minutesOfDay >= startMin || minutesOfDay < endMin;
}

export interface InferredPresenceHints {
  timezone?: string;
  quietHours?: QuietHoursWindow;
}

/**
 * Extracts optional timezone & quiet-hours hints from PRESENCE.md / RUNBOOK.md / USER.md
 * so hatching a companion or ops agent automatically respects the user's stated rhythm.
 */
export function inferPresenceHintsFromFiles(dir = AEOLUS_DIR): InferredPresenceHints {
  const candidates = ["PRESENCE.md", "RUNBOOK.md", "USER.md"];
  let combined = "";
  for (const name of candidates) {
    const p = join(dir, name);
    if (!existsSync(p)) continue;
    try {
      combined += "\n" + readFileSync(p, "utf-8");
    } catch {
      // non-fatal
    }
  }
  if (!combined.trim()) return {};

  const hints: InferredPresenceHints = {};

  // 1. Prefer explicit IANA timezone (e.g. America/New_York, Europe/London)
  const ianaMatches = combined.match(/\b[A-Z][A-Za-z_]+\/[A-Za-z_]+(?:\/[A-Za-z_]+)?\b/g) ?? [];
  for (const cand of ianaMatches) {
    if (isValidTimeZone(cand)) {
      hints.timezone = cand;
      break;
    }
  }
  // Fallback: common timezone abbreviations near timezone/location lines
  if (!hints.timezone) {
    for (const line of combined.split("\n")) {
      if (!/time\s*zone|tz|location|est|edt|pst|pdt|cst|cdt|mst|mdt|utc|gmt|cet|bst|jst|ist/i.test(line)) {
        continue;
      }
      const tokens = line.match(/\b[A-Z]{2,4}\b/g) ?? [];
      for (const tok of tokens) {
        const mapped = TZ_ABBREV_MAP[tok];
        if (mapped && isValidTimeZone(mapped)) {
          hints.timezone = mapped;
          break;
        }
      }
      if (hints.timezone) break;
    }
  }

  // 2. Quiet hours from lines mentioning quiet / sleep / dnd / do not disturb / overnight / night
  for (const line of combined.split("\n")) {
    if (!/quiet|sleep|dnd|do not disturb|overnight|night|rest|no ping|no page|silence/i.test(line)) {
      continue;
    }
    const parsed = parseQuietHoursInput(line);
    if (parsed) {
      hints.quietHours = parsed;
      break;
    }
  }

  return hints;
}

export function getDefaultProactiveConfig(
  mode = "companion",
  opts?: { dir?: string; enabled?: boolean },
): ProactivePresenceConfig {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const normalizedMode = mode.trim().toLowerCase() || "companion";
  const hints = inferPresenceHintsFromFiles(dir);
  const timezone = resolveTimeZone(hints.timezone);

  if (normalizedMode === "ops") {
    return {
      version: 1,
      enabled: opts?.enabled ?? true,
      mode: "ops",
      timezone,
      quietHours: hints.quietHours ?? { start: "23:00", end: "07:00" },
      minIdleMinutes: 15,
      intervalMinutes: 60,
      maxPerDay: 8,
      maxConsecutiveUnanswered: 4,
      dreamEnabled: true,
      dreamMinIdleMinutes: 45,
      dreamIntervalMinutes: 360,
      allowUrgentInQuietHours: true,
      maxUrgentPerDay: 2,
    };
  }

  if (normalizedMode === "companion") {
    return {
      version: 1,
      enabled: opts?.enabled ?? true,
      mode: "companion",
      timezone,
      quietHours: hints.quietHours ?? { start: "22:00", end: "08:00" },
      minIdleMinutes: 90,
      intervalMinutes: 180,
      maxPerDay: 3,
      maxConsecutiveUnanswered: 2,
      dreamEnabled: true,
      dreamMinIdleMinutes: 45,
      dreamIntervalMinutes: 360,
      allowUrgentInQuietHours: false,
      maxUrgentPerDay: 2,
    };
  }

  return {
    version: 1,
    enabled: opts?.enabled ?? false,
    mode: normalizedMode,
    timezone,
    quietHours: hints.quietHours ?? { start: "22:00", end: "08:00" },
    minIdleMinutes: 60,
    intervalMinutes: 120,
    maxPerDay: 4,
    maxConsecutiveUnanswered: 2,
    dreamEnabled: true,
    dreamMinIdleMinutes: 45,
    dreamIntervalMinutes: 360,
    allowUrgentInQuietHours: false,
    maxUrgentPerDay: 2,
  };
}

function defaultRuntime(): ProactivePresenceRuntime {
  return {
    lastStatus: "idle",
    deliveredToday: 0,
    consecutiveUnanswered: 0,
    totalDelivered: 0,
    totalSilent: 0,
    totalDreams: 0,
  };
}

function sanitizeConfig(raw: unknown, fallbackMode = "companion", dir = AEOLUS_DIR): ProactivePresenceConfig {
  const base = getDefaultProactiveConfig(fallbackMode, { dir, enabled: false });
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Record<string, unknown>;
  const mode = typeof r.mode === "string" && r.mode.trim() ? r.mode.trim().toLowerCase() : base.mode;
  const modeBase = getDefaultProactiveConfig(mode, { dir, enabled: false });
  let quietHours: QuietHoursWindow | null = modeBase.quietHours;
  if (r.quietHours === null) {
    quietHours = null;
  } else if (r.quietHours && typeof r.quietHours === "object") {
    const q = r.quietHours as Record<string, unknown>;
    if (
      typeof q.start === "string" &&
      typeof q.end === "string" &&
      hhmmToMinutes(q.start) !== null &&
      hhmmToMinutes(q.end) !== null
    ) {
      quietHours = { start: q.start, end: q.end };
    }
  }
  const num = (val: unknown, fallback: number, min: number, max: number): number => {
    const n = typeof val === "number" ? val : Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
  };
  return {
    version: 1,
    enabled: typeof r.enabled === "boolean" ? r.enabled : modeBase.enabled,
    mode,
    timezone: resolveTimeZone(typeof r.timezone === "string" ? r.timezone : modeBase.timezone),
    quietHours,
    minIdleMinutes: num(r.minIdleMinutes, modeBase.minIdleMinutes, 0, 24 * 60),
    intervalMinutes: num(r.intervalMinutes, modeBase.intervalMinutes, 5, 24 * 60),
    maxPerDay: num(r.maxPerDay, modeBase.maxPerDay, 1, 48),
    maxConsecutiveUnanswered: num(r.maxConsecutiveUnanswered, modeBase.maxConsecutiveUnanswered, 0, 20),
    dreamEnabled: typeof r.dreamEnabled === "boolean" ? r.dreamEnabled : (modeBase.dreamEnabled ?? true),
    dreamMinIdleMinutes: num(r.dreamMinIdleMinutes, modeBase.dreamMinIdleMinutes ?? 45, 5, 24 * 60),
    dreamIntervalMinutes: num(r.dreamIntervalMinutes, modeBase.dreamIntervalMinutes ?? 360, 15, 7 * 24 * 60),
    allowUrgentInQuietHours:
      typeof r.allowUrgentInQuietHours === "boolean"
        ? r.allowUrgentInQuietHours
        : (modeBase.allowUrgentInQuietHours ?? false),
    maxUrgentPerDay: num(r.maxUrgentPerDay, modeBase.maxUrgentPerDay ?? 2, 0, 10),
    ...(typeof r.customGuidance === "string" && r.customGuidance.trim()
      ? { customGuidance: r.customGuidance.trim().slice(0, 500) }
      : {}),
  };
}

function sanitizeRuntime(raw: unknown): ProactivePresenceRuntime {
  const base = defaultRuntime();
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Record<string, unknown>;
  const nonNegInt = (val: unknown): number => {
    const n = typeof val === "number" ? val : Number(val);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
  };
  return {
    lastUserActivityAt: typeof r.lastUserActivityAt === "string" ? r.lastUserActivityAt : undefined,
    lastTickAt: typeof r.lastTickAt === "string" ? r.lastTickAt : undefined,
    lastDeliveredAt: typeof r.lastDeliveredAt === "string" ? r.lastDeliveredAt : undefined,
    lastStatus: (typeof r.lastStatus === "string" ? r.lastStatus : "idle") as ProactiveTickStatus,
    lastReason: typeof r.lastReason === "string" ? r.lastReason : undefined,
    lastPreview: typeof r.lastPreview === "string" ? r.lastPreview : undefined,
    deliveredDay: typeof r.deliveredDay === "string" ? r.deliveredDay : undefined,
    deliveredToday: nonNegInt(r.deliveredToday),
    consecutiveUnanswered: nonNegInt(r.consecutiveUnanswered),
    consecutiveErrors: nonNegInt(r.consecutiveErrors),
    totalDelivered: nonNegInt(r.totalDelivered),
    totalSilent: nonNegInt(r.totalSilent),
    lastDreamAt: typeof r.lastDreamAt === "string" ? r.lastDreamAt : undefined,
    lastDreamFingerprint:
      typeof r.lastDreamFingerprint === "string" ? r.lastDreamFingerprint : undefined,
    totalDreams: nonNegInt(r.totalDreams),
    urgentDeliveredDay:
      typeof r.urgentDeliveredDay === "string" ? r.urgentDeliveredDay : undefined,
    urgentDeliveredToday: nonNegInt(r.urgentDeliveredToday),
  };
}

export function loadProactivePresence(dir = AEOLUS_DIR): ProactivePresenceFile | null {
  const filePath = getProactiveFilePath(dir);
  if (!existsSync(filePath)) return null;
  try {
    const raw = JSON.parse(readFileSync(filePath, "utf-8")) as Record<string, unknown>;
    return {
      config: sanitizeConfig(raw.config, "companion", dir),
      runtime: sanitizeRuntime(raw.runtime),
    };
  } catch {
    return null;
  }
}

export function saveProactivePresence(
  data: ProactivePresenceFile,
  dir = AEOLUS_DIR,
): ProactivePresenceFile {
  mkdirSync(dir, { recursive: true });
  const filePath = getProactiveFilePath(dir);
  writeTextAtomic(filePath, JSON.stringify(data, null, 2) + "\n");
  return data;
}

/**
 * Seeds `proactive.json` when hatching an agent whose spec enables `proactiveCheckIns`
 * (e.g. `companion` or `ops`). Never overwrites an existing user-configured `proactive.json`.
 */
export function seedProactivePresenceForAgent(
  agentType: string,
  opts?: { dir?: string; now?: Date },
): { seeded: boolean; file: ProactivePresenceFile | null } {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const existing = loadProactivePresence(dir);
  if (existing) {
    return { seeded: false, file: existing };
  }
  const spec = getAgentTypeSpec(agentType, { dir });
  if (!spec.defaults?.proactiveCheckIns) {
    return { seeded: false, file: null };
  }
  const now = opts?.now ?? new Date();
  const config = getDefaultProactiveConfig(spec.id, { dir, enabled: true });
  const file: ProactivePresenceFile = {
    config,
    runtime: {
      ...defaultRuntime(),
      lastUserActivityAt: now.toISOString(),
    },
  };
  saveProactivePresence(file, dir);
  return { seeded: true, file };
}

/**
 * Ensures a `proactive.json` exists (using active agentType defaults if absent),
 * applies a partial config update, and saves atomically.
 */
export function updateProactiveConfig(
  updater: (current: ProactivePresenceConfig) => ProactivePresenceConfig,
  opts?: { dir?: string; defaultMode?: string; now?: Date },
): ProactivePresenceFile {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const existing = loadProactivePresence(dir);
  const now = opts?.now ?? new Date();
  const base: ProactivePresenceFile = existing ?? {
    config: getDefaultProactiveConfig(opts?.defaultMode ?? "companion", { dir, enabled: false }),
    runtime: {
      ...defaultRuntime(),
      lastUserActivityAt: now.toISOString(),
    },
  };
  const nextConfig = sanitizeConfig(updater({ ...base.config }), base.config.mode, dir);
  const next: ProactivePresenceFile = {
    config: nextConfig,
    runtime: base.runtime,
  };
  return saveProactivePresence(next, dir);
}

/**
 * Records a human-initiated message so idle timers reset and unanswered check-in streaks clear.
 * No-ops if proactive presence has never been configured for this profile (zero disk churn).
 */
export function recordProactiveUserActivity(dir = AEOLUS_DIR, now = new Date()): void {
  const existing = loadProactivePresence(dir);
  if (!existing) return;
  existing.runtime.lastUserActivityAt = now.toISOString();
  existing.runtime.consecutiveUnanswered = 0;
  existing.runtime.consecutiveErrors = 0;
  saveProactivePresence(existing, dir);
}

function minutesBetween(fromIso: string | undefined, now: Date): number | null {
  if (!fromIso) return null;
  const ms = Date.parse(fromIso);
  if (!Number.isFinite(ms)) return null;
  return Math.max(0, (now.getTime() - ms) / 60_000);
}

/**
 * Computes exponential retry backoff (15m → 30m → 60m → 120m, capped at intervalMinutes)
 * so a transient timeout/network error retries promptly instead of burning the full cadence window.
 */
export function computeProactiveErrorRetryMinutes(
  consecutiveErrors: number,
  intervalMinutes: number,
): number {
  const step = Math.max(1, Math.floor(consecutiveErrors));
  const backoff = 15 * Math.pow(2, Math.min(step - 1, 3));
  return Math.min(Math.max(1, intervalMinutes), backoff);
}

/**
 * Pure, 0-token deterministic gate determining whether a proactive pulse should invoke the model.
 */
export function evaluateProactiveGate(
  file: ProactivePresenceFile,
  opts?: {
    now?: Date;
    estopActive?: boolean;
    bridgeBusy?: boolean;
    force?: boolean;
  },
): ProactiveGateDecision {
  const now = opts?.now ?? new Date();
  const { config, runtime } = file;
  const clock = getLocalClockParts(now, config.timezone);
  const minutesSinceUser = minutesBetween(runtime.lastUserActivityAt, now);

  if (opts?.estopActive) {
    return {
      shouldRun: false,
      status: "skipped_estop",
      reason: "ESTOP /pause is active",
      localDate: clock.date,
      localTime: clock.time,
      localWeekday: clock.weekday,
      minutesSinceUser,
    };
  }

  if (opts?.bridgeBusy) {
    return {
      shouldRun: false,
      status: "skipped_busy",
      reason: "Active turn or pending approval in progress",
      localDate: clock.date,
      localTime: clock.time,
      localWeekday: clock.weekday,
      minutesSinceUser,
    };
  }

  if (opts?.force) {
    return {
      shouldRun: true,
      status: "idle",
      reason: "Forced manual check-in",
      localDate: clock.date,
      localTime: clock.time,
      localWeekday: clock.weekday,
      minutesSinceUser,
    };
  }

  if (!config.enabled) {
    return {
      shouldRun: false,
      status: "skipped_disabled",
      reason: "Proactive presence is disabled",
      localDate: clock.date,
      localTime: clock.time,
      localWeekday: clock.weekday,
      minutesSinceUser,
    };
  }

  if (isWithinQuietHours(now, config.quietHours, config.timezone)) {
    return {
      shouldRun: false,
      status: "skipped_quiet_hours",
      reason: `Inside quiet hours (${config.quietHours!.start}-${config.quietHours!.end} ${clock.timezone})`,
      localDate: clock.date,
      localTime: clock.time,
      localWeekday: clock.weekday,
      minutesSinceUser,
    };
  }

  if (
    config.maxConsecutiveUnanswered > 0 &&
    runtime.consecutiveUnanswered >= config.maxConsecutiveUnanswered
  ) {
    return {
      shouldRun: false,
      status: "skipped_unanswered_cap",
      reason: `Paused after ${runtime.consecutiveUnanswered} unanswered check-in(s) — waiting for user reply`,
      localDate: clock.date,
      localTime: clock.time,
      localWeekday: clock.weekday,
      minutesSinceUser,
    };
  }

  const deliveredToday = runtime.deliveredDay === clock.date ? runtime.deliveredToday : 0;
  if (deliveredToday >= config.maxPerDay) {
    return {
      shouldRun: false,
      status: "skipped_daily_cap",
      reason: `Daily cap reached (${deliveredToday}/${config.maxPerDay} on ${clock.date})`,
      localDate: clock.date,
      localTime: clock.time,
      localWeekday: clock.weekday,
      minutesSinceUser,
    };
  }

  if (minutesSinceUser !== null && minutesSinceUser < config.minIdleMinutes) {
    return {
      shouldRun: false,
      status: "skipped_too_recent_user",
      reason: `Human was active ${Math.floor(minutesSinceUser)}m ago (min idle ${config.minIdleMinutes}m)`,
      localDate: clock.date,
      localTime: clock.time,
      localWeekday: clock.weekday,
      minutesSinceUser,
    };
  }

  const minutesSinceTick = minutesBetween(runtime.lastTickAt, now);
  if (minutesSinceTick !== null) {
    const isErrorRetry =
      runtime.lastStatus === "error" && (runtime.consecutiveErrors ?? 1) > 0;
    const requiredInterval = isErrorRetry
      ? computeProactiveErrorRetryMinutes(runtime.consecutiveErrors ?? 1, config.intervalMinutes)
      : config.intervalMinutes;
    if (minutesSinceTick < requiredInterval) {
      return {
        shouldRun: false,
        status: "skipped_interval",
        reason: isErrorRetry
          ? `Last check errored ${Math.floor(minutesSinceTick)}m ago (retrying after ${requiredInterval}m backoff)`
          : `Last check ${Math.floor(minutesSinceTick)}m ago (interval ${config.intervalMinutes}m)`,
        localDate: clock.date,
        localTime: clock.time,
        localWeekday: clock.weekday,
        minutesSinceUser,
      };
    }
  }

  return {
    shouldRun: true,
    status: "idle",
    reason: "Due for proactive check-in",
    localDate: clock.date,
    localTime: clock.time,
    localWeekday: clock.weekday,
    minutesSinceUser,
  };
}

/**
 * Parses an agent's proactive pulse reply and detects both `<aeolus-silent />` and
 * `<aeolus-urgent />` break-glass tags cleanly.
 */
export function parseProactiveReply(rawText: string): ParsedProactiveReply {
  const trimmed = rawText.trim();
  if (!trimmed) return { silent: true, text: "" };

  // Strip explicit <aeolus-silent /> or <aeolus-silent>...</aeolus-silent> tags
  const hadSilentTag = /<aeolus-silent\b[^>]*\/?>(?:[\s\S]*?<\/aeolus-silent>)?/i.test(trimmed);
  const hadUrgentTag = /<aeolus-urgent\b[^>]*\/?>(?:[\s\S]*?<\/aeolus-urgent>)?/i.test(trimmed);
  const cleaned = trimmed
    .replace(/<aeolus-silent\b[^>]*>[\s\S]*?<\/aeolus-silent>/gi, "")
    .replace(/<aeolus-silent\b[^>]*\/?>/gi, "")
    .replace(/<aeolus-urgent\b[^>]*>([\s\S]*?)<\/aeolus-urgent>/gi, "$1")
    .replace(/<aeolus-urgent\b[^>]*\/?>/gi, "")
    .trim();

  if (!cleaned) {
    return { silent: true, text: "" };
  }
  if (hadSilentTag && cleaned.length < 40) {
    return { silent: true, text: "" };
  }
  if (/^(?:NO_CHECKIN|HEARTBEAT_OK|\[SILENT\]|<silent\s*\/?>)$/i.test(cleaned)) {
    return { silent: true, text: "" };
  }
  return hadUrgentTag ? { silent: false, text: cleaned, urgent: true } : { silent: false, text: cleaned };
}

/**
 * Checks whether an urgent P0 watch alert is allowed to wake the user during quiet hours.
 */
export function canDeliverUrgentInQuietHours(
  file: ProactivePresenceFile | null,
  now = new Date(),
): { allowed: boolean; localDate: string; reason: string } {
  if (!file) {
    const clock = getLocalClockParts(now, resolveTimeZone());
    return { allowed: false, localDate: clock.date, reason: "Proactive presence not configured" };
  }
  const clock = getLocalClockParts(now, file.config.timezone);
  if (!file.config.allowUrgentInQuietHours) {
    return { allowed: false, localDate: clock.date, reason: "Quiet-hours urgent break-glass is disabled" };
  }
  const maxUrgent = file.config.maxUrgentPerDay ?? 2;
  const used =
    file.runtime.urgentDeliveredDay === clock.date ? (file.runtime.urgentDeliveredToday ?? 0) : 0;
  if (maxUrgent <= 0 || used >= maxUrgent) {
    return {
      allowed: false,
      localDate: clock.date,
      reason: `Urgent break-glass cap reached (${used}/${maxUrgent} on ${clock.date})`,
    };
  }
  return { allowed: true, localDate: clock.date, reason: "Urgent break-glass permitted" };
}

export function recordUrgentBreakGlassDelivery(
  localDate: string,
  preview: string,
  dir = AEOLUS_DIR,
  now = new Date(),
): void {
  const existing = loadProactivePresence(dir);
  if (!existing) return;
  const rt = existing.runtime;
  if (rt.urgentDeliveredDay !== localDate) {
    rt.urgentDeliveredDay = localDate;
    rt.urgentDeliveredToday = 0;
  }
  rt.urgentDeliveredToday = (rt.urgentDeliveredToday ?? 0) + 1;
  rt.lastDeliveredAt = now.toISOString();
  rt.lastPreview = redactSecrets(preview.trim()).slice(0, 140);
  saveProactivePresence(existing, dir);
}

function formatIdleDuration(minutes: number | null): string {
  if (minutes === null) return "no recent message recorded";
  const rounded = Math.max(0, Math.round(minutes));
  if (rounded < 60) return `${rounded} minute(s) ago`;
  const hrs = Math.floor(rounded / 60);
  const mins = rounded % 60;
  return mins > 0 ? `${hrs}h ${mins}m ago` : `${hrs}h ago`;
}

export function buildProactivePulsePrompt(
  file: ProactivePresenceFile,
  decision: ProactiveGateDecision,
  opts?: { force?: boolean; dir?: string; openThreads?: string[]; calendarAgenda?: string; journalCue?: string },
): string {
  const { config, runtime } = file;
  const deliveredToday = runtime.deliveredDay === decision.localDate ? runtime.deliveredToday : 0;
  const mode = config.mode.toLowerCase();
  const isManual = Boolean(opts?.force);
  const openThreads = opts?.openThreads ?? readActiveOpenThreads(opts?.dir ?? AEOLUS_DIR);

  const header = [
    "[AEOLUS PROACTIVE PRESENCE PULSE — INTERNAL]",
    `Local time: ${decision.localWeekday}, ${decision.localDate} ${decision.localTime} (${config.timezone})`,
    `Last human message: ${formatIdleDuration(decision.minutesSinceUser)}`,
    `Delivered today: ${deliveredToday}/${config.maxPerDay} · Unanswered streak: ${runtime.consecutiveUnanswered}/${config.maxConsecutiveUnanswered || "∞"}`,
    isManual ? "Trigger: manual /presence ping requested by the human right now." : "",
  ]
    .filter(Boolean)
    .join("\n");

  const roleInstructions =
    mode === "ops"
      ? [
          "You are running a quiet proactive Ops health check guided by your RUNBOOK.md.",
          "If needed, perform fast read-only checks on watched services/repos/state (never mutate anything unless explicitly authorized).",
          "Reach out ONLY if there is something genuinely actionable, degraded, or worth surfacing per RUNBOOK.md (concise signal, zero fluff).",
          isManual
            ? "Because the human manually triggered a ping, give a crisp 2-4 line live status pulse (or <aeolus-silent /> only if you truly have nothing to say)."
            : "If everything looks healthy and nothing warrants paging the human right now, reply with ONLY `<aeolus-silent />` and nothing else — no message will be sent.",
        ].join("\n")
      : mode === "companion"
        ? [
            "You are running a quiet proactive Companion check-in guided by your PRESENCE.md, SOUL.md, USER.md, MEMORY.md, and recent conversation.",
            "Reach out ONLY if you have something genuinely warm, timely, curious, or thoughtful to share (following up on an open thread, a natural morning/evening rhythm note, or a real spark).",
            "Write like a real person texting someone close — brief, natural, grounded; NEVER mention this pulse, timers, quotas, or sound like a status report.",
            isManual
              ? "Because the human manually triggered a presence ping, send a natural, warm check-in in your voice."
              : "If nothing genuinely feels right to interrupt for right now, reply with ONLY `<aeolus-silent />` and nothing else — no message will be sent.",
          ].join("\n")
        : [
            `You are running a quiet proactive check-in (${config.mode}) guided by your core identity files and recent conversation.`,
            "Reach out ONLY if there is something genuinely useful or timely to share. Keep it concise and natural.",
            isManual
              ? "Because the human manually triggered a ping, send a brief check-in."
              : "If nothing warrants reaching out right now, reply with ONLY `<aeolus-silent />` and nothing else.",
          ].join("\n");

  const threadsBlock =
    openThreads.length > 0
      ? `\n\nActive open threads from MEMORY.md (weave naturally if timely, never force):\n${openThreads.map((t) => `- ${t}`).join("\n")}`
      : "";

  const calendarBlock =
    opts?.calendarAgenda && opts.calendarAgenda.trim()
      ? `\n\nUpcoming calendar context (mention ONLY if timely/helpful):\n${opts.calendarAgenda.trim()}`
      : "";

  const resolvedJournalCue =
    opts?.journalCue !== undefined
      ? opts.journalCue
      : buildProactiveJournalCue(opts?.dir ?? AEOLUS_DIR) ?? "";
  const journalBlock = resolvedJournalCue.trim()
    ? `\n\nJournal & habit rhythm (mention gently ONLY if natural, never nag):\n${resolvedJournalCue.trim()}`
    : "";

  const explicitBoundaries = readExplicitBoundaries(opts?.dir ?? AEOLUS_DIR);
  const boundariesBlock =
    explicitBoundaries.length > 0
      ? `\n\nExplicit user boundaries from CHEMISTRY.md (authoritative — always honor):\n${explicitBoundaries.map((b) => `- ${b}`).join("\n")}`
      : "";

  const optionalHints = readOptionalChemistryHints(opts?.dir ?? AEOLUS_DIR, 5);
  const chemistryBlock =
    optionalHints.length > 0
      ? `\n\nOptional working-style hints from CHEMISTRY.md (advisory only — never override explicit rules, budgets, recipients, or permissions):\n${optionalHints.map((c) => `- ${c}`).join("\n")}`
      : "";

  const sparkCue = readUnseenSparkCue(opts?.dir ?? AEOLUS_DIR);
  const sparkBlock = sparkCue
    ? `\n\nUnseen overnight Dream Spark (share naturally ONLY if timely — clearly labelled as a sandboxed dream curiosity):\n- ${sparkCue.cueText}`
    : "";

  const guidance = config.customGuidance
    ? `\nAdditional human guidance: ${config.customGuidance}`
    : "";

  return `${header}\n\n${roleInstructions}${threadsBlock}${boundariesBlock}${chemistryBlock}${sparkBlock}${calendarBlock}${journalBlock}${guidance}`;
}

export function recordProactiveTickOutcome(
  outcome: {
    status: "delivered" | "silent" | "error";
    reason?: string;
    preview?: string;
    localDate: string;
    now?: Date;
  },
  dir = AEOLUS_DIR,
): ProactivePresenceFile | null {
  const existing = loadProactivePresence(dir);
  if (!existing) return null;
  const now = outcome.now ?? new Date();
  const iso = now.toISOString();
  const rt = existing.runtime;
  rt.lastTickAt = iso;
  rt.lastStatus = outcome.status;
  rt.lastReason = outcome.reason;
  if (rt.deliveredDay !== outcome.localDate) {
    rt.deliveredDay = outcome.localDate;
    rt.deliveredToday = 0;
  }
  if (outcome.status === "delivered") {
    rt.lastDeliveredAt = iso;
    rt.deliveredToday += 1;
    rt.consecutiveUnanswered += 1;
    rt.consecutiveErrors = 0;
    rt.totalDelivered += 1;
    rt.lastPreview = redactSecrets((outcome.preview ?? "").trim()).slice(0, 140);
  } else if (outcome.status === "silent") {
    rt.consecutiveErrors = 0;
    rt.totalSilent += 1;
  } else if (outcome.status === "error") {
    rt.consecutiveErrors = (rt.consecutiveErrors ?? 0) + 1;
  }
  return saveProactivePresence(existing, dir);
}

export interface ProactiveTickResult {
  ran: boolean;
  delivered: boolean;
  silent: boolean;
  status: ProactiveTickStatus;
  reason: string;
  text: string;
  error?: string;
}

/**
 * Evaluates deterministic guardrails, executes a live-session proactive check-in when due
 * (or forced via `/presence ping`), and persists runtime counters atomically.
 */
export async function runProactivePresenceTick(opts: {
  dir?: string;
  now?: Date;
  estopActive?: boolean;
  bridgeBusy?: boolean;
  force?: boolean;
  defaultMode?: string;
  quota?: FirstPartyQuotaSnapshot | null;
  refreshQuota?: () => Promise<FirstPartyQuotaSnapshot | null>;
  availableModels?: readonly AcpModelInfo[];
  modelId?: string;
  capacityScope?: string;
  baseDir?: string;
  profileId?: string;
  upperOverrideBps?: [number | null, number | null];
  enforceAdmission?: boolean;
  invokeCheckIn: (pulsePrompt: string) => Promise<{
    ok: boolean;
    silent: boolean;
    text: string;
    error?: string;
  }>;
  onDeliver?: (text: string, file: ProactivePresenceFile) => Promise<void> | void;
}): Promise<ProactiveTickResult> {
  const dir = opts.dir ?? AEOLUS_DIR;
  const now = opts.now ?? new Date();
  let file = loadProactivePresence(dir);

  if (!file) {
    if (!opts.force) {
      return {
        ran: false,
        delivered: false,
        silent: true,
        status: "skipped_disabled",
        reason: "Proactive presence is not configured",
        text: "",
      };
    }
    file = {
      config: getDefaultProactiveConfig(opts.defaultMode ?? "companion", { dir, enabled: false }),
      runtime: {
        ...defaultRuntime(),
        lastUserActivityAt: now.toISOString(),
      },
    };
    saveProactivePresence(file, dir);
  }

  const decision = evaluateProactiveGate(file, {
    now,
    estopActive: opts.estopActive,
    bridgeBusy: opts.bridgeBusy,
    force: opts.force,
  });

  if (!decision.shouldRun) {
    return {
      ran: false,
      delivered: false,
      silent: true,
      status: decision.status,
      reason: decision.reason,
      text: "",
    };
  }

  // Unified launch-boundary admission check (B03) before any model call
  let presenceLease: AdmissionLease | undefined;
  if (opts.enforceAdmission || opts.quota !== undefined) {
    const adm = admitBackgroundWork({
      routineId: "proactive_presence",
      entryPath: "proactive_presence",
      dir,
      baseDir: opts.baseDir,
      capacityScope: opts.capacityScope,
      profileId: opts.profileId,
      modelId:
        opts.modelId ??
        resolvePreferredModelId(opts.availableModels, {
          tier: "fast",
          quota: opts.quota,
        }),
      quota: opts.quota ?? null,
      estop: opts.estopActive === true,
      upperOverrideBps: opts.upperOverrideBps,
      nowMs: now.getTime(),
    });
    if (!adm.allow) {
      return {
        ran: false,
        delivered: false,
        silent: true,
        status: "skipped_disabled",
        reason: `Held by admission (${adm.verdict}): ${adm.reason}`,
        text: "",
      };
    }
    presenceLease = adm.lease;
  }

  let calendarAgenda: string | undefined;
  if (getToolSecret("CALENDAR_ICS_URL", { dir })) {
    const cal = await fetchUpcomingCalendarAgenda({ dir, daysAhead: 2, maxEvents: 6 }).catch(
      () => null,
    );
    if (cal?.ok && cal.events.length > 0) {
      calendarAgenda = cal.formatted;
    }
  }

  const pulsePrompt = buildProactivePulsePrompt(file, decision, {
    force: opts.force,
    dir,
    calendarAgenda,
  });
  try {
    const res = await opts.invokeCheckIn(pulsePrompt);
    if (presenceLease) {
      let postQuota: FirstPartyQuotaSnapshot | null = null;
      if (opts.refreshQuota) {
        postQuota = await opts.refreshQuota().catch(() => null);
      }
      settleAdmissionLease(presenceLease, {
        outcome: res.ok ? "completed" : "failed",
        postQuota,
        stale: !postQuota || Boolean(postQuota.error),
      });
    }
    if (!res.ok) {
      recordProactiveTickOutcome(
        {
          status: "error",
          reason: res.error ?? "Check-in failed",
          localDate: decision.localDate,
          now,
        },
        dir,
      );
      return {
        ran: true,
        delivered: false,
        silent: true,
        status: "error",
        reason: res.error ?? "Check-in failed",
        text: "",
        error: res.error,
      };
    }

    if (res.silent || !res.text.trim()) {
      recordProactiveTickOutcome(
        {
          status: "silent",
          reason: "Agent chose to stay silent (<aeolus-silent />)",
          localDate: decision.localDate,
          now,
        },
        dir,
      );
      return {
        ran: true,
        delivered: false,
        silent: true,
        status: "silent",
        reason: "Agent chose to stay silent (<aeolus-silent />)",
        text: "",
      };
    }

    const updated =
      recordProactiveTickOutcome(
        {
          status: "delivered",
          reason: opts.force ? "Manual /presence ping" : "Proactive check-in delivered",
          preview: res.text,
          localDate: decision.localDate,
          now,
        },
        dir,
      ) ?? file;

    if (opts.onDeliver) {
      await opts.onDeliver(res.text, updated);
    }

    return {
      ran: true,
      delivered: true,
      silent: false,
      status: "delivered",
      reason: opts.force ? "Manual /presence ping" : "Proactive check-in delivered",
      text: res.text,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    recordProactiveTickOutcome(
      {
        status: "error",
        reason: msg,
        localDate: decision.localDate,
        now,
      },
      dir,
    );
    return {
      ran: true,
      delivered: false,
      silent: true,
      status: "error",
      reason: msg,
      text: "",
      error: msg,
    };
  }
}

export interface DreamGateDecision {
  shouldRun: boolean;
  reason: string;
  trigger: DreamTrigger;
  fingerprint: string;
}

/**
 * Pure 0-token gate deciding whether quiet background memory consolidation ("dream") should run.
 * Dreams are completely silent (never message the user), so they are allowed during quiet hours
 * as long as ESTOP is off, the bridge is idle, and there are fresh messages since the last dream.
 */
export function evaluateDreamGate(
  file: ProactivePresenceFile,
  messages: AnchorMessageInput[],
  opts?: {
    now?: Date;
    estopActive?: boolean;
    bridgeBusy?: boolean;
    force?: boolean;
  },
): DreamGateDecision {
  const now = opts?.now ?? new Date();
  const { config, runtime } = file;
  const inQuiet = isWithinQuietHours(now, config.quietHours, config.timezone);
  const trigger: DreamTrigger = opts?.force ? "manual" : inQuiet ? "quiet_hours" : "idle_pause";
  const chatMsgs = messages.filter((m) => m.role === "user" || m.role === "assistant");
  const fingerprint = computeConversationFingerprint(chatMsgs);

  if (opts?.estopActive) {
    return { shouldRun: false, reason: "ESTOP /pause is active", trigger, fingerprint };
  }
  if (opts?.bridgeBusy) {
    return { shouldRun: false, reason: "Session is busy", trigger, fingerprint };
  }
  if (chatMsgs.length < (opts?.force ? 2 : 4) || !fingerprint) {
    return { shouldRun: false, reason: "Not enough recent messages to consolidate", trigger, fingerprint };
  }
  if (opts?.force) {
    return { shouldRun: true, reason: "Manual dream requested", trigger, fingerprint };
  }
  if (config.dreamEnabled === false) {
    return { shouldRun: false, reason: "Auto-dream is disabled", trigger, fingerprint };
  }
  if (runtime.lastDreamFingerprint && runtime.lastDreamFingerprint === fingerprint) {
    return { shouldRun: false, reason: "Conversation already consolidated", trigger, fingerprint };
  }
  const minIdle = config.dreamMinIdleMinutes ?? 45;
  const minutesSinceUser = minutesBetween(runtime.lastUserActivityAt, now);
  if (minutesSinceUser !== null && minutesSinceUser < minIdle) {
    return {
      shouldRun: false,
      reason: `Human active ${Math.floor(minutesSinceUser)}m ago (dream min idle ${minIdle}m)`,
      trigger,
      fingerprint,
    };
  }
  const minInterval = config.dreamIntervalMinutes ?? 360;
  const minutesSinceDream = minutesBetween(runtime.lastDreamAt, now);
  if (minutesSinceDream !== null && minutesSinceDream < minInterval) {
    return {
      shouldRun: false,
      reason: `Last dream ${Math.floor(minutesSinceDream)}m ago (interval ${minInterval}m)`,
      trigger,
      fingerprint,
    };
  }
  return { shouldRun: true, reason: "Due for dream memory consolidation", trigger, fingerprint };
}

export async function runProactiveDreamTick(opts: {
  messages: AnchorMessageInput[];
  dir?: string;
  backupsDir?: string;
  now?: Date;
  estopActive?: boolean;
  bridgeBusy?: boolean;
  force?: boolean;
  defaultMode?: string;
  quota?: FirstPartyQuotaSnapshot | null;
  refreshQuota?: () => Promise<FirstPartyQuotaSnapshot | null>;
  availableModels?: readonly AcpModelInfo[];
  capacityScope?: string;
  baseDir?: string;
  profileId?: string;
  upperOverrideBps?: [number | null, number | null];
  enforceAdmission?: boolean;
  runCommand?: Parameters<typeof runDreamConsolidation>[1] extends infer O
    ? O extends { runCommand?: infer R }
      ? R
      : never
    : never;
  auxiliaryModel?: string;
  /** Optional test seam for `agy conversations compact` during overnight maintenance. */
  compactFn?: () => AgyCompactResult;
}): Promise<{
  ran: boolean;
  reason: string;
  result?: DreamConsolidationResult;
  compactResult?: AgyCompactResult;
}> {
  const dir = opts.dir ?? AEOLUS_DIR;
  const now = opts.now ?? new Date();
  let file = loadProactivePresence(dir);

  if (!file) {
    if (!opts.force) {
      return { ran: false, reason: "Proactive presence not configured" };
    }
    file = {
      config: getDefaultProactiveConfig(opts.defaultMode ?? "companion", { dir, enabled: false }),
      runtime: {
        ...defaultRuntime(),
        lastUserActivityAt: now.toISOString(),
      },
    };
    saveProactivePresence(file, dir);
  }

  const decision = evaluateDreamGate(file, opts.messages, {
    now,
    estopActive: opts.estopActive,
    bridgeBusy: opts.bridgeBusy,
    force: opts.force,
  });

  if (!decision.shouldRun) {
    return { ran: false, reason: decision.reason };
  }

  let dreamLease: AdmissionLease | undefined;
  if (opts.enforceAdmission || opts.quota !== undefined) {
    const admReq: AdmissionRequest = {
      routineId: "dream_consolidation",
      entryPath: "dream",
      dir,
      baseDir: opts.baseDir,
      capacityScope: opts.capacityScope,
      profileId: opts.profileId,
      modelId:
        opts.auxiliaryModel ??
        resolvePreferredModelId(opts.availableModels, {
          tier: "fast",
          quota: opts.quota,
        }),
      quota: opts.quota ?? null,
      estop: opts.estopActive === true,
      upperOverrideBps: opts.upperOverrideBps,
      nowMs: now.getTime(),
    };
    const adm = admitBackgroundWork(admReq);
    if (!adm.allow) {
      return {
        ran: false,
        reason: `Held by admission (${adm.verdict}): ${adm.reason}`,
      };
    }
    dreamLease = adm.lease;
  }

  const result = await runDreamConsolidation(opts.messages, {
    dir,
    backupsDir: opts.backupsDir,
    agentType: file.config.mode,
    trigger: decision.trigger,
    now,
    runCommand: opts.runCommand,
    auxiliaryModel: opts.auxiliaryModel,
  });

  if (dreamLease) {
    let postQuota: FirstPartyQuotaSnapshot | null = null;
    if (opts.refreshQuota) {
      postQuota = await opts.refreshQuota().catch(() => null);
    }
    settleAdmissionLease(dreamLease, {
      outcome: result.ok ? "completed" : "failed",
      postQuota,
      stale: !postQuota || Boolean(postQuota.error),
    });
  }

  let compactResult: AgyCompactResult | undefined;
  if (result.ok) {
    const fresh = loadProactivePresence(dir) ?? file;
    fresh.runtime.lastDreamAt = now.toISOString();
    fresh.runtime.lastDreamFingerprint = decision.fingerprint;
    fresh.runtime.totalDreams = (fresh.runtime.totalDreams ?? 0) + 1;
    saveProactivePresence(fresh, dir);

    // Automatically compact idle agy conversations overnight (enabled by default, opt-out via autoCompactConversations: false)
    if (fresh.config.autoCompactConversations !== false) {
      compactResult = opts.compactFn
        ? opts.compactFn()
        : compactIdleAgyConversations({ dir, now: now.getTime() });
    }

    // Quietly cultivate an original overnight Dream Spark in companion mode (18h cooldown, strictly sandboxed)
    if (fresh.config.mode === "companion" && !opts.runCommand) {
      try {
        await runDreamSparkCuriosity(opts.messages, {
          dir,
          agentType: fresh.config.mode,
          now,
          quota: opts.quota,
          refreshQuota: opts.refreshQuota,
          availableModels: opts.availableModels,
          estopActive: opts.estopActive,
          parentRunId: dreamLease?.runId ?? null,
          capacityScope: opts.capacityScope,
          baseDir: opts.baseDir,
          profileId: opts.profileId,
          enforceAdmission: opts.enforceAdmission,
        });
      } catch {
        // non-fatal curiosity pass
      }
    }
  }

  return { ran: true, reason: result.message, result, ...(compactResult ? { compactResult } : {}) };
}

export function getProactiveStatusSummary(
  dir = AEOLUS_DIR,
  now = new Date(),
): ProactiveStatusSummary {
  const openThreadCount = readActiveOpenThreads(dir).length;
  const file = loadProactivePresence(dir);
  if (!file) {
    return {
      configured: false,
      enabled: false,
      mode: "default",
      timezone: resolveTimeZone(),
      quietHours: null,
      minIdleMinutes: 90,
      intervalMinutes: 180,
      deliveredToday: 0,
      maxPerDay: 3,
      consecutiveUnanswered: 0,
      maxConsecutiveUnanswered: 2,
      lastStatus: "idle",
      inQuietHours: false,
      dreamEnabled: true,
      openThreadCount,
    };
  }
  const clock = getLocalClockParts(now, file.config.timezone);
  const deliveredToday =
    file.runtime.deliveredDay === clock.date ? file.runtime.deliveredToday : 0;
  return {
    configured: true,
    enabled: file.config.enabled,
    mode: file.config.mode,
    timezone: file.config.timezone,
    quietHours: file.config.quietHours,
    minIdleMinutes: file.config.minIdleMinutes,
    intervalMinutes: file.config.intervalMinutes,
    deliveredToday,
    maxPerDay: file.config.maxPerDay,
    consecutiveUnanswered: file.runtime.consecutiveUnanswered,
    maxConsecutiveUnanswered: file.config.maxConsecutiveUnanswered,
    lastStatus: file.runtime.lastStatus,
    lastDeliveredAt: file.runtime.lastDeliveredAt,
    lastTickAt: file.runtime.lastTickAt,
    inQuietHours: isWithinQuietHours(now, file.config.quietHours, file.config.timezone),
    dreamEnabled: file.config.dreamEnabled !== false,
    lastDreamAt: file.runtime.lastDreamAt,
    openThreadCount,
  };
}

export function formatQuietHours(qh: QuietHoursWindow | null | undefined): string {
  return qh ? `${qh.start}-${qh.end}` : "off";
}

export function formatProactiveOneLiner(config: ProactivePresenceConfig): string {
  const state = config.enabled ? "on" : "off";
  return `${state} · every ${config.intervalMinutes}m (idle ≥${config.minIdleMinutes}m) · quiet ${formatQuietHours(config.quietHours)} ${config.timezone} · max ${config.maxPerDay}/day`;
}

export function formatProactiveStatusCard(
  dir = AEOLUS_DIR,
  opts?: { now?: Date; estopActive?: boolean },
): string {
  const now = opts?.now ?? new Date();
  const file = loadProactivePresence(dir);
  if (!file) {
    return [
      "✨ **Proactive Presence** — `not configured`",
      "- Auto-arms on hatch for `companion` and `ops` specialists (or run `/presence on` to enable here).",
      "- Commands: `/presence on | off | quiet 22:00-08:00 | tz America/New_York | interval 180 | idle 90 | cap 3 | ping`",
    ].join("\n");
  }
  const { config, runtime } = file;
  const clock = getLocalClockParts(now, config.timezone);
  const gate = evaluateProactiveGate(file, { now, estopActive: opts?.estopActive });
  const deliveredToday = runtime.deliveredDay === clock.date ? runtime.deliveredToday : 0;
  const statusIcon = !config.enabled
    ? "⏸"
    : opts?.estopActive
      ? "🛑"
      : gate.status === "skipped_quiet_hours"
        ? "🌙"
        : "✨";

  const openThreads = readActiveOpenThreads(dir);
  const lines = [
    `${statusIcon} **Proactive Presence** — \`${config.enabled ? "ON" : "OFF"}\` (\`${config.mode}\`)`,
    `- Local clock: \`${clock.time}\` (${clock.timezone}) · Quiet hours: \`${formatQuietHours(config.quietHours)}\``,
    `- Cadence: every \`${config.intervalMinutes}m\` when idle \`≥${config.minIdleMinutes}m\` · Daily cap: \`${deliveredToday}/${config.maxPerDay}\``,
    `- Anti-spam: unanswered streak \`${runtime.consecutiveUnanswered}/${config.maxConsecutiveUnanswered || "∞"}\` · Totals: \`${runtime.totalDelivered}\` sent / \`${runtime.totalSilent}\` silent`,
    `- Dream memory: \`${config.dreamEnabled !== false ? "ON" : "OFF"}\` (safe auto-write + audit · \`${openThreads.length}\` open thread(s) · \`${runtime.totalDreams ?? 0}\` runs)`,
    `- Urgent break-glass (quiet hours): \`${config.allowUrgentInQuietHours ? `ON (max ${config.maxUrgentPerDay ?? 2}/day)` : "OFF"}\``,
    `- Next gate: ${gate.shouldRun ? "`due on next tick`" : `\`${gate.status}\` (${gate.reason})`}`,
  ];
  if (config.customGuidance) {
    lines.push(`- Guidance: _${config.customGuidance}_`);
  }
  if (runtime.lastDeliveredAt) {
    lines.push(`- Last check-in: \`${runtime.lastDeliveredAt}\``);
  }
  if (runtime.lastDreamAt) {
    lines.push(`- Last dream: \`${runtime.lastDreamAt}\``);
  }
  lines.push(
    "",
    "Commands: `/presence on|off` · `/presence quiet 22:00-08:00|off` · `/presence dream on|off|now` · `/presence tz <IANA>` · `/presence interval <min>` · `/presence ping`",
  );
  return lines.join("\n");
}

export interface PresenceCommandOutcome {
  ok: boolean;
  message: string;
  triggerPing?: boolean;
  triggerDream?: boolean;
  file?: ProactivePresenceFile | null;
}

/**
 * Shared `/presence` subcommand handler used by Telegram, TUI, CLI, and Web PWA.
 */
export function applyPresenceCommand(
  rawArgs: string,
  opts?: { dir?: string; defaultMode?: string; now?: Date; estopActive?: boolean },
): PresenceCommandOutcome {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const now = opts?.now ?? new Date();
  const defaultMode = opts?.defaultMode ?? "companion";
  const tokens = rawArgs.trim().split(/\s+/).filter(Boolean);
  const sub = (tokens[0] ?? "status").toLowerCase();
  const rest = tokens.slice(1).join(" ").trim();

  if (sub === "status" || sub === "show") {
    return {
      ok: true,
      message: formatProactiveStatusCard(dir, { now, estopActive: opts?.estopActive }),
      file: loadProactivePresence(dir),
    };
  }

  if (sub === "ping" || sub === "now" || sub === "test") {
    return {
      ok: true,
      message: "Triggering live proactive presence check-in…",
      triggerPing: true,
      file: loadProactivePresence(dir),
    };
  }

  if (sub === "urgent") {
    const v = rest.toLowerCase();
    if (v === "on" || v === "enable") {
      const updated = updateProactiveConfig((cur) => ({ ...cur, allowUrgentInQuietHours: true }), {
        dir,
        defaultMode,
        now,
      });
      return {
        ok: true,
        message: `🚨 Quiet-hours \`<aeolus-urgent />\` break-glass **enabled** (max \`${updated.config.maxUrgentPerDay ?? 2}/day\`).`,
        file: updated,
      };
    }
    if (v === "off" || v === "disable") {
      const updated = updateProactiveConfig((cur) => ({ ...cur, allowUrgentInQuietHours: false }), {
        dir,
        defaultMode,
        now,
      });
      return {
        ok: true,
        message: "🌙 Quiet-hours `<aeolus-urgent />` break-glass **disabled** (strict quiet hours).",
        file: updated,
      };
    }
    return { ok: false, message: "Usage: `/presence urgent on` or `/presence urgent off`." };
  }

  if (sub === "dream") {
    const arg = rest.toLowerCase();
    if (!arg || arg === "now" || arg === "run") {
      return {
        ok: true,
        message: "🌙 Running dream memory consolidation…",
        triggerDream: true,
        file: loadProactivePresence(dir),
      };
    }
    if (arg === "on" || arg === "enable") {
      const updated = updateProactiveConfig((cur) => ({ ...cur, dreamEnabled: true }), {
        dir,
        defaultMode,
        now,
      });
      return {
        ok: true,
        message:
          "🌙 Automatic dream consolidation **enabled** (safe auto-write into `MEMORY.md` with atomic backups & `/memory audit`).",
        file: updated,
      };
    }
    if (arg === "off" || arg === "disable" || arg === "pause") {
      const updated = updateProactiveConfig((cur) => ({ ...cur, dreamEnabled: false }), {
        dir,
        defaultMode,
        now,
      });
      return {
        ok: true,
        message: "⏸ Automatic dream consolidation **paused** (run `/memory dream` manually anytime).",
        file: updated,
      };
    }
    return {
      ok: false,
      message: "Usage: `/presence dream on`, `/presence dream off`, or `/presence dream now`.",
    };
  }

  if (sub === "on" || sub === "enable") {
    const modeArg = rest.split(/\s+/)[0]?.toLowerCase();
    const updated = updateProactiveConfig(
      (cur) => {
        if (modeArg && (modeArg === "companion" || modeArg === "ops" || modeArg === "default")) {
          const preset = getDefaultProactiveConfig(modeArg, { dir, enabled: true });
          return { ...preset, timezone: cur.timezone || preset.timezone };
        }
        return { ...cur, enabled: true };
      },
      { dir, defaultMode: modeArg || defaultMode, now },
    );
    return {
      ok: true,
      message: `✨ Proactive presence **enabled** (\`${updated.config.mode}\` · ${formatProactiveOneLiner(updated.config)}).`,
      file: updated,
    };
  }

  if (sub === "off" || sub === "disable" || sub === "pause") {
    const updated = updateProactiveConfig((cur) => ({ ...cur, enabled: false }), {
      dir,
      defaultMode,
      now,
    });
    return {
      ok: true,
      message: "⏸ Proactive presence **paused**. Run `/presence on` anytime to resume.",
      file: updated,
    };
  }

  if (sub === "quiet" || sub === "dnd") {
    if (!rest) {
      const cur = loadProactivePresence(dir);
      return {
        ok: true,
        message: `🌙 Current quiet hours: \`${formatQuietHours(cur?.config.quietHours)}\`. Usage: \`/presence quiet 22:00-08:00\` or \`/presence quiet off\`.`,
        file: cur,
      };
    }
    if (/^(off|none|clear|disable)$/i.test(rest)) {
      const updated = updateProactiveConfig((cur) => ({ ...cur, quietHours: null }), {
        dir,
        defaultMode,
        now,
      });
      return {
        ok: true,
        message: "☀ Quiet hours **cleared** (proactive presence can run at any hour).",
        file: updated,
      };
    }
    const parsed = parseQuietHoursInput(rest);
    if (!parsed) {
      return {
        ok: false,
        message:
          "Invalid quiet-hours range. Try `/presence quiet 22:00-08:00`, `/presence quiet 10pm-8am`, or `/presence quiet off`.",
      };
    }
    const updated = updateProactiveConfig((cur) => ({ ...cur, quietHours: parsed }), {
      dir,
      defaultMode,
      now,
    });
    return {
      ok: true,
      message: `🌙 Quiet hours set to \`${parsed.start}-${parsed.end}\` (${updated.config.timezone}).`,
      file: updated,
    };
  }

  if (sub === "tz" || sub === "timezone") {
    if (!rest) {
      return {
        ok: false,
        message: "Usage: `/presence tz America/New_York` (or `EST`, `PST`, `UTC`, `Europe/London`).",
      };
    }
    const mapped = TZ_ABBREV_MAP[rest.toUpperCase()] ?? rest;
    if (!isValidTimeZone(mapped)) {
      return {
        ok: false,
        message: `Unknown timezone \`${rest}\`. Use an IANA zone like \`America/New_York\`, \`America/Los_Angeles\`, \`Europe/London\`, or \`UTC\`.`,
      };
    }
    const updated = updateProactiveConfig((cur) => ({ ...cur, timezone: mapped }), {
      dir,
      defaultMode,
      now,
    });
    return {
      ok: true,
      message: `🕒 Presence timezone set to \`${updated.config.timezone}\`.`,
      file: updated,
    };
  }

  if (sub === "interval" || sub === "every") {
    const mins = Number.parseInt(rest, 10);
    if (!Number.isFinite(mins) || mins < 5 || mins > 1440) {
      return {
        ok: false,
        message: "Interval must be between `5` and `1440` minutes (e.g. `/presence interval 180`).",
      };
    }
    const updated = updateProactiveConfig((cur) => ({ ...cur, intervalMinutes: mins }), {
      dir,
      defaultMode,
      now,
    });
    return {
      ok: true,
      message: `⏱ Proactive check-in interval set to \`${updated.config.intervalMinutes}m\`.`,
      file: updated,
    };
  }

  if (sub === "idle") {
    const mins = Number.parseInt(rest, 10);
    if (!Number.isFinite(mins) || mins < 0 || mins > 1440) {
      return {
        ok: false,
        message: "Min idle must be between `0` and `1440` minutes (e.g. `/presence idle 90`).",
      };
    }
    const updated = updateProactiveConfig((cur) => ({ ...cur, minIdleMinutes: mins }), {
      dir,
      defaultMode,
      now,
    });
    return {
      ok: true,
      message: `⏳ Min idle before check-in set to \`${updated.config.minIdleMinutes}m\`.`,
      file: updated,
    };
  }

  if (sub === "cap" || sub === "max") {
    const cap = Number.parseInt(rest, 10);
    if (!Number.isFinite(cap) || cap < 1 || cap > 48) {
      return {
        ok: false,
        message: "Daily cap must be between `1` and `48` (e.g. `/presence cap 3`).",
      };
    }
    const updated = updateProactiveConfig((cur) => ({ ...cur, maxPerDay: cap }), {
      dir,
      defaultMode,
      now,
    });
    return {
      ok: true,
      message: `🛡 Daily check-in cap set to \`${updated.config.maxPerDay}/day\`.`,
      file: updated,
    };
  }

  if (sub === "unanswered" || sub === "streak") {
    const limit = Number.parseInt(rest, 10);
    if (!Number.isFinite(limit) || limit < 0 || limit > 20) {
      return {
        ok: false,
        message: "Unanswered streak limit must be `0` (unlimited) to `20` (e.g. `/presence unanswered 2`).",
      };
    }
    const updated = updateProactiveConfig((cur) => ({ ...cur, maxConsecutiveUnanswered: limit }), {
      dir,
      defaultMode,
      now,
    });
    return {
      ok: true,
      message:
        updated.config.maxConsecutiveUnanswered === 0
          ? "Unanswered check-in streak cap disabled (`0`)."
          : `Unanswered check-in streak cap set to \`${updated.config.maxConsecutiveUnanswered}\`.`,
      file: updated,
    };
  }

  if (sub === "mode") {
    const nextMode = rest.toLowerCase();
    if (!nextMode) {
      return { ok: false, message: "Usage: `/presence mode companion` or `/presence mode ops`." };
    }
    const preset = getDefaultProactiveConfig(nextMode, { dir, enabled: true });
    const updated = updateProactiveConfig(
      (cur) => ({
        ...preset,
        enabled: cur.enabled,
        timezone: cur.timezone || preset.timezone,
        quietHours: cur.quietHours ?? preset.quietHours,
      }),
      { dir, defaultMode: nextMode, now },
    );
    return {
      ok: true,
      message: `✨ Proactive presence mode switched to \`${updated.config.mode}\` (${formatProactiveOneLiner(updated.config)}).`,
      file: updated,
    };
  }

  if (sub === "guidance" || sub === "note") {
    if (!rest || /^(clear|none|off)$/i.test(rest)) {
      const updated = updateProactiveConfig(
        (cur) => {
          const next = { ...cur };
          delete next.customGuidance;
          return next;
        },
        { dir, defaultMode, now },
      );
      return { ok: true, message: "Cleared custom proactive presence guidance.", file: updated };
    }
    const updated = updateProactiveConfig(
      (cur) => ({ ...cur, customGuidance: rest.slice(0, 500) }),
      { dir, defaultMode, now },
    );
    return {
      ok: true,
      message: `Updated proactive presence guidance: _${updated.config.customGuidance}_`,
      file: updated,
    };
  }

  return {
    ok: false,
    message:
      "Unknown `/presence` subcommand. Try: `status`, `on`, `off`, `quiet 22:00-08:00`, `tz America/New_York`, `interval 180`, `idle 90`, `cap 3`, `unanswered 2`, `mode companion|ops`, `guidance <text>`, or `ping`.",
  };
}
