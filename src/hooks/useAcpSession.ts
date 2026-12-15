import { useCallback, useEffect, useRef, useState, type Dispatch, type MutableRefObject } from "react";
import { AgyAcpClient } from "../acp/client.js";
import type { AcpSessionSummary } from "../acp/types.js";
import { getNativeRemoteControlStatus, startNativeRemoteControl } from "../remote/nativeRc.js";
import type { AppAction, AppState } from "../store/appStore.js";
import { willBustWarmCache } from "../store/cacheClock.js";
import { recordAgentWrittenFile } from "../store/checkpoints.js";
import {
  describeEffectiveAcpCommand,
  discoverLocalCustomizations,
  type AgyTuiConfig,
} from "../store/discovery.js";
import {
  evaluatePermissionGuardian,
  staticScreenPermission,
  type ApprovalGuardianMode,
  type GuardianVerdict,
} from "../store/guardian.js";
import { buildIdentitySystemPromptAppend } from "../store/memory.js";
import { ensureBootstrapSeeded } from "../store/onboarding.js";
import { suggestPivotModel } from "../store/quota.js";
import { loadTokenGuardConfig } from "../store/tokenGuardConfig.js";
import type { ToastLevel } from "../ui/ToastHost.js";
import { playChime } from "../utils/format.js";

const MODE_CYCLE = ["default", "accept-edits", "auto", "plan"];

export interface UseAcpSessionOptions {
  cwd: string;
  state: AppState;
  dispatch: Dispatch<AppAction>;
  savedCfg: AgyTuiConfig;
  effectiveAcpArgsRef: MutableRefObject<string[]>;
  guardianModeRef: MutableRefObject<ApprovalGuardianMode>;
  soundRef: MutableRefObject<boolean>;
  extraAcpArgs?: string[];
  resumeSessionId?: string;
  initialModel?: string;
  initialMode?: "default" | "accept-edits" | "auto" | "plan";
  initialEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max";
  autoRemoteControl?: boolean;
  isOffline: boolean;
  acpRestartNonce: number;
  showToast: (message: string, level?: ToastLevel) => void;
}

export interface AcpSessionController {
  clientRef: MutableRefObject<AgyAcpClient | null>;
  ephemeralForkBuffersRef: MutableRefObject<Map<string, string>>;
  guardianVerdict: GuardianVerdict | null;
  setGuardianVerdict: React.Dispatch<React.SetStateAction<GuardianVerdict | null>>;
  activeAcpCommand: string;
  refreshSessions: () => Promise<void>;
  startNewSession: () => Promise<void>;
  resumeSession: (session: AcpSessionSummary) => Promise<void>;
  forkSession: (targetId?: string, targetCwd?: string) => Promise<void>;
  selectModel: (modelId: string) => Promise<void>;
  selectMode: (modeId: string) => Promise<void>;
  cycleMode: () => void;
  handleSmartPivot: (hint?: string) => Promise<void>;
  toggleMcpServer: (serverName: string, currentlyDisabled: boolean) => Promise<void>;
  handlePermissionRespond: (optionId: string | null) => void;
  handlePermissionSteer: (instruction: string) => void;
}

export function useAcpSession({
  cwd,
  state,
  dispatch,
  savedCfg,
  effectiveAcpArgsRef,
  guardianModeRef,
  soundRef,
  extraAcpArgs,
  resumeSessionId,
  initialModel,
  initialMode,
  initialEffort,
  autoRemoteControl,
  isOffline,
  acpRestartNonce,
  showToast,
}: UseAcpSessionOptions): AcpSessionController {
  const clientRef = useRef<AgyAcpClient | null>(null);
  const ephemeralForkBuffersRef = useRef<Map<string, string>>(new Map());
  const [guardianVerdict, setGuardianVerdict] = useState<GuardianVerdict | null>(null);
  const [activeAcpCommand, setActiveAcpCommand] = useState<string>(() =>
    describeEffectiveAcpCommand(savedCfg, extraAcpArgs),
  );

  // Boot live `agy acp` session
  useEffect(() => {
    if (isOffline) return;
    let cancelled = false;
    const launchArgs = [...effectiveAcpArgsRef.current];
    setActiveAcpCommand(launchArgs.length > 0 ? `agy acp ${launchArgs.join(" ")}` : "agy acp");
    const client = new AgyAcpClient({
      cwd,
      extraArgs: launchArgs,
      onSessionUpdate: (sid, update) => {
        if (cancelled) return;
        // Isolate ephemeral `/btw` ACP fork streams so they never pollute main chat history
        if (ephemeralForkBuffersRef.current.has(sid)) {
          if (update.sessionUpdate === "agent_message_chunk") {
            const c = update.content as { text?: string } | undefined;
            if (typeof c?.text === "string") {
              ephemeralForkBuffersRef.current.set(
                sid,
                (ephemeralForkBuffersRef.current.get(sid) ?? "") + c.text,
              );
            }
          }
          return;
        }
        if (
          update.sessionUpdate === "tool_call" ||
          update.sessionUpdate === "tool_call_update"
        ) {
          const kindStr = String(update.kind ?? "").toLowerCase();
          const titleStr = String(update.title ?? "").toLowerCase();
          if (
            kindStr === "edit" ||
            /(write_file|edit_file|replace_file_content|multi_replace_file_content)/.test(titleStr)
          ) {
            const locs = Array.isArray(update.locations) ? update.locations : [];
            for (const loc of locs) {
              if (loc && typeof loc === "object" && typeof (loc as { path?: unknown }).path === "string") {
                recordAgentWrittenFile(cwd, (loc as { path: string }).path);
              }
            }
            const raw = update.rawInput;
            if (raw && typeof raw === "object") {
              const r = raw as Record<string, unknown>;
              const p = r.Path ?? r.TargetFile ?? r.path ?? r.file_path;
              if (typeof p === "string") recordAgentWrittenFile(cwd, p);
            }
          }
        }
        dispatch({ type: "ACP_SESSION_UPDATE", update });
      },
      onPermissionRequest: (req) => {
        if (cancelled) return;
        // Auto-deny any tool call attempted inside an ephemeral `/btw` side-question fork
        if (ephemeralForkBuffersRef.current.has(req.sessionId)) {
          client.respondPermission(req.rpcId, null);
          return;
        }
        const tgCfg = loadTokenGuardConfig();
        const denyRules = tgCfg.denyRules;
        const allowRules = tgCfg.allowRules;
        const staticHit = staticScreenPermission(req, { denyRules, allowRules, cwd });
        if (staticHit?.decision === "deny") {
          const denyOpt = req.options.find(
            (o) => o.kind?.includes("reject") || o.optionId.includes("reject"),
          );
          client.respondPermission(req.rpcId, denyOpt ? denyOpt.optionId : null);
          showToast(`◈ Guardian blocked: ${staticHit.reason}`, "warning");
          return;
        }
        const gMode = guardianModeRef.current;
        if (gMode === "off") {
          setGuardianVerdict(null);
          dispatch({ type: "SET_PERMISSION", req });
          playChime("approve", soundRef.current);
          return;
        }
        void (async () => {
          const verdict = await evaluatePermissionGuardian(req, gMode, cwd, { denyRules, allowRules });
          if (cancelled) return;
          if (gMode === "smart" && verdict) {
            if (verdict.decision === "allow" && verdict.risk === "low") {
              const allowOpt =
                req.options.find(
                  (o) => o.kind?.includes("allow") || o.optionId.includes("allow"),
                ) ?? req.options[0];
              if (allowOpt) {
                client.respondPermission(req.rpcId, allowOpt.optionId);
                showToast(`◈ Guardian auto-approved: ${verdict.reason}`, "success");
                return;
              }
            } else if (verdict.decision === "deny") {
              const denyOpt = req.options.find(
                (o) => o.kind?.includes("reject") || o.optionId.includes("reject"),
              );
              client.respondPermission(req.rpcId, denyOpt ? denyOpt.optionId : null);
              showToast(`◈ Guardian blocked: ${verdict.reason}`, "warning");
              return;
            }
          }
          setGuardianVerdict(verdict);
          dispatch({ type: "SET_PERMISSION", req });
          playChime("approve", soundRef.current);
        })();
      },
      onStderr: (line) => {
        if (!cancelled) dispatch({ type: "APPEND_STDERR", line });
      },
      onExit: (code) => {
        if (!cancelled) {
          dispatch({
            type: "SET_ACTIVITY",
            activity: "error",
            note: `agy acp exited (${code ?? "?"})`,
          });
          dispatch({
            type: "PUSH_SYSTEM_NOTICE",
            text: `agy acp process exited (code ${code ?? "unknown"}). Run /new or restart aeolus.`,
          });
        }
      },
    });
    clientRef.current = client;

    (async () => {
      try {
        dispatch({ type: "SET_ACTIVITY", activity: "connecting", note: "Initializing agy acp..." });
        const init = await client.start();
        if (cancelled) return;
        const info = `${init.agentInfo?.name ?? "Antigravity ACP"} ${init.agentInfo?.version ?? ""}`.trim();
        dispatch({ type: "SET_AGENT_INFO", info });

        let sess;
        if (resumeSessionId) {
          dispatch({ type: "SET_ACTIVITY", activity: "connecting", note: "Resuming session..." });
          sess = await client.resumeSession(resumeSessionId, cwd);
        } else {
          dispatch({ type: "SET_ACTIVITY", activity: "connecting", note: "Opening session..." });
          ensureBootstrapSeeded(undefined, { surface: "tui" });
          const identity = buildIdentitySystemPromptAppend(undefined, { channel: "tui" });
          sess = await client.newSession(cwd, identity.append);
        }
        if (cancelled) return;

        dispatch({
          type: "SESSION_READY",
          sessionId: sess.sessionId,
          models: sess.models?.availableModels,
          currentModelId: sess.models?.currentModelId,
          modes: sess.modes?.availableModes,
          currentModeId: sess.modes?.currentModeId,
        });

        // Apply CLI or saved startup --model / --mode overrides if available
        const desiredModel = initialModel || savedCfg.defaultModel;
        if (desiredModel && sess.models?.availableModels) {
          const matchedModel = sess.models.availableModels.find(
            (m) =>
              m.modelId.toLowerCase() === desiredModel.toLowerCase() ||
              m.name.toLowerCase() === desiredModel.toLowerCase(),
          );
          if (matchedModel && matchedModel.modelId !== sess.models.currentModelId) {
            try {
              await client.setModel(sess.sessionId, matchedModel.modelId);
              if (!cancelled) dispatch({ type: "SET_MODEL", modelId: matchedModel.modelId });
            } catch {
              // non-fatal
            }
          }
        }
        const desiredMode = initialMode || savedCfg.defaultMode;
        if (desiredMode && desiredMode !== sess.modes?.currentModeId) {
          try {
            await client.setMode(sess.sessionId, desiredMode);
            if (!cancelled) dispatch({ type: "SET_MODE", modeId: desiredMode });
          } catch {
            // non-fatal
          }
        }

        // Apply startup reasoning effort via ACP `thought_level` config option (or sync server default)
        const desiredEffort = initialEffort || savedCfg.effort;
        const serverThoughtOpt = sess.configOptions?.find((o) => o.id === "thought_level");
        if (desiredEffort) {
          try {
            await client.setEffort(sess.sessionId, desiredEffort);
          } catch {
            // non-fatal on older ACP servers
          }
        } else if (
          serverThoughtOpt?.currentValue &&
          ["low", "medium", "high", "xhigh"].includes(serverThoughtOpt.currentValue)
        ) {
          if (!cancelled) {
            dispatch({
              type: "SET_EFFORT",
              effort: serverThoughtOpt.currentValue as "low" | "medium" | "high" | "xhigh",
            });
          }
        }

        // Optional `--remote-control` startup hook
        if (autoRemoteControl || savedCfg.autoRemoteControl) {
          try {
            const rc = await getNativeRemoteControlStatus();
            if (!rc.running) {
              await startNativeRemoteControl({ sessionScoped: true });
            }
          } catch {
            // non-fatal
          }
        }

        try {
          const list = await client.listSessions();
          if (!cancelled) dispatch({ type: "SET_SESSIONS", sessions: list });
        } catch {
          // non-fatal
        }
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        dispatch({ type: "SET_ACTIVITY", activity: "error", note: "ACP launch failed" });
        dispatch({
          type: "PUSH_SYSTEM_NOTICE",
          text: `Failed to connect to agy acp: ${msg}`,
        });
      }
    })();

    return () => {
      cancelled = true;
      client.close();
      clientRef.current = null;
    };
  }, [cwd, resumeSessionId, extraAcpArgs, isOffline, acpRestartNonce]);

  const refreshSessions = useCallback(async () => {
    const client = clientRef.current;
    if (!client) return;
    dispatch({ type: "SET_REFRESHING_SESSIONS", refreshing: true });
    try {
      const list = await client.listSessions();
      dispatch({ type: "SET_SESSIONS", sessions: list });
    } catch (err) {
      dispatch({ type: "SET_REFRESHING_SESSIONS", refreshing: false });
      showToast(
        `Could not refresh sessions: ${err instanceof Error ? err.message : String(err)}`,
        "warning",
      );
    }
  }, [dispatch, showToast]);

  const startNewSession = useCallback(async () => {
    const client = clientRef.current;
    if (!client) {
      dispatch({ type: "CLEAR_CHAT" });
      showToast("Cleared local chat", "info");
      return;
    }
    try {
      dispatch({ type: "SET_ACTIVITY", activity: "connecting", note: "Creating session..." });
      const identity = buildIdentitySystemPromptAppend(undefined, { channel: "tui" });
      const sess = await client.newSession(cwd, identity.append);
      if (state.effort) {
        try {
          await client.setEffort(sess.sessionId, state.effort);
        } catch {
          // non-fatal
        }
      }
      dispatch({
        type: "SESSION_READY",
        sessionId: sess.sessionId,
        models: sess.models?.availableModels,
        currentModelId: sess.models?.currentModelId,
        modes: sess.modes?.availableModes,
        currentModeId: sess.modes?.currentModeId,
        clearMessages: true,
      });
      dispatch({ type: "SET_TAB", tab: "chat" });
      showToast(`Started new session ${sess.sessionId.slice(0, 8)}`, "success");
      void refreshSessions();
    } catch (err) {
      dispatch({ type: "SET_ACTIVITY", activity: "error", note: "New session failed" });
      showToast(
        `Failed to create session: ${err instanceof Error ? err.message : String(err)}`,
        "error",
      );
    }
  }, [cwd, dispatch, refreshSessions, showToast]);

  const resumeSession = useCallback(
    async (session: AcpSessionSummary) => {
      const client = clientRef.current;
      if (!client) return;
      try {
        dispatch({ type: "SET_ACTIVITY", activity: "connecting", note: "Loading session..." });
        dispatch({ type: "CLEAR_CHAT" });
        const sess = await client.resumeSession(session.sessionId, session.cwd || cwd);
        dispatch({
          type: "SESSION_READY",
          sessionId: sess.sessionId,
          models: sess.models?.availableModels,
          currentModelId: sess.models?.currentModelId,
          modes: sess.modes?.availableModes,
          currentModeId: sess.modes?.currentModeId,
          title: session.title,
        });
        dispatch({ type: "SET_TAB", tab: "chat" });
        showToast(`Resumed: ${session.title || session.sessionId.slice(0, 8)}`, "success");
      } catch (err) {
        dispatch({ type: "SET_ACTIVITY", activity: "error", note: "Resume failed" });
        showToast(
          `Failed to resume session: ${err instanceof Error ? err.message : String(err)}`,
          "error",
        );
      }
    },
    [cwd, dispatch, showToast],
  );

  const forkSession = useCallback(
    async (targetId?: string, targetCwd?: string) => {
      const client = clientRef.current;
      const sid = targetId || state.sessionId;
      if (!client || !sid) return;
      try {
        dispatch({ type: "SET_ACTIVITY", activity: "connecting", note: "Forking session..." });
        const sess = await client.forkSession(sid, targetCwd || cwd);
        dispatch({
          type: "SESSION_READY",
          sessionId: sess.sessionId,
          models: sess.models?.availableModels,
          currentModelId: sess.models?.currentModelId,
          modes: sess.modes?.availableModes,
          currentModeId: sess.modes?.currentModeId,
        });
        dispatch({ type: "SET_TAB", tab: "chat" });
        showToast(`Forked session ${sess.sessionId.slice(0, 8)}`, "success");
        void refreshSessions();
      } catch (err) {
        dispatch({ type: "SET_ACTIVITY", activity: "idle", note: "Fork failed" });
        showToast(`Failed to fork: ${err instanceof Error ? err.message : String(err)}`, "error");
      }
    },
    [cwd, dispatch, state.sessionId, refreshSessions, showToast],
  );

  const selectModel = useCallback(
    async (modelId: string) => {
      const busted = willBustWarmCache(state.cacheClock, modelId, state.contextUsage.used);
      const client = clientRef.current;
      dispatch({ type: "SET_MODEL", modelId });
      const label = state.models.find((m) => m.modelId === modelId)?.name ?? modelId;
      if (!client || !state.sessionId) {
        showToast(
          busted ? `Model: ${label} (warm cache reset)` : `Model: ${label}`,
          busted ? "warning" : "success",
        );
        return;
      }
      try {
        await client.setModel(state.sessionId, modelId);
        showToast(
          busted ? `Switched to ${label} (warm cache reset)` : `Model switched to ${label}`,
          busted ? "warning" : "success",
        );
      } catch (err) {
        showToast(
          `Model switch failed: ${err instanceof Error ? err.message : String(err)}`,
          "error",
        );
      }
    },
    [dispatch, state.sessionId, state.models, state.cacheClock, state.contextUsage.used, showToast],
  );

  const selectMode = useCallback(
    async (modeId: string) => {
      const client = clientRef.current;
      dispatch({ type: "SET_MODE", modeId });
      if (!client || !state.sessionId) {
        showToast(`Execution mode: ${modeId}`, "info");
        return;
      }
      try {
        await client.setMode(state.sessionId, modeId);
        showToast(`Execution mode set to '${modeId}'`, "success");
      } catch (err) {
        showToast(
          `Mode switch failed: ${err instanceof Error ? err.message : String(err)}`,
          "error",
        );
      }
    },
    [dispatch, state.sessionId, showToast],
  );

  const cycleMode = useCallback(() => {
    const modeIds = state.modes.length > 0 ? state.modes.map((m) => m.id) : MODE_CYCLE;
    const idx = modeIds.indexOf(state.currentModeId);
    const next = modeIds[(idx + 1) % modeIds.length];
    if (next) void selectMode(next);
  }, [state.modes, state.currentModeId, selectMode]);

  const handleSmartPivot = useCallback(
    async (hint?: string) => {
      const suggestion = suggestPivotModel(
        state.quota,
        state.currentModelId,
        state.models,
        hint,
      );
      if (!suggestion) {
        showToast("No alternative model available to pivot to yet.", "warning");
        return;
      }
      await selectModel(suggestion.targetModel.modelId);
      dispatch({
        type: "PUSH_SYSTEM_NOTICE",
        text: `⇄ Pivot → ${suggestion.targetModel.name}: ${suggestion.reason}`,
      });
    },
    [dispatch, state.quota, state.currentModelId, state.models, selectModel, showToast],
  );

  const toggleMcpServer = useCallback(
    async (serverName: string, currentlyDisabled: boolean) => {
      const verb = currentlyDisabled ? "enable" : "disable";
      try {
        const proc = Bun.spawn(["agy", "mcp", verb, serverName], {
          stdin: "ignore",
          stdout: "pipe",
          stderr: "pipe",
        });
        const exitCode = await proc.exited;
        if (exitCode === 0) {
          dispatch({
            type: "SET_CUSTOMIZATIONS",
            customizations: discoverLocalCustomizations(cwd),
          });
          showToast(`MCP '${serverName}' ${verb}d (applies on next session)`, "success");
        } else {
          const errText = await new Response(proc.stderr).text();
          showToast(`agy mcp ${verb} failed: ${errText.trim() || exitCode}`, "error");
        }
      } catch (err) {
        showToast(
          `agy mcp ${verb} error: ${err instanceof Error ? err.message : String(err)}`,
          "error",
        );
      }
    },
    [cwd, dispatch, showToast],
  );

  const handlePermissionRespond = useCallback(
    (optionId: string | null) => {
      const req = state.pendingPermission;
      if (!req) return;
      clientRef.current?.respondPermission(req.rpcId, optionId);
      setGuardianVerdict(null);
      dispatch({ type: "SET_PERMISSION", req: null });
    },
    [dispatch, state.pendingPermission],
  );

  const handlePermissionSteer = useCallback(
    (instruction: string) => {
      const req = state.pendingPermission;
      if (!req) return;
      const denyOpt = req.options.find(
        (o) => o.kind?.includes("reject") || o.optionId.includes("reject"),
      );
      clientRef.current?.respondPermission(req.rpcId, denyOpt ? denyOpt.optionId : null);
      setGuardianVerdict(null);
      dispatch({ type: "SET_PERMISSION", req: null });
      if (state.sessionId) {
        clientRef.current?.cancel(state.sessionId);
      }
      dispatch({
        type: "ENQUEUE_PROMPT",
        text: `[Redirected tool call "${req.toolCall.title ?? req.toolCall.kind ?? "tool"}"] ${instruction}`,
      });
      showToast("Denied tool call & queued steering instruction", "info");
    },
    [dispatch, showToast, state.pendingPermission, state.sessionId],
  );

  return {
    clientRef,
    ephemeralForkBuffersRef,
    guardianVerdict,
    setGuardianVerdict,
    activeAcpCommand,
    refreshSessions,
    startNewSession,
    resumeSession,
    forkSession,
    selectModel,
    selectMode,
    cycleMode,
    handleSmartPivot,
    toggleMcpServer,
    handlePermissionRespond,
    handlePermissionSteer,
  };
}
