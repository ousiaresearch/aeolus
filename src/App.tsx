import type { ScrollBoxRenderable, SyntaxStyle } from "@opentui/core";
import { useRenderer, useTerminalDimensions } from "@opentui/react";
import { existsSync } from "node:fs";
import { basename } from "node:path";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { dispatchSlashCommand } from "./commands/dispatchSlashCommand.js";
import { ChatView } from "./components/ChatView.js";
import { ConfigView } from "./components/ConfigView.js";
import { ContextView } from "./components/ContextView.js";
import { CustomizationsView } from "./components/CustomizationsView.js";
import { EikonStudioView } from "./components/EikonStudioView.js";
import { OverlayHost } from "./components/OverlayHost.js";
import { SessionsView } from "./components/SessionsView.js";
import { Sidebar } from "./components/Sidebar.js";
import { StatusFooter } from "./components/StatusFooter.js";
import { TopBar } from "./components/TopBar.js";
import { loadEikonAsset } from "./eikon/parser.js";
import { useAcpSession } from "./hooks/useAcpSession.js";
import { useAppKeyboard } from "./hooks/useAppKeyboard.js";
import { useAutonomy } from "./hooks/useAutonomy.js";
import { useComposer } from "./hooks/useComposer.js";
import { resolveActiveFocusLayer } from "./keys/focusLayers.js";
import {
  isEstopActive,
  loadRemoteConfig,
  saveRemoteConfig,
  type RemoteConfig,
} from "./remote/remoteConfig.js";
import {
  listLocalCloudflaredTunnels,
  type NamedCloudflareTunnelInfo,
} from "./remote/tunnel.js";
import type { SetupMode, SetupSectionId } from "./setup/cliArgs.js";
import { needsSetupSchemaNudge } from "./setup/configBackup.js";
import { writeOsc94Progress } from "./utils/osc94Progress.js";
import {
  appReducer,
  createInitialAppState,
  type AppState,
  type ReasoningEffort,
} from "./store/appStore.js";
import {
  advanceLoopAfterTurn,
  buildGoalPrompt,
  buildLoopTickPrompt,
  computeLoopProgressFingerprint,
  evaluateGoalGates,
  readWorkspaceDiffFingerprint,
  saveGoalContract,
  type GoalContract,
  type LoopState,
} from "./store/autonomy.js";
import { captureCheckpoint, rollbackToCheckpoint } from "./store/checkpoints.js";
import { expandPasteChips, interpolateInlineCommands } from "./store/composerUtils.js";
import {
  AEOLUS_CONFIG_PATH,
  buildAcpArgsFromConfig,
  discoverLocalCustomizations,
  loadTuiConfig,
  readGitBranchFast,
  saveTuiConfig,
  type AgyTuiConfig,
} from "./store/discovery.js";
import type { ApprovalGuardianMode } from "./store/guardian.js";
import { resolveAgentTypeDefaults } from "./store/agentTypes.js";
import { augmentCompactPromptWithAnchors } from "./store/memory.js";
import {
  formatHatchPreviewCard,
  isOnboardingActive,
  parseHatchDirectives,
  skipOnboarding,
  stagePendingHatch,
} from "./store/onboarding.js";
import { KanbanStore, type KanbanTask } from "./store/orchestration.js";
import { fetchFirstPartyQuota } from "./store/quota.js";
import { SessionIndexDb, type SessionInsightsReport } from "./store/sessionIndex.js";
import { curateSkills, type CuratorInventory } from "./store/skillsHygiene.js";
import type { SlashCommandEntry } from "./store/slashCommands.js";
import { loadTokenGuardConfig, saveTokenGuardConfig } from "./store/tokenGuardConfig.js";
import { invalidateThemeCache, resolveTheme } from "./themes/builtins.js";
import { buildSyntaxStyle } from "./themes/types.js";
import { ToastHost, type ToastLevel } from "./ui/ToastHost.js";
import { fmtTokens, playChime } from "./utils/format.js";

export interface AppProps {
  cwd: string;
  initialTheme?: string;
  initialPreset?: "braille" | "d30";
  initialModel?: string;
  initialEffort?: ReasoningEffort;
  initialMode?: "default" | "accept-edits" | "auto" | "plan";
  autoRemoteControl?: boolean;
  initialDraft?: string;
  resumeSessionId?: string;
  extraAcpArgs?: string[];
  /** Disable spawning real `agy acp` (for headless visual tests) */
  offlineTestState?: Partial<AppState>;
  onQuit?: () => void;
}

export function App({
  cwd,
  initialTheme,
  initialPreset,
  initialModel,
  initialEffort,
  initialMode,
  autoRemoteControl,
  initialDraft,
  resumeSessionId,
  extraAcpArgs,
  offlineTestState,
  onQuit,
}: AppProps) {
  const renderer = useRenderer();
  const { width, height } = useTerminalDimensions();
  const isOffline = Boolean(offlineTestState);

  const savedCfg = useMemo(() => loadTuiConfig(), []);
  const savedTokenGuard = useMemo(() => loadTokenGuardConfig(), []);
  const [tuiConfig, setTuiConfig] = useState<AgyTuiConfig>(savedCfg);
  const [remoteConfig, setRemoteConfig] = useState<RemoteConfig>(() => loadRemoteConfig());
  const [acpRestartNonce, setAcpRestartNonce] = useState(0);
  const [mouseCaptureEnabled, setMouseCaptureEnabled] = useState<boolean>(
    savedCfg.mouseCapture !== false,
  );
  const localCloudflareTunnels = useMemo<NamedCloudflareTunnelInfo[]>(
    () => (offlineTestState ? [] : listLocalCloudflaredTunnels()),
    [offlineTestState],
  );
  const effectiveAcpArgs = useMemo(
    () => buildAcpArgsFromConfig(tuiConfig, extraAcpArgs),
    [tuiConfig, extraAcpArgs],
  );
  const effectiveAcpArgsRef = useRef<string[]>(effectiveAcpArgs);
  effectiveAcpArgsRef.current = effectiveAcpArgs;

  const [state, dispatch] = useReducer(
    appReducer,
    undefined,
    () => {
      const agentDefaults = resolveAgentTypeDefaults(undefined, { cwd }).defaults;
      return {
        ...createInitialAppState({
          cwd,
          gitBranch: readGitBranchFast(cwd),
          themeId: initialTheme || savedCfg.theme,
          autoThemeByModel: initialTheme ? false : savedCfg.autoThemeByModel,
          eikonPreset: initialPreset || savedCfg.eikonPreset,
          pinnedEikonId: savedCfg.pinnedEikonId,
          showSidebar: savedCfg.showSidebar,
          showThoughtCloud: savedCfg.showThoughtCloud,
          soundEnabled: savedCfg.soundEnabled,
          effort: initialEffort ?? savedCfg.effort ?? agentDefaults.effort ?? "high",
          density: savedCfg.density ?? "comfortable",
          showDetails: savedCfg.detailsExpanded ?? false,
          approvalGuardianMode:
            savedCfg.approvalGuardianMode ?? agentDefaults.guardianMode ?? "off",
          tokenGuard: savedTokenGuard,
          customizations: discoverLocalCustomizations(cwd),
        }),
        ...(savedCfg.focusMode ? { focusMode: true } : {}),
        ...(offlineTestState ?? {}),
      };
    },
  );

  const [setupLaunchOpts, setSetupLaunchOpts] = useState<{
    mode?: SetupMode;
    section?: SetupSectionId;
    reset?: boolean;
  }>({ mode: "reconfigure" });
  const [searchInitialQuery, setSearchInitialQuery] = useState("");
  const [artifactInitialQuery, setArtifactInitialQuery] = useState("");
  const [customSidebarWidth, setCustomSidebarWidth] = useState<number | null>(null);
  const [insightsReport, setInsightsReport] = useState<SessionInsightsReport | null>(null);
  const [curatorInventory, setCuratorInventory] = useState<CuratorInventory | null>(null);
  const [kanbanTasks, setKanbanTasks] = useState<KanbanTask[]>([]);
  const [kanbanReadyIds, setKanbanReadyIds] = useState<Set<string>>(new Set());

  const chatScrollRef = useRef<ScrollBoxRenderable | null>(null);
  const submitPromptRef = useRef<((raw: string) => Promise<void>) | null>(null);
  const queuedPromptsRef = useRef<string[]>(state.queuedPrompts);
  queuedPromptsRef.current = state.queuedPrompts;
  const guardianModeRef = useRef<ApprovalGuardianMode>(state.approvalGuardianMode);
  guardianModeRef.current = state.approvalGuardianMode;
  const messagesRef = useRef(state.messages);
  messagesRef.current = state.messages;
  const soundRef = useRef(state.soundEnabled);
  soundRef.current = state.soundEnabled;

  const showToast = useCallback((message: string, level: ToastLevel = "info") => {
    dispatch({ type: "SHOW_TOAST", message, level });
  }, []);

  const modalOpen =
    Boolean(state.pendingPermission) ||
    state.activeOverlay !== null ||
    state.showCommandPalette;

  // 1. Composer, clipboard, paste chips & slash/@file autocomplete
  const composer = useComposer({
    cwd,
    initialDraft,
    state,
    renderer,
    modalOpen,
    isOffline,
    showToast,
  });

  const focusLayer = resolveActiveFocusLayer({
    hasPendingPermission: Boolean(state.pendingPermission),
    activeOverlay: state.activeOverlay,
    commandPaletteOpen: state.showCommandPalette,
    activeTab: state.activeTab,
    slashMenuOpen: composer.slashMenuOpen,
  });
  composer.bindPasteFocusLayer(focusLayer);

  // 2. ACP client lifecycle & session/model/mode/MCP/permission actions
  const acp = useAcpSession({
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
  });

  // 3. Autonomy, background jobs, wake lock & scheduled cron ticker
  const autonomy = useAutonomy({
    state,
    dispatch,
    isOffline,
    clientRef: acp.clientRef,
    ephemeralForkBuffersRef: acp.ephemeralForkBuffersRef,
    onTriggerPromptRef: submitPromptRef,
    showToast,
  });

  // Auto-dismiss ephemeral toast after 3.2s
  useEffect(() => {
    if (!state.toast || isOffline) return;
    const id = state.toast.id;
    const timer = setTimeout(() => {
      dispatch({ type: "DISMISS_TOAST", id });
    }, 3200);
    return () => clearTimeout(timer);
  }, [state.toast?.id, isOffline]);

  // Subtle one-time configVersion / setup nudge for existing pre-setup configs (never hijacks)
  useEffect(() => {
    if (isOffline) return;
    if (needsSetupSchemaNudge(savedCfg, existsSync(AEOLUS_CONFIG_PATH))) {
      showToast("Tip: Run /setup --quick to calibrate quota, guardrails & themes", "info");
    }
  }, [isOffline, savedCfg, showToast]);

  const theme = useMemo(() => resolveTheme(state.themeId), [state.themeId]);

  // Dynamic terminal window/tab title
  useEffect(() => {
    if (isOffline) return;
    const titleLabel = state.sessionTitle || basename(cwd) || cwd;
    const tag =
      state.activity === "approving"
        ? " [APPROVE]"
        : state.activity === "thinking" || state.activity === "working" || state.activity === "tool_use"
          ? ` [${state.activity}]`
          : "";
    try {
      renderer.setTerminalTitle(`${theme.elementBadge} ANTIGRAVITY · ${titleLabel}${tag}`);
    } catch {
      // ignore if unsupported
    }
    if (state.activity === "thinking" || state.activity === "working" || state.activity === "tool_use") {
      writeOsc94Progress("indeterminate");
    } else if (state.activity === "approving") {
      writeOsc94Progress("paused", 50);
    } else if (state.activity === "error") {
      writeOsc94Progress("error", 100);
    } else {
      writeOsc94Progress("clear");
    }
    return () => {
      writeOsc94Progress("clear");
    };
  }, [theme.elementBadge, state.sessionTitle, state.activity, cwd, renderer, isOffline]);

  // Load active Risomorphism-1911 .eikon asset (pinned override or auto-matched to active element & preset)
  const activeEikonAsset = useMemo(() => {
    if (state.pinnedEikonId) {
      return loadEikonAsset(state.pinnedEikonId, state.eikonPreset);
    }
    return loadEikonAsset(theme.eikonBaseId, state.eikonPreset);
  }, [state.pinnedEikonId, theme.eikonBaseId, state.eikonPreset]);

  // Build and dispose SyntaxStyle whenever theme changes
  const [syntaxStyle, setSyntaxStyle] = useState<SyntaxStyle | null>(null);
  useEffect(() => {
    const owner = (renderer as unknown as { nativeScene?: Parameters<typeof buildSyntaxStyle>[1] })
      .nativeScene;
    if (!owner) return;
    let style: SyntaxStyle | null = null;
    try {
      style = buildSyntaxStyle(theme, owner);
      setSyntaxStyle(style);
    } catch {
      setSyntaxStyle(null);
    }
    return () => {
      try {
        style?.destroy();
      } catch {
        // ignore
      }
    };
  }, [theme, renderer]);

  // Non-blocking first-party dual-pool quota poll (`agy usage --json`)
  const refreshQuota = useCallback(
    async (notify = false) => {
      if (isOffline) return;
      const snap = await fetchFirstPartyQuota();
      dispatch({ type: "SET_QUOTA", quota: snap });
      if (notify) {
        if (snap.error) {
          showToast(`Quota poll failed: ${snap.error}`, "warning");
        } else {
          const g = snap.gemini?.fiveHour?.remainingPct;
          const c = snap.thirdParty?.fiveHour?.remainingPct;
          showToast(
            `Pools refreshed — Gemini 5h: ${g ?? "?"}% · Claude/GPT 5h: ${c ?? "?"}%`,
            "success",
          );
        }
      }
    },
    [isOffline, showToast],
  );

  useEffect(() => {
    if (isOffline) return;
    void refreshQuota(false);
    const interval = setInterval(() => {
      void refreshQuota(false);
    }, 90_000);
    return () => clearInterval(interval);
  }, [isOffline, refreshQuota]);

  const refreshInsights = useCallback(
    (syncFirst = true) => {
      const db = new SessionIndexDb();
      try {
        if (syncFirst) db.syncAllSources();
        if (state.sessionId && messagesRef.current.length > 0) {
          db.upsertLiveSession({
            sessionId: state.sessionId,
            title: state.sessionTitle || state.sessionId,
            cwd: state.cwd,
            model: state.currentModelId,
            messages: messagesRef.current,
            tokensIn: state.contextUsage.turnUsage?.inputTokens,
            tokensOut: state.contextUsage.turnUsage?.outputTokens,
            cacheRead: state.contextUsage.turnUsage?.cachedReadTokens,
          });
        }
        const report = db.computeInsights();
        setInsightsReport(report);
        return report;
      } finally {
        db.close();
      }
    },
    [state.contextUsage.turnUsage, state.currentModelId, state.cwd, state.sessionId, state.sessionTitle],
  );

  const refreshCurator = useCallback(() => {
    const inv = curateSkills(state.cwd);
    setCuratorInventory(inv);
    return inv;
  }, [state.cwd]);

  const refreshKanban = useCallback(() => {
    const store = new KanbanStore();
    try {
      const all = store.listTasks();
      const ready = store.getReadyTasks();
      setKanbanTasks(all);
      setKanbanReadyIds(new Set(ready.map((t) => t.id)));
      return { all, ready };
    } finally {
      store.close();
    }
  }, []);

  const handleExit = useCallback(() => {
    autonomy.cleanupTimers();
    acp.clientRef.current?.close();
    if (onQuit) {
      onQuit();
    } else {
      renderer.destroy();
      process.exit(0);
    }
  }, [acp.clientRef, autonomy, onQuit, renderer]);

  const handleRewindLastTurn = useCallback(
    async (rawArg?: string) => {
      const flag = (rawArg ?? "").trim().toLowerCase();
      const filesOnly = flag === "--files" || flag === "files";
      const cleanSession = flag === "--new" || flag === "new" || flag === "fresh";
      const hasUserMsg = state.messages.some((m) => m.role === "user");
      if (!hasUserMsg && !filesOnly) {
        showToast("Nothing to rewind yet", "info");
        return;
      }

      let restoredSha: string | null = null;
      if (!isOffline) {
        const rb = rollbackToCheckpoint(cwd, "last");
        if (rb.ok && rb.restoredSha) {
          restoredSha = rb.restoredSha;
        }
      }

      if (cleanSession) {
        await acp.startNewSession();
        const fileNote = restoredSha
          ? `Restored workspace files to checkpoint ${restoredSha} and started a clean ACP session.`
          : "Started a clean ACP session (no filesystem checkpoint existed for the last turn).";
        dispatch({ type: "PUSH_SYSTEM_NOTICE", text: `↺ /rewind --new: ${fileNote}` });
        showToast(
          restoredSha
            ? `Rewound files (${restoredSha}) + clean ACP session`
            : "Started clean ACP session",
          "success",
        );
        return;
      }

      if (filesOnly) {
        if (restoredSha) {
          dispatch({
            type: "PUSH_SYSTEM_NOTICE",
            text: `↺ /rewind --files: Restored workspace files to checkpoint ${restoredSha} (conversation transcript kept intact).`,
          });
          showToast(`Restored workspace files (${restoredSha})`, "success");
        } else {
          showToast("No shadow-git checkpoint available to restore", "warning");
        }
        return;
      }

      dispatch({ type: "REWIND_LAST_TURN" });
      const filePart = restoredSha
        ? `Restored workspace files to shadow-git checkpoint ${restoredSha} and trimmed the last turn from local chat.`
        : "Trimmed the last turn from local chat (no workspace file checkpoint existed).";
      dispatch({
        type: "PUSH_SYSTEM_NOTICE",
        text: `↺ /rewind: ${filePart}\nNote: agy acp does not expose mid-session turn truncation, so backend ACP context still retains prior turns. Run \`/rewind --new\` (or \`/new\`) for a clean backend context, or \`/fork\` to branch.`,
      });
      showToast(
        restoredSha
          ? `Rewound files (${restoredSha}) + local view (ACP context retained · /rewind --new for fresh)`
          : "Trimmed local view (ACP context retained · /rewind --new for fresh)",
        "info",
      );
    },
    [acp, cwd, isOffline, showToast, state.messages],
  );

  // Preference actions
  const selectThemeManual = useCallback(
    (themeId: string) => {
      const resolved = resolveTheme(themeId);
      dispatch({ type: "SET_THEME", themeId: resolved.id, manual: true });
      saveTuiConfig({ theme: resolved.id, autoThemeByModel: false });
      showToast(`Theme pinned: [${resolved.elementBadge}] ${resolved.name}`, "success");
    },
    [showToast],
  );

  const toggleAutoMorph = useCallback(() => {
    const next = !state.autoThemeByModel;
    dispatch({ type: "TOGGLE_AUTO_MORPH" });
    saveTuiConfig({ autoThemeByModel: next });
    showToast(`Model auto-morph ${next ? "ON" : "off"}`, "info");
  }, [state.autoThemeByModel, showToast]);

  const setEikonPreset = useCallback(
    (preset: "braille" | "d30") => {
      dispatch({ type: "SET_EIKON_PRESET", preset });
      saveTuiConfig({ eikonPreset: preset });
      showToast(`Eikon preset: ${preset}`, "info");
    },
    [showToast],
  );

  const toggleEikonPreset = useCallback(() => {
    setEikonPreset(state.eikonPreset === "braille" ? "d30" : "braille");
  }, [state.eikonPreset, setEikonPreset]);

  const pinEikon = useCallback(
    (eikonId: string | null) => {
      dispatch({ type: "SET_PINNED_EIKON", eikonId });
      saveTuiConfig({ pinnedEikonId: eikonId });
      showToast(eikonId ? `Pinned Eikon: ${eikonId}` : "Eikon auto-follow enabled", "success");
    },
    [showToast],
  );

  const setEffort = useCallback(
    (effort: ReasoningEffort) => {
      dispatch({ type: "SET_EFFORT", effort });
      saveTuiConfig({ effort });
      const client = acp.clientRef.current;
      const sid = state.sessionId;
      if (client && sid) {
        void client
          .setEffort(sid, effort)
          .then((mapped) => {
            const suffix = mapped !== effort ? ` (ACP thought_level: ${mapped})` : "";
            showToast(`Reasoning effort: ${effort}${suffix}`, "success");
          })
          .catch(() => {
            showToast(`Reasoning effort saved: ${effort} (ACP option unavailable)`, "info");
          });
      } else {
        showToast(`Reasoning effort: ${effort}`, "info");
      }
    },
    [acp.clientRef, state.sessionId, showToast],
  );

  // Prompt submission, slash command dispatch & post-turn orchestration
  const handleSubmitPrompt = useCallback(
    async (rawText: string) => {
      if (composer.atMenuOpen && composer.atMatches.length > 0) {
        const pickedFile = composer.atMatches[composer.safeAtIdx];
        if (pickedFile) {
          composer.handlePickAtFile(pickedFile);
          return;
        }
      }
      let text = expandPasteChips(rawText, composer.pasteChips).trim();
      if (composer.slashMenuOpen && composer.slashMatches.length > 0) {
        const picked = composer.slashMatches[composer.safeSlashIdx];
        if (picked) {
          if (picked.requiresArg) {
            composer.setDraft(`${picked.cmd} `);
            composer.setSlashSelectedIdx(0);
            return;
          }
          text = picked.cmd;
        }
      }
      composer.setDraft("");
      composer.setPasteChips([]);
      composer.setPasteChipsExpanded(false);
      composer.setSlashSelectedIdx(0);
      composer.setSlashDismissed(false);
      composer.setAtSelectedIdx(0);
      composer.setAtDismissed(false);
      composer.setHistoryIdx(null);
      if (!text && composer.attachedImages.length === 0) return;

      const cmdResult = await dispatchSlashCommand(text, {
        cwd,
        state,
        dispatch,
        themeId: theme.id,
        renderer,
        slashCatalog: composer.slashCatalog,
        clientRef: acp.clientRef,
        ephemeralForkBuffersRef: acp.ephemeralForkBuffersRef,
        bgJobsRef: autonomy.bgJobsRef,
        wakeLockRef: autonomy.wakeLockRef,
        loopTimerRef: autonomy.loopTimerRef,
        goalContractRef: autonomy.goalContractRef,
        loopStateRef: autonomy.loopStateRef,
        messagesRef,
        setSearchInitialQuery,
        setArtifactInitialQuery,
        setStashCount: composer.setStashCount,
        setSetupLaunchOpts,
        showToast,
        submitPrompt: handleSubmitPrompt,
        handleExit,
        handleCopyCommand: composer.handleCopyCommand,
        handleSmartPivot: acp.handleSmartPivot,
        handleStashToggle: composer.handleStashToggle,
        handleRewindLastTurn,
        handleStopAllFanOut: autonomy.handleStopAllFanOut,
        openExternalEditor: composer.openExternalEditor,
        selectThemeManual,
        selectModel: acp.selectModel,
        selectMode: acp.selectMode,
        setEffort,
        setEikonPreset,
        toggleEikonPreset,
        toggleAutoMorph,
        pinEikon,
        startNewSession: acp.startNewSession,
        forkSession: acp.forkSession,
        refreshSessions: acp.refreshSessions,
        refreshInsights,
        refreshCurator,
        refreshKanban,
        refreshSchedules: autonomy.refreshSchedules,
      });
      if (cmdResult.handled) return;
      if (cmdResult.forwardPrompt) text = cmdResult.forwardPrompt;

      if (
        state.activity === "thinking" ||
        state.activity === "working" ||
        state.activity === "tool_use"
      ) {
        dispatch({ type: "ENQUEUE_PROMPT", text });
        showToast(
          `Queued prompt (#${state.queuedPrompts.length + 1}) — runs next (/steer interrupts)`,
          "info",
        );
        return;
      }

      if (!isOffline && isEstopActive()) {
        showToast("🛑 Global ESTOP /pause is active — run /pause off to resume.", "warning");
        composer.setDraft(text);
        return;
      }

      // Inline `{!cmd}` shell interpolation before submitting
      if (text.includes("{!")) {
        const interp = await interpolateInlineCommands(text, cwd);
        if (interp.interpolatedCount > 0) {
          text = interp.text;
          showToast(`Interpolated ${interp.interpolatedCount} inline {!cmd} expression(s)`, "info");
        }
      }

      const client = acp.clientRef.current;
      if (!client || !state.sessionId) {
        dispatch({
          type: "PUSH_SYSTEM_NOTICE",
          text: "Not connected to an active agy acp session yet.",
        });
        return;
      }

      // Capture lightweight shadow-git checkpoint before mutating turn
      if (!isOffline && !text.startsWith("/")) {
        const turnNum = state.messages.filter((m) => m.role === "user").length + 1;
        captureCheckpoint(cwd, text, turnNum);
      }

      const imagesToSend = composer.attachedImages.map((img) => ({
        mimeType: img.mimeType,
        data: img.base64,
      }));
      if (composer.attachedImages.length > 0) {
        composer.setAttachedImages([]);
      }

      const isCompactCmd = /^\/(?:compact|compress)(?:\s|$)/i.test(text);
      const hardPinTokens = state.tokenGuard.hardContextPinTokens;
      if (
        !isOffline &&
        !isCompactCmd &&
        !text.startsWith("/") &&
        state.tokenGuard.autoCompactOnHardPin !== false &&
        hardPinTokens > 0 &&
        state.contextUsage.used >= hardPinTokens
      ) {
        const preUsed = state.contextUsage.used;
        showToast(
          `🗜 Context at ${fmtTokens(preUsed)} (≥ ${fmtTokens(hardPinTokens)} hard pin) — auto-compacting and continuing…`,
          "info",
        );
        dispatch({
          type: "PUSH_SYSTEM_NOTICE",
          text: `🗜 Context reached ${fmtTokens(preUsed)} (hard pin ${fmtTokens(hardPinTokens)}) — auto-compacting and continuing…`,
        });
        dispatch({ type: "SET_ACTIVITY", activity: "thinking", note: "Compacting context…" });
        let compactTimer: ReturnType<typeof setTimeout> | null = null;
        try {
          const compactRes = await Promise.race([
            client.prompt(
              state.sessionId,
              augmentCompactPromptWithAnchors("/compact", messagesRef.current),
            ),
            new Promise<never>((_resolve, reject) => {
              compactTimer = setTimeout(() => {
                try {
                  client.cancel(state.sessionId!);
                } catch {
                  // ignore
                }
                reject(new Error("Compaction timed out after 60s"));
              }, 60_000);
            }),
          ]);
          const postUsed =
            (compactRes?.usage?.inputTokens ?? 0) + (compactRes?.usage?.cachedReadTokens ?? 0);
          dispatch({
            type: "CONTEXT_COMPACTED",
            used: postUsed > 0 && postUsed < preUsed ? postUsed : 0,
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          dispatch({
            type: "PUSH_SYSTEM_NOTICE",
            text: `⚠ Hard-pin auto-compact skipped (${msg}) — continuing with your turn.`,
          });
        } finally {
          if (compactTimer) clearTimeout(compactTimer);
        }
      }

      const displayText =
        imagesToSend.length > 0
          ? `${text}${text ? "\n" : ""}[attached ${imagesToSend.length} clipboard image${imagesToSend.length > 1 ? "s" : ""}]`
          : text;
      dispatch({ type: "PUSH_USER_MESSAGE", text: displayText });
      try {
        const res = await client.prompt(
          state.sessionId,
          text || "Inspect the attached image.",
          imagesToSend.length > 0 ? imagesToSend : undefined,
        );
        dispatch({
          type: "TURN_FINISHED",
          stopReason: res?.stopReason,
          usage: res?.usage,
          wasCompact: isCompactCmd,
        });
        playChime("done", soundRef.current);
        void refreshQuota(false);

        // Persist live session into FTS5 index (best-effort)
        try {
          const idxDb = new SessionIndexDb();
          try {
            idxDb.upsertLiveSession({
              sessionId: state.sessionId,
              title: state.sessionTitle || state.sessionId,
              cwd: state.cwd,
              model: state.currentModelId,
              messages: messagesRef.current,
              tokensIn: res?.usage?.inputTokens,
              tokensOut: res?.usage?.outputTokens,
              cacheRead: res?.usage?.cachedReadTokens,
            });
          } finally {
            idxDb.close();
          }
        } catch {
          // non-fatal
        }

        // Standing /goal gate verification
        const activeGoal = autonomy.goalContractRef.current;
        if (activeGoal && activeGoal.status === "active") {
          dispatch({ type: "SET_GOAL", goal: { ...activeGoal, status: "verifying" } });
          const { goal: evaluated, gate } = await evaluateGoalGates(activeGoal);
          saveGoalContract(evaluated);
          dispatch({ type: "SET_GOAL", goal: evaluated });
          if (gate.ok) {
            showToast(`◈ Goal achieved: ${evaluated.objective.slice(0, 40)}`, "success");
          } else if (
            evaluated.status === "active" &&
            evaluated.iterations < evaluated.maxIterations &&
            !gate.estopActive &&
            !gate.waitPidAlive
          ) {
            const nextGoal: GoalContract = {
              ...evaluated,
              iterations: evaluated.iterations + 1,
              updatedAt: new Date().toISOString(),
            };
            saveGoalContract(nextGoal);
            dispatch({ type: "SET_GOAL", goal: nextGoal });
            const retryPrompt = buildGoalPrompt(evaluated, gate.summary);
            setTimeout(() => {
              void handleSubmitPrompt(retryPrompt);
            }, 120);
            return;
          }
        }

        // Detect `<aeolus-hatch>` onboarding proposal on assistant turn completion
        const latestAssistant = [...messagesRef.current].reverse().find((m) => m.role === "assistant");
        if (latestAssistant?.content && latestAssistant.content.includes("<aeolus-hatch")) {
          const parsedHatch = parseHatchDirectives(latestAssistant.content);
          if (parsedHatch.found) {
            dispatch({
              type: "PATCH_MESSAGE_CONTENT",
              messageId: latestAssistant.id,
              content: parsedHatch.cleanText,
            });
          }
          if (parsedHatch.skipRequested) {
            skipOnboarding(undefined, { surface: "tui" });
            await acp.startNewSession();
            dispatch({
              type: "PUSH_SYSTEM_NOTICE",
              text: "✓ Onboarding skipped and BOOTSTRAP.md archived (0 extra tokens). Run `/onboard` anytime to hatch later.",
            });
          } else if (parsedHatch.files.length > 0) {
            const staged = stagePendingHatch(parsedHatch, { surface: "tui" });
            dispatch({
              type: "PUSH_SYSTEM_NOTICE",
              text:
                `${formatHatchPreviewCard(staged)}\n\n` +
                "Press `a` in the Hatch Card modal (or run `/onboard approve`) to activate, `/onboard view` to reopen, `/onboard skip` to cancel, or reply to tweak.",
            });
            dispatch({ type: "SET_OVERLAY", overlay: "hatch_card" });
            showToast("Hatch Card ready — press a to activate or Esc to tweak", "success");
          }
        }

        // Self-paced exponential-backoff /loop tick scheduling with real progress fingerprinting
        const activeLoop = autonomy.loopStateRef.current;
        if (activeLoop && activeLoop.status === "running") {
          const lastAsst = [...messagesRef.current].reverse().find((m) => m.role === "assistant");
          const toolSigs = (lastAsst?.toolCalls ?? []).map(
            (t) => `${t.title}:${t.status}:${t.diffText?.length ?? 0}`,
          );
          const progressFingerprint = computeLoopProgressFingerprint(
            lastAsst?.content ?? "",
            toolSigs,
            isOffline ? "" : readWorkspaceDiffFingerprint(cwd),
          );
          const { nextState, delayMs, reason } = advanceLoopAfterTurn(
            activeLoop,
            lastAsst?.content ?? "",
            { progressFingerprint },
          );
          dispatch({ type: "SET_LOOP", loop: nextState });
          if (delayMs !== null && nextState.status === "waiting") {
            if (autonomy.loopTimerRef.current) clearTimeout(autonomy.loopTimerRef.current);
            autonomy.loopTimerRef.current = setTimeout(() => {
              const latest = autonomy.loopStateRef.current;
              if (!latest || latest.status !== "waiting") return;
              if (isEstopActive()) {
                dispatch({
                  type: "SET_LOOP",
                  loop: { ...latest, status: "paused_estop", nextTickAt: null, lastOutcome: "Paused by ESTOP" },
                });
                return;
              }
              const runningNext: LoopState = {
                ...latest,
                status: "running",
                tick: latest.tick + 1,
                nextTickAt: null,
              };
              dispatch({ type: "SET_LOOP", loop: runningNext });
              void handleSubmitPrompt(buildLoopTickPrompt(latest));
            }, delayMs);
          } else {
            showToast(`Loop finished: ${reason}`, nextState.status === "completed" ? "success" : "warning");
          }
        }

        // Auto-drain live prompt queue
        const nextQueued = queuedPromptsRef.current[0];
        if (nextQueued) {
          dispatch({ type: "SHIFT_QUEUED_PROMPT" });
          setTimeout(() => {
            void handleSubmitPrompt(nextQueued);
          }, 30);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        dispatch({ type: "TURN_FINISHED", stopReason: "error" });
        dispatch({ type: "SET_ACTIVITY", activity: "error", note: "Turn failed" });
        dispatch({ type: "PUSH_SYSTEM_NOTICE", text: `Error: ${msg}` });
        playChime("error", soundRef.current);
      }
    },
    [
      acp,
      autonomy,
      composer,
      cwd,
      handleExit,
      handleRewindLastTurn,
      isOffline,
      pinEikon,
      refreshCurator,
      refreshInsights,
      refreshKanban,
      refreshQuota,
      renderer,
      selectThemeManual,
      setEffort,
      setEikonPreset,
      showToast,
      state,
      theme.id,
      toggleAutoMorph,
      toggleEikonPreset,
    ],
  );

  submitPromptRef.current = handleSubmitPrompt;

  const handlePickSlash = useCallback(
    (entry: SlashCommandEntry) => {
      if (entry.requiresArg) {
        composer.setDraft(`${entry.cmd} `);
        composer.setSlashSelectedIdx(0);
        return;
      }
      composer.setSlashDismissed(true);
      void handleSubmitPrompt(entry.cmd);
    },
    [composer, handleSubmitPrompt],
  );

  // 4. Centralized Focus-Layer Keyboard & Command Palette router
  const { handlePaletteAction } = useAppKeyboard({
    state,
    dispatch,
    renderer,
    height,
    focusLayer,
    draft: composer.draft,
    setDraft: composer.setDraft,
    slashMenuOpen: composer.slashMenuOpen,
    slashMatches: composer.slashMatches,
    safeSlashIdx: composer.safeSlashIdx,
    setSlashSelectedIdx: composer.setSlashSelectedIdx,
    setSlashDismissed: composer.setSlashDismissed,
    atMenuOpen: composer.atMenuOpen,
    atMatches: composer.atMatches,
    safeAtIdx: composer.safeAtIdx,
    setAtSelectedIdx: composer.setAtSelectedIdx,
    setAtDismissed: composer.setAtDismissed,
    pasteChips: composer.pasteChips,
    setPasteChipsExpanded: composer.setPasteChipsExpanded,
    setAttachedImages: composer.setAttachedImages,
    historyIdx: composer.historyIdx,
    setHistoryIdx: composer.setHistoryIdx,
    chatScrollRef,
    clientRef: acp.clientRef,
    setSetupLaunchOpts,
    showToast,
    copyPayload: composer.copyPayload,
    handleCopyCommand: composer.handleCopyCommand,
    pasteRawIntoDraft: composer.pasteRawIntoDraft,
    handlePickAtFile: composer.handlePickAtFile,
    handleStashToggle: composer.handleStashToggle,
    openExternalEditor: composer.openExternalEditor,
    handleRewindLastTurn,
    handleExit,
    refreshSessions: acp.refreshSessions,
    refreshInsights,
    refreshCurator,
    refreshKanban,
    refreshSchedules: autonomy.refreshSchedules,
    handleSmartPivot: acp.handleSmartPivot,
    selectThemeManual,
    selectModel: acp.selectModel,
    onCycleMode: acp.cycleMode,
    toggleEikonPreset,
    toggleAutoMorph,
    startNewSession: acp.startNewSession,
    forkSession: acp.forkSession,
    handleSubmitPrompt,
  });

  // Hide right Eikon rail inside Eikon Studio or Focus Mode
  const showRightSidebar =
    state.showSidebar && !state.focusMode && width >= 108 && state.activeTab !== "eikons";
  const defaultSidebarWidth = width >= 134 ? 52 : 38;
  const sidebarWidth = showRightSidebar
    ? Math.max(32, Math.min(64, customSidebarWidth ?? defaultSidebarWidth))
    : 0;
  const mainPaneWidth = Math.max(40, width - sidebarWidth - (showRightSidebar ? 1 : 0));
  const p = theme.palette;

  return (
    <box flexDirection="column" width="100%" height="100%" backgroundColor={p.bg}>
      {!state.focusMode ? (
        <TopBar
          state={state}
          theme={theme}
          width={width}
          onSelectTab={(tab) => {
            if (tab === "sessions") void acp.refreshSessions();
            dispatch({ type: "SET_TAB", tab });
          }}
          onOpenModelPicker={() => dispatch({ type: "SET_OVERLAY", overlay: "model_picker" })}
          onCycleMode={acp.cycleMode}
        />
      ) : null}

      <box flexDirection="row" flexGrow={1} width="100%" gap={0}>
        <box flexDirection="column" flexGrow={1} height="100%">
          {state.activeTab === "chat" ? (
            <ChatView
              state={state}
              theme={theme}
              eikonAsset={activeEikonAsset}
              paneWidth={mainPaneWidth}
              showInlineWelcomeEikon={!showRightSidebar && !state.focusMode}
              onboardingActive={!isOffline && isOnboardingActive()}
              occluded={modalOpen}
              disableAnimation={isOffline}
              syntaxStyle={syntaxStyle}
              draft={composer.draft}
              inputFocused={!modalOpen}
              slashMenuOpen={composer.slashMenuOpen}
              slashMatches={composer.slashMatches}
              slashSelectedIdx={composer.safeSlashIdx}
              slashTotalCount={composer.slashCatalog.length}
              atMenuOpen={composer.atMenuOpen}
              atMatches={composer.atMatches}
              atSelectedIdx={composer.safeAtIdx}
              pasteChips={composer.pasteChips}
              pasteChipsExpanded={composer.pasteChipsExpanded}
              attachedImages={composer.attachedImages}
              stashCount={composer.stashCount}
              scrollRef={chatScrollRef}
              onDraftChange={composer.handleDraftChange}
              onSubmit={handleSubmitPrompt}
              onPickSlash={handlePickSlash}
              onPickAtFile={composer.handlePickAtFile}
              onSelectTab={(tab) => dispatch({ type: "SET_TAB", tab })}
              onOpenModelPicker={() => dispatch({ type: "SET_OVERLAY", overlay: "model_picker" })}
              onOpenSessionSwitcher={() => {
                void acp.refreshSessions();
                dispatch({ type: "SET_OVERLAY", overlay: "session_switcher" });
              }}
              onVerifyGoal={() => void handleSubmitPrompt("/goal verify")}
              onStopGoal={() => void handleSubmitPrompt("/goal stop")}
              onStopLoop={() => void handleSubmitPrompt("/loop stop")}
            />
          ) : state.activeTab === "context" ? (
            <ContextView
              state={state}
              theme={theme}
              width={mainPaneWidth}
              focused={!modalOpen}
              onQuickCompact={() => {
                dispatch({ type: "SET_TAB", tab: "chat" });
                void handleSubmitPrompt("/compact");
              }}
              onRefreshQuota={() => void refreshQuota(true)}
              onPivot={() => void acp.handleSmartPivot()}
            />
          ) : state.activeTab === "sessions" ? (
            <SessionsView
              state={state}
              theme={theme}
              width={mainPaneWidth}
              focused={!modalOpen}
              onResume={acp.resumeSession}
              onFork={(s) => void acp.forkSession(s.sessionId, s.cwd)}
              onNewSession={() => void acp.startNewSession()}
              onRefresh={() => void acp.refreshSessions()}
            />
          ) : state.activeTab === "customizations" ? (
            <CustomizationsView
              state={state}
              theme={theme}
              width={mainPaneWidth}
              focused={!modalOpen}
              onRescan={() => {
                invalidateThemeCache();
                const next = discoverLocalCustomizations(cwd);
                dispatch({ type: "SET_CUSTOMIZATIONS", customizations: next });
                showToast(
                  `Rescanned: ${next.skills.length} skills · ${next.mcpServers.length} MCP`,
                  "success",
                );
              }}
              onInvokeSkill={(name) => {
                dispatch({ type: "SET_TAB", tab: "chat" });
                composer.setDraft(`/${name} `);
              }}
              onToggleMcp={(name, disabled) => void acp.toggleMcpServer(name, disabled)}
            />
          ) : state.activeTab === "config" ? (
            <ConfigView
              state={state}
              theme={theme}
              width={mainPaneWidth}
              focused={!modalOpen}
              tuiConfig={tuiConfig}
              remoteConfig={remoteConfig}
              cliExtraAcpArgs={extraAcpArgs}
              activeAcpCommand={acp.activeAcpCommand}
              localCloudflareTunnels={localCloudflareTunnels}
              mouseCapture={mouseCaptureEnabled}
              onSelectTheme={selectThemeManual}
              onSelectModel={(m) => {
                setTuiConfig(saveTuiConfig({ defaultModel: m }));
                void acp.selectModel(m);
              }}
              onSelectMode={(m) => {
                if (m === "default" || m === "accept-edits" || m === "auto" || m === "plan") {
                  setTuiConfig(saveTuiConfig({ defaultMode: m }));
                }
                void acp.selectMode(m);
              }}
              onSetEffort={setEffort}
              onToggleAutoMorph={toggleAutoMorph}
              onToggleEikonPreset={toggleEikonPreset}
              onToggleSound={() => {
                dispatch({ type: "TOGGLE_SOUND" });
                setTuiConfig(saveTuiConfig({ soundEnabled: !state.soundEnabled }));
                showToast(`Sound ${!state.soundEnabled ? "ON ♪" : "off"}`, "info");
              }}
              onToggleSidebar={() => {
                dispatch({ type: "TOGGLE_SIDEBAR" });
                setTuiConfig(saveTuiConfig({ showSidebar: !state.showSidebar }));
              }}
              onToggleThought={() => {
                dispatch({ type: "TOGGLE_THOUGHT_CLOUD" });
                setTuiConfig(saveTuiConfig({ showThoughtCloud: !state.showThoughtCloud }));
              }}
              onSetDensity={(next) => {
                dispatch({ type: "SET_DENSITY", density: next });
                setTuiConfig(saveTuiConfig({ density: next }));
                showToast(`Chat density: ${next}`, "info");
              }}
              onToggleDetails={() => {
                const next = !state.showDetails;
                dispatch({ type: "TOGGLE_DETAILS", value: next });
                setTuiConfig(saveTuiConfig({ detailsExpanded: next }));
                showToast(`Tool details: ${next ? "expanded" : "collapsed"}`, "info");
              }}
              onToggleFocusMode={() => {
                const next = !state.focusMode;
                dispatch({ type: "TOGGLE_FOCUS_MODE", value: next });
                setTuiConfig(saveTuiConfig({ focusMode: next }));
                showToast(`Focus mode ${next ? "ON" : "off"}`, "info");
              }}
              onToggleMouseCapture={() => {
                const next = !mouseCaptureEnabled;
                setMouseCaptureEnabled(next);
                try {
                  renderer.useMouse = next;
                } catch {
                  // headless test renderer
                }
                setTuiConfig(saveTuiConfig({ mouseCapture: next }));
                showToast(`Mouse capture ${next ? "ON" : "off (OS text selection)"}`, "info");
              }}
              onSetGuardianMode={(mode) => {
                dispatch({ type: "SET_GUARDIAN_MODE", mode });
                setTuiConfig(saveTuiConfig({ approvalGuardianMode: mode }));
                showToast(`Approval guardian → ${mode}`, "info");
              }}
              onUpdateTuiConfig={(patch, toastMsg) => {
                const next = Object.keys(patch).length > 0 ? saveTuiConfig(patch) : tuiConfig;
                setTuiConfig(next);
                if (toastMsg) showToast(toastMsg, "info");
              }}
              onUpdateTokenGuard={(patch, toastMsg) => {
                const next = saveTokenGuardConfig(patch);
                dispatch({ type: "SET_TOKEN_GUARD", config: next });
                if (toastMsg) showToast(toastMsg, "success");
              }}
              onUpdateRemoteConfig={(patch, toastMsg) => {
                const next = Object.keys(patch).length > 0 ? saveRemoteConfig(patch) : remoteConfig;
                setRemoteConfig(next);
                if (toastMsg) showToast(toastMsg, "info");
              }}
              onRestartAcp={() => {
                setAcpRestartNonce((n) => n + 1);
                showToast("Restarting agy acp with updated CLI flags…", "info");
              }}
              onOpenRemoteHub={() => {
                dispatch({ type: "SET_OVERLAY", overlay: "remote" });
              }}
            />
          ) : (
            <EikonStudioView
              state={state}
              theme={theme}
              width={width}
              height={height}
              focused={!modalOpen}
              occluded={modalOpen}
              disableAnimation={isOffline}
              onPinEikon={pinEikon}
              onTogglePreset={toggleEikonPreset}
              onRescanToast={(count) => showToast(`Rescanned ${count} .eikon files`, "success")}
            />
          )}
        </box>

        {showRightSidebar ? (
          <box
            width={1}
            height="100%"
            flexShrink={0}
            backgroundColor={p.bg}
            onMouseDrag={(ev: { x?: number }) => {
              if (typeof ev?.x === "number") {
                const nextW = Math.max(32, Math.min(64, width - ev.x));
                setCustomSidebarWidth(nextW);
              }
            }}
          >
            <text>
              <span fg={p.borderMuted}>│</span>
            </text>
          </box>
        ) : null}

        {showRightSidebar ? (
          <Sidebar
            state={state}
            theme={theme}
            eikonAsset={activeEikonAsset}
            terminalWidth={width}
            terminalHeight={height}
            occluded={modalOpen}
            disableAnimation={isOffline}
            onSelectTab={(tab) => {
              if (tab === "sessions") void acp.refreshSessions();
              dispatch({ type: "SET_TAB", tab });
            }}
            onToggleThoughtCloud={() => {
              dispatch({ type: "TOGGLE_THOUGHT_CLOUD" });
              saveTuiConfig({ showThoughtCloud: !state.showThoughtCloud });
            }}
          />
        ) : null}
      </box>

      <StatusFooter
        state={state}
        theme={theme}
        eikonAsset={activeEikonAsset}
        width={width}
        occluded={modalOpen}
        disableAnimation={isOffline}
        onSelectTab={(tab) => {
          if (tab === "sessions") void acp.refreshSessions();
          dispatch({ type: "SET_TAB", tab });
        }}
        onToggleAutoMorph={toggleAutoMorph}
        onToggleSound={() => {
          dispatch({ type: "TOGGLE_SOUND" });
          saveTuiConfig({ soundEnabled: !state.soundEnabled });
        }}
      />

      <ToastHost
        toast={state.toast}
        theme={theme}
        terminalWidth={width}
        onDismiss={() => dispatch({ type: "DISMISS_TOAST" })}
      />

      <OverlayHost
        cwd={cwd}
        state={state}
        dispatch={dispatch}
        theme={theme}
        syntaxStyle={syntaxStyle}
        width={width}
        height={height}
        isOffline={isOffline}
        renderer={renderer}
        guardianVerdict={acp.guardianVerdict}
        searchInitialQuery={searchInitialQuery}
        artifactInitialQuery={artifactInitialQuery}
        insightsReport={insightsReport}
        curatorInventory={curatorInventory}
        kanbanTasks={kanbanTasks}
        kanbanReadyIds={kanbanReadyIds}
        schedulesList={autonomy.schedulesList}
        bgJobsRef={autonomy.bgJobsRef}
        setupLaunchOpts={setupLaunchOpts}
        showToast={showToast}
        copyPayload={composer.copyPayload}
        onPermissionRespond={acp.handlePermissionRespond}
        onPermissionSteer={acp.handlePermissionSteer}
        onPaletteAction={handlePaletteAction}
        onSelectModel={acp.selectModel}
        onSetEffort={setEffort}
        onSmartPivot={acp.handleSmartPivot}
        onStartNewSession={acp.startNewSession}
        onResumeSession={acp.resumeSession}
        onForkSession={acp.forkSession}
        onRefreshSessions={acp.refreshSessions}
        onRefreshInsights={refreshInsights}
        onRefreshCurator={refreshCurator}
        onRefreshKanban={refreshKanban}
        onRefreshSchedules={autonomy.refreshSchedules}
        onStopAllFanOut={autonomy.handleStopAllFanOut}
        onSubmitPrompt={handleSubmitPrompt}
        onInsertPromptDraft={(text) => composer.setDraft(text)}
      />
    </box>
  );
}
