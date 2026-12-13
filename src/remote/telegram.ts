import { formatBucketSummary } from "../store/quota.js";
import { redactSecrets } from "../store/redact.js";
import type { BridgeEvent, PendingApproval, RemoteAcpBridge } from "./acpBridge.js";

export interface TelegramUser {
  id: number;
  is_bot?: boolean;
  username?: string;
  first_name?: string;
}

export interface TelegramMessage {
  message_id: number;
  from?: TelegramUser;
  chat: { id: number; type: string };
  text?: string;
  caption?: string;
}

export interface TelegramCallbackQuery {
  id: string;
  from: TelegramUser;
  message?: TelegramMessage;
  data?: string;
}

export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  callback_query?: TelegramCallbackQuery;
}

export interface TelegramApiResponse<T = unknown> {
  ok: boolean;
  result?: T;
  error_code?: number;
  description?: string;
  parameters?: { retry_after?: number };
}

export type TelegramApiCaller = <T = unknown>(
  method: string,
  body?: Record<string, unknown>,
) => Promise<TelegramApiResponse<T>>;

export interface TelegramGatewayOptions {
  token: string;
  allowedUsers: string[];
  bridge: RemoteAcpBridge;
  streamDebounceMs?: number;
  pollTimeoutSeconds?: number;
  redactOutputs?: boolean;
  apiCall?: TelegramApiCaller;
  onLog?: (line: string) => void;
}

const TELEGRAM_MAX_LEN = 4096;
const MAX_INLINE_FLOOD_WAIT_MS = 60_000;
const MAX_FLOOD_STRIKES = 3;

export function escapeTelegramHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Convert lightweight markdown (fenced code blocks, inline code, **bold**) into safe Telegram HTML.
 * Never throws; if Telegram rejects entities, callers automatically fall back to plain text.
 */
export function markdownToTelegramHtml(raw: string): string {
  const parts = raw.split(/(```[\s\S]*?```)/g);
  return parts
    .map((part) => {
      if (part.startsWith("```") && part.endsWith("```")) {
        const inner = part.slice(3, -3);
        const nl = inner.indexOf("\n");
        const code = nl >= 0 ? inner.slice(nl + 1) : inner;
        return `<pre><code>${escapeTelegramHtml(code)}</code></pre>`;
      }
      // Escape HTML first, then format inline code & bold safely
      const escaped = escapeTelegramHtml(part);
      return escaped
        .replace(/`([^`\n]+)`/g, "<code>$1</code>")
        .replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>");
    })
    .join("");
}

/**
 * UTF-16 aware Telegram message chunker (4096 code units max, inspired by Hermes `base_chunking.py`).
 * - Preserves fenced code blocks cleanly across chunk boundaries (closes & reopens with language tag).
 * - Splits preferentially on newline, then whitespace, and appends `(i/N)` pagination when multi-part.
 */
export function chunkTelegramMessage(text: string, maxLen = TELEGRAM_MAX_LEN): string[] {
  if (!text) return [];
  if (text.length <= maxLen) return [text];

  const reserve = 18; // room for "\n```" + " (99/99)"
  const budget = Math.max(200, maxLen - reserve);
  const rawChunks: string[] = [];

  let remaining = text;
  let openFenceLang: string | null = null;

  while (remaining.length > 0) {
    const prefix = openFenceLang !== null ? `\`\`\`${openFenceLang}\n` : "";
    const avail = Math.max(100, budget - prefix.length);

    if (remaining.length <= avail) {
      rawChunks.push(prefix + remaining);
      break;
    }

    let splitAt = remaining.lastIndexOf("\n", avail);
    if (splitAt < Math.floor(avail * 0.45)) {
      splitAt = remaining.lastIndexOf(" ", avail);
    }
    if (splitAt < Math.floor(avail * 0.3)) {
      splitAt = avail;
    }

    // Avoid splitting a UTF-16 surrogate pair
    const code = remaining.charCodeAt(splitAt - 1);
    if (code >= 0xd800 && code <= 0xdbff && splitAt > 1) {
      splitAt -= 1;
    }

    let piece = remaining.slice(0, splitAt);
    remaining = remaining.slice(splitAt).replace(/^\n/, "");

    // Track fenced code blocks across chunks
    const fenceRegex = /```([a-zA-Z0-9_+-]*)/g;
    let fenceState: string | null = openFenceLang;
    let match: RegExpExecArray | null;
    while ((match = fenceRegex.exec(piece)) !== null) {
      if (fenceState === null) {
        fenceState = match[1] ?? "";
      } else {
        fenceState = null;
      }
    }

    if (fenceState !== null) {
      piece = `${piece}\n\`\`\``;
    }
    openFenceLang = fenceState;
    rawChunks.push(prefix + piece);
  }

  if (rawChunks.length <= 1) return rawChunks;
  return rawChunks.map((c, idx) => `${c}\n(${idx + 1}/${rawChunks.length})`);
}

/**
 * Strict fail-closed authorization check:
 * - Rejects bots
 * - Rejects when allowlist is empty
 * - Matches exact numeric Telegram user ID
 */
export function isAuthorizedTelegramUser(
  user: TelegramUser | undefined,
  allowedUsers: readonly string[],
): boolean {
  if (!user || user.is_bot) return false;
  if (allowedUsers.length === 0) return false;
  const idStr = String(user.id);
  return allowedUsers.includes(idStr);
}

export function createFetchTelegramApi(token: string): TelegramApiCaller {
  const baseUrl = `https://api.telegram.org/bot${token}`;
  return async <T = unknown>(
    method: string,
    body?: Record<string, unknown>,
  ): Promise<TelegramApiResponse<T>> => {
    const res = await fetch(`${baseUrl}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
    });
    const data = (await res.json()) as TelegramApiResponse<T>;
    return data;
  };
}

/**
 * First-party Antigravity Telegram Bot Gateway (`agy-tui gateway`).
 * Long-polls Telegram Bot API (zero port forwarding / NAT-friendly) and bridges messages,
 * streaming previews, slash commands, and inline Approve/Deny buttons to `RemoteAcpBridge`.
 */
export class TelegramGateway {
  private opts: Required<
    Pick<
      TelegramGatewayOptions,
      "token" | "allowedUsers" | "bridge" | "streamDebounceMs" | "pollTimeoutSeconds" | "redactOutputs"
    >
  > &
    TelegramGatewayOptions;
  private api: TelegramApiCaller;
  private running = false;
  private offset = 0;
  private activeChatId: number | null = null;
  private unsubscribeBridge: (() => void) | null = null;

  // Live streaming preview state for active turn
  private streamMessageId: number | null = null;
  private streamLastSentAt = 0;
  private streamLastSentLen = 0;
  private streamFloodStrikes = 0;
  private streamTimer: ReturnType<typeof setTimeout> | null = null;
  private typingTimer: ReturnType<typeof setInterval> | null = null;

  // Active approval cards mapped by approvalId so we edit & clean up buttons on settle
  private approvalMessages = new Map<string, { chatId: number; messageId: number; title: string }>();

  constructor(opts: TelegramGatewayOptions) {
    this.opts = {
      streamDebounceMs: 900,
      pollTimeoutSeconds: 25,
      redactOutputs: true,
      ...opts,
    };
    this.api = opts.apiCall ?? createFetchTelegramApi(opts.token);
  }

  private log(msg: string): void {
    this.opts.onLog?.(msg);
  }

  private scrub(text: string): string {
    return this.opts.redactOutputs ? redactSecrets(text) : text;
  }

  async verifyBot(): Promise<{ ok: boolean; username?: string; error?: string }> {
    const res = await this.api<{ username?: string; first_name?: string }>("getMe");
    if (!res.ok || !res.result) {
      return { ok: false, error: res.description ?? "getMe failed" };
    }
    return { ok: true, username: res.result.username ?? res.result.first_name };
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.unsubscribeBridge = this.opts.bridge.subscribe((ev) => {
      void this.handleBridgeEvent(ev);
    });
    void this.pollLoop();
  }

  stop(): void {
    this.running = false;
    this.stopTyping();
    if (this.streamTimer) {
      clearTimeout(this.streamTimer);
      this.streamTimer = null;
    }
    this.unsubscribeBridge?.();
    this.unsubscribeBridge = null;
  }

  private async pollLoop(): Promise<void> {
    let backoffMs = 1000;
    while (this.running) {
      try {
        const res = await this.api<TelegramUpdate[]>("getUpdates", {
          offset: this.offset,
          timeout: this.opts.pollTimeoutSeconds,
          allowed_updates: ["message", "callback_query"],
        });
        if (!res.ok) {
          const retrySec = res.parameters?.retry_after;
          const waitMs = retrySec
            ? Math.min(MAX_INLINE_FLOOD_WAIT_MS, retrySec * 1000)
            : backoffMs;
          this.log(`Telegram poll error (${res.error_code ?? "?"}): ${res.description ?? "unknown"}`);
          await new Promise((r) => setTimeout(r, waitMs));
          backoffMs = Math.min(15_000, backoffMs * 2);
          continue;
        }
        backoffMs = 1000;
        const updates = res.result ?? [];
        for (const upd of updates) {
          this.offset = Math.max(this.offset, upd.update_id + 1);
          await this.handleUpdate(upd);
        }
      } catch (err) {
        if (!this.running) break;
        this.log(`Telegram poll network error: ${err instanceof Error ? err.message : String(err)}`);
        await new Promise((r) => setTimeout(r, backoffMs));
        backoffMs = Math.min(15_000, backoffMs * 2);
      }
    }
  }

  private startTyping(chatId: number): void {
    this.stopTyping();
    const sendTyping = () => {
      // Pause typing indicator while awaiting an interactive tool approval
      if (this.opts.bridge.getSnapshot().pendingApproval) return;
      void this.api("sendChatAction", { chat_id: chatId, action: "typing" }).catch(() => {});
    };
    sendTyping();
    this.typingTimer = setInterval(sendTyping, 3500);
  }

  private stopTyping(): void {
    if (this.typingTimer) {
      clearInterval(this.typingTimer);
      this.typingTimer = null;
    }
  }

  /**
   * Sends a message formatted as HTML with automatic plain-text fallback on entity parse errors
   * and bounded retry on 429 FloodWait.
   */
  async sendTextSafe(
    chatId: number,
    rawText: string,
    extra?: { reply_markup?: Record<string, unknown>; disableHtml?: boolean },
  ): Promise<number | null> {
    const clean = this.scrub(rawText);
    const chunks = chunkTelegramMessage(clean, TELEGRAM_MAX_LEN);
    let lastMsgId: number | null = null;

    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      const isLast = i === chunks.length - 1;
      const markup = isLast ? extra?.reply_markup : undefined;

      const body: Record<string, unknown> = {
        chat_id: chatId,
        text: extra?.disableHtml ? chunk : markdownToTelegramHtml(chunk),
        ...(extra?.disableHtml ? {} : { parse_mode: "HTML" }),
        ...(markup ? { reply_markup: markup } : {}),
      };

      let res = await this.api<{ message_id: number }>("sendMessage", body);

      // Plain-text fallback on HTML parse error (`can't parse entities`)
      if (!res.ok && res.description?.toLowerCase().includes("parse entities")) {
        res = await this.api<{ message_id: number }>("sendMessage", {
          chat_id: chatId,
          text: chunk,
          ...(markup ? { reply_markup: markup } : {}),
        });
      }

      // Bounded 429 FloodWait retry (capped at 60s inline)
      if (!res.ok && res.error_code === 429) {
        const waitMs = Math.min(
          MAX_INLINE_FLOOD_WAIT_MS,
          ((res.parameters?.retry_after ?? 2) + 0.5) * 1000,
        );
        await new Promise((r) => setTimeout(r, waitMs));
        res = await this.api<{ message_id: number }>("sendMessage", {
          chat_id: chatId,
          text: chunk,
          ...(markup ? { reply_markup: markup } : {}),
        });
      }

      if (res.ok && res.result?.message_id) {
        lastMsgId = res.result.message_id;
      }
    }

    return lastMsgId;
  }

  private async editMessageSafe(
    chatId: number,
    messageId: number,
    rawText: string,
    replyMarkup?: Record<string, unknown>,
  ): Promise<boolean> {
    const clean = this.scrub(rawText).slice(0, TELEGRAM_MAX_LEN - 4);
    const res = await this.api("editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text: markdownToTelegramHtml(clean),
      parse_mode: "HTML",
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    });

    if (res.ok) return true;
    const desc = (res.description ?? "").toLowerCase();
    if (desc.includes("message is not modified")) return true;
    if (desc.includes("parse entities")) {
      const plain = await this.api("editMessageText", {
        chat_id: chatId,
        message_id: messageId,
        text: clean,
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      });
      return Boolean(plain.ok);
    }
    if (res.error_code === 429) {
      this.streamFloodStrikes++;
    }
    return false;
  }

  async handleUpdate(update: TelegramUpdate): Promise<void> {
    if (update.callback_query) {
      await this.handleCallbackQuery(update.callback_query);
      return;
    }

    const msg = update.message;
    if (!msg) return;

    if (!isAuthorizedTelegramUser(msg.from, this.opts.allowedUsers)) {
      const uid = msg.from?.id ?? "unknown";
      const uname = msg.from?.username ? `@${msg.from.username}` : "";
      this.log(
        `[authz] Blocked unauthorized Telegram message from user_id=${uid} ${uname} (add to telegramAllowedUsers to authorize)`,
      );
      return;
    }

    const text = (msg.text ?? msg.caption ?? "").trim();
    if (!text) return;

    this.activeChatId = msg.chat.id;

    if (text.startsWith("/")) {
      await this.handleSlashCommand(msg.chat.id, text);
      return;
    }

    // Regular user prompt -> stream response back to this Telegram chat
    this.resetStreamState();
    this.startTyping(msg.chat.id);
    const res = await this.opts.bridge.sendPrompt(text);
    this.stopTyping();

    if (!res.ok && res.error) {
      await this.sendTextSafe(msg.chat.id, `⚠ ${res.error}`, { disableHtml: true });
    }
  }

  private async handleSlashCommand(chatId: number, raw: string): Promise<void> {
    const [cmdToken, ...rest] = raw.split(/\s+/);
    const cmd = cmdToken.toLowerCase().split("@")[0];
    const arg = rest.join(" ").trim();

    if (cmd === "/start" || cmd === "/help") {
      await this.sendTextSafe(
        chatId,
        [
          "**Antigravity First-Party Telegram Gateway**",
          "",
          "`/status` — active session, model, mode & ESTOP state",
          "`/quota` — live Gemini & Claude/GPT dual-pool headroom",
          "`/model [name]` — tap buttons or switch model directly",
          "`/pivot [model]` — smart quota pool pivot",
          "`/sessions` — tap buttons to resume recent sessions",
          "`/resume <id>` — resume session by ID prefix",
          "`/new` — start a fresh ACP session",
          "`/stop` — cancel active turn & pending approval",
          "`/pause` / `/unpause` — toggle global ESTOP",
          "",
          "Send any message to prompt Antigravity directly.",
        ].join("\n"),
      );
      return;
    }

    if (cmd === "/status") {
      const snap = this.opts.bridge.getSnapshot();
      const lines = [
        `**Antigravity Status**`,
        `Session: \`${snap.sessionId?.slice(0, 10) ?? "none"}\` (${snap.sessionTitle})`,
        `Model: \`${snap.currentModelId || "default"}\` · Mode: \`${snap.currentModeId}\``,
        `State: \`${snap.activity}\` — ${snap.statusNote}`,
        `ESTOP: ${snap.paused ? "**PAUSED**" : "active (normal)"}`,
        `Workspace: \`${snap.cwd}\``,
      ];
      await this.sendTextSafe(chatId, lines.join("\n"));
      return;
    }

    if (cmd === "/quota") {
      const quota = await this.opts.bridge.refreshQuota();
      if (!quota || quota.error) {
        await this.sendTextSafe(
          chatId,
          `⚠ Quota unavailable: ${quota?.error ?? "run agy acp --login"}`,
          { disableHtml: true },
        );
        return;
      }
      const lines = [
        "**First-Party Quota Headroom**",
        `Gemini 5h: \`${formatBucketSummary(quota.gemini?.fiveHour)}\` · Weekly: \`${formatBucketSummary(quota.gemini?.weekly)}\``,
        `Claude/GPT 5h: \`${formatBucketSummary(quota.thirdParty?.fiveHour)}\` · Weekly: \`${formatBucketSummary(quota.thirdParty?.weekly)}\``,
      ];
      await this.sendTextSafe(chatId, lines.join("\n"));
      return;
    }

    if (cmd === "/model") {
      if (arg) {
        const res = await this.opts.bridge.setModel(arg);
        await this.sendTextSafe(chatId, res.ok ? `✓ ${res.message}` : `⚠ ${res.message}`, {
          disableHtml: true,
        });
        return;
      }
      const snap = this.opts.bridge.getSnapshot();
      const buttons = snap.models.slice(0, 8).map((m, idx) => [
        {
          text: `${m.modelId === snap.currentModelId ? "● " : ""}${m.name}`,
          callback_data: `md:${idx}`,
        },
      ]);
      await this.sendTextSafe(
        chatId,
        `Active model: \`${snap.currentModelId}\`\nTap a model to switch:`,
        buttons.length > 0 ? { reply_markup: { inline_keyboard: buttons } } : undefined,
      );
      return;
    }

    if (cmd === "/pivot") {
      const res = await this.opts.bridge.pivotModel(arg || undefined);
      await this.sendTextSafe(chatId, res.ok ? `⇄ ${res.message}` : `⚠ ${res.message}`, {
        disableHtml: true,
      });
      return;
    }

    if (cmd === "/sessions") {
      const sessions = await this.opts.bridge.refreshSessions();
      if (sessions.length === 0) {
        await this.sendTextSafe(chatId, "No saved sessions found.", { disableHtml: true });
        return;
      }
      const buttons = sessions.slice(0, 8).map((s) => [
        {
          text: `${(s.title || s.sessionId.slice(0, 10)).slice(0, 36)} (${s.sessionId.slice(0, 6)})`,
          callback_data: `rs:${s.sessionId.slice(0, 48)}`,
        },
      ]);
      await this.sendTextSafe(chatId, "Tap a session to resume:", {
        reply_markup: { inline_keyboard: buttons },
      });
      return;
    }

    if (cmd === "/resume") {
      if (!arg) {
        await this.sendTextSafe(chatId, "Usage: /resume <session-id-prefix>", { disableHtml: true });
        return;
      }
      const res = await this.opts.bridge.resumeSession(arg);
      await this.sendTextSafe(chatId, res.ok ? `✓ ${res.message}` : `⚠ ${res.message}`, {
        disableHtml: true,
      });
      return;
    }

    if (cmd === "/new" || cmd === "/reset") {
      const res = await this.opts.bridge.newSession();
      await this.sendTextSafe(chatId, `✦ ${res.message}`, { disableHtml: true });
      return;
    }

    if (cmd === "/stop" || cmd === "/cancel") {
      this.opts.bridge.cancelTurn();
      this.stopTyping();
      await this.sendTextSafe(chatId, "⏹ Cancelled active turn.", { disableHtml: true });
      return;
    }

    if (cmd === "/pause") {
      this.opts.bridge.setPaused(true, "Paused from Telegram /pause");
      await this.sendTextSafe(
        chatId,
        "🛑 **ESTOP ACTIVE** — automated tool approvals & prompts blocked. Send `/unpause` to resume.",
      );
      return;
    }

    if (cmd === "/unpause") {
      this.opts.bridge.setPaused(false, "Resumed from Telegram /unpause");
      await this.sendTextSafe(chatId, "▶ **ESTOP cleared** — Antigravity resumed.");
      return;
    }

    // Forward unrecognized slash commands (like /compact, /plan) straight to agy acp
    this.resetStreamState();
    this.startTyping(chatId);
    const res = await this.opts.bridge.sendPrompt(raw);
    this.stopTyping();
    if (!res.ok && res.error) {
      await this.sendTextSafe(chatId, `⚠ ${res.error}`, { disableHtml: true });
    }
  }

  private async handleCallbackQuery(cb: TelegramCallbackQuery): Promise<void> {
    if (!isAuthorizedTelegramUser(cb.from, this.opts.allowedUsers)) {
      await this.api("answerCallbackQuery", {
        callback_query_id: cb.id,
        text: "Unauthorized",
        show_alert: true,
      });
      return;
    }

    const data = cb.data ?? "";
    const chatId = cb.message?.chat.id ?? this.activeChatId;

    // Tool permission callback: `ap:<approvalId>:<optionIdx|deny>`
    if (data.startsWith("ap:")) {
      const [, approvalId, choice] = data.split(":");
      const pending = this.opts.bridge.getSnapshot().pendingApproval;
      if (!pending || pending.approvalId !== approvalId) {
        await this.api("answerCallbackQuery", {
          callback_query_id: cb.id,
          text: "Already resolved or expired",
        });
        return;
      }

      let optionId: string | null = null;
      if (choice !== "deny") {
        const idx = Number.parseInt(choice, 10);
        optionId = Number.isFinite(idx) ? (pending.options[idx]?.optionId ?? null) : null;
      }

      const res = this.opts.bridge.respondPermission(approvalId, optionId);
      await this.api("answerCallbackQuery", {
        callback_query_id: cb.id,
        text: res.message.slice(0, 180),
      });
      return;
    }

    // Inline model switcher: `md:<index>`
    if (data.startsWith("md:")) {
      const idx = Number.parseInt(data.slice(3), 10);
      const model = this.opts.bridge.getSnapshot().models[idx];
      if (!model) {
        await this.api("answerCallbackQuery", { callback_query_id: cb.id, text: "Model not found" });
        return;
      }
      const res = await this.opts.bridge.setModel(model.modelId);
      await this.api("answerCallbackQuery", { callback_query_id: cb.id, text: res.message });
      if (chatId && cb.message?.message_id) {
        await this.editMessageSafe(chatId, cb.message.message_id, `✓ ${res.message}`, {
          inline_keyboard: [],
        });
      }
      return;
    }

    // Inline session resumer: `rs:<sessionIdPrefix>`
    if (data.startsWith("rs:")) {
      const sid = data.slice(3);
      const res = await this.opts.bridge.resumeSession(sid);
      await this.api("answerCallbackQuery", { callback_query_id: cb.id, text: res.message });
      if (chatId && cb.message?.message_id) {
        await this.editMessageSafe(chatId, cb.message.message_id, `✓ ${res.message}`, {
          inline_keyboard: [],
        });
      }
      return;
    }

    await this.api("answerCallbackQuery", { callback_query_id: cb.id });
  }

  private resetStreamState(): void {
    this.streamMessageId = null;
    this.streamLastSentAt = 0;
    this.streamLastSentLen = 0;
    this.streamFloodStrikes = 0;
    if (this.streamTimer) {
      clearTimeout(this.streamTimer);
      this.streamTimer = null;
    }
  }

  private async handleBridgeEvent(event: BridgeEvent): Promise<void> {
    const chatId = this.activeChatId;
    if (!chatId) return;

    if (event.type === "delta") {
      if (this.streamFloodStrikes >= MAX_FLOOD_STRIKES) return;
      const now = Date.now();
      const deltaChars = event.fullText.length - this.streamLastSentLen;
      if (
        now - this.streamLastSentAt < this.opts.streamDebounceMs ||
        (this.streamMessageId !== null && deltaChars < 24)
      ) {
        return;
      }
      this.streamLastSentAt = now;
      this.streamLastSentLen = event.fullText.length;

      const preview =
        event.fullText.length > 3800
          ? `${event.fullText.slice(0, 3800)}… ▉`
          : `${event.fullText} ▉`;

      if (this.streamMessageId === null) {
        this.streamMessageId = await this.sendTextSafe(chatId, preview, { disableHtml: true });
      } else {
        await this.editMessageSafe(chatId, this.streamMessageId, preview);
      }
      return;
    }

    if (event.type === "turn_done") {
      this.stopTyping();
      const finalText = event.assistantText.trim();
      if (!finalText) {
        this.resetStreamState();
        return;
      }

      if (this.streamMessageId !== null && finalText.length <= TELEGRAM_MAX_LEN - 20) {
        const edited = await this.editMessageSafe(chatId, this.streamMessageId, finalText);
        if (!edited) {
          await this.sendTextSafe(chatId, finalText);
        }
      } else {
        // Delete preview and send properly chunked final messages if >4096 chars
        if (this.streamMessageId !== null) {
          await this.api("deleteMessage", {
            chat_id: chatId,
            message_id: this.streamMessageId,
          }).catch(() => {});
        }
        await this.sendTextSafe(chatId, finalText);
      }
      this.resetStreamState();
      return;
    }

    if (event.type === "permission_request") {
      await this.sendApprovalCard(chatId, event.approval);
      return;
    }

    if (event.type === "permission_resolved") {
      const card = this.approvalMessages.get(event.approvalId);
      if (card) {
        this.approvalMessages.delete(event.approvalId);
        const statusLine = event.optionId
          ? `✓ Approved (${event.optionId})`
          : `✖ ${event.reason ?? "Denied"}`;
        await this.editMessageSafe(
          card.chatId,
          card.messageId,
          `**Permission:** ${card.title}\n${statusLine}`,
          { inline_keyboard: [] },
        );
      }
    }
  }

  /**
   * Anti-truncation approval card:
   * If payload exceeds 1800 chars, sends verbatim payload first so user never blindly approves clipped text.
   * Uses compact <64-byte callback_data tokens (`ap:<id>:<idx>`).
   */
  private async sendApprovalCard(chatId: number, approval: PendingApproval): Promise<void> {
    const rawPayload =
      typeof approval.rawInput === "string"
        ? approval.rawInput
        : JSON.stringify(approval.rawInput ?? {}, null, 2);
    const scrubbedPayload = this.scrub(rawPayload);

    let cardText: string;
    if (scrubbedPayload.length > 1800) {
      await this.sendTextSafe(
        chatId,
        `⚠ Full payload for **${approval.title}**:\n\`\`\`\n${scrubbedPayload}\n\`\`\``,
      );
      cardText = `⚠ **Permission Required**\nTool: \`${approval.title}\`\n(Full payload shown above — tap an option below.)`;
    } else {
      cardText = `⚠ **Permission Required**\nTool: \`${approval.title}\`\n\`\`\`\n${scrubbedPayload}\n\`\`\``;
    }

    const row: Array<{ text: string; callback_data: string }> = approval.options.map((opt, idx) => ({
      text: opt.name.slice(0, 24),
      callback_data: `ap:${approval.approvalId}:${idx}`.slice(0, 64),
    }));
    if (row.length === 0) {
      row.push({ text: "Deny", callback_data: `ap:${approval.approvalId}:deny` });
    }

    // Group buttons 2 per row for easy thumb taps on iPhone
    const keyboard: Array<Array<{ text: string; callback_data: string }>> = [];
    for (let i = 0; i < row.length; i += 2) {
      keyboard.push(row.slice(i, i + 2));
    }

    const msgId = await this.sendTextSafe(chatId, cardText, {
      reply_markup: { inline_keyboard: keyboard },
    });
    if (msgId !== null) {
      this.approvalMessages.set(approval.approvalId, {
        chatId,
        messageId: msgId,
        title: approval.title,
      });
    }
  }
}
