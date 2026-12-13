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
import type { LocalCustomizations } from "./discovery.js";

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

export interface AppState {
  activeTab: CockpitTab;
  themeId: string;
  autoThemeByModel: boolean;
  eikonPreset: "braille" | "d30";
  pinnedEikonId: string | null;
  showSidebar: boolean;
  showThoughtCloud: boolean;
  showCommandPalette: boolean;
  soundEnabled: boolean;

  // Connection & Session
  cwd: string;
  gitBranch: string;
  agentInfo: string;
  activity: AgentActivityState;
  statusNote: string;
  sessionId: string | null;
  sessionTitle: string;
  models: AcpModelInfo[];
  currentModelId: string;
  modes: AcpModeInfo[];
  currentModeId: string;
  availableCommands: AcpAvailableCommand[];
  sessions: AcpSessionSummary[];

  // Live Conversation
  messages: ChatMessage[];
  activeThought: string;
  plan: AcpPlanEntry[];
  pendingPermission: AcpPermissionRequest | null;
  contextUsage: AcpContextUsage;
  turnHistory: TurnUsageSnapshot[];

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
  | { type: "TOGGLE_SOUND" }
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
  | { type: "ACP_SESSION_UPDATE"; update: Record<string, unknown> }
  | { type: "TURN_FINISHED"; stopReason?: string; usage?: Partial<AcpTurnUsage> }
  | { type: "SET_PERMISSION"; req: AcpPermissionRequest | null }
  | { type: "APPEND_STDERR"; line: string }
  | { type: "CLEAR_CHAT" };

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
}): AppState {
  return {
    activeTab: "chat",
    themeId: init.themeId,
    autoThemeByModel: init.autoThemeByModel,
    eikonPreset: init.eikonPreset,
    pinnedEikonId: init.pinnedEikonId,
    showSidebar: init.showSidebar,
    showThoughtCloud: init.showThoughtCloud,
    showCommandPalette: false,
    soundEnabled: init.soundEnabled,
    cwd: init.cwd,
    gitBranch: init.gitBranch,
    agentInfo: "Antigravity ACP",
    activity: "connecting",
    statusNote: "Launching agy acp...",
    sessionId: null,
    sessionTitle: "",
    models: [],
    currentModelId: "",
    modes: [],
    currentModeId: "default",
    availableCommands: [],
    sessions: [],
    messages: [],
    activeThought: "",
    plan: [],
    pendingPermission: null,
    contextUsage: { used: 0, size: 1_048_576 },
    turnHistory: [],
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

function extractDiffFromToolContent(content: unknown): string | undefined {
  if (!Array.isArray(content)) return undefined;
  const parts: string[] = [];
  for (const item of content) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    if (obj.type === "diff" && typeof obj.path === "string") {
      const oldText = typeof obj.oldText === "string" ? obj.oldText : "";
      const newText = typeof obj.newText === "string" ? obj.newText : "";
      const oldLines = oldText ? oldText.split("\n").map((l) => `-${l}`).join("\n") : "";
      const newLines = newText ? newText.split("\n").map((l) => `+${l}`).join("\n") : "";
      parts.push(
        `--- a/${obj.path}\n+++ b/${obj.path}\n@@ -1 +1 @@\n${oldLines}${oldLines && newLines ? "\n" : ""}${newLines}`,
      );
    }
  }
  return parts.length > 0 ? parts.join("\n") : undefined;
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
      return { ...state, activeTab: action.tab, showCommandPalette: false };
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
    case "TOGGLE_PALETTE":
      return {
        ...state,
        showCommandPalette: action.open !== undefined ? action.open : !state.showCommandPalette,
      };
    case "TOGGLE_SOUND":
      return { ...state, soundEnabled: !state.soundEnabled };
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
        activity: "idle",
        statusNote: "Ready",
      };
    }
    case "SET_SESSIONS":
      return { ...state, sessions: action.sessions };
    case "SET_MODEL": {
      const morphedTheme = state.autoThemeByModel
        ? resolveThemeForModel(action.modelId).id
        : state.themeId;
      return { ...state, currentModelId: action.modelId, themeId: morphedTheme };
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
        nextContext = {
          ...state.contextUsage,
          used: Math.max(state.contextUsage.used, u.totalTokens),
          turnUsage: u,
        };
        nextTurnHistory = [
          ...state.turnHistory.slice(-29),
          { turn: state.turnHistory.length + 1, timestamp: Date.now(), usage: u },
        ];
      }
      return {
        ...state,
        messages: msgs,
        activity: "idle",
        statusNote: action.stopReason === "cancelled" ? "Cancelled" : "Ready",
        contextUsage: nextContext,
        turnHistory: nextTurnHistory,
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
        const diffText = extractDiffFromToolContent(u.content);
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
    default:
      return state;
  }
}
