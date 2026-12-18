import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buildMemoryDigest, type MemoryDigestSummary } from "./dream.js";
import { buildJournalBriefingSummary, type JournalBriefingSummary } from "./journal.js";
import { listOpenCommitments, type CommitmentRecord } from "./people.js";
import { listFleetProfiles, type FleetAgentSummary } from "./fleet.js";
import { readFleetRelayAudit, type FleetRelayRecord } from "./fleetRelay.js";
import { AEOLUS_DIR } from "./discovery.js";
import {
  addSchedule,
  loadSchedules,
  removeSchedule,
  type ScheduledAutomation,
} from "./orchestration.js";
import { listPendingWrites, type PendingWriteRecord } from "./pendingWrites.js";
import {
  fetchFirstPartyQuota,
  formatQuotaCompact,
  type FirstPartyQuotaSnapshot,
} from "./quota.js";
import {
  inspectVoiceProviders,
  loadVoiceConfig,
  type VoiceInspectOptions,
  type VoicePresenceConfig,
  type VoiceProviderStatus,
} from "./voice.js";
import { loadWatchProbes, type WatchProbe } from "./watchProbes.js";

export type BriefingPeriod = "morning" | "afternoon" | "evening";
export type BriefingCadence = "daily" | "weekdays";

export const BRIEFING_SCHEDULE_PREFIX = "daily-briefing-";
export const BRIEFING_PROMPT_TAG = "[AEOLUS_DAILY_BRIEFING]";
export const BRIEFING_VOICE_FLAG = "[VOICE]";

export interface BriefingScheduleInfo {
  id: string;
  name: string;
  period: "morning" | "evening";
  cron: string;
  timeLabel: string;
  cadence: BriefingCadence;
  voice: boolean;
  enabled: boolean;
  lastRunAt: string | null;
}

export interface DailyBriefing {
  generatedAt: string;
  period: BriefingPeriod;
  days: number;
  agentName: string;
  agentSigil: string;
  userName?: string;
  digest: MemoryDigestSummary;
  watchProbes: {
    total: number;
    enabled: number;
    ok: number;
    failing: WatchProbe[];
    unknown: number;
  };
  pendingWrites: {
    count: number;
    items: Array<{ id: string; kind: PendingWriteRecord["kind"]; summary: string }>;
  };
  fleet: {
    total: number;
    paused: number;
    active: number;
    agents: FleetAgentSummary[];
    recentRelays24h: number;
    latestRelay?: FleetRelayRecord;
  };
  schedules: {
    totalEnabled: number;
    briefings: BriefingScheduleInfo[];
  };
  voice: {
    ready: boolean;
    mode: VoicePresenceConfig["mode"];
    readyProviders: string[];
  };
  quota: FirstPartyQuotaSnapshot | null;
  quotaCompact: string;
  journal?: JournalBriefingSummary | null;
  openCommitments?: CommitmentRecord[];
}

export interface DailyBriefingOptions {
  dir?: string;
  homeDir?: string;
  days?: number;
  period?: BriefingPeriod;
  now?: Date;
  includeQuota?: boolean;
  fetchQuota?: () => Promise<FirstPartyQuotaSnapshot | null>;
  voiceInspectOpts?: VoiceInspectOptions;
}

export interface BriefingCommandOutcome {
  ok: boolean;
  message: string;
  briefing?: DailyBriefing;
  speakText?: string;
  wantsVoice?: boolean;
  wantsCard?: boolean;
  jsonOutput?: string;
  mutated?: boolean;
}

function safeReadText(filePath: string): string {
  try {
    if (!existsSync(filePath)) return "";
    return readFileSync(filePath, "utf8");
  } catch {
    return "";
  }
}

function extractMarkdownField(md: string, labels: string[]): string | undefined {
  for (const label of labels) {
    const re = new RegExp(`^\\s*[-*]?\\s*\\*{0,2}${label}\\*{0,2}\\s*[:\\-]\\s*(.+)$`, "im");
    const m = md.match(re);
    if (m?.[1]) {
      const cleaned = m[1]
        .replace(/\*\*|__|`/g, "")
        .replace(/\s*\(.*?\)\s*$/, "")
        .trim();
      if (cleaned && cleaned.length <= 60) return cleaned;
    }
  }
  return undefined;
}

function extractIdentitySummary(dir: string): {
  agentName: string;
  agentSigil: string;
  userName?: string;
} {
  const idMd = safeReadText(join(dir, "IDENTITY.md"));
  const userMd = safeReadText(join(dir, "USER.md"));
  const agentName = extractMarkdownField(idMd, ["Name", "Identity"]) || "Aeolus";
  const rawSigil = extractMarkdownField(idMd, ["Sigil", "Symbol", "Emoji"]);
  const agentSigil = rawSigil ? rawSigil.split(/\s+/)[0] || "☀" : "☀";
  const userName = extractMarkdownField(userMd, ["Name", "Call me", "Preferred name"]);
  return { agentName, agentSigil, userName };
}

export function detectBriefingPeriod(now = new Date()): BriefingPeriod {
  const hour = now.getHours();
  if (hour < 12) return "morning";
  if (hour < 17) return "afternoon";
  return "evening";
}

export function parseBriefingTime(
  raw: string,
): { hour: number; minute: number; formatted: string } | null {
  const trimmed = raw.trim().toLowerCase();
  const match = trimmed.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i);
  if (!match) return null;
  let hour = Number.parseInt(match[1] ?? "", 10);
  const minute = match[2] ? Number.parseInt(match[2], 10) : 0;
  const meridiem = match[3]?.toLowerCase();
  if (!Number.isFinite(hour) || !Number.isFinite(minute) || minute < 0 || minute > 59) {
    return null;
  }
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    if (meridiem === "am") {
      hour = hour === 12 ? 0 : hour;
    } else {
      hour = hour === 12 ? 12 : hour + 12;
    }
  } else if (hour < 0 || hour > 23) {
    return null;
  }
  const formatted = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  return { hour, minute, formatted };
}

export function isBriefingSchedule(job: Pick<ScheduledAutomation, "name" | "prompt">): boolean {
  return (
    job.name.startsWith(BRIEFING_SCHEDULE_PREFIX) ||
    job.prompt.includes(BRIEFING_PROMPT_TAG)
  );
}

export function isVoiceBriefingSchedule(job: Pick<ScheduledAutomation, "prompt">): boolean {
  return job.prompt.includes(BRIEFING_VOICE_FLAG);
}

export function getBriefingSchedulePeriod(
  job: Pick<ScheduledAutomation, "name" | "prompt">,
): "morning" | "evening" {
  if (job.name.endsWith("evening") || job.prompt.includes("[EVENING]")) {
    return "evening";
  }
  return "morning";
}

function parseCronTimeLabel(cron: string): { timeLabel: string; cadence: BriefingCadence } {
  const parts = cron.trim().split(/\s+/);
  const min = Number.parseInt(parts[0] ?? "0", 10);
  const hour = Number.parseInt(parts[1] ?? "8", 10);
  const dow = parts[4] ?? "*";
  const timeLabel =
    Number.isFinite(hour) && Number.isFinite(min)
      ? `${String(hour).padStart(2, "0")}:${String(min).padStart(2, "0")}`
      : cron;
  const cadence: BriefingCadence = dow === "1-5" ? "weekdays" : "daily";
  return { timeLabel, cadence };
}

export function listBriefingSchedules(dir = AEOLUS_DIR): BriefingScheduleInfo[] {
  const filePath = join(dir, "schedules.json");
  const all = loadSchedules(filePath);
  return all
    .filter((job) => isBriefingSchedule(job))
    .map((job) => {
      const { timeLabel, cadence } = parseCronTimeLabel(job.cron);
      return {
        id: job.id,
        name: job.name,
        period: getBriefingSchedulePeriod(job),
        cron: job.cron,
        timeLabel,
        cadence,
        voice: isVoiceBriefingSchedule(job),
        enabled: job.enabled,
        lastRunAt: job.lastRunAt,
      };
    });
}

export function scheduleDailyBriefing(opts: {
  time: string;
  period?: "morning" | "evening";
  voice?: boolean;
  cadence?: BriefingCadence;
  cwd?: string;
  dir?: string;
}): { ok: true; schedule: BriefingScheduleInfo; replaced: boolean } | { ok: false; error: string } {
  const parsed = parseBriefingTime(opts.time);
  if (!parsed) {
    return {
      ok: false,
      error: `Invalid time "${opts.time}". Use HH:MM (e.g. 08:30, 8:00am, 20:30).`,
    };
  }
  const period: "morning" | "evening" =
    opts.period ?? (parsed.hour >= 17 ? "evening" : "morning");
  const cadence: BriefingCadence = opts.cadence ?? "daily";
  const dow = cadence === "weekdays" ? "1-5" : "*";
  const cron = `${parsed.minute} ${parsed.hour} * * ${dow}`;
  const dir = opts.dir ?? AEOLUS_DIR;
  const filePath = join(dir, "schedules.json");
  const name = `${BRIEFING_SCHEDULE_PREFIX}${period}`;
  const voiceTag = opts.voice ? ` ${BRIEFING_VOICE_FLAG}` : "";
  const periodTag = period === "evening" ? " [EVENING]" : " [MORNING]";
  const prompt = `${BRIEFING_PROMPT_TAG}${periodTag}${voiceTag} Deliver the ${period} Aeolus Daily Briefing.`;

  const existing = loadSchedules(filePath).filter(
    (s) => s.name === name || (isBriefingSchedule(s) && getBriefingSchedulePeriod(s) === period),
  );
  let replaced = false;
  for (const old of existing) {
    if (removeSchedule(old.id, filePath)) replaced = true;
  }

  const created = addSchedule(
    {
      name,
      cron,
      prompt,
      cwd: opts.cwd ?? process.cwd(),
      effort: "low",
      enabled: true,
    },
    filePath,
  );

  return {
    ok: true,
    replaced,
    schedule: {
      id: created.id,
      name: created.name,
      period,
      cron: created.cron,
      timeLabel: parsed.formatted,
      cadence,
      voice: Boolean(opts.voice),
      enabled: created.enabled,
      lastRunAt: created.lastRunAt,
    },
  };
}

export function unscheduleDailyBriefing(opts?: {
  period?: "morning" | "evening" | "all";
  dir?: string;
}): { removed: number; remaining: BriefingScheduleInfo[] } {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const period = opts?.period ?? "all";
  const filePath = join(dir, "schedules.json");
  const current = listBriefingSchedules(dir);
  let removed = 0;
  for (const item of current) {
    if (period === "all" || item.period === period) {
      if (removeSchedule(item.id, filePath)) removed++;
    }
  }
  return { removed, remaining: listBriefingSchedules(dir) };
}

/**
 * Aggregates memory digest, open threads, watch probes, pending writes,
 * fleet status/relays, briefing schedules, voice readiness, and optional
 * first-party `agy` quota into a deterministic, zero-token Daily Briefing.
 */
export async function buildDailyBriefing(
  opts: DailyBriefingOptions = {},
): Promise<DailyBriefing> {
  const dir = opts.dir ?? AEOLUS_DIR;
  const now = opts.now ?? new Date();
  const days = Math.max(1, Math.min(30, Math.round(opts.days ?? 1)));
  const period = opts.period ?? detectBriefingPeriod(now);

  const { agentName, agentSigil, userName } = extractIdentitySummary(dir);
  const digest = buildMemoryDigest(dir, { days, now });

  const probes = loadWatchProbes(dir);
  const enabledProbes = probes.filter((p) => p.enabled);
  const failingProbes = enabledProbes.filter((p) => p.status === "failing");
  const okProbes = enabledProbes.filter((p) => p.status === "ok").length;
  const unknownProbes = enabledProbes.filter((p) => p.status === "unknown").length;

  const pending = listPendingWrites({ pendingDir: join(dir, "pending") });
  const fleetAgents = listFleetProfiles(opts.homeDir ? { homeDir: opts.homeDir } : undefined);
  const pausedFleet = fleetAgents.filter((a) => a.estopActive).length;
  const relays = readFleetRelayAudit(dir, 25);
  const cutoff24h = now.getTime() - 86_400_000;
  const recentRelays = relays.filter((r) => {
    const t = Date.parse(r.timestamp);
    return Number.isFinite(t) && t >= cutoff24h;
  });

  const allSchedules = loadSchedules(join(dir, "schedules.json"));
  const briefings = listBriefingSchedules(dir);

  const voiceCfg = loadVoiceConfig(dir);
  const voiceStatuses: VoiceProviderStatus[] = inspectVoiceProviders({
    dir,
    ...(opts.voiceInspectOpts ?? {}),
  });
  const readyVoiceProviders = voiceStatuses.filter((v) => v.ready).map((v) => v.provider);

  let quota: FirstPartyQuotaSnapshot | null = null;
  if (opts.includeQuota !== false) {
    try {
      quota = opts.fetchQuota
        ? await opts.fetchQuota()
        : await fetchFirstPartyQuota(3500);
    } catch {
      quota = null;
    }
  }
  const quotaCompact = quota && !quota.error ? formatQuotaCompact(quota) : "";
  const journal = buildJournalBriefingSummary(dir, now);
  const openCommitments = listOpenCommitments(dir).slice(0, 5);

  return {
    generatedAt: now.toISOString(),
    period,
    days,
    agentName,
    agentSigil,
    userName,
    digest,
    watchProbes: {
      total: probes.length,
      enabled: enabledProbes.length,
      ok: okProbes,
      failing: failingProbes,
      unknown: unknownProbes,
    },
    pendingWrites: {
      count: pending.length,
      items: pending.slice(0, 4).map((p) => ({
        id: p.id,
        kind: p.kind,
        summary: p.summary,
      })),
    },
    fleet: {
      total: fleetAgents.length,
      paused: pausedFleet,
      active: Math.max(0, fleetAgents.length - pausedFleet),
      agents: fleetAgents,
      recentRelays24h: recentRelays.length,
      latestRelay: recentRelays[0],
    },
    schedules: {
      totalEnabled: allSchedules.filter((s) => s.enabled).length,
      briefings,
    },
    voice: {
      ready: readyVoiceProviders.length > 0,
      mode: voiceCfg.mode,
      readyProviders: readyVoiceProviders,
    },
    quota,
    quotaCompact,
    ...(journal ? { journal } : {}),
    ...(openCommitments.length > 0 ? { openCommitments } : {}),
  };
}

function periodGreeting(period: BriefingPeriod): string {
  if (period === "morning") return "Good morning";
  if (period === "afternoon") return "Good afternoon";
  return "Good evening";
}

/**
 * Formats a DailyBriefing for Telegram, TUI, CLI, and Mobile PWA (tight bullets, zero wide tables).
 */
export function formatDailyBriefing(
  briefing: DailyBriefing,
  opts?: { compact?: boolean },
): string {
  const greeting = `${periodGreeting(briefing.period)}${briefing.userName ? `, ${briefing.userName}` : ""}`;
  const dateStr = briefing.generatedAt.slice(0, 10);
  const lines: string[] = [
    `${briefing.agentSigil} **${greeting}** — ${briefing.period} briefing (${dateStr})`,
  ];

  // 1. Attention / Alerts first (only when something needs eyes)
  const needsAttention = briefing.watchProbes.failing.length > 0 || briefing.pendingWrites.count > 0;
  if (needsAttention) {
    lines.push("", "**⚠ Needs Attention**");
    for (const probe of briefing.watchProbes.failing.slice(0, 4)) {
      const detail = probe.lastSummary ? ` — ${probe.lastSummary.slice(0, 90)}` : "";
      lines.push(`- 🔴 Probe \`${probe.name}\` failing (×${probe.consecutiveFailures})${detail}`);
    }
    if (briefing.pendingWrites.count > 0) {
      lines.push(
        `- 📝 **${briefing.pendingWrites.count}** pending write(s) awaiting review (\`/pending\`)`,
      );
      if (!opts?.compact) {
        for (const item of briefing.pendingWrites.items.slice(0, 3)) {
          lines.push(`  · \`${item.id}\` [${item.kind}] ${item.summary.slice(0, 80)}`);
        }
      }
    }
  } else {
    lines.push("", "**✅ Status:** All clear — no failing probes or pending approvals.");
  }

  // 2. Open Threads & Recent Wins
  const maxThreads = opts?.compact ? 3 : 5;
  lines.push("", `**🧵 Open Threads (${briefing.digest.activeThreads.length})**`);
  if (briefing.digest.activeThreads.length === 0) {
    lines.push("- No open threads tracked — clean slate.");
  } else {
    for (const thread of briefing.digest.activeThreads.slice(0, maxThreads)) {
      lines.push(`- ${thread.slice(0, 110)}`);
    }
    if (briefing.digest.activeThreads.length > maxThreads) {
      lines.push(`- _…and ${briefing.digest.activeThreads.length - maxThreads} more (\`/memory threads\`)_`);
    }
  }

  if (briefing.digest.resolvedThreads.length > 0 || briefing.digest.learnedFacts.length > 0) {
    const windowLabel = briefing.days === 1 ? "last 24h" : `last ${briefing.days}d`;
    lines.push("", `**✨ Momentum (${windowLabel})**`);
    if (briefing.digest.resolvedThreads.length > 0) {
      lines.push(
        `- Resolved (${briefing.digest.resolvedThreads.length}): ${briefing.digest.resolvedThreads
          .slice(0, 2)
          .join("; ")
          .slice(0, 140)}`,
      );
    }
    if (briefing.digest.learnedFacts.length > 0) {
      lines.push(
        `- Learned (${briefing.digest.learnedFacts.length}): ${briefing.digest.learnedFacts
          .slice(0, 2)
          .join("; ")
          .slice(0, 140)}`,
      );
    }
  }

  // 3. Fleet, Watch Probes & Rituals
  lines.push("", "**🛰 Operations & Fleet**");
  if (briefing.fleet.total > 0) {
    const pauseNote = briefing.fleet.paused > 0 ? `, ${briefing.fleet.paused} paused` : "";
    const relayNote =
      briefing.fleet.recentRelays24h > 0
        ? ` · ${briefing.fleet.recentRelays24h} relay(s) in 24h`
        : "";
    lines.push(`- Fleet: **${briefing.fleet.active}/${briefing.fleet.total}** active${pauseNote}${relayNote}`);
  } else {
    lines.push("- Fleet: single profile (`aeolus spawn` to add specialists)");
  }

  if (briefing.watchProbes.enabled > 0) {
    lines.push(
      `- Watch probes: ${briefing.watchProbes.ok} ok · ${briefing.watchProbes.failing.length} failing · ${briefing.watchProbes.unknown} pending`,
    );
  }

  if (briefing.schedules.briefings.length > 0) {
    const schedSummary = briefing.schedules.briefings
      .map((s) => `${s.period} ${s.timeLabel}${s.cadence === "weekdays" ? " wkdays" : ""}${s.voice ? " 🎙" : ""}`)
      .join(", ");
    lines.push(`- Briefing ritual: ${schedSummary}`);
  }

  // 3.5 Conditional Companion Journal & Open Commitments
  if (briefing.journal) {
    lines.push("", "**📓 Journal & Habits**");
    lines.push(
      `- Journal: ${briefing.journal.entriesToday} today · ${briefing.journal.entriesLast7d} in last 7d`,
    );
    if (briefing.journal.topStreaks.length > 0) {
      const sLine = briefing.journal.topStreaks
        .map((h) => `${h.doneToday ? "✅" : "○"} ${h.name} (${h.streak}d)`)
        .join(" · ");
      lines.push(`- Habits: ${sLine}`);
    }
  }
  if (briefing.openCommitments && briefing.openCommitments.length > 0) {
    lines.push("", "**🤝 Open Commitments**");
    for (const c of briefing.openCommitments.slice(0, 4)) {
      const arrow = c.direction === "owed_by_me" ? "→" : "←";
      lines.push(`- ${arrow} **${c.personName}**: ${c.text}${c.dueDate ? ` (by ${c.dueDate})` : ""}`);
    }
  }

  // 4. Memory & First-Party Quota
  lines.push("", "**🧠 Memory & Quota**");
  lines.push(
    `- Memory budget: **${briefing.digest.memoryPercent}%** (${briefing.digest.memoryBytes}B / ${briefing.digest.memoryMaxBytes}B)`,
  );
  if (briefing.quotaCompact) {
    lines.push(`- First-party \`agy\` quota: ${briefing.quotaCompact}`);
  }
  lines.push(
    `- Voice briefing: ${
      briefing.voice.ready
        ? `ready (${briefing.voice.readyProviders.join(", ")})`
        : "not configured (`/voice`)"
    }`,
  );

  if (briefing.schedules.briefings.length === 0) {
    lines.push(
      "",
      "_Tip: run `/briefing schedule 08:30 --voice` for an automatic morning briefing ritual._",
    );
  }

  return lines.join("\n");
}

/**
 * Produces a natural, concise spoken-word script (30–60s) suitable for TTS voice notes.
 */
export function formatDailyBriefingSpeechScript(briefing: DailyBriefing): string {
  const parts: string[] = [];
  const greeting = `${periodGreeting(briefing.period)}${briefing.userName ? `, ${briefing.userName}` : ""}.`;
  parts.push(`${greeting} Here is your ${briefing.period} briefing from ${briefing.agentName}.`);

  if (briefing.watchProbes.failing.length > 0) {
    const names = briefing.watchProbes.failing
      .slice(0, 3)
      .map((p) => p.name)
      .join(", ");
    parts.push(
      `Heads up: ${briefing.watchProbes.failing.length} watch ${
        briefing.watchProbes.failing.length === 1 ? "probe is" : "probes are"
      } currently failing: ${names}.`,
    );
  } else if (briefing.watchProbes.enabled > 0) {
    parts.push("All of your watch probes are green.");
  }

  if (briefing.pendingWrites.count > 0) {
    parts.push(
      `You have ${briefing.pendingWrites.count} pending ${
        briefing.pendingWrites.count === 1 ? "write" : "writes"
      } waiting for your approval.`,
    );
  }

  if (briefing.openCommitments && briefing.openCommitments.length > 0) {
    const first = briefing.openCommitments[0]!;
    parts.push(
      `Also on your radar: ${briefing.openCommitments.length} open commitment${
        briefing.openCommitments.length === 1 ? "" : "s"
      }, including ${first.text} with ${first.personName}.`,
    );
  }
  if (briefing.journal && briefing.journal.topStreaks.length > 0) {
    const top = briefing.journal.topStreaks[0]!;
    if (top.streak >= 2) {
      parts.push(`Your ${top.name} streak is at ${top.streak} days.`);
    }
  }

  if (briefing.digest.activeThreads.length === 0) {
    parts.push("Your open threads list is completely clear.");
  } else {
    const top = briefing.digest.activeThreads.slice(0, 3).join(". ");
    parts.push(
      `You have ${briefing.digest.activeThreads.length} open ${
        briefing.digest.activeThreads.length === 1 ? "thread" : "threads"
      }. Top focus: ${top}.`,
    );
  }

  if (briefing.digest.resolvedThreads.length > 0) {
    parts.push(
      `Recently wrapped up: ${briefing.digest.resolvedThreads.slice(0, 2).join(" and ")}.`,
    );
  }

  if (briefing.fleet.total > 1) {
    parts.push(
      `Across your fleet, ${briefing.fleet.active} of ${briefing.fleet.total} specialists are active${
        briefing.fleet.recentRelays24h > 0
          ? ` with ${briefing.fleet.recentRelays24h} inter-agent relays in the last day`
          : ""
      }.`,
    );
  }

  parts.push("Ready whenever you are.");
  return parts.join(" ");
}

/**
 * Unified command parser & handler for `/briefing` (CLI, TUI, Telegram, PWA).
 */
export async function applyBriefingCommand(
  rawArgs: string,
  opts: DailyBriefingOptions & { cwd?: string } = {},
): Promise<BriefingCommandOutcome> {
  const dir = opts.dir ?? AEOLUS_DIR;
  const tokens = rawArgs
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const sub = (tokens[0] ?? "").toLowerCase();

  if (sub === "help" || sub === "--help" || sub === "-h") {
    return {
      ok: true,
      message: [
        "☀ **Daily Briefing & Rituals**",
        "- `/briefing` — instant zero-token morning/evening brief",
        "- `/briefing --voice` — deliver briefing + spoken voice note",
        "- `/briefing --days 7` — include a 7-day memory & relay window",
        "- `/briefing schedule 08:30 [--voice] [--weekdays] [--evening]` — schedule recurring ritual",
        "- `/briefing status` — view active briefing schedules",
        "- `/briefing off [morning|evening]` — disable scheduled briefings",
      ].join("\n"),
    };
  }

  if (sub === "status" || sub === "schedules") {
    const list = listBriefingSchedules(dir);
    if (list.length === 0) {
      return {
        ok: true,
        message:
          "☀ No Daily Briefing ritual scheduled yet.\nRun `/briefing schedule 08:30 --voice` to enable one.",
      };
    }
    const lines = ["☀ **Scheduled Daily Briefings**"];
    for (const s of list) {
      lines.push(
        `- **${s.period}** at \`${s.timeLabel}\` (${s.cadence}${s.voice ? " · 🎙 voice" : ""}) — cron \`${s.cron}\` [${s.enabled ? "enabled" : "paused"}]`,
      );
    }
    return { ok: true, message: lines.join("\n") };
  }

  if (sub === "off" || sub === "stop" || sub === "disable" || sub === "unschedule") {
    const target = (tokens[1] ?? "all").toLowerCase();
    const period: "morning" | "evening" | "all" =
      target === "morning" || target === "evening" ? target : "all";
    const res = unscheduleDailyBriefing({ period, dir });
    if (res.removed === 0) {
      return {
        ok: true,
        mutated: false,
        message: `☀ No ${period === "all" ? "" : `${period} `}briefing schedule was active.`,
      };
    }
    return {
      ok: true,
      mutated: true,
      message: `✅ Removed ${res.removed} daily briefing schedule(s).`,
    };
  }

  if (sub === "schedule" || sub === "ritual" || sub === "set") {
    const rest = tokens.slice(1);
    const voice = rest.some((t) => t === "--voice" || t === "voice");
    const weekdays = rest.some((t) => t === "--weekdays" || t === "weekdays");
    const explicitEvening = rest.some((t) => t === "--evening" || t === "evening");
    const explicitMorning = rest.some((t) => t === "--morning" || t === "morning");
    const timeToken = rest.find((t) => !t.startsWith("--") && !["voice", "weekdays", "daily", "morning", "evening"].includes(t.toLowerCase()));
    if (!timeToken) {
      return {
        ok: false,
        message:
          "Usage: `/briefing schedule <HH:MM> [--voice] [--weekdays] [--morning|--evening]`\nExample: `/briefing schedule 08:30 --voice`",
      };
    }
    const res = scheduleDailyBriefing({
      time: timeToken,
      period: explicitEvening ? "evening" : explicitMorning ? "morning" : undefined,
      voice,
      cadence: weekdays ? "weekdays" : "daily",
      cwd: opts.cwd,
      dir,
    });
    if (!res.ok) {
      return { ok: false, message: `⚠ ${res.error}` };
    }
    const s = res.schedule;
    return {
      ok: true,
      mutated: true,
      message: [
        `✅ ${res.replaced ? "Updated" : "Scheduled"} **${s.period} briefing** at \`${s.timeLabel}\` (${s.cadence}${s.voice ? " · 🎙 voice note" : ""})`,
        `- Cron: \`${s.cron}\` (runs zero-token via daemon schedule ticker)`,
        "- Disable anytime with `/briefing off`",
      ].join("\n"),
    };
  }

  // Default: generate briefing now
  let days = opts.days ?? 1;
  let wantsVoice = false;
  let wantsCard = false;
  let wantsJson = false;
  let explicitPeriod: BriefingPeriod | undefined = opts.period;

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]?.toLowerCase() ?? "";
    if (tok === "--voice" || tok === "voice" || tok === "speak") {
      wantsVoice = true;
    } else if (tok === "--card" || tok === "card") {
      wantsCard = true;
    } else if (tok === "--json" || tok === "json") {
      wantsJson = true;
    } else if (tok === "--morning" || tok === "morning") {
      explicitPeriod = "morning";
    } else if (tok === "--evening" || tok === "evening") {
      explicitPeriod = "evening";
    } else if (tok === "--days" || tok === "-d") {
      const next = Number.parseInt(tokens[i + 1] ?? "", 10);
      if (Number.isFinite(next) && next >= 1) {
        days = next;
        i++;
      }
    } else if (/^\d+d?$/.test(tok)) {
      const n = Number.parseInt(tok.replace(/d$/, ""), 10);
      if (Number.isFinite(n) && n >= 1) days = n;
    }
  }

  const briefing = await buildDailyBriefing({
    ...opts,
    dir,
    days,
    period: explicitPeriod,
  });

  if (wantsJson) {
    return {
      ok: true,
      briefing,
      wantsVoice,
      jsonOutput: JSON.stringify(briefing, null, 2),
      message: JSON.stringify(briefing, null, 2),
    };
  }

  const message = formatDailyBriefing(briefing);
  const speakText = wantsVoice ? formatDailyBriefingSpeechScript(briefing) : undefined;
  return {
    ok: true,
    briefing,
    wantsVoice,
    wantsCard,
    speakText,
    message,
  };
}

// ── C03 Quiet-Day Structured Brief Templates ("Today" & "Follow a topic") ───

export type BriefTemplateKind = "today" | "follow_topic";

export interface BriefChangeItem {
  id: string;
  title: string;
  summary: string;
  link?: string;
}

export interface BriefTimeSensitiveItem {
  id: string;
  when: string;
  text: string;
}

export interface BriefDeferredItem {
  id: string;
  title: string;
  reason: string;
  nextCheckAt?: string;
}

export interface BriefUnavailableSource {
  sourceId: string;
  /** Honest reason (e.g. "mail auth expired", "HTTP 503") — never reported as "empty". */
  reason: string;
}

export interface StructuredBriefInput {
  template: BriefTemplateKind;
  routineId: string;
  title?: string;
  topic?: string;
  /** True ONLY when the owner explicitly requested a quiet-day heartbeat. Default false (quiet day = silence). */
  heartbeat?: boolean;
  /** Max characters reserved for the change log so large logs NEVER crowd out time-sensitive reminders. */
  maxChangeSectionChars?: number;
  changes: BriefChangeItem[];
  timeSensitive: BriefTimeSensitiveItem[];
  deferred: BriefDeferredItem[];
  unavailableSources: BriefUnavailableSource[];
}

export interface StructuredBriefOutput {
  template: BriefTemplateKind;
  /** True on a clean quiet day when no changes, reminders, deferred items, or gaps exist and heartbeat is false. */
  silent: boolean;
  text: string;
  includedReminderIds: string[];
  unavailableLabels: string[];
  controlHint: string;
}

/**
 * Builds one of the two everyday structured brief templates (`today` or `follow_topic`).
 *
 * Guarantees (C03):
 * - Clean day with no changes, reminders, deferred tasks, or unavailable sources produces SILENCE
 *   unless `heartbeat: true` is explicitly requested.
 * - Time-sensitive reminders are ALWAYS preserved in full beside large change logs (separate char budget).
 * - Unavailable feeds (e.g. unreadable mail) are explicitly labelled as gaps — NEVER reported as empty.
 * - Includes one clear control line to snooze, pause, or narrow the routine.
 */
export function buildStructuredBriefTemplate(input: StructuredBriefInput): StructuredBriefOutput {
  const hasChanges = input.changes.length > 0;
  const hasReminders = input.timeSensitive.length > 0;
  const hasDeferred = input.deferred.length > 0;
  const hasGaps = input.unavailableSources.length > 0;
  const controlHint = `Control: \`/work pause ${input.routineId}\` · snooze · narrow`;

  if (!hasChanges && !hasReminders && !hasDeferred && !hasGaps) {
    if (!input.heartbeat) {
      return {
        template: input.template,
        silent: true,
        text: "",
        includedReminderIds: [],
        unavailableLabels: [],
        controlHint,
      };
    }
    const header =
      input.template === "follow_topic"
        ? `**Follow: ${input.topic ?? input.title ?? "Topic"}** — quiet heartbeat`
        : `**${input.title ?? "Today"}** — quiet heartbeat`;
    return {
      template: input.template,
      silent: false,
      text: `${header}\n- All checked sources are quiet; nothing new.\n- ${controlHint}`,
      includedReminderIds: [],
      unavailableLabels: [],
      controlHint,
    };
  }

  const header =
    input.template === "follow_topic"
      ? `**Follow: ${input.topic ?? input.title ?? "Topic"}**`
      : `**${input.title ?? "Today"}**`;
  const lines: string[] = [header];

  // 1. Time-sensitive items FIRST so even a huge change log can NEVER crowd out a short reminder
  const includedReminderIds: string[] = [];
  if (hasReminders) {
    lines.push("- **Time-sensitive:**");
    for (const r of input.timeSensitive) {
      includedReminderIds.push(r.id);
      lines.push(`  - [${r.when}] ${r.text}`);
    }
  }

  // 2. Unavailable sources labelled honestly (never conflated with "empty inbox" / "no changes")
  const unavailableLabels: string[] = [];
  if (hasGaps) {
    lines.push("- **Unavailable sources (not checked):**");
    for (const gap of input.unavailableSources) {
      const label = `${gap.sourceId} unavailable (${gap.reason})`;
      unavailableLabels.push(label);
      lines.push(`  - ⚠ ${label}`);
    }
  }

  // 3. What changed (bounded by maxChangeSectionChars so large logs stay compact)
  if (hasChanges) {
    const budget = Math.max(120, input.maxChangeSectionChars ?? 1200);
    lines.push("- **What changed:**");
    let used = 0;
    let omitted = 0;
    for (const ch of input.changes) {
      const linkSuffix = ch.link ? ` (${ch.link})` : "";
      const row = `  - ${ch.title}: ${ch.summary}${linkSuffix}`;
      if (used + row.length > budget && used > 0) {
        omitted += 1;
        continue;
      }
      const trimmedRow = row.length > budget ? `${row.slice(0, budget - 1)}…` : row;
      lines.push(trimmedRow);
      used += trimmedRow.length;
    }
    if (omitted > 0) {
      lines.push(`  - _(+${omitted} more change(s) truncated to keep brief compact)_`);
    }
  }

  // 4. Deferred / waiting tasks
  if (hasDeferred) {
    lines.push("- **Deferred / waiting:**");
    for (const d of input.deferred) {
      const next = d.nextCheckAt ? ` · next check: ${d.nextCheckAt}` : "";
      lines.push(`  - ${d.title} (${d.reason}${next})`);
    }
  }

  // 5. One concise routine control line
  lines.push(`- ${controlHint}`);

  return {
    template: input.template,
    silent: false,
    text: lines.join("\n"),
    includedReminderIds,
    unavailableLabels,
    controlHint,
  };
}

