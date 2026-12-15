import type {
  AcpAvailableCommand,
  AcpContextUsage,
  AcpModeInfo,
  AcpModelInfo,
  AcpPermissionRequest,
  AcpPlanEntry,
  AcpSessionSummary,
  AcpToolCall,
  AcpTurnUsage,
  AgentActivityState,
} from "../acp/types.js";
import { resolveThemeForModel } from "../themes/builtins.js";
import type { ToastLevel, ToastNotice } from "../ui/ToastHost.js";
import { buildUnifiedDiff } from "../utils/format.js";
import {
  createInitialCacheClock,
  recordTurnInCacheClock,
  resetCacheClock,
  type PromptCacheClockState,
} from "./cacheClock.js";
import type { GoalContract, LoopState } from "./autonomy.js";
import type { LocalCustomizations } from "./discovery.js";
import {
  createWorkspaceTabSnapshot,
  type SubagentActivity,
  type WorkspaceTabSnapshot,
} from "./orchestration.js";
import type { FirstPartyQuotaSnapshot } from "./quota.js";
import {
  DEFAULT_TOKEN_GUARD_CONFIG,
  type TokenGuardConfig,
} from "./tokenGuardConfig.js";

export type CockpitTab = "chat" | "context" | "sessions" | "customizations" | "config" | "eikons";

export const COCKPIT_TABS: Array<{ id: CockpitTab; key: string; label: string; icon: string }> = [
  { id: "chat", key: "1", label: "Chat", icon: "◈" },
  { id: "context", key: "2", label: "Context", icon: "◔" },
  { id: "sessions", key: "3", label: "Sessions", icon: "☰" },
  { id: "customizations", key: "4", label: "Skills", icon: "❖" },
  { id: "config", key: "5", label: "Config", icon: "⚙" },
  { id: "eikons", key: "6", label: "Eikons", icon: "⣿" },
];

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  thought?: string;
  toolCalls?: AcpToolCall[];
  modelBadge?: string;
  timestamp: number;
  streaming?: boolean;
}

export interface TurnUsageSnapshot {
  turn: number;
  timestamp: number;
  usage: AcpTurnUsage;
}

export type ActiveOverlay =
  | "model_picker"
  | "session_switcher"
  | "diagnostics"
  | "setup"
  | "remote"
  | "doctor"
  | "diff_drawer"
  | "artifacts"
  | "history_search"
  | "terminal"
  | "pending_writes"
  | "hatch_card"
  | "search"
  | "insights"
  | "curator"
  | "agents"
  | "fleet"
  | "packs"
  | "kanban"
  | "hub"
  | null;
export type ReasoningEffort = "none" | "low" | "medium" | "high" | "xhigh" | "max";
export type ChatDensity = "comfortable" | "compact";
export type ApprovalGuardianSetting = "off" | "advisory" | "smart";

export interface AppState {
  activeTab: CockpitTab;
  themeId: string;
  autoThemeByModel: boolean;
  eikonPreset: "braille" | "d30";
  pinnedEikonId: string | null;
  showSidebar: boolean;
  showThoughtCloud: boolean;
  showCommandPalette: boolean;
  activeOverlay: ActiveOverlay;
  toast: ToastNotice | null;
  soundEnabled: boolean;
  effort: ReasoningEffort;
  focusMode: boolean;
  density: ChatDensity;
  showDetails: boolean;
  wakeActive: boolean;
  approvalGuardianMode: ApprovalGuardianSetting;
  queuedPrompts: string[];

  // Connection & Session
  cwd: string;
  gitBranch: string;
  agentInfo: string;
  activity: AgentActivityState;
  statusNote: string;
  turnStartedAt: number | null;
  sessionId: string | null;
  sessionTitle: string;
  models: AcpModelInfo[];
  currentModelId: string;
  modes: AcpModeInfo[];
  currentModeId: string;
  availableCommands: AcpAvailableCommand[];
  sessions: AcpSessionSummary[];
  isRefreshingSessions: boolean;

  // Live Conversation
  messages: ChatMessage[];
  activeThought: string;
  plan: AcpPlanEntry[];
  pendingPermission: AcpPermissionRequest | null;
  contextUsage: AcpContextUsage;
  turnHistory: TurnUsageSnapshot[];

  // First-Party Telemetry & Guardrails
  quota: FirstPartyQuotaSnapshot | null;
  cacheClock: PromptCacheClockState;
  tokenGuard: TokenGuardConfig;

  // Phase 3+ Autonomy & Multi-Session Orchestration
  goalContract: GoalContract | null;
  loopState: LoopState | null;
  workspaceTabs: WorkspaceTabSnapshot[];
  activeWorkspaceTabId: string;
  subagents: SubagentActivity[];

  // Local Discovery & Diagnostics
  customizations: LocalCustomizations;
  stderrLogs: string[];
  inputHistory: string[];
}

export type AppAction =
  | { type: "SET_TAB"; tab: CockpitTab }
  | { type: "SET_THEME"; themeId: string; manual?: boolean }
  | { type: "TOGGLE_AUTO_MORPH" }
  | { type: "SET_EIKON_PRESET"; preset: "braille" | "d30" }
  | { type: "SET_PINNED_EIKON"; eikonId: string | null }
  | { type: "TOGGLE_SIDEBAR" }
  | { type: "TOGGLE_THOUGHT_CLOUD" }
  | { type: "TOGGLE_PALETTE"; open?: boolean }
  | { type: "SET_OVERLAY"; overlay: ActiveOverlay }
  | { type: "SHOW_TOAST"; message: string; level?: ToastLevel }
  | { type: "DISMISS_TOAST"; id?: string }
  | { type: "TOGGLE_SOUND" }
  | { type: "SET_EFFORT"; effort: ReasoningEffort }
  | { type: "SET_QUOTA"; quota: FirstPartyQuotaSnapshot }
  | { type: "SET_TOKEN_GUARD"; config: TokenGuardConfig }
  | {
      type: "APPLY_SETUP_CONFIG";
      themeId: string;
      autoThemeByModel: boolean;
      eikonPreset: "braille" | "d30";
      effort: ReasoningEffort;
      tokenGuard: TokenGuardConfig;
      customizations?: LocalCustomizations;
    }
  | { type: "SET_REFRESHING_SESSIONS"; refreshing: boolean }
  | { type: "SET_AGENT_INFO"; info: string }
  | { type: "SET_ACTIVITY"; activity: AgentActivityState; note?: string }
  | {
      type: "SESSION_READY";
      sessionId: string;
      models?: AcpModelInfo[];
      currentModelId?: string;
      modes?: AcpModeInfo[];
      currentModeId?: string;
      clearMessages?: boolean;
      title?: string;
    }
  | { type: "SET_SESSIONS"; sessions: AcpSessionSummary[] }
  | { type: "SET_MODEL"; modelId: string }
  | { type: "SET_MODE"; modeId: string }
  | { type: "SET_CUSTOMIZATIONS"; customizations: LocalCustomizations }
  | { type: "PUSH_USER_MESSAGE"; text: string }
  | { type: "PUSH_SYSTEM_NOTICE"; text: string }
  | { type: "PATCH_MESSAGE_CONTENT"; messageId: string; content: string }
  | { type: "ACP_SESSION_UPDATE"; update: Record<string, unknown> }
  | { type: "TURN_FINISHED"; stopReason?: string; usage?: Partial<AcpTurnUsage>; wasCompact?: boolean }
  | { type: "CONTEXT_COMPACTED"; used?: number }
  | { type: "SET_PERMISSION"; req: AcpPermissionRequest | null }
  | { type: "APPEND_STDERR"; line: string }
  | { type: "CLEAR_CHAT" }
  | { type: "TOGGLE_FOCUS_MODE"; value?: boolean }
  | { type: "SET_DENSITY"; density: ChatDensity }
  | { type: "TOGGLE_DETAILS"; value?: boolean }
  | { type: "SET_WAKE_ACTIVE"; active: boolean }
  | { type: "SET_GUARDIAN_MODE"; mode: ApprovalGuardianSetting }
  | { type: "ENQUEUE_PROMPT"; text: string }
  | { type: "SHIFT_QUEUED_PROMPT" }
  | { type: "CLEAR_QUEUED_PROMPTS" }
  | { type: "REWIND_LAST_TURN" }
  | { type: "SET_GOAL"; goal: GoalContract | null }
  | { type: "SET_LOOP"; loop: LoopState | null }
  | { type: "UPSERT_SUBAGENT"; subagent: SubagentActivity }
  | { type: "MARK_SUBAGENTS_CANCELLED"; ids: string[] }
  | { type: "ADD_WORKSPACE_TAB"; tab: WorkspaceTabSnapshot; activate?: boolean }
  | { type: "SWITCH_WORKSPACE_TAB"; tabId: string; gitBranch?: string }
  | { type: "CLOSE_WORKSPACE_TAB"; tabId: string };

export function createInitialAppState(init: {
  cwd: string;
  gitBranch: string;
  themeId: string;
  autoThemeByModel: boolean;
  eikonPreset: "braille" | "d30";
  pinnedEikonId: string | null;
  showSidebar: boolean;
  showThoughtCloud: boolean;
  soundEnabled: boolean;
  customizations: LocalCustomizations;
  effort?: ReasoningEffort;
  tokenGuard?: TokenGuardConfig;
  density?: ChatDensity;
  showDetails?: boolean;
  approvalGuardianMode?: ApprovalGuardianSetting;
}): AppState {
  const tokenGuard = init.tokenGuard ?? { ...DEFAULT_TOKEN_GUARD_CONFIG };
  const initialTab = createWorkspaceTabSnapshot({
    cwd: init.cwd,
    sessionId: null,
    currentModelId: "",
    currentModeId: "default",
  });
  return {
    activeTab: "chat",
    themeId: init.themeId,
    autoThemeByModel: init.autoThemeByModel,
    eikonPreset: init.eikonPreset,
    pinnedEikonId: init.pinnedEikonId,
    showSidebar: init.showSidebar,
    showThoughtCloud: init.showThoughtCloud,
    showCommandPalette: false,
    activeOverlay: null,
    toast: null,
    soundEnabled: init.soundEnabled,
    effort: init.effort ?? "high",
    focusMode: false,
    density: init.density ?? "comfortable",
    showDetails: init.showDetails ?? false,
    wakeActive: false,
    approvalGuardianMode: init.approvalGuardianMode ?? "off",
    queuedPrompts: [],
    cwd: init.cwd,
    gitBranch: init.gitBranch,
    agentInfo: "Antigravity ACP",
    activity: "connecting",
    statusNote: "Launching agy acp...",
    turnStartedAt: null,
    sessionId: null,
    sessionTitle: "",
    models: [],
    currentModelId: "",
    modes: [],
    currentModeId: "default",
    availableCommands: [],
    sessions: [],
    isRefreshingSessions: false,
    messages: [],
    activeThought: "",
    plan: [],
    pendingPermission: null,
    contextUsage: { used: 0, size: 1_048_576 },
    turnHistory: [],
    quota: null,
    cacheClock: createInitialCacheClock(tokenGuard.coldCacheIdleSeconds),
    tokenGuard,
    goalContract: null,
    loopState: null,
    workspaceTabs: [initialTab],
    activeWorkspaceTabId: initialTab.id,
    subagents: [],
    customizations: init.customizations,
    stderrLogs: [],
    inputHistory: [],
  };
}

function extractTextFromContent(content: unknown): string {
  if (!content) return "";
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map(extractTextFromContent).filter(Boolean).join("\n");
  }
  if (typeof content === "object") {
    const obj = content as Record<string, unknown>;
    if (typeof obj.text === "string") return obj.text;
    if (obj.content) return extractTextFromContent(obj.content);
  }
  return "";
}

function extractDiffFromToolContent(
  content: unknown,
): { diffText?: string; diffPath?: string } {
  if (!Array.isArray(content)) return {};
  const parts: string[] = [];
  let firstPath: string | undefined;
  for (const item of content) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    if (obj.type === "diff" && typeof obj.path === "string") {
      if (!firstPath) firstPath = obj.path;
      const oldText = typeof obj.oldText === "string" ? obj.oldText : "";
      const newText = typeof obj.newText === "string" ? obj.newText : "";
      const unified = buildUnifiedDiff(oldText, newText, obj.path);
      if (unified) parts.push(unified);
    }
  }
  return {
    diffText: parts.length > 0 ? parts.join("\n") : undefined,
    diffPath: firstPath,
  };
}

function extractLocations(raw: unknown): Array<{ path: string; line?: number }> | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: Array<{ path: string; line?: number }> = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    if (typeof obj.path === "string" && obj.path) {
      out.push({
        path: obj.path,
        line: typeof obj.line === "number" ? obj.line : undefined,
      });
    }
  }
  return out.length > 0 ? out : undefined;
}

function ensureStreamingAssistant(messages: ChatMessage[], modelBadge: string): ChatMessage[] {
  const last = messages[messages.length - 1];
  if (last && last.role === "assistant" && last.streaming) {
    return messages;
  }
  return [
    ...messages,
    {
      id: `asst-${Date.now()}-${messages.length}`,
      role: "assistant",
      content: "",
      thought: "",
      toolCalls: [],
      modelBadge,
      timestamp: Date.now(),
      streaming: true,
    },
  ];
}

export function appReducer(state: AppState, action: AppAction): AppState {
  switch (action.type) {
    case "SET_TAB":
      return { ...state, activeTab: action.tab, showCommandPalette: false, activeOverlay: null };
    case "SET_THEME":
      return {
        ...state,
        themeId: action.themeId,
        autoThemeByModel: action.manual ? false : state.autoThemeByModel,
      };
    case "TOGGLE_AUTO_MORPH": {
      const next = !state.autoThemeByModel;
      const nextThemeId =
        next && state.currentModelId ? resolveThemeForModel(state.currentModelId).id : state.themeId;
      return { ...state, autoThemeByModel: next, themeId: nextThemeId };
    }
    case "SET_EIKON_PRESET":
      return { ...state, eikonPreset: action.preset };
    case "SET_PINNED_EIKON":
      return { ...state, pinnedEikonId: action.eikonId };
    case "TOGGLE_SIDEBAR":
      return { ...state, showSidebar: !state.showSidebar };
    case "TOGGLE_THOUGHT_CLOUD":
      return { ...state, showThoughtCloud: !state.showThoughtCloud };
    case "TOGGLE_PALETTE": {
      const next = action.open !== undefined ? action.open : !state.showCommandPalette;
      return {
        ...state,
        showCommandPalette: next,
        activeOverlay: next ? null : state.activeOverlay,
      };
    }
    case "SET_OVERLAY":
      return {
        ...state,
        activeOverlay: action.overlay,
        showCommandPalette: action.overlay ? false : state.showCommandPalette,
      };
    case "SHOW_TOAST":
      return {
        ...state,
        toast: {
          id: `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          message: action.message,
          level: action.level ?? "info",
          createdAt: Date.now(),
        },
      };
    case "DISMISS_TOAST":
      if (action.id && state.toast && state.toast.id !== action.id) return state;
      return { ...state, toast: null };
    case "TOGGLE_SOUND":
      return { ...state, soundEnabled: !state.soundEnabled };
    case "SET_EFFORT":
      return { ...state, effort: action.effort };
    case "SET_QUOTA":
      return { ...state, quota: action.quota };
    case "SET_TOKEN_GUARD":
      return {
        ...state,
        tokenGuard: action.config,
        cacheClock: {
          ...state.cacheClock,
          warmTtlSeconds: action.config.coldCacheIdleSeconds,
        },
      };
    case "APPLY_SETUP_CONFIG":
      return {
        ...state,
        themeId: action.themeId,
        autoThemeByModel: action.autoThemeByModel,
        eikonPreset: action.eikonPreset,
        effort: action.effort,
        tokenGuard: action.tokenGuard,
        cacheClock: {
          ...state.cacheClock,
          warmTtlSeconds: action.tokenGuard.coldCacheIdleSeconds,
        },
        customizations: action.customizations ?? state.customizations,
        activeOverlay: null,
      };
    case "SET_REFRESHING_SESSIONS":
      return { ...state, isRefreshingSessions: action.refreshing };
    case "SET_AGENT_INFO":
      return { ...state, agentInfo: action.info };
    case "SET_ACTIVITY":
      return {
        ...state,
        activity: action.activity,
        statusNote: action.note ?? state.statusNote,
      };
    case "SESSION_READY": {
      const modelId = action.currentModelId ?? state.currentModelId;
      const morphedTheme =
        state.autoThemeByModel && modelId ? resolveThemeForModel(modelId).id : state.themeId;
      return {
        ...state,
        themeId: morphedTheme,
        sessionId: action.sessionId,
        sessionTitle: action.title ?? (action.clearMessages ? "" : state.sessionTitle),
        models: action.models ?? state.models,
        currentModelId: modelId,
        modes: action.modes ?? state.modes,
        currentModeId: action.currentModeId ?? state.currentModeId,
        messages: action.clearMessages ? [] : state.messages,
        plan: action.clearMessages ? [] : state.plan,
        activeThought: action.clearMessages ? "" : state.activeThought,
        turnStartedAt: null,
        cacheClock: action.clearMessages
          ? resetCacheClock(state.cacheClock, modelId)
          : { ...state.cacheClock, modelId: modelId || state.cacheClock.modelId },
        activity: "idle",
        statusNote: "Ready",
      };
    }
    case "SET_SESSIONS":
      return { ...state, sessions: action.sessions, isRefreshingSessions: false };
    case "SET_MODEL": {
      const morphedTheme = state.autoThemeByModel
        ? resolveThemeForModel(action.modelId).id
        : state.themeId;
      const modelChanged = state.currentModelId !== "" && state.currentModelId !== action.modelId;
      return {
        ...state,
        currentModelId: action.modelId,
        themeId: morphedTheme,
        cacheClock: modelChanged
          ? resetCacheClock(state.cacheClock, action.modelId)
          : { ...state.cacheClock, modelId: action.modelId },
      };
    }
    case "SET_MODE":
      return { ...state, currentModeId: action.modeId };
    case "SET_CUSTOMIZATIONS":
      return { ...state, customizations: action.customizations };
    case "PUSH_USER_MESSAGE": {
      const nextHistory =
        state.inputHistory[state.inputHistory.length - 1] === action.text
          ? state.inputHistory
          : [...state.inputHistory.slice(-99), action.text];
      return {
        ...state,
        activeThought: "",
        activity: "thinking",
        statusNote: "Thinking...",
        turnStartedAt: Date.now(),
        inputHistory: nextHistory,
        messages: [
          ...state.messages,
          {
            id: `usr-${Date.now()}-${state.messages.length}`,
            role: "user",
            content: action.text,
            timestamp: Date.now(),
          },
        ],
      };
    }
    case "PUSH_SYSTEM_NOTICE":
      return {
        ...state,
        messages: [
          ...state.messages,
          {
            id: `sys-${Date.now()}-${state.messages.length}`,
            role: "system",
            content: action.text,
            timestamp: Date.now(),
          },
        ],
      };
    case "PATCH_MESSAGE_CONTENT":
      return {
        ...state,
        messages: state.messages.map((m) =>
          m.id === action.messageId ? { ...m, content: action.content } : m,
        ),
      };
    case "CLEAR_CHAT":
      return { ...state, messages: [], activeThought: "", plan: [] };
    case "SET_PERMISSION":
      return {
        ...state,
        pendingPermission: action.req,
        activity: action.req ? "approving" : state.activity === "approving" ? "tool_use" : state.activity,
        statusNote: action.req ? "Awaiting approval" : "Resuming...",
      };
    case "APPEND_STDERR":
      return { ...state, stderrLogs: [...state.stderrLogs.slice(-79), action.line] };
    case "TURN_FINISHED": {
      const msgs = state.messages.map((m, idx) =>
        idx === state.messages.length - 1 && m.streaming ? { ...m, streaming: false } : m,
      );
      let nextTurnHistory = state.turnHistory;
      let nextContext = state.contextUsage;
      if (action.usage && (action.usage.totalTokens || action.usage.inputTokens)) {
        const u: AcpTurnUsage = {
          inputTokens: Number(action.usage.inputTokens ?? 0),
          outputTokens: Number(action.usage.outputTokens ?? 0),
          cachedReadTokens: Number(action.usage.cachedReadTokens ?? 0),
          cachedWriteTokens: Number(action.usage.cachedWriteTokens ?? 0),
          thoughtTokens: Number(action.usage.thoughtTokens ?? 0),
          totalTokens: Number(
            action.usage.totalTokens ??
              Number(action.usage.inputTokens ?? 0) + Number(action.usage.outputTokens ?? 0),
          ),
        };
        const promptWindowTokens = u.inputTokens + u.cachedReadTokens;
        const measuredUsed = promptWindowTokens > 0 ? promptWindowTokens : u.totalTokens;
        nextContext = {
          ...state.contextUsage,
          used:
            action.wasCompact
              ? measuredUsed
              : measuredUsed > 0 && state.contextUsage.used > measuredUsed * 1.4
                ? measuredUsed
                : Math.max(state.contextUsage.used, measuredUsed),
          turnUsage: u,
        };
        nextTurnHistory = [
          ...state.turnHistory.slice(-29),
          { turn: state.turnHistory.length + 1, timestamp: Date.now(), usage: u },
        ];
      }
      const nextCacheClock = recordTurnInCacheClock(
        state.cacheClock,
        nextContext.turnUsage,
        state.currentModelId,
        Date.now(),
      );
      return {
        ...state,
        messages: msgs,
        activity: "idle",
        turnStartedAt: null,
        statusNote: action.stopReason === "cancelled" ? "Cancelled" : "Ready",
        contextUsage: nextContext,
        turnHistory: nextTurnHistory,
        cacheClock: nextCacheClock,
      };
    }
    case "CONTEXT_COMPACTED": {
      const nextUsed =
        typeof action.used === "number" && Number.isFinite(action.used) && action.used >= 0
          ? action.used
          : 0;
      return {
        ...state,
        contextUsage: {
          ...state.contextUsage,
          used: nextUsed,
        },
        cacheClock: resetCacheClock(state.cacheClock, state.currentModelId),
      };
    }
    case "ACP_SESSION_UPDATE": {
      const u = action.update;
      const kind = String(u.sessionUpdate ?? "");
      const activeBadge = state.currentModelId
        ? resolveThemeForModel(state.currentModelId).responseLabel
        : "Antigravity";

      if (kind === "session_info_update") {
        const title = typeof u.title === "string" ? u.title : state.sessionTitle;
        return { ...state, sessionTitle: title };
      }
      if (kind === "current_mode_update" && typeof u.currentModeId === "string") {
        return { ...state, currentModeId: u.currentModeId };
      }
      if (kind === "available_commands_update" && Array.isArray(u.availableCommands)) {
        return { ...state, availableCommands: u.availableCommands as AcpAvailableCommand[] };
      }
      if (kind === "plan" && Array.isArray(u.entries)) {
        return { ...state, plan: u.entries as AcpPlanEntry[] };
      }
      if (kind === "usage_update") {
        const used = Number(u.used ?? state.contextUsage.used);
        const size = Number(u.size ?? state.contextUsage.size) || 1_048_576;
        const meta = u._meta as { antigravity?: { turnUsage?: Partial<AcpTurnUsage> } } | undefined;
        const rawTurn = meta?.antigravity?.turnUsage;
        const turnUsage: AcpTurnUsage | undefined = rawTurn
          ? {
              inputTokens: Number(rawTurn.inputTokens ?? 0),
              outputTokens: Number(rawTurn.outputTokens ?? 0),
              cachedReadTokens: Number(rawTurn.cachedReadTokens ?? 0),
              cachedWriteTokens: Number(rawTurn.cachedWriteTokens ?? 0),
              thoughtTokens: Number(rawTurn.thoughtTokens ?? 0),
              totalTokens: Number(rawTurn.totalTokens ?? used),
            }
          : state.contextUsage.turnUsage;
        return { ...state, contextUsage: { used, size, turnUsage } };
      }
      if (kind === "user_message_chunk") {
        const chunk = extractTextFromContent(u.content);
        if (!chunk) return state;
        const last = state.messages[state.messages.length - 1];
        if (last && last.role === "user") {
          const updated = [...state.messages];
          updated[updated.length - 1] = { ...last, content: last.content + chunk };
          return { ...state, messages: updated };
        }
        return {
          ...state,
          messages: [
            ...state.messages,
            { id: `usr-re-${state.messages.length}`, role: "user", content: chunk, timestamp: Date.now() },
          ],
        };
      }
      if (kind === "agent_thought_chunk") {
        const chunk = extractTextFromContent(u.content);
        if (!chunk) return state;
        const msgs = ensureStreamingAssistant(state.messages, activeBadge);
        const last = msgs[msgs.length - 1];
        const nextMsgs = [...msgs];
        nextMsgs[nextMsgs.length - 1] = { ...last, thought: (last.thought ?? "") + chunk };
        return {
          ...state,
          messages: nextMsgs,
          activeThought: (state.activeThought + chunk).slice(-4000),
          activity: state.pendingPermission ? "approving" : "thinking",
          statusNote: "Reasoning...",
        };
      }
      if (kind === "agent_message_chunk") {
        const chunk = extractTextFromContent(u.content);
        if (!chunk) return state;
        const msgs = ensureStreamingAssistant(state.messages, activeBadge);
        const last = msgs[msgs.length - 1];
        const nextMsgs = [...msgs];
        nextMsgs[nextMsgs.length - 1] = { ...last, content: last.content + chunk };
        return {
          ...state,
          messages: nextMsgs,
          activity: state.pendingPermission ? "approving" : "working",
          statusNote: "Streaming...",
        };
      }
      if (kind === "tool_call" || kind === "tool_call_update") {
        const toolCallId = String(u.toolCallId ?? `tc-${Date.now()}`);
        const msgs = ensureStreamingAssistant(state.messages, activeBadge);
        const last = msgs[msgs.length - 1];
        const existingCalls = [...(last.toolCalls ?? [])];
        const idx = existingCalls.findIndex((c) => c.toolCallId === toolCallId);
        const outputText = extractTextFromContent(u.content);
        const { diffText, diffPath } = extractDiffFromToolContent(u.content);
        const locations = extractLocations(u.locations);
        const status =
          typeof u.status === "string"
            ? u.status
            : idx >= 0
              ? existingCalls[idx].status
              : "in_progress";
        const isDone = status === "completed" || status === "failed";

        if (idx >= 0) {
          const prev = existingCalls[idx];
          existingCalls[idx] = {
            ...prev,
            title: typeof u.title === "string" && u.title ? u.title : prev.title,
            kind: typeof u.kind === "string" ? u.kind : prev.kind,
            status,
            rawInput: u.rawInput !== undefined ? u.rawInput : prev.rawInput,
            rawOutput: u.rawOutput !== undefined ? u.rawOutput : prev.rawOutput,
            outputText: outputText || prev.outputText,
            diffText: diffText || prev.diffText,
            diffPath: diffPath || prev.diffPath,
            locations: locations ?? prev.locations,
            completedAt: isDone ? Date.now() : prev.completedAt,
          };
        } else {
          existingCalls.push({
            toolCallId,
            title: String(u.title ?? u.kind ?? "tool"),
            kind: typeof u.kind === "string" ? u.kind : undefined,
            status,
            rawInput: u.rawInput,
            rawOutput: u.rawOutput,
            outputText: outputText || undefined,
            diffText,
            diffPath,
            locations,
            startedAt: Date.now(),
            completedAt: isDone ? Date.now() : undefined,
          });
        }

        const nextMsgs = [...msgs];
        nextMsgs[nextMsgs.length - 1] = { ...last, toolCalls: existingCalls };
        return {
          ...state,
          messages: nextMsgs,
          activity: state.pendingPermission ? "approving" : isDone ? "working" : "tool_use",
          statusNote: isDone ? "Processing result..." : `Tool: ${String(u.title ?? u.kind ?? "running")}`,
        };
      }
      return state;
    }
    case "TOGGLE_FOCUS_MODE":
      return {
        ...state,
        focusMode: action.value !== undefined ? action.value : !state.focusMode,
      };
    case "SET_DENSITY":
      return { ...state, density: action.density };
    case "TOGGLE_DETAILS":
      return {
        ...state,
        showDetails: action.value !== undefined ? action.value : !state.showDetails,
      };
    case "SET_WAKE_ACTIVE":
      return { ...state, wakeActive: action.active };
    case "SET_GUARDIAN_MODE":
      return { ...state, approvalGuardianMode: action.mode };
    case "ENQUEUE_PROMPT":
      return { ...state, queuedPrompts: [...state.queuedPrompts, action.text] };
    case "SHIFT_QUEUED_PROMPT":
      return { ...state, queuedPrompts: state.queuedPrompts.slice(1) };
    case "CLEAR_QUEUED_PROMPTS":
      return { ...state, queuedPrompts: [] };
    case "REWIND_LAST_TURN": {
      let lastUserIdx = -1;
      for (let i = state.messages.length - 1; i >= 0; i--) {
        if (state.messages[i].role === "user") {
          lastUserIdx = i;
          break;
        }
      }
      if (lastUserIdx < 0) return state;
      return {
        ...state,
        messages: state.messages.slice(0, lastUserIdx),
        activeThought: "",
      };
    }
    case "SET_GOAL":
      return { ...state, goalContract: action.goal };
    case "SET_LOOP":
      return { ...state, loopState: action.loop };
    case "UPSERT_SUBAGENT": {
      const idx = state.subagents.findIndex((s) => s.id === action.subagent.id);
      const next =
        idx >= 0
          ? state.subagents.map((s, i) => (i === idx ? action.subagent : s))
          : [...state.subagents.slice(-24), action.subagent];
      return { ...state, subagents: next };
    }
    case "MARK_SUBAGENTS_CANCELLED": {
      const idSet = new Set(action.ids);
      const now = Date.now();
      return {
        ...state,
        subagents: state.subagents.map((s) =>
          idSet.has(s.id) && s.status === "running"
            ? { ...s, status: "cancelled", finishedAt: now, summary: "Cancelled by stop fan-out" }
            : s,
        ),
      };
    }
    case "ADD_WORKSPACE_TAB": {
      const synced = state.workspaceTabs.map((t) =>
        t.id === state.activeWorkspaceTabId
          ? {
              ...t,
              cwd: state.cwd,
              sessionId: state.sessionId,
              sessionTitle: state.sessionTitle || t.sessionTitle,
              currentModelId: state.currentModelId,
              currentModeId: state.currentModeId,
              messages: state.messages,
              plan: state.plan,
              contextUsage: state.contextUsage,
            }
          : t,
      );
      const nextTabs = [...synced, action.tab];
      if (!action.activate) {
        return { ...state, workspaceTabs: nextTabs };
      }
      return {
        ...state,
        workspaceTabs: nextTabs,
        activeWorkspaceTabId: action.tab.id,
        cwd: action.tab.cwd,
        sessionId: action.tab.sessionId,
        sessionTitle: action.tab.sessionTitle,
        currentModelId: action.tab.currentModelId || state.currentModelId,
        currentModeId: action.tab.currentModeId || state.currentModeId,
        messages: action.tab.messages,
        plan: action.tab.plan,
        contextUsage: action.tab.contextUsage,
        activeThought: "",
      };
    }
    case "SWITCH_WORKSPACE_TAB": {
      if (action.tabId === state.activeWorkspaceTabId) return state;
      const target = state.workspaceTabs.find((t) => t.id === action.tabId);
      if (!target) return state;
      const synced = state.workspaceTabs.map((t) =>
        t.id === state.activeWorkspaceTabId
          ? {
              ...t,
              cwd: state.cwd,
              sessionId: state.sessionId,
              sessionTitle: state.sessionTitle || t.sessionTitle,
              currentModelId: state.currentModelId,
              currentModeId: state.currentModeId,
              messages: state.messages,
              plan: state.plan,
              contextUsage: state.contextUsage,
            }
          : t,
      );
      return {
        ...state,
        workspaceTabs: synced,
        activeWorkspaceTabId: target.id,
        cwd: target.cwd,
        gitBranch: action.gitBranch ?? state.gitBranch,
        sessionId: target.sessionId,
        sessionTitle: target.sessionTitle,
        currentModelId: target.currentModelId || state.currentModelId,
        currentModeId: target.currentModeId || state.currentModeId,
        messages: target.messages,
        plan: target.plan,
        contextUsage: target.contextUsage,
        activeThought: "",
      };
    }
    case "CLOSE_WORKSPACE_TAB": {
      if (state.workspaceTabs.length <= 1) return state;
      const remaining = state.workspaceTabs.filter((t) => t.id !== action.tabId);
      if (remaining.length === state.workspaceTabs.length) return state;
      if (action.tabId !== state.activeWorkspaceTabId) {
        return { ...state, workspaceTabs: remaining };
      }
      const nextActive = remaining[0]!;
      return {
        ...state,
        workspaceTabs: remaining,
        activeWorkspaceTabId: nextActive.id,
        cwd: nextActive.cwd,
        sessionId: nextActive.sessionId,
        sessionTitle: nextActive.sessionTitle,
        currentModelId: nextActive.currentModelId || state.currentModelId,
        currentModeId: nextActive.currentModeId || state.currentModeId,
        messages: nextActive.messages,
        plan: nextActive.plan,
        contextUsage: nextActive.contextUsage,
        activeThought: "",
      };
    }
    default:
      return state;
  }
}
