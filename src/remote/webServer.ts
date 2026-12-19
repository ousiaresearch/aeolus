import { randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import type { ServerWebSocket } from "bun";
import { getSpecialistExtraFiles, listAgentTypes, resolveAgentTypeForDir } from "../store/agentTypes.js";
import { AEOLUS_DIR } from "../store/discovery.js";
import { getActiveProfile } from "../store/profile.js";
import { buildImaginePrompt } from "../store/memory.js";
import {
  commitPendingHatch,
  getLatestPendingHatch,
  isOnboardingActive,
  skipOnboarding,
  startConversationalOnboarding,
  updatePendingHatchStatus,
} from "../store/onboarding.js";
import {
  applyPresenceCommand,
  runProactiveDreamTick,
  runProactivePresenceTick,
} from "../store/proactive.js";
import { applyChemistryCommand } from "../store/chemistry.js";
import { applyGazeCommand } from "../store/ambientGaze.js";
import { applySparksCommand } from "../store/dreamSparks.js";
import {
  STAGE_SANDBOX_CSP,
  listStageItems,
  readStageItemContent,
  registerStageItem,
} from "../store/stage.js";
import { formatDoctorFixReport, runDoctorAutoFix } from "../store/doctor.js";
import {
  applyBriefingCommand,
  buildDailyBriefing,
  formatDailyBriefing,
} from "../store/briefing.js";
import {
  applyRemindCommand,
  listReminders,
} from "../store/reminders.js";
import {
  applyConnectCommand,
  listComposioConnectedAccounts,
  POPULAR_COMPOSIO_TOOLKITS,
  resolveComposioConfig,
} from "../store/composio.js";
import {
  applyProjectCommand,
  inspectProjectWorkspace,
  loadProjects,
} from "../store/projects.js";
import {
  applyRecallCommand,
  getRecallStats,
  listRecallItems,
  searchRecallVault,
} from "../store/deepRecall.js";
import {
  applyMissionCommand,
  executeMissionStep,
  listMissions,
} from "../store/missions.js";
import { buildOwnerWorkView, formatOwnerWorkView } from "../store/workView.js";
import {
  applyJournalCommand,
  buildJournalBriefingSummary,
  loadJournalMeta,
} from "../store/journal.js";
import {
  applyPeopleCommand,
  loadPeopleStore,
} from "../store/people.js";
import { applyFlowCommand, loadFlows } from "../store/flows.js";
import { applyQuotaAutopilotCommand, loadQuotaAutopilotConfig } from "../store/quotaAutopilot.js";
import { formatMemoryDigest, formatMemoryTimeline } from "../store/dream.js";
import { BUILTIN_STARTER_PACKS } from "../store/builtinPacks.js";
import {
  listFleetProfiles,
  setFleetAgentPaused,
  spawnFleetAgent,
} from "../store/fleet.js";
import {
  formatFleetRelayHistory,
  readFleetRelayAudit,
  runFleetRelay,
} from "../store/fleetRelay.js";
import { runFleetCouncil } from "../store/fleetCouncil.js";
import {
  applyPackCommand,
  listInstalledPacks,
  scanSpecialistPack,
} from "../store/packs.js";
import {
  BUILTIN_TOOL_CONNECTORS,
  applyToolsCommand,
  listConfiguredToolSecrets,
  setToolSecret,
  unsetToolSecret,
} from "../store/toolVault.js";
import {
  formatToolHealthReport,
  testAllToolConnectors,
  testToolConnector,
} from "../store/toolHealth.js";
import {
  doctorMcpServers,
  getMcpHubSnapshot,
  installCuratedMcpServer,
  removeMcpServer,
  setMcpServerEnabled,
  type McpHubActionOptions,
} from "../store/mcpHub.js";
import { applyVoiceCommand, synthesizeSpeech, type VoiceProviderPreference } from "../store/voice.js";
import {
  BRIGHT_STARS,
  CONSTELLATION_LINES,
  computePlanetaryPositions,
  equatorialToHorizontal,
  generateNogglesSpec,
  julianDate,
  lstDeg,
  moonPositionAndPhase,
  spectralColorFromBv,
  sunAltitude,
  sunPosition,
} from "../store/skyMath.js";
import {
  SAFE_WORLD_ID_RE,
  applyWorldCommand,
  fetchWorldWeather,
  getWorldsInstallRoot,
  getWorldsSnapshot,
  loadWorldsState,
  resolveWorldSpritePack,
  roundWorldCoord,
  saveWorldsState,
} from "../store/worlds.js";
import type { BridgeEvent, RemoteAcpBridge } from "./acpBridge.js";
import { resolveSafeOutboundFile } from "./fileTransfer.js";
import {
  isSpriteActivityState,
  resolveSpriteAssetWithFallback,
} from "./spriteActivity.js";
import {
  buildMobileAppHtml,
  MOBILE_ICON_SVG,
  MOBILE_MANIFEST_JSON,
} from "./mobileAppHtml.js";
import { constantTimeTokenEqual, detectNetworkEndpoints } from "./remoteConfig.js";
import {
  executeWebhookTrigger,
  loadWebhookTriggers,
  verifyWebhookSignature,
  type WebhookRunResult,
} from "./webhooks.js";

const MOBILE_SW_JS = `self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window" }).then((list) => {
    if (list.length > 0 && "focus" in list[0]) return list[0].focus();
    if (self.clients.openWindow) return self.clients.openWindow("/");
  }));
});
`;

export interface MobileWebServerOptions {
  bridge: RemoteAcpBridge;
  token: string;
  hostname?: string;
  port?: number;
  webhooksPath?: string;
  onWebhookResult?: (result: WebhookRunResult) => void;
  synthesizeSpeechFn?: typeof synthesizeSpeech;
}

export interface MobileWebServerHandle {
  port: number;
  hostname: string;
  localUrl: string;
  tailscaleUrl: string | null;
  lanUrl: string | null;
  preferredUrl: string;
  /** Mints a single-use, short-lived `?ticket=` login URL so the master bearer token never enters Telegram chat history. */
  mintLoginUrl: (baseUrl: string, ttlMs?: number) => string;
  stop: () => void;
}

export interface AuthRateLimitOptions {
  maxFailures?: number;
  windowMs?: number;
  lockoutMs?: number;
}

const DEFAULT_TICKET_TTL_MS = 60_000;
const MAX_ACTIVE_TICKETS = 64;

/**
 * Single-use, short-lived login ticket registry for `/web` Telegram links.
 * Exchanges `/?ticket=<hex>` into an `HttpOnly; SameSite=Strict` session cookie
 * without ever transmitting the permanent master bearer token into chat history.
 */
export class WebTicketStore {
  private tickets = new Map<string, number>();

  private prune(now: number): void {
    for (const [k, exp] of this.tickets) {
      if (exp <= now) this.tickets.delete(k);
    }
  }

  mint(ttlMs = DEFAULT_TICKET_TTL_MS, now = Date.now()): string {
    this.prune(now);
    while (this.tickets.size >= MAX_ACTIVE_TICKETS) {
      const oldest = this.tickets.keys().next().value;
      if (oldest === undefined) break;
      this.tickets.delete(oldest);
    }
    const ticket = randomBytes(16).toString("hex");
    this.tickets.set(ticket, now + Math.max(5_000, ttlMs));
    return ticket;
  }

  consume(candidate: string, now = Date.now()): boolean {
    if (!candidate) return false;
    this.prune(now);
    let matchedKey: string | null = null;
    for (const key of this.tickets.keys()) {
      if (constantTimeTokenEqual(candidate, key)) {
        matchedKey = key;
      }
    }
    if (!matchedKey) return false;
    this.tickets.delete(matchedKey);
    return true;
  }

  size(now = Date.now()): number {
    this.prune(now);
    return this.tickets.size;
  }
}

class AuthFailureLimiter {
  private entries = new Map<string, { failures: number[]; lockedUntil: number }>();
  private maxFailures: number;
  private windowMs: number;
  private lockoutMs: number;

  constructor(opts?: AuthRateLimitOptions) {
    this.maxFailures = Math.max(2, opts?.maxFailures ?? 10);
    this.windowMs = Math.max(1_000, opts?.windowMs ?? 5 * 60_000);
    this.lockoutMs = Math.max(1_000, opts?.lockoutMs ?? 15 * 60_000);
  }

  checkLocked(key: string, now = Date.now()): { locked: boolean; retryAfterSec: number } {
    const rec = this.entries.get(key);
    if (!rec) return { locked: false, retryAfterSec: 0 };
    if (rec.lockedUntil > now) {
      return { locked: true, retryAfterSec: Math.max(1, Math.ceil((rec.lockedUntil - now) / 1000)) };
    }
    return { locked: false, retryAfterSec: 0 };
  }

  recordFailure(key: string, now = Date.now()): { locked: boolean; retryAfterSec: number } {
    const rec = this.entries.get(key) ?? { failures: [], lockedUntil: 0 };
    const cutoff = now - this.windowMs;
    rec.failures = rec.failures.filter((ts) => ts > cutoff);
    rec.failures.push(now);
    if (rec.failures.length >= this.maxFailures) {
      rec.lockedUntil = now + this.lockoutMs;
      rec.failures = [];
      this.entries.set(key, rec);
      return { locked: true, retryAfterSec: Math.max(1, Math.ceil(this.lockoutMs / 1000)) };
    }
    this.entries.set(key, rec);
    return { locked: false, retryAfterSec: 0 };
  }

  reset(key: string): void {
    this.entries.delete(key);
  }
}

const PWA_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "connect-src 'self' ws: wss:",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

function isHttpsRequest(req: Request, url: URL): boolean {
  return (
    url.protocol === "https:" ||
    (req.headers.get("x-forwarded-proto") ?? "").toLowerCase().split(",")[0]?.trim() === "https"
  );
}

function withSecurityHeaders(res: Response, req: Request, url: URL, isHtml = false): Response {
  const headers = new Headers(res.headers);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "no-referrer");
  if (isHtml && !headers.has("Content-Security-Policy")) {
    headers.set("Content-Security-Policy", PWA_CSP);
  }
  if (isHttpsRequest(req, url)) {
    headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

function getClientIpKey(req: Request): string {
  const cf = req.headers.get("cf-connecting-ip")?.trim();
  if (cf) return cf;
  const xff = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (xff) return xff;
  return "local";
}

/**
 * Validates the HTTP `Origin` header on state-changing POST endpoints and WebSocket upgrades
 * to defend against cross-site WebSocket hijacking (CSWSH) and cross-origin CSRF.
 * Requests without an `Origin` header (e.g. CLI/curl/native WS clients) are allowed.
 */
export function isAllowedRequestOrigin(req: Request, url: URL): boolean {
  const origin = req.headers.get("origin")?.trim();
  if (!origin) return true;
  if (origin === "null") return false;
  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    return false;
  }
  const allowedHosts = new Set<string>();
  const addHost = (h: string | null | undefined) => {
    const clean = (h ?? "").trim().toLowerCase();
    if (clean) allowedHosts.add(clean);
  };
  addHost(url.host);
  addHost(req.headers.get("host"));
  const fwdHost = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  addHost(fwdHost);
  return allowedHosts.has(parsedOrigin.host.toLowerCase());
}

interface WsData {
  authorized: boolean;
}

export const AUTH_COOKIE_NAME = "aeolus_token";

function extractCookieValue(cookieHeader: string, name: string): string {
  if (!cookieHeader) return "";
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const key = part.slice(0, eq).trim();
    if (key === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return part.slice(eq + 1).trim();
      }
    }
  }
  return "";
}

function buildAuthCookieHeader(token: string, req: Request, url: URL): string {
  const isSecure =
    url.protocol === "https:" ||
    (req.headers.get("x-forwarded-proto") ?? "").toLowerCase().split(",")[0]?.trim() === "https";
  return `${AUTH_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/${isSecure ? "; Secure" : ""}`;
}

function buildClearCookieHeader(req: Request, url: URL): string {
  const isSecure =
    url.protocol === "https:" ||
    (req.headers.get("x-forwarded-proto") ?? "").toLowerCase().split(",")[0]?.trim() === "https";
  return `${AUTH_COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${isSecure ? "; Secure" : ""}`;
}

function extractRequestToken(req: Request, url: URL): string {
  const auth = req.headers.get("authorization") ?? "";
  if (auth.toLowerCase().startsWith("bearer ")) {
    return auth.slice(7).trim();
  }
  const cookieToken = extractCookieValue(req.headers.get("cookie") ?? "", AUTH_COOKIE_NAME);
  if (cookieToken) {
    return cookieToken;
  }
  return url.searchParams.get("token")?.trim() ?? "";
}

async function dispatchRemoteAction(
  bridge: RemoteAcpBridge,
  payload: Record<string, unknown>,
  actionOpts?: {
    toolHealthFetchImpl?: typeof fetch;
    profile?: string;
    fallbackToRoot?: boolean;
    includeEnv?: boolean;
    env?: NodeJS.ProcessEnv;
  },
): Promise<{ ok: boolean; message?: string }> {
  const type = String(payload.type ?? "");
  switch (type) {
    case "prompt": {
      const res = await bridge.sendPrompt(String(payload.text ?? ""));
      return { ok: res.ok, message: res.error };
    }
    case "cancel":
      bridge.cancelTurn();
      return { ok: true, message: "Cancelled active turn" };
    case "permission":
      return bridge.respondPermission(
        String(payload.approvalId ?? ""),
        payload.optionId ? String(payload.optionId) : null,
      );
    case "permission_always":
      return bridge.approveAlways(String(payload.approvalId ?? ""));
    case "model":
      return bridge.setModel(String(payload.modelId ?? ""));
    case "mode":
      return bridge.setMode(String(payload.modeId ?? ""));
    case "effort":
      return bridge.setEffort(String(payload.effort ?? ""));
    case "pivot":
      return bridge.pivotModel(payload.hint ? String(payload.hint) : undefined);
    case "new":
      return bridge.newSession();
    case "resume":
      return bridge.resumeSession(String(payload.sessionId ?? ""));
    case "pause": {
      const next = bridge.setPaused(Boolean(payload.paused), "Toggled from Mobile Web PWA");
      return { ok: true, message: next ? "ESTOP PAUSED" : "Resumed" };
    }
    case "artifact_comment": {
      if (typeof bridge.addArtifactComment !== "function") {
        return { ok: false, message: "Artifacts not supported by bridge" };
      }
      return bridge.addArtifactComment(String(payload.name ?? ""), {
        startLine: typeof payload.startLine === "number" ? payload.startLine : Number(payload.startLine ?? 0) || 0,
        endLine: typeof payload.endLine === "number" ? payload.endLine : Number(payload.endLine ?? 0) || 0,
        text: String(payload.text ?? ""),
      });
    }
    case "artifact_approve": {
      if (typeof bridge.approveArtifact !== "function") {
        return { ok: false, message: "Artifacts not supported by bridge" };
      }
      return bridge.approveArtifact(
        String(payload.name ?? ""),
        typeof payload.note === "string" ? payload.note : undefined,
      );
    }
    case "artifact_submit_comments": {
      if (typeof bridge.submitArtifactComments !== "function") {
        return { ok: false, message: "Artifacts not supported by bridge" };
      }
      return bridge.submitArtifactComments(
        String(payload.name ?? ""),
        typeof payload.note === "string" ? payload.note : undefined,
      );
    }
    case "onboard_start": {
      const dir = typeof bridge.getOnboardingDir === "function" ? bridge.getOnboardingDir() : undefined;
      const started = startConversationalOnboarding(dir, {
        agentType: typeof payload.agentType === "string" ? payload.agentType : undefined,
        surface: "pwa",
      });
      await bridge.newSession();
      return { ok: true, message: `First-Breath onboarding armed (${started.agentType})` };
    }
    case "hatch_approve": {
      const dir = typeof bridge.getOnboardingDir === "function" ? bridge.getOnboardingDir() : undefined;
      const hatchId =
        typeof payload.hatchId === "string" && payload.hatchId.trim()
          ? payload.hatchId.trim()
          : getLatestPendingHatch(dir)?.id ?? "";
      if (!hatchId) return { ok: false, message: "No staged Hatch Card found" };
      const res = commitPendingHatch(hatchId, { dir, surface: "pwa" });
      if (res.ok) await bridge.newSession();
      else if (typeof bridge.broadcastSnapshot === "function") bridge.broadcastSnapshot();
      return { ok: res.ok, message: res.message };
    }
    case "hatch_tweak": {
      const dir = typeof bridge.getOnboardingDir === "function" ? bridge.getOnboardingDir() : undefined;
      const hatchId =
        typeof payload.hatchId === "string" && payload.hatchId.trim()
          ? payload.hatchId.trim()
          : getLatestPendingHatch(dir)?.id ?? "";
      if (!hatchId) return { ok: false, message: "No staged Hatch Card found" };
      updatePendingHatchStatus(hatchId, "tweaking", dir);
      if (typeof bridge.broadcastSnapshot === "function") bridge.broadcastSnapshot();
      return { ok: true, message: "Reply with what you'd like to adjust and I'll update the Hatch Card." };
    }
    case "hatch_skip": {
      const dir = typeof bridge.getOnboardingDir === "function" ? bridge.getOnboardingDir() : undefined;
      skipOnboarding(dir, { surface: "pwa" });
      await bridge.newSession();
      return { ok: true, message: "Onboarding skipped and BOOTSTRAP.md archived" };
    }
    case "chemistry_command": {
      const dir = typeof bridge.getOnboardingDir === "function" ? bridge.getOnboardingDir() : undefined;
      const args = typeof payload.args === "string" ? payload.args : "show";
      const outcome = applyChemistryCommand(args, { dir });
      return { ok: outcome.ok, message: outcome.message };
    }
    case "gaze_command": {
      const dir = typeof bridge.getOnboardingDir === "function" ? bridge.getOnboardingDir() : undefined;
      const args = typeof payload.args === "string" ? payload.args : "status";
      const outcome = applyGazeCommand(args, { dir });
      return { ok: outcome.ok, message: outcome.message };
    }
    case "sparks_command": {
      const dir = typeof bridge.getOnboardingDir === "function" ? bridge.getOnboardingDir() : undefined;
      const args = typeof payload.args === "string" ? payload.args : "list";
      const outcome = applySparksCommand(args, { dir });
      let stageId: string | undefined;
      if (outcome.stagePath) {
        const reg = registerStageItem({
          path: outcome.stagePath,
          title: outcome.stageTitle,
          source: "spark",
          dir,
          workspaceDir: bridge.getSnapshot().cwd,
        });
        if (reg.ok && reg.item) stageId = reg.item.id;
      }
      return {
        ok: outcome.ok,
        message: outcome.message,
        ...(stageId ? { stageId } : {}),
        ...(outcome.stagePath ? { stagePath: outcome.stagePath, stageTitle: outcome.stageTitle } : {}),
      };
    }
    case "presence_command": {
      const dir = typeof bridge.getOnboardingDir === "function" ? bridge.getOnboardingDir() : undefined;
      const snap = bridge.getSnapshot();
      const activeType = resolveAgentTypeForDir(dir, { cwd: snap.cwd }).id;
      const defaultMode = activeType === "ops" ? "ops" : "companion";
      const args = typeof payload.args === "string" ? payload.args : "status";
      const outcome = applyPresenceCommand(args, {
        dir,
        defaultMode,
        estopActive: snap.paused,
      });
      if (outcome.triggerDream) {
        const dreamRes = await runProactiveDreamTick({
          messages: snap.messages,
          dir,
          force: true,
          defaultMode,
          estopActive: snap.paused,
          bridgeBusy: typeof bridge.isBusy === "function" ? bridge.isBusy() : false,
        });
        if (typeof bridge.broadcastSnapshot === "function") bridge.broadcastSnapshot();
        return {
          ok: Boolean(dreamRes.result?.ok ?? false),
          message: dreamRes.result ? dreamRes.result.message : dreamRes.reason,
        };
      }
      if (outcome.triggerPing) {
        if (typeof bridge.runProactiveCheckIn !== "function") {
          return { ok: false, message: "Bridge does not support live proactive check-ins" };
        }
        const tickRes = await runProactivePresenceTick({
          dir,
          force: true,
          defaultMode,
          estopActive: snap.paused,
          bridgeBusy: typeof bridge.isBusy === "function" ? bridge.isBusy() : false,
          invokeCheckIn: (pulsePrompt) => bridge.runProactiveCheckIn(pulsePrompt, { timeoutMs: 90_000 }),
        });
        if (typeof bridge.broadcastSnapshot === "function") bridge.broadcastSnapshot();
        if (tickRes.delivered) {
          return { ok: true, message: "Proactive check-in delivered" };
        }
        return {
          ok: tickRes.status === "silent",
          message: tickRes.error
            ? `Proactive check-in error: ${tickRes.error}`
            : tickRes.silent
              ? "Agent chose to stay silent (<aeolus-silent />)"
              : tickRes.reason,
        };
      }
      if (typeof bridge.broadcastSnapshot === "function") bridge.broadcastSnapshot();
      return { ok: outcome.ok, message: outcome.message };
    }
    case "tools_command": {
      const dir =
        typeof bridge.getOnboardingDir === "function" ? bridge.getOnboardingDir() : AEOLUS_DIR;
      const args = typeof payload.args === "string" ? payload.args : "list";
      const outcome = applyToolsCommand(args, { dir });
      if (outcome.testTarget) {
        const target = outcome.testTarget.trim();
        const healthOpts = {
          dir,
          ...(actionOpts?.fallbackToRoot !== undefined
            ? { fallbackToRoot: actionOpts.fallbackToRoot }
            : {}),
          ...(actionOpts?.includeEnv !== undefined ? { includeEnv: actionOpts.includeEnv } : {}),
          ...(actionOpts?.env ? { env: actionOpts.env } : {}),
          ...(actionOpts?.toolHealthFetchImpl ? { fetchImpl: actionOpts.toolHealthFetchImpl } : {}),
        };
        const results =
          !target || target.toLowerCase() === "all"
            ? await testAllToolConnectors({ ...healthOpts, onlyConfigured: false })
            : [await testToolConnector(target, healthOpts)];
        return {
          ok: results.every((r) => r.status !== "error"),
          message: formatToolHealthReport(results),
        };
      }
      return { ok: outcome.ok, message: outcome.message };
    }
    case "voice_command": {
      const dir =
        typeof bridge.getOnboardingDir === "function" ? bridge.getOnboardingDir() : AEOLUS_DIR;
      const args = typeof payload.args === "string" ? payload.args : "status";
      const outcome = applyVoiceCommand(args, { dir });
      return { ok: outcome.ok, message: outcome.message };
    }
    case "pack_command": {
      const dir =
        typeof bridge.getOnboardingDir === "function" ? bridge.getOnboardingDir() : AEOLUS_DIR;
      const snap = bridge.getSnapshot();
      const args = typeof payload.args === "string" ? payload.args : "list";
      const outcome = await applyPackCommand(args, {
        profileDir: dir,
        cwd: snap.cwd,
        surface: "web",
      });
      if (typeof bridge.broadcastSnapshot === "function") bridge.broadcastSnapshot();
      return { ok: outcome.ok, message: outcome.message };
    }
    case "fleet_council": {
      const snap = bridge.getSnapshot();
      const dir =
        typeof bridge.getOnboardingDir === "function" ? bridge.getOnboardingDir() : AEOLUS_DIR;
      const question = typeof payload.question === "string" ? payload.question.trim() : "";
      const seats = Array.isArray(payload.seats)
        ? payload.seats.filter((s): s is string => typeof s === "string" && Boolean(s.trim()))
        : undefined;
      if (!question) {
        return { ok: false, message: "Usage: fleet_council requires `question`." };
      }
      const res = await runFleetCouncil({
        question,
        seats: seats && seats.length > 0 ? seats : undefined,
        skipSynthesis: Boolean(payload.skipSynthesis),
        cwd: snap.cwd,
        dir,
      });
      return { ok: res.ok, message: res.message };
    }
    case "fleet_ask": {
      const snap = bridge.getSnapshot();
      const profile = typeof payload.profile === "string" ? payload.profile.trim() : "";
      const task = typeof payload.task === "string" ? payload.task.trim() : "";
      const context = typeof payload.context === "string" ? payload.context.trim() : undefined;
      if (!profile || !task) {
        return { ok: false, message: "Usage: fleet_ask requires `profile` and `task`." };
      }
      const res = await runFleetRelay({
        targetProfile: profile,
        task,
        context,
        cwd: snap.cwd,
      });
      return { ok: res.ok, message: res.message };
    }
    case "fleet_relays": {
      const dir =
        typeof bridge.getOnboardingDir === "function" ? bridge.getOnboardingDir() : AEOLUS_DIR;
      const limit = typeof payload.limit === "number" ? payload.limit : 15;
      return { ok: true, message: formatFleetRelayHistory(readFleetRelayAudit(dir, limit)) };
    }
    case "fleet_pause": {
      const profile = typeof payload.profile === "string" ? payload.profile.trim() : "";
      const paused = Boolean(payload.paused);
      if (!profile) return { ok: false, message: "Usage: fleet_pause requires `profile`." };
      return setFleetAgentPaused(profile, paused);
    }
    case "fleet_spawn": {
      const snap = bridge.getSnapshot();
      const packSource = typeof payload.packSource === "string" ? payload.packSource.trim() : "";
      const agentType = typeof payload.agentType === "string" ? payload.agentType.trim() : "";
      const name = typeof payload.name === "string" ? payload.name.trim() : undefined;
      if (!packSource && !agentType) {
        return { ok: false, message: "Usage: fleet_spawn requires `packSource` or `agentType`." };
      }
      const res = await spawnFleetAgent({
        agentType: packSource ? "" : agentType,
        name,
        packSource: packSource || undefined,
        cwd: snap.cwd,
      });
      return { ok: res.ok, message: res.message };
    }
    case "doctor_fix": {
      const snap = bridge.getSnapshot();
      const dir =
        typeof bridge.getOnboardingDir === "function" ? bridge.getOnboardingDir() : AEOLUS_DIR;
      const fixed = await runDoctorAutoFix({ cwd: snap.cwd, profileDir: dir });
      return { ok: fixed.ok, message: formatDoctorFixReport(fixed) };
    }
    case "memory_timeline": {
      const dir =
        typeof bridge.getOnboardingDir === "function" ? bridge.getOnboardingDir() : AEOLUS_DIR;
      const days = typeof payload.days === "number" ? payload.days : undefined;
      return { ok: true, message: formatMemoryTimeline(dir, { days }) };
    }
    case "memory_digest": {
      const dir =
        typeof bridge.getOnboardingDir === "function" ? bridge.getOnboardingDir() : AEOLUS_DIR;
      const days = typeof payload.days === "number" ? payload.days : 7;
      return { ok: true, message: formatMemoryDigest(dir, { days }) };
    }
    case "project_cmd": {
      const snap = bridge.getSnapshot();
      const dir =
        typeof bridge.getOnboardingDir === "function" ? bridge.getOnboardingDir() : AEOLUS_DIR;
      const args = typeof payload.args === "string" ? payload.args : "list";
      const res = applyProjectCommand(args, { dir, cwd: snap.cwd });
      if (res.ok && res.switchTo && typeof bridge.switchWorkspace === "function") {
        const sw = await bridge.switchWorkspace(res.switchTo.path);
        return { ok: sw.ok, message: sw.ok ? res.message : sw.message };
      }
      return { ok: res.ok, message: res.message };
    }
    case "connect_cmd": {
      const dir =
        typeof bridge.getOnboardingDir === "function" ? bridge.getOnboardingDir() : AEOLUS_DIR;
      const args = typeof payload.args === "string" ? payload.args : "list";
      const res = await applyConnectCommand(args, { dir });
      return { ok: res.ok, message: res.message, ...(res.connectUrl ? { connectUrl: res.connectUrl } : {}) };
    }
    case "remind_cmd": {
      const dir =
        typeof bridge.getOnboardingDir === "function" ? bridge.getOnboardingDir() : AEOLUS_DIR;
      const args = typeof payload.args === "string" ? payload.args : "list";
      const res = applyRemindCommand(args, { dir });
      return { ok: res.ok, message: res.message };
    }
    case "recall_cmd": {
      const snap = bridge.getSnapshot();
      const dir =
        typeof bridge.getOnboardingDir === "function" ? bridge.getOnboardingDir() : AEOLUS_DIR;
      const args = typeof payload.args === "string" ? payload.args : "stats";
      const res = await applyRecallCommand(args, { dir, cwd: snap.cwd });
      return { ok: res.ok, message: res.message };
    }
    case "mission_cmd": {
      const snap = bridge.getSnapshot();
      const dir =
        typeof bridge.getOnboardingDir === "function" ? bridge.getOnboardingDir() : AEOLUS_DIR;
      const args = typeof payload.args === "string" ? payload.args : "list";
      const res = applyMissionCommand(args, { dir, cwd: snap.cwd });
      if (res.ok && res.needsStep) {
        if (bridge.isBusy()) {
          return {
            ok: true,
            message: `${res.message}\n\n⏳ Bridge is busy — mission step queued for the next idle tick.`,
          };
        }
        const stepped = await executeMissionStep(res.needsStep, {
          dir,
          admission: { currentWorkspace: snap.cwd },
          invokeStep: (prompt) => bridge.runProactiveCheckIn(prompt, { timeoutMs: 180_000 }),
        });
        return {
          ok: stepped.ok,
          message: stepped.ok
            ? `${res.message}\n\nStep ${stepped.checkpoint.step}: ${stepped.checkpoint.summary}`
            : `${res.message}\n\n⚠ Step held/error: ${stepped.error}`,
        };
      }
      return { ok: res.ok, message: res.message };
    }
    case "journal_cmd": {
      const dir =
        typeof bridge.getOnboardingDir === "function" ? bridge.getOnboardingDir() : AEOLUS_DIR;
      const args = typeof payload.args === "string" ? payload.args : "today";
      const res = applyJournalCommand(args, { dir });
      return { ok: res.ok, message: res.message };
    }
    case "people_cmd": {
      const dir =
        typeof bridge.getOnboardingDir === "function" ? bridge.getOnboardingDir() : AEOLUS_DIR;
      const args = typeof payload.args === "string" ? payload.args : "list";
      const res = applyPeopleCommand(args, { dir });
      return { ok: res.ok, message: res.message };
    }
    case "flow_cmd": {
      const dir =
        typeof bridge.getOnboardingDir === "function" ? bridge.getOnboardingDir() : AEOLUS_DIR;
      const args = typeof payload.args === "string" ? payload.args : "list";
      const res = applyFlowCommand(args, { dir });
      return { ok: res.ok, message: res.message };
    }
    case "quota_cmd": {
      const dir =
        typeof bridge.getOnboardingDir === "function" ? bridge.getOnboardingDir() : AEOLUS_DIR;
      const args = typeof payload.args === "string" ? payload.args : "status";
      const snap = bridge.getSnapshot();
      const res = applyQuotaAutopilotCommand(args, {
        dir, quota: snap.quota, modelId: snap.currentModelId, profile: actionOpts?.profile ?? getActiveProfile(),
      });
      return { ok: res.ok, message: res.message };
    }
    case "briefing_run": {
      const snap = bridge.getSnapshot();
      const dir =
        typeof bridge.getOnboardingDir === "function" ? bridge.getOnboardingDir() : AEOLUS_DIR;
      const rawArgs = typeof payload.args === "string" ? payload.args : "";
      const res = await applyBriefingCommand(rawArgs, { dir, cwd: snap.cwd });
      return { ok: res.ok, message: res.message };
    }
    case "briefing_schedule": {
      const snap = bridge.getSnapshot();
      const dir =
        typeof bridge.getOnboardingDir === "function" ? bridge.getOnboardingDir() : AEOLUS_DIR;
      const time = typeof payload.time === "string" ? payload.time.trim() : "08:30";
      const voice = payload.voice ? " --voice" : "";
      const weekdays = payload.weekdays ? " --weekdays" : "";
      const period = payload.period === "evening" ? " --evening" : "";
      const res = await applyBriefingCommand(`schedule ${time}${voice}${weekdays}${period}`, {
        dir,
        cwd: snap.cwd,
      });
      return { ok: res.ok, message: res.message };
    }
    case "briefing_off": {
      const dir =
        typeof bridge.getOnboardingDir === "function" ? bridge.getOnboardingDir() : AEOLUS_DIR;
      const res = await applyBriefingCommand("off", { dir });
      return { ok: res.ok, message: res.message };
    }
    case "imagine": {
      const brief = typeof payload.prompt === "string" ? payload.prompt.trim() : "";
      if (!brief) return { ok: false, message: "Image prompt is required." };
      const built = buildImaginePrompt(brief);
      void bridge.sendPrompt(built.prompt);
      return {
        ok: true,
        message:
          built.provider === "native"
            ? "🎨 Generating image via native agy Nano Banana…"
            : `🎨 Generating image via ${built.provider}…`,
      };
    }
    case "swarm": {
      const goal = typeof payload.goal === "string" ? payload.goal.trim() : "";
      const prompt = goal
        ? `Coordinate a native Antigravity /swarm for: ${goal}\nUse the native \`swarm\` tool (workspace:"share" for parallel editors) and summarize worker states.`
        : `Check active native /swarm status using \`swarm\` action="status".`;
      void bridge.sendPrompt(prompt);
      return { ok: true, message: goal ? "🐝 Launching native agy /swarm…" : "🐝 Checking /swarm status…" };
    }
    case "workflow": {
      const goal = typeof payload.goal === "string" ? payload.goal.trim() : "";
      if (!goal) return { ok: false, message: "Workflow goal is required." };
      void bridge.sendPrompt(`Use Antigravity's native \`run_workflow\` tool to orchestrate:\n${goal}`);
      return { ok: true, message: "⚙ Launching native agy run_workflow…" };
    }
    case "acp_usage": {
      if (typeof bridge.fetchAcpUsageReport !== "function") {
        return { ok: false, message: "ACP /usage not available on this bridge." };
      }
      const rep = await bridge.fetchAcpUsageReport();
      return rep
        ? { ok: true, message: rep.raw }
        : { ok: false, message: "No live idle ACP session to query /usage." };
    }
    case "world_command": {
      const dir =
        typeof bridge.getOnboardingDir === "function"
          ? (bridge.getOnboardingDir() ?? AEOLUS_DIR)
          : AEOLUS_DIR;
      const rawArgs = typeof payload.args === "string"
        ? payload.args
        : typeof payload.command === "string"
          ? payload.command
          : "";
      const res = await applyWorldCommand(rawArgs, { dir });
      return { ok: res.ok, message: res.message };
    }
    default:
      return { ok: false, message: `Unknown action '${type}'` };
  }
}

const WORLD_ASSET_MIME_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
};

const SAFE_ASSET_SEGMENT_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

function clampSkyOffsetMinutes(raw: string | null): number {
  if (!raw) return 0;
  const n = Number(raw);
  if (!Number.isFinite(n)) return 0;
  return Math.max(-720, Math.min(720, Math.round(n)));
}

function buildWorldAssetUrl(worldId: string, relPath: string): string {
  const encodedRel = relPath
    .split("/")
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  return `/api/worlds/asset/${encodeURIComponent(worldId)}/${encodedRel}`;
}

function collectWorldSpritePacks(
  dir: string,
  activeWorldId: string,
  installedWorldIds: string[],
): { spritePack: string[]; spritePacksByWorld: Record<string, string[]> } {
  const spritePacksByWorld: Record<string, string[]> = {};
  for (const id of installedWorldIds) {
    const files = resolveWorldSpritePack(id, dir);
    if (files.length > 0) {
      spritePacksByWorld[id] = files.map((f) => buildWorldAssetUrl(id, f.relativePath));
    }
  }
  let spritePack = spritePacksByWorld[activeWorldId] ?? [];
  if (spritePack.length === 0 && activeWorldId === "meadow-32") {
    const firstInstalled = Object.keys(spritePacksByWorld)[0];
    if (firstInstalled) spritePack = spritePacksByWorld[firstInstalled] ?? [];
  }
  return { spritePack, spritePacksByWorld };
}

function isSafeWorldAssetRelPath(rawRel: string): boolean {
  if (!rawRel || rawRel.includes("\0") || rawRel.includes("\\") || rawRel.startsWith("/")) {
    return false;
  }
  const segs = rawRel.split("/");
  if (segs.length === 0 || segs.length > 4) return false;
  for (const seg of segs) {
    if (!seg || seg === "." || seg === ".." || !SAFE_ASSET_SEGMENT_RE.test(seg)) {
      return false;
    }
  }
  const ext = extname(segs[segs.length - 1] ?? "").toLowerCase();
  return Object.prototype.hasOwnProperty.call(WORLD_ASSET_MIME_TYPES, ext);
}

function resolveWorldAssetFile(
  worldId: string,
  rawRel: string,
  dir: string,
): { path: string; mimeType: string; isSvg: boolean } | null {
  if (!SAFE_WORLD_ID_RE.test(worldId) || !isSafeWorldAssetRelPath(rawRel)) {
    return null;
  }
  const installRoot = getWorldsInstallRoot(dir);
  const worldDir = join(installRoot, worldId);
  const spritesDir = join(worldDir, "sprites");
  for (const p of [installRoot, worldDir, spritesDir]) {
    if (!existsSync(p)) return null;
    try {
      const st = lstatSync(p);
      if (!st.isDirectory() || st.isSymbolicLink()) return null;
    } catch {
      return null;
    }
  }
  let rootReal: string;
  let spritesReal: string;
  let worldReal: string;
  try {
    rootReal = realpathSync(installRoot);
    worldReal = realpathSync(worldDir);
    spritesReal = realpathSync(spritesDir);
  } catch {
    return null;
  }
  if (!worldReal.startsWith(rootReal + sep) || !spritesReal.startsWith(worldReal + sep)) {
    return null;
  }
  const candidate = resolve(spritesReal, ...rawRel.split("/"));
  if (!candidate.startsWith(spritesReal + sep) || !existsSync(candidate)) {
    return null;
  }
  try {
    const st = lstatSync(candidate);
    if (!st.isFile() || st.isSymbolicLink()) return null;
    const fileReal = realpathSync(candidate);
    if (!fileReal.startsWith(spritesReal + sep)) return null;
    const ext = extname(fileReal).toLowerCase();
    const mimeType = WORLD_ASSET_MIME_TYPES[ext];
    if (!mimeType) return null;
    return { path: fileReal, mimeType, isSvg: ext === ".svg" };
  } catch {
    return null;
  }
}

function buildSkyApiPayload(dir: string, offsetMinutes: number): Record<string, unknown> {
  const worldsSnap = getWorldsSnapshot({ dir });
  const coords = worldsSnap.effectiveLocation;
  const targetDate = new Date(Date.now() + offsetMinutes * 60_000);
  const jd = julianDate(targetDate);
  const lst = lstDeg(jd, coords.lon);

  const starIndexById = new Map<string, number>();
  const stars = BRIGHT_STARS.map((star, idx) => {
    starIndexById.set(star.id, idx);
    const horiz = equatorialToHorizontal(star.raDeg, star.decDeg, coords.lat, lst);
    return {
      id: star.id,
      name: star.name ?? "",
      constId: star.constId,
      mag: star.mag,
      ...(star.bv !== undefined ? { bv: star.bv } : {}),
      color: spectralColorFromBv(star.bv),
      raDeg: star.raDeg,
      decDeg: star.decDeg,
      altDeg: horiz.altDeg,
      azDeg: horiz.azDeg,
    };
  });

  const constellations = CONSTELLATION_LINES.map((con) => {
    const edges: [string, string][] = con.edges.map(([fromId, toId]) => [fromId, toId]);
    const lines: [number, number][] = [];
    for (const [fromId, toId] of con.edges) {
      const a = starIndexById.get(fromId);
      const b = starIndexById.get(toId);
      if (a !== undefined && b !== undefined) lines.push([a, b]);
    }
    return { id: con.id, name: con.name, edges, lines };
  });

  const sunEq = sunPosition(targetDate);
  const sunAlt = sunAltitude(targetDate, coords.lat, coords.lon);
  const sun = {
    ...sunAlt,
    raDeg: sunEq.raDeg,
    decDeg: sunEq.decDeg,
    eclLonDeg: sunEq.eclLonDeg,
  };
  const moon = moonPositionAndPhase(targetDate, coords.lat, coords.lon);
  const planets = computePlanetaryPositions(targetDate);

  const nogglesByAgent: Record<string, ReturnType<typeof generateNogglesSpec>> = {
    aeolus: generateNogglesSpec("aeolus"),
  };
  try {
    const agentType = resolveAgentTypeForDir(dir);
    if (agentType?.id) {
      nogglesByAgent[agentType.id] = generateNogglesSpec(agentType.id);
    }
  } catch {
    // ignore optional lookup errors
  }
  try {
    for (const fp of listFleetProfiles()) {
      const key = (fp.profile || fp.identityName || "").trim().toLowerCase();
      if (key && !nogglesByAgent[key]) {
        nogglesByAgent[key] = generateNogglesSpec(key);
      }
    }
  } catch {
    // ignore optional lookup errors
  }

  return {
    ok: true,
    isoTime: targetDate.toISOString(),
    offsetMinutes,
    coords,
    lstDeg: lst,
    stars,
    constellations,
    sun,
    moon,
    planets,
    nogglesByAgent,
  };
}

/**
 * Pure Request -> Response handler shared by Bun.serve and hermetic unit tests.
 */
export function createMobileWebFetchHandler(opts: {
  bridge: RemoteAcpBridge;
  token: string;
  html?: string;
  ticketStore?: WebTicketStore;
  authRateLimit?: AuthRateLimitOptions;
  inboundDir?: string;
  webhooksPath?: string;
  onWebhookResult?: (result: WebhookRunResult) => void;
  webhookRunner?: (prompt: string, cwd: string) => Promise<{ ok: boolean; output: string }>;
  synthesizeSpeechFn?: typeof synthesizeSpeech;
  mcpActionOpts?: Pick<
    McpHubActionOptions,
    "syncAgy" | "runCmd" | "whichCmd" | "profile" | "fallbackToRoot" | "includeEnv" | "env"
  >;
  toolHealthFetchImpl?: typeof fetch;
  worldWeatherFetchImpl?: typeof fetch;
}): (req: Request, srv?: { upgrade: (req: Request, opts: { data: WsData }) => boolean }) => Response | Promise<Response> | undefined {
  const html = opts.html ?? buildMobileAppHtml();
  const ticketStore = opts.ticketStore ?? new WebTicketStore();
  const authLimiter = new AuthFailureLimiter(opts.authRateLimit);

  return (req, srv) => {
    const url = new URL(req.url);
    const wrap = (res: Response, isHtml = false) => withSecurityHeaders(res, req, url, isHtml);

    if (url.pathname === "/" || url.pathname === "/index.html") {
      // 1. Short-lived single-use `?ticket=` exchange (used by Telegram `/web` buttons)
      const queryTicket = url.searchParams.get("ticket")?.trim() ?? "";
      if (queryTicket) {
        const ipKey = getClientIpKey(req);
        const lock = authLimiter.checkLocked(ipKey);
        if (lock.locked) {
          return wrap(
            new Response("Too many failed authentication attempts. Try again later.", {
              status: 429,
              headers: { "Retry-After": String(lock.retryAfterSec), "Cache-Control": "no-store" },
            }),
          );
        }
        if (ticketStore.consume(queryTicket)) {
          authLimiter.reset(ipKey);
          return wrap(
            new Response(null, {
              status: 302,
              headers: {
                Location: url.pathname,
                "Set-Cookie": buildAuthCookieHeader(opts.token, req, url),
                "Cache-Control": "no-store",
              },
            }),
          );
        }
        authLimiter.recordFailure(ipKey);
      }

      // 2. Direct `?token=` exchange (local QR code / CLI launch) -> mint HttpOnly cookie & 302-strip URL
      const queryToken = url.searchParams.get("token")?.trim() ?? "";
      if (queryToken) {
        const ipKey = getClientIpKey(req);
        const lock = authLimiter.checkLocked(ipKey);
        if (lock.locked) {
          return wrap(
            new Response("Too many failed authentication attempts. Try again later.", {
              status: 429,
              headers: { "Retry-After": String(lock.retryAfterSec), "Cache-Control": "no-store" },
            }),
          );
        }
        if (constantTimeTokenEqual(queryToken, opts.token)) {
          authLimiter.reset(ipKey);
          const safeParams = new URLSearchParams();
          const tParam = url.searchParams.get("theme");
          if (tParam === "dark" || tParam === "paper") safeParams.set("theme", tParam);
          const sParam = url.searchParams.get("sheet");
          if (sParam && /^[a-z0-9_-]{1,24}$/i.test(sParam)) safeParams.set("sheet", sParam);
          const cleanLoc = safeParams.toString() ? `${url.pathname}?${safeParams.toString()}` : url.pathname;
          return wrap(
            new Response(null, {
              status: 302,
              headers: {
                Location: cleanLoc,
                "Set-Cookie": buildAuthCookieHeader(opts.token, req, url),
                "Cache-Control": "no-store",
              },
            }),
          );
        }
        authLimiter.recordFailure(ipKey);
      }

      return wrap(
        new Response(html, {
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
          },
        }),
        true,
      );
    }

    if (url.pathname === "/api/auth" && req.method === "POST") {
      if (!isAllowedRequestOrigin(req, url)) {
        return wrap(Response.json({ ok: false, error: "Forbidden origin" }, { status: 403 }));
      }
      const ipKey = getClientIpKey(req);
      const lock = authLimiter.checkLocked(ipKey);
      if (lock.locked) {
        return wrap(
          Response.json(
            { ok: false, error: "Too many failed attempts", retryAfterSec: lock.retryAfterSec },
            {
              status: 429,
              headers: { "Retry-After": String(lock.retryAfterSec), "Cache-Control": "no-store" },
            },
          ),
        );
      }
      return req
        .json()
        .then((body) => {
          const candidate =
            body && typeof body === "object" && typeof (body as Record<string, unknown>).token === "string"
              ? String((body as Record<string, unknown>).token).trim()
              : "";
          if (!constantTimeTokenEqual(candidate, opts.token)) {
            const failState = authLimiter.recordFailure(ipKey);
            if (failState.locked) {
              return wrap(
                Response.json(
                  { ok: false, error: "Too many failed attempts", retryAfterSec: failState.retryAfterSec },
                  {
                    status: 429,
                    headers: { "Retry-After": String(failState.retryAfterSec), "Cache-Control": "no-store" },
                  },
                ),
              );
            }
            return wrap(Response.json({ ok: false, error: "Unauthorized" }, { status: 401 }));
          }
          authLimiter.reset(ipKey);
          return wrap(
            Response.json(
              { ok: true },
              {
                headers: {
                  "Set-Cookie": buildAuthCookieHeader(opts.token, req, url),
                  "Cache-Control": "no-store",
                },
              },
            ),
          );
        })
        .catch(() => wrap(Response.json({ ok: false, error: "Invalid JSON body" }, { status: 400 })));
    }

    if (url.pathname === "/api/logout" && req.method === "POST") {
      if (!isAllowedRequestOrigin(req, url)) {
        return wrap(Response.json({ ok: false, error: "Forbidden origin" }, { status: 403 }));
      }
      return wrap(
        Response.json(
          { ok: true },
          {
            headers: {
              "Set-Cookie": buildClearCookieHeader(req, url),
              "Cache-Control": "no-store",
            },
          },
        ),
      );
    }

    if (url.pathname === "/manifest.webmanifest") {
      return wrap(
        new Response(MOBILE_MANIFEST_JSON, {
          headers: { "Content-Type": "application/manifest+json; charset=utf-8" },
        }),
      );
    }

    if (url.pathname === "/icon.svg") {
      return wrap(
        new Response(MOBILE_ICON_SVG, {
          headers: { "Content-Type": "image/svg+xml; charset=utf-8" },
        }),
      );
    }

    if (url.pathname === "/health") {
      const snap = opts.bridge.getSnapshot();
      const healthy = snap.activity !== "error";
      const provided = extractRequestToken(req, url);
      const authed = constantTimeTokenEqual(provided, opts.token);
      return wrap(
        Response.json(
          authed
            ? {
                ok: healthy,
                service: "aeolus-remote",
                activity: snap.activity,
                sessionId: snap.sessionId,
              }
            : {
                ok: healthy,
                service: "aeolus-remote",
                activity: healthy ? "ok" : "error",
              },
          { status: healthy ? 200 : 503, headers: { "Cache-Control": "no-store" } },
        ),
      );
    }

    // Authenticated WebSocket upgrade (with strict Origin check against CSWSH)
    if (url.pathname === "/ws") {
      if (!isAllowedRequestOrigin(req, url)) {
        return wrap(new Response("Forbidden origin", { status: 403 }));
      }
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return wrap(new Response("Unauthorized", { status: 401 }));
      }
      if (srv?.upgrade(req, { data: { authorized: true } })) return undefined;
      return wrap(new Response("WebSocket upgrade failed", { status: 400 }));
    }

    // Authenticated REST endpoints
    if (url.pathname === "/api/state" && req.method === "GET") {
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return wrap(Response.json({ error: "Unauthorized" }, { status: 401 }));
      }
      const snapshot = opts.bridge.getSnapshot();
      const dir = typeof opts.bridge.getOnboardingDir === "function" ? opts.bridge.getOnboardingDir() : undefined;
      const onboarding = snapshot.onboarding ?? {
        active: isOnboardingActive(dir),
        pendingHatch: getLatestPendingHatch(dir),
      };
      const agentTypes = listAgentTypes({ dir, cwd: snapshot.cwd }).map((t) => ({
        id: t.id,
        icon: t.icon,
        label: t.label,
        description: t.description,
        extraFiles: getSpecialistExtraFiles(t),
        defaults: t.defaults ?? {},
        builtIn: t.builtIn !== false,
      }));
      return wrap(
        Response.json(
          {
            ok: true,
            snapshot,
            onboarding,
            agentTypes,
          },
          { headers: { "Cache-Control": "no-store" } },
        ),
      );
    }

    if (url.pathname === "/api/artifacts" && req.method === "GET") {
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return wrap(Response.json({ error: "Unauthorized" }, { status: 401 }));
      }
      const artifacts =
        typeof opts.bridge.listArtifacts === "function" ? opts.bridge.listArtifacts() : [];
      return wrap(
        Response.json(
          { ok: true, artifacts },
          { headers: { "Cache-Control": "no-store" } },
        ),
      );
    }

    if (url.pathname === "/api/fleet" && req.method === "GET") {
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return wrap(Response.json({ error: "Unauthorized" }, { status: 401 }));
      }
      const snap = opts.bridge.getSnapshot();
      const dir =
        typeof opts.bridge.getOnboardingDir === "function"
          ? opts.bridge.getOnboardingDir()
          : AEOLUS_DIR;
      const profiles = listFleetProfiles({ cwd: snap.cwd });
      const relays = readFleetRelayAudit(dir, 15);
      return wrap(
        Response.json(
          { ok: true, profiles, relays },
          { headers: { "Cache-Control": "no-store" } },
        ),
      );
    }

    if (url.pathname === "/api/projects" && req.method === "GET") {
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return wrap(Response.json({ error: "Unauthorized" }, { status: 401 }));
      }
      const snap = opts.bridge.getSnapshot();
      const dir =
        typeof opts.bridge.getOnboardingDir === "function"
          ? opts.bridge.getOnboardingDir()
          : AEOLUS_DIR;
      const projects = loadProjects(dir).map((p) => ({
        ...p,
        inspection: inspectProjectWorkspace(p.path),
      }));
      return wrap(
        Response.json(
          { ok: true, activeCwd: snap.cwd, projects },
          { headers: { "Cache-Control": "no-store" } },
        ),
      );
    }

    if (url.pathname === "/api/connect" && req.method === "GET") {
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return wrap(Response.json({ error: "Unauthorized" }, { status: 401 }));
      }
      const dir =
        typeof opts.bridge.getOnboardingDir === "function"
          ? opts.bridge.getOnboardingDir()
          : AEOLUS_DIR;
      const cfg = resolveComposioConfig({ dir });
      if (!cfg.apiKey) {
        return wrap(
          Response.json(
            {
              ok: true,
              configured: false,
              userId: cfg.userId,
              accounts: [],
              popular: POPULAR_COMPOSIO_TOOLKITS,
            },
            { headers: { "Cache-Control": "no-store" } },
          ),
        );
      }
      return (async () => {
        const listed = await listComposioConnectedAccounts({ dir });
        return wrap(
          Response.json(
            {
              ok: listed.ok,
              configured: true,
              userId: cfg.userId,
              accounts: listed.ok ? listed.accounts : [],
              popular: POPULAR_COMPOSIO_TOOLKITS,
              ...(listed.ok ? {} : { error: listed.error }),
            },
            { headers: { "Cache-Control": "no-store" } },
          ),
        );
      })();
    }

    if (url.pathname === "/api/worlds" && req.method === "GET") {
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return wrap(
          Response.json(
            { error: "Unauthorized" },
            { status: 401, headers: { "Cache-Control": "no-store" } },
          ),
        );
      }
      const dir =
        typeof opts.bridge.getOnboardingDir === "function"
          ? (opts.bridge.getOnboardingDir() ?? AEOLUS_DIR)
          : AEOLUS_DIR;
      const snapshot = getWorldsSnapshot({ dir });
      const { spritePack, spritePacksByWorld } = collectWorldSpritePacks(
        dir,
        snapshot.activeWorldId,
        snapshot.installedWorlds.map((w) => w.id),
      );
      return wrap(
        Response.json(
          {
            ok: true,
            ...snapshot,
            spritePack,
            spritePacksByWorld,
          },
          { headers: { "Cache-Control": "no-store" } },
        ),
      );
    }

    if (url.pathname === "/api/worlds/sky" && req.method === "GET") {
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return wrap(
          Response.json(
            { error: "Unauthorized" },
            { status: 401, headers: { "Cache-Control": "no-store" } },
          ),
        );
      }
      const dir =
        typeof opts.bridge.getOnboardingDir === "function"
          ? (opts.bridge.getOnboardingDir() ?? AEOLUS_DIR)
          : AEOLUS_DIR;
      const offsetMinutes = clampSkyOffsetMinutes(url.searchParams.get("offsetMinutes"));
      return wrap(
        Response.json(buildSkyApiPayload(dir, offsetMinutes), {
          headers: { "Cache-Control": "no-store" },
        }),
      );
    }

    if (url.pathname === "/api/worlds/weather" && req.method === "GET") {
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return wrap(
          Response.json(
            { error: "Unauthorized" },
            { status: 401, headers: { "Cache-Control": "no-store" } },
          ),
        );
      }
      const dir =
        typeof opts.bridge.getOnboardingDir === "function"
          ? (opts.bridge.getOnboardingDir() ?? AEOLUS_DIR)
          : AEOLUS_DIR;
      const coords = getWorldsSnapshot({ dir }).effectiveLocation;
      return (async () => {
        const weather = await fetchWorldWeather(
          { lat: coords.lat, lon: coords.lon },
          opts.worldWeatherFetchImpl ? { fetchImpl: opts.worldWeatherFetchImpl } : undefined,
        );
        return wrap(
          Response.json(
            { ...weather, coords },
            { headers: { "Cache-Control": "no-store" } },
          ),
        );
      })();
    }

    if (url.pathname === "/api/worlds/use" && req.method === "POST") {
      if (!isAllowedRequestOrigin(req, url)) {
        return wrap(
          Response.json(
            { ok: false, error: "Forbidden origin" },
            { status: 403, headers: { "Cache-Control": "no-store" } },
          ),
        );
      }
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return wrap(
          Response.json(
            { error: "Unauthorized" },
            { status: 401, headers: { "Cache-Control": "no-store" } },
          ),
        );
      }
      const dir =
        typeof opts.bridge.getOnboardingDir === "function"
          ? (opts.bridge.getOnboardingDir() ?? AEOLUS_DIR)
          : AEOLUS_DIR;
      return (async () => {
        let body: Record<string, unknown>;
        try {
          const parsed = await req.json();
          body = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
        } catch {
          return wrap(
            Response.json(
              { ok: false, error: "Invalid JSON body" },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            ),
          );
        }
        const worldId = typeof body.worldId === "string" ? body.worldId.trim() : "";
        if (!worldId || !SAFE_WORLD_ID_RE.test(worldId)) {
          return wrap(
            Response.json(
              { ok: false, error: "Invalid worldId" },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            ),
          );
        }
        const before = getWorldsSnapshot({ dir });
        if (!before.worlds.some((w) => w.id === worldId)) {
          return wrap(
            Response.json(
              { ok: false, error: `Unknown world "${worldId}"` },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            ),
          );
        }
        const cur = loadWorldsState(dir);
        saveWorldsState({ ...cur, activeWorldId: worldId }, dir);
        const snapshot = getWorldsSnapshot({ dir });
        return wrap(
          Response.json({ ok: true, snapshot }, { headers: { "Cache-Control": "no-store" } }),
        );
      })();
    }

    if (url.pathname === "/api/worlds/location" && req.method === "POST") {
      if (!isAllowedRequestOrigin(req, url)) {
        return wrap(
          Response.json(
            { ok: false, error: "Forbidden origin" },
            { status: 403, headers: { "Cache-Control": "no-store" } },
          ),
        );
      }
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return wrap(
          Response.json(
            { error: "Unauthorized" },
            { status: 401, headers: { "Cache-Control": "no-store" } },
          ),
        );
      }
      const dir =
        typeof opts.bridge.getOnboardingDir === "function"
          ? (opts.bridge.getOnboardingDir() ?? AEOLUS_DIR)
          : AEOLUS_DIR;
      return (async () => {
        let body: Record<string, unknown>;
        try {
          const parsed = await req.json();
          body = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
        } catch {
          return wrap(
            Response.json(
              { ok: false, error: "Invalid JSON body" },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            ),
          );
        }
        const cur = loadWorldsState(dir);
        if (body.clear === true) {
          const { location: _removed, ...rest } = cur;
          saveWorldsState(rest, dir);
          return wrap(
            Response.json(
              { ok: true, snapshot: getWorldsSnapshot({ dir }) },
              { headers: { "Cache-Control": "no-store" } },
            ),
          );
        }
        const latRaw = typeof body.lat === "number" ? body.lat : Number(body.lat);
        const lonRaw = typeof body.lon === "number" ? body.lon : Number(body.lon);
        if (
          !Number.isFinite(latRaw) ||
          !Number.isFinite(lonRaw) ||
          latRaw < -90 ||
          latRaw > 90 ||
          lonRaw < -180 ||
          lonRaw > 180
        ) {
          return wrap(
            Response.json(
              { ok: false, error: "Invalid lat/lon coordinates" },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            ),
          );
        }
        const lat = roundWorldCoord(latRaw);
        const lon = roundWorldCoord(lonRaw);
        const rawLabel = typeof body.label === "string" ? body.label.trim().replace(/[\r\n\0]/g, " ") : "";
        const label = rawLabel ? rawLabel.slice(0, 80) : `${lat}, ${lon}`;
        saveWorldsState(
          {
            ...cur,
            location: { lat, lon, label, updatedAt: new Date().toISOString() },
          },
          dir,
        );
        return wrap(
          Response.json(
            { ok: true, snapshot: getWorldsSnapshot({ dir }) },
            { headers: { "Cache-Control": "no-store" } },
          ),
        );
      })();
    }

    if (url.pathname === "/api/worlds/labels" && req.method === "POST") {
      if (!isAllowedRequestOrigin(req, url)) {
        return wrap(
          Response.json(
            { ok: false, error: "Forbidden origin" },
            { status: 403, headers: { "Cache-Control": "no-store" } },
          ),
        );
      }
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return wrap(
          Response.json(
            { error: "Unauthorized" },
            { status: 401, headers: { "Cache-Control": "no-store" } },
          ),
        );
      }
      const dir =
        typeof opts.bridge.getOnboardingDir === "function"
          ? (opts.bridge.getOnboardingDir() ?? AEOLUS_DIR)
          : AEOLUS_DIR;
      return (async () => {
        let body: Record<string, unknown>;
        try {
          const parsed = await req.json();
          body = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
        } catch {
          return wrap(
            Response.json(
              { ok: false, error: "Invalid JSON body" },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            ),
          );
        }
        if (typeof body.show !== "boolean") {
          return wrap(
            Response.json(
              { ok: false, error: "Field 'show' must be a boolean" },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            ),
          );
        }
        const cur = loadWorldsState(dir);
        saveWorldsState({ ...cur, showConstellationLabels: body.show }, dir);
        return wrap(
          Response.json(
            { ok: true, snapshot: getWorldsSnapshot({ dir }) },
            { headers: { "Cache-Control": "no-store" } },
          ),
        );
      })();
    }

    if (url.pathname.startsWith("/api/worlds/asset/") && req.method === "GET") {
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return wrap(
          Response.json(
            { error: "Unauthorized" },
            { status: 401, headers: { "Cache-Control": "no-store" } },
          ),
        );
      }
      const rawUrlPath = req.url.split("?")[0] ?? "";
      if (/(?:%2e%2e|%2f|%5c|%00|\.\.|\\)/i.test(rawUrlPath)) {
        return wrap(
          Response.json(
            { ok: false, error: "Invalid asset path" },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          ),
        );
      }
      const rest = url.pathname.slice("/api/worlds/asset/".length);
      const slashIdx = rest.indexOf("/");
      if (slashIdx <= 0 || slashIdx === rest.length - 1) {
        return wrap(
          Response.json(
            { ok: false, error: "Invalid asset path" },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          ),
        );
      }
      let worldId: string;
      let relPath: string;
      try {
        worldId = decodeURIComponent(rest.slice(0, slashIdx));
        relPath = rest
          .slice(slashIdx + 1)
          .split("/")
          .map((seg) => decodeURIComponent(seg))
          .join("/");
      } catch {
        return wrap(
          Response.json(
            { ok: false, error: "Malformed asset encoding" },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          ),
        );
      }
      if (!SAFE_WORLD_ID_RE.test(worldId) || !isSafeWorldAssetRelPath(relPath)) {
        return wrap(
          Response.json(
            { ok: false, error: "Forbidden or unsupported asset path" },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          ),
        );
      }
      const dir =
        typeof opts.bridge.getOnboardingDir === "function"
          ? (opts.bridge.getOnboardingDir() ?? AEOLUS_DIR)
          : AEOLUS_DIR;
      const asset = resolveWorldAssetFile(worldId, relPath, dir);
      if (!asset) {
        return wrap(
          Response.json(
            { ok: false, error: "World asset not found" },
            { status: 404, headers: { "Cache-Control": "no-store" } },
          ),
        );
      }
      try {
        const bytes = readFileSync(asset.path);
        const headers: Record<string, string> = {
          "Content-Type": asset.mimeType,
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "private, max-age=300",
        };
        if (asset.isSvg) {
          headers["Content-Security-Policy"] = "sandbox";
        }
        return wrap(new Response(new Uint8Array(bytes), { headers }));
      } catch {
        return wrap(
          Response.json(
            { ok: false, error: "World asset unavailable" },
            { status: 404, headers: { "Cache-Control": "no-store" } },
          ),
        );
      }
    }

    if (url.pathname === "/api/connections" && req.method === "GET") {
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return wrap(
          Response.json(
            { error: "Unauthorized" },
            { status: 401, headers: { "Cache-Control": "no-store" } },
          ),
        );
      }
      const dir =
        typeof opts.bridge.getOnboardingDir === "function"
          ? (opts.bridge.getOnboardingDir() ?? AEOLUS_DIR)
          : AEOLUS_DIR;
      const profile = opts.mcpActionOpts?.profile ?? getActiveProfile();
      const vaultQueryOpts = {
        dir,
        ...(opts.mcpActionOpts?.fallbackToRoot !== undefined
          ? { fallbackToRoot: opts.mcpActionOpts.fallbackToRoot }
          : {}),
        ...(opts.mcpActionOpts?.includeEnv !== undefined
          ? { includeEnv: opts.mcpActionOpts.includeEnv }
          : {}),
        ...(opts.mcpActionOpts?.env ? { env: opts.mcpActionOpts.env } : {}),
      };
      const configuredList = listConfiguredToolSecrets(vaultQueryOpts);
      const byKey = new Map(configuredList.map((entry) => [entry.key, entry]));
      const connectors = BUILTIN_TOOL_CONNECTORS.map((spec) => {
        const zeroKey = Boolean(spec.zeroKey);
        const entry = spec.secretKey ? byKey.get(spec.secretKey) : undefined;
        return {
          id: spec.id,
          label: spec.label,
          category: spec.category,
          ...(spec.secretKey ? { secretKey: spec.secretKey } : {}),
          zeroKey,
          configured: Boolean(entry),
          ...(entry ? { masked: entry.masked, source: entry.source } : {}),
          description: spec.description,
        };
      });
      const composioCfg = resolveComposioConfig({ dir });
      const mcp = getMcpHubSnapshot({ ...opts.mcpActionOpts, dir, profile });
      return wrap(
        Response.json(
          {
            ok: true,
            connectors,
            composio: {
              configured: Boolean(composioCfg.apiKey),
              userId: composioCfg.userId,
            },
            mcp,
          },
          { headers: { "Cache-Control": "no-store" } },
        ),
      );
    }

    if (url.pathname === "/api/connections/test" && req.method === "POST") {
      if (!isAllowedRequestOrigin(req, url)) {
        return wrap(
          Response.json(
            { ok: false, error: "Forbidden origin" },
            { status: 403, headers: { "Cache-Control": "no-store" } },
          ),
        );
      }
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return wrap(
          Response.json(
            { error: "Unauthorized" },
            { status: 401, headers: { "Cache-Control": "no-store" } },
          ),
        );
      }
      const dir =
        typeof opts.bridge.getOnboardingDir === "function"
          ? (opts.bridge.getOnboardingDir() ?? AEOLUS_DIR)
          : AEOLUS_DIR;
      const profile = opts.mcpActionOpts?.profile ?? getActiveProfile();
      return (async () => {
        let body: Record<string, unknown> = {};
        try {
          const raw = await req.text();
          if (raw.trim()) {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === "object") {
              body = parsed as Record<string, unknown>;
            }
          }
        } catch {
          return wrap(
            Response.json(
              { ok: false, error: "Invalid JSON body" },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            ),
          );
        }
        const target =
          typeof body.target === "string" && body.target.trim() ? body.target.trim() : "all";
        const healthOpts = {
          dir,
          ...(opts.mcpActionOpts?.fallbackToRoot !== undefined
            ? { fallbackToRoot: opts.mcpActionOpts.fallbackToRoot }
            : {}),
          ...(opts.mcpActionOpts?.includeEnv !== undefined
            ? { includeEnv: opts.mcpActionOpts.includeEnv }
            : {}),
          ...(opts.mcpActionOpts?.env ? { env: opts.mcpActionOpts.env } : {}),
          ...(opts.toolHealthFetchImpl ? { fetchImpl: opts.toolHealthFetchImpl } : {}),
        };
        const results =
          target.toLowerCase() === "all"
            ? await testAllToolConnectors({ ...healthOpts, onlyConfigured: false })
            : [await testToolConnector(target, healthOpts)];
        const mcpDoctor = doctorMcpServers(undefined, { ...opts.mcpActionOpts, dir, profile });
        return wrap(
          Response.json(
            {
              ok: true,
              results,
              mcpDoctor,
              report: formatToolHealthReport(results),
            },
            { headers: { "Cache-Control": "no-store" } },
          ),
        );
      })();
    }

    if (url.pathname === "/api/connections/secret" && req.method === "POST") {
      if (!isAllowedRequestOrigin(req, url)) {
        return wrap(
          Response.json(
            { ok: false, error: "Forbidden origin" },
            { status: 403, headers: { "Cache-Control": "no-store" } },
          ),
        );
      }
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return wrap(
          Response.json(
            { error: "Unauthorized" },
            { status: 401, headers: { "Cache-Control": "no-store" } },
          ),
        );
      }
      const dir =
        typeof opts.bridge.getOnboardingDir === "function"
          ? (opts.bridge.getOnboardingDir() ?? AEOLUS_DIR)
          : AEOLUS_DIR;
      return (async () => {
        let body: Record<string, unknown>;
        try {
          const parsed = await req.json();
          if (!parsed || typeof parsed !== "object") {
            return wrap(
              Response.json(
                { ok: false, message: "Invalid JSON body" },
                { status: 400, headers: { "Cache-Control": "no-store" } },
              ),
            );
          }
          body = parsed as Record<string, unknown>;
        } catch {
          return wrap(
            Response.json(
              { ok: false, message: "Invalid JSON body" },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            ),
          );
        }
        const action = typeof body.action === "string" ? body.action.trim().toLowerCase() : "";
        const key = typeof body.key === "string" ? body.key.trim() : "";
        if (!key) {
          return wrap(
            Response.json(
              { ok: false, key: "", masked: undefined, message: "Secret key is required." },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            ),
          );
        }
        if (action === "set") {
          const rawValue = typeof body.value === "string" ? body.value : "";
          if (!rawValue.trim()) {
            return wrap(
              Response.json(
                { ok: false, key, masked: undefined, message: "Secret value is required." },
                { status: 400, headers: { "Cache-Control": "no-store" } },
              ),
            );
          }
          try {
            const res = setToolSecret(key, rawValue, { dir });
            if (!res.ok) {
              return wrap(
                Response.json(
                  { ok: false, key, masked: undefined, message: res.error },
                  { status: 400, headers: { "Cache-Control": "no-store" } },
                ),
              );
            }
            return wrap(
              Response.json(
                {
                  ok: true,
                  key: res.key,
                  masked: res.masked,
                  message: `Saved ${res.key} (${res.masked}) in profile vault.`,
                },
                { headers: { "Cache-Control": "no-store" } },
              ),
            );
          } catch {
            return wrap(
              Response.json(
                { ok: false, key, masked: undefined, message: "Failed to save tool secret." },
                { status: 500, headers: { "Cache-Control": "no-store" } },
              ),
            );
          }
        }
        if (action === "unset") {
          try {
            const res = unsetToolSecret(key, { dir });
            if (!res.ok) {
              return wrap(
                Response.json(
                  { ok: false, key, masked: undefined, message: res.error },
                  { status: 400, headers: { "Cache-Control": "no-store" } },
                ),
              );
            }
            return wrap(
              Response.json(
                {
                  ok: true,
                  key: res.key,
                  masked: undefined,
                  message: res.removed
                    ? `Removed ${res.key} from profile vault.`
                    : `${res.key} was not stored in profile vault.`,
                },
                { headers: { "Cache-Control": "no-store" } },
              ),
            );
          } catch {
            return wrap(
              Response.json(
                { ok: false, key, masked: undefined, message: "Failed to remove tool secret." },
                { status: 500, headers: { "Cache-Control": "no-store" } },
              ),
            );
          }
        }
        return wrap(
          Response.json(
            { ok: false, key, masked: undefined, message: "Action must be 'set' or 'unset'." },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          ),
        );
      })();
    }

    if (url.pathname === "/api/connections/mcp" && req.method === "POST") {
      if (!isAllowedRequestOrigin(req, url)) {
        return wrap(
          Response.json(
            { ok: false, error: "Forbidden origin" },
            { status: 403, headers: { "Cache-Control": "no-store" } },
          ),
        );
      }
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return wrap(
          Response.json(
            { error: "Unauthorized" },
            { status: 401, headers: { "Cache-Control": "no-store" } },
          ),
        );
      }
      const dir =
        typeof opts.bridge.getOnboardingDir === "function"
          ? (opts.bridge.getOnboardingDir() ?? AEOLUS_DIR)
          : AEOLUS_DIR;
      const profile = opts.mcpActionOpts?.profile ?? getActiveProfile();
      const mcpOpts: McpHubActionOptions = { ...opts.mcpActionOpts, dir, profile };
      return (async () => {
        let body: Record<string, unknown>;
        try {
          const parsed = await req.json();
          if (!parsed || typeof parsed !== "object") {
            return wrap(
              Response.json(
                { ok: false, message: "Invalid JSON body", mcp: getMcpHubSnapshot(mcpOpts) },
                { status: 400, headers: { "Cache-Control": "no-store" } },
              ),
            );
          }
          body = parsed as Record<string, unknown>;
        } catch {
          return wrap(
            Response.json(
              { ok: false, message: "Invalid JSON body", mcp: getMcpHubSnapshot(mcpOpts) },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            ),
          );
        }
        const action = typeof body.action === "string" ? body.action.trim().toLowerCase() : "";
        const id = typeof body.id === "string" ? body.id.trim() : "";
        if (!id) {
          return wrap(
            Response.json(
              { ok: false, message: "MCP server id is required.", mcp: getMcpHubSnapshot(mcpOpts) },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            ),
          );
        }
        let outcome: { ok: boolean; message: string };
        if (action === "install") {
          outcome = installCuratedMcpServer(id, { ...mcpOpts, force: Boolean(body.force) });
        } else if (action === "enable") {
          outcome = setMcpServerEnabled(id, true, mcpOpts);
        } else if (action === "disable") {
          outcome = setMcpServerEnabled(id, false, mcpOpts);
        } else if (action === "rm") {
          outcome = removeMcpServer(id, mcpOpts);
        } else {
          return wrap(
            Response.json(
              {
                ok: false,
                message: "Action must be 'install', 'enable', 'disable', or 'rm'.",
                mcp: getMcpHubSnapshot(mcpOpts),
              },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            ),
          );
        }
        return wrap(
          Response.json(
            {
              ok: outcome.ok,
              message: outcome.message,
              mcp: getMcpHubSnapshot(mcpOpts),
            },
            {
              status: outcome.ok ? 200 : 400,
              headers: { "Cache-Control": "no-store" },
            },
          ),
        );
      })();
    }

    if (url.pathname === "/api/reminders" && req.method === "GET") {
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return wrap(Response.json({ error: "Unauthorized" }, { status: 401 }));
      }
      const dir =
        typeof opts.bridge.getOnboardingDir === "function"
          ? opts.bridge.getOnboardingDir()
          : AEOLUS_DIR;
      return wrap(
        Response.json(
          { ok: true, reminders: listReminders(dir) },
          { headers: { "Cache-Control": "no-store" } },
        ),
      );
    }

    if (url.pathname === "/api/recall" && req.method === "GET") {
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return wrap(Response.json({ error: "Unauthorized" }, { status: 401 }));
      }
      const dir =
        typeof opts.bridge.getOnboardingDir === "function"
          ? opts.bridge.getOnboardingDir()
          : AEOLUS_DIR;
      const q = (url.searchParams.get("q") ?? "").trim();
      const stats = getRecallStats(dir);
      const hits = q ? searchRecallVault(q, { dir, limit: 8 }) : [];
      const items = q ? [] : listRecallItems({ dir, limit: 12 });
      return wrap(
        Response.json(
          { ok: true, query: q, stats, hits, items },
          { headers: { "Cache-Control": "no-store" } },
        ),
      );
    }

    if (url.pathname === "/api/work" && req.method === "GET") {
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return wrap(Response.json({ error: "Unauthorized" }, { status: 401 }));
      }
      const dir =
        typeof opts.bridge.getOnboardingDir === "function"
          ? opts.bridge.getOnboardingDir()
          : AEOLUS_DIR;
      const view = buildOwnerWorkView({
        actorOwner: "local",
        owner: "local",
        surface: "mobile",
        dir,
      });
      if (!view.ok) {
        return wrap(Response.json({ ok: false, error: view.error }, { status: 403 }));
      }
      return wrap(
        Response.json(
          {
            ok: true,
            work: view.snapshot,
            text: formatOwnerWorkView(view.snapshot),
          },
          { headers: { "Cache-Control": "no-store" } },
        ),
      );
    }

    if (url.pathname === "/api/missions" && req.method === "GET") {
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return wrap(Response.json({ error: "Unauthorized" }, { status: 401 }));
      }
      const dir =
        typeof opts.bridge.getOnboardingDir === "function"
          ? opts.bridge.getOnboardingDir()
          : AEOLUS_DIR;
      return wrap(
        Response.json(
          { ok: true, missions: listMissions(dir) },
          { headers: { "Cache-Control": "no-store" } },
        ),
      );
    }

    if (url.pathname === "/api/journal" && req.method === "GET") {
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return wrap(Response.json({ error: "Unauthorized" }, { status: 401 }));
      }
      const dir =
        typeof opts.bridge.getOnboardingDir === "function"
          ? opts.bridge.getOnboardingDir()
          : AEOLUS_DIR;
      return wrap(
        Response.json(
          { ok: true, summary: buildJournalBriefingSummary(dir), meta: loadJournalMeta(dir) },
          { headers: { "Cache-Control": "no-store" } },
        ),
      );
    }

    if (url.pathname === "/api/people" && req.method === "GET") {
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return wrap(Response.json({ error: "Unauthorized" }, { status: 401 }));
      }
      const dir =
        typeof opts.bridge.getOnboardingDir === "function"
          ? opts.bridge.getOnboardingDir()
          : AEOLUS_DIR;
      return wrap(
        Response.json(
          { ok: true, store: loadPeopleStore(dir) },
          { headers: { "Cache-Control": "no-store" } },
        ),
      );
    }

    if (url.pathname === "/api/flows" && req.method === "GET") {
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return wrap(Response.json({ error: "Unauthorized" }, { status: 401 }));
      }
      const dir =
        typeof opts.bridge.getOnboardingDir === "function"
          ? opts.bridge.getOnboardingDir()
          : AEOLUS_DIR;
      return wrap(
        Response.json(
          { ok: true, flows: loadFlows(dir), quotaAutopilot: loadQuotaAutopilotConfig(dir) },
          { headers: { "Cache-Control": "no-store" } },
        ),
      );
    }

    if (url.pathname === "/api/briefing" && req.method === "GET") {
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return wrap(Response.json({ error: "Unauthorized" }, { status: 401 }));
      }
      const dir =
        typeof opts.bridge.getOnboardingDir === "function"
          ? opts.bridge.getOnboardingDir()
          : AEOLUS_DIR;
      const daysParam = Number.parseInt(url.searchParams.get("days") ?? "", 10);
      const includeQuota = url.searchParams.get("quota") !== "0";
      return (async () => {
        const briefing = await buildDailyBriefing({
          dir,
          days: Number.isFinite(daysParam) && daysParam > 0 ? daysParam : 1,
          includeQuota,
        });
        return wrap(
          Response.json(
            { ok: true, briefing, formatted: formatDailyBriefing(briefing) },
            { headers: { "Cache-Control": "no-store" } },
          ),
        );
      })();
    }

    if (url.pathname === "/api/packs" && req.method === "GET") {
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return wrap(Response.json({ error: "Unauthorized" }, { status: 401 }));
      }
      const snap = opts.bridge.getSnapshot();
      const dir =
        typeof opts.bridge.getOnboardingDir === "function"
          ? opts.bridge.getOnboardingDir()
          : AEOLUS_DIR;
      const installed = listInstalledPacks();
      const installedIds = new Set(installed.map((i) => i.manifest.id));
      const builtinIds = new Set(BUILTIN_STARTER_PACKS.map((b) => b.id));
      const manifests = [
        ...BUILTIN_STARTER_PACKS.map((m) => ({ manifest: m, builtin: true })),
        ...installed
          .filter((i) => !builtinIds.has(i.manifest.id))
          .map((i) => ({ manifest: i.manifest, builtin: false })),
      ];
      const packs = manifests.map(({ manifest, builtin }) => {
        const report = scanSpecialistPack(manifest, { profileDir: dir, cwd: snap.cwd });
        const domainFile = manifest.agent.coreFiles
          .map((f) => f.name)
          .find((n) => !["IDENTITY.md", "SOUL.md", "USER.md", "MEMORY.md"].includes(n));
        return {
          id: manifest.id,
          version: manifest.version,
          name: manifest.name,
          icon: manifest.icon,
          tagline: manifest.tagline,
          builtin,
          installed: installedIds.has(manifest.id),
          domainFile: domainFile ?? null,
          verdict: report.verdict,
          tools: report.tools,
          suggestedProfile: manifest.agent.defaults?.suggestedProfile ?? manifest.id,
        };
      });
      return wrap(
        Response.json(
          { ok: true, packs },
          { headers: { "Cache-Control": "no-store" } },
        ),
      );
    }

    if (url.pathname === "/api/artifact" && req.method === "GET") {
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return wrap(Response.json({ error: "Unauthorized" }, { status: 401 }));
      }
      const name = url.searchParams.get("name")?.trim() ?? "";
      const artifact =
        name && typeof opts.bridge.readArtifact === "function"
          ? opts.bridge.readArtifact(name)
          : null;
      if (!artifact) {
        return wrap(Response.json({ ok: false, error: "Artifact not found" }, { status: 404 }));
      }
      return wrap(
        Response.json(
          { ok: true, artifact },
          { headers: { "Cache-Control": "no-store" } },
        ),
      );
    }

    if (url.pathname === "/api/artifact/download" && req.method === "GET") {
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return wrap(Response.json({ error: "Unauthorized" }, { status: 401 }));
      }
      const name = url.searchParams.get("name")?.trim() ?? "";
      const artifact =
        name && typeof opts.bridge.readArtifact === "function"
          ? opts.bridge.readArtifact(name)
          : null;
      if (!artifact) {
        return wrap(Response.json({ ok: false, error: "Artifact not found" }, { status: 404 }));
      }
      const safeName = artifact.name.replace(/[^\w.-]/g, "_");
      return wrap(
        new Response(artifact.content, {
          headers: {
            "Content-Type": "text/markdown; charset=utf-8",
            "Content-Disposition": `attachment; filename="${safeName}"`,
            "Cache-Control": "no-store",
          },
        }),
      );
    }

    if (url.pathname === "/api/file" && req.method === "GET") {
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return wrap(Response.json({ error: "Unauthorized" }, { status: 401 }));
      }
      const reqPath = url.searchParams.get("path")?.trim() ?? "";
      const snap = opts.bridge.getSnapshot();
      const resolved = resolveSafeOutboundFile(reqPath, {
        cwd: snap.cwd,
        sessionId: snap.sessionId,
      });
      if (!resolved.ok) {
        return wrap(
          Response.json(
            { ok: false, error: resolved.error },
            { status: resolved.error.startsWith("Blocked") ? 403 : 404 },
          ),
        );
      }
      const safeName = resolved.filename.replace(/[^\w.-]/g, "_");
      const wantInline =
        url.searchParams.get("inline") === "1" &&
        (resolved.mimeType === "image/png" ||
          resolved.mimeType === "image/jpeg" ||
          resolved.mimeType === "image/webp" ||
          resolved.mimeType === "image/gif");
      return wrap(
        new Response(new Uint8Array(resolved.bytes), {
          headers: {
            "Content-Type": resolved.mimeType,
            "Content-Disposition": `${wantInline ? "inline" : "attachment"}; filename="${safeName}"`,
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "no-store",
          },
        }),
      );
    }

    if (url.pathname === "/api/stage" && req.method === "GET") {
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return wrap(Response.json({ error: "Unauthorized" }, { status: 401 }));
      }
      const snap = opts.bridge.getSnapshot();
      const dir =
        typeof opts.bridge.getOnboardingDir === "function"
          ? opts.bridge.getOnboardingDir()
          : AEOLUS_DIR;
      const items = listStageItems({ dir: dir ?? AEOLUS_DIR, workspaceDir: snap.cwd });
      return wrap(
        Response.json(
          { ok: true, items },
          { headers: { "Cache-Control": "no-store" } },
        ),
      );
    }

    if (url.pathname.startsWith("/api/stage/") && req.method === "GET") {
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return wrap(Response.json({ error: "Unauthorized" }, { status: 401 }));
      }
      const stageId = decodeURIComponent(url.pathname.slice("/api/stage/".length)).trim();
      const snap = opts.bridge.getSnapshot();
      const dir =
        typeof opts.bridge.getOnboardingDir === "function"
          ? opts.bridge.getOnboardingDir()
          : AEOLUS_DIR;
      const res = readStageItemContent(stageId, { dir: dir ?? AEOLUS_DIR, workspaceDir: snap.cwd });
      if (!res.ok || !res.content || !res.mimeType) {
        return wrap(Response.json({ ok: false, error: res.error ?? "Not found" }, { status: 404 }));
      }
      return wrap(
        new Response(res.content, {
          headers: {
            "Content-Type": res.mimeType,
            "Content-Security-Policy": STAGE_SANDBOX_CSP,
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "no-referrer",
            "Cache-Control": "no-store",
          },
        }),
      );
    }

    if (url.pathname === "/api/sprite" && req.method === "GET") {
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return wrap(Response.json({ error: "Unauthorized" }, { status: 401 }));
      }
      const rawState = (url.searchParams.get("state") ?? "idle").trim().toLowerCase();
      if (!isSpriteActivityState(rawState)) {
        return wrap(Response.json({ ok: false, error: `Unknown sprite state: ${rawState}` }, { status: 400 }));
      }
      const snap = opts.bridge.getSnapshot();
      const dir =
        typeof opts.bridge.getOnboardingDir === "function"
          ? opts.bridge.getOnboardingDir()
          : AEOLUS_DIR;
      const asset = resolveSpriteAssetWithFallback(rawState, "idle", {
        profileDir: dir ?? AEOLUS_DIR,
        workspaceDir: snap.cwd,
      });
      if (!asset) {
        return wrap(Response.json({ ok: false, error: "No companion sprite pack installed." }, { status: 404 }));
      }
      try {
        const bytes = readFileSync(asset.path);
        return wrap(
          new Response(new Uint8Array(bytes), {
            headers: {
              "Content-Type": asset.mimeType,
              "X-Sprite-State": asset.state,
              "X-Content-Type-Options": "nosniff",
              "Cache-Control": "private, max-age=300",
            },
          }),
        );
      } catch {
        return wrap(Response.json({ ok: false, error: "Sprite asset unavailable." }, { status: 404 }));
      }
    }

    if (url.pathname === "/sw.js") {
      return wrap(
        new Response(MOBILE_SW_JS, {
          headers: {
            "Content-Type": "application/javascript; charset=utf-8",
            "Cache-Control": "no-cache",
          },
        }),
      );
    }

    // Inbound HMAC-SHA256 verified webhook triggers (`POST /api/webhook/:id`)
    if (url.pathname.startsWith("/api/webhook/") && req.method === "POST") {
      let triggerId = "";
      try {
        triggerId = decodeURIComponent(url.pathname.slice("/api/webhook/".length)).trim();
      } catch {
        return wrap(Response.json({ ok: false, error: "Malformed webhook ID" }, { status: 400 }));
      }
      const trigger = loadWebhookTriggers(opts.webhooksPath).find(
        (w) => w.enabled && w.id === triggerId,
      );
      if (!trigger) {
        return wrap(Response.json({ ok: false, error: "Unknown or disabled webhook" }, { status: 404 }));
      }
      return req
        .text()
        .then(async (rawBody) => {
          const sig =
            req.headers.get("x-hub-signature-256") ??
            req.headers.get("x-aeolus-signature-256");
          if (!verifyWebhookSignature(rawBody, sig, trigger.secret)) {
            return wrap(Response.json({ ok: false, error: "Invalid HMAC signature" }, { status: 401 }));
          }
          const eventName =
            req.headers.get("x-github-event") ??
            req.headers.get("x-aeolus-event") ??
            "webhook";
          const result = await executeWebhookTrigger(trigger, eventName, rawBody, {
            filePath: opts.webhooksPath,
            runner: opts.webhookRunner,
          });
          opts.onWebhookResult?.(result);
          return wrap(
            Response.json(
              { ok: result.ok, status: result.status, preview: result.outputPreview },
              { status: result.ok ? 200 : result.status === "paused_estop" ? 423 : 500 },
            ),
          );
        })
        .catch(() => wrap(Response.json({ ok: false, error: "Failed to read webhook body" }, { status: 400 })));
    }

    if (url.pathname === "/api/upload" && req.method === "POST") {
      if (!isAllowedRequestOrigin(req, url)) {
        return wrap(Response.json({ ok: false, error: "Forbidden origin" }, { status: 403 }));
      }
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return wrap(Response.json({ error: "Unauthorized" }, { status: 401 }));
      }
      return (async () => {
        let raw: unknown;
        try {
          raw = await req.json();
        } catch {
          return wrap(Response.json({ ok: false, error: "Invalid upload payload" }, { status: 400 }));
        }
        try {
          const body = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
          const mimeType = String(body.mimeType ?? "application/octet-stream").trim();
          const dataBase64 = String(body.dataBase64 ?? "").trim();
          const fileName = String(body.fileName ?? "upload.bin")
            .replace(/[^a-zA-Z0-9._-]/g, "_")
            .slice(0, 64);
          const promptText = String(body.prompt ?? "").trim();
          if (!dataBase64) {
            return wrap(Response.json({ ok: false, error: "Missing dataBase64" }, { status: 400 }));
          }
          const bytes = Buffer.from(dataBase64, "base64");
          if (bytes.byteLength === 0 || bytes.byteLength > 10 * 1024 * 1024) {
            return wrap(Response.json({ ok: false, error: "Upload must be between 1B and 10MB" }, { status: 413 }));
          }
          const dir = opts.inboundDir ?? join(AEOLUS_DIR, "inbound");
          mkdirSync(dir, { recursive: true });
          const savedPath = join(dir, `${Date.now()}-${randomBytes(3).toString("hex")}-${fileName}`);
          writeFileSync(savedPath, bytes);

          if (body.sendPrompt !== false) {
            const isImage = mimeType.startsWith("image/");
            const isAudio = mimeType.startsWith("audio/");
            const fallback = isAudio
              ? "Listen to this voice note from the operator and respond or act on it directly."
              : isImage
                ? "Inspect this uploaded image."
                : `Inspect uploaded file "${fileName}" saved at ${savedPath}.`;
            const text = `[Uploaded ${isAudio ? "voice note" : isImage ? "image" : "file"} saved at ${savedPath}]\n${promptText || fallback}`;
            const res = await opts.bridge.sendPrompt(text, {
              ...(isImage ? { images: [{ mimeType, data: dataBase64 }] } : {}),
              ...(isAudio ? { audio: [{ mimeType, data: dataBase64 }] } : {}),
            });
            return wrap(Response.json({ ok: res.ok, path: savedPath, message: res.error ?? "Uploaded & sent" }));
          }
          return wrap(Response.json({ ok: true, path: savedPath }));
        } catch (err) {
          return wrap(
            Response.json(
              { ok: false, error: err instanceof Error ? err.message : "Upload failed" },
              { status: 500 },
            ),
          );
        }
      })();
    }

    if (url.pathname === "/api/voice/speak" && req.method === "POST") {
      if (!isAllowedRequestOrigin(req, url)) {
        return wrap(Response.json({ ok: false, error: "Forbidden origin" }, { status: 403 }));
      }
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return wrap(Response.json({ error: "Unauthorized" }, { status: 401 }));
      }
      return (async () => {
        let rawBody: unknown;
        try {
          rawBody = await req.json();
        } catch {
          return wrap(Response.json({ ok: false, error: "Invalid voice payload" }, { status: 400 }));
        }
        try {
          const body = (rawBody && typeof rawBody === "object" ? rawBody : {}) as {
            text?: string;
            provider?: string;
            voiceId?: string;
          };
          const text = typeof body.text === "string" ? body.text.trim().slice(0, 4096) : "";
          if (!text) {
            return wrap(Response.json({ ok: false, error: "Missing text to speak" }, { status: 400 }));
          }
          const validProviders = new Set(["auto", "elevenlabs", "openai", "edge-tts", "local"]);
          const providerOverride =
            typeof body.provider === "string" && validProviders.has(body.provider.trim().toLowerCase())
              ? (body.provider.trim().toLowerCase() as VoiceProviderPreference)
              : undefined;
          const voiceIdOverride =
            typeof body.voiceId === "string" && body.voiceId.trim() ? body.voiceId.trim().slice(0, 128) : undefined;
          const dir =
            typeof opts.bridge.getOnboardingDir === "function"
              ? opts.bridge.getOnboardingDir()
              : AEOLUS_DIR;
          const synthFn = opts.synthesizeSpeechFn ?? synthesizeSpeech;
          const synth = await synthFn(text, { dir, providerOverride, voiceIdOverride });
          if (!synth.ok) {
            return wrap(Response.json({ ok: false, error: synth.error }, { status: 503 }));
          }
          return wrap(
            new Response(new Uint8Array(synth.audio), {
              status: 200,
              headers: {
                "Content-Type": synth.mimeType,
                "Cache-Control": "no-store",
                "X-Aeolus-Voice-Provider": synth.provider,
                "X-Aeolus-Voice-Id": synth.voiceId,
              },
            }),
          );
        } catch (err) {
          return wrap(
            Response.json(
              { ok: false, error: err instanceof Error ? err.message : "Voice synthesis failed" },
              { status: 500 },
            ),
          );
        }
      })();
    }

    if (url.pathname === "/api/action" && req.method === "POST") {
      if (!isAllowedRequestOrigin(req, url)) {
        return wrap(Response.json({ ok: false, error: "Forbidden origin" }, { status: 403 }));
      }
      const provided = extractRequestToken(req, url);
      if (!constantTimeTokenEqual(provided, opts.token)) {
        return wrap(Response.json({ error: "Unauthorized" }, { status: 401 }));
      }
      return (async () => {
        let body: unknown;
        try {
          body = await req.json();
        } catch {
          return wrap(Response.json({ ok: false, message: "Invalid JSON body" }, { status: 400 }));
        }
        try {
          const res = await dispatchRemoteAction(
            opts.bridge,
            (body && typeof body === "object" ? body : {}) as Record<string, unknown>,
            {
              toolHealthFetchImpl: opts.toolHealthFetchImpl,
              profile: opts.mcpActionOpts?.profile,
              fallbackToRoot: opts.mcpActionOpts?.fallbackToRoot,
              includeEnv: opts.mcpActionOpts?.includeEnv,
              env: opts.mcpActionOpts?.env,
            },
          );
          return wrap(
            Response.json(
              { ...res, snapshot: opts.bridge.getSnapshot() },
              { headers: { "Cache-Control": "no-store" } },
            ),
          );
        } catch (err) {
          return wrap(
            Response.json(
              { ok: false, message: err instanceof Error ? err.message : "Action failed" },
              { status: 500 },
            ),
          );
        }
      })();
    }

    return wrap(new Response("Not Found", { status: 404 }));
  };
}

/**
 * Serializes a BridgeEvent for PWA WebSocket delivery, converting `tool_call` events into
 * compact delta-only `tool_call_delta` frames so unchanged inputs/outputs are never resent.
 */
export function serializeBridgeEventForWs(event: BridgeEvent): string {
  if (event.type === "tool_call" && event.delta) {
    return JSON.stringify({
      type: "tool_call_delta",
      messageId: event.messageId,
      delta: event.delta,
    });
  }
  return JSON.stringify(event);
}

/**
 * Starts the zero-dependency Bun HTTP + WebSocket server for the iPhone Mobile Web Companion PWA.
 * Every API/WS call is gated with constant-time bearer token verification, Origin checks, and security headers.
 */
export function startMobileWebServer(opts: MobileWebServerOptions): MobileWebServerHandle {
  const hostname = opts.hostname ?? "0.0.0.0";
  const requestedPort = opts.port ?? 8787;
  const ticketStore = new WebTicketStore();
  const fetchHandler = createMobileWebFetchHandler({
    bridge: opts.bridge,
    token: opts.token,
    ticketStore,
    webhooksPath: opts.webhooksPath,
    onWebhookResult: opts.onWebhookResult,
    synthesizeSpeechFn: opts.synthesizeSpeechFn,
  });
  const sockets = new Set<ServerWebSocket<WsData>>();

  const unsubscribe = opts.bridge.subscribe((event: BridgeEvent) => {
    const serialized = serializeBridgeEventForWs(event);
    for (const ws of sockets) {
      try {
        ws.send(serialized);
      } catch {
        sockets.delete(ws);
      }
    }
  });

  const server = Bun.serve<WsData>({
    hostname,
    port: requestedPort,
    fetch(req, srv) {
      return fetchHandler(req, srv);
    },
    websocket: {
      open(ws) {
        sockets.add(ws);
        try {
          ws.send(JSON.stringify({ type: "snapshot", snapshot: opts.bridge.getSnapshot() }));
        } catch {
          sockets.delete(ws);
        }
      },
      async message(ws, raw) {
        const safeSend = (payload: Record<string, unknown>) => {
          try {
            ws.send(JSON.stringify(payload));
          } catch {
            sockets.delete(ws);
          }
        };
        try {
          const text = typeof raw === "string" ? raw : new TextDecoder().decode(raw);
          const parsed = JSON.parse(text) as Record<string, unknown>;
          const res = await dispatchRemoteAction(opts.bridge, parsed);
          if (res.message) {
            safeSend({
              type: "notice",
              level: res.ok ? "info" : "warning",
              message: res.message,
            });
          }
        } catch {
          safeSend({ type: "notice", level: "error", message: "Invalid message" });
        }
      },
      close(ws) {
        sockets.delete(ws);
      },
    },
  });

  const actualPort = server.port ?? requestedPort;
  const endpoints = detectNetworkEndpoints();
  const qp = `/?token=${encodeURIComponent(opts.token)}`;
  const localUrl = `http://127.0.0.1:${actualPort}${qp}`;
  const tailscaleUrl = endpoints.tailscaleIp
    ? `http://${endpoints.tailscaleIp}:${actualPort}${qp}`
    : null;
  const lanUrl = endpoints.lanIp ? `http://${endpoints.lanIp}:${actualPort}${qp}` : null;
  const preferredUrl =
    hostname !== "0.0.0.0" && hostname !== "127.0.0.1"
      ? `http://${hostname}:${actualPort}${qp}`
      : tailscaleUrl ?? lanUrl ?? localUrl;

  return {
    port: actualPort,
    hostname,
    localUrl,
    tailscaleUrl,
    lanUrl,
    preferredUrl,
    mintLoginUrl: (baseUrl: string, ttlMs = DEFAULT_TICKET_TTL_MS): string => {
      const cleanBase = baseUrl.replace(/\?.*$/, "").replace(/\/+$/, "");
      const ticket = ticketStore.mint(ttlMs);
      return `${cleanBase}/?ticket=${encodeURIComponent(ticket)}`;
    },
    stop: () => {
      unsubscribe();
      for (const ws of sockets) {
        try {
          ws.close(1000, "Server shutting down");
        } catch {
          // ignore
        }
      }
      sockets.clear();
      server.stop(true);
    },
  };
}
