import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { AEOLUS_DIR } from "./discovery.js";
import { scanPromptSecurity } from "./memory.js";
import { redactSecrets } from "./redact.js";

export const REMINDERS_FILENAME = "reminders.json";
export const MAX_ACTIVE_REMINDERS = 60;

export type ReminderStatus = "active" | "fired" | "snoozed" | "cancelled";

export interface ReminderRecurrence {
  kind: "daily" | "weekdays" | "weekly";
  hour: number;
  minute: number;
  /** 0 = Sunday .. 6 = Saturday (for kind === "weekly") */
  dayOfWeek?: number;
  label: string;
}

export interface ReminderRecord {
  id: string;
  text: string;
  dueAt: string;
  recurrence?: ReminderRecurrence;
  voice?: boolean;
  status: ReminderStatus;
  createdAt: string;
  lastFiredAt?: string;
  snoozeCount?: number;
}

interface RemindersFile {
  version: 1;
  reminders: ReminderRecord[];
  updatedAt: string;
}

export type ParsedNaturalReminder =
  | {
      ok: true;
      text: string;
      dueAt: Date;
      recurrence?: ReminderRecurrence;
      voice: boolean;
      humanWhen: string;
    }
  | {
      ok: false;
      error: string;
    };

export interface RemindCommandOutcome {
  ok: boolean;
  message: string;
  reminder?: ReminderRecord;
  mutated?: boolean;
}

const DAY_NAMES: Record<string, number> = {
  sun: 0,
  sunday: 0,
  mon: 1,
  monday: 1,
  tue: 2,
  tues: 2,
  tuesday: 2,
  wed: 3,
  weds: 3,
  wednesday: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursday: 4,
  fri: 5,
  friday: 5,
  sat: 6,
  saturday: 6,
};

const DAY_LABELS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function getRemindersPath(dir = AEOLUS_DIR): string {
  return join(dir, REMINDERS_FILENAME);
}

export function loadReminders(dir = AEOLUS_DIR): ReminderRecord[] {
  const filePath = getRemindersPath(dir);
  if (!existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8")) as Partial<RemindersFile>;
    return Array.isArray(parsed.reminders) ? parsed.reminders : [];
  } catch {
    return [];
  }
}

export function saveReminders(reminders: ReminderRecord[], dir = AEOLUS_DIR): void {
  const filePath = getRemindersPath(dir);
  mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
  const payload: RemindersFile = {
    version: 1,
    reminders,
    updatedAt: new Date().toISOString(),
  };
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  renameSync(tmpPath, filePath);
  try {
    chmodSync(filePath, 0o600);
  } catch {
    // ignore chmod restrictions
  }
}

function parseClockTime(raw: string): { hour: number; minute: number } | null {
  const m = raw.trim().toLowerCase().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
  if (!m) return null;
  let hour = Number.parseInt(m[1] ?? "", 10);
  const minute = m[2] ? Number.parseInt(m[2], 10) : 0;
  const mer = m[3]?.toLowerCase();
  if (!Number.isFinite(hour) || !Number.isFinite(minute) || minute < 0 || minute > 59) return null;
  if (mer) {
    if (hour < 1 || hour > 12) return null;
    if (mer === "am") hour = hour === 12 ? 0 : hour;
    else hour = hour === 12 ? 12 : hour + 12;
  } else if (hour < 0 || hour > 23) {
    return null;
  }
  return { hour, minute };
}

function formatClock(hour: number, minute: number): string {
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function computeNextRecurrence(rec: ReminderRecurrence, after: Date): Date {
  const candidate = new Date(after.getTime());
  candidate.setSeconds(0, 0);
  candidate.setHours(rec.hour, rec.minute, 0, 0);

  if (candidate.getTime() <= after.getTime()) {
    candidate.setDate(candidate.getDate() + 1);
  }

  if (rec.kind === "weekdays") {
    while (candidate.getDay() === 0 || candidate.getDay() === 6) {
      candidate.setDate(candidate.getDate() + 1);
    }
  } else if (rec.kind === "weekly" && typeof rec.dayOfWeek === "number") {
    while (candidate.getDay() !== rec.dayOfWeek) {
      candidate.setDate(candidate.getDate() + 1);
    }
  }
  return candidate;
}

function cleanReminderText(raw: string): string {
  return raw
    .replace(/^\s*(?:please\s+)?(?:remind\s+me\s+)?(?:to\s+|about\s+|that\s+)?/i, "")
    .replace(/^\s*[,;:\-–—]+\s*/, "")
    .replace(/\s*[,;:\-–—]+\s*$/, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function formatRelativeDue(dueAtIso: string, now = new Date()): string {
  const targetMs = Date.parse(dueAtIso);
  if (!Number.isFinite(targetMs)) return dueAtIso;
  const diffMs = targetMs - now.getTime();
  const absMins = Math.round(Math.abs(diffMs) / 60_000);
  if (diffMs <= 0) return absMins <= 1 ? "due now" : `${absMins}m overdue`;
  if (absMins < 60) return `in ${Math.max(1, absMins)}m`;
  const hrs = Math.floor(absMins / 60);
  const remMins = absMins % 60;
  if (hrs < 24) return remMins > 0 ? `in ${hrs}h ${remMins}m` : `in ${hrs}h`;
  const days = Math.floor(hrs / 24);
  return `in ${days}d (${dueAtIso.slice(0, 16).replace("T", " ")})`;
}

/**
 * Deterministic zero-token natural-language reminder parser.
 * Supports relative durations, clock times, tomorrow/tonight, and recurring schedules
 * in either prefix ("in 30m check build") or suffix ("check build in 30m") order.
 */
export function parseNaturalReminder(
  rawInput: string,
  opts?: { now?: Date },
): ParsedNaturalReminder {
  const now = opts?.now ?? new Date();
  let working = rawInput.trim();
  if (!working) {
    return {
      ok: false,
      error: 'Provide a time and message, e.g. `/remind in 30m check the CI build` or `/remind every weekday at 9am standup`.',
    };
  }

  let voice = false;
  if (/(?:^|\s)(?:--voice|with\s+voice|aloud)(?:\s|$)/i.test(working)) {
    voice = true;
    working = working
      .replace(/(?:^|\s)(?:--voice|with\s+voice|aloud)(?=\s|$)/gi, " ")
      .replace(/\s{2,}/g, " ")
      .trim();
  }

  // Strip optional leading "remind me"
  working = working.replace(/^\s*(?:please\s+)?remind\s+me\s+/i, "").trim();

  // 1. Recurring patterns: "every day/morning/evening/weekday/<day> [at HH:MM]"
  const recurRe =
    /\b(?:every\s+(day|daily|morning|evening|weekday|weekdays|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:s|nesday)?|thu(?:rs?(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)|daily|weekdays)(?:\s+at\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?))?\b/i;
  const recurMatch = working.match(recurRe);
  if (recurMatch) {
    const full = recurMatch[0];
    const kindWord = (recurMatch[1] ?? full.split(/\s+/)[0] ?? "day").toLowerCase();
    const rawTime = recurMatch[2];
    const clock = rawTime
      ? parseClockTime(rawTime)
      : kindWord === "evening"
        ? { hour: 20, minute: 0 }
        : { hour: 9, minute: 0 };
    if (!clock) {
      return { ok: false, error: `Could not understand time "${rawTime}". Try e.g. 9am or 17:30.` };
    }
    let rec: ReminderRecurrence;
    if (kindWord === "weekday" || kindWord === "weekdays") {
      rec = {
        kind: "weekdays",
        hour: clock.hour,
        minute: clock.minute,
        label: `weekdays at ${formatClock(clock.hour, clock.minute)}`,
      };
    } else if (kindWord in DAY_NAMES) {
      const dow = DAY_NAMES[kindWord]!;
      rec = {
        kind: "weekly",
        hour: clock.hour,
        minute: clock.minute,
        dayOfWeek: dow,
        label: `every ${DAY_LABELS[dow]} at ${formatClock(clock.hour, clock.minute)}`,
      };
    } else {
      rec = {
        kind: "daily",
        hour: clock.hour,
        minute: clock.minute,
        label: `daily at ${formatClock(clock.hour, clock.minute)}`,
      };
    }
    const text = cleanReminderText(working.replace(full, " "));
    if (!text) {
      return { ok: false, error: "What should I remind you about? Include a short note." };
    }
    const dueAt = computeNextRecurrence(rec, now);
    return { ok: true, text, dueAt, recurrence: rec, voice, humanWhen: rec.label };
  }

  // 2. Relative durations: "in 1h 30m", "in 40m", "in 2 hours", "in half an hour", "in an hour", "in 3 days"
  const halfHourRe = /\bin\s+(?:half\s+an\s+hour|a\s+half\s+hour)\b/i;
  const oneHourRe = /\bin\s+an?\s+hour\b/i;
  const relCompoundRe =
    /\bin\s+(?:(\d+)\s*(?:d|days?)\s*)?(?:(?:and\s+)?(\d+)\s*(?:h|hrs?|hours?)\s*)?(?:(?:and\s+)?(\d+)\s*(?:m|mins?|minutes?)\s*)?(?:(?:and\s+)?(\d+)\s*(?:s|secs?|seconds?))?\b/i;

  if (halfHourRe.test(working)) {
    const text = cleanReminderText(working.replace(halfHourRe, " "));
    if (!text) return { ok: false, error: "What should I remind you about?" };
    const dueAt = new Date(now.getTime() + 30 * 60_000);
    return { ok: true, text, dueAt, voice, humanWhen: "in 30m" };
  }
  if (oneHourRe.test(working)) {
    const text = cleanReminderText(working.replace(oneHourRe, " "));
    if (!text) return { ok: false, error: "What should I remind you about?" };
    const dueAt = new Date(now.getTime() + 60 * 60_000);
    return { ok: true, text, dueAt, voice, humanWhen: "in 1h" };
  }
  const relMatch = working.match(relCompoundRe);
  if (relMatch && (relMatch[1] || relMatch[2] || relMatch[3] || relMatch[4])) {
    const days = Number.parseInt(relMatch[1] ?? "0", 10) || 0;
    const hours = Number.parseInt(relMatch[2] ?? "0", 10) || 0;
    const mins = Number.parseInt(relMatch[3] ?? "0", 10) || 0;
    const secs = Number.parseInt(relMatch[4] ?? "0", 10) || 0;
    const totalMs = (((days * 24 + hours) * 60 + mins) * 60 + secs) * 1000;
    if (totalMs > 0) {
      const text = cleanReminderText(working.replace(relMatch[0], " "));
      if (!text) return { ok: false, error: "What should I remind you about?" };
      const dueAt = new Date(now.getTime() + totalMs);
      const humanParts: string[] = [];
      if (days) humanParts.push(`${days}d`);
      if (hours) humanParts.push(`${hours}h`);
      if (mins) humanParts.push(`${mins}m`);
      if (secs && !days && !hours) humanParts.push(`${secs}s`);
      return {
        ok: true,
        text,
        dueAt,
        voice,
        humanWhen: `in ${humanParts.join(" ")}`,
      };
    }
  }

  // 3. Tomorrow / Tonight / Next <weekday> / Today at <time>
  const tomorrowRe =
    /\btomorrow(?:\s+(?:at\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)|(morning|afternoon|evening|night)))?\b/i;
  const tomMatch = working.match(tomorrowRe);
  if (tomMatch) {
    const clock = tomMatch[1]
      ? parseClockTime(tomMatch[1])
      : tomMatch[2]?.toLowerCase() === "afternoon"
        ? { hour: 14, minute: 0 }
        : tomMatch[2]?.toLowerCase() === "evening"
          ? { hour: 19, minute: 0 }
          : tomMatch[2]?.toLowerCase() === "night"
            ? { hour: 21, minute: 0 }
            : { hour: 9, minute: 0 };
    if (!clock) return { ok: false, error: `Invalid time "${tomMatch[1]}".` };
    const text = cleanReminderText(working.replace(tomMatch[0], " "));
    if (!text) return { ok: false, error: "What should I remind you about?" };
    const dueAt = new Date(now.getTime());
    dueAt.setDate(dueAt.getDate() + 1);
    dueAt.setHours(clock.hour, clock.minute, 0, 0);
    return {
      ok: true,
      text,
      dueAt,
      voice,
      humanWhen: `tomorrow at ${formatClock(clock.hour, clock.minute)}`,
    };
  }

  const tonightRe = /\btonight(?:\s+at\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?))?\b/i;
  const tonMatch = working.match(tonightRe);
  if (tonMatch) {
    let clock = tonMatch[1] ? parseClockTime(tonMatch[1]) : { hour: 20, minute: 0 };
    if (!clock) return { ok: false, error: `Invalid time "${tonMatch[1]}".` };
    if (tonMatch[1] && !/am|pm/i.test(tonMatch[1]) && clock.hour >= 1 && clock.hour <= 11) {
      clock = { hour: clock.hour + 12, minute: clock.minute };
    }
    const text = cleanReminderText(working.replace(tonMatch[0], " "));
    if (!text) return { ok: false, error: "What should I remind you about?" };
    const dueAt = new Date(now.getTime());
    dueAt.setHours(clock.hour, clock.minute, 0, 0);
    if (dueAt.getTime() <= now.getTime()) {
      dueAt.setTime(now.getTime() + 60 * 60_000);
    }
    return {
      ok: true,
      text,
      dueAt,
      voice,
      humanWhen: `tonight at ${formatClock(dueAt.getHours(), dueAt.getMinutes())}`,
    };
  }

  const nextDayRe =
    /\b(?:next|on)\s+(mon(?:day)?|tue(?:s(?:day)?)?|wed(?:s|nesday)?|thu(?:rs?(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)(?:\s+at\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?))?\b/i;
  const ndMatch = working.match(nextDayRe);
  if (ndMatch) {
    const dow = DAY_NAMES[ndMatch[1]!.toLowerCase()]!;
    const clock = ndMatch[2] ? parseClockTime(ndMatch[2]) : { hour: 9, minute: 0 };
    if (!clock) return { ok: false, error: `Invalid time "${ndMatch[2]}".` };
    const text = cleanReminderText(working.replace(ndMatch[0], " "));
    if (!text) return { ok: false, error: "What should I remind you about?" };
    const dueAt = new Date(now.getTime());
    dueAt.setSeconds(0, 0);
    dueAt.setHours(clock.hour, clock.minute, 0, 0);
    let delta = (dow - dueAt.getDay() + 7) % 7;
    if (delta === 0 && dueAt.getTime() <= now.getTime()) delta = 7;
    dueAt.setDate(dueAt.getDate() + delta);
    return {
      ok: true,
      text,
      dueAt,
      voice,
      humanWhen: `${DAY_LABELS[dow]} at ${formatClock(clock.hour, clock.minute)}`,
    };
  }

  const atTimeRe = /\b(?:today\s+)?at\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\b/i;
  const atMatch = working.match(atTimeRe);
  if (atMatch) {
    const clock = parseClockTime(atMatch[1]!);
    if (!clock) return { ok: false, error: `Invalid time "${atMatch[1]}".` };
    const text = cleanReminderText(working.replace(atMatch[0], " "));
    if (!text) return { ok: false, error: "What should I remind you about?" };
    const dueAt = new Date(now.getTime());
    dueAt.setSeconds(0, 0);
    dueAt.setHours(clock.hour, clock.minute, 0, 0);
    let dayNote = "today";
    if (dueAt.getTime() <= now.getTime()) {
      dueAt.setDate(dueAt.getDate() + 1);
      dayNote = "tomorrow";
    }
    return {
      ok: true,
      text,
      dueAt,
      voice,
      humanWhen: `${dayNote} at ${formatClock(clock.hour, clock.minute)}`,
    };
  }

  return {
    ok: false,
    error:
      'Couldn\'t find a time in that reminder. Try e.g. `"in 30m check the build"`, `"tomorrow at 9am send draft"`, or `"every friday at 4pm weekly review"`.',
  };
}

export function addNaturalReminder(
  rawInput: string,
  opts?: { dir?: string; now?: Date; voice?: boolean },
): { ok: true; reminder: ReminderRecord; humanWhen: string } | { ok: false; error: string } {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const now = opts?.now ?? new Date();
  const parsed = parseNaturalReminder(rawInput, { now });
  if (!parsed.ok) return parsed;

  const sec = scanPromptSecurity(parsed.text);
  if (!sec.safe) {
    return { ok: false, error: `Reminder blocked by security scan (${sec.findings.join(", ")}).` };
  }

  const existing = loadReminders(dir);
  const activeCount = existing.filter((r) => r.status === "active" || r.status === "snoozed").length;
  if (activeCount >= MAX_ACTIVE_REMINDERS) {
    return {
      ok: false,
      error: `Reached max ${MAX_ACTIVE_REMINDERS} active reminders. Clear or cancel old ones first (\`/remind list\`).`,
    };
  }

  const reminder: ReminderRecord = {
    id: `rem-${randomBytes(3).toString("hex")}`,
    text: redactSecrets(parsed.text).slice(0, 260),
    dueAt: parsed.dueAt.toISOString(),
    ...(parsed.recurrence ? { recurrence: parsed.recurrence } : {}),
    ...(parsed.voice || opts?.voice ? { voice: true } : {}),
    status: "active",
    createdAt: now.toISOString(),
  };

  existing.push(reminder);
  saveReminders(existing, dir);
  return { ok: true, reminder, humanWhen: parsed.humanWhen };
}

export function listReminders(
  dir = AEOLUS_DIR,
  opts?: { includeCompleted?: boolean },
): ReminderRecord[] {
  const all = loadReminders(dir);
  const filtered = opts?.includeCompleted
    ? all
    : all.filter((r) => r.status === "active" || r.status === "snoozed");
  return filtered.sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt));
}

export function snoozeReminder(
  idPrefix: string,
  minutes = 15,
  opts?: { dir?: string; now?: Date },
): { ok: boolean; reminder?: ReminderRecord; message: string } {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const now = opts?.now ?? new Date();
  const mins = Math.max(1, Math.min(1440, Math.round(minutes)));
  const all = loadReminders(dir);
  const needle = idPrefix.trim().toLowerCase();
  const target = all.find((r) => r.id.toLowerCase() === needle || r.id.toLowerCase().startsWith(needle));
  if (!target) {
    return { ok: false, message: `Reminder \`${idPrefix}\` not found.` };
  }
  target.dueAt = new Date(now.getTime() + mins * 60_000).toISOString();
  target.status = "snoozed";
  target.snoozeCount = (target.snoozeCount ?? 0) + 1;
  saveReminders(all, dir);
  return {
    ok: true,
    reminder: target,
    message: `⏰ Snoozed \`${target.id}\` by **${mins}m** — "${target.text}"`,
  };
}

export function completeReminder(
  idPrefix: string,
  opts?: { dir?: string },
): { ok: boolean; reminder?: ReminderRecord; message: string } {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const all = loadReminders(dir);
  const needle = idPrefix.trim().toLowerCase();
  const target = all.find((r) => r.id.toLowerCase() === needle || r.id.toLowerCase().startsWith(needle));
  if (!target) return { ok: false, message: `Reminder \`${idPrefix}\` not found.` };
  target.status = "fired";
  saveReminders(all, dir);
  return { ok: true, reminder: target, message: `✅ Marked done: "${target.text}"` };
}

export function cancelReminder(
  idOrQuery: string,
  opts?: { dir?: string },
): { ok: boolean; reminder?: ReminderRecord; message: string } {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const all = loadReminders(dir);
  const needle = idOrQuery.trim().toLowerCase();
  if (!needle) return { ok: false, message: "Specify a reminder ID or text fragment to cancel." };
  const target =
    all.find(
      (r) =>
        (r.status === "active" || r.status === "snoozed") &&
        (r.id.toLowerCase() === needle || r.id.toLowerCase().startsWith(needle)),
    ) ??
    all.find(
      (r) =>
        (r.status === "active" || r.status === "snoozed") &&
        r.text.toLowerCase().includes(needle),
    );
  if (!target) {
    return { ok: false, message: `No active reminder matching "${idOrQuery}".` };
  }
  target.status = "cancelled";
  saveReminders(all, dir);
  return {
    ok: true,
    reminder: target,
    message: `🗑 Cancelled reminder \`${target.id}\` ("${target.text}").`,
  };
}

/**
 * Deterministic zero-token 60s ticker check for due one-shot and recurring reminders.
 */
export function evaluateDueReminders(opts?: {
  dir?: string;
  now?: Date;
}): { fired: ReminderRecord[] } {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const now = opts?.now ?? new Date();
  const all = loadReminders(dir);
  if (all.length === 0) return { fired: [] };

  const fired: ReminderRecord[] = [];
  let dirty = false;

  for (const r of all) {
    if (r.status !== "active" && r.status !== "snoozed") continue;
    const dueMs = Date.parse(r.dueAt);
    if (!Number.isFinite(dueMs) || dueMs > now.getTime()) continue;

    r.lastFiredAt = now.toISOString();
    fired.push({ ...r });
    dirty = true;

    if (r.recurrence) {
      const nextDue = computeNextRecurrence(r.recurrence, new Date(now.getTime() + 60_000));
      r.dueAt = nextDue.toISOString();
      r.status = "active";
    } else {
      r.status = "fired";
    }
  }

  if (dirty) saveReminders(all, dir);
  return { fired };
}

export function formatReminderList(dir = AEOLUS_DIR, now = new Date()): string {
  const active = listReminders(dir);
  if (active.length === 0) {
    return [
      "⏰ **Reminders** — none active right now.",
      "_Try `/remind in 30m check the build` or `/remind every weekday at 9am morning stretch`._",
    ].join("\n");
  }
  const lines = [`⏰ **Active Reminders (${active.length})**`];
  for (const r of active.slice(0, 15)) {
    const rel = formatRelativeDue(r.dueAt, now);
    const rec = r.recurrence ? ` · 🔁 ${r.recurrence.label}` : "";
    const voice = r.voice ? " · 🎙" : "";
    lines.push(`- \`${r.id}\` **${rel}**${rec}${voice} — ${r.text}`);
  }
  lines.push("", "_Cancel with `/remind cancel <id>` or snooze with `/remind snooze <id> 15m`._");
  return lines.join("\n");
}

/**
 * Compact active-reminder context cue injected into companion system prompt
 * so the agent feels naturally attentive to upcoming commitments.
 */
export function formatUpcomingRemindersContext(
  dir = AEOLUS_DIR,
  opts?: { now?: Date; maxItems?: number },
): string {
  const now = opts?.now ?? new Date();
  const maxItems = opts?.maxItems ?? 5;
  const active = listReminders(dir).slice(0, maxItems);
  if (active.length === 0) return "";
  const lines = active.map((r) => {
    const rel = formatRelativeDue(r.dueAt, now);
    const rec = r.recurrence ? ` (${r.recurrence.label})` : "";
    return `- [${r.id}] ${rel}${rec}: ${r.text}`;
  });
  return `## Upcoming Reminders\n${lines.join("\n")}`;
}

export function applyRemindCommand(
  rawArgs: string,
  opts?: { dir?: string; now?: Date },
): RemindCommandOutcome {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const now = opts?.now ?? new Date();
  const trimmed = rawArgs.trim();
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  const sub = (tokens[0] ?? "").toLowerCase();

  if (!trimmed || sub === "list" || sub === "ls" || sub === "status") {
    return { ok: true, message: formatReminderList(dir, now) };
  }

  if (sub === "help" || sub === "--help" || sub === "-h") {
    return {
      ok: true,
      message: [
        "⏰ **Natural-Language Reminders**",
        "- `/remind in 30m check the build`",
        "- `/remind tomorrow at 9am send release notes --voice`",
        "- `/remind every friday at 4pm weekly wrap-up`",
        "- `/remind list` — view active reminders",
        "- `/remind snooze <id> [15m]` — snooze a reminder",
        "- `/remind cancel <id|text>` — cancel a reminder",
      ].join("\n"),
    };
  }

  if (sub === "cancel" || sub === "rm" || sub === "del" || sub === "delete" || sub === "done") {
    const query = tokens.slice(1).join(" ").trim();
    const res =
      sub === "done"
        ? completeReminder(query, { dir })
        : cancelReminder(query, { dir });
    return { ok: res.ok, message: res.message, reminder: res.reminder, mutated: res.ok };
  }

  if (sub === "snooze") {
    const id = tokens[1] ?? "";
    const durRaw = (tokens[2] ?? "15").toLowerCase();
    const match = durRaw.match(/^(\d+)\s*(h|hr|hrs|hour|hours|m|min|mins|minutes)?$/);
    const val = match ? Number.parseInt(match[1] ?? "15", 10) : 15;
    const isHours = Boolean(match?.[2]?.startsWith("h"));
    const mins = isHours ? val * 60 : val;
    const res = snoozeReminder(id, mins, { dir, now });
    return { ok: res.ok, message: res.message, reminder: res.reminder, mutated: res.ok };
  }

  if (sub === "clear") {
    const existing = loadReminders(dir);
    const active = existing.filter((r) => r.status === "active" || r.status === "snoozed");
    const removed = existing.length - active.length;
    saveReminders(active, dir);
    return {
      ok: true,
      mutated: removed > 0,
      message: removed > 0 ? `🧹 Cleared ${removed} completed/cancelled reminder(s).` : "Nothing to clear.",
    };
  }

  const created = addNaturalReminder(trimmed, { dir, now });
  if (!created.ok) {
    return { ok: false, message: `⚠ ${created.error}` };
  }
  const r = created.reminder;
  const recNote = r.recurrence ? ` (🔁 ${r.recurrence.label})` : "";
  const voiceNote = r.voice ? " · 🎙 voice" : "";
  return {
    ok: true,
    mutated: true,
    reminder: r,
    message: `⏰ **Reminder set** (\`${r.id}\`) — **${created.humanWhen}**${recNote}${voiceNote}\n> ${r.text}`,
  };
}
