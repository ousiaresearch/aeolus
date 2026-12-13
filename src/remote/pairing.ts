import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { saveJsonAtomic } from "../setup/configBackup.js";
import { AEOLUS_DIR } from "../store/discovery.js";
import { constantTimeTokenEqual } from "./remoteConfig.js";

/**
 * OWASP / NIST SP 800-63-4 aligned DM Pairing Store for Aeolus messaging gateways.
 *
 * Security invariants:
 * - 8-char cryptographic codes from a 32-char unambiguous alphabet (no 0/O/1/I).
 * - Unbiased CSPRNG selection (`byte & 31`, since 32 divides 256).
 * - 1-hour code TTL, max 3 pending codes per platform, 1 request per user per 10 min.
 * - 5 failed approval attempts trigger a 1-hour lockout.
 * - All state files are written atomically with `0o600` permissions under `~/.gemini/aeolus/pairing/`.
 * - Pairing codes are NEVER written to stdout/logs by this module.
 */

export const PAIRING_DIR = join(AEOLUS_DIR, "pairing");

const PAIRING_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32 unambiguous chars
const CODE_LENGTH = 8;
const CODE_TTL_MS = 60 * 60 * 1000; // 1 hour
const REQUEST_COOLDOWN_MS = 10 * 60 * 1000; // 10 minutes per user
const MAX_PENDING_PER_PLATFORM = 3;
const MAX_FAILED_APPROVALS = 5;
const APPROVAL_LOCKOUT_MS = 60 * 60 * 1000; // 1 hour
const DECLINE_SILENCE_MS = 24 * 60 * 60 * 1000; // 24 hours

export interface PairingPendingEntry {
  code: string;
  userId: string;
  username?: string;
  createdAt: number;
  expiresAt: number;
}

export interface PairingApprovedEntry {
  userId: string;
  username?: string;
  approvedAt: number;
}

interface RateLimitState {
  lastRequestByUser: Record<string, number>;
  declinedByUser: Record<string, number>;
  failedApprovalAttempts: number;
  approvalLockedUntil: number;
}

export type PairingRequestResult =
  | { ok: true; code: string; expiresAt: number }
  | {
      ok: false;
      reason: "already_approved" | "rate_limited" | "pending_full";
      retryAfterSec?: number;
    };

export type PairingApproveResult =
  | { ok: true; entry: PairingApprovedEntry }
  | {
      ok: false;
      reason: "locked_out" | "invalid_or_expired";
      retryAfterSec?: number;
    };

export function generatePairingCode(): string {
  const bytes = randomBytes(CODE_LENGTH);
  let out = "";
  for (let i = 0; i < CODE_LENGTH; i++) {
    out += PAIRING_ALPHABET[bytes[i]! & 31];
  }
  return out;
}

function sanitizePlatform(platform: string): string {
  const clean = platform.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
  return clean || "telegram";
}

function writePrivateJson(filePath: string, data: unknown): void {
  saveJsonAtomic(filePath, data);
  try {
    chmodSync(filePath, 0o600);
  } catch {
    // ignore on platforms without chmod
  }
}

function readJsonOr<T>(filePath: string, fallback: T): T {
  if (!existsSync(filePath)) return fallback;
  try {
    return JSON.parse(readFileSync(filePath, "utf8")) as T;
  } catch {
    return fallback;
  }
}

export class PairingStore {
  private dir: string;

  constructor(dir = PAIRING_DIR) {
    this.dir = dir;
  }

  private ensureDir(): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    try {
      chmodSync(this.dir, 0o700);
    } catch {
      // ignore
    }
  }

  private pendingPath(platform: string): string {
    return join(this.dir, `${sanitizePlatform(platform)}-pending.json`);
  }

  private approvedPath(platform: string): string {
    return join(this.dir, `${sanitizePlatform(platform)}-approved.json`);
  }

  private rateLimitPath(): string {
    return join(this.dir, "_rate_limits.json");
  }

  private loadRateLimits(): RateLimitState {
    const raw = readJsonOr<Partial<RateLimitState>>(this.rateLimitPath(), {});
    return {
      lastRequestByUser:
        raw.lastRequestByUser && typeof raw.lastRequestByUser === "object"
          ? raw.lastRequestByUser
          : {},
      declinedByUser:
        raw.declinedByUser && typeof raw.declinedByUser === "object" ? raw.declinedByUser : {},
      failedApprovalAttempts:
        typeof raw.failedApprovalAttempts === "number" ? raw.failedApprovalAttempts : 0,
      approvalLockedUntil:
        typeof raw.approvalLockedUntil === "number" ? raw.approvalLockedUntil : 0,
    };
  }

  private saveRateLimits(state: RateLimitState): void {
    this.ensureDir();
    writePrivateJson(this.rateLimitPath(), state);
  }

  listApproved(platform = "telegram"): PairingApprovedEntry[] {
    const raw = readJsonOr<unknown>(this.approvedPath(platform), []);
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (e): e is PairingApprovedEntry =>
        Boolean(e) && typeof e === "object" && typeof (e as PairingApprovedEntry).userId === "string",
    );
  }

  isApproved(platform: string, userId: string): boolean {
    const uid = String(userId).trim();
    if (!uid) return false;
    return this.listApproved(platform).some((e) => e.userId === uid);
  }

  listPending(platform = "telegram", now = Date.now()): PairingPendingEntry[] {
    const raw = readJsonOr<unknown>(this.pendingPath(platform), []);
    if (!Array.isArray(raw)) return [];
    const active = raw.filter(
      (e): e is PairingPendingEntry =>
        Boolean(e) &&
        typeof e === "object" &&
        typeof (e as PairingPendingEntry).code === "string" &&
        typeof (e as PairingPendingEntry).userId === "string" &&
        typeof (e as PairingPendingEntry).expiresAt === "number" &&
        (e as PairingPendingEntry).expiresAt > now,
    );
    if (active.length !== raw.length && existsSync(this.pendingPath(platform))) {
      this.ensureDir();
      writePrivateJson(this.pendingPath(platform), active);
    }
    return active;
  }

  requestCode(
    platform: string,
    userId: string,
    username?: string,
    now = Date.now(),
  ): PairingRequestResult {
    const uid = String(userId).trim();
    const plat = sanitizePlatform(platform);
    if (this.isApproved(plat, uid)) {
      return { ok: false, reason: "already_approved" };
    }

    const rl = this.loadRateLimits();
    const userKey = `${plat}:${uid}`;
    const lastReq = rl.lastRequestByUser[userKey] ?? 0;
    if (lastReq > 0 && now - lastReq < REQUEST_COOLDOWN_MS) {
      return {
        ok: false,
        reason: "rate_limited",
        retryAfterSec: Math.max(1, Math.ceil((REQUEST_COOLDOWN_MS - (now - lastReq)) / 1000)),
      };
    }

    const pending = this.listPending(plat, now);
    const otherPending = pending.filter((p) => p.userId !== uid);
    if (otherPending.length >= MAX_PENDING_PER_PLATFORM) {
      return { ok: false, reason: "pending_full" };
    }

    const code = generatePairingCode();
    const entry: PairingPendingEntry = {
      code,
      userId: uid,
      username: username?.trim() || undefined,
      createdAt: now,
      expiresAt: now + CODE_TTL_MS,
    };

    this.ensureDir();
    writePrivateJson(this.pendingPath(plat), [...otherPending, entry]);
    rl.lastRequestByUser[userKey] = now;
    this.saveRateLimits(rl);

    return { ok: true, code, expiresAt: entry.expiresAt };
  }

  approveCode(platform: string, rawCode: string, now = Date.now()): PairingApproveResult {
    const plat = sanitizePlatform(platform);
    const candidate = rawCode.trim().toUpperCase();
    const rl = this.loadRateLimits();

    if (rl.approvalLockedUntil > now) {
      return {
        ok: false,
        reason: "locked_out",
        retryAfterSec: Math.max(1, Math.ceil((rl.approvalLockedUntil - now) / 1000)),
      };
    }

    const pending = this.listPending(plat, now);
    let matched: PairingPendingEntry | null = null;
    for (const entry of pending) {
      if (candidate && constantTimeTokenEqual(candidate, entry.code.toUpperCase())) {
        matched = entry;
      }
    }

    if (!matched) {
      rl.failedApprovalAttempts += 1;
      if (rl.failedApprovalAttempts >= MAX_FAILED_APPROVALS) {
        rl.approvalLockedUntil = now + APPROVAL_LOCKOUT_MS;
        rl.failedApprovalAttempts = 0;
        this.saveRateLimits(rl);
        return {
          ok: false,
          reason: "locked_out",
          retryAfterSec: Math.ceil(APPROVAL_LOCKOUT_MS / 1000),
        };
      }
      this.saveRateLimits(rl);
      return { ok: false, reason: "invalid_or_expired" };
    }

    // Remove matched code from pending & add user to approved list
    const remaining = pending.filter((p) => p.code !== matched!.code);
    const approved = this.listApproved(plat).filter((a) => a.userId !== matched!.userId);
    const approvedEntry: PairingApprovedEntry = {
      userId: matched.userId,
      username: matched.username,
      approvedAt: now,
    };

    this.ensureDir();
    writePrivateJson(this.pendingPath(plat), remaining);
    writePrivateJson(this.approvedPath(plat), [...approved, approvedEntry]);

    // Reset failed attempts on valid approval
    rl.failedApprovalAttempts = 0;
    rl.approvalLockedUntil = 0;
    this.saveRateLimits(rl);

    return { ok: true, entry: approvedEntry };
  }

  revokeUser(platform: string, userId: string): boolean {
    const plat = sanitizePlatform(platform);
    const uid = String(userId).trim();
    const existing = this.listApproved(plat);
    const filtered = existing.filter((e) => e.userId !== uid);
    if (filtered.length === existing.length) return false;
    this.ensureDir();
    writePrivateJson(this.approvedPath(plat), filtered);
    return true;
  }

  clearPending(platform = "telegram"): number {
    const plat = sanitizePlatform(platform);
    const existing = this.listPending(plat);
    this.ensureDir();
    writePrivateJson(this.pendingPath(plat), []);
    return existing.length;
  }

  /**
   * Returns true if a polite decline message should be sent to this unauthorized user
   * (at most once every 24 hours per platform+user).
   */
  shouldSendDecline(platform: string, userId: string, now = Date.now()): boolean {
    const plat = sanitizePlatform(platform);
    const uid = String(userId).trim();
    const rl = this.loadRateLimits();
    const key = `${plat}:${uid}`;
    const prev = rl.declinedByUser[key] ?? 0;
    if (prev > 0 && now - prev < DECLINE_SILENCE_MS) {
      return false;
    }
    rl.declinedByUser[key] = now;
    this.saveRateLimits(rl);
    return true;
  }
}
