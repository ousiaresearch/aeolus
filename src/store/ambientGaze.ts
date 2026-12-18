import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statfsSync } from "node:fs";
import { cpus, freemem, loadavg, totalmem } from "node:os";
import { join } from "node:path";
import { writeTextAtomic } from "../setup/configBackup.js";
import { AEOLUS_DIR } from "./discovery.js";
import { inspectProjectWorkspace, loadProjects } from "./projects.js";
import { loadWatchProbes } from "./watchProbes.js";

export const AMBIENT_GAZE_FILE_NAME = "ambient-gaze.json";
export const MAX_AMBIENT_DELTA_CHARS = 360;
export const MAX_AMBIENT_DELTA_LINES = 4;

export interface AmbientProjectSignal {
  name: string;
  path: string;
  branch?: string;
  dirtyCount: number;
  ahead?: number;
  behind?: number;
}

export interface AmbientWatchSignal {
  name: string;
  status: "ok" | "failing" | "unknown";
  lastDetail?: string;
}

export interface AmbientHostSignal {
  loadPerCpu: number;
  memFreePct: number;
  diskUsedPct: number | null;
  warnings: string[];
}

export interface AmbientGazeSnapshot {
  capturedAt: string;
  projects: AmbientProjectSignal[];
  failingWatches: AmbientWatchSignal[];
  host: AmbientHostSignal;
  notableLines: string[];
  fingerprint: string;
}

export interface AmbientGazeFile {
  version: 1;
  enabled: boolean;
  intervalMinutes: number;
  lastScanAt?: string;
  lastFingerprint?: string;
  lastInjectedFingerprint?: string;
  lastInjectedAt?: string;
  /** Currently open per-signal episode keys; closed automatically when signals recover so recurrences reappear once. */
  activeEpisodeKeys?: string[];
  pendingDelta?: string | null;
  lastSnapshot?: AmbientGazeSnapshot;
}

export interface AmbientGazeCollectors {
  collectProjects?: (dir: string) => AmbientProjectSignal[];
  collectFailingWatches?: (dir: string) => AmbientWatchSignal[];
  collectHost?: (dir: string) => AmbientHostSignal;
}

export function getAmbientGazePath(dir = AEOLUS_DIR): string {
  return join(dir, AMBIENT_GAZE_FILE_NAME);
}

function defaultGazeFile(): AmbientGazeFile {
  return {
    version: 1,
    enabled: true,
    intervalMinutes: 5,
    pendingDelta: null,
  };
}

export function loadAmbientGaze(dir = AEOLUS_DIR): AmbientGazeFile {
  const path = getAmbientGazePath(dir);
  if (!existsSync(path)) return defaultGazeFile();
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as Partial<AmbientGazeFile>;
    return {
      version: 1,
      enabled: typeof raw.enabled === "boolean" ? raw.enabled : true,
      intervalMinutes:
        typeof raw.intervalMinutes === "number" && raw.intervalMinutes >= 1 && raw.intervalMinutes <= 120
          ? Math.floor(raw.intervalMinutes)
          : 5,
      lastScanAt: typeof raw.lastScanAt === "string" ? raw.lastScanAt : undefined,
      lastFingerprint: typeof raw.lastFingerprint === "string" ? raw.lastFingerprint : undefined,
      lastInjectedFingerprint:
        typeof raw.lastInjectedFingerprint === "string" ? raw.lastInjectedFingerprint : undefined,
      lastInjectedAt: typeof raw.lastInjectedAt === "string" ? raw.lastInjectedAt : undefined,
      activeEpisodeKeys: Array.isArray(raw.activeEpisodeKeys)
        ? raw.activeEpisodeKeys.filter((k): k is string => typeof k === "string")
        : undefined,
      pendingDelta: typeof raw.pendingDelta === "string" ? raw.pendingDelta : null,
      lastSnapshot: raw.lastSnapshot,
    };
  } catch {
    return defaultGazeFile();
  }
}

export function saveAmbientGaze(file: AmbientGazeFile, dir = AEOLUS_DIR): AmbientGazeFile {
  mkdirSync(dir, { recursive: true });
  writeTextAtomic(getAmbientGazePath(dir), `${JSON.stringify(file, null, 2)}\n`);
  return file;
}

function readGitAheadBehind(repoPath: string): { ahead?: number; behind?: number } {
  try {
    const out = spawnSync("git", ["-C", repoPath, "rev-list", "--left-right", "--count", "@{u}...HEAD"], {
      encoding: "utf8",
      timeout: 2000,
    });
    if (out.status !== 0) return {};
    const parts = (out.stdout ?? "").trim().split(/\s+/);
    if (parts.length === 2) {
      const behind = Number.parseInt(parts[0]!, 10);
      const ahead = Number.parseInt(parts[1]!, 10);
      return {
        ...(Number.isFinite(ahead) ? { ahead } : {}),
        ...(Number.isFinite(behind) ? { behind } : {}),
      };
    }
  } catch {
    // no upstream configured or git unavailable
  }
  return {};
}

export function collectRegisteredProjects(dir = AEOLUS_DIR): AmbientProjectSignal[] {
  const bookmarks = loadProjects(dir);
  const results: AmbientProjectSignal[] = [];
  for (const bm of bookmarks) {
    const insp = inspectProjectWorkspace(bm.path);
    if (!insp.exists) continue;
    const ab = insp.gitBranch ? readGitAheadBehind(bm.path) : {};
    results.push({
      name: bm.name,
      path: bm.path,
      ...(insp.gitBranch ? { branch: insp.gitBranch } : {}),
      dirtyCount: insp.dirtyCount ?? 0,
      ...(ab.ahead ? { ahead: ab.ahead } : {}),
      ...(ab.behind ? { behind: ab.behind } : {}),
    });
  }
  return results;
}

export function collectFailingWatchProbes(dir = AEOLUS_DIR): AmbientWatchSignal[] {
  const probes = loadWatchProbes(dir);
  return probes
    .filter((p) => p.enabled && p.status === "failing")
    .map((p) => ({
      name: p.name,
      status: p.status,
      lastDetail: p.lastSummary,
    }));
}

export function collectHostHealth(dir = AEOLUS_DIR): AmbientHostSignal {
  const cpuCount = Math.max(1, cpus().length);
  const load1 = loadavg()[0] ?? 0;
  const loadPerCpu = Number((load1 / cpuCount).toFixed(2));
  const total = Math.max(1, totalmem());
  const memFreePct = Math.round((freemem() / total) * 100);

  let diskUsedPct: number | null = null;
  try {
    const target = existsSync(dir) ? dir : "/";
    const fsStats = statfsSync(target);
    if (fsStats.blocks > 0) {
      const free = fsStats.bavail ?? fsStats.bfree;
      diskUsedPct = Math.round(((fsStats.blocks - free) / fsStats.blocks) * 100);
    }
  } catch {
    diskUsedPct = null;
  }

  const warnings: string[] = [];
  if (diskUsedPct !== null && diskUsedPct >= 85) {
    warnings.push(`disk ${diskUsedPct}% used`);
  }
  if (memFreePct <= 10) {
    warnings.push(`mem ${memFreePct}% free`);
  }
  if (loadPerCpu >= 2.0) {
    warnings.push(`load ${loadPerCpu}x CPU`);
  }

  return { loadPerCpu, memFreePct, diskUsedPct, warnings };
}

function buildNotableLines(
  projects: AmbientProjectSignal[],
  failingWatches: AmbientWatchSignal[],
  host: AmbientHostSignal,
): string[] {
  const lines: string[] = [];
  for (const w of failingWatches) {
    const detail = w.lastDetail ? ` (${w.lastDetail.slice(0, 60)})` : "";
    lines.push(`watch/${w.name}: FAILING${detail}`);
  }
  for (const warn of host.warnings) {
    lines.push(`host: ${warn}`);
  }
  for (const p of projects) {
    const flags: string[] = [];
    if (p.dirtyCount > 0) flags.push(`${p.dirtyCount} dirty`);
    if (p.ahead && p.ahead > 0) flags.push(`↑${p.ahead}`);
    if (p.behind && p.behind > 0) flags.push(`↓${p.behind}`);
    if (flags.length > 0) {
      const br = p.branch ? ` (${p.branch})` : "";
      lines.push(`project/${p.name}${br}: ${flags.join(", ")}`);
    }
  }
  return lines;
}

function computeSnapshotFingerprint(
  projects: AmbientProjectSignal[],
  failingWatches: AmbientWatchSignal[],
  host: AmbientHostSignal,
): string {
  const canonical = JSON.stringify({
    projects: projects.map((p) => ({
      n: p.name,
      b: p.branch ?? "",
      d: p.dirtyCount,
      a: p.ahead ?? 0,
      bh: p.behind ?? 0,
    })),
    watches: failingWatches.map((w) => ({ n: w.name, s: w.status, d: (w.lastDetail ?? "").slice(0, 60) })),
    hostWarnings: host.warnings,
  });
  return createHash("sha256").update(canonical).digest("hex").slice(0, 16);
}

function formatCompactDeltaLines(lines: string[]): string | null {
  if (lines.length === 0) return null;
  const kept: string[] = [];
  let chars = 0;
  for (const line of lines.slice(0, MAX_AMBIENT_DELTA_LINES)) {
    const bullet = `- ${line}`;
    if (chars + bullet.length + 1 > MAX_AMBIENT_DELTA_CHARS && kept.length > 0) break;
    kept.push(bullet);
    chars += bullet.length + 1;
  }
  if (kept.length === 0) return null;
  return `<AMBIENT_DELTA>\nWorkbench state changed (explicitly watched scope):\n${kept.join("\n")}\n</AMBIENT_DELTA>`;
}

export interface AmbientGazeTickResult {
  ran: boolean;
  changed: boolean;
  snapshot?: AmbientGazeSnapshot;
  pendingDelta: string | null;
  reason: string;
}

/**
 * Runs a zero-token workbench gaze scan across explicitly registered `/projects`,
 * active `/watch` probes, and local host health thresholds.
 */
export function tickAmbientGaze(opts?: {
  dir?: string;
  now?: Date;
  force?: boolean;
  estopActive?: boolean;
  collectors?: AmbientGazeCollectors;
}): AmbientGazeTickResult {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const now = opts?.now ?? new Date();
  const file = loadAmbientGaze(dir);

  if (opts?.estopActive && !opts?.force) {
    return { ran: false, changed: false, pendingDelta: file.pendingDelta ?? null, reason: "ESTOP active" };
  }
  if (!file.enabled && !opts?.force) {
    return { ran: false, changed: false, pendingDelta: null, reason: "Ambient gaze disabled" };
  }
  if (!opts?.force && file.lastScanAt) {
    const elapsedMin = (now.getTime() - Date.parse(file.lastScanAt)) / 60_000;
    if (Number.isFinite(elapsedMin) && elapsedMin < file.intervalMinutes) {
      return {
        ran: false,
        changed: false,
        pendingDelta: file.pendingDelta ?? null,
        reason: `Scanned ${Math.floor(elapsedMin)}m ago (interval ${file.intervalMinutes}m)`,
      };
    }
  }

  const projects = (opts?.collectors?.collectProjects ?? collectRegisteredProjects)(dir);
  const failingWatches = (opts?.collectors?.collectFailingWatches ?? collectFailingWatchProbes)(dir);
  const host = (opts?.collectors?.collectHost ?? collectHostHealth)(dir);
  const notableLines = buildNotableLines(projects, failingWatches, host);
  const fingerprint = computeSnapshotFingerprint(projects, failingWatches, host);

  const snapshot: AmbientGazeSnapshot = {
    capturedAt: now.toISOString(),
    projects,
    failingWatches,
    host,
    notableLines,
    fingerprint,
  };

  const prevFp = file.lastFingerprint;
  const changed = prevFp !== fingerprint;

  const currentEpisodeKeys = notableLines.map((line) => line.trim());
  const prevEpisodes = new Set(file.activeEpisodeKeys ?? []);
  const hasNewEpisode = currentEpisodeKeys.some((k) => !prevEpisodes.has(k));

  let nextPending = file.pendingDelta ?? null;
  let nextLastInjectedFingerprint = file.lastInjectedFingerprint;
  if (notableLines.length === 0) {
    // Baseline clean — close healthy incidents and reset episode keys so future recurrences reappear once
    nextPending = null;
    nextLastInjectedFingerprint = undefined;
  } else if (hasNewEpisode || fingerprint !== file.lastInjectedFingerprint) {
    nextPending = formatCompactDeltaLines(notableLines);
  }

  const updated: AmbientGazeFile = {
    ...file,
    lastScanAt: now.toISOString(),
    lastFingerprint: fingerprint,
    lastInjectedFingerprint: nextLastInjectedFingerprint,
    activeEpisodeKeys: currentEpisodeKeys,
    pendingDelta: nextPending,
    lastSnapshot: snapshot,
  };
  saveAmbientGaze(updated, dir);

  return {
    ran: true,
    changed,
    snapshot,
    pendingDelta: nextPending,
    reason: notableLines.length > 0 ? `${notableLines.length} notable signal(s)` : "All watched targets clean",
  };
}

/**
 * One-shot consumption of a pending `<AMBIENT_DELTA>` block for prompt injection.
 * Returns null (0 tokens) when disabled, clean, or unchanged since last injection.
 */
export function consumeAmbientGazeDelta(dir = AEOLUS_DIR, now = new Date()): string | null {
  const path = getAmbientGazePath(dir);
  if (!existsSync(path)) return null;
  const file = loadAmbientGaze(dir);
  if (!file.enabled || !file.pendingDelta) return null;
  const delta = file.pendingDelta;
  file.pendingDelta = null;
  file.lastInjectedFingerprint = file.lastFingerprint;
  file.lastInjectedAt = now.toISOString();
  saveAmbientGaze(file, dir);
  return delta;
}

export function formatAmbientGazeStatus(dir = AEOLUS_DIR): string {
  const file = loadAmbientGaze(dir);
  const snap = file.lastSnapshot;
  const lines = [
    `◈ **Ambient Workbench Gaze** — ${file.enabled ? "ON" : "OFF"} _(every ${file.intervalMinutes}m · explicit \`/projects\` + \`/watch\` + host health)_`,
  ];
  if (!snap) {
    lines.push("No scan recorded yet. Run `/gaze now` to capture a live workbench snapshot.");
    return lines.join("\n");
  }
  lines.push(
    `- Watched projects: ${snap.projects.length} · Failing watches: ${snap.failingWatches.length} · Host: load ${snap.host.loadPerCpu}x, mem ${snap.host.memFreePct}% free${snap.host.diskUsedPct !== null ? `, disk ${snap.host.diskUsedPct}% used` : ""}`,
  );
  if (snap.notableLines.length > 0) {
    lines.push("- Current signals:");
    for (const s of snap.notableLines.slice(0, 6)) lines.push(`  • ${s}`);
  } else {
    lines.push("- Signals: all clear _(0 tokens injected on calm turns)_");
  }
  lines.push(`- Pending delta: ${file.pendingDelta ? "queued for next turn" : "none"}`);
  lines.push("_Commands: `/gaze now` · `/gaze on|off` · `/gaze interval <min>` · `/gaze reset`_");
  return lines.join("\n");
}

export function applyGazeCommand(
  argsText: string,
  opts?: { dir?: string; now?: Date; collectors?: AmbientGazeCollectors },
): { ok: boolean; message: string } {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const now = opts?.now ?? new Date();
  const tokens = argsText.trim().split(/\s+/).filter(Boolean);
  const sub = (tokens[0] ?? "status").toLowerCase();

  if (sub === "status" || sub === "show") {
    return { ok: true, message: formatAmbientGazeStatus(dir) };
  }
  if (sub === "on" || sub === "enable") {
    const file = loadAmbientGaze(dir);
    file.enabled = true;
    saveAmbientGaze(file, dir);
    tickAmbientGaze({ dir, now, force: true, collectors: opts?.collectors });
    return { ok: true, message: `◈ Ambient Workbench Gaze **enabled**.\n${formatAmbientGazeStatus(dir)}` };
  }
  if (sub === "off" || sub === "disable") {
    const file = loadAmbientGaze(dir);
    file.enabled = false;
    file.pendingDelta = null;
    saveAmbientGaze(file, dir);
    return { ok: true, message: "◈ Ambient Workbench Gaze **disabled** (0 background scans, 0 prompt deltas)." };
  }
  if (sub === "now" || sub === "scan" || sub === "refresh") {
    const res = tickAmbientGaze({ dir, now, force: true, collectors: opts?.collectors });
    return {
      ok: true,
      message: `◈ Scanned workbench (${res.reason}).\n${formatAmbientGazeStatus(dir)}`,
    };
  }
  if (sub === "reset") {
    const file = loadAmbientGaze(dir);
    file.lastFingerprint = undefined;
    file.lastInjectedFingerprint = undefined;
    file.pendingDelta = null;
    saveAmbientGaze(file, dir);
    return { ok: true, message: "◈ Cleared Ambient Gaze diff baseline — next scan will re-evaluate fresh." };
  }
  if (sub === "interval") {
    const mins = Number.parseInt(tokens[1] ?? "", 10);
    if (!Number.isFinite(mins) || mins < 1 || mins > 120) {
      return { ok: false, message: "Usage: `/gaze interval <1-120>` (minutes)" };
    }
    const file = loadAmbientGaze(dir);
    file.intervalMinutes = mins;
    saveAmbientGaze(file, dir);
    return { ok: true, message: `◈ Ambient Gaze scan interval set to every **${mins}m**.` };
  }
  return {
    ok: false,
    message: "Usage: `/gaze [status | now | on | off | interval <min> | reset]`",
  };
}
