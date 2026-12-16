import { randomBytes, timingSafeEqual } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { networkInterfaces } from "node:os";
import { dirname, join } from "node:path";
import { saveJsonAtomic } from "../setup/configBackup.js";
import { AEOLUS_DIR } from "../store/discovery.js";

export const REMOTE_CONFIG_PATH = join(AEOLUS_DIR, "remote.json");
export const TELEGRAM_TOKEN_PATH = join(AEOLUS_DIR, "telegram.token");
export const DISCORD_TOKEN_PATH = join(AEOLUS_DIR, "discord.token");
export const ESTOP_PATH = join(AEOLUS_DIR, "ESTOP");
export const REMOTE_DAEMON_STATE_PATH = join(AEOLUS_DIR, "remote-daemon.json");
export const REMOTE_DAEMON_PID_PATH = join(AEOLUS_DIR, "remote-daemon.pid");
export const REMOTE_LOGS_DIR = join(AEOLUS_DIR, "logs");

export type RemoteTunnelMode =
  | "auto"
  | "cloudflared-named"
  | "cloudflared"
  | "tailscale"
  | "none";

export type UnauthorizedDmBehavior = "ignore" | "pair" | "decline";
export type ToolVerbosityMode = "off" | "compact" | "normal" | "verbose" | "log";
export type TelegramNotificationMode = "important" | "all";
export type TelegramStreamingTransport = "auto" | "draft" | "edit" | "off";

export interface RemoteConfig {
  webPort: number;
  webHost: string;
  webToken: string;
  tunnelMode: RemoteTunnelMode;
  /** Optional persistent Cloudflare Named Tunnel name/UUID (stable HTTPS URL, no trycloudflare rotation). */
  cloudflaredTunnelName?: string;
  /** Public HTTPS base URL mapped to the named Cloudflare Tunnel (e.g. `https://agy.example.com`). */
  cloudflaredPublicUrl?: string;
  /** Optional Cloudflare Zero Trust connector token (`cloudflared tunnel run --token ...`). */
  cloudflaredTunnelToken?: string;
  daemonCwd?: string;
  telegramAllowedUsers: string[];
  /** Sender-scoped group allowlist (numeric user IDs). Separate from DM `telegramAllowedUsers`. */
  telegramGroupAllowedUsers: string[];
  /** Chat-scoped hard gate for groups/supergroups/channels (numeric chat IDs; empty = deny all groups). */
  telegramGroupAllowedChats: string[];
  /** Require `@botusername` mention or reply-to-bot in group chats (default: true). */
  telegramRequireMention: boolean;
  /** How unauthorized DMs are handled: fail-closed `ignore` (default), `pair` (8-char code), or `decline` (once/24h). */
  telegramUnauthorizedDmBehavior: UnauthorizedDmBehavior;
  /** Custom polite decline message when `telegramUnauthorizedDmBehavior === "decline"`. */
  telegramDeclineMessage?: string;
  /** Tool progress verbosity mode in Telegram (`off | compact | normal | verbose | log`). */
  telegramToolVerbosity: ToolVerbosityMode;
  /** Push notification volume (`important`: silent progress/streams, only final replies & approvals ring; `all`: every message rings). */
  telegramNotifications: TelegramNotificationMode;
  /** Delete transient tool-progress bubbles when a turn finishes cleanly (preserved on failure). */
  telegramCleanupProgress: boolean;
  /** Streaming transport (`auto`: Bot API 9.5 `sendMessageDraft` in DMs + `edit` fallback; `draft`; `edit`; `off`). */
  telegramStreamingTransport: TelegramStreamingTransport;
  telegramStreamDebounceMs: number;
  telegramApprovalTimeoutMs: number;
  /** Automatically run `/compact` before a Telegram turn when prompt cache is already cold and context >= softPinTokens (default: false). */
  telegramColdCacheAutoCompact?: boolean;
  /** Persist private-DM YOLO auto-approval across daemon restarts (never applies to shared groups; keeps hard-deny & ESTOP). */
  telegramPrivateDmYolo?: boolean;
  /** Optional outgoing Discord webhook URL for proactive schedule/goal/webhook alerts. */
  discordWebhookUrl?: string;
  /** Optional outgoing Slack webhook URL for proactive schedule/goal/webhook alerts. */
  slackWebhookUrl?: string;
  /** Native Discord bot DM allowlist (string snowflake user IDs; fail-closed when empty). */
  discordAllowedUsers?: string[];
  /** Native Discord bot guild allowlist (string snowflake guild IDs; fail-closed when empty). */
  discordAllowedGuilds?: string[];
  /** Optional channel-scoped allowlist inside allowed guilds (empty = any channel in allowed guild). */
  discordAllowedChannels?: string[];
  /** Require @bot mention or reply-to-bot in Discord guild channels (default: true). */
  discordRequireMention?: boolean;
  /** How unauthorized Discord DMs are handled: ignore (default), pair, or decline. */
  discordUnauthorizedDmBehavior?: UnauthorizedDmBehavior;
  redactRemoteOutputs: boolean;
}

export const DEFAULT_REMOTE_CONFIG: RemoteConfig = {
  webPort: 8787,
  webHost: "127.0.0.1",
  webToken: "",
  tunnelMode: "auto",
  telegramAllowedUsers: [],
  telegramGroupAllowedUsers: [],
  telegramGroupAllowedChats: [],
  telegramRequireMention: true,
  telegramUnauthorizedDmBehavior: "ignore",
  telegramToolVerbosity: "compact",
  telegramNotifications: "important",
  telegramCleanupProgress: true,
  telegramStreamingTransport: "auto",
  telegramStreamDebounceMs: 900,
  telegramApprovalTimeoutMs: 300_000,
  telegramColdCacheAutoCompact: false,
  telegramPrivateDmYolo: false,
  redactRemoteOutputs: true,
};

export interface RemoteDaemonState {
  pid: number;
  startedAt: string;
  cwd: string;
  port: number | null;
  localUrl: string | null;
  lanUrl: string | null;
  publicUrl: string | null;
  tunnelProvider: string;
  telegramEnabled: boolean;
  telegramBotUsername: string | null;
  sessionId: string | null;
}

export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM means process exists but owned by another user; ESRCH means dead
    const code = (err as NodeJS.ErrnoException)?.code;
    return code === "EPERM";
  }
}

export function readRemoteDaemonState(
  statePath = REMOTE_DAEMON_STATE_PATH,
): (RemoteDaemonState & { alive: boolean }) | null {
  if (!existsSync(statePath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(statePath, "utf8")) as RemoteDaemonState;
    return {
      ...parsed,
      alive: isProcessAlive(parsed.pid),
    };
  } catch {
    return null;
  }
}

export function writeRemoteDaemonState(
  state: RemoteDaemonState,
  statePath = REMOTE_DAEMON_STATE_PATH,
): void {
  saveJsonAtomic(statePath, state);
  try {
    chmodSync(statePath, 0o600);
  } catch {
    // ignore
  }
}

export function clearRemoteDaemonState(statePath = REMOTE_DAEMON_STATE_PATH): void {
  if (existsSync(statePath)) {
    try {
      unlinkSync(statePath);
    } catch {
      // ignore
    }
  }
}

export function generateSecureToken(bytes = 24): string {
  return randomBytes(bytes).toString("hex");
}

export function constantTimeTokenEqual(a: string, b: string): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function loadRemoteConfig(configPath = REMOTE_CONFIG_PATH): RemoteConfig {
  try {
    if (!existsSync(configPath)) return { ...DEFAULT_REMOTE_CONFIG };
    const parsed = JSON.parse(readFileSync(configPath, "utf8")) as Partial<RemoteConfig>;
    const dmBehavior =
      parsed.telegramUnauthorizedDmBehavior === "pair" ||
      parsed.telegramUnauthorizedDmBehavior === "decline" ||
      parsed.telegramUnauthorizedDmBehavior === "ignore"
        ? parsed.telegramUnauthorizedDmBehavior
        : DEFAULT_REMOTE_CONFIG.telegramUnauthorizedDmBehavior;
    return {
      ...DEFAULT_REMOTE_CONFIG,
      ...parsed,
      telegramAllowedUsers: Array.isArray(parsed.telegramAllowedUsers)
        ? parsed.telegramAllowedUsers.map((id) => String(id).trim()).filter(Boolean)
        : [],
      telegramGroupAllowedUsers: Array.isArray(parsed.telegramGroupAllowedUsers)
        ? parsed.telegramGroupAllowedUsers.map((id) => String(id).trim()).filter(Boolean)
        : [],
      telegramGroupAllowedChats: Array.isArray(parsed.telegramGroupAllowedChats)
        ? parsed.telegramGroupAllowedChats.map((id) => String(id).trim()).filter(Boolean)
        : [],
      telegramRequireMention:
        typeof parsed.telegramRequireMention === "boolean"
          ? parsed.telegramRequireMention
          : DEFAULT_REMOTE_CONFIG.telegramRequireMention,
      telegramUnauthorizedDmBehavior: dmBehavior,
    };
  } catch {
    return { ...DEFAULT_REMOTE_CONFIG };
  }
}

export function saveRemoteConfig(
  patch: Partial<RemoteConfig>,
  configPath = REMOTE_CONFIG_PATH,
): RemoteConfig {
  const next: RemoteConfig = {
    ...loadRemoteConfig(configPath),
    ...patch,
  };
  saveJsonAtomic(configPath, next);
  try {
    chmodSync(configPath, 0o600);
  } catch {
    // ignore on platforms without chmod
  }
  return next;
}

/**
 * Resolve or lazily generate a persistent bearer token for the Mobile Web Companion PWA.
 * Environment variable `AEOLUS_REMOTE_TOKEN` overrides the stored token.
 */
export function ensureWebBearerToken(
  configPath = REMOTE_CONFIG_PATH,
  env: Record<string, string | undefined> = process.env,
): string {
  const fromEnv = env.AEOLUS_REMOTE_TOKEN?.trim();
  if (fromEnv) return fromEnv;
  const cfg = loadRemoteConfig(configPath);
  if (cfg.webToken) return cfg.webToken;
  const generated = generateSecureToken(24);
  saveRemoteConfig({ webToken: generated }, configPath);
  return generated;
}

/**
 * Resolve the Telegram Bot Token (env `AEOLUS_TELEGRAM_BOT_TOKEN` > `~/.gemini/aeolus/telegram.token`).
 * Never logs or returns the token in public config dumps.
 */
export function loadTelegramBotToken(
  tokenPath = TELEGRAM_TOKEN_PATH,
  env: Record<string, string | undefined> = process.env,
): string | null {
  const envTok = env.AEOLUS_TELEGRAM_BOT_TOKEN?.trim();
  if (envTok) return envTok;
  if (!existsSync(tokenPath)) return null;
  try {
    const raw = readFileSync(tokenPath, "utf8").trim();
    return raw || null;
  } catch {
    return null;
  }
}

export function saveTelegramBotToken(token: string, tokenPath = TELEGRAM_TOKEN_PATH): void {
  mkdirSync(dirname(tokenPath), { recursive: true });
  writeFileSync(tokenPath, token.trim() + "\n", { encoding: "utf8", mode: 0o600 });
  try {
    chmodSync(tokenPath, 0o600);
  } catch {
    // ignore
  }
}

export function loadDiscordBotToken(
  tokenPath = DISCORD_TOKEN_PATH,
  env: Record<string, string | undefined> = process.env,
): string | null {
  const envTok = env.AEOLUS_DISCORD_BOT_TOKEN?.trim();
  if (envTok) return envTok;
  if (!existsSync(tokenPath)) return null;
  try {
    const raw = readFileSync(tokenPath, "utf8").trim();
    return raw || null;
  } catch {
    return null;
  }
}

export function saveDiscordBotToken(token: string, tokenPath = DISCORD_TOKEN_PATH): void {
  mkdirSync(dirname(tokenPath), { recursive: true });
  writeFileSync(tokenPath, token.trim() + "\n", { encoding: "utf8", mode: 0o600 });
  try {
    chmodSync(tokenPath, 0o600);
  } catch {
    // ignore
  }
}

export function resolveDiscordAllowedUsers(
  configPath = REMOTE_CONFIG_PATH,
  env: Record<string, string | undefined> = process.env,
): string[] {
  const set = new Set<string>();
  const cfg = loadRemoteConfig(configPath);
  for (const id of cfg.discordAllowedUsers ?? []) {
    if (id.trim()) set.add(id.trim());
  }
  for (const part of (env.AEOLUS_DISCORD_ALLOWED_USERS ?? "").split(",")) {
    const t = part.trim();
    if (t) set.add(t);
  }
  return [...set];
}

export interface DiscordGuildPolicy {
  allowedGuilds: string[];
  allowedChannels: string[];
  requireMention: boolean;
  unauthorizedDmBehavior: UnauthorizedDmBehavior;
}

export function resolveDiscordGuildPolicy(
  configPath = REMOTE_CONFIG_PATH,
  env: Record<string, string | undefined> = process.env,
): DiscordGuildPolicy {
  const cfg = loadRemoteConfig(configPath);
  const guilds = new Set<string>(
    (cfg.discordAllowedGuilds ?? []).map((g) => String(g).trim()).filter(Boolean),
  );
  for (const part of (env.AEOLUS_DISCORD_ALLOWED_GUILDS ?? "").split(",")) {
    const t = part.trim();
    if (t) guilds.add(t);
  }
  const channels = new Set<string>(
    (cfg.discordAllowedChannels ?? []).map((c) => String(c).trim()).filter(Boolean),
  );
  for (const part of (env.AEOLUS_DISCORD_ALLOWED_CHANNELS ?? "").split(",")) {
    const t = part.trim();
    if (t) channels.add(t);
  }
  const envReqMention = (env.AEOLUS_DISCORD_REQUIRE_MENTION ?? "").trim().toLowerCase();
  const requireMention =
    envReqMention === "0" || envReqMention === "false"
      ? false
      : envReqMention === "1" || envReqMention === "true"
        ? true
        : cfg.discordRequireMention !== false;
  const envDm = (env.AEOLUS_DISCORD_DM_POLICY ?? "").trim().toLowerCase();
  const unauthorizedDmBehavior: UnauthorizedDmBehavior =
    envDm === "ignore" || envDm === "pair" || envDm === "decline"
      ? envDm
      : cfg.discordUnauthorizedDmBehavior ?? "ignore";
  return {
    allowedGuilds: [...guilds],
    allowedChannels: [...channels],
    requireMention,
    unauthorizedDmBehavior,
  };
}

/**
 * Resolve allowed Telegram user IDs (strict fail-closed: empty list denies all users).
 * Combines `AEOLUS_TELEGRAM_ALLOWED_USERS` (comma-separated) with `remote.json`.
 */
export function resolveTelegramAllowedUsers(
  configPath = REMOTE_CONFIG_PATH,
  env: Record<string, string | undefined> = process.env,
): string[] {
  const set = new Set<string>();
  const cfg = loadRemoteConfig(configPath);
  for (const id of cfg.telegramAllowedUsers) {
    if (id.trim()) set.add(id.trim());
  }
  const envList = env.AEOLUS_TELEGRAM_ALLOWED_USERS ?? "";
  for (const part of envList.split(",")) {
    const trimmed = part.trim();
    if (trimmed) set.add(trimmed);
  }
  return [...set];
}

export interface TelegramGroupPolicy {
  groupAllowedUsers: string[];
  groupAllowedChats: string[];
  requireMention: boolean;
  unauthorizedDmBehavior: UnauthorizedDmBehavior;
  declineMessage?: string;
}

/**
 * Resolve Telegram group & DM pairing policy combining `remote.json` with environment overrides.
 */
export function resolveTelegramGroupPolicy(
  configPath = REMOTE_CONFIG_PATH,
  env: Record<string, string | undefined> = process.env,
): TelegramGroupPolicy {
  const cfg = loadRemoteConfig(configPath);
  const gUsers = new Set<string>(cfg.telegramGroupAllowedUsers);
  for (const part of (env.AEOLUS_TELEGRAM_GROUP_ALLOWED_USERS ?? "").split(",")) {
    const t = part.trim();
    if (t) gUsers.add(t);
  }
  const gChats = new Set<string>(cfg.telegramGroupAllowedChats);
  for (const part of (env.AEOLUS_TELEGRAM_GROUP_ALLOWED_CHATS ?? "").split(",")) {
    const t = part.trim();
    if (t) gChats.add(t);
  }
  const envMention = env.AEOLUS_TELEGRAM_REQUIRE_MENTION?.trim().toLowerCase();
  const requireMention =
    envMention === "false" || envMention === "0"
      ? false
      : envMention === "true" || envMention === "1"
        ? true
        : cfg.telegramRequireMention;
  const envDm = env.AEOLUS_TELEGRAM_DM_POLICY?.trim().toLowerCase();
  const unauthorizedDmBehavior: UnauthorizedDmBehavior =
    envDm === "pair" || envDm === "decline" || envDm === "ignore"
      ? envDm
      : cfg.telegramUnauthorizedDmBehavior;
  return {
    groupAllowedUsers: [...gUsers],
    groupAllowedChats: [...gChats],
    requireMention,
    unauthorizedDmBehavior,
    declineMessage: cfg.telegramDeclineMessage,
  };
}

// ── Global ESTOP (`/pause`) file shared across TUI, PWA, and Telegram ──

export function isEstopActive(estopPath = ESTOP_PATH): boolean {
  return existsSync(estopPath);
}

export function readEstopReason(estopPath = ESTOP_PATH): string | null {
  if (!existsSync(estopPath)) return null;
  try {
    return readFileSync(estopPath, "utf8").trim() || "Paused via ESTOP";
  } catch {
    return "Paused via ESTOP";
  }
}

export function setEstopState(
  paused: boolean,
  reason = "Paused by operator",
  estopPath = ESTOP_PATH,
): boolean {
  if (paused) {
    mkdirSync(dirname(estopPath), { recursive: true });
    writeFileSync(estopPath, `${reason} (${new Date().toISOString()})\n`, "utf8");
    return true;
  }
  if (existsSync(estopPath)) {
    try {
      unlinkSync(estopPath);
    } catch {
      // ignore
    }
  }
  return false;
}

// ── Network Endpoint Detection (Tailscale CGNAT 100.64.0.0/10 + LAN IPv4) ──

export interface NetworkEndpoints {
  localhost: string;
  tailscaleIp: string | null;
  lanIp: string | null;
}

function isTailscaleIpv4(ip: string): boolean {
  const parts = ip.split(".").map((n) => Number.parseInt(n, 10));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return false;
  return parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127;
}

export function detectNetworkEndpoints(): NetworkEndpoints {
  let tailscaleIp: string | null = null;
  let lanIp: string | null = null;

  try {
    const ifaces = networkInterfaces();
    for (const [name, list] of Object.entries(ifaces)) {
      if (!list) continue;
      for (const addr of list) {
        if (addr.internal || addr.family !== "IPv4") continue;
        if (isTailscaleIpv4(addr.address)) {
          if (!tailscaleIp) tailscaleIp = addr.address;
        } else if (
          !lanIp &&
          (name.startsWith("en") || name.startsWith("eth") || name.startsWith("wlan"))
        ) {
          lanIp = addr.address;
        }
      }
    }
  } catch {
    // non-fatal inside restricted sandboxes
  }

  return {
    localhost: "127.0.0.1",
    tailscaleIp,
    lanIp,
  };
}
