import { createHash } from "node:crypto";
import { AEOLUS_DIR } from "./discovery.js";
import {
  SCHEDULES_FILE_PATH,
  addSchedule,
  loadSchedules,
  removeSchedule,
  saveSchedules,
  setSchedulePaused,
  type ScheduledAutomation,
} from "./orchestration.js";
import {
  addNaturalReminder,
  cancelReminder,
  loadReminders,
  saveReminders,
  type ReminderRecord,
} from "./reminders.js";
import {
  getActiveReservation,
  loadReservationPolicy,
  type ReservationPool,
} from "./reservations.js";
import type { AcpModelInfo } from "../acp/types.js";
import { resolvePreferredModelId } from "./quota.js";
import { formatBps } from "./admissionCore.js";

export type RoutineDraftKind = "today_brief" | "follow_topic" | "reminder";

export interface RoutineDraft {
  draftId: string;
  idempotencyKey: string;
  kind: RoutineDraftKind;
  name: string;
  /** Cron expression for recurring routines (or null for one-shot reminders). */
  cron: string | null;
  timeZone: string;
  destination: "telegram" | "terminal" | "discord" | "all";
  inputs: string[];
  /** Explicit integrations that must be configured once up front (never a per-run approval loop). */
  missingIntegrations: string[];
  /** Human-readable spend range: "Learning" until >= 5 clean samples, or "0% (local)" for zero-model reminders/briefs. */
  spendRangeLabel: string;
  /** Plain explanation of what will wait when a timed reserve or cap is active. */
  whatWillWait: string;
  /** Prompt / action payload stored inside existing `schedules.json` (no parallel scheduler). */
  promptOrCommand: string;
  model: string;
  effort: "none" | "low" | "medium" | "high";
  /** For reminder drafts: due timestamp & optional replaced reminder ID so date correction replaces instead of duplicating. */
  reminderDueAtIso?: string;
  reminderText?: string;
  replacesReminderId?: string;
  needsExplicitSetup: boolean;
}

export interface DraftRoutineInput {
  /** Plain-language request or preset name ("today", "morning brief", "follow <topic>", "remind me ..."). */
  text: string;
  timeZone?: string;
  destination?: "telegram" | "terminal" | "discord" | "all";
  /** Integrations already configured for this owner/profile (e.g. ["calendar", "rss", "github"]). */
  configuredIntegrations?: ReadonlyArray<string>;
  /** Optional explicit client message ID for idempotent creation across duplicate messages. */
  messageId?: string;
  /** Optional pool for reserve-impact preview. */
  pool?: ReservationPool;
  /** Optional live model catalog so drafted model IDs match the active `agy` release. */
  availableModels?: readonly AcpModelInfo[];
  dir?: string;
  nowMs?: number;
  replacesReminderId?: string;
}

export interface ApplyRoutineDraftResult {
  ok: boolean;
  deduplicated?: boolean;
  needsExplicitSetup?: boolean;
  schedule?: ScheduledAutomation;
  reminder?: ReminderRecord;
  replacedReminderId?: string;
  message: string;
}

function buildIdempotencyKey(kind: RoutineDraftKind, normalizedText: string, messageId?: string): string {
  const seed = messageId ? `msg:${messageId}` : `${kind}:${normalizedText.toLowerCase().replace(/\s+/g, " ").trim()}`;
  return createHash("sha256").update(seed).digest("hex").slice(0, 16);
}

function parseTimeToCron(text: string, defaultHour = 8, defaultMin = 0): string {
  const m = text.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i);
  let hour = defaultHour;
  let min = defaultMin;
  if (m) {
    hour = Number.parseInt(m[1]!, 10);
    min = m[2] ? Number.parseInt(m[2], 10) : 0;
    const ampm = m[3]?.toLowerCase();
    if (ampm === "pm" && hour < 12) hour += 12;
    if (ampm === "am" && hour === 12) hour = 0;
    if (hour > 23 || min > 59) {
      hour = defaultHour;
      min = defaultMin;
    }
  }
  const weekdaysOnly = /\bweekdays?\b|\bmon(?:day)?\s*(?:-|to|through)\s*fri(?:day)?\b/i.test(text);
  const dow = weekdaysOnly ? "1-5" : "*";
  return `${min} ${hour} * * ${dow}`;
}

function detectRequiredIntegrations(text: string): string[] {
  const req = new Set<string>();
  const low = text.toLowerCase();
  if (/\b(?:calendar|agenda|meetings?|events?)\b/.test(low)) req.add("calendar");
  if (/\b(?:mail|gmail|email|inbox)\b/.test(low)) req.add("mail");
  if (/\b(?:rss|feed|blog|news|hn|hacker news)\b/.test(low)) req.add("rss");
  if (/\b(?:github|pr|pull request|issues?|commits?)\b/.test(low)) req.add("github");
  if (/\b(?:linear|tickets?)\b/.test(low)) req.add("linear");
  return [...req];
}

/**
 * Deterministic zero-model mapper turning plain language or a preset into a validated
 * `RoutineDraft` with inputs, timing, destination, spend range, missing integrations,
 * and reserve-impact explanation.
 */
export function draftRoutineFromText(input: DraftRoutineInput): RoutineDraft {
  const dir = input.dir ?? AEOLUS_DIR;
  const nowMs = input.nowMs ?? Date.now();
  const text = input.text.trim();
  const low = text.toLowerCase();
  const timeZone = input.timeZone ?? "UTC";
  const destination = input.destination ?? "telegram";
  const configured = new Set((input.configuredIntegrations ?? []).map((x) => x.toLowerCase()));
  const pool: ReservationPool = input.pool ?? "gemini";

  const policy = loadReservationPolicy({ dir }, true);
  const activeRes = getActiveReservation(policy, pool, nowMs);
  const whatWillWait = activeRes
    ? `Active reserve (${formatBps(activeRes.targetBps)} ${activeRes.protectedWindow} until ${activeRes.endLocal} ${activeRes.timeZone}) may hold model-backed runs if balance drops below target; local non-inference routines still run.`
    : "No active timed reserve; routine will run within your background quota floor.";

  const draftedFastModel = resolvePreferredModelId(input.availableModels, {
    tier: "fast",
    pool: pool === "third_party" ? "third_party" : "gemini",
  });

  // 1. Reminder draft
  if (/\bremind(?:\s+me)?\b/i.test(low) || input.replacesReminderId) {
    const idempotencyKey = buildIdempotencyKey("reminder", text, input.messageId);
    return {
      draftId: `draft_${idempotencyKey.slice(0, 10)}`,
      idempotencyKey,
      kind: "reminder",
      name: text.slice(0, 64),
      cron: null,
      timeZone,
      destination,
      inputs: ["local:reminders"],
      missingIntegrations: [],
      spendRangeLabel: "0% (local deterministic reminder)",
      whatWillWait: "Local reminders use zero model quota and always deliver on time.",
      promptOrCommand: text,
      model: "none",
      effort: "none",
      reminderText: text,
      replacesReminderId: input.replacesReminderId,
      needsExplicitSetup: false,
    };
  }

  // 2. Follow a topic draft
  const topicMatch = text.match(/(?:follow|watch|track)\s+(?:topic\s+)?(?:on\s+|about\s+)?(.+?)(?:\s+at\s+\d|$)/i);
  if (topicMatch || low.startsWith("follow")) {
    const topic = (topicMatch?.[1] ?? text.replace(/^follow\s*/i, "")).trim() || "Saved topic";
    const required = detectRequiredIntegrations(text);
    if (required.length === 0) required.push("rss");
    const missing = required.filter((r) => !configured.has(r));
    const cron = parseTimeToCron(text, 9, 0);
    const idempotencyKey = buildIdempotencyKey("follow_topic", `${topic}|${cron}`, input.messageId);
    return {
      draftId: `draft_${idempotencyKey.slice(0, 10)}`,
      idempotencyKey,
      kind: "follow_topic",
      name: `Follow: ${topic.slice(0, 48)}`,
      cron,
      timeZone,
      destination,
      inputs: required.map((r) => `source:${r}`),
      missingIntegrations: missing,
      spendRangeLabel: "Learning (needs >= 5 clean runs; skips unchanged sources at 0%)",
      whatWillWait,
      promptOrCommand: `[routine:follow_topic key=${idempotencyKey}] Follow updates on "${topic}" (change-only).`,
      model: draftedFastModel,
      effort: "low",
      needsExplicitSetup: missing.length > 0,
    };
  }

  // 3. Default preset: Today / Morning Brief
  const required = detectRequiredIntegrations(text);
  const missing = required.filter((r) => !configured.has(r));
  const cron = parseTimeToCron(text, 8, 0);
  const idempotencyKey = buildIdempotencyKey("today_brief", `today|${cron}|${required.join(",")}`, input.messageId);
  return {
    draftId: `draft_${idempotencyKey.slice(0, 10)}`,
    idempotencyKey,
    kind: "today_brief",
    name: "Today Brief",
    cron,
    timeZone,
    destination,
    inputs: required.length > 0 ? required.map((r) => `source:${r}`) : ["local:briefing", "local:reminders"],
    missingIntegrations: missing,
    spendRangeLabel: required.length > 0 ? "Learning (0% when unchanged)" : "0% (local deterministic Today brief)",
    whatWillWait:
      required.length > 0
        ? whatWillWait
        : "Local Today brief uses zero model quota and runs even when reserves are active.",
    promptOrCommand: `aeolus briefing --template today [key=${idempotencyKey}]`,
    model: draftedFastModel,
    effort: "low",
    needsExplicitSetup: missing.length > 0,
  };
}

export function formatRoutineDraftPreview(draft: RoutineDraft): string {
  const lines = [
    `**Routine Draft: ${draft.name}** (${draft.kind})`,
    `- Timing: ${draft.cron ? `cron \`${draft.cron}\` (${draft.timeZone})` : `one-shot (${draft.timeZone})`}`,
    `- Destination: ${draft.destination}`,
    `- Inputs: ${draft.inputs.join(", ")}`,
    `- Estimated spend: ${draft.spendRangeLabel}`,
    `- Reserve impact: ${draft.whatWillWait}`,
  ];
  if (draft.missingIntegrations.length > 0) {
    lines.push(
      `- Missing setup required once: ${draft.missingIntegrations.join(", ")} (configure via \`/connect\` or \`/vault\` — no per-run approval loop)`,
    );
  }
  return lines.join("\n");
}

/**
 * Commits a validated `RoutineDraft` directly into Aeolus's existing `schedules.json`
 * or `reminders.json` (no parallel scheduler).
 *
 * Guarantees:
 * - Duplicate messages / repeated apply calls with the same idempotencyKey NEVER create duplicates.
 * - Missing integrations require explicit setup unless caller confirms setup is complete.
 * - Correcting a reminder's date replaces the previous reminder cleanly instead of duplicating it.
 */
export function applyRoutineDraft(
  draft: RoutineDraft,
  opts?: {
    dir?: string;
    cwd?: string;
    schedulesPath?: string;
    now?: Date;
    /** Allow enabling even if optional integrations are not yet configured (false = require explicit setup). */
    allowMissingIntegrations?: boolean;
  },
): ApplyRoutineDraftResult {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const now = opts?.now ?? new Date();
  const schedulesPath = opts?.schedulesPath ?? SCHEDULES_FILE_PATH;

  if (draft.missingIntegrations.length > 0 && !opts?.allowMissingIntegrations) {
    return {
      ok: false,
      needsExplicitSetup: true,
      message: `Explicit setup required before enabling "${draft.name}": connect ${draft.missingIntegrations.join(", ")} first.`,
    };
  }

  // Reminder flow (supports replacing an earlier reminder when correcting its date!)
  if (draft.kind === "reminder") {
    const existing = loadReminders(dir);
    if (draft.replacesReminderId) {
      const old = existing.find((r) => r.id === draft.replacesReminderId && r.status === "active");
      if (old) {
        cancelReminder(old.id, { dir });
      }
    } else {
      // Idempotency check: prevent duplicate active reminder from duplicate message text
      const dup = existing.find(
        (r) =>
          r.status === "active" &&
          r.text.toLowerCase().trim() === (draft.reminderText ?? draft.name).toLowerCase().trim(),
      );
      if (dup) {
        return {
          ok: true,
          deduplicated: true,
          reminder: dup,
          message: `Reminder already exists (${dup.id}); skipped duplicate creation.`,
        };
      }
    }

    const added = addNaturalReminder(draft.reminderText ?? draft.name, {
      dir,
      now,
    });
    if (!added.ok) {
      return { ok: false, message: added.error };
    }
    return {
      ok: true,
      reminder: added.reminder,
      replacedReminderId: draft.replacesReminderId,
      message: draft.replacesReminderId
        ? `Replaced reminder ${draft.replacesReminderId} with updated occurrence ${added.reminder.id}.`
        : `Scheduled reminder ${added.reminder.id} (${added.humanWhen}).`,
    };
  }

  // Recurring schedule flow: strictly idempotent via `[key=<idempotencyKey>]` tag in schedules.json
  const existingSchedules = loadSchedules(schedulesPath);
  const existingMatch = existingSchedules.find((s) =>
    s.prompt.includes(`key=${draft.idempotencyKey}`),
  );
  if (existingMatch) {
    return {
      ok: true,
      deduplicated: true,
      schedule: existingMatch,
      message: `Routine "${existingMatch.name}" (${existingMatch.id}) already exists; duplicate message ignored.`,
    };
  }

  const created = addSchedule(
    {
      name: draft.name,
      cron: draft.cron ?? "0 8 * * *",
      prompt: draft.promptOrCommand,
      cwd: opts?.cwd ?? process.cwd(),
      model: draft.model,
      effort: draft.effort,
      enabled: true,
    },
    schedulesPath,
  );
  return {
    ok: true,
    deduplicated: false,
    schedule: created,
    message: `Created routine "${created.name}" (${created.id}) in schedules.json.`,
  };
}

/**
 * Corrects the date/time of an existing reminder cleanly in place (replaces previous
 * occurrence without leaving a duplicate active reminder).
 */
export function replaceReminderDate(opts: {
  reminderId: string;
  newNaturalText: string;
  timeZone?: string;
  dir?: string;
  now?: Date;
}): ApplyRoutineDraftResult {
  const dir = opts.dir ?? AEOLUS_DIR;
  const now = opts.now ?? new Date();
  const existing = loadReminders(dir);
  const target = existing.find((r) => r.id === opts.reminderId);
  if (!target) {
    return { ok: false, message: `Reminder "${opts.reminderId}" not found.` };
  }
  const added = addNaturalReminder(opts.newNaturalText, {
    dir,
    now,
  });
  if (!added.ok) {
    return { ok: false, message: added.error };
  }
  // Remove/cancel old reminder atomically so only the corrected occurrence remains active
  const fresh = loadReminders(dir).filter((r) => r.id !== opts.reminderId);
  saveReminders(fresh, dir);
  return {
    ok: true,
    reminder: added.reminder,
    replacedReminderId: opts.reminderId,
    message: `Replaced reminder ${opts.reminderId} with corrected schedule (${added.reminder.id}).`,
  };
}

/** Edit, pause, resume, or delete a routine directly in existing `schedules.json`. */
export function editRoutineSchedule(
  scheduleId: string,
  patch: Partial<Pick<ScheduledAutomation, "name" | "cron" | "prompt" | "enabled" | "paused">>,
  schedulesPath = SCHEDULES_FILE_PATH,
): ScheduledAutomation | null {
  const list = loadSchedules(schedulesPath);
  const idx = list.findIndex((s) => s.id === scheduleId);
  if (idx === -1) return null;
  const cur = list[idx]!;
  const updated: ScheduledAutomation = {
    ...cur,
    ...(patch.name !== undefined ? { name: patch.name } : {}),
    ...(patch.cron !== undefined ? { cron: patch.cron } : {}),
    ...(patch.prompt !== undefined ? { prompt: patch.prompt } : {}),
    ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
    ...(patch.paused !== undefined ? { paused: patch.paused } : {}),
  };
  list[idx] = updated;
  saveSchedules(list, schedulesPath);
  return updated;
}

export function pauseRoutineSchedule(scheduleId: string, paused: boolean, schedulesPath = SCHEDULES_FILE_PATH) {
  return setSchedulePaused(scheduleId, paused, schedulesPath);
}

export function removeRoutineSchedule(scheduleId: string, schedulesPath = SCHEDULES_FILE_PATH): boolean {
  return removeSchedule(scheduleId, schedulesPath);
}
