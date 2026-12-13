import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { AGY_TUI_CONFIG_PATH, AGY_TUI_DIR, type AgyTuiConfig } from "../store/discovery.js";

export const CURRENT_CONFIG_VERSION = 1;
export const AGY_TUI_BACKUPS_DIR = join(AGY_TUI_DIR, "backups");
export const MAX_BACKUPS_PER_FILE = 5;

function formatBackupTimestamp(now = new Date()): string {
  const pad = (n: number, len = 2) => String(n).padStart(len, "0");
  return (
    `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}` +
    `-${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}` +
    `-${pad(now.getUTCMilliseconds(), 3)}`
  );
}

/**
 * List existing backups for `fileName` inside `backupsDir`, sorted newest first.
 */
export function listBackupsForFile(
  fileName: string,
  backupsDir = AGY_TUI_BACKUPS_DIR,
): string[] {
  if (!existsSync(backupsDir)) return [];
  const prefix = `${fileName}.`;
  try {
    return readdirSync(backupsDir)
      .filter((name) => name.startsWith(prefix) && name.endsWith(".bak"))
      .sort((a, b) => b.localeCompare(a))
      .map((name) => join(backupsDir, name));
  } catch {
    return [];
  }
}

/**
 * Create a timestamped backup of `filePath` under `backupsDir`.
 * - Returns `null` if `filePath` does not exist yet.
 * - Skips creating a duplicate if the latest backup is byte-identical.
 * - Atomically writes the backup (temp + rename) and prunes older backups to keep at most `maxKeep` (default 5).
 */
export function backupConfigFile(
  filePath: string,
  reason = "pre-setup",
  backupsDir = AGY_TUI_BACKUPS_DIR,
  maxKeep = MAX_BACKUPS_PER_FILE,
  now = new Date(),
): string | null {
  if (!existsSync(filePath)) return null;

  let currentBytes: Buffer;
  try {
    currentBytes = readFileSync(filePath);
  } catch {
    return null;
  }

  const base = basename(filePath);
  const safeReason = reason.replace(/[^a-zA-Z0-9_-]/g, "-") || "backup";
  mkdirSync(backupsDir, { recursive: true });

  const existing = listBackupsForFile(base, backupsDir);
  if (existing.length > 0) {
    try {
      const latestBytes = readFileSync(existing[0]);
      if (Buffer.compare(currentBytes, latestBytes) === 0) {
        return existing[0];
      }
    } catch {
      // fall through and create a fresh backup
    }
  }

  const stamp = formatBackupTimestamp(now);
  let seq = 0;
  let targetPath = join(backupsDir, `${base}.${safeReason}.${stamp}-${String(seq).padStart(2, "0")}.bak`);
  while (existsSync(targetPath)) {
    seq++;
    targetPath = join(backupsDir, `${base}.${safeReason}.${stamp}-${String(seq).padStart(2, "0")}.bak`);
  }

  const tmpPath = `${targetPath}.tmp.${process.pid}`;
  writeFileSync(tmpPath, currentBytes);
  renameSync(tmpPath, targetPath);

  const after = listBackupsForFile(base, backupsDir);
  for (const stale of after.slice(maxKeep)) {
    try {
      unlinkSync(stale);
    } catch {
      // ignore prune failures
    }
  }

  return targetPath;
}

export interface AtomicWriteResult {
  written: boolean;
  backupPath: string | null;
}

/**
 * Atomically write text content to `filePath` (temp + rename).
 * When `backupReason` is provided and `filePath` already exists, backs up the existing
 * file first (even if malformed JSON) before replacing it.
 */
export function writeTextAtomic(
  filePath: string,
  content: string,
  opts?: {
    backupReason?: string;
    backupsDir?: string;
    now?: Date;
  },
): AtomicWriteResult {
  let backupPath: string | null = null;
  if (opts?.backupReason && existsSync(filePath)) {
    backupPath = backupConfigFile(
      filePath,
      opts.backupReason,
      opts.backupsDir ?? AGY_TUI_BACKUPS_DIR,
      MAX_BACKUPS_PER_FILE,
      opts.now,
    );
  }

  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  writeFileSync(tmp, content, "utf8");
  renameSync(tmp, filePath);
  return { written: true, backupPath };
}

/**
 * Atomically serialize JSON to `filePath` with optional pre-write timestamped backup.
 */
export function saveJsonAtomic(
  filePath: string,
  data: unknown,
  opts?: {
    backupReason?: string;
    backupsDir?: string;
    now?: Date;
  },
): AtomicWriteResult {
  return writeTextAtomic(filePath, JSON.stringify(data, null, 2) + "\n", opts);
}

/**
 * First-run auto-launch check: ONLY returns true when no `config.json` exists yet,
 * so existing users with a configured `~/.gemini/agy-tui/config.json` are never
 * interrupted on bare `agy-tui` startup.
 */
export function needsFirstRunSetup(configPath = AGY_TUI_CONFIG_PATH): boolean {
  return !existsSync(configPath);
}

/**
 * Returns true when an existing `config.json` predates `CURRENT_CONFIG_VERSION`
 * or has never completed setup — triggers a non-intrusive one-time toast nudge.
 */
export function needsSetupSchemaNudge(
  config: AgyTuiConfig,
  configFileExists: boolean,
): boolean {
  if (!configFileExists) return false;
  return (config.configVersion ?? 0) < CURRENT_CONFIG_VERSION || !config.setupCompletedAt;
}

/**
 * Build a shell-safe restore command hint for display after setup saves changes.
 */
export function formatBackupRestoreHint(backupPath: string, targetPath: string): string {
  return `cp "${backupPath}" "${targetPath}"`;
}
