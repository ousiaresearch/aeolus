import { useKeyboard } from "@opentui/react";
import { useCallback, useEffect, useState } from "react";
import {
  getNativeRemoteControlStatus,
  startNativeRemoteControl,
  stopNativeRemoteControl,
  type NativeRemoteControlStatus,
} from "../remote/nativeRc.js";
import {
  detectNetworkEndpoints,
  ensureWebBearerToken,
  generateSecureToken,
  isEstopActive,
  loadRemoteConfig,
  loadTelegramBotToken,
  resolveTelegramAllowedUsers,
  saveRemoteConfig,
  setEstopState,
} from "../remote/remoteConfig.js";
import type { AgyTheme } from "../themes/types.js";
import { ModalFrame } from "../ui/ModalFrame.js";
import { truncate } from "../utils/format.js";

export interface RemoteControlModalProps {
  theme: AgyTheme;
  terminalWidth: number;
  /** Optional preloaded status for deterministic tests. */
  initialNativeStatus?: NativeRemoteControlStatus;
  onStartNativeRc?: () => Promise<{ ok: boolean; message: string }>;
  onStopNativeRc?: () => Promise<{ ok: boolean; message: string }>;
  onCopyCommand?: (cmd: string, label: string) => void;
  onClose: () => void;
}

export function RemoteControlModal({
  theme,
  terminalWidth,
  initialNativeStatus,
  onStartNativeRc,
  onStopNativeRc,
  onCopyCommand,
  onClose,
}: RemoteControlModalProps) {
  const p = theme.palette;
  const [nativeStatus, setNativeStatus] = useState<NativeRemoteControlStatus | null>(
    initialNativeStatus ?? null,
  );
  const [estopPaused, setEstopPaused] = useState<boolean>(() => isEstopActive());
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; tone: "ok" | "warn" | "info" } | null>(null);
  const [tokenVersion, setTokenVersion] = useState(0);

  const remoteCfg = loadRemoteConfig();
  const endpoints = detectNetworkEndpoints();
  const hasTelegramToken = Boolean(loadTelegramBotToken());
  const allowedUsers = resolveTelegramAllowedUsers();
  const hasWebToken = Boolean(remoteCfg.webToken || process.env.AGY_TUI_REMOTE_TOKEN || tokenVersion > 0);
  const hostHint = endpoints.tailscaleIp ?? endpoints.lanIp ?? endpoints.localhost;
  const launchCmd =
    hasTelegramToken && allowedUsers.length > 0
      ? `agy-tui remote --telegram --port ${remoteCfg.webPort}`
      : `agy-tui remote --port ${remoteCfg.webPort}`;

  const refreshNative = useCallback(async () => {
    setBusy("Checking native agy remote-control daemon…");
    try {
      const st = await getNativeRemoteControlStatus();
      setNativeStatus(st);
    } finally {
      setBusy(null);
    }
  }, []);

  useEffect(() => {
    if (initialNativeStatus) return;
    void refreshNative();
  }, [initialNativeStatus, refreshNative]);

  const handleToggleNative = useCallback(async () => {
    if (!nativeStatus) return;
    setBusy(
      nativeStatus.running
        ? "Stopping native agy remote-control…"
        : "Starting native agy remote-control…",
    );
    setNotice(null);
    try {
      const res = nativeStatus.running
        ? await (onStopNativeRc ? onStopNativeRc() : stopNativeRemoteControl())
        : await (onStartNativeRc ? onStartNativeRc() : startNativeRemoteControl({ sessionScoped: true }));
      setNotice({ text: res.message, tone: res.ok ? "ok" : "warn" });
      if (res.ok) {
        if (onStartNativeRc || onStopNativeRc) {
          setNativeStatus((prev) => (prev ? { ...prev, running: !prev.running } : prev));
        } else {
          const st = await getNativeRemoteControlStatus();
          setNativeStatus(st);
        }
      }
    } finally {
      setBusy(null);
    }
  }, [nativeStatus, onStartNativeRc, onStopNativeRc]);

  useKeyboard((key) => {
    if (busy) return;
    if (key.name === "escape" || key.name === "q") {
      onClose();
      return;
    }
    if (key.name === "r") {
      void refreshNative();
      setEstopPaused(isEstopActive());
      return;
    }
    if (key.name === "s") {
      void handleToggleNative();
      return;
    }
    if (key.name === "p") {
      const next = setEstopState(!estopPaused, "Toggled from /remote cockpit");
      setEstopPaused(next);
      setNotice({
        text: next
          ? "Global ESTOP PAUSED — Telegram, PWA & TUI approvals blocked"
          : "Global ESTOP cleared — remote operations resumed",
        tone: next ? "warn" : "ok",
      });
      return;
    }
    if (key.name === "t") {
      const fresh = generateSecureToken(24);
      saveRemoteConfig({ webToken: fresh });
      setTokenVersion((v) => v + 1);
      setNotice({ text: "Rotated Mobile Web PWA bearer token (0600)", tone: "ok" });
      return;
    }
    if (key.name === "c") {
      ensureWebBearerToken();
      setTokenVersion((v) => v + 1);
      onCopyCommand?.(launchCmd, "remote launch command");
      setNotice({ text: `Copied: ${launchCmd}`, tone: "ok" });
    }
  });

  const modalW = Math.max(66, Math.min(98, terminalWidth - 6));
  const innerW = modalW - 6;

  return (
    <ModalFrame
      theme={theme}
      title=" ✦ Mobile & Remote Control Hub (/remote) "
      bottomTitle=" s Native RC · p ESTOP · c Copy Cmd · Esc Close "
      width={modalW}
      onClose={onClose}
    >
      {/* 1. Native agy remote-control */}
      <box
        flexDirection="column"
        border
        borderStyle="single"
        borderColor={nativeStatus?.running ? p.success : p.border}
        backgroundColor={p.bgPanel}
        paddingLeft={1}
        paddingRight={1}
        flexShrink={0}
      >
        <box flexDirection="row" justifyContent="space-between">
          <text wrapMode="none">
            <span fg={p.primary}>1 · Native `agy remote-control` Daemon</span>
          </text>
          <text wrapMode="none">
            <span fg={nativeStatus?.running ? p.success : p.textMuted}>
              {nativeStatus ? (nativeStatus.running ? "● RUNNING" : "○ stopped") : "◐ checking…"}
            </span>
          </text>
        </box>
        <text wrapMode="none">
          <span fg={p.textMuted}>
            {truncate(
              nativeStatus?.instanceName
                ? `Instance: ${nativeStatus.instanceName}`
                : nativeStatus?.error
                  ? `Status note: ${nativeStatus.error}`
                  : "Register & control Antigravity's built-in remote-control daemon",
              innerW - 2,
            )}
          </span>
        </text>
        <text wrapMode="none">
          <span fg={p.accent}>[s]</span>
          <span fg={p.textMuted}>
            {" "}
            {nativeStatus?.running ? "Stop daemon" : "Start daemon (--session)"}   
          </span>
          <span fg={p.accent}>[r]</span>
          <span fg={p.textMuted}> Refresh</span>
        </text>
      </box>

      {/* 2. Mobile Web Companion PWA */}
      <box
        flexDirection="column"
        border
        borderStyle="single"
        borderColor={p.border}
        backgroundColor={p.bgPanel}
        paddingLeft={1}
        paddingRight={1}
        flexShrink={0}
      >
        <box flexDirection="row" justifyContent="space-between">
          <text wrapMode="none">
            <span fg={p.primary}>2 · iPhone Mobile Web Companion PWA (`agy-tui remote`)</span>
          </text>
          <text wrapMode="none">
            <span fg={hasWebToken ? p.success : p.accent}>
              {hasWebToken ? "token ready" : "auto-token"}
            </span>
          </text>
        </box>
        <text wrapMode="none">
          <span fg={p.text}>
            {truncate(
              `Endpoint: http://${hostHint}:${remoteCfg.webPort}${endpoints.tailscaleIp ? " (Tailscale ✓)" : endpoints.lanIp ? " (LAN Wi-Fi)" : " (localhost)"}`,
              innerW - 2,
            )}
          </span>
        </text>
        <text wrapMode="none">
          <span fg={p.textMuted}>
            {truncate(
              "Prints scannable QR code · iPhone Safari Add-to-Home-Screen · native iOS copy/paste & approvals",
              innerW - 2,
            )}
          </span>
        </text>
        <text wrapMode="none">
          <span fg={p.accent}>[c]</span>
          <span fg={p.textMuted}> Copy `{launchCmd}`   </span>
          <span fg={p.accent}>[t]</span>
          <span fg={p.textMuted}> Rotate bearer token</span>
        </text>
      </box>

      {/* 3. Telegram Bot Gateway */}
      <box
        flexDirection="column"
        border
        borderStyle="single"
        borderColor={hasTelegramToken && allowedUsers.length > 0 ? p.success : p.warning}
        backgroundColor={p.bgPanel}
        paddingLeft={1}
        paddingRight={1}
        flexShrink={0}
      >
        <box flexDirection="row" justifyContent="space-between">
          <text wrapMode="none">
            <span fg={p.primary}>3 · Telegram Bot Gateway (`agy-tui gateway`)</span>
          </text>
          <text wrapMode="none">
            <span fg={hasTelegramToken && allowedUsers.length > 0 ? p.success : p.warning}>
              {hasTelegramToken && allowedUsers.length > 0
                ? `● ready (${allowedUsers.length} user${allowedUsers.length === 1 ? "" : "s"})`
                : hasTelegramToken
                  ? "⚠ allowlist empty (fail-closed)"
                  : "○ token not set"}
            </span>
          </text>
        </box>
        <text wrapMode="none">
          <span fg={p.textMuted}>
            {truncate(
              hasTelegramToken && allowedUsers.length > 0
                ? "Long polling (NAT-free) · inline Approve/Deny · /status /quota /model /pivot /sessions /pause"
                : "Configure: agy-tui gateway --set-token <BOT_TOKEN> --allow-user <YOUR_TG_USER_ID>",
              innerW - 2,
            )}
          </span>
        </text>
      </box>

      {/* 4. Global ESTOP & iPhone TUI Tip */}
      <box
        flexDirection="row"
        justifyContent="space-between"
        backgroundColor={estopPaused ? p.bgElement : p.bgPanel}
        paddingLeft={1}
        paddingRight={1}
        height={1}
        flexShrink={0}
      >
        <text wrapMode="none">
          <span fg={p.accent}>[p]</span>
          <span fg={estopPaused ? p.error : p.success}>
            {" "}
            Global ESTOP: {estopPaused ? "🛑 PAUSED" : "● ACTIVE"}
          </span>
        </text>
        <text wrapMode="none">
          <span fg={p.textMuted}>iPhone TUI: Tailscale + Blink/Termius + tmux</span>
        </text>
      </box>

      {busy ? (
        <text wrapMode="none">
          <span fg={p.primary}>◐ {truncate(busy, innerW)}</span>
        </text>
      ) : notice ? (
        <text wrapMode="none">
          <span
            fg={
              notice.tone === "ok"
                ? p.success
                : notice.tone === "warn"
                  ? p.warning
                  : p.accent
            }
          >
            {truncate(notice.text, innerW)}
          </span>
        </text>
      ) : null}
    </ModalFrame>
  );
}
