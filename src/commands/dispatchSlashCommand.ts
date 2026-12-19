import type { CliRenderer } from "@opentui/core";
import { basename, join } from "node:path";
import type { Dispatch, MutableRefObject } from "react";
import type { AgyAcpClient } from "../acp/client.js";
import { loadEikonAsset } from "../eikon/parser.js";
import { isEstopActive, setEstopState } from "../remote/remoteConfig.js";
import { isSetupSectionId, type SetupMode, type SetupSectionId } from "../setup/cliArgs.js";
import type { AppAction, AppState, ChatMessage, ReasoningEffort } from "../store/appStore.js";
import {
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
} from "../store/autonomy.js";
import { listCheckpoints, rollbackToCheckpoint } from "../store/checkpoints.js";
import {
  loadPromptStash,
  parseDirectShellCommand,
  runLocalShellCommand,
  savePromptStash,
  type WakeLockController,
} from "../store/composerUtils.js";
import {
  AEOLUS_DIR,
  discoverLocalCustomizations,
  loadTuiConfig,
  readGitBranchFast,
  saveTuiConfig,
} from "../store/discovery.js";
import type { ApprovalGuardianMode } from "../store/guardian.js";
import { applyMcpCommand } from "../store/mcpHub.js";
import {
  formatToolHealthReport,
  testAllToolConnectors,
  testToolConnector,
} from "../store/toolHealth.js";
import { applyToolsCommand } from "../store/toolVault.js";
import {
  buildEmbodyPrompt,
  compileSpriteSheet,
  formatEmbodyStatus,
  getEmbodyStatus,
} from "../store/embody.js";
import { isSpriteActivityState } from "../remote/spriteActivity.js";
import {
  installAeolusMcpToolsServer,
  removeAeolusMcpToolsServer,
} from "../store/mcpToolsServer.js";
import { applyVoiceCommand, synthesizeSpeech } from "../store/voice.js";
import { applyBriefingCommand } from "../store/briefing.js";
import { applyRemindCommand } from "../store/reminders.js";
import { applyConnectCommand } from "../store/composio.js";
import { applyProjectCommand } from "../store/projects.js";
import { applyRecallCommand } from "../store/deepRecall.js";
import { applyMissionCommand } from "../store/missions.js";
import { applyJournalCommand } from "../store/journal.js";
import { applyPeopleCommand } from "../store/people.js";
import { applyFlowCommand } from "../store/flows.js";
import { applyQuotaAutopilotCommand } from "../store/quotaAutopilot.js";
import { applyWorkCommand } from "../store/workView.js";
import { applySkillCommand } from "../store/skillInstaller.js";
import { applyWorldCommand } from "../store/worlds.js";
import { applyPackCommand } from "../store/packs.js";
import {
  formatAgentTypeCatalogLine,
  hasAgentType,
  listAgentTypes,
  resolveAgentTypeForDir,
} from "../store/agentTypes.js";
import {
  formatMemoryAuditReport,
  formatMemoryDigest,
  formatMemoryTimeline,
  formatOpenThreadsReport,
  runDreamConsolidation,
  undoLastDreamWrite,
} from "../store/dream.js";
import { formatDoctorFixReport, runDoctorAutoFix } from "../store/doctor.js";
import {
  formatFleetSummary,
  formatSpawnUsage,
  listFleetProfiles,
  setFleetAgentPaused,
  spawnFleetAgent,
} from "../store/fleet.js";
import {
  formatFleetRelayHistory,
  readFleetRelayAudit,
  runFleetRelay,
} from "../store/fleetRelay.js";
import {
  formatCouncilUsage,
  parseCouncilArgs,
  runFleetCouncil,
} from "../store/fleetCouncil.js";
import { applyPresenceCommand } from "../store/proactive.js";
import { applyChemistryCommand } from "../store/chemistry.js";
import { applyGazeCommand } from "../store/ambientGaze.js";
import { applySparksCommand } from "../store/dreamSparks.js";
import { applyWatchCommand, evaluateDueWatchProbes } from "../store/watchProbes.js";
import {
  appendMemoryFact,
  augmentCompactPromptWithAnchors,
  buildIdentitySystemPromptAppend,
  distillSessionFacts,
  readIdentityFileText,
  writeSessionHandoff,
  buildImaginePrompt,
} from "../store/memory.js";
import {
  buildFirstBreathGreeting,
  commitPendingHatch,
  formatHatchFullFiles,
  getLatestPendingHatch,
  getPendingHatch,
  isOnboardingActive,
  readOnboardingState,
  skipOnboarding,
  startConversationalOnboarding,
} from "../store/onboarding.js";
import { getActiveProfile } from "../store/profile.js";
import { resolveAuxiliaryModel } from "../store/quota.js";
import {
  addSchedule,
  createWorkspaceTabSnapshot,
  KanbanStore,
  loadSchedules,
  removeSchedule,
  runScheduledAutomation,
  toggleSchedule,
  type KanbanStatus,
  type ScheduledAutomation,
} from "../store/orchestration.js";
import {
  buildCiFixPrompt,
  buildPrCreatePrompt,
  buildPrReviewPrompt,
  formatCiChecksSummary,
  formatPrListSummary,
  getPrChecksStatus,
  listOpenPullRequests,
} from "../store/ghWorkflows.js";
import { formatLspReport, runLspDiagnostics } from "../store/lspClient.js";
import { maybeStageAutoMemory, searchSemanticMemory } from "../store/semanticMemory.js";
import { parseBatchArgs, sharedWorktreeSwarm } from "../store/worktreeSwarm.js";
import {
  approvePendingWrite,
  clearResolvedPendingWrites,
  listPendingWrites,
  rejectPendingWrite,
} from "../store/pendingWrites.js";
import { redactSecrets } from "../store/redact.js";
import { exportSessionTranscript, SessionIndexDb } from "../store/sessionIndex.js";
import {
  buildRefinePrompt,
  runHeadlessRefine,
  stageRefineProposals,
  type CuratorInventory,
} from "../store/skillsHygiene.js";
import {
  getRetiredCommandHint,
  getSlashBusyPolicy,
  loadSkillBundles,
  type SlashCommandEntry,
} from "../store/slashCommands.js";
import { updateContextPin } from "../store/tokenGuardConfig.js";
import { runVerifySuite } from "../store/verify.js";
import {
  buildInitWorkflowPrompt,
  buildPlanWorkflowPrompt,
  runColdBtwQuestion,
  runHeadlessReview,
  type BackgroundJobRegistry,
} from "../store/workflows.js";
import { createWorktree, listWorktrees, removeWorktree } from "../store/worktree.js";
import { getAllThemes, resolveTheme } from "../themes/builtins.js";
import type { ToastLevel } from "../ui/ToastHost.js";
import { fmtTokens } from "../utils/format.js";

const VALID_EFFORTS: ReasoningEffort[] = ["none", "low", "medium", "high", "xhigh", "max"];

export interface SlashCommandDispatchResult {
  handled: boolean;
  /** Non-empty when a local slash command transforms into a prompt to forward to ACP (e.g. /plan, /init, /steer). */
  forwardPrompt?: string;
}

export interface SlashCommandContext {
  cwd: string;
  state: AppState;
  dispatch: Dispatch<AppAction>;
  themeId: string;
  renderer?: Pick<CliRenderer, "useMouse">;
  slashCatalog: SlashCommandEntry[];
  clientRef: MutableRefObject<Pick<AgyAcpClient, "cancel" | "forkSession" | "prompt" | "newSession"> | null>;
  ephemeralForkBuffersRef: MutableRefObject<Map<string, string>>;
  bgJobsRef: MutableRefObject<BackgroundJobRegistry>;
  wakeLockRef: MutableRefObject<WakeLockController>;
  loopTimerRef: MutableRefObject<ReturnType<typeof setTimeout> | null>;
  goalContractRef: MutableRefObject<GoalContract | null>;
  loopStateRef: MutableRefObject<LoopState | null>;
  messagesRef: MutableRefObject<ChatMessage[]>;
  setSearchInitialQuery: (q: string) => void;
  setArtifactInitialQuery?: (q: string) => void;
  setStashCount: (n: number) => void;
  setSetupLaunchOpts: (opts: { mode?: SetupMode; section?: SetupSectionId; reset?: boolean }) => void;
  showToast: (message: string, level?: ToastLevel) => void;
  submitPrompt: (raw: string) => Promise<void>;
  handleExit: () => void;
  handleCopyCommand: (arg: string) => void;
  handleSmartPivot: (hint?: string) => Promise<void>;
  handleStashToggle: () => void;
  handleRewindLastTurn: (arg?: string) => Promise<void> | void;
  handleStopAllFanOut: () => Promise<void>;
  openExternalEditor: () => Promise<void>;
  selectThemeManual: (id: string) => void;
  selectModel: (modelId: string) => Promise<void>;
  selectMode: (modeId: string) => Promise<void>;
  setEffort: (effort: ReasoningEffort) => void;
  setEikonPreset: (preset: "braille" | "d30") => void;
  toggleEikonPreset: () => void;
  toggleAutoMorph: () => void;
  pinEikon: (id: string | null) => void;
  startNewSession: () => Promise<void>;
  forkSession: (targetId?: string, targetCwd?: string) => Promise<void>;
  refreshSessions: () => Promise<void>;
  refreshInsights: (syncFirst?: boolean) => unknown;
  refreshCurator: () => CuratorInventory;
  refreshKanban: () => unknown;
  refreshSchedules: () => ScheduledAutomation[];
}

/**
 * Pure async dispatcher for direct `!cmd` shell invocations and all local Aeolus slash commands.
 * Extracted from `App.tsx` so slash-command behavior is cohesive and directly unit-testable.
 */
export async function dispatchSlashCommand(
  rawText: string,
  ctx: SlashCommandContext,
): Promise<SlashCommandDispatchResult> {
  const {
    cwd,
    state,
    dispatch,
    themeId,
    renderer,
    slashCatalog,
    clientRef,
    ephemeralForkBuffersRef,
    bgJobsRef,
    wakeLockRef,
    loopTimerRef,
    goalContractRef,
    loopStateRef,
    messagesRef,
    setSearchInitialQuery,
    setStashCount,
    setSetupLaunchOpts,
    showToast,
    submitPrompt,
    handleExit,
    handleCopyCommand,
    handleSmartPivot,
    handleStashToggle,
    handleRewindLastTurn,
    handleStopAllFanOut,
    openExternalEditor,
    selectThemeManual,
    selectModel,
    selectMode,
    setEffort,
    setEikonPreset,
    toggleEikonPreset,
    toggleAutoMorph,
    pinEikon,
    startNewSession,
    forkSession,
    refreshSessions,
    refreshInsights,
    refreshCurator,
    refreshKanban,
    refreshSchedules,
  } = ctx;

  // Direct local shell execution (`!cmd`) — zero LLM tokens
  const directShell = parseDirectShellCommand(rawText);
  if (directShell) {
    showToast(`Running !${directShell.slice(0, 48)}…`, "info");
    const res = await runLocalShellCommand(directShell, cwd);
    dispatch({
      type: "PUSH_SYSTEM_NOTICE",
      text: `$ ${directShell} (exit ${res.exitCode} · ${res.durationMs}ms)\n${res.output || "(no output)"}`,
    });
    return { handled: true };
  }

  if (!rawText.startsWith("/")) {
    return { handled: false };
  }

  const [cmd, ...rest] = rawText.split(/\s+/);
  const arg = rest.join(" ").trim();
  const lower = cmd!.toLowerCase();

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
      return { handled: true };
    }
    if (policy === "interrupt_then_dispatch" && state.sessionId) {
      clientRef.current?.cancel(state.sessionId);
    }
  }

  // Retired / cross-harness alias hints
  const retiredHint = getRetiredCommandHint(lower);
  if (retiredHint) {
    showToast(retiredHint, "info");
    return { handled: true };
  }

  // Skill bundles (`/bundle:<name>` from ~/.gemini/aeolus/bundles.json)
  if (lower.startsWith("/bundle:")) {
    const bundleName = lower.slice("/bundle:".length);
    const bundles = loadSkillBundles();
    const steps = bundles[bundleName];
    if (!steps) {
      showToast(`No skill bundle '${bundleName}' found in ~/.gemini/aeolus/bundles.json`, "warning");
      return { handled: true };
    }
    showToast(`Running bundle '${bundleName}' (${steps.length} step(s))`, "info");
    for (const step of steps) {
      await submitPrompt(step);
    }
    return { handled: true };
  }

  if (lower === "/quit" || lower === "/exit") {
    handleExit();
    return { handled: true };
  }
  if (lower === "/doctor") {
    const trimmed = arg.trim().toLowerCase();
    if (trimmed === "--fix" || trimmed === "fix") {
      showToast("🩺 Running self-healing doctor --fix…", "info");
      const report = await runDoctorAutoFix({ cwd });
      dispatch({ type: "PUSH_SYSTEM_NOTICE", text: formatDoctorFixReport(report) });
      return { handled: true };
    }
    dispatch({ type: "SET_OVERLAY", overlay: "doctor" });
    return { handled: true };
  }
  if (lower === "/project" || lower === "/projects") {
    const effective = lower === "/projects" && !arg.trim() ? "list" : arg;
    const res = applyProjectCommand(effective, { cwd });
    dispatch({ type: "PUSH_SYSTEM_NOTICE", text: res.message });
    if (res.switchTo) {
      showToast(`Project ${res.switchTo.name} — launch with: aeolus --cwd "${res.switchTo.path}"`, "info");
    } else if (res.mutated) {
      showToast("Projects updated", "success");
    }
    return { handled: true };
  }
  if (lower === "/recall") {
    void applyRecallCommand(arg, { cwd }).then((res) => {
      dispatch({ type: "PUSH_SYSTEM_NOTICE", text: res.message });
      if (res.mutated) showToast("Deep Recall updated", "success");
    });
    return { handled: true };
  }
  if (lower === "/mission" || lower === "/missions") {
    const effective = lower === "/missions" && !arg.trim() ? "list" : arg;
    const res = applyMissionCommand(effective, { cwd });
    dispatch({ type: "PUSH_SYSTEM_NOTICE", text: res.message });
    if (res.mutated) showToast("Mission updated", "success");
    return { handled: true };
  }
  if (lower === "/journal") {
    const res = applyJournalCommand(arg);
    dispatch({ type: "PUSH_SYSTEM_NOTICE", text: res.message });
    if (res.mutated) showToast("Journal updated", "success");
    return { handled: true };
  }
  if (lower === "/people") {
    const res = applyPeopleCommand(arg);
    dispatch({ type: "PUSH_SYSTEM_NOTICE", text: res.message });
    if (res.mutated) showToast("People graph updated", "success");
    return { handled: true };
  }
  if (lower === "/flow" || lower === "/flows") {
    const eff = lower === "/flows" && !arg.trim() ? "list" : arg;
    const res = applyFlowCommand(eff);
    dispatch({ type: "PUSH_SYSTEM_NOTICE", text: res.message });
    if (res.mutated) showToast("Flows updated", "success");
    return { handled: true };
  }
  if (lower === "/quota") {
    const res = applyQuotaAutopilotCommand(arg, { quota: state.quota, modelId: state.currentModelId, profile: getActiveProfile() });
    dispatch({ type: "PUSH_SYSTEM_NOTICE", text: res.message });
    if (res.mutated) showToast("Quota autopilot updated", "success");
    return { handled: true };
  }
  if (lower === "/work") {
    const res = applyWorkCommand(arg, {
      actorOwner: "local",
      owner: "local",
      surface: "terminal",
    });
    dispatch({ type: "PUSH_SYSTEM_NOTICE", text: res.message });
    if (res.mutated) showToast("Work updated", "success");
    return { handled: true };
  }
  if (lower === "/hub") {
    dispatch({ type: "SET_OVERLAY", overlay: "hub" });
    return { handled: true };
  }
  if (lower === "/skill") {
    void applySkillCommand(arg, { cwd })
      .then((res) => {
        dispatch({ type: "PUSH_SYSTEM_NOTICE", text: res.message });
        if (res.mutated) showToast("Skills updated", "success");
      })
      .catch((err) => {
        const detail = err instanceof Error ? err.message : String(err);
        dispatch({ type: "PUSH_SYSTEM_NOTICE", text: `Skill command failed: ${detail}` });
        showToast("Skill command failed", "error");
      });
    return { handled: true };
  }
  if (lower === "/world") {
    void applyWorldCommand(arg, { dir: AEOLUS_DIR })
      .then((res) => {
        dispatch({ type: "PUSH_SYSTEM_NOTICE", text: res.message });
        if (!res.ok) showToast("World command failed", "warning");
      })
      .catch((err) => {
        const detail = err instanceof Error ? err.message : String(err);
        dispatch({ type: "PUSH_SYSTEM_NOTICE", text: `World command failed: ${detail}` });
        showToast("World command failed", "error");
      });
    return { handled: true };
  }
  if (lower === "/connect") {
    showToast(arg.trim() ? `Connecting via Composio…` : "Checking Composio apps…", "info");
    void applyConnectCommand(arg).then((res) => {
      dispatch({ type: "PUSH_SYSTEM_NOTICE", text: res.message });
    });
    return { handled: true };
  }
  if (lower === "/remind" || lower === "/reminders") {
    const effective = lower === "/reminders" && !arg.trim() ? "list" : arg;
    const res = applyRemindCommand(effective);
    dispatch({ type: "PUSH_SYSTEM_NOTICE", text: res.message });
    if (res.mutated) showToast("Reminders updated", "success");
    return { handled: true };
  }
  if (lower === "/briefing") {
    void applyBriefingCommand(arg, { cwd }).then((res) => {
      dispatch({ type: "PUSH_SYSTEM_NOTICE", text: res.message });
      if (res.mutated) showToast("Briefing ritual updated", "success");
    });
    return { handled: true };
  }
  if (lower === "/remember") {
    const res = appendMemoryFact(arg);
    showToast(res.message, res.ok ? (res.overBudget ? "warning" : "success") : "info");
    return { handled: true };
  }
  if (lower === "/chemistry") {
    const res = applyChemistryCommand(arg);
    dispatch({ type: "PUSH_SYSTEM_NOTICE", text: res.message });
    return { handled: true };
  }
  if (lower === "/gaze" || lower === "/ambient") {
    const res = applyGazeCommand(arg);
    dispatch({ type: "PUSH_SYSTEM_NOTICE", text: res.message });
    return { handled: true };
  }
  if (lower === "/sparks" || lower === "/spark") {
    const res = applySparksCommand(arg);
    dispatch({ type: "PUSH_SYSTEM_NOTICE", text: res.message });
    return { handled: true };
  }
  if (lower === "/memory" || lower === "/dream") {
    const tokens = arg.trim().split(/\s+/).filter(Boolean);
    const sub = lower === "/dream" ? "dream" : (tokens[0] ?? "show").toLowerCase();
    const rest = tokens.slice(1).join(" ").trim();
    if (sub === "timeline" || sub === "history") {
      const parsedDays = Number.parseInt(rest, 10);
      dispatch({
        type: "PUSH_SYSTEM_NOTICE",
        text: formatMemoryTimeline(undefined, {
          days: Number.isFinite(parsedDays) && parsedDays > 0 ? parsedDays : undefined,
        }),
      });
      return { handled: true };
    }
    if (sub === "digest" || sub === "weekly" || sub === "recap") {
      const parsedDays = Number.parseInt(rest, 10);
      dispatch({
        type: "PUSH_SYSTEM_NOTICE",
        text: formatMemoryDigest(undefined, {
          days: Number.isFinite(parsedDays) && parsedDays > 0 ? parsedDays : undefined,
        }),
      });
      return { handled: true };
    }
    if (sub === "audit" || sub === "log") {
      dispatch({ type: "PUSH_SYSTEM_NOTICE", text: formatMemoryAuditReport() });
      return { handled: true };
    }
    if (sub === "threads" || sub === "arcs") {
      dispatch({ type: "PUSH_SYSTEM_NOTICE", text: formatOpenThreadsReport() });
      return { handled: true };
    }
    if (sub === "undo" || sub === "revert") {
      const res = undoLastDreamWrite();
      showToast(res.message, res.ok ? "success" : "warning");
      return { handled: true };
    }
    if (sub === "remember" || sub === "add") {
      const res = appendMemoryFact(rest);
      showToast(res.message, res.ok ? (res.overBudget ? "warning" : "success") : "info");
      return { handled: true };
    }
    if (sub === "dream") {
      const activeType = resolveAgentTypeForDir(undefined, { cwd }).id;
      showToast("🌙 Consolidating durable facts & open threads…", "info");
      const res = await runDreamConsolidation(state.messages, {
        agentType: activeType,
        trigger: "manual",
        quota: state.quota,
      });
      dispatch({ type: "PUSH_SYSTEM_NOTICE", text: res.message });
      return { handled: true };
    }
    const mem = readIdentityFileText("MEMORY.md");
    dispatch({
      type: "PUSH_SYSTEM_NOTICE",
      text: mem
        ? `${mem.trim()}\n\nCommands: /memory timeline · /memory digest · /memory dream · /memory audit · /memory threads · /memory undo · /remember <fact>`
        : "MEMORY.md is empty. Run /remember <fact> or /memory dream after chatting.",
    });
    return { handled: true };
  }
  if (lower === "/soul") {
    const idSummary = buildIdentitySystemPromptAppend();
    const soul = readIdentityFileText("SOUL.md");
    dispatch({
      type: "PUSH_SYSTEM_NOTICE",
      text: soul
        ? `SOUL.md (~${idSummary.totalTokens} total identity tok across ${idSummary.filesLoaded.map((f) => f.name).join(", ")}):\n${soul.trim()}`
        : "No ~/.gemini/aeolus/SOUL.md found yet. Run `/onboard` (chat hatch) or `/setup identity` to create one.",
    });
    return { handled: true };
  }
  if (lower === "/watch") {
    const outcome = applyWatchCommand(arg, { cwd });
    if (outcome.runTarget) {
      showToast("🛰 Running zero-token watch probe(s)…", "info");
      const report = await evaluateDueWatchProbes({
        forceAll: outcome.runTarget === "all",
        targetNameOrId: outcome.runTarget === "all" ? undefined : outcome.runTarget,
      });
      const text =
        report.checkedCount === 0
          ? "No matching watch probes to run."
          : [
              `🛰 Watch Probe Results (${report.checkedCount} checked · ${report.events.length} event(s)):`,
              ...report.results.map(
                (r) =>
                  `- ${r.outcome.ok ? "🟢" : "🔴"} ${r.probe.name}: ${r.outcome.summary}${r.event ? ` [${r.event.eventType.toUpperCase()}]` : ""}`,
              ),
            ].join("\n");
      dispatch({ type: "PUSH_SYSTEM_NOTICE", text });
      return { handled: true };
    }
    dispatch({ type: "PUSH_SYSTEM_NOTICE", text: outcome.message });
    return { handled: true };
  }
  if (lower === "/tools") {
    const outcome = applyToolsCommand(arg);
    if (outcome.testTarget) {
      const target = outcome.testTarget;
      showToast(
        target === "all" ? "🩺 Testing tool connectors…" : `🩺 Testing connector ${target}…`,
        "info",
      );
      const probePromise =
        target === "all"
          ? testAllToolConnectors({ dir: AEOLUS_DIR })
          : testToolConnector(target, { dir: AEOLUS_DIR }).then((r) => [r]);
      await probePromise
        .then((results) => {
          dispatch({ type: "PUSH_SYSTEM_NOTICE", text: formatToolHealthReport(results) });
        })
        .catch((err) => {
          const msg = err instanceof Error ? err.message : String(err);
          dispatch({ type: "PUSH_SYSTEM_NOTICE", text: `⚠ Connector health check failed: ${msg}` });
        });
      return { handled: true };
    }
    if (outcome.mcpAction === "install") {
      showToast("🧰 Registering aeolus-tools MCP server…", "info");
      const res = await installAeolusMcpToolsServer({
        scriptPath: join(import.meta.dir, "..", "index.tsx"),
      });
      dispatch({ type: "PUSH_SYSTEM_NOTICE", text: res.message });
      return { handled: true };
    }
    if (outcome.mcpAction === "remove") {
      const res = await removeAeolusMcpToolsServer();
      dispatch({ type: "PUSH_SYSTEM_NOTICE", text: res.message });
      return { handled: true };
    }
    dispatch({ type: "PUSH_SYSTEM_NOTICE", text: outcome.message });
    return { handled: true };
  }
  if (lower === "/voice") {
    const outcome = applyVoiceCommand(arg);
    if (outcome.triggerTestText) {
      showToast("🎙 Synthesizing voice preview…", "info");
      const synth = await synthesizeSpeech(outcome.triggerTestText);
      dispatch({
        type: "PUSH_SYSTEM_NOTICE",
        text: synth.ok
          ? `✓ Voice preview ready via ${synth.provider} (${synth.voiceId}) · ${synth.audio.byteLength.toLocaleString()} bytes (${synth.mimeType}).`
          : `⚠ Voice preview failed: ${synth.error}`,
      });
      return { handled: true };
    }
    dispatch({ type: "PUSH_SYSTEM_NOTICE", text: outcome.message });
    return { handled: true };
  }
  if (lower === "/pack" || lower === "/packs") {
    if (!arg.trim() || arg.trim().toLowerCase() === "ui" || arg.trim().toLowerCase() === "modal") {
      dispatch({ type: "SET_OVERLAY", overlay: "packs" });
      return { handled: true };
    }
    const outcome = await applyPackCommand(arg, { cwd, surface: "tui" });
    dispatch({ type: "PUSH_SYSTEM_NOTICE", text: outcome.message });
    return { handled: true };
  }
  if (lower === "/fleet" || lower === "/spawn") {
    if (lower === "/fleet" && (!arg.trim() || arg.trim().toLowerCase() === "ui" || arg.trim().toLowerCase() === "modal")) {
      dispatch({ type: "SET_OVERLAY", overlay: "fleet" });
      return { handled: true };
    }
    const tokens = arg.trim().split(/\s+/).filter(Boolean);
    const sub = lower === "/spawn" ? "spawn" : (tokens[0] ?? "status").toLowerCase();
    const rest = lower === "/spawn" ? tokens : tokens.slice(1);
    if (sub === "status" || sub === "list" || sub === "ls") {
      dispatch({
        type: "PUSH_SYSTEM_NOTICE",
        text: formatFleetSummary(listFleetProfiles({ cwd }), { cwd }),
      });
      return { handled: true };
    }
    if (sub === "relays" || sub === "audit" || sub === "history") {
      dispatch({
        type: "PUSH_SYSTEM_NOTICE",
        text: formatFleetRelayHistory(readFleetRelayAudit()),
      });
      return { handled: true };
    }
    if (sub === "council" || sub === "deliberate") {
      const parsed = parseCouncilArgs(rest.join(" "));
      if (parsed.help || !parsed.question) {
        dispatch({ type: "PUSH_SYSTEM_NOTICE", text: formatCouncilUsage() });
        return { handled: true };
      }
      showToast("Convening Specialist Council…", "info");
      const res = await runFleetCouncil({
        question: parsed.question,
        seats: parsed.seats.length > 0 ? parsed.seats : undefined,
        skipSynthesis: parsed.skipSynthesis,
        cwd,
      });
      dispatch({ type: "PUSH_SYSTEM_NOTICE", text: res.message });
      return { handled: true };
    }
    if (sub === "ask" || sub === "relay" || sub === "delegate") {
      const target = rest[0]?.trim();
      const task = rest.slice(1).join(" ").trim();
      if (!target || !task) {
        dispatch({
          type: "PUSH_SYSTEM_NOTICE",
          text: "Usage: `/fleet ask <profile> <question or task>`",
        });
        return { handled: true };
      }
      showToast(`Relaying to ${target}…`, "info");
      const res = await runFleetRelay({ targetProfile: target, task, cwd });
      dispatch({ type: "PUSH_SYSTEM_NOTICE", text: res.message });
      return { handled: true };
    }
    if (sub === "pause" || sub === "unpause") {
      const target = rest[0]?.trim();
      if (!target) {
        showToast(`Usage: /fleet ${sub} <profile>`, "info");
        return { handled: true };
      }
      const res = setFleetAgentPaused(target, sub === "pause");
      showToast(res.message, res.ok ? "success" : "warning");
      return { handled: true };
    }
    if (sub === "spawn") {
      let packSource: string | undefined;
      const pos: string[] = [];
      for (let i = 0; i < rest.length; i++) {
        const tok = rest[i]!;
        if ((tok === "--from" || tok === "--pack") && rest[i + 1]) {
          packSource = rest[++i]!;
        } else if (tok.startsWith("--from=")) {
          packSource = tok.slice("--from=".length);
        } else if (tok.startsWith("--pack=")) {
          packSource = tok.slice("--pack=".length);
        } else if (!tok.startsWith("-")) {
          pos.push(tok);
        }
      }
      if (pos.length === 0 && !packSource) {
        dispatch({ type: "PUSH_SYSTEM_NOTICE", text: formatSpawnUsage(cwd) });
        return { handled: true };
      }
      const res = await spawnFleetAgent({
        agentType: packSource ? "" : pos[0]!,
        name: packSource ? pos[0] : pos[1],
        packSource,
        cwd,
      });
      dispatch({ type: "PUSH_SYSTEM_NOTICE", text: res.message });
      return { handled: true };
    }
    dispatch({
      type: "PUSH_SYSTEM_NOTICE",
      text: "Usage: /fleet [status | spawn <type> [name] | spawn [name] --from <pack> | pause <name> | unpause <name>]",
    });
    return { handled: true };
  }
  if (lower === "/presence" || lower === "/heartbeat") {
    const activeType = resolveAgentTypeForDir(undefined, { cwd }).id;
    const outcome = applyPresenceCommand(arg, {
      defaultMode: activeType === "ops" ? "ops" : "companion",
      estopActive: isEstopActive(),
    });
    if (outcome.triggerDream) {
      showToast("🌙 Consolidating durable facts & open threads…", "info");
      const res = await runDreamConsolidation(state.messages, {
        agentType: activeType,
        trigger: "manual",
        quota: state.quota,
      });
      dispatch({ type: "PUSH_SYSTEM_NOTICE", text: res.message });
      return { handled: true };
    }
    if (outcome.triggerPing) {
      dispatch({
        type: "PUSH_SYSTEM_NOTICE",
        text: "Proactive presence live pings run inside the always-on remote daemon (`aeolus remote` / Telegram `/presence ping`). Config saved cleanly in `~/.gemini/aeolus/proactive.json`.",
      });
      return { handled: true };
    }
    dispatch({
      type: "PUSH_SYSTEM_NOTICE",
      text: outcome.message,
    });
    return { handled: true };
  }
  if (lower === "/onboard" || lower === "/hatch") {
    const [subRaw, subArg] = arg.split(/\s+/);
    const sub = (subRaw || "start").toLowerCase();

    if (sub === "list" || sub === "types") {
      const types = listAgentTypes({ cwd });
      dispatch({
        type: "PUSH_SYSTEM_NOTICE",
        text: [
          "🌬 Available Aeolus Agent Types (run `/onboard <type>` to hatch):",
          ...types.map((t) => formatAgentTypeCatalogLine(t)),
        ].join("\n"),
      });
      return { handled: true };
    }

    if (sub === "status") {
      const stateInfo = readOnboardingState();
      const active = isOnboardingActive();
      const spec = resolveAgentTypeForDir(undefined, { cwd });
      const idSummary = buildIdentitySystemPromptAppend();
      const pending = getLatestPendingHatch();
      const defParts: string[] = [];
      if (spec.defaults?.effort) defParts.push(`effort=${spec.defaults.effort}`);
      if (spec.defaults?.guardianMode) defParts.push(`guardian=${spec.defaults.guardianMode}`);
      const lines = [
        `${spec.icon} Aeolus Onboarding (${spec.id} · ${spec.label} · ${active ? "active / BOOTSTRAP.md armed" : stateInfo?.status ?? "unseeded"})`,
        ...(defParts.length > 0 ? [`Smart defaults: ${defParts.join(" · ")}`] : []),
        `Core files: ${idSummary.filesLoaded.length > 0 ? idSummary.filesLoaded.map((f) => `${f.name} (${f.bytes}B)`).join(", ") : "(none yet)"}`,
      ];
      if (pending) {
        lines.push(`Pending Hatch Card: ${pending.id} — run /onboard view or /onboard approve`);
      }
      dispatch({ type: "PUSH_SYSTEM_NOTICE", text: lines.join("\n") });
      return { handled: true };
    }

    if (sub === "view" || sub === "card") {
      const isRaw = subArg?.toLowerCase() === "raw";
      const pending = subArg && !isRaw ? getPendingHatch(subArg) : getLatestPendingHatch();
      if (!pending) {
        dispatch({
          type: "PUSH_SYSTEM_NOTICE",
          text: "No staged Hatch Card waiting right now. Run `/onboard` to start.",
        });
        return { handled: true };
      }
      if (isRaw || subArg) {
        dispatch({
          type: "PUSH_SYSTEM_NOTICE",
          text: formatHatchFullFiles(pending),
        });
      } else {
        dispatch({ type: "SET_OVERLAY", overlay: "hatch_card" });
      }
      return { handled: true };
    }

    if (sub === "approve" || sub === "activate") {
      const pending = subArg ? getPendingHatch(subArg) : getLatestPendingHatch();
      if (!pending) {
        showToast("No staged Hatch Card waiting to activate", "info");
        return { handled: true };
      }
      const res = commitPendingHatch(pending.id, { surface: "tui" });
      if (res.ok) {
        await startNewSession();
      }
      dispatch({ type: "PUSH_SYSTEM_NOTICE", text: res.message });
      showToast(res.ok ? "Hatched & activated" : res.message, res.ok ? "success" : "warning");
      return { handled: true };
    }

    if (sub === "skip") {
      skipOnboarding(undefined, { surface: "tui" });
      await startNewSession();
      showToast("Onboarding skipped (BOOTSTRAP.md archived)", "info");
      dispatch({
        type: "PUSH_SYSTEM_NOTICE",
        text: "✓ Onboarding skipped and BOOTSTRAP.md archived (0 extra tokens). Run `/onboard` anytime to hatch later.",
      });
      return { handled: true };
    }

    const agentType = sub === "start" || sub === "reset" ? subArg : sub;
    if (agentType && !hasAgentType(agentType, { cwd })) {
      const avail = listAgentTypes({ cwd }).map((t) => t.id).join(", ");
      dispatch({
        type: "PUSH_SYSTEM_NOTICE",
        text: `Unknown agent type "${agentType}". Available: ${avail} (run /onboard list for details).`,
      });
      return { handled: true };
    }
    const started = startConversationalOnboarding(undefined, {
      agentType: agentType || undefined,
      surface: "tui",
    });
    await startNewSession();
    dispatch({
      type: "PUSH_SYSTEM_NOTICE",
      text:
        buildFirstBreathGreeting({ profile: getActiveProfile(), agentType: started.agentType }) +
        (started.hadExistingIdentity
          ? "\n\n(Your existing identity files stay untouched until you approve the new Hatch Card.)"
          : ""),
    });
    showToast("First-Breath onboarding armed", "success");
    return { handled: true };
  }
  if (lower === "/handoff") {
    const res = writeSessionHandoff({
      cwd,
      sessionTitle: state.sessionTitle,
      gitBranch: state.gitBranch,
      modelId: state.currentModelId,
      messages: state.messages.map((m) => ({
        role: m.role,
        content: m.content,
        toolCalls: (m.toolCalls ?? []).map((tc) => ({
          title: tc.title,
          outputText: tc.outputText,
          diffPath: tc.diffPath,
        })),
      })),
      planItems: state.plan.map((pl) => ({ content: pl.content, status: pl.status })),
      note: arg || undefined,
    });
    showToast(`Handoff saved to ${res.filePath}`, "success");
    dispatch({
      type: "PUSH_SYSTEM_NOTICE",
      text: `Saved session handoff: ${res.filePath}`,
    });
    return { handled: true };
  }
  if (lower === "/distill") {
    const auxModel = resolveAuxiliaryModel({
      configuredModel: loadTuiConfig().auxiliaryModel,
      quota: state.quota,
    });
    showToast(`Distilling durable facts via ${auxModel}…`, "info");
    void distillSessionFacts(
      state.messages.map((m) => ({
        role: m.role,
        content: m.content,
        toolCalls: (m.toolCalls ?? []).map((tc) => ({
          title: tc.title,
          outputText: tc.outputText,
          diffPath: tc.diffPath,
        })),
      })),
      { quota: state.quota },
    ).then((res) => {
      showToast(res.message, res.ok ? "success" : "warning");
      if (res.ok && res.facts.length > 0) {
        dispatch({
          type: "PUSH_SYSTEM_NOTICE",
          text: `Distilled into MEMORY.md:\n${res.facts.map((f) => `- ${f}`).join("\n")}`,
        });
      }
    });
    return { handled: true };
  }
  if (lower === "/compact" || lower === "/compress") {
    const anchorMsgs = state.messages.map((m) => ({
      role: m.role,
      content: m.content,
      toolCalls: (m.toolCalls ?? []).map((tc) => ({
        title: tc.title,
        outputText: tc.outputText,
        diffPath: tc.diffPath,
      })),
    }));
    // Auto-memory hook: stage durable facts for human review before compaction drops detail
    try {
      const staged = maybeStageAutoMemory({ messages: anchorMsgs, cwd });
      if (staged) {
        showToast(`Staged auto-memory proposal (${staged.id}) — review with /pending`, "info");
      }
    } catch {
      // non-fatal
    }
    const baseCmd = arg ? `/compact ${arg}` : "/compact";
    const augmented = augmentCompactPromptWithAnchors(baseCmd, anchorMsgs);
    return { handled: false, forwardPrompt: augmented };
  }
  if (lower === "/btw") {
    if (!arg) {
      showToast("Usage: /btw <ephemeral side-question>", "info");
      return { handled: true };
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
    return { handled: true };
  }
  if (lower === "/imagine") {
    if (!arg) {
      showToast("Usage: /imagine <image brief> [--provider native|openai|fal]", "info");
      return { handled: true };
    }
    const built = buildImaginePrompt(arg);
    showToast(
      built.provider === "native"
        ? "🎨 Generating image via native agy image-generator (Nano Banana)…"
        : `🎨 Generating image via ${built.provider}…`,
      "info",
    );
    return { handled: false, forwardPrompt: built.prompt };
  }
  if (lower === "/embody") {
    const tokens = arg.trim().split(/\s+/).filter(Boolean);
    const sub = (tokens[0] ?? "").toLowerCase();
    if (sub === "status") {
      const status = getEmbodyStatus({ workspaceDir: state.cwd });
      dispatch({ type: "PUSH_SYSTEM_NOTICE", text: formatEmbodyStatus(status) });
      return { handled: true };
    }
    if (sub === "compile") {
      const stateArg = (tokens[1] ?? "").toLowerCase();
      const keysPath = tokens[2] ?? "";
      const inbetweensPath = tokens[3];
      if (!isSpriteActivityState(stateArg) || !keysPath) {
        showToast("Usage: /embody compile <idle|thinking|working|listening|celebrating> <keys_2x2> [inbetweens_2x2]", "info");
        return { handled: true };
      }
      try {
        const res = compileSpriteSheet({ state: stateArg, keysPath, inbetweensPath });
        dispatch({
          type: "PUSH_SYSTEM_NOTICE",
          text: `✨ Compiled \`${res.state}\` (${res.frames}f, ${(res.cycleMs / 1000).toFixed(2)}s) → \`${res.gifPath}\`${res.mp4Path ? ` + \`${res.mp4Path}\`` : ""}`,
        });
      } catch (err) {
        showToast(`Embody compile failed: ${err instanceof Error ? err.message : String(err)}`, "error");
      }
      return { handled: true };
    }
    showToast("✨ Launching guided companion embodiment workflow…", "info");
    return { handled: false, forwardPrompt: buildEmbodyPrompt(arg, { workspaceDir: state.cwd }) };
  }
  if (lower === "/swarm") {
    const prompt = arg
      ? `Coordinate a native Antigravity /swarm for: ${arg}\nUse the native \`swarm\` tool (workspace:"share" for parallel editors, clear briefs) and keep me updated.`
      : `Inspect active native /swarm status using \`swarm\` action="status" and summarize worker states and models.`;
    showToast("🐝 Forwarding to native agy /swarm…", "info");
    return { handled: false, forwardPrompt: prompt };
  }
  if (lower === "/workflow") {
    if (!arg) {
      showToast("Usage: /workflow <multi-file or staged pipeline goal>", "info");
      return { handled: true };
    }
    showToast("⚙ Launching native agy run_workflow…", "info");
    return {
      handled: false,
      forwardPrompt: `Read the \`run-workflow\` skill if needed and orchestrate this task using Antigravity's native \`run_workflow\` tool:\n${arg}`,
    };
  }
  if (lower === "/plan") {
    if (!arg) {
      showToast("Usage: /plan <task to plan>", "info");
      return { handled: true };
    }
    const hasPlanMode = state.modes.some((m) => m.id === "plan");
    if (hasPlanMode && state.currentModeId !== "plan") {
      await selectMode("plan");
    }
    const built = buildPlanWorkflowPrompt(arg, cwd);
    showToast(`Plan mode engaged · target ${built.planPath}`, "info");
    return { handled: false, forwardPrompt: built.prompt };
  }
  if (lower === "/init") {
    showToast("Generating concise verified AGENTS.md…", "info");
    return { handled: false, forwardPrompt: buildInitWorkflowPrompt(cwd) };
  }
  if (lower === "/review") {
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
    return { handled: true };
  }
  if (lower === "/bg") {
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
      return { handled: true };
    }
    if (arg.startsWith("stop ")) {
      const targetId = arg.slice(5).trim();
      const ok = bgJobsRef.current.stop(targetId);
      showToast(ok ? `Stopped ${targetId}` : `No running job '${targetId}'`, ok ? "success" : "warning");
      return { handled: true };
    }
    const job = bgJobsRef.current.start(arg, cwd, (finished) => {
      showToast(
        `${finished.id} ${finished.status} (exit=${finished.exitCode ?? "?"}): ${finished.command.slice(0, 42)}`,
        finished.status === "done" ? "success" : "warning",
      );
    });
    showToast(`Started ${job.id} (pid ${job.pid}): ${arg.slice(0, 48)}`, "info");
    return { handled: true };
  }
  if (lower === "/help") {
    dispatch({ type: "TOGGLE_PALETTE", open: true });
    return { handled: true };
  }
  if (lower === "/logs") {
    dispatch({ type: "SET_OVERLAY", overlay: "diagnostics" });
    return { handled: true };
  }
  if (lower === "/copy") {
    handleCopyCommand(arg);
    return { handled: true };
  }
  if (lower === "/mouse") {
    try {
      if (renderer) {
        const next = !renderer.useMouse;
        renderer.useMouse = next;
        showToast(
          next
            ? "TUI mouse mode ON (clickable panels & auto-copy drag)"
            : "TUI mouse mode OFF — native OS terminal highlight & Cmd+C active",
          "info",
        );
      }
    } catch {
      showToast("Could not toggle mouse mode in this terminal", "warning");
    }
    return { handled: true };
  }
  if (lower === "/remote") {
    dispatch({ type: "SET_OVERLAY", overlay: "remote" });
    return { handled: true };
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
    return { handled: true };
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
    return { handled: true };
  }
  if (lower === "/pivot") {
    await handleSmartPivot(arg || undefined);
    return { handled: true };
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
      const updated = updateContextPin(nums[0]!, nums[1]);
      dispatch({ type: "SET_TOKEN_GUARD", config: updated });
      showToast(
        `Context Pin synced: soft ${fmtTokens(updated.softContextPinTokens)} / hard ${fmtTokens(updated.hardContextPinTokens)}`,
        "success",
      );
    }
    return { handled: true };
  }
  if (lower === "/effort") {
    const candidate = arg.toLowerCase() as ReasoningEffort;
    if (VALID_EFFORTS.includes(candidate)) {
      setEffort(candidate);
    } else {
      showToast(`Effort: ${state.effort} (options: ${VALID_EFFORTS.join(" | ")})`, "info");
    }
    return { handled: true };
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
    return { handled: true };
  }
  if (lower === "/preset") {
    if (arg === "braille" || arg === "d30") {
      setEikonPreset(arg);
    } else {
      toggleEikonPreset();
    }
    return { handled: true };
  }
  if (lower === "/morph") {
    toggleAutoMorph();
    return { handled: true };
  }
  if (lower === "/theme") {
    if (!arg || arg === "list") {
      const list = getAllThemes()
        .map((t) => `${t.id === themeId ? "●" : "○"} ${t.id}`)
        .join("  ");
      dispatch({
        type: "PUSH_SYSTEM_NOTICE",
        text: `Themes: ${list}  (use /theme <id> or press Alt+5)`,
      });
    } else {
      const resolved = resolveTheme(arg);
      selectThemeManual(resolved.id);
    }
    return { handled: true };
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
        showToast(`No model matching '${arg}'. Press Ctrl+O for Model Picker.`, "warning");
      }
    }
    return { handled: true };
  }
  if (lower === "/mode") {
    if (!arg) {
      dispatch({ type: "SET_TAB", tab: "config" });
    } else {
      await selectMode(arg);
    }
    return { handled: true };
  }
  if (lower === "/new" || lower === "/clear") {
    await startNewSession();
    return { handled: true };
  }
  if (lower === "/fork") {
    await forkSession();
    return { handled: true };
  }
  if (lower === "/sessions" || lower === "/resume") {
    void refreshSessions();
    dispatch({ type: "SET_TAB", tab: "sessions" });
    return { handled: true };
  }
  if (lower === "/context") {
    dispatch({ type: "SET_TAB", tab: "context" });
    return { handled: true };
  }
  if (lower === "/mcp") {
    const trimmedArg = arg.trim().toLowerCase();
    if (trimmedArg === "ui" || trimmedArg === "tab") {
      dispatch({ type: "SET_CUSTOMIZATIONS", customizations: discoverLocalCustomizations(cwd) });
      dispatch({ type: "SET_TAB", tab: "customizations" });
      return { handled: true };
    }
    try {
      const res = applyMcpCommand(arg, {
        dir: AEOLUS_DIR,
        profile: getActiveProfile(),
        scriptPath: join(import.meta.dir, "..", "index.tsx"),
      });
      if (res.mutated) {
        dispatch({ type: "SET_CUSTOMIZATIONS", customizations: discoverLocalCustomizations(cwd) });
        showToast("🔌 MCP Hub updated", "success");
      } else if (!res.ok) {
        showToast("⚠ MCP command failed", "warning");
      }
      dispatch({ type: "PUSH_SYSTEM_NOTICE", text: res.message });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      dispatch({ type: "PUSH_SYSTEM_NOTICE", text: `⚠ MCP command failed: ${msg}` });
    }
    return { handled: true };
  }
  if (lower === "/thought") {
    dispatch({ type: "TOGGLE_THOUGHT_CLOUD" });
    saveTuiConfig({ showThoughtCloud: !state.showThoughtCloud });
    showToast(`Thought Cloud ${!state.showThoughtCloud ? "ON" : "hidden"}`, "info");
    return { handled: true };
  }
  if (lower === "/sidebar") {
    dispatch({ type: "TOGGLE_SIDEBAR" });
    saveTuiConfig({ showSidebar: !state.showSidebar });
    showToast(`Right Rail ${!state.showSidebar ? "ON" : "hidden"}`, "info");
    return { handled: true };
  }
  if (lower === "/sound") {
    dispatch({ type: "TOGGLE_SOUND" });
    saveTuiConfig({ soundEnabled: !state.soundEnabled });
    showToast(`macOS sound chimes ${!state.soundEnabled ? "ENABLED ♪" : "muted"}`, "info");
    return { handled: true };
  }
  if (lower === "/focus") {
    const next = !state.focusMode;
    dispatch({ type: "TOGGLE_FOCUS_MODE", value: next });
    showToast(`Focus mode ${next ? "ON (chrome hidden)" : "OFF"}`, "info");
    return { handled: true };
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
    return { handled: true };
  }
  if (lower === "/details") {
    const next = !state.showDetails;
    dispatch({ type: "TOGGLE_DETAILS", value: next });
    saveTuiConfig({ detailsExpanded: next });
    showToast(`Tool details ${next ? "EXPANDED" : "compact"}`, "info");
    return { handled: true };
  }
  if (lower === "/verbose") {
    const mode = arg.trim().toLowerCase();
    if (!mode) {
      // Cycle compact <-> verbose (mirrors Telegram /verbose)
      const nextExpanded = !state.showDetails;
      dispatch({ type: "TOGGLE_DETAILS", value: nextExpanded });
      saveTuiConfig({ detailsExpanded: nextExpanded });
      showToast(`Verbosity: ${nextExpanded ? "verbose (tool details expanded)" : "compact"}`, "info");
      return { handled: true };
    }
    if (mode === "off" || mode === "focus") {
      dispatch({ type: "TOGGLE_DETAILS", value: false });
      dispatch({ type: "SET_DENSITY", density: "compact" });
      dispatch({ type: "TOGGLE_FOCUS_MODE", value: true });
      saveTuiConfig({ detailsExpanded: false, density: "compact" });
      showToast("Verbosity: off (focus mode ON, tool details collapsed)", "info");
      return { handled: true };
    }
    if (mode === "compact") {
      dispatch({ type: "TOGGLE_FOCUS_MODE", value: false });
      dispatch({ type: "TOGGLE_DETAILS", value: false });
      dispatch({ type: "SET_DENSITY", density: "compact" });
      saveTuiConfig({ detailsExpanded: false, density: "compact" });
      showToast("Verbosity: compact", "info");
      return { handled: true };
    }
    if (mode === "normal") {
      dispatch({ type: "TOGGLE_FOCUS_MODE", value: false });
      dispatch({ type: "TOGGLE_DETAILS", value: false });
      dispatch({ type: "SET_DENSITY", density: "comfortable" });
      saveTuiConfig({ detailsExpanded: false, density: "comfortable" });
      showToast("Verbosity: normal", "info");
      return { handled: true };
    }
    if (mode === "verbose" || mode === "all") {
      dispatch({ type: "TOGGLE_FOCUS_MODE", value: false });
      dispatch({ type: "TOGGLE_DETAILS", value: true });
      dispatch({ type: "SET_DENSITY", density: "comfortable" });
      saveTuiConfig({ detailsExpanded: true, density: "comfortable" });
      showToast("Verbosity: verbose (tool details expanded)", "info");
      return { handled: true };
    }
    showToast("Usage: /verbose [off|compact|normal|verbose]", "warning");
    return { handled: true };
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
      return { handled: true };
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
      return { handled: true };
    }
    if (parsed.subcommand === "verify") {
      const g = goalContractRef.current;
      if (!g) {
        showToast("No active goal to verify", "warning");
        return { handled: true };
      }
      dispatch({ type: "SET_GOAL", goal: { ...g, status: "verifying" } });
      const { goal: updated, gate } = await evaluateGoalGates(g);
      saveGoalContract(updated);
      dispatch({ type: "SET_GOAL", goal: updated });
      dispatch({
        type: "PUSH_SYSTEM_NOTICE",
        text: `Goal gate ${gate.ok ? "PASSED" : "FAILED"}: ${gate.summary}`,
      });
      return { handled: true };
    }
    if (!parsed.objective) {
      showToast("Usage: /goal <objective> [--freeze f1,f2] [--verify cmd] [--wait-pid pid]", "warning");
      return { handled: true };
    }
    try {
      const contract = createGoalContract(state.cwd, parsed);
      saveGoalContract(contract);
      dispatch({ type: "SET_GOAL", goal: contract });
      showToast(
        contract.status === "waiting_pid"
          ? `Goal armed — waiting for PID ${contract.waitPid} to exit (polling every 5s)`
          : `Goal armed (${contract.frozenFiles.length} frozen, max ${contract.maxIterations} iter)`,
        "success",
      );
      if (contract.status === "active" && clientRef.current && state.sessionId) {
        const promptText = buildGoalPrompt(contract);
        const nextGoal: GoalContract = { ...contract, iterations: 1, updatedAt: new Date().toISOString() };
        saveGoalContract(nextGoal);
        dispatch({ type: "SET_GOAL", goal: nextGoal });
        void submitPrompt(promptText);
      }
    } catch (err) {
      showToast(`Goal error: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
    return { handled: true };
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
      return { handled: true };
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
      return { handled: true };
    }
    if (parsed.subcommand === "resume") {
      const cur = loopStateRef.current;
      if (!cur) {
        showToast("No loop to resume", "warning");
        return { handled: true };
      }
      if (isEstopActive()) {
        showToast("ESTOP is active — run /pause off first", "error");
        return { handled: true };
      }
      const resumed: LoopState = { ...cur, status: "running", tick: cur.tick + 1, nextTickAt: null };
      dispatch({ type: "SET_LOOP", loop: resumed });
      void submitPrompt(buildLoopTickPrompt(cur));
      return { handled: true };
    }
    if (!parsed.prompt) {
      showToast("Usage: /loop <prompt> [--max 10] [--base 5s] [--max-delay 5m]", "warning");
      return { handled: true };
    }
    if (isEstopActive()) {
      showToast("ESTOP is active — clear /pause before starting /loop", "error");
      return { handled: true };
    }
    if (loopTimerRef.current) {
      clearTimeout(loopTimerRef.current);
      loopTimerRef.current = null;
    }
    const created = createLoopState(parsed);
    const firstTick: LoopState = { ...created, tick: 1 };
    dispatch({ type: "SET_LOOP", loop: firstTick });
    showToast(`Loop started (max ${created.maxTicks} ticks, sentinel ${created.sentinel})`, "success");
    void submitPrompt(buildLoopTickPrompt(created));
    return { handled: true };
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
    return { handled: true };
  }
  if (lower === "/insights") {
    refreshInsights(true);
    dispatch({ type: "SET_OVERLAY", overlay: "insights" });
    return { handled: true };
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
    return { handled: true };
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
    return { handled: true };
  }
  if (lower === "/skills" || lower === "/curator") {
    const sub = arg.toLowerCase();
    if (lower === "/skills" && !sub) {
      dispatch({ type: "SET_CUSTOMIZATIONS", customizations: discoverLocalCustomizations(cwd) });
      dispatch({ type: "SET_TAB", tab: "customizations" });
      return { handled: true };
    }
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
      return { handled: true };
    }
    dispatch({ type: "SET_OVERLAY", overlay: "curator" });
    return { handled: true };
  }
  if (lower === "/agents") {
    if (arg.toLowerCase() === "stop-all" || arg.toLowerCase() === "stop") {
      await handleStopAllFanOut();
      return { handled: true };
    }
    refreshSchedules();
    dispatch({ type: "SET_OVERLAY", overlay: "agents" });
    return { handled: true };
  }
  if (lower === "/tab") {
    const parts = arg.split(/\s+/).filter(Boolean);
    const sub = (parts[0] ?? "list").toLowerCase();
    if (sub === "list") {
      const lines = state.workspaceTabs.map(
        (t, i) => `${i + 1}. ${t.id === state.activeWorkspaceTabId ? "●" : "○"} ${t.label} (${t.cwd})`,
      );
      dispatch({ type: "PUSH_SYSTEM_NOTICE", text: `Workspace Tabs:\n${lines.join("\n")}` });
      return { handled: true };
    }
    if (sub === "new") {
      const targetCwd = parts[1] ? join(state.cwd, parts[1]) : state.cwd;
      let newSid: string | null = null;
      if (clientRef.current) {
        try {
          const identity = buildIdentitySystemPromptAppend(undefined, { channel: "tui" });
          const res = await clientRef.current.newSession(targetCwd, identity.append);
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
      return { handled: true };
    }
    if (sub === "close") {
      dispatch({ type: "CLOSE_WORKSPACE_TAB", tabId: state.activeWorkspaceTabId });
      showToast("Closed active workspace tab", "info");
      return { handled: true };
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
    return { handled: true };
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
      return { handled: true };
    }
    if (sub === "add") {
      const m = trimmed.match(/^add\s+["']([^"']+)["']\s+([\s\S]+)$/i);
      if (!m) {
        showToast('Usage: /schedule add "*/30 * * * *" <prompt>', "warning");
        return { handled: true };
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
      return { handled: true };
    }
    const restArg = trimmed.slice(sub.length).trim();
    if (sub === "rm" || sub === "remove") {
      const ok = removeSchedule(restArg);
      refreshSchedules();
      showToast(ok ? `Removed schedule ${restArg}` : `Schedule not found: ${restArg}`, ok ? "info" : "warning");
      return { handled: true };
    }
    if (sub === "toggle") {
      const updated = toggleSchedule(restArg);
      refreshSchedules();
      showToast(
        updated ? `${updated.name} is now ${updated.enabled ? "ON" : "OFF"}` : `Not found: ${restArg}`,
        updated ? "info" : "warning",
      );
      return { handled: true };
    }
    if (sub === "run") {
      const job = loadSchedules().find((j) => j.id === restArg || j.name === restArg);
      if (!job) {
        showToast(`Schedule not found: ${restArg}`, "warning");
        return { handled: true };
      }
      showToast(`Running schedule ${job.name}…`, "info");
      void runScheduledAutomation(job).then((res) => {
        refreshSchedules();
        dispatch({
          type: "PUSH_SYSTEM_NOTICE",
          text: `Schedule ${job.name} [${res.outcome === "held_quota" ? res.outcome : res.job.lastStatus}]: ${res.output.slice(0, 500)}`,
        });
      });
      return { handled: true };
    }
    refreshSchedules();
    dispatch({ type: "SET_OVERLAY", overlay: "agents" });
    return { handled: true };
  }
  if (lower === "/kanban") {
    const trimmed = arg.trim();
    if (!trimmed) {
      refreshKanban();
      dispatch({ type: "SET_OVERLAY", overlay: "kanban" });
      return { handled: true };
    }
    const parts = trimmed.split(/\s+/);
    const sub = parts[0]!.toLowerCase();
    const store = new KanbanStore();
    try {
      if (sub === "add") {
        const title = trimmed.slice(3).trim().replace(/^["']|["']$/g, "");
        if (!title) {
          showToast("Usage: /kanban add <title>", "warning");
          return { handled: true };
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
        return { handled: true };
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
      return { handled: true };
    } finally {
      store.close();
    }
    refreshKanban();
    dispatch({ type: "SET_OVERLAY", overlay: "kanban" });
    return { handled: true };
  }
  if (lower === "/wake") {
    const wantOn = arg === "on" ? true : arg === "off" ? false : !wakeLockRef.current.active;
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
    return { handled: true };
  }
  if (lower === "/diff") {
    dispatch({ type: "SET_OVERLAY", overlay: "diff_drawer" });
    return { handled: true };
  }
  if (lower === "/artifact" || lower === "/artifacts") {
    ctx.setArtifactInitialQuery?.(arg);
    dispatch({ type: "SET_OVERLAY", overlay: "artifacts" });
    return { handled: true };
  }
  if (lower === "/term") {
    dispatch({ type: "SET_OVERLAY", overlay: "terminal" });
    return { handled: true };
  }
  if (lower === "/lsp") {
    showToast("Running compiler/LSP diagnostics…", "info");
    const report = await runLspDiagnostics(cwd, arg || undefined);
    dispatch({ type: "PUSH_SYSTEM_NOTICE", text: formatLspReport(report) });
    showToast(report.summary, report.ok ? "success" : "warning");
    return { handled: true };
  }
  if (lower === "/memsearch") {
    if (!arg) {
      showToast("Usage: /memsearch <semantic query>", "info");
      return { handled: true };
    }
    const hits = searchSemanticMemory(arg, { cwd, limit: 8 });
    dispatch({
      type: "PUSH_SYSTEM_NOTICE",
      text:
        hits.length === 0
          ? `No semantic memory matches for "${arg}".`
          : [
              `**Semantic Memory Hits (${hits.length}) for "${arg}"**`,
              ...hits.map((h) => `- [${h.source} · ${h.score}] ${h.snippet}`),
            ].join("\n"),
    });
    return { handled: true };
  }
  if (lower === "/pr") {
    const parts = arg.split(/\s+/).filter(Boolean);
    const sub = (parts[0] ?? "list").toLowerCase();
    if (sub === "create" || sub === "new") {
      return { handled: false, forwardPrompt: buildPrCreatePrompt(parts.slice(1).join(" ")) };
    }
    if (sub === "review" && parts[1]) {
      return {
        handled: false,
        forwardPrompt: buildPrReviewPrompt(parts[1], parts.slice(2).join(" ")),
      };
    }
    const res = await listOpenPullRequests(cwd);
    dispatch({
      type: "PUSH_SYSTEM_NOTICE",
      text: res.ok ? formatPrListSummary(res.prs) : `gh pr list error: ${res.error}`,
    });
    return { handled: true };
  }
  if (lower === "/ci") {
    const sub = arg.trim().toLowerCase() || "status";
    const res = await getPrChecksStatus(cwd);
    if (sub === "fix") {
      if (res.ok && res.failing.length === 0 && res.checks.length > 0) {
        showToast("All CI checks are already passing!", "success");
        return { handled: true };
      }
      return { handled: false, forwardPrompt: buildCiFixPrompt(res.failing, res.raw) };
    }
    dispatch({
      type: "PUSH_SYSTEM_NOTICE",
      text: res.error && !res.raw ? `gh pr checks error: ${res.error}` : formatCiChecksSummary(res.checks, res.raw),
    });
    return { handled: true };
  }
  if (lower === "/batch") {
    const parsed = parseBatchArgs(arg);
    let tasks = parsed.tasks;
    if (parsed.fromKanban) {
      const store = new KanbanStore();
      try {
        tasks = store
          .getReadyTasks()
          .slice(0, parsed.maxConcurrency)
          .map((t) => `[Kanban ${t.id}] ${t.title}${t.description ? ` — ${t.description}` : ""}`);
      } finally {
        store.close();
      }
    }
    if (tasks.length === 0) {
      showToast("Usage: /batch task 1 | task 2 (or /batch --from-kanban)", "info");
      return { handled: true };
    }
    showToast(`Launching ${tasks.length} isolated worktree worker(s) (max ${parsed.maxConcurrency})…`, "success");
    dispatch({ type: "SET_OVERLAY", overlay: "agents" });
    void sharedWorktreeSwarm
      .runBatch({
        cwd,
        tasks,
        maxConcurrency: parsed.maxConcurrency,
        onUpdate: (w) => {
          dispatch({
            type: "UPSERT_SUBAGENT",
            subagent: {
              id: w.id,
              kind: "worker",
              label: `[worktree] ${w.task.slice(0, 44)}`,
              status: w.status === "done" ? "completed" : w.status === "running" || w.status === "queued" ? "running" : "failed",
              startedAt: w.startedAt,
              finishedAt: w.finishedAt,
              summary: w.diffSummary ?? w.outputLines[w.outputLines.length - 1],
            },
          });
        },
      })
      .then((done) => {
        const okCount = done.filter((w) => w.status === "done").length;
        showToast(`Worktree batch finished: ${okCount}/${done.length} succeeded`, okCount === done.length ? "success" : "warning");
      });
    return { handled: true };
  }
  if (lower === "/prompt") {
    await openExternalEditor();
    return { handled: true };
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
    return { handled: true };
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
    return { handled: true };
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
    return { handled: true };
  }
  if (lower === "/verify") {
    showToast(arg ? `Running /verify: ${arg}…` : "Running zero-token /verify suite…", "info");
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
    return { handled: true };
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
    return { handled: true };
  }
  if (lower === "/rewind" || lower === "/undo") {
    await handleRewindLastTurn(arg);
    return { handled: true };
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
    return { handled: true };
  }
  if (lower === "/steer") {
    if (!arg) {
      showToast("Usage: /steer <new instruction>", "warning");
      return { handled: true };
    }
    if (state.sessionId && isBusy) {
      clientRef.current?.cancel(state.sessionId);
      dispatch({ type: "CLEAR_QUEUED_PROMPTS" });
      dispatch({ type: "ENQUEUE_PROMPT", text: arg });
      showToast("Interrupting active turn & steering AGY…", "info");
      return { handled: true };
    }
    return { handled: false, forwardPrompt: arg };
  }

  return { handled: false };
}
