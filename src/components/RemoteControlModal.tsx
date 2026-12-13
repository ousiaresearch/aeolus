import { useKeyboard } from "@opentui/react";
import { useCallback, useEffect, useState } from "react";
import {
  getDaemonStatus,
  installAndStartDaemon,
  stopDaemon,
  type DaemonStatusReport,
} from "../remote/daemon.js";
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
  cwd?: string;
  theme: AgyTheme;
  terminalWidth: number;
  /** Optional preloaded status for deterministic tests. */
  initialNativeStatus?: NativeRemoteControlStatus;
  initialDaemonStatus?: DaemonStatusReport;
  onStartNativeRc?: () => Promise<{ ok: boolean; message: string }>;
  onStopNativeRc?: () => Promise<{ ok: boolean; message: string }>;
  onToggleDaemon?: (currentlyRunning: boolean) => Promise<{ ok: boolean; message: string }>;
  onCopyCommand?: (cmd: string, label: string) => void;
  onClose: () => void;
}

export function RemoteControlModal({
  cwd = process.cwd(),
  theme,
  terminalWidth,
  initialNativeStatus,
  initialDaemonStatus,
  onStartNativeRc,
  onStopNativeRc,
  onToggleDaemon,
  onCopyCommand,
  onClose,
}: RemoteControlModalProps) {
  const p = theme.palette;
  const [nativeStatus, setNativeStatus] = useState<NativeRemoteControlStatus | null>(
    initialNativeStatus ?? null,
  );
  const [daemonStatus, setDaemonStatus] = useState<DaemonStatusReport | null>(
    initialDaemonStatus ?? null,
  );
  const [estopPaused, setEstopPaused] = useState<boolean>(() => isEstopActive());
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; tone: "ok" | "warn" | "info" } | null>(null);
  const [tokenVersion, setTokenVersion] = useState(0);

  const remoteCfg = loadRemoteConfig();
  const endpoints = detectNetworkEndpoints();
  const hasTelegramToken = Boolean(loadTelegramBotToken());
  const allowedUsers = resolveTelegramAllowedUsers();
  const hasWebToken = Boolean(
    remoteCfg.webToken || process.env.AGY_TUI_REMOTE_TOKEN || tokenVersion > 0,
  );
  const livePublicUrl = daemonStatus?.state?.alive ? daemonStatus.state.publicUrl : null;
  const hostHint = endpoints.tailscaleIp ?? endpoints.lanIp ?? endpoints.localhost;
  const launchCmd = "agy-tui daemon install";

  const refreshAll = useCallback(async () => {
    setBusy("Checking background daemon & native agy remote-control…");
    try {
      const [st, dSt] = await Promise.all([getNativeRemoteControlStatus(), getDaemonStatus()]);
      setNativeStatus(st);
      setDaemonStatus(dSt);
    } finally {
      setBusy(null);
    }
  }, []);

  useEffect(() => {
    if (initialNativeStatus && initialDaemonStatus) return;
    void refreshAll();
  }, [initialDaemonStatus, initialNativeStatus, refreshAll]);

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
        : await (onStartNativeRc
            ? onStartNativeRc()
            : startNativeRemoteControl({ sessionScoped: true }));
      setNotice({ text: res.message, tone: res.ok ? "ok" : "warn" });
      if (res.ok) {
        if (onStartNativeRc || onStopNativeRc) {
          setNativeStatus((prev) => (prev ? { ...prev, running: !prev.running } : prev));
        } else {
          setNativeStatus(await getNativeRemoteControlStatus());
        }
      }
    } finally {
      setBusy(null);
    }
  }, [nativeStatus, onStartNativeRc, onStopNativeRc]);

  const handleToggleDaemon = useCallback(async () => {
    const running = Boolean(daemonStatus?.running);
    setBusy(running ? "Stopping background Remote Hub…" : "Installing & starting launchd background Remote Hub…");
    setNotice(null);
    try {
      const res = onToggleDaemon
        ? await onToggleDaemon(running)
        : running
          ? await stopDaemon()
          : await installAndStartDaemon({
              cwd,
              withWeb: true,
              withTelegram: hasTelegramToken,
              tunnelMode: remoteCfg.tunnelMode ?? "auto",
            });
      setNotice({ text: res.message, tone: res.ok ? "ok" : "warn" });
      if (res.ok) {
        if (onToggleDaemon) {
          setDaemonStatus((prev) => (prev ? { ...prev, running: !running } : prev));
        } else {
          setDaemonStatus(await getDaemonStatus());
        }
      }
    } finally {
      setBusy(null);
    }
  }, [cwd, daemonStatus?.running, hasTelegramToken, onToggleDaemon, remoteCfg.tunnelMode]);

  useKeyboard((key) => {
    if (busy) return;
    if (key.name === "escape" || key.name === "q") {
      onClose();
      return;
    }
    if (key.name === "r") {
      void refreshAll();
      setEstopPaused(isEstopActive());
      return;
    }
    if (key.name === "d") {
      void handleToggleDaemon();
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
    if (key.name === "u" && livePublicUrl) {
      onCopyCommand?.(livePublicUrl, "cellular HTTPS Mobile PWA URL");
      setNotice({ text: "Copied live Cellular HTTPS PWA URL to clipboard", tone: "ok" });
      return;
    }
    if (key.name === "c") {
      ensureWebBearerToken();
      setTokenVersion((v) => v + 1);
      onCopyCommand?.(launchCmd, "remote daemon install command");
      setNotice({ text: `Copied: ${launchCmd}`, tone: "ok" });
    }
  });

  const modalW = Math.max(68, Math.min(102, terminalWidth - 6));
  const innerW = modalW - 6;

  return (
    <ModalFrame
      theme={theme}
      title=" ✦ Mobile & Remote Control Hub (/remote) "
      bottomTitle=" d Background Daemon · s Native RC · p ESTOP · Esc Close "
      width={modalW}
      onClose={onClose}
    >
      {/* 1. Background Daemon + Cellular HTTPS Mobile Web Companion */}
      <box
        flexDirection="column"
        border
        borderStyle="single"
        borderColor={daemonStatus?.running ? p.success : p.borderActive}
        backgroundColor={p.bgPanel}
        paddingLeft={1}
        paddingRight={1}
        flexShrink={0}
      >
        <box flexDirection="row" justifyContent="space-between">
          <text wrapMode="none">
            <span fg={p.primary}>1 · Background Hub (`agy-tui daemon` · macOS launchd)</span>
          </text>
          <text wrapMode="none">
            <span fg={daemonStatus?.running ? p.success : p.textMuted}>
              {daemonStatus
                ? daemonStatus.running
                  ? `● RUNNING (PID ${daemonStatus.pid})`
                  : "○ stopped"
                : "◐ checking…"}
            </span>
          </text>
        </box>
        <text wrapMode="none">
          <span fg={livePublicUrl ? p.success : p.text}>
            {truncate(
              livePublicUrl
                ? `Cellular HTTPS (${daemonStatus?.state?.tunnelProvider}): ${livePublicUrl}`
                : `Tunnel mode: ${remoteCfg.tunnelMode} (cloudflared / Tailscale HTTPS over 5G/LTE) · local ${hostHint}:${remoteCfg.webPort}`,
              innerW - 2,
            )}
          </span>
        </text>
        <text wrapMode="none">
          <span fg={p.accent}>[d]</span>
          <span fg={p.textMuted}>
            {" "}
            {daemonStatus?.running ? "Stop background daemon" : "Install & start background daemon"}   
          </span>
          {livePublicUrl ? (
            <span fg={p.accent}>[u] Copy HTTPS URL   </span>
          ) : null}
          <span fg={p.accent}>[c]</span>
          <span fg={p.textMuted}> Copy `{launchCmd}`   </span>
          <span fg={p.accent}>[t]</span>
          <span fg={p.textMuted}> Rotate token ({hasWebToken ? "set" : "auto"})</span>
        </text>
      </box>

      {/* 2. Telegram Bot Gateway */}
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
            <span fg={p.primary}>2 · Telegram Bot Gateway (`agy-tui gateway`)</span>
          </text>
          <text wrapMode="none">
            <span fg={hasTelegramToken && allowedUsers.length > 0 ? p.success : p.warning}>
              {daemonStatus?.state?.alive && daemonStatus.state.telegramBotUsername
                ? `● @${daemonStatus.state.telegramBotUsername} (${allowedUsers.length} user)`
                : hasTelegramToken && allowedUsers.length > 0
                  ? `✓ ready (${allowedUsers.length} user${allowedUsers.length === 1 ? "" : "s"})`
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
                ? "Non-blocking polling · live inline Approve/Deny + y/n · /web sends cellular PWA button"
                : "Setup: agy-tui gateway --set-token <BOT_TOKEN> --allow-user <YOUR_TG_ID>",
              innerW - 2,
            )}
          </span>
        </text>
      </box>

      {/* 3. Native agy remote-control */}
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
            <span fg={p.primary}>3 · Native `agy remote-control` Daemon</span>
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
                : "Antigravity built-in remote-control daemon",
              innerW - 2,
            )}
          </span>
        </text>
        <text wrapMode="none">
          <span fg={p.accent}>[s]</span>
          <span fg={p.textMuted}>
            {" "}
            {nativeStatus?.running ? "Stop native RC" : "Start native RC (--session)"}   
          </span>
          <span fg={p.accent}>[r]</span>
          <span fg={p.textMuted}> Refresh all</span>
        </text>
      </box>

      {/* 4. Global ESTOP Bar */}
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
          <span fg={p.textMuted}>Logs: agy-tui daemon logs</span>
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
