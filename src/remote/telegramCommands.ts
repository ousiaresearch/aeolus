import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { AEOLUS_DIR, discoverLocalCustomizations } from "../store/discovery.js";
import {
  formatMemoryAuditReport,
  formatMemoryDigest,
  formatMemoryTimeline,
  formatOpenThreadsReport,
  readActiveOpenThreads,
  undoLastDreamWrite,
} from "../store/dream.js";
import {
  appendMemoryFact,
  buildIdentitySystemPromptAppend,
  readIdentityFileText,
} from "../store/memory.js";
import {
  approvePendingWrite,
  listPendingWrites,
  rejectPendingWrite,
} from "../store/pendingWrites.js";
import { getSessionDiff, listCheckpoints, rollbackToCheckpoint } from "../store/checkpoints.js";
import { KanbanStore, type KanbanStatus } from "../store/orchestration.js";
import { SessionIndexDb } from "../store/sessionIndex.js";
import { auditSkill, discoverSkillDirectories, lintSkill } from "../store/skillsHygiene.js";
import { loadTokenGuardConfig } from "../store/tokenGuardConfig.js";
import { runVerifySuite } from "../store/verify.js";
import { fmtTokens } from "../utils/format.js";
import type { BridgeSnapshot } from "./acpBridge.js";
import { LAUNCHD_LABEL, SYSTEMD_SERVICE_NAME } from "./daemon.js";

function writeJsonAtomic(filePath: string, data: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: "utf8", mode: 0o600 });
  renameSync(tmp, filePath);
}

export interface RestartNotifyMarker {
  chatId: number;
  threadId?: number;
  requestedAt: number;
  reason?: string;
}

export interface RestartDedupMarker {
  updateId: number;
  requestedAt: number;
}

export interface SelfUpdateResult {
  ok: boolean;
  updated: boolean;
  needsRestart: boolean;
  summary: string;
}

const RESTART_NOTIFY_TTL_MS = 10 * 60 * 1000;

export function getRestartMarkerPaths(stateDir = AEOLUS_DIR): {
  notifyPath: string;
  dedupPath: string;
} {
  return {
    notifyPath: join(stateDir, ".restart_notify.json"),
    dedupPath: join(stateDir, ".restart_last_processed.json"),
  };
}

export function isDuplicateRestartUpdate(updateId: number | undefined, stateDir = AEOLUS_DIR): boolean {
  if (updateId === undefined) return false;
  const { dedupPath } = getRestartMarkerPaths(stateDir);
  if (!existsSync(dedupPath)) return false;
  try {
    const parsed = JSON.parse(readFileSync(dedupPath, "utf8")) as Partial<RestartDedupMarker>;
    return parsed.updateId === updateId;
  } catch {
    return false;
  }
}

export function writeRestartMarkers(
  opts: { chatId: number; threadId?: number; updateId?: number; reason?: string },
  stateDir = AEOLUS_DIR,
): void {
  const { notifyPath, dedupPath } = getRestartMarkerPaths(stateDir);
  mkdirSync(stateDir, { recursive: true });
  const now = Date.now();
  const notify: RestartNotifyMarker = {
    chatId: opts.chatId,
    ...(opts.threadId !== undefined ? { threadId: opts.threadId } : {}),
    requestedAt: now,
    ...(opts.reason ? { reason: opts.reason } : {}),
  };
  writeJsonAtomic(notifyPath, notify);
  if (opts.updateId !== undefined) {
    const dedup: RestartDedupMarker = { updateId: opts.updateId, requestedAt: now };
    writeJsonAtomic(dedupPath, dedup);
  }
}

export function clearRestartNotifyMarker(stateDir = AEOLUS_DIR): void {
  const { notifyPath } = getRestartMarkerPaths(stateDir);
  try {
    unlinkSync(notifyPath);
  } catch {
    // ignore
  }
}

/**
 * Reads `.restart_notify.json` without deleting valid pending markers so callers
 * can retry transient Telegram startup failures and clear only after delivery.
 * Expired or corrupt markers are cleaned up automatically.
 */
export function readRestartNotifyMarker(stateDir = AEOLUS_DIR): RestartNotifyMarker | null {
  const { notifyPath } = getRestartMarkerPaths(stateDir);
  if (!existsSync(notifyPath)) return null;
  let parsed: RestartNotifyMarker | null = null;
  try {
    const raw = JSON.parse(readFileSync(notifyPath, "utf8")) as Partial<RestartNotifyMarker>;
    if (
      typeof raw.chatId === "number" &&
      typeof raw.requestedAt === "number" &&
      Date.now() - raw.requestedAt <= RESTART_NOTIFY_TTL_MS
    ) {
      parsed = {
        chatId: raw.chatId,
        threadId: typeof raw.threadId === "number" ? raw.threadId : undefined,
        requestedAt: raw.requestedAt,
        reason: typeof raw.reason === "string" ? raw.reason : undefined,
      };
    }
  } catch {
    parsed = null;
  }
  if (!parsed) {
    clearRestartNotifyMarker(stateDir);
  }
  return parsed;
}

export function consumeRestartNotifyMarker(stateDir = AEOLUS_DIR): RestartNotifyMarker | null {
  const parsed = readRestartNotifyMarker(stateDir);
  clearRestartNotifyMarker(stateDir);
  return parsed;
}

const SAFE_SYSTEMD_UNIT_RE = /^[a-zA-Z0-9][a-zA-Z0-9@._-]{0,127}\.service$/;

/**
 * Resolves the active Linux user systemd unit name so `/restart` and `/update`
 * bounce the exact unit running this daemon (even custom unit names like
 * `aeolus-telegram.service` rather than only `aeolus-remote-<profile>.service`).
 * Precedence: `AEOLUS_SYSTEMD_UNIT` env -> `/proc/self/cgroup` leaf `.service` -> fallback.
 */
export function resolveActiveSystemdUnitName(opts?: {
  env?: Record<string, string | undefined>;
  cgroupText?: string;
  fallback?: string;
}): string {
  const env = opts?.env ?? process.env;
  const fallback = opts?.fallback ?? SYSTEMD_SERVICE_NAME;

  const envUnit = env.AEOLUS_SYSTEMD_UNIT?.trim();
  if (envUnit && SAFE_SYSTEMD_UNIT_RE.test(envUnit)) {
    return envUnit;
  }

  let cgroup = opts?.cgroupText;
  if (cgroup === undefined && existsSync("/proc/self/cgroup")) {
    try {
      cgroup = readFileSync("/proc/self/cgroup", "utf8");
    } catch {
      cgroup = undefined;
    }
  }

  if (cgroup) {
    for (const rawLine of cgroup.split("\n")) {
      const line = rawLine.trim();
      if (!line) continue;
      const lastColon = line.lastIndexOf(":");
      const pathPart = lastColon >= 0 ? line.slice(lastColon + 1) : line;
      const leaf = pathPart.split("/").filter(Boolean).pop();
      if (
        leaf &&
        SAFE_SYSTEMD_UNIT_RE.test(leaf) &&
        !/^user@\d+\.service$/.test(leaf)
      ) {
        return leaf;
      }
    }
  }

  return fallback;
}

/**
 * Schedules a detached service restart ~1.5s after returning so the Telegram confirmation
 * message finishes flushing before launchd/systemd bounces the process.
 */
export function scheduleDetachedDaemonRestart(): { ok: boolean; message: string } {
  try {
    if (process.platform === "darwin") {
      const uid = typeof process.getuid === "function" ? process.getuid() : undefined;
      if (uid === undefined) {
        return { ok: false, message: "Cannot determine macOS user ID for launchctl kickstart." };
      }
      const cmd = `sleep 1.5; /bin/launchctl kickstart -k gui/${uid}/${LAUNCHD_LABEL}`;
      const child = Bun.spawn(["/bin/sh", "-c", cmd], {
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
      });
      child.unref();
      return { ok: true, message: `Scheduled launchd restart for ${LAUNCHD_LABEL}` };
    }
    if (process.platform === "linux") {
      const unitName = resolveActiveSystemdUnitName();
      const cmd = `sleep 1.5; systemctl --user restart ${unitName}`;
      const child = Bun.spawn(["/bin/sh", "-c", cmd], {
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
      });
      child.unref();
      return { ok: true, message: `Scheduled systemd restart for ${unitName}` };
    }
    return { ok: false, message: `Supervised daemon restart is not supported on ${process.platform}.` };
  } catch (err) {
    return {
      ok: false,
      message: `Failed to schedule daemon restart: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

async function runCmdCapture(
  argv: string[],
  cwd: string,
  timeoutMs = 120_000,
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  const proc = Bun.spawn(argv, {
    cwd,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const timer = setTimeout(() => {
    try {
      proc.kill();
    } catch {
      // ignore
    }
  }, timeoutMs);
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  clearTimeout(timer);
  return { exitCode, stdout, stderr };
}

export function locateAeolusRepo(preferredCwd?: string): string | null {
  const candidates = [
    process.env.AEOLUS_REPO_DIR,
    preferredCwd,
    join(homedir(), "Projects", "aeolus"),
    resolve(dirname(import.meta.path), "..", ".."),
  ].filter((p): p is string => Boolean(p && p.trim()));

  for (const dir of candidates) {
    if (
      existsSync(join(dir, ".git")) &&
      existsSync(join(dir, "package.json")) &&
      existsSync(join(dir, "scripts", "build_binary.ts"))
    ) {
      return dir;
    }
  }
  return null;
}

/**
 * Safely fast-forwards the Aeolus git checkout (refusing if tracked files are dirty)
 * and atomically rebuilds `~/.local/bin/aeolus`.
 */
export async function runSafeSelfUpdate(preferredCwd?: string): Promise<SelfUpdateResult> {
  const repoDir = locateAeolusRepo(preferredCwd);
  if (!repoDir) {
    return {
      ok: false,
      updated: false,
      needsRestart: false,
      summary: "Could not locate local Aeolus git checkout (set `AEOLUS_REPO_DIR` or keep at `~/Projects/aeolus`).",
    };
  }

  const dirty = await runCmdCapture(["git", "status", "--porcelain", "--untracked-files=no"], repoDir, 10_000);
  if (dirty.exitCode !== 0) {
    return {
      ok: false,
      updated: false,
      needsRestart: false,
      summary: `git status failed: ${(dirty.stderr || dirty.stdout).trim().slice(0, 200)}`,
    };
  }
  if (dirty.stdout.trim()) {
    return {
      ok: false,
      updated: false,
      needsRestart: false,
      summary: `Refusing to pull: local tracked changes in \`${repoDir}\`.\nCommit or stash first:\n\`\`\`\n${dirty.stdout.trim().slice(0, 400)}\n\`\`\``,
    };
  }

  const beforeSha = (await runCmdCapture(["git", "rev-parse", "--short", "HEAD"], repoDir, 10_000)).stdout.trim();
  const fetchRes = await runCmdCapture(["git", "fetch", "--quiet", "origin"], repoDir, 30_000);
  if (fetchRes.exitCode !== 0) {
    return {
      ok: false,
      updated: false,
      needsRestart: false,
      summary: `git fetch failed: ${(fetchRes.stderr || fetchRes.stdout).trim().slice(0, 200)}`,
    };
  }

  const pullRes = await runCmdCapture(["git", "pull", "--ff-only"], repoDir, 30_000);
  if (pullRes.exitCode !== 0) {
    return {
      ok: false,
      updated: false,
      needsRestart: false,
      summary: `git pull --ff-only failed: ${(pullRes.stderr || pullRes.stdout).trim().slice(0, 250)}`,
    };
  }

  const afterSha = (await runCmdCapture(["git", "rev-parse", "--short", "HEAD"], repoDir, 10_000)).stdout.trim();
  const pulledNew = Boolean(beforeSha && afterSha && beforeSha !== afterSha);

  const binPath = join(homedir(), ".local", "bin", "aeolus");
  const tmpBin = `${binPath}.new`;
  const buildRes = await runCmdCapture(["bun", "run", "build:binary", "--outfile", tmpBin], repoDir, 120_000);
  if (buildRes.exitCode !== 0) {
    return {
      ok: false,
      updated: pulledNew,
      needsRestart: false,
      summary: `Binary rebuild failed after ${pulledNew ? `pull (${beforeSha}→${afterSha})` : "check"}:\n${(buildRes.stderr || buildRes.stdout).trim().slice(0, 350)}`,
    };
  }

  try {
    renameSync(tmpBin, binPath);
  } catch (err) {
    return {
      ok: false,
      updated: pulledNew,
      needsRestart: false,
      summary: `Built binary but failed atomic install to ${binPath}: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  let logPreview = "";
  if (pulledNew) {
    const logRes = await runCmdCapture(["git", "log", "--oneline", `${beforeSha}..${afterSha}`], repoDir, 10_000);
    if (logRes.exitCode === 0 && logRes.stdout.trim()) {
      logPreview = `\n\`\`\`\n${logRes.stdout.trim().slice(0, 600)}\n\`\`\``;
    }
  }

  return {
    ok: true,
    updated: pulledNew,
    needsRestart: true,
    summary: pulledNew
      ? `✓ Updated \`${beforeSha}\` → \`${afterSha}\` and rebuilt \`${binPath}\`.${logPreview}\nTap **Restart Now** or run \`/restart\` to activate.`
      : `✓ Already up to date at \`${afterSha}\` — rebuilt \`${binPath}\` cleanly.\nTap **Restart Now** or run \`/restart\` if you want to reload.`,
  };
}

export function formatContextSummary(snap: BridgeSnapshot): string {
  const tg = (() => {
    try {
      return loadTokenGuardConfig();
    } catch {
      return { softContextPinTokens: 160_000, hardContextPinTokens: 240_000 };
    }
  })();

  const used = snap.contextUsage.used;
  const size = snap.contextUsage.size;
  const pct = size > 0 ? Math.min(100, Math.round((used / size) * 100)) : 0;
  const hitStr =
    typeof snap.cacheWarmth.hitRatePct === "number"
      ? `${Math.round(snap.cacheWarmth.hitRatePct)}% hit rate`
      : "no cached reads yet";
  const pinState =
    used >= tg.hardContextPinTokens
      ? "HARD PIN (run `/compress` now)"
      : used >= tg.softContextPinTokens
        ? "SOFT PIN (consider `/compress`)"
        : "healthy";

  return [
    "**Context & Prompt Cache**",
    `> Window: \`${size > 0 ? `${fmtTokens(used)} / ${fmtTokens(size)} (${pct}%)` : "n/a"}\``,
    `> Context Pin: \`${pinState}\` (soft \`${fmtTokens(tg.softContextPinTokens)}\` / hard \`${fmtTokens(tg.hardContextPinTokens)}\`)`,
    `> Prompt Cache: \`${snap.cacheWarmth.label}\` · ${hitStr}`,
    `> Model: \`${snap.currentModelId || "default"}\` · Turns tracked: \`${snap.messages.length}\``,
    "",
    "_Use `/compress [focus]` to compact context, or `/new` for a fresh session._",
  ].join("\n");
}

export function formatDiffSummary(cwd: string): string {
  const diff = getSessionDiff(cwd);
  if (diff.files.length === 0) {
    return `✓ Working tree clean (base: \`${diff.baseLabel || "HEAD"}\` · \`${cwd}\`).`;
  }
  const fileLines = diff.files
    .slice(0, 20)
    .map((f) => `- \`${f.path}\` (+${f.added} / -${f.removed})`);
  const more = diff.files.length > 20 ? `\n- _…and ${diff.files.length - 20} more file(s)_` : "";
  const preview = diff.unifiedDiff.trim()
    ? `\n\`\`\`diff\n${diff.unifiedDiff.trim().slice(0, 1400)}\n\`\`\``
    : "";
  return [
    `**Workspace Diff** · base \`${diff.baseLabel || "HEAD"}\` (${diff.files.length} file(s), +${diff.totalAdded} / -${diff.totalRemoved})`,
    ...fileLines,
    more,
    preview,
  ]
    .filter(Boolean)
    .join("\n");
}

export function handleMemorySubcommand(arg: string, isRememberAlias = false): string {
  const trimmed = arg.trim();
  if (isRememberAlias) {
    if (!trimmed) return "Usage: `/remember <durable fact to save into MEMORY.md>`";
    const res = appendMemoryFact(trimmed);
    return res.ok ? `✓ Saved to \`MEMORY.md\`: ${trimmed}` : `⚠ ${res.message}`;
  }

  const [subRaw, ...rest] = trimmed.split(/\s+/);
  const sub = (subRaw || "show").toLowerCase();
  const value = rest.join(" ").trim();

  if (sub === "remember" || sub === "add") {
    if (!value) return "Usage: `/memory remember <durable fact>`";
    const res = appendMemoryFact(value);
    return res.ok ? `✓ Saved to \`MEMORY.md\`: ${value}` : `⚠ ${res.message}`;
  }

  if (sub === "pending") {
    const items = listPendingWrites().filter((w) => w.status === "pending");
    if (items.length === 0) return "✓ No pending memory/skill write proposals.";
    return [
      `**Pending Write Proposals (${items.length})**`,
      ...items.slice(0, 10).map((w) => `- \`${w.id}\` [${w.kind}] \`${w.targetPath}\` — ${w.summary || "update"}`),
      "",
      "_Run `/memory approve <id>` or `/memory reject <id>`._",
    ].join("\n");
  }

  if (sub === "approve") {
    if (!value) return "Usage: `/memory approve <id>`";
    const res = approvePendingWrite(value);
    return res.ok ? `✓ Approved & wrote \`${value}\`` : `⚠ ${res.error ?? "Approve failed"}`;
  }

  if (sub === "reject") {
    if (!value) return "Usage: `/memory reject <id>`";
    const res = rejectPendingWrite(value);
    return res.ok ? `✖ Rejected \`${value}\`` : `⚠ ${res.error ?? "Reject failed"}`;
  }

  if (sub === "timeline") {
    const parsedDays = Number.parseInt(value, 10);
    return formatMemoryTimeline(undefined, {
      days: Number.isFinite(parsedDays) && parsedDays > 0 ? parsedDays : undefined,
    });
  }

  if (sub === "digest" || sub === "weekly" || sub === "recap") {
    const parsedDays = Number.parseInt(value, 10);
    return formatMemoryDigest(undefined, {
      days: Number.isFinite(parsedDays) && parsedDays > 0 ? parsedDays : undefined,
    });
  }

  if (sub === "audit" || sub === "log" || sub === "history") {
    return formatMemoryAuditReport();
  }

  if (sub === "threads" || sub === "arcs") {
    return formatOpenThreadsReport();
  }

  if (sub === "undo" || sub === "revert") {
    const res = undoLastDreamWrite();
    return res.ok ? res.message : `⚠ ${res.message}`;
  }

  if (sub === "soul") {
    const soul = (readIdentityFileText("SOUL.md") ?? "").trim();
    return soul ? `**SOUL.md**\n\`\`\`markdown\n${soul.slice(0, 1800)}\n\`\`\`` : "SOUL.md is empty.";
  }

  const identity = buildIdentitySystemPromptAppend();
  const memText = (readIdentityFileText("MEMORY.md") ?? "").trim();
  const pendingCount = listPendingWrites().filter((w) => w.status === "pending").length;
  const threadCount = readActiveOpenThreads().length;
  return [
    `**Identity & Memory** (${identity.totalBytes} bytes · ~${identity.totalTokens} cached tok · open threads: ${threadCount} · pending writes: ${pendingCount})`,
    memText
      ? `\`\`\`markdown\n${memText.slice(0, 1600)}\n\`\`\``
      : "_MEMORY.md is currently empty._",
    "",
    "_Commands: `/remember <fact>` · `/memory timeline` · `/memory digest` · `/memory dream` · `/memory audit` · `/memory threads` · `/memory undo` · `/memory soul`_",
  ].join("\n");
}

export function handleSkillsSubcommand(arg: string, cwd: string): string {
  const sub = arg.trim().toLowerCase() || "list";
  if (sub === "audit" || sub === "lint") {
    const dirs = discoverSkillDirectories(cwd);
    if (dirs.length === 0) return "No local skill directories found.";
    if (sub === "audit") {
      const results = dirs.map((d) => auditSkill(d.dir));
      const flagged = results.filter((r) => r.findings.length > 0);
      if (flagged.length === 0) {
        return `✓ Audited ${results.length} skill(s) — 0 security findings.`;
      }
      return [
        `**Skill Security Audit** (${flagged.length}/${results.length} flagged)`,
        ...flagged
          .slice(0, 10)
          .map(
            (r) =>
              `- \`${r.name}\` [${r.grade}]: ${r.findings.length} finding(s) (${r.findings[0]?.severity}: ${r.findings[0]?.message})`,
          ),
      ].join("\n");
    }
    const linted = dirs.map((d) => lintSkill(d.dir));
    const withIssues = linted.filter((r) => r.issues.length > 0);
    if (withIssues.length === 0) {
      return `✓ Linted ${linted.length} skill(s) — all clean.`;
    }
    return [
      `**Skill Lint** (${withIssues.length}/${linted.length} with issues)`,
      ...withIssues
        .slice(0, 10)
        .map((r) => `- \`${r.name}\`: ${r.issues.length} issue(s) (${r.issues[0]?.message})`),
    ].join("\n");
  }

  const discovered = discoverLocalCustomizations(cwd);
  const skillNames = discovered.skills.slice(0, 18).map((s) => `\`${s.name}\``);
  return [
    `**Local Customizations**`,
    `> Skills (${discovered.skills.length}): ${skillNames.join(", ") || "none"}${discovered.skills.length > 18 ? ` (+${discovered.skills.length - 18} more)` : ""}`,
    `> Rules: \`${discovered.rules.length}\` · Agents: \`${discovered.agents.length}\` · Hooks: \`${discovered.hooks.length}\` · MCP: \`${discovered.mcpServers.length}\``,
    "",
    "_Run `/skills audit` for static security scan or `/skills lint` for authoring checks._",
  ].join("\n");
}

export function handleKanbanSubcommand(arg: string, cwd: string): string {
  const store = new KanbanStore();
  try {
    const trimmed = arg.trim();
    const [subRaw, ...rest] = trimmed.split(/\s+/);
    const sub = (subRaw || "list").toLowerCase();
    const value = rest.join(" ").trim();

    if (sub === "add" || sub === "new") {
      if (!value) return "Usage: `/kanban add <task title>`";
      const task = store.createTask({ title: value, cwd });
      return `✓ Added Kanban task \`${task.id.slice(0, 8)}\`: **${task.title}**`;
    }

    if (sub === "done" || sub === "start" || sub === "todo" || sub === "block") {
      if (!value) return `Usage: \`/kanban ${sub} <task-id-prefix>\``;
      const tasks = store.listTasks();
      const match = tasks.find((t) => t.id === value || t.id.startsWith(value));
      if (!match) return `⚠ Kanban task not found: \`${value}\``;
      const statusMap: Record<string, KanbanStatus> = {
        done: "done",
        start: "in_progress",
        todo: "todo",
        block: "blocked",
      };
      store.updateStatus(match.id, statusMap[sub]!);
      return `✓ Updated \`${match.id.slice(0, 8)}\` (**${match.title}**) → \`${statusMap[sub]}\``;
    }

    const tasks = store.listTasks();
    if (tasks.length === 0) {
      return "📋 Kanban board is empty.\nAdd a task with `/kanban add <title>`.";
    }
    const icons: Record<string, string> = {
      todo: "○",
      in_progress: "◐",
      done: "●",
      blocked: "✖",
    };
    return [
      `**Kanban Board (${tasks.length})**`,
      ...tasks
        .slice(0, 15)
        .map((t) => `- ${icons[t.status] ?? "•"} \`${t.id.slice(0, 8)}\` [${t.status}] ${t.title}`),
      "",
      "_Commands: `/kanban add <title>` · `/kanban start|done <id>`_",
    ].join("\n");
  } finally {
    store.close();
  }
}

export function handleRollbackSubcommand(arg: string, cwd: string): string {
  const trimmed = arg.trim();
  const list = listCheckpoints(cwd);
  if (!trimmed || trimmed.toLowerCase() === "list") {
    if (list.length === 0) {
      return `No shadow-git checkpoints saved for \`${cwd}\` yet.`;
    }
    return [
      `**Shadow-Git Checkpoints (${list.length})**`,
      ...list
        .slice(0, 10)
        .map((c) => `- \`${c.id.slice(0, 8)}\` · ${c.label || "checkpoint"} (${c.createdAt.slice(0, 16).replace("T", " ")})`),
      "",
      "_Restore one with `/rollback <id>`._",
    ].join("\n");
  }

  const target =
    trimmed.toLowerCase() === "latest" || trimmed.toLowerCase() === "last"
      ? list[0]
      : list.find((c) => c.id === trimmed || c.id.startsWith(trimmed));
  if (!target) {
    return `⚠ Checkpoint not found: \`${trimmed}\`. Run \`/rollback list\` to see available IDs.`;
  }
  const res = rollbackToCheckpoint(cwd, target.id);
  return res.ok
    ? `✓ Rolled back to checkpoint \`${target.id.slice(0, 8)}\`${res.label ? ` (${res.label})` : ""}.`
    : `⚠ Rollback failed: ${res.error ?? "unknown error"}`;
}

export function formatInsightsSummary(): string {
  const db = new SessionIndexDb();
  try {
    db.syncAllSources({ maxFilesPerSource: 40 });
    const ins = db.computeInsights();
    const bySrc = Object.entries(ins.bySource)
      .filter(([, count]) => count > 0)
      .map(([k, v]) => `${k}: ${v}`)
      .join(" · ");
    const topTools = ins.topTools
      .slice(0, 5)
      .map((t) => `\`${t.name}\` (${t.count})`)
      .join(", ");
    return [
      "**Session Insights (SQLite FTS5)**",
      `> Indexed sessions: \`${ins.totalSessions}\` (${bySrc || "none"}) · Messages: \`${ins.totalMessages}\``,
      `> Tokens: \`${fmtTokens(ins.tokens.input)}\` in / \`${fmtTokens(ins.tokens.output)}\` out · Cache hit: \`${Math.round(ins.tokens.cacheHitPct)}%\``,
      `> Pools: Gemini \`${ins.poolBreakdown.gemini.sessions}\` · Claude/GPT \`${ins.poolBreakdown.thirdParty.sessions}\``,
      topTools ? `> Top tools: ${topTools}` : "",
    ]
      .filter(Boolean)
      .join("\n");
  } catch (err) {
    return `⚠ Insights unavailable: ${err instanceof Error ? err.message : String(err)}`;
  } finally {
    db.close();
  }
}

export async function formatVerifySummary(cwd: string, customCmd?: string): Promise<string> {
  const report = await runVerifySuite(cwd, customCmd);
  const lines = [
    `${report.ok ? "✓" : "✖"} **Verification ${report.ok ? "Passed" : "Failed"}** (${(report.totalDurationMs / 1000).toFixed(1)}s · \`${report.cwd}\`)`,
    ...report.steps.map(
      (s) =>
        `- ${s.ok ? "✓" : "✖"} \`${s.name}\` (${(s.durationMs / 1000).toFixed(1)}s)${!s.ok && s.outputTail ? `\n  \`\`\`\n  ${s.outputTail.slice(0, 350)}\n  \`\`\`` : ""}`,
    ),
  ];
  return lines.join("\n");
}
