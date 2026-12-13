import type { ParsedCliArgs } from "../setup/cliArgs.js";
import { RemoteAcpBridge } from "./acpBridge.js";
import { getNativeRemoteControlStatus } from "./nativeRc.js";
import { renderQrHalfBlocks } from "./qr.js";
import {
  ensureWebBearerToken,
  loadRemoteConfig,
  loadTelegramBotToken,
  resolveTelegramAllowedUsers,
  saveRemoteConfig,
  saveTelegramBotToken,
} from "./remoteConfig.js";
import { TelegramGateway } from "./telegram.js";
import { startMobileWebServer, type MobileWebServerHandle } from "./webServer.js";

/**
 * Headless runtime entrypoint for `agy-tui remote` (Mobile Web Companion PWA)
 * and `agy-tui gateway` (First-Party Telegram Bot Gateway).
 * Both can run simultaneously (`agy-tui remote --telegram` or `agy-tui gateway --web`)
 * sharing ONE live first-party `agy acp` session!
 */
export async function runRemoteDaemon(opts: ParsedCliArgs): Promise<void> {
  // Handle one-line Telegram configuration flags before starting
  let configuredSomething = false;
  if (opts.remote.setToken) {
    saveTelegramBotToken(opts.remote.setToken);
    console.log("✓ Saved Telegram bot token securely to ~/.gemini/agy-tui/telegram.token (0600)");
    configuredSomething = true;
  }
  if (opts.remote.allowUsers.length > 0) {
    const merged = Array.from(new Set([...resolveTelegramAllowedUsers(), ...opts.remote.allowUsers]));
    saveRemoteConfig({ telegramAllowedUsers: merged });
    console.log(`✓ Updated Telegram allowlist (${merged.length} user ID(s)): ${merged.join(", ")}`);
    configuredSomething = true;
  }

  const cfg = loadRemoteConfig();
  const wantWeb = opts.remote.withWeb;
  const wantTelegram = opts.remote.withTelegram;

  const tgToken = wantTelegram ? loadTelegramBotToken() : null;
  const tgAllowed = wantTelegram ? resolveTelegramAllowedUsers() : [];

  if (wantTelegram && !tgToken) {
    console.error(`
Telegram bot token not configured.

Quick 2-step setup (100% first-party agy acp — zero LLM API keys):
  1. Message @BotFather in Telegram → /newbot → copy your bot token
  2. Configure & launch:
     agy-tui gateway --set-token <BOT_TOKEN> --allow-user <YOUR_NUMERIC_TG_USER_ID>

(Or set AGY_TUI_TELEGRAM_BOT_TOKEN and AGY_TUI_TELEGRAM_ALLOWED_USERS in your shell.)
`);
    process.exit(configuredSomething ? 0 : 1);
  }

  if (wantTelegram && tgAllowed.length === 0) {
    console.log(
      "⚠ Telegram allowlist is empty (fail-closed — all incoming messages will be blocked until you add your numeric user ID).",
    );
    console.log(
      "  Send any DM to your bot and check the logged user_id below, then run:",
    );
    console.log("    agy-tui gateway --allow-user <USER_ID>\n");
  }

  console.log(`✦ Starting first-party Antigravity Remote Hub in ${opts.cwd}…`);
  const bridge = new RemoteAcpBridge({
    cwd: opts.cwd,
    extraAcpArgs: opts.extraAcpArgs,
    redactOutputs: cfg.redactRemoteOutputs,
    approvalTimeoutMs: cfg.telegramApprovalTimeoutMs,
  });

  await bridge.start();
  const snap = bridge.getSnapshot();
  console.log(
    `✓ Connected to ${snap.agentInfo} · session ${snap.sessionId?.slice(0, 8) ?? "?"} · model ${snap.currentModelId || "default"}`,
  );

  // Also report native `agy remote-control` daemon status so operator sees all 3 channels
  const nativeRc = await getNativeRemoteControlStatus();
  console.log(
    `  Native agy remote-control: ${nativeRc.running ? `RUNNING (${nativeRc.instanceName ?? "active"})` : "stopped (start via `agy remote-control start --session`)"}`,
  );

  let webHandle: MobileWebServerHandle | null = null;
  if (wantWeb) {
    const token = ensureWebBearerToken();
    webHandle = startMobileWebServer({
      bridge,
      token,
      hostname: opts.remote.host ?? cfg.webHost,
      port: opts.remote.port ?? cfg.webPort,
    });

    console.log("\n── Mobile Web Companion PWA (iPhone Safari → Add to Home Screen) ──");
    if (webHandle.tailscaleUrl) console.log(`  Tailscale: ${webHandle.tailscaleUrl}`);
    if (webHandle.lanUrl) console.log(`  LAN Wi-Fi: ${webHandle.lanUrl}`);
    console.log(`  Localhost: ${webHandle.localUrl}`);

    if (!opts.remote.noQr) {
      try {
        const qrLines = renderQrHalfBlocks(webHandle.preferredUrl, 2);
        console.log("\n  Scan with iPhone Camera:\n");
        for (const line of qrLines) {
          console.log(`  ${line}`);
        }
        console.log("");
      } catch {
        // URL too long for QR; URLs printed above remain directly usable
      }
    }
  }

  let tgGateway: TelegramGateway | null = null;
  if (wantTelegram && tgToken) {
    tgGateway = new TelegramGateway({
      token: tgToken,
      allowedUsers: tgAllowed,
      bridge,
      streamDebounceMs: cfg.telegramStreamDebounceMs,
      redactOutputs: cfg.redactRemoteOutputs,
      onLog: (line) => console.log(`[telegram] ${line}`),
    });

    const check = await tgGateway.verifyBot();
    if (!check.ok) {
      console.error(`✖ Telegram getMe failed: ${check.error}`);
      if (!wantWeb) {
        bridge.close();
        process.exit(1);
      }
    } else {
      tgGateway.start();
      console.log(
        `✓ Telegram Bot Gateway live as @${check.username ?? "bot"} (long polling · ${tgAllowed.length} allowlisted user(s))`,
      );
    }
  }

  console.log("\nPress Ctrl+C to stop cleanly.");

  const shutdown = () => {
    console.log("\nShutting down Antigravity Remote Hub…");
    tgGateway?.stop();
    webHandle?.stop();
    bridge.close();
    process.exit(0);
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);

  // Keep alive until signal
  await new Promise(() => {});
}
