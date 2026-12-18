import { Database } from "bun:sqlite";
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { AEOLUS_DIR } from "./discovery.js";

const BACKUP_MAGIC = "AEOLUS-ENC-V1\n";
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 32;

export const SECRET_RELATIVE_FILES = new Set([
  "tool-secrets.json",
  "telegram.token",
  "discord.token",
  "remote.json",
  "webhooks.json",
]);

export const SECRET_RELATIVE_DIRS = new Set(["pairing"]);

/**
 * Operational & raw cost/run history files excluded from portable backups by default (B06).
 * Opt in explicitly via `includeRawHistory: true` if full local forensic state is desired.
 */
export const RAW_HISTORY_RELATIVE_FILES = new Set([
  "routine-cost.db",
  "run-ledger.db",
  "routine-inputs.db",
  "work-dismissals.json",
]);

export const RAW_HISTORY_RELATIVE_DIRS = new Set(["scopes"]);

export const TRANSIENT_RELATIVE_NAMES = new Set([
  "remote-daemon.json",
  "remote-daemon.pid",
  "ESTOP",
  "telegram-receipts.json",
  "update-check.json",
  "logs",
  "inbound",
  "worktrees",
  "checkpoints",
  "backups",
  "exports",
  "skills-curator",
  "browser",
  "generated",
]);

export interface BackupManifestEntry {
  relPath: string;
  sizeBytes: number;
  isSecret: boolean;
  dataBase64: string;
}

export interface BackupBundlePayload {
  schemaVersion: 1;
  createdAt: string;
  includesSecrets: boolean;
  fileCount: number;
  entries: BackupManifestEntry[];
}

export interface BackupExportResult {
  ok: boolean;
  outPath?: string;
  fileCount?: number;
  encryptedBytes?: number;
  includesSecrets?: boolean;
  skippedSecrets?: string[];
  error?: string;
}

export interface BackupVerifyResult {
  ok: boolean;
  createdAt?: string;
  fileCount?: number;
  includesSecrets?: boolean;
  files?: string[];
  error?: string;
}

export interface BackupImportResult {
  ok: boolean;
  restoredCount?: number;
  dryRun?: boolean;
  files?: string[];
  error?: string;
}

function isSafeRelativePath(relPath: string): boolean {
  if (!relPath || isAbsolute(relPath)) return false;
  const norm = relPath.replace(/\\/g, "/");
  if (norm.startsWith("/") || norm.includes("\0")) return false;
  const segs = norm.split("/");
  return !segs.some((s) => s === ".." || s === "." || s === "");
}

function readSqliteSnapshotBytes(dbPath: string): Uint8Array {
  const tmpDir = mkdtempSync(join(tmpdir(), "aeolus-sqlsnap-"));
  const snapPath = join(tmpDir, "snap.db");
  try {
    const db = new Database(dbPath, { readonly: true });
    try {
      const escaped = snapPath.replace(/'/g, "''");
      db.exec(`VACUUM INTO '${escaped}'`);
    } finally {
      db.close();
    }
    return readFileSync(snapPath);
  } catch {
    // Fallback to raw bytes if database is not a valid SQLite file
    return readFileSync(dbPath);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

function collectBackupEntries(
  profileDir: string,
  includeSecrets: boolean,
  includeRawHistory = false,
): { entries: BackupManifestEntry[]; skippedSecrets: string[] } {
  const absRoot = resolve(profileDir);
  const entries: BackupManifestEntry[] = [];
  const skippedSecrets: string[] = [];

  if (!existsSync(absRoot)) return { entries, skippedSecrets };

  const walk = (dirPath: string) => {
    for (const name of readdirSync(dirPath).sort()) {
      const full = join(dirPath, name);
      const rel = relative(absRoot, full).replace(/\\/g, "/");
      const topSeg = rel.split("/")[0]!;

      if (TRANSIENT_RELATIVE_NAMES.has(topSeg) || TRANSIENT_RELATIVE_NAMES.has(name)) continue;
      if (
        !includeRawHistory &&
        (RAW_HISTORY_RELATIVE_DIRS.has(topSeg) ||
          RAW_HISTORY_RELATIVE_FILES.has(rel) ||
          RAW_HISTORY_RELATIVE_FILES.has(name))
      ) {
        continue;
      }
      // Skip SQLite WAL/SHM sidecars (we snapshot main .db via VACUUM INTO!)
      if (name.endsWith(".db-wal") || name.endsWith(".db-shm") || name.endsWith(".sqlite-wal") || name.endsWith(".sqlite-shm")) {
        continue;
      }

      const st = lstatSync(full);
      if (st.isSymbolicLink()) continue;

      const isSecretDir = SECRET_RELATIVE_DIRS.has(topSeg);
      const isSecretFile = SECRET_RELATIVE_FILES.has(rel);
      const isSecret = isSecretDir || isSecretFile;

      if (isSecret && !includeSecrets) {
        skippedSecrets.push(rel);
        continue;
      }

      if (st.isDirectory()) {
        // Avoid recursively snapshotting nested sibling profiles unless explicitly backed up individually
        if (rel === "profiles") continue;
        walk(full);
        continue;
      }

      if (!st.isFile()) continue;
      if (st.size > 25 * 1024 * 1024) continue; // cap single file at 25MB

      const bytes =
        name.endsWith(".db") || name.endsWith(".sqlite")
          ? readSqliteSnapshotBytes(full)
          : readFileSync(full);

      entries.push({
        relPath: rel,
        sizeBytes: bytes.byteLength,
        isSecret,
        dataBase64: Buffer.from(bytes).toString("base64"),
      });
    }
  };

  walk(absRoot);
  return { entries, skippedSecrets };
}

function encryptBundle(payload: BackupBundlePayload, passphrase: string): Buffer {
  const jsonBytes = Buffer.from(JSON.stringify(payload), "utf8");
  const compressed = Bun.gzipSync(jsonBytes);
  const salt = randomBytes(32);
  const iv = randomBytes(12);
  const key = scryptSync(passphrase, salt, KEY_LEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P });
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([Buffer.from(BACKUP_MAGIC, "utf8"), salt, iv, authTag, ciphertext]);
}

function decryptBundle(raw: Buffer, passphrase: string): BackupBundlePayload {
  const magicBuf = Buffer.from(BACKUP_MAGIC, "utf8");
  if (raw.byteLength < magicBuf.length + 32 + 12 + 16 || !raw.subarray(0, magicBuf.length).equals(magicBuf)) {
    throw new Error("Invalid Aeolus encrypted backup format.");
  }
  let offset = magicBuf.length;
  const salt = raw.subarray(offset, offset + 32);
  offset += 32;
  const iv = raw.subarray(offset, offset + 12);
  offset += 12;
  const authTag = raw.subarray(offset, offset + 16);
  offset += 16;
  const ciphertext = raw.subarray(offset);

  const key = scryptSync(passphrase, salt, KEY_LEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P });
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);
  const compressed = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  const jsonBytes = Bun.gunzipSync(compressed);
  const parsed = JSON.parse(Buffer.from(jsonBytes).toString("utf8")) as BackupBundlePayload;
  if (parsed.schemaVersion !== 1 || !Array.isArray(parsed.entries)) {
    throw new Error("Unsupported backup schema version.");
  }
  return parsed;
}

export function exportEncryptedBackup(opts: {
  outPath: string;
  passphrase: string;
  dir?: string;
  includeSecrets?: boolean;
  includeRawHistory?: boolean;
}): BackupExportResult {
  if (!opts.passphrase || opts.passphrase.length < 8) {
    return { ok: false, error: "Backup passphrase must be at least 8 characters." };
  }
  const dir = opts.dir ?? AEOLUS_DIR;
  const includeSecrets = Boolean(opts.includeSecrets);
  const includeRawHistory = Boolean(opts.includeRawHistory);
  const { entries, skippedSecrets } = collectBackupEntries(dir, includeSecrets, includeRawHistory);
  const payload: BackupBundlePayload = {
    schemaVersion: 1,
    createdAt: new Date().toISOString(),
    includesSecrets: includeSecrets,
    fileCount: entries.length,
    entries,
  };

  const encrypted = encryptBundle(payload, opts.passphrase);
  const absOut = resolve(opts.outPath);
  try {
    mkdirSync(dirname(absOut), { recursive: true, mode: 0o700 });
    const tmp = `${absOut}.tmp.${process.pid}.${Date.now()}`;
    writeFileSync(tmp, encrypted, { mode: 0o600 });
    renameSync(tmp, absOut);
    try {
      chmodSync(absOut, 0o600);
    } catch {
      // ignore chmod restrictions
    }
  } catch (err) {
    return {
      ok: false,
      error: `Failed to write backup file: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  return {
    ok: true,
    outPath: absOut,
    fileCount: entries.length,
    encryptedBytes: encrypted.byteLength,
    includesSecrets: includeSecrets,
    skippedSecrets,
  };
}

export function verifyEncryptedBackup(opts: {
  inPath: string;
  passphrase: string;
}): BackupVerifyResult {
  const absIn = resolve(opts.inPath);
  if (!existsSync(absIn)) return { ok: false, error: `Backup file not found: ${absIn}` };
  try {
    const payload = decryptBundle(readFileSync(absIn), opts.passphrase);
    for (const e of payload.entries) {
      if (!isSafeRelativePath(e.relPath)) {
        return { ok: false, error: `Backup contains unsafe path: ${e.relPath}` };
      }
    }
    return {
      ok: true,
      createdAt: payload.createdAt,
      fileCount: payload.entries.length,
      includesSecrets: payload.includesSecrets,
      files: payload.entries.map((e) => e.relPath),
    };
  } catch (err) {
    return {
      ok: false,
      error: `Verification failed (wrong passphrase or corrupted file): ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export function importEncryptedBackup(opts: {
  inPath: string;
  passphrase: string;
  dir?: string;
  dryRun?: boolean;
}): BackupImportResult {
  const absIn = resolve(opts.inPath);
  if (!existsSync(absIn)) return { ok: false, error: `Backup file not found: ${absIn}` };
  let payload: BackupBundlePayload;
  try {
    payload = decryptBundle(readFileSync(absIn), opts.passphrase);
  } catch (err) {
    return {
      ok: false,
      error: `Decryption failed (wrong passphrase or corrupted file): ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  for (const e of payload.entries) {
    if (!isSafeRelativePath(e.relPath)) {
      return { ok: false, error: `Blocked path traversal entry in backup: ${e.relPath}` };
    }
  }

  const files = payload.entries.map((e) => e.relPath);
  if (opts.dryRun) {
    return { ok: true, dryRun: true, restoredCount: files.length, files };
  }

  const targetDir = resolve(opts.dir ?? AEOLUS_DIR);
  mkdirSync(targetDir, { recursive: true, mode: 0o700 });

  for (const entry of payload.entries) {
    const dest = resolve(targetDir, entry.relPath);
    if (!dest.startsWith(targetDir + "/") && dest !== targetDir) {
      return { ok: false, error: `Path containment violation: ${entry.relPath}` };
    }
    mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
    if (/\.(?:db|sqlite|sqlite3)$/i.test(dest)) {
      for (const sidecar of [`${dest}-wal`, `${dest}-shm`]) {
        try {
          if (existsSync(sidecar)) rmSync(sidecar, { force: true });
        } catch {
          // non-fatal
        }
      }
    }
    const bytes = Buffer.from(entry.dataBase64, "base64");
    const tmp = `${dest}.tmp.${process.pid}.${Date.now()}`;
    writeFileSync(tmp, bytes, { mode: 0o600 });
    renameSync(tmp, dest);
    try {
      chmodSync(dest, 0o600);
    } catch {
      // ignore chmod restrictions
    }
  }

  return { ok: true, dryRun: false, restoredCount: payload.entries.length, files };
}

export function applyBackupCliCommand(
  subArgs: string[],
  opts?: { dir?: string; env?: Record<string, string | undefined> },
): { ok: boolean; message: string } {
  const sub = (subArgs[0] ?? "").toLowerCase();
  const env = opts?.env ?? process.env;

  const extractFlag = (name: string): string | undefined => {
    for (let i = 1; i < subArgs.length; i++) {
      const a = subArgs[i]!;
      if (a === name && subArgs[i + 1]) return subArgs[i + 1];
      if (a.startsWith(`${name}=`)) return a.slice(name.length + 1);
    }
    return undefined;
  };
  const hasFlag = (name: string) => subArgs.includes(name);
  const positional = subArgs.slice(1).filter((a, idx, arr) => {
    if (a.startsWith("--")) return false;
    const prev = arr[idx - 1];
    if (prev === "--passphrase") return false;
    return true;
  });

  const passphrase = extractFlag("--passphrase") ?? env.AEOLUS_BACKUP_PASSPHRASE ?? "";

  if (!sub || sub === "help") {
    return {
      ok: true,
      message: [
        "🔐 **Aeolus Encrypted Portable Backup (AES-256-GCM + scrypt + SQLite VACUUM INTO)**",
        "• `aeolus backup export <file.aeolus.enc> --passphrase <secret> [--include-secrets]`",
        "• `aeolus backup verify <file.aeolus.enc> --passphrase <secret>`",
        "• `aeolus backup import <file.aeolus.enc> --passphrase <secret> [--dry-run]`",
        "_(Or set `AEOLUS_BACKUP_PASSPHRASE` env var so the passphrase stays out of shell history.)_",
      ].join("\n"),
    };
  }

  if (sub !== "export" && sub !== "verify" && sub !== "import") {
    return { ok: false, message: `Unknown backup action "${sub}". Use export, verify, or import.` };
  }

  const fileArg = positional[0];
  if (!fileArg) return { ok: false, message: `Usage: aeolus backup ${sub} <file.aeolus.enc> [--passphrase ...]` };

  if (sub === "export") {
    const res = exportEncryptedBackup({
      outPath: fileArg,
      passphrase,
      dir: opts?.dir,
      includeSecrets: hasFlag("--include-secrets"),
    });
    if (!res.ok) return { ok: false, message: `⚠ ${res.error}` };
    const skippedNote =
      res.skippedSecrets && res.skippedSecrets.length > 0
        ? `\n• Excluded ${res.skippedSecrets.length} secret file(s) by default (pass \`--include-secrets\` to include them).`
        : "";
    return {
      ok: true,
      message: `🔐 Exported **${res.fileCount}** file(s) (${Math.round((res.encryptedBytes ?? 0) / 1024)}KB AES-256-GCM) → \`${res.outPath}\`${skippedNote}`,
    };
  }

  if (sub === "verify") {
    const res = verifyEncryptedBackup({ inPath: fileArg, passphrase });
    if (!res.ok) return { ok: false, message: `⚠ ${res.error}` };
    return {
      ok: true,
      message: `✅ Verified backup (${res.fileCount} files · created ${res.createdAt} · secrets=${res.includesSecrets ? "included" : "excluded"}).`,
    };
  }

  if (sub === "import" || sub === "restore") {
    const dryRun = hasFlag("--dry-run");
    const res = importEncryptedBackup({ inPath: fileArg, passphrase, dir: opts?.dir, dryRun });
    if (!res.ok) return { ok: false, message: `⚠ ${res.error}` };
    return {
      ok: true,
      message: dryRun
        ? `🔍 Dry-run verified: would restore **${res.restoredCount}** file(s).`
        : `✅ Restored **${res.restoredCount}** file(s) at \`0o600\` permissions.`,
    };
  }

  return { ok: false, message: `Unknown backup action "${sub}". Use export, verify, or import.` };
}
