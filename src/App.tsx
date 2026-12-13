import type { ScrollBoxRenderable, SyntaxStyle } from "@opentui/core";
import {
  useKeyboard,
  usePaste,
  useRenderer,
  useSelectionHandler,
  useTerminalDimensions,
} from "@opentui/react";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { AgyAcpClient } from "./acp/client.js";
import type { AcpSessionSummary } from "./acp/types.js";
import { AgentsDockModal } from "./components/AgentsDockModal.js";
import { ChatView } from "./components/ChatView.js";
import { CommandPalette } from "./components/CommandPalette.js";
import { ConfigView } from "./components/ConfigView.js";
import { ContextView } from "./components/ContextView.js";
import { CuratorModal } from "./components/CuratorModal.js";
import { CustomizationsView } from "./components/CustomizationsView.js";
import { DiagnosticsDrawer } from "./components/DiagnosticsDrawer.js";
import { DiffDrawer } from "./components/DiffDrawer.js";
import { DoctorModal } from "./components/DoctorModal.js";
import { EikonStudioView } from "./components/EikonStudioView.js";
import { InsightsModal } from "./components/InsightsModal.js";
import { KanbanModal } from "./components/KanbanModal.js";
import { ModelPickerModal } from "./components/ModelPickerModal.js";
import { PendingWritesModal } from "./components/PendingWritesModal.js";
import { PermissionModal } from "./components/PermissionModal.js";
import { RemoteControlModal } from "./components/RemoteControlModal.js";
import { SearchModal } from "./components/SearchModal.js";
import { SessionSwitcherModal } from "./components/SessionSwitcherModal.js";
import { SessionsView } from "./components/SessionsView.js";
import { Sidebar } from "./components/Sidebar.js";
import { StatusFooter } from "./components/StatusFooter.js";
import { TopBar } from "./components/TopBar.js";
import { loadEikonAsset } from "./eikon/parser.js";
import { isModalLayer, resolveActiveFocusLayer } from "./keys/focusLayers.js";
import {
  isEstopActive,
  loadRemoteConfig,
  saveRemoteConfig,
  setEstopState,
  type RemoteConfig,
} from "./remote/remoteConfig.js";
import {
  listLocalCloudflaredTunnels,
  type NamedCloudflareTunnelInfo,
} from "./remote/tunnel.js";
import { getNativeRemoteControlStatus, startNativeRemoteControl } from "./remote/nativeRc.js";
import {
  isSetupSectionId,
  type SetupMode,
  type SetupSectionId,
} from "./setup/cliArgs.js";
import { needsSetupSchemaNudge } from "./setup/configBackup.js";
import { SetupWizard } from "./setup/SetupWizard.js";
import {
  appReducer,
  createInitialAppState,
  type AppState,
  type CockpitTab,
  type ReasoningEffort,
} from "./store/appStore.js";
import {
  advanceLoopAfterTurn,
  buildGoalPrompt,
  buildLoopTickPrompt,
  createGoalContract,
  createLoopState,
  evaluateGoalGates,
  parseGoalArgs,
  parseLoopArgs,
  saveGoalContract,
  type GoalContract,
  type LoopState,
} from "./store/autonomy.js";
import { willBustWarmCache } from "./store/cacheClock.js";
import {
  addSchedule,
  createWorkspaceTabSnapshot,
  executeStopFanOut,
  getDueSchedules,
  KanbanStore,
  loadSchedules,
  removeSchedule,
  runScheduledAutomation,
  toggleSchedule,
  type KanbanStatus,
  type KanbanTask,
  type ScheduledAutomation,
} from "./store/orchestration.js";
import {
  exportSessionTranscript,
  SessionIndexDb,
  type SearchHit,
  type SessionInsightsReport,
  type TranscriptSource,
} from "./store/sessionIndex.js";
import {
  archiveSkill,
  auditSkill,
  buildRefinePrompt,
  curateSkills,
  lintSkill,
  runHeadlessRefine,
  stageRefineProposals,
  type CuratedSkillEntry,
  type CuratorInventory,
} from "./store/skillsHygiene.js";
import {
  captureCheckpoint,
  listCheckpoints,
  recordAgentWrittenFile,
  rollbackToCheckpoint,
} from "./store/checkpoints.js";
import {
  createPasteChip,
  expandPasteChips,
  extractActiveAtMention,
  fuzzyFilterFiles,
  indexWorkspaceFiles,
  interpolateInlineCommands,
  loadPromptStash,
  parseDirectShellCommand,
  popPromptStash,
  pushPromptStash,
  readClipboardImage,
  runLocalShellCommand,
  savePromptStash,
  shouldCollapseToPasteChip,
  WakeLockController,
  type ClipboardImageAttachment,
  type PasteChip,
} from "./store/composerUtils.js";
import {
  evaluatePermissionGuardian,
  type ApprovalGuardianMode,
  type GuardianVerdict,
} from "./store/guardian.js";
import {
  approvePendingWrite,
  clearResolvedPendingWrites,
  listPendingWrites,
  rejectPendingWrite,
} from "./store/pendingWrites.js";
import { runVerifySuite } from "./store/verify.js";
import { createWorktree, listWorktrees, removeWorktree } from "./store/worktree.js";
import {
  AEOLUS_CONFIG_PATH,
  buildAcpArgsFromConfig,
  describeEffectiveAcpCommand,
  discoverLocalCustomizations,
  loadTuiConfig,
  readGitBranchFast,
  saveTuiConfig,
  type AgyTuiConfig,
} from "./store/discovery.js";
import {
  appendMemoryFact,
  buildIdentitySystemPromptAppend,
  distillSessionFacts,
  readIdentityFileText,
  writeSessionHandoff,
} from "./store/memory.js";
import { fetchFirstPartyQuota, suggestPivotModel } from "./store/quota.js";
import {
  buildSlashCommandCatalog,
  filterSlashCommands,
  getRetiredCommandHint,
  getSlashBusyPolicy,
  loadSkillBundles,
  type SlashCommandEntry,
} from "./store/slashCommands.js";
import {
  loadTokenGuardConfig,
  saveTokenGuardConfig,
  updateContextPin,
  type TokenGuardConfig,
} from "./store/tokenGuardConfig.js";
import { redactSecrets } from "./store/redact.js";
import {
  BackgroundJobRegistry,
  buildInitWorkflowPrompt,
  buildPlanWorkflowPrompt,
  runColdBtwQuestion,
  runHeadlessReview,
} from "./store/workflows.js";
import { getAllThemes, invalidateThemeCache, resolveTheme } from "./themes/builtins.js";
import { buildSyntaxStyle } from "./themes/types.js";
import { ToastHost, type ToastLevel } from "./ui/ToastHost.js";
import {
  copyTextToClipboard,
  extractLastCodeBlock,
  normalizePastedTextForInput,
  readTextFromClipboard,
} from "./utils/clipboard.js";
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

const VALID_EFFORTS: ReasoningEffort[] = ["none", "low", "medium", "high", "xhigh", "max"];
const MODE_CYCLE = ["default", "accept-edits", "auto", "plan"];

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

  const savedCfg = useMemo(() => loadTuiConfig(), []);
  const savedTokenGuard = useMemo(() => loadTokenGuardConfig(), []);
  const [tuiConfig, setTuiConfig] = useState<AgyTuiConfig>(savedCfg);
  const [remoteConfig, setRemoteConfig] = useState<RemoteConfig>(() => loadRemoteConfig());
  const [acpRestartNonce, setAcpRestartNonce] = useState(0);
  const [activeAcpCommand, setActiveAcpCommand] = useState<string>(() =>
    describeEffectiveAcpCommand(savedCfg, extraAcpArgs),
  );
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
    () => ({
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
        effort: initialEffort ?? savedCfg.effort ?? "high",
        density: savedCfg.density ?? "comfortable",
        showDetails: savedCfg.detailsExpanded ?? false,
        approvalGuardianMode: savedCfg.approvalGuardianMode ?? "off",
        tokenGuard: savedTokenGuard,
        customizations: discoverLocalCustomizations(cwd),
      }),
      ...(savedCfg.focusMode ? { focusMode: true } : {}),
      ...(offlineTestState ?? {}),
    }),
  );

  const [draft, setDraft] = useState(initialDraft ?? "");
  const [slashSelectedIdx, setSlashSelectedIdx] = useState(0);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [atSelectedIdx, setAtSelectedIdx] = useState(0);
  const [atDismissed, setAtDismissed] = useState(false);
  const [pasteChips, setPasteChips] = useState<PasteChip[]>([]);
  const [pasteChipsExpanded, setPasteChipsExpanded] = useState(false);
  const [attachedImages, setAttachedImages] = useState<ClipboardImageAttachment[]>([]);
  const [stashCount, setStashCount] = useState<number>(() =>
    offlineTestState ? 0 : loadPromptStash().length,
  );
  const [guardianVerdict, setGuardianVerdict] = useState<GuardianVerdict | null>(null);
  const [historyIdx, setHistoryIdx] = useState<number | null>(null);
  const [setupLaunchOpts, setSetupLaunchOpts] = useState<{
    mode?: SetupMode;
    section?: SetupSectionId;
    reset?: boolean;
  }>({ mode: "reconfigure" });
  const clientRef = useRef<AgyAcpClient | null>(null);
  const bgJobsRef = useRef<BackgroundJobRegistry>(new BackgroundJobRegistry());
  const wakeLockRef = useRef<WakeLockController>(new WakeLockController());
  const nextChipIdRef = useRef(1);
  const lastEscPressRef = useRef(0);
  const workspaceFilesRef = useRef<string[] | null>(null);
  const queuedPromptsRef = useRef<string[]>(state.queuedPrompts);
  queuedPromptsRef.current = state.queuedPrompts;
  const guardianModeRef = useRef<ApprovalGuardianMode>(state.approvalGuardianMode);
  guardianModeRef.current = state.approvalGuardianMode;
  const ephemeralForkBuffersRef = useRef<Map<string, string>>(new Map());
  const loopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const goalContractRef = useRef<GoalContract | null>(state.goalContract);
  goalContractRef.current = state.goalContract;
  const loopStateRef = useRef<LoopState | null>(state.loopState);
  loopStateRef.current = state.loopState;
  const subagentsRef = useRef(state.subagents);
  subagentsRef.current = state.subagents;
  const messagesRef = useRef(state.messages);
  messagesRef.current = state.messages;
  const [searchInitialQuery, setSearchInitialQuery] = useState("");
  const [insightsReport, setInsightsReport] = useState<SessionInsightsReport | null>(null);
  const [curatorInventory, setCuratorInventory] = useState<CuratorInventory | null>(null);
  const [kanbanTasks, setKanbanTasks] = useState<KanbanTask[]>([]);
  const [kanbanReadyIds, setKanbanReadyIds] = useState<Set<string>>(new Set());
  const [schedulesList, setSchedulesList] = useState<ScheduledAutomation[]>([]);
  const chatScrollRef = useRef<ScrollBoxRenderable | null>(null);
  const soundRef = useRef(state.soundEnabled);
  soundRef.current = state.soundEnabled;

  const isOffline = Boolean(offlineTestState);

  const slashCatalog = useMemo(
    () => buildSlashCommandCatalog(state.availableCommands, state.customizations.skills),
    [state.availableCommands, state.customizations.skills],
  );

  const modalOpen =
    Boolean(state.pendingPermission) ||
    state.activeOverlay !== null ||
    state.showCommandPalette;

  const slashMenuOpen =
    state.activeTab === "chat" &&
    !modalOpen &&
    draft.startsWith("/") &&
    !draft.includes(" ") &&
    !slashDismissed;

  const focusLayer = resolveActiveFocusLayer({
    hasPendingPermission: Boolean(state.pendingPermission),
    activeOverlay: state.activeOverlay,
    commandPaletteOpen: state.showCommandPalette,
    activeTab: state.activeTab,
    slashMenuOpen,
  });

  const slashMatches = useMemo(
    () => (slashMenuOpen ? filterSlashCommands(draft, slashCatalog) : []),
    [slashMenuOpen, draft, slashCatalog],
  );

  const safeSlashIdx =
    slashMatches.length > 0 ? Math.min(slashSelectedIdx, slashMatches.length - 1) : 0;

  const showToast = useCallback((message: string, level: ToastLevel = "info") => {
    dispatch({ type: "SHOW_TOAST", message, level });
  }, []);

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

  const handleDraftChange = useCallback((val: string) => {
    setDraft(val);
    setSlashSelectedIdx(0);
    setSlashDismissed(false);
    setAtSelectedIdx(0);
    setAtDismissed(false);
  }, []);

  const activeAtMention = useMemo(() => {
    if (slashMenuOpen || atDismissed || state.activeTab !== "chat") return null;
    return extractActiveAtMention(draft);
  }, [slashMenuOpen, atDismissed, state.activeTab, draft]);

  const atMatches = useMemo(() => {
    if (!activeAtMention) return [];
    if (!workspaceFilesRef.current) {
      workspaceFilesRef.current = indexWorkspaceFiles(cwd, 2000);
    }
    return fuzzyFilterFiles(workspaceFilesRef.current, activeAtMention.query, 6);
  }, [activeAtMention, cwd]);

  const atMenuOpen = Boolean(activeAtMention && atMatches.length > 0 && !slashMenuOpen);
  const safeAtIdx = atMatches.length > 0 ? Math.min(atSelectedIdx, atMatches.length - 1) : 0;

  const handlePickAtFile = useCallback(
    (filePath: string) => {
      if (!activeAtMention) return;
      const before = draft.slice(0, activeAtMention.startIdx);
      setDraft(`${before}@${filePath} `);
      setAtSelectedIdx(0);
      setAtDismissed(true);
    },
    [activeAtMention, draft],
  );

  const openExternalEditor = useCallback(async () => {
    const tmpFile = join(tmpdir(), `agy-prompt-${process.pid}-${Date.now()}.md`);
    const expanded = expandPasteChips(draft, pasteChips);
    const editorCmd = process.env.VISUAL || process.env.EDITOR || "vi";
    try {
      writeFileSync(tmpFile, expanded, "utf8");
      await renderer.suspend();
      const proc = Bun.spawnSync(["/bin/sh", "-c", `${editorCmd} "$1"`, "_", tmpFile], {
        stdin: "inherit",
        stdout: "inherit",
        stderr: "inherit",
      });
      await renderer.resume();
      if (proc.exitCode === 0 && existsSync(tmpFile)) {
        const edited = readFileSync(tmpFile, "utf8").replace(/\n+$/, "");
        setDraft(edited);
        setPasteChips([]);
        showToast(`Loaded ${edited.length} chars from ${editorCmd}`, "success");
      } else {
        showToast(`Editor exited with code ${proc.exitCode}`, "warning");
      }
    } catch (err) {
      try {
        await renderer.resume();
      } catch {
        // ignore
      }
      showToast(
        `Editor error: ${err instanceof Error ? err.message : String(err)}`,
        "error",
      );
    } finally {
      try {
        if (existsSync(tmpFile)) unlinkSync(tmpFile);
      } catch {
        // ignore
      }
    }
  }, [draft, pasteChips, renderer, showToast]);

  const handleStashToggle = useCallback(() => {
    const current = expandPasteChips(draft, pasteChips);
    if (current.trim()) {
      const next = pushPromptStash(current);
      setStashCount(next.length);
      setDraft("");
      setPasteChips([]);
      showToast(`Stashed draft (${next.length} saved · Ctrl+S to pop)`, "info");
    } else {
      const { popped, remaining } = popPromptStash();
      setStashCount(remaining.length);
      if (popped) {
        setDraft(popped.text);
        showToast("Restored stashed prompt", "success");
      } else {
        showToast("Prompt stash is empty", "info");
      }
    }
  }, [draft, pasteChips, showToast]);

  const handleRewindLastTurn = useCallback(() => {
    const hasUserMsg = state.messages.some((m) => m.role === "user");
    if (!hasUserMsg) {
      showToast("Nothing to rewind yet", "info");
      return;
    }
    dispatch({ type: "REWIND_LAST_TURN" });
    if (!isOffline) {
      const rb = rollbackToCheckpoint(cwd, "last");
      if (rb.ok) {
        showToast(`Rewound turn & restored checkpoint ${rb.restoredSha}`, "success");
        return;
      }
    }
    showToast("Rewound last conversation turn", "info");
  }, [cwd, isOffline, showToast, state.messages]);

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
  }, [theme.elementBadge, state.sessionTitle, state.activity, cwd, renderer, isOffline]);

  // Mouse drag text selection -> native pbcopy + OSC 52 clipboard auto-copy (fires on drag release)
  const lastCopiedSelectionRef = useRef<string>("");
  useSelectionHandler((selection) => {
    if (isOffline) return;
    if (selection.isDragging) return;
    const selected = selection.getSelectedText().trim();
    if (!selected || selected === lastCopiedSelectionRef.current) return;
    const res = copyTextToClipboard(selected, renderer);
    if (res.ok) {
      lastCopiedSelectionRef.current = selected;
      showToast(`Copied ${selected.length} chars to clipboard`, "success");
    }
  });

  const copyPayload = useCallback(
    (raw: string, label: string, redact = true) => {
      const payload = redact ? redactSecrets(raw) : raw;
      if (!payload.trim()) {
        showToast(`Nothing to copy for ${label}`, "info");
        return false;
      }
      const res = copyTextToClipboard(payload, renderer);
      if (res.ok) {
        showToast(`Copied ${label} (${payload.length} chars)`, "success");
        return true;
      }
      showToast("Clipboard unavailable in this environment", "warning");
      return false;
    },
    [renderer, showToast],
  );

  const handleCopyCommand = useCallback(
    (modeArg: string) => {
      const mode = modeArg.trim().toLowerCase() || "last";
      const assistantMsgs = state.messages.filter((m) => m.role === "assistant" && m.content.trim());
      const lastAssistant = assistantMsgs[assistantMsgs.length - 1];

      if (mode === "all" || mode === "transcript") {
        const transcript = state.messages
          .map((m) => `## ${m.role.toUpperCase()}\n${m.content}`)
          .join("\n\n");
        copyPayload(transcript, "transcript", true);
        return;
      }

      if (mode === "code") {
        if (!lastAssistant) {
          showToast("No assistant response yet to copy code from", "info");
          return;
        }
        const block = extractLastCodeBlock(lastAssistant.content);
        if (!block) {
          showToast("No fenced code block found in last response", "info");
          return;
        }
        copyPayload(block, "last code block", true);
        return;
      }

      if (mode === "raw") {
        if (!lastAssistant) {
          showToast("No assistant response yet to copy", "info");
          return;
        }
        copyPayload(lastAssistant.content, "last response (raw)", false);
        return;
      }

      if (!lastAssistant) {
        showToast("No assistant response yet to copy", "info");
        return;
      }
      copyPayload(lastAssistant.content, "last response", true);
    },
    [copyPayload, showToast, state.messages],
  );

  const pasteRawIntoDraft = useCallback(
    (raw: string) => {
      if (!raw) return;
      if (shouldCollapseToPasteChip(raw)) {
        const chip = createPasteChip(nextChipIdRef.current++, raw);
        setPasteChips((prev) => [...prev, chip]);
        setDraft((prev) => (prev ? `${prev} ${chip.token}` : chip.token));
        setSlashSelectedIdx(0);
        setSlashDismissed(false);
        showToast(
          `Collapsed paste (${chip.lineCount}L) → ${chip.token} (Ctrl+P preview)`,
          "info",
        );
        return;
      }
      const normalized = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n").slice(0, 32000);
      if (!normalized.trim()) {
        const cleaned = normalizePastedTextForInput(raw, 32000);
        if (!cleaned) return;
        setDraft((prev) => (prev ? `${prev}${cleaned}` : cleaned));
        return;
      }
      const lineCount = normalized.split("\n").length;
      setDraft((prev) => (prev ? `${prev}${normalized}` : normalized));
      setSlashSelectedIdx(0);
      setSlashDismissed(false);
      if (lineCount > 1 || normalized.length >= 120) {
        showToast(
          `Pasted ${normalized.length} chars${lineCount > 1 ? ` (${lineCount} lines)` : ""}`,
          "info",
        );
      }
    },
    [showToast],
  );

  // Bracketed paste handler (handles Cmd+V / terminal paste even if focus drifted off <input>)
  usePaste((event) => {
    if (isModalLayer(focusLayer)) return;
    if (state.activeTab !== "chat") return;
    event.preventDefault();
    const text = new TextDecoder().decode(event.bytes);
    pasteRawIntoDraft(text);
  });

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

  const refreshInsights = useCallback((syncFirst = true) => {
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
  }, [state.contextUsage.turnUsage, state.currentModelId, state.cwd, state.sessionId, state.sessionTitle]);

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

  const refreshSchedules = useCallback(() => {
    const list = loadSchedules();
    setSchedulesList(list);
    return list;
  }, []);

  const handleStopAllFanOut = useCallback(async () => {
    if (loopTimerRef.current) {
      clearTimeout(loopTimerRef.current);
      loopTimerRef.current = null;
    }
    const activeSids = [
      ...(state.sessionId ? [state.sessionId] : []),
      ...ephemeralForkBuffersRef.current.keys(),
    ];
    const runningSubIds = subagentsRef.current
      .filter((s) => s.status === "running")
      .map((s) => s.id);
    const report = await executeStopFanOut({
      activeSessionIds: activeSids,
      cancelSession: (sid) => {
        clientRef.current?.cancel(sid);
      },
      runningSubagentIds: runningSubIds,
      markSubagentsCancelled: (ids) => dispatch({ type: "MARK_SUBAGENTS_CANCELLED", ids }),
      stopBgJobs: () => {
        const running = bgJobsRef.current.list().filter((j) => j.status === "running").length;
        bgJobsRef.current.stopAll();
        return running;
      },
      stopLoop: () => {
        if (!loopStateRef.current) return false;
        dispatch({ type: "SET_LOOP", loop: { ...loopStateRef.current, status: "stopped", nextTickAt: null } });
        return true;
      },
      stopGoal: () => {
        if (!goalContractRef.current || goalContractRef.current.status === "achieved") return false;
        const aborted: GoalContract = { ...goalContractRef.current, status: "aborted", updatedAt: new Date().toISOString() };
        saveGoalContract(aborted);
        dispatch({ type: "SET_GOAL", goal: aborted });
        return true;
      },
    });
    showToast(
      `Stop fan-out: ${report.cancelledSessions} sess, ${report.killedBgJobs} bg, ${report.cancelledSubagents} subagents`,
      "warning",
    );
  }, [showToast, state.sessionId]);

  useEffect(() => {
    if (isOffline) return;
    const timer = setInterval(() => {
      if (isEstopActive()) return;
      const due = getDueSchedules(loadSchedules());
      for (const job of due) {
        const subId = `sched_${job.id}_${Date.now().toString(36)}`;
        dispatch({
          type: "UPSERT_SUBAGENT",
          subagent: {
            id: subId,
            kind: "schedule",
            label: `${job.name} (${job.cron})`,
            status: "running",
            startedAt: Date.now(),
          },
        });
        void runScheduledAutomation(job).then((res) => {
          dispatch({
            type: "UPSERT_SUBAGENT",
            subagent: {
              id: subId,
              kind: "schedule",
              label: `${job.name} (${job.cron})`,
              status: res.ok ? "completed" : "failed",
              startedAt: Date.now(),
              finishedAt: Date.now(),
              summary: res.job.lastOutputPreview.slice(0, 60),
            },
          });
          setSchedulesList(loadSchedules());
        });
      }
    }, 60_000);
    return () => clearInterval(timer);
  }, [isOffline]);

  const handleExit = useCallback(() => {
    if (loopTimerRef.current) {
      clearTimeout(loopTimerRef.current);
      loopTimerRef.current = null;
    }
    clientRef.current?.close();
    bgJobsRef.current.stopAll();
    wakeLockRef.current.stop();
    if (onQuit) {
      onQuit();
    } else {
      renderer.destroy();
      process.exit(0);
    }
  }, [onQuit, renderer]);

  // Boot live `agy acp` session
  useEffect(() => {
    if (offlineTestState) return;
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
        const gMode = guardianModeRef.current;
        if (gMode === "off") {
          setGuardianVerdict(null);
          dispatch({ type: "SET_PERMISSION", req });
          playChime("approve", soundRef.current);
          return;
        }
        void (async () => {
          const verdict = await evaluatePermissionGuardian(req, gMode, cwd);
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
          const identity = buildIdentitySystemPromptAppend();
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
  }, [cwd, resumeSessionId, extraAcpArgs, offlineTestState, acpRestartNonce]);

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
    const next = state.eikonPreset === "braille" ? "d30" : "braille";
    setEikonPreset(next);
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
      showToast(`Reasoning effort: ${effort}`, "info");
    },
    [showToast],
  );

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
  }, [showToast]);

  const startNewSession = useCallback(async () => {
    const client = clientRef.current;
    if (!client) {
      dispatch({ type: "CLEAR_CHAT" });
      showToast("Cleared local chat", "info");
      return;
    }
    try {
      dispatch({ type: "SET_ACTIVITY", activity: "connecting", note: "Creating session..." });
      const identity = buildIdentitySystemPromptAppend();
      const sess = await client.newSession(cwd, identity.append);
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
  }, [cwd, refreshSessions, showToast]);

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
    [cwd, showToast],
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
    [cwd, state.sessionId, refreshSessions, showToast],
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
    [state.sessionId, state.models, state.cacheClock, state.contextUsage.used, showToast],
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
    [state.sessionId, showToast],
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
    [state.quota, state.currentModelId, state.models, selectModel, showToast],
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
    [cwd, showToast],
  );

  const handleSubmitPrompt = useCallback(
    async (rawText: string) => {
      if (atMenuOpen && atMatches.length > 0) {
        const pickedFile = atMatches[safeAtIdx];
        if (pickedFile) {
          handlePickAtFile(pickedFile);
          return;
        }
      }
      let text = expandPasteChips(rawText, pasteChips).trim();
      if (slashMenuOpen && slashMatches.length > 0) {
        const picked = slashMatches[safeSlashIdx];
        if (picked) {
          if (picked.requiresArg) {
            setDraft(`${picked.cmd} `);
            setSlashSelectedIdx(0);
            return;
          }
          text = picked.cmd;
        }
      }
      setDraft("");
      setPasteChips([]);
      setPasteChipsExpanded(false);
      setSlashSelectedIdx(0);
      setSlashDismissed(false);
      setAtSelectedIdx(0);
      setAtDismissed(false);
      setHistoryIdx(null);
      if (!text && attachedImages.length === 0) return;

      // Direct local shell execution (`!cmd`) — zero LLM tokens
      const directShell = parseDirectShellCommand(text);
      if (directShell) {
        showToast(`Running !${directShell.slice(0, 48)}…`, "info");
        const res = await runLocalShellCommand(directShell, cwd);
        dispatch({
          type: "PUSH_SYSTEM_NOTICE",
          text: `$ ${directShell} (exit ${res.exitCode} · ${res.durationMs}ms)\n${res.output || "(no output)"}`,
        });
        return;
      }

      if (text.startsWith("/")) {
        const [cmd, ...rest] = text.split(/\s+/);
        const arg = rest.join(" ").trim();
        const lower = cmd.toLowerCase();

        // Declarative busyPolicy check while AGY is mid-turn
        const isBusy =
          state.activity === "thinking" ||
          state.activity === "working" ||
          state.activity === "tool_use";
        if (isBusy) {
          const policy = getSlashBusyPolicy(lower, slashCatalog);
          if (policy === "reject") {
            showToast(
              `${lower} cannot run mid-turn (busyPolicy: reject) — press Esc to cancel first, or use /btw`,
              "warning",
            );
            return;
          }
          if (policy === "interrupt_then_dispatch" && state.sessionId) {
            clientRef.current?.cancel(state.sessionId);
          }
        }

        // Retired / cross-harness alias hints
        const retiredHint = getRetiredCommandHint(lower);
        if (retiredHint) {
          showToast(retiredHint, "info");
          return;
        }

        // Skill bundles (`/bundle:<name>` from ~/.gemini/aeolus/bundles.json)
        if (lower.startsWith("/bundle:")) {
          const bundleName = lower.slice("/bundle:".length);
          const bundles = loadSkillBundles();
          const steps = bundles[bundleName];
          if (!steps) {
            showToast(`No skill bundle '${bundleName}' found in ~/.gemini/aeolus/bundles.json`, "warning");
            return;
          }
          showToast(`Running bundle '${bundleName}' (${steps.length} step(s))`, "info");
          for (const step of steps) {
            await handleSubmitPrompt(step);
          }
          return;
        }

        if (lower === "/quit" || lower === "/exit") {
          handleExit();
          return;
        }
        if (lower === "/doctor") {
          dispatch({ type: "SET_OVERLAY", overlay: "doctor" });
          return;
        }
        if (lower === "/remember") {
          const res = appendMemoryFact(arg);
          showToast(res.message, res.ok ? (res.overBudget ? "warning" : "success") : "info");
          return;
        }
        if (lower === "/soul") {
          const idSummary = buildIdentitySystemPromptAppend();
          const soul = readIdentityFileText("SOUL.md");
          dispatch({
            type: "PUSH_SYSTEM_NOTICE",
            text: soul
              ? `SOUL.md (~${idSummary.totalTokens} total identity tok across ${idSummary.filesLoaded.map((f) => f.name).join(", ")}):\n${soul.trim()}`
              : "No ~/.gemini/aeolus/SOUL.md found yet. Run `/setup identity` to seed one.",
          });
          return;
        }
        if (lower === "/handoff") {
          const res = writeSessionHandoff({
            cwd,
            sessionTitle: state.sessionTitle,
            gitBranch: state.gitBranch,
            modelId: state.currentModelId,
            messages: state.messages.map((m) => ({ role: m.role, content: m.content })),
            planItems: state.plan.map((pl) => ({ content: pl.content, status: pl.status })),
            note: arg || undefined,
          });
          showToast(`Handoff saved to ${res.filePath}`, "success");
          dispatch({
            type: "PUSH_SYSTEM_NOTICE",
            text: `Saved session handoff: ${res.filePath}`,
          });
          return;
        }
        if (lower === "/distill") {
          showToast("Distilling durable facts via Gemini 4 Hydrogen…", "info");
          void distillSessionFacts(
            state.messages.map((m) => ({ role: m.role, content: m.content })),
          ).then((res) => {
            showToast(res.message, res.ok ? "success" : "warning");
            if (res.ok && res.facts.length > 0) {
              dispatch({
                type: "PUSH_SYSTEM_NOTICE",
                text: `Distilled into MEMORY.md:\n${res.facts.map((f) => `- ${f}`).join("\n")}`,
              });
            }
          });
          return;
        }
        if (lower === "/btw") {
          if (!arg) {
            showToast("Usage: /btw <ephemeral side-question>", "info");
            return;
          }
          showToast("Running ephemeral /btw side-question…", "info");
          const client = clientRef.current;
          const sid = state.sessionId;
          void (async () => {
            // Try prefix-cache-sharing ACP session/fork first (tool-free + auto-deny permissions)
            if (client && sid) {
              let forkId: string | null = null;
              try {
                const forked = await client.forkSession(sid, cwd);
                forkId = forked.sessionId;
                ephemeralForkBuffersRef.current.set(forkId, "");
                await client.prompt(
                  forkId,
                  `Answer this ephemeral side-question concisely in 2-6 lines without invoking any tools:\n${arg}`,
                );
                const answer = (ephemeralForkBuffersRef.current.get(forkId) ?? "").trim();
                ephemeralForkBuffersRef.current.delete(forkId);
                if (answer) {
                  dispatch({
                    type: "PUSH_SYSTEM_NOTICE",
                    text: `[BTW · forked cache] ${redactSecrets(answer)}`,
                  });
                  return;
                }
              } catch {
                if (forkId) ephemeralForkBuffersRef.current.delete(forkId);
                // fall back to cold headless agy -p
              }
            }
            const recent = state.messages
              .slice(-4)
              .map((m) => `${m.role}: ${m.content.slice(0, 260)}`)
              .join("\n");
            const cold = await runColdBtwQuestion(arg, recent);
            dispatch({
              type: "PUSH_SYSTEM_NOTICE",
              text: `[BTW] ${cold.answer}`,
            });
          })();
          return;
        }
        if (lower === "/plan") {
          if (!arg) {
            showToast("Usage: /plan <task to plan>", "info");
            return;
          }
          const hasPlanMode = state.modes.some((m) => m.id === "plan");
          if (hasPlanMode && state.currentModeId !== "plan") {
            await selectMode("plan");
          }
          const built = buildPlanWorkflowPrompt(arg, cwd);
          showToast(`Plan mode engaged · target ${built.planPath}`, "info");
          text = built.prompt;
        } else if (lower === "/init") {
          showToast("Generating concise verified AGENTS.md…", "info");
          text = buildInitWorkflowPrompt(cwd);
        } else if (lower === "/review") {
          showToast("Running headless /review over git diff…", "info");
          void runHeadlessReview({
            cwd,
            arg,
            currentModelId: state.currentModelId,
            models: state.models,
          }).then((res) => {
            dispatch({
              type: "PUSH_SYSTEM_NOTICE",
              text: `[REVIEW · ${res.reviewerModel}]\n${res.output}`,
            });
            showToast(
              res.ok ? `Review complete (${res.reviewerModel})` : "Review finished with warning",
              res.ok ? "success" : "warning",
            );
          });
          return;
        } else if (lower === "/bg") {
          if (!arg || arg === "list") {
            const jobs = bgJobsRef.current.list();
            if (jobs.length === 0) {
              showToast("No background jobs. Run `/bg <shell command>` to start one.", "info");
            } else {
              const summary = jobs
                .map(
                  (j) =>
                    `${j.id} [${j.status}${j.exitCode !== undefined ? ` exit=${j.exitCode}` : ""}] pid=${j.pid} · ${j.command}${j.tailLines.length > 0 ? `\n  ↳ ${j.tailLines[j.tailLines.length - 1]}` : ""}`,
                )
                .join("\n");
              dispatch({ type: "PUSH_SYSTEM_NOTICE", text: `Background Jobs:\n${summary}` });
            }
            return;
          }
          if (arg.startsWith("stop ")) {
            const targetId = arg.slice(5).trim();
            const ok = bgJobsRef.current.stop(targetId);
            showToast(ok ? `Stopped ${targetId}` : `No running job '${targetId}'`, ok ? "success" : "warning");
            return;
          }
          const job = bgJobsRef.current.start(arg, cwd, (finished) => {
            showToast(
              `${finished.id} ${finished.status} (exit=${finished.exitCode ?? "?"}): ${finished.command.slice(0, 42)}`,
              finished.status === "done" ? "success" : "warning",
            );
          });
          showToast(`Started ${job.id} (pid ${job.pid}): ${arg.slice(0, 48)}`, "info");
          return;
        }
        if (lower === "/help") {
          dispatch({ type: "TOGGLE_PALETTE", open: true });
          return;
        }
        if (lower === "/logs") {
          dispatch({ type: "SET_OVERLAY", overlay: "diagnostics" });
          return;
        }
        if (lower === "/copy") {
          handleCopyCommand(arg);
          return;
        }
        if (lower === "/mouse") {
          try {
            const next = !renderer.useMouse;
            renderer.useMouse = next;
            showToast(
              next
                ? "TUI mouse mode ON (clickable panels & auto-copy drag)"
                : "TUI mouse mode OFF — native OS terminal highlight & Cmd+C active",
              "info",
            );
          } catch {
            showToast("Could not toggle mouse mode in this terminal", "warning");
          }
          return;
        }
        if (lower === "/remote") {
          dispatch({ type: "SET_OVERLAY", overlay: "remote" });
          return;
        }
        if (lower === "/pause") {
          const modeArg = arg.trim().toLowerCase();
          const current = isEstopActive();
          const next =
            modeArg === "on" || modeArg === "1" || modeArg === "true"
              ? true
              : modeArg === "off" || modeArg === "0" || modeArg === "false"
                ? false
                : !current;
          setEstopState(next, "Toggled via /pause in aeolus");
          showToast(
            next
              ? "🛑 Global ESTOP PAUSED — prompts & remote approvals halted (/pause off to resume)"
              : "▶ Global ESTOP cleared — Antigravity resumed",
            next ? "warning" : "success",
          );
          return;
        }
        if (lower === "/setup") {
          const tokens = arg
            .split(/\s+/)
            .map((t) => t.trim().toLowerCase())
            .filter(Boolean);
          const nextOpts: { mode?: SetupMode; section?: SetupSectionId; reset?: boolean } = {
            mode: "reconfigure",
          };
          for (const tok of tokens) {
            if (tok === "--quick" || tok === "quick") nextOpts.mode = "quick";
            else if (tok === "--express" || tok === "express") nextOpts.mode = "express";
            else if (tok === "--full" || tok === "full") nextOpts.mode = "full";
            else if (tok === "--minimal" || tok === "minimal") nextOpts.mode = "minimal";
            else if (tok === "--reset" || tok === "reset") nextOpts.reset = true;
            else if (isSetupSectionId(tok)) nextOpts.section = tok;
          }
          setSetupLaunchOpts(nextOpts);
          dispatch({ type: "SET_OVERLAY", overlay: "setup" });
          return;
        }
        if (lower === "/pivot") {
          await handleSmartPivot(arg || undefined);
          return;
        }
        if (lower === "/pin") {
          const nums = arg
            .split(/\s+/)
            .map((s) => Number.parseFloat(s.replace(/k$/i, "")))
            .filter((n) => Number.isFinite(n) && n > 0);
          if (nums.length === 0) {
            showToast(
              `Current Context Pin: soft ${fmtTokens(state.tokenGuard.softContextPinTokens)} / hard ${fmtTokens(state.tokenGuard.hardContextPinTokens)} — use /pin <softK> [hardK]`,
              "info",
            );
          } else {
            const updated = updateContextPin(nums[0], nums[1]);
            dispatch({ type: "SET_TOKEN_GUARD", config: updated });
            showToast(
              `Context Pin synced: soft ${fmtTokens(updated.softContextPinTokens)} / hard ${fmtTokens(updated.hardContextPinTokens)}`,
              "success",
            );
          }
          return;
        }
        if (lower === "/effort") {
          const candidate = arg.toLowerCase() as ReasoningEffort;
          if (VALID_EFFORTS.includes(candidate)) {
            setEffort(candidate);
          } else {
            showToast(
              `Effort: ${state.effort} (options: ${VALID_EFFORTS.join(" | ")})`,
              "info",
            );
          }
          return;
        }
        if (lower === "/eikon" || lower === "/eikons") {
          if (!arg) {
            dispatch({ type: "SET_TAB", tab: "eikons" });
          } else if (arg === "auto" || arg === "unpin") {
            pinEikon(null);
          } else {
            const found = loadEikonAsset(arg, state.eikonPreset);
            if (found) {
              pinEikon(found.id);
            } else {
              showToast(`No .eikon matching '${arg}'. Press Alt+6 for Eikon Studio.`, "warning");
            }
          }
          return;
        }
        if (lower === "/preset") {
          if (arg === "braille" || arg === "d30") {
            setEikonPreset(arg);
          } else {
            toggleEikonPreset();
          }
          return;
        }
        if (lower === "/morph") {
          toggleAutoMorph();
          return;
        }
        if (lower === "/theme") {
          if (!arg || arg === "list") {
            const list = getAllThemes()
              .map((t) => `${t.id === theme.id ? "●" : "○"} ${t.id}`)
              .join("  ");
            dispatch({
              type: "PUSH_SYSTEM_NOTICE",
              text: `Themes: ${list}  (use /theme <id> or press Alt+5)`,
            });
          } else {
            const resolved = resolveTheme(arg);
            selectThemeManual(resolved.id);
          }
          return;
        }
        if (lower === "/model") {
          if (!arg) {
            dispatch({ type: "SET_OVERLAY", overlay: "model_picker" });
          } else {
            const match = state.models.find(
              (m) =>
                m.modelId.toLowerCase().includes(arg.toLowerCase()) ||
                m.name.toLowerCase().includes(arg.toLowerCase()),
            );
            if (match) {
              await selectModel(match.modelId);
            } else {
              showToast(
                `No model matching '${arg}'. Press Ctrl+O for Model Picker.`,
                "warning",
              );
            }
          }
          return;
        }
        if (lower === "/mode") {
          if (!arg) {
            dispatch({ type: "SET_TAB", tab: "config" });
          } else {
            await selectMode(arg);
          }
          return;
        }
        if (lower === "/new" || lower === "/clear") {
          await startNewSession();
          return;
        }
        if (lower === "/fork") {
          await forkSession();
          return;
        }
        if (lower === "/sessions" || lower === "/resume") {
          void refreshSessions();
          dispatch({ type: "SET_TAB", tab: "sessions" });
          return;
        }
        if (lower === "/context") {
          dispatch({ type: "SET_TAB", tab: "context" });
          return;
        }
        if (lower === "/skills" || lower === "/agents" || lower === "/mcp") {
          dispatch({ type: "SET_CUSTOMIZATIONS", customizations: discoverLocalCustomizations(cwd) });
          dispatch({ type: "SET_TAB", tab: "customizations" });
          return;
        }
        if (lower === "/thought") {
          dispatch({ type: "TOGGLE_THOUGHT_CLOUD" });
          saveTuiConfig({ showThoughtCloud: !state.showThoughtCloud });
          showToast(`Thought Cloud ${!state.showThoughtCloud ? "ON" : "hidden"}`, "info");
          return;
        }
        if (lower === "/sidebar") {
          dispatch({ type: "TOGGLE_SIDEBAR" });
          saveTuiConfig({ showSidebar: !state.showSidebar });
          showToast(`Right Rail ${!state.showSidebar ? "ON" : "hidden"}`, "info");
          return;
        }
        if (lower === "/sound") {
          dispatch({ type: "TOGGLE_SOUND" });
          saveTuiConfig({ soundEnabled: !state.soundEnabled });
          showToast(`macOS sound chimes ${!state.soundEnabled ? "ENABLED ♪" : "muted"}`, "info");
          return;
        }
        if (lower === "/focus") {
          const next = !state.focusMode;
          dispatch({ type: "TOGGLE_FOCUS_MODE", value: next });
          showToast(`Focus mode ${next ? "ON (chrome hidden)" : "OFF"}`, "info");
          return;
        }
        if (lower === "/density") {
          const next =
            arg === "compact" || arg === "comfortable"
              ? arg
              : state.density === "compact"
                ? "comfortable"
                : "compact";
          dispatch({ type: "SET_DENSITY", density: next });
          saveTuiConfig({ density: next });
          showToast(`Chat density: ${next}`, "info");
          return;
        }
        if (lower === "/details") {
          const next = !state.showDetails;
          dispatch({ type: "TOGGLE_DETAILS", value: next });
          saveTuiConfig({ detailsExpanded: next });
          showToast(`Tool details ${next ? "EXPANDED" : "compact"}`, "info");
          return;
        }
        if (lower === "/goal") {
          const parsed = parseGoalArgs(arg);
          if (parsed.subcommand === "status") {
            const g = goalContractRef.current;
            dispatch({
              type: "PUSH_SYSTEM_NOTICE",
              text: g
                ? `Goal [${g.status}] (${g.iterations}/${g.maxIterations}): ${g.objective}${g.lastGateResult ? `\nLast gate: ${g.lastGateResult.summary}` : ""}`
                : "No active goal. Start one with `/goal <objective> [--freeze path1,path2] [--verify cmd] [--wait-pid pid]`.",
            });
            return;
          }
          if (parsed.subcommand === "stop" || parsed.subcommand === "clear") {
            if (parsed.subcommand === "clear") {
              saveGoalContract(null);
              dispatch({ type: "SET_GOAL", goal: null });
              showToast("Cleared goal contract", "info");
            } else if (goalContractRef.current) {
              const aborted: GoalContract = {
                ...goalContractRef.current,
                status: "aborted",
                updatedAt: new Date().toISOString(),
              };
              saveGoalContract(aborted);
              dispatch({ type: "SET_GOAL", goal: aborted });
              showToast("Stopped standing goal", "warning");
            }
            return;
          }
          if (parsed.subcommand === "verify") {
            const g = goalContractRef.current;
            if (!g) {
              showToast("No active goal to verify", "warning");
              return;
            }
            dispatch({ type: "SET_GOAL", goal: { ...g, status: "verifying" } });
            const { goal: updated, gate } = await evaluateGoalGates(g);
            saveGoalContract(updated);
            dispatch({ type: "SET_GOAL", goal: updated });
            dispatch({
              type: "PUSH_SYSTEM_NOTICE",
              text: `Goal gate ${gate.ok ? "PASSED" : "FAILED"}: ${gate.summary}`,
            });
            return;
          }
          if (!parsed.objective) {
            showToast("Usage: /goal <objective> [--freeze f1,f2] [--verify cmd] [--wait-pid pid]", "warning");
            return;
          }
          try {
            const contract = createGoalContract(state.cwd, parsed);
            saveGoalContract(contract);
            dispatch({ type: "SET_GOAL", goal: contract });
            showToast(
              `Goal armed (${contract.frozenFiles.length} frozen, max ${contract.maxIterations} iter)`,
              "success",
            );
            if (contract.status === "active" && clientRef.current && state.sessionId) {
              const promptText = buildGoalPrompt(contract);
              const nextGoal: GoalContract = { ...contract, iterations: 1, updatedAt: new Date().toISOString() };
              saveGoalContract(nextGoal);
              dispatch({ type: "SET_GOAL", goal: nextGoal });
              void handleSubmitPrompt(promptText);
            }
          } catch (err) {
            showToast(`Goal error: ${err instanceof Error ? err.message : String(err)}`, "error");
          }
          return;
        }
        if (lower === "/loop") {
          const parsed = parseLoopArgs(arg);
          if (parsed.subcommand === "status") {
            const l = loopStateRef.current;
            dispatch({
              type: "PUSH_SYSTEM_NOTICE",
              text: l
                ? `Loop [${l.status}] tick ${l.tick}/${l.maxTicks}: ${l.prompt} (${l.lastOutcome})`
                : "No active loop. Start one with `/loop <prompt> [--max 10] [--base 5s] [--max-delay 5m]`.",
            });
            return;
          }
          if (parsed.subcommand === "stop" || parsed.subcommand === "pause") {
            if (loopTimerRef.current) {
              clearTimeout(loopTimerRef.current);
              loopTimerRef.current = null;
            }
            if (loopStateRef.current) {
              dispatch({
                type: "SET_LOOP",
                loop: { ...loopStateRef.current, status: "stopped", nextTickAt: null, lastOutcome: "Stopped by user" },
              });
              showToast("Autonomous loop stopped", "info");
            }
            return;
          }
          if (parsed.subcommand === "resume") {
            const cur = loopStateRef.current;
            if (!cur) {
              showToast("No loop to resume", "warning");
              return;
            }
            if (isEstopActive()) {
              showToast("ESTOP is active — run /pause off first", "error");
              return;
            }
            const resumed: LoopState = { ...cur, status: "running", tick: cur.tick + 1, nextTickAt: null };
            dispatch({ type: "SET_LOOP", loop: resumed });
            void handleSubmitPrompt(buildLoopTickPrompt(cur));
            return;
          }
          if (!parsed.prompt) {
            showToast("Usage: /loop <prompt> [--max 10] [--base 5s] [--max-delay 5m]", "warning");
            return;
          }
          if (isEstopActive()) {
            showToast("ESTOP is active — clear /pause before starting /loop", "error");
            return;
          }
          if (loopTimerRef.current) {
            clearTimeout(loopTimerRef.current);
            loopTimerRef.current = null;
          }
          const created = createLoopState(parsed);
          const firstTick: LoopState = { ...created, tick: 1 };
          dispatch({ type: "SET_LOOP", loop: firstTick });
          showToast(`Loop started (max ${created.maxTicks} ticks, sentinel ${created.sentinel})`, "success");
          void handleSubmitPrompt(buildLoopTickPrompt(created));
          return;
        }
        if (lower === "/search") {
          setSearchInitialQuery(arg);
          const db = new SessionIndexDb();
          try {
            db.syncAllSources();
            if (state.sessionId && messagesRef.current.length > 0) {
              db.upsertLiveSession({
                sessionId: state.sessionId,
                title: state.sessionTitle || state.sessionId,
                cwd: state.cwd,
                model: state.currentModelId,
                messages: messagesRef.current,
              });
            }
          } finally {
            db.close();
          }
          dispatch({ type: "SET_OVERLAY", overlay: "search" });
          return;
        }
        if (lower === "/insights") {
          refreshInsights(true);
          dispatch({ type: "SET_OVERLAY", overlay: "insights" });
          return;
        }
        if (lower === "/save") {
          const parts = arg.split(/\s+/).filter(Boolean);
          const fmtArg = (parts[0] ?? "md").toLowerCase();
          const format: "md" | "json" | "html" =
            fmtArg === "json" || fmtArg === "html" || fmtArg === "md" ? fmtArg : "md";
          const outPath =
            fmtArg === "json" || fmtArg === "html" || fmtArg === "md" ? parts[1] : parts[0];
          const res = exportSessionTranscript({
            sessionId: state.sessionId || "local",
            title: state.sessionTitle || "aeolus session",
            cwd: state.cwd,
            model: state.currentModelId || "default",
            mode: state.currentModeId || "default",
            messages: messagesRef.current,
            usage: state.contextUsage.turnUsage,
            format,
            outPath,
          });
          showToast(
            `Saved ${res.format.toUpperCase()} (${res.messageCount} msgs, ${res.redactions} redacted) → ${basename(res.path)}`,
            "success",
          );
          dispatch({ type: "PUSH_SYSTEM_NOTICE", text: `Exported session to ${res.path}` });
          return;
        }
        if (lower === "/refine") {
          const subId = `refine_${Date.now().toString(36)}`;
          dispatch({
            type: "UPSERT_SUBAGENT",
            subagent: {
              id: subId,
              kind: "refine",
              label: arg ? `Refine: ${arg}` : "Background session refinement",
              status: "running",
              startedAt: Date.now(),
            },
          });
          showToast("Running /refine background review…", "info");
          void (async () => {
            try {
              let rawOut = "";
              if (clientRef.current && state.sessionId) {
                try {
                  const forked = await clientRef.current.forkSession(state.sessionId, state.cwd);
                  ephemeralForkBuffersRef.current.set(forked.sessionId, "");
                  try {
                    await clientRef.current.prompt(
                      forked.sessionId,
                      buildRefinePrompt(messagesRef.current, arg || undefined),
                    );
                    rawOut = ephemeralForkBuffersRef.current.get(forked.sessionId) ?? "";
                  } finally {
                    ephemeralForkBuffersRef.current.delete(forked.sessionId);
                  }
                } catch {
                  rawOut = "";
                }
              }
              const res = rawOut.trim()
                ? stageRefineProposals(rawOut)
                : await runHeadlessRefine({
                    messages: messagesRef.current,
                    cwd: state.cwd,
                    focus: arg || undefined,
                  });
              dispatch({
                type: "UPSERT_SUBAGENT",
                subagent: {
                  id: subId,
                  kind: "refine",
                  label: arg ? `Refine: ${arg}` : "Background session refinement",
                  status: "completed",
                  startedAt: Date.now(),
                  finishedAt: Date.now(),
                  summary: `Staged ${res.stagedWrites.length} proposal(s)`,
                },
              });
              dispatch({
                type: "PUSH_SYSTEM_NOTICE",
                text: `✦ /refine complete: ${res.rawSummary}\nStaged ${res.stagedWrites.length} pending write(s) (${res.memoryBullets.length} memory bullet(s), ${res.skillDrafts.length} skill draft(s)). Open /pending to review & approve.`,
              });
              showToast(`Refined: ${res.stagedWrites.length} staged write(s) in /pending`, "success");
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              dispatch({
                type: "UPSERT_SUBAGENT",
                subagent: {
                  id: subId,
                  kind: "refine",
                  label: "Background session refinement",
                  status: "failed",
                  startedAt: Date.now(),
                  finishedAt: Date.now(),
                  summary: msg.slice(0, 60),
                },
              });
              showToast(`/refine failed: ${msg}`, "error");
            }
          })();
          return;
        }
        if (lower === "/skills" || lower === "/curator") {
          const sub = arg.toLowerCase();
          const inv = refreshCurator();
          if (lower === "/skills" && (sub === "audit" || sub === "lint")) {
            const lines = inv.skills.map((s) =>
              sub === "audit"
                ? `[${s.audit.grade}] ${s.name} (${s.audit.findings.length} finding(s))`
                : `[${s.lint.ok ? "OK" : "ERR"}] ${s.name} (~${s.lint.estimatedTokens}t, ${s.lint.issues.length} issue(s))`,
            );
            dispatch({
              type: "PUSH_SYSTEM_NOTICE",
              text:
                lines.length > 0
                  ? `Skills ${sub} (${inv.skills.length} skill(s)):\n${lines.join("\n")}`
                  : "No installed skills found.",
            });
            return;
          }
          dispatch({ type: "SET_OVERLAY", overlay: "curator" });
          return;
        }
        if (lower === "/agents") {
          if (arg.toLowerCase() === "stop-all" || arg.toLowerCase() === "stop") {
            await handleStopAllFanOut();
            return;
          }
          refreshSchedules();
          dispatch({ type: "SET_OVERLAY", overlay: "agents" });
          return;
        }
        if (lower === "/tab") {
          const parts = arg.split(/\s+/).filter(Boolean);
          const sub = (parts[0] ?? "list").toLowerCase();
          if (sub === "list") {
            const lines = state.workspaceTabs.map(
              (t, i) => `${i + 1}. ${t.id === state.activeWorkspaceTabId ? "●" : "○"} ${t.label} (${t.cwd})`,
            );
            dispatch({ type: "PUSH_SYSTEM_NOTICE", text: `Workspace Tabs:\n${lines.join("\n")}` });
            return;
          }
          if (sub === "new") {
            const targetCwd = parts[1] ? join(state.cwd, parts[1]) : state.cwd;
            let newSid: string | null = null;
            if (clientRef.current) {
              try {
                const res = await clientRef.current.newSession(targetCwd);
                newSid = res.sessionId;
              } catch {
                // offline or unavailable
              }
            }
            const snap = createWorkspaceTabSnapshot({
              cwd: targetCwd,
              sessionId: newSid,
              currentModelId: state.currentModelId,
              currentModeId: state.currentModeId,
            });
            dispatch({ type: "ADD_WORKSPACE_TAB", tab: snap, activate: true });
            showToast(`Opened workspace tab: ${snap.label}`, "success");
            return;
          }
          if (sub === "close") {
            dispatch({ type: "CLOSE_WORKSPACE_TAB", tabId: state.activeWorkspaceTabId });
            showToast("Closed active workspace tab", "info");
            return;
          }
          const idx = Number.parseInt(sub, 10) - 1;
          if (Number.isInteger(idx) && state.workspaceTabs[idx]) {
            const target = state.workspaceTabs[idx]!;
            dispatch({
              type: "SWITCH_WORKSPACE_TAB",
              tabId: target.id,
              gitBranch: readGitBranchFast(target.cwd),
            });
            showToast(`Switched to workspace tab: ${target.label}`, "info");
          } else {
            showToast("Usage: /tab new [path] | list | <n> | close", "warning");
          }
          return;
        }
        if (lower === "/schedule") {
          const trimmed = arg.trim();
          const sub = trimmed.split(/\s+/)[0]?.toLowerCase() ?? "list";
          if (!trimmed || sub === "list") {
            const list = refreshSchedules();
            dispatch({
              type: "PUSH_SYSTEM_NOTICE",
              text:
                list.length === 0
                  ? 'No schedules. Add one with `/schedule add "*/30 * * * *" Check git status`.'
                  : list
                      .map((j) => `${j.id} [${j.enabled ? "ON" : "OFF"}] (${j.cron}) ${j.name} — ${j.lastStatus}`)
                      .join("\n"),
            });
            return;
          }
          if (sub === "add") {
            const m = trimmed.match(/^add\s+["']([^"']+)["']\s+([\s\S]+)$/i);
            if (!m) {
              showToast('Usage: /schedule add "*/30 * * * *" <prompt>', "warning");
              return;
            }
            try {
              const job = addSchedule({
                name: m[2]!.trim().slice(0, 32),
                cron: m[1]!.trim(),
                prompt: m[2]!.trim(),
                cwd: state.cwd,
              });
              refreshSchedules();
              showToast(`Scheduled ${job.id} (${job.cron})`, "success");
            } catch (err) {
              showToast(err instanceof Error ? err.message : String(err), "error");
            }
            return;
          }
          const rest = trimmed.slice(sub.length).trim();
          if (sub === "rm" || sub === "remove") {
            const ok = removeSchedule(rest);
            refreshSchedules();
            showToast(ok ? `Removed schedule ${rest}` : `Schedule not found: ${rest}`, ok ? "info" : "warning");
            return;
          }
          if (sub === "toggle") {
            const updated = toggleSchedule(rest);
            refreshSchedules();
            showToast(
              updated ? `${updated.name} is now ${updated.enabled ? "ON" : "OFF"}` : `Not found: ${rest}`,
              updated ? "info" : "warning",
            );
            return;
          }
          if (sub === "run") {
            const job = loadSchedules().find((j) => j.id === rest || j.name === rest);
            if (!job) {
              showToast(`Schedule not found: ${rest}`, "warning");
              return;
            }
            showToast(`Running schedule ${job.name}…`, "info");
            void runScheduledAutomation(job).then((res) => {
              refreshSchedules();
              dispatch({
                type: "PUSH_SYSTEM_NOTICE",
                text: `Schedule ${job.name} [${res.job.lastStatus}]: ${res.output.slice(0, 500)}`,
              });
            });
            return;
          }
          refreshSchedules();
          dispatch({ type: "SET_OVERLAY", overlay: "agents" });
          return;
        }
        if (lower === "/kanban") {
          const trimmed = arg.trim();
          if (!trimmed) {
            refreshKanban();
            dispatch({ type: "SET_OVERLAY", overlay: "kanban" });
            return;
          }
          const parts = trimmed.split(/\s+/);
          const sub = parts[0]!.toLowerCase();
          const store = new KanbanStore();
          try {
            if (sub === "add") {
              const title = trimmed.slice(3).trim().replace(/^["']|["']$/g, "");
              if (!title) {
                showToast("Usage: /kanban add <title>", "warning");
                return;
              }
              const task = store.createTask({ title, cwd: state.cwd });
              showToast(`Kanban task created: ${task.id}`, "success");
            } else if (sub === "dep" && parts[1] && parts[2]) {
              store.addDependency(parts[1], parts[2]);
              showToast(`Linked ${parts[1]} ← ${parts[2]}`, "success");
            } else if (sub === "move" && parts[1] && parts[2]) {
              store.updateStatus(parts[1], parts[2] as KanbanStatus);
              showToast(`Moved ${parts[1]} → ${parts[2]}`, "info");
            } else if (sub === "rm" && parts[1]) {
              store.deleteTask(parts[1]);
              showToast(`Deleted task ${parts[1]}`, "info");
            } else if (sub === "ready") {
              const ready = store.getReadyTasks();
              dispatch({
                type: "PUSH_SYSTEM_NOTICE",
                text:
                  ready.length === 0
                    ? "No ready Kanban tasks."
                    : `Ready tasks:\n${ready.map((t) => `- ${t.id}: ${t.title}`).join("\n")}`,
              });
              return;
            }
          } catch (err) {
            showToast(err instanceof Error ? err.message : String(err), "error");
            return;
          } finally {
            store.close();
          }
          refreshKanban();
          dispatch({ type: "SET_OVERLAY", overlay: "kanban" });
          return;
        }
        if (lower === "/wake") {
          const wantOn =
            arg === "on" ? true : arg === "off" ? false : !wakeLockRef.current.active;
          if (wantOn) {
            const res = wakeLockRef.current.start();
            if (res.ok) {
              dispatch({ type: "SET_WAKE_ACTIVE", active: true });
              showToast("☕ Wake lock active (caffeinate -i)", "success");
            } else {
              showToast(`Wake lock unavailable: ${res.reason ?? "unsupported"}`, "warning");
            }
          } else {
            wakeLockRef.current.stop();
            dispatch({ type: "SET_WAKE_ACTIVE", active: false });
            showToast("Wake lock released", "info");
          }
          return;
        }
        if (lower === "/diff") {
          dispatch({ type: "SET_OVERLAY", overlay: "diff_drawer" });
          return;
        }
        if (lower === "/prompt") {
          await openExternalEditor();
          return;
        }
        if (lower === "/stash") {
          const sub = arg.toLowerCase();
          if (sub === "list") {
            const items = loadPromptStash();
            dispatch({
              type: "PUSH_SYSTEM_NOTICE",
              text:
                items.length === 0
                  ? "Prompt stash is empty."
                  : `Prompt Stash (${items.length}):\n${items
                      .slice(0, 8)
                      .map((s, idx) => `  [${idx + 1}] ${s.text.replace(/\s+/g, " ").slice(0, 80)}`)
                      .join("\n")}`,
            });
          } else if (sub === "clear") {
            savePromptStash([]);
            setStashCount(0);
            showToast("Cleared prompt stash", "info");
          } else {
            handleStashToggle();
          }
          return;
        }
        if (lower === "/guardian") {
          const modeArg = arg.toLowerCase();
          const next: ApprovalGuardianMode =
            modeArg === "off" || modeArg === "advisory" || modeArg === "smart"
              ? modeArg
              : state.approvalGuardianMode === "off"
                ? "advisory"
                : state.approvalGuardianMode === "advisory"
                  ? "smart"
                  : "off";
          dispatch({ type: "SET_GUARDIAN_MODE", mode: next });
          saveTuiConfig({ approvalGuardianMode: next });
          showToast(`Approval Guardian mode: ${next.toUpperCase()}`, "success");
          return;
        }
        if (lower === "/pending") {
          const parts = arg.split(/\s+/).filter(Boolean);
          const sub = (parts[0] ?? "").toLowerCase();
          if (sub === "approve" && parts[1]) {
            const res = approvePendingWrite(parts[1]);
            showToast(
              res.ok ? `Approved ${parts[1]}` : `Approve failed: ${res.error}`,
              res.ok ? "success" : "error",
            );
          } else if (sub === "reject" && parts[1]) {
            const res = rejectPendingWrite(parts[1]);
            showToast(
              res.ok ? `Rejected ${parts[1]}` : `Reject failed: ${res.error}`,
              res.ok ? "info" : "error",
            );
          } else if (sub === "clear") {
            const n = clearResolvedPendingWrites();
            showToast(`Cleared ${n} resolved pending record(s)`, "info");
          } else {
            const pending = listPendingWrites();
            if (pending.length === 0 && sub === "list") {
              showToast("No staged writes pending approval", "info");
            } else {
              dispatch({ type: "SET_OVERLAY", overlay: "pending_writes" });
            }
          }
          return;
        }
        if (lower === "/verify") {
          showToast(
            arg ? `Running /verify: ${arg}…` : "Running zero-token /verify suite…",
            "info",
          );
          const report = await runVerifySuite(cwd, arg || undefined);
          const lines = report.steps.map(
            (s) =>
              `${s.ok ? "✔" : "✖"} ${s.name} (${s.durationMs}ms)${s.command ? ` — ${s.command}` : ""}\n${s.outputTail}`,
          );
          dispatch({
            type: "PUSH_SYSTEM_NOTICE",
            text: `Verification ${report.ok ? "PASSED" : "FAILED"} (${report.totalDurationMs}ms):\n${lines.join("\n\n")}`,
          });
          showToast(
            report.ok
              ? `✔ /verify passed (${report.totalDurationMs}ms) — ledger updated`
              : `✖ /verify failed`,
            report.ok ? "success" : "error",
          );
          return;
        }
        if (lower === "/rollback") {
          const sub = arg.trim();
          if (!sub || sub === "list") {
            const cps = listCheckpoints(cwd, 10);
            dispatch({
              type: "PUSH_SYSTEM_NOTICE",
              text:
                cps.length === 0
                  ? "No shadow-git checkpoints recorded yet for this workspace."
                  : `Shadow-Git Checkpoints (${cps.length}):\n${cps
                      .map((c, idx) => `  [${idx + 1}] ${c.shortSha} · turn ${c.turnIndex} · ${c.label}`)
                      .join("\n")}\nRun /rollback <index|sha> to restore.`,
            });
          } else {
            const rb = rollbackToCheckpoint(cwd, sub);
            if (rb.ok) {
              showToast(`Restored workspace to checkpoint ${rb.restoredSha}`, "success");
              dispatch({
                type: "PUSH_SYSTEM_NOTICE",
                text: `Rolled back workspace files to shadow-git checkpoint ${rb.restoredSha} (${rb.label}).`,
              });
            } else {
              showToast(rb.error ?? "Rollback failed", "error");
            }
          }
          return;
        }
        if (lower === "/rewind" || lower === "/undo") {
          handleRewindLastTurn();
          return;
        }
        if (lower === "/worktree") {
          const parts = arg.split(/\s+/).filter(Boolean);
          const sub = (parts[0] ?? "list").toLowerCase();
          if (sub === "create" || sub === "add") {
            const created = createWorktree(cwd, parts[1]);
            if (created.ok) {
              showToast(`Worktree ready: ${created.branch}`, "success");
              dispatch({
                type: "PUSH_SYSTEM_NOTICE",
                text: `Created isolated worktree:\n  branch: ${created.branch}\n  path: ${created.path}\nLaunch directly next time with: aeolus -w ${parts[1] ?? ""}`,
              });
            } else {
              showToast(created.error ?? "Worktree create failed", "error");
            }
          } else if (sub === "remove" || sub === "rm") {
            if (!parts[1]) {
              showToast("Usage: /worktree remove <name|path>", "warning");
            } else {
              const removed = removeWorktree(cwd, parts[1], parts.includes("--force"));
              showToast(
                removed.ok ? `Removed worktree ${removed.removedPath}` : (removed.error ?? "Failed"),
                removed.ok ? "success" : "error",
              );
            }
          } else {
            const wts = listWorktrees(cwd);
            dispatch({
              type: "PUSH_SYSTEM_NOTICE",
              text:
                wts.length === 0
                  ? "No git worktrees found (not a git repo)."
                  : `Git Worktrees (${wts.length}):\n${wts
                      .map((w) => `  ${w.isMain ? "★" : "·"} ${w.branch} (${w.head}) — ${w.path}`)
                      .join("\n")}\nUse /worktree create <name> or /worktree remove <name>.`,
            });
          }
          return;
        }
        if (lower === "/steer") {
          if (!arg) {
            showToast("Usage: /steer <new instruction>", "warning");
            return;
          }
          if (state.sessionId && isBusy) {
            clientRef.current?.cancel(state.sessionId);
            dispatch({ type: "CLEAR_QUEUED_PROMPTS" });
            dispatch({ type: "ENQUEUE_PROMPT", text: arg });
            showToast("Interrupting active turn & steering AGY…", "info");
            return;
          }
          text = arg;
        }
      }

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
        setDraft(text);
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

      const client = clientRef.current;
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

      const imagesToSend = attachedImages.map((img) => ({
        mimeType: img.mimeType,
        data: img.base64,
      }));
      if (attachedImages.length > 0) {
        setAttachedImages([]);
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
        dispatch({ type: "TURN_FINISHED", stopReason: res?.stopReason, usage: res?.usage });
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
        const activeGoal = goalContractRef.current;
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

        // Self-paced exponential-backoff /loop tick scheduling
        const activeLoop = loopStateRef.current;
        if (activeLoop && activeLoop.status === "running") {
          const lastAsst = [...messagesRef.current].reverse().find((m) => m.role === "assistant");
          const { nextState, delayMs, reason } = advanceLoopAfterTurn(
            activeLoop,
            lastAsst?.content ?? "",
          );
          dispatch({ type: "SET_LOOP", loop: nextState });
          if (delayMs !== null && nextState.status === "waiting") {
            if (loopTimerRef.current) clearTimeout(loopTimerRef.current);
            loopTimerRef.current = setTimeout(() => {
              const latest = loopStateRef.current;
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
      cwd,
      forkSession,
      handleExit,
      handleSmartPivot,
      pinEikon,
      refreshQuota,
      refreshSessions,
      safeSlashIdx,
      selectMode,
      selectModel,
      selectThemeManual,
      setEffort,
      setEikonPreset,
      showToast,
      slashMatches,
      slashMenuOpen,
      startNewSession,
      state.activity,
      state.effort,
      state.eikonPreset,
      state.models,
      state.sessionId,
      state.showSidebar,
      state.showThoughtCloud,
      state.soundEnabled,
      state.tokenGuard,
      theme.id,
      toggleAutoMorph,
      toggleEikonPreset,
    ],
  );

  const handlePickSlash = useCallback(
    (entry: SlashCommandEntry) => {
      if (entry.requiresArg) {
        setDraft(`${entry.cmd} `);
        setSlashSelectedIdx(0);
        return;
      }
      setSlashDismissed(true);
      void handleSubmitPrompt(entry.cmd);
    },
    [handleSubmitPrompt],
  );

  const handlePermissionRespond = useCallback(
    (optionId: string | null) => {
      const req = state.pendingPermission;
      if (!req) return;
      clientRef.current?.respondPermission(req.rpcId, optionId);
      setGuardianVerdict(null);
      dispatch({ type: "SET_PERMISSION", req: null });
    },
    [state.pendingPermission],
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
    [showToast, state.pendingPermission, state.sessionId],
  );

  const handlePaletteAction = useCallback(
    (actionId: string) => {
      dispatch({ type: "TOGGLE_PALETTE", open: false });
      if (actionId === "overlay:models") {
        dispatch({ type: "SET_OVERLAY", overlay: "model_picker" });
      } else if (actionId === "overlay:sessions") {
        void refreshSessions();
        dispatch({ type: "SET_OVERLAY", overlay: "session_switcher" });
      } else if (actionId === "overlay:setup") {
        setSetupLaunchOpts({ mode: "reconfigure" });
        dispatch({ type: "SET_OVERLAY", overlay: "setup" });
      } else if (actionId === "overlay:remote") {
        dispatch({ type: "SET_OVERLAY", overlay: "remote" });
      } else if (actionId === "overlay:doctor") {
        dispatch({ type: "SET_OVERLAY", overlay: "doctor" });
      } else if (actionId === "overlay:search") {
        void handleSubmitPrompt("/search");
      } else if (actionId === "overlay:insights") {
        refreshInsights(true);
        dispatch({ type: "SET_OVERLAY", overlay: "insights" });
      } else if (actionId === "overlay:curator") {
        refreshCurator();
        dispatch({ type: "SET_OVERLAY", overlay: "curator" });
      } else if (actionId === "overlay:agents") {
        refreshSchedules();
        dispatch({ type: "SET_OVERLAY", overlay: "agents" });
      } else if (actionId === "overlay:kanban") {
        refreshKanban();
        dispatch({ type: "SET_OVERLAY", overlay: "kanban" });
      } else if (actionId === "cmd:refine") {
        void handleSubmitPrompt("/refine");
      } else if (actionId === "cmd:save_md") {
        void handleSubmitPrompt("/save md");
      } else if (actionId === "cmd:handoff") {
        void handleSubmitPrompt("/handoff");
      } else if (actionId === "cmd:review_cross") {
        void handleSubmitPrompt("/review cross");
      } else if (actionId === "overlay:diagnostics") {
        dispatch({ type: "SET_OVERLAY", overlay: "diagnostics" });
      } else if (actionId === "cmd:pivot") {
        void handleSmartPivot();
      } else if (actionId === "cmd:compact") {
        dispatch({ type: "SET_TAB", tab: "chat" });
        void handleSubmitPrompt("/compact");
      } else if (actionId === "cmd:copy") {
        handleCopyCommand("last");
      } else if (actionId === "cmd:copy_code") {
        handleCopyCommand("code");
      } else if (actionId === "toggle:mouse") {
        try {
          const next = !renderer.useMouse;
          renderer.useMouse = next;
          showToast(
            next
              ? "TUI mouse mode ON (clickable panels & auto-copy drag)"
              : "TUI mouse mode OFF — native OS terminal selection active",
            "info",
          );
        } catch {
          showToast("Could not toggle mouse mode", "warning");
        }
      } else if (actionId.startsWith("tab:")) {
        const tab = actionId.slice(4) as CockpitTab;
        if (tab === "sessions") void refreshSessions();
        dispatch({ type: "SET_TAB", tab });
      } else if (actionId.startsWith("theme:")) {
        selectThemeManual(actionId.slice(6));
      } else if (actionId.startsWith("model:")) {
        void selectModel(actionId.slice(6));
      } else if (actionId === "toggle:preset") {
        toggleEikonPreset();
      } else if (actionId === "toggle:morph") {
        toggleAutoMorph();
      } else if (actionId === "cmd:new") {
        void startNewSession();
      } else if (actionId === "cmd:fork") {
        void forkSession();
      } else if (actionId === "toggle:sidebar") {
        dispatch({ type: "TOGGLE_SIDEBAR" });
        saveTuiConfig({ showSidebar: !state.showSidebar });
      } else if (actionId === "toggle:thought") {
        dispatch({ type: "TOGGLE_THOUGHT_CLOUD" });
        saveTuiConfig({ showThoughtCloud: !state.showThoughtCloud });
      } else if (actionId === "toggle:sound") {
        dispatch({ type: "TOGGLE_SOUND" });
        saveTuiConfig({ soundEnabled: !state.soundEnabled });
      } else if (actionId === "cmd:quit") {
        handleExit();
      }
    },
    [
      forkSession,
      handleExit,
      handleSmartPivot,
      handleSubmitPrompt,
      refreshSessions,
      selectModel,
      selectThemeManual,
      startNewSession,
      state.showSidebar,
      state.showThoughtCloud,
      state.soundEnabled,
      toggleAutoMorph,
      toggleEikonPreset,
    ],
  );

  // Centralized Focus-Layer Keyboard Router (eliminates modal shortcut leakage!)
  useKeyboard((key) => {
    // Explicit Copy: Cmd+C or Ctrl+Shift+C copies active selection (or last assistant response)
    if (
      (key.super && key.name === "c") ||
      (key.ctrl && key.shift && key.name === "c")
    ) {
      const sel = renderer.getSelection()?.getSelectedText().trim() ?? "";
      if (sel) {
        copyPayload(sel, "selection", false);
        renderer.clearSelection();
      } else {
        handleCopyCommand("last");
      }
      return;
    }

    if (key.ctrl && key.name === "c") {
      // Smart Ctrl+C: copy active selection instead of quitting!
      const sel = renderer.getSelection()?.getSelectedText().trim() ?? "";
      if (sel) {
        copyPayload(sel, "selection", false);
        renderer.clearSelection();
        return;
      }
      if (
        state.activity === "thinking" ||
        state.activity === "working" ||
        state.activity === "tool_use"
      ) {
        if (state.sessionId) clientRef.current?.cancel(state.sessionId);
        return;
      }
      handleExit();
      return;
    }

    // Explicit Paste into Chat composer: Cmd+V, Ctrl+V, or Ctrl+Shift+V (native pbpaste + image paste)
    if (
      !isModalLayer(focusLayer) &&
      state.activeTab === "chat" &&
      ((key.super && key.name === "v") || (key.ctrl && key.name === "v"))
    ) {
      const clip = readTextFromClipboard();
      if (clip.ok && clip.text) {
        pasteRawIntoDraft(clip.text);
      } else {
        const img = readClipboardImage();
        if (img) {
          setAttachedImages((prev) => [...prev, img]);
          showToast(`Attached clipboard ${img.label}`, "success");
        } else {
          showToast("Clipboard is empty or unreadable", "info");
        }
      }
      return;
    }

    // Toggle palette closed even while palette layer is active
    if (focusLayer === "palette" && key.ctrl && key.name === "k") {
      dispatch({ type: "TOGGLE_PALETTE", open: false });
      return;
    }

    // Modals & overlays completely absorb all other keys (their own handlers own Escape/navigation)
    if (isModalLayer(focusLayer)) return;

    if (key.ctrl && key.name === "k") {
      dispatch({ type: "TOGGLE_PALETTE", open: true });
      return;
    }
    if (key.ctrl && key.name === "o") {
      dispatch({ type: "SET_OVERLAY", overlay: "model_picker" });
      return;
    }
    if (key.ctrl && key.name === "x") {
      void refreshSessions();
      dispatch({ type: "SET_OVERLAY", overlay: "session_switcher" });
      return;
    }
    if ((key.meta || key.option) && key.name === "l") {
      dispatch({ type: "SET_OVERLAY", overlay: "diagnostics" });
      return;
    }
    if (key.ctrl && key.name === "t") {
      dispatch({ type: "TOGGLE_THOUGHT_CLOUD" });
      saveTuiConfig({ showThoughtCloud: !state.showThoughtCloud });
      showToast(`Thought Cloud ${!state.showThoughtCloud ? "ON" : "hidden"}`, "info");
      return;
    }
    if (key.ctrl && key.name === "b") {
      dispatch({ type: "TOGGLE_SIDEBAR" });
      saveTuiConfig({ showSidebar: !state.showSidebar });
      return;
    }
    if (state.activeTab === "chat" && key.ctrl && key.name === "s") {
      handleStashToggle();
      return;
    }
    if (state.activeTab === "chat" && key.ctrl && key.name === "g") {
      void openExternalEditor();
      return;
    }
    if (state.activeTab === "chat" && key.ctrl && key.name === "p") {
      if (pasteChips.length > 0) {
        setPasteChipsExpanded((v) => !v);
      } else {
        showToast("No paste chips in draft (paste ≥6 lines or ≥360 chars)", "info");
      }
      return;
    }

    const tabMap: Record<string, CockpitTab> = {
      "1": "chat",
      "2": "context",
      "3": "sessions",
      "4": "customizations",
      "5": "config",
      "6": "eikons",
      f1: "chat",
      f2: "context",
      f3: "sessions",
      f4: "customizations",
      f5: "config",
      f6: "eikons",
    };
    if ((key.meta || key.option || key.name.startsWith("f")) && tabMap[key.name]) {
      const nextTab = tabMap[key.name];
      if (nextTab === "sessions") void refreshSessions();
      dispatch({ type: "SET_TAB", tab: nextTab });
      return;
    }

    // Slash menu owns Esc, Up, Down, Tab (even when matches is empty — prevents history wipe!)
    if (focusLayer === "slash") {
      if (key.name === "escape") {
        setSlashDismissed(true);
        return;
      }
      if (key.name === "down") {
        if (slashMatches.length > 0) {
          setSlashSelectedIdx((idx) => (idx + 1) % slashMatches.length);
        }
        return;
      }
      if (key.name === "up") {
        if (slashMatches.length > 0) {
          setSlashSelectedIdx((idx) => (idx - 1 + slashMatches.length) % slashMatches.length);
        }
        return;
      }
      if (key.name === "tab") {
        const picked = slashMatches[safeSlashIdx];
        if (picked) {
          setDraft(picked.insertSpace ? `${picked.cmd} ` : picked.cmd);
          setSlashSelectedIdx(0);
        }
        return;
      }
    }

    // @file autocomplete owns Esc, Up, Down, Tab
    if (!slashMenuOpen && atMenuOpen) {
      if (key.name === "escape") {
        setAtDismissed(true);
        return;
      }
      if (key.name === "down") {
        setAtSelectedIdx((idx) => (idx + 1) % atMatches.length);
        return;
      }
      if (key.name === "up") {
        setAtSelectedIdx((idx) => (idx - 1 + atMatches.length) % atMatches.length);
        return;
      }
      if (key.name === "tab") {
        const picked = atMatches[safeAtIdx];
        if (picked) handlePickAtFile(picked);
        return;
      }
    }

    // Keyboard scroll for Chat stream (PgUp/PgDn / Ctrl+U / Ctrl+D)
    if (focusLayer === "composer") {
      if (key.name === "pageup" || (key.ctrl && key.name === "u")) {
        chatScrollRef.current?.scrollBy(-Math.max(4, Math.floor(height * 0.4)));
        return;
      }
      if (key.name === "pagedown" || (key.ctrl && key.name === "d")) {
        chatScrollRef.current?.scrollBy(Math.max(4, Math.floor(height * 0.4)));
        return;
      }
    }

    if (key.name === "escape") {
      if (
        state.sessionId &&
        (state.activity === "thinking" ||
          state.activity === "working" ||
          state.activity === "tool_use")
      ) {
        clientRef.current?.cancel(state.sessionId);
        return;
      }
      if (state.activeTab !== "chat") {
        dispatch({ type: "SET_TAB", tab: "chat" });
        return;
      }
      // Double-Esc (`Esc Esc`) in idle chat rewinds last turn + shadow-git checkpoint
      const now = Date.now();
      if (now - lastEscPressRef.current <= 550) {
        lastEscPressRef.current = 0;
        handleRewindLastTurn();
      } else {
        lastEscPressRef.current = now;
        if (state.messages.some((m) => m.role === "user")) {
          showToast("Press Esc again to /rewind last turn", "info");
        }
      }
      return;
    }

    // Only cycle inputHistory when composer is single-line so multiline Up/Down moves cursor normally
    if (focusLayer === "composer" && state.inputHistory.length > 0 && !draft.includes("\n")) {
      if (key.name === "up") {
        const nextIdx =
          historyIdx === null
            ? state.inputHistory.length - 1
            : Math.max(0, historyIdx - 1);
        setHistoryIdx(nextIdx);
        setDraft(state.inputHistory[nextIdx] ?? "");
      } else if (key.name === "down" && historyIdx !== null) {
        if (historyIdx >= state.inputHistory.length - 1) {
          setHistoryIdx(null);
          setDraft("");
        } else {
          const nextIdx = historyIdx + 1;
          setHistoryIdx(nextIdx);
          setDraft(state.inputHistory[nextIdx] ?? "");
        }
      }
    }
  });

  // Hide right Eikon rail inside Eikon Studio or Focus Mode
  const showRightSidebar =
    state.showSidebar && !state.focusMode && width >= 108 && state.activeTab !== "eikons";
  const sidebarWidth = showRightSidebar ? (width >= 134 ? 52 : 38) : 0;
  const mainPaneWidth = Math.max(40, width - sidebarWidth);
  const p = theme.palette;

  return (
    <box flexDirection="column" width="100%" height="100%" backgroundColor={p.bg}>
      {!state.focusMode ? (
        <TopBar
          state={state}
          theme={theme}
          width={width}
          onSelectTab={(tab) => {
            if (tab === "sessions") void refreshSessions();
            dispatch({ type: "SET_TAB", tab });
          }}
          onOpenModelPicker={() => dispatch({ type: "SET_OVERLAY", overlay: "model_picker" })}
          onCycleMode={cycleMode}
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
              occluded={modalOpen}
              disableAnimation={isOffline}
              syntaxStyle={syntaxStyle}
              draft={draft}
              inputFocused={!modalOpen}
              slashMenuOpen={slashMenuOpen}
              slashMatches={slashMatches}
              slashSelectedIdx={safeSlashIdx}
              slashTotalCount={slashCatalog.length}
              atMenuOpen={atMenuOpen}
              atMatches={atMatches}
              atSelectedIdx={safeAtIdx}
              pasteChips={pasteChips}
              pasteChipsExpanded={pasteChipsExpanded}
              attachedImages={attachedImages}
              stashCount={stashCount}
              scrollRef={chatScrollRef}
              onDraftChange={handleDraftChange}
              onSubmit={handleSubmitPrompt}
              onPickSlash={handlePickSlash}
              onPickAtFile={handlePickAtFile}
              onSelectTab={(tab) => dispatch({ type: "SET_TAB", tab })}
              onOpenModelPicker={() => dispatch({ type: "SET_OVERLAY", overlay: "model_picker" })}
              onOpenSessionSwitcher={() => {
                void refreshSessions();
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
              onPivot={() => void handleSmartPivot()}
            />
          ) : state.activeTab === "sessions" ? (
            <SessionsView
              state={state}
              theme={theme}
              width={mainPaneWidth}
              focused={!modalOpen}
              onResume={resumeSession}
              onFork={(s) => void forkSession(s.sessionId, s.cwd)}
              onNewSession={() => void startNewSession()}
              onRefresh={() => void refreshSessions()}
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
                setDraft(`/${name} `);
              }}
              onToggleMcp={(name, disabled) => void toggleMcpServer(name, disabled)}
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
              activeAcpCommand={activeAcpCommand}
              localCloudflareTunnels={localCloudflareTunnels}
              mouseCapture={mouseCaptureEnabled}
              onSelectTheme={selectThemeManual}
              onSelectModel={(m) => {
                setTuiConfig(saveTuiConfig({ defaultModel: m }));
                void selectModel(m);
              }}
              onSelectMode={(m) => {
                if (m === "default" || m === "accept-edits" || m === "auto" || m === "plan") {
                  setTuiConfig(saveTuiConfig({ defaultMode: m }));
                }
                void selectMode(m);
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
          <Sidebar
            state={state}
            theme={theme}
            eikonAsset={activeEikonAsset}
            terminalWidth={width}
            terminalHeight={height}
            occluded={modalOpen}
            disableAnimation={isOffline}
            onSelectTab={(tab) => {
              if (tab === "sessions") void refreshSessions();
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
          if (tab === "sessions") void refreshSessions();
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

      {state.pendingPermission ? (
        <PermissionModal
          request={state.pendingPermission}
          theme={theme}
          syntaxStyle={syntaxStyle}
          terminalWidth={width}
          guardianVerdict={guardianVerdict}
          onRespond={handlePermissionRespond}
          onSteer={handlePermissionSteer}
        />
      ) : null}

      {state.showCommandPalette && !state.pendingPermission ? (
        <CommandPalette
          state={state}
          theme={theme}
          terminalWidth={width}
          onExecute={handlePaletteAction}
          onClose={() => dispatch({ type: "TOGGLE_PALETTE", open: false })}
        />
      ) : null}

      {state.activeOverlay === "model_picker" && !state.pendingPermission ? (
        <ModelPickerModal
          state={state}
          theme={theme}
          terminalWidth={width}
          onSelectModel={(m) => void selectModel(m)}
          onSetEffort={setEffort}
          onPivot={() => void handleSmartPivot()}
          onClose={() => dispatch({ type: "SET_OVERLAY", overlay: null })}
        />
      ) : null}

      {state.activeOverlay === "session_switcher" && !state.pendingPermission ? (
        <SessionSwitcherModal
          state={state}
          theme={theme}
          terminalWidth={width}
          onNewSession={() => void startNewSession()}
          onResume={(s) => void resumeSession(s)}
          onFork={(s) => void forkSession(s.sessionId, s.cwd)}
          onRefresh={() => void refreshSessions()}
          onClose={() => dispatch({ type: "SET_OVERLAY", overlay: null })}
        />
      ) : null}

      {state.activeOverlay === "diagnostics" && !state.pendingPermission ? (
        <DiagnosticsDrawer
          state={state}
          theme={theme}
          terminalWidth={width}
          onCopyLogs={() => {
            const payload = state.stderrLogs.join("\n");
            copyPayload(payload, `${state.stderrLogs.length} log lines`, true);
          }}
          onClose={() => dispatch({ type: "SET_OVERLAY", overlay: null })}
        />
      ) : null}

      {state.activeOverlay === "doctor" && !state.pendingPermission ? (
        <DoctorModal
          cwd={cwd}
          theme={theme}
          terminalWidth={width}
          onCopyReport={(reportText) => {
            copyPayload(reportText, "/doctor report", true);
          }}
          onClose={() => dispatch({ type: "SET_OVERLAY", overlay: null })}
        />
      ) : null}

      {state.activeOverlay === "diff_drawer" && !state.pendingPermission ? (
        <DiffDrawer
          cwd={cwd}
          theme={theme}
          syntaxStyle={syntaxStyle}
          terminalWidth={width}
          terminalHeight={height}
          onClose={() => dispatch({ type: "SET_OVERLAY", overlay: null })}
        />
      ) : null}

      {state.activeOverlay === "pending_writes" && !state.pendingPermission ? (
        <PendingWritesModal
          theme={theme}
          terminalWidth={width}
          onResolved={(action, rec) => {
            showToast(
              action === "approved"
                ? `Approved & wrote ${rec.targetPath}`
                : `Rejected staged write ${rec.id}`,
              action === "approved" ? "success" : "info",
            );
          }}
          onClose={() => dispatch({ type: "SET_OVERLAY", overlay: null })}
        />
      ) : null}

      {state.activeOverlay === "remote" && !state.pendingPermission ? (
        <RemoteControlModal
          cwd={cwd}
          theme={theme}
          terminalWidth={width}
          onCopyCommand={(cmd, label) => {
            copyPayload(cmd, label, false);
          }}
          onClose={() => dispatch({ type: "SET_OVERLAY", overlay: null })}
        />
      ) : null}

      {state.activeOverlay === "search" && !state.pendingPermission ? (
        <SearchModal
          theme={theme}
          terminalWidth={width}
          initialQuery={searchInitialQuery}
          onSearch={(q: string, src: TranscriptSource | "all") => {
            const db = new SessionIndexDb();
            try {
              return db.search(q, { source: src, limit: 30 });
            } finally {
              db.close();
            }
          }}
          onReindex={() => {
            const db = new SessionIndexDb();
            try {
              const rep = db.syncAllSources();
              return `Synced ${rep.totalSessions} sess (${rep.indexedFiles} new)`;
            } finally {
              db.close();
            }
          }}
          onOpenHit={(hit: SearchHit) => {
            dispatch({ type: "SET_OVERLAY", overlay: null });
            dispatch({
              type: "PUSH_SYSTEM_NOTICE",
              text: `[${hit.source}] ${hit.title} (${hit.updatedAt.slice(0, 10)})\nPath: ${hit.sourcePath}\nExcerpt: ${hit.snippet}`,
            });
            showToast(`Loaded search hit: ${hit.title.slice(0, 32)}`, "info");
          }}
          onClose={() => dispatch({ type: "SET_OVERLAY", overlay: null })}
        />
      ) : null}

      {state.activeOverlay === "insights" && !state.pendingPermission && insightsReport ? (
        <InsightsModal
          theme={theme}
          terminalWidth={width}
          report={insightsReport}
          onRefresh={() => {
            refreshInsights(true);
            showToast("Re-synced session insights", "info");
          }}
          onExportMd={() => {
            dispatch({ type: "SET_OVERLAY", overlay: null });
            void handleSubmitPrompt("/save md");
          }}
          onClose={() => dispatch({ type: "SET_OVERLAY", overlay: null })}
        />
      ) : null}

      {state.activeOverlay === "curator" && !state.pendingPermission && curatorInventory ? (
        <CuratorModal
          theme={theme}
          terminalWidth={width}
          inventory={curatorInventory}
          onArchiveSkill={(entry: CuratedSkillEntry) => {
            try {
              const res = archiveSkill(entry.dir);
              refreshCurator();
              showToast(`Archived ${res.name} + .tar.gz backup`, "success");
            } catch (err) {
              showToast(err instanceof Error ? err.message : String(err), "error");
            }
          }}
          onRefresh={() => {
            refreshCurator();
            showToast("Rescanned skills hygiene", "info");
          }}
          onClose={() => dispatch({ type: "SET_OVERLAY", overlay: null })}
        />
      ) : null}

      {state.activeOverlay === "agents" && !state.pendingPermission ? (
        <AgentsDockModal
          theme={theme}
          terminalWidth={width}
          workspaceTabs={state.workspaceTabs}
          activeWorkspaceTabId={state.activeWorkspaceTabId}
          subagents={state.subagents}
          backgroundJobs={bgJobsRef.current.list()}
          schedules={schedulesList}
          onSwitchWorkspaceTab={(tabId) => {
            const target = state.workspaceTabs.find((t) => t.id === tabId);
            if (target) {
              dispatch({
                type: "SWITCH_WORKSPACE_TAB",
                tabId,
                gitBranch: readGitBranchFast(target.cwd),
              });
              showToast(`Switched workspace tab: ${target.label}`, "info");
            }
          }}
          onKillBgJob={(jobId) => {
            bgJobsRef.current.stop(jobId);
            showToast(`Stopped bg job ${jobId}`, "info");
          }}
          onRunScheduleNow={(job) => {
            showToast(`Running schedule ${job.name}…`, "info");
            void runScheduledAutomation(job).then((res) => {
              refreshSchedules();
              showToast(`Schedule ${job.name}: ${res.job.lastStatus}`, res.ok ? "success" : "warning");
            });
          }}
          onToggleSchedule={(jobId) => {
            toggleSchedule(jobId);
            refreshSchedules();
          }}
          onStopAllFanOut={() => {
            void handleStopAllFanOut();
          }}
          onClose={() => dispatch({ type: "SET_OVERLAY", overlay: null })}
        />
      ) : null}

      {state.activeOverlay === "kanban" && !state.pendingPermission ? (
        <KanbanModal
          theme={theme}
          terminalWidth={width}
          tasks={kanbanTasks}
          readyIds={kanbanReadyIds}
          onCycleStatus={(task, next) => {
            const store = new KanbanStore();
            try {
              store.updateStatus(task.id, next);
            } finally {
              store.close();
            }
            refreshKanban();
          }}
          onDispatchTask={(task) => {
            const store = new KanbanStore();
            try {
              store.updateStatus(task.id, "in_progress");
            } finally {
              store.close();
            }
            refreshKanban();
            void handleSubmitPrompt(
              `[Kanban Task ${task.id}] ${task.title}${task.description ? `\n${task.description}` : ""}`,
            );
          }}
          onDeleteTask={(taskId) => {
            const store = new KanbanStore();
            try {
              store.deleteTask(taskId);
            } finally {
              store.close();
            }
            refreshKanban();
          }}
          onClose={() => dispatch({ type: "SET_OVERLAY", overlay: null })}
        />
      ) : null}

      {state.activeOverlay === "setup" && !state.pendingPermission ? (
        <SetupWizard
          cwd={cwd}
          variant="overlay"
          mode={setupLaunchOpts.mode}
          section={setupLaunchOpts.section}
          reset={setupLaunchOpts.reset}
          disableAnimation={isOffline}
          onRequestLogin={async () => {
            try {
              await renderer.suspend();
              const proc = Bun.spawnSync(["agy", "acp", "--login"], {
                stdin: "inherit",
                stdout: "inherit",
                stderr: "inherit",
              });
              await renderer.resume();
              return {
                ok: proc.exitCode === 0,
                message:
                  proc.exitCode === 0
                    ? "agy acp --login completed"
                    : `agy acp --login exited with code ${proc.exitCode}`,
              };
            } catch (err) {
              try {
                await renderer.resume();
              } catch {
                // ignore
              }
              return {
                ok: false,
                message: err instanceof Error ? err.message : String(err),
              };
            }
          }}
          onComplete={(result) => {
            invalidateThemeCache();
            dispatch({
              type: "APPLY_SETUP_CONFIG",
              themeId: result.config.theme,
              autoThemeByModel: result.config.autoThemeByModel,
              eikonPreset: result.config.eikonPreset,
              effort: result.config.effort ?? state.effort,
              tokenGuard: result.tokenGuard,
              customizations: discoverLocalCustomizations(cwd),
            });
            showToast(
              `Setup saved · ${result.config.theme} · pin ${fmtTokens(result.tokenGuard.softContextPinTokens)}/${fmtTokens(result.tokenGuard.hardContextPinTokens)}`,
              "success",
            );
          }}
          onAbort={() => {
            dispatch({ type: "SET_OVERLAY", overlay: null });
            showToast("Setup cancelled — config unchanged", "info");
          }}
        />
      ) : null}
    </box>
  );
}
