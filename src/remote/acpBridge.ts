import { randomBytes } from "node:crypto";
import { basename, resolve } from "node:path";
import { AgyAcpClient, type AcpClientOptions } from "../acp/client.js";
import type {
  AcpInitializeResult,
  AcpModeInfo,
  AcpModelInfo,
  AcpNewSessionResult,
  AcpPermissionRequest,
  AcpPromptResult,
  AcpSessionSummary,
  AcpToolCall,
  AgentActivityState,
} from "../acp/types.js";
import {
  addArtifactComment,
  formatArtifactApprovalPrompt,
  formatArtifactCommentsPrompt,
  listSessionArtifacts,
  markArtifactReviewStatus,
  readSessionArtifact,
  type ArtifactDocument,
  type ArtifactStoreOptions,
  type ArtifactSummary,
} from "../store/artifacts.js";
import {
  ensureBootstrapSeeded,
  getLatestPendingHatch,
  isOnboardingActive,
  parseHatchDirectives,
  skipOnboarding,
  stagePendingHatch,
  stripHatchXmlForDisplay,
  type PendingHatchRecord,
} from "../store/onboarding.js";
import {
  createInitialCacheClock,
  getCacheWarmth,
  recordTurnInCacheClock,
  resetCacheClock,
  willBustWarmCache,
  type CacheWarmthSnapshot,
  type PromptCacheClockState,
} from "../store/cacheClock.js";
import { resolveAgentTypeDefaults } from "../store/agentTypes.js";
import { consumeAmbientGazeDelta } from "../store/ambientGaze.js";
import { parseStageDirectives, registerStageItem } from "../store/stage.js";
import {
  parseAcpUsageReport,
  syncAgyConversationMetadata,
  type ParsedAcpUsageReport,
} from "../store/agyConversations.js";
import { extractLiveStepsFromToolCall, type LiveStepsSnapshot } from "./liveStepsCard.js";
import {
  buildApprovalDetailPreview,
  classifyBlastRadius,
  type ApprovalDetailPreview,
  type BlastRadiusAssessment,
} from "../store/blastRadius.js";
import { loadTuiConfig, saveTuiConfig } from "../store/discovery.js";
import { buildAutoRecallContext, ingestConversationTurn, ingestRecallText } from "../store/deepRecall.js";
import { appendJournalEntry, loadJournalMeta, parseJournalDirectives } from "../store/journal.js";
import {
  evaluatePermissionGuardian,
  normalizeCommandForMatching,
  staticScreenPermission,
  stripShellComments,
  type ApprovalGuardianMode,
  type GuardianVerdict,
} from "../store/guardian.js";
import { fetchFirstPartyQuota, suggestPivotModel, type FirstPartyQuotaSnapshot } from "../store/quota.js";
import {
  augmentCompactPromptWithAnchors,
  buildCrossSurfaceResumeHint,
  buildIdentitySystemPromptAppend,
  type PromptChannel,
} from "../store/memory.js";
import {
  getProactiveStatusSummary,
  parseProactiveReply,
  recordProactiveUserActivity,
  type ProactiveStatusSummary,
} from "../store/proactive.js";
import { redactSecrets, redactUnknownSecrets } from "../store/redact.js";
import { loadTokenGuardConfig } from "../store/tokenGuardConfig.js";
import { buildUnifiedDiff, fmtTokens } from "../utils/format.js";
import { ESTOP_PATH, isEstopActive, setEstopState } from "./remoteConfig.js";

export interface HardPinCompactStatus {
  overHardPin: boolean;
  enabled: boolean;
  usedTokens: number;
  hardPinTokens: number;
}

export interface BridgeMessage {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  thought?: string;
  toolCalls: AcpToolCall[];
  modelBadge?: string;
  timestamp: number;
  streaming?: boolean;
  proactive?: boolean;
}

export interface PendingApproval {
  approvalId: string;
  rpcId: number | string;
  title: string;
  kind?: string;
  rawInput?: unknown;
  options: Array<{ optionId: string; name: string; kind: string }>;
  guardianVerdict?: GuardianVerdict | null;
  blastRadius?: BlastRadiusAssessment;
  detailPreview?: ApprovalDetailPreview;
  createdAt: number;
}

export interface BridgeSnapshot {
  cwd: string;
  agentInfo: string;
  sessionId: string | null;
  sessionTitle: string;
  activity: AgentActivityState;
  statusNote: string;
  paused: boolean;
  yolo: boolean;
  models: AcpModelInfo[];
  currentModelId: string;
  modes: AcpModeInfo[];
  currentModeId: string;
  currentEffort: string;
  sessions: AcpSessionSummary[];
  messages: BridgeMessage[];
  pendingApproval: PendingApproval | null;
  quota: FirstPartyQuotaSnapshot | null;
  contextUsage: { used: number; size: number };
  cacheWarmth: CacheWarmthSnapshot;
  onboarding?: {
    active: boolean;
    pendingHatch: PendingHatchRecord | null;
  };
  proactive?: ProactiveStatusSummary;
}

export interface ToolCallDelta {
  toolCallId: string;
  isNew?: boolean;
  title?: string;
  kind?: string;
  status?: AcpToolCall["status"];
  rawInput?: unknown;
  outputText?: string;
  diffText?: string;
  startedAt?: number;
  completedAt?: number;
}

export interface ColdCacheCompactStatus {
  cold: boolean;
  overSoftPin: boolean;
  usedTokens: number;
  softPinTokens: number;
  idleSec: number;
}

export type BridgeEvent =
  | { type: "snapshot"; snapshot: BridgeSnapshot }
  | {
      type: "delta";
      text: string;
      fullText: string;
      segmentText?: string;
      segmentIndex?: number;
      messageId?: string;
    }
  | { type: "progress_message"; text: string; segmentIndex: number; messageId?: string }
  | { type: "proactive_message"; message: BridgeMessage }
  | { type: "thought"; text: string; messageId?: string }
  | { type: "tool_call"; toolCall: AcpToolCall; delta?: ToolCallDelta; messageId?: string }
  | { type: "live_steps"; steps: LiveStepsSnapshot; messageId?: string }
  | { type: "permission_request"; approval: PendingApproval }
  | { type: "permission_resolved"; approvalId: string; optionId: string | null; reason?: string }
  | {
      type: "turn_done";
      requestId?: string;
      assistantText: string;
      finalSegmentText?: string;
      hadProgressMessages?: boolean;
      stopReason?: string;
      stagedHatch?: PendingHatchRecord;
      hatchSkipped?: boolean;
    }
  | { type: "notice"; message: string; level: "info" | "success" | "warning" | "error" };

export interface AcpClientLike {
  start(): Promise<AcpInitializeResult>;
  newSession(cwd: string, systemPromptAppend?: string): Promise<AcpNewSessionResult>;
  listSessions(): Promise<AcpSessionSummary[]>;
  resumeSession(sessionId: string, cwd: string): Promise<AcpNewSessionResult>;
  forkSession?(sessionId: string, cwd: string): Promise<AcpNewSessionResult>;
  setMode(sessionId: string, modeId: string): Promise<void>;
  setModel(sessionId: string, modelId: string): Promise<void>;
  setEffort?(sessionId: string, effort: string): Promise<string>;
  prompt(
    sessionId: string,
    text: string,
    images?: Array<{ mimeType: string; data: string }>,
    audio?: Array<{ mimeType: string; data: string }>,
  ): Promise<AcpPromptResult>;
  cancel(sessionId: string): void;
  respondPermission(rpcId: number | string, optionId: string | null): void;
  close(): void;
}

export interface RemoteAcpBridgeOptions {
  cwd: string;
  /** Surface channel for immutable `PLATFORM_HINT` injection (`telegram` | `pwa` | `tui` | `cron`). Default: `telegram`. */
  channel?: PromptChannel;
  extraAcpArgs?: string[];
  redactOutputs?: boolean;
  approvalTimeoutMs?: number;
  estopPath?: string;
  /** Approval guardian mode for remote requests (default: "advisory" — always-on hard-deny floor + denyRules). */
  guardianMode?: ApprovalGuardianMode;
  /** User-defined shell glob deny rules (falls back to `token-guard.json` when omitted). */
  denyRules?: string[];
  /** When true, blocks commands that stop/kill the supervised daemon process itself. */
  supervisedDaemon?: boolean;
  /** Injectable guardian evaluator for deterministic tests. */
  evaluateGuardian?: typeof evaluatePermissionGuardian;
  systemPromptAppend?: string;
  /** Optional directory override for onboarding/identity state (defaults to AEOLUS_DIR). */
  onboardingDir?: string;
  createClient?: (opts: AcpClientOptions) => AcpClientLike;
  fetchQuota?: () => Promise<FirstPartyQuotaSnapshot>;
  /** Automatically respawn `agy acp` with exponential backoff if it exits unexpectedly (default true). */
  autoReconnect?: boolean;
  /** Maximum consecutive respawn failures before invoking `onFatalDisconnect` (default 3). */
  maxReconnectAttempts?: number;
  /** Initial reconnect backoff delay in ms (default 2000). */
  reconnectBaseDelayMs?: number;
  /** Called if `agy acp` crashes repeatedly and cannot recover (allows daemon to exit for systemd/launchd restart). */
  onFatalDisconnect?: (reason: string) => void;
  onLog?: (line: string) => void;
}

function extractText(content: unknown): string {
  if (!content) return "";
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map(extractText).join("");
  if (typeof content === "object") {
    const obj = content as Record<string, unknown>;
    if (typeof obj.text === "string") return obj.text;
    if (obj.content) return extractText(obj.content);
  }
  return "";
}

function extractDiff(content: unknown): string | undefined {
  if (!Array.isArray(content)) return undefined;
  const parts: string[] = [];
  for (const item of content) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    if (obj.type === "diff" && typeof obj.path === "string") {
      const oldText = typeof obj.oldText === "string" ? obj.oldText : "";
      const newText = typeof obj.newText === "string" ? obj.newText : "";
      const diff = buildUnifiedDiff(oldText, newText, obj.path);
      if (diff) parts.push(diff);
    }
  }
  return parts.length > 0 ? parts.join("\n") : undefined;
}

const MULTI_SUBCOMMAND_CLIS = new Set([
  "git",
  "bun",
  "bunx",
  "npm",
  "npx",
  "pnpm",
  "yarn",
  "cargo",
  "go",
  "docker",
  "kubectl",
  "gh",
  "agy",
  "aeolus",
  "brew",
  "launchctl",
  "systemctl",
  "uv",
  "pip",
  "pip3",
  "python",
  "python3",
  "hermes",
]);

const SUBSHELL_SUBSTITUTION_RE = /\$\(|`|<\(|>\(/;
const BENIGN_LAUNCHERS = new Set(["env", "nohup", "time", "command", "exec"]);

function extractShellCommandString(rawInput: unknown): string | null {
  if (typeof rawInput === "string") {
    const t = rawInput.trim();
    return t ? t : null;
  }
  if (rawInput && typeof rawInput === "object") {
    const obj = rawInput as Record<string, unknown>;
    const cmd = obj.CommandLine ?? obj.command ?? obj.cmd;
    if (typeof cmd === "string" && cmd.trim()) {
      return cmd.trim();
    }
  }
  return null;
}

function deriveSegmentSignature(segment: string): { key: string; label: string } | null {
  const tokens = segment.trim().split(/\s+/).filter(Boolean);
  let i = 0;
  // Skip leading VAR=value env assignments and benign launchers (never strip `sudo`)
  while (i < tokens.length) {
    const tok = tokens[i];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tok)) {
      i += 1;
      continue;
    }
    if (BENIGN_LAUNCHERS.has(tok.toLowerCase())) {
      i += 1;
      continue;
    }
    break;
  }
  if (i >= tokens.length) return null;

  const rawExe = tokens[i];
  const exe = (rawExe.split("/").pop() ?? rawExe).toLowerCase();
  if (!exe) return null;

  if (MULTI_SUBCOMMAND_CLIS.has(exe)) {
    let j = i + 1;
    // Handle `python3 -m <module>`
    if ((exe === "python" || exe === "python3") && tokens[j] === "-m" && tokens[j + 1]) {
      const mod = tokens[j + 1].toLowerCase();
      return { key: `cmd:${exe} -m ${mod}`, label: `${exe} -m ${mod}` };
    }
    // Skip common leading flags (e.g. `git -C /path status`)
    while (j < tokens.length) {
      const t = tokens[j];
      if ((exe === "git" && (t === "-C" || t === "--git-dir" || t === "--work-tree")) || t === "--cwd") {
        j += 2;
        continue;
      }
      if (t.startsWith("-")) {
        j += 1;
        continue;
      }
      const sub = t.toLowerCase();
      return { key: `cmd:${exe} ${sub}`, label: `${exe} ${sub}` };
    }
  }

  return { key: `cmd:${exe}`, label: exe };
}

/**
 * Derives deterministic session-scoped "Always Allow" keys for a permission request.
 *
 * Security invariants:
 * - Compound shell commands (`a && b`) require EVERY non-`cd` segment to be allowlisted.
 * - Commands containing command/process substitution (`$(...)`, backticks, `<(...)`, `>(...)`)
 *   are marked `autoAllowable: false` so nested payloads can never piggyback on an allow rule.
 * - `sudo` is never stripped, so allowing `git status` never allows `sudo git status`.
 */
export function deriveAlwaysAllowKeys(input: {
  title?: string;
  kind?: string;
  rawInput?: unknown;
}): { keys: string[]; label: string; autoAllowable: boolean } {
  const rawCmd = extractShellCommandString(input.rawInput);
  if (rawCmd !== null) {
    const cleaned = stripShellComments(rawCmd);
    const normalized = normalizeCommandForMatching(cleaned);
    const hasSubshell = SUBSHELL_SUBSTITUTION_RE.test(cleaned);
    const rawSegments = normalized
      .split(/\s*(?:&&|\|\||;|\|)\s*/)
      .map((s) => s.trim())
      .filter(Boolean);

    const parsed: Array<{ key: string; label: string }> = [];
    for (const seg of rawSegments) {
      const sig = deriveSegmentSignature(seg);
      if (sig) parsed.push(sig);
    }

    const nonCd = parsed.filter((p) => p.key !== "cmd:cd");
    const effective = nonCd.length > 0 ? nonCd : parsed;
    const seen = new Set<string>();
    const keys: string[] = [];
    const labels: string[] = [];
    for (const item of effective) {
      if (!seen.has(item.key)) {
        seen.add(item.key);
        keys.push(item.key);
        labels.push(item.label);
      }
    }
    return {
      keys,
      label: labels.join(", "),
      autoAllowable: !hasSubshell && keys.length > 0,
    };
  }

  const base = (input.kind || input.title || "tool").toLowerCase().trim();
  const label = (input.title || input.kind || "tool").trim();
  return {
    keys: [`tool:${base}`],
    label,
    autoAllowable: true,
  };
}

/**
 * Shared first-party `agy acp` session hub used by BOTH the Mobile Web Companion PWA
 * and the Telegram Bot Gateway. Supports multi-client broadcast, ESTOP pausing,
 * secret redaction, and timed tool-approval resolution with duplicate-click protection.
 */
export class RemoteAcpBridge {
  private client: AcpClientLike | null = null;
  private listeners = new Set<(event: BridgeEvent) => void>();
  private alwaysAllowedKeys = new Set<string>();
  private approvalSeq = 0;
  private approvalEpoch = randomBytes(3).toString("hex");
  private approvalTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;
  private reconnecting = false;
  private closed = false;
  private opts: Required<
    Pick<
      RemoteAcpBridgeOptions,
      | "cwd"
      | "channel"
      | "redactOutputs"
      | "approvalTimeoutMs"
      | "estopPath"
      | "guardianMode"
      | "supervisedDaemon"
      | "autoReconnect"
      | "maxReconnectAttempts"
      | "reconnectBaseDelayMs"
    >
  > &
    RemoteAcpBridgeOptions;

  private state: BridgeSnapshot;
  private cacheClock: PromptCacheClockState;
  private pendingCrossSurfaceHint: string | null = null;
  private lastHardPinCompactAtUsed: number | null = null;
  private turnSegmentText = "";
  private turnSegmentIndex = 0;
  private turnHadProgressMessages = false;
  private replayingHistory = false;
  private promptInFlight = false;
  private proactiveTurnActive = false;
  private proactiveBufferText = "";
  private proactiveNeedGap = false;
  private proactiveToolCalls: AcpToolCall[] = [];
  private proactiveActivityHandler: (() => void) | null = null;
  private quotaRefreshInFlight: Promise<FirstPartyQuotaSnapshot | null> | null = null;

  constructor(opts: RemoteAcpBridgeOptions) {
    let initialTtlSec = 270;
    try {
      const tgCfg = loadTokenGuardConfig();
      if (typeof tgCfg.coldCacheIdleSeconds === "number" && tgCfg.coldCacheIdleSeconds > 0) {
        initialTtlSec = tgCfg.coldCacheIdleSeconds;
      }
    } catch {
      // default 270s
    }
    this.cacheClock = createInitialCacheClock(initialTtlSec);
    const agentDefaults = resolveAgentTypeDefaults(opts.onboardingDir, { cwd: opts.cwd }).defaults;
    this.opts = {
      channel: "telegram",
      redactOutputs: true,
      approvalTimeoutMs: 300_000,
      estopPath: ESTOP_PATH,
      guardianMode: agentDefaults.guardianMode ?? "advisory",
      supervisedDaemon: process.env.AEOLUS_SUPERVISED_DAEMON === "1",
      autoReconnect: true,
      maxReconnectAttempts: 3,
      reconnectBaseDelayMs: 2_000,
      ...opts,
    };
    let initialEffort: string = agentDefaults.effort ?? "high";
    try {
      const saved = loadTuiConfig().effort;
      if (saved) initialEffort = saved;
    } catch {
      // default high
    }
    this.state = {
      cwd: opts.cwd,
      agentInfo: "Antigravity ACP",
      sessionId: null,
      sessionTitle: "Remote Session",
      activity: "connecting",
      statusNote: "Connecting to agy acp…",
      paused: isEstopActive(this.opts.estopPath),
      yolo: false,
      models: [],
      currentModelId: "",
      modes: [],
      currentModeId: "default",
      currentEffort: initialEffort,
      sessions: [],
      messages: [],
      pendingApproval: null,
      quota: null,
      contextUsage: { used: 0, size: 0 },
      cacheWarmth: getCacheWarmth(this.cacheClock),
    };
  }

  subscribe(listener: (event: BridgeEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(event: BridgeEvent): void {
    for (const fn of this.listeners) {
      try {
        fn(event);
      } catch {
        // isolate listener exceptions
      }
    }
  }

  private scrub(text: string): string {
    return this.opts.redactOutputs ? redactSecrets(text) : text;
  }

  getOnboardingDir(): string | undefined {
    return this.opts.onboardingDir;
  }

  getOnboardingSnapshot(): { active: boolean; pendingHatch: PendingHatchRecord | null } {
    return {
      active: isOnboardingActive(this.opts.onboardingDir),
      pendingHatch: getLatestPendingHatch(this.opts.onboardingDir),
    };
  }

  isBusy(): boolean {
    return (
      this.promptInFlight ||
      this.proactiveTurnActive ||
      Boolean(this.state.pendingApproval) ||
      this.state.activity === "thinking" ||
      this.state.activity === "working" ||
      this.state.activity === "tool_use"
    );
  }

  getSnapshot(): BridgeSnapshot {
    return {
      ...this.state,
      paused: isEstopActive(this.opts.estopPath),
      contextUsage: { ...this.state.contextUsage },
      cacheWarmth: getCacheWarmth(this.cacheClock),
      onboarding: this.getOnboardingSnapshot(),
      proactive: getProactiveStatusSummary(this.opts.onboardingDir),
      messages: this.state.messages.map((m) => ({
        ...m,
        toolCalls: m.toolCalls.map((tc) => ({ ...tc })),
      })),
    };
  }

  /**
   * Checks whether the session's prompt cache is currently cold AND context usage has crossed
   * the configured `softContextPinTokens` threshold (zero cache-bust penalty to compact now).
   */
  shouldSuggestColdCacheCompact(nowMs = Date.now(), softPinOverride?: number): ColdCacheCompactStatus {
    const warmth = getCacheWarmth(this.cacheClock, nowMs);
    let softPinTokens = softPinOverride ?? 160_000;
    if (softPinOverride === undefined) {
      try {
        const tgCfg = loadTokenGuardConfig();
        if (typeof tgCfg.softContextPinTokens === "number" && tgCfg.softContextPinTokens > 0) {
          softPinTokens = tgCfg.softContextPinTokens;
        }
      } catch {
        // fallback default
      }
    }
    const usedTokens = this.state.contextUsage.used;
    const cold = warmth.status === "cold";
    const overSoftPin = usedTokens >= softPinTokens;
    return {
      cold,
      overSoftPin,
      usedTokens,
      softPinTokens,
      idleSec: warmth.idleSec ?? 0,
    };
  }

  /**
   * Checks whether active context usage has crossed `hardContextPinTokens` and
   * automatic hard-pin compaction should run before the next user turn.
   */
  shouldAutoCompactHardPin(hardPinOverride?: number): HardPinCompactStatus {
    let hardPinTokens = hardPinOverride ?? 240_000;
    let enabled = true;
    try {
      const tgCfg = loadTokenGuardConfig();
      if (
        hardPinOverride === undefined &&
        typeof tgCfg.hardContextPinTokens === "number" &&
        tgCfg.hardContextPinTokens > 0
      ) {
        hardPinTokens = tgCfg.hardContextPinTokens;
      }
      if (tgCfg.autoCompactOnHardPin === false) {
        enabled = false;
      }
    } catch {
      // fallback defaults
    }
    const usedTokens = this.state.contextUsage.used;
    if (usedTokens < hardPinTokens) {
      this.lastHardPinCompactAtUsed = null;
    }
    const alreadyCompactedAtWatermark =
      this.lastHardPinCompactAtUsed !== null && usedTokens <= this.lastHardPinCompactAtUsed;
    return {
      overHardPin: usedTokens >= hardPinTokens && !alreadyCompactedAtWatermark,
      enabled,
      usedTokens,
      hardPinTokens,
    };
  }

  broadcastSnapshot(): void {
    this.emit({ type: "snapshot", snapshot: this.getSnapshot() });
  }

  async start(): Promise<void> {
    this.closed = false;
    await this.connectClient(null);
  }

  private async connectClient(previousSessionId: string | null): Promise<void> {
    const prevModelId = this.state.currentModelId;
    const prevModeId = this.state.currentModeId;
    const prevEffort = this.state.currentEffort;
    const factory = this.opts.createClient ?? ((cOpts: AcpClientOptions) => new AgyAcpClient(cOpts));
    const client = factory({
      cwd: this.opts.cwd,
      extraArgs: this.opts.extraAcpArgs,
      onSessionUpdate: (_sid, update) => this.handleSessionUpdate(update),
      onPermissionRequest: (req) => this.handlePermissionRequest(req),
      onExit: (code) => {
        // Ignore stale exit callbacks from a replaced or intentionally closed client
        if (this.closed || this.client !== client) return;
        this.handleUnexpectedClientExit(code);
      },
    });
    this.client = client;

    const init = await client.start();
    this.state.agentInfo = init.agentInfo
      ? `${init.agentInfo.name || "Antigravity ACP"} ${init.agentInfo.version || ""}`.trim()
      : "Antigravity ACP";

    if (!this.opts.systemPromptAppend && !this.opts.createClient && this.opts.channel !== "cron") {
      ensureBootstrapSeeded(this.opts.onboardingDir, { surface: this.opts.channel ?? "telegram" });
    }

    const appendPrompt =
      this.opts.systemPromptAppend ??
      buildIdentitySystemPromptAppend(this.opts.onboardingDir, { channel: this.opts.channel }).append;

    let sess: AcpNewSessionResult | null = null;
    if (previousSessionId) {
      this.replayingHistory = true;
      try {
        sess = await client.resumeSession(previousSessionId, this.opts.cwd);
      } catch {
        sess = null;
      } finally {
        this.replayingHistory = false;
        this.turnSegmentText = "";
        this.turnSegmentIndex = 0;
        this.turnHadProgressMessages = false;
      }
    }
    if (!sess) {
      sess = await client.newSession(this.opts.cwd, appendPrompt);
    }
    this.applySessionResult(sess);

    // Restore previous model/mode preference after respawn if available
    if (previousSessionId && prevModelId && prevModelId !== this.state.currentModelId) {
      try {
        await client.setModel(sess.sessionId, prevModelId);
        this.state.currentModelId = prevModelId;
      } catch {
        // non-fatal
      }
    }
    if (previousSessionId && prevModeId && prevModeId !== this.state.currentModeId) {
      try {
        await client.setMode(sess.sessionId, prevModeId);
        this.state.currentModeId = prevModeId;
      } catch {
        // non-fatal
      }
    }
    if (
      previousSessionId &&
      prevEffort &&
      prevEffort !== this.state.currentEffort &&
      typeof client.setEffort === "function"
    ) {
      try {
        const restoredEffort = await client.setEffort(sess.sessionId, prevEffort);
        this.state.currentEffort = restoredEffort || prevEffort;
      } catch {
        // non-fatal
      }
    }

    this.reconnectAttempts = 0;
    this.reconnecting = false;
    await Promise.allSettled([this.refreshSessions(), this.refreshQuota()]);
    this.broadcastSnapshot();
  }

  private handleUnexpectedClientExit(code: number | null): void {
    this.clearApprovalTimer();
    this.state.pendingApproval = null;
    this.client = null;
    this.state.activity = "error";
    const exitLabel = `agy acp exited (${code ?? "?"})`;
    this.state.statusNote = exitLabel;

    if (!this.opts.autoReconnect || this.opts.maxReconnectAttempts <= 0) {
      this.emit({ type: "notice", level: "error", message: exitLabel });
      this.broadcastSnapshot();
      this.opts.onFatalDisconnect?.(exitLabel);
      return;
    }

    if (this.reconnecting) return;
    this.scheduleReconnect(exitLabel);
  }

  private scheduleReconnect(reason: string): void {
    if (this.closed) return;
    this.reconnectAttempts += 1;
    if (this.reconnectAttempts > this.opts.maxReconnectAttempts) {
      const fatalMsg = `${reason} — exceeded ${this.opts.maxReconnectAttempts} reconnect attempts`;
      this.reconnecting = false;
      this.state.activity = "error";
      this.state.statusNote = fatalMsg;
      this.opts.onLog?.(fatalMsg);
      this.emit({ type: "notice", level: "error", message: fatalMsg });
      this.broadcastSnapshot();
      this.opts.onFatalDisconnect?.(fatalMsg);
      return;
    }

    this.reconnecting = true;
    const delayMs = Math.min(
      30_000,
      this.opts.reconnectBaseDelayMs * Math.pow(2, this.reconnectAttempts - 1),
    );
    const attemptNote = `${reason} — reconnecting (${this.reconnectAttempts}/${this.opts.maxReconnectAttempts}) in ${Math.round(delayMs / 1000)}s…`;
    this.state.statusNote = attemptNote;
    this.opts.onLog?.(attemptNote);
    this.emit({ type: "notice", level: "warning", message: attemptNote });
    this.broadcastSnapshot();

    const prevSessionId = this.state.sessionId;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.closed) return;
      void this.connectClient(prevSessionId)
        .then(() => {
          const okMsg = `Reconnected to ${this.state.agentInfo} (session ${this.state.sessionId?.slice(0, 8) ?? "?"})`;
          this.opts.onLog?.(okMsg);
          this.emit({ type: "notice", level: "success", message: okMsg });
          this.broadcastSnapshot();
        })
        .catch((err) => {
          if (this.closed) return;
          this.reconnecting = false;
          const errMsg = err instanceof Error ? err.message : String(err);
          this.scheduleReconnect(`ACP reconnect failed: ${errMsg}`);
        });
    }, delayMs);
  }

  private applySessionResult(sess: AcpNewSessionResult): void {
    this.state.sessionId = sess.sessionId;
    this.state.activity = "idle";
    this.state.statusNote = "Ready";
    if (sess.models?.availableModels) this.state.models = sess.models.availableModels;
    if (sess.models?.currentModelId) this.state.currentModelId = sess.models.currentModelId;
    if (sess.modes?.availableModes) this.state.modes = sess.modes.availableModes;
    if (sess.modes?.currentModeId) this.state.currentModeId = sess.modes.currentModeId;
    const thoughtOpt = sess.configOptions?.find((o) => o.id === "thought_level");
    if (thoughtOpt?.currentValue) {
      this.state.currentEffort = thoughtOpt.currentValue;
    }
  }

  private ensureStreamingAssistant(): BridgeMessage {
    const last = this.state.messages[this.state.messages.length - 1];
    if (last && last.role === "assistant" && last.streaming) {
      return last;
    }
    const msg: BridgeMessage = {
      id: `asst-${Date.now()}-${this.state.messages.length}`,
      role: "assistant",
      content: "",
      thought: "",
      toolCalls: [],
      modelBadge: this.state.currentModelId || undefined,
      timestamp: Date.now(),
      streaming: true,
    };
    this.state.messages.push(msg);
    return msg;
  }

  private handleSessionUpdate(update: Record<string, unknown>): void {
    const kind = String(update.sessionUpdate ?? "");
    if (kind === "agent_thought_chunk") {
      if (this.replayingHistory) return;
      if (this.proactiveTurnActive) {
        this.proactiveActivityHandler?.();
        return;
      }
      const chunk = this.scrub(extractText(update.content));
      if (!chunk) return;
      const msg = this.ensureStreamingAssistant();
      msg.thought = (msg.thought ?? "") + chunk;
      this.state.activity = "thinking";
      this.state.statusNote = "Thinking…";
      this.emit({ type: "thought", text: chunk, messageId: msg.id });
      return;
    }

    if (kind === "agent_message_chunk") {
      if (this.replayingHistory) return;
      const chunk = this.scrub(extractText(update.content));
      if (!chunk) return;
      if (this.proactiveTurnActive) {
        this.proactiveActivityHandler?.();
        if (this.proactiveBufferText.length > 0 && this.proactiveNeedGap) {
          this.proactiveBufferText += "\n\n";
          this.proactiveNeedGap = false;
        }
        this.proactiveBufferText += chunk;
        return;
      }
      const msg = this.ensureStreamingAssistant();
      if (msg.content.length > 0 && this.turnSegmentText.length === 0) {
        msg.content += "\n\n";
      }
      msg.content += chunk;
      this.turnSegmentText += chunk;
      this.state.activity = "working";
      this.state.statusNote = "Responding…";
      this.emit({
        type: "delta",
        text: chunk,
        fullText: msg.content,
        segmentText: this.turnSegmentText,
        segmentIndex: this.turnSegmentIndex,
        messageId: msg.id,
      });
      return;
    }

    if (kind === "tool_call" || kind === "tool_call_update") {
      if (this.replayingHistory) return;
      if (this.proactiveTurnActive) {
        this.proactiveActivityHandler?.();
        if (this.proactiveBufferText.trim().length > 0) {
          this.proactiveNeedGap = true;
        }
        const toolCallId = String(update.toolCallId ?? `tc-${Date.now()}`);
        const existing = this.proactiveToolCalls.find((tc) => tc.toolCallId === toolCallId);
        const rawOut = extractText(update.content);
        const diffText = extractDiff(update.content);
        const nextStatus =
          (update.status as AcpToolCall["status"]) ?? existing?.status ?? "in_progress";
        const nextCall: AcpToolCall = {
          toolCallId,
          title: String(update.title ?? existing?.title ?? "Tool Call"),
          kind: update.kind ? String(update.kind) : existing?.kind,
          status: nextStatus,
          rawInput: update.rawInput ?? existing?.rawInput,
          outputText: rawOut ? this.scrub(rawOut) : existing?.outputText,
          diffText: diffText ? this.scrub(diffText) : existing?.diffText,
          startedAt: existing?.startedAt ?? Date.now(),
          completedAt:
            update.status === "completed" || update.status === "failed"
              ? Date.now()
              : existing?.completedAt,
        };
        if (!existing) {
          this.proactiveToolCalls.push(nextCall);
        } else {
          Object.assign(existing, nextCall);
        }
        return;
      }
      const msg = this.ensureStreamingAssistant();
      if (this.promptInFlight && this.turnSegmentText.trim().length > 0) {
        const sealedText = this.turnSegmentText.trim();
        const sealedIdx = this.turnSegmentIndex;
        this.turnSegmentText = "";
        this.turnSegmentIndex += 1;
        this.turnHadProgressMessages = true;
        this.emit({
          type: "progress_message",
          text: sealedText,
          segmentIndex: sealedIdx,
          messageId: msg.id,
        });
      }
      const toolCallId = String(update.toolCallId ?? `tc-${Date.now()}`);
      const existing = msg.toolCalls.find((tc) => tc.toolCallId === toolCallId);
      const rawOut = extractText(update.content);
      const diffText = extractDiff(update.content);
      const scrubbedOut = rawOut ? this.scrub(rawOut) : undefined;
      const scrubbedDiff = diffText ? this.scrub(diffText) : undefined;
      const nextStatus = (update.status as AcpToolCall["status"]) ?? existing?.status ?? "in_progress";
      const completedAt =
        update.status === "completed" || update.status === "failed"
          ? Date.now()
          : existing?.completedAt;
      const nextCall: AcpToolCall = {
        toolCallId,
        title: String(update.title ?? existing?.title ?? "Tool Call"),
        kind: update.kind ? String(update.kind) : existing?.kind,
        status: nextStatus,
        rawInput: update.rawInput ?? existing?.rawInput,
        outputText: scrubbedOut ?? existing?.outputText,
        diffText: scrubbedDiff ?? existing?.diffText,
        startedAt: existing?.startedAt ?? Date.now(),
        completedAt,
      };

      // Build minimal delta containing only changed fields (cuts WS payload overhead)
      const delta: ToolCallDelta = { toolCallId };
      if (!existing) {
        delta.isNew = true;
        delta.title = nextCall.title;
        if (nextCall.kind !== undefined) delta.kind = nextCall.kind;
        delta.status = nextCall.status;
        if (nextCall.rawInput !== undefined) delta.rawInput = nextCall.rawInput;
        if (nextCall.outputText !== undefined) delta.outputText = nextCall.outputText;
        if (nextCall.diffText !== undefined) delta.diffText = nextCall.diffText;
        delta.startedAt = nextCall.startedAt;
        if (nextCall.completedAt !== undefined) delta.completedAt = nextCall.completedAt;
        msg.toolCalls.push(nextCall);
      } else {
        if (nextCall.title !== existing.title) delta.title = nextCall.title;
        if (nextCall.kind !== existing.kind) delta.kind = nextCall.kind;
        if (nextCall.status !== existing.status) delta.status = nextCall.status;
        if (update.rawInput !== undefined && update.rawInput !== existing.rawInput) {
          delta.rawInput = nextCall.rawInput;
        }
        if (scrubbedOut !== undefined && scrubbedOut !== existing.outputText) {
          delta.outputText = scrubbedOut;
        }
        if (scrubbedDiff !== undefined && scrubbedDiff !== existing.diffText) {
          delta.diffText = scrubbedDiff;
        }
        if (nextCall.completedAt !== existing.completedAt) {
          delta.completedAt = nextCall.completedAt;
        }
        Object.assign(existing, nextCall);
      }
      this.state.activity = "tool_use";
      this.state.statusNote = nextCall.title;
      this.emit({ type: "tool_call", toolCall: { ...nextCall }, delta, messageId: msg.id });
      const liveSteps = extractLiveStepsFromToolCall(nextCall.title, nextCall.rawInput);
      if (liveSteps) {
        this.emit({ type: "live_steps", steps: liveSteps, messageId: msg.id });
      }
      return;
    }

    if (kind === "usage_update") {
      const used = typeof update.used === "number" ? update.used : this.state.contextUsage.used;
      const size = typeof update.size === "number" ? update.size : this.state.contextUsage.size;
      this.state.contextUsage = { used, size };
      const meta = update._meta as Record<string, unknown> | undefined;
      const agyMeta = meta?.antigravity as Record<string, unknown> | undefined;
      const turnUsage = agyMeta?.turnUsage as
        | { inputTokens?: number; outputTokens?: number; cachedReadTokens?: number; cachedWriteTokens?: number }
        | undefined;
      if (turnUsage && typeof turnUsage === "object") {
        this.cacheClock = recordTurnInCacheClock(
          this.cacheClock,
          turnUsage,
          this.state.currentModelId,
        );
        this.state.cacheWarmth = getCacheWarmth(this.cacheClock);
      }
      return;
    }

    if (kind === "session_info_update" && typeof update.title === "string") {
      this.state.sessionTitle = update.title;
      this.broadcastSnapshot();
      return;
    }

    if (kind === "current_mode_update" && typeof update.currentModeId === "string") {
      this.state.currentModeId = update.currentModeId;
      this.broadcastSnapshot();
    }
  }

  private resolveDenyRules(): string[] {
    if (Array.isArray(this.opts.denyRules)) {
      return this.opts.denyRules;
    }
    try {
      return loadTokenGuardConfig().denyRules;
    } catch {
      return [];
    }
  }

  private resolveAllowRules(): string[] {
    try {
      return loadTokenGuardConfig().allowRules ?? [];
    } catch {
      return [];
    }
  }

  private presentPermissionRequest(
    req: AcpPermissionRequest,
    guardianVerdict: GuardianVerdict | null = null,
  ): void {
    this.clearApprovalTimer();
    const approvalId = `ap-${this.approvalEpoch}-${++this.approvalSeq}`;
    const scrubbedInput = this.opts.redactOutputs
      ? redactUnknownSecrets(req.toolCall.rawInput)
      : req.toolCall.rawInput;
    const rawBlast = guardianVerdict?.blastRadius ?? classifyBlastRadius(req, this.opts.cwd);
    const blastRadius: BlastRadiusAssessment = {
      ...rawBlast,
      what: this.scrub(rawBlast.what),
      oneLine: this.scrub(rawBlast.oneLine),
      ...(rawBlast.askReason ? { askReason: this.scrub(rawBlast.askReason) } : {}),
    };
    const rawDetail = buildApprovalDetailPreview(scrubbedInput, this.opts.cwd);
    const detailPreview: ApprovalDetailPreview = {
      ...rawDetail,
      headline: this.scrub(rawDetail.headline),
      body: this.scrub(rawDetail.body),
    };
    const approval: PendingApproval = {
      approvalId,
      rpcId: req.rpcId,
      title: this.scrub(req.toolCall.title ?? "Tool Permission"),
      kind: req.toolCall.kind,
      rawInput: scrubbedInput,
      options: req.options.map((o) => ({
        optionId: o.optionId,
        name: o.name,
        kind: o.kind ?? "allow_once",
      })),
      guardianVerdict,
      blastRadius,
      detailPreview,
      createdAt: Date.now(),
    };
    this.state.pendingApproval = approval;
    this.state.activity = "approving";
    this.state.statusNote = `Awaiting approval: ${approval.title}`;

    this.approvalTimer = setTimeout(() => {
      if (this.state.pendingApproval?.approvalId === approvalId) {
        this.respondPermission(approvalId, null, "Approval timed out — auto-denied");
      }
    }, this.opts.approvalTimeoutMs);

    this.emit({ type: "permission_request", approval });
    this.broadcastSnapshot();
  }

  private handlePermissionRequest(req: AcpPermissionRequest): void {
    // 1. ESTOP active -> immediately deny/cancel automated tool approval!
    if (isEstopActive(this.opts.estopPath)) {
      this.client?.respondPermission(req.rpcId, null);
      this.emit({
        type: "notice",
        level: "warning",
        message: `Blocked tool permission '${this.scrub(req.toolCall.title ?? "tool")}' while ESTOP /pause is active`,
      });
      return;
    }

    const denyRules = this.resolveDenyRules();
    const allowRules = this.resolveAllowRules();
    const supervisedDaemon = this.opts.supervisedDaemon;

    // 2. Always-on 0ms static hard-deny floor + user denyRules + supervised-daemon self-kill guard
    //    (cannot be bypassed even if guardianMode is "off" or session "always" is set).
    const staticHit = staticScreenPermission(req, {
      denyRules,
      allowRules,
      cwd: this.opts.cwd,
      supervisedDaemon,
    });
    if (staticHit?.decision === "deny") {
      this.client?.respondPermission(req.rpcId, null);
      this.emit({
        type: "notice",
        level: "warning",
        message: `🛡 Guardian blocked '${this.scrub(req.toolCall.title ?? "tool")}': ${staticHit.reason}`,
      });
      return;
    }

    // 2.4 Private-DM YOLO mode: pure YOLO auto-approval for non-blocked tool calls
    //     (only blocked by ESTOP, hard-deny floor, user denyRules, supervised-daemon guard, and promptvars).
    if (this.state.yolo && !staticHit?.blocksYolo) {
      const allowOpt =
        req.options.find((o) => o.kind === "allow_once" || Boolean(o.kind?.includes("allow"))) ??
        req.options[0];
      if (allowOpt) {
        this.client?.respondPermission(req.rpcId, allowOpt.optionId);
        this.emit({
          type: "notice",
          level: "info",
          message: `⚡ YOLO auto-allowed: ${this.scrub(req.toolCall.title ?? "tool")}`,
        });
        return;
      }
    }

    // 2.5 Session-scoped "Always" allowlist (never overrides hard-deny, ESTOP, promptvars, or subshells)
    if (!staticHit?.blocksYolo && this.alwaysAllowedKeys.size > 0) {
      const derived = deriveAlwaysAllowKeys({
        title: req.toolCall.title,
        kind: req.toolCall.kind,
        rawInput: req.toolCall.rawInput,
      });
      if (
        derived.autoAllowable &&
        derived.keys.length > 0 &&
        derived.keys.every((k) => this.alwaysAllowedKeys.has(k))
      ) {
        const allowOpt =
          req.options.find((o) => o.kind === "allow_always" || o.optionId.toLowerCase().includes("always")) ??
          req.options.find((o) => o.kind === "allow_once" || Boolean(o.kind?.includes("allow"))) ??
          req.options[0];
        if (allowOpt) {
          this.client?.respondPermission(req.rpcId, allowOpt.optionId);
          this.emit({
            type: "notice",
            level: "info",
            message: `✓ Auto-allowed (always): ${derived.label || this.scrub(req.toolCall.title ?? "tool")}`,
          });
          return;
        }
      }
    }

    // 3. Smart guardian mode: auto-allow verified low-risk calls or escalate/deny via LLM classifier
    if (this.opts.guardianMode === "smart") {
      const evaluator = this.opts.evaluateGuardian ?? evaluatePermissionGuardian;
      void evaluator(req, "smart", this.opts.cwd, { denyRules, allowRules, supervisedDaemon })
        .then((verdict) => {
          if (this.closed) return;
          if (isEstopActive(this.opts.estopPath)) {
            this.client?.respondPermission(req.rpcId, null);
            return;
          }
          if (verdict?.decision === "deny") {
            this.client?.respondPermission(req.rpcId, null);
            this.emit({
              type: "notice",
              level: "warning",
              message: `🛡 Smart Guardian denied '${this.scrub(req.toolCall.title ?? "tool")}': ${verdict.reason}`,
            });
            return;
          }
          if (verdict?.decision === "allow" && verdict.risk === "low") {
            const allowOpt =
              req.options.find((o) => o.kind === "allow_once" || Boolean(o.kind?.includes("allow"))) ??
              req.options[0];
            if (allowOpt) {
              this.client?.respondPermission(req.rpcId, allowOpt.optionId);
              this.emit({
                type: "notice",
                level: "info",
                message: `🛡 Smart Guardian auto-allowed '${this.scrub(req.toolCall.title ?? "tool")}' (${verdict.reason})`,
              });
              return;
            }
          }
          this.presentPermissionRequest(req, verdict ?? staticHit);
        })
        .catch(() => {
          if (!this.closed) {
            this.presentPermissionRequest(req, staticHit);
          }
        });
      return;
    }

    // 4. Advisory / Off mode: present interactive approval card with redacted input
    this.presentPermissionRequest(req, this.opts.guardianMode === "advisory" ? staticHit : null);
  }

  private clearApprovalTimer(): void {
    if (this.approvalTimer) {
      clearTimeout(this.approvalTimer);
      this.approvalTimer = null;
    }
  }

  respondPermission(
    approvalId: string,
    optionId: string | null,
    reason?: string,
  ): { ok: boolean; message: string } {
    const pending = this.state.pendingApproval;
    if (!pending) {
      return { ok: false, message: "No pending permission request (already resolved)" };
    }
    if (pending.approvalId !== approvalId) {
      return { ok: false, message: `Stale approval '${approvalId}' (active is '${pending.approvalId}')` };
    }

    this.clearApprovalTimer();
    this.client?.respondPermission(pending.rpcId, optionId);
    this.state.pendingApproval = null;
    this.state.activity = "working";
    this.state.statusNote = optionId ? "Permission approved" : "Permission denied";

    this.emit({ type: "permission_resolved", approvalId, optionId, reason });
    this.broadcastSnapshot();
    return {
      ok: true,
      message: reason ?? (optionId ? `Approved (${optionId})` : "Denied"),
    };
  }

  /**
   * Approves the pending permission AND records its safe command/tool signature in the
   * session-scoped allowlist so matching future calls auto-approve (while still enforcing
   * ESTOP, hard-deny rules, supervised-daemon guard, user denyRules, and subshell checks).
   */
  approveAlways(approvalId: string): { ok: boolean; message: string; label?: string } {
    const pending = this.state.pendingApproval;
    if (!pending) {
      return { ok: false, message: "No pending permission request (already resolved)" };
    }
    if (pending.approvalId !== approvalId) {
      return { ok: false, message: `Stale approval '${approvalId}' (active is '${pending.approvalId}')` };
    }

    const alwaysOpt =
      pending.options.find(
        (o) => o.kind === "allow_always" || o.optionId.toLowerCase().includes("always"),
      ) ??
      pending.options.find(
        (o) => o.kind === "allow_once" || o.kind.includes("allow") || o.optionId.toLowerCase().includes("allow"),
      ) ??
      pending.options[0];

    const derived = deriveAlwaysAllowKeys(pending);
    if (derived.autoAllowable) {
      for (const key of derived.keys) {
        this.alwaysAllowedKeys.add(key);
      }
    }

    const reason =
      derived.autoAllowable && derived.label
        ? `Always allowed for session (${derived.label})`
        : alwaysOpt?.kind === "allow_always" || alwaysOpt?.optionId.toLowerCase().includes("always")
          ? `Approved always (${alwaysOpt.optionId})`
          : "Approved once (subshell/complex command not auto-allowlisted)";

    const res = this.respondPermission(approvalId, alwaysOpt?.optionId ?? null, reason);
    return { ...res, label: derived.label || undefined };
  }

  getAlwaysAllowedKeys(): string[] {
    return Array.from(this.alwaysAllowedKeys);
  }

  clearAlwaysAllowed(): void {
    this.alwaysAllowedKeys.clear();
  }

  async sendPrompt(
    rawText: string,
    media?: {
      images?: Array<{ mimeType: string; data: string }>;
      audio?: Array<{ mimeType: string; data: string }>;
    },
    opts?: {
      skipHardPinAutoCompact?: boolean;
      compactTimeoutMs?: number;
    },
  ): Promise<{ ok: boolean; assistantText: string; error?: string }> {
    const text = rawText.trim();
    const hasMedia = Boolean(media?.images?.length || media?.audio?.length);
    if (!text && !hasMedia) return { ok: false, assistantText: "", error: "Empty prompt" };
    if (isEstopActive(this.opts.estopPath)) {
      return {
        ok: false,
        assistantText: "",
        error: "ESTOP /pause is active — run /unpause (or /pause off) before sending prompts",
      };
    }
    if (!this.client || !this.state.sessionId) {
      return { ok: false, assistantText: "", error: "ACP session not ready" };
    }
    if (
      this.proactiveTurnActive ||
      this.state.activity === "thinking" ||
      this.state.activity === "working" ||
      this.state.activity === "tool_use"
    ) {
      return { ok: false, assistantText: "", error: "Agent is already busy — send /stop to cancel" };
    }

    if (!text.startsWith("/")) {
      recordProactiveUserActivity(this.opts.onboardingDir);
    }

    const isCompactCmd = /^\/(?:compact|compress)(?:\s|$)/i.test(text);
    const preUsed = this.state.contextUsage.used;

    // Auto-compact cleanly when crossing hardContextPinTokens, then immediately continue
    if (!opts?.skipHardPinAutoCompact && !isCompactCmd) {
      const hardCheck = this.shouldAutoCompactHardPin();
      if (hardCheck.overHardPin && hardCheck.enabled) {
        this.lastHardPinCompactAtUsed = hardCheck.usedTokens;
        this.emit({
          type: "notice",
          level: "info",
          message: `🗜 Context reached ${fmtTokens(hardCheck.usedTokens)} (≥ ${fmtTokens(hardCheck.hardPinTokens)} hard pin) — auto-compacting and continuing…`,
        });
        const compactRes = await this.sendPrompt("/compact", undefined, {
          skipHardPinAutoCompact: true,
          compactTimeoutMs: opts?.compactTimeoutMs ?? 60_000,
        });
        if (!compactRes.ok) {
          this.emit({
            type: "notice",
            level: "warning",
            message: `Auto-compact skipped (${compactRes.error ?? "failed"}) — continuing with your turn.`,
          });
        }
      }
    }

    this.turnSegmentText = "";
    this.turnSegmentIndex = 0;
    this.turnHadProgressMessages = false;
    this.promptInFlight = true;

    this.state.messages.push({
      id: `usr-${Date.now()}-${this.state.messages.length}`,
      role: "user",
      content: text,
      toolCalls: [],
      timestamp: Date.now(),
    });
    const requestId = this.state.messages[this.state.messages.length - 1]!.id;
    this.state.activity = "thinking";
    this.state.statusNote = isCompactCmd ? "Compacting context…" : "Thinking…";
    this.broadcastSnapshot();

    try {
      let promptToSend = text;
      if (isCompactCmd) {
        promptToSend = augmentCompactPromptWithAnchors(text, this.state.messages);
      } else {
        const prefixBlocks: string[] = [];
        if (this.pendingCrossSurfaceHint && !text.startsWith("/")) {
          prefixBlocks.push(this.pendingCrossSurfaceHint);
          this.pendingCrossSurfaceHint = null;
        }
        const allowRecall = !this.opts.createClient || Boolean(this.opts.onboardingDir);
        if (!text.startsWith("/") && allowRecall) {
          const ambientDelta = consumeAmbientGazeDelta(this.opts.onboardingDir);
          if (ambientDelta) prefixBlocks.push(ambientDelta);
          try {
            const recallBlock = buildAutoRecallContext(text, {
              dir: this.opts.onboardingDir,
              cwd: this.state.cwd,
            });
            if (recallBlock) prefixBlocks.push(recallBlock);
          } catch {
            // never block a live turn if recall DB is unavailable
          }
        }
        if (prefixBlocks.length > 0) {
          promptToSend = `${prefixBlocks.join("\n\n")}\n\n${text}`;
        }
      }
      const promptPromise = this.client.prompt(
        this.state.sessionId,
        promptToSend,
        media?.images,
        media?.audio,
      );
      let res: AcpPromptResult;
      const timeoutMs = isCompactCmd ? opts?.compactTimeoutMs : undefined;
      if (timeoutMs && timeoutMs > 0) {
        let timer: ReturnType<typeof setTimeout> | null = null;
        try {
          res = await Promise.race([
            promptPromise,
            new Promise<never>((_resolve, reject) => {
              timer = setTimeout(() => {
                try {
                  if (this.client && this.state.sessionId) {
                    this.client.cancel(this.state.sessionId);
                  }
                } catch {
                  // ignore cancel errors
                }
                reject(new Error(`Compaction timed out after ${Math.round(timeoutMs / 1000)}s`));
              }, timeoutMs);
            }),
          ]);
        } finally {
          if (timer) clearTimeout(timer);
        }
      } else {
        res = await promptPromise;
      }
      this.cacheClock = recordTurnInCacheClock(
        this.cacheClock,
        res.usage,
        this.state.currentModelId,
      );
      if (isCompactCmd) {
        const postUsage =
          (res.usage?.inputTokens ?? 0) + (res.usage?.cachedReadTokens ?? 0);
        if (this.state.contextUsage.used >= preUsed) {
          this.state.contextUsage = {
            ...this.state.contextUsage,
            used: postUsage > 0 && postUsage < preUsed ? postUsage : 0,
          };
        }
        this.cacheClock = resetCacheClock(this.cacheClock, this.state.currentModelId);
      }
      this.state.cacheWarmth = getCacheWarmth(this.cacheClock);
      const last = this.state.messages[this.state.messages.length - 1];
      let assistantText = "";
      if (last && last.role === "assistant") {
        last.streaming = false;
        assistantText = last.content;
      }
      let finalSegmentText = this.turnHadProgressMessages
        ? this.turnSegmentText.trim()
        : assistantText;
      const hadProgressMessages = this.turnHadProgressMessages;
      this.turnSegmentText = "";
      this.turnSegmentIndex = 0;
      this.turnHadProgressMessages = false;
      this.promptInFlight = false;
      this.state.activity = "idle";
      this.state.statusNote = res.stopReason === "cancelled" ? "Cancelled" : "Ready";

      let stagedHatch: PendingHatchRecord | undefined;
      let hatchSkipped = false;
      if (assistantText.includes("<aeolus-hatch")) {
        const parsedHatch = parseHatchDirectives(assistantText, { dir: this.opts.onboardingDir });
        if (parsedHatch.found) {
          assistantText = parsedHatch.cleanText;
          if (last && last.role === "assistant") {
            last.content = assistantText;
          }
          finalSegmentText = hadProgressMessages
            ? stripHatchXmlForDisplay(finalSegmentText)
            : assistantText;
          if (parsedHatch.skipRequested) {
            skipOnboarding(this.opts.onboardingDir, { surface: this.opts.channel });
            hatchSkipped = true;
            await this.newSession();
          } else if (parsedHatch.files.length > 0) {
            stagedHatch = stagePendingHatch(parsedHatch, {
              dir: this.opts.onboardingDir,
              surface: this.opts.channel,
            });
          }
        }
      }

      if (assistantText.includes("<aeolus-stage")) {
        const parsedSt = parseStageDirectives(assistantText);
        for (const item of parsedSt.items) {
          registerStageItem({
            path: item.path,
            title: item.title,
            dir: this.opts.onboardingDir,
            workspaceDir: this.state.cwd,
          });
        }
      }

      if (assistantText.includes("<aeolus-journal")) {
        const parsedJ = parseJournalDirectives(assistantText);
        if (parsedJ.found) {
          assistantText = parsedJ.cleanText;
          if (last && last.role === "assistant") last.content = assistantText;
          finalSegmentText = hadProgressMessages
            ? parseJournalDirectives(finalSegmentText).cleanText
            : assistantText;
          const allowJournalWrite = !this.opts.createClient || Boolean(this.opts.onboardingDir);
          if (allowJournalWrite) {
            for (const je of parsedJ.entries) {
              const saved = appendJournalEntry(
                {
                  text: je.text,
                  mood: je.mood,
                  tags: je.tags,
                  source: media?.audio?.length ? "voice" : "directive",
                },
                { dir: this.opts.onboardingDir },
              );
              if (saved.ok) {
                try {
                  ingestRecallText(
                    {
                      sourceType: "journal",
                      title: `Journal ${saved.dateKey}`,
                      body: je.text,
                      tags: [...je.tags, "journal"],
                      strictSecurity: true,
                    },
                    { dir: this.opts.onboardingDir },
                  );
                } catch {
                  // non-fatal recall sync
                }
              }
            }
          }
        }
      } else if (
        media?.audio?.length &&
        assistantText.trim() &&
        (!this.opts.createClient || Boolean(this.opts.onboardingDir))
      ) {
        try {
          const jMeta = loadJournalMeta(this.opts.onboardingDir);
          if (jMeta.voiceAutoCapture && /#journal\b/i.test(text)) {
            appendJournalEntry(
              { text: assistantText.slice(0, 600), source: "voice", tags: ["voice"] },
              { dir: this.opts.onboardingDir },
            );
          }
        } catch {
          // non-fatal voice journal capture
        }
      }

      this.emit({
        type: "turn_done",
        requestId,
        assistantText,
        finalSegmentText,
        hadProgressMessages,
        stopReason: res.stopReason,
        ...(stagedHatch ? { stagedHatch } : {}),
        ...(hatchSkipped ? { hatchSkipped: true } : {}),
      });
      if (hatchSkipped) {
        this.emit({
          type: "notice",
          level: "success",
          message: "Onboarding skipped and BOOTSTRAP.md archived (0 extra tokens).",
        });
      }
      this.broadcastSnapshot();
      void this.refreshQuota();
      const allowRecallIndex = !this.opts.createClient || Boolean(this.opts.onboardingDir);
      if (!isCompactCmd && !text.startsWith("/") && assistantText.trim() && allowRecallIndex) {
        try {
          ingestConversationTurn(
            {
              userText: text,
              assistantText,
              channel: this.opts.channel,
              isVoice: Boolean(media?.audio?.length),
            },
            { dir: this.opts.onboardingDir },
          );
        } catch {
          // never fail a completed turn on recall indexing
        }
      }
      return { ok: true, assistantText };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.promptInFlight = false;
      this.turnSegmentText = "";
      this.turnSegmentIndex = 0;
      this.turnHadProgressMessages = false;
      if (isCompactCmd && preUsed > 0) {
        this.lastHardPinCompactAtUsed = preUsed;
      }
      const last = this.state.messages[this.state.messages.length - 1];
      if (last && last.role === "assistant") last.streaming = false;
      this.state.activity = "error";
      this.state.statusNote = msg;
      this.emit({ type: "notice", level: "error", message: msg });
      this.broadcastSnapshot();
      return { ok: false, assistantText: "", error: msg };
    }
  }

  /**
   * Executes a quiet proactive presence check-in through the live ACP session so the agent
   * retains full memory + IDENTITY/PRESENCE/RUNBOOK continuity.
   *
   * Output is buffered until completion: if the agent emits `<aeolus-silent />` (nothing worth
   * interrupting for), zero messages enter chat history and zero notifications are emitted.
   */
  async runProactiveCheckIn(
    pulsePrompt: string,
    opts?: { timeoutMs?: number; maxTotalTimeoutMs?: number; requireUrgent?: boolean },
  ): Promise<{
    ok: boolean;
    silent: boolean;
    urgent?: boolean;
    text: string;
    message?: BridgeMessage;
    error?: string;
    dispatch?: "not_started";
  }> {
    if (isEstopActive(this.opts.estopPath)) {
      return { ok: false, silent: true, text: "", error: "ESTOP /pause is active", dispatch: "not_started" };
    }
    if (!this.client || !this.state.sessionId) {
      return { ok: false, silent: true, text: "", error: "ACP session not ready", dispatch: "not_started" };
    }
    if (this.isBusy()) {
      return { ok: false, silent: true, text: "", error: "Session is busy", dispatch: "not_started" };
    }

    this.proactiveTurnActive = true;
    this.proactiveBufferText = "";
    this.proactiveNeedGap = false;
    this.proactiveToolCalls = [];
    this.state.activity = "working";
    this.state.statusNote = "Proactive check-in…";

    const idleTimeoutMs = opts?.timeoutMs ?? 90_000;
    const maxTotalTimeoutMs =
      opts?.maxTotalTimeoutMs ?? (idleTimeoutMs > 0 ? Math.max(idleTimeoutMs * 4, 360_000) : 0);
    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    let hardTimer: ReturnType<typeof setTimeout> | null = null;

    try {
      const promptPromise = this.client.prompt(this.state.sessionId, pulsePrompt);
      const res: AcpPromptResult =
        idleTimeoutMs > 0 || maxTotalTimeoutMs > 0
          ? await Promise.race([
              promptPromise,
              new Promise<never>((_resolve, reject) => {
                const abortWith = (message: string) => {
                  try {
                    if (this.client && this.state.sessionId) {
                      this.client.cancel(this.state.sessionId);
                    }
                  } catch {
                    // ignore cancel error
                  }
                  reject(new Error(message));
                };
                const armIdle = () => {
                  if (idleTimer) clearTimeout(idleTimer);
                  if (idleTimeoutMs > 0) {
                    idleTimer = setTimeout(() => {
                      abortWith(
                        `Proactive check-in stalled with no activity for ${Math.round(idleTimeoutMs / 1000)}s`,
                      );
                    }, idleTimeoutMs);
                  }
                };
                this.proactiveActivityHandler = armIdle;
                armIdle();
                if (maxTotalTimeoutMs > 0) {
                  hardTimer = setTimeout(() => {
                    abortWith(
                      `Proactive check-in timed out after ${Math.round(maxTotalTimeoutMs / 1000)}s`,
                    );
                  }, maxTotalTimeoutMs);
                }
              }),
            ])
          : await promptPromise;

      this.cacheClock = recordTurnInCacheClock(
        this.cacheClock,
        res.usage,
        this.state.currentModelId,
      );
      this.state.cacheWarmth = getCacheWarmth(this.cacheClock);

      const raw = this.proactiveBufferText;
      const capturedTools = this.proactiveToolCalls.map((tc) => ({ ...tc }));
      const parsed = parseProactiveReply(raw);

      this.proactiveTurnActive = false;
      this.proactiveBufferText = "";
      this.proactiveNeedGap = false;
      this.proactiveToolCalls = [];
      this.state.activity = "idle";
      this.state.statusNote = "Ready";

      if (res.stopReason === "cancelled" || parsed.silent) {
        return { ok: true, silent: true, text: "" };
      }

      if (opts?.requireUrgent && !parsed.urgent) {
        return { ok: true, silent: true, urgent: false, text: "" };
      }

      const finalText =
        parsed.urgent && !parsed.text.startsWith("🚨")
          ? `🚨 ${parsed.text}`
          : parsed.text;

      if (finalText.includes("<aeolus-stage")) {
        const parsedSt = parseStageDirectives(finalText);
        for (const item of parsedSt.items) {
          registerStageItem({
            path: item.path,
            title: item.title,
            dir: this.opts.onboardingDir,
            workspaceDir: this.state.cwd,
          });
        }
      }

      const msg: BridgeMessage = {
        id: `proactive-${Date.now()}-${this.state.messages.length}`,
        role: "assistant",
        content: finalText,
        toolCalls: capturedTools,
        modelBadge: this.state.currentModelId || undefined,
        timestamp: Date.now(),
        streaming: false,
        proactive: true,
      };
      this.state.messages.push(msg);
      this.emit({ type: "proactive_message", message: msg });
      this.broadcastSnapshot();
      return {
        ok: true,
        silent: false,
        ...(parsed.urgent ? { urgent: true } : {}),
        text: finalText,
        message: msg,
      };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      this.proactiveTurnActive = false;
      this.proactiveBufferText = "";
      this.proactiveNeedGap = false;
      this.proactiveToolCalls = [];
      this.state.activity = "idle";
      this.state.statusNote = "Ready";
      return { ok: false, silent: true, text: "", error };
    } finally {
      this.proactiveActivityHandler = null;
      if (idleTimer) clearTimeout(idleTimer);
      if (hardTimer) clearTimeout(hardTimer);
    }
  }

  cancelTurn(): void {
    if (this.state.pendingApproval) {
      this.respondPermission(this.state.pendingApproval.approvalId, null, "Cancelled by user");
    }
    if (this.client && this.state.sessionId) {
      this.client.cancel(this.state.sessionId);
    }
    this.state.activity = "idle";
    this.state.statusNote = "Cancelled";
    this.broadcastSnapshot();
  }

  async setModel(modelIdOrQuery: string): Promise<{ ok: boolean; message: string }> {
    if (!this.client || !this.state.sessionId) return { ok: false, message: "Session not ready" };
    const q = modelIdOrQuery.trim().toLowerCase();
    const match =
      this.state.models.find(
        (m) => m.modelId.toLowerCase() === q || m.name.toLowerCase() === q,
      ) ??
      this.state.models.find(
        (m) => m.modelId.toLowerCase().includes(q) || m.name.toLowerCase().includes(q),
      );
    const targetId = match?.modelId ?? modelIdOrQuery.trim();
    const bustedWarmCache = willBustWarmCache(
      this.cacheClock,
      targetId,
      this.state.contextUsage.used,
    );
    try {
      await this.client.setModel(this.state.sessionId, targetId);
    } catch (err) {
      return {
        ok: false,
        message: `Failed to switch model to ${match?.name ?? targetId}: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
    this.state.currentModelId = targetId;
    if (bustedWarmCache) {
      this.cacheClock = resetCacheClock(this.cacheClock, targetId);
      this.state.cacheWarmth = getCacheWarmth(this.cacheClock);
    }
    this.broadcastSnapshot();
    return {
      ok: true,
      message: bustedWarmCache
        ? `Switched model to ${match?.name ?? targetId} (warm cache reset)`
        : `Switched model to ${match?.name ?? targetId}`,
    };
  }

  async setMode(modeId: string): Promise<{ ok: boolean; message: string }> {
    if (!this.client || !this.state.sessionId) return { ok: false, message: "Session not ready" };
    await this.client.setMode(this.state.sessionId, modeId);
    this.state.currentModeId = modeId;
    this.broadcastSnapshot();
    return { ok: true, message: `Execution mode set to ${modeId}` };
  }

  async setEffort(effort: string): Promise<{ ok: boolean; message: string; level?: string }> {
    if (!this.client || !this.state.sessionId) return { ok: false, message: "Session not ready" };
    const norm = effort.trim().toLowerCase();
    const valid = ["none", "low", "medium", "high", "xhigh", "max"] as const;
    if (!(valid as readonly string[]).includes(norm)) {
      return {
        ok: false,
        message: `Invalid effort "${effort}". Use: low, medium, high, or xhigh`,
      };
    }
    if (typeof this.client.setEffort !== "function") {
      return { ok: false, message: "ACP client does not expose setEffort" };
    }
    const level = await this.client.setEffort(this.state.sessionId, norm);
    this.state.currentEffort = level;
    if (!this.opts.createClient) {
      try {
        saveTuiConfig({ effort: norm as (typeof valid)[number] });
      } catch {
        // non-fatal config persistence error
      }
    }
    this.broadcastSnapshot();
    return {
      ok: true,
      level,
      message: `Thinking effort set to ${level}${level !== norm ? ` (mapped from ${norm})` : ""}`,
    };
  }

  async pivotModel(hint?: string): Promise<{ ok: boolean; message: string; modelId?: string }> {
    await this.refreshQuota();
    const suggestion = suggestPivotModel(
      this.state.quota,
      this.state.currentModelId,
      this.state.models,
      hint,
    );
    if (!suggestion) return { ok: false, message: "No alternate model available to pivot" };
    const res = await this.setModel(suggestion.targetModel.modelId);
    if (!res.ok) {
      return { ok: false, message: res.message };
    }
    return {
      ok: true,
      modelId: suggestion.targetModel.modelId,
      message: `${res.message} (${suggestion.reason})`,
    };
  }

  listArtifacts(opts?: ArtifactStoreOptions): ArtifactSummary[] {
    return listSessionArtifacts(this.state.sessionId, opts);
  }

  readArtifact(name: string, opts?: ArtifactStoreOptions): ArtifactDocument | null {
    return readSessionArtifact(this.state.sessionId, name, opts);
  }

  addArtifactComment(
    name: string,
    input: { startLine?: number; endLine?: number; text: string },
    opts?: ArtifactStoreOptions,
  ): { ok: boolean; message: string; commentCount?: number } {
    const sid = this.state.sessionId;
    if (!sid) return { ok: false, message: "No active session" };
    const doc = readSessionArtifact(sid, name, opts);
    if (!doc) return { ok: false, message: `Artifact "${name}" not found` };
    const added = addArtifactComment(sid, doc.name, input, opts);
    if (!added) return { ok: false, message: "Comment text cannot be empty" };
    return {
      ok: true,
      message: `Pinned comment on ${doc.name}${added.startLine > 0 ? ` (L${added.startLine})` : ""}`,
      commentCount: doc.comments.length + 1,
    };
  }

  async approveArtifact(
    name: string,
    note?: string,
    opts?: ArtifactStoreOptions,
  ): Promise<{ ok: boolean; message: string }> {
    const sid = this.state.sessionId;
    if (!sid) return { ok: false, message: "No active session" };
    const doc = readSessionArtifact(sid, name, opts);
    if (!doc) return { ok: false, message: `Artifact "${name}" not found` };
    markArtifactReviewStatus(sid, doc.name, "approved", opts);
    const promptText = formatArtifactApprovalPrompt(doc, note);
    const res = await this.sendPrompt(promptText);
    return {
      ok: res.ok,
      message: res.ok ? `Approved ${doc.name}` : res.error ?? `Failed to approve ${doc.name}`,
    };
  }

  async submitArtifactComments(
    name: string,
    overallNote?: string,
    opts?: ArtifactStoreOptions,
  ): Promise<{ ok: boolean; message: string }> {
    const sid = this.state.sessionId;
    if (!sid) return { ok: false, message: "No active session" };
    const doc = readSessionArtifact(sid, name, opts);
    if (!doc) return { ok: false, message: `Artifact "${name}" not found` };
    if (doc.comments.length === 0 && !overallNote?.trim()) {
      return { ok: false, message: `No comments pinned on ${doc.name}` };
    }
    markArtifactReviewStatus(sid, doc.name, "changes_requested", opts);
    const promptText = formatArtifactCommentsPrompt(doc, doc.comments, overallNote);
    const res = await this.sendPrompt(promptText);
    return {
      ok: res.ok,
      message: res.ok
        ? `Sent ${doc.comments.length} comment(s) on ${doc.name}`
        : res.error ?? `Failed to submit comments on ${doc.name}`,
    };
  }

  async newSession(): Promise<{ ok: boolean; message: string }> {
    if (!this.client) return { ok: false, message: "Client not connected" };
    const append =
      this.opts.systemPromptAppend ??
      buildIdentitySystemPromptAppend(this.opts.onboardingDir, {
        channel: this.opts.channel,
        cwd: this.opts.cwd,
      }).append;
    const sess = await this.client.newSession(this.opts.cwd, append);
    this.pendingCrossSurfaceHint = null;
    this.alwaysAllowedKeys.clear();
    this.state.messages = [];
    this.state.sessionTitle = "Remote Session";
    this.state.contextUsage = { used: 0, size: 0 };
    this.lastHardPinCompactAtUsed = null;
    this.cacheClock = resetCacheClock(this.cacheClock, sess.models?.currentModelId);
    this.applySessionResult(sess);
    this.syncNativeConversationMetadata({
      tags: ["aeolus", this.opts.channel ?? "remote", `project:${basename(this.opts.cwd)}`],
    });
    await this.refreshSessions();
    this.broadcastSnapshot();
    return { ok: true, message: `Started fresh session ${sess.sessionId.slice(0, 8)}` };
  }

  /**
   * Switches the active workspace directory (`cwd`), reloads project-scoped
   * memory (`.aeolus/memory/MEMORY.md` / `CLAUDE.md`), and starts a fresh ACP session.
   */
  async switchWorkspace(nextCwd: string): Promise<{ ok: boolean; message: string; sessionId?: string }> {
    const resolved = resolve(nextCwd);
    this.opts.cwd = resolved;
    this.state.cwd = resolved;
    if (!this.client) {
      this.broadcastSnapshot();
      return { ok: true, message: `Workspace set to ${resolved}` };
    }
    const rot = await this.newSession();
    return {
      ok: rot.ok,
      message: rot.ok ? `Switched workspace to ${resolved} (${rot.message})` : rot.message,
      sessionId: this.state.sessionId ?? undefined,
    };
  }

  async resumeSession(
    sessionId: string,
    opts?: { fromChannel?: PromptChannel },
  ): Promise<{ ok: boolean; message: string }> {
    if (!this.client) return { ok: false, message: "Client not connected" };
    const match =
      this.state.sessions.find((s) => s.sessionId === sessionId) ??
      this.state.sessions.find((s) => s.sessionId.startsWith(sessionId));
    const targetId = match?.sessionId ?? sessionId;
    this.replayingHistory = true;
    let sess: AcpNewSessionResult;
    try {
      sess = await this.client.resumeSession(targetId, match?.cwd ?? this.opts.cwd);
    } finally {
      this.replayingHistory = false;
      this.turnSegmentText = "";
      this.turnSegmentIndex = 0;
      this.turnHadProgressMessages = false;
    }
    this.alwaysAllowedKeys.clear();
    this.state.messages = [];
    this.state.sessionTitle = match?.title ?? `Session ${targetId.slice(0, 8)}`;
    this.state.contextUsage = { used: 0, size: 0 };
    this.lastHardPinCompactAtUsed = null;
    this.cacheClock = resetCacheClock(this.cacheClock, sess.models?.currentModelId);
    const hint = opts?.fromChannel
      ? buildCrossSurfaceResumeHint(opts.fromChannel, this.opts.channel)
      : "";
    this.pendingCrossSurfaceHint = hint || null;
    this.applySessionResult(sess);
    this.broadcastSnapshot();
    return { ok: true, message: `Resumed session ${targetId.slice(0, 8)}` };
  }

  async forkSession(): Promise<{ ok: boolean; message: string; sessionId?: string }> {
    if (!this.client || !this.state.sessionId) {
      return { ok: false, message: "No active session to branch" };
    }
    if (typeof this.client.forkSession !== "function") {
      return { ok: false, message: "ACP server does not support session/fork" };
    }
    try {
      const parentTitle = this.state.sessionTitle;
      const forked = await this.client.forkSession(this.state.sessionId, this.opts.cwd);
      this.alwaysAllowedKeys.clear();
      this.state.sessionTitle = `Branch: ${parentTitle}`.slice(0, 64);
      this.applySessionResult(forked);
      await this.refreshSessions();
      this.broadcastSnapshot();
      return {
        ok: true,
        sessionId: forked.sessionId,
        message: `Branched into session ${forked.sessionId.slice(0, 8)}`,
      };
    } catch (err) {
      return {
        ok: false,
        message: `Branch failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  setSessionTitle(title: string): string {
    const clean = title.trim().slice(0, 80);
    if (clean) {
      this.state.sessionTitle = clean;
      this.broadcastSnapshot();
    }
    return this.state.sessionTitle;
  }

  async refreshSessions(): Promise<AcpSessionSummary[]> {
    if (!this.client) return [];
    try {
      this.state.sessions = await this.client.listSessions();
      return this.state.sessions;
    } catch {
      return this.state.sessions;
    }
  }

  async refreshQuota(): Promise<FirstPartyQuotaSnapshot | null> {
    if (this.quotaRefreshInFlight) return this.quotaRefreshInFlight;
    const task = (async () => {
      try {
        const fetcher = this.opts.fetchQuota ?? fetchFirstPartyQuota;
        this.state.quota = await fetcher();
        return this.state.quota;
      } catch {
        return this.state.quota;
      } finally {
        this.quotaRefreshInFlight = null;
      }
    })();
    this.quotaRefreshInFlight = task;
    return task;
  }

  /**
   * Queries `agy acp`'s native zero-LLM-call `/usage` command when the live
   * ACP session is idle, returning parsed cumulative token & refreshed quota telemetry
   * without mutating `this.state.messages`.
   */
  async fetchAcpUsageReport(): Promise<ParsedAcpUsageReport | null> {
    if (!this.client || !this.state.sessionId || this.isBusy()) return null;
    this.promptInFlight = true;
    this.proactiveTurnActive = true;
    this.proactiveBufferText = "";
    this.proactiveNeedGap = false;
    this.proactiveToolCalls = [];
    try {
      await this.client.prompt(this.state.sessionId, "/usage");
      const raw = this.proactiveBufferText.trim();
      if (!raw) return null;
      return parseAcpUsageReport(raw);
    } catch {
      return null;
    } finally {
      this.proactiveBufferText = "";
      this.proactiveNeedGap = false;
      this.proactiveToolCalls = [];
      this.proactiveTurnActive = false;
      this.promptInFlight = false;
    }
  }

  /**
   * Non-blocking sync of Aeolus session title/tags onto Antigravity's native local
   * `ConversationService` HTTP API (safe no-op when LS env vars are absent).
   */
  syncNativeConversationMetadata(patch: {
    title?: string;
    tags?: string[];
    pinned?: boolean;
    starred?: boolean;
  }): void {
    const conversationId = this.state.sessionId ?? undefined;
    if (!conversationId) return;
    void syncAgyConversationMetadata({ conversationId, ...patch });
  }

  setPaused(paused: boolean, reason = "Paused remotely"): boolean {
    setEstopState(paused, reason, this.opts.estopPath);
    this.state.paused = paused;
    if (paused) {
      this.state.yolo = false;
    }
    if (paused && this.state.pendingApproval) {
      this.respondPermission(
        this.state.pendingApproval.approvalId,
        null,
        "Denied due to ESTOP /pause",
      );
    }
    this.emit({
      type: "notice",
      level: paused ? "warning" : "success",
      message: paused ? `ESTOP ACTIVE: ${reason}` : "ESTOP cleared — agent resumed",
    });
    this.broadcastSnapshot();
    return paused;
  }

  setYolo(enabled: boolean): { ok: boolean; yolo: boolean; message: string } {
    if (enabled && isEstopActive(this.opts.estopPath)) {
      return {
        ok: false,
        yolo: false,
        message: "Cannot enable YOLO while ESTOP /pause is active — run /unpause first",
      };
    }
    this.state.yolo = enabled;
    const message = enabled
      ? "YOLO mode ON — auto-approving tool calls (hard-deny floor, user denyRules, promptvars & ESTOP remain enforced)"
      : "YOLO mode OFF — interactive tool approvals restored";
    this.emit({
      type: "notice",
      level: enabled ? "warning" : "info",
      message: enabled ? `⚡ ${message}` : `🛡 ${message}`,
    });
    this.broadcastSnapshot();
    return { ok: true, yolo: this.state.yolo, message };
  }

  toggleYolo(): { ok: boolean; yolo: boolean; message: string } {
    return this.setYolo(!this.state.yolo);
  }

  close(): void {
    this.closed = true;
    this.reconnecting = false;
    this.state.yolo = false;
    this.alwaysAllowedKeys.clear();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.clearApprovalTimer();
    this.client?.close();
    this.client = null;
  }
}
