import type { CliRenderer, SyntaxStyle } from "@opentui/core";
import type { Dispatch, MutableRefObject } from "react";
import type { AcpSessionSummary } from "../acp/types.js";
import type { SetupMode, SetupSectionId } from "../setup/cliArgs.js";
import { SetupWizard } from "../setup/SetupWizard.js";
import type { AppAction, AppState, ReasoningEffort } from "../store/appStore.js";
import { discoverLocalCustomizations, readGitBranchFast } from "../store/discovery.js";
import type { GuardianVerdict } from "../store/guardian.js";
import {
  KanbanStore,
  runScheduledAutomation,
  toggleSchedule,
  type KanbanTask,
  type ScheduledAutomation,
} from "../store/orchestration.js";
import {
  SessionIndexDb,
  type SearchHit,
  type SessionInsightsReport,
  type TranscriptSource,
} from "../store/sessionIndex.js";
import {
  archiveSkill,
  type CuratedSkillEntry,
  type CuratorInventory,
} from "../store/skillsHygiene.js";
import type { BackgroundJobRegistry } from "../store/workflows.js";
import { invalidateThemeCache } from "../themes/builtins.js";
import type { AgyTheme } from "../themes/types.js";
import type { ToastLevel } from "../ui/ToastHost.js";
import { fmtTokens } from "../utils/format.js";
import { AgentsDockModal } from "./AgentsDockModal.js";
import { ArtifactReviewModal } from "./ArtifactReviewModal.js";
import { CommandPalette } from "./CommandPalette.js";
import { CuratorModal } from "./CuratorModal.js";
import { FleetPacksModal } from "./FleetPacksModal.js";
import { MissionControlModal } from "./MissionControlModal.js";
import { DiagnosticsDrawer } from "./DiagnosticsDrawer.js";
import { DiffDrawer } from "./DiffDrawer.js";
import { DoctorModal } from "./DoctorModal.js";
import { EmbeddedTerminalDrawer } from "./EmbeddedTerminalDrawer.js";
import { HatchCardModal } from "./HatchCardModal.js";
import { HistorySearchModal } from "./HistorySearchModal.js";
import { InsightsModal } from "./InsightsModal.js";
import { KanbanModal } from "./KanbanModal.js";
import { ModelPickerModal } from "./ModelPickerModal.js";
import { PendingWritesModal } from "./PendingWritesModal.js";
import { PermissionModal } from "./PermissionModal.js";
import { RemoteControlModal } from "./RemoteControlModal.js";
import { SearchModal } from "./SearchModal.js";
import { SessionSwitcherModal } from "./SessionSwitcherModal.js";

export interface OverlayHostProps {
  cwd: string;
  state: AppState;
  dispatch: Dispatch<AppAction>;
  theme: AgyTheme;
  syntaxStyle: SyntaxStyle | null;
  width: number;
  height: number;
  isOffline: boolean;
  renderer: CliRenderer;
  guardianVerdict: GuardianVerdict | null;
  searchInitialQuery: string;
  artifactInitialQuery?: string;
  insightsReport: SessionInsightsReport | null;
  curatorInventory: CuratorInventory | null;
  kanbanTasks: KanbanTask[];
  kanbanReadyIds: Set<string>;
  schedulesList: ScheduledAutomation[];
  bgJobsRef: MutableRefObject<BackgroundJobRegistry>;
  setupLaunchOpts: {
    mode?: SetupMode;
    section?: SetupSectionId;
    reset?: boolean;
  };
  showToast: (message: string, level?: ToastLevel) => void;
  copyPayload: (raw: string, label: string, redact?: boolean) => boolean;
  onPermissionRespond: (optionId: string | null) => void;
  onPermissionSteer: (instruction: string) => void;
  onPaletteAction: (actionId: string) => void;
  onSelectModel: (modelId: string) => Promise<void>;
  onSetEffort: (effort: ReasoningEffort) => void;
  onSmartPivot: () => Promise<void>;
  onStartNewSession: () => Promise<void>;
  onResumeSession: (s: AcpSessionSummary) => Promise<void>;
  onForkSession: (sid?: string, cwd?: string) => Promise<void>;
  onRefreshSessions: () => Promise<void>;
  onRefreshInsights: (syncFirst?: boolean) => SessionInsightsReport;
  onRefreshCurator: () => CuratorInventory;
  onRefreshKanban: () => { all: KanbanTask[]; ready: KanbanTask[] };
  onRefreshSchedules: () => ScheduledAutomation[];
  onStopAllFanOut: () => Promise<void>;
  onSubmitPrompt: (raw: string) => Promise<void>;
  onInsertPromptDraft?: (text: string) => void;
}

export function OverlayHost({
  cwd,
  state,
  dispatch,
  theme,
  syntaxStyle,
  width,
  height,
  isOffline,
  renderer,
  guardianVerdict,
  searchInitialQuery,
  artifactInitialQuery = "",
  insightsReport,
  curatorInventory,
  kanbanTasks,
  kanbanReadyIds,
  schedulesList,
  bgJobsRef,
  setupLaunchOpts,
  showToast,
  copyPayload,
  onPermissionRespond,
  onPermissionSteer,
  onPaletteAction,
  onSelectModel,
  onSetEffort,
  onSmartPivot,
  onStartNewSession,
  onResumeSession,
  onForkSession,
  onRefreshSessions,
  onRefreshInsights,
  onRefreshCurator,
  onRefreshKanban,
  onRefreshSchedules,
  onStopAllFanOut,
  onSubmitPrompt,
  onInsertPromptDraft,
}: OverlayHostProps) {
  if (state.pendingPermission) {
    return (
      <PermissionModal
        request={state.pendingPermission}
        cwd={cwd}
        theme={theme}
        syntaxStyle={syntaxStyle}
        terminalWidth={width}
        guardianVerdict={guardianVerdict}
        onRespond={onPermissionRespond}
        onSteer={onPermissionSteer}
      />
    );
  }

  if (state.showCommandPalette) {
    return (
      <CommandPalette
        state={state}
        theme={theme}
        terminalWidth={width}
        onExecute={onPaletteAction}
        onClose={() => dispatch({ type: "TOGGLE_PALETTE", open: false })}
      />
    );
  }

  switch (state.activeOverlay) {
    case "model_picker":
      return (
        <ModelPickerModal
          state={state}
          theme={theme}
          terminalWidth={width}
          onSelectModel={(m) => void onSelectModel(m)}
          onSetEffort={onSetEffort}
          onPivot={() => void onSmartPivot()}
          onClose={() => dispatch({ type: "SET_OVERLAY", overlay: null })}
        />
      );
    case "session_switcher":
      return (
        <SessionSwitcherModal
          state={state}
          theme={theme}
          terminalWidth={width}
          onNewSession={() => void onStartNewSession()}
          onResume={(s) => void onResumeSession(s)}
          onFork={(s) => void onForkSession(s.sessionId, s.cwd)}
          onRefresh={() => void onRefreshSessions()}
          onClose={() => dispatch({ type: "SET_OVERLAY", overlay: null })}
        />
      );
    case "diagnostics":
      return (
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
      );
    case "doctor":
      return (
        <DoctorModal
          cwd={cwd}
          theme={theme}
          terminalWidth={width}
          onCopyReport={(reportText) => {
            copyPayload(reportText, "/doctor report", true);
          }}
          onClose={() => dispatch({ type: "SET_OVERLAY", overlay: null })}
        />
      );
    case "diff_drawer":
      return (
        <DiffDrawer
          cwd={cwd}
          theme={theme}
          syntaxStyle={syntaxStyle}
          terminalWidth={width}
          terminalHeight={height}
          onSubmitComments={(promptText) => {
            dispatch({ type: "SET_TAB", tab: "chat" });
            showToast("Submitted diff review comments to AGY", "success");
            void onSubmitPrompt(promptText);
          }}
          onClose={() => dispatch({ type: "SET_OVERLAY", overlay: null })}
        />
      );
    case "artifacts":
      return (
        <ArtifactReviewModal
          sessionId={state.sessionId}
          theme={theme}
          syntaxStyle={syntaxStyle}
          terminalWidth={width}
          terminalHeight={height}
          initialQuery={artifactInitialQuery}
          onApprove={(art, promptText) => {
            dispatch({ type: "SET_TAB", tab: "chat" });
            showToast(`Approved ${art.name} — proceeding`, "success");
            void onSubmitPrompt(promptText);
          }}
          onSubmitComments={(art, promptText) => {
            dispatch({ type: "SET_TAB", tab: "chat" });
            showToast(`Sent ${art.comments.length} comment(s) on ${art.name}`, "info");
            void onSubmitPrompt(promptText);
          }}
          onClose={() => dispatch({ type: "SET_OVERLAY", overlay: null })}
        />
      );
    case "history_search":
      return (
        <HistorySearchModal
          history={state.inputHistory}
          theme={theme}
          terminalWidth={width}
          terminalHeight={height}
          onSelect={(promptText) => {
            dispatch({ type: "SET_TAB", tab: "chat" });
            onInsertPromptDraft?.(promptText);
            showToast("Inserted prompt from history", "info");
          }}
          onClose={() => dispatch({ type: "SET_OVERLAY", overlay: null })}
        />
      );
    case "terminal":
      return (
        <EmbeddedTerminalDrawer
          cwd={cwd}
          theme={theme}
          terminalWidth={width}
          terminalHeight={height}
          disableSpawn={isOffline}
          onClose={() => dispatch({ type: "SET_OVERLAY", overlay: null })}
        />
      );
    case "pending_writes":
      return (
        <PendingWritesModal
          theme={theme}
          syntaxStyle={syntaxStyle}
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
      );
    case "hatch_card":
      return (
        <HatchCardModal
          theme={theme}
          syntaxStyle={syntaxStyle}
          terminalWidth={width}
          terminalHeight={height}
          onApproved={(res) => {
            void onStartNewSession();
            dispatch({ type: "PUSH_SYSTEM_NOTICE", text: res.message });
            showToast("Hatched & activated", "success");
          }}
          onTweak={() => {
            showToast("Reply with your tweaks to update the Hatch Card", "info");
          }}
          onSkipped={() => {
            void onStartNewSession();
            dispatch({
              type: "PUSH_SYSTEM_NOTICE",
              text: "✓ Onboarding skipped and BOOTSTRAP.md archived (0 extra tokens). Run `/onboard` anytime to hatch later.",
            });
            showToast("Onboarding skipped (BOOTSTRAP.md archived)", "info");
          }}
          onClose={() => dispatch({ type: "SET_OVERLAY", overlay: null })}
        />
      );
    case "remote":
      return (
        <RemoteControlModal
          cwd={cwd}
          theme={theme}
          terminalWidth={width}
          onCopyCommand={(cmd, label) => {
            copyPayload(cmd, label, false);
          }}
          onClose={() => dispatch({ type: "SET_OVERLAY", overlay: null })}
        />
      );
    case "search":
      return (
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
      );
    case "insights":
      return insightsReport ? (
        <InsightsModal
          theme={theme}
          terminalWidth={width}
          report={insightsReport}
          onRefresh={() => {
            onRefreshInsights(true);
            showToast("Re-synced session insights", "info");
          }}
          onExportMd={() => {
            dispatch({ type: "SET_OVERLAY", overlay: null });
            void onSubmitPrompt("/save md");
          }}
          onClose={() => dispatch({ type: "SET_OVERLAY", overlay: null })}
        />
      ) : null;
    case "curator":
      return curatorInventory ? (
        <CuratorModal
          theme={theme}
          terminalWidth={width}
          inventory={curatorInventory}
          onArchiveSkill={(entry: CuratedSkillEntry) => {
            try {
              const res = archiveSkill(entry.dir);
              onRefreshCurator();
              showToast(`Archived ${res.name} + .tar.gz backup`, "success");
            } catch (err) {
              showToast(err instanceof Error ? err.message : String(err), "error");
            }
          }}
          onRefresh={() => {
            onRefreshCurator();
            showToast("Rescanned skills hygiene", "info");
          }}
          onClose={() => dispatch({ type: "SET_OVERLAY", overlay: null })}
        />
      ) : null;
    case "agents":
      return (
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
              onRefreshSchedules();
              showToast(`Schedule ${job.name}: ${res.outcome === "held_quota" ? res.output : res.job.lastStatus}`, res.ok ? "success" : "warning");
            });
          }}
          onToggleSchedule={(jobId) => {
            toggleSchedule(jobId);
            onRefreshSchedules();
          }}
          onStopAllFanOut={() => {
            void onStopAllFanOut();
          }}
          onClose={() => dispatch({ type: "SET_OVERLAY", overlay: null })}
        />
      );
    case "hub":
      return (
        <MissionControlModal
          theme={theme}
          terminalWidth={width}
          cwd={cwd}
          showToast={showToast}
          onPushNotice={(text) => dispatch({ type: "PUSH_SYSTEM_NOTICE", text })}
          onClose={() => dispatch({ type: "SET_OVERLAY", overlay: null })}
        />
      );
    case "fleet":
    case "packs":
      return (
        <FleetPacksModal
          theme={theme}
          terminalWidth={width}
          cwd={cwd}
          initialTab={state.activeOverlay === "packs" ? "packs" : "fleet"}
          showToast={showToast}
          onPushNotice={(text) => dispatch({ type: "PUSH_SYSTEM_NOTICE", text })}
          onInsertPromptDraft={onInsertPromptDraft}
          onClose={() => dispatch({ type: "SET_OVERLAY", overlay: null })}
        />
      );
    case "kanban":
      return (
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
            onRefreshKanban();
          }}
          onDispatchTask={(task) => {
            const store = new KanbanStore();
            try {
              store.updateStatus(task.id, "in_progress");
            } finally {
              store.close();
            }
            onRefreshKanban();
            void onSubmitPrompt(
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
            onRefreshKanban();
          }}
          onClose={() => dispatch({ type: "SET_OVERLAY", overlay: null })}
        />
      );
    case "setup":
      return (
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
      );
    default:
      return null;
  }
}
