import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AEOLUS_DIR } from "../store/discovery.js";
import { getActiveProfile } from "../store/profile.js";
import { buildEmbodyPrompt, formatEmbodyStatus, getEmbodyStatus } from "../store/embody.js";
import { redactSecrets } from "../store/redact.js";
import { applyBriefingCommand } from "../store/briefing.js";
import { applyWorkCommand } from "../store/workView.js";
import { applyConnectCommand } from "../store/composio.js";
import { applyRecallCommand } from "../store/deepRecall.js";
import { applyFlowCommand } from "../store/flows.js";
import { applyJournalCommand } from "../store/journal.js";
import {
  applyMissionCommand,
  cancelMission,
  discardMissionWorktree,
  executeMissionStep,
  formatMissionTelegramCard,
  getMissionWorktreeDiff,
  mergeMissionWorktree,
  pauseMission,
  resumeMission,
  type MissionCheckpoint,
  type MissionRecord,
} from "../store/missions.js";
import { applyPackCommand } from "../store/packs.js";
import { applySkillCommand } from "../store/skillInstaller.js";
import { applyWorldCommand } from "../store/worlds.js";
import { applyPeopleCommand } from "../store/people.js";
import { applyPresenceCommand } from "../store/proactive.js";
import { applyProjectCommand } from "../store/projects.js";
import { applyQuotaAutopilotCommand } from "../store/quotaAutopilot.js";
import {
  applyRemindCommand,
  completeReminder,
  snoozeReminder,
  type ReminderRecord,
} from "../store/reminders.js";
import { applyMcpCommand } from "../store/mcpHub.js";
import {
  formatToolHealthReport,
  testAllToolConnectors,
  testToolConnector,
} from "../store/toolHealth.js";
import { applyToolsCommand } from "../store/toolVault.js";
import { applyVoiceCommand } from "../store/voice.js";
import type { RemoteAcpBridge } from "./acpBridge.js";
import { CallbackStore } from "./callbackStore.js";
import { parseSendFileDirectives, resolveSafeOutboundFile } from "./fileTransfer.js";
import {
  isSpriteActivityState,
  listAvailableSpriteStates,
  resolveSpriteAsset,
} from "./spriteActivity.js";
import { formatLiveStepsCard } from "./liveStepsCard.js";
import { buildImaginePrompt } from "../store/memory.js";
import { PairingStore } from "./pairing.js";
import {
  isEstopActive,
  setEstopState,
  type UnauthorizedDmBehavior,
} from "./remoteConfig.js";

const DISCORD_API_BASE = "https://discord.com/api/v10";
const DISCORD_GATEWAY_URL = "wss://gateway.discord.gg/?v=10&encoding=json";
const DISCORD_MAX_MSG_CHARS = 1950;

export const DISCORD_INTENTS_BASE = (1 << 0) | (1 << 9) | (1 << 12); // GUILDS | GUILD_MESSAGES | DIRECT_MESSAGES
export const DISCORD_INTENTS_WITH_CONTENT = DISCORD_INTENTS_BASE | (1 << 15); // + MESSAGE_CONTENT

export interface RemoteChannelGateway {
  readonly channelName: string;
  start(): Promise<void>;
  stop(): void;
  verifyBot(): Promise<{ ok: boolean; username?: string; error?: string }>;
  notifyOwners(
    text: string,
    opts?: { isProactiveCheckIn?: boolean; forceVoice?: boolean; voiceText?: string },
  ): Promise<number>;
  notifyReminderDue(reminder: ReminderRecord): Promise<number>;
  notifyMissionUpdate(mission: MissionRecord, checkpoint: MissionCheckpoint): Promise<number>;
}

export interface DiscordSocketLike {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: string, listener: (ev: any) => void): void;
}

export interface DiscordApiResponse<T = any> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
}

export type DiscordApiFn = <T = any>(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  opts?: {
    body?: Record<string, unknown>;
    file?: { filename: string; content: Uint8Array | string; mimeType: string };
  },
) => Promise<DiscordApiResponse<T>>;

export interface DiscordAccessInput {
  userId: string;
  username?: string;
  isBot?: boolean;
  guildId?: string;
  channelId: string;
  content: string;
  botUserId: string | null;
  repliedToBot?: boolean;
  allowedUsers: string[];
  allowedGuilds: string[];
  allowedChannels: string[];
  requireMention: boolean;
  unauthorizedDmBehavior: UnauthorizedDmBehavior;
  isPairedUser: (userId: string) => boolean;
}

export type DiscordAccessDecision =
  | { allowed: true; isPrivate: boolean; cleanedText: string }
  | { allowed: false; reason: "bot" | "unauthorized_dm" | "unauthorized_guild" | "mention_required"; action: "ignore" | "pair" | "decline" };

export function evaluateDiscordAccess(input: DiscordAccessInput): DiscordAccessDecision {
  if (input.isBot || !input.userId) {
    return { allowed: false, reason: "bot", action: "ignore" };
  }

  const isPrivate = !input.guildId;
  const uid = String(input.userId).trim();

  if (isPrivate) {
    const isAllowlisted = input.allowedUsers.includes(uid) || input.isPairedUser(uid);
    if (!isAllowlisted) {
      return {
        allowed: false,
        reason: "unauthorized_dm",
        action: input.unauthorizedDmBehavior,
      };
    }
    return { allowed: true, isPrivate: true, cleanedText: input.content.trim() };
  }

  // Guild channel: strict fail-closed
  const gid = String(input.guildId).trim();
  if (!input.allowedGuilds.includes(gid)) {
    return { allowed: false, reason: "unauthorized_guild", action: "ignore" };
  }
  if (input.allowedChannels.length > 0 && !input.allowedChannels.includes(String(input.channelId).trim())) {
    return { allowed: false, reason: "unauthorized_guild", action: "ignore" };
  }

  let text = input.content.trim();
  if (input.requireMention && input.botUserId) {
    const mentionRe = new RegExp(`<@!?${input.botUserId}>`, "g");
    const hasMention = mentionRe.test(text);
    if (!hasMention && !input.repliedToBot) {
      return { allowed: false, reason: "mention_required", action: "ignore" };
    }
    text = text.replace(mentionRe, "").trim();
  }

  return { allowed: true, isPrivate: false, cleanedText: text };
}

export function chunkDiscordMessage(text: string, maxChars = DISCORD_MAX_MSG_CHARS): string[] {
  const clean = text.trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const chunks: string[] = [];
  let remaining = clean;
  while (remaining.length > maxChars) {
    let splitIdx = remaining.lastIndexOf("\n", maxChars);
    if (splitIdx < Math.floor(maxChars * 0.45)) {
      splitIdx = remaining.lastIndexOf(" ", maxChars);
    }
    if (splitIdx < Math.floor(maxChars * 0.45)) {
      splitIdx = maxChars;
    }
    chunks.push(remaining.slice(0, splitIdx).trim());
    remaining = remaining.slice(splitIdx).trim();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

export function createFetchDiscordApi(
  token: string,
  fetchFn: typeof fetch = fetch,
): DiscordApiFn {
  const cleanToken = token.trim();
  return async <T = any>(
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    path: string,
    opts?: {
      body?: Record<string, unknown>;
      file?: { filename: string; content: Uint8Array | string; mimeType: string };
    },
  ): Promise<DiscordApiResponse<T>> => {
    const url = path.startsWith("http") ? path : `${DISCORD_API_BASE}${path}`;
    for (let attempt = 0; attempt < 3; attempt++) {
      const headers: Record<string, string> = {
        Authorization: `Bot ${cleanToken}`,
        "User-Agent": "AeolusBot (https://github.com/ousiaresearch/aeolus-agent, 0.2)",
      };

      let reqBody: BodyInit | undefined;
      if (opts?.file) {
        const form = new FormData();
        if (opts.body) {
          form.append("payload_json", JSON.stringify(opts.body));
        }
        const blobPart: BlobPart =
          opts.file.content instanceof Uint8Array
            ? new Uint8Array(opts.file.content)
            : opts.file.content;
        form.append(
          "files[0]",
          new Blob([blobPart], { type: opts.file.mimeType }),
          opts.file.filename,
        );
        reqBody = form;
      } else if (opts?.body !== undefined) {
        headers["Content-Type"] = "application/json";
        reqBody = JSON.stringify(opts.body);
      }

      const res = await fetchFn(url, { method, headers, body: reqBody });
      if (res.status === 429 && attempt < 2) {
        let retryMs = 1200;
        try {
          const j = (await res.json()) as { retry_after?: number };
          if (typeof j.retry_after === "number" && j.retry_after > 0) {
            retryMs = Math.min(10_000, Math.ceil(j.retry_after * 1000) + 100);
          }
        } catch {
          // default retryMs
        }
        await Bun.sleep(retryMs);
        continue;
      }

      if (res.status === 204) {
        return { ok: true, status: 204 };
      }
      const text = await res.text();
      let parsed: any;
      try {
        parsed = text ? JSON.parse(text) : undefined;
      } catch {
        parsed = text;
      }
      if (!res.ok) {
        return {
          ok: false,
          status: res.status,
          error:
            typeof parsed === "object" && parsed?.message
              ? String(parsed.message)
              : `Discord HTTP ${res.status}`,
        };
      }
      return { ok: true, status: res.status, data: parsed as T };
    }
    return { ok: false, status: 429, error: "Discord rate limit exceeded" };
  };
}

export async function verifyDiscordBotToken(
  rawToken: string,
  fetchFn: typeof fetch = fetch,
): Promise<{ ok: true; bot: { id: string; username: string } } | { ok: false; error: string }> {
  const token = rawToken.trim();
  if (token.length < 24 || /\s/.test(token)) {
    return { ok: false, error: "Invalid Discord bot token format." };
  }
  const api = createFetchDiscordApi(token, fetchFn);
  const res = await api<{ id?: string; username?: string }>("GET", "/users/@me");
  if (!res.ok || !res.data?.id) {
    return { ok: false, error: res.error ?? "Discord /users/@me verification failed." };
  }
  return {
    ok: true,
    bot: { id: String(res.data.id), username: String(res.data.username ?? "aeolus-bot") },
  };
}

export interface DiscordGatewayOptions {
  token: string;
  bridge: RemoteAcpBridge;
  allowedUsers: string[];
  allowedGuilds?: string[];
  allowedChannels?: string[];
  requireMention?: boolean;
  unauthorizedDmBehavior?: UnauthorizedDmBehavior;
  dir?: string;
  pairingStore?: PairingStore;
  api?: DiscordApiFn;
  wsFactory?: (url: string) => DiscordSocketLike;
  onLog?: (line: string) => void;
}

export class DiscordGateway implements RemoteChannelGateway {
  readonly channelName = "discord";
  private readonly api: DiscordApiFn;
  private readonly pairingStore: PairingStore;
  private readonly callbackStore = new CallbackStore();
  private ws: DiscordSocketLike | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;
  private stopped = false;
  private seq: number | null = null;
  private sessionId: string | null = null;
  private resumeGatewayUrl: string | null = null;
  private awaitingHeartbeatAck = false;
  private usePrivilegedContentIntent = true;
  private botUserId: string | null = null;
  private botUsername: string | null = null;
  private dmChannelCache = new Map<string, string>();
  private turnQueue: Promise<void> = Promise.resolve();

  constructor(private readonly opts: DiscordGatewayOptions) {
    this.api = opts.api ?? createFetchDiscordApi(opts.token);
    this.pairingStore = opts.pairingStore ?? new PairingStore();
  }

  private log(msg: string): void {
    this.opts.onLog?.(msg);
  }

  private getProfileDir(): string {
    return this.opts.dir ?? this.opts.bridge.getOnboardingDir() ?? AEOLUS_DIR;
  }

  private scrub(text: string): string {
    return redactSecrets(text);
  }

  async verifyBot(): Promise<{ ok: boolean; username?: string; error?: string }> {
    const res = await this.api<{ id?: string; username?: string }>("GET", "/users/@me");
    if (!res.ok || !res.data?.id) {
      return { ok: false, error: res.error ?? "Discord auth failed" };
    }
    this.botUserId = String(res.data.id);
    this.botUsername = String(res.data.username ?? "aeolus");
    return { ok: true, username: this.botUsername };
  }

  async start(): Promise<void> {
    this.stopped = false;
    if (!this.botUserId) {
      await this.verifyBot();
    }
    this.connectGateway(this.resumeGatewayUrl ?? DISCORD_GATEWAY_URL);
  }

  stop(): void {
    this.stopped = true;
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    try {
      this.ws?.close(1000, "Aeolus shutdown");
    } catch {
      // ignore
    }
    this.ws = null;
  }

  getActiveIntents(): number {
    return this.usePrivilegedContentIntent
      ? DISCORD_INTENTS_WITH_CONTENT
      : DISCORD_INTENTS_BASE;
  }

  private connectGateway(url: string): void {
    if (this.stopped) return;
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.ws) {
      const prev = this.ws;
      this.ws = null;
      try {
        prev.close(1000, "Reconnecting");
      } catch {
        // ignore
      }
    }

    const ws = this.opts.wsFactory ? this.opts.wsFactory(url) : (new WebSocket(url) as unknown as DiscordSocketLike);
    this.ws = ws;

    ws.addEventListener("message", (ev: any) => {
      if (this.ws !== ws) return;
      const raw = typeof ev.data === "string" ? ev.data : String(ev.data ?? "");
      let payload: any;
      try {
        payload = JSON.parse(raw);
      } catch {
        return;
      }
      void this.handleGatewayPayload(payload);
    });

    ws.addEventListener("error", () => {
      if (this.ws !== ws) return;
      this.log("[discord] Gateway WebSocket error");
    });

    ws.addEventListener("close", (ev: any) => {
      if (this.ws !== ws) return;
      if (this.heartbeatTimer) {
        clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }
      if (this.stopped) return;
      const code = Number(ev?.code ?? 0);
      if (code === 4014 && this.usePrivilegedContentIntent) {
        // Privileged MESSAGE_CONTENT intent not enabled in Developer Portal: auto-fallback cleanly!
        this.usePrivilegedContentIntent = false;
        this.sessionId = null;
        this.seq = null;
        this.reconnectAttempts = 0;
        this.log(
          "[discord] MESSAGE_CONTENT intent not enabled in Developer Portal (4014) — falling back to DMs + @mentions mode.",
        );
        this.scheduleReconnect(500);
        return;
      }
      if (code === 4004) {
        this.log("[discord] Fatal authentication failure (4004) — check discord.token.");
        return;
      }
      const backoff = Math.min(30_000, 1500 * Math.pow(2, Math.min(4, this.reconnectAttempts++)));
      this.scheduleReconnect(backoff);
    });
  }

  private scheduleReconnect(delayMs: number): void {
    if (this.stopped) return;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.connectGateway(this.resumeGatewayUrl ?? DISCORD_GATEWAY_URL);
    }, delayMs);
  }

  async handleGatewayPayload(payload: {
    op: number;
    t?: string | null;
    s?: number | null;
    d?: any;
  }): Promise<void> {
    if (typeof payload.s === "number") {
      this.seq = payload.s;
    }

    switch (payload.op) {
      case 10: {
        // HELLO
        const intervalMs = Math.max(5000, Number(payload.d?.heartbeat_interval ?? 41_250));
        this.awaitingHeartbeatAck = false;
        if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = setInterval(() => {
          if (this.awaitingHeartbeatAck) {
            this.log("[discord] Heartbeat ACK timeout — reconnecting…");
            try {
              this.ws?.close(4000, "Heartbeat timeout");
            } catch {
              // ignore
            }
            return;
          }
          this.awaitingHeartbeatAck = true;
          this.ws?.send(JSON.stringify({ op: 1, d: this.seq }));
        }, intervalMs);

        if (this.sessionId && this.seq !== null) {
          this.ws?.send(
            JSON.stringify({
              op: 6,
              d: {
                token: this.opts.token.trim(),
                session_id: this.sessionId,
                seq: this.seq,
              },
            }),
          );
        } else {
          this.ws?.send(
            JSON.stringify({
              op: 2,
              d: {
                token: this.opts.token.trim(),
                intents: this.getActiveIntents(),
                properties: {
                  os: process.platform,
                  browser: "aeolus",
                  device: "aeolus",
                },
              },
            }),
          );
        }
        return;
      }
      case 1: {
        this.ws?.send(JSON.stringify({ op: 1, d: this.seq }));
        return;
      }
      case 11: {
        this.awaitingHeartbeatAck = false;
        return;
      }
      case 7: {
        try {
          this.ws?.close(4000, "Server requested reconnect");
        } catch {
          // ignore
        }
        return;
      }
      case 9: {
        const resumable = Boolean(payload.d);
        if (!resumable) {
          this.sessionId = null;
          this.seq = null;
        }
        if (this.ws) {
          const old = this.ws;
          this.ws = null;
          try {
            old.close(4000, "Invalid session");
          } catch {
            // ignore
          }
        }
        this.scheduleReconnect(1500);
        return;
      }
      case 0: {
        if (payload.t === "READY") {
          this.reconnectAttempts = 0;
          this.sessionId = payload.d?.session_id ?? null;
          this.resumeGatewayUrl = payload.d?.resume_gateway_url ?? null;
          if (payload.d?.user?.id) this.botUserId = String(payload.d.user.id);
          if (payload.d?.user?.username) this.botUsername = String(payload.d.user.username);
          this.log(`[discord] Gateway READY as @${this.botUsername ?? "aeolus"}`);
        } else if (payload.t === "MESSAGE_CREATE") {
          await this.handleMessageCreate(payload.d);
        } else if (payload.t === "INTERACTION_CREATE") {
          await this.handleInteractionCreate(payload.d);
        }
        return;
      }
    }
  }

  async sendMessage(
    channelId: string,
    text: string,
    opts?: {
      components?: Array<Record<string, unknown>>;
      file?: { filename: string; content: Uint8Array | string; mimeType: string };
    },
  ): Promise<boolean> {
    const scrubbed = this.scrub(text);
    const chunks = chunkDiscordMessage(scrubbed);
    if (chunks.length === 0 && !opts?.file) return false;

    if (chunks.length === 0 && opts?.file) {
      const r = await this.api("POST", `/channels/${channelId}/messages`, {
        body: { ...(opts.components ? { components: opts.components } : {}) },
        file: opts.file,
      });
      return r.ok;
    }

    let ok = true;
    for (let i = 0; i < chunks.length; i++) {
      const isLast = i === chunks.length - 1;
      const r = await this.api("POST", `/channels/${channelId}/messages`, {
        body: {
          content: chunks[i],
          ...(isLast && opts?.components ? { components: opts.components } : {}),
        },
        ...(isLast && opts?.file ? { file: opts.file } : {}),
      });
      if (!r.ok) ok = false;
    }
    return ok;
  }

  private async openDmChannel(userId: string): Promise<string | null> {
    const cached = this.dmChannelCache.get(userId);
    if (cached) return cached;
    const res = await this.api<{ id?: string }>("POST", "/users/@me/channels", {
      body: { recipient_id: userId },
    });
    if (res.ok && res.data?.id) {
      const cid = String(res.data.id);
      this.dmChannelCache.set(userId, cid);
      return cid;
    }
    return null;
  }

  private getOwnerUserIds(): string[] {
    const set = new Set<string>();
    for (const id of this.opts.allowedUsers) {
      if (id.trim()) set.add(id.trim());
    }
    for (const rec of this.pairingStore.listApproved("discord")) {
      if (rec.userId.trim()) set.add(rec.userId.trim());
    }
    return [...set];
  }

  async notifyOwners(text: string): Promise<number> {
    let delivered = 0;
    for (const uid of this.getOwnerUserIds()) {
      const dmId = await this.openDmChannel(uid);
      if (dmId && (await this.sendMessage(dmId, text))) {
        delivered++;
      }
    }
    return delivered;
  }

  async notifyReminderDue(reminder: ReminderRecord): Promise<number> {
    let delivered = 0;
    const text = `⏰ **Reminder:** ${reminder.text}${reminder.recurrence ? `\n_🔁 Repeats ${reminder.recurrence.label}_` : ""}`;
    for (const uid of this.getOwnerUserIds()) {
      const dmId = await this.openDmChannel(uid);
      if (!dmId) continue;
      const groupId = `drem-${reminder.id}-${Date.now()}`;
      const reg = (op: string) =>
        this.callbackStore.register({
          action: "reminder_action",
          payload: { op, id: reminder.id },
          ownerUserId: uid,
          chatId: 0,
          channelId: dmId,
          groupId,
          oneShot: true,
        });
      const components = [
        {
          type: 1,
          components: [
            { type: 2, style: 2, label: "⏰ Snooze 15m", custom_id: reg("snooze15") },
            { type: 2, style: 2, label: "⏰ Snooze 1h", custom_id: reg("snooze60") },
            { type: 2, style: 3, label: "✅ Done", custom_id: reg("done") },
          ],
        },
      ];
      if (await this.sendMessage(dmId, text, { components })) delivered++;
    }
    return delivered;
  }

  async notifyMissionUpdate(mission: MissionRecord, checkpoint: MissionCheckpoint): Promise<number> {
    let delivered = 0;
    const text = formatMissionTelegramCard(mission, checkpoint);
    for (const uid of this.getOwnerUserIds()) {
      const dmId = await this.openDmChannel(uid);
      if (!dmId) continue;
      const groupId = `dmis-${mission.id}-${Date.now()}`;
      const reg = (op: string) =>
        this.callbackStore.register({
          action: "mission_action",
          payload: { op, id: mission.id },
          ownerUserId: uid,
          chatId: 0,
          channelId: dmId,
          groupId,
          oneShot: true,
        });
      const buttons: Array<Record<string, unknown>> = [];
      if (mission.status === "active") {
        buttons.push({ type: 2, style: 2, label: "⏸ Pause", custom_id: reg("pause") });
        buttons.push({ type: 2, style: 4, label: "🛑 Cancel", custom_id: reg("cancel") });
      } else if (mission.status === "paused" || mission.status === "paused_estop") {
        buttons.push({ type: 2, style: 3, label: "▶ Resume", custom_id: reg("resume") });
        if (mission.worktreePath) {
          buttons.push({ type: 2, style: 2, label: "📄 Diff", custom_id: reg("diff") });
        }
        buttons.push({ type: 2, style: 4, label: "🛑 Cancel", custom_id: reg("cancel") });
      } else if (mission.status === "completed" && mission.worktreePath) {
        buttons.push({ type: 2, style: 3, label: "✅ Merge", custom_id: reg("merge") });
        buttons.push({ type: 2, style: 2, label: "📄 Diff", custom_id: reg("diff") });
        buttons.push({ type: 2, style: 4, label: "🗑 Discard", custom_id: reg("discard") });
      }
      const components = buttons.length > 0 ? [{ type: 1, components: buttons }] : undefined;
      if (await this.sendMessage(dmId, text, { components })) delivered++;
    }
    return delivered;
  }

  async handleMessageCreate(msg: any): Promise<void> {
    if (!msg || !msg.author || !msg.channel_id) return;
    const userId = String(msg.author.id ?? "");
    const channelId = String(msg.channel_id);
    const guildId = msg.guild_id ? String(msg.guild_id) : undefined;
    const repliedToBot = Boolean(
      this.botUserId && msg.referenced_message?.author?.id && String(msg.referenced_message.author.id) === this.botUserId,
    );

    const decision = evaluateDiscordAccess({
      userId,
      username: msg.author.username,
      isBot: Boolean(msg.author.bot),
      guildId,
      channelId,
      content: String(msg.content ?? ""),
      botUserId: this.botUserId,
      repliedToBot,
      allowedUsers: this.opts.allowedUsers,
      allowedGuilds: this.opts.allowedGuilds ?? [],
      allowedChannels: this.opts.allowedChannels ?? [],
      requireMention: this.opts.requireMention !== false,
      unauthorizedDmBehavior: this.opts.unauthorizedDmBehavior ?? "ignore",
      isPairedUser: (uid) => this.pairingStore.isApproved("discord", uid),
    });

    if (!decision.allowed) {
      if (decision.reason === "unauthorized_dm" && decision.action === "pair") {
        const req = this.pairingStore.requestCode("discord", userId, msg.author.username);
        if (req.ok && req.code) {
          await this.sendMessage(
            channelId,
            `🔐 Pairing code: \`${req.code}\`\nApprove on your host with: \`aeolus pairing approve discord ${req.code}\``,
          );
        }
      } else if (decision.reason === "unauthorized_dm" && decision.action === "decline") {
        await this.sendMessage(channelId, "🔒 This Aeolus instance is private.");
      }
      return;
    }

    const text = decision.cleanedText;
    if (!text) return;

    if (text.startsWith("/") || text.startsWith("!")) {
      const handled = await this.handleCommand(channelId, text.replace(/^!/, "/"), decision.isPrivate);
      if (handled) return;
    }

    // Queue turn on the shared ACP bridge (isolated so an error never poisons future turns)
    await this.enqueuePromptTurn(channelId, text);
  }

  private cleanDiscordReply(raw: string): string {
    return raw
      .replace(/<aeolus-hatch\b[^>]*>[\s\S]*?<\/aeolus-hatch>/gi, "")
      .replace(/<aeolus-choices\b[^>]*>[\s\S]*?<\/aeolus-choices>/gi, "")
      .trim();
  }

  private async enqueuePromptTurn(channelId: string, promptText: string): Promise<void> {
    const run = this.turnQueue.then(async () => {
      if (isEstopActive()) {
        await this.sendMessage(channelId, "🛑 Global ESTOP is active. Use `/unpause` in a DM to resume.");
        return;
      }
      let liveStepsMsgId: string | null = null;
      const liveStepsStartedAt = Date.now();
      let liveStepsUpdateChain: Promise<void> = Promise.resolve();
      const emitTyping = () => {
        void this.api("POST", `/channels/${channelId}/typing`).catch(() => {});
      };
      emitTyping();
      const typingTimer = setInterval(emitTyping, 7500);
      const unsubSteps = this.opts.bridge.subscribe((ev) => {
        if (ev.type !== "live_steps") return;
        const card = formatLiveStepsCard(ev.steps, {
          elapsedMs: Date.now() - liveStepsStartedAt,
        });
        liveStepsUpdateChain = liveStepsUpdateChain
          .then(async () => {
            if (!liveStepsMsgId) {
              const created = await this.api<{ id?: string }>("POST", `/channels/${channelId}/messages`, {
                body: { content: this.scrub(card).slice(0, 1950) },
              });
              if (created.ok && created.data?.id) liveStepsMsgId = String(created.data.id);
            } else {
              await this.api("PATCH", `/channels/${channelId}/messages/${liveStepsMsgId}`, {
                body: { content: this.scrub(card).slice(0, 1950) },
              });
            }
          })
          .catch(() => {});
      });
      let res: Awaited<ReturnType<RemoteAcpBridge["sendPrompt"]>>;
      try {
        res = await this.opts.bridge.sendPrompt(promptText);
      } finally {
        clearInterval(typingTimer);
        unsubSteps();
        await liveStepsUpdateChain.catch(() => {});
      }
      if (!res.ok) {
        await this.sendMessage(channelId, `⚠ ${res.error ?? "Turn failed"}`);
        return;
      }
      const parsedFiles = parseSendFileDirectives(res.assistantText);
      const replyBody = this.cleanDiscordReply(parsedFiles.cleanText);
      if (replyBody) {
        await this.sendMessage(channelId, replyBody);
      }
      const snap = this.opts.bridge.getSnapshot();
      for (const f of parsedFiles.files.slice(0, 4)) {
        const resolved = resolveSafeOutboundFile(f.path, {
          cwd: snap.cwd,
          sessionId: snap.sessionId,
          maxBytes: 10 * 1024 * 1024,
        });
        if (resolved.ok) {
          await this.sendMessage(channelId, f.caption ? this.scrub(f.caption) : "", {
            file: {
              filename: resolved.filename,
              content: resolved.bytes,
              mimeType: resolved.mimeType,
            },
          });
        }
      }
    }).catch(async (err) => {
      const msg = err instanceof Error ? err.message : String(err);
      this.log(`[discord] turn error: ${msg}`);
      try {
        await this.sendMessage(channelId, `⚠ Turn failed: ${msg}`);
      } catch {
        // ignore secondary send failure
      }
    });
    this.turnQueue = run;
    await run;
  }

  async handleCommand(channelId: string, rawText: string, isPrivate: boolean): Promise<boolean> {
    const sp = rawText.indexOf(" ");
    const cmd = (sp === -1 ? rawText : rawText.slice(0, sp)).toLowerCase();
    const arg = sp === -1 ? "" : rawText.slice(sp + 1).trim();
    const dir = this.getProfileDir();
    const snap = this.opts.bridge.getSnapshot();

    const requireDm = async (label: string): Promise<boolean> => {
      if (isPrivate) return true;
      await this.sendMessage(channelId, `🔒 ${label} is restricted to a private DM.`);
      return false;
    };

    switch (cmd) {
      case "/help":
        await this.sendMessage(
          channelId,
          [
            "☀ **Aeolus Discord Commands**",
            "• `/status` · `/briefing` · `/pivot` · `/yolo` (DM only) · `/pause` · `/unpause`",
            "• `/mission` · `/recall` · `/remind` · `/journal` · `/people` · `/flow`",
            "• `/connect` · `/project` · `/pack` · `/quota` · `/tools` · `/mcp` · `/world` · `/voice` · `/presence`",
          ].join("\n"),
        );
        return true;
      case "/status":
        await this.sendMessage(
          channelId,
          `☀ **Aeolus Ready** · model: \`${snap.currentModelId || "default"}\` · yolo: ${snap.yolo ? "ON" : "OFF"} · paused: ${isEstopActive() ? "ESTOP" : "no"} · cwd: \`${snap.cwd}\``,
        );
        return true;
      case "/yolo": {
        if (!(await requireDm("Pure YOLO mode"))) return true;
        const next = arg === "off" ? false : arg === "on" ? true : !snap.yolo;
        this.opts.bridge.setYolo(next);
        await this.sendMessage(channelId, next ? "⚡ Pure YOLO **ON** (private DM)." : "🛡 Pure YOLO **OFF**.");
        return true;
      }
      case "/pause":
        if (!(await requireDm("Global ESTOP"))) return true;
        setEstopState(true, "Paused from Discord DM");
        this.opts.bridge.setPaused(true, "Paused from Discord DM");
        await this.sendMessage(channelId, "🛑 Global ESTOP engaged.");
        return true;
      case "/unpause":
        if (!(await requireDm("Clearing ESTOP"))) return true;
        setEstopState(false);
        this.opts.bridge.setPaused(false);
        await this.sendMessage(channelId, "▶ Global ESTOP cleared.");
        return true;
      case "/pivot": {
        if (!(await requireDm("Model pool pivot"))) return true;
        const r = await this.opts.bridge.pivotModel(arg || undefined);
        await this.sendMessage(channelId, r.message);
        return true;
      }
      case "/briefing": {
        const out = await applyBriefingCommand(arg, { dir, cwd: snap.cwd });
        await this.sendMessage(channelId, out.message);
        return true;
      }
      case "/remind":
      case "/reminders": {
        const eff = cmd === "/reminders" && !arg ? "list" : arg;
        const sub = (eff.split(/\s+/)[0] ?? "").toLowerCase();
        if (sub && sub !== "list" && sub !== "ls" && !(await requireDm("Modifying reminders"))) return true;
        await this.sendMessage(channelId, applyRemindCommand(eff, { dir }).message);
        return true;
      }
      case "/recall": {
        const sub = (arg.split(/\s+/)[0] ?? "").toLowerCase();
        const mut = ["save", "note", "add", "ingest", "sync", "forget", "delete", "rm", "auto"].includes(sub);
        if (mut && !(await requireDm("Modifying Deep Recall"))) return true;
        const out = await applyRecallCommand(arg, { dir, cwd: snap.cwd });
        await this.sendMessage(channelId, out.message);
        return true;
      }
      case "/work": {
        const out = applyWorkCommand(arg, {
          actorOwner: "local",
          owner: "local",
          surface: "discord",
          dir,
        });
        await this.sendMessage(channelId, out.message);
        return true;
      }
      case "/mission":
      case "/missions": {
        const eff = cmd === "/missions" && !arg ? "list" : arg;
        const sub = (eff.split(/\s+/)[0] ?? "").toLowerCase();
        if (sub && !["list", "ls", "status", "show", "diff"].includes(sub) && !(await requireDm("Controlling missions"))) {
          return true;
        }
        const mOut = applyMissionCommand(eff, { dir, cwd: snap.cwd });
        await this.sendMessage(channelId, mOut.message);
        if (mOut.ok && mOut.needsStep) {
          if (this.opts.bridge.isBusy()) {
            await this.sendMessage(
              channelId,
              "⏳ Bridge is busy — mission step queued for the next idle daemon tick.",
            );
          } else {
            const stepped = await executeMissionStep(mOut.needsStep, {
              dir,
              admission: { currentWorkspace: snap.cwd },
              invokeStep: (prompt) => this.opts.bridge.runProactiveCheckIn(prompt, { timeoutMs: 180_000 }),
            });
            if (stepped.ok) {
              await this.sendMessage(channelId, formatMissionTelegramCard(stepped.mission, stepped.checkpoint));
            } else {
              await this.sendMessage(channelId, `⚠ Mission step error: ${stepped.error}`);
            }
          }
        }
        return true;
      }
      case "/journal": {
        const sub = (arg.split(/\s+/)[0] ?? "").toLowerCase();
        if (sub && !["today", "week", "streaks", "status", "help"].includes(sub) && !(await requireDm("Journal writes"))) {
          return true;
        }
        await this.sendMessage(channelId, applyJournalCommand(arg, { dir }).message);
        return true;
      }
      case "/people": {
        const sub = (arg.split(/\s+/)[0] ?? "").toLowerCase();
        if (sub && !["list", "ls", "show", "help"].includes(sub) && !(await requireDm("People graph writes"))) {
          return true;
        }
        await this.sendMessage(channelId, applyPeopleCommand(arg, { dir }).message);
        return true;
      }
      case "/flow":
      case "/flows": {
        const eff = cmd === "/flows" && !arg ? "list" : arg;
        const sub = (eff.split(/\s+/)[0] ?? "").toLowerCase();
        if (sub && !["list", "ls", "history", "audit", "help"].includes(sub) && !(await requireDm("Modifying flows"))) {
          return true;
        }
        await this.sendMessage(channelId, applyFlowCommand(eff, { dir }).message);
        return true;
      }
      case "/quota": {
        const sub = (arg.split(/\s+/)[0] ?? "").toLowerCase();
        if (sub && !["status", "help"].includes(sub) && !(await requireDm("Quota previews and settings changes"))) return true;
        const outcome = applyQuotaAutopilotCommand(arg, { dir, quota: snap.quota, modelId: snap.currentModelId, profile: getActiveProfile() });
        await this.sendMessage(channelId, outcome.message);
        return true;
      }
      case "/skill": {
        const subParts = arg.trim().toLowerCase().split(/\s+/).filter(Boolean);
        const sub0 = subParts[0] ?? "";
        const sub1 = subParts[1] ?? "";
        const isMutating =
          sub0 === "install" ||
          sub0 === "add" ||
          sub0 === "enable" ||
          sub0 === "rm" ||
          sub0 === "remove" ||
          sub0 === "delete" ||
          sub0 === "disable" ||
          (sub0 === "pack" &&
            (sub1 === "install" ||
              sub1 === "add" ||
              sub1 === "enable" ||
              sub1 === "rm" ||
              sub1 === "remove" ||
              sub1 === "disable"));
        if (isMutating && !(await requireDm("Modifying skills"))) return true;
        const out = await applySkillCommand(arg, { dir, cwd: snap.cwd });
        await this.sendMessage(channelId, out.message);
        return true;
      }
      case "/connect": {
        if (!(await requireDm("OAuth app connections"))) return true;
        const out = await applyConnectCommand(arg, { dir });
        await this.sendMessage(channelId, out.message);
        return true;
      }
      case "/project":
      case "/projects": {
        const eff = cmd === "/projects" && !arg ? "list" : arg;
        const out = applyProjectCommand(eff, { dir, cwd: snap.cwd });
        if (out.ok && out.switchTo && isPrivate) {
          const sw = await this.opts.bridge.switchWorkspace(out.switchTo.path);
          await this.sendMessage(channelId, sw.ok ? out.message : sw.message);
        } else {
          await this.sendMessage(channelId, out.message);
        }
        return true;
      }
      case "/pack": {
        const out = await applyPackCommand(arg, { profileDir: dir, cwd: snap.cwd });
        await this.sendMessage(channelId, out.message);
        return true;
      }
      case "/tools": {
        if (!(await requireDm("Tool Vault"))) return true;
        const out = applyToolsCommand(arg, { dir });
        if (out.testTarget) {
          const results =
            out.testTarget === "all"
              ? await testAllToolConnectors({ dir })
              : [await testToolConnector(out.testTarget, { dir })];
          await this.sendMessage(channelId, formatToolHealthReport(results));
          return true;
        }
        await this.sendMessage(channelId, out.message);
        return true;
      }
      case "/mcp": {
        const sub = (arg.trim().toLowerCase().split(/\s+/)[0] ?? "");
        const isReadOnly =
          sub === "" ||
          sub === "list" ||
          sub === "status" ||
          sub === "catalog" ||
          sub === "doctor" ||
          sub === "help" ||
          sub === "-h" ||
          sub === "--help";
        if (!isReadOnly && !(await requireDm("Managing MCP servers"))) return true;
        const out = applyMcpCommand(arg, {
          dir,
          profile: getActiveProfile(),
          scriptPath: join(import.meta.dir, "..", "index.tsx"),
        });
        await this.sendMessage(channelId, out.message);
        return true;
      }
      case "/world": {
        const sub = (arg.trim().toLowerCase().split(/\s+/)[0] ?? "");
        const isReadOnly =
          sub === "" ||
          sub === "list" ||
          sub === "status" ||
          sub === "help" ||
          sub === "-h" ||
          sub === "--help";
        if (!isReadOnly && !(await requireDm("Managing Living Worlds"))) return true;
        const out = await applyWorldCommand(arg, { dir });
        await this.sendMessage(channelId, out.message);
        return true;
      }
      case "/voice":
        if (!(await requireDm("Voice settings"))) return true;
        await this.sendMessage(channelId, applyVoiceCommand(arg, { dir }).message);
        return true;
      case "/presence":
        if (!(await requireDm("Presence settings"))) return true;
        await this.sendMessage(channelId, applyPresenceCommand(arg, { dir }).message);
        return true;
      case "/sprite": {
        const sub = arg.trim().toLowerCase();
        if (sub.startsWith("test")) {
          const reqState = sub.replace(/^test\s*/, "").trim() || "celebrating";
          if (!isSpriteActivityState(reqState)) {
            await this.sendMessage(
              channelId,
              `⚠ Unknown sprite state \`${reqState}\`. Valid states: \`idle\`, \`thinking\`, \`working\`, \`listening\`, \`celebrating\`.`,
            );
            return true;
          }
          const asset = resolveSpriteAsset(reqState, { profileDir: dir, workspaceDir: snap.cwd });
          if (!asset) {
            await this.sendMessage(channelId, `No sprite installed for \`${reqState}\`. Run \`/embody\` to create one.`);
            return true;
          }
          await this.sendMessage(channelId, `🎞 Companion sprite preview (\`${reqState}\`):`, {
            file: { filename: asset.filename, content: readFileSync(asset.path), mimeType: asset.mimeType },
          });
          return true;
        }
        const found = listAvailableSpriteStates({ profileDir: dir, workspaceDir: snap.cwd });
        const keys = Object.keys(found);
        await this.sendMessage(
          channelId,
          keys.length > 0
            ? `🎞 Companion sprites installed: ${keys.map((k) => `\`${k}\``).join(", ")}.\nTry \`/sprite test ${keys[0]}\` or \`/embody status\`.`
            : "🎞 No companion sprite pack installed yet. Run `/embody <brief>` to design and compile one.",
        );
        return true;
      }
      case "/embody": {
        const sub = arg.trim().toLowerCase();
        if (sub === "status") {
          await this.sendMessage(channelId, formatEmbodyStatus(getEmbodyStatus({ profileDir: dir, workspaceDir: snap.cwd })));
          return true;
        }
        if (!(await requireDm("Companion embodiment"))) return true;
        if (isEstopActive()) {
          await this.sendMessage(channelId, "🛑 Global ESTOP is active. Use `/unpause` in a DM to resume.");
          return true;
        }
        const prompt = buildEmbodyPrompt(arg.trim(), { profileDir: dir, workspaceDir: snap.cwd });
        await this.sendMessage(channelId, "✨ Launching companion `/embody` pipeline on first-party `agy` quota…");
        await this.enqueuePromptTurn(channelId, prompt);
        return true;
      }
      case "/imagine": {
        if (!arg) {
          await this.sendMessage(channelId, "🎨 Usage: `/imagine <brief> [--provider native|openai|fal]` (zero-key native Nano Banana by default).");
          return true;
        }
        const built = buildImaginePrompt(arg);
        await this.sendMessage(channelId, built.provider === "native" ? "🎨 Generating image via native `agy` Nano Banana…" : `🎨 Generating image via \`${built.provider}\`…`);
        await this.enqueuePromptTurn(channelId, built.prompt);
        return true;
      }
      case "/swarm": {
        const prompt = arg
          ? `Coordinate a native Antigravity /swarm for: ${arg}\nUse the native \`swarm\` tool (workspace:"share" for parallel editors) and summarize worker states.`
          : `Check active native /swarm status using \`swarm\` action="status".`;
        await this.sendMessage(channelId, arg ? "🐝 Launching native `agy` `/swarm`…" : "🐝 Checking `/swarm` status…");
        await this.enqueuePromptTurn(channelId, prompt);
        return true;
      }
      case "/workflow": {
        if (!arg) {
          await this.sendMessage(channelId, "⚙ Usage: `/workflow <multi-file audit or staged pipeline task>`");
          return true;
        }
        await this.sendMessage(channelId, "⚙ Launching native `agy` `run_workflow`…");
        await this.enqueuePromptTurn(
          channelId,
          `Use Antigravity's native \`run_workflow\` tool to orchestrate:\n${arg}`,
        );
        return true;
      }
      default:
        return false;
    }
  }

  async handleInteractionCreate(interaction: any): Promise<void> {
    if (!interaction || interaction.type !== 3) return; // MESSAGE_COMPONENT button click
    const customId = String(interaction.data?.custom_id ?? "");
    const actorUserId = String(interaction.member?.user?.id ?? interaction.user?.id ?? "");
    const interactionId = String(interaction.id ?? "");
    const interactionToken = String(interaction.token ?? "");
    const resolved = this.callbackStore.resolve(customId, actorUserId);

    const respond = async (content: string) => {
      await this.api("POST", `/interactions/${interactionId}/${interactionToken}/callback`, {
        body: {
          type: 4,
          data: { content: this.scrub(content), flags: 64 },
        },
      });
    };

    if (!resolved.ok) {
      await respond("⏳ This button expired or belongs to another operator.");
      return;
    }

    const rec = resolved.record;
    const dir = this.getProfileDir();

    if (rec.action === "reminder_action") {
      const op = String(rec.payload.op ?? "");
      const id = String(rec.payload.id ?? "");
      if (op === "snooze15" || op === "snooze60") {
        const res = snoozeReminder(id, op === "snooze60" ? 60 : 15, { dir });
        await respond(res.message);
        return;
      }
      await respond(completeReminder(id, { dir }).message);
      return;
    }

    if (rec.action === "mission_action") {
      const op = String(rec.payload.op ?? "");
      const id = String(rec.payload.id ?? "");
      if (op === "pause") {
        const r = pauseMission(id, dir);
        await respond(r.ok ? `⏸ Paused mission \`${r.mission.id}\`.` : `⚠ ${r.error}`);
      } else if (op === "resume") {
        const r = resumeMission(id, { dir });
        await respond(r.ok ? `▶ Resumed mission \`${r.mission.id}\`.` : `⚠ ${r.error}`);
      } else if (op === "diff") {
        const r = getMissionWorktreeDiff(id, dir);
        await respond(r.ok ? r.summary : `⚠ ${r.error}`);
      } else if (op === "merge") {
        const r = mergeMissionWorktree(id, dir);
        await respond(r.ok ? r.message : `⚠ ${r.error}`);
      } else if (op === "discard") {
        const r = discardMissionWorktree(id, dir);
        await respond(r.ok ? r.message : `⚠ ${r.error}`);
      } else {
        const r = cancelMission(id, dir);
        await respond(r.ok ? `🛑 Cancelled mission \`${r.mission.id}\`.` : `⚠ ${r.error}`);
      }
      return;
    }

    if (rec.action === "quota_pivot") {
      const r = await this.opts.bridge.pivotModel();
      await respond(r.message);
      return;
    }

    await respond("Done.");
  }

  /** Helper for deterministic tests to register a button token cleanly. */
  registerTestCallback(input: {
    action: "reminder_action" | "mission_action" | "quota_pivot";
    payload: Record<string, unknown>;
    ownerUserId: string;
    channelId: string;
  }): string {
    return this.callbackStore.register({
      action: input.action,
      payload: input.payload,
      ownerUserId: input.ownerUserId,
      chatId: 0,
      channelId: input.channelId,
      groupId: `test-${randomBytes(3).toString("hex")}`,
      oneShot: true,
    });
  }
}
