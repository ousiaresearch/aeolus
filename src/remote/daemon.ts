import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  statSync,
  truncateSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { defaultCommandRunner, type CommandRunner } from "../setup/preflight.js";
import { resolveSelfInvocation } from "../runtime/selfBinary.js";
import { AEOLUS_DIR } from "../store/discovery.js";
import { getActiveProfilePaths, resolveProfilePaths } from "../store/profile.js";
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

const ACTIVE_PROFILE_PATHS = getActiveProfilePaths();

export const LAUNCHD_LABEL = ACTIVE_PROFILE_PATHS.launchdLabel;
export const LAUNCHD_PLIST_PATH = ACTIVE_PROFILE_PATHS.launchdPlistPath;
export const SYSTEMD_SERVICE_NAME = ACTIVE_PROFILE_PATHS.systemdServiceName;
export const SYSTEMD_UNIT_PATH = ACTIVE_PROFILE_PATHS.systemdUnitPath;
export const REMOTE_STDOUT_LOG = join(REMOTE_LOGS_DIR, "remote.log");
export const REMOTE_STDERR_LOG = join(REMOTE_LOGS_DIR, "remote.err.log");

export const DEFAULT_LOG_MAX_BYTES = 5 * 1024 * 1024; // 5 MiB per stream
export const DEFAULT_LOG_MAX_FILES = 3; // .1 .. .3 backups (~20 MiB cap per stream)
const TAIL_READ_WINDOW_BYTES = 256 * 1024; // 256 KiB bounded tail read

export interface RotateLogOptions {
  maxBytes?: number;
  maxFiles?: number;
  /**
   * When true, copies `logPath` to `.1` and truncates `logPath` in-place so supervisors
   * holding an open `O_APPEND` file descriptor (`launchd`, `systemd`, detached spawn)
   * keep writing to the active inode from offset 0 without orphaning logs.
   */
  copyTruncate?: boolean;
}

export function rotateLogFile(
  logPath: string,
  opts?: RotateLogOptions,
): { rotated: boolean; previousBytes: number } {
  const maxBytes = Math.max(1024, opts?.maxBytes ?? DEFAULT_LOG_MAX_BYTES);
  const maxFiles = Math.max(1, opts?.maxFiles ?? DEFAULT_LOG_MAX_FILES);
  const copyTruncate = opts?.copyTruncate ?? false;

  if (!existsSync(logPath)) return { rotated: false, previousBytes: 0 };

  let size = 0;
  try {
    size = statSync(logPath).size;
  } catch {
    return { rotated: false, previousBytes: 0 };
  }
  if (size < maxBytes) return { rotated: false, previousBytes: size };

  try {
    // Shift existing backups from highest index downward
    const oldest = `${logPath}.${maxFiles}`;
    if (existsSync(oldest)) {
      try {
        unlinkSync(oldest);
      } catch {
        // ignore
      }
    }
    for (let idx = maxFiles - 1; idx >= 1; idx--) {
      const src = `${logPath}.${idx}`;
      const dst = `${logPath}.${idx + 1}`;
      if (existsSync(src)) {
        try {
          renameSync(src, dst);
        } catch {
          // ignore
        }
      }
    }

    const firstBackup = `${logPath}.1`;
    if (copyTruncate) {
      copyFileSync(logPath, firstBackup);
      truncateSync(logPath, 0);
    } else {
      renameSync(logPath, firstBackup);
    }
    return { rotated: true, previousBytes: size };
  } catch {
    return { rotated: false, previousBytes: size };
  }
}

export function rotateDaemonLogs(opts?: {
  stdoutLog?: string;
  stderrLog?: string;
  maxBytes?: number;
  maxFiles?: number;
  copyTruncate?: boolean;
}): { stdoutRotated: boolean; stderrRotated: boolean } {
  const out = rotateLogFile(opts?.stdoutLog ?? REMOTE_STDOUT_LOG, opts);
  const err = rotateLogFile(opts?.stderrLog ?? REMOTE_STDERR_LOG, opts);
  return { stdoutRotated: out.rotated, stderrRotated: err.rotated };
}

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
  /** Optional named profile (isolates state under ~/.gemini/aeolus/profiles/<profile>/). */
  profile?: string;
  /** Optional explicit AEOLUS_HOME override injected into service environment. */
  aeolusHome?: string;
  /** Optional argv prefix (e.g. `["/usr/local/bin/aeolus"]` for compiled standalone binary). Overrides `bunBin` + `entryScript`. */
  execPrefix?: string[];
  bunBin: string;
  entryScript: string;
  cwd: string;
  port: number;
  host: string;
  tunnelMode: TunnelMode;
  withWeb: boolean;
  withTelegram: boolean;
  withDiscord?: boolean;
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
  const profilePaths = opts.profile
    ? resolveProfilePaths({ profile: opts.profile, homeDir: opts.homeDir })
    : null;
  const label = opts.label ?? profilePaths?.launchdLabel ?? LAUNCHD_LABEL;
  const home = opts.homeDir ?? homedir();
  const stdoutLog = opts.stdoutLog ?? profilePaths?.stdoutLog ?? REMOTE_STDOUT_LOG;
  const stderrLog = opts.stderrLog ?? profilePaths?.stderrLog ?? REMOTE_STDERR_LOG;

  const prefix = opts.execPrefix ?? [opts.bunBin, "run", opts.entryScript];
  const args: string[] = [...prefix];
  if (profilePaths?.profile) {
    args.push("--profile", profilePaths.profile);
  }
  args.push(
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
  );
  if (opts.withWeb && opts.withTelegram) args.push("--telegram");
  if (opts.withDiscord) args.push("--discord");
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
  const envEntries: Array<[string, string]> = [
    ["HOME", home],
    ["PATH", pathParts],
    ["AEOLUS_SUPERVISED_DAEMON", "1"],
  ];
  if (profilePaths?.profile) {
    envEntries.push(["AEOLUS_PROFILE", profilePaths.profile]);
    envEntries.push(["AEOLUS_HOME", opts.aeolusHome ?? profilePaths.aeolusDir]);
  } else if (opts.aeolusHome) {
    envEntries.push(["AEOLUS_HOME", opts.aeolusHome]);
  }
  const envXml = envEntries
    .map(([k, v]) => `      <key>${xmlEscape(k)}</key>\n      <string>${xmlEscape(v)}</string>`)
    .join("\n");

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
${envXml}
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

function systemdQuote(arg: string): string {
  if (/^[a-zA-Z0-9_./:@=-]+$/.test(arg)) return arg;
  return `"${arg.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/**
 * Generates a Linux `systemd --user` service unit (`~/.config/systemd/user/aeolus-remote.service`)
 * for 24/7 VPS hosting (Ubuntu/Debian/etc.) surviving SSH disconnects and reboots with linger enabled.
 */
export function buildSystemdUnitFile(opts: LaunchdPlistOptions): string {
  const profilePaths = opts.profile
    ? resolveProfilePaths({ profile: opts.profile, homeDir: opts.homeDir })
    : null;
  const home = opts.homeDir ?? homedir();
  const stdoutLog = opts.stdoutLog ?? profilePaths?.stdoutLog ?? REMOTE_STDOUT_LOG;
  const stderrLog = opts.stderrLog ?? profilePaths?.stderrLog ?? REMOTE_STDERR_LOG;

  const prefix = opts.execPrefix ?? [opts.bunBin, "run", opts.entryScript];
  const args: string[] = [...prefix];
  if (profilePaths?.profile) {
    args.push("--profile", profilePaths.profile);
  }
  args.push(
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
  );
  if (opts.withWeb && opts.withTelegram) args.push("--telegram");
  if (opts.withDiscord) args.push("--discord");

  const pathParts = Array.from(
    new Set([
      join(home, ".local", "bin"),
      join(home, ".bun", "bin"),
      "/usr/local/bin",
      "/usr/bin",
      "/bin",
      "/usr/sbin",
      "/sbin",
      ...(opts.extraPathDirs ?? []),
    ]),
  ).join(":");

  const execStart = args.map(systemdQuote).join(" ");
  const envLines = [
    `Environment="HOME=${home}"`,
    `Environment="PATH=${pathParts}"`,
    `Environment="AEOLUS_SUPERVISED_DAEMON=1"`,
  ];
  if (profilePaths?.profile) {
    envLines.push(`Environment="AEOLUS_PROFILE=${profilePaths.profile}"`);
    envLines.push(`Environment="AEOLUS_HOME=${opts.aeolusHome ?? profilePaths.aeolusDir}"`);
  } else if (opts.aeolusHome) {
    envLines.push(`Environment="AEOLUS_HOME=${opts.aeolusHome}"`);
  }
  const descSuffix = profilePaths?.profile ? ` [profile: ${profilePaths.profile}]` : "";

  return `[Unit]
Description=Aeolus Remote Hub${descSuffix} (First-Party Antigravity PWA + Tunnel + Telegram)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=${opts.cwd}
${envLines.join("\n")}
ExecStart=${execStart}
Restart=on-failure
RestartSec=10
TimeoutStopSec=60
LimitNOFILE=4096
StandardOutput=append:${stdoutLog}
StandardError=append:${stderrLog}

[Install]
WantedBy=default.target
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
    profile?: string;
    plistPath?: string;
    systemdUnitPath?: string;
    statePath?: string;
    stdoutLog?: string;
    stderrLog?: string;
    label?: string;
    platform?: NodeJS.Platform;
    runCommand?: CommandRunner;
  },
): Promise<DaemonStatusReport> {
  const profilePaths = opts?.profile ? resolveProfilePaths({ profile: opts.profile }) : null;
  const platform = opts?.platform ?? process.platform;
  const servicePath =
    platform === "linux"
      ? (opts?.systemdUnitPath ?? profilePaths?.systemdUnitPath ?? SYSTEMD_UNIT_PATH)
      : (opts?.plistPath ?? profilePaths?.launchdPlistPath ?? LAUNCHD_PLIST_PATH);
  const statePath = opts?.statePath ?? profilePaths?.daemonStatePath ?? REMOTE_DAEMON_STATE_PATH;
  const stdoutLog = opts?.stdoutLog ?? profilePaths?.stdoutLog ?? REMOTE_STDOUT_LOG;
  const stderrLog = opts?.stderrLog ?? profilePaths?.stderrLog ?? REMOTE_STDERR_LOG;
  const label =
    opts?.label ??
    (platform === "linux"
      ? (profilePaths?.systemdServiceName ?? SYSTEMD_SERVICE_NAME)
      : (profilePaths?.launchdLabel ?? LAUNCHD_LABEL));
  const run = opts?.runCommand ?? defaultCommandRunner;

  const plistInstalled = existsSync(servicePath);
  const state = readRemoteDaemonState(statePath);

  let launchdLoaded = false;
  if (platform === "darwin") {
    const res = await run(["/bin/launchctl", "print", `${getLaunchdDomain()}/${label}`]);
    launchdLoaded = res.exitCode === 0;
  } else if (platform === "linux") {
    const res = await run(["systemctl", "--user", "is-active", label]);
    launchdLoaded = res.exitCode === 0 && res.stdout.trim() === "active";
  }

  const running = Boolean(state?.alive);
  return {
    plistInstalled,
    plistPath: servicePath,
    launchdLoaded,
    running,
    pid: running ? state!.pid : null,
    state,
    stdoutLog,
    stderrLog,
  };
}

export async function installAndStartDaemon(opts: {
  cwd: string;
  profile?: string;
  label?: string;
  serviceName?: string;
  port?: number;
  host?: string;
  tunnelMode?: TunnelMode;
  withWeb?: boolean;
  withTelegram?: boolean;
  withDiscord?: boolean;
  repoRoot?: string;
  plistPath?: string;
  systemdUnitPath?: string;
  remoteConfigPath?: string;
  stdoutLog?: string;
  stderrLog?: string;
  platform?: NodeJS.Platform;
  runCommand?: CommandRunner;
}): Promise<{ ok: boolean; message: string; plistPath: string }> {
  const profilePaths = opts.profile ? resolveProfilePaths({ profile: opts.profile }) : null;
  const remoteConfigPath = opts.remoteConfigPath ?? profilePaths?.remoteConfigPath;
  const cfg = loadRemoteConfig(remoteConfigPath);
  const port = opts.port ?? cfg.webPort;
  const tunnelMode = opts.tunnelMode ?? cfg.tunnelMode ?? "auto";
  // Harden tunneled daemons to loopback by default unless an explicit host override is provided
  const host = opts.host ?? (tunnelMode === "none" ? cfg.webHost || "0.0.0.0" : "127.0.0.1");
  const withWeb = opts.withWeb ?? true;
  const withTelegram = opts.withTelegram ?? true;
  const repoRoot = opts.repoRoot ?? DEFAULT_REPO_ROOT;
  const platform = opts.platform ?? process.platform;
  const effectiveProfile = profilePaths?.profile ?? ACTIVE_PROFILE_PATHS.profile;
  const launchdLabel = opts.label ?? profilePaths?.launchdLabel ?? LAUNCHD_LABEL;
  const systemdService = opts.serviceName ?? profilePaths?.systemdServiceName ?? SYSTEMD_SERVICE_NAME;
  const stdoutLog = opts.stdoutLog ?? profilePaths?.stdoutLog ?? REMOTE_STDOUT_LOG;
  const stderrLog = opts.stderrLog ?? profilePaths?.stderrLog ?? REMOTE_STDERR_LOG;
  const plistPath =
    platform === "linux"
      ? (opts.systemdUnitPath ?? profilePaths?.systemdUnitPath ?? SYSTEMD_UNIT_PATH)
      : (opts.plistPath ?? profilePaths?.launchdPlistPath ?? LAUNCHD_PLIST_PATH);
  const run = opts.runCommand ?? defaultCommandRunner;

  saveRemoteConfig(
    {
      webPort: port,
      webHost: host,
      tunnelMode,
      daemonCwd: opts.cwd,
    },
    remoteConfigPath,
  );

  const bunBin =
    resolveExecutable([
      process.execPath,
      "/opt/homebrew/bin/bun",
      join(homedir(), ".bun", "bin", "bun"),
      "/usr/local/bin/bun",
      "bun",
    ]) ?? process.execPath;
  const entryScript = join(repoRoot, "src", "index.tsx");
  const execPrefix = resolveSelfInvocation({ repoRoot, bunBin });

  mkdirSync(dirname(stdoutLog), { recursive: true });
  mkdirSync(dirname(stderrLog), { recursive: true });
  mkdirSync(dirname(plistPath), { recursive: true });
  // Rotate oversized logs before handing off to launchd / systemd
  rotateDaemonLogs({ stdoutLog, stderrLog, copyTruncate: false });

  if (platform === "linux") {
    const unit = buildSystemdUnitFile({
      profile: effectiveProfile,
      aeolusHome: profilePaths?.aeolusDir ?? (effectiveProfile ? AEOLUS_DIR : undefined),
      execPrefix,
      bunBin,
      entryScript,
      cwd: opts.cwd,
      port,
      host,
      tunnelMode,
      withWeb,
      withTelegram,
      withDiscord: opts.withDiscord,
      stdoutLog,
      stderrLog,
    });
    writeFileSync(plistPath, unit, "utf8");

    const reload = await run(["systemctl", "--user", "daemon-reload"]);
    if (reload.exitCode !== 0) {
      const err = (reload.stderr || reload.stdout || "systemctl daemon-reload failed").split("\n")[0];
      return {
        ok: false,
        message: `Wrote systemd unit to ${plistPath} but systemctl failed: ${err}`,
        plistPath,
      };
    }

    const enable = await run(["systemctl", "--user", "enable", "--now", systemdService]);
    if (enable.exitCode !== 0) {
      const err = (enable.stderr || enable.stdout || "systemctl enable failed").split("\n")[0];
      return {
        ok: false,
        message: `Wrote systemd unit to ${plistPath} but systemctl enable failed: ${err}`,
        plistPath,
      };
    }

    // Best-effort enable user linger so the VPS daemon survives SSH logout & reboots
    const user = process.env.USER?.trim();
    let lingerHint = "";
    if (user) {
      const linger = await run(["loginctl", "enable-linger", user]);
      if (linger.exitCode !== 0) {
        lingerHint = ` (tip: run \`sudo loginctl enable-linger ${user}\` so it persists after SSH logout)`;
      }
    }

    return {
      ok: true,
      message: `Installed & started systemd user daemon (${systemdService})${lingerHint}`,
      plistPath,
    };
  }

  const xml = buildLaunchdPlistXml({
    label: launchdLabel,
    profile: effectiveProfile,
    aeolusHome: profilePaths?.aeolusDir ?? (effectiveProfile ? AEOLUS_DIR : undefined),
    execPrefix,
    bunBin,
    entryScript,
    cwd: opts.cwd,
    port,
    host,
    tunnelMode,
    withWeb,
    withTelegram,
    stdoutLog,
    stderrLog,
  });
  writeFileSync(plistPath, xml, "utf8");

  if (platform !== "darwin") {
    return {
      ok: true,
      message: `Wrote service definition to ${plistPath} (unsupported supervisor platform: run \`aeolus remote --telegram\` via tmux)`,
      plistPath,
    };
  }

  const domain = getLaunchdDomain();
  // Cleanly unload any existing instance first so plist edits take effect
  await run(["/bin/launchctl", "bootout", `${domain}/${launchdLabel}`]);

  const boot = await run(["/bin/launchctl", "bootstrap", domain, plistPath]);
  if (boot.exitCode !== 0) {
    // Fallback to legacy launchctl load if bootstrap refused
    const legacy = await run(["/bin/launchctl", "load", "-w", plistPath]);
    if (legacy.exitCode !== 0) {
      const err = (boot.stderr || legacy.stderr || "launchctl failed").split("\n")[0];
      return { ok: false, message: `Installed plist at ${plistPath} but launchctl failed: ${err}`, plistPath };
    }
  }
  await run(["/bin/launchctl", "kickstart", "-k", `${domain}/${launchdLabel}`]);

  return {
    ok: true,
    message: `Installed & started background daemon (${launchdLabel}) — runs on login & survives terminal close`,
    plistPath,
  };
}

export async function stopDaemon(opts?: {
  profile?: string;
  label?: string;
  serviceName?: string;
  plistPath?: string;
  systemdUnitPath?: string;
  statePath?: string;
  pidPath?: string;
  platform?: NodeJS.Platform;
  runCommand?: CommandRunner;
}): Promise<{ ok: boolean; message: string }> {
  const profilePaths = opts?.profile ? resolveProfilePaths({ profile: opts.profile }) : null;
  const platform = opts?.platform ?? process.platform;
  const launchdLabel = opts?.label ?? profilePaths?.launchdLabel ?? LAUNCHD_LABEL;
  const systemdService = opts?.serviceName ?? profilePaths?.systemdServiceName ?? SYSTEMD_SERVICE_NAME;
  const plistPath = opts?.plistPath ?? profilePaths?.launchdPlistPath ?? LAUNCHD_PLIST_PATH;
  const unitPath = opts?.systemdUnitPath ?? profilePaths?.systemdUnitPath ?? SYSTEMD_UNIT_PATH;
  const statePath = opts?.statePath ?? profilePaths?.daemonStatePath ?? REMOTE_DAEMON_STATE_PATH;
  const pidPath = opts?.pidPath ?? profilePaths?.daemonPidPath ?? REMOTE_DAEMON_PID_PATH;
  const run = opts?.runCommand ?? defaultCommandRunner;

  let stoppedSomething = false;
  if (platform === "darwin" && existsSync(plistPath)) {
    const res = await run(["/bin/launchctl", "bootout", `${getLaunchdDomain()}/${launchdLabel}`]);
    if (res.exitCode === 0) stoppedSomething = true;
  } else if (platform === "linux" && existsSync(unitPath)) {
    const res = await run(["systemctl", "--user", "stop", systemdService]);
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
      ? "Stopped Aeolus Remote background daemon"
      : "Aeolus Remote daemon was not running",
  };
}

export async function uninstallDaemon(opts?: {
  profile?: string;
  label?: string;
  serviceName?: string;
  plistPath?: string;
  systemdUnitPath?: string;
  statePath?: string;
  pidPath?: string;
  platform?: NodeJS.Platform;
  runCommand?: CommandRunner;
}): Promise<{ ok: boolean; message: string }> {
  const profilePaths = opts?.profile ? resolveProfilePaths({ profile: opts.profile }) : null;
  const platform = opts?.platform ?? process.platform;
  const systemdService = opts?.serviceName ?? profilePaths?.systemdServiceName ?? SYSTEMD_SERVICE_NAME;
  const servicePath =
    platform === "linux"
      ? (opts?.systemdUnitPath ?? profilePaths?.systemdUnitPath ?? SYSTEMD_UNIT_PATH)
      : (opts?.plistPath ?? profilePaths?.launchdPlistPath ?? LAUNCHD_PLIST_PATH);
  const run = opts?.runCommand ?? defaultCommandRunner;

  if (platform === "linux") {
    await run(["systemctl", "--user", "disable", "--now", systemdService]);
  }
  await stopDaemon(opts);
  if (existsSync(servicePath)) {
    try {
      unlinkSync(servicePath);
    } catch (err) {
      return {
        ok: false,
        message: `Failed to remove ${servicePath}: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }
  if (platform === "linux") {
    await run(["systemctl", "--user", "daemon-reload"]);
    return { ok: true, message: `Uninstalled systemd user service (${servicePath})` };
  }
  return { ok: true, message: `Uninstalled launchd service (${servicePath})` };
}

function readTailChunk(file: string, maxBytes = TAIL_READ_WINDOW_BYTES): string {
  const stat = statSync(file);
  if (stat.size <= 0) return "";
  const len = Math.min(stat.size, maxBytes);
  const start = stat.size - len;
  const buf = Buffer.allocUnsafe(len);
  const fd = openSync(file, "r");
  try {
    const bytesRead = readSync(fd, buf, 0, len, start);
    return buf.subarray(0, bytesRead).toString("utf8");
  } finally {
    closeSync(fd);
  }
}

export function readDaemonLogs(lines = 40, logPath = REMOTE_STDOUT_LOG, errPath = REMOTE_STDERR_LOG): string {
  const out: string[] = [];
  for (const [label, file] of [
    ["stdout", logPath],
    ["stderr", errPath],
  ] as const) {
    if (!existsSync(file)) continue;
    try {
      const content = readTailChunk(file).trim();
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
    : `No daemon logs yet under ${join(AEOLUS_DIR, "logs")}.`;
}
