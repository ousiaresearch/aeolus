import { randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { AEOLUS_DIR } from "./discovery.js";
import { scanPromptSecurity } from "./memory.js";
import { redactSecrets } from "./redact.js";

export const JOURNAL_DIRNAME = "journal";
export const JOURNAL_META_FILENAME = "journal-meta.json";

export type HabitCadence = "daily" | "weekdays";

export interface JournalHabit {
  id: string;
  name: string;
  cadence: HabitCadence;
  checkIns: string[]; // YYYY-MM-DD sorted ascending unique
  createdAt: string;
}

export interface JournalMetaFile {
  version: 1;
  voiceAutoCapture: boolean;
  habits: JournalHabit[];
  recentVoiceEntries: number;
  lastEntryDate?: string;
  updatedAt: string;
}

export interface JournalEntryInput {
  text: string;
  mood?: string;
  tags?: string[];
  source?: "manual" | "voice" | "directive";
  now?: Date;
}

export interface ParsedJournalDirectives {
  found: boolean;
  cleanText: string;
  entries: Array<{ text: string; mood?: string; tags: string[] }>;
}

export interface JournalBriefingSummary {
  todayLogged: boolean;
  entriesToday: number;
  entriesLast7d: number;
  topStreaks: Array<{ name: string; streak: number; doneToday: boolean }>;
  latestSnippet?: string;
}

export interface JournalCommandOutcome {
  ok: boolean;
  message: string;
  mutated?: boolean;
  dateKey?: string;
}

const DEFAULT_META: JournalMetaFile = {
  version: 1,
  voiceAutoCapture: true,
  habits: [],
  recentVoiceEntries: 0,
  updatedAt: new Date(0).toISOString(),
};

export function getJournalDir(dir = AEOLUS_DIR): string {
  return join(dir, JOURNAL_DIRNAME);
}

export function getJournalMetaPath(dir = AEOLUS_DIR): string {
  return join(dir, JOURNAL_META_FILENAME);
}

export function formatDateKey(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function loadJournalMeta(dir = AEOLUS_DIR): JournalMetaFile {
  const path = getJournalMetaPath(dir);
  if (!existsSync(path)) return { ...DEFAULT_META, habits: [] };
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as Partial<JournalMetaFile>;
    return {
      version: 1,
      voiceAutoCapture: typeof raw.voiceAutoCapture === "boolean" ? raw.voiceAutoCapture : true,
      habits: Array.isArray(raw.habits) ? raw.habits : [],
      recentVoiceEntries: typeof raw.recentVoiceEntries === "number" ? raw.recentVoiceEntries : 0,
      lastEntryDate: typeof raw.lastEntryDate === "string" ? raw.lastEntryDate : undefined,
      updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date().toISOString(),
    };
  } catch {
    return { ...DEFAULT_META, habits: [] };
  }
}

export function saveJournalMeta(meta: JournalMetaFile, dir = AEOLUS_DIR): void {
  const path = getJournalMetaPath(dir);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const payload: JournalMetaFile = {
    ...meta,
    version: 1,
    updatedAt: new Date().toISOString(),
  };
  const tmp = `${path}.tmp.${process.pid}.${Date.now()}`;
  writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  renameSync(tmp, path);
  try {
    chmodSync(path, 0o600);
  } catch {
    // ignore chmod restrictions
  }
}

function extractTagsFromText(text: string): string[] {
  const matches = text.match(/(?:^|\s)#([a-zA-Z0-9][a-zA-Z0-9_-]{1,28})/g) ?? [];
  return Array.from(new Set(matches.map((m) => m.trim().slice(1).toLowerCase())));
}

export function appendJournalEntry(
  input: JournalEntryInput,
  opts?: { dir?: string },
): { ok: true; dateKey: string; filePath: string; entryLine: string } | { ok: false; error: string } {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const raw = input.text.trim();
  if (!raw) return { ok: false, error: "Journal entry cannot be empty." };

  const redacted = redactSecrets(raw.slice(0, 4000));
  const sec = scanPromptSecurity(redacted);
  if (!sec.safe) {
    return {
      ok: false,
      error: `Blocked unsafe content in journal entry (${sec.findings.slice(0, 2).join(", ")}).`,
    };
  }
  const cleanText = sec.cleanedText.trim();
  if (!cleanText) return { ok: false, error: "Journal entry empty after sanitization." };

  const now = input.now ?? new Date();
  const dateKey = formatDateKey(now);
  const timeStr = now.toISOString().slice(11, 16);
  const journalDir = getJournalDir(dir);
  mkdirSync(journalDir, { recursive: true, mode: 0o700 });
  const filePath = join(journalDir, `${dateKey}.md`);

  const tags = Array.from(
    new Set([...(input.tags ?? []), ...extractTagsFromText(cleanText)].map((t) => t.toLowerCase().trim()).filter(Boolean)),
  ).slice(0, 10);

  const metaParts: string[] = [];
  if (input.source === "voice") metaParts.push("🎙 voice");
  if (input.mood?.trim()) {
    const cleanMood = scanPromptSecurity(redactSecrets(input.mood.trim())).cleanedText.slice(0, 32);
    if (cleanMood) metaParts.push(`mood: ${cleanMood}`);
  }
  if (tags.length > 0) metaParts.push(tags.map((t) => `#${t}`).join(" "));

  const headerSuffix = metaParts.length > 0 ? ` (${metaParts.join(" · ")})` : "";
  const entryBlock = `\n### ${timeStr}Z${headerSuffix}\n${cleanText}\n`;

  const existing = existsSync(filePath)
    ? readFileSync(filePath, "utf8")
    : `# Journal — ${dateKey}\n`;
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  writeFileSync(tmp, `${existing.trimEnd()}\n${entryBlock}`, { encoding: "utf8", mode: 0o600 });
  renameSync(tmp, filePath);
  try {
    chmodSync(filePath, 0o600);
  } catch {
    // ignore chmod restrictions
  }

  const meta = loadJournalMeta(dir);
  meta.lastEntryDate = dateKey;
  if (input.source === "voice") meta.recentVoiceEntries += 1;
  saveJournalMeta(meta, dir);

  return { ok: true, dateKey, filePath, entryLine: cleanText };
}

/**
 * Parses and strips optional `<aeolus-journal mood="..." tags="...">...</aeolus-journal>`
 * directives emitted by the assistant when distilling voice notes or reflections.
 */
export function parseJournalDirectives(rawText: string): ParsedJournalDirectives {
  if (!rawText.includes("<aeolus-journal")) {
    return { found: false, cleanText: rawText, entries: [] };
  }
  const entries: Array<{ text: string; mood?: string; tags: string[] }> = [];
  const re = /<aeolus-journal([^>]*)>([\s\S]*?)<\/aeolus-journal>/gi;
  const cleanText = rawText
    .replace(re, (_full, attrs: string, body: string) => {
      const moodMatch = attrs.match(/\bmood=["']([^"']+)["']/i);
      const tagsMatch = attrs.match(/\btags=["']([^"']+)["']/i);
      const tags = tagsMatch?.[1]
        ? tagsMatch[1]
            .split(/[,\s]+/)
            .map((t) => t.replace(/^#/, "").trim().toLowerCase())
            .filter(Boolean)
        : [];
      const text = body.trim();
      if (text) {
        entries.push({
          text,
          ...(moodMatch?.[1]?.trim() ? { mood: moodMatch[1].trim() } : {}),
          tags,
        });
      }
      return "";
    })
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return { found: entries.length > 0, cleanText, entries };
}

export function readJournalDay(dateKey: string, dir = AEOLUS_DIR): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null;
  const p = join(getJournalDir(dir), `${dateKey}.md`);
  if (!existsSync(p)) return null;
  try {
    return readFileSync(p, "utf8");
  } catch {
    return null;
  }
}

export function listJournalDates(dir = AEOLUS_DIR, limit = 14): string[] {
  const jDir = getJournalDir(dir);
  if (!existsSync(jDir)) return [];
  try {
    return readdirSync(jDir)
      .filter((f) => /^\d{4}-\d{2}-\d{2}\.md$/.test(f))
      .map((f) => f.slice(0, 10))
      .sort()
      .reverse()
      .slice(0, limit);
  } catch {
    return [];
  }
}

function countEntriesInMarkdown(md: string): number {
  return (md.match(/^###\s+/gm) ?? []).length;
}

export function computeHabitStreak(habit: JournalHabit, now = new Date()): {
  streak: number;
  doneToday: boolean;
} {
  const set = new Set(habit.checkIns);
  const todayKey = formatDateKey(now);
  const doneToday = set.has(todayKey);

  let streak = 0;
  const cursor = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  if (!doneToday) {
    // Allow streak to stay alive if checked in yesterday (or Friday for weekdays)
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }

  for (let i = 0; i < 365; i++) {
    const dayOfWeek = cursor.getUTCDay(); // 0=Sun, 6=Sat
    const key = formatDateKey(cursor);
    if (habit.cadence === "weekdays" && (dayOfWeek === 0 || dayOfWeek === 6)) {
      cursor.setUTCDate(cursor.getUTCDate() - 1);
      continue;
    }
    if (set.has(key)) {
      streak++;
      cursor.setUTCDate(cursor.getUTCDate() - 1);
    } else {
      break;
    }
  }
  return { streak, doneToday };
}

export function addJournalHabit(
  name: string,
  cadence: HabitCadence = "daily",
  dir = AEOLUS_DIR,
): { ok: true; habit: JournalHabit } | { ok: false; error: string } {
  const cleanName = scanPromptSecurity(redactSecrets(name.trim())).cleanedText
    .replace(/\s+/g, " ")
    .slice(0, 64);
  if (!cleanName || cleanName.length < 2) {
    return { ok: false, error: "Habit name must be at least 2 characters." };
  }
  const meta = loadJournalMeta(dir);
  if (meta.habits.some((h) => h.name.toLowerCase() === cleanName.toLowerCase())) {
    return { ok: false, error: `Habit "${cleanName}" already exists.` };
  }
  const habit: JournalHabit = {
    id: `hb_${randomBytes(3).toString("hex")}`,
    name: cleanName,
    cadence,
    checkIns: [],
    createdAt: new Date().toISOString(),
  };
  meta.habits.push(habit);
  saveJournalMeta(meta, dir);
  return { ok: true, habit };
}

export function checkInJournalHabit(
  nameOrId: string,
  opts?: { dir?: string; now?: Date },
): { ok: true; habit: JournalHabit; streak: number; alreadyDone: boolean } | { ok: false; error: string } {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const now = opts?.now ?? new Date();
  const key = nameOrId.trim().toLowerCase();
  if (!key) return { ok: false, error: "Specify a habit name or ID." };

  const meta = loadJournalMeta(dir);
  const habit =
    meta.habits.find((h) => h.id.toLowerCase() === key || h.name.toLowerCase() === key) ??
    meta.habits.find((h) => h.name.toLowerCase().includes(key));
  if (!habit) {
    return { ok: false, error: `No habit matching "${nameOrId}".` };
  }

  const today = formatDateKey(now);
  const alreadyDone = habit.checkIns.includes(today);
  if (!alreadyDone) {
    habit.checkIns.push(today);
    habit.checkIns = Array.from(new Set(habit.checkIns)).sort();
    saveJournalMeta(meta, dir);
  }
  const { streak } = computeHabitStreak(habit, now);
  return { ok: true, habit, streak, alreadyDone };
}

export function removeJournalHabit(nameOrId: string, dir = AEOLUS_DIR): boolean {
  const key = nameOrId.trim().toLowerCase();
  const meta = loadJournalMeta(dir);
  const idx = meta.habits.findIndex(
    (h) => h.id.toLowerCase() === key || h.name.toLowerCase() === key,
  );
  if (idx === -1) return false;
  meta.habits.splice(idx, 1);
  saveJournalMeta(meta, dir);
  return true;
}

export function buildJournalBriefingSummary(
  dir = AEOLUS_DIR,
  now = new Date(),
): JournalBriefingSummary | null {
  const meta = loadJournalMeta(dir);
  const dates = listJournalDates(dir, 14);
  if (dates.length === 0 && meta.habits.length === 0) return null;

  const todayKey = formatDateKey(now);
  const cutoffMs = now.getTime() - 7 * 86_400_000;
  let entriesToday = 0;
  let entriesLast7d = 0;
  let latestSnippet: string | undefined;

  for (const d of dates) {
    const md = readJournalDay(d, dir);
    if (!md) continue;
    const count = countEntriesInMarkdown(md);
    if (d === todayKey) entriesToday = count;
    if (Date.parse(`${d}T12:00:00Z`) >= cutoffMs) entriesLast7d += count;
    if (!latestSnippet) {
      const blocks = md.split(/^###\s+/m).slice(1);
      const last = blocks[blocks.length - 1];
      if (last) {
        const bodyLines = last.split("\n").slice(1).join(" ").replace(/\s+/g, " ").trim();
        if (bodyLines) latestSnippet = `${d}: ${bodyLines.slice(0, 120)}`;
      }
    }
  }

  const topStreaks = meta.habits
    .map((h) => {
      const st = computeHabitStreak(h, now);
      return { name: h.name, streak: st.streak, doneToday: st.doneToday };
    })
    .sort((a, b) => b.streak - a.streak)
    .slice(0, 4);

  return {
    todayLogged: entriesToday > 0,
    entriesToday,
    entriesLast7d,
    topStreaks,
    ...(latestSnippet ? { latestSnippet } : {}),
  };
}

export function buildProactiveJournalCue(
  dir = AEOLUS_DIR,
  now = new Date(),
): string | null {
  const summary = buildJournalBriefingSummary(dir, now);
  if (!summary) return null;

  const cues: string[] = [];
  const pendingHabits = summary.topStreaks.filter((h) => !h.doneToday && h.streak >= 2);
  if (pendingHabits.length > 0) {
    cues.push(
      `Habits with active streaks not yet checked in today: ${pendingHabits.map((h) => `${h.name} (${h.streak}d)`).join(", ")}.`,
    );
  }
  if (!summary.todayLogged && summary.entriesLast7d > 0) {
    cues.push("No journal note logged yet today (gentle reflection opportunity if natural in evening).");
  }
  if (summary.latestSnippet) {
    cues.push(`Latest journal thread: ${summary.latestSnippet}`);
  }
  return cues.length > 0 ? cues.join("\n") : null;
}

export function formatJournalOverview(dir = AEOLUS_DIR, now = new Date()): string {
  const meta = loadJournalMeta(dir);
  const todayKey = formatDateKey(now);
  const todayMd = readJournalDay(todayKey, dir);
  const summary = buildJournalBriefingSummary(dir, now);

  const lines = [
    `📓 **Companion Journal & Habits** (${todayKey})`,
    `• Voice auto-capture: **${meta.voiceAutoCapture ? "ON" : "OFF"}**`,
    `• Entries: **${summary?.entriesToday ?? 0}** today · **${summary?.entriesLast7d ?? 0}** in last 7 days`,
  ];

  if (summary && summary.topStreaks.length > 0) {
    lines.push("", "**Habits & Streaks:**");
    for (const h of summary.topStreaks) {
      lines.push(`• ${h.doneToday ? "✅" : "○"} **${h.name}** — ${h.streak}d streak`);
    }
  }

  if (todayMd) {
    const blocks = todayMd.split(/^###\s+/m).slice(1).slice(-3);
    if (blocks.length > 0) {
      lines.push("", "**Today's Notes:**");
      for (const b of blocks) {
        const [head, ...rest] = b.split("\n");
        const body = rest.join(" ").replace(/\s+/g, " ").trim().slice(0, 140);
        lines.push(`• _${head?.trim()}_ — ${body}`);
      }
    }
  } else {
    lines.push("", "_No entry yet today. Try `/journal Shipped Wave 1 feeling energized #build`._");
  }

  lines.push(
    "",
    "Commands: `/journal <entry>` · `/journal week` · `/journal habit add|done|rm <name>` · `/journal voice on|off`",
  );
  return lines.join("\n");
}

export function applyJournalCommand(
  rawArg: string,
  opts?: { dir?: string; now?: Date },
): JournalCommandOutcome {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const now = opts?.now ?? new Date();
  const trimmed = rawArg.trim();

  if (!trimmed || trimmed === "today" || trimmed === "status" || trimmed === "help") {
    return { ok: true, message: formatJournalOverview(dir, now) };
  }

  const parts = trimmed.split(/\s+/);
  const sub = (parts[0] ?? "").toLowerCase();
  const rest = trimmed.slice(sub.length).trim();

  if (sub === "week" || sub === "review" || sub === "recent") {
    const dates = listJournalDates(dir, 7);
    if (dates.length === 0) {
      return { ok: true, message: "📓 No journal entries yet in the last 7 days." };
    }
    const lines = ["📓 **Journal — Last 7 Days**"];
    for (const d of dates) {
      const md = readJournalDay(d, dir) ?? "";
      const blocks = md.split(/^###\s+/m).slice(1);
      const preview = blocks
        .slice(-2)
        .map((b) => b.split("\n").slice(1).join(" ").replace(/\s+/g, " ").trim().slice(0, 100))
        .filter(Boolean)
        .join(" | ");
      lines.push(`• **${d}** (${blocks.length} entr${blocks.length === 1 ? "y" : "ies"}): ${preview || "—"}`);
    }
    return { ok: true, message: lines.join("\n") };
  }

  if (sub === "streaks") {
    const meta = loadJournalMeta(dir);
    if (meta.habits.length === 0) {
      return { ok: true, message: "📓 No habits tracked yet. Add one with `/journal habit add Walk 20m daily`." };
    }
    const lines = ["🔥 **Habit Streaks**"];
    for (const h of meta.habits) {
      const st = computeHabitStreak(h, now);
      lines.push(`• ${st.doneToday ? "✅" : "○"} **${h.name}** (${h.cadence}) — **${st.streak}d** streak`);
    }
    return { ok: true, message: lines.join("\n") };
  }

  if (sub === "voice") {
    const toggle = rest.toLowerCase();
    const meta = loadJournalMeta(dir);
    if (toggle === "on" || toggle === "enable") {
      meta.voiceAutoCapture = true;
      saveJournalMeta(meta, dir);
      return { ok: true, mutated: true, message: "🎙 Voice-note-to-journal auto-capture: **ON**." };
    }
    if (toggle === "off" || toggle === "disable") {
      meta.voiceAutoCapture = false;
      saveJournalMeta(meta, dir);
      return { ok: true, mutated: true, message: "🎙 Voice-note-to-journal auto-capture: **OFF**." };
    }
    return {
      ok: true,
      message: `🎙 Voice-note auto-capture is **${meta.voiceAutoCapture ? "ON" : "OFF"}**. Use \`/journal voice on|off\`.`,
    };
  }

  if (sub === "habit" || sub === "habits") {
    const hParts = rest.split(/\s+/);
    const hSub = (hParts[0] ?? "").toLowerCase();
    const hRest = rest.slice(hSub.length).trim();

    if (!hSub || hSub === "list") {
      return applyJournalCommand("streaks", { dir, now });
    }
    if (hSub === "add" || hSub === "new") {
      const isWeekdays = /\bweekdays?\b/i.test(hRest);
      const name = hRest.replace(/\b(daily|weekdays?)\b/gi, "").replace(/\s+/g, " ").trim();
      const res = addJournalHabit(name, isWeekdays ? "weekdays" : "daily", dir);
      return res.ok
        ? {
            ok: true,
            mutated: true,
            message: `✅ Added habit **${res.habit.name}** (${res.habit.cadence}) [\`${res.habit.id}\`].`,
          }
        : { ok: false, message: `⚠ ${res.error}` };
    }
    if (hSub === "done" || hSub === "check" || hSub === "log") {
      const res = checkInJournalHabit(hRest, { dir, now });
      return res.ok
        ? {
            ok: true,
            mutated: !res.alreadyDone,
            message: res.alreadyDone
              ? `✅ **${res.habit.name}** already logged today (${res.streak}d streak).`
              : `🔥 Checked in **${res.habit.name}** — **${res.streak}d** streak!`,
          }
        : { ok: false, message: `⚠ ${res.error}` };
    }
    if (hSub === "rm" || hSub === "delete" || hSub === "remove") {
      const removed = removeJournalHabit(hRest, dir);
      return removed
        ? { ok: true, mutated: true, message: `🗑 Removed habit "${hRest}".` }
        : { ok: false, message: `No habit found matching "${hRest}".` };
    }
    return {
      ok: false,
      message: "Usage: `/journal habit add <name> [daily|weekdays]` | `/journal habit done <name>` | `/journal habit rm <name>`",
    };
  }

  const entryText = sub === "add" || sub === "log" ? rest : trimmed;
  if (!entryText) {
    return { ok: false, message: "Usage: `/journal <your thought or reflection #optional-tags>`" };
  }
  const added = appendJournalEntry({ text: entryText, source: "manual", now }, { dir });
  if (!added.ok) return { ok: false, message: `⚠ ${added.error}` };
  return {
    ok: true,
    mutated: true,
    dateKey: added.dateKey,
    message: `📓 Logged to journal (${added.dateKey}): _${added.entryLine.slice(0, 120)}_`,
  };
}
