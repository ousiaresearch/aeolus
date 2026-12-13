import {
  existsSync,
  mkdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { defaultCommandRunner, type CommandRunner } from "../setup/preflight.js";
import { AGY_TUI_DIR } from "../store/discovery.js";
import {
  clearRemoteDaemonState,
  isProcessAlive,
  loadRemoteConfig,
  readRemoteDaemonState,
  REMOTE_DAEMON_PID_PATH,
  REMOTE_DAEMON_STATE_PATH,
  REMOTE_LOGS_DIR,
  saveRemoteConfig,
  type RemoteDaemonState,
} from "./remoteConfig.js";
import { resolveExecutable, type TunnelMode } from "./tunnel.js";

export const LAUNCHD_LABEL = "com.agy-tui.remote";
export const LAUNCHD_PLIST_PATH = join(
  homedir(),
  "Library",
  "LaunchAgents",
  `${LAUNCHD_LABEL}.plist`,
);
export const REMOTE_STDOUT_LOG = join(REMOTE_LOGS_DIR, "remote.log");
export const REMOTE_STDERR_LOG = join(REMOTE_LOGS_DIR, "remote.err.log");

const DEFAULT_REPO_ROOT = resolve(dirname(import.meta.path), "../..");

function xmlEscape(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export interface LaunchdPlistOptions {
  label?: string;
  bunBin: string;
  entryScript: string;
  cwd: string;
  port: number;
  host: string;
  tunnelMode: TunnelMode;
  withWeb: boolean;
  withTelegram: boolean;
  homeDir?: string;
  stdoutLog?: string;
  stderrLog?: string;
  extraPathDirs?: string[];
}

/**
 * Generates a macOS `launchd` LaunchAgent plist that keeps the Antigravity Remote Hub
 * (Telegram Bot Gateway + Mobile Web Companion PWA + Cellular HTTPS Tunnel) running
 * silently in the background across terminal closes and sleep/wake cycles.
 */
export function buildLaunchdPlistXml(opts: LaunchdPlistOptions): string {
  const label = opts.label ?? LAUNCHD_LABEL;
  const home = opts.homeDir ?? homedir();
  const stdoutLog = opts.stdoutLog ?? REMOTE_STDOUT_LOG;
  const stderrLog = opts.stderrLog ?? REMOTE_STDERR_LOG;

  const args: string[] = [
    opts.bunBin,
    "run",
    opts.entryScript,
    opts.withWeb ? "remote" : "gateway",
    "--daemon-child",
    "--no-qr",
    "--cwd",
    opts.cwd,
    "--port",
    String(opts.port),
    "--host",
    opts.host,
    "--tunnel",
    opts.tunnelMode,
  ];
  if (opts.withWeb && opts.withTelegram) args.push("--telegram");
  if (!opts.withWeb && opts.withTelegram) {
    // gateway subcommand already enables telegram
  }

  // Ensure launchd's minimal environment can always locate `agy`, `bun`, `cloudflared`, `tailscale`, `git`
  const pathParts = Array.from(
    new Set([
      join(home, ".local", "bin"),
      join(home, ".bun", "bin"),
      "/opt/homebrew/bin",
      "/opt/homebrew/sbin",
      "/usr/local/bin",
      "/usr/bin",
      "/bin",
      "/usr/sbin",
      "/sbin",
      ...(opts.extraPathDirs ?? []),
    ]),
  ).join(":");

  const argsXml = args.map((a) => `      <string>${xmlEscape(a)}</string>`).join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
  <dict>
    <key>Label</key>
    <string>${xmlEscape(label)}</string>
    <key>ProgramArguments</key>
    <array>
${argsXml}
    </array>
    <key>WorkingDirectory</key>
    <string>${xmlEscape(opts.cwd)}</string>
    <key>EnvironmentVariables</key>
    <dict>
      <key>HOME</key>
      <string>${xmlEscape(home)}</string>
      <key>PATH</key>
      <string>${xmlEscape(pathParts)}</string>
    </dict>
    <key>RunAtLoad</key>
    <true/>
    <key>LimitLoadToSessionType</key>
    <array>
      <string>Aqua</string>
      <string>Background</string>
    </array>
    <key>KeepAlive</key>
    <dict>
      <key>SuccessfulExit</key>
      <false/>
    </dict>
    <key>ThrottleInterval</key>
    <integer>15</integer>
    <key>ExitTimeOut</key>
    <integer>60</integer>
    <key>SoftResourceLimits</key>
    <dict>
      <key>NumberOfFiles</key>
      <integer>4096</integer>
    </dict>
    <key>StandardOutPath</key>
    <string>${xmlEscape(stdoutLog)}</string>
    <key>StandardErrorPath</key>
    <string>${xmlEscape(stderrLog)}</string>
  </dict>
</plist>
`;
}

// ── Single-Instance PID Lockfile (prevents Telegram 409 getUpdates conflicts!) ──

export function acquireDaemonPidLock(
  pidPath = REMOTE_DAEMON_PID_PATH,
  pid = process.pid,
): { ok: boolean; existingPid?: number } {
  if (existsSync(pidPath)) {
    try {
      const existing = Number.parseInt(readFileSync(pidPath, "utf8").trim(), 10);
      if (existing && existing !== pid && isProcessAlive(existing)) {
        return { ok: false, existingPid: existing };
      }
    } catch {
      // stale or unreadable lockfile — reclaim cleanly
    }
  }
  mkdirSync(dirname(pidPath), { recursive: true });
  writeFileSync(pidPath, `${pid}\n`, "utf8");
  return { ok: true };
}

export function releaseDaemonPidLock(
  pidPath = REMOTE_DAEMON_PID_PATH,
  pid = process.pid,
): void {
  if (!existsSync(pidPath)) return;
  try {
    const existing = Number.parseInt(readFileSync(pidPath, "utf8").trim(), 10);
    if (!existing || existing === pid) {
      unlinkSync(pidPath);
    }
  } catch {
    // ignore
  }
}

export interface DaemonStatusReport {
  plistInstalled: boolean;
  plistPath: string;
  launchdLoaded: boolean;
  running: boolean;
  pid: number | null;
  state: (RemoteDaemonState & { alive: boolean }) | null;
  stdoutLog: string;
  stderrLog: string;
}

function getLaunchdDomain(): string {
  const uid = typeof process.getuid === "function" ? process.getuid() : 501;
  return `gui/${uid}`;
}

export async function getDaemonStatus(
  opts?: {
    plistPath?: string;
    statePath?: string;
    label?: string;
    runCommand?: CommandRunner;
  },
): Promise<DaemonStatusReport> {
  const plistPath = opts?.plistPath ?? LAUNCHD_PLIST_PATH;
  const statePath = opts?.statePath ?? REMOTE_DAEMON_STATE_PATH;
  const label = opts?.label ?? LAUNCHD_LABEL;
  const run = opts?.runCommand ?? defaultCommandRunner;

  const plistInstalled = existsSync(plistPath);
  const state = readRemoteDaemonState(statePath);

  let launchdLoaded = false;
  if (process.platform === "darwin") {
    const res = await run(["/bin/launchctl", "print", `${getLaunchdDomain()}/${label}`]);
    launchdLoaded = res.exitCode === 0;
  }

  const running = Boolean(state?.alive);
  return {
    plistInstalled,
    plistPath,
    launchdLoaded,
    running,
    pid: running ? state!.pid : null,
    state,
    stdoutLog: REMOTE_STDOUT_LOG,
    stderrLog: REMOTE_STDERR_LOG,
  };
}

export async function installAndStartDaemon(opts: {
  cwd: string;
  port?: number;
  host?: string;
  tunnelMode?: TunnelMode;
  withWeb?: boolean;
  withTelegram?: boolean;
  repoRoot?: string;
  plistPath?: string;
  runCommand?: CommandRunner;
}): Promise<{ ok: boolean; message: string; plistPath: string }> {
  const cfg = loadRemoteConfig();
  const port = opts.port ?? cfg.webPort;
  const tunnelMode = opts.tunnelMode ?? cfg.tunnelMode ?? "auto";
  // Harden tunneled daemons to loopback by default unless an explicit host override is provided
  const host = opts.host ?? (tunnelMode === "none" ? cfg.webHost || "0.0.0.0" : "127.0.0.1");
  const withWeb = opts.withWeb ?? true;
  const withTelegram = opts.withTelegram ?? true;
  const repoRoot = opts.repoRoot ?? DEFAULT_REPO_ROOT;
  const plistPath = opts.plistPath ?? LAUNCHD_PLIST_PATH;
  const run = opts.runCommand ?? defaultCommandRunner;

  saveRemoteConfig({
    webPort: port,
    webHost: host,
    tunnelMode,
    daemonCwd: opts.cwd,
  });

  const bunBin =
    resolveExecutable([
      process.execPath,
      "/opt/homebrew/bin/bun",
      join(homedir(), ".bun", "bin", "bun"),
      "bun",
    ]) ?? process.execPath;
  const entryScript = join(repoRoot, "src", "index.tsx");

  mkdirSync(REMOTE_LOGS_DIR, { recursive: true });
  mkdirSync(dirname(plistPath), { recursive: true });

  const xml = buildLaunchdPlistXml({
    bunBin,
    entryScript,
    cwd: opts.cwd,
    port,
    host,
    tunnelMode,
    withWeb,
    withTelegram,
  });
  writeFileSync(plistPath, xml, "utf8");

  if (process.platform !== "darwin") {
    return {
      ok: true,
      message: `Wrote service definition to ${plistPath} (non-macOS: run \`agy-tui remote --telegram\` via systemd/tmux)`,
      plistPath,
    };
  }

  const domain = getLaunchdDomain();
  // Cleanly unload any existing instance first so plist edits take effect
  await run(["/bin/launchctl", "bootout", `${domain}/${LAUNCHD_LABEL}`]);

  const boot = await run(["/bin/launchctl", "bootstrap", domain, plistPath]);
  if (boot.exitCode !== 0) {
    // Fallback to legacy launchctl load if bootstrap refused
    const legacy = await run(["/bin/launchctl", "load", "-w", plistPath]);
    if (legacy.exitCode !== 0) {
      const err = (boot.stderr || legacy.stderr || "launchctl failed").split("\n")[0];
      return { ok: false, message: `Installed plist at ${plistPath} but launchctl failed: ${err}`, plistPath };
    }
  }
  await run(["/bin/launchctl", "kickstart", "-k", `${domain}/${LAUNCHD_LABEL}`]);

  return {
    ok: true,
    message: `Installed & started background daemon (${LAUNCHD_LABEL}) — runs on login & survives terminal close`,
    plistPath,
  };
}

export async function stopDaemon(opts?: {
  plistPath?: string;
  statePath?: string;
  pidPath?: string;
  runCommand?: CommandRunner;
}): Promise<{ ok: boolean; message: string }> {
  const plistPath = opts?.plistPath ?? LAUNCHD_PLIST_PATH;
  const statePath = opts?.statePath ?? REMOTE_DAEMON_STATE_PATH;
  const pidPath = opts?.pidPath ?? REMOTE_DAEMON_PID_PATH;
  const run = opts?.runCommand ?? defaultCommandRunner;

  let stoppedSomething = false;
  if (process.platform === "darwin" && existsSync(plistPath)) {
    const res = await run(["/bin/launchctl", "bootout", `${getLaunchdDomain()}/${LAUNCHD_LABEL}`]);
    if (res.exitCode === 0) stoppedSomething = true;
  }

  // Also stop any detached/foreground PID still recorded
  const state = readRemoteDaemonState(statePath);
  if (state?.alive && state.pid !== process.pid) {
    try {
      process.kill(state.pid, "SIGTERM");
      stoppedSomething = true;
    } catch {
      // ignore
    }
  }
  clearRemoteDaemonState(statePath);
  if (existsSync(pidPath)) {
    try {
      unlinkSync(pidPath);
    } catch {
      // ignore
    }
  }

  return {
    ok: true,
    message: stoppedSomething
      ? "Stopped Antigravity Remote background daemon"
      : "Antigravity Remote daemon was not running",
  };
}

export async function uninstallDaemon(opts?: {
  plistPath?: string;
  statePath?: string;
  pidPath?: string;
  runCommand?: CommandRunner;
}): Promise<{ ok: boolean; message: string }> {
  const plistPath = opts?.plistPath ?? LAUNCHD_PLIST_PATH;
  await stopDaemon(opts);
  if (existsSync(plistPath)) {
    try {
      unlinkSync(plistPath);
    } catch (err) {
      return {
        ok: false,
        message: `Failed to remove ${plistPath}: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }
  return { ok: true, message: `Uninstalled launchd service (${plistPath})` };
}

export function readDaemonLogs(lines = 40, logPath = REMOTE_STDOUT_LOG, errPath = REMOTE_STDERR_LOG): string {
  const out: string[] = [];
  for (const [label, file] of [
    ["stdout", logPath],
    ["stderr", errPath],
  ] as const) {
    if (!existsSync(file)) continue;
    try {
      const content = readFileSync(file, "utf8").trim();
      if (!content) continue;
      const tail = content.split("\n").slice(-lines);
      out.push(`── ${label} (${file}) ──`);
      out.push(...tail);
    } catch {
      // ignore
    }
  }
  return out.length > 0
    ? out.join("\n")
    : `No daemon logs yet under ${join(AGY_TUI_DIR, "logs")}.`;
}
