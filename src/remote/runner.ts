import { closeSync, mkdirSync, openSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { ParsedCliArgs } from "../setup/cliArgs.js";
import { resolveSelfInvocation } from "../runtime/selfBinary.js";
import { buildRemoteMicPlan, formatRemoteMicGuide, probeLocalMicTunnel } from "../utils/remoteMic.js";
import { tickDueSchedules } from "../store/orchestration.js";
import {
  buildDailyBriefing,
  formatDailyBriefing,
  isBriefingSchedule,
  isVoiceBriefingSchedule,
} from "../store/briefing.js";
import {
  canDeliverUrgentInQuietHours,
  isWithinQuietHours,
  loadProactivePresence,
  recordUrgentBreakGlassDelivery,
  runProactiveDreamTick,
  runProactivePresenceTick,
} from "../store/proactive.js";
import { getActiveProfile } from "../store/profile.js";
import {
  buildWatchAlertPulsePrompt,
  evaluateDueWatchProbes,
} from "../store/watchProbes.js";
import { evaluateDueReminders } from "../store/reminders.js";
import { createMission, formatMissionTelegramCard, tickDueMissions } from "../store/missions.js";
import { dispatchFlowEvent, type FlowEventPayload } from "../store/flows.js";
import { syncRecallSources } from "../store/deepRecall.js";
import { runFleetCouncil } from "../store/fleetCouncil.js";
import type { FirstPartyQuotaSnapshot } from "../store/quota.js";
import {
  DEFAULT_QUOTA_MAX_AGE_MS,
  resolveAutopilotBackgroundGate,
} from "../store/quotaAutopilot.js";
import { admitBackgroundWork, settleAdmissionLease } from "../store/admission.js";
import { tickAmbientGaze } from "../store/ambientGaze.js";
import { DiscordGateway } from "./discord.js";
import { RemoteAcpBridge } from "./acpBridge.js";
import {
  acquireDaemonPidLock,
  getDaemonStatus,
  installAndStartDaemon,
  readDaemonLogs,
  releaseDaemonPidLock,
  REMOTE_STDERR_LOG,
  REMOTE_STDOUT_LOG,
  rotateDaemonLogs,
  stopDaemon,
  uninstallDaemon,
} from "./daemon.js";
import { getNativeRemoteControlStatus } from "./nativeRc.js";
import { renderQrHalfBlocks } from "./qr.js";
import {
  clearRemoteDaemonState,
  ensureWebBearerToken,
  isEstopActive,
  loadDiscordBotToken,
  loadRemoteConfig,
  loadTelegramBotToken,
  readRemoteDaemonState,
  REMOTE_LOGS_DIR,
  resolveDiscordAllowedUsers,
  resolveDiscordGuildPolicy,
  resolveTelegramAllowedUsers,
  resolveTelegramGroupPolicy,
  saveDiscordBotToken,
  saveRemoteConfig,
  saveTelegramBotToken,
  TELEGRAM_TOKEN_PATH,
  writeRemoteDaemonState,
} from "./remoteConfig.js";
import { TelegramGateway } from "./telegram.js";
import { startCellularTunnel, type TunnelHandle, type TunnelMode } from "./tunnel.js";
import { relayProactiveNotification } from "./channelRelay.js";
import { startMobileWebServer, type MobileWebServerHandle } from "./webServer.js";

const DEFAULT_REPO_ROOT = resolve(dirname(import.meta.path), "../..");

/**
 * Refreshes cached quota once when missing, errored, or older than `maxAgeMs`.
 */
export async function ensureFreshQuota(
  getQuota: () => FirstPartyQuotaSnapshot | null,
  refreshQuota: () => Promise<FirstPartyQuotaSnapshot | null>,
  maxAgeMs = DEFAULT_QUOTA_MAX_AGE_MS,
  nowMs = Date.now(),
): Promise<FirstPartyQuotaSnapshot | null> {
  const current = getQuota();
  if (!current || current.error || nowMs - current.fetchedAt > maxAgeMs) {
    return (await refreshQuota().catch(() => null)) ?? current;
  }
  return current;
}

async function waitForDaemonReady(timeoutMs = 10_000): Promise<ReturnType<typeof readRemoteDaemonState>> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const st = readRemoteDaemonState();
    if (st?.alive && (st.publicUrl || st.localUrl || st.telegramBotUsername)) {
      return st;
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  return readRemoteDaemonState();
}

async function printDaemonStatus(showQr: boolean): Promise<void> {
  const [st, nativeRc] = await Promise.all([getDaemonStatus(), getNativeRemoteControlStatus()]);

  console.log("Antigravity Remote Hub — Background Daemon Status");
  console.log("────────────────────────────────────────────────────────────");
  const unitLabel = process.platform === "darwin" ? "launchd plist" : "systemd unit";
  console.log(
    `  Background Service: ${st.running ? `● RUNNING (PID ${st.pid})` : "○ stopped"}` +
      ` · ${unitLabel}: ${st.plistInstalled ? (st.launchdLoaded ? "installed & loaded" : "installed") : "not installed"}`,
  );
  if (st.state?.alive) {
    console.log(`  Workspace:          ${st.state.cwd}`);
    console.log(`  Session:            ${st.state.sessionId?.slice(0, 12) ?? "connecting…"}`);
    if (st.state.telegramEnabled) {
      console.log(
        `  Telegram Gateway:   ● live${st.state.telegramBotUsername ? ` (@${st.state.telegramBotUsername})` : ""}`,
      );
    }
    if (st.state.publicUrl) {
      console.log(`  Cellular HTTPS PWA: ${st.state.publicUrl} (${st.state.tunnelProvider})`);
    }
    if (st.state.lanUrl) console.log(`  LAN Wi-Fi PWA:      ${st.state.lanUrl}`);
    if (st.state.localUrl) console.log(`  Localhost PWA:      ${st.state.localUrl}`);
  }
  console.log(
    `  Native agy RC:      ${nativeRc.running ? `● RUNNING (${nativeRc.instanceName ?? "active"})` : "○ stopped"}`,
  );
  console.log(`  Logs:               ${st.stdoutLog}`);
  console.log("────────────────────────────────────────────────────────────");

  if (showQr && st.state?.alive && st.state.publicUrl) {
    try {
      const qr = renderQrHalfBlocks(st.state.publicUrl, 2);
      console.log("\n  Scan with iPhone Camera (works over 5G/LTE cellular):\n");
      for (const line of qr) console.log(`  ${line}`);
      console.log("");
    } catch {
      // ignore if URL too long
    }
  }
}

/**
 * Headless runtime & background daemon manager for:
 * - `aeolus daemon [install|start|stop|restart|status|logs|uninstall]`
 * - `aeolus remote [install|start|stop|restart|status|logs|uninstall] [--telegram] [--tunnel auto|cloudflared|tailscale|none]`
 * - `aeolus gateway [install|start|stop|restart|status|logs|uninstall] [--web] [--set-token <t>] [--allow-user <id>]`
 */
export async function runRemoteDaemon(opts: ParsedCliArgs): Promise<void> {
  // Handle one-line Telegram configuration flags first
  let configuredSomething = false;
  if (opts.remote.setToken) {
    saveTelegramBotToken(opts.remote.setToken);
    console.log(`✓ Saved Telegram bot token securely to ${TELEGRAM_TOKEN_PATH} (0600)`);
    configuredSomething = true;
  }
  if (opts.remote.allowUsers.length > 0) {
    const merged = Array.from(new Set([...resolveTelegramAllowedUsers(), ...opts.remote.allowUsers]));
    saveRemoteConfig({ telegramAllowedUsers: merged });
    console.log(`✓ Updated Telegram allowlist (${merged.length} user ID(s)): ${merged.join(", ")}`);
    configuredSomething = true;
  }
  if (opts.remote.tunnelMode) {
    saveRemoteConfig({ tunnelMode: opts.remote.tunnelMode });
  }
  if (opts.remote.tunnelName || opts.remote.tunnelUrl || opts.remote.tunnelToken) {
    saveRemoteConfig({
      ...(opts.remote.tunnelName ? { cloudflaredTunnelName: opts.remote.tunnelName } : {}),
      ...(opts.remote.tunnelUrl ? { cloudflaredPublicUrl: opts.remote.tunnelUrl } : {}),
      ...(opts.remote.tunnelToken ? { cloudflaredTunnelToken: opts.remote.tunnelToken } : {}),
      ...(opts.remote.tunnelMode ? {} : { tunnelMode: "cloudflared-named" }),
    });
    console.log(
      `✓ Saved Named Cloudflare Tunnel config (${opts.remote.tunnelName ?? "token"}${opts.remote.tunnelUrl ? ` → ${opts.remote.tunnelUrl}` : ""})`,
    );
    configuredSomething = true;
  }

  if (opts.remote.setDiscordToken) {
    saveDiscordBotToken(opts.remote.setDiscordToken);
    console.log("✓ Saved Discord bot token securely (0o600).");
    configuredSomething = true;
  }
  if (opts.remote.allowDiscordUsers.length > 0 || opts.remote.allowDiscordGuilds.length > 0) {
    const preCfg = loadRemoteConfig();
    saveRemoteConfig({
      discordAllowedUsers: Array.from(
        new Set([...(preCfg.discordAllowedUsers ?? []), ...opts.remote.allowDiscordUsers]),
      ),
      discordAllowedGuilds: Array.from(
        new Set([...(preCfg.discordAllowedGuilds ?? []), ...opts.remote.allowDiscordGuilds]),
      ),
    });
    configuredSomething = true;
  }

  const cfg = loadRemoteConfig();
  const action = opts.remote.action;

  // ── Background service lifecycle actions (`install`, `start`, `stop`, `restart`, `status`, `logs`, `uninstall`, `mic`) ──
  if (action === "mic") {
    const sub = opts.subArgs ?? [];
    const hostIdx = sub.findIndex((s) => s === "--host");
    const host = hostIdx >= 0 ? sub[hostIdx + 1] : undefined;
    const portIdx = sub.findIndex((s) => s === "--port");
    const port = portIdx >= 0 ? Number.parseInt(sub[portIdx + 1] ?? "", 10) : undefined;
    const check = sub.includes("--check");
    const plan = buildRemoteMicPlan({ host, port });
    const reachable = check ? await probeLocalMicTunnel(plan.port) : undefined;
    console.log(formatRemoteMicGuide(plan, reachable));
    return;
  }

  if (action === "status") {
    await printDaemonStatus(!opts.remote.noQr);
    return;
  }

  if (action === "logs") {
    console.log(readDaemonLogs(50));
    return;
  }

  if (action === "stop") {
    const res = await stopDaemon();
    console.log(res.ok ? `✓ ${res.message}` : `✖ ${res.message}`);
    process.exit(res.ok ? 0 : 1);
  }

  if (action === "uninstall") {
    const res = await uninstallDaemon();
    console.log(res.ok ? `✓ ${res.message}` : `✖ ${res.message}`);
    process.exit(res.ok ? 0 : 1);
  }

  if (action === "install" || action === "start" || action === "restart") {
    // Enable both Mobile Web PWA + Telegram + Discord whenever tokens are configured (or explicitly requested)
    const hasTg = Boolean(loadTelegramBotToken());
    const hasDiscord = Boolean(loadDiscordBotToken());
    // Daemon hub always hosts the Mobile Web PWA alongside any configured bot gateways
    const withWeb = true;
    const withTelegram =
      opts.command === "daemon" ? hasTg : opts.remote.withTelegram || hasTg;
    const withDiscord =
      opts.command === "daemon" ? hasDiscord : opts.remote.withDiscord || hasDiscord;

    if (action === "restart") {
      await stopDaemon();
    }

    const resolvedTunnel = (opts.remote.tunnelMode ?? cfg.tunnelMode ?? "auto") as TunnelMode;
    const resolvedHost =
      opts.remote.host ?? (resolvedTunnel === "none" ? cfg.webHost || "0.0.0.0" : "127.0.0.1");

    const activeProfile = opts.profile ?? getActiveProfile();
    const res = await installAndStartDaemon({
      cwd: opts.cwd,
      profile: activeProfile,
      port: opts.remote.port ?? cfg.webPort,
      host: resolvedHost,
      tunnelMode: resolvedTunnel,
      withWeb,
      withTelegram,
      withDiscord,
    });
    console.log(res.ok ? `✓ ${res.message}` : `✖ ${res.message}`);
    if (!res.ok) process.exit(1);

    console.log("◐ Waiting for background hub & cellular HTTPS tunnel to come online…");
    await waitForDaemonReady(12_000);
    await printDaemonStatus(!opts.remote.noQr);
    return;
  }

  // ── Detached one-shot background spawn (`-d` / `--detach` / `--bg`) ──
  if (opts.remote.detach && !opts.remote.daemonChild) {
    mkdirSync(REMOTE_LOGS_DIR, { recursive: true });
    rotateDaemonLogs({ copyTruncate: false });
    const outFd = openSync(REMOTE_STDOUT_LOG, "a");
    const errFd = openSync(REMOTE_STDERR_LOG, "a");
    const execPrefix = resolveSelfInvocation({ repoRoot: DEFAULT_REPO_ROOT, bunBin: process.execPath });
    const activeProfile = opts.profile ?? getActiveProfile();
    const childArgs = [
      ...execPrefix,
      ...(activeProfile ? ["--profile", activeProfile] : []),
      opts.remote.withWeb ? "remote" : "gateway",
      "--daemon-child",
      "--no-qr",
      "--cwd",
      opts.cwd,
      "--port",
      String(opts.remote.port ?? cfg.webPort),
      "--host",
      opts.remote.host ?? cfg.webHost,
      "--tunnel",
      opts.remote.tunnelMode ?? cfg.tunnelMode ?? "auto",
    ];
    if (opts.remote.withWeb && opts.remote.withTelegram) childArgs.push("--telegram");
    if (opts.remote.withDiscord) childArgs.push("--discord");
    if (!opts.remote.withWeb && opts.remote.withTelegram) {
      // gateway subcommand already enables telegram
    }

    let child: ReturnType<typeof Bun.spawn>;
    try {
      child = Bun.spawn(childArgs, {
        cwd: opts.cwd,
        stdin: "ignore",
        stdout: outFd,
        stderr: errFd,
        detached: true,
      });
    } finally {
      try {
        closeSync(outFd);
      } catch {
        // ignore
      }
      try {
        closeSync(errFd);
      } catch {
        // ignore
      }
    }
    child.unref();
    console.log(`✓ Launched background Antigravity Remote Hub (PID ${child.pid})`);
    console.log("◐ Waiting for cellular HTTPS tunnel & Telegram gateway…");
    await waitForDaemonReady(12_000);
    await printDaemonStatus(!opts.remote.noQr);
    return;
  }

  // ── Direct foreground / launchd daemon-child execution ──
  const wantWeb = opts.remote.withWeb;
  const wantTelegram = opts.remote.withTelegram;
  const wantDiscord = opts.remote.withDiscord || Boolean(loadDiscordBotToken());
  const tunnelMode: TunnelMode = (opts.remote.tunnelMode ?? cfg.tunnelMode ?? "auto") as TunnelMode;

  const tgToken = wantTelegram ? loadTelegramBotToken() : null;
  const tgAllowed = wantTelegram ? resolveTelegramAllowedUsers() : [];
  const discordToken = wantDiscord ? loadDiscordBotToken() : null;
  const discordAllowed = wantDiscord ? resolveDiscordAllowedUsers() : [];

  if (wantTelegram && !tgToken && !wantWeb && !discordToken) {
    console.error(`
Telegram bot token not configured.

Quick 2-step setup (100% first-party agy acp — zero LLM API keys):
  1. Message @BotFather in Telegram → /newbot → copy your bot token
  2. Configure & install as a background daemon (launchd / systemd --user):
     aeolus gateway --set-token <BOT_TOKEN> --allow-user <YOUR_NUMERIC_TG_USER_ID>
     aeolus daemon install
`);
    process.exit(configuredSomething ? 0 : 1);
  }

  // Single-instance PID lockfile prevents Telegram 409 getUpdates conflict!
  const lock = acquireDaemonPidLock();
  if (!lock.ok) {
    console.error(
      `✖ Another Antigravity Remote Hub is already running (PID ${lock.existingPid}).\n` +
        `  Run \`aeolus daemon status\` to inspect it or \`aeolus daemon restart\` to restart cleanly.`,
    );
    process.exit(1);
  }

  if (wantTelegram && tgToken && tgAllowed.length === 0) {
    console.log(
      "⚠ Telegram allowlist is empty (fail-closed — all incoming messages will be blocked until you add your numeric user ID).",
    );
    console.log("  Send any DM to your bot and check the logged user_id, then run:");
    console.log("    aeolus gateway --allow-user <USER_ID>\n");
  }

  let webHandle: MobileWebServerHandle | null = null;
  let tunnelHandle: TunnelHandle | null = null;
  let tgGateway: TelegramGateway | null = null;
  let discordGateway: DiscordGateway | null = null;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  let scheduleTimer: ReturnType<typeof setInterval> | null = null;
  let proactiveTimer: ReturnType<typeof setInterval> | null = null;

  console.log(`✦ Starting first-party Antigravity Remote Hub in ${opts.cwd}…`);
  const primaryChannel = wantTelegram ? "telegram" : "pwa";
  const bridge = new RemoteAcpBridge({
    cwd: opts.cwd,
    channel: primaryChannel,
    extraAcpArgs: opts.extraAcpArgs,
    redactOutputs: cfg.redactRemoteOutputs,
    approvalTimeoutMs: cfg.telegramApprovalTimeoutMs,
    supervisedDaemon: Boolean(opts.remote.daemonChild || process.env.AEOLUS_SUPERVISED_DAEMON === "1"),
    autoReconnect: true,
    maxReconnectAttempts: 3,
    onLog: (line) => console.log(`[acp] ${line}`),
    onFatalDisconnect: (reason) => {
      console.error(`✖ Fatal ACP disconnect (${reason}) — exiting with code 1 so supervisor restarts cleanly.`);
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      if (scheduleTimer) clearInterval(scheduleTimer);
      if (proactiveTimer) clearInterval(proactiveTimer);
      tgGateway?.stop();
      discordGateway?.stop();
      tunnelHandle?.stop();
      webHandle?.stop();
      bridge.close();
      clearRemoteDaemonState();
      releaseDaemonPidLock();
      process.exit(1);
    },
  });

  try {
    await bridge.start();
  } catch (err) {
    releaseDaemonPidLock();
    throw err;
  }
  if (cfg.telegramPrivateDmYolo && !isEstopActive()) {
    bridge.setYolo(true);
    console.log("⚡ Restored persistent private-DM YOLO mode (hard-deny floor, denyRules & ESTOP active)");
  }
  const snap = bridge.getSnapshot();
  console.log(
    `✓ Connected to ${snap.agentInfo} · session ${snap.sessionId?.slice(0, 8) ?? "?"} · model ${snap.currentModelId || "default"}`,
  );

  const nativeRc = await getNativeRemoteControlStatus();
  console.log(
    `  Native agy remote-control: ${nativeRc.running ? `RUNNING (${nativeRc.instanceName ?? "active"})` : "stopped (start via `agy remote-control start --session`)"}`,
  );

  let webToken = "";
  let publicBaseUrl: string | null = null;
  let publicUrlWithToken: string | null = null;
  let telegramBotUsername: string | null = null;

  const daemonStartedAt = new Date().toISOString();
  const persistState = () => {
    writeRemoteDaemonState({
      pid: process.pid,
      startedAt: daemonStartedAt,
      cwd: opts.cwd,
      port: webHandle?.port ?? null,
      localUrl: webHandle?.localUrl ?? null,
      lanUrl: webHandle?.lanUrl ?? null,
      publicUrl: publicUrlWithToken,
      tunnelProvider: tunnelHandle?.provider ?? "none",
      telegramEnabled: Boolean(wantTelegram && tgToken),
      telegramBotUsername,
      sessionId: bridge.getSnapshot().sessionId,
    });
  };

  if (wantWeb) {
    webToken = ensureWebBearerToken();
    const bindHost =
      opts.remote.host ?? (tunnelMode === "none" ? "0.0.0.0" : cfg.webHost || "127.0.0.1");
    webHandle = startMobileWebServer({
      bridge,
      token: webToken,
      hostname: bindHost,
      port: opts.remote.port ?? cfg.webPort,
      onWebhookResult: (res) => {
        const icon = res.ok ? "✅" : "⚠";
        const msg = `🪝 **Webhook** \`${res.trigger.id}\` (${icon} \`${res.status}\`)\n${res.outputPreview}`;
        if (res.trigger.notifyTelegram && tgGateway) void tgGateway.notifyOwners(msg);
        if (discordGateway) void discordGateway.notifyOwners(msg);
        void relayProactiveNotification(msg);
        void triggerFlows({
          trigger: "webhook",
          source: res.trigger.id,
          summary: res.outputPreview || res.status,
        });
      },
    });

    const tokenSuffix = `/?token=${encodeURIComponent(webToken)}`;
    if (tunnelMode !== "none") {
      console.log(`◐ Starting cellular HTTPS tunnel (mode=${tunnelMode})…`);
      tunnelHandle = await startCellularTunnel({
        mode: tunnelMode,
        localPort: webHandle.port,
        cloudflaredTunnelName: opts.remote.tunnelName ?? cfg.cloudflaredTunnelName,
        cloudflaredPublicUrl: opts.remote.tunnelUrl ?? cfg.cloudflaredPublicUrl,
        cloudflaredTunnelToken: opts.remote.tunnelToken ?? cfg.cloudflaredTunnelToken,
        onLog: (line) => console.log(`[tunnel] ${line}`),
        onUrlChanged: (newBase) => {
          publicBaseUrl = newBase;
          publicUrlWithToken = `${newBase}${tokenSuffix}`;
          persistState();
        },
      });
      if (tunnelHandle.publicBaseUrl) {
        publicBaseUrl = tunnelHandle.publicBaseUrl;
        publicUrlWithToken = `${tunnelHandle.publicBaseUrl}${tokenSuffix}`;
      } else if (tunnelHandle.error) {
        console.log(`⚠ Cellular tunnel unavailable: ${tunnelHandle.error}`);
      }
    }

    const bestMobileUrl =
      publicUrlWithToken ?? webHandle.tailscaleUrl ?? webHandle.lanUrl ?? webHandle.localUrl;

    console.log("\n── Mobile Web Companion PWA (iPhone Safari → Add to Home Screen) ──");
    if (publicUrlWithToken) {
      console.log(`  Cellular HTTPS (${tunnelHandle?.provider}): ${publicUrlWithToken}`);
    }
    if (webHandle.tailscaleUrl) console.log(`  Tailscale: ${webHandle.tailscaleUrl}`);
    if (webHandle.lanUrl) console.log(`  LAN Wi-Fi: ${webHandle.lanUrl}`);
    console.log(`  Localhost: ${webHandle.localUrl}`);

    if (!opts.remote.noQr && !opts.remote.daemonChild) {
      try {
        const qrLines = renderQrHalfBlocks(bestMobileUrl, 2);
        console.log(
          `\n  Scan with iPhone Camera${publicUrlWithToken ? " (works over 5G/LTE anywhere)" : ""}:\n`,
        );
        for (const line of qrLines) {
          console.log(`  ${line}`);
        }
        console.log("");
      } catch {
        // URL too long for QR
      }
    }
  }

  if (wantTelegram && tgToken) {
    const groupPolicy = resolveTelegramGroupPolicy();
    tgGateway = new TelegramGateway({
      token: tgToken,
      allowedUsers: tgAllowed,
      groupAllowedUsers: groupPolicy.groupAllowedUsers,
      groupAllowedChats: groupPolicy.groupAllowedChats,
      requireMention: groupPolicy.requireMention,
      unauthorizedDmBehavior: groupPolicy.unauthorizedDmBehavior,
      declineMessage: groupPolicy.declineMessage,
      toolVerbosity: cfg.telegramToolVerbosity,
      notifications: cfg.telegramNotifications,
      cleanupProgress: cfg.telegramCleanupProgress,
      streamingTransport: cfg.telegramStreamingTransport,
      coldCacheAutoCompact: cfg.telegramColdCacheAutoCompact ?? false,
      privateDmYolo: cfg.telegramPrivateDmYolo ?? false,
      onPrivateDmYoloChange: (enabled) => {
        saveRemoteConfig({ telegramPrivateDmYolo: enabled });
      },
      bridge,
      streamDebounceMs: cfg.telegramStreamDebounceMs,
      redactOutputs: cfg.redactRemoteOutputs,
      getPublicWebUrl: () => {
        if (!webHandle) return null;
        const base =
          publicBaseUrl ??
          webHandle.tailscaleUrl?.replace(/\?.*$/, "") ??
          webHandle.lanUrl?.replace(/\?.*$/, "") ??
          null;
        return base ? webHandle.mintLoginUrl(base, 60_000) : null;
      },
      onLog: (line) => console.log(`[telegram] ${line}`),
    });

    const check = await tgGateway.verifyBot();
    if (!check.ok) {
      console.error(`✖ Telegram getMe failed: ${check.error}`);
      if (!wantWeb) {
        tunnelHandle?.stop();
        bridge.close();
        releaseDaemonPidLock();
        clearRemoteDaemonState();
        process.exit(1);
      }
    } else {
      telegramBotUsername = check.username ?? null;
      tgGateway.start();
      console.log(
        `✓ Telegram Bot Gateway live as @${check.username ?? "bot"} (non-blocking polling · ${tgAllowed.length} allowlisted user(s))`,
      );
    }
  }

  if (wantDiscord && discordToken) {
    const dcPolicy = resolveDiscordGuildPolicy();
    discordGateway = new DiscordGateway({
      token: discordToken,
      bridge,
      allowedUsers: discordAllowed,
      allowedGuilds: dcPolicy.allowedGuilds,
      allowedChannels: dcPolicy.allowedChannels,
      requireMention: dcPolicy.requireMention,
      unauthorizedDmBehavior: dcPolicy.unauthorizedDmBehavior,
      onLog: (line) => console.log(line),
    });
    const dcCheck = await discordGateway.verifyBot();
    if (!dcCheck.ok) {
      console.error(`✖ Discord /users/@me failed: ${dcCheck.error}`);
      discordGateway = null;
    } else {
      await discordGateway.start();
      console.log(
        `✓ Discord Bot Gateway live as @${dcCheck.username ?? "bot"} (${discordAllowed.length} DM user(s), ${dcPolicy.allowedGuilds.length} guild(s))`,
      );
    }
  }

  const notifyAllGateways = async (
    text: string,
    notifyOpts?: { isProactiveCheckIn?: boolean; forceVoice?: boolean; voiceText?: string },
  ) => {
    if (tgGateway) await tgGateway.notifyOwners(text, notifyOpts);
    if (discordGateway) await discordGateway.notifyOwners(text);
    void relayProactiveNotification(text);
  };

  const triggerFlows = async (event: FlowEventPayload) => {
    try {
      const dir = bridge.getOnboardingDir();
      const flowSnap = bridge.getSnapshot();
      const flowQuota = await ensureFreshQuota(
        () => bridge.getSnapshot().quota,
        () => bridge.refreshQuota(),
      );
      await dispatchFlowEvent(event, {
        dir,
        estopActive: isEstopActive(),
        admission: {
          quota: flowQuota,
          refreshQuota: () => bridge.refreshQuota(),
          availableModels: flowSnap.models,
          modelId: flowSnap.currentModelId,
        },
        executors: {
          notify: async (m) => {
            await notifyAllGateways(m);
          },
          briefing: async () => {
            const b = await buildDailyBriefing({ dir });
            const text = formatDailyBriefing(b);
            await notifyAllGateways(text);
            return text;
          },
          recallSync: async () => {
            const r = syncRecallSources({ dir, cwd: opts.cwd });
            return `synced ${r.indexed} item(s)`;
          },
          startMission: async (goal) => {
            const c = createMission({ goal, cwd: opts.cwd }, { dir });
            return c.ok
              ? { status: "completed", output: `started ${c.mission.id}` }
              : { status: "failed", error: c.error };
          },
          runCouncil: async (question) => {
            const c = await runFleetCouncil({ question, cwd: opts.cwd });
            if (c.ok) {
              await notifyAllGateways(c.message);
              return { status: "completed", output: c.message.slice(0, 200) };
            }
            return { status: "failed", error: c.error ?? "council failed" };
          },
          prompt: async (p) => {
            if (bridge.isBusy()) {
              return { status: "busy", output: "skipped: busy", retryAfterSec: 15 };
            }
            const r = await bridge.runProactiveCheckIn(p, { timeoutMs: 90_000 });
            if (!r.ok) {
              return { status: "failed", error: r.error ?? "prompt failed" };
            }
            if (!r.silent && r.text) await notifyAllGateways(r.text);
            return { status: "completed", output: r.text || "done" };
          },
        },
      });
    } catch (err) {
      console.error(`[flow] trigger error: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  persistState();

  // Periodic heartbeat into remote-daemon.json + copy-truncate log rotation cap
  heartbeatTimer = setInterval(() => {
    persistState();
    rotateDaemonLogs({ copyTruncate: true });
  }, 30_000);

  // Headless 60s cron schedule ticker so `/schedule` jobs run 24/7 on a VPS without an open TUI
  let scheduleTicking = false;
  scheduleTimer = setInterval(() => {
    if (scheduleTicking) return;
    scheduleTicking = true;
    const dir = bridge.getOnboardingDir();
    void tickDueSchedules({
      briefingDir: dir,
      quotaReader: {
        before: () => bridge.refreshQuota(),
        after: () => bridge.refreshQuota(),
      },
      onRun: (res) => {
        if (res.outcome === "held_quota") {
          console.log(`[schedule] ${res.job.id} [held_quota]: ${res.output}`);
          return;
        }
        console.log(
          `[schedule] ${res.job.id} (${res.job.cwd}) [${res.job.lastStatus}]: ${res.job.lastOutputPreview}`,
        );
        if (isBriefingSchedule(res.job) && res.ok && res.output.trim()) {
          const voiceScript = res.voiceScript;
          const wantVoice = isVoiceBriefingSchedule(res.job) && Boolean(voiceScript);
          void notifyAllGateways(res.output, {
            isProactiveCheckIn: true,
            forceVoice: wantVoice,
            voiceText: voiceScript,
          });
          return;
        }
        if (res.ok && res.outcome === "completed") {
          void triggerFlows({
            trigger: "schedule",
            source: res.job.name,
            summary: res.job.lastOutputPreview || "completed",
          });
        }
        const icon = res.job.lastStatus === "ok" ? "✅" : "⚠";
        const preview = (res.job.lastOutputPreview ?? "").trim().slice(0, 600);
        const alertText = [
          `⏰ **Scheduled job** \`${res.job.id}\` (${icon} \`${res.job.lastStatus}\`)`,
          `> Workspace: \`${res.job.cwd}\``,
          preview ? `\n${preview}` : "",
        ]
          .filter(Boolean)
          .join("\n");
        void notifyAllGateways(alertText);
      },
    })
      .catch((err) => {
        console.error(`[schedule] tick error: ${err instanceof Error ? err.message : String(err)}`);
      })
      .finally(() => {
        scheduleTicking = false;
      });
  }, 60_000);

  // Proactive presence, watch probes & dream consolidation ticker (60s deterministic gate)
  let proactiveTicking = false;
  proactiveTimer = setInterval(() => {
    if (proactiveTicking) return;
    proactiveTicking = true;
    const dir = bridge.getOnboardingDir();
    void (async () => {
      // 0. Zero-token natural-language reminders ticker
      try {
        if (!isEstopActive()) {
          const dueReminders = evaluateDueReminders({ dir });
          for (const rem of dueReminders.fired) {
            console.log(`[remind] delivered due reminder ${rem.id}: ${rem.text}`);
            if (tgGateway) {
              await tgGateway.notifyReminderDue(rem);
            }
            if (discordGateway) {
              await discordGateway.notifyReminderDue(rem);
            }
            void relayProactiveNotification(`⏰ Reminder: ${rem.text}`);
          }
        }
      } catch (err) {
        console.error(`[remind] tick error: ${err instanceof Error ? err.message : String(err)}`);
      }

      // 1. Zero-token watch probes (only wakes the LLM on confirmed failure/recovery/change)
      try {
        if (!isEstopActive()) {
          const watchReport = await evaluateDueWatchProbes({ dir });
          for (const ev of watchReport.events) {
            const trig =
              ev.eventType === "failure"
                ? "watch_fail"
                : ev.eventType === "recovery"
                  ? "watch_recover"
                  : "watch_change";
            void triggerFlows({ trigger: trig, source: ev.probe.name, summary: ev.summary });
          }
          if (watchReport.events.length > 0 && !bridge.isBusy()) {
            const now = new Date();
            const pFile = loadProactivePresence(dir);
            const inQuiet = Boolean(
              pFile && isWithinQuietHours(now, pFile.config.quietHours, pFile.config.timezone),
            );
            if (!inQuiet) {
              const wSnap = bridge.getSnapshot();
              const wQuota = await ensureFreshQuota(
                () => bridge.getSnapshot().quota,
                () => bridge.refreshQuota(),
              );
              const wAdm = admitBackgroundWork({
                routineId: "watch_triage",
                entryPath: "watch_triage",
                dir,
                modelId: wSnap.currentModelId,
                quota: wQuota,
                estop: isEstopActive(),
                upperOverrideBps: [200, 100],
              });
              if (!wAdm.allow) {
                console.log(`[watch] triage held (${wAdm.verdict}): ${wAdm.reason}`);
              } else {
                const prompt = buildWatchAlertPulsePrompt(watchReport.events, { inQuietHours: false });
                const wRes = await bridge.runProactiveCheckIn(prompt, { timeoutMs: 90_000 });
                if (wAdm.lease) {
                  const postQuota = await bridge.refreshQuota().catch(() => null);
                  settleAdmissionLease(wAdm.lease, {
                    outcome: wRes.ok ? "completed" : "failed",
                    postQuota,
                    stale: !postQuota || Boolean(postQuota.error),
                  });
                }
                if (wRes.ok && !wRes.silent && wRes.text) {
                  console.log(`[watch] delivered triage alert for ${watchReport.events.length} event(s)`);
                  await notifyAllGateways(wRes.text);
                }
              }
            } else {
              const urgentEvents = watchReport.events.filter((e) => e.urgent);
              const urgentGate = canDeliverUrgentInQuietHours(pFile, now);
              if (urgentEvents.length > 0 && urgentGate.allowed) {
                const wSnap = bridge.getSnapshot();
                const wQuota = await ensureFreshQuota(
                  () => bridge.getSnapshot().quota,
                  () => bridge.refreshQuota(),
                );
                const wAdm = admitBackgroundWork({
                  routineId: "watch_triage_urgent",
                  entryPath: "watch_triage",
                  dir,
                  modelId: wSnap.currentModelId,
                  quota: wQuota,
                  estop: isEstopActive(),
                  upperOverrideBps: [200, 100],
                });
                if (!wAdm.allow) {
                  console.log(`[watch] urgent triage held (${wAdm.verdict}): ${wAdm.reason}`);
                } else {
                  const prompt = buildWatchAlertPulsePrompt(urgentEvents, {
                    inQuietHours: true,
                    allowUrgentBreakGlass: true,
                  });
                  const wRes = await bridge.runProactiveCheckIn(prompt, {
                    timeoutMs: 90_000,
                    requireUrgent: true,
                  });
                  if (wAdm.lease) {
                    const postQuota = await bridge.refreshQuota().catch(() => null);
                    settleAdmissionLease(wAdm.lease, {
                      outcome: wRes.ok ? "completed" : "failed",
                      postQuota,
                      stale: !postQuota || Boolean(postQuota.error),
                    });
                  }
                  if (wRes.ok && !wRes.silent && wRes.text) {
                    recordUrgentBreakGlassDelivery(urgentGate.localDate, wRes.text, dir, now);
                    console.log(`[watch] 🚨 delivered urgent quiet-hours alert`);
                    await notifyAllGateways(wRes.text);
                  }
                }
              }
            }
          }
        }
      } catch (err) {
        console.error(`[watch] tick error: ${err instanceof Error ? err.message : String(err)}`);
      }

      // 1.1 Zero-token Ambient Workbench Gaze (explicitly registered /projects + /watch + host health)
      try {
        tickAmbientGaze({ dir, estopActive: isEstopActive() });
      } catch (err) {
        console.error(`[gaze] tick error: ${err instanceof Error ? err.message : String(err)}`);
      }

      // 1.4 Smart Quota & Pool Autopilot background gate
      let allowBackground = true;
      try {
        const freshQuota = await ensureFreshQuota(
          () => bridge.getSnapshot().quota,
          () => bridge.refreshQuota(),
        );
        const preSnap = bridge.getSnapshot();
        const gate = await resolveAutopilotBackgroundGate({
          quota: freshQuota,
          currentModelId: preSnap.currentModelId,
          models: preSnap.models,
          dir,
          bridgeBusy: bridge.isBusy(),
          pivotModel: (hint) => bridge.pivotModel(hint),
          getSnapshot: () => bridge.getSnapshot(),
        });
        if (gate.pivoted && gate.pivotMessage) {
          console.log(`[quota-autopilot] auto-pivoted: ${gate.pivotMessage}`);
          await notifyAllGateways(`🔋 **Quota Autopilot** auto-pivoted pool: ${gate.pivotMessage}`);
        } else if (gate.pivotError) {
          console.log(`[quota-autopilot] auto-pivot failed: ${gate.pivotError}`);
        }
        if (!gate.allowBackground) {
          console.log(`[quota-autopilot] ${gate.decision.reason ?? "Held background work."}`);
          allowBackground = false;
        }
      } catch (err) {
        console.error(`[quota-autopilot] tick error: ${err instanceof Error ? err.message : String(err)}`);
        allowBackground = false;
      }
      if (!allowBackground) return;

      // 1.5 Autonomous Missions multi-step background runner (respects ESTOP & yields to live user chat)
      try {
        const mSnap = bridge.getSnapshot();
        const missionTick = await tickDueMissions({
          dir,
          estopActive: isEstopActive(),
          bridgeBusy: bridge.isBusy(),
          admission: {
            quota: mSnap.quota,
            refreshQuota: () => bridge.refreshQuota(),
            availableModels: mSnap.models,
            modelId: mSnap.currentModelId,
            upperOverrideBps: [300, 100],
            currentWorkspace: mSnap.cwd,
          },
          invokeStep: (prompt) => bridge.runProactiveCheckIn(prompt, { timeoutMs: 180_000 }),
        });
        if (missionTick.estopPaused.length > 0) {
          const notice = `🛑 ESTOP paused ${missionTick.estopPaused.length} active autonomous mission(s): ${missionTick.estopPaused.map((m) => m.id).join(", ")}.`;
          console.log(`[mission] ${notice}`);
          await notifyAllGateways(notice);
        } else if (missionTick.ran) {
          const { mission, checkpoint } = missionTick.ran;
          console.log(
            `[mission] stepped ${mission.id} (${checkpoint.step}/${mission.maxSteps} -> ${mission.status})`,
          );
          if (tgGateway) {
            await tgGateway.notifyMissionUpdate(mission, checkpoint);
          }
          if (discordGateway) {
            await discordGateway.notifyMissionUpdate(mission, checkpoint);
          }
          void relayProactiveNotification(formatMissionTelegramCard(mission, checkpoint));
          if (mission.status === "completed") {
            void triggerFlows({
              trigger: "mission_done",
              source: mission.title,
              summary: checkpoint.summary,
            });
          } else if (mission.status === "waiting_input") {
            void triggerFlows({
              trigger: "mission_blocked",
              source: mission.title,
              summary: mission.blockerQuestion ?? checkpoint.summary,
            });
          }
        }
      } catch (err) {
        console.error(`[mission] tick error: ${err instanceof Error ? err.message : String(err)}`);
      }

      // 2. Scheduled cadence proactive presence check-in
      try {
        const pSnap = bridge.getSnapshot();
        const res = await runProactivePresenceTick({
          dir,
          estopActive: isEstopActive(),
          bridgeBusy: bridge.isBusy(),
          quota: pSnap.quota,
          refreshQuota: () => bridge.refreshQuota(),
          availableModels: pSnap.models,
          modelId: pSnap.currentModelId,
          upperOverrideBps: [200, 100],
          invokeCheckIn: (pulsePrompt) =>
            bridge.runProactiveCheckIn(pulsePrompt, {
              timeoutMs: 90_000,
              maxTotalTimeoutMs: 360_000,
            }),
          onDeliver: async (text, file) => {
            console.log(
              `[presence] delivered (${file.config.mode} · ${file.runtime.deliveredToday}/${file.config.maxPerDay} today)`,
            );
            await notifyAllGateways(text, { isProactiveCheckIn: true });
          },
        });
        if (res.ran && res.status === "error") {
          console.error(`[presence] check-in error: ${res.error ?? res.reason}`);
        } else if (res.ran && res.silent) {
          console.log(`[presence] silent tick (${res.reason})`);
        }
      } catch (err) {
        console.error(`[presence] tick error: ${err instanceof Error ? err.message : String(err)}`);
      }

      // 3. Quiet background dream consolidation (safe even during quiet hours, 0 user pings)
      try {
        const snap = bridge.getSnapshot();
        const dreamRes = await runProactiveDreamTick({
          messages: snap.messages,
          dir,
          estopActive: isEstopActive(),
          bridgeBusy: bridge.isBusy(),
          quota: snap.quota,
          refreshQuota: () => bridge.refreshQuota(),
          availableModels: snap.models,
          upperOverrideBps: [200, 100],
        });
        if (dreamRes.ran && dreamRes.result?.changed) {
          console.log(`[dream] ${dreamRes.result.message}`);
          bridge.broadcastSnapshot();
        }
      } catch (err) {
        console.error(`[dream] tick error: ${err instanceof Error ? err.message : String(err)}`);
      }
    })()
      .catch((err) => {
        console.error(
          `[presence] tick error: ${err instanceof Error ? err.message : String(err)}`,
        );
      })
      .finally(() => {
        proactiveTicking = false;
      });
  }, 60_000);

  if (!opts.remote.daemonChild) {
    console.log("\nTip: Run `aeolus daemon install` so this runs automatically in the background.");
    console.log("Press Ctrl+C to stop cleanly.");
  }

  const shutdown = () => {
    // Hard-exit watchdog (Hermes `shutdown_watchdog` pattern) so launchd/systemd stop/restart never hangs
    const hardExit = setTimeout(() => process.exit(0), 5000);
    hardExit.unref();
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    if (scheduleTimer) clearInterval(scheduleTimer);
    if (proactiveTimer) clearInterval(proactiveTimer);
    console.log("\nShutting down Aeolus Remote Hub…");
    tgGateway?.stop();
    discordGateway?.stop();
    tunnelHandle?.stop();
    webHandle?.stop();
    bridge.close();
    clearRemoteDaemonState();
    releaseDaemonPidLock();
    process.exit(0);
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);

  await new Promise(() => {});
}
