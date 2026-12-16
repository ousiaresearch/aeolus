import { randomBytes } from "node:crypto";

/**
 * Server-side opaque callback registry for Telegram `InlineKeyboardMarkup` buttons.
 *
 * Solves three classic Telegram bot pitfalls:
 * 1. 64-byte `callback_data` ceiling (every token is a compact 15-byte `cb:<12-char-base64url>`).
 * 2. Stale index bugs (buttons bind to exact modelId/sessionId/choice text, never raw array indices).
 * 3. Security & race conditions (enforces TTL expiry, owner-user binding in shared chats,
 *    and atomic group invalidation so double-taps or sibling buttons on a card never fire twice).
 */

export type CallbackActionKind =
  | "model_pool"
  | "model_page"
  | "model_select"
  | "sessions_page"
  | "session_resume"
  | "mode_select"
  | "effort_select"
  | "artifact_open"
  | "artifact_download"
  | "artifact_approve"
  | "artifact_comment"
  | "artifact_send_comments"
  | "verbose_select"
  | "status_action"
  | "daemon_restart"
  | "approval_always"
  | "approval_details"
  | "deny_steer"
  | "choice_select"
  | "choice_toggle"
  | "choice_submit"
  | "choice_other"
  | "hatch_approve"
  | "hatch_view"
  | "hatch_tweak"
  | "hatch_skip"
  | "onboard_pick"
  | "sprite_action"
  | "onboard_packs"
  | "onboard_pack_pick"
  | "presence_action"
  | "voice_action"
  | "reminder_action"
  | "mission_action"
  | "quota_pivot"
  | "menu_close";

export interface CallbackRecord {
  token: string;
  action: CallbackActionKind;
  payload: Record<string, unknown>;
  /** User ID that opened the menu/card; if set, only this user may tap it. */
  ownerUserId?: string;
  chatId: number;
  /** Optional string channel/snowflake ID (e.g. 64-bit Discord channel IDs). */
  channelId?: string;
  threadId?: number;
  /** Shared group ID so resolving one button invalidates all sibling buttons on the same card. */
  groupId?: string;
  /** When true (default), token is consumed atomically on resolve. */
  oneShot: boolean;
  createdAt: number;
  expiresAt: number;
}

export type CallbackResolveResult =
  | { ok: true; record: CallbackRecord }
  | { ok: false; reason: "not_found_or_expired" | "not_owner" };

const DEFAULT_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_RECORDS = 512;

export class CallbackStore {
  private records = new Map<string, CallbackRecord>();

  private prune(now: number): void {
    for (const [token, rec] of this.records) {
      if (rec.expiresAt <= now) {
        this.records.delete(token);
      }
    }
  }

  register(
    input: {
      action: CallbackActionKind;
      payload?: Record<string, unknown>;
      ownerUserId?: string;
      chatId: number;
      channelId?: string;
      threadId?: number;
      groupId?: string;
      oneShot?: boolean;
      ttlMs?: number;
    },
    now = Date.now(),
  ): string {
    this.prune(now);
    while (this.records.size >= MAX_RECORDS) {
      const oldest = this.records.keys().next().value;
      if (oldest === undefined) break;
      this.records.delete(oldest);
    }
    const token = `cb:${randomBytes(9).toString("base64url")}`;
    const record: CallbackRecord = {
      token,
      action: input.action,
      payload: input.payload ?? {},
      ownerUserId: input.ownerUserId,
      chatId: input.chatId,
      ...(input.channelId ? { channelId: input.channelId } : {}),
      threadId: input.threadId,
      groupId: input.groupId,
      oneShot: input.oneShot ?? true,
      createdAt: now,
      expiresAt: now + Math.max(5_000, input.ttlMs ?? DEFAULT_TTL_MS),
    };
    this.records.set(token, record);
    return token;
  }

  invalidateGroup(groupId: string): number {
    let removed = 0;
    for (const [token, rec] of this.records) {
      if (rec.groupId === groupId) {
        this.records.delete(token);
        removed++;
      }
    }
    return removed;
  }

  resolve(token: string, actorUserId: string, now = Date.now()): CallbackResolveResult {
    this.prune(now);
    const rec = this.records.get(token);
    if (!rec || rec.expiresAt <= now) {
      if (rec) this.records.delete(token);
      return { ok: false, reason: "not_found_or_expired" };
    }
    if (rec.ownerUserId && rec.ownerUserId !== String(actorUserId)) {
      return { ok: false, reason: "not_owner" };
    }
    if (rec.oneShot) {
      if (rec.groupId) {
        this.invalidateGroup(rec.groupId);
      } else {
        this.records.delete(token);
      }
    }
    return { ok: true, record: rec };
  }

  size(now = Date.now()): number {
    this.prune(now);
    return this.records.size;
  }
}
