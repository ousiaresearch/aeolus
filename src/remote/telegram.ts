import { randomBytes } from "node:crypto";
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { AEOLUS_BUNDLE_HASH, AEOLUS_VERSION } from "../runtime/embeddedBundle.js";
import {
  SpriteFileIdCache,
  formatSpriteActivityCaption,
  isSpriteActivityState,
  listAvailableSpriteStates,
  loadSpriteActivityConfig,
  resolveSpriteAsset,
  resolveSpriteAssetWithFallback,
  saveSpriteActivityConfig,
  type SpriteActivityState,
} from "./spriteActivity.js";
import {
  buildEmbodyPrompt,
  compileSpriteSheet,
  formatEmbodyStatus,
  getEmbodyStatus,
} from "../store/embody.js";
import { saveJsonAtomic } from "../setup/configBackup.js";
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
import { searchSemanticMemory } from "../store/semanticMemory.js";
import {
  addArtifactComment,
  formatArtifactApprovalPrompt,
  formatArtifactCommentsPrompt,
  formatArtifactLineRef,
  listSessionArtifacts,
  markArtifactReviewStatus,
  readSessionArtifact,
} from "../store/artifacts.js";
import {
  advanceLoopAfterTurn,
  buildGoalPrompt,
  buildLoopTickPrompt,
  createGoalContract,
  createLoopState,
  evaluateGoalGates,
  loadGoalContract,
  parseGoalArgs,
  parseLoopArgs,
  saveGoalContract,
  type GoalContract,
  type LoopState,
} from "../store/autonomy.js";
import {
  formatAgentTypeCatalogLine,
  hasAgentType,
  listAgentTypes,
  resolveAgentTypeForDir,
} from "../store/agentTypes.js";
import { AEOLUS_DIR } from "../store/discovery.js";
import {
  formatDoctorFixReport,
  formatDoctorReportText,
  runCockpitDoctor,
  runDoctorAutoFix,
} from "../store/doctor.js";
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
  selectCouncilSeats,
} from "../store/fleetCouncil.js";
import {
  applyBriefingCommand,
} from "../store/briefing.js";
import {
  applyRemindCommand,
  completeReminder,
  snoozeReminder,
  type ReminderRecord,
} from "../store/reminders.js";
import { applyConnectCommand } from "../store/composio.js";
import { applyProjectCommand } from "../store/projects.js";
import { applyRecallCommand } from "../store/deepRecall.js";
import {
  applyMissionCommand,
  cancelMission,
  discardMissionWorktree,
  executeMissionStep,
  formatMissionTelegramCard,
  getMissionWorktreeDiff,
  mergeMissionWorktree,
  pauseMission,
  resumeMission,
  type MissionCheckpoint,
  type MissionRecord,
} from "../store/missions.js";
import { applyFlowCommand } from "../store/flows.js";
import { applyQuotaAutopilotCommand } from "../store/quotaAutopilot.js";
import { applyWorkCommand } from "../store/workView.js";
import { applySkillCommand } from "../store/skillInstaller.js";
import { applyWorldCommand } from "../store/worlds.js";
import { applyJournalCommand } from "../store/journal.js";
import { applyPeopleCommand } from "../store/people.js";
import { BUILTIN_STARTER_PACKS } from "../store/builtinPacks.js";
import {
  applyPackCommand,
  applySpecialistPackToProfile,
  isPackCommandMutating,
} from "../store/packs.js";
import { applyToolsCommand } from "../store/toolVault.js";
import {
  formatToolHealthReport,
  testAllToolConnectors,
  testToolConnector,
} from "../store/toolHealth.js";
import { applyMcpCommand } from "../store/mcpHub.js";
import {
  installAeolusMcpToolsServer,
  removeAeolusMcpToolsServer,
} from "../store/mcpToolsServer.js";
import {
  applyVoiceCommand,
  loadVoiceConfig,
  shouldSpeakReply,
  synthesizeSpeech,
  VOICE_FLOW_WINDOW_MS,
} from "../store/voice.js";
import { buildIdentitySystemPromptAppend, buildImaginePrompt } from "../store/memory.js";
import {
  buildFirstBreathGreeting,
  commitPendingHatch,
  formatHatchFullFiles,
  formatHatchPreviewCard,
  getLatestPendingHatch,
  getPendingHatch,
  isOnboardingActive,
  parseHatchDirectives,
  readOnboardingState,
  skipOnboarding,
  stagePendingHatch,
  startConversationalOnboarding,
  updatePendingHatchStatus,
  type ParsedHatchResult,
  type PendingHatchRecord,
} from "../store/onboarding.js";
import {
  applyPresenceCommand,
  formatProactiveStatusCard,
  loadProactivePresence,
  runProactiveDreamTick,
  runProactivePresenceTick,
} from "../store/proactive.js";
import { applyChemistryCommand } from "../store/chemistry.js";
import { applyGazeCommand } from "../store/ambientGaze.js";
import { applySparksCommand } from "../store/dreamSparks.js";
import { parseStageDirectives, registerStageItem } from "../store/stage.js";
import { getActiveProfile } from "../store/profile.js";
import { formatBucketSummary } from "../store/quota.js";
import { redactSecrets } from "../store/redact.js";
import { applyWatchCommand, evaluateDueWatchProbes } from "../store/watchProbes.js";
import { buildPlanWorkflowPrompt, runColdBtwQuestion } from "../store/workflows.js";
import { fmtTokens } from "../utils/format.js";
import type { BridgeEvent, PendingApproval, RemoteAcpBridge } from "./acpBridge.js";
import { CallbackStore } from "./callbackStore.js";
import { rotateLogFile } from "./daemon.js";
import {
  formatFileSize,
  parseSendFileDirectives,
  resolveSafeOutboundFile,
} from "./fileTransfer.js";
import { PairingStore } from "./pairing.js";
import { RouteSessionStore } from "./routeSessionStore.js";
import {
  REMOTE_LOGS_DIR,
  type TelegramNotificationMode,
  type TelegramStreamingTransport,
  type ToolVerbosityMode,
  type UnauthorizedDmBehavior,
} from "./remoteConfig.js";
import {
  clearRestartNotifyMarker,
  formatContextSummary,
  formatDiffSummary,
  formatInsightsSummary,
  formatVerifySummary,
  handleKanbanSubcommand,
  handleMemorySubcommand,
  handleRollbackSubcommand,
  handleSkillsSubcommand,
  isDuplicateRestartUpdate,
  readRestartNotifyMarker,
  runSafeSelfUpdate,
  scheduleDetachedDaemonRestart,
  writeRestartMarkers,
  type SelfUpdateResult,
} from "./telegramCommands.js";
import {
  TELEGRAM_MAX_LEN,
  buildTelegramStreamingPreview,
  chunkTelegramHtmlAware,
  chunkTelegramMessage,
  classifyTelegramError,
  escapeTelegramHtml,
  markdownToTelegramHtml,
  sanitizeStreamingMarkdown,
  simplifyMarkdownForPlainFallback,
  sliceUtf16Safe,
  telegramHtmlVisibleLength,
} from "./telegramFormat.js";

export {
  buildTelegramStreamingPreview,
  chunkTelegramHtmlAware,
  chunkTelegramMessage,
  classifyTelegramError,
  escapeTelegramHtml,
  markdownToTelegramHtml,
  sanitizeStreamingMarkdown,
  simplifyMarkdownForPlainFallback,
  telegramHtmlVisibleLength,
};

export interface TelegramUser {
  id: number;
  is_bot?: boolean;
  username?: string;
  first_name?: string;
}

export interface TelegramPhotoSize {
  file_id: string;
  width: number;
  height: number;
  file_size?: number;
}

export interface TelegramDocument {
  file_id: string;
  file_name?: string;
  mime_type?: string;
  file_size?: number;
}

export interface TelegramVoice {
  file_id: string;
  duration?: number;
  mime_type?: string;
  file_size?: number;
}

export interface TelegramAudio {
  file_id: string;
  duration?: number;
  file_name?: string;
  mime_type?: string;
  file_size?: number;
}

export interface TelegramVideo {
  file_id: string;
  width?: number;
  height?: number;
  duration?: number;
  file_name?: string;
  mime_type?: string;
  file_size?: number;
}

export interface TelegramVideoNote {
  file_id: string;
  length?: number;
  duration?: number;
  file_size?: number;
}

export interface TelegramAnimation {
  file_id: string;
  width?: number;
  height?: number;
  duration?: number;
  file_name?: string;
  mime_type?: string;
  file_size?: number;
}

export interface TelegramMessage {
  message_id: number;
  message_thread_id?: number;
  media_group_id?: string;
  from?: TelegramUser;
  chat: { id: number; type: string };
  reply_to_message?: { from?: TelegramUser; text?: string };
  text?: string;
  caption?: string;
  photo?: TelegramPhotoSize[];
  video?: TelegramVideo;
  video_note?: TelegramVideoNote;
  animation?: TelegramAnimation;
  document?: TelegramDocument;
  voice?: TelegramVoice;
  audio?: TelegramAudio;
}

export interface TelegramCallbackQuery {
  id: string;
  from: TelegramUser;
  message?: TelegramMessage;
  data?: string;
}

export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  callback_query?: TelegramCallbackQuery;
}

export interface TelegramApiResponse<T = unknown> {
  ok: boolean;
  result?: T;
  error_code?: number;
  description?: string;
  parameters?: { retry_after?: number };
}

export type TelegramApiCaller = <T = unknown>(
  method: string,
  body?: Record<string, unknown>,
  signal?: AbortSignal,
) => Promise<TelegramApiResponse<T>>;

export interface TelegramGatewayOptions {
  token: string;
  allowedUsers: string[];
  /** Sender-scoped group allowlist (separate from DM `allowedUsers`). */
  groupAllowedUsers?: string[];
  /** Chat-scoped hard gate for groups/supergroups/channels (fail-closed: empty denies all groups). */
  groupAllowedChats?: string[];
  /** Require `@botUsername` mention or reply-to-bot in groups/supergroups (default: true). */
  requireMention?: boolean;
  /** How unauthorized DMs are handled: fail-closed `ignore` (default), `pair` (8-char code), or `decline` (once/24h). */
  unauthorizedDmBehavior?: UnauthorizedDmBehavior;
  /** Custom polite decline text when `unauthorizedDmBehavior === "decline"`. */
  declineMessage?: string;
  /** Optional bot username (also populated automatically by `verifyBot()`). */
  botUsername?: string;
  /** Optional DM pairing store (defaults to `~/.gemini/aeolus/pairing/`). */
  pairingStore?: PairingStore;
  /** Tool progress verbosity mode (`off | compact | normal | verbose | log`). Default: `compact`. */
  toolVerbosity?: ToolVerbosityMode;
  /** Push notification volume (`important`: silent progress/streams; `all`: ring everything). Default: `important`. */
  notifications?: TelegramNotificationMode;
  /** Auto-delete transient progress bubbles on clean turn completion (preserved on failure). Default: `true`. */
  cleanupProgress?: boolean;
  /** Streaming transport (`auto`: Bot API 9.5 `sendMessageDraft` in DMs + `edit` fallback; `draft`; `edit`; `off`). Default: `auto`. */
  streamingTransport?: TelegramStreamingTransport;
  /** Rotating redacted tool-call audit log path (used when `toolVerbosity === "log"`). */
  toolLogPath?: string;
  /** Optional shared CallbackStore for opaque TTL/owner-bound inline keyboards. */
  callbackStore?: CallbackStore;
  bridge: RemoteAcpBridge;
  streamDebounceMs?: number;
  /** Debounce window (ms) for batching multi-photo Telegram albums (`media_group_id`). Default: 1200ms. */
  albumDebounceMs?: number;
  pollTimeoutSeconds?: number;
  redactOutputs?: boolean;
  /** Optional path to persist processed update_ids across restarts (prevents duplicate redelivery). */
  receiptsPath?: string;
  /** Optional SQLite path to persist chat/topic -> ACP session bindings across restarts (`null` disables persistence). */
  routeDbPath?: string | null;
  /** Automatically run `/compact` on cold cache boundary when context >= softPinTokens (default: false; offers 1-tap button instead). */
  coldCacheAutoCompact?: boolean;
  /** Initial persisted private-DM YOLO preference (never applies to shared groups; keeps hard-deny & ESTOP). */
  privateDmYolo?: boolean;
  /** Callback invoked when the owner toggles `/yolo` in a private DM so the preference persists across restarts. */
  onPrivateDmYoloChange?: (enabled: boolean) => void;
  /** Optional directory for inbound Telegram photos/documents. */
  inboundDir?: string;
  /** Optional downloader override for hermetic media/album tests. */
  downloadFile?: (url: string) => Promise<Uint8Array | null>;
  /** Returns the current cellular-reachable HTTPS Mobile Web Companion URL (with token). */
  getPublicWebUrl?: () => string | null;
  /** Optional restart hook override (defaults to detached launchd/systemd restart). */
  onRestartRequested?: () => { ok: boolean; message: string } | Promise<{ ok: boolean; message: string }>;
  /** Optional self-update hook override (defaults to safe git ff-only pull + atomic binary rebuild). */
  onUpdateRequested?: () => Promise<SelfUpdateResult>;
  /** Optional `/btw` runner override for hermetic testing. */
  runBtw?: (question: string, contextSummary: string) => Promise<{ ok: boolean; answer: string }>;
  /** Optional isolated path for `/goal` state (defaults to `~/.gemini/aeolus/goals.json`). */
  goalsPath?: string;
  /** Optional TTS synthesis override for hermetic voice tests. */
  synthesizeSpeechFn?: typeof synthesizeSpeech;
  apiCall?: TelegramApiCaller;
  onLog?: (line: string) => void;
}

const MAX_INLINE_FLOOD_WAIT_MS = 60_000;
const MAX_STREAM_INLINE_FLOOD_WAIT_MS = 5_000;
const MAX_FLOOD_STRIKES = 3;
const MAX_QUEUED_PROMPTS = 5;
const MAX_RECEIPTS = 2048;
const MAX_INBOUND_FILE_BYTES = 20 * 1024 * 1024;
const POLL_STALL_WATCHDOG_MS = 90_000;
const RECEIPT_TTL_MS = 24 * 60 * 60 * 1000;

export const TELEGRAM_BOT_COMMANDS = [
  { command: "help", description: "Show grouped command reference" },
  { command: "status", description: "Session, context, cache, quotas & quick actions" },
  { command: "quota", description: "Live Gemini & Claude/GPT pools, reserves & rollout" },
  { command: "work", description: "Owner-scoped Work ledger (Running, Waiting, Needs you)" },
  { command: "usage", description: "Dual-pool quota + session context/cache stats" },
  { command: "context", description: "Context window, pin thresholds & cache warmth" },
  { command: "compress", description: "Compact session context (alias: /compact)" },
  { command: "compact", description: "Compact session context with optional focus" },
  { command: "model", description: "Switch active model (paginated inline picker)" },
  { command: "mode", description: "Switch execution mode (default/plan/auto)" },
  { command: "effort", description: "Set thinking level (low/medium/high/xhigh)" },
  { command: "yolo", description: "Toggle private-DM auto-approval (keeps hard-deny)" },
  { command: "verbose", description: "Set tool verbosity (off/compact/normal/verbose/log)" },
  { command: "pivot", description: "Smart dual-pool quota pivot" },
  { command: "sessions", description: "Browse and resume recent sessions" },
  { command: "resume", description: "Resume a saved session by ID prefix" },
  { command: "new", description: "Start a fresh session (alias: /reset)" },
  { command: "branch", description: "Fork the active session into a new branch" },
  { command: "retry", description: "Re-run the last prompt in this chat" },
  { command: "title", description: "View or rename the active session title" },
  { command: "btw", description: "Ephemeral side-question (zero main-context cost)" },
  { command: "goal", description: "Standing goal contract (set/status/clear)" },
  { command: "loop", description: "Self-paced recurring prompt loop (start/status/stop)" },
  { command: "plan", description: "Enter plan mode and draft an implementation plan" },
  { command: "artifact", description: "Review, comment on & approve session artifacts (full + .md)" },
  { command: "sendfile", description: "Send a workspace or artifact file as an attachment" },
  { command: "diff", description: "Show workspace git diff summary" },
  { command: "pr", description: "GitHub PR workflows (list/create/review)" },
  { command: "ci", description: "Check GitHub CI status or auto-fix failures" },
  { command: "lsp", description: "Run real compiler/LSP diagnostics" },
  { command: "verify", description: "Run zero-token repo verification suite" },
  { command: "review", description: "Run structured code review of current changes" },
  { command: "rollback", description: "List or restore shadow-git checkpoints" },
  { command: "memory", description: "View/save MEMORY.md or review pending writes" },
  { command: "remember", description: "Append a durable fact to MEMORY.md" },
  { command: "onboard", description: "Start, review, or skip First-Breath identity onboarding" },
  { command: "presence", description: "Proactive companion/ops check-ins, quiet hours & ping" },
  { command: "briefing", description: "Daily briefing + optional voice morning/evening ritual" },
  { command: "remind", description: "Natural-language reminders (e.g. /remind in 30m check build)" },
  { command: "connect", description: "1-click OAuth app connections via Composio (Gmail, Notion, Slack…)" },
  { command: "project", description: "Bookmark & switch between repos/game workspaces" },
  { command: "recall", description: "Local FTS5 Deep Recall vault (search/save/add/sync)" },
  { command: "mission", description: "Autonomous background missions (start/status/pause/reply)" },
  { command: "journal", description: "Companion journal, voice-to-vault & habit streaks" },
  { command: "people", description: "People cards & open commitments continuity graph" },
  { command: "flow", description: "Event-driven automation flows (watch/webhook/mission -> actions)" },
  { command: "imagine", description: "Generate an image on zero-key native agy Nano Banana" },
  { command: "swarm", description: "Coordinate parallel native agy /swarm agents" },
  { command: "workflow", description: "Run a native agy multi-stage Python workflow" },
  { command: "council", description: "Convene a multi-specialist council deliberation" },
  { command: "pack", description: "Browse, inspect, install & export Specialist Packs" },
  { command: "fleet", description: "View, spawn, or pause your Aeolus multi-agent fleet" },
  { command: "watch", description: "Zero-token HTTP/cmd watch probes & urgent ops triage" },
  { command: "tools", description: "Manage optional BYO tooling keys (voice, search, ops)" },
  { command: "mcp", description: "Manage vault-proxied MCP servers" },
  { command: "voice", description: "Voice Presence (voice-note replies & TTS settings)" },
  { command: "sprite", description: "Live animated companion activity card (on/off/test)" },
  { command: "embody", description: "Design, animate & compile your companion's 8-frame pixel form" },
  { command: "world", description: "Switch Living Worlds & sky location" },
  { command: "skills", description: "List, audit, or lint local skills & rules" },
  { command: "skill", description: "Tier 2 optional skill packs & audited installer" },
  { command: "kanban", description: "View or update local SQLite Kanban tasks" },
  { command: "doctor", description: "Run first-party harness health check" },
  { command: "insights", description: "SQLite FTS5 cross-tool session analytics" },
  { command: "approvals", description: "View/clear session-always command approvals" },
  { command: "approve", description: "Approve pending tool permission (once)" },
  { command: "always", description: "Approve & allowlist command for this session" },
  { command: "deny", description: "Deny pending tool permission" },
  { command: "stop", description: "Cancel active turn, queue & active loop" },
  { command: "pause", description: "Engage global ESTOP (blocks approvals & prompts)" },
  { command: "unpause", description: "Clear global ESTOP" },
  { command: "web", description: "Open Mobile Web Companion PWA (60s HTTPS ticket)" },
  { command: "restart", description: "Gracefully restart the Aeolus daemon (DM only)" },
  { command: "update", description: "Pull latest Aeolus, rebuild binary & reload (DM only)" },
  { command: "version", description: "Show Aeolus, ACP & runtime version info" },
  { command: "whoami", description: "Show Telegram identity, chat route & workspace" },
];

export interface StructuredChoiceSpec {
  mode: "single" | "multi";
  question?: string;
  options: string[];
}

/**
 * Extracts an optional `<aeolus-choices mode="single|multi" question="...">...</aeolus-choices>`
 * block from assistant prose so Telegram can render native multiple-choice inline buttons
 * (`[1. Option] ... [✏️ Other]`) without exposing raw XML markup to the user.
 */
export function parseStructuredChoices(text: string): {
  cleanText: string;
  choices: StructuredChoiceSpec | null;
} {
  const re = /<aeolus-choices\b([^>]*)>([\s\S]*?)<\/aeolus-choices>/i;
  const match = text.match(re);
  if (!match) return { cleanText: text, choices: null };

  const attrs = match[1] ?? "";
  const body = (match[2] ?? "").trim();
  const modeMatch = attrs.match(/\bmode\s*=\s*["']?(multi|single)["']?/i);
  const mode: "single" | "multi" =
    modeMatch?.[1]?.toLowerCase() === "multi" ? "multi" : "single";
  const qMatch = attrs.match(/\bquestion\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
  const question = (qMatch?.[1] ?? qMatch?.[2] ?? "").trim() || undefined;

  let rawOptions: string[] = [];
  if (body.startsWith("[")) {
    try {
      const parsed = JSON.parse(body);
      if (Array.isArray(parsed)) {
        rawOptions = parsed.map((v) => String(v ?? "").trim()).filter(Boolean);
      }
    } catch {
      // Fall through to line parser
    }
  }
  if (rawOptions.length === 0) {
    rawOptions = body
      .split(/\r?\n/)
      .map((line) => line.trim().replace(/^(?:[-*•]|\d+[.)])\s+/, "").trim())
      .filter(Boolean);
  }

  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const opt of rawOptions) {
    const clean = opt.slice(0, 80);
    const key = clean.toLowerCase();
    if (clean && !seen.has(key)) {
      seen.add(key);
      deduped.push(clean);
    }
    if (deduped.length >= 8) break;
  }

  if (deduped.length < 2) {
    return { cleanText: text, choices: null };
  }

  const cleanText = text.replace(re, "").replace(/\n{3,}/g, "\n\n").trim();
  return {
    cleanText,
    choices: { mode, question, options: deduped },
  };
}

function formatCompactToolArgs(rawInput: unknown): string {
  if (!rawInput) return "";
  if (typeof rawInput === "string") return rawInput.replace(/\s+/g, " ").trim().slice(0, 72);
  if (typeof rawInput === "object") {
    const obj = rawInput as Record<string, unknown>;
    const primary =
      obj.CommandLine ?? obj.command ?? obj.cmd ?? obj.Path ?? obj.path ?? obj.query ?? obj.url;
    if (typeof primary === "string" && primary.trim()) {
      return primary.replace(/\s+/g, " ").trim().slice(0, 72);
    }
  }
  return "";
}

/**
 * Strict fail-closed authorization check:
 * - Rejects bots
 * - Rejects when allowlist is empty
 * - Matches exact numeric Telegram user ID
 */
export function isAuthorizedTelegramUser(
  user: TelegramUser | undefined,
  allowedUsers: readonly string[],
): boolean {
  if (!user || user.is_bot) return false;
  if (allowedUsers.length === 0) return false;
  return allowedUsers.includes(String(user.id));
}

export interface TelegramAccessContext {
  allowedUsers: readonly string[];
  groupAllowedUsers: readonly string[];
  groupAllowedChats: readonly string[];
  requireMention: boolean;
  botUsername?: string;
  pairingStore?: PairingStore;
}

export interface TelegramAccessDecision {
  allowed: boolean;
  isPrivate: boolean;
  reason?: "bot_or_missing_user" | "unauthorized_dm" | "unauthorized_group_chat" | "unauthorized_group_sender" | "missing_mention";
  strippedText?: string;
}

/**
 * Evaluates DM vs. Group/Supergroup/Channel access control:
 * - Always rejects bots and missing senders.
 * - Private DMs: sender must be in `allowedUsers` or approved in `pairingStore`.
 * - Groups/Supergroups/Channels:
 *   1. Chat ID MUST be in `groupAllowedChats` (strict fail-closed).
 *   2. If `groupAllowedUsers` is non-empty, sender must be in `groupAllowedUsers`, `allowedUsers`, or `pairingStore`.
 *   3. When `requireMention` is true and `msgText` is provided, requires `@botUsername`, `/cmd@botUsername`, or reply to the bot.
 */
export function evaluateTelegramAccess(
  msg: Pick<TelegramMessage, "from" | "chat" | "reply_to_message" | "text" | "caption">,
  ctx: TelegramAccessContext,
  opts?: { skipMentionCheck?: boolean },
): TelegramAccessDecision {
  const isPrivate = msg.chat.type === "private";
  if (!msg.from || msg.from.is_bot) {
    return { allowed: false, isPrivate, reason: "bot_or_missing_user" };
  }
  const uid = String(msg.from.id);
  const isDmApproved =
    ctx.allowedUsers.includes(uid) || Boolean(ctx.pairingStore?.isApproved("telegram", uid));

  if (isPrivate) {
    return isDmApproved
      ? { allowed: true, isPrivate: true }
      : { allowed: false, isPrivate: true, reason: "unauthorized_dm" };
  }

  // Non-private (group / supergroup / channel): strict chat hard-gate
  const chatIdStr = String(msg.chat.id);
  if (!ctx.groupAllowedChats.includes(chatIdStr)) {
    return { allowed: false, isPrivate: false, reason: "unauthorized_group_chat" };
  }

  // Optional sender-scoped group restriction
  if (ctx.groupAllowedUsers.length > 0) {
    const senderOk = isDmApproved || ctx.groupAllowedUsers.includes(uid);
    if (!senderOk) {
      return { allowed: false, isPrivate: false, reason: "unauthorized_group_sender" };
    }
  }

  // Mention gate in groups/supergroups
  const rawText = (msg.text ?? msg.caption ?? "").trim();
  if (ctx.requireMention && !opts?.skipMentionCheck && rawText) {
    const botUname = ctx.botUsername?.replace(/^@/, "").trim().toLowerCase();
    const replyFrom = msg.reply_to_message?.from;
    const isReplyToBot = Boolean(
      replyFrom?.is_bot &&
        (!botUname || (replyFrom.username ?? "").toLowerCase() === botUname),
    );
    let mentioned = isReplyToBot;
    let stripped = rawText;

    if (botUname) {
      const mentionRe = new RegExp(`(^|\\s)@${botUname.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
      const cmdMentionRe = new RegExp(`^(\\/[a-z0-9_]+)@${botUname.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
      if (cmdMentionRe.test(rawText)) {
        mentioned = true;
        stripped = rawText.replace(cmdMentionRe, "$1");
      } else if (mentionRe.test(rawText)) {
        mentioned = true;
        stripped = rawText.replace(mentionRe, " ").replace(/\s+/g, " ").trim();
      }
    } else if (rawText.startsWith("/")) {
      // If botUsername wasn't fetched yet, allow explicit slash commands
      mentioned = true;
    }

    if (!mentioned) {
      return { allowed: false, isPrivate: false, reason: "missing_mention" };
    }
    return { allowed: true, isPrivate: false, strippedText: stripped };
  }

  return { allowed: true, isPrivate: false };
}

export function createFetchTelegramApi(token: string): TelegramApiCaller {
  const baseUrl = `https://api.telegram.org/bot${token}`;
  return async <T = unknown>(
    method: string,
    body?: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<TelegramApiResponse<T>> => {
    if (
      (method === "sendDocument" ||
        method === "sendPhoto" ||
        method === "sendAnimation" ||
        method === "editMessageMedia" ||
        method === "sendVoice" ||
        method === "sendAudio") &&
      body &&
      (typeof body.content === "string" || body.content instanceof Uint8Array)
    ) {
      const form = new FormData();
      form.append("chat_id", String(body.chat_id ?? ""));
      if (body.message_id !== undefined) {
        form.append("message_id", String(body.message_id));
      }
      if (body.message_thread_id !== undefined) {
        form.append("message_thread_id", String(body.message_thread_id));
      }
      if (body.reply_to_message_id !== undefined) {
        form.append("reply_to_message_id", String(body.reply_to_message_id));
      }
      if (typeof body.caption === "string" && body.caption && method !== "editMessageMedia") {
        form.append("caption", body.caption.slice(0, 1024));
      }
      if (typeof body.parse_mode === "string" && body.parse_mode && method !== "editMessageMedia") {
        form.append("parse_mode", body.parse_mode);
      }
      if (body.disable_notification) {
        form.append("disable_notification", "true");
      }
      if (body.reply_markup && typeof body.reply_markup === "object") {
        form.append("reply_markup", JSON.stringify(body.reply_markup));
      }
      const fieldName =
        method === "sendVoice"
          ? "voice"
          : method === "sendAudio"
            ? "audio"
            : method === "sendPhoto"
              ? "photo"
              : method === "sendAnimation"
                ? "animation"
                : method === "editMessageMedia"
                  ? "media_file"
                  : "document";
      const defaultFile =
        method === "sendVoice"
          ? "aeolus-voice.ogg"
          : method === "sendAudio"
            ? "aeolus-voice.mp3"
            : method === "sendPhoto"
              ? "aeolus-image.png"
              : method === "sendAnimation" || method === "editMessageMedia"
                ? "aeolus-sprite.mp4"
                : "reply.md";
      const defaultMime =
        method === "sendVoice"
          ? "audio/ogg"
          : method === "sendAudio"
            ? "audio/mpeg"
            : method === "sendPhoto"
              ? "image/png"
              : method === "sendAnimation" || method === "editMessageMedia"
                ? "video/mp4"
                : "text/markdown; charset=utf-8";
      const filename = typeof body.filename === "string" ? body.filename : defaultFile;
      const mimeType =
        typeof body.mimeType === "string" && body.mimeType ? body.mimeType : defaultMime;
      if (method === "editMessageMedia") {
        const mediaObj =
          body.media && typeof body.media === "object"
            ? { ...(body.media as Record<string, unknown>), media: `attach://${fieldName}` }
            : {
                type: "animation",
                media: `attach://${fieldName}`,
                ...(typeof body.caption === "string" && body.caption
                  ? { caption: body.caption.slice(0, 1024) }
                  : {}),
                ...(typeof body.parse_mode === "string" && body.parse_mode
                  ? { parse_mode: body.parse_mode }
                  : {}),
              };
        form.append("media", JSON.stringify(mediaObj));
      }
      const blobPart: BlobPart =
        body.content instanceof Uint8Array
          ? new Uint8Array(body.content)
          : body.content;
      form.append(fieldName, new Blob([blobPart], { type: mimeType }), filename);
      const res = await fetch(`${baseUrl}/${method}`, {
        method: "POST",
        body: form,
        signal,
      });
      return (await res.json()) as TelegramApiResponse<T>;
    }
    const res = await fetch(`${baseUrl}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
      signal,
    });
    return (await res.json()) as TelegramApiResponse<T>;
  };
}

/**
 * First-party Antigravity Telegram Bot Gateway (`aeolus gateway` / background `launchd` daemon).
 *
 * CRITICAL CONCURRENCY INVARIANT (modeled on Hermes `gateway/`):
 * Long-running `bridge.sendPrompt()` turns ALWAYS execute detached from `pollLoop()` so
 * `getUpdates` NEVER stalls waiting for a turn to finish — inline tool-approval `callback_query`
 * button taps, `/approve`, `/deny`, `/stop`, `/pause`, and `/status` are processed IMMEDIATELY
 * while a turn is mid-flight!
 */
interface TelegramRoute {
  chatId: number;
  threadId?: number;
  isPrivate: boolean;
  key: string;
}

function makeTelegramRoute(chatId: number, threadId?: number, isPrivate = true): TelegramRoute {
  return {
    chatId,
    threadId,
    isPrivate,
    key: threadId !== undefined ? `${chatId}:${threadId}` : String(chatId),
  };
}

interface ActiveMultiChoiceState {
  groupId: string;
  chatId: number;
  threadId?: number;
  messageId: number;
  ownerUserId?: string;
  baseText: string;
  spec: StructuredChoiceSpec;
  selected: Set<number>;
}

const VALID_VERBOSITY_MODES: readonly ToolVerbosityMode[] = [
  "off",
  "compact",
  "normal",
  "verbose",
  "log",
];
const PAGE_SIZE = 6;
const MAX_CHUNKS_BEFORE_MD_UPLOAD = 6;

export class TelegramGateway {
  private opts: Required<
    Pick<
      TelegramGatewayOptions,
      | "token"
      | "allowedUsers"
      | "groupAllowedUsers"
      | "groupAllowedChats"
      | "requireMention"
      | "unauthorizedDmBehavior"
      | "toolVerbosity"
      | "notifications"
      | "cleanupProgress"
      | "streamingTransport"
      | "bridge"
      | "streamDebounceMs"
      | "albumDebounceMs"
      | "pollTimeoutSeconds"
      | "redactOutputs"
    >
  > &
    TelegramGatewayOptions;
  private botUsername: string | undefined;
  private privateDmYoloPreferred = false;
  private pairingStore: PairingStore;
  private callbackStore: CallbackStore;
  private toolVerbosity: ToolVerbosityMode;
  private toolLogPath: string;
  private activeOwnerUserId: string | undefined;
  private pendingFreeTextReply = new Map<
    string,
    {
      userId: string;
      kind: "other_choice" | "deny_steer" | "artifact_comment";
      label: string;
      artifactName?: string;
      sessionId?: string;
      createdAt: number;
    }
  >();
  private multiChoices = new Map<string, ActiveMultiChoiceState>();
  // Joint Bot API rate-budget tracker (20 calls / 5s, 40 calls / 30s across sendMessageDraft + sendChatAction)
  private ephemeralCallTimestamps = new Map<number, number[]>();
  private draftSeq = 1;
  private activeDraftId = 1;
  private usedNativeDraft = false;
  private draftDowngradedThisTurn = false;
  private api: TelegramApiCaller;
  private running = false;
  private pollAbort: AbortController | null = null;
  private offset = 0;
  private activeRoute: TelegramRoute | null = null;
  private routeSessions = new Map<string, string>();
  private routeStore: RouteSessionStore | null = null;
  private coldCompactNudgedSessions = new Set<string>();
  private syncedChatScopes = new Set<number>();
  private pendingAlbums = new Map<
    string,
    {
      route: TelegramRoute;
      caption: string;
      attachments: string[];
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private unsubscribeBridge: (() => void) | null = null;

  // Detached turn execution + follow-up queue (prevents polling deadlocks!)
  private activeTurnPromise: Promise<void> | null = null;
  private activeTurnWasVoice = false;
  private lastVoiceInputAtByChat = new Map<number, number>();
  private promptQueue: Array<{
    route: TelegramRoute;
    text: string;
    audio?: Array<{ mimeType: string; data: string }>;
  }> = [];
  private activeGoalRouteKey: string | null = null;

  // Live streaming preview state for active turn (prose stream kept strictly separate from tool progress card)
  private streamMessageId: number | null = null;
  private streamBuried = false;
  private streamLastSentAt = 0;
  private streamLastSentLen = 0;
  private streamFloodStrikes = 0;
  private lastOverflowPreview: string | null = null;
  private progressMessageId: number | null = null;
  private progressIsAnimation = false;
  private progressSpriteState: SpriteActivityState | null = null;
  private thinkingSpriteTimer: ReturnType<typeof setTimeout> | null = null;
  private spriteMorphInFlight = false;
  private pendingSpriteUpdate: {
    chatId: number;
    threadId: number | undefined;
    state: SpriteActivityState;
    detailMarkdown: string | undefined;
    turnGen: number;
  } | null = null;
  private spriteTurnGen = 0;
  private spriteFileIds = new SpriteFileIdCache();
  private celebrateTimers = new Set<{
    timer: ReturnType<typeof setTimeout>;
    chatId: number;
    msgId: number;
  }>();
  private progressBuried = false;
  private progressLastSentAt = 0;
  private progressSteps: Array<{ title: string; status: string }> = [];
  private streamTools: Array<{ title: string; count: number; status: string; args?: string; snippet?: string }> = [];
  private streamHasProse = false;
  private typingTimer: ReturnType<typeof setInterval> | null = null;
  private bridgeEventQueue: Promise<void> = Promise.resolve();

  // Active approval cards mapped by approvalId (preserves full audited prompt text on resolve!)
  private approvalMessages = new Map<
    string,
    { chatId: number; threadId?: number; messageId: number; title: string; cardText: string }
  >();
  private processedReceipts = new Map<number, number>();
  private receiptsPath: string | null;
  private stateDir: string;
  private inboundDir: string;
  private lastPromptByRoute = new Map<string, string>();
  private activeLoop: {
    state: LoopState;
    route: TelegramRoute;
    timer: ReturnType<typeof setTimeout> | null;
  } | null = null;
  private lastPollActivityAt = Date.now();
  private stallWatchdogTimer: ReturnType<typeof setInterval> | null = null;
  private conflictRetries = 0;

  constructor(opts: TelegramGatewayOptions) {
    this.opts = {
      groupAllowedUsers: [],
      groupAllowedChats: [],
      requireMention: true,
      unauthorizedDmBehavior: "ignore",
      toolVerbosity: "compact",
      notifications: "important",
      cleanupProgress: true,
      streamingTransport: "auto",
      streamDebounceMs: 900,
      albumDebounceMs: 1200,
      pollTimeoutSeconds: 25,
      redactOutputs: true,
      ...opts,
    };
    this.botUsername = opts.botUsername?.replace(/^@/, "").trim() || undefined;
    this.privateDmYoloPreferred = Boolean(opts.privateDmYolo);
    this.pairingStore = opts.pairingStore ?? new PairingStore();
    this.callbackStore = opts.callbackStore ?? new CallbackStore();
    this.toolVerbosity = this.opts.toolVerbosity;
    this.toolLogPath = opts.toolLogPath ?? join(REMOTE_LOGS_DIR, "tool_calls.log");
    this.api = opts.apiCall ?? createFetchTelegramApi(opts.token);
    this.receiptsPath =
      opts.receiptsPath !== undefined
        ? opts.receiptsPath
        : opts.apiCall
          ? null
          : join(AEOLUS_DIR, "telegram-receipts.json");
    this.stateDir = this.receiptsPath ? dirname(this.receiptsPath) : AEOLUS_DIR;
    this.inboundDir = opts.inboundDir ?? join(AEOLUS_DIR, "inbound");
    const routeDbPath =
      opts.routeDbPath !== undefined
        ? opts.routeDbPath
        : opts.apiCall
          ? null
          : join(this.stateDir, "telegram-routes.db");
    if (routeDbPath) {
      try {
        this.routeStore = new RouteSessionStore(routeDbPath);
        for (const [k, sid] of this.routeStore.loadAll()) {
          this.routeSessions.set(k, sid);
        }
      } catch (err) {
        this.opts.onLog?.(
          `Warning: failed to initialize route session SQLite store: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    this.loadReceipts();
  }

  private setRouteSession(routeKey: string, sessionId: string): void {
    this.routeSessions.set(routeKey, sessionId);
    try {
      this.routeStore?.set(routeKey, sessionId);
    } catch {
      // non-fatal persistence failure
    }
  }

  private loadReceipts(): void {
    if (!this.receiptsPath || !existsSync(this.receiptsPath)) return;
    try {
      const parsed = JSON.parse(readFileSync(this.receiptsPath, "utf8")) as Record<string, number>;
      const cutoff = Date.now() - RECEIPT_TTL_MS;
      for (const [k, ts] of Object.entries(parsed)) {
        const id = Number.parseInt(k, 10);
        if (Number.isFinite(id) && typeof ts === "number" && ts >= cutoff) {
          this.processedReceipts.set(id, ts);
        }
      }
    } catch {
      // ignore corrupt receipts file
    }
  }

  private recordReceipt(updateId: number): boolean {
    if (this.processedReceipts.has(updateId)) return false;
    this.processedReceipts.set(updateId, Date.now());
    if (this.processedReceipts.size > MAX_RECEIPTS) {
      const oldest = this.processedReceipts.keys().next().value;
      if (oldest !== undefined) this.processedReceipts.delete(oldest);
    }
    if (this.receiptsPath) {
      try {
        saveJsonAtomic(this.receiptsPath, Object.fromEntries(this.processedReceipts));
      } catch {
        // non-fatal
      }
    }
    return true;
  }

  private async answerCallbackSafe(
    callbackQueryId: string,
    text?: string,
    showAlert = false,
  ): Promise<void> {
    try {
      await this.api("answerCallbackQuery", {
        callback_query_id: callbackQueryId,
        ...(text ? { text: text.slice(0, 200) } : {}),
        ...(showAlert ? { show_alert: true } : {}),
      });
    } catch {
      // Swallow "query is too old" / "query id is invalid" cleanly (Hermes callback_answer.py)
    }
  }

  private log(msg: string): void {
    this.opts.onLog?.(msg);
  }

  private scrub(text: string): string {
    return this.opts.redactOutputs ? redactSecrets(text) : text;
  }

  async verifyBot(): Promise<{ ok: boolean; username?: string; error?: string }> {
    const res = await this.api<{ username?: string; first_name?: string }>("getMe");
    if (!res.ok || !res.result) {
      return { ok: false, error: res.description ?? "getMe failed" };
    }
    if (res.result.username) {
      this.botUsername = res.result.username.replace(/^@/, "").trim();
    }
    return { ok: true, username: res.result.username ?? res.result.first_name };
  }

  /**
   * Registers Aeolus's native Telegram `/` menu across all broad scopes (`default`,
   * `all_private_chats`, `all_group_chats`), forces the menu button to `"commands"`, and clears
   * any stale per-chat (`BotCommandScopeChat`) overrides left behind by prior bots (e.g., Hermes)
   * which otherwise shadow default-scope commands in Telegram DMs.
   */
  async syncBotCommandMenus(extraChatIds: number[] = []): Promise<void> {
    const scopes: Array<{ type: "default" | "all_private_chats" | "all_group_chats" }> = [
      { type: "default" },
      { type: "all_private_chats" },
      { type: "all_group_chats" },
    ];
    for (const scope of scopes) {
      try {
        const res = await this.api("setMyCommands", {
          commands: TELEGRAM_BOT_COMMANDS,
          scope,
        });
        if (!res.ok) {
          this.log(
            `[telegram] setMyCommands(${scope.type}) failed (${res.error_code ?? "?"}): ${res.description ?? "unknown error"}`,
          );
        }
      } catch (err) {
        this.log(
          `[telegram] setMyCommands(${scope.type}) error: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    try {
      await this.api("setChatMenuButton", { menu_button: { type: "commands" } });
    } catch {
      // non-fatal
    }

    const chatIds = new Set<number>(extraChatIds);
    for (const uid of this.opts.allowedUsers) {
      const n = Number.parseInt(String(uid).trim(), 10);
      if (Number.isFinite(n)) chatIds.add(n);
    }
    for (const cid of this.opts.groupAllowedChats) {
      const n = Number.parseInt(String(cid).trim(), 10);
      if (Number.isFinite(n)) chatIds.add(n);
    }
    for (const routeKey of this.routeSessions.keys()) {
      const base = routeKey.split(":")[0] ?? "";
      const n = Number.parseInt(base, 10);
      if (Number.isFinite(n)) chatIds.add(n);
    }

    for (const chatId of chatIds) {
      await this.clearStaleChatCommandScope(chatId);
    }
  }

  private async clearStaleChatCommandScope(chatId: number): Promise<void> {
    if (this.syncedChatScopes.has(chatId)) return;
    this.syncedChatScopes.add(chatId);
    for (const extra of [{}, { language_code: "en" }]) {
      try {
        await this.api("deleteMyCommands", {
          scope: { type: "chat", chat_id: chatId },
          ...extra,
        });
      } catch {
        // non-fatal
      }
    }
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.unsubscribeBridge = this.opts.bridge.subscribe((ev) => {
      // Serialize bridge events strictly in FIFO order so in-flight tool_call / delta edits
      // can NEVER race with permission_request cards or overwrite a finalized turn_done reply.
      this.bridgeEventQueue = this.bridgeEventQueue
        .then(() => this.handleBridgeEvent(ev))
        .catch((err) => {
          this.log(
            `[telegram] bridge event error (${ev.type}): ${err instanceof Error ? err.message : String(err)}`,
          );
        });
    });

    // Clear any stale webhook and register native iPhone Telegram slash menu cleanly across all scopes
    void this.api("deleteWebhook", { drop_pending_updates: false }).catch(() => {});
    void this.syncBotCommandMenus().catch(() => {});

    // Notify requester if this boot was triggered by `/restart`
    void this.flushRestartNotification().catch((err) => {
      this.log(
        `[restart] Back-online confirmation failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    });

    // Sleep/wake CLOSE-WAIT stall watchdog (modeled on Hermes `_check_polling_stall`)
    this.lastPollActivityAt = Date.now();
    this.stallWatchdogTimer = setInterval(() => {
      if (!this.running) return;
      const idleMs = Date.now() - this.lastPollActivityAt;
      if (idleMs > POLL_STALL_WATCHDOG_MS && this.pollAbort) {
        this.log(`Telegram poll stalled for ${Math.round(idleMs / 1000)}s (likely sleep/wake CLOSE-WAIT) — recycling poller…`);
        this.lastPollActivityAt = Date.now();
        this.pollAbort.abort();
      }
    }, 30_000);

    void this.pollLoop();
  }

  stop(): void {
    this.running = false;
    if (this.stallWatchdogTimer) {
      clearInterval(this.stallWatchdogTimer);
      this.stallWatchdogTimer = null;
    }
    this.cancelActiveLoop();
    for (const album of this.pendingAlbums.values()) {
      clearTimeout(album.timer);
    }
    this.pendingAlbums.clear();
    this.pollAbort?.abort();
    this.pollAbort = null;
    this.stopTyping();
    if (this.progressMessageId !== null && this.activeRoute) {
      const chatId = this.activeRoute.chatId;
      const oldId = this.progressMessageId;
      this.progressMessageId = null;
      this.progressIsAnimation = false;
      this.progressSpriteState = null;
      void this.deleteMessageSafe(chatId, oldId);
    }
    for (const entry of this.celebrateTimers) {
      clearTimeout(entry.timer);
      void this.deleteMessageSafe(entry.chatId, entry.msgId);
    }
    this.celebrateTimers.clear();
    this.promptQueue = [];
    this.unsubscribeBridge?.();
    this.unsubscribeBridge = null;
    this.routeStore?.close();
    this.routeStore = null;
  }

  /** Wait for any pending album debounce windows and currently dispatched detached prompt turns. */
  async waitForIdle(): Promise<void> {
    while (this.pendingAlbums.size > 0 || this.activeTurnPromise) {
      if (this.activeTurnPromise) {
        await this.activeTurnPromise;
      } else if (this.pendingAlbums.size > 0) {
        await new Promise((r) => setTimeout(r, 15));
      }
    }
    await this.bridgeEventQueue;
  }

  /** Exposes per-route (chatId or chatId:threadId) session mapping for diagnostics & tests. */
  getRouteSessionMap(): Record<string, string> {
    return Object.fromEntries(this.routeSessions.entries());
  }

  private async pollLoop(): Promise<void> {
    let backoffMs = 1000;
    while (this.running) {
      try {
        this.pollAbort = new AbortController();
        const res = await this.api<TelegramUpdate[]>(
          "getUpdates",
          {
            offset: this.offset,
            timeout: this.opts.pollTimeoutSeconds,
            allowed_updates: ["message", "callback_query"],
          },
          this.pollAbort.signal,
        );
        this.pollAbort = null;
        this.lastPollActivityAt = Date.now();

        if (!res.ok) {
          if (res.error_code === 409) {
            this.conflictRetries++;
            const waitSec = Math.min(60, 10 + this.conflictRetries * 10);
            this.log(
              `Telegram 409 Conflict (#${this.conflictRetries}): another poller is using this bot token (check \`aeolus daemon status\`). Backing off ${waitSec}s…`,
            );
            await new Promise((r) => setTimeout(r, waitSec * 1000));
            continue;
          }
          const retrySec = res.parameters?.retry_after;
          const waitMs = retrySec
            ? Math.min(MAX_INLINE_FLOOD_WAIT_MS, retrySec * 1000)
            : backoffMs;
          this.log(`Telegram poll error (${res.error_code ?? "?"}): ${res.description ?? "unknown"}`);
          await new Promise((r) => setTimeout(r, waitMs));
          backoffMs = Math.min(15_000, backoffMs * 2);
          continue;
        }
        this.conflictRetries = 0;
        backoffMs = 1000;
        const updates = res.result ?? [];
        for (const upd of updates) {
          this.offset = Math.max(this.offset, upd.update_id + 1);
          // Dispatch non-blocking for turns: handleUpdate itself NEVER awaits bridge.sendPrompt()!
          await this.handleUpdate(upd);
        }
      } catch (err) {
        this.pollAbort = null;
        if (!this.running) break;
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.toLowerCase().includes("abort")) {
          // If aborted by stall watchdog while still running, loop cleanly to reconnect!
          if (this.running) {
            await new Promise((r) => setTimeout(r, 500));
            continue;
          }
          break;
        }
        this.log(`Telegram poll network error: ${msg}`);
        await new Promise((r) => setTimeout(r, backoffMs));
        backoffMs = Math.min(15_000, backoffMs * 2);
      }
    }
  }

  /**
   * Joint Bot API 9.5 rate meter across `sendMessageDraft` and `sendChatAction`:
   * enforces max 20 calls per 5s and 40 calls per 30s per chat.
   */
  private consumeEphemeralBudget(chatId: number, now = Date.now()): boolean {
    const prev = (this.ephemeralCallTimestamps.get(chatId) ?? []).filter((ts) => now - ts < 30_000);
    const in5s = prev.filter((ts) => now - ts < 5_000).length;
    if (in5s >= 20 || prev.length >= 40) {
      this.ephemeralCallTimestamps.set(chatId, prev);
      return false;
    }
    prev.push(now);
    this.ephemeralCallTimestamps.set(chatId, prev);
    return true;
  }

  private logToolCallAudit(title: string, status: string, rawInput: unknown): void {
    try {
      mkdirSync(dirname(this.toolLogPath), { recursive: true, mode: 0o700 });
      rotateLogFile(this.toolLogPath, { maxBytes: 5 * 1024 * 1024, maxFiles: 3 });
      const argsSummary = this.scrub(formatCompactToolArgs(rawInput));
      const line = `${new Date().toISOString()} [${status}] ${this.scrub(title)}${argsSummary ? ` :: ${argsSummary}` : ""}\n`;
      appendFileSync(this.toolLogPath, line, { encoding: "utf8", mode: 0o600 });
      try {
        chmodSync(this.toolLogPath, 0o600);
      } catch {
        // ignore
      }
    } catch {
      // non-fatal audit log error
    }
  }

  private startTyping(chatId: number, threadId?: number): void {
    this.stopTyping();
    const gen = ++this.spriteTurnGen;
    const sendTyping = () => {
      if (this.opts.bridge.getSnapshot().pendingApproval) return;
      if (!this.consumeEphemeralBudget(chatId)) return;
      void this.api("sendChatAction", {
        chat_id: chatId,
        action: "typing",
        ...(threadId !== undefined ? { message_thread_id: threadId } : {}),
      }).catch(() => {});
    };
    sendTyping();
    this.typingTimer = setInterval(sendTyping, 3500);

    // Schedule auto-cleaning live sprite card (`listening` for voice notes, `thinking` otherwise)
    const profileDir = this.getProfileDir();
    const spriteCfg = loadSpriteActivityConfig(profileDir);
    if (spriteCfg.enabled) {
      const snap = this.opts.bridge.getSnapshot();
      const preferredState: SpriteActivityState = this.activeTurnWasVoice ? "listening" : "thinking";
      const initialAsset = this.activeTurnWasVoice
        ? resolveSpriteAssetWithFallback("listening", "thinking", { profileDir, workspaceDir: snap.cwd })
        : resolveSpriteAsset("thinking", { profileDir, workspaceDir: snap.cwd });
      if (initialAsset) {
        const delayMs = this.activeTurnWasVoice ? Math.min(spriteCfg.delayMs, 350) : spriteCfg.delayMs;
        this.thinkingSpriteTimer = setTimeout(() => {
          this.thinkingSpriteTimer = null;
          if (gen !== this.spriteTurnGen) return;
          if (this.progressMessageId !== null || this.streamHasProse) return;
          if (this.opts.bridge.getSnapshot().pendingApproval) return;
          if (this.streamFloodStrikes >= MAX_FLOOD_STRIKES) return;
          void this.openOrMorphSpriteActivityCard(chatId, threadId, initialAsset.state, undefined, gen);
        }, delayMs);
      } else if (preferredState === "listening") {
        // No sprite assets installed yet; standard typing indicator remains active.
      }
    }
  }

  private clearThinkingSpriteTimer(): void {
    if (this.thinkingSpriteTimer) {
      clearTimeout(this.thinkingSpriteTimer);
      this.thinkingSpriteTimer = null;
    }
  }

  private stopTyping(): void {
    this.spriteTurnGen += 1;
    this.clearThinkingSpriteTimer();
    if (this.typingTimer) {
      clearInterval(this.typingTimer);
      this.typingTimer = null;
    }
  }

  /**
   * Sends a message formatted as HTML with automatic plain-text fallback on entity parse errors
   * and bounded retry on 429 FloodWait.
   */
  async sendTextSafe(
    chatId: number,
    rawText: string,
    extra?: {
      threadId?: number;
      reply_markup?: Record<string, unknown>;
      disableHtml?: boolean;
      replyToMessageId?: number;
      enableLinkPreview?: boolean;
      isStreamBubble?: boolean;
      disableNotification?: boolean;
      maxHtmlLen?: number;
      _splitDepth?: number;
    },
  ): Promise<number | null> {
    const clean = this.scrub(rawText);
    const maxLen = extra?.maxHtmlLen ?? TELEGRAM_MAX_LEN;
    const splitDepth = extra?._splitDepth ?? 0;
    const chunks = extra?.disableHtml
      ? chunkTelegramMessage(clean, maxLen)
      : chunkTelegramHtmlAware(clean, maxLen);
    let lastMsgId: number | null = null;
    const threadParam = extra?.threadId !== undefined ? { message_thread_id: extra.threadId } : {};

    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i]!;
      const isLast = i === chunks.length - 1;
      const markup = isLast ? extra?.reply_markup : undefined;
      const replyId: number | undefined = i === 0 ? extra?.replyToMessageId : lastMsgId ?? undefined;

      const htmlText = extra?.disableHtml ? chunk : markdownToTelegramHtml(chunk);
      const htmlFits =
        !extra?.disableHtml &&
        htmlText.length <= TELEGRAM_MAX_LEN &&
        telegramHtmlVisibleLength(htmlText) <= TELEGRAM_MAX_LEN;

      // If a single chunk still overflows HTML limits, split smaller rather than truncating!
      if (!extra?.disableHtml && !htmlFits && splitDepth < 2 && chunk.length > 320) {
        const subLast = await this.sendTextSafe(chatId, chunk, {
          ...extra,
          replyToMessageId: replyId,
          reply_markup: markup,
          maxHtmlLen: Math.max(800, Math.floor(maxLen * 0.65)),
          _splitDepth: splitDepth + 1,
        });
        if (subLast !== null) lastMsgId = subLast;
        continue;
      }

      const useHtml = htmlFits;
      const plainFallbackFull = simplifyMarkdownForPlainFallback(chunk);
      const body: Record<string, unknown> = {
        chat_id: chatId,
        ...threadParam,
        text: useHtml ? htmlText : sliceUtf16Safe(plainFallbackFull, TELEGRAM_MAX_LEN),
        ...(useHtml ? { parse_mode: "HTML" } : {}),
        ...(!extra?.enableLinkPreview ? { link_preview_options: { is_disabled: true } } : {}),
        ...(extra?.disableNotification ? { disable_notification: true } : {}),
        ...(replyId ? { reply_parameters: { message_id: replyId } } : {}),
        ...(markup ? { reply_markup: markup } : {}),
      };

      let res = await this.api<{ message_id: number }>("sendMessage", body);

      if (!res.ok) {
        const errKind = classifyTelegramError(res);

        // Reactive MESSAGE_TOO_LONG -> re-split smaller and deliver ALL parts without truncation
        if (errKind === "too_long" && splitDepth < 2 && chunk.length > 320) {
          const subLast = await this.sendTextSafe(chatId, chunk, {
            ...extra,
            replyToMessageId: replyId,
            reply_markup: markup,
            maxHtmlLen: Math.max(800, Math.floor(maxLen * 0.65)),
            _splitDepth: splitDepth + 1,
          });
          if (subLast !== null) lastMsgId = subLast;
          continue;
        }

        // Strict entity parse refusal -> fall back to clean chunked plain text (NEVER truncate!)
        if (useHtml && errKind === "parse_error") {
          const plainParts = chunkTelegramMessage(plainFallbackFull, TELEGRAM_MAX_LEN);
          let plainPrevId: number | undefined = replyId;
          let allPlainOk = true;
          for (let p = 0; p < plainParts.length; p++) {
            const pIsLast = p === plainParts.length - 1;
            const plainRes: TelegramApiResponse<{ message_id: number }> = await this.api<{ message_id: number }>("sendMessage", {
              chat_id: chatId,
              ...threadParam,
              text: sliceUtf16Safe(plainParts[p]!, TELEGRAM_MAX_LEN),
              ...(!extra?.enableLinkPreview ? { link_preview_options: { is_disabled: true } } : {}),
              ...(extra?.disableNotification ? { disable_notification: true } : {}),
              ...(plainPrevId ? { reply_parameters: { message_id: plainPrevId } } : {}),
              ...(pIsLast && markup ? { reply_markup: markup } : {}),
            });
            if (plainRes.ok && plainRes.result?.message_id) {
              plainPrevId = plainRes.result.message_id;
              lastMsgId = plainRes.result.message_id;
              const sentRouteKey = makeTelegramRoute(chatId, extra?.threadId).key;
              if (!extra?.isStreamBubble && this.activeRoute?.key === sentRouteKey) {
                if (this.streamMessageId !== null) this.streamBuried = true;
                if (this.progressMessageId !== null) this.progressBuried = true;
              }
            } else {
              allPlainOk = false;
              res = plainRes;
              break;
            }
          }
          if (allPlainOk) {
            continue;
          }
        }

        if (errKind === "flood") {
          const floodCap = extra?.isStreamBubble ? MAX_STREAM_INLINE_FLOOD_WAIT_MS : MAX_INLINE_FLOOD_WAIT_MS;
          const waitMs = Math.min(
            floodCap,
            ((res.parameters?.retry_after ?? 2) + 0.5) * 1000,
          );
          await new Promise((r) => setTimeout(r, waitMs));
          res = await this.api<{ message_id: number }>("sendMessage", body);
        }
      }

      if (res.ok && res.result?.message_id) {
        lastMsgId = res.result.message_id;
        const sentRouteKey = makeTelegramRoute(chatId, extra?.threadId).key;
        if (!extra?.isStreamBubble && this.activeRoute?.key === sentRouteKey) {
          if (this.streamMessageId !== null) this.streamBuried = true;
          if (this.progressMessageId !== null) this.progressBuried = true;
        }
      } else if (!res.ok) {
        this.log(
          `[telegram] sendMessage failed (${res.error_code ?? "?"}): ${res.description ?? "unknown error"}`,
        );
      }
    }

    return lastMsgId;
  }

  private async deleteMessageSafe(chatId: number, messageId: number): Promise<void> {
    try {
      await this.api("deleteMessage", {
        chat_id: chatId,
        message_id: messageId,
      });
    } catch {
      // Best-effort cleanup for transient progress bubbles
    }
  }

  private async retireProgressBubble(chatId: number): Promise<void> {
    this.clearThinkingSpriteTimer();
    this.pendingSpriteUpdate = null;
    this.spriteTurnGen += 1;
    if (this.progressMessageId === null) return;
    const oldId = this.progressMessageId;
    this.progressMessageId = null;
    this.progressIsAnimation = false;
    this.progressSpriteState = null;
    this.progressBuried = false;
    this.progressLastSentAt = 0;
    await this.deleteMessageSafe(chatId, oldId);
  }

  private async openOrMorphSpriteActivityCard(
    chatId: number,
    threadId: number | undefined,
    state: SpriteActivityState,
    detailMarkdown: string | undefined,
    turnGen: number,
  ): Promise<boolean> {
    if (this.spriteMorphInFlight) {
      // Queue latest checklist/state update instead of opening a duplicate text bubble!
      this.pendingSpriteUpdate = { chatId, threadId, state, detailMarkdown, turnGen };
      return true;
    }
    const profileDir = this.getProfileDir();
    const spriteCfg = loadSpriteActivityConfig(profileDir);
    if (!spriteCfg.enabled) return false;
    const snap = this.opts.bridge.getSnapshot();
    const asset = resolveSpriteAsset(state, { profileDir, workspaceDir: snap.cwd });
    if (!asset) return false;

    const captionMd = formatSpriteActivityCaption(state, detailMarkdown, 820, asset.sigil ?? "☀");
    const renderedHtml = buildTelegramStreamingPreview(captionMd, 960, "").html || escapeTelegramHtml(captionMd);
    const captionPlain = captionMd.slice(0, 1000);
    const useHtml = renderedHtml.length <= 1024;
    const captionPayload = useHtml ? renderedHtml : captionPlain;
    const parseModeObj = useHtml ? { parse_mode: "HTML" as const } : {};
    const cachedFileId = this.spriteFileIds.get(asset);
    this.spriteMorphInFlight = true;
    try {
      // Case 1: No card open yet -> sendAnimation (silent, cached file_id or multipart upload)
      if (this.progressMessageId === null) {
        const sendOnce = async (useCache: boolean, plainFallback: boolean) => {
          const body: Record<string, unknown> = {
            chat_id: chatId,
            ...(threadId !== undefined ? { message_thread_id: threadId } : {}),
            caption: plainFallback ? captionPlain : captionPayload,
            ...(plainFallback ? {} : parseModeObj),
            disable_notification: true,
          };
          if (useCache && cachedFileId) {
            body.animation = cachedFileId;
          } else {
            body.content = new Uint8Array(readFileSync(asset.path));
            body.filename = asset.filename;
            body.mimeType = asset.mimeType;
          }
          return this.api<{ message_id: number; animation?: { file_id?: string } }>("sendAnimation", body);
        };
        let res = await sendOnce(Boolean(cachedFileId), false);
        if (!res.ok && cachedFileId && !/parse entities/i.test(res.description ?? "")) {
          this.spriteFileIds.delete(asset);
          res = await sendOnce(false, false);
        }
        if (!res.ok && /parse entities/i.test(res.description ?? "")) {
          res = await sendOnce(Boolean(this.spriteFileIds.get(asset)), true);
        }
        if (!res.ok || !res.result?.message_id) return false;
        const msgId = res.result.message_id;
        if (res.result.animation?.file_id) {
          this.spriteFileIds.set(asset, res.result.animation.file_id);
        }
        // Race guard: if the turn already finished or prose started streaming while uploading, clean up immediately!
        if (turnGen !== this.spriteTurnGen || this.streamHasProse) {
          await this.deleteMessageSafe(chatId, msgId);
          return false;
        }
        this.progressMessageId = msgId;
        this.progressIsAnimation = true;
        this.progressSpriteState = state;
        this.progressBuried = false;
        return true;
      }

      // Case 2: Card is already open as an animation
      if (this.progressIsAnimation) {
        const msgId = this.progressMessageId;
        // Same state -> update ONLY caption so animation loops smoothly without restarting!
        if (this.progressSpriteState === state) {
          let capRes = await this.api("editMessageCaption", {
            chat_id: chatId,
            message_id: msgId,
            caption: captionPayload,
            ...parseModeObj,
          });
          if (!capRes.ok && /parse entities/i.test(capRes.description ?? "")) {
            capRes = await this.api("editMessageCaption", {
              chat_id: chatId,
              message_id: msgId,
              caption: captionPlain,
            });
          }
          if (!capRes.ok && /message is not modified/i.test(capRes.description ?? "")) {
            return true;
          }
          return capRes.ok;
        }

        // Different state (e.g. thinking -> working) -> live-morph in place via editMessageMedia!
        const morphOnce = async (useCache: boolean, plainFallback: boolean) => {
          const cap = plainFallback ? captionPlain : captionPayload;
          const pm = plainFallback ? {} : parseModeObj;
          const mediaBody: Record<string, unknown> = {
            chat_id: chatId,
            message_id: msgId,
          };
          if (useCache && cachedFileId) {
            mediaBody.media = {
              type: "animation",
              media: cachedFileId,
              caption: cap,
              ...pm,
            };
          } else {
            mediaBody.content = new Uint8Array(readFileSync(asset.path));
            mediaBody.filename = asset.filename;
            mediaBody.mimeType = asset.mimeType;
            mediaBody.caption = cap;
            Object.assign(mediaBody, pm);
          }
          return this.api<{ message_id?: number; animation?: { file_id?: string } }>("editMessageMedia", mediaBody);
        };
        let morphRes = await morphOnce(Boolean(cachedFileId), false);
        if (!morphRes.ok && cachedFileId && !/parse entities/i.test(morphRes.description ?? "")) {
          this.spriteFileIds.delete(asset);
          morphRes = await morphOnce(false, false);
        }
        if (!morphRes.ok && /parse entities/i.test(morphRes.description ?? "")) {
          morphRes = await morphOnce(Boolean(this.spriteFileIds.get(asset)), true);
        }
        if (morphRes.ok) {
          if (morphRes.result?.animation?.file_id) {
            this.spriteFileIds.set(asset, morphRes.result.animation.file_id);
          }
          this.progressSpriteState = state;
          return true;
        }
        return false;
      }

      return false;
    } catch {
      return false;
    } finally {
      this.spriteMorphInFlight = false;
      const queued = this.pendingSpriteUpdate;
      this.pendingSpriteUpdate = null;
      if (queued && queued.turnGen === this.spriteTurnGen && !this.streamHasProse) {
        void this.openOrMorphSpriteActivityCard(
          queued.chatId,
          queued.threadId,
          queued.state,
          queued.detailMarkdown,
          queued.turnGen,
        );
      }
    }
  }

  /**
   * Flashes a brief, silent, auto-cleaning `celebrating` sprite animation on milestone completions
   * (e.g. `/goal` achieved or `/mission` completed), then deletes itself so chat scrollback stays clean.
   */
  private async flashCelebratingSprite(
    chatId: number,
    threadId: number | undefined,
    detailText?: string,
  ): Promise<void> {
    try {
      const profileDir = this.getProfileDir();
      const cfg = loadSpriteActivityConfig(profileDir);
      if (!cfg.enabled || cfg.celebrateMs <= 0) return;
      const snap = this.opts.bridge.getSnapshot();
      const asset = resolveSpriteAsset("celebrating", { profileDir, workspaceDir: snap.cwd });
      if (!asset) return;

      const captionMd = formatSpriteActivityCaption("celebrating", detailText ? this.scrub(detailText) : undefined, 260, asset.sigil ?? "☀");
      const captionHtml =
        buildTelegramStreamingPreview(captionMd, 260, "").html || escapeTelegramHtml(captionMd).slice(0, 260);
      const cached = this.spriteFileIds.get(asset);
      const body: Record<string, unknown> = {
        chat_id: chatId,
        ...(threadId !== undefined ? { message_thread_id: threadId } : {}),
        disable_notification: true,
        caption: captionHtml,
        parse_mode: "HTML",
        ...(cached
          ? { animation: cached }
          : {
              content: new Uint8Array(readFileSync(asset.path)),
              filename: asset.filename,
              mimeType: asset.mimeType,
            }),
      };
      const res = await this.api<{ message_id?: number; animation?: { file_id?: string } }>("sendAnimation", body);
      if (!res.ok) return;
      if (res.result?.animation?.file_id) {
        this.spriteFileIds.set(asset, res.result.animation.file_id);
      }
      const msgId = res.result?.message_id;
      if (typeof msgId === "number") {
        const entry = {
          chatId,
          msgId,
          timer: setTimeout(() => {
            this.celebrateTimers.delete(entry);
            void this.api("deleteMessage", { chat_id: chatId, message_id: msgId }).catch(() => {});
          }, cfg.celebrateMs),
        };
        this.celebrateTimers.add(entry);
      }
    } catch {
      // non-fatal celebratory flash error
    }
  }

  private async detachBuriedStream(chatId: number): Promise<void> {
    if (this.progressMessageId !== null) {
      await this.retireProgressBubble(chatId);
    }
    if (this.streamMessageId === null) return;
    if (!this.streamHasProse) {
      const oldId = this.streamMessageId;
      this.streamMessageId = null;
      this.streamBuried = false;
      this.streamLastSentAt = 0;
      this.streamLastSentLen = 0;
      await this.deleteMessageSafe(chatId, oldId);
    } else {
      this.streamBuried = true;
    }
  }

  private async editMessageDetailed(
    chatId: number,
    messageId: number,
    rawText: string,
    replyMarkup?: Record<string, unknown>,
    opts?: { preRenderedHtml?: string; allowTruncatePreview?: boolean },
  ): Promise<{ ok: boolean; tooLong?: boolean; flood?: boolean; uncertain?: boolean }> {
    const scrubbed = this.scrub(rawText);
    const html = opts?.preRenderedHtml ?? markdownToTelegramHtml(scrubbed);
    const htmlFits =
      html.length <= TELEGRAM_MAX_LEN && telegramHtmlVisibleLength(html) <= TELEGRAM_MAX_LEN;

    // Final edits MUST NEVER silently truncate raw markdown before HTML conversion.
    // If rendered HTML exceeds Telegram's 4096 ceiling, signal `tooLong` so the caller splits cleanly!
    if (!htmlFits && !opts?.allowTruncatePreview) {
      return { ok: false, tooLong: true };
    }

    const previewFallback = opts?.allowTruncatePreview
      ? buildTelegramStreamingPreview(scrubbed, 3850, "")
      : null;
    const sendHtml = htmlFits ? html : previewFallback!.html;
    const useHtml = sendHtml.length <= TELEGRAM_MAX_LEN && telegramHtmlVisibleLength(sendHtml) <= TELEGRAM_MAX_LEN;
    const plainCandidate = simplifyMarkdownForPlainFallback(
      htmlFits ? scrubbed : previewFallback!.markdown,
    );

    const res = await this.api("editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text: useHtml ? sendHtml : sliceUtf16Safe(plainCandidate, TELEGRAM_MAX_LEN),
      link_preview_options: { is_disabled: true },
      ...(useHtml ? { parse_mode: "HTML" } : {}),
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    });

    if (res.ok) return { ok: true };
    const errKind = classifyTelegramError(res);
    if (errKind === "not_modified") return { ok: true };
    if (errKind === "too_long") return { ok: false, tooLong: true };

    if (useHtml && errKind === "parse_error") {
      // Only fall back to plain edit if the ENTIRE plain text fits without truncation (unless preview)
      if (!opts?.allowTruncatePreview && plainCandidate.length > TELEGRAM_MAX_LEN) {
        return { ok: false, tooLong: true };
      }
      const plain = await this.api("editMessageText", {
        chat_id: chatId,
        message_id: messageId,
        text: sliceUtf16Safe(plainCandidate, TELEGRAM_MAX_LEN),
        link_preview_options: { is_disabled: true },
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      });
      if (plain.ok) return { ok: true };
      const plainKind = classifyTelegramError(plain);
      if (plainKind === "not_modified") return { ok: true };
      if (plainKind === "too_long") return { ok: false, tooLong: true };
      this.log(
        `[telegram] editMessageText fallback failed (${plain.error_code ?? "?"}): ${plain.description ?? "unknown error"}`,
      );
      return { ok: false, uncertain: plainKind === "uncertain" };
    }

    if (errKind === "flood") {
      this.streamFloodStrikes++;
      return { ok: false, flood: true };
    }
    this.log(
      `[telegram] editMessageText failed (${res.error_code ?? "?"}): ${res.description ?? "unknown error"}`,
    );
    return { ok: false, uncertain: errKind === "uncertain" };
  }

  private async editMessageSafe(
    chatId: number,
    messageId: number,
    rawText: string,
    replyMarkup?: Record<string, unknown>,
    opts?: { preRenderedHtml?: string; allowTruncatePreview?: boolean },
  ): Promise<boolean> {
    const res = await this.editMessageDetailed(chatId, messageId, rawText, replyMarkup, opts);
    return res.ok;
  }

  private cancelActiveLoop(): boolean {
    if (!this.activeLoop) return false;
    if (this.activeLoop.timer) {
      clearTimeout(this.activeLoop.timer);
      this.activeLoop.timer = null;
    }
    this.activeLoop = null;
    return true;
  }

  private async flushRestartNotification(): Promise<void> {
    const marker = readRestartNotifyMarker(this.stateDir);
    if (!marker) return;
    const yoloSuffix = this.privateDmYoloPreferred ? " · DM YOLO ON" : "";
    const text = `✓ **Aeolus restarted and back online** (v\`${AEOLUS_VERSION}\` · PID \`${process.pid}\`${yoloSuffix}).`;
    const delaysMs = this.opts.apiCall ? [0, 5, 15] : [0, 2_000, 5_000];
    for (let attempt = 0; attempt < delaysMs.length; attempt++) {
      if (delaysMs[attempt]! > 0) {
        await new Promise((r) => setTimeout(r, delaysMs[attempt]!));
      }
      if (!this.running) return;
      try {
        const msgId = await this.sendTextSafe(
          marker.chatId,
          text,
          marker.threadId !== undefined ? { threadId: marker.threadId } : undefined,
        );
        if (msgId !== null) {
          clearRestartNotifyMarker(this.stateDir);
          this.log(`[restart] Sent back-online confirmation to chat ${marker.chatId} (msg ${msgId})`);
          return;
        }
        this.log(
          `[restart] Back-online confirmation attempt ${attempt + 1}/${delaysMs.length} returned no message_id`,
        );
      } catch (err) {
        this.log(
          `[restart] Back-online confirmation attempt ${attempt + 1}/${delaysMs.length} failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    this.log(`[restart] Exhausted back-online confirmation retries; preserving marker within TTL.`);
  }

  private scheduleNextLoopTick(delayMsOverride?: number | null): void {
    const entry = this.activeLoop;
    if (!entry || !this.running) return;
    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    if (entry.state.status !== "running" && entry.state.status !== "waiting") {
      this.activeLoop = null;
      return;
    }
    const delayMs = Math.max(1_000, delayMsOverride ?? entry.state.baseDelayMs);
    entry.timer = setTimeout(() => {
      if (!this.activeLoop || this.activeLoop !== entry || !this.running) return;
      entry.timer = null;
      if (this.opts.bridge.getSnapshot().paused) {
        this.cancelActiveLoop();
        void this.sendTextSafe(
          entry.route.chatId,
          "🛑 Active `/loop` stopped because ESTOP `/pause` is engaged.",
          entry.route.threadId !== undefined ? { threadId: entry.route.threadId } : undefined,
        );
        return;
      }
      this.enqueuePrompt(entry.route, buildLoopTickPrompt(entry.state), { isLoopTick: true });
    }, delayMs);
  }

  /**
   * Dispatches a prompt on a detached async worker so `pollLoop()` NEVER blocks waiting for
   * agent tool calls or permissions! Queues up to 5 follow-up prompts cleanly if busy.
   */
  private getProfileDir(): string {
    return typeof this.opts.bridge.getOnboardingDir === "function"
      ? (this.opts.bridge.getOnboardingDir() ?? AEOLUS_DIR)
      : AEOLUS_DIR;
  }

  private async sendVoiceReplySafe(
    chatId: number,
    text: string,
    opts?: {
      threadId?: number;
      replyToMessageId?: number;
      caption?: string;
      explicit?: boolean;
    },
  ): Promise<{ ok: boolean; provider?: string; error?: string }> {
    const dir = this.getProfileDir();
    const synthFn = this.opts.synthesizeSpeechFn ?? synthesizeSpeech;
    try {
      void this.api("sendChatAction", {
        chat_id: chatId,
        ...(opts?.threadId !== undefined ? { message_thread_id: opts.threadId } : {}),
        action: "record_voice",
      }).catch(() => {});
      const synth = await synthFn(text, { dir });
      if (!synth.ok) {
        return { ok: false, error: synth.error };
      }
      const method = synth.isOggOpus ? "sendVoice" : "sendAudio";
      const res = await this.api<{ message_id: number }>(method, {
        chat_id: chatId,
        ...(opts?.threadId !== undefined ? { message_thread_id: opts.threadId } : {}),
        ...(opts?.replyToMessageId !== undefined ? { reply_to_message_id: opts.replyToMessageId } : {}),
        ...(opts?.caption ? { caption: opts.caption } : {}),
        content: synth.audio,
        filename: `aeolus-voice.${synth.ext}`,
        mimeType: synth.mimeType,
      });
      if (!res.ok) {
        return { ok: false, error: res.description ?? `Telegram ${method} failed` };
      }
      return { ok: true, provider: synth.provider };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Proactively pushes an operational notification (e.g. `/schedule` cron result or daemon alert)
   * to the active private route or all numeric allowlisted/paired Telegram DM operators.
   */
  async notifyOwners(
    text: string,
    opts?: { isProactiveCheckIn?: boolean; forceVoice?: boolean; voiceText?: string },
  ): Promise<number> {
    const targets = new Set<number>();
    if (this.activeRoute?.isPrivate && this.activeRoute.chatId > 0) {
      targets.add(this.activeRoute.chatId);
    }
    for (const uid of this.opts.allowedUsers) {
      const n = Number.parseInt(String(uid).trim(), 10);
      if (Number.isFinite(n) && n > 0) targets.add(n);
    }
    for (const rec of this.pairingStore.listApproved("telegram")) {
      const n = Number.parseInt(String(rec.userId).trim(), 10);
      if (Number.isFinite(n) && n > 0) targets.add(n);
    }

    const parsedStage = parseStageDirectives(text);
    const parsedFiles = parseSendFileDirectives(parsedStage.cleanText);
    const dir = this.getProfileDir();
    const stageFilesToAttach = parsedStage.items.map((st) => {
      registerStageItem({
        path: st.path,
        title: st.title,
        dir,
        workspaceDir: this.opts.bridge.getSnapshot().cwd,
      });
      return { path: st.path, caption: st.title ? `◈ Live Stage: ${st.title}` : undefined };
    });
    const allFiles = [...parsedFiles.files, ...stageFilesToAttach];
    const cleanText = parsedFiles.cleanText || (allFiles.length > 0 ? "" : text);
    const voiceCfg = opts?.isProactiveCheckIn ? loadVoiceConfig(dir) : null;
    const wantVoice = Boolean(
      opts?.forceVoice ||
        (opts?.isProactiveCheckIn &&
          voiceCfg &&
          shouldSpeakReply(voiceCfg, { isProactiveCheckIn: true })),
    );
    const synthFn = this.opts.synthesizeSpeechFn ?? synthesizeSpeech;
    const spokenSource = (opts?.voiceText ?? cleanText).trim();
    const preSynth = wantVoice && spokenSource ? await synthFn(spokenSource, { dir }).catch(() => null) : null;

    let delivered = 0;
    for (const chatId of targets) {
      try {
        const ownerRoute: TelegramRoute = {
          key: `tg:${chatId}`,
          chatId,
          isPrivate: true,
        };
        let msgId: number | null = null;
        if (cleanText.trim()) {
          msgId = await this.sendTextSafe(chatId, cleanText, { disableNotification: false });
        }
        let sentAnyFile = false;
        for (const fileDir of allFiles.slice(0, 6)) {
          const sendRes = await this.sendSafeFileToChat(ownerRoute, fileDir.path, fileDir.caption);
          if (sendRes.ok) {
            sentAnyFile = true;
          } else {
            await this.sendTextSafe(chatId, `⚠ Could not attach \`${fileDir.path}\`: ${sendRes.error}`, {
              disableNotification: false,
              disableHtml: true,
            });
          }
        }
        if (msgId !== null || sentAnyFile) delivered++;
        if (preSynth && preSynth.ok) {
          const method = preSynth.isOggOpus ? "sendVoice" : "sendAudio";
          await this.api<{ message_id: number }>(method, {
            chat_id: chatId,
            ...(msgId !== null ? { reply_to_message_id: msgId } : {}),
            content: preSynth.audio,
            filename: `aeolus-checkin.${preSynth.ext}`,
            mimeType: preSynth.mimeType,
          });
        }
      } catch {
        // non-fatal proactive push error
      }
    }
    return delivered;
  }

  /**
   * Delivers a due natural-language reminder to allowlisted/paired private DM owners
   * with interactive [Snooze 15m] [Snooze 1h] [Done] buttons and optional voice note.
   */
  async notifyReminderDue(reminder: ReminderRecord): Promise<number> {
    const targets = new Set<number>();
    if (this.activeRoute?.isPrivate && this.activeRoute.chatId > 0) {
      targets.add(this.activeRoute.chatId);
    }
    for (const uid of this.opts.allowedUsers) {
      const n = Number.parseInt(String(uid).trim(), 10);
      if (Number.isFinite(n) && n > 0) targets.add(n);
    }
    for (const rec of this.pairingStore.listApproved("telegram")) {
      const n = Number.parseInt(String(rec.userId).trim(), 10);
      if (Number.isFinite(n) && n > 0) targets.add(n);
    }

    const recNote = reminder.recurrence ? `\n_🔁 Repeats ${reminder.recurrence.label}_` : "";
    const text = `⏰ **Reminder:** ${reminder.text}${recNote}`;
    const dir = this.getProfileDir();
    const voiceCfg = loadVoiceConfig(dir);
    const wantVoice = Boolean(
      reminder.voice ||
        shouldSpeakReply(voiceCfg, { isProactiveCheckIn: true }),
    );
    const synthFn = this.opts.synthesizeSpeechFn ?? synthesizeSpeech;
    const preSynth = wantVoice
      ? await synthFn(`Quick reminder: ${reminder.text}`, { dir }).catch(() => null)
      : null;

    let delivered = 0;
    for (const chatId of targets) {
      try {
        const groupId = `rem-${reminder.id}-${Date.now()}`;
        const reg = (op: string) =>
          this.callbackStore.register({
            action: "reminder_action",
            payload: { op, id: reminder.id },
            ownerUserId: String(chatId),
            chatId,
            groupId,
            oneShot: true,
          });
        const keyboard = [
          [
            { text: "⏰ Snooze 15m", callback_data: reg("snooze15") },
            { text: "⏰ Snooze 1h", callback_data: reg("snooze60") },
            { text: "✅ Done", callback_data: reg("done") },
          ],
        ];
        const msgId = await this.sendTextSafe(chatId, text, {
          disableNotification: false,
          reply_markup: { inline_keyboard: keyboard },
        });
        if (msgId !== null) delivered++;
        if (preSynth && preSynth.ok) {
          const method = preSynth.isOggOpus ? "sendVoice" : "sendAudio";
          await this.api<{ message_id: number }>(method, {
            chat_id: chatId,
            ...(msgId !== null ? { reply_to_message_id: msgId } : {}),
            content: preSynth.audio,
            filename: `aeolus-reminder.${preSynth.ext}`,
            mimeType: preSynth.mimeType,
          });
        }
      } catch {
        // non-fatal reminder push error
      }
    }
    return delivered;
  }

  /**
   * Delivers an Autonomous Mission milestone/blocker/completion card to private DM owners
   * with interactive [Pause]/[Resume] and [Cancel] buttons.
   */
  async notifyMissionUpdate(
    mission: MissionRecord,
    checkpoint: MissionCheckpoint,
  ): Promise<number> {
    const targets = new Set<number>();
    if (this.activeRoute?.isPrivate && this.activeRoute.chatId > 0) {
      targets.add(this.activeRoute.chatId);
    }
    for (const uid of this.opts.allowedUsers) {
      const n = Number.parseInt(String(uid).trim(), 10);
      if (Number.isFinite(n) && n > 0) targets.add(n);
    }
    for (const rec of this.pairingStore.listApproved("telegram")) {
      const n = Number.parseInt(String(rec.userId).trim(), 10);
      if (Number.isFinite(n) && n > 0) targets.add(n);
    }

    const text = this.scrub(formatMissionTelegramCard(mission, checkpoint));
    let delivered = 0;
    for (const chatId of targets) {
      try {
        const groupId = `mis-${mission.id}-${Date.now()}`;
        const reg = (op: string) =>
          this.callbackStore.register({
            action: "mission_action",
            payload: { op, id: mission.id },
            ownerUserId: String(chatId),
            chatId,
            groupId,
            oneShot: true,
          });
        const buttons: Array<{ text: string; callback_data: string }> = [];
        if (mission.status === "active") {
          buttons.push({ text: "⏸ Pause", callback_data: reg("pause") });
          buttons.push({ text: "🛑 Cancel", callback_data: reg("cancel") });
        } else if (mission.status === "paused" || mission.status === "paused_estop") {
          buttons.push({ text: "▶ Resume", callback_data: reg("resume") });
          if (mission.worktreePath) {
            buttons.push({ text: "📄 Diff", callback_data: reg("diff") });
          }
          buttons.push({ text: "🛑 Cancel", callback_data: reg("cancel") });
        } else if (mission.status === "completed" && mission.worktreePath) {
          buttons.push({ text: "✅ Merge", callback_data: reg("merge") });
          buttons.push({ text: "📄 Diff", callback_data: reg("diff") });
          buttons.push({ text: "🗑 Discard", callback_data: reg("discard") });
        } else if (mission.status === "waiting_input") {
          buttons.push({ text: "🛑 Cancel", callback_data: reg("cancel") });
        }
        const msgId = await this.sendTextSafe(chatId, text, {
          disableNotification: false,
          ...(buttons.length > 0 ? { reply_markup: { inline_keyboard: [buttons] } } : {}),
        });
        if (msgId !== null) {
          delivered++;
          if (mission.status === "completed") {
            void this.flashCelebratingSprite(chatId, undefined, `Mission completed: ${mission.title}`);
          }
        }
      } catch {
        // non-fatal mission push error
      }
    }
    return delivered;
  }

  private enqueuePrompt(
    route: TelegramRoute,
    text: string,
    meta?: {
      isLoopTick?: boolean;
      recordForRetry?: boolean;
      audio?: Array<{ mimeType: string; data: string }>;
    },
  ): void {
    if (meta?.recordForRetry !== false && !meta?.isLoopTick && !text.startsWith("/")) {
      this.lastPromptByRoute.set(route.key, text);
    }
    if (this.activeTurnPromise) {
      if (this.promptQueue.length >= MAX_QUEUED_PROMPTS) {
        void this.sendTextSafe(
          route.chatId,
          `⚠ Queue full (${MAX_QUEUED_PROMPTS} pending). Send /stop to cancel the active turn.`,
          { threadId: route.threadId, disableHtml: true },
        );
        return;
      }
      this.promptQueue.push({ route, text, audio: meta?.audio });
      void this.sendTextSafe(
        route.chatId,
        `⏳ Queued (#${this.promptQueue.length}) — will run right after the current turn. (Send /stop to interrupt.)`,
        { threadId: route.threadId, disableHtml: true },
      );
      return;
    }

    this.activeTurnPromise = this.runTurnLoop(route, text, meta?.audio).finally(() => {
      this.activeTurnPromise = null;
    });
  }

  /**
   * Ensures each Telegram chat / forum topic (`chatId` or `chatId:threadId`) stays bound
   * to its own ACP session rather than colliding across parallel chats or forum topics.
   */
  private async ensureSessionForRoute(route: TelegramRoute): Promise<void> {
    const mappedSid = this.routeSessions.get(route.key);
    const currentSid = this.opts.bridge.getSnapshot().sessionId;

    if (mappedSid) {
      if (mappedSid !== currentSid) {
        try {
          const resumed = await this.opts.bridge.resumeSession(mappedSid);
          if (!resumed.ok) {
            await this.opts.bridge.newSession();
          }
        } catch {
          try {
            await this.opts.bridge.newSession();
          } catch {
            // proceed on active session
          }
        }
        const afterSid = this.opts.bridge.getSnapshot().sessionId;
        if (afterSid) this.setRouteSession(route.key, afterSid);
      }
      return;
    }

    const currentOwnedByOther = currentSid
      ? Array.from(this.routeSessions.entries()).some(
          ([k, sid]) => k !== route.key && sid === currentSid,
        )
      : false;

    if (currentOwnedByOther) {
      try {
        await this.opts.bridge.newSession();
      } catch {
        // fallback to existing session if newSession unavailable
      }
    }
    const assignedSid = this.opts.bridge.getSnapshot().sessionId;
    if (assignedSid) this.setRouteSession(route.key, assignedSid);
  }

  private async runTurnLoop(
    initialRoute: TelegramRoute,
    initialText: string,
    initialAudio?: Array<{ mimeType: string; data: string }>,
  ): Promise<void> {
    let next:
      | { route: TelegramRoute; text: string; audio?: Array<{ mimeType: string; data: string }> }
      | undefined = {
      route: initialRoute,
      text: initialText,
      audio: initialAudio,
    };

    while (next && this.running) {
      const { route, text, audio } = next;
      this.activeRoute = route;
      // Enforce strict private-DM scoping for persisted YOLO mode (never allow YOLO in shared groups)
      const preSnap = this.opts.bridge.getSnapshot();
      if (!route.isPrivate && preSnap.yolo && typeof this.opts.bridge.setYolo === "function") {
        this.opts.bridge.setYolo(false);
      } else if (
        route.isPrivate &&
        this.privateDmYoloPreferred &&
        !preSnap.paused &&
        !preSnap.yolo &&
        typeof this.opts.bridge.setYolo === "function"
      ) {
        this.opts.bridge.setYolo(true);
      }
      this.activeTurnWasVoice = Boolean(audio && audio.length > 0);
      if (this.activeTurnWasVoice) {
        this.lastVoiceInputAtByChat.set(route.chatId, Date.now());
      }
      await this.retireProgressBubble(route.chatId);
      this.resetStreamState();
      try {
        await this.ensureSessionForRoute(route);
        await this.bridgeEventQueue;
        await this.retireProgressBubble(route.chatId);
        this.resetStreamState();
        const isCompactCmd = /^\/(?:compact|compress)(?:\s|$)/i.test(text.trim());
        const hardCheck =
          !isCompactCmd && typeof this.opts.bridge.shouldAutoCompactHardPin === "function"
            ? this.opts.bridge.shouldAutoCompactHardPin()
            : null;
        if (hardCheck?.overHardPin && hardCheck.enabled) {
          await this.sendTextSafe(
            route.chatId,
            `🗜 Context reached ${fmtTokens(hardCheck.usedTokens)} (≥ ${fmtTokens(hardCheck.hardPinTokens)} hard pin) — auto-compacting and continuing…`,
            { threadId: route.threadId, disableNotification: true, disableHtml: true },
          );
          const compactRes = await this.opts.bridge.sendPrompt("/compact", undefined, {
            skipHardPinAutoCompact: true,
            compactTimeoutMs: 60_000,
          });
          await this.bridgeEventQueue;
          await this.retireProgressBubble(route.chatId);
          this.resetStreamState();
          if (!compactRes.ok) {
            await this.sendTextSafe(
              route.chatId,
              `⚠ Auto-compact skipped (${compactRes.error ?? "failed"}) — continuing with your turn.`,
              { threadId: route.threadId, disableNotification: true, disableHtml: true },
            );
          }
        }
        const coldCheck =
          !isCompactCmd &&
          !(hardCheck?.overHardPin && hardCheck.enabled) &&
          typeof this.opts.bridge.shouldSuggestColdCacheCompact === "function"
            ? this.opts.bridge.shouldSuggestColdCacheCompact()
            : null;
        if (coldCheck?.cold && coldCheck.overSoftPin) {
          if (this.opts.coldCacheAutoCompact) {
            await this.sendTextSafe(
              route.chatId,
              `🗜 Prompt cache is cold (${fmtTokens(coldCheck.usedTokens)} tokens ≥ ${fmtTokens(coldCheck.softPinTokens)} pin) — auto-compacting on cold boundary before your turn…`,
              { threadId: route.threadId, disableNotification: true, disableHtml: true },
            );
            await this.opts.bridge.sendPrompt("/compact");
            await this.bridgeEventQueue;
            await this.retireProgressBubble(route.chatId);
            this.resetStreamState();
          } else {
            const activeSid = this.opts.bridge.getSnapshot().sessionId ?? route.key;
            if (!this.coldCompactNudgedSessions.has(activeSid)) {
              this.coldCompactNudgedSessions.add(activeSid);
              const token = this.callbackStore.register({
                action: "status_action",
                payload: { op: "compact" },
                ownerUserId: route.chatId > 0 ? String(route.chatId) : undefined,
                chatId: route.chatId,
                threadId: route.threadId,
              });
              await this.sendTextSafe(
                route.chatId,
                `○ Prompt cache is cold at \`${fmtTokens(coldCheck.usedTokens)}\` tokens (pin \`${fmtTokens(coldCheck.softPinTokens)}\`). Compacting now has zero cache-bust penalty.`,
                {
                  threadId: route.threadId,
                  disableNotification: true,
                  reply_markup: {
                    inline_keyboard: [[{ text: "🗜 Compact now — cache is cold", callback_data: token }]],
                  },
                },
              );
            }
          }
        }
        this.startTyping(route.chatId, route.threadId);
        const res = await this.opts.bridge.sendPrompt(
          text,
          audio && audio.length > 0 ? { audio } : undefined,
          { skipHardPinAutoCompact: true },
        );
        await this.bridgeEventQueue;
        this.stopTyping();
        if (!res.ok && res.error) {
          await this.retireProgressBubble(route.chatId);
          if (this.streamMessageId !== null && !this.streamHasProse) {
            await this.deleteMessageSafe(route.chatId, this.streamMessageId);
          }
          this.resetStreamState();
          await this.sendTextSafe(route.chatId, `⚠ ${res.error}`, {
            threadId: route.threadId,
            disableHtml: true,
          });
        } else {
          // Autonomous standing `/goal` gate evaluation & iteration loop (when explicit gates are configured)
          const activeGoal = loadGoalContract(this.opts.goalsPath);
          const hasAutomatedGate = Boolean(
            activeGoal &&
              (activeGoal.verifyCmd ||
                activeGoal.frozenFiles.length > 0 ||
                activeGoal.waitPid !== undefined),
          );
          if (
            activeGoal &&
            hasAutomatedGate &&
            activeGoal.status === "active" &&
            (this.activeGoalRouteKey === null || this.activeGoalRouteKey === route.key) &&
            text.includes("[STANDING GOAL CONTRACT:")
          ) {
            const { goal: evaluated, gate } = await evaluateGoalGates(activeGoal);
            saveGoalContract(evaluated, this.opts.goalsPath);
            if (gate.ok) {
              this.activeGoalRouteKey = null;
              await this.sendTextSafe(
                route.chatId,
                `🎯 **Goal achieved** (\`${evaluated.iterations}/${evaluated.maxIterations}\`): ${evaluated.objective}\n> ${gate.summary}`,
                { threadId: route.threadId },
              );
              void this.flashCelebratingSprite(route.chatId, route.threadId, `Goal achieved: ${evaluated.objective}`);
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
              saveGoalContract(nextGoal, this.opts.goalsPath);
              this.promptQueue.unshift({
                route,
                text: buildGoalPrompt(evaluated, gate.summary),
              });
            } else {
              this.activeGoalRouteKey = null;
              await this.sendTextSafe(
                route.chatId,
                `🎯 **Goal ${evaluated.status}** (\`${evaluated.iterations}/${evaluated.maxIterations}\`): ${gate.summary}`,
                { threadId: route.threadId },
              );
            }
          }

          if (this.activeLoop && this.activeLoop.route.key === route.key) {
            const advanced = advanceLoopAfterTurn(this.activeLoop.state, res.assistantText);
            this.activeLoop.state = advanced.nextState;
            if (
              advanced.nextState.status === "completed" ||
              advanced.nextState.status === "stopped" ||
              advanced.nextState.status === "paused_estop" ||
              advanced.delayMs === null
            ) {
              const reason = advanced.reason || `Loop finished (${advanced.nextState.status})`;
              this.cancelActiveLoop();
              await this.sendTextSafe(
                route.chatId,
                `🔁 **Loop ended** (${advanced.nextState.tick}/${advanced.nextState.maxTicks}): ${reason}`,
                { threadId: route.threadId },
              );
            } else {
              this.scheduleNextLoopTick(advanced.delayMs);
            }
          }
        }
      } catch (err) {
        await this.bridgeEventQueue;
        this.stopTyping();
        await this.retireProgressBubble(route.chatId);
        if (this.streamMessageId !== null && !this.streamHasProse) {
          await this.deleteMessageSafe(route.chatId, this.streamMessageId);
        }
        this.resetStreamState();
        await this.sendTextSafe(
          route.chatId,
          `⚠ Turn failed: ${err instanceof Error ? err.message : String(err)}`,
          { threadId: route.threadId, disableHtml: true },
        );
      }
      next = this.promptQueue.shift();
    }
  }

  private flushAlbum(albumKey: string): void {
    const entry = this.pendingAlbums.get(albumKey);
    if (!entry) return;
    this.pendingAlbums.delete(albumKey);
    const header =
      entry.attachments.length > 1
        ? `[Attached album (${entry.attachments.length} items)]\n${entry.attachments.join("\n")}`
        : entry.attachments[0] ?? "";
    const prompt = `${header}\n${entry.caption || "Inspect these attachments."}`.trim();
    if (!prompt) return;
    this.enqueuePrompt(entry.route, prompt);
  }

  private async downloadInboundMedia(
    fileId: string,
    suggestedName: string,
    fileSize?: number,
  ): Promise<string | null> {
    if (fileSize && fileSize > MAX_INBOUND_FILE_BYTES) return null;
    try {
      const info = await this.api<{ file_path?: string }>("getFile", { file_id: fileId });
      if (!info.ok || !info.result?.file_path) return null;
      const dlUrl = `https://api.telegram.org/file/bot${this.opts.token}/${info.result.file_path}`;
      let buf: Uint8Array | null = null;
      if (this.opts.downloadFile) {
        buf = await this.opts.downloadFile(dlUrl);
      } else {
        const res = await fetch(dlUrl);
        if (res.ok) buf = new Uint8Array(await res.arrayBuffer());
      }
      if (!buf || buf.byteLength > MAX_INBOUND_FILE_BYTES) return null;
      mkdirSync(this.inboundDir, { recursive: true });
      const safeName = suggestedName.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 64);
      const localPath = join(
        this.inboundDir,
        `${Date.now()}-${randomBytes(3).toString("hex")}-${safeName}`,
      );
      writeFileSync(localPath, buf);
      return localPath;
    } catch {
      return null;
    }
  }

  async handleUpdate(update: TelegramUpdate): Promise<void> {
    // Dedupe Telegram update redeliveries across restarts (24h receipt store)
    if (!this.recordReceipt(update.update_id)) return;

    if (update.callback_query) {
      await this.handleCallbackQuery(update.callback_query);
      return;
    }

    const msg = update.message;
    if (!msg) return;

    const access = evaluateTelegramAccess(msg, {
      allowedUsers: this.opts.allowedUsers,
      groupAllowedUsers: this.opts.groupAllowedUsers,
      groupAllowedChats: this.opts.groupAllowedChats,
      requireMention: this.opts.requireMention,
      botUsername: this.botUsername,
      pairingStore: this.pairingStore,
    });

    if (!access.allowed) {
      const uid = msg.from?.id ?? "unknown";
      const uname = msg.from?.username ? `@${msg.from.username}` : "";
      if (access.reason === "missing_mention") {
        // Silent drop for unmentioned chatter in an allowed group
        return;
      }
      if (access.isPrivate && access.reason === "unauthorized_dm" && msg.from) {
        const behavior = this.opts.unauthorizedDmBehavior;
        if (behavior === "pair") {
          const req = this.pairingStore.requestCode(
            "telegram",
            String(msg.from.id),
            msg.from.username,
          );
          if (req.ok) {
            // Security invariant: never log the pairing code to stdout/logs
            this.log(
              `[authz] Issued DM pairing request for user_id=${uid} ${uname} (approve via: aeolus pairing list)`,
            );
            await this.sendTextSafe(
              msg.chat.id,
              `🔐 **Pairing required**\n\nYour one-time pairing code (valid 1 hour): \`${req.code}\`\n\nAsk the owner to approve it on the host:\n\`aeolus pairing approve telegram ${req.code}\``,
            );
          } else if (req.reason === "rate_limited") {
            this.log(`[authz] Rate-limited DM pairing request from user_id=${uid} ${uname}`);
          } else if (req.reason === "pending_full") {
            this.log(`[authz] Pairing queue full; dropped request from user_id=${uid} ${uname}`);
          }
          return;
        }
        if (behavior === "decline") {
          if (this.pairingStore.shouldSendDecline("telegram", String(msg.from.id))) {
            const declineMsg =
              this.opts.declineMessage?.trim() || "This Aeolus bot only responds to its owner.";
            await this.sendTextSafe(msg.chat.id, declineMsg, { disableHtml: true });
          }
          this.log(`[authz] Declined unauthorized Telegram DM from user_id=${uid} ${uname}`);
          return;
        }
      }
      this.log(
        `[authz] Blocked unauthorized Telegram message (${access.reason}) from user_id=${uid} ${uname} chat_id=${msg.chat.id} type=${msg.chat.type} (add via: aeolus gateway --allow-user ${uid})`,
      );
      return;
    }

    const route = makeTelegramRoute(msg.chat.id, msg.message_thread_id, msg.chat.type === "private");
    if (this.running && !this.syncedChatScopes.has(msg.chat.id)) {
      void this.clearStaleChatCommandScope(msg.chat.id);
    }
    const senderUserId = msg.from ? String(msg.from.id) : undefined;
    const captionOrText = (access.strippedText ?? msg.text ?? msg.caption ?? "").trim();
    let attachmentLine: string | null = null;
    let inboundAudio: Array<{ mimeType: string; data: string }> | undefined;

    // Handle photos, videos/video notes, animations, documents & native zero-dependency voice/audio notes
    let mediaTooLargeBytes: number | null = null;
    if (msg.photo && msg.photo.length > 0) {
      const largest = msg.photo[msg.photo.length - 1]!;
      if (largest.file_size && largest.file_size > MAX_INBOUND_FILE_BYTES) {
        mediaTooLargeBytes = largest.file_size;
      } else {
        const saved = await this.downloadInboundMedia(largest.file_id, "photo.jpg", largest.file_size);
        if (saved) {
          attachmentLine = `[Attached image saved at ${saved}]`;
        }
      }
    } else if (msg.video || msg.video_note) {
      const video = msg.video;
      const note = msg.video_note;
      const fileId = (video ?? note)!.file_id;
      const fileSize = (video ?? note)!.file_size;
      const duration = (video ?? note)!.duration;
      const mimeType = video?.mime_type || "video/mp4";
      const ext = mimeType.includes("quicktime") || mimeType.includes("mov")
        ? "mov"
        : mimeType.includes("webm")
          ? "webm"
          : mimeType.includes("x-matroska") || mimeType.includes("mkv")
            ? "mkv"
            : "mp4";
      const fileName = video?.file_name || (note ? `video_note.${ext}` : `video.${ext}`);
      if (fileSize && fileSize > MAX_INBOUND_FILE_BYTES) {
        mediaTooLargeBytes = fileSize;
      } else {
        const saved = await this.downloadInboundMedia(fileId, fileName, fileSize);
        if (saved) {
          const durLabel = typeof duration === "number" ? ` (${duration}s)` : "";
          attachmentLine = `[Attached ${note ? "video note" : "video"}${durLabel} saved at ${saved}]`;
        }
      }
    } else if (msg.animation) {
      const anim = msg.animation;
      const mimeType = anim.mime_type || "video/mp4";
      const ext = mimeType.includes("gif")
        ? "gif"
        : mimeType.includes("webm")
          ? "webm"
          : "mp4";
      const fileName = anim.file_name || `animation.${ext}`;
      if (anim.file_size && anim.file_size > MAX_INBOUND_FILE_BYTES) {
        mediaTooLargeBytes = anim.file_size;
      } else {
        const saved = await this.downloadInboundMedia(anim.file_id, fileName, anim.file_size);
        if (saved) {
          const durLabel = typeof anim.duration === "number" ? ` (${anim.duration}s)` : "";
          attachmentLine = `[Attached animation${durLabel} saved at ${saved}]`;
        }
      }
    } else if (msg.document) {
      if (msg.document.file_size && msg.document.file_size > MAX_INBOUND_FILE_BYTES) {
        mediaTooLargeBytes = msg.document.file_size;
      } else {
        const saved = await this.downloadInboundMedia(
          msg.document.file_id,
          msg.document.file_name || "document.bin",
          msg.document.file_size,
        );
        if (saved) {
          attachmentLine = `[Attached file "${msg.document.file_name ?? "file"}" saved at ${saved}]`;
        }
      }
    } else if (msg.voice || msg.audio) {
      const media = msg.voice ?? msg.audio!;
      const mimeType = media.mime_type || (msg.voice ? "audio/ogg" : "audio/mpeg");
      const ext = mimeType.includes("ogg")
        ? "ogg"
        : mimeType.includes("mp4") || mimeType.includes("m4a")
          ? "m4a"
          : mimeType.includes("wav")
            ? "wav"
            : "mp3";
      const fileName = msg.audio?.file_name || `voice.${ext}`;
      if (media.file_size && media.file_size > MAX_INBOUND_FILE_BYTES) {
        mediaTooLargeBytes = media.file_size;
      } else {
        const saved = await this.downloadInboundMedia(media.file_id, fileName, media.file_size);
        if (saved) {
          const durLabel = typeof media.duration === "number" ? ` (${media.duration}s)` : "";
          attachmentLine = `[Voice note${durLabel} saved at ${saved}]`;
          try {
            const rawBytes = readFileSync(saved);
            // Inline native ACP audio block when <= 10 MB (verified supported by agy acp promptCapabilities.audio)
            if (rawBytes.byteLength > 0 && rawBytes.byteLength <= 10 * 1024 * 1024) {
              inboundAudio = [{ mimeType, data: rawBytes.toString("base64") }];
            }
          } catch {
            // fallback to saved file path annotation
          }
        }
      }
    }

    if (mediaTooLargeBytes !== null) {
      const mb = (mediaTooLargeBytes / (1024 * 1024)).toFixed(1);
      await this.sendTextSafe(
        msg.chat.id,
        `⚠ That attachment (${mb} MB) exceeds Telegram's 20 MB bot download limit — try trimming/compressing it or sharing a link so I can inspect it.`,
        { threadId: msg.message_thread_id, disableHtml: true },
      );
      if (!captionOrText) return;
    }

    // Batch Telegram media albums (`media_group_id`) so N screenshots become 1 combined turn
    if (msg.media_group_id && attachmentLine) {
      const albumKey = `${route.key}:${msg.media_group_id}`;
      const existing = this.pendingAlbums.get(albumKey);
      if (existing) {
        clearTimeout(existing.timer);
        existing.attachments.push(attachmentLine);
        if (!existing.caption && captionOrText) existing.caption = captionOrText;
        existing.timer = setTimeout(() => this.flushAlbum(albumKey), this.opts.albumDebounceMs);
      } else {
        const timer = setTimeout(() => this.flushAlbum(albumKey), this.opts.albumDebounceMs);
        this.pendingAlbums.set(albumKey, {
          route,
          caption: captionOrText,
          attachments: [attachmentLine],
          timer,
        });
      }
      return;
    }

    let text = captionOrText;
    if (attachmentLine) {
      const fallback = msg.photo
        ? "Inspect this image."
        : msg.video || msg.video_note
          ? "Inspect this video using read_file and respond to what you see and hear."
          : msg.animation
            ? "Inspect this animation using read_file and respond to what you see."
            : msg.voice || msg.audio
              ? "Listen to this voice note from the operator and respond or act on it directly."
              : "Inspect this file.";
      text = `${attachmentLine}\n${text || fallback}`;
    }

    if (!text) return;

    // Only mark stream buried if the new message lands in the SAME active chat/topic!
    // Never overwrite `this.activeRoute` eagerly here while another chat/topic's turn is streaming.
    if (this.activeRoute?.key === route.key) {
      if (this.streamMessageId !== null) this.streamBuried = true;
      if (this.progressMessageId !== null) this.progressBuried = true;
    }
    if (!this.activeTurnPromise) {
      this.activeRoute = route;
      this.activeOwnerUserId = senderUserId;
    }

    // Intercept pending "Other (type answer)" or "Deny & Steer" free-text reply from the same user/route
    if (senderUserId && !text.startsWith("/")) {
      const freeKey = `${route.key}:${senderUserId}`;
      const awaiting = this.pendingFreeTextReply.get(freeKey);
      if (awaiting && Date.now() - awaiting.createdAt < 10 * 60_000) {
        this.pendingFreeTextReply.delete(freeKey);
        if (awaiting.kind === "artifact_comment" && awaiting.artifactName) {
          const sid = awaiting.sessionId ?? this.opts.bridge.getSnapshot().sessionId;
          if (sid) {
            const lineMatch = text.match(/^L(\d+)(?:-L?(\d+))?\s*[:\-]\s*(.+)$/is);
            const startLine = lineMatch ? Number.parseInt(lineMatch[1]!, 10) : 0;
            const endLine = lineMatch
              ? Number.parseInt(lineMatch[2] ?? lineMatch[1]!, 10)
              : 0;
            const cleanComment = lineMatch ? lineMatch[3]!.trim() : text;
            addArtifactComment(sid, awaiting.artifactName, {
              startLine,
              endLine,
              text: cleanComment,
            });
            const doc = readSessionArtifact(sid, awaiting.artifactName);
            if (doc) {
              markArtifactReviewStatus(sid, doc.name, "changes_requested");
              const prompt = formatArtifactCommentsPrompt(doc, doc.comments);
              this.enqueuePrompt(route, prompt);
              return;
            }
          }
        }
        const forwarded =
          awaiting.kind === "deny_steer"
            ? `Previous tool call "${awaiting.label}" was denied by the operator. Follow this instruction instead:\n${text}`
            : text;
        this.enqueuePrompt(route, forwarded);
        return;
      }
      if (awaiting) this.pendingFreeTextReply.delete(freeKey);
    }

    // Quick text-based approval shortcuts while a permission card is pending (`y`, `n`, `always`)
    const pending = this.opts.bridge.getSnapshot().pendingApproval;
    if (pending) {
      const lower = text.toLowerCase();
      if (lower === "y" || lower === "yes" || lower === "/approve") {
        const allowOpt =
          pending.options.find((o) => o.kind === "allow_once" || o.kind.includes("allow")) ??
          pending.options[0];
        const res = this.opts.bridge.respondPermission(pending.approvalId, allowOpt?.optionId ?? null);
        await this.sendTextSafe(route.chatId, res.ok ? `✓ ${res.message}` : `⚠ ${res.message}`, {
          threadId: route.threadId,
          disableHtml: true,
        });
        return;
      }
      if (lower === "always" || lower === "/always") {
        const res = this.opts.bridge.approveAlways(pending.approvalId);
        await this.sendTextSafe(route.chatId, res.ok ? `✓ ${res.message}` : `⚠ ${res.message}`, {
          threadId: route.threadId,
          disableHtml: true,
        });
        return;
      }
      if (lower === "n" || lower === "no" || lower === "/deny") {
        const res = this.opts.bridge.respondPermission(pending.approvalId, null, "Denied via Telegram");
        await this.sendTextSafe(route.chatId, `✖ ${res.message}`, {
          threadId: route.threadId,
          disableHtml: true,
        });
        return;
      }
    }

    if (text.startsWith("/")) {
      await this.handleSlashCommand(route, text, senderUserId, update.update_id, msg.message_id);
      return;
    }

    // Detached prompt dispatch — returns IMMEDIATELY so polling stays live for permissions!
    this.enqueuePrompt(route, text, inboundAudio ? { audio: inboundAudio } : undefined);
  }

  private buildModelPoolMenu(
    route: TelegramRoute,
    ownerUserId?: string,
  ): { text: string; keyboard: Array<Array<{ text: string; callback_data: string }>> } {
    const snap = this.opts.bridge.getSnapshot();
    const models = snap.models;
    const gemini = models.filter((m) => m.modelId.toLowerCase().includes("gemini") || m.name.toLowerCase().includes("gemini"));
    const thirdParty = models.filter((m) => !gemini.includes(m));
    const groupId = `mp-${Date.now()}-${randomBytes(2).toString("hex")}`;

    // If only one pool exists (or <= 6 total models), skip straight to paginated model list
    if (gemini.length === 0 || thirdParty.length === 0 || models.length <= PAGE_SIZE) {
      return this.buildModelPageMenu(route, "all", 0, ownerUserId);
    }

    const gHeadroom =
      typeof snap.quota?.gemini?.fiveHour?.remainingPct === "number"
        ? ` · ${snap.quota.gemini.fiveHour.remainingPct}%`
        : "";
    const cHeadroom =
      typeof snap.quota?.thirdParty?.fiveHour?.remainingPct === "number"
        ? ` · ${snap.quota.thirdParty.fiveHour.remainingPct}%`
        : "";
    const keyboard: Array<Array<{ text: string; callback_data: string }>> = [
      [
        {
          text: `✨ Gemini Pool (${gemini.length})${gHeadroom}`,
          callback_data: this.callbackStore.register({
            action: "model_pool",
            payload: { pool: "gemini" },
            ownerUserId,
            chatId: route.chatId,
            threadId: route.threadId,
            groupId,
          }),
        },
      ],
      [
        {
          text: `◈ Claude / GPT Pool (${thirdParty.length})${cHeadroom}`,
          callback_data: this.callbackStore.register({
            action: "model_pool",
            payload: { pool: "third_party" },
            ownerUserId,
            chatId: route.chatId,
            threadId: route.threadId,
            groupId,
          }),
        },
      ],
      [
        {
          text: `📋 All Models (${models.length})`,
          callback_data: this.callbackStore.register({
            action: "model_pool",
            payload: { pool: "all" },
            ownerUserId,
            chatId: route.chatId,
            threadId: route.threadId,
            groupId,
          }),
        },
        {
          text: "✕ Close",
          callback_data: this.callbackStore.register({
            action: "menu_close",
            ownerUserId,
            chatId: route.chatId,
            threadId: route.threadId,
            groupId,
          }),
        },
      ],
    ];
    const warmWarn =
      snap.contextUsage.used >= 20_000 &&
      (snap.cacheWarmth.status === "warm" || snap.cacheWarmth.status === "expiring")
        ? `\n_⚠ Cache is ${snap.cacheWarmth.label} (${fmtTokens(snap.contextUsage.used)} ctx) — switching models resets cached prefix._`
        : "";
    return {
      text: `Active model: \`${snap.currentModelId || "default"}\`${warmWarn}\nSelect a model pool:`,
      keyboard,
    };
  }

  private buildModelPageMenu(
    route: TelegramRoute,
    pool: "all" | "gemini" | "third_party",
    page: number,
    ownerUserId?: string,
  ): { text: string; keyboard: Array<Array<{ text: string; callback_data: string }>> } {
    const snap = this.opts.bridge.getSnapshot();
    const isGemini = (m: { modelId: string; name: string }) =>
      m.modelId.toLowerCase().includes("gemini") || m.name.toLowerCase().includes("gemini");
    const filtered =
      pool === "gemini"
        ? snap.models.filter(isGemini)
        : pool === "third_party"
          ? snap.models.filter((m) => !isGemini(m))
          : snap.models;
    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    const safePage = Math.max(0, Math.min(page, totalPages - 1));
    const slice = filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);
    const groupId = `ml-${Date.now()}-${randomBytes(2).toString("hex")}`;

    const keyboard: Array<Array<{ text: string; callback_data: string }>> = slice.map((m) => [
      {
        text: `${m.modelId === snap.currentModelId ? "● " : ""}${m.name.slice(0, 42)}`,
        callback_data: this.callbackStore.register({
          action: "model_select",
          payload: { modelId: m.modelId },
          ownerUserId,
          chatId: route.chatId,
          threadId: route.threadId,
          groupId,
        }),
      },
    ]);

    const navRow: Array<{ text: string; callback_data: string }> = [];
    if (safePage > 0) {
      navRow.push({
        text: "◀ Prev",
        callback_data: this.callbackStore.register({
          action: "model_page",
          payload: { pool, page: safePage - 1 },
          ownerUserId,
          chatId: route.chatId,
          threadId: route.threadId,
          groupId,
        }),
      });
    }
    if (safePage + 1 < totalPages) {
      navRow.push({
        text: "Next ▶",
        callback_data: this.callbackStore.register({
          action: "model_page",
          payload: { pool, page: safePage + 1 },
          ownerUserId,
          chatId: route.chatId,
          threadId: route.threadId,
          groupId,
        }),
      });
    }
    if (pool !== "all") {
      navRow.push({
        text: "← Pools",
        callback_data: this.callbackStore.register({
          action: "model_pool",
          payload: { pool: "__root__" },
          ownerUserId,
          chatId: route.chatId,
          threadId: route.threadId,
          groupId,
        }),
      });
    }
    navRow.push({
      text: "✕ Close",
      callback_data: this.callbackStore.register({
        action: "menu_close",
        ownerUserId,
        chatId: route.chatId,
        threadId: route.threadId,
        groupId,
      }),
    });
    if (navRow.length > 0) keyboard.push(navRow);

    const poolLabel = pool === "gemini" ? "Gemini Pool" : pool === "third_party" ? "Claude/GPT Pool" : "All Models";
    const pageInfo = totalPages > 1 ? ` (page ${safePage + 1}/${totalPages})` : "";
    return {
      text: `Active model: \`${snap.currentModelId || "default"}\` · **${poolLabel}**${pageInfo}\nTap a model to switch:`,
      keyboard,
    };
  }

  private buildSessionsPageMenu(
    route: TelegramRoute,
    page: number,
    ownerUserId?: string,
  ): { text: string; keyboard: Array<Array<{ text: string; callback_data: string }>> } {
    const sessions = this.opts.bridge.getSnapshot().sessions;
    const totalPages = Math.max(1, Math.ceil(sessions.length / PAGE_SIZE));
    const safePage = Math.max(0, Math.min(page, totalPages - 1));
    const slice = sessions.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);
    const groupId = `sp-${Date.now()}-${randomBytes(2).toString("hex")}`;

    const keyboard: Array<Array<{ text: string; callback_data: string }>> = slice.map((s) => [
      {
        text: `${(s.title || s.sessionId.slice(0, 10)).slice(0, 34)} (${s.sessionId.slice(0, 6)})`,
        callback_data: this.callbackStore.register({
          action: "session_resume",
          payload: { sessionId: s.sessionId },
          ownerUserId,
          chatId: route.chatId,
          threadId: route.threadId,
          groupId,
        }),
      },
    ]);

    const navRow: Array<{ text: string; callback_data: string }> = [];
    if (safePage > 0) {
      navRow.push({
        text: "◀ Prev",
        callback_data: this.callbackStore.register({
          action: "sessions_page",
          payload: { page: safePage - 1 },
          ownerUserId,
          chatId: route.chatId,
          threadId: route.threadId,
          groupId,
        }),
      });
    }
    if (safePage + 1 < totalPages) {
      navRow.push({
        text: "Next ▶",
        callback_data: this.callbackStore.register({
          action: "sessions_page",
          payload: { page: safePage + 1 },
          ownerUserId,
          chatId: route.chatId,
          threadId: route.threadId,
          groupId,
        }),
      });
    }
    navRow.push({
      text: "✕ Close",
      callback_data: this.callbackStore.register({
        action: "menu_close",
        ownerUserId,
        chatId: route.chatId,
        threadId: route.threadId,
        groupId,
      }),
    });
    keyboard.push(navRow);

    const pageInfo = totalPages > 1 ? ` (page ${safePage + 1}/${totalPages})` : "";
    return {
      text: `**Recent Sessions**${pageInfo}\nTap a session to resume:`,
      keyboard,
    };
  }

  private buildStructuredChoiceKeyboard(
    route: TelegramRoute,
    spec: StructuredChoiceSpec,
    groupId: string,
    ownerUserId?: string,
    selectedIndices?: Set<number>,
  ): Array<Array<{ text: string; callback_data: string }>> {
    const keyboard: Array<Array<{ text: string; callback_data: string }>> = [];
    if (spec.mode === "multi") {
      const sel = selectedIndices ?? new Set<number>();
      spec.options.forEach((opt, idx) => {
        const mark = sel.has(idx) ? "☑" : "☐";
        keyboard.push([
          {
            text: `${mark} ${idx + 1}. ${opt.slice(0, 44)}`,
            callback_data: this.callbackStore.register({
              action: "choice_toggle",
              payload: { groupId, index: idx },
              ownerUserId,
              chatId: route.chatId,
              threadId: route.threadId,
              groupId,
              oneShot: false,
            }),
          },
        ]);
      });
      keyboard.push([
        {
          text: `✓ Submit (${sel.size})`,
          callback_data: this.callbackStore.register({
            action: "choice_submit",
            payload: { groupId },
            ownerUserId,
            chatId: route.chatId,
            threadId: route.threadId,
            groupId,
          }),
        },
        {
          text: "✏️ Other (type)",
          callback_data: this.callbackStore.register({
            action: "choice_other",
            payload: { groupId, question: spec.question ?? "choice" },
            ownerUserId,
            chatId: route.chatId,
            threadId: route.threadId,
            groupId,
          }),
        },
      ]);
      return keyboard;
    }

    // Single-select: 2 per row when short, else 1 per row + [✏️ Other]
    const buttons = spec.options.map((opt, idx) => ({
      text: `${idx + 1}. ${opt.slice(0, 36)}`,
      callback_data: this.callbackStore.register({
        action: "choice_select",
        payload: { choice: opt, index: idx, question: spec.question },
        ownerUserId,
        chatId: route.chatId,
        threadId: route.threadId,
        groupId,
      }),
    }));
    const allShort = buttons.every((b) => b.text.length <= 22);
    if (allShort) {
      for (let i = 0; i < buttons.length; i += 2) {
        keyboard.push(buttons.slice(i, i + 2));
      }
    } else {
      for (const b of buttons) keyboard.push([b]);
    }
    keyboard.push([
      {
        text: "✏️ Other (type answer)",
        callback_data: this.callbackStore.register({
          action: "choice_other",
          payload: { groupId, question: spec.question ?? "choice" },
          ownerUserId,
          chatId: route.chatId,
          threadId: route.threadId,
          groupId,
        }),
      },
    ]);
    return keyboard;
  }

  private async handleSlashCommand(
    route: TelegramRoute,
    raw: string,
    senderUserId?: string,
    updateId?: number,
    sourceMessageId?: number,
  ): Promise<void> {
    const { chatId, threadId } = route;
    const threadOpt = threadId !== undefined ? { threadId } : {};
    const [cmdToken, ...rest] = raw.split(/\s+/);
    const cmd = cmdToken.toLowerCase().split("@")[0];
    const arg = rest.join(" ").trim();

    if (cmd === "/start" && isOnboardingActive()) {
      const skipToken = this.callbackStore.register({
        action: "hatch_skip",
        payload: { hatchId: "" },
        ownerUserId: senderUserId,
        chatId,
        threadId,
        groupId: `onboard-start-${Date.now()}`,
        oneShot: true,
      });
      await this.sendTextSafe(
        chatId,
        buildFirstBreathGreeting({ profile: getActiveProfile() }),
        {
          ...threadOpt,
          reply_markup: {
            inline_keyboard: [[{ text: "✕ Skip onboarding", callback_data: skipToken }]],
          },
        },
      );
      return;
    }

    if (cmd === "/start" || cmd === "/help") {
      await this.sendTextSafe(
        chatId,
        [
          "🚀 **Aeolus First-Party Telegram Gateway**",
          "",
          "**Session & Context**",
          "- `/status` · `/quota` · `/usage` · `/context`",
          "- `/compress [focus]` (`/compact`) — compact context",
          "- `/sessions` · `/resume <id>` · `/new` (`/reset`) · `/branch` (`/fork`)",
          "- `/retry` — re-run last prompt · `/title [name]` · `/btw <q>`",
          "",
          "**Models, Safety & Approvals**",
          "- `/model [name]` · `/mode [name]` · `/effort [low|medium|high|xhigh]` · `/pivot [model]`",
          "- `/yolo [on|off|status]` — private-DM auto-approval (hard-deny stays ON)",
          "- `/verbose [off|compact|normal|verbose|log]`",
          "- `/approvals [status|clear]` · `/approve` · `/always` · `/deny`",
          "- `/stop` (`/cancel`) · `/pause` / `/unpause` (ESTOP)",
          "",
          "**Companion, Presence & Embodiment**",
          "- `/onboard` · `/presence` · `/briefing [--card]` · `/remind <when task>`",
          "- `/voice [mode]` · `/sprite [on|off|test]` · `/embody [brief|status]` · `/world [list|use|location]` · `/imagine <brief>`",
          "- `/journal` · `/people` · `/recall [query]` · `/project` · `/connect` · `/tools` · `/mcp`",
          "",
          "**Autonomy, Fleet & Code**",
          "- `/goal [objective|status|clear]` · `/loop [interval prompt|status|stop]` · `/mission`",
          "- `/flow` · `/fleet` · `/spawn` · `/council <q>` · `/swarm` · `/workflow` · `/watch`",
          "- `/plan [task]` · `/artifact [name]` · `/sendfile <path>` · `/diff` · `/pr` · `/ci` · `/lsp`",
          "- `/verify [cmd]` · `/review [focus]` · `/rollback [list|<id>]`",
          "- `/memory [show|timeline|digest|dream|undo]` · `/remember <fact>` · `/pack`",
          "- `/skills [list|audit|lint]` · `/skill [catalog|pack|install|rm]` · `/kanban [list|add|done]` · `/insights`",
          "",
          "**Cockpit & Daemon Ops**",
          "- `/web` — Mobile Web PWA (60s HTTPS ticket) · `/doctor`",
          "- `/restart` · `/update` (DM only) · `/version` · `/whoami`",
          "",
          "_Send any plain message to prompt Antigravity directly._",
        ].join("\n"),
        threadOpt,
      );
      return;
    }

    if (cmd === "/web" || cmd === "/ui" || cmd === "/pwa") {
      const publicUrl = this.opts.getPublicWebUrl?.() ?? null;
      if (!publicUrl) {
        await this.sendTextSafe(
          chatId,
          "⚠️ **Cellular Mobile Web URL is not active yet.**\nStart with `aeolus daemon install` or `aeolus remote --telegram --tunnel auto`.",
          threadOpt,
        );
        return;
      }
      const isHttps = publicUrl.startsWith("https://");
      const isTicket = publicUrl.includes("?ticket=");
      await this.sendTextSafe(
        chatId,
        isHttps
          ? isTicket
            ? "**Antigravity Mobile Web Companion (Cellular HTTPS)**\nTap below within 60s to sign in (single-use ticket — master token is never sent to Telegram):"
            : "**Antigravity Mobile Web Companion (Cellular HTTPS)**\nTap below on your iPhone (works over 5G/LTE anywhere — Add to Home Screen in Safari):"
          : `**Antigravity Mobile Web Companion**\n${publicUrl}`,
        isHttps
          ? {
              ...threadOpt,
              reply_markup: {
                inline_keyboard: [[{ text: "🌐 Open Antigravity Mobile Cockpit", url: publicUrl }]],
              },
            }
          : threadOpt,
      );
      return;
    }

    if (cmd === "/approve" || cmd === "/always" || cmd === "/deny") {
      await this.sendTextSafe(chatId, "No pending tool permission right now.", {
        ...threadOpt,
        disableHtml: true,
      });
      return;
    }

    if (cmd === "/status") {
      let snap = this.opts.bridge.getSnapshot();
      const quotaStale =
        !snap.quota ||
        Boolean(snap.quota.error) ||
        Date.now() - snap.quota.fetchedAt > 60_000;
      const quota = quotaStale ? await this.opts.bridge.refreshQuota() : snap.quota;
      if (quotaStale) {
        snap = this.opts.bridge.getSnapshot();
      }
      const webUrl = this.opts.getPublicWebUrl?.();
      const boundSid = this.routeSessions.get(route.key) ?? snap.sessionId;
      const ctxPct =
        snap.contextUsage.size > 0
          ? `${Math.min(100, Math.round((snap.contextUsage.used / snap.contextUsage.size) * 100))}%`
          : "0%";
      const ctxText =
        snap.contextUsage.size > 0
          ? `${fmtTokens(snap.contextUsage.used)} / ${fmtTokens(snap.contextUsage.size)} (${ctxPct})`
          : "n/a";
      const hitStr =
        typeof snap.cacheWarmth.hitRatePct === "number"
          ? ` ◎${Math.round(snap.cacheWarmth.hitRatePct)}%`
          : "";
      const quotaLines =
        quota && !quota.error && (quota.gemini || quota.thirdParty)
          ? [
              `> Quota (Gemini): 5h \`${formatBucketSummary(quota.gemini?.fiveHour)}\` · wk \`${formatBucketSummary(quota.gemini?.weekly)}\``,
              `> Quota (Claude/GPT): 5h \`${formatBucketSummary(quota.thirdParty?.fiveHour)}\` · wk \`${formatBucketSummary(quota.thirdParty?.weekly)}\``,
            ]
          : [
              `> Quota: \`${quota?.error ? `unavailable (${quota.error})` : "unavailable"}\``,
            ];
      const lines = [
        "**Antigravity Status**",
        `> Route: \`${route.key}\` · Session: \`${boundSid?.slice(0, 10) ?? "none"}\` · ${snap.sessionTitle}`,
        `> Model: \`${snap.currentModelId || "default"}\` · Mode: \`${snap.currentModeId}\` · Effort: \`${snap.currentEffort}\` · Verbose: \`${this.toolVerbosity}\``,
        `> Context: \`${ctxText}\` · Cache: \`${snap.cacheWarmth.label}${hitStr}\``,
        ...quotaLines,
        `> State: \`${snap.activity}\` — ${snap.statusNote}`,
        `> Queue: \`${this.promptQueue.length}\` · Approval: \`${snap.pendingApproval ? snap.pendingApproval.title : "none"}\``,
        `> ESTOP: ${snap.paused ? "**PAUSED**" : "normal"} · YOLO: ${snap.yolo ? "**ON**" : "off"} · Tunnel: ${webUrl ? "**online** (`/web`)" : "off"}`,
        ...(snap.proactive?.configured
          ? [
              `> Presence: ${snap.proactive.enabled ? "**ON**" : "off"} (\`${snap.proactive.mode}\` · ${snap.proactive.deliveredToday}/${snap.proactive.maxPerDay} today · quiet \`${snap.proactive.quietHours ? `${snap.proactive.quietHours.start}-${snap.proactive.quietHours.end}` : "off"}\`)`,
            ]
          : []),
        `> Workspace: \`${snap.cwd}\``,
      ];
      const coldCheck =
        typeof this.opts.bridge.shouldSuggestColdCacheCompact === "function"
          ? this.opts.bridge.shouldSuggestColdCacheCompact()
          : null;
      const coldCompactReady = Boolean(coldCheck?.cold && coldCheck.overSoftPin);
      const statusGroup = `st-${Date.now()}-${randomBytes(2).toString("hex")}`;
      const statusButtons = [
        [
          {
            text: coldCompactReady ? "🗜 Compact now — cache is cold" : "🗜 Compact",
            callback_data: this.callbackStore.register({
              action: "status_action",
              payload: { op: "compact" },
              ownerUserId: senderUserId,
              chatId,
              threadId,
              groupId: statusGroup,
            }),
          },
          {
            text: "⚡ Pivot",
            callback_data: this.callbackStore.register({
              action: "status_action",
              payload: { op: "pivot" },
              ownerUserId: senderUserId,
              chatId,
              threadId,
              groupId: statusGroup,
            }),
          },
        ],
        [
          {
            text: "✨ New",
            callback_data: this.callbackStore.register({
              action: "status_action",
              payload: { op: "new" },
              ownerUserId: senderUserId,
              chatId,
              threadId,
              groupId: statusGroup,
            }),
          },
          {
            text: snap.paused ? "▶ Resume" : "🛑 ESTOP",
            callback_data: this.callbackStore.register({
              action: "status_action",
              payload: { op: snap.paused ? "unpause" : "pause" },
              ownerUserId: senderUserId,
              chatId,
              threadId,
              groupId: statusGroup,
            }),
          },
        ],
      ];
      await this.sendTextSafe(chatId, lines.join("\n"), {
        ...threadOpt,
        reply_markup: { inline_keyboard: statusButtons },
      });
      return;
    }

    if (cmd === "/work") {
      const dir = this.getProfileDir();
      const sub = (arg.trim().split(/\s+/)[0] ?? "status").toLowerCase();
      const isReadOnly = !sub || sub === "status" || sub === "list" || sub === "help" || sub === "inspect";
      if (!isReadOnly && !route.isPrivate) {
        await this.sendTextSafe(
          chatId,
          "🔒 Modifying Work items is restricted to a private DM.",
          threadOpt,
        );
        return;
      }
      const outcome = applyWorkCommand(arg, {
        actorOwner: "local",
        owner: "local",
        surface: "telegram",
        dir,
      });
      const reply_markup =
        isReadOnly && route.isPrivate
          ? this.buildWorkInlineKeyboard(outcome.snapshot, route, senderUserId)
          : undefined;
      await this.sendTextSafe(chatId, this.scrub(outcome.message), {
        ...threadOpt,
        reply_markup,
      });
      return;
    }

    if (cmd === "/quota" || cmd === "/usage") {
      if (cmd === "/quota" && arg.trim()) {
        const dir = this.getProfileDir();
        const sub = (arg.trim().split(/\s+/)[0] ?? "").toLowerCase();
        // Preview includes profile-local schedule names, so only status/help are safe in a group.
        const isReadOnly = sub === "status" || sub === "help";
        if (!isReadOnly && !route.isPrivate) {
          await this.sendTextSafe(
            chatId,
            "🔒 Quota previews and settings changes are restricted to a private DM.",
            threadOpt,
          );
          return;
        }
        const snap = this.opts.bridge.getSnapshot();
        const outcome = applyQuotaAutopilotCommand(arg, { dir, quota: snap.quota, modelId: snap.currentModelId, profile: getActiveProfile() });
        await this.sendTextSafe(chatId, this.scrub(outcome.message), threadOpt);
        return;
      }
      const quota = await this.opts.bridge.refreshQuota();
      const snap = this.opts.bridge.getSnapshot();
      if (!quota || quota.error) {
        await this.sendTextSafe(
          chatId,
          `Quota unavailable: ${quota?.error ?? "run agy acp --login"}`,
          { ...threadOpt, disableHtml: true },
        );
        return;
      }
      const lines = [
        "**First-Party Quota & Usage**",
        `> Gemini — 5h: \`${formatBucketSummary(quota.gemini?.fiveHour)}\` · Weekly: \`${formatBucketSummary(quota.gemini?.weekly)}\``,
        `> Claude/GPT — 5h: \`${formatBucketSummary(quota.thirdParty?.fiveHour)}\` · Weekly: \`${formatBucketSummary(quota.thirdParty?.weekly)}\``,
      ];
      if (cmd === "/quota") {
        lines.push("_Autopilot controls: `/quota status`, `/quota floor <pct>`, `/quota autopivot on|off`_");
      }
      if (cmd === "/usage") {
        const ctxPct =
          snap.contextUsage.size > 0
            ? `${Math.min(100, Math.round((snap.contextUsage.used / snap.contextUsage.size) * 100))}%`
            : "n/a";
        const hitStr =
          typeof snap.cacheWarmth.hitRatePct === "number"
            ? ` ◎${Math.round(snap.cacheWarmth.hitRatePct)}%`
            : "";
        lines.push(
          `> Context: \`${snap.contextUsage.size > 0 ? `${fmtTokens(snap.contextUsage.used)} / ${fmtTokens(snap.contextUsage.size)} (${ctxPct})` : "n/a"}\` · Cache: \`${snap.cacheWarmth.label}${hitStr}\``,
        );
      }
      await this.sendTextSafe(chatId, lines.join("\n"), threadOpt);
      return;
    }

    if (cmd === "/context") {
      await this.sendTextSafe(chatId, formatContextSummary(this.opts.bridge.getSnapshot()), threadOpt);
      return;
    }

    if (cmd === "/compress" || cmd === "/compact") {
      const compactCmd = arg ? `/compact ${arg}` : "/compact";
      await this.sendTextSafe(
        chatId,
        arg ? `🗜 Compacting context (focus: \`${arg}\`)…` : "🗜 Compacting session context…",
        threadOpt,
      );
      this.enqueuePrompt(route, compactCmd, { recordForRetry: false });
      return;
    }

    if (cmd === "/model") {
      if (arg) {
        const res = await this.opts.bridge.setModel(arg);
        await this.sendTextSafe(chatId, res.ok ? `✓ ${res.message}` : `⚠ ${res.message}`, {
          ...threadOpt,
          disableHtml: true,
        });
        return;
      }
      const menu = this.buildModelPoolMenu(route, senderUserId);
      await this.sendTextSafe(
        chatId,
        menu.text,
        menu.keyboard.length > 0
          ? { ...threadOpt, reply_markup: { inline_keyboard: menu.keyboard } }
          : threadOpt,
      );
      return;
    }

    if (cmd === "/mode") {
      if (arg) {
        const res = await this.opts.bridge.setMode(arg);
        await this.sendTextSafe(chatId, res.ok ? `✓ ${res.message}` : `⚠ ${res.message}`, {
          ...threadOpt,
          disableHtml: true,
        });
        return;
      }
      const snap = this.opts.bridge.getSnapshot();
      const modes =
        snap.modes.length > 0
          ? snap.modes
          : [
              { id: "default", name: "Default" },
              { id: "accept-edits", name: "Accept Edits" },
              { id: "auto", name: "Auto" },
              { id: "plan", name: "Plan" },
            ];
      const groupId = `mdm-${Date.now()}-${randomBytes(2).toString("hex")}`;
      const keyboard = modes.map((m) => [
        {
          text: `${m.id === snap.currentModeId ? "● " : ""}${m.name} (${m.id})`,
          callback_data: this.callbackStore.register({
            action: "mode_select",
            payload: { modeId: m.id },
            ownerUserId: senderUserId,
            chatId,
            threadId,
            groupId,
          }),
        },
      ]);
      await this.sendTextSafe(chatId, `Active execution mode: \`${snap.currentModeId}\`\nTap a mode:`, {
        ...threadOpt,
        reply_markup: { inline_keyboard: keyboard },
      });
      return;
    }

    if (cmd === "/artifact" || cmd === "/artifacts") {
      const snap = this.opts.bridge.getSnapshot();
      const sid = this.routeSessions.get(route.key) ?? snap.sessionId;
      const list = listSessionArtifacts(sid);
      if (list.length === 0) {
        await this.sendTextSafe(
          chatId,
          sid
            ? `No markdown artifacts found yet for session \`${sid.slice(0, 10)}\`.`
            : "No active session yet — start a conversation first.",
          threadOpt,
        );
        return;
      }
      if (!arg && list.length > 1) {
        const groupId = `art-list-${Date.now()}-${randomBytes(2).toString("hex")}`;
        const rows = list.slice(0, 8).map((art) => [
          {
            text: `${art.status === "approved" ? "✔ " : art.commentCount > 0 ? `💬${art.commentCount} ` : "📄 "}${art.name} (${art.lineCount}L)`,
            callback_data: this.callbackStore.register({
              action: "artifact_open",
              payload: { name: art.name, sessionId: sid },
              ownerUserId: senderUserId,
              chatId,
              threadId,
              groupId,
            }),
          },
        ]);
        const summaryLines = list
          .slice(0, 8)
          .map(
            (a) =>
              `- \`${a.name}\` — ${a.title} (**${a.status}**, ${a.lineCount}L${a.commentCount > 0 ? `, 💬${a.commentCount}` : ""})`,
          );
        await this.sendTextSafe(
          chatId,
          `**Session Artifacts (${list.length})**\n${summaryLines.join("\n")}\n\nTap an artifact to inspect, comment, or approve:`,
          {
            ...threadOpt,
            reply_markup: { inline_keyboard: rows },
          },
        );
        return;
      }
      const targetName = arg || list[0]!.name;
      const doc = readSessionArtifact(sid, targetName);
      if (!doc) {
        await this.sendTextSafe(chatId, `Artifact \`${targetName}\` not found in this session.`, threadOpt);
        return;
      }
      await this.deliverFullArtifact(route, doc, sid ?? "", senderUserId);
      return;
    }

    if (cmd === "/sendfile" || cmd === "/file" || cmd === "/download") {
      if (!arg) {
        await this.sendTextSafe(
          chatId,
          "Usage: `/sendfile <path-or-artifact-name>`\nExample: `/sendfile README.md` or `/sendfile hermes_openclaw_vs_aeolus_audit.md`",
          threadOpt,
        );
        return;
      }
      const res = await this.sendSafeFileToChat(route, arg);
      if (!res.ok) {
        await this.sendTextSafe(chatId, `⚠ ${res.error}`, { ...threadOpt, disableHtml: true });
      }
      return;
    }

    if (cmd === "/pr") {
      const snap = this.opts.bridge.getSnapshot();
      const parts = arg.split(/\s+/).filter(Boolean);
      const sub = (parts[0] ?? "list").toLowerCase();
      if (sub === "create" || sub === "new") {
        this.enqueuePrompt(route, buildPrCreatePrompt(parts.slice(1).join(" ")));
        return;
      }
      if (sub === "review" && parts[1]) {
        this.enqueuePrompt(route, buildPrReviewPrompt(parts[1], parts.slice(2).join(" ")));
        return;
      }
      const res = await listOpenPullRequests(snap.cwd);
      await this.sendTextSafe(
        chatId,
        res.ok ? formatPrListSummary(res.prs) : `⚠ \`gh pr list\` failed: ${res.error}`,
        threadOpt,
      );
      return;
    }

    if (cmd === "/ci") {
      const snap = this.opts.bridge.getSnapshot();
      const sub = arg.trim().toLowerCase() || "status";
      const res = await getPrChecksStatus(snap.cwd);
      if (sub === "fix") {
        if (res.ok && res.failing.length === 0 && res.checks.length > 0) {
          await this.sendTextSafe(chatId, "✅ All CI checks are already passing.", threadOpt);
          return;
        }
        this.enqueuePrompt(route, buildCiFixPrompt(res.failing, res.raw));
        return;
      }
      await this.sendTextSafe(
        chatId,
        res.error && !res.raw ? `⚠ \`gh pr checks\` failed: ${res.error}` : formatCiChecksSummary(res.checks, res.raw),
        threadOpt,
      );
      return;
    }

    if (cmd === "/lsp") {
      const snap = this.opts.bridge.getSnapshot();
      const report = await runLspDiagnostics(snap.cwd, arg || undefined);
      await this.sendTextSafe(chatId, formatLspReport(report), threadOpt);
      return;
    }

    if (cmd === "/memsearch") {
      if (!arg) {
        await this.sendTextSafe(chatId, "Usage: `/memsearch <query>`", threadOpt);
        return;
      }
      const snap = this.opts.bridge.getSnapshot();
      const hits = searchSemanticMemory(arg, { cwd: snap.cwd, limit: 6 });
      await this.sendTextSafe(
        chatId,
        hits.length === 0
          ? `No semantic memory matches for \`${arg}\`.`
          : [
              `**Semantic Memory (${hits.length})**`,
              ...hits.map((h) => `- \`${h.source}\` (${h.score}): ${h.snippet}`),
            ].join("\n"),
        threadOpt,
      );
      return;
    }

    if (cmd === "/effort") {
      if (arg) {
        const res = await this.opts.bridge.setEffort(arg);
        await this.sendTextSafe(chatId, res.ok ? `✓ ${res.message}` : `⚠ ${res.message}`, {
          ...threadOpt,
          disableHtml: true,
        });
        return;
      }
      const snap = this.opts.bridge.getSnapshot();
      const curEffort = (snap.currentEffort || "high").toLowerCase();
      const levels = [
        { id: "low", label: "Low (fast)" },
        { id: "medium", label: "Medium (balanced)" },
        { id: "high", label: "High (deep)" },
        { id: "xhigh", label: "Extra / xhigh (max)" },
      ];
      const groupId = `eff-${Date.now()}-${randomBytes(2).toString("hex")}`;
      const keyboard = levels.map((lvl) => [
        {
          text: `${lvl.id === curEffort ? "● " : ""}${lvl.label}`,
          callback_data: this.callbackStore.register({
            action: "effort_select",
            payload: { effort: lvl.id },
            ownerUserId: senderUserId,
            chatId,
            threadId,
            groupId,
          }),
        },
      ]);
      await this.sendTextSafe(
        chatId,
        `Active thinking level: \`${snap.currentEffort}\`\nTap a thinking effort level (or run \`/effort low|medium|high|xhigh\`):`,
        {
          ...threadOpt,
          reply_markup: { inline_keyboard: keyboard },
        },
      );
      return;
    }

    if (cmd === "/yolo") {
      if (!route.isPrivate) {
        await this.sendTextSafe(
          chatId,
          "🛡 `/yolo` is restricted to private DM chats (refused in shared groups/threads).",
          threadOpt,
        );
        return;
      }
      const sub = arg.toLowerCase();
      if (sub === "status") {
        const snap = this.opts.bridge.getSnapshot();
        const persistNote = this.privateDmYoloPreferred
          ? " · persisted ON for private DMs across restarts"
          : "";
        await this.sendTextSafe(
          chatId,
          snap.yolo
            ? `⚡ **YOLO mode is ON**${persistNote} (hard-deny floor, user denyRules, promptvars & ESTOP remain enforced). Run \`/yolo off\` to restore interactive approvals.`
            : "🛡 **YOLO mode is OFF** (interactive tool approvals active). Run `/yolo` or `/yolo on` to enable (persists for private DMs).",
          threadOpt,
        );
        return;
      }
      const res =
        sub === "on" || sub === "enable" || sub === "true" || sub === "1" || sub === "always"
          ? this.opts.bridge.setYolo(true)
          : sub === "off" || sub === "disable" || sub === "false" || sub === "0"
            ? this.opts.bridge.setYolo(false)
            : sub === ""
              ? this.opts.bridge.toggleYolo()
              : null;
      if (!res) {
        await this.sendTextSafe(
          chatId,
          "Usage: `/yolo` (toggle), `/yolo on`, `/yolo off`, or `/yolo status`",
          threadOpt,
        );
        return;
      }
      if (res.ok) {
        this.privateDmYoloPreferred = res.yolo;
        try {
          this.opts.onPrivateDmYoloChange?.(res.yolo);
        } catch {
          // non-fatal persistence warning
        }
      }
      await this.sendTextSafe(
        chatId,
        res.ok
          ? res.yolo
            ? `⚡ **${res.message}** _(persisted for private DMs across restarts)_`
            : `🛡 ${res.message}`
          : `⚠ ${res.message}`,
        threadOpt,
      );
      return;
    }

    if (cmd === "/verbose") {
      const candidate = arg.toLowerCase() as ToolVerbosityMode;
      if (arg) {
        if ((VALID_VERBOSITY_MODES as readonly string[]).includes(candidate)) {
          this.toolVerbosity = candidate;
          await this.sendTextSafe(
            chatId,
            candidate === "log"
              ? `✓ Tool verbosity set to \`log\` (silent chat; redacted audit trail → \`${this.toolLogPath}\`)`
              : `✓ Tool verbosity set to \`${candidate}\``,
            threadOpt,
          );
          return;
        }
        await this.sendTextSafe(
          chatId,
          `⚠ Unknown verbosity mode \`${arg}\`. Valid: \`off\`, \`compact\`, \`normal\`, \`verbose\`, \`log\`.`,
          threadOpt,
        );
        return;
      }
      const groupId = `vb-${Date.now()}-${randomBytes(2).toString("hex")}`;
      const keyboard = VALID_VERBOSITY_MODES.map((m) => [
        {
          text: `${m === this.toolVerbosity ? "● " : ""}${m}`,
          callback_data: this.callbackStore.register({
            action: "verbose_select",
            payload: { mode: m },
            ownerUserId: senderUserId,
            chatId,
            threadId,
            groupId,
          }),
        },
      ]);
      await this.sendTextSafe(
        chatId,
        `Active tool verbosity: \`${this.toolVerbosity}\`\nChoose progress display level:`,
        { ...threadOpt, reply_markup: { inline_keyboard: keyboard } },
      );
      return;
    }

    if (cmd === "/pivot") {
      const res = await this.opts.bridge.pivotModel(arg || undefined);
      await this.sendTextSafe(chatId, res.ok ? `⇄ ${res.message}` : `⚠ ${res.message}`, {
        ...threadOpt,
        disableHtml: true,
      });
      return;
    }

    if (cmd === "/sessions") {
      const sessions = await this.opts.bridge.refreshSessions();
      if (sessions.length === 0) {
        await this.sendTextSafe(chatId, "No saved sessions found.", { ...threadOpt, disableHtml: true });
        return;
      }
      const menu = this.buildSessionsPageMenu(route, 0, senderUserId);
      await this.sendTextSafe(chatId, menu.text, {
        ...threadOpt,
        reply_markup: { inline_keyboard: menu.keyboard },
      });
      return;
    }

    if (cmd === "/resume") {
      if (!arg) {
        await this.sendTextSafe(chatId, "Usage: /resume <session-id-prefix>", {
          ...threadOpt,
          disableHtml: true,
        });
        return;
      }
      const res = await this.opts.bridge.resumeSession(arg);
      if (res.ok) {
        const sid = this.opts.bridge.getSnapshot().sessionId;
        if (sid) this.setRouteSession(route.key, sid);
      }
      await this.sendTextSafe(chatId, res.ok ? `✓ ${res.message}` : `⚠ ${res.message}`, {
        ...threadOpt,
        disableHtml: true,
      });
      return;
    }

    if (cmd === "/new" || cmd === "/reset") {
      this.promptQueue = this.promptQueue.filter((q) => q.route.key !== route.key);
      const res = await this.opts.bridge.newSession();
      if (res.ok) {
        const sid = this.opts.bridge.getSnapshot().sessionId;
        if (sid) this.setRouteSession(route.key, sid);
      }
      await this.sendTextSafe(chatId, `✦ ${res.message}`, { ...threadOpt, disableHtml: true });
      return;
    }

    if (cmd === "/stop" || cmd === "/cancel") {
      const dropped = this.promptQueue.length;
      const stoppedLoop = this.cancelActiveLoop();
      this.activeGoalRouteKey = null;
      this.promptQueue = [];
      this.opts.bridge.cancelTurn();
      this.stopTyping();
      await this.retireProgressBubble(chatId);
      const extras: string[] = [];
      if (dropped > 0) extras.push(`cleared ${dropped} queued prompt(s)`);
      if (stoppedLoop) extras.push("stopped active /loop");
      await this.sendTextSafe(
        chatId,
        extras.length > 0
          ? `⏹ Cancelled active turn (${extras.join(", ")}).`
          : "⏹ Cancelled active turn.",
        { ...threadOpt, disableHtml: true },
      );
      return;
    }

    if (cmd === "/pause") {
      this.promptQueue = [];
      this.cancelActiveLoop();
      this.stopTyping();
      await this.retireProgressBubble(chatId);
      this.opts.bridge.setPaused(true, "Paused from Telegram /pause");
      await this.sendTextSafe(
        chatId,
        "🛑 **ESTOP ACTIVE** — automated tool approvals, YOLO & prompts blocked. Send `/unpause` to resume.",
        threadOpt,
      );
      return;
    }

    if (cmd === "/unpause") {
      this.opts.bridge.setPaused(false, "Resumed from Telegram /unpause");
      await this.sendTextSafe(chatId, "▶ **ESTOP cleared** — Antigravity resumed.", threadOpt);
      return;
    }

    if (cmd === "/branch" || cmd === "/fork") {
      const res = await this.opts.bridge.forkSession();
      if (res.ok && res.sessionId) {
        this.setRouteSession(route.key, res.sessionId);
      }
      await this.sendTextSafe(chatId, res.ok ? `🌿 ${res.message}` : `⚠ ${res.message}`, {
        ...threadOpt,
        disableHtml: true,
      });
      return;
    }

    if (cmd === "/retry") {
      const lastPrompt = this.lastPromptByRoute.get(route.key);
      if (!lastPrompt) {
        await this.sendTextSafe(chatId, "No previous prompt recorded for this chat yet.", {
          ...threadOpt,
          disableHtml: true,
        });
        return;
      }
      await this.sendTextSafe(chatId, `↻ Retrying: \`${lastPrompt.slice(0, 120)}${lastPrompt.length > 120 ? "…" : ""}\``, threadOpt);
      this.enqueuePrompt(route, lastPrompt, { recordForRetry: false });
      return;
    }

    if (cmd === "/title") {
      if (!arg) {
        const snap = this.opts.bridge.getSnapshot();
        await this.sendTextSafe(chatId, `Session title: **${snap.sessionTitle}**\nRename with \`/title <new name>\`.`, threadOpt);
        return;
      }
      const nextTitle = this.opts.bridge.setSessionTitle(arg);
      await this.sendTextSafe(chatId, `✓ Session title set to **${nextTitle}**.`, threadOpt);
      return;
    }

    if (cmd === "/btw") {
      if (!arg) {
        await this.sendTextSafe(chatId, "Usage: `/btw <ephemeral side question>` (never pollutes main chat history).", threadOpt);
        return;
      }
      const snap = this.opts.bridge.getSnapshot();
      const recentContext = snap.messages
        .slice(-4)
        .map((m) => `${m.role}: ${m.content.slice(0, 260)}`)
        .join("\n");
      const runner = this.opts.runBtw ?? runColdBtwQuestion;
      const res = await runner(arg, recentContext);
      await this.sendTextSafe(
        chatId,
        res.ok ? `💭 **BTW**\n${this.scrub(res.answer)}` : `⚠ ${this.scrub(res.answer)}`,
        threadOpt,
      );
      return;
    }

    if (cmd === "/goal") {
      const parsed = parseGoalArgs(arg);
      if (parsed.subcommand === "status" || (!arg && parsed.subcommand === "start")) {
        const current = loadGoalContract(this.opts.goalsPath);
        if (!current) {
          await this.sendTextSafe(
            chatId,
            "No active `/goal` contract.\nSet one with `/goal <objective> [--verify \"cmd\"] [--freeze file1,file2] [--max 8]`.",
            threadOpt,
          );
          return;
        }
        await this.sendTextSafe(
          chatId,
          [
            `🎯 **Active Goal** (\`${current.status}\` · iter \`${current.iterations}/${current.maxIterations}\`)`,
            `> Objective: ${current.objective}`,
            current.verifyCmd ? `> Verify gate: \`${current.verifyCmd}\`` : "",
            current.frozenFiles.length > 0 ? `> Frozen files: \`${current.frozenFiles.length}\`` : "",
            "",
            "_Use `/goal clear` to remove it._",
          ]
            .filter(Boolean)
            .join("\n"),
          threadOpt,
        );
        return;
      }
      if (parsed.subcommand === "stop" || parsed.subcommand === "clear") {
        this.activeGoalRouteKey = null;
        saveGoalContract(null, this.opts.goalsPath);
        await this.sendTextSafe(chatId, "🎯 Cleared active `/goal` contract.", threadOpt);
        return;
      }
      const snap = this.opts.bridge.getSnapshot();
      const contract = createGoalContract(snap.cwd, parsed);
      saveGoalContract(contract, this.opts.goalsPath);
      this.activeGoalRouteKey = route.key;
      await this.sendTextSafe(
        chatId,
        `🎯 **Goal started** (max \`${contract.maxIterations}\` iters${contract.verifyCmd ? ` · verify \`${contract.verifyCmd}\`` : ""}):\n${contract.objective}`,
        threadOpt,
      );
      this.enqueuePrompt(route, buildGoalPrompt(contract), { recordForRetry: true });
      return;
    }

    if (cmd === "/loop") {
      const sub = arg.toLowerCase();
      if (!arg || sub === "status") {
        if (!this.activeLoop) {
          await this.sendTextSafe(
            chatId,
            "No active `/loop`.\nStart one with `/loop 5m check build status` (or `/loop stop`).",
            threadOpt,
          );
          return;
        }
        const st = this.activeLoop.state;
        await this.sendTextSafe(
          chatId,
          [
            `🔁 **Active Loop** (\`${st.status}\` · tick \`${st.tick}/${st.maxTicks}\`)`,
            `> Base interval: \`${Math.round(st.baseDelayMs / 1000)}s\` (max \`${Math.round(st.maxDelayMs / 1000)}s\`)`,
            `> Prompt: ${st.prompt}`,
            "",
            "_Send `/loop stop` to cancel._",
          ].join("\n"),
          threadOpt,
        );
        return;
      }
      if (sub === "stop" || sub === "cancel" || sub === "off") {
        const stopped = this.cancelActiveLoop();
        await this.sendTextSafe(
          chatId,
          stopped ? "⏹ Stopped active `/loop`." : "No active `/loop` is running.",
          threadOpt,
        );
        return;
      }
      if (this.opts.bridge.getSnapshot().paused) {
        await this.sendTextSafe(chatId, "⚠ Cannot start `/loop` while ESTOP `/pause` is active.", threadOpt);
        return;
      }
      const parsed = parseLoopArgs(arg);
      if (parsed.subcommand !== "start" || !parsed.prompt) {
        await this.sendTextSafe(
          chatId,
          "Usage: `/loop [5m] <prompt> [--max 20]` · `/loop status` · `/loop stop`",
          threadOpt,
        );
        return;
      }
      this.cancelActiveLoop();
      const state = createLoopState(parsed);
      this.activeLoop = { state, route, timer: null };
      await this.sendTextSafe(
        chatId,
        `🔁 **Loop started** (interval \`${Math.round(state.baseDelayMs / 1000)}s\` · max \`${state.maxTicks}\` ticks · sentinel \`${state.sentinel}\`):\n${state.prompt}`,
        threadOpt,
      );
      this.enqueuePrompt(route, buildLoopTickPrompt(state), { isLoopTick: true });
      return;
    }

    if (cmd === "/imagine") {
      if (!arg) {
        await this.sendTextSafe(
          chatId,
          "🎨 Usage: `/imagine <prompt> [--provider native|openai|fal]`\nDefaults to zero-key native `agy` Nano Banana (`image-generator`).",
          threadOpt,
        );
        return;
      }
      const built = buildImaginePrompt(arg);
      await this.sendTextSafe(
        chatId,
        built.provider === "native"
          ? "🎨 Generating image via native `agy` Nano Banana…"
          : `🎨 Generating image via \`${built.provider}\`…`,
        threadOpt,
      );
      this.enqueuePrompt(route, built.prompt, { recordForRetry: true });
      return;
    }

    if (cmd === "/swarm") {
      const prompt = arg
        ? `Coordinate a native Antigravity /swarm for: ${arg}\nUse the native \`swarm\` tool (workspace:"share" for parallel editors) and summarize worker status & models cleanly.`
        : `Check the active native /swarm status using \`swarm\` action="status" and report each worker's state and model.`;
      await this.sendTextSafe(chatId, arg ? "🐝 Launching native `agy` `/swarm`…" : "🐝 Checking `/swarm` status…", threadOpt);
      this.enqueuePrompt(route, prompt, { recordForRetry: true });
      return;
    }

    if (cmd === "/workflow") {
      if (!arg) {
        await this.sendTextSafe(
          chatId,
          "⚙ Usage: `/workflow <multi-file audit, fan-out, or staged pipeline task>`",
          threadOpt,
        );
        return;
      }
      await this.sendTextSafe(chatId, "⚙ Launching native `agy` `run_workflow`…", threadOpt);
      this.enqueuePrompt(
        route,
        `Use Antigravity's native \`run_workflow\` tool (reading the \`run-workflow\` skill first if needed) to orchestrate:\n${arg}`,
        { recordForRetry: true },
      );
      return;
    }

    if (cmd === "/plan") {
      const snap = this.opts.bridge.getSnapshot();
      await this.opts.bridge.setMode("plan");
      if (!arg) {
        await this.sendTextSafe(chatId, "📐 Switched to `plan` mode. Send your task or `/plan <task>`.", threadOpt);
        return;
      }
      const built = buildPlanWorkflowPrompt(arg, snap.cwd);
      await this.sendTextSafe(chatId, `📐 Planning in \`plan\` mode (\`${built.planPath}\`)…`, threadOpt);
      this.enqueuePrompt(route, built.prompt, { recordForRetry: true });
      return;
    }

    if (cmd === "/diff") {
      const snap = this.opts.bridge.getSnapshot();
      await this.sendTextSafe(chatId, this.scrub(formatDiffSummary(snap.cwd)), threadOpt);
      return;
    }

    if (cmd === "/verify") {
      const snap = this.opts.bridge.getSnapshot();
      await this.sendTextSafe(chatId, `🧪 Running verification in \`${snap.cwd}\`…`, threadOpt);
      const summary = await formatVerifySummary(snap.cwd, arg || undefined);
      await this.sendTextSafe(chatId, this.scrub(summary), threadOpt);
      return;
    }

    if (cmd === "/review") {
      const focus = arg || "current workspace changes (`git diff`)";
      await this.sendTextSafe(chatId, `🔍 Starting structured review of ${focus}…`, threadOpt);
      this.enqueuePrompt(
        route,
        `Perform a concise, high-signal code review of ${focus}. Focus on bugs, security/auth regressions, edge cases, and missing tests with file paths and line numbers.`,
        { recordForRetry: true },
      );
      return;
    }

    if (cmd === "/rollback" || cmd === "/undo") {
      const snap = this.opts.bridge.getSnapshot();
      await this.sendTextSafe(chatId, handleRollbackSubcommand(arg, snap.cwd), threadOpt);
      return;
    }

    if (cmd === "/project" || cmd === "/projects") {
      const dir = this.getProfileDir();
      const snap = this.opts.bridge.getSnapshot();
      const effective = cmd === "/projects" && !arg.trim() ? "list" : arg;
      const sub = (effective.trim().split(/\s+/)[0] ?? "").toLowerCase();
      const isReadOnly = !effective.trim() || sub === "list" || sub === "ls" || sub === "status" || sub === "help" || sub === "path";
      if (!isReadOnly && !route.isPrivate) {
        await this.sendTextSafe(
          chatId,
          "🔒 Adding, removing, or switching project workspaces is restricted to a private DM.",
          threadOpt,
        );
        return;
      }
      const outcome = applyProjectCommand(effective, { dir, cwd: snap.cwd });
      if (outcome.ok && outcome.switchTo) {
        const sw = await this.opts.bridge.switchWorkspace(outcome.switchTo.path);
        if (sw.ok && sw.sessionId) {
          this.setRouteSession(route.key, sw.sessionId);
        }
        await this.sendTextSafe(
          chatId,
          this.scrub(sw.ok ? outcome.message : `⚠ Workspace switch failed: ${sw.message}`),
          threadOpt,
        );
        return;
      }
      await this.sendTextSafe(chatId, this.scrub(outcome.message), threadOpt);
      return;
    }

    if (cmd === "/connect") {
      const dir = this.getProfileDir();
      const sub = (arg.trim().split(/\s+/)[0] ?? "").toLowerCase();
      const isReadOnly = !sub || sub === "list" || sub === "ls" || sub === "status" || sub === "search" || sub === "tools" || sub === "help";
      if (!isReadOnly && !route.isPrivate) {
        await this.sendTextSafe(
          chatId,
          "🔒 Connecting or disconnecting Composio OAuth apps is restricted to a private DM.",
          threadOpt,
        );
        return;
      }
      const outcome = await applyConnectCommand(arg, { dir });
      if (outcome.ok && outcome.connectUrl) {
        await this.sendTextSafe(chatId, this.scrub(outcome.message), {
          ...threadOpt,
          reply_markup: {
            inline_keyboard: [[{ text: "🔗 Authorize App (Composio OAuth)", url: outcome.connectUrl }]],
          },
        });
        return;
      }
      await this.sendTextSafe(chatId, this.scrub(outcome.message), threadOpt);
      return;
    }

    if (cmd === "/remind" || cmd === "/reminders") {
      const dir = this.getProfileDir();
      const effectiveArg = cmd === "/reminders" && !arg.trim() ? "list" : arg;
      const sub = (effectiveArg.trim().split(/\s+/)[0] ?? "").toLowerCase();
      const isReadOnly = !effectiveArg.trim() || sub === "list" || sub === "ls" || sub === "status" || sub === "help";
      if (!isReadOnly && !route.isPrivate) {
        await this.sendTextSafe(
          chatId,
          "🔒 Creating or modifying reminders is restricted to a private DM.",
          threadOpt,
        );
        return;
      }
      const outcome = applyRemindCommand(effectiveArg, { dir });
      await this.sendTextSafe(chatId, this.scrub(outcome.message), threadOpt);
      return;
    }

    if (cmd === "/recall") {
      const dir = this.getProfileDir();
      const snap = this.opts.bridge.getSnapshot();
      const sub = (arg.trim().split(/\s+/)[0] ?? "").toLowerCase();
      const isMutating =
        sub === "save" ||
        sub === "note" ||
        sub === "add" ||
        sub === "ingest" ||
        sub === "sync" ||
        sub === "forget" ||
        sub === "delete" ||
        sub === "rm" ||
        (sub === "auto" && arg.trim().split(/\s+/).length > 1);
      if (isMutating && !route.isPrivate) {
        await this.sendTextSafe(
          chatId,
          "🔒 Modifying the Deep Recall vault is restricted to a private DM.",
          threadOpt,
        );
        return;
      }
      const outcome = await applyRecallCommand(arg, { dir, cwd: snap.cwd });
      await this.sendTextSafe(chatId, this.scrub(outcome.message), threadOpt);
      return;
    }

    if (cmd === "/journal") {
      const dir = this.getProfileDir();
      const sub = (arg.trim().split(/\s+/)[0] ?? "").toLowerCase();
      const isReadOnly = !arg.trim() || sub === "today" || sub === "week" || sub === "review" || sub === "recent" || sub === "streaks" || sub === "status" || sub === "help";
      if (!isReadOnly && !route.isPrivate) {
        await this.sendTextSafe(chatId, "🔒 Writing to your personal journal is restricted to a private DM.", threadOpt);
        return;
      }
      const outcome = applyJournalCommand(arg, { dir });
      await this.sendTextSafe(chatId, this.scrub(outcome.message), threadOpt);
      return;
    }

    if (cmd === "/people") {
      const dir = this.getProfileDir();
      const sub = (arg.trim().split(/\s+/)[0] ?? "").toLowerCase();
      const isReadOnly = !arg.trim() || sub === "list" || sub === "ls" || sub === "show" || sub === "inspect" || sub === "help";
      if (!isReadOnly && !route.isPrivate) {
        await this.sendTextSafe(chatId, "🔒 Updating people & commitments is restricted to a private DM.", threadOpt);
        return;
      }
      const outcome = applyPeopleCommand(arg, { dir });
      await this.sendTextSafe(chatId, this.scrub(outcome.message), threadOpt);
      return;
    }

    if (cmd === "/flow" || cmd === "/flows") {
      const dir = this.getProfileDir();
      const eff = cmd === "/flows" && !arg.trim() ? "list" : arg;
      const sub = (eff.trim().split(/\s+/)[0] ?? "").toLowerCase();
      const isReadOnly = !eff.trim() || sub === "list" || sub === "ls" || sub === "history" || sub === "audit" || sub === "help";
      if (!isReadOnly && !route.isPrivate) {
        await this.sendTextSafe(chatId, "🔒 Modifying event flows is restricted to a private DM.", threadOpt);
        return;
      }
      const outcome = applyFlowCommand(eff, { dir });
      await this.sendTextSafe(chatId, this.scrub(outcome.message), threadOpt);
      return;
    }

    if (cmd === "/mission" || cmd === "/missions") {
      const dir = this.getProfileDir();
      const snap = this.opts.bridge.getSnapshot();
      const effectiveArg = cmd === "/missions" && !arg.trim() ? "list" : arg;
      const sub = (effectiveArg.trim().split(/\s+/)[0] ?? "").toLowerCase();
      const isReadOnly = !effectiveArg.trim() || sub === "list" || sub === "ls" || sub === "status" || sub === "show" || sub === "inspect" || sub === "help";
      if (!isReadOnly && !route.isPrivate) {
        await this.sendTextSafe(
          chatId,
          "🔒 Starting or controlling autonomous missions is restricted to a private DM.",
          threadOpt,
        );
        return;
      }
      const outcome = applyMissionCommand(effectiveArg, { dir, cwd: snap.cwd });
      await this.sendTextSafe(chatId, this.scrub(outcome.message), threadOpt);
      if (outcome.ok && outcome.needsStep) {
        if (this.opts.bridge.isBusy()) {
          await this.sendTextSafe(
            chatId,
            "⏳ Bridge is busy with a live turn — mission will advance automatically on the next idle tick.",
            threadOpt,
          );
          return;
        }
        const stepped = await executeMissionStep(outcome.needsStep, {
          dir,
          admission: {
            currentWorkspace: snap.cwd,
          },
          invokeStep: (prompt) => this.opts.bridge.runProactiveCheckIn(prompt, { timeoutMs: 180_000 }),
        });
        if (stepped.ok) {
          await this.sendTextSafe(
            chatId,
            this.scrub(formatMissionTelegramCard(stepped.mission, stepped.checkpoint)),
            threadOpt,
          );
          if (stepped.mission.status === "completed") {
            void this.flashCelebratingSprite(chatId, threadId, `Mission completed: ${stepped.mission.title}`);
          }
        } else {
          await this.sendTextSafe(chatId, `⚠ Mission step error: ${this.scrub(stepped.error)}`, threadOpt);
        }
      }
      return;
    }

    if (cmd === "/briefing") {
      const dir = this.opts.bridge.getOnboardingDir();
      const snap = this.opts.bridge.getSnapshot();
      const sub = (arg.trim().split(/\s+/)[0] ?? "").toLowerCase();
      const isMutating =
        sub === "schedule" ||
        sub === "ritual" ||
        sub === "set" ||
        sub === "off" ||
        sub === "stop" ||
        sub === "disable" ||
        sub === "unschedule";
      if (isMutating && !route.isPrivate) {
        await this.sendTextSafe(
          chatId,
          "🔒 Scheduling or disabling `/briefing` rituals is restricted to a private DM.",
          threadOpt,
        );
        return;
      }
      const outcome = await applyBriefingCommand(arg, { dir, cwd: snap.cwd });
      const msgId = await this.sendTextSafe(chatId, this.scrub(outcome.message), threadOpt);
      if (outcome.ok && outcome.wantsVoice && outcome.speakText) {
        const vRes = await this.sendVoiceReplySafe(chatId, outcome.speakText, {
          threadId: route.threadId,
          replyToMessageId: msgId ?? undefined,
          explicit: true,
        });
        if (!vRes.ok) {
          await this.sendTextSafe(
            chatId,
            `🎙 Voice note unavailable (${this.scrub(vRes.error ?? "no TTS provider ready")}). Configure with \`/voice\` or \`/tools set elevenlabs <key>\`.`,
            threadOpt,
          );
        }
      }
      return;
    }

    if (cmd === "/chemistry") {
      const dir = this.getProfileDir();
      const res = applyChemistryCommand(arg, { dir });
      await this.sendTextSafe(chatId, this.scrub(res.message), threadOpt);
      return;
    }

    if (cmd === "/gaze" || cmd === "/ambient") {
      const dir = this.getProfileDir();
      const res = applyGazeCommand(arg, { dir });
      await this.sendTextSafe(chatId, this.scrub(res.message), threadOpt);
      return;
    }

    if (cmd === "/sparks" || cmd === "/spark") {
      const dir = this.getProfileDir();
      const res = applySparksCommand(arg, { dir });
      await this.sendTextSafe(chatId, this.scrub(res.message), threadOpt);
      if (res.stagePath) {
        await this.sendSafeFileToChat(route, res.stagePath, res.stageTitle);
      }
      return;
    }

    if (cmd === "/memory" || cmd === "/remember" || cmd === "/dream") {
      const memSub = cmd === "/dream" ? "dream" : arg.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
      if (cmd !== "/remember" && memSub === "dream") {
        const dir = this.opts.bridge.getOnboardingDir();
        const snap = this.opts.bridge.getSnapshot();
        const activeType = resolveAgentTypeForDir(dir, { cwd: snap.cwd }).id;
        await this.sendTextSafe(
          chatId,
          "🌙 Consolidating durable facts & open threads into `MEMORY.md`…",
          threadOpt,
        );
        void runProactiveDreamTick({
          messages: snap.messages,
          dir,
          force: true,
          defaultMode: activeType === "ops" ? "ops" : "companion",
          estopActive: snap.paused,
          bridgeBusy: this.opts.bridge.isBusy(),
        }).then(async (res) => {
          const msg = res.result ? res.result.message : `⏸ Dream skipped: ${res.reason}`;
          await this.sendTextSafe(chatId, this.scrub(msg), threadOpt);
          this.opts.bridge.broadcastSnapshot();
        });
        return;
      }
      await this.sendTextSafe(chatId, this.scrub(handleMemorySubcommand(arg, cmd === "/remember")), threadOpt);
      return;
    }

    if (cmd === "/watch") {
      const dir = this.opts.bridge.getOnboardingDir();
      const snap = this.opts.bridge.getSnapshot();
      const sub = (arg.trim().split(/\s+/)[0] ?? "list").toLowerCase();
      const isMutating = sub === "add" || sub === "rm" || sub === "remove" || sub === "del" || sub === "toggle" || sub === "on" || sub === "off" || sub === "urgent";
      if (isMutating && !route.isPrivate) {
        await this.sendTextSafe(
          chatId,
          "🛡 Modifying `/watch` probes is restricted to private DMs.",
          threadOpt,
        );
        return;
      }
      const outcome = applyWatchCommand(arg, { dir, cwd: snap.cwd });
      if (outcome.runTarget) {
        await this.sendTextSafe(chatId, "🛰 Running zero-token watch probe(s)…", threadOpt);
        void evaluateDueWatchProbes({
          dir,
          forceAll: outcome.runTarget === "all",
          targetNameOrId: outcome.runTarget === "all" ? undefined : outcome.runTarget,
        }).then(async (report) => {
          if (report.checkedCount === 0) {
            await this.sendTextSafe(chatId, "No matching watch probes to run.", threadOpt);
            return;
          }
          const lines = [
            `🛰 **Watch Probe Results** (${report.checkedCount} checked · ${report.events.length} event(s))`,
            ...report.results.map((r) => {
              const icon = r.outcome.ok ? "🟢" : "🔴";
              const evTag = r.event ? ` · **${r.event.eventType.toUpperCase()}**` : "";
              return `- ${icon} **${r.probe.name}**: ${r.outcome.summary}${evTag}`;
            }),
          ];
          await this.sendTextSafe(chatId, this.scrub(lines.join("\n")), threadOpt);
        });
        return;
      }
      await this.sendTextSafe(chatId, this.scrub(outcome.message), threadOpt);
      return;
    }

    if (cmd === "/tools") {
      const dir = this.getProfileDir();
      const sub = (arg.trim().split(/\s+/)[0] ?? "list").toLowerCase();
      const isMutating =
        sub === "set" ||
        sub === "unset" ||
        sub === "rm" ||
        sub === "remove" ||
        sub === "delete" ||
        sub === "mcp-install" ||
        sub === "install-mcp" ||
        sub === "mcp" ||
        sub === "mcp-remove" ||
        sub === "remove-mcp" ||
        sub === "mcp-uninstall";
      if (isMutating && !route.isPrivate) {
        if (sourceMessageId !== undefined) {
          await this.deleteMessageSafe(chatId, sourceMessageId);
        }
        await this.sendTextSafe(
          chatId,
          "🛡 Storing or removing `/tools` API keys is restricted to private DMs.",
          threadOpt,
        );
        return;
      }
      const outcome = applyToolsCommand(arg, { dir });
      if (outcome.testTarget) {
        const results =
          outcome.testTarget === "all"
            ? await testAllToolConnectors({ dir })
            : [await testToolConnector(outcome.testTarget, { dir })];
        await this.sendTextSafe(chatId, this.scrub(formatToolHealthReport(results)), threadOpt);
        return;
      }
      if (outcome.mcpAction === "install") {
        const res = await installAeolusMcpToolsServer({
          scriptPath: join(import.meta.dir, "..", "index.tsx"),
        });
        await this.sendTextSafe(chatId, this.scrub(res.message), threadOpt);
        return;
      }
      if (outcome.mcpAction === "remove") {
        const res = await removeAeolusMcpToolsServer();
        await this.sendTextSafe(chatId, this.scrub(res.message), threadOpt);
        return;
      }
      let replyMsg = outcome.message;
      if (outcome.containedSecret && sourceMessageId !== undefined) {
        await this.deleteMessageSafe(chatId, sourceMessageId);
        replyMsg += "\n_🔒 Deleted your secret message from chat history._";
      }
      await this.sendTextSafe(chatId, this.scrub(replyMsg), threadOpt);
      return;
    }

    if (cmd === "/mcp") {
      const dir = this.getProfileDir();
      const sub = (arg.trim().split(/\s+/)[0] ?? "").toLowerCase();
      const isReadOnly =
        sub === "" ||
        sub === "list" ||
        sub === "status" ||
        sub === "catalog" ||
        sub === "doctor" ||
        sub === "help" ||
        sub === "-h" ||
        sub === "--help";
      if (!isReadOnly && !route.isPrivate) {
        await this.sendTextSafe(
          chatId,
          "🛡 Managing MCP servers is restricted to private DM chats.",
          threadOpt,
        );
        return;
      }
      const res = applyMcpCommand(arg, {
        dir,
        profile: getActiveProfile(),
        scriptPath: join(import.meta.dir, "..", "index.tsx"),
      });
      await this.sendTextSafe(chatId, this.scrub(res.message), threadOpt);
      return;
    }

    if (cmd === "/world") {
      const sub = (arg.trim().split(/\s+/)[0] ?? "").toLowerCase();
      const isReadOnly =
        sub === "" ||
        sub === "list" ||
        sub === "status" ||
        sub === "help" ||
        sub === "-h" ||
        sub === "--help";
      if (!isReadOnly && !route.isPrivate) {
        await this.sendTextSafe(
          chatId,
          "🛡 Managing Living Worlds is restricted to private DM chats.",
          threadOpt,
        );
        return;
      }
      const res = await applyWorldCommand(arg, { dir: this.getProfileDir() });
      await this.sendTextSafe(chatId, this.scrub(res.message), threadOpt);
      return;
    }

    if (cmd === "/sprite") {
      const dir = this.getProfileDir();
      const snap = this.opts.bridge.getSnapshot();
      const tokens = arg.trim().split(/\s+/).filter(Boolean);
      const sub = (tokens[0] ?? "status").toLowerCase();
      const isMutating =
        sub === "on" || sub === "off" || sub === "enable" || sub === "disable" || sub === "delay" || sub === "celebrate";
      if (isMutating && !route.isPrivate) {
        await this.sendTextSafe(
          chatId,
          "🛡 Changing `/sprite` settings is restricted to private DMs.",
          threadOpt,
        );
        return;
      }
      if (sub === "on" || sub === "enable") {
        const next = saveSpriteActivityConfig(dir, { enabled: true });
        await this.sendTextSafe(
          chatId,
          `☀ Live companion activity card **enabled** (delay: \`${next.delayMs}ms\`, celebrate: \`${next.celebrateMs}ms\`).`,
          threadOpt,
        );
        return;
      }
      if (sub === "off" || sub === "disable") {
        saveSpriteActivityConfig(dir, { enabled: false });
        await this.sendTextSafe(
          chatId,
          "🔇 Live companion activity card **disabled** (standard text progress bubbles restored).",
          threadOpt,
        );
        return;
      }
      if (sub === "delay") {
        const ms = Number.parseInt(tokens[1] ?? "", 10);
        if (!Number.isFinite(ms) || ms < 0 || ms > 10_000) {
          await this.sendTextSafe(chatId, "Usage: `/sprite delay <0..10000>` (milliseconds)", threadOpt);
          return;
        }
        const next = saveSpriteActivityConfig(dir, { delayMs: ms });
        await this.sendTextSafe(chatId, `☀ Sprite thinking-card delay set to \`${next.delayMs}ms\`.`, threadOpt);
        return;
      }
      if (sub === "celebrate") {
        const rawVal = (tokens[1] ?? "").toLowerCase();
        const ms = rawVal === "off" ? 0 : Number.parseInt(rawVal, 10);
        if (!Number.isFinite(ms) || ms < 0 || ms > 15_000) {
          await this.sendTextSafe(chatId, "Usage: `/sprite celebrate <0..15000|off>` (milliseconds)", threadOpt);
          return;
        }
        const next = saveSpriteActivityConfig(dir, { celebrateMs: ms });
        await this.sendTextSafe(
          chatId,
          next.celebrateMs > 0
            ? `🎉 Milestone celebration flash set to \`${next.celebrateMs}ms\`.`
            : "🔇 Milestone celebration flash disabled.",
          threadOpt,
        );
        return;
      }
      if (sub === "test") {
        const requested = (tokens[1] ?? "celebrating").toLowerCase();
        if (!isSpriteActivityState(requested)) {
          await this.sendTextSafe(
            chatId,
            `⚠ Unknown sprite state \`${requested}\`. Valid states: \`idle\`, \`thinking\`, \`working\`, \`listening\`, \`celebrating\`.`,
            threadOpt,
          );
          return;
        }
        const st: SpriteActivityState = requested;
        const asset = resolveSpriteAsset(st, { profileDir: dir, workspaceDir: snap.cwd });
        if (!asset) {
          await this.sendTextSafe(
            chatId,
            `⚠ No sprite asset found for state \`${st}\`. Place \`manifest.json\` + \`.mp4\`/\`.gif\` files in \`${join(dir, "sprites")}\`.`,
            threadOpt,
          );
          return;
        }
        const cached = this.spriteFileIds.get(asset);
        const body: Record<string, unknown> = {
          chat_id: chatId,
          ...(threadId !== undefined ? { message_thread_id: threadId } : {}),
          caption: `${asset.sigil ?? "☀"} Sprite preview: ${st}`,
          ...(cached
            ? { animation: cached }
            : {
                content: new Uint8Array(readFileSync(asset.path)),
                filename: asset.filename,
                mimeType: asset.mimeType,
              }),
        };
        const res = await this.api<{ message_id?: number; animation?: { file_id?: string } }>("sendAnimation", body);
        if (res.ok && res.result?.animation?.file_id) {
          this.spriteFileIds.set(asset, res.result.animation.file_id);
        } else if (!res.ok) {
          await this.sendTextSafe(chatId, `⚠ Sprite preview failed: ${this.scrub(res.description ?? "error")}`, threadOpt);
        }
        return;
      }
      const cfg = loadSpriteActivityConfig(dir);
      const avail = listAvailableSpriteStates({ profileDir: dir, workspaceDir: snap.cwd });
      const stateNames = Object.keys(avail);
      const packDir = Object.values(avail)[0]?.packDir;
      const lines = [
        `☀ **Companion Sprite Activity Card**`,
        `• Status: **${cfg.enabled ? "ON (auto-cleaning)" : "OFF"}**`,
        `• Thinking delay: \`${cfg.delayMs}ms\` · Milestone flash: \`${cfg.celebrateMs > 0 ? `${cfg.celebrateMs}ms` : "off"}\``,
        `• Loaded states: ${stateNames.length > 0 ? stateNames.map((s) => `\`${s}\``).join(", ") : "_none_ (run `/embody` to generate yours!)"}`,
        ...(packDir ? [`• Pack dir: \`${packDir}\``] : [`• Expected dir: \`${join(dir, "sprites")}\``]),
        "",
        "Commands: `/sprite on` · `/sprite off` · `/sprite delay <ms>` · `/sprite celebrate <ms|off>` · `/sprite test [idle|thinking|working|listening|celebrating]`",
      ];
      const spriteKeyboard: Array<Array<{ text: string; callback_data: string }>> = [];
      if (route.isPrivate) {
        const ownerUserId = chatId > 0 ? String(chatId) : undefined;
        const mkSpriteBtn = (text: string, op: string, st?: string) => ({
          text,
          callback_data: this.callbackStore.register({
            action: "sprite_action",
            payload: st ? { op, state: st } : { op },
            ownerUserId,
            chatId,
            threadId,
          }),
        });
        spriteKeyboard.push([
          mkSpriteBtn(cfg.enabled ? "🔇 Turn OFF" : "☀ Turn ON", cfg.enabled ? "off" : "on"),
          mkSpriteBtn("✨ /embody status", "embody_status"),
        ]);
        const previewStates = (["thinking", "working", "listening", "celebrating"] as const).filter((s) => Boolean(avail[s]));
        if (previewStates.length > 0) {
          spriteKeyboard.push(previewStates.map((s) => mkSpriteBtn(`▶ ${s}`, "test", s)));
        }
      }
      await this.sendTextSafe(chatId, lines.join("\n"), {
        ...threadOpt,
        ...(spriteKeyboard.length > 0 ? { reply_markup: { inline_keyboard: spriteKeyboard } } : {}),
      });
      return;
    }

    if (cmd === "/embody") {
      const dir = this.getProfileDir();
      const snap = this.opts.bridge.getSnapshot();
      const tokens = arg.trim().split(/\s+/).filter(Boolean);
      const sub = (tokens[0] ?? "").toLowerCase();
      if (sub === "status" || sub === "list") {
        const status = getEmbodyStatus({ profileDir: dir, workspaceDir: snap.cwd });
        await this.sendTextSafe(chatId, formatEmbodyStatus(status), threadOpt);
        return;
      }
      if (sub === "compile") {
        if (!route.isPrivate) {
          await this.sendTextSafe(chatId, "🛡 `/embody compile` is restricted to private DMs.", threadOpt);
          return;
        }
        const stateArg = (tokens[1] ?? "").toLowerCase();
        const keysPath = tokens[2] ?? "";
        const inbetweensPath = tokens[3];
        if (!isSpriteActivityState(stateArg) || !keysPath) {
          await this.sendTextSafe(
            chatId,
            "Usage: `/embody compile <idle|thinking|working|listening|celebrating> <keys_2x2> [inbetweens_2x2]`",
            threadOpt,
          );
          return;
        }
        try {
          const res = compileSpriteSheet({
            state: stateArg,
            keysPath,
            inbetweensPath,
            profileDir: dir,
          });
          await this.sendTextSafe(
            chatId,
            [
              `✨ Compiled \`${res.state}\` (${res.frames}f · ${(res.cycleMs / 1000).toFixed(2)}s)`,
              `• GIF: \`${res.gifPath}\``,
              ...(res.mp4Path ? [`• MP4: \`${res.mp4Path}\``] : []),
              `• Sheet: \`${res.sheetPath}\``,
            ].join("\n"),
            threadOpt,
          );
        } catch (err) {
          await this.sendTextSafe(
            chatId,
            `⚠ Embody compile failed: ${this.scrub(err instanceof Error ? err.message : String(err))}`,
            threadOpt,
          );
        }
        return;
      }
      if (!route.isPrivate) {
        await this.sendTextSafe(chatId, "🛡 Running `/embody` is restricted to private DMs.", threadOpt);
        return;
      }
      const prompt = buildEmbodyPrompt(arg, { profileDir: dir, workspaceDir: snap.cwd });
      await this.sendTextSafe(
        chatId,
        arg
          ? `✨ Starting embodiment workflow for **${this.scrub(arg.slice(0, 80))}**…`
          : "✨ Starting companion embodiment workflow from your identity files…",
        threadOpt,
      );
      this.enqueuePrompt(route, prompt, { recordForRetry: true });
      return;
    }

    if (cmd === "/voice") {
      const dir = this.getProfileDir();
      const trimmed = arg.trim();
      const sub = (trimmed.split(/\s+/)[0] ?? "status").toLowerCase();
      const isMutating =
        sub !== "" && sub !== "status" && sub !== "show" && sub !== "test" && sub !== "speak" && sub !== "say";
      if (isMutating && !route.isPrivate) {
        await this.sendTextSafe(
          chatId,
          "🛡 Changing `/voice` settings is restricted to private DMs.",
          threadOpt,
        );
        return;
      }
      const outcome = applyVoiceCommand(trimmed, { dir });
      if (outcome.triggerTestText) {
        await this.sendTextSafe(chatId, "🎙 Synthesizing voice preview…", threadOpt);
        const sent = await this.sendVoiceReplySafe(chatId, outcome.triggerTestText, {
          ...threadOpt,
          explicit: true,
        });
        if (!sent.ok) {
          await this.sendTextSafe(chatId, `⚠ Voice preview failed: ${this.scrub(sent.error ?? "error")}`, threadOpt);
        }
        return;
      }
      if (!trimmed || /^(status|show)$/i.test(trimmed)) {
        const groupId = `voice-${Date.now()}`;
        const reg = (op: string) =>
          this.callbackStore.register({
            action: "voice_action",
            payload: { op },
            ownerUserId: senderUserId,
            chatId,
            threadId,
            groupId,
            oneShot: true,
          });
        const keyboard = [
          [
            { text: "🎙 Mirror", callback_data: reg("mirror") },
            { text: "🌊 Flow", callback_data: reg("flow") },
            { text: "🔊 Always", callback_data: reg("always") },
          ],
          [
            { text: "☀ Check-ins", callback_data: reg("checkins") },
            { text: "🔇 Off", callback_data: reg("off") },
            { text: "▶ Test Voice", callback_data: reg("test") },
          ],
          [
            { text: "🧰 Tool Vault", callback_data: reg("tools") },
            {
              text: "✕ Close",
              callback_data: this.callbackStore.register({
                action: "menu_close",
                ownerUserId: senderUserId,
                chatId,
                threadId,
                groupId,
                oneShot: true,
              }),
            },
          ],
        ];
        await this.sendTextSafe(chatId, this.scrub(outcome.message), {
          ...threadOpt,
          reply_markup: { inline_keyboard: keyboard },
        });
        return;
      }
      await this.sendTextSafe(chatId, this.scrub(outcome.message), threadOpt);
      return;
    }

    if (cmd === "/fleet" || cmd === "/spawn" || cmd === "/council") {
      const snap = this.opts.bridge.getSnapshot();
      const tokens = arg.trim().split(/\s+/).filter(Boolean);
      const sub =
        cmd === "/spawn"
          ? "spawn"
          : cmd === "/council"
            ? "council"
            : (tokens[0] ?? "status").toLowerCase();
      const rest = cmd === "/spawn" || cmd === "/council" ? tokens : tokens.slice(1);

      if (sub === "status" || sub === "list" || sub === "ls") {
        const agents = listFleetProfiles({ cwd: snap.cwd });
        await this.sendTextSafe(chatId, this.scrub(formatFleetSummary(agents, { cwd: snap.cwd })), threadOpt);
        return;
      }

      if (!route.isPrivate) {
        await this.sendTextSafe(
          chatId,
          "🛡 `/fleet` management (`spawn`, `pause`, `unpause`) is restricted to private DMs.",
          threadOpt,
        );
        return;
      }

      if (sub === "relays" || sub === "audit" || sub === "history") {
        const dir = this.getProfileDir();
        await this.sendTextSafe(
          chatId,
          this.scrub(formatFleetRelayHistory(readFleetRelayAudit(dir))),
          threadOpt,
        );
        return;
      }

      if (sub === "council" || sub === "deliberate") {
        const parsed = parseCouncilArgs(rest.join(" "));
        if (parsed.help || !parsed.question) {
          await this.sendTextSafe(chatId, formatCouncilUsage(), threadOpt);
          return;
        }
        const previewSeats = selectCouncilSeats({
          question: parsed.question,
          requestedSeats: parsed.seats.length > 0 ? parsed.seats : undefined,
          cwd: snap.cwd,
        });
        if (!previewSeats.ok) {
          await this.sendTextSafe(chatId, `⚠ ${previewSeats.error}`, threadOpt);
          return;
        }
        const seatList = previewSeats.seats.map((s) => `${s.icon} ${s.id}`).join(", ");
        await this.sendTextSafe(
          chatId,
          `🏛 Convening Specialist Council (${seatList}) in parallel…`,
          threadOpt,
        );
        const res = await runFleetCouncil({
          question: parsed.question,
          seats: parsed.seats.length > 0 ? parsed.seats : undefined,
          skipSynthesis: parsed.skipSynthesis,
          cwd: snap.cwd,
          dir: this.getProfileDir(),
        });
        await this.sendTextSafe(chatId, this.scrub(res.message), threadOpt);
        return;
      }

      if (sub === "ask" || sub === "relay" || sub === "delegate") {
        const target = rest[0]?.trim();
        const task = rest.slice(1).join(" ").trim();
        if (!target || !task) {
          await this.sendTextSafe(
            chatId,
            "Usage: `/fleet ask <profile> <question or task>`",
            threadOpt,
          );
          return;
        }
        await this.sendTextSafe(
          chatId,
          `🔗 Relaying task to \`${target}\`…`,
          threadOpt,
        );
        const res = await runFleetRelay({
          targetProfile: target,
          task,
          cwd: snap.cwd,
        });
        await this.sendTextSafe(chatId, this.scrub(res.message), threadOpt);
        return;
      }

      if (sub === "pause" || sub === "unpause") {
        const target = rest[0]?.trim();
        if (!target) {
          await this.sendTextSafe(chatId, `Usage: \`/fleet ${sub} <profile>\``, threadOpt);
          return;
        }
        const res = setFleetAgentPaused(target, sub === "pause");
        await this.sendTextSafe(chatId, this.scrub(res.message), threadOpt);
        return;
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
          await this.sendTextSafe(chatId, this.scrub(formatSpawnUsage(snap.cwd)), threadOpt);
          return;
        }
        const res = await spawnFleetAgent({
          agentType: packSource ? "" : pos[0]!,
          name: packSource ? pos[0] : pos[1],
          packSource,
          cwd: snap.cwd,
          allowUsers: senderUserId ? [String(senderUserId)] : undefined,
        });
        await this.sendTextSafe(chatId, this.scrub(res.message), threadOpt);
        return;
      }

      await this.sendTextSafe(
        chatId,
        "Usage: `/fleet` · `/fleet ask <name> <task>` · `/fleet relays` · `/fleet spawn <type> [name]` · `/fleet spawn [name] --from <pack>` · `/fleet pause <name>` · `/fleet unpause <name>`",
        threadOpt,
      );
      return;
    }

    if (cmd === "/pack" || cmd === "/packs") {
      const snap = this.opts.bridge.getSnapshot();
      const dir = this.getProfileDir();
      if (isPackCommandMutating(arg) && !route.isPrivate) {
        await this.sendTextSafe(
          chatId,
          "🛡 Mutating `/pack` commands (`install`, `apply`, `export`, `rm`) are restricted to private DMs.",
          threadOpt,
        );
        return;
      }
      const outcome = await applyPackCommand(arg, {
        profileDir: dir,
        cwd: snap.cwd,
        surface: "telegram",
      });
      await this.sendTextSafe(chatId, this.scrub(outcome.message), threadOpt);
      return;
    }

    if (cmd === "/presence" || cmd === "/heartbeat") {
      const dir = this.opts.bridge.getOnboardingDir();
      const snap = this.opts.bridge.getSnapshot();
      const activeType = resolveAgentTypeForDir(dir, { cwd: snap.cwd }).id;
      const trimmed = arg.trim();
      const outcome = applyPresenceCommand(trimmed, {
        dir,
        defaultMode: activeType === "ops" ? "ops" : "companion",
        estopActive: snap.paused,
      });

      if (outcome.triggerPing) {
        await this.sendTextSafe(
          chatId,
          "✨ Running a live proactive presence check-in…",
          threadOpt,
        );
        void runProactivePresenceTick({
          dir,
          force: true,
          defaultMode: activeType === "ops" ? "ops" : "companion",
          estopActive: this.opts.bridge.getSnapshot().paused,
          bridgeBusy: this.opts.bridge.isBusy(),
          invokeCheckIn: (pulsePrompt) =>
            this.opts.bridge.runProactiveCheckIn(pulsePrompt, { timeoutMs: 90_000 }),
          onDeliver: async (text) => {
            await this.sendTextSafe(chatId, this.scrub(text), threadOpt);
          },
        }).then(async (res) => {
          if (!res.delivered) {
            const msg = res.error
              ? `⚠ Proactive check-in error: ${res.error}`
              : res.silent
                ? "🤫 Agent checked in silently (`<aeolus-silent />` — nothing urgent to say right now)."
                : `⏸ Proactive check-in skipped: ${res.reason}`;
            await this.sendTextSafe(chatId, msg, threadOpt);
          }
          this.opts.bridge.broadcastSnapshot();
        });
        return;
      }

      if (outcome.triggerDream) {
        await this.sendTextSafe(
          chatId,
          "🌙 Consolidating durable facts & open threads into `MEMORY.md`…",
          threadOpt,
        );
        void runProactiveDreamTick({
          messages: snap.messages,
          dir,
          force: true,
          defaultMode: activeType === "ops" ? "ops" : "companion",
          estopActive: snap.paused,
          bridgeBusy: this.opts.bridge.isBusy(),
        }).then(async (res) => {
          const msg = res.result ? res.result.message : `⏸ Dream skipped: ${res.reason}`;
          await this.sendTextSafe(chatId, this.scrub(msg), threadOpt);
          this.opts.bridge.broadcastSnapshot();
        });
        return;
      }

      if (!trimmed || /^(status|show)$/i.test(trimmed)) {
        const cur = loadProactivePresence(dir);
        const enabled = Boolean(cur?.config.enabled);
        const hasQuiet = Boolean(cur?.config.quietHours);
        const groupId = `presence-${Date.now()}`;
        const reg = (op: string) =>
          this.callbackStore.register({
            action: "presence_action",
            payload: { op },
            ownerUserId: senderUserId,
            chatId,
            threadId,
            groupId,
            oneShot: true,
          });
        const keyboard = [
          [
            { text: enabled ? "⏸ Pause Presence" : "▶ Enable Presence", callback_data: reg(enabled ? "off" : "on") },
            { text: "⚡ Ping Now", callback_data: reg("ping") },
          ],
          [
            { text: "🌙 Dream Now", callback_data: reg("dream") },
            {
              text: hasQuiet ? "☀ Quiet Hours Off" : "🔕 Quiet 22:00-08:00",
              callback_data: reg(hasQuiet ? "quiet_off" : "quiet_default"),
            },
          ],
          [
            {
              text: "✕ Close",
              callback_data: this.callbackStore.register({
                action: "menu_close",
                ownerUserId: senderUserId,
                chatId,
                threadId,
                groupId,
                oneShot: true,
              }),
            },
          ],
        ];
        await this.sendTextSafe(chatId, this.scrub(outcome.message), {
          ...threadOpt,
          reply_markup: { inline_keyboard: keyboard },
        });
        return;
      }

      this.opts.bridge.broadcastSnapshot();
      await this.sendTextSafe(chatId, this.scrub(outcome.message), threadOpt);
      return;
    }

    if (cmd === "/onboard" || cmd === "/hatch") {
      const [subRaw, subArg] = arg.split(/\s+/);
      const sub = (subRaw || "").toLowerCase();

      if (!sub || sub === "list" || sub === "types" || sub === "pick") {
        const types = listAgentTypes({ cwd: this.opts.bridge.getSnapshot().cwd });
        const groupId = `onboard-pick-${Date.now()}`;
        const lines = [
          "🌬 **Choose Your Aeolus Agent Type**",
          "",
          ...types.map((t) => formatAgentTypeCatalogLine(t)),
          "",
          "_Tap a specialist below (or run `/onboard <type>` / `/onboard status`)._",
        ];
        const buttons = types.map((t) => ({
          text: `${t.icon} ${t.label}`,
          callback_data: this.callbackStore.register({
            action: "onboard_pick",
            payload: { agentType: t.id },
            ownerUserId: senderUserId,
            chatId,
            threadId,
            groupId,
            oneShot: true,
          }),
        }));
        const keyboard: Array<Array<{ text: string; callback_data: string }>> = [];
        for (let i = 0; i < buttons.length; i += 2) {
          keyboard.push(buttons.slice(i, i + 2));
        }
        keyboard.push([
          {
            text: `📦 Starter Packs (${BUILTIN_STARTER_PACKS.length})…`,
            callback_data: this.callbackStore.register({
              action: "onboard_packs",
              payload: {},
              ownerUserId: senderUserId,
              chatId,
              threadId,
              groupId,
              oneShot: true,
            }),
          },
          {
            text: "✕ Cancel",
            callback_data: this.callbackStore.register({
              action: "menu_close",
              ownerUserId: senderUserId,
              chatId,
              threadId,
              groupId,
              oneShot: true,
            }),
          },
        ]);
        await this.sendTextSafe(chatId, lines.join("\n"), {
          ...threadOpt,
          reply_markup: { inline_keyboard: keyboard },
        });
        return;
      }

      if (sub === "status") {
        const state = readOnboardingState();
        const active = isOnboardingActive();
        const spec = resolveAgentTypeForDir(undefined, { cwd: this.opts.bridge.getSnapshot().cwd });
        const identity = buildIdentitySystemPromptAppend();
        const pending = getLatestPendingHatch();
        const defParts: string[] = [];
        if (spec.defaults?.effort) defParts.push(`effort=${spec.defaults.effort}`);
        if (spec.defaults?.guardianMode) defParts.push(`guardian=${spec.defaults.guardianMode}`);
        const lines = [
          `${spec.icon} **Aeolus Onboarding Status**`,
          `- Agent type: \`${spec.id}\` (${spec.label})`,
          ...(defParts.length > 0 ? [`- Smart defaults: \`${defParts.join(" · ")}\``] : []),
          `- State: \`${active ? "active (BOOTSTRAP.md armed)" : state?.status ?? "unseeded"}\``,
          `- Core files: ${identity.filesLoaded.length > 0 ? identity.filesLoaded.map((f) => `\`${f.name}\` (${f.bytes}B)`).join(", ") : "_(none yet)_"}`,
        ];
        if (pending) {
          lines.push(`- Pending Hatch Card: \`${pending.id}\` — run \`/onboard view\` or \`/onboard approve\``);
        }
        await this.sendTextSafe(chatId, lines.join("\n"), threadOpt);
        return;
      }

      if (sub === "view") {
        const pending = subArg ? getPendingHatch(subArg) : getLatestPendingHatch();
        if (!pending) {
          await this.sendTextSafe(chatId, "No staged Hatch Card waiting right now. Run `/onboard` to start.", threadOpt);
          return;
        }
        await this.sendTextSafe(chatId, this.scrub(formatHatchFullFiles(pending)), threadOpt);
        return;
      }

      if (sub === "approve" || sub === "activate") {
        const pending = subArg ? getPendingHatch(subArg) : getLatestPendingHatch();
        if (!pending) {
          await this.sendTextSafe(chatId, "No staged Hatch Card waiting to activate.", threadOpt);
          return;
        }
        const commitRes = commitPendingHatch(pending.id, { surface: "telegram" });
        if (commitRes.ok) {
          const rot = await this.opts.bridge.newSession();
          if (rot.ok) {
            const sid = this.opts.bridge.getSnapshot().sessionId;
            if (sid) this.setRouteSession(route.key, sid);
          }
        }
        await this.sendTextSafe(chatId, commitRes.message, threadOpt);
        return;
      }

      if (sub === "skip") {
        skipOnboarding(undefined, { surface: "telegram" });
        const rot = await this.opts.bridge.newSession();
        if (rot.ok) {
          const sid = this.opts.bridge.getSnapshot().sessionId;
          if (sid) this.setRouteSession(route.key, sid);
        }
        await this.sendTextSafe(
          chatId,
          "✓ Onboarding skipped and `BOOTSTRAP.md` archived (0 extra tokens). Run `/onboard` anytime to hatch later.",
          threadOpt,
        );
        return;
      }

      // Direct specialist launch: `/onboard <type>` or `/onboard start <type>`
      const requestedType = sub === "start" || sub === "reset" ? subArg : sub;
      const lookupCwd = this.opts.bridge.getSnapshot().cwd;
      if (requestedType && !hasAgentType(requestedType, { cwd: lookupCwd })) {
        const starterPack = BUILTIN_STARTER_PACKS.find(
          (p) => p.id.toLowerCase() === requestedType.toLowerCase(),
        );
        if (starterPack) {
          const applied = applySpecialistPackToProfile(starterPack, {
            profileDir: this.getProfileDir(),
            cwd: lookupCwd,
            surface: "telegram",
            rehatch: true,
          });
          if (!applied.ok) {
            await this.sendTextSafe(chatId, `⚠ ${applied.message}`, threadOpt);
            return;
          }
          const rot = await this.opts.bridge.newSession();
          if (rot.ok) {
            const sid = this.opts.bridge.getSnapshot().sessionId;
            if (sid) this.setRouteSession(route.key, sid);
          }
          await this.sendTextSafe(
            chatId,
            `${starterPack.icon} **Armed Starter Pack: ${starterPack.name}**\n${buildFirstBreathGreeting({ profile: getActiveProfile(), agentType: starterPack.id })}`,
            threadOpt,
          );
          return;
        }
        const avail = listAgentTypes({ cwd: lookupCwd }).map((t) => `\`${t.id}\``).join(", ");
        const packIds = BUILTIN_STARTER_PACKS.map((p) => `\`${p.id}\``).join(", ");
        await this.sendTextSafe(
          chatId,
          `Unknown agent type \`${requestedType}\`.\nCore: ${avail}\nStarter Packs: ${packIds}`,
          threadOpt,
        );
        return;
      }
      const started = startConversationalOnboarding(undefined, {
        agentType: requestedType || undefined,
        surface: "telegram",
      });
      const rot = await this.opts.bridge.newSession();
      if (rot.ok) {
        const sid = this.opts.bridge.getSnapshot().sessionId;
        if (sid) this.setRouteSession(route.key, sid);
      }
      const skipToken = this.callbackStore.register({
        action: "hatch_skip",
        payload: { hatchId: "" },
        ownerUserId: senderUserId,
        chatId,
        threadId,
        groupId: `onboard-cmd-${Date.now()}`,
        oneShot: true,
      });
      const note = started.hadExistingIdentity
        ? "\n\n_(Your existing identity files stay untouched until you approve the new Hatch Card.)_"
        : "";
      await this.sendTextSafe(
        chatId,
        `${buildFirstBreathGreeting({ profile: getActiveProfile(), agentType: started.agentType })}${note}`,
        {
          ...threadOpt,
          reply_markup: {
            inline_keyboard: [[{ text: "✕ Skip onboarding", callback_data: skipToken }]],
          },
        },
      );
      return;
    }

    if (cmd === "/skills") {
      const snap = this.opts.bridge.getSnapshot();
      await this.sendTextSafe(chatId, this.scrub(handleSkillsSubcommand(arg, snap.cwd)), threadOpt);
      return;
    }

    if (cmd === "/skill") {
      const snap = this.opts.bridge.getSnapshot();
      const subParts = arg.trim().toLowerCase().split(/\s+/).filter(Boolean);
      const sub0 = subParts[0] ?? "";
      const sub1 = subParts[1] ?? "";
      const isMutating =
        sub0 === "install" ||
        sub0 === "add" ||
        sub0 === "enable" ||
        sub0 === "rm" ||
        sub0 === "remove" ||
        sub0 === "delete" ||
        sub0 === "disable" ||
        (sub0 === "pack" && (sub1 === "install" || sub1 === "add" || sub1 === "enable" || sub1 === "rm" || sub1 === "remove" || sub1 === "disable"));
      if (isMutating && !route.isPrivate) {
        await this.sendTextSafe(
          chatId,
          "🛡 Mutating `/skill` commands are restricted to private DM chats.",
          threadOpt,
        );
        return;
      }
      const res = await applySkillCommand(arg, { dir: this.getProfileDir(), cwd: snap.cwd });
      await this.sendTextSafe(chatId, this.scrub(res.message), threadOpt);
      return;
    }

    if (cmd === "/kanban") {
      const snap = this.opts.bridge.getSnapshot();
      await this.sendTextSafe(chatId, this.scrub(handleKanbanSubcommand(arg, snap.cwd)), threadOpt);
      return;
    }

    if (cmd === "/doctor") {
      const snap = this.opts.bridge.getSnapshot();
      const dir = this.getProfileDir();
      const trimmed = arg.trim().toLowerCase();
      if (trimmed === "--fix" || trimmed === "fix") {
        if (!route.isPrivate) {
          await this.sendTextSafe(
            chatId,
            "🛡 `/doctor --fix` is restricted to private DMs.",
            threadOpt,
          );
          return;
        }
        await this.sendTextSafe(chatId, "🩺 Running self-healing `/doctor --fix`…", threadOpt);
        const fixed = await runDoctorAutoFix({ cwd: snap.cwd, profileDir: dir });
        await this.sendTextSafe(chatId, this.scrub(formatDoctorFixReport(fixed)), threadOpt);
        return;
      }
      const report = await runCockpitDoctor({ cwd: snap.cwd, profileDir: dir });
      await this.sendTextSafe(chatId, this.scrub(formatDoctorReportText(report)), threadOpt);
      return;
    }

    if (cmd === "/insights") {
      await this.sendTextSafe(chatId, formatInsightsSummary(), threadOpt);
      return;
    }

    if (cmd === "/approvals") {
      const sub = arg.toLowerCase();
      if (sub === "clear" || sub === "reset") {
        this.opts.bridge.clearAlwaysAllowed();
        await this.sendTextSafe(chatId, "✓ Cleared all session-always command approvals.", threadOpt);
        return;
      }
      const snap = this.opts.bridge.getSnapshot();
      const allowed = this.opts.bridge.getAlwaysAllowedKeys();
      await this.sendTextSafe(
        chatId,
        [
          "**Approval & Safety State**",
          `> YOLO: ${snap.yolo ? "**ON**" : "off"} · ESTOP: ${snap.paused ? "**PAUSED**" : "normal"}`,
          `> Pending: \`${snap.pendingApproval ? snap.pendingApproval.title : "none"}\``,
          `> Session-Always (${allowed.length}): ${allowed.length > 0 ? allowed.map((k) => `\`${k}\``).join(", ") : "none"}`,
          "",
          "_Use `/approvals clear` to wipe session-always rules, or `/yolo` to toggle private-DM auto-approval._",
        ].join("\n"),
        threadOpt,
      );
      return;
    }

    if (cmd === "/version") {
      const snap = this.opts.bridge.getSnapshot();
      await this.sendTextSafe(
        chatId,
        [
          "**Aeolus Version**",
          `> Aeolus: \`v${AEOLUS_VERSION}\` (bundle \`${AEOLUS_BUNDLE_HASH}\`)`,
          `> ACP Server: \`${snap.agentInfo}\``,
          `> Runtime: \`Bun ${Bun.version}\` · \`${process.platform}/${process.arch}\` · PID \`${process.pid}\``,
        ].join("\n"),
        threadOpt,
      );
      return;
    }

    if (cmd === "/whoami") {
      const snap = this.opts.bridge.getSnapshot();
      await this.sendTextSafe(
        chatId,
        [
          "**Operator & Route Identity**",
          `> User ID: \`${senderUserId ?? "unknown"}\` · Chat ID: \`${chatId}\`${threadId !== undefined ? ` · Topic: \`${threadId}\`` : ""}`,
          `> Route: \`${route.isPrivate ? "private DM" : "group/shared"}\` · Bot: \`${this.botUsername ? `@${this.botUsername}` : "unknown"}\``,
          `> Workspace: \`${snap.cwd}\``,
          `> Model: \`${snap.currentModelId || "default"}\` · Session: \`${(this.routeSessions.get(route.key) ?? snap.sessionId ?? "none").slice(0, 12)}\``,
        ].join("\n"),
        threadOpt,
      );
      return;
    }

    if (cmd === "/restart") {
      if (!route.isPrivate) {
        await this.sendTextSafe(
          chatId,
          "🛡 `/restart` is restricted to private DM chats.",
          threadOpt,
        );
        return;
      }
      if (isDuplicateRestartUpdate(updateId, this.stateDir)) {
        this.log(`[restart] Ignoring redelivered /restart update_id=${updateId}`);
        return;
      }
      await this.retireProgressBubble(chatId);
      for (const entry of Array.from(this.celebrateTimers)) {
        clearTimeout(entry.timer);
        this.celebrateTimers.delete(entry);
        await this.deleteMessageSafe(entry.chatId, entry.msgId);
      }
      writeRestartMarkers(
        { chatId, threadId, updateId, reason: "telegram /restart" },
        this.stateDir,
      );
      await this.sendTextSafe(
        chatId,
        "🔄 **Restarting Aeolus daemon…** I'll message you here once back online (~5s).",
        threadOpt,
      );
      const res = this.opts.onRestartRequested
        ? await this.opts.onRestartRequested()
        : scheduleDetachedDaemonRestart();
      if (!res.ok) {
        await this.sendTextSafe(chatId, `⚠ ${res.message}`, { ...threadOpt, disableHtml: true });
      }
      return;
    }

    if (cmd === "/update") {
      if (!route.isPrivate) {
        await this.sendTextSafe(
          chatId,
          "🛡 `/update` is restricted to private DM chats.",
          threadOpt,
        );
        return;
      }
      await this.sendTextSafe(chatId, "📦 Checking for Aeolus updates & rebuilding binary…", threadOpt);
      const snap = this.opts.bridge.getSnapshot();
      const res = this.opts.onUpdateRequested
        ? await this.opts.onUpdateRequested()
        : await runSafeSelfUpdate(snap.cwd);
      const replyMarkup =
        res.ok && res.needsRestart
          ? {
              inline_keyboard: [
                [
                  {
                    text: "🔄 Restart Now",
                    callback_data: this.callbackStore.register({
                      action: "daemon_restart",
                      payload: {},
                      ownerUserId: senderUserId,
                      chatId,
                      threadId,
                      ttlMs: 10 * 60_000,
                    }),
                  },
                ],
              ],
            }
          : undefined;
      await this.sendTextSafe(chatId, this.scrub(res.summary), {
        ...threadOpt,
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      });
      return;
    }

    // Forward unrecognized slash commands (like custom skills) detached!
    this.enqueuePrompt(route, raw);
  }

  private async handleCallbackQuery(cb: TelegramCallbackQuery): Promise<void> {
    const cbChat = cb.message?.chat ?? { id: cb.from.id, type: "private" };
    const cbAccess = evaluateTelegramAccess(
      { from: cb.from, chat: cbChat },
      {
        allowedUsers: this.opts.allowedUsers,
        groupAllowedUsers: this.opts.groupAllowedUsers,
        groupAllowedChats: this.opts.groupAllowedChats,
        requireMention: false,
        botUsername: this.botUsername,
        pairingStore: this.pairingStore,
      },
      { skipMentionCheck: true },
    );
    if (!cbAccess.allowed) {
      await this.answerCallbackSafe(cb.id, "Unauthorized", true);
      return;
    }

    const data = cb.data ?? "";
    const chatId = cb.message?.chat.id ?? this.activeRoute?.chatId ?? null;
    const threadId = cb.message?.message_thread_id ?? this.activeRoute?.threadId;
    const isPrivate = (cb.message?.chat.type ?? "private") === "private";
    const actorUserId = String(cb.from.id);

    // Server-side opaque TTL/owner-bound callback registry (`cb:<token>`)
    if (data.startsWith("cb:")) {
      const resolved = this.callbackStore.resolve(data, actorUserId);
      if (!resolved.ok) {
        await this.answerCallbackSafe(
          cb.id,
          resolved.reason === "not_owner"
            ? "Only the user who opened this menu can tap it"
            : "Menu expired or already used",
          true,
        );
        return;
      }
      const rec = resolved.record;
      const route = makeTelegramRoute(rec.chatId, rec.threadId, isPrivate);
      const msgId = cb.message?.message_id;

      switch (rec.action) {
        case "menu_close": {
          await this.answerCallbackSafe(cb.id, "Closed");
          if (msgId) {
            await this.editMessageSafe(rec.chatId, msgId, "_Menu closed._", { inline_keyboard: [] });
          }
          return;
        }
        case "model_pool": {
          const pool = String(rec.payload.pool ?? "all");
          const menu =
            pool === "__root__"
              ? this.buildModelPoolMenu(route, rec.ownerUserId)
              : this.buildModelPageMenu(
                  route,
                  pool === "gemini" || pool === "third_party" ? pool : "all",
                  0,
                  rec.ownerUserId,
                );
          await this.answerCallbackSafe(cb.id);
          if (msgId) {
            await this.editMessageSafe(rec.chatId, msgId, menu.text, {
              inline_keyboard: menu.keyboard,
            });
          }
          return;
        }
        case "model_page": {
          const pool = String(rec.payload.pool ?? "all");
          const page = Number(rec.payload.page ?? 0);
          const menu = this.buildModelPageMenu(
            route,
            pool === "gemini" || pool === "third_party" ? pool : "all",
            page,
            rec.ownerUserId,
          );
          await this.answerCallbackSafe(cb.id);
          if (msgId) {
            await this.editMessageSafe(rec.chatId, msgId, menu.text, {
              inline_keyboard: menu.keyboard,
            });
          }
          return;
        }
        case "model_select": {
          const modelId = String(rec.payload.modelId ?? "");
          const res = await this.opts.bridge.setModel(modelId);
          await this.answerCallbackSafe(cb.id, res.message);
          if (msgId) {
            await this.editMessageSafe(rec.chatId, msgId, `✓ ${res.message}`, {
              inline_keyboard: [],
            });
          }
          return;
        }
        case "sessions_page": {
          const page = Number(rec.payload.page ?? 0);
          const menu = this.buildSessionsPageMenu(route, page, rec.ownerUserId);
          await this.answerCallbackSafe(cb.id);
          if (msgId) {
            await this.editMessageSafe(rec.chatId, msgId, menu.text, {
              inline_keyboard: menu.keyboard,
            });
          }
          return;
        }
        case "session_resume": {
          const sid = String(rec.payload.sessionId ?? "");
          const res = await this.opts.bridge.resumeSession(sid);
          if (res.ok) {
            const resolvedSid = this.opts.bridge.getSnapshot().sessionId;
            if (resolvedSid) this.setRouteSession(route.key, resolvedSid);
          }
          await this.answerCallbackSafe(cb.id, res.message);
          if (msgId) {
            await this.editMessageSafe(rec.chatId, msgId, `✓ ${res.message}`, {
              inline_keyboard: [],
            });
          }
          return;
        }
        case "mode_select": {
          const modeId = String(rec.payload.modeId ?? "default");
          const res = await this.opts.bridge.setMode(modeId);
          await this.answerCallbackSafe(cb.id, res.message);
          if (msgId) {
            await this.editMessageSafe(rec.chatId, msgId, `✓ ${res.message}`, {
              inline_keyboard: [],
            });
          }
          return;
        }
        case "effort_select": {
          const effort = String(rec.payload.effort ?? "high");
          const res = await this.opts.bridge.setEffort(effort);
          await this.answerCallbackSafe(cb.id, res.message);
          if (msgId) {
            await this.editMessageSafe(
              rec.chatId,
              msgId,
              res.ok ? `✓ ${res.message}` : `⚠ ${res.message}`,
              { inline_keyboard: [] },
            );
          }
          return;
        }
        case "artifact_open": {
          const name = String(rec.payload.name ?? "");
          const sid = String(rec.payload.sessionId ?? this.opts.bridge.getSnapshot().sessionId ?? "");
          const doc = readSessionArtifact(sid, name);
          if (!doc) {
            await this.answerCallbackSafe(cb.id, "Artifact not found");
            return;
          }
          await this.answerCallbackSafe(cb.id, `Sending full ${doc.name}…`);
          await this.deliverFullArtifact(route, doc, sid, actorUserId);
          return;
        }
        case "artifact_download": {
          const name = String(rec.payload.name ?? "");
          const sid = String(rec.payload.sessionId ?? this.opts.bridge.getSnapshot().sessionId ?? "");
          const doc = readSessionArtifact(sid, name);
          if (!doc) {
            await this.answerCallbackSafe(cb.id, "Artifact not found");
            return;
          }
          await this.answerCallbackSafe(cb.id, `Uploading ${doc.name}…`);
          const docRes = await this.api<{ message_id: number }>("sendDocument", {
            chat_id: rec.chatId,
            ...(rec.threadId !== undefined ? { message_thread_id: rec.threadId } : {}),
            filename: doc.name,
            mimeType: "text/markdown; charset=utf-8",
            content: doc.content,
            caption: `📄 ${doc.name} · ${doc.status.toUpperCase()} (${doc.lineCount}L · ${formatFileSize(Buffer.byteLength(doc.content, "utf8"))})`,
          });
          if (!docRes.ok) {
            await this.sendTextSafe(
              rec.chatId,
              `⚠ Failed to upload \`${doc.name}\`: ${docRes.description ?? "Telegram sendDocument failed"}`,
              { threadId: rec.threadId },
            );
          }
          return;
        }
        case "artifact_approve": {
          const name = String(rec.payload.name ?? "");
          const sid = String(rec.payload.sessionId ?? this.opts.bridge.getSnapshot().sessionId ?? "");
          const doc = readSessionArtifact(sid, name);
          if (!doc) {
            await this.answerCallbackSafe(cb.id, "Artifact not found");
            return;
          }
          markArtifactReviewStatus(sid, doc.name, "approved");
          await this.answerCallbackSafe(cb.id, `Approved ${doc.name}`);
          if (msgId) {
            await this.editMessageSafe(rec.chatId, msgId, `✓ Approved \`${doc.name}\` — proceeding…`, {
              inline_keyboard: [],
            });
          }
          this.enqueuePrompt(route, formatArtifactApprovalPrompt(doc));
          return;
        }
        case "artifact_comment": {
          const name = String(rec.payload.name ?? "");
          const sid = String(rec.payload.sessionId ?? this.opts.bridge.getSnapshot().sessionId ?? "");
          this.pendingFreeTextReply.set(`${route.key}:${actorUserId}`, {
            userId: actorUserId,
            kind: "artifact_comment",
            label: name,
            artifactName: name,
            sessionId: sid,
            createdAt: Date.now(),
          });
          await this.answerCallbackSafe(cb.id, `Reply with feedback for ${name}`);
          await this.sendTextSafe(
            rec.chatId,
            `💬 Reply with your review comment for \`${name}\` (optional line prefix like \`L12-L18: clarify error handling\`):`,
            { threadId: rec.threadId },
          );
          return;
        }
        case "artifact_send_comments": {
          const name = String(rec.payload.name ?? "");
          const sid = String(rec.payload.sessionId ?? this.opts.bridge.getSnapshot().sessionId ?? "");
          const doc = readSessionArtifact(sid, name);
          if (!doc || doc.comments.length === 0) {
            await this.answerCallbackSafe(cb.id, "No pinned comments to send");
            return;
          }
          markArtifactReviewStatus(sid, doc.name, "changes_requested");
          await this.answerCallbackSafe(cb.id, `Sending ${doc.comments.length} comment(s)…`);
          if (msgId) {
            await this.editMessageSafe(
              rec.chatId,
              msgId,
              `📨 Sent ${doc.comments.length} comment(s) on \`${doc.name}\``,
              { inline_keyboard: [] },
            );
          }
          this.enqueuePrompt(route, formatArtifactCommentsPrompt(doc, doc.comments));
          return;
        }
        case "verbose_select": {
          const mode = String(rec.payload.mode ?? "compact") as ToolVerbosityMode;
          if ((VALID_VERBOSITY_MODES as readonly string[]).includes(mode)) {
            this.toolVerbosity = mode;
          }
          await this.answerCallbackSafe(cb.id, `Verbosity: ${this.toolVerbosity}`);
          if (msgId) {
            await this.editMessageSafe(
              rec.chatId,
              msgId,
              `✓ Tool verbosity set to \`${this.toolVerbosity}\``,
              { inline_keyboard: [] },
            );
          }
          return;
        }
        case "status_action": {
          const op = String(rec.payload.op ?? "");
          if (op === "compact") {
            await this.answerCallbackSafe(cb.id, "Running /compact…");
            if (msgId) await this.api("editMessageReplyMarkup", { chat_id: rec.chatId, message_id: msgId, reply_markup: { inline_keyboard: [] } });
            this.enqueuePrompt(route, "/compact");
          } else if (op === "pivot") {
            const res = await this.opts.bridge.pivotModel();
            await this.answerCallbackSafe(cb.id, res.message);
            if (msgId) await this.api("editMessageReplyMarkup", { chat_id: rec.chatId, message_id: msgId, reply_markup: { inline_keyboard: [] } });
            await this.sendTextSafe(rec.chatId, res.ok ? `⇄ ${res.message}` : `⚠ ${res.message}`, {
              threadId: rec.threadId,
              disableHtml: true,
            });
          } else if (op === "new") {
            const res = await this.opts.bridge.newSession();
            if (res.ok) {
              const sid = this.opts.bridge.getSnapshot().sessionId;
              if (sid) this.setRouteSession(route.key, sid);
            }
            await this.answerCallbackSafe(cb.id, res.message);
            if (msgId) await this.api("editMessageReplyMarkup", { chat_id: rec.chatId, message_id: msgId, reply_markup: { inline_keyboard: [] } });
            await this.sendTextSafe(rec.chatId, `✦ ${res.message}`, {
              threadId: rec.threadId,
              disableHtml: true,
            });
          } else if (op === "pause" || op === "unpause") {
            const pause = op === "pause";
            this.opts.bridge.setPaused(pause, `Toggled from Telegram /status (${op})`);
            await this.answerCallbackSafe(cb.id, pause ? "ESTOP engaged" : "Resumed");
            if (msgId) await this.api("editMessageReplyMarkup", { chat_id: rec.chatId, message_id: msgId, reply_markup: { inline_keyboard: [] } });
            await this.sendTextSafe(
              rec.chatId,
              pause ? "🛑 **ESTOP ACTIVE**" : "▶ **ESTOP cleared** — Antigravity resumed.",
              { threadId: rec.threadId },
            );
          } else if (op === "work_refresh") {
            const dir = this.getProfileDir();
            const outcome = applyWorkCommand("status", {
              actorOwner: "local",
              owner: "local",
              surface: "telegram",
              dir,
            });
            await this.answerCallbackSafe(cb.id, "Work ledger refreshed");
            if (msgId) {
              await this.editMessageSafe(
                rec.chatId,
                msgId,
                this.scrub(outcome.message),
                route.isPrivate
                  ? this.buildWorkInlineKeyboard(outcome.snapshot, route, rec.ownerUserId)
                  : undefined,
              );
            }
          } else if (op === "work_quota") {
            const dir = this.getProfileDir();
            const outcome = applyQuotaAutopilotCommand("status", {
              dir,
              quota: this.opts.bridge.getSnapshot().quota,
            });
            await this.answerCallbackSafe(cb.id, "Loaded quota status");
            await this.sendTextSafe(rec.chatId, this.scrub(outcome.message), {
              threadId: rec.threadId,
            });
          } else if (op === "work_release") {
            if (!route.isPrivate) {
              await this.answerCallbackSafe(cb.id, "Private DM required", true);
              return;
            }
            const pool = String(rec.payload.pool ?? "").trim().toLowerCase();
            if (pool !== "gemini" && pool !== "third_party") {
              await this.answerCallbackSafe(cb.id, `Invalid pool "${pool}"`, true);
              return;
            }
            const dir = this.getProfileDir();
            const rel = applyQuotaAutopilotCommand(`release ${pool}`, { dir });
            const refreshed = applyWorkCommand("status", {
              actorOwner: "local",
              owner: "local",
              surface: "telegram",
              dir,
            });
            await this.answerCallbackSafe(
              cb.id,
              rel.mutated ? `Released ${pool} reserve` : "No active reserve",
            );
            if (msgId) {
              await this.editMessageSafe(
                rec.chatId,
                msgId,
                this.scrub(`${rel.message}\n\n${refreshed.message}`),
                this.buildWorkInlineKeyboard(refreshed.snapshot, route, rec.ownerUserId),
              );
            }
          }
          return;
        }
        case "daemon_restart": {
          if (!route.isPrivate) {
            await this.answerCallbackSafe(cb.id, "Restart is restricted to private DM", true);
            return;
          }
          writeRestartMarkers(
            { chatId: rec.chatId, threadId: rec.threadId, reason: "telegram /update restart button" },
            this.stateDir,
          );
          await this.answerCallbackSafe(cb.id, "Restarting Aeolus daemon…");
          if (msgId) {
            await this.api("editMessageReplyMarkup", {
              chat_id: rec.chatId,
              message_id: msgId,
              reply_markup: { inline_keyboard: [] },
            });
          }
          await this.sendTextSafe(
            rec.chatId,
            "🔄 **Restarting Aeolus daemon…** I'll message you here once back online (~5s).",
            { threadId: rec.threadId },
          );
          const res = this.opts.onRestartRequested
            ? await this.opts.onRestartRequested()
            : scheduleDetachedDaemonRestart();
          if (!res.ok) {
            await this.sendTextSafe(rec.chatId, `⚠ ${res.message}`, {
              threadId: rec.threadId,
              disableHtml: true,
            });
          }
          return;
        }
        case "approval_always": {
          const approvalId = String(rec.payload.approvalId ?? "");
          const pending = this.opts.bridge.getSnapshot().pendingApproval;
          if (!pending || pending.approvalId !== approvalId) {
            await this.answerCallbackSafe(cb.id, "Already resolved or expired");
            return;
          }
          const res = this.opts.bridge.approveAlways(approvalId);
          await this.answerCallbackSafe(cb.id, res.message);
          return;
        }
        case "approval_details": {
          const approvalId = String(rec.payload.approvalId ?? "");
          const pending = this.opts.bridge.getSnapshot().pendingApproval;
          if (!pending || pending.approvalId !== approvalId) {
            await this.answerCallbackSafe(cb.id, "Already resolved or expired");
            return;
          }
          await this.answerCallbackSafe(cb.id, "Sending full details…");
          const detail = pending.detailPreview;
          const fullBody = this.scrub(
            detail?.body ||
              (typeof pending.rawInput === "string"
                ? pending.rawInput
                : JSON.stringify(pending.rawInput ?? {}, null, 2)),
          ).trim();
          const lang = detail?.filetype === "diff" ? "diff" : detail?.filetype === "bash" ? "bash" : "json";
          const header = `🔍 **${detail?.headline ?? pending.title}**`;
          const maxBody = 3200;
          const clipped =
            fullBody.length > maxBody
              ? `${fullBody.slice(0, maxBody).trimEnd()}\n… (+${fullBody.length - maxBody} chars)`
              : fullBody;
          await this.sendTextSafe(
            rec.chatId,
            `${header}\n\`\`\`${lang}\n${clipped || "(empty)"}\n\`\`\``,
            { threadId: rec.threadId },
          );
          return;
        }
        case "deny_steer": {
          const approvalId = String(rec.payload.approvalId ?? "");
          const title = String(rec.payload.title ?? "tool");
          const pending = this.opts.bridge.getSnapshot().pendingApproval;
          if (!pending || pending.approvalId !== approvalId) {
            await this.answerCallbackSafe(cb.id, "Already resolved or expired");
            return;
          }
          this.opts.bridge.respondPermission(approvalId, null, "Denied — awaiting steering reply");
          this.opts.bridge.cancelTurn();
          this.pendingFreeTextReply.set(`${route.key}:${actorUserId}`, {
            userId: actorUserId,
            kind: "deny_steer",
            label: title,
            createdAt: Date.now(),
          });
          await this.answerCallbackSafe(cb.id, "Denied — send your steering instruction");
          await this.sendTextSafe(
            rec.chatId,
            `💬 Denied \`${title}\`. Reply with what you want Antigravity to do instead:`,
            { threadId: rec.threadId },
          );
          return;
        }
        case "choice_select": {
          const choice = String(rec.payload.choice ?? "");
          await this.answerCallbackSafe(cb.id, `Selected: ${choice}`);
          if (msgId) {
            await this.api("editMessageReplyMarkup", {
              chat_id: rec.chatId,
              message_id: msgId,
              reply_markup: { inline_keyboard: [] },
            });
          }
          await this.sendTextSafe(rec.chatId, `✓ Selected: **${choice}**`, {
            threadId: rec.threadId,
            disableNotification: this.opts.notifications === "important",
          });
          this.enqueuePrompt(route, choice);
          return;
        }
        case "choice_toggle": {
          const groupId = String(rec.payload.groupId ?? "");
          const idx = Number(rec.payload.index ?? -1);
          const st = this.multiChoices.get(groupId);
          if (!st || idx < 0 || idx >= st.spec.options.length) {
            await this.answerCallbackSafe(cb.id, "Choice menu expired");
            return;
          }
          if (st.selected.has(idx)) st.selected.delete(idx);
          else st.selected.add(idx);
          this.callbackStore.invalidateGroup(groupId);
          const nextKb = this.buildStructuredChoiceKeyboard(
            route,
            st.spec,
            groupId,
            st.ownerUserId,
            st.selected,
          );
          await this.answerCallbackSafe(cb.id, `${st.selected.size} selected`);
          await this.api("editMessageReplyMarkup", {
            chat_id: st.chatId,
            message_id: st.messageId,
            reply_markup: { inline_keyboard: nextKb },
          });
          return;
        }
        case "choice_submit": {
          const groupId = String(rec.payload.groupId ?? "");
          const st = this.multiChoices.get(groupId);
          if (!st) {
            await this.answerCallbackSafe(cb.id, "Choice menu expired");
            return;
          }
          const picked = [...st.selected]
            .sort((a, b) => a - b)
            .map((i) => st.spec.options[i])
            .filter(Boolean);
          if (picked.length === 0) {
            // Re-register buttons since oneShot invalidated group when user submitted empty
            const rebuiltKb = this.buildStructuredChoiceKeyboard(
              route,
              st.spec,
              groupId,
              st.ownerUserId,
              st.selected,
            );
            await this.api("editMessageReplyMarkup", {
              chat_id: st.chatId,
              message_id: st.messageId,
              reply_markup: { inline_keyboard: rebuiltKb },
            });
            await this.answerCallbackSafe(cb.id, "Select at least one option first", true);
            return;
          }
          this.multiChoices.delete(groupId);
          const answerText = picked.join(", ");
          await this.answerCallbackSafe(cb.id, `Submitted ${picked.length} choice(s)`);
          await this.api("editMessageReplyMarkup", {
            chat_id: st.chatId,
            message_id: st.messageId,
            reply_markup: { inline_keyboard: [] },
          });
          await this.sendTextSafe(st.chatId, `✓ Selected: **${answerText}**`, {
            threadId: st.threadId,
            disableNotification: this.opts.notifications === "important",
          });
          this.enqueuePrompt(route, answerText);
          return;
        }
        case "choice_other": {
          const groupId = String(rec.payload.groupId ?? "");
          this.multiChoices.delete(groupId);
          this.pendingFreeTextReply.set(`${route.key}:${actorUserId}`, {
            userId: actorUserId,
            kind: "other_choice",
            label: String(rec.payload.question ?? "choice"),
            createdAt: Date.now(),
          });
          await this.answerCallbackSafe(cb.id, "Type your answer below");
          if (msgId) {
            await this.api("editMessageReplyMarkup", {
              chat_id: rec.chatId,
              message_id: msgId,
              reply_markup: { inline_keyboard: [] },
            });
          }
          await this.sendTextSafe(rec.chatId, "✏️ Reply with your custom answer:", {
            threadId: rec.threadId,
          });
          return;
        }
        case "hatch_approve": {
          const hatchId = String(rec.payload.hatchId ?? "");
          const commitRes = commitPendingHatch(hatchId, { surface: "telegram" });
          await this.answerCallbackSafe(cb.id, commitRes.ok ? "Hatched & activated" : "Unable to activate");
          if (msgId) {
            await this.api("editMessageReplyMarkup", {
              chat_id: rec.chatId,
              message_id: msgId,
              reply_markup: { inline_keyboard: [] },
            });
          }
          if (commitRes.ok) {
            const rot = await this.opts.bridge.newSession();
            if (rot.ok) {
              const sid = this.opts.bridge.getSnapshot().sessionId;
              if (sid) this.setRouteSession(route.key, sid);
            }
          }
          await this.sendTextSafe(rec.chatId, commitRes.message, {
            threadId: rec.threadId,
          });
          return;
        }
        case "hatch_view": {
          const hatchId = String(rec.payload.hatchId ?? "");
          const pending = getPendingHatch(hatchId);
          if (!pending) {
            await this.answerCallbackSafe(cb.id, "Hatch Card expired", true);
            return;
          }
          await this.answerCallbackSafe(cb.id, "Showing full files");
          await this.sendTextSafe(rec.chatId, this.scrub(formatHatchFullFiles(pending)), {
            threadId: rec.threadId,
          });
          return;
        }
        case "hatch_tweak": {
          const hatchId = String(rec.payload.hatchId ?? "");
          if (hatchId) {
            updatePendingHatchStatus(hatchId, "tweaking");
          }
          await this.answerCallbackSafe(cb.id, "Tell me what to adjust");
          if (msgId) {
            await this.api("editMessageReplyMarkup", {
              chat_id: rec.chatId,
              message_id: msgId,
              reply_markup: { inline_keyboard: [] },
            });
          }
          await this.sendTextSafe(
            rec.chatId,
            "✏️ Tell me what you'd like to tweak (name, vibe, preferences, or any file) and I'll propose an updated Hatch Card.",
            { threadId: rec.threadId },
          );
          return;
        }
        case "hatch_skip": {
          skipOnboarding(undefined, { surface: "telegram" });
          await this.answerCallbackSafe(cb.id, "Onboarding skipped");
          if (msgId) {
            await this.api("editMessageReplyMarkup", {
              chat_id: rec.chatId,
              message_id: msgId,
              reply_markup: { inline_keyboard: [] },
            });
          }
          const rot = await this.opts.bridge.newSession();
          if (rot.ok) {
            const sid = this.opts.bridge.getSnapshot().sessionId;
            if (sid) this.setRouteSession(route.key, sid);
          }
          await this.sendTextSafe(
            rec.chatId,
            "✓ Onboarding skipped and `BOOTSTRAP.md` archived (0 extra tokens). Run `/onboard` anytime to hatch later.",
            { threadId: rec.threadId },
          );
          return;
        }
        case "onboard_packs": {
          await this.answerCallbackSafe(cb.id, "Showing 7 curated Starter Packs");
          if (msgId) {
            await this.api("editMessageReplyMarkup", {
              chat_id: rec.chatId,
              message_id: msgId,
              reply_markup: { inline_keyboard: [] },
            });
          }
          const groupId = `onboard-packs-${Date.now()}`;
          const lines = [
            "📦 **Curated Starter Packs (1-Tap First-Breath)**",
            "",
            ...BUILTIN_STARTER_PACKS.map((p) => `- ${p.icon} **${p.name}** (\`${p.id}\`) — ${p.tagline}`),
            "",
            "_All reasoning runs 100% on first-party `agy` quota. Tap a pack to arm First-Breath hatching._",
          ];
          const buttons = BUILTIN_STARTER_PACKS.map((p) => ({
            text: `${p.icon} ${p.name}`,
            callback_data: this.callbackStore.register({
              action: "onboard_pack_pick",
              payload: { packId: p.id },
              ownerUserId: actorUserId,
              chatId: rec.chatId,
              threadId: rec.threadId,
              groupId,
              oneShot: true,
            }),
          }));
          const keyboard: Array<Array<{ text: string; callback_data: string }>> = [];
          for (let i = 0; i < buttons.length; i += 2) {
            keyboard.push(buttons.slice(i, i + 2));
          }
          keyboard.push([
            {
              text: "✕ Cancel",
              callback_data: this.callbackStore.register({
                action: "menu_close",
                ownerUserId: actorUserId,
                chatId: rec.chatId,
                threadId: rec.threadId,
                groupId,
                oneShot: true,
              }),
            },
          ]);
          await this.sendTextSafe(rec.chatId, lines.join("\n"), {
            threadId: rec.threadId,
            reply_markup: { inline_keyboard: keyboard },
          });
          return;
        }
        case "onboard_pack_pick": {
          const packId = String(rec.payload.packId ?? "").trim();
          const pack = BUILTIN_STARTER_PACKS.find((p) => p.id === packId);
          if (!pack) {
            await this.answerCallbackSafe(cb.id, "Pack not found");
            return;
          }
          const applied = applySpecialistPackToProfile(pack, {
            profileDir: this.getProfileDir(),
            cwd: this.opts.bridge.getSnapshot().cwd,
            surface: "telegram",
            rehatch: true,
          });
          await this.answerCallbackSafe(cb.id, applied.ok ? `Armed ${pack.name}` : "Pack apply failed");
          if (msgId) {
            await this.api("editMessageReplyMarkup", {
              chat_id: rec.chatId,
              message_id: msgId,
              reply_markup: { inline_keyboard: [] },
            });
          }
          if (!applied.ok) {
            await this.sendTextSafe(rec.chatId, `⚠ ${applied.message}`, { threadId: rec.threadId });
            return;
          }
          const rot = await this.opts.bridge.newSession();
          if (rot.ok) {
            const sid = this.opts.bridge.getSnapshot().sessionId;
            if (sid) this.setRouteSession(route.key, sid);
          }
          await this.sendTextSafe(
            rec.chatId,
            `${pack.icon} **Armed Starter Pack: ${pack.name}**\n${buildFirstBreathGreeting({ profile: getActiveProfile(), agentType: pack.id })}`,
            { threadId: rec.threadId },
          );
          return;
        }
        case "onboard_pick": {
          const pickedType = String(rec.payload.agentType ?? "default").trim();
          const started = startConversationalOnboarding(undefined, {
            agentType: pickedType,
            surface: "telegram",
          });
          await this.answerCallbackSafe(cb.id, `Armed ${started.agentType} onboarding`);
          if (msgId) {
            await this.api("editMessageReplyMarkup", {
              chat_id: rec.chatId,
              message_id: msgId,
              reply_markup: { inline_keyboard: [] },
            });
          }
          const rot = await this.opts.bridge.newSession();
          if (rot.ok) {
            const sid = this.opts.bridge.getSnapshot().sessionId;
            if (sid) this.setRouteSession(route.key, sid);
          }
          const skipToken = this.callbackStore.register({
            action: "hatch_skip",
            payload: { hatchId: "" },
            ownerUserId: actorUserId,
            chatId: rec.chatId,
            threadId: rec.threadId,
            groupId: `onboard-pick-skip-${Date.now()}`,
            oneShot: true,
          });
          const note = started.hadExistingIdentity
            ? "\n\n_(Your existing identity files stay untouched until you approve the new Hatch Card.)_"
            : "";
          await this.sendTextSafe(
            rec.chatId,
            `${buildFirstBreathGreeting({ profile: getActiveProfile(), agentType: started.agentType })}${note}`,
            {
              threadId: rec.threadId,
              reply_markup: {
                inline_keyboard: [[{ text: "✕ Skip onboarding", callback_data: skipToken }]],
              },
            },
          );
          return;
        }
        case "reminder_action": {
          const op = String(rec.payload.op ?? "");
          const remId = String(rec.payload.id ?? "");
          const dir = this.getProfileDir();
          if (msgId) {
            await this.api("editMessageReplyMarkup", {
              chat_id: rec.chatId,
              message_id: msgId,
              reply_markup: { inline_keyboard: [] },
            });
          }
          if (op === "snooze15" || op === "snooze60") {
            const mins = op === "snooze60" ? 60 : 15;
            const res = snoozeReminder(remId, mins, { dir });
            await this.answerCallbackSafe(cb.id, res.ok ? `Snoozed ${mins}m` : "Not found");
            await this.sendTextSafe(rec.chatId, this.scrub(res.message), { threadId: rec.threadId });
            return;
          }
          const res = completeReminder(remId, { dir });
          await this.answerCallbackSafe(cb.id, res.ok ? "Done" : "Not found");
          await this.sendTextSafe(rec.chatId, this.scrub(res.message), { threadId: rec.threadId });
          return;
        }
        case "mission_action": {
          const op = String(rec.payload.op ?? "");
          const misId = String(rec.payload.id ?? "");
          const dir = this.getProfileDir();
          if (msgId) {
            await this.api("editMessageReplyMarkup", {
              chat_id: rec.chatId,
              message_id: msgId,
              reply_markup: { inline_keyboard: [] },
            });
          }
          if (op === "pause") {
            const res = pauseMission(misId, dir);
            await this.answerCallbackSafe(cb.id, res.ok ? "Paused" : "Not found");
            await this.sendTextSafe(
              rec.chatId,
              res.ok ? `⏸ Paused mission [\`${res.mission.id}\`].` : `⚠ ${res.error}`,
              { threadId: rec.threadId },
            );
            return;
          }
          if (op === "resume") {
            const res = resumeMission(misId, { dir });
            await this.answerCallbackSafe(cb.id, res.ok ? "Resumed" : "Not found");
            await this.sendTextSafe(
              rec.chatId,
              res.ok
                ? `▶ Resumed mission [\`${res.mission.id}\`] (${res.mission.currentStep}/${res.mission.maxSteps} steps).`
                : `⚠ ${res.error}`,
              { threadId: rec.threadId },
            );
            return;
          }
          if (op === "diff") {
            const res = getMissionWorktreeDiff(misId, dir);
            await this.answerCallbackSafe(cb.id, res.ok ? "Diff ready" : "Error");
            await this.sendTextSafe(rec.chatId, this.scrub(res.ok ? res.summary : `⚠ ${res.error}`), {
              threadId: rec.threadId,
            });
            return;
          }
          if (op === "merge") {
            const res = mergeMissionWorktree(misId, dir);
            await this.answerCallbackSafe(cb.id, res.ok ? "Merged" : "Error");
            await this.sendTextSafe(rec.chatId, this.scrub(res.ok ? res.message : `⚠ ${res.error}`), {
              threadId: rec.threadId,
            });
            return;
          }
          if (op === "discard") {
            const res = discardMissionWorktree(misId, dir);
            await this.answerCallbackSafe(cb.id, res.ok ? "Discarded" : "Error");
            await this.sendTextSafe(rec.chatId, this.scrub(res.ok ? res.message : `⚠ ${res.error}`), {
              threadId: rec.threadId,
            });
            return;
          }
          const res = cancelMission(misId, dir);
          await this.answerCallbackSafe(cb.id, res.ok ? "Cancelled" : "Not found");
          await this.sendTextSafe(
            rec.chatId,
            res.ok ? `🛑 Cancelled mission [\`${res.mission.id}\`].` : `⚠ ${res.error}`,
            { threadId: rec.threadId },
          );
          return;
        }
        case "quota_pivot": {
          const res = await this.opts.bridge.pivotModel();
          await this.answerCallbackSafe(cb.id, res.ok ? "Pivoted" : "Unchanged");
          await this.sendTextSafe(rec.chatId, this.scrub(res.message), { threadId: rec.threadId });
          return;
        }
        case "sprite_action": {
          const op = String(rec.payload.op ?? "");
          const dir = this.getProfileDir();
          const snap = this.opts.bridge.getSnapshot();
          if (op === "on" || op === "off") {
            const next = saveSpriteActivityConfig(dir, { enabled: op === "on" });
            await this.answerCallbackSafe(cb.id, next.enabled ? "Sprite card ON" : "Sprite card OFF");
            if (msgId) {
              await this.api("editMessageReplyMarkup", {
                chat_id: rec.chatId,
                message_id: msgId,
                reply_markup: { inline_keyboard: [] },
              });
            }
            await this.sendTextSafe(
              rec.chatId,
              next.enabled
                ? `☀ Live companion activity card **enabled** (delay: \`${next.delayMs}ms\`).`
                : "🔇 Live companion activity card **disabled**.",
              { threadId: rec.threadId },
            );
            return;
          }
          if (op === "embody_status") {
            await this.answerCallbackSafe(cb.id, "Checking embodiment status");
            await this.sendTextSafe(
              rec.chatId,
              this.scrub(formatEmbodyStatus(getEmbodyStatus({ profileDir: dir, workspaceDir: snap.cwd }))),
              { threadId: rec.threadId },
            );
            return;
          }
          if (op === "test") {
            const st = String(rec.payload.state ?? "celebrating");
            if (!isSpriteActivityState(st)) {
              await this.answerCallbackSafe(cb.id, "Unknown sprite state");
              return;
            }
            const asset = resolveSpriteAsset(st, { profileDir: dir, workspaceDir: snap.cwd });
            if (!asset) {
              await this.answerCallbackSafe(cb.id, `No ${st} sprite installed`);
              return;
            }
            await this.answerCallbackSafe(cb.id, `Previewing ${st}`);
            const cached = this.spriteFileIds.get(asset);
            const res = await this.api<{ message_id?: number; animation?: { file_id?: string } }>("sendAnimation", {
              chat_id: rec.chatId,
              ...(rec.threadId !== undefined ? { message_thread_id: rec.threadId } : {}),
              caption: `${asset.sigil ?? "☀"} Sprite preview: ${st}`,
              ...(cached
                ? { animation: cached }
                : {
                    content: new Uint8Array(readFileSync(asset.path)),
                    filename: asset.filename,
                    mimeType: asset.mimeType,
                  }),
            });
            if (res.ok && res.result?.animation?.file_id) {
              this.spriteFileIds.set(asset, res.result.animation.file_id);
            }
            return;
          }
          await this.answerCallbackSafe(cb.id, "Unknown sprite action");
          return;
        }
        case "voice_action": {
          const op = String(rec.payload.op ?? "");
          const dir = this.getProfileDir();
          if (msgId) {
            await this.api("editMessageReplyMarkup", {
              chat_id: rec.chatId,
              message_id: msgId,
              reply_markup: { inline_keyboard: [] },
            });
          }
          if (op === "tools") {
            await this.answerCallbackSafe(cb.id, "Opening Tool Vault");
            const out = applyToolsCommand("list", { dir });
            await this.sendTextSafe(rec.chatId, this.scrub(out.message), { threadId: rec.threadId });
            return;
          }
          if (op === "test") {
            await this.answerCallbackSafe(cb.id, "Synthesizing voice preview…");
            const sent = await this.sendVoiceReplySafe(
              rec.chatId,
              "Hey — voice presence is live. I'm right here whenever you want to talk.",
              { threadId: rec.threadId, explicit: true },
            );
            if (!sent.ok) {
              await this.sendTextSafe(
                rec.chatId,
                `⚠ Voice preview failed: ${this.scrub(sent.error ?? "error")}`,
                { threadId: rec.threadId },
              );
            }
            return;
          }
          const out = applyVoiceCommand(op, { dir });
          await this.answerCallbackSafe(cb.id, out.ok ? `Voice: ${op}` : "Voice update failed");
          await this.sendTextSafe(rec.chatId, this.scrub(out.message), { threadId: rec.threadId });
          return;
        }
        case "presence_action": {
          const op = String(rec.payload.op ?? "");
          const dir = this.opts.bridge.getOnboardingDir();
          const snap = this.opts.bridge.getSnapshot();
          const activeType = resolveAgentTypeForDir(dir, { cwd: snap.cwd }).id;
          const defaultMode = activeType === "ops" ? "ops" : "companion";

          if (msgId) {
            await this.api("editMessageReplyMarkup", {
              chat_id: rec.chatId,
              message_id: msgId,
              reply_markup: { inline_keyboard: [] },
            });
          }

          if (op === "dream") {
            await this.answerCallbackSafe(cb.id, "Running dream memory consolidation…");
            void runProactiveDreamTick({
              messages: snap.messages,
              dir,
              force: true,
              defaultMode,
              estopActive: this.opts.bridge.getSnapshot().paused,
              bridgeBusy: this.opts.bridge.isBusy(),
            }).then(async (res) => {
              const msg = res.result ? res.result.message : `⏸ Dream skipped: ${res.reason}`;
              await this.sendTextSafe(rec.chatId, this.scrub(msg), { threadId: rec.threadId });
              this.opts.bridge.broadcastSnapshot();
            });
            return;
          }

          if (op === "ping") {
            await this.answerCallbackSafe(cb.id, "Running live proactive check-in…");
            void runProactivePresenceTick({
              dir,
              force: true,
              defaultMode,
              estopActive: this.opts.bridge.getSnapshot().paused,
              bridgeBusy: this.opts.bridge.isBusy(),
              invokeCheckIn: (pulsePrompt) =>
                this.opts.bridge.runProactiveCheckIn(pulsePrompt, { timeoutMs: 90_000 }),
              onDeliver: async (text) => {
                await this.sendTextSafe(rec.chatId, this.scrub(text), { threadId: rec.threadId });
              },
            }).then(async (res) => {
              if (!res.delivered) {
                const msg = res.error
                  ? `⚠ Proactive check-in error: ${res.error}`
                  : res.silent
                    ? "🤫 Agent checked in silently (`<aeolus-silent />`)."
                    : `⏸ Proactive check-in skipped: ${res.reason}`;
                await this.sendTextSafe(rec.chatId, msg, { threadId: rec.threadId });
              }
              this.opts.bridge.broadcastSnapshot();
            });
            return;
          }

          const cmdArg =
            op === "on"
              ? "on"
              : op === "off"
                ? "off"
                : op === "quiet_off"
                  ? "quiet off"
                  : op === "quiet_default"
                    ? "quiet 22:00-08:00"
                    : "status";
          const outcome = applyPresenceCommand(cmdArg, {
            dir,
            defaultMode,
            estopActive: snap.paused,
          });
          this.opts.bridge.broadcastSnapshot();
          await this.answerCallbackSafe(cb.id, outcome.ok ? "Updated presence" : "Update failed");
          await this.sendTextSafe(
            rec.chatId,
            this.scrub(`${outcome.message}\n\n${formatProactiveStatusCard(dir, { estopActive: snap.paused })}`),
            { threadId: rec.threadId },
          );
          return;
        }
      }
      return;
    }

    // Legacy & Approval callbacks below (kept for backwards compatibility)

    // Tool permission callback: `ap:<approvalId>:<optionIdx|deny>`
    if (data.startsWith("ap:")) {
      const [, approvalId, choice] = data.split(":");
      const pending = this.opts.bridge.getSnapshot().pendingApproval;
      if (!pending || pending.approvalId !== approvalId) {
        await this.answerCallbackSafe(cb.id, "Already resolved or expired");
        return;
      }

      let optionId: string | null = null;
      if (choice !== "deny") {
        const idx = Number.parseInt(choice, 10);
        optionId = Number.isFinite(idx) ? (pending.options[idx]?.optionId ?? null) : null;
      }

      const res = this.opts.bridge.respondPermission(approvalId, optionId);
      await this.answerCallbackSafe(cb.id, res.message);
      return;
    }

    // Inline model switcher: `md:<index>`
    if (data.startsWith("md:")) {
      const idx = Number.parseInt(data.slice(3), 10);
      const model = this.opts.bridge.getSnapshot().models[idx];
      if (!model) {
        await this.answerCallbackSafe(cb.id, "Model not found");
        return;
      }
      const res = await this.opts.bridge.setModel(model.modelId);
      await this.answerCallbackSafe(cb.id, res.message);
      if (chatId && cb.message?.message_id) {
        await this.editMessageSafe(chatId, cb.message.message_id, `✓ ${res.message}`, {
          inline_keyboard: [],
        });
      }
      return;
    }

    // Inline session resumer: `rs:<sessionIdPrefix>`
    if (data.startsWith("rs:")) {
      const sid = data.slice(3);
      const res = await this.opts.bridge.resumeSession(sid);
      if (res.ok && chatId !== null) {
        const resolvedSid = this.opts.bridge.getSnapshot().sessionId;
        if (resolvedSid) {
          this.setRouteSession(makeTelegramRoute(chatId, threadId).key, resolvedSid);
        }
      }
      await this.answerCallbackSafe(cb.id, res.message);
      if (chatId && cb.message?.message_id) {
        await this.editMessageSafe(chatId, cb.message.message_id, `✓ ${res.message}`, {
          inline_keyboard: [],
        });
      }
      return;
    }

    // Legacy unverified `wk:*` buttons are rejected — Work buttons now go through `callbackStore` (`cb:*`).
    if (data.startsWith("wk:")) {
      await this.answerCallbackSafe(cb.id, "Work menu expired — run /work to refresh", true);
      return;
    }

    await this.answerCallbackSafe(cb.id);
  }

  private buildWorkInlineKeyboard(
    snapshot: { activeReserves?: Array<{ pool: string }> } | undefined,
    route: TelegramRoute,
    ownerUserId?: string,
  ): { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> } {
    const reg = (op: "work_refresh" | "work_quota" | "work_release", pool?: string): string =>
      this.callbackStore.register({
        action: "status_action",
        payload: pool ? { op, pool } : { op },
        ownerUserId,
        chatId: route.chatId,
        threadId: route.threadId,
      });
    const rows: Array<Array<{ text: string; callback_data: string }>> = [
      [
        { text: "🔄 Refresh", callback_data: reg("work_refresh") },
        { text: "🔋 Quota Status", callback_data: reg("work_quota") },
      ],
    ];
    const reserves = snapshot?.activeReserves ?? [];
    if (reserves.length > 0) {
      rows.push(
        reserves
          .filter((r) => r.pool === "gemini" || r.pool === "third_party")
          .slice(0, 2)
          .map((r) => ({
            text: `🔓 Release ${r.pool} reserve`,
            callback_data: reg("work_release", r.pool),
          })),
      );
    }
    return { inline_keyboard: rows };
  }

  private async sendSafeFileToChat(
    route: TelegramRoute,
    rawPath: string,
    caption?: string,
  ): Promise<{ ok: boolean; error?: string }> {
    const snap = this.opts.bridge.getSnapshot();
    const sid = this.routeSessions.get(route.key) ?? snap.sessionId;
    const resolved = resolveSafeOutboundFile(rawPath, {
      cwd: snap.cwd,
      sessionId: sid,
    });
    if (!resolved.ok) {
      return { ok: false, error: resolved.error };
    }
    const defaultCaption = `📄 ${resolved.filename} (${formatFileSize(resolved.sizeBytes)})`;
    const finalCaption = caption ? `${this.scrub(caption)} — ${resolved.filename}` : defaultCaption;
    const isInlineImage =
      (resolved.mimeType === "image/png" ||
        resolved.mimeType === "image/jpeg" ||
        resolved.mimeType === "image/webp") &&
      resolved.sizeBytes <= 10 * 1024 * 1024;
    if (isInlineImage) {
      const photoRes = await this.api<{ message_id: number }>("sendPhoto", {
        chat_id: route.chatId,
        ...(route.threadId !== undefined ? { message_thread_id: route.threadId } : {}),
        filename: resolved.filename,
        mimeType: resolved.mimeType,
        content: resolved.bytes,
        caption: finalCaption,
      });
      if (photoRes.ok) return { ok: true };
      // Fall back to sendDocument for tall full-page screenshots rejected by Telegram photo dimensions
    }
    const res = await this.api<{ message_id: number }>("sendDocument", {
      chat_id: route.chatId,
      ...(route.threadId !== undefined ? { message_thread_id: route.threadId } : {}),
      filename: resolved.filename,
      mimeType: resolved.mimeType,
      content: resolved.bytes,
      caption: finalCaption,
    });
    if (!res.ok) {
      return { ok: false, error: res.description ?? "Telegram sendDocument failed" };
    }
    return { ok: true };
  }

  private async deliverFullArtifact(
    route: TelegramRoute,
    doc: NonNullable<ReturnType<typeof readSessionArtifact>>,
    sessionId: string,
    ownerUserId?: string,
  ): Promise<void> {
    const { chatId, threadId } = route;
    const threadOpt = threadId !== undefined ? { threadId } : {};
    const commentLines =
      doc.comments.length > 0
        ? "\n\n**Pinned Comments:**\n" +
          doc.comments
            .map((c) => `- \`${formatArtifactLineRef(c.startLine, c.endLine)}\`: ${c.text}`)
            .join("\n")
        : "";
    const groupId = `art-${Date.now()}-${randomBytes(2).toString("hex")}`;
    const actionRow: Array<{ text: string; callback_data?: string; url?: string }> = [
      {
        text: "✓ Approve",
        callback_data: this.callbackStore.register({
          action: "artifact_approve",
          payload: { name: doc.name, sessionId },
          ownerUserId,
          chatId,
          threadId,
          groupId,
        }),
      },
      {
        text: "💬 Comment",
        callback_data: this.callbackStore.register({
          action: "artifact_comment",
          payload: { name: doc.name, sessionId },
          ownerUserId,
          chatId,
          threadId,
          groupId,
        }),
      },
      {
        text: "📎 Send .md",
        callback_data: this.callbackStore.register({
          action: "artifact_download",
          payload: { name: doc.name, sessionId },
          ownerUserId,
          chatId,
          threadId,
          groupId,
        }),
      },
    ];
    const keyboard: Array<Array<{ text: string; callback_data?: string; url?: string }>> = [actionRow];
    if (doc.comments.length > 0) {
      keyboard.push([
        {
          text: `📨 Send ${doc.comments.length} Comment(s)`,
          callback_data: this.callbackStore.register({
            action: "artifact_send_comments",
            payload: { name: doc.name, sessionId },
            ownerUserId,
            chatId,
            threadId,
            groupId,
          }),
        },
      ]);
    }
    const webUrl = this.opts.getPublicWebUrl?.();
    if (webUrl) {
      keyboard.push([{ text: "🌐 Review in Mobile PWA", url: webUrl }]);
    }

    const fullHeader = `**Artifact:** \`${doc.name}\` · **${doc.status.toUpperCase()}** (${doc.lineCount}L)`;
    const fullMarkdown = `${fullHeader}\n\n${doc.content}${commentLines}`;

    // Always attach the raw .md document for longer artifacts (>3400 chars) so the user can open/read it natively
    if (doc.content.length > 3400) {
      await this.api<{ message_id: number }>("sendDocument", {
        chat_id: chatId,
        ...(threadId !== undefined ? { message_thread_id: threadId } : {}),
        filename: doc.name,
        mimeType: "text/markdown; charset=utf-8",
        content: doc.content,
        caption: `📄 ${doc.name} · ${doc.status.toUpperCase()} (${doc.lineCount}L · ${formatFileSize(Buffer.byteLength(doc.content, "utf8"))})`,
      });
    }

    // Deliver the COMPLETE artifact inline (zero truncation — sendTextSafe auto-chunks HTML-aware across messages)
    await this.sendTextSafe(chatId, fullMarkdown, {
      ...threadOpt,
      reply_markup: { inline_keyboard: keyboard },
    });
  }

  private resetProseSegmentState(): void {
    this.streamMessageId = null;
    this.streamBuried = false;
    this.streamLastSentAt = 0;
    this.streamLastSentLen = 0;
    this.lastOverflowPreview = null;
    this.streamHasProse = false;
    this.usedNativeDraft = false;
    this.activeDraftId = ++this.draftSeq;
  }

  private resetStreamState(): void {
    this.resetProseSegmentState();
    this.clearThinkingSpriteTimer();
    this.progressMessageId = null;
    this.progressIsAnimation = false;
    this.progressSpriteState = null;
    this.progressBuried = false;
    this.progressLastSentAt = 0;
    this.progressSteps = [];
    this.streamFloodStrikes = 0;
    this.streamTools = [];
    this.draftDowngradedThisTurn = false;
  }

  private renderToolProgressPreview(): string {
    const sections: string[] = [];
    if (this.progressSteps.length > 0) {
      const doneCount = this.progressSteps.filter((s) => s.status === "done" || s.status === "skipped").length;
      const total = this.progressSteps.length;
      const barWidth = Math.min(8, Math.max(4, total));
      const filled = Math.round((doneCount / Math.max(1, total)) * barWidth);
      const bar = `${"█".repeat(filled)}${"░".repeat(Math.max(0, barWidth - filled))}`;
      const stepLines = this.progressSteps.slice(0, 8).map((s) => {
        const glyph =
          s.status === "done"
            ? "✓"
            : s.status === "in_progress"
              ? "▸"
              : s.status === "failed"
                ? "✕"
                : s.status === "skipped"
                  ? "–"
                  : "○";
        return `> ${glyph} ${s.title}`;
      });
      sections.push(`_Milestones (${doneCount}/${total})_ \`${bar}\`\n${stepLines.join("\n")}`);
    }
    const recent = this.streamTools.slice(-6);
    if (recent.length > 0) {
      const rows = recent.map((t) => {
        const glyph = t.status === "completed" ? "✓" : t.status === "failed" ? "✕" : "▸";
        const mult = t.count > 1 ? ` (×${t.count})` : "";
        if (this.toolVerbosity === "normal" && t.args) {
          return `> ${glyph} \`${t.title}\`${mult} — \`${t.args}\``;
        }
        if (this.toolVerbosity === "verbose") {
          const argPart = t.args ? ` — \`${t.args}\`` : "";
          const snipPart = t.snippet ? `\n>   _${t.snippet}_` : "";
          return `> ${glyph} \`${t.title}\`${mult}${argPart}${snipPart}`;
        }
        return `> ${glyph} \`${t.title}\`${mult}`;
      });
      sections.push(`_Working…_\n${rows.join("\n")}`);
    }
    return sections.join("\n\n") || "_Working…_";
  }

  private async handleBridgeEvent(event: BridgeEvent): Promise<void> {
    const route = this.activeRoute;
    if (!route) return;
    const { chatId, threadId } = route;
    const threadOpt = threadId !== undefined ? { threadId } : {};
    const silentProgress = this.opts.notifications === "important";

    if (event.type === "progress_message") {
      // Seal intermediate agent narration / milestone update into its own separate message
      // so progress updates NEVER merge into the final answer stream.
      const milestoneText = this.scrub(event.text).trim();
      if (this.opts.cleanupProgress && this.progressMessageId !== null) {
        await this.retireProgressBubble(chatId);
      } else if (this.progressMessageId !== null) {
        this.progressMessageId = null;
        this.progressBuried = false;
        this.progressLastSentAt = 0;
      }
      if (milestoneText) {
        if (this.streamMessageId !== null && !this.streamBuried) {
          const sealedId = this.streamMessageId;
          this.streamMessageId = null;
          const editRes = await this.editMessageDetailed(chatId, sealedId, milestoneText);
          if (!editRes.ok && !editRes.uncertain) {
            await this.deleteMessageSafe(chatId, sealedId);
            await this.sendTextSafe(chatId, milestoneText, {
              ...threadOpt,
              isStreamBubble: true,
              disableNotification: silentProgress,
            });
          }
        } else {
          if (this.streamMessageId !== null) {
            const staleId = this.streamMessageId;
            this.streamMessageId = null;
            await this.deleteMessageSafe(chatId, staleId);
          }
          await this.sendTextSafe(chatId, milestoneText, {
            ...threadOpt,
            isStreamBubble: true,
            disableNotification: silentProgress,
          });
        }
      }
      this.resetProseSegmentState();
      this.streamTools = [];
      return;
    }

    if (event.type === "tool_call") {
      const title = (event.toolCall.title || event.toolCall.kind || "tool").trim().slice(0, 48);
      const status = event.toolCall.status || "in_progress";
      if (this.toolVerbosity === "log") {
        this.logToolCallAudit(title, status, event.toolCall.rawInput);
        return;
      }
      if (this.toolVerbosity === "off") return;
      if (this.streamFloodStrikes >= MAX_FLOOD_STRIKES) return;

      // Capture structured checklist milestones when `update_steps` runs
      const rawIn = event.toolCall.rawInput as { steps?: unknown } | undefined;
      let hasMilestoneSteps = false;
      if (rawIn && Array.isArray(rawIn.steps)) {
        const parsedSteps = rawIn.steps
          .filter(
            (s): s is { title: string; status: string } =>
              Boolean(s) &&
              typeof s === "object" &&
              typeof (s as { title?: unknown }).title === "string" &&
              typeof (s as { status?: unknown }).status === "string",
          )
          .map((s) => ({ title: this.scrub(s.title).slice(0, 64), status: s.status }));
        if (parsedSteps.length > 0) {
          this.progressSteps = parsedSteps;
          hasMilestoneSteps = true;
        }
      }

      const argsStr =
        this.toolVerbosity === "normal" || this.toolVerbosity === "verbose"
          ? this.scrub(formatCompactToolArgs(event.toolCall.rawInput))
          : undefined;
      const snippetStr =
        this.toolVerbosity === "verbose" && event.toolCall.outputText
          ? this.scrub(event.toolCall.outputText).replace(/\s+/g, " ").trim().slice(0, 140)
          : undefined;

      // Avoid cluttering the live checklist card with a redundant `update_steps` tool row
      if (!hasMilestoneSteps) {
        const last = this.streamTools[this.streamTools.length - 1];
        if (last && last.title === title) {
          if (status === "in_progress" && last.status !== "in_progress") {
            last.count += 1;
          }
          last.status = status;
          if (argsStr) last.args = argsStr;
          if (snippetStr) last.snippet = snippetStr;
        } else {
          this.streamTools.push({ title, count: 1, status, args: argsStr, snippet: snippetStr });
        }
      }
      const now = Date.now();
      if (this.progressMessageId === null) {
        // Don't open a brand-new "Working…" bubble purely for an already-finished tool
        // (unless it carries a structured milestone checklist update).
        if (!hasMilestoneSteps && (status === "completed" || status === "failed")) return;
      } else if (!hasMilestoneSteps && now - this.progressLastSentAt < this.opts.streamDebounceMs) {
        return;
      }
      this.progressLastSentAt = now;
      this.clearThinkingSpriteTimer();
      const preview = this.renderToolProgressPreview();
      if (this.progressBuried && this.progressMessageId !== null) {
        await this.retireProgressBubble(chatId);
      }
      // Prefer auto-cleaning live-morphing sprite activity card when sprites are installed & enabled
      const spriteHandled = await this.openOrMorphSpriteActivityCard(
        chatId,
        threadId,
        "working",
        preview,
        this.spriteTurnGen,
      );
      if (spriteHandled) {
        return;
      }
      if (this.progressMessageId !== null && this.progressIsAnimation) {
        // Morph failed on an active animation card -> retire stale card cleanly before falling back to text
        await this.retireProgressBubble(chatId);
      }
      if (this.progressMessageId === null) {
        this.progressBuried = false;
        this.progressIsAnimation = false;
        this.progressSpriteState = null;
        this.progressMessageId = await this.sendTextSafe(chatId, preview, {
          ...threadOpt,
          isStreamBubble: true,
          disableNotification: silentProgress,
        });
      } else if (!this.progressIsAnimation) {
        await this.editMessageSafe(chatId, this.progressMessageId, preview, undefined, {
          allowTruncatePreview: true,
        });
      }
      return;
    }

    if (event.type === "delta") {
      if (this.opts.streamingTransport === "off" || this.streamFloodStrikes >= MAX_FLOOD_STRIKES) {
        return;
      }
      const activeText = event.segmentText ?? event.fullText;
      const firstProseChunk = !this.streamHasProse;
      const now = Date.now();
      const deltaChars = activeText.length - this.streamLastSentLen;
      if (firstProseChunk) {
        if (this.opts.streamDebounceMs > 0 && activeText.trim().length < 12) {
          return;
        }
      } else if (
        now - this.streamLastSentAt < this.opts.streamDebounceMs ||
        ((this.streamMessageId !== null || this.usedNativeDraft) && !this.streamBuried && deltaChars < 24)
      ) {
        return;
      }

      // Build sanitized, HTML-budgeted single-bubble streaming preview for ONLY the active prose segment
      const preview = buildTelegramStreamingPreview(this.scrub(activeText), 3850, " ▍");
      if (!preview.markdown) return;
      this.streamHasProse = true;

      // Deduplicate identical overflow previews so we don't spam Telegram edit/draft calls
      if (preview.overflowed && this.lastOverflowPreview === preview.html) {
        this.streamLastSentLen = activeText.length;
        return;
      }
      this.streamLastSentAt = now;
      this.streamLastSentLen = activeText.length;
      if (preview.overflowed) {
        this.lastOverflowPreview = preview.html;
      }

      // Retire transient tool-progress bubble cleanly when active prose starts streaming
      if (firstProseChunk && this.progressMessageId !== null) {
        if (this.opts.cleanupProgress) {
          await this.retireProgressBubble(chatId);
        } else {
          this.progressMessageId = null;
          this.progressBuried = false;
          this.progressLastSentAt = 0;
        }
      }

      // Bot API 9.5 native `sendMessageDraft` in private DMs when transport is "auto" or "draft"
      const draftCapable =
        (this.opts.streamingTransport === "auto" || this.opts.streamingTransport === "draft") &&
        route.isPrivate &&
        !this.draftDowngradedThisTurn;

      const wantDraft = draftCapable && this.streamMessageId === null;

      if (wantDraft) {
        if (!this.consumeEphemeralBudget(chatId, now)) return;
        const useDraftHtml =
          preview.html.length <= TELEGRAM_MAX_LEN &&
          telegramHtmlVisibleLength(preview.html) <= TELEGRAM_MAX_LEN;
        let draftRes = await this.api("sendMessageDraft", {
          chat_id: chatId,
          ...(threadId !== undefined ? { message_thread_id: threadId } : {}),
          draft_id: this.activeDraftId,
          text: useDraftHtml
            ? preview.html
            : sliceUtf16Safe(simplifyMarkdownForPlainFallback(preview.markdown), TELEGRAM_MAX_LEN),
          ...(useDraftHtml ? { parse_mode: "HTML" } : {}),
        });

        // Entity parse error on live draft: fall back to plain draft WITHOUT poisoning draft transport
        if (!draftRes.ok && useDraftHtml && classifyTelegramError(draftRes) === "parse_error") {
          draftRes = await this.api("sendMessageDraft", {
            chat_id: chatId,
            ...(threadId !== undefined ? { message_thread_id: threadId } : {}),
            draft_id: this.activeDraftId,
            text: sliceUtf16Safe(simplifyMarkdownForPlainFallback(preview.markdown), TELEGRAM_MAX_LEN),
          });
        }

        if (draftRes.ok) {
          this.usedNativeDraft = true;
          return;
        }
        const draftErr = classifyTelegramError(draftRes);
        if (draftErr === "flood") {
          this.streamFloodStrikes++;
          return;
        }
        // Gracefully downgrade this turn to legacy `editMessageText` (e.g. older Bot API or rejection)
        this.draftDowngradedThisTurn = true;
      }

      if (this.streamBuried && this.streamMessageId !== null) {
        const staleId = this.streamMessageId;
        this.streamMessageId = null;
        this.streamBuried = false;
        await this.deleteMessageSafe(chatId, staleId);
      }

      if (this.streamMessageId === null) {
        this.streamMessageId = await this.sendTextSafe(chatId, preview.markdown, {
          ...threadOpt,
          isStreamBubble: true,
          disableNotification: silentProgress,
        });
      } else {
        await this.editMessageSafe(chatId, this.streamMessageId, preview.markdown, undefined, {
          preRenderedHtml: preview.html,
          allowTruncatePreview: true,
        });
      }
      return;
    }

    if (event.type === "turn_done") {
      this.stopTyping();
      if (this.opts.cleanupProgress && this.progressMessageId !== null) {
        await this.retireProgressBubble(chatId);
      } else if (this.progressMessageId !== null) {
        this.progressMessageId = null;
        this.progressBuried = false;
        this.progressLastSentAt = 0;
      }
      const rawFinalText = event.hadProgressMessages
        ? (event.finalSegmentText ?? "").trim()
        : event.assistantText.trim();
      if (!rawFinalText && !event.stagedHatch && !event.hatchSkipped) {
        if (this.opts.cleanupProgress && this.streamMessageId !== null && !this.streamHasProse) {
          await this.deleteMessageSafe(chatId, this.streamMessageId);
        }
        this.resetStreamState();
        return;
      }

      // Extract optional `<aeolus-stage>`, `<aeolus-send-file>`, `<aeolus-choices>`, & `<aeolus-hatch>` directives
      const parsedStage = parseStageDirectives(rawFinalText);
      const parsedFiles = parseSendFileDirectives(parsedStage.cleanText);
      const parsedChoices = parseStructuredChoices(parsedFiles.cleanText);
      const parsedHatch = parseHatchDirectives(parsedChoices.cleanText);
      const stageAttach = parsedStage.items.map((st) => {
        registerStageItem({
          path: st.path,
          title: st.title,
          dir: this.getProfileDir(),
          workspaceDir: this.opts.bridge.getSnapshot().cwd,
        });
        return { path: st.path, caption: st.title ? `◈ Live Stage: ${st.title}` : undefined };
      });
      const outboundFiles = [...parsedFiles.files, ...stageAttach];
      const finalText =
        parsedHatch.cleanText ||
        parsedChoices.choices?.question ||
        (outboundFiles.length > 0 || parsedHatch.found ? "" : rawFinalText);
      const scrubbed = this.scrub(finalText);
      const chunks = scrubbed ? chunkTelegramHtmlAware(scrubbed, TELEGRAM_MAX_LEN) : [];

      // Build inline keyboard if structured choices were emitted
      let choiceMarkup: Record<string, unknown> | undefined;
      let pendingMultiState: ActiveMultiChoiceState | null = null;
      if (parsedChoices.choices) {
        const groupId = `ch-${Date.now()}-${randomBytes(2).toString("hex")}`;
        const selected = new Set<number>();
        const kb = this.buildStructuredChoiceKeyboard(
          route,
          parsedChoices.choices,
          groupId,
          this.activeOwnerUserId,
          selected,
        );
        choiceMarkup = { inline_keyboard: kb };
        if (parsedChoices.choices.mode === "multi") {
          pendingMultiState = {
            groupId,
            chatId,
            threadId,
            messageId: 0,
            ownerUserId: this.activeOwnerUserId,
            baseText: scrubbed,
            spec: parsedChoices.choices,
            selected,
          };
        }
      }

      // Overflow guard (>6 chunks / ~24K chars): upload clean `.md` document & clean up transient stream bubble
      if (chunks.length > MAX_CHUNKS_BEFORE_MD_UPLOAD) {
        const docRes = await this.api<{ message_id: number }>("sendDocument", {
          chat_id: chatId,
          ...(threadId !== undefined ? { message_thread_id: threadId } : {}),
          filename: `aeolus-reply-${Date.now()}.md`,
          content: scrubbed,
          caption: `📄 Full response (${scrubbed.length.toLocaleString()} chars · ${chunks.length} parts)`,
          ...(choiceMarkup ? { reply_markup: choiceMarkup } : {}),
        });
        if (docRes.ok) {
          if (pendingMultiState && docRes.result?.message_id) {
            pendingMultiState.messageId = docRes.result.message_id;
            this.multiChoices.set(pendingMultiState.groupId, pendingMultiState);
          }
          if (this.opts.cleanupProgress && this.streamMessageId !== null) {
            await this.deleteMessageSafe(chatId, this.streamMessageId);
          }
          for (const fileDir of parsedFiles.files.slice(0, 4)) {
            const sendRes = await this.sendSafeFileToChat(route, fileDir.path, fileDir.caption);
            if (!sendRes.ok) {
              await this.sendTextSafe(chatId, `⚠ Could not attach \`${fileDir.path}\`: ${sendRes.error}`, {
                ...threadOpt,
                disableHtml: true,
              });
            }
          }
          await this.handleParsedHatchDirective(route, parsedHatch, this.activeOwnerUserId);
          this.resetStreamState();
          return;
        }
      }

      if (this.streamBuried && this.streamMessageId !== null) {
        const staleId = this.streamMessageId;
        this.streamMessageId = null;
        this.streamBuried = false;
        await this.deleteMessageSafe(chatId, staleId);
      }

      // If streamMessageId only held a silent tool-progress preview and cleanupProgress is on,
      // replace cleanly so final answer rings the user's phone as a fresh message when silentProgress is active.
      if (
        this.opts.cleanupProgress &&
        silentProgress &&
        this.streamMessageId !== null &&
        !this.streamHasProse
      ) {
        const progId = this.streamMessageId;
        this.streamMessageId = null;
        await this.deleteMessageSafe(chatId, progId);
      }

      let finalMsgId: number | null = null;
      if (scrubbed) {
        if (this.streamMessageId !== null) {
          let deliveryChunks = chunks;
          let firstMarkup = deliveryChunks.length === 1 ? choiceMarkup : undefined;
          let editRes = await this.editMessageDetailed(
            chatId,
            this.streamMessageId,
            deliveryChunks[0]!,
            firstMarkup,
          );

          // Reactive `MESSAGE_TOO_LONG` overflow recovery (Hermes `telegram_overflow_edit.py`):
          // re-chunk with tighter HTML budget and retry editing chunk 0 + chaining continuations.
          if (editRes.tooLong) {
            deliveryChunks = chunkTelegramHtmlAware(scrubbed, 3200);
            firstMarkup = deliveryChunks.length === 1 ? choiceMarkup : undefined;
            editRes = await this.editMessageDetailed(
              chatId,
              this.streamMessageId,
              deliveryChunks[0]!,
              firstMarkup,
            );
          }

          if (editRes.ok) {
            finalMsgId = this.streamMessageId;
            let prevId: number | undefined = this.streamMessageId;
            for (let idx = 1; idx < deliveryChunks.length; idx++) {
              const isLast = idx === deliveryChunks.length - 1;
              const sentId = await this.sendTextSafe(chatId, deliveryChunks[idx]!, {
                ...threadOpt,
                replyToMessageId: prevId,
                isStreamBubble: true,
                ...(isLast && choiceMarkup ? { reply_markup: choiceMarkup } : {}),
              });
              if (sentId) {
                prevId = sentId;
                finalMsgId = sentId;
              }
            }
          } else if (!editRes.uncertain) {
            // Edit failed with proven non-delivery: retire stale preview bubble so no half-streamed
            // message stays stranded above the clean final reply.
            const stalePreviewId = this.streamMessageId;
            this.streamMessageId = null;
            await this.deleteMessageSafe(chatId, stalePreviewId);
            finalMsgId = await this.sendTextSafe(chatId, scrubbed, {
              ...threadOpt,
              isStreamBubble: true,
              ...(choiceMarkup ? { reply_markup: choiceMarkup } : {}),
            });
          }
        } else {
          finalMsgId = await this.sendTextSafe(chatId, scrubbed, {
            ...threadOpt,
            isStreamBubble: true,
            ...(choiceMarkup ? { reply_markup: choiceMarkup } : {}),
          });
        }
      } else if (this.streamMessageId !== null) {
        const staleId = this.streamMessageId;
        this.streamMessageId = null;
        await this.deleteMessageSafe(chatId, staleId);
      }

      // Deliver any agent-requested `<aeolus-send-file>` & `<aeolus-stage>` attachments cleanly
      for (const fileDir of outboundFiles.slice(0, 6)) {
        const sendRes = await this.sendSafeFileToChat(route, fileDir.path, fileDir.caption);
        if (!sendRes.ok) {
          await this.sendTextSafe(chatId, `⚠ Could not attach \`${fileDir.path}\`: ${sendRes.error}`, {
            ...threadOpt,
            disableHtml: true,
          });
        }
      }

      // Handle `<aeolus-hatch>` onboarding proposals via staged confirmation card
      // (avoid double-staging when RemoteAcpBridge already parsed & staged it)
      if (event.stagedHatch) {
        await this.sendHatchCard(route, event.stagedHatch, this.activeOwnerUserId);
      } else if (event.hatchSkipped) {
        const sid = this.opts.bridge.getSnapshot().sessionId;
        if (sid) this.setRouteSession(route.key, sid);
        await this.sendTextSafe(
          chatId,
          "✓ Onboarding skipped and `BOOTSTRAP.md` archived (0 extra tokens). Run `/onboard` anytime to hatch later.",
          threadOpt,
        );
      } else if (parsedHatch.found) {
        await this.handleParsedHatchDirective(route, parsedHatch, this.activeOwnerUserId);
      }

      if (pendingMultiState && finalMsgId !== null) {
        pendingMultiState.messageId = finalMsgId;
        this.multiChoices.set(pendingMultiState.groupId, pendingMultiState);
      }

      const turnWasVoice = this.activeTurnWasVoice;
      this.activeTurnWasVoice = false;
      if (scrubbed) {
        const voiceCfg = loadVoiceConfig(this.getProfileDir());
        const lastVoiceAt = this.lastVoiceInputAtByChat.get(chatId) ?? 0;
        const inVoiceFlowWindow = lastVoiceAt > 0 && Date.now() - lastVoiceAt <= VOICE_FLOW_WINDOW_MS;
        if (shouldSpeakReply(voiceCfg, { wasVoiceInput: turnWasVoice, inVoiceFlowWindow })) {
          await this.sendVoiceReplySafe(chatId, scrubbed, {
            ...threadOpt,
            replyToMessageId: finalMsgId ?? undefined,
          });
        }
      }

      this.resetStreamState();
      return;
    }

    if (event.type === "permission_request") {
      await this.detachBuriedStream(chatId);
      await this.sendApprovalCard(route, event.approval);
      return;
    }

    if (event.type === "permission_resolved") {
      const card = this.approvalMessages.get(event.approvalId);
      if (card) {
        this.approvalMessages.delete(event.approvalId);
        const updatedText = event.optionId
          ? `✓ ${event.reason ?? `Approved (${event.optionId})`} — \`${card.title}\``
          : `✖ ${event.reason ?? "Denied"} — \`${card.title}\``;
        await this.editMessageSafe(card.chatId, card.messageId, updatedText, {
          inline_keyboard: [],
        });
      }
    }
  }

  private async handleParsedHatchDirective(
    route: TelegramRoute,
    parsedHatch: ParsedHatchResult,
    ownerUserId?: string,
  ): Promise<void> {
    const { chatId, threadId } = route;
    const threadOpt = threadId !== undefined ? { threadId } : {};
    if (parsedHatch.skipRequested) {
      skipOnboarding(undefined, { surface: "telegram" });
      const rot = await this.opts.bridge.newSession();
      if (rot.ok) {
        const sid = this.opts.bridge.getSnapshot().sessionId;
        if (sid) this.setRouteSession(route.key, sid);
      }
      await this.sendTextSafe(
        chatId,
        "✓ Onboarding skipped and `BOOTSTRAP.md` archived (0 extra tokens). Run `/onboard` anytime to hatch later.",
        threadOpt,
      );
      return;
    }
    if (parsedHatch.files.length > 0) {
      const staged = stagePendingHatch(parsedHatch, { surface: "telegram" });
      await this.sendHatchCard(route, staged, ownerUserId);
    }
  }

  private async sendHatchCard(
    route: TelegramRoute,
    rec: PendingHatchRecord,
    ownerUserId?: string,
  ): Promise<void> {
    const { chatId, threadId } = route;
    const threadOpt = threadId !== undefined ? { threadId } : {};
    const groupId = `hatch-${rec.id}`;
    const approveToken = this.callbackStore.register({
      action: "hatch_approve",
      payload: { hatchId: rec.id },
      ownerUserId,
      chatId,
      threadId,
      groupId,
      oneShot: true,
    });
    const viewToken = this.callbackStore.register({
      action: "hatch_view",
      payload: { hatchId: rec.id },
      ownerUserId,
      chatId,
      threadId,
      groupId,
      oneShot: false,
    });
    const tweakToken = this.callbackStore.register({
      action: "hatch_tweak",
      payload: { hatchId: rec.id },
      ownerUserId,
      chatId,
      threadId,
      groupId,
      oneShot: true,
    });
    const skipToken = this.callbackStore.register({
      action: "hatch_skip",
      payload: { hatchId: rec.id },
      ownerUserId,
      chatId,
      threadId,
      groupId,
      oneShot: true,
    });

    await this.sendTextSafe(chatId, this.scrub(formatHatchPreviewCard(rec)), {
      ...threadOpt,
      reply_markup: {
        inline_keyboard: [
          [
            { text: "✓ Hatch & Activate", callback_data: approveToken },
            { text: "👁 View Full Files", callback_data: viewToken },
          ],
          [
            { text: "✏ Tweak", callback_data: tweakToken },
            { text: "✕ Skip", callback_data: skipToken },
          ],
        ],
      },
    });
  }

  private async sendApprovalCard(route: TelegramRoute, approval: PendingApproval): Promise<void> {
    const { chatId, threadId } = route;
    const threadOpt = threadId !== undefined ? { threadId } : {};
    const detail = approval.detailPreview;
    let fenceLang = detail?.filetype === "diff" ? "diff" : detail?.filetype === "bash" ? "bash" : "json";
    let rawPayload: string;
    if (detail?.body) {
      rawPayload = detail.body;
    } else if (typeof approval.rawInput === "string") {
      fenceLang = "bash";
      rawPayload = approval.rawInput;
    } else if (approval.rawInput && typeof approval.rawInput === "object") {
      const obj = approval.rawInput as Record<string, unknown>;
      const cmd = obj.CommandLine ?? obj.command ?? obj.cmd;
      if (typeof cmd === "string" && cmd.trim()) {
        fenceLang = "bash";
        rawPayload = cmd;
      } else {
        rawPayload = JSON.stringify(approval.rawInput, null, 2);
      }
    } else {
      rawPayload = JSON.stringify(approval.rawInput ?? {}, null, 2);
    }
    const scrubbedPayload = this.scrub(rawPayload).trim();

    const MAX_PREVIEW_CHARS = 320;
    const MAX_PREVIEW_LINES = 6;
    const rawLines = scrubbedPayload.split("\n");
    let preview = rawLines.slice(0, MAX_PREVIEW_LINES).join("\n");
    let truncated = rawLines.length > MAX_PREVIEW_LINES;
    if (preview.length > MAX_PREVIEW_CHARS) {
      preview = preview.slice(0, MAX_PREVIEW_CHARS).trimEnd();
      truncated = true;
    }
    if (truncated) {
      const omitted = Math.max(1, scrubbedPayload.length - preview.length);
      preview = `${preview}\n… (+${omitted} chars)`;
    }

    const headerLines: string[] = [`**Permission Required** · \`${approval.title}\``];
    if (approval.blastRadius?.oneLine) {
      headerLines.push(`**${this.scrub(approval.blastRadius.oneLine)}**`);
    }
    if (approval.guardianVerdict) {
      const gv = approval.guardianVerdict;
      headerLines.push(
        `🛡 Guardian (\`${gv.decision}\` · \`${gv.risk}\`): ${this.scrub(gv.reason)}`,
      );
    }

    const cardText = preview
      ? `${headerLines.join("\n")}\n\`\`\`${fenceLang}\n${preview}\n\`\`\`\n_Tap a button or reply \`y\` / \`always\` / \`n\`._`
      : `${headerLines.join("\n")}\n_Tap a button or reply \`y\` / \`always\` / \`n\`._`;

    const row: Array<{ text: string; callback_data: string }> = approval.options.map((opt, idx) => ({
      text: opt.name.slice(0, 24),
      callback_data: `ap:${approval.approvalId}:${idx}`.slice(0, 64),
    }));
    const hasAlwaysOption = approval.options.some(
      (opt) =>
        opt.kind === "allow_always" ||
        opt.optionId.toLowerCase().includes("always") ||
        opt.name.toLowerCase().includes("always"),
    );
    if (!hasAlwaysOption && approval.options.length > 0) {
      const alwaysBtn = {
        text: "✓ Always",
        callback_data: this.callbackStore.register({
          action: "approval_always",
          payload: { approvalId: approval.approvalId },
          chatId,
          threadId,
          ttlMs: 10 * 60_000,
        }),
      };
      const allowIdx = approval.options.findIndex(
        (opt) => opt.kind === "allow_once" || opt.kind.includes("allow") || opt.optionId.toLowerCase().includes("allow"),
      );
      const insertAt = allowIdx >= 0 ? allowIdx + 1 : 1;
      row.splice(insertAt, 0, alwaysBtn);
    }
    if (row.length === 0) {
      row.push({ text: "Deny", callback_data: `ap:${approval.approvalId}:deny` });
    }
    if (truncated || detail?.isPatch) {
      row.push({
        text: detail?.isPatch ? "👁 View Patch" : "👁 Full Details",
        callback_data: this.callbackStore.register({
          action: "approval_details",
          payload: { approvalId: approval.approvalId },
          chatId,
          threadId,
          oneShot: false,
          ttlMs: 10 * 60_000,
        }),
      });
    }
    row.push({
      text: "💬 Deny & Steer…",
      callback_data: this.callbackStore.register({
        action: "deny_steer",
        payload: { approvalId: approval.approvalId, title: approval.title },
        chatId,
        threadId,
        ttlMs: 10 * 60_000,
      }),
    });

    const keyboard: Array<Array<{ text: string; callback_data: string }>> = [];
    for (let i = 0; i < row.length; i += 2) {
      keyboard.push(row.slice(i, i + 2));
    }

    const msgId = await this.sendTextSafe(chatId, cardText, {
      ...threadOpt,
      reply_markup: { inline_keyboard: keyboard },
    });
    if (msgId !== null) {
      this.approvalMessages.set(approval.approvalId, {
        chatId,
        threadId,
        messageId: msgId,
        title: approval.title,
        cardText,
      });
    }
  }
}
