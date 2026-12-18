import { homedir } from "node:os";
import { join, resolve } from "node:path";

/**
 * Unscoped root directory for Aeolus state (`~/.gemini/aeolus`).
 * Shared read-only caches (like extracted standalone binary bundles) live here,
 * while named profiles isolate their config, DBs, memory, secrets, logs, and daemons
 * under `~/.gemini/aeolus/profiles/<name>/`.
 */
export const BASE_AEOLUS_DIR = join(homedir(), ".gemini", "aeolus");

const PROFILE_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,47}$/;

/**
 * Validates and normalizes an Aeolus profile name.
 * - `undefined`, empty string, or `"default"` → `undefined` (root `~/.gemini/aeolus`)
 * - Rejects path traversal (`..`, `/`, `\`) and invalid characters.
 */
export function parseProfileName(raw?: string | null): string | undefined {
  if (raw == null) return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toLowerCase() === "default") return undefined;
  if (trimmed.includes("..") || trimmed.includes("/") || trimmed.includes("\\")) {
    throw new Error(`Invalid profile name "${raw}": path separators and ".." are not allowed.`);
  }
  if (!PROFILE_NAME_RE.test(trimmed)) {
    throw new Error(
      `Invalid profile name "${raw}": use 1–48 alphanumeric characters, '.', '_' or '-' (starting with a letter or digit).`,
    );
  }
  return trimmed;
}

/**
 * Lightweight pre-parse of `--profile <name>` / `--profile=<name>` from raw argv
 * so module-level `AEOLUS_DIR` constants initialize cleanly before `main()` runs.
 */
export function extractProfileFromArgv(argv: readonly string[]): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--") break;
    if (a === "--profile" && argv[i + 1]) {
      return argv[i + 1];
    }
    if (a.startsWith("--profile=")) {
      return a.slice("--profile=".length);
    }
  }
  return undefined;
}

export interface ResolvedProfilePaths {
  profile: string | undefined;
  aeolusDir: string;
  logsDir: string;
  stdoutLog: string;
  stderrLog: string;
  launchdLabel: string;
  launchdPlistPath: string;
  systemdServiceName: string;
  systemdUnitPath: string;
  remoteConfigPath: string;
  telegramTokenPath: string;
  discordTokenPath: string;
  estopPath: string;
  daemonStatePath: string;
  daemonPidPath: string;
  guardConfigPath: string;
  verifyLedgerPath: string;
}

/**
 * Computes all profile-scoped paths and OS daemon identifiers for a given profile.
 * Default profile preserves exact legacy names (`com.aeolus.remote`, `aeolus-remote.service`, `~/.gemini/aeolus`).
 */
export function resolveProfilePaths(opts?: {
  profile?: string | null;
  aeolusHome?: string | null;
  homeDir?: string;
}): ResolvedProfilePaths {
  const home = opts?.homeDir ?? homedir();
  const baseRoot = join(home, ".gemini", "aeolus");
  const profile = parseProfileName(opts?.profile);

  const explicitHome = opts?.aeolusHome?.trim();
  const aeolusDir = profile
    ? join(baseRoot, "profiles", profile)
    : explicitHome
      ? resolve(explicitHome)
      : baseRoot;

  // Sanitize dots for launchd/systemd unit suffix consistency
  const unitSuffix = profile ? profile.replace(/[^a-zA-Z0-9_-]/g, "-") : null;
  const launchdLabel = unitSuffix ? `com.aeolus.remote.${unitSuffix}` : "com.aeolus.remote";
  const systemdServiceName = unitSuffix
    ? `aeolus-remote-${unitSuffix}.service`
    : "aeolus-remote.service";

  const logsDir = join(aeolusDir, "logs");
  return {
    profile,
    aeolusDir,
    logsDir,
    stdoutLog: join(logsDir, "remote.log"),
    stderrLog: join(logsDir, "remote.err.log"),
    launchdLabel,
    launchdPlistPath: join(home, "Library", "LaunchAgents", `${launchdLabel}.plist`),
    systemdServiceName,
    systemdUnitPath: join(home, ".config", "systemd", "user", systemdServiceName),
    remoteConfigPath: join(aeolusDir, "remote.json"),
    telegramTokenPath: join(aeolusDir, "telegram.token"),
    discordTokenPath: join(aeolusDir, "discord.token"),
    estopPath: join(aeolusDir, "ESTOP"),
    daemonStatePath: join(aeolusDir, "remote-daemon.json"),
    daemonPidPath: join(aeolusDir, "remote-daemon.pid"),
    guardConfigPath: join(aeolusDir, "token-guard.json"),
    verifyLedgerPath: join(aeolusDir, "verify-ledger.json"),
  };
}

function detectInitialProfile(): ResolvedProfilePaths {
  const cliRaw = extractProfileFromArgv(process.argv.slice(2));
  const envRaw = process.env.AEOLUS_PROFILE;
  const envHome = process.env.AEOLUS_HOME;

  let profile: string | undefined;
  try {
    profile = parseProfileName(cliRaw ?? envRaw);
  } catch {
    // Invalid CLI profile will be reported cleanly by `main()` before touching disk
    profile = undefined;
  }

  return resolveProfilePaths({
    profile,
    aeolusHome: cliRaw ? undefined : envHome,
  });
}

const INITIAL_PATHS = detectInitialProfile();

export function getActiveProfile(): string | undefined {
  return INITIAL_PATHS.profile;
}

export function getAeolusDir(): string {
  return INITIAL_PATHS.aeolusDir;
}

export interface CapacityScopePaths {
  scope: string;
  scopeDir: string;
  costLedgerPath: string;
  reservationsPath: string;
}

/**
 * Resolves the shared local capacity scope directory for profiles that share
 * a single Antigravity subscription on this machine.
 * Only aggregate commitments, budget policy, and opaque routine IDs live here —
 * prompts, titles, notes, and delivery destinations stay profile-local.
 */
export function resolveCapacityScopePaths(opts?: {
  scope?: string | null;
  baseDir?: string;
  homeDir?: string;
}): CapacityScopePaths {
  const rawScope = (opts?.scope ?? "default").trim();
  const safeScope =
    rawScope && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,47}$/.test(rawScope) ? rawScope : "default";
  const root = opts?.baseDir
    ? resolve(opts.baseDir)
    : join(opts?.homeDir ?? homedir(), ".gemini", "aeolus");
  const scopeDir = safeScope === "default" ? root : join(root, "scopes", safeScope);
  return {
    scope: safeScope,
    scopeDir,
    costLedgerPath: join(scopeDir, "routine-cost.db"),
    reservationsPath: join(scopeDir, "reservations.json"),
  };
}

export function getActiveProfilePaths(): ResolvedProfilePaths {
  return INITIAL_PATHS;
}

/**
 * Exports profile environment variables into `env` so spawned child processes
 * (`agy acp`, `aeolus-guard` Python hooks, detached daemons) inherit profile isolation.
 */
export function applyProfileEnv(
  profile?: string | null,
  env: Record<string, string | undefined> = process.env,
): ResolvedProfilePaths {
  const resolved = resolveProfilePaths({
    profile: profile ?? env.AEOLUS_PROFILE,
    aeolusHome: profile ? undefined : env.AEOLUS_HOME,
  });
  if (resolved.profile || env.AEOLUS_HOME) {
    env.AEOLUS_HOME = resolved.aeolusDir;
    if (resolved.profile) {
      env.AEOLUS_PROFILE = resolved.profile;
    }
    if (!env.AEOLUS_GUARD_CONFIG) {
      env.AEOLUS_GUARD_CONFIG = resolved.guardConfigPath;
    }
    if (!env.AEOLUS_VERIFY_LEDGER_PATH) {
      env.AEOLUS_VERIFY_LEDGER_PATH = resolved.verifyLedgerPath;
    }
  }
  return resolved;
}
