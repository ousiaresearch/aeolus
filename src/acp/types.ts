export interface AcpModelInfo {
  modelId: string;
  name: string;
  description?: string;
}

export interface AcpModeInfo {
  id: string;
  name: string;
  description?: string;
}

export interface AcpSessionSummary {
  sessionId: string;
  cwd: string;
  title?: string;
  updatedAt?: string;
}

export interface AcpTurnUsage {
  inputTokens: number;
  outputTokens: number;
  cachedReadTokens: number;
  cachedWriteTokens: number;
  thoughtTokens: number;
  totalTokens: number;
}

export interface AcpContextUsage {
  used: number;
  size: number;
  turnUsage?: AcpTurnUsage;
}

export interface AcpPlanEntry {
  content: string;
  priority?: string;
  status: "pending" | "in_progress" | "completed" | string;
}

export interface AcpToolCall {
  toolCallId: string;
  title: string;
  kind?: string;
  status: "pending" | "in_progress" | "completed" | "failed" | string;
  rawInput?: unknown;
  rawOutput?: unknown;
  outputText?: string;
  diffText?: string;
  diffPath?: string;
  locations?: Array<{ path: string; line?: number }>;
  startedAt: number;
  completedAt?: number;
}

export interface AcpPermissionOption {
  optionId: string;
  name: string;
  kind?: string;
}

export interface AcpPermissionRequest {
  rpcId: number | string;
  sessionId: string;
  toolCall: {
    toolCallId?: string;
    title?: string;
    kind?: string;
    rawInput?: unknown;
  };
  options: AcpPermissionOption[];
}

export interface AcpAvailableCommand {
  name: string;
  description?: string;
}

export interface AcpInitializeResult {
  protocolVersion: number;
  agentInfo?: {
    name?: string;
    version?: string;
  };
  agentCapabilities?: Record<string, unknown>;
}

export interface AcpConfigOption {
  id: string;
  name?: string;
  category?: string;
  type?: string;
  currentValue?: string;
  options?: Array<{ value: string; name?: string; description?: string }>;
}

export interface AcpNewSessionResult {
  sessionId: string;
  models?: {
    availableModels?: AcpModelInfo[];
    currentModelId?: string;
  };
  modes?: {
    availableModes?: AcpModeInfo[];
    currentModeId?: string;
  };
  configOptions?: AcpConfigOption[];
}

export interface AcpPromptResult {
  stopReason?: string;
  usage?: Partial<AcpTurnUsage>;
}

export interface JsonRpcMessage {
  jsonrpc?: string;
  id?: number | string;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export type AgentActivityState =
  | "connecting"
  | "idle"
  | "thinking"
  | "working"
  | "tool_use"
  | "approving"
  | "error";
