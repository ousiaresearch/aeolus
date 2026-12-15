import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import type {
  AgentTypeDefaults,
  AgentTypeSpec,
  CoreFileSpec,
  SuggestedEffort,
  SuggestedGuardianMode,
} from "./agentTypes.js";
import {
  DEFAULT_AGENT_TYPE_ID,
  MAX_AGENT_CORE_FILES_TOTAL_BYTES,
  getAgentTypeSpec,
  resolveAgentTypeForDir,
} from "./agentTypes.js";
import { BUILTIN_STARTER_PACKS, getBuiltinStarterPack } from "./builtinPacks.js";
import { AEOLUS_DIR, loadTuiConfig, saveTuiConfig } from "./discovery.js";
import { staticScreenPermission } from "./guardian.js";
import { isPublicHttpUrl } from "./mcpToolsServer.js";
import { scanPromptSecurity } from "./memory.js";
import {
  readOnboardingState,
  startConversationalOnboarding,
} from "./onboarding.js";
import {
  addSchedule,
  isValidCronExpression,
  loadSchedules,
  type ScheduledAutomation,
} from "./orchestration.js";
import {
  loadProactivePresence,
  saveProactivePresence,
  seedProactivePresenceForAgent,
} from "./proactive.js";
import { BASE_AEOLUS_DIR } from "./profile.js";
import { redactSecretsWithCount, redactUnknownSecrets } from "./redact.js";
import { auditSkill } from "./skillsHygiene.js";
import { BUILTIN_TOOL_CONNECTORS, getToolSecret } from "./toolVault.js";
import {
  createDefaultVoiceConfig,
  loadVoiceConfig,
  saveVoiceConfig,
  type VoiceMode,
  type VoiceProviderPreference,
} from "./voice.js";
import { addWatchProbe, loadWatchProbes } from "./watchProbes.js";

/**
 * Shareable Specialist Packs (`src/store/packs.ts`).
 *
 * Supports:
 * - 7 curated first-party starter packs (builtinPacks.ts)
 * - Single-file JSON recipes (`*.aeolus-pack.json`)
 * - Rich folder & GitHub repo bundles (`pack.json` + `skills/` + `theme.json` + `*.eikon`)
 * - Zero-trust Pack Security Gate (`scanPromptSecurity` + `auditSkill` + `staticScreenPermission` + `isPublicHttpUrl` + secret check)
 * - Privacy-first `exportProfileAsPack` (strips USER.md, MEMORY.md, IDENTITY.md, secrets, and proactive state)
 */

export const SPECIALIST_PACK_SCHEMA_VERSION = 1;
export const PACKS_SUBDIR = "packs";
const MAX_PACK_JSON_BYTES = 512 * 1024; // 512 KB
const MAX_SKILL_BYTES = 32 * 1024; // 32 KB per skill
const MAX_EIKON_BYTES = 128 * 1024; // 128 KB per eikon
const MAX_SKILLS_PER_PACK = 12;
const MAX_WATCHES_PER_PACK = 10;
const MAX_SCHEDULES_PER_PACK = 10;
const REMOTE_FETCH_TIMEOUT_MS = 10_000;

export interface PackSkillAsset {
  name: string;
  content: string;
}

export interface PackWatchTemplate {
  name: string;
  kind: "http" | "cmd";
  target: string;
  intervalMinutes?: number;
  expectStatus?: number;
  expectSubstring?: string;
  alertOnChange?: boolean;
  urgent?: boolean;
  description?: string;
}

export interface PackScheduleTemplate {
  name: string;
  cron: string;
  prompt: string;
  effort?: ScheduledAutomation["effort"];
  description?: string;
}

export type PackSurface = "cli" | "tui" | "telegram" | "web";

export interface PackPresencePreset {
  enabled?: boolean;
  mode?: string;
  intervalMinutes?: number;
  quietStartHour?: number;
  quietEndHour?: number;
  minIdleMinutes?: number;
  maxPerDay?: number;
  maxConsecutiveUnanswered?: number;
  allowUrgentInQuietHours?: boolean;
  customGuidance?: string;
}

export interface PackVoicePreset {
  mode?: VoiceMode;
  provider?: VoiceProviderPreference;
  speed?: number;
  maxChars?: number;
  alsoSendText?: boolean;
}

export interface PackThemeAsset {
  id?: string;
  json?: Record<string, unknown>;
}

export interface PackEikonAsset {
  id: string;
  content: string;
}

export interface SpecialistPackManifest {
  schemaVersion: 1;
  id: string;
  version: string;
  name: string;
  icon: string;
  tagline: string;
  author?: string;
  tags?: string[];
  agent: {
    coreFiles: readonly CoreFileSpec[];
    bootstrapTemplate: string;
    defaults?: AgentTypeDefaults;
  };
  /** Optional starter SOUL.md reference (exported only with --include-soul; never auto-overwrites user's SOUL.md). */
  soulTemplate?: string;
  /** Optional BYO /tools connector aliases recommended (never required) for this specialist. */
  recommendedTools?: string[];
  presence?: PackPresencePreset;
  voice?: PackVoicePreset;
  skills?: PackSkillAsset[];
  /** Installed paused by default unless explicitly enabled. */
  watches?: PackWatchTemplate[];
  /** Installed paused by default unless explicitly enabled. */
  schedules?: PackScheduleTemplate[];
  theme?: PackThemeAsset;
  eikon?: PackEikonAsset;
}

export interface InstalledPackMetadata {
  id: string;
  version: string;
  installedAt: string;
  source: string;
  sha256: string;
  securityVerdict: PackSecurityVerdict;
}

export interface LoadedPackResult {
  manifest: SpecialistPackManifest;
  source: string;
  origin: "builtin" | "installed" | "file" | "dir" | "remote";
  sha256: string;
}

export type PackFindingSeverity = "critical" | "high" | "medium" | "low";
export type PackSecurityVerdict = "clean" | "warn" | "blocked";

export interface PackSecurityFinding {
  severity: PackFindingSeverity;
  area: string;
  message: string;
}

export interface PackToolReadiness {
  alias: string;
  label: string;
  configured: boolean;
  source?: string;
}

export interface PackSecurityReport {
  verdict: PackSecurityVerdict;
  findings: PackSecurityFinding[];
  tools: PackToolReadiness[];
  summary: {
    skillsCount: number;
    watchesCount: number;
    schedulesCount: number;
    hasTheme: boolean;
    hasEikon: boolean;
    hasSoulTemplate: boolean;
  };
}

export interface PackDirOptions {
  /** Shared root directory for installed packs (defaults to BASE_AEOLUS_DIR). */
  baseDir?: string;
  /** Active profile directory for tool vault / apply / export (defaults to AEOLUS_DIR). */
  profileDir?: string;
  /** Workspace cwd for watch screening / schedule cwd. */
  cwd?: string;
  /** Injectable fetch for tests. */
  fetchFn?: typeof fetch;
}

const SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,31}$/;
const ASSET_SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,47}$/;
const VALID_EFFORTS = new Set<SuggestedEffort>(["low", "medium", "high", "xhigh"]);
const VALID_SCHEDULE_EFFORTS = new Set<ScheduledAutomation["effort"]>(["none", "low", "medium", "high"]);
const VALID_GUARDIANS = new Set<SuggestedGuardianMode>(["off", "advisory", "smart"]);
const VALID_VOICE_MODES = new Set<VoiceMode>(["off", "mirror", "always", "checkins"]);
const VALID_VOICE_PROVIDERS = new Set<VoiceProviderPreference>([
  "auto",
  "elevenlabs",
  "openai",
  "edge",
  "local",
]);

export function getPacksRootDir(baseDir = BASE_AEOLUS_DIR): string {
  return join(baseDir, PACKS_SUBDIR);
}

export function getInstalledPackDir(packId: string, baseDir = BASE_AEOLUS_DIR): string {
  const clean = packId.trim().toLowerCase();
  if (!SLUG_RE.test(clean) || clean === DEFAULT_AGENT_TYPE_ID) {
    throw new Error(`Invalid pack id "${packId}"`);
  }
  return join(getPacksRootDir(baseDir), clean);
}

export function computePackSha256(manifest: SpecialistPackManifest): string {
  return createHash("sha256").update(JSON.stringify(manifest), "utf8").digest("hex");
}

function writeFileAtomic(filePath: string, content: string, mode = 0o600): void {
  mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  writeFileSync(tmp, content, { encoding: "utf8", mode });
  renameSync(tmp, filePath);
}

function isSafeRelativeAssetPath(relPath: string): boolean {
  const trimmed = relPath.trim();
  if (!trimmed || isAbsolute(trimmed) || trimmed.includes("\\") || trimmed.includes("\0")) {
    return false;
  }
  const parts = trimmed.split("/");
  return parts.every((p) => p.length > 0 && p !== "." && p !== "..");
}

function isPathConfinedToDir(targetPath: string, rootRealDir: string): boolean {
  try {
    const resolved = realpathSync(targetPath);
    const rel = relative(rootRealDir, resolved);
    return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
  } catch {
    return false;
  }
}

/**
 * Validates and normalizes an unknown JSON payload into a strict SpecialistPackManifest.
 */
export function parseSpecialistPackManifest(
  raw: unknown,
  fallbackId?: string,
): { ok: true; manifest: SpecialistPackManifest } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Pack manifest must be a JSON object." };
  }
  const obj = raw as Record<string, unknown>;
  const schemaVersion = obj.schemaVersion ?? 1;
  if (schemaVersion !== 1) {
    return { ok: false, error: `Unsupported pack schemaVersion "${String(schemaVersion)}" (expected 1).` };
  }

  const rawId = typeof obj.id === "string" ? obj.id : fallbackId ?? "";
  const id = rawId.trim().toLowerCase();
  if (!id || id === DEFAULT_AGENT_TYPE_ID || !SLUG_RE.test(id)) {
    return {
      ok: false,
      error: `Invalid pack id "${rawId}". Use lowercase letters, digits, '.', '_', or '-' (cannot be "default").`,
    };
  }

  const version =
    typeof obj.version === "string" && obj.version.trim()
      ? obj.version.trim().slice(0, 32)
      : "1.0.0";
  const name =
    typeof obj.name === "string" && obj.name.trim()
      ? obj.name.trim().slice(0, 64)
      : typeof obj.label === "string" && obj.label.trim()
        ? obj.label.trim().slice(0, 64)
        : id;
  const icon =
    typeof obj.icon === "string" && obj.icon.trim() ? obj.icon.trim().slice(0, 8) : "◈";
  const tagline =
    typeof obj.tagline === "string" && obj.tagline.trim()
      ? obj.tagline.trim().slice(0, 200)
      : typeof obj.description === "string" && obj.description.trim()
        ? obj.description.trim().slice(0, 200)
        : `Specialist pack (${id})`;
  const author =
    typeof obj.author === "string" && obj.author.trim()
      ? obj.author.trim().slice(0, 64)
      : undefined;
  const tags = Array.isArray(obj.tags)
    ? obj.tags
        .filter((t): t is string => typeof t === "string" && t.trim().length > 0)
        .map((t) => t.trim().toLowerCase().slice(0, 32))
        .slice(0, 10)
    : undefined;

  const agentRaw =
    obj.agent && typeof obj.agent === "object" && !Array.isArray(obj.agent)
      ? (obj.agent as Record<string, unknown>)
      : obj;

  const rawCore = Array.isArray(agentRaw.coreFiles) ? agentRaw.coreFiles : [];
  if (rawCore.length === 0) {
    return { ok: false, error: "Pack manifest must declare at least one entry in agent.coreFiles." };
  }
  const coreFiles: CoreFileSpec[] = [];
  const seenFiles = new Set<string>();
  let totalCoreBytes = 0;

  for (const item of rawCore) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const f = item as Record<string, unknown>;
    const rawName = typeof f.name === "string" ? f.name.trim() : "";
    const cleanBase = basename(rawName);
    if (
      !cleanBase ||
      cleanBase !== rawName ||
      rawName.includes("..") ||
      rawName.includes("/") ||
      rawName.includes("\\") ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]{0,47}\.md$/i.test(cleanBase)
    ) {
      return { ok: false, error: `Invalid coreFile filename "${rawName}".` };
    }
    const lower = cleanBase.toLowerCase();
    if (seenFiles.has(lower)) continue;
    const reqMax =
      typeof f.maxBytes === "number" && Number.isFinite(f.maxBytes) ? Math.floor(f.maxBytes) : 1536;
    const maxBytes = Math.max(128, Math.min(3072, reqMax));
    if (totalCoreBytes + maxBytes > MAX_AGENT_CORE_FILES_TOTAL_BYTES) {
      return {
        ok: false,
        error: `Pack coreFiles exceed total byte budget (${MAX_AGENT_CORE_FILES_TOTAL_BYTES}B).`,
      };
    }
    seenFiles.add(lower);
    totalCoreBytes += maxBytes;
    coreFiles.push({
      name: cleanBase,
      maxBytes,
      identityMarker: f.identityMarker !== false,
      recommendedForHatch: f.recommendedForHatch !== false,
      description:
        typeof f.description === "string" && f.description.trim()
          ? f.description.trim().slice(0, 140)
          : `Core file ${cleanBase}`,
    });
  }

  if (coreFiles.length === 0) {
    return { ok: false, error: "Pack agent.coreFiles has no valid markdown entries." };
  }

  const bootstrapTemplate =
    typeof agentRaw.bootstrapTemplate === "string" && agentRaw.bootstrapTemplate.trim()
      ? agentRaw.bootstrapTemplate.trim()
      : "";
  if (!bootstrapTemplate) {
    return { ok: false, error: "Pack manifest must include a non-empty agent.bootstrapTemplate." };
  }
  if (Buffer.byteLength(bootstrapTemplate, "utf8") > 12_000) {
    return { ok: false, error: "Pack agent.bootstrapTemplate exceeds 12 KB limit." };
  }

  let defaults: AgentTypeDefaults | undefined;
  if (agentRaw.defaults && typeof agentRaw.defaults === "object" && !Array.isArray(agentRaw.defaults)) {
    const d = agentRaw.defaults as Record<string, unknown>;
    const parsedDefaults: AgentTypeDefaults = {};
    if (typeof d.effort === "string" && VALID_EFFORTS.has(d.effort as SuggestedEffort)) {
      parsedDefaults.effort = d.effort as SuggestedEffort;
    }
    if (typeof d.guardianMode === "string" && VALID_GUARDIANS.has(d.guardianMode as SuggestedGuardianMode)) {
      parsedDefaults.guardianMode = d.guardianMode as SuggestedGuardianMode;
    }
    if (typeof d.suggestedProfile === "string" && SLUG_RE.test(d.suggestedProfile.trim().toLowerCase())) {
      parsedDefaults.suggestedProfile = d.suggestedProfile.trim().toLowerCase();
    }
    if (typeof d.proactiveCheckIns === "boolean") {
      parsedDefaults.proactiveCheckIns = d.proactiveCheckIns;
    }
    if (typeof d.note === "string" && d.note.trim()) {
      parsedDefaults.note = d.note.trim().slice(0, 160);
    }
    if (Object.keys(parsedDefaults).length > 0) {
      defaults = parsedDefaults;
    }
  }

  const soulTemplate =
    typeof obj.soulTemplate === "string" && obj.soulTemplate.trim()
      ? obj.soulTemplate.trim().slice(0, 4096)
      : undefined;

  const recommendedTools = Array.isArray(obj.recommendedTools)
    ? Array.from(
        new Set(
          obj.recommendedTools
            .filter((t): t is string => typeof t === "string" && t.trim().length > 0)
            .map((t) => t.trim().toLowerCase().slice(0, 32)),
        ),
      ).slice(0, 12)
    : undefined;

  let presence: PackPresencePreset | undefined;
  if (obj.presence && typeof obj.presence === "object" && !Array.isArray(obj.presence)) {
    const p = obj.presence as Record<string, unknown>;
    const parsed: PackPresencePreset = {};
    if (typeof p.enabled === "boolean") parsed.enabled = p.enabled;
    if (typeof p.mode === "string" && SLUG_RE.test(p.mode.trim().toLowerCase())) {
      parsed.mode = p.mode.trim().toLowerCase();
    }
    if (typeof p.intervalMinutes === "number" && Number.isFinite(p.intervalMinutes)) {
      parsed.intervalMinutes = Math.max(15, Math.min(1440, Math.round(p.intervalMinutes)));
    }
    if (typeof p.quietStartHour === "number" && Number.isFinite(p.quietStartHour)) {
      parsed.quietStartHour = Math.max(0, Math.min(23, Math.round(p.quietStartHour)));
    }
    if (typeof p.quietEndHour === "number" && Number.isFinite(p.quietEndHour)) {
      parsed.quietEndHour = Math.max(0, Math.min(23, Math.round(p.quietEndHour)));
    }
    if (typeof p.minIdleMinutes === "number" && Number.isFinite(p.minIdleMinutes)) {
      parsed.minIdleMinutes = Math.max(15, Math.min(1440, Math.round(p.minIdleMinutes)));
    }
    if (typeof p.maxPerDay === "number" && Number.isFinite(p.maxPerDay)) {
      parsed.maxPerDay = Math.max(1, Math.min(24, Math.round(p.maxPerDay)));
    }
    if (typeof p.maxConsecutiveUnanswered === "number" && Number.isFinite(p.maxConsecutiveUnanswered)) {
      parsed.maxConsecutiveUnanswered = Math.max(0, Math.min(10, Math.round(p.maxConsecutiveUnanswered)));
    }
    if (typeof p.allowUrgentInQuietHours === "boolean") {
      parsed.allowUrgentInQuietHours = p.allowUrgentInQuietHours;
    }
    if (typeof p.customGuidance === "string" && p.customGuidance.trim()) {
      parsed.customGuidance = p.customGuidance.trim().slice(0, 400);
    }
    if (Object.keys(parsed).length > 0) presence = parsed;
  }

  let voice: PackVoicePreset | undefined;
  if (obj.voice && typeof obj.voice === "object" && !Array.isArray(obj.voice)) {
    const v = obj.voice as Record<string, unknown>;
    const parsed: PackVoicePreset = {};
    if (typeof v.mode === "string" && VALID_VOICE_MODES.has(v.mode as VoiceMode)) {
      parsed.mode = v.mode as VoiceMode;
    }
    if (typeof v.provider === "string" && VALID_VOICE_PROVIDERS.has(v.provider as VoiceProviderPreference)) {
      parsed.provider = v.provider as VoiceProviderPreference;
    }
    if (typeof v.speed === "number" && Number.isFinite(v.speed)) {
      parsed.speed = Math.max(0.75, Math.min(1.5, Number(v.speed.toFixed(2))));
    }
    if (typeof v.maxChars === "number" && Number.isFinite(v.maxChars)) {
      parsed.maxChars = Math.max(120, Math.min(2500, Math.round(v.maxChars)));
    }
    if (typeof v.alsoSendText === "boolean") parsed.alsoSendText = v.alsoSendText;
    if (Object.keys(parsed).length > 0) voice = parsed;
  }

  let skills: PackSkillAsset[] | undefined;
  if (Array.isArray(obj.skills)) {
    const parsedSkills: PackSkillAsset[] = [];
    const seenSkills = new Set<string>();
    for (const s of obj.skills.slice(0, MAX_SKILLS_PER_PACK)) {
      if (!s || typeof s !== "object" || Array.isArray(s)) continue;
      const item = s as Record<string, unknown>;
      const sName = typeof item.name === "string" ? item.name.trim().toLowerCase() : "";
      const content = typeof item.content === "string" ? item.content : "";
      if (!ASSET_SLUG_RE.test(sName)) {
        return { ok: false, error: `Invalid skill slug "${sName}" in pack.` };
      }
      if (!content.trim() || Buffer.byteLength(content, "utf8") > MAX_SKILL_BYTES) {
        return { ok: false, error: `Skill "${sName}" is empty or exceeds ${MAX_SKILL_BYTES}B limit.` };
      }
      if (seenSkills.has(sName)) continue;
      seenSkills.add(sName);
      parsedSkills.push({ name: sName, content });
    }
    if (parsedSkills.length > 0) skills = parsedSkills;
  }

  let watches: PackWatchTemplate[] | undefined;
  if (Array.isArray(obj.watches)) {
    const parsedWatches: PackWatchTemplate[] = [];
    for (const w of obj.watches.slice(0, MAX_WATCHES_PER_PACK)) {
      if (!w || typeof w !== "object" || Array.isArray(w)) continue;
      const item = w as Record<string, unknown>;
      const wName = typeof item.name === "string" ? item.name.trim().slice(0, 40) : "";
      const kind = item.kind === "http" || item.kind === "cmd" ? item.kind : null;
      const target = typeof item.target === "string" ? item.target.trim() : "";
      if (!wName || !kind || !target) {
        return { ok: false, error: `Invalid watch probe template "${wName || "(unnamed)"}".` };
      }
      parsedWatches.push({
        name: wName,
        kind,
        target,
        ...(typeof item.intervalMinutes === "number" && Number.isFinite(item.intervalMinutes)
          ? { intervalMinutes: Math.max(1, Math.min(1440, Math.round(item.intervalMinutes))) }
          : {}),
        ...(typeof item.expectStatus === "number" && Number.isFinite(item.expectStatus)
          ? { expectStatus: Math.round(item.expectStatus) }
          : {}),
        ...(typeof item.expectSubstring === "string" && item.expectSubstring.trim()
          ? { expectSubstring: item.expectSubstring.slice(0, 120) }
          : {}),
        ...(typeof item.alertOnChange === "boolean" ? { alertOnChange: item.alertOnChange } : {}),
        ...(typeof item.urgent === "boolean" ? { urgent: item.urgent } : {}),
        ...(typeof item.description === "string" && item.description.trim()
          ? { description: item.description.trim().slice(0, 160) }
          : {}),
      });
    }
    if (parsedWatches.length > 0) watches = parsedWatches;
  }

  let schedules: PackScheduleTemplate[] | undefined;
  if (Array.isArray(obj.schedules)) {
    const parsedSchedules: PackScheduleTemplate[] = [];
    for (const sc of obj.schedules.slice(0, MAX_SCHEDULES_PER_PACK)) {
      if (!sc || typeof sc !== "object" || Array.isArray(sc)) continue;
      const item = sc as Record<string, unknown>;
      const sName = typeof item.name === "string" ? item.name.trim().slice(0, 48) : "";
      const cron = typeof item.cron === "string" ? item.cron.trim() : "";
      const prompt = typeof item.prompt === "string" ? item.prompt.trim() : "";
      if (!sName || !cron || !prompt) {
        return { ok: false, error: `Invalid schedule template "${sName || "(unnamed)"}".` };
      }
      if (!isValidCronExpression(cron)) {
        return { ok: false, error: `Invalid 5-field cron expression "${cron}" in schedule "${sName}".` };
      }
      parsedSchedules.push({
        name: sName,
        cron,
        prompt: prompt.slice(0, 2000),
        ...(typeof item.effort === "string" &&
        VALID_SCHEDULE_EFFORTS.has(item.effort as ScheduledAutomation["effort"])
          ? { effort: item.effort as ScheduledAutomation["effort"] }
          : {}),
        ...(typeof item.description === "string" && item.description.trim()
          ? { description: item.description.trim().slice(0, 160) }
          : {}),
      });
    }
    if (parsedSchedules.length > 0) schedules = parsedSchedules;
  }

  let theme: PackThemeAsset | undefined;
  if (obj.theme && typeof obj.theme === "object" && !Array.isArray(obj.theme)) {
    const t = obj.theme as Record<string, unknown>;
    const tId = typeof t.id === "string" && ASSET_SLUG_RE.test(t.id.trim().toLowerCase())
      ? t.id.trim().toLowerCase()
      : undefined;
    const tJson =
      t.json && typeof t.json === "object" && !Array.isArray(t.json)
        ? (t.json as Record<string, unknown>)
        : undefined;
    if (tId || tJson) theme = { ...(tId ? { id: tId } : {}), ...(tJson ? { json: tJson } : {}) };
  } else if (typeof obj.theme === "string" && ASSET_SLUG_RE.test(obj.theme.trim().toLowerCase())) {
    theme = { id: obj.theme.trim().toLowerCase() };
  }

  let eikon: PackEikonAsset | undefined;
  if (obj.eikon && typeof obj.eikon === "object" && !Array.isArray(obj.eikon)) {
    const e = obj.eikon as Record<string, unknown>;
    const eId = typeof e.id === "string" ? e.id.trim().toLowerCase() : "";
    const content = typeof e.content === "string" ? e.content : "";
    if (!ASSET_SLUG_RE.test(eId) || !content.trim() || Buffer.byteLength(content, "utf8") > MAX_EIKON_BYTES) {
      return { ok: false, error: `Invalid eikon asset "${eId}".` };
    }
    eikon = { id: eId, content };
  }

  const manifest: SpecialistPackManifest = {
    schemaVersion: 1,
    id,
    version,
    name,
    icon,
    tagline,
    ...(author ? { author } : {}),
    ...(tags && tags.length > 0 ? { tags } : {}),
    agent: {
      coreFiles,
      bootstrapTemplate,
      ...(defaults ? { defaults } : {}),
    },
    ...(soulTemplate ? { soulTemplate } : {}),
    ...(recommendedTools && recommendedTools.length > 0 ? { recommendedTools } : {}),
    ...(presence ? { presence } : {}),
    ...(voice ? { voice } : {}),
    ...(skills ? { skills } : {}),
    ...(watches ? { watches } : {}),
    ...(schedules ? { schedules } : {}),
    ...(theme ? { theme } : {}),
    ...(eikon ? { eikon } : {}),
  };

  return { ok: true, manifest };
}

/**
 * Converts a SpecialistPackManifest into an AgentTypeSpec compatible with `agentTypes.ts`.
 */
export function packManifestToAgentTypeSpec(manifest: SpecialistPackManifest): AgentTypeSpec {
  return {
    id: manifest.id,
    icon: manifest.icon,
    label: manifest.name,
    description: manifest.tagline,
    coreFiles: manifest.agent.coreFiles,
    bootstrapTemplate: manifest.agent.bootstrapTemplate,
    ...(manifest.agent.defaults ? { defaults: manifest.agent.defaults } : {}),
    builtIn: false,
  };
}

/**
 * Parses GitHub shorthand (`owner/repo`, `owner/repo@ref`, `github:owner/repo/subpath`,
 * or `https://github.com/owner/repo[/tree/<ref>[/<subpath>]]`) into a raw.githubusercontent.com base URL.
 */
export function parseGitHubPackSource(
  source: string,
): { owner: string; repo: string; ref?: string; subpath?: string } | null {
  const trimmed = source.trim();
  const ghUrl = trimmed.match(
    /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:\/(?:tree|blob)\/([A-Za-z0-9_.-]+)(?:\/(.+))?)?\/?$/,
  );
  if (ghUrl) {
    return {
      owner: ghUrl[1]!,
      repo: ghUrl[2]!,
      ...(ghUrl[3] ? { ref: ghUrl[3] } : {}),
      ...(ghUrl[4] ? { subpath: ghUrl[4].replace(/\/+$/, "") } : {}),
    };
  }

  const prefixed = trimmed.startsWith("github:") ? trimmed.slice("github:".length) : trimmed;
  if (prefixed.includes("://") || prefixed.startsWith(".") || prefixed.startsWith("/") || prefixed.startsWith("~")) {
    return null;
  }
  const shortMatch = prefixed.match(
    /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)(?:@([A-Za-z0-9_.-]+))?(?:\/(.+))?$/,
  );
  if (!shortMatch) return null;
  const [, owner, repo, ref, subpath] = shortMatch;
  // Avoid mistaking local relative paths like `packs/my-pack.json` for GitHub owner/repo when local path exists
  if (repo!.endsWith(".json")) return null;
  return {
    owner: owner!,
    repo: repo!,
    ...(ref ? { ref } : {}),
    ...(subpath ? { subpath: subpath.replace(/\/+$/, "") } : {}),
  };
}

async function fetchTextBounded(
  url: string,
  maxBytes: number,
  fetchFn: typeof fetch = fetch,
): Promise<{ ok: true; text: string } | { ok: false; status?: number; error: string }> {
  const pubCheck = isPublicHttpUrl(url);
  if (!pubCheck.ok) {
    return { ok: false, error: `Refused remote URL: ${pubCheck.reason}` };
  }
  if (pubCheck.url.protocol !== "https:") {
    return { ok: false, error: "Remote specialist packs must use HTTPS." };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REMOTE_FETCH_TIMEOUT_MS);
  try {
    const res = await fetchFn(pubCheck.url.toString(), {
      method: "GET",
      headers: { Accept: "application/json, text/plain;q=0.9, */*;q=0.1", "User-Agent": "aeolus-pack-loader/1" },
      signal: controller.signal,
    });
    if (!res.ok) {
      return { ok: false, status: res.status, error: `HTTP ${res.status} fetching ${pubCheck.url.toString()}` };
    }
    const contentLen = Number(res.headers.get("content-length") ?? "0");
    if (Number.isFinite(contentLen) && contentLen > maxBytes) {
      return { ok: false, error: `Remote asset exceeds ${maxBytes} byte size limit.` };
    }
    const text = await res.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      return { ok: false, error: `Remote asset exceeds ${maxBytes} byte size limit.` };
    }
    return { ok: true, text };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `Failed to fetch ${pubCheck.url.toString()}: ${msg}` };
  } finally {
    clearTimeout(timer);
  }
}

function loadPackFromLocalDir(dirPath: string): { ok: true; loaded: LoadedPackResult } | { ok: false; error: string } {
  const rootReal = realpathSync(dirPath);
  const candidates = ["pack.json", "aeolus-pack.json"];
  const manifestFile = candidates.map((c) => join(rootReal, c)).find((p) => existsSync(p));
  if (!manifestFile) {
    return { ok: false, error: `No pack.json or aeolus-pack.json found in "${dirPath}".` };
  }
  if (!isPathConfinedToDir(manifestFile, rootReal)) {
    return { ok: false, error: "Pack manifest symlink escapes pack directory." };
  }
  const st = statSync(manifestFile);
  if (st.size > MAX_PACK_JSON_BYTES) {
    return { ok: false, error: `Pack manifest exceeds ${MAX_PACK_JSON_BYTES}B limit.` };
  }

  let rawObj: Record<string, unknown>;
  try {
    const parsed = JSON.parse(readFileSync(manifestFile, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, error: "pack.json must be a JSON object." };
    }
    rawObj = { ...(parsed as Record<string, unknown>) };
  } catch (err) {
    return { ok: false, error: `Invalid JSON in ${basename(manifestFile)}: ${err instanceof Error ? err.message : String(err)}` };
  }

  // Auto-merge local skills/<name>/SKILL.md files inside pack folder
  const skillsDir = join(rootReal, "skills");
  if (existsSync(skillsDir) && isPathConfinedToDir(skillsDir, rootReal)) {
    const existingSkills = Array.isArray(rawObj.skills) ? [...(rawObj.skills as unknown[])] : [];
    const seen = new Set(
      existingSkills
        .map((s) => (s && typeof s === "object" ? String((s as Record<string, unknown>).name ?? "").toLowerCase() : ""))
        .filter(Boolean),
    );
    try {
      for (const entry of readdirSync(skillsDir).sort()) {
        if (existingSkills.length >= MAX_SKILLS_PER_PACK) break;
        const skillSub = join(skillsDir, entry);
        if (!isPathConfinedToDir(skillSub, rootReal)) {
          return { ok: false, error: `Skill path "${entry}" escapes pack directory.` };
        }
        const skillMd = join(skillSub, "SKILL.md");
        if (!existsSync(skillMd) || !isPathConfinedToDir(skillMd, rootReal)) continue;
        const skStat = statSync(skillMd);
        if (skStat.size > MAX_SKILL_BYTES) {
          return { ok: false, error: `Skill "${entry}/SKILL.md" exceeds ${MAX_SKILL_BYTES}B limit.` };
        }
        const slug = entry.toLowerCase();
        if (seen.has(slug)) continue;
        seen.add(slug);
        existingSkills.push({ name: slug, content: readFileSync(skillMd, "utf8") });
      }
    } catch {
      // ignore unreadable skills subdir
    }
    if (existingSkills.length > 0) rawObj.skills = existingSkills;
  }

  // Auto-load theme.json if present and not inline
  const themePath = join(rootReal, "theme.json");
  if (!rawObj.theme && existsSync(themePath) && isPathConfinedToDir(themePath, rootReal)) {
    try {
      const themeStat = statSync(themePath);
      if (themeStat.size <= 64 * 1024) {
        const themeJson = JSON.parse(readFileSync(themePath, "utf8")) as Record<string, unknown>;
        const tId = typeof themeJson.id === "string" ? themeJson.id : basename(rootReal);
        rawObj.theme = { id: tId, json: themeJson };
      }
    } catch {
      return { ok: false, error: "Invalid JSON in pack theme.json." };
    }
  }

  // Auto-load first *.eikon in pack root or eikons/ if not inline
  if (!rawObj.eikon) {
    const eikonDirs = [rootReal, join(rootReal, "eikons")];
    for (const d of eikonDirs) {
      if (!existsSync(d)) continue;
      if (d !== rootReal && !isPathConfinedToDir(d, rootReal)) {
        return { ok: false, error: "eikons/ symlink escapes pack directory." };
      }
      const match = readdirSync(d).sort().find((f) => f.endsWith(".eikon"));
      if (match) {
        const full = join(d, match);
        if (!isPathConfinedToDir(full, rootReal)) {
          return { ok: false, error: `Eikon "${match}" escapes pack directory.` };
        }
        if (statSync(full).size > MAX_EIKON_BYTES) {
          return { ok: false, error: `Eikon "${match}" exceeds ${MAX_EIKON_BYTES}B limit.` };
        }
        rawObj.eikon = {
          id: basename(match, ".eikon").toLowerCase(),
          content: readFileSync(full, "utf8"),
        };
        break;
      }
    }
  }

  const parsed = parseSpecialistPackManifest(rawObj, basename(rootReal));
  if (!parsed.ok) return parsed;
  return {
    ok: true,
    loaded: {
      manifest: parsed.manifest,
      source: dirPath,
      origin: "dir",
      sha256: computePackSha256(parsed.manifest),
    },
  };
}

/**
 * Loads a Specialist Pack from any supported source:
 * 1. Installed pack id (`~/.gemini/aeolus/packs/<id>/pack.json`)
 * 2. Built-in curated starter pack id (`chief-of-staff`, `game-playtester`, etc.)
 * 3. Local file (`*.aeolus-pack.json` or `.json`)
 * 4. Local directory bundle (`pack.json` + optional `skills/`, `theme.json`, `*.eikon`)
 * 5. Remote HTTPS JSON URL or GitHub repo (`owner/repo`, `github:owner/repo`, `https://github.com/...`)
 */
export async function loadSpecialistPackSource(
  source: string,
  opts?: PackDirOptions,
): Promise<{ ok: true; loaded: LoadedPackResult } | { ok: false; error: string }> {
  const trimmed = source.trim();
  if (!trimmed) {
    return { ok: false, error: "Specify a pack id, local file/folder path, or HTTPS/GitHub URL." };
  }

  const baseDir = opts?.baseDir ?? BASE_AEOLUS_DIR;
  const fetchFn = opts?.fetchFn ?? fetch;

  // 1. Check installed packs by id (if plain slug)
  if (SLUG_RE.test(trimmed.toLowerCase())) {
    const id = trimmed.toLowerCase();
    const installedPath = join(getPacksRootDir(baseDir), id, "pack.json");
    if (existsSync(installedPath)) {
      try {
        const raw = JSON.parse(readFileSync(installedPath, "utf8"));
        const parsed = parseSpecialistPackManifest(raw, id);
        if (parsed.ok) {
          return {
            ok: true,
            loaded: {
              manifest: parsed.manifest,
              source: installedPath,
              origin: "installed",
              sha256: computePackSha256(parsed.manifest),
            },
          };
        }
      } catch {
        // fall through to built-in check
      }
    }
    const builtin = getBuiltinStarterPack(id);
    if (builtin) {
      return {
        ok: true,
        loaded: {
          manifest: builtin,
          source: `builtin:${builtin.id}`,
          origin: "builtin",
          sha256: computePackSha256(builtin),
        },
      };
    }
  }

  // 2. Check local file or directory path
  const resolvedLocal = resolve(opts?.cwd ?? process.cwd(), trimmed);
  if (existsSync(resolvedLocal)) {
    const st = lstatSync(resolvedLocal);
    if (st.isDirectory()) {
      return loadPackFromLocalDir(resolvedLocal);
    }
    if (st.isFile() || st.isSymbolicLink()) {
      const realSt = statSync(resolvedLocal);
      if (realSt.isDirectory()) {
        return loadPackFromLocalDir(resolvedLocal);
      }
      if (realSt.size > MAX_PACK_JSON_BYTES) {
        return { ok: false, error: `Pack file exceeds ${MAX_PACK_JSON_BYTES}B limit.` };
      }
      try {
        const raw = JSON.parse(readFileSync(resolvedLocal, "utf8"));
        const fallbackId = basename(resolvedLocal)
          .replace(/\.aeolus-pack\.json$/i, "")
          .replace(/\.json$/i, "");
        const parsed = parseSpecialistPackManifest(raw, fallbackId);
        if (!parsed.ok) return parsed;
        return {
          ok: true,
          loaded: {
            manifest: parsed.manifest,
            source: resolvedLocal,
            origin: "file",
            sha256: computePackSha256(parsed.manifest),
          },
        };
      } catch (err) {
        return {
          ok: false,
          error: `Failed to parse pack file "${trimmed}": ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }
  }

  // 3. GitHub repo shorthand / URL
  const gh = parseGitHubPackSource(trimmed);
  if (gh) {
    const refs = gh.ref ? [gh.ref] : ["main", "master"];
    const baseSub = gh.subpath ? `${gh.subpath}/` : "";
    let lastErr = "Not found";

    // If subpath directly points to a .json file, fetch it directly
    if (gh.subpath && extname(gh.subpath).toLowerCase() === ".json") {
      for (const ref of refs) {
        const rawUrl = `https://raw.githubusercontent.com/${gh.owner}/${gh.repo}/${ref}/${gh.subpath}`;
        const fetched = await fetchTextBounded(rawUrl, MAX_PACK_JSON_BYTES, fetchFn);
        if (!fetched.ok) {
          lastErr = fetched.error;
          continue;
        }
        try {
          const parsed = parseSpecialistPackManifest(JSON.parse(fetched.text), gh.repo);
          if (!parsed.ok) return parsed;
          return {
            ok: true,
            loaded: {
              manifest: parsed.manifest,
              source: rawUrl,
              origin: "remote",
              sha256: computePackSha256(parsed.manifest),
            },
          };
        } catch (err) {
          return { ok: false, error: `Invalid JSON at ${rawUrl}: ${err instanceof Error ? err.message : String(err)}` };
        }
      }
      return { ok: false, error: `Could not fetch pack from GitHub (${lastErr}).` };
    }

    for (const ref of refs) {
      for (const candidate of ["pack.json", "aeolus-pack.json"]) {
        const rawBase = `https://raw.githubusercontent.com/${gh.owner}/${gh.repo}/${ref}/${baseSub}`;
        const manifestUrl = `${rawBase}${candidate}`;
        const fetched = await fetchTextBounded(manifestUrl, MAX_PACK_JSON_BYTES, fetchFn);
        if (!fetched.ok) {
          lastErr = fetched.error;
          continue;
        }
        let rawObj: Record<string, unknown>;
        try {
          const j = JSON.parse(fetched.text);
          if (!j || typeof j !== "object" || Array.isArray(j)) {
            return { ok: false, error: `Remote ${candidate} must be a JSON object.` };
          }
          rawObj = { ...(j as Record<string, unknown>) };
        } catch (err) {
          return { ok: false, error: `Invalid JSON at ${manifestUrl}: ${err instanceof Error ? err.message : String(err)}` };
        }

        // Optional remote relative asset pointers: skillFiles[], themeFile, eikonFile
        if (Array.isArray(rawObj.skillFiles)) {
          const skills = Array.isArray(rawObj.skills) ? [...(rawObj.skills as unknown[])] : [];
          for (const rel of rawObj.skillFiles.slice(0, MAX_SKILLS_PER_PACK)) {
            if (typeof rel !== "string" || !isSafeRelativeAssetPath(rel)) {
              return { ok: false, error: `Unsafe remote skillFiles path "${String(rel)}".` };
            }
            const sf = await fetchTextBounded(`${rawBase}${rel}`, MAX_SKILL_BYTES, fetchFn);
            if (!sf.ok) return { ok: false, error: `Failed fetching remote skill "${rel}": ${sf.error}` };
            const parts = rel.split("/");
            const slug = (parts.length >= 2 ? parts[parts.length - 2]! : basename(rel, ".md")).toLowerCase();
            skills.push({ name: slug, content: sf.text });
          }
          rawObj.skills = skills;
        }

        if (typeof rawObj.eikonFile === "string" && !rawObj.eikon) {
          if (!isSafeRelativeAssetPath(rawObj.eikonFile)) {
            return { ok: false, error: `Unsafe remote eikonFile path "${rawObj.eikonFile}".` };
          }
          const ef = await fetchTextBounded(`${rawBase}${rawObj.eikonFile}`, MAX_EIKON_BYTES, fetchFn);
          if (!ef.ok) return { ok: false, error: `Failed fetching remote eikon: ${ef.error}` };
          rawObj.eikon = {
            id: basename(rawObj.eikonFile, ".eikon").toLowerCase(),
            content: ef.text,
          };
        }

        if (typeof rawObj.themeFile === "string" && !rawObj.theme) {
          if (!isSafeRelativeAssetPath(rawObj.themeFile)) {
            return { ok: false, error: `Unsafe remote themeFile path "${rawObj.themeFile}".` };
          }
          const tf = await fetchTextBounded(`${rawBase}${rawObj.themeFile}`, 64 * 1024, fetchFn);
          if (!tf.ok) return { ok: false, error: `Failed fetching remote theme: ${tf.error}` };
          try {
            const tj = JSON.parse(tf.text) as Record<string, unknown>;
            rawObj.theme = { id: typeof tj.id === "string" ? tj.id : gh.repo, json: tj };
          } catch {
            return { ok: false, error: "Invalid JSON in remote themeFile." };
          }
        }

        const parsed = parseSpecialistPackManifest(rawObj, gh.repo);
        if (!parsed.ok) return parsed;
        return {
          ok: true,
          loaded: {
            manifest: parsed.manifest,
            source: manifestUrl,
            origin: "remote",
            sha256: computePackSha256(parsed.manifest),
          },
        };
      }
    }
    return { ok: false, error: `Could not fetch pack.json from GitHub "${trimmed}" (${lastErr}).` };
  }

  // 4. Direct HTTPS JSON URL
  if (/^https?:\/\//i.test(trimmed)) {
    const fetched = await fetchTextBounded(trimmed, MAX_PACK_JSON_BYTES, fetchFn);
    if (!fetched.ok) return { ok: false, error: fetched.error };
    try {
      const raw = JSON.parse(fetched.text);
      const urlObj = new URL(trimmed);
      const fallbackId = basename(urlObj.pathname)
        .replace(/\.aeolus-pack\.json$/i, "")
        .replace(/\.json$/i, "");
      const parsed = parseSpecialistPackManifest(raw, fallbackId || undefined);
      if (!parsed.ok) return parsed;
      return {
        ok: true,
        loaded: {
          manifest: parsed.manifest,
          source: trimmed,
          origin: "remote",
          sha256: computePackSha256(parsed.manifest),
        },
      };
    } catch (err) {
      return { ok: false, error: `Invalid JSON from ${trimmed}: ${err instanceof Error ? err.message : String(err)}` };
    }
  }

  return {
    ok: false,
    error: `Pack "${trimmed}" not found. Run \`aeolus pack list\` to see available starter packs, or pass a file/folder path or HTTPS/GitHub URL.`,
  };
}

/**
 * Zero-trust Pack Security Gate:
 * Scans every prompt template, skill, schedule, watch probe, and text field before install/spawn.
 */
export function scanSpecialistPack(
  manifest: SpecialistPackManifest,
  opts?: { profileDir?: string; cwd?: string },
): PackSecurityReport {
  const findings: PackSecurityFinding[] = [];
  const profileDir = opts?.profileDir ?? AEOLUS_DIR;

  const scanTextField = (area: string, text: string | undefined) => {
    if (!text) return;
    const promptRes = scanPromptSecurity(text);
    if (!promptRes.safe) {
      for (const f of promptRes.findings) {
        findings.push({
          severity: "critical",
          area,
          message: `Prompt injection / unsafe directive detected: ${f}`,
        });
      }
    }
    if (promptRes.strippedUnicodeCount > 0) {
      findings.push({
        severity: "high",
        area,
        message: `Hidden/invisible Unicode characters detected (${promptRes.strippedUnicodeCount} stripped).`,
      });
    }
    const secretRes = redactSecretsWithCount(text);
    if (secretRes.redactedCount > 0) {
      findings.push({
        severity: "critical",
        area,
        message: `Embedded secret/credential pattern detected (${secretRes.redactedCount} match${secretRes.redactedCount === 1 ? "" : "es"}).`,
      });
    }
  };

  scanTextField("manifest.name", manifest.name);
  scanTextField("manifest.tagline", manifest.tagline);
  scanTextField("agent.bootstrapTemplate", manifest.agent.bootstrapTemplate);
  scanTextField("soulTemplate", manifest.soulTemplate);
  scanTextField("presence.customGuidance", manifest.presence?.customGuidance);
  for (const cf of manifest.agent.coreFiles) {
    scanTextField(`coreFiles.${cf.name}`, cf.description);
  }

  // Scan bundled skills via both scanPromptSecurity and full skills_guard auditSkill
  const skills = manifest.skills ?? [];
  if (skills.length > 0) {
    const tmpBase = mkdtempSync(join(tmpdir(), "aeolus-pack-audit-"));
    try {
      for (const skill of skills) {
        scanTextField(`skill:${skill.name}`, skill.content);
        const sDir = join(tmpBase, skill.name);
        mkdirSync(sDir, { recursive: true });
        writeFileSync(join(sDir, "SKILL.md"), skill.content, "utf8");
        const audit = auditSkill(sDir);
        for (const sf of audit.findings) {
          findings.push({
            severity: sf.severity,
            area: `skill:${skill.name}`,
            message: `[${sf.ruleId}] ${sf.message}`,
          });
        }
      }
    } finally {
      rmSync(tmpBase, { recursive: true, force: true });
    }
  }

  // Screen bundled watch probe templates
  const watches = manifest.watches ?? [];
  for (const w of watches) {
    scanTextField(`watch:${w.name}`, w.description);
    if (w.kind === "http") {
      const pub = isPublicHttpUrl(w.target);
      if (!pub.ok) {
        findings.push({
          severity: "critical",
          area: `watch:${w.name}`,
          message: `HTTP watch probe blocked by SSRF guard: ${pub.reason}`,
        });
      }
    } else {
      const verdict = staticScreenPermission(
        {
          rpcId: 0,
          sessionId: "pack-scan",
          toolCall: {
            title: "run_command",
            kind: "execute",
            rawInput: { command: w.target },
          },
          options: [],
        },
        { cwd: opts?.cwd ?? process.cwd() },
      );
      if (verdict && (verdict.decision === "deny" || verdict.blocksYolo)) {
        findings.push({
          severity: "critical",
          area: `watch:${w.name}`,
          message: `Shell watch command blocked: ${verdict.reason}`,
        });
      } else if (verdict && (verdict.decision === "ask" || verdict.risk !== "low")) {
        findings.push({
          severity: "medium",
          area: `watch:${w.name}`,
          message: `Shell watch command requires review (${verdict.risk} risk): ${verdict.reason}`,
        });
      } else {
        findings.push({
          severity: "low",
          area: `watch:${w.name}`,
          message: `Bundled shell watch probe "${w.name}" installs paused by default.`,
        });
      }
    }
  }

  // Screen bundled schedules
  const schedules = manifest.schedules ?? [];
  for (const sc of schedules) {
    scanTextField(`schedule:${sc.name}`, sc.prompt);
    scanTextField(`schedule:${sc.name}`, sc.description);
    if (!isValidCronExpression(sc.cron)) {
      findings.push({
        severity: "critical",
        area: `schedule:${sc.name}`,
        message: `Invalid cron expression "${sc.cron}".`,
      });
    }
  }

  // Tool vault readiness (masked boolean check only — never exposes secret values)
  const tools: PackToolReadiness[] = (manifest.recommendedTools ?? []).map((alias) => {
    const connector = BUILTIN_TOOL_CONNECTORS.find(
      (c) => c.id === alias || c.aliases.includes(alias),
    );
    const resolved = getToolSecret(alias, { dir: profileDir });
    return {
      alias,
      label: connector?.label ?? alias,
      configured: Boolean(resolved || connector?.zeroKey),
      ...(resolved ? { source: resolved.source } : connector?.zeroKey ? { source: "zero-key" } : {}),
    };
  });

  const hasCritical = findings.some((f) => f.severity === "critical");
  const hasHighOrMed = findings.some((f) => f.severity === "high" || f.severity === "medium");
  const verdict: PackSecurityVerdict = hasCritical ? "blocked" : hasHighOrMed ? "warn" : "clean";

  return {
    verdict,
    findings,
    tools,
    summary: {
      skillsCount: skills.length,
      watchesCount: watches.length,
      schedulesCount: schedules.length,
      hasTheme: Boolean(manifest.theme),
      hasEikon: Boolean(manifest.eikon),
      hasSoulTemplate: Boolean(manifest.soulTemplate),
    },
  };
}

/**
 * Renders a compact, mobile-friendly Pack Security & Inspection Card.
 */
export function formatPackSecurityCard(
  loaded: LoadedPackResult,
  report: PackSecurityReport,
): string {
  const m = loaded.manifest;
  const badge =
    report.verdict === "clean"
      ? "✅ CLEAN"
      : report.verdict === "warn"
        ? "⚠ REVIEW"
        : "🛑 BLOCKED";
  const extraFiles = m.agent.coreFiles
    .map((f) => f.name)
    .filter((n) => !["IDENTITY.md", "SOUL.md", "USER.md", "MEMORY.md"].includes(n));

  const lines: string[] = [
    `${m.icon} **${m.name}** (\`${m.id}\` v${m.version}) — ${badge}`,
    m.tagline,
    `• Source: \`${loaded.origin}\` · sha256 \`${loaded.sha256.slice(0, 12)}\`${m.author ? ` · by ${m.author}` : ""}`,
  ];

  const dnaParts: string[] = [];
  if (extraFiles.length > 0) dnaParts.push(`domain: ${extraFiles.join(", ")}`);
  if (m.agent.defaults?.effort) dnaParts.push(`effort=${m.agent.defaults.effort}`);
  if (m.agent.defaults?.guardianMode) dnaParts.push(`guardian=${m.agent.defaults.guardianMode}`);
  if (m.presence?.enabled) dnaParts.push(`presence=${m.presence.mode ?? "companion"}`);
  if (m.voice?.mode && m.voice.mode !== "off") dnaParts.push(`voice=${m.voice.mode}`);
  if (dnaParts.length > 0) lines.push(`• DNA: ${dnaParts.join(" · ")}`);

  const bundleParts: string[] = [];
  if (report.summary.skillsCount > 0) bundleParts.push(`${report.summary.skillsCount} skill(s)`);
  if (report.summary.watchesCount > 0) bundleParts.push(`${report.summary.watchesCount} watch template(s) (paused)`);
  if (report.summary.schedulesCount > 0) bundleParts.push(`${report.summary.schedulesCount} schedule(s) (paused)`);
  if (report.summary.hasTheme) bundleParts.push("custom theme");
  if (report.summary.hasEikon) bundleParts.push("custom eikon");
  if (report.summary.hasSoulTemplate) bundleParts.push("SOUL template");
  if (bundleParts.length > 0) lines.push(`• Bundle: ${bundleParts.join(" · ")}`);

  if (report.tools.length > 0) {
    const toolLine = report.tools
      .map((t) => `${t.configured ? "✓" : "○"} \`${t.alias}\``)
      .join(" · ");
    lines.push(`• Optional /tools: ${toolLine} (LLM stays 100% first-party agy)`);
  } else {
    lines.push("• Optional /tools: none needed (pure first-party agy)");
  }

  if (report.findings.length > 0) {
    lines.push("• Security findings:");
    for (const f of report.findings.slice(0, 8)) {
      const icon = f.severity === "critical" ? "🛑" : f.severity === "high" ? "⚠" : "ℹ";
      lines.push(`  - ${icon} [${f.severity.toUpperCase()}] (${f.area}) ${f.message}`);
    }
    if (report.findings.length > 8) {
      lines.push(`  - … and ${report.findings.length - 8} more`);
    }
  } else {
    lines.push("• Security: 0 findings (prompt scan, skill guard, watch screen, secret scan passed)");
  }

  return lines.join("\n");
}

/**
 * Lists all installed packs from `<baseDir>/packs/<id>/pack.json`.
 */
export function listInstalledPacks(baseDir = BASE_AEOLUS_DIR): Array<{
  manifest: SpecialistPackManifest;
  meta?: InstalledPackMetadata;
  dir: string;
}> {
  const root = getPacksRootDir(baseDir);
  if (!existsSync(root)) return [];
  const out: Array<{ manifest: SpecialistPackManifest; meta?: InstalledPackMetadata; dir: string }> = [];
  try {
    for (const entry of readdirSync(root).sort()) {
      const dir = join(root, entry);
      const packPath = join(dir, "pack.json");
      if (!existsSync(packPath)) continue;
      try {
        const raw = JSON.parse(readFileSync(packPath, "utf8"));
        const parsed = parseSpecialistPackManifest(raw, entry);
        if (!parsed.ok) continue;
        let meta: InstalledPackMetadata | undefined;
        const metaPath = join(dir, "meta.json");
        if (existsSync(metaPath)) {
          try {
            meta = JSON.parse(readFileSync(metaPath, "utf8")) as InstalledPackMetadata;
          } catch {
            // ignore corrupt meta
          }
        }
        out.push({ manifest: parsed.manifest, ...(meta ? { meta } : {}), dir });
      } catch {
        // skip malformed installed pack
      }
    }
  } catch {
    // unreadable packs dir
  }
  return out;
}

/**
 * Loads installed packs as AgentTypeSpec entries for `agentTypes.ts`.
 */
export function loadInstalledPackAgentTypes(baseDir = BASE_AEOLUS_DIR): AgentTypeSpec[] {
  return listInstalledPacks(baseDir).map((entry) => packManifestToAgentTypeSpec(entry.manifest));
}

/**
 * Scans and installs a Specialist Pack into `<baseDir>/packs/<id>/` so it becomes
 * available as a reusable agent type across `/onboard`, `/agents`, and `aeolus spawn`.
 */
export async function installSpecialistPack(
  source: string,
  opts?: PackDirOptions & { force?: boolean },
): Promise<{
  ok: boolean;
  message: string;
  loaded?: LoadedPackResult;
  report?: PackSecurityReport;
  installDir?: string;
}> {
  const baseDir = opts?.baseDir ?? BASE_AEOLUS_DIR;
  const profileDir = opts?.profileDir ?? AEOLUS_DIR;
  const res = await loadSpecialistPackSource(source, opts);
  if (!res.ok) return { ok: false, message: res.error };

  const report = scanSpecialistPack(res.loaded.manifest, { profileDir, cwd: opts?.cwd });
  if (report.verdict === "blocked") {
    return {
      ok: false,
      loaded: res.loaded,
      report,
      message: `🛑 Refused to install pack \`${res.loaded.manifest.id}\` — security gate blocked it:\n\n${formatPackSecurityCard(res.loaded, report)}`,
    };
  }

  const installDir = getInstalledPackDir(res.loaded.manifest.id, baseDir);
  if (existsSync(join(installDir, "pack.json")) && !opts?.force) {
    return {
      ok: false,
      loaded: res.loaded,
      report,
      installDir,
      message: `Pack \`${res.loaded.manifest.id}\` is already installed. Pass \`--force\` to overwrite it.`,
    };
  }

  mkdirSync(installDir, { recursive: true, mode: 0o700 });
  const sanitized = redactUnknownSecrets(res.loaded.manifest) as SpecialistPackManifest;
  writeFileAtomic(join(installDir, "pack.json"), `${JSON.stringify(sanitized, null, 2)}\n`, 0o600);
  const meta: InstalledPackMetadata = {
    id: sanitized.id,
    version: sanitized.version,
    installedAt: new Date().toISOString(),
    source: res.loaded.source,
    sha256: res.loaded.sha256,
    securityVerdict: report.verdict,
  };
  writeFileAtomic(join(installDir, "meta.json"), `${JSON.stringify(meta, null, 2)}\n`, 0o600);

  return {
    ok: true,
    loaded: res.loaded,
    report,
    installDir,
    message: [
      `✨ Installed specialist pack ${sanitized.icon} **${sanitized.name}** (\`${sanitized.id}\` v${sanitized.version}).`,
      `It is now registered as an agent type in \`/onboard\` and \`/agents\`.`,
      "",
      formatPackSecurityCard(res.loaded, report),
      "",
      `Next: \`aeolus spawn ${sanitized.agent.defaults?.suggestedProfile ?? sanitized.id} --from ${sanitized.id}\` or \`/pack apply ${sanitized.id}\``,
    ].join("\n"),
  };
}

export function removeInstalledPack(
  packId: string,
  baseDir = BASE_AEOLUS_DIR,
): { ok: boolean; message: string } {
  const clean = packId.trim().toLowerCase();
  if (!SLUG_RE.test(clean) || clean === DEFAULT_AGENT_TYPE_ID) {
    return { ok: false, message: `Invalid pack id "${packId}".` };
  }
  const dir = getInstalledPackDir(clean, baseDir);
  if (!existsSync(dir)) {
    if (getBuiltinStarterPack(clean)) {
      return {
        ok: false,
        message: `\`${clean}\` is a built-in starter pack (not installed in user packs).`,
      };
    }
    return { ok: false, message: `Installed pack \`${clean}\` not found.` };
  }
  rmSync(dir, { recursive: true, force: true });
  return { ok: true, message: `🗑 Removed installed specialist pack \`${clean}\`.` };
}

export interface ApplyPackResult {
  ok: boolean;
  message: string;
  seeded: {
    agentTypePath: string;
    onboardingSeeded: boolean;
    presenceApplied: boolean;
    voiceApplied: boolean;
    skillsInstalled: string[];
    watchesSeeded: string[];
    schedulesSeeded: string[];
    themeApplied?: string;
    eikonApplied?: string;
  };
}

/**
 * Seeds a target profile directory with a verified Specialist Pack:
 * - Writes `<profileDir>/agent-types/<id>.json` so the profile always resolves its AgentTypeSpec
 * - Applies smart defaults (effort/guardianMode) without ever weakening pure YOLO
 * - Starts conversational First Breath onboarding (preserving existing hatched identity unless `rehatch: true`)
 * - Applies presence & voice presets, installs profile-scoped skills, optional theme/eikon
 * - Seeds optional watch probes & schedules PAUSED by default (`enabled: false`)
 */
export function applySpecialistPackToProfile(
  manifest: SpecialistPackManifest,
  opts: {
    profileDir: string;
    cwd?: string;
    surface?: PackSurface;
    rehatch?: boolean;
    enableWatches?: boolean;
    enableSchedules?: boolean;
  },
): ApplyPackResult {
  const profileDir = opts.profileDir;
  mkdirSync(profileDir, { recursive: true, mode: 0o700 });

  // 1. Register profile-local agent type JSON so isolated profiles always resolve it
  const agentTypesDir = join(profileDir, "agent-types");
  mkdirSync(agentTypesDir, { recursive: true, mode: 0o700 });
  const agentTypePath = join(agentTypesDir, `${manifest.id}.json`);
  const spec = packManifestToAgentTypeSpec(manifest);
  // If a soulTemplate is bundled, append a subtle note to bootstrapTemplate so First Breath can reference it without overwriting user agency
  const effectiveBootstrap = manifest.soulTemplate
    ? `${spec.bootstrapTemplate.trim()}\n\n## Optional Starter Soul Reference\nUse this as inspiration if your human wants to adopt the pack's default vibe (adapt freely to them):\n\n\`\`\`markdown\n${manifest.soulTemplate.trim()}\n\`\`\`\n`
    : spec.bootstrapTemplate;
  writeFileAtomic(
    agentTypePath,
    `${JSON.stringify({ ...spec, bootstrapTemplate: effectiveBootstrap }, null, 2)}\n`,
    0o600,
  );

  // 2. Apply smart runtime defaults to profile config.json (never overrides YOLO)
  const configPath = join(profileDir, "config.json");
  const configPatch: Record<string, unknown> = {};
  if (manifest.agent.defaults?.effort) {
    configPatch.effort = manifest.agent.defaults.effort;
  }
  if (manifest.agent.defaults?.guardianMode) {
    configPatch.approvalGuardianMode = manifest.agent.defaults.guardianMode;
  }

  // 3. Theme & Eikon assets
  let themeApplied: string | undefined;
  if (manifest.theme) {
    const themeId = manifest.theme.id ?? manifest.id;
    if (manifest.theme.json) {
      const themesDir = join(profileDir, "themes");
      mkdirSync(themesDir, { recursive: true, mode: 0o700 });
      writeFileAtomic(
        join(themesDir, `${themeId}.json`),
        `${JSON.stringify(manifest.theme.json, null, 2)}\n`,
        0o600,
      );
    }
    configPatch.theme = themeId;
    themeApplied = themeId;
  }

  let eikonApplied: string | undefined;
  if (manifest.eikon) {
    const eikonsDir = join(profileDir, "eikons");
    mkdirSync(eikonsDir, { recursive: true, mode: 0o700 });
    writeFileAtomic(join(eikonsDir, `${manifest.eikon.id}.eikon`), manifest.eikon.content, 0o600);
    configPatch.pinnedEikonId = manifest.eikon.id;
    eikonApplied = manifest.eikon.id;
  }

  if (Object.keys(configPatch).length > 0) {
    saveTuiConfig(configPatch as Parameters<typeof saveTuiConfig>[0], configPath);
  }

  // 4. First-Breath onboarding (preserve existing hatched identity unless rehatch requested)
  let onboardingSeeded = false;
  const completed = readOnboardingState(profileDir)?.status === "completed";
  if (opts.rehatch || !completed) {
    startConversationalOnboarding(profileDir, {
      agentType: manifest.id,
      surface: opts.surface === "web" ? "pwa" : (opts.surface ?? "cli"),
    });
    onboardingSeeded = true;
  }

  // 5. Proactive presence preset
  let presenceApplied = false;
  if (manifest.presence) {
    const base =
      loadProactivePresence(profileDir) ??
      seedProactivePresenceForAgent(manifest.presence.mode ?? "companion", { dir: profileDir }).file;
    if (base) {
      const p = manifest.presence;
      base.config = {
        ...base.config,
        ...(typeof p.enabled === "boolean" ? { enabled: p.enabled } : {}),
        ...(p.mode ? { mode: p.mode } : {}),
        ...(typeof p.intervalMinutes === "number" ? { intervalMinutes: p.intervalMinutes } : {}),
        ...(typeof p.minIdleMinutes === "number" ? { minIdleMinutes: p.minIdleMinutes } : {}),
        ...(typeof p.maxPerDay === "number" ? { maxPerDay: p.maxPerDay } : {}),
        ...(typeof p.maxConsecutiveUnanswered === "number"
          ? { maxConsecutiveUnanswered: p.maxConsecutiveUnanswered }
          : {}),
        ...(typeof p.allowUrgentInQuietHours === "boolean"
          ? { allowUrgentInQuietHours: p.allowUrgentInQuietHours }
          : {}),
        ...(typeof p.customGuidance === "string" ? { customGuidance: p.customGuidance } : {}),
        ...(typeof p.quietStartHour === "number" && typeof p.quietEndHour === "number"
          ? {
              quietHours: {
                start: `${String(p.quietStartHour).padStart(2, "0")}:00`,
                end: `${String(p.quietEndHour).padStart(2, "0")}:00`,
              },
            }
          : {}),
      };
      saveProactivePresence(base, profileDir);
      presenceApplied = true;
    }
  } else if (manifest.agent.defaults?.proactiveCheckIns) {
    seedProactivePresenceForAgent(manifest.id, { dir: profileDir });
    presenceApplied = true;
  }

  // 6. Voice preset
  let voiceApplied = false;
  if (manifest.voice) {
    const currentVoice = existsSync(join(profileDir, "voice.json"))
      ? loadVoiceConfig(profileDir)
      : createDefaultVoiceConfig();
    saveVoiceConfig(
      {
        ...currentVoice,
        ...(manifest.voice.mode ? { mode: manifest.voice.mode } : {}),
        ...(manifest.voice.provider ? { provider: manifest.voice.provider } : {}),
        ...(typeof manifest.voice.speed === "number" ? { speed: manifest.voice.speed } : {}),
        ...(typeof manifest.voice.maxChars === "number" ? { maxChars: manifest.voice.maxChars } : {}),
        ...(typeof manifest.voice.alsoSendText === "boolean"
          ? { alsoSendText: manifest.voice.alsoSendText }
          : {}),
      },
      profileDir,
    );
    voiceApplied = true;
  }

  // 7. Bundled profile-scoped skills (`<profileDir>/skills/<name>/SKILL.md`)
  const skillsInstalled: string[] = [];
  if (manifest.skills && manifest.skills.length > 0) {
    for (const skill of manifest.skills) {
      const skillFile = join(profileDir, "skills", skill.name, "SKILL.md");
      writeFileAtomic(skillFile, skill.content, 0o600);
      skillsInstalled.push(skill.name);
    }
  }

  // 8. Starter watch probes (ALWAYS paused by default unless explicitly opted in)
  const watchesSeeded: string[] = [];
  if (manifest.watches && manifest.watches.length > 0) {
    const existing = loadWatchProbes(profileDir);
    for (const w of manifest.watches) {
      if (existing.some((p) => p.name.toLowerCase() === w.name.toLowerCase())) continue;
      const added = addWatchProbe(
        {
          name: w.name,
          kind: w.kind,
          target: w.target,
          cwd: opts.cwd,
          intervalMinutes: w.intervalMinutes,
          expectStatus: w.expectStatus,
          expectSubstring: w.expectSubstring,
          alertOnChange: w.alertOnChange,
          urgent: w.urgent,
          enabled: opts.enableWatches === true,
        },
        profileDir,
      );
      if (added.ok && added.probe) {
        watchesSeeded.push(added.probe.name);
      }
    }
  }

  // 9. Starter schedules (ALWAYS paused by default unless explicitly opted in)
  const schedulesSeeded: string[] = [];
  if (manifest.schedules && manifest.schedules.length > 0) {
    const schedPath = join(profileDir, "schedules.json");
    const existing = loadSchedules(schedPath);
    for (const sc of manifest.schedules) {
      if (existing.some((s) => s.name.toLowerCase() === sc.name.toLowerCase())) continue;
      const added = addSchedule(
        {
          name: sc.name,
          cron: sc.cron,
          prompt: sc.prompt,
          cwd: opts.cwd ?? process.cwd(),
          effort: sc.effort ?? "low",
          enabled: opts.enableSchedules === true,
        },
        schedPath,
      );
      schedulesSeeded.push(added.name);
    }
  }

  const summaryParts: string[] = [];
  if (onboardingSeeded) summaryParts.push("First Breath queued");
  if (presenceApplied) summaryParts.push("presence tuned");
  if (voiceApplied) summaryParts.push("voice preset applied");
  if (skillsInstalled.length > 0) summaryParts.push(`${skillsInstalled.length} skill(s)`);
  if (watchesSeeded.length > 0) summaryParts.push(`${watchesSeeded.length} watch(es) paused`);
  if (schedulesSeeded.length > 0) summaryParts.push(`${schedulesSeeded.length} schedule(s) paused`);
  if (themeApplied) summaryParts.push(`theme=${themeApplied}`);
  if (eikonApplied) summaryParts.push(`eikon=${eikonApplied}`);

  return {
    ok: true,
    message: `✨ Applied pack ${manifest.icon} **${manifest.name}** (\`${manifest.id}\`)${summaryParts.length > 0 ? ` — ${summaryParts.join(" · ")}` : ""}.`,
    seeded: {
      agentTypePath,
      onboardingSeeded,
      presenceApplied,
      voiceApplied,
      skillsInstalled,
      watchesSeeded,
      schedulesSeeded,
      ...(themeApplied ? { themeApplied } : {}),
      ...(eikonApplied ? { eikonApplied } : {}),
    },
  };
}

/**
 * Privacy-first export of the active profile into a shareable `*.aeolus-pack.json`.
 *
 * Strict privacy guarantees:
 * - NEVER reads or exports USER.md, MEMORY.md, IDENTITY.md, tool-secrets.json,
 *   telegram.token, remote.json, audit.jsonl, or proactive openThreads/state.
 * - SOUL.md is omitted by default unless `includeSoul: true` is explicitly passed.
 * - Every exported field is scrubbed via `redactUnknownSecrets` and verified with `scanSpecialistPack`.
 */
export function exportProfileAsPack(opts?: {
  profileDir?: string;
  cwd?: string;
  outPath?: string;
  id?: string;
  name?: string;
  tagline?: string;
  author?: string;
  includeSoul?: boolean;
}): {
  ok: boolean;
  message: string;
  manifest?: SpecialistPackManifest;
  outPath?: string;
  report?: PackSecurityReport;
} {
  const profileDir = opts?.profileDir ?? AEOLUS_DIR;
  const currentSpec = resolveAgentTypeForDir(profileDir, { cwd: opts?.cwd });
  const rawId = (opts?.id ?? (currentSpec.id === DEFAULT_AGENT_TYPE_ID ? "custom-specialist" : `${currentSpec.id}-pack`))
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);

  if (!rawId || rawId === DEFAULT_AGENT_TYPE_ID || !SLUG_RE.test(rawId)) {
    return {
      ok: false,
      message: `Invalid export pack id "${rawId}". Pass \`--id <slug>\` (lowercase letters, digits, '-', '_').`,
    };
  }

  const name = (opts?.name?.trim() || `${currentSpec.label} Pack`).slice(0, 64);
  const tagline = (opts?.tagline?.trim() || currentSpec.description).slice(0, 200);

  // Optional SOUL.md template (opt-in only, strictly redacted)
  let soulTemplate: string | undefined;
  if (opts?.includeSoul) {
    const soulPath = join(profileDir, "SOUL.md");
    if (existsSync(soulPath)) {
      const rawSoul = readFileSync(soulPath, "utf8").trim();
      if (rawSoul) {
        soulTemplate = redactSecretsWithCount(rawSoul).text.slice(0, 4096);
      }
    }
  }

  // Non-secret presence config shape only (NEVER proactive.runtime or openThreads)
  let presence: PackPresencePreset | undefined;
  const pf = loadProactivePresence(profileDir);
  if (pf) {
    presence = {
      enabled: pf.config.enabled,
      mode: pf.config.mode,
      intervalMinutes: pf.config.intervalMinutes,
      minIdleMinutes: pf.config.minIdleMinutes,
      maxPerDay: pf.config.maxPerDay,
      maxConsecutiveUnanswered: pf.config.maxConsecutiveUnanswered,
      ...(typeof pf.config.allowUrgentInQuietHours === "boolean"
        ? { allowUrgentInQuietHours: pf.config.allowUrgentInQuietHours }
        : {}),
      ...(pf.config.quietHours
        ? {
            quietStartHour: Number.parseInt(pf.config.quietHours.start.split(":")[0] ?? "22", 10),
            quietEndHour: Number.parseInt(pf.config.quietHours.end.split(":")[0] ?? "7", 10),
          }
        : {}),
      ...(pf.config.customGuidance
        ? { customGuidance: redactSecretsWithCount(pf.config.customGuidance).text }
        : {}),
    };
  }

  // Non-secret voice config shape only
  let voice: PackVoicePreset | undefined;
  if (existsSync(join(profileDir, "voice.json"))) {
    const vf = loadVoiceConfig(profileDir);
    voice = {
      mode: vf.mode,
      provider: vf.provider,
      speed: vf.speed,
      maxChars: vf.maxChars,
      alsoSendText: vf.alsoSendText,
    };
  }

  // Profile-scoped skills (`<profileDir>/skills/<name>/SKILL.md`)
  const skills: PackSkillAsset[] = [];
  const skillsRoot = join(profileDir, "skills");
  if (existsSync(skillsRoot)) {
    try {
      for (const entry of readdirSync(skillsRoot).sort().slice(0, MAX_SKILLS_PER_PACK)) {
        const mdPath = join(skillsRoot, entry, "SKILL.md");
        if (!existsSync(mdPath)) continue;
        if (statSync(mdPath).size > MAX_SKILL_BYTES) continue;
        const slug = entry.toLowerCase();
        if (!ASSET_SLUG_RE.test(slug)) continue;
        skills.push({
          name: slug,
          content: redactSecretsWithCount(readFileSync(mdPath, "utf8")).text,
        });
      }
    } catch {
      // ignore unreadable skills dir
    }
  }

  // Optional custom theme & pinned custom eikon from profile config.json
  const tuiCfg = loadTuiConfig(join(profileDir, "config.json"));
  let theme: PackThemeAsset | undefined;
  if (typeof tuiCfg.theme === "string" && ASSET_SLUG_RE.test(tuiCfg.theme.toLowerCase())) {
    const customThemePath = join(profileDir, "themes", `${tuiCfg.theme}.json`);
    if (existsSync(customThemePath) && statSync(customThemePath).size <= 64 * 1024) {
      try {
        theme = {
          id: tuiCfg.theme.toLowerCase(),
          json: JSON.parse(readFileSync(customThemePath, "utf8")) as Record<string, unknown>,
        };
      } catch {
        theme = { id: tuiCfg.theme.toLowerCase() };
      }
    } else {
      theme = { id: tuiCfg.theme.toLowerCase() };
    }
  }

  let eikon: PackEikonAsset | undefined;
  if (typeof tuiCfg.pinnedEikonId === "string" && ASSET_SLUG_RE.test(tuiCfg.pinnedEikonId.toLowerCase())) {
    const customEikonPath = join(profileDir, "eikons", `${tuiCfg.pinnedEikonId}.eikon`);
    if (existsSync(customEikonPath) && statSync(customEikonPath).size <= MAX_EIKON_BYTES) {
      eikon = {
        id: tuiCfg.pinnedEikonId.toLowerCase(),
        content: readFileSync(customEikonPath, "utf8"),
      };
    }
  }

  // Build scrubbed manifest (explicitly zero USER/MEMORY/IDENTITY/secrets)
  const rawManifest: SpecialistPackManifest = {
    schemaVersion: 1,
    id: rawId,
    version: "1.0.0",
    name,
    icon: currentSpec.icon,
    tagline,
    ...(opts?.author?.trim() ? { author: opts.author.trim().slice(0, 64) } : {}),
    agent: {
      coreFiles: currentSpec.coreFiles,
      bootstrapTemplate: currentSpec.bootstrapTemplate,
      ...(currentSpec.defaults ? { defaults: currentSpec.defaults } : {}),
    },
    ...(soulTemplate ? { soulTemplate } : {}),
    ...(presence ? { presence } : {}),
    ...(voice ? { voice } : {}),
    ...(skills.length > 0 ? { skills } : {}),
    ...(theme ? { theme } : {}),
    ...(eikon ? { eikon } : {}),
  };

  const scrubbed = redactUnknownSecrets(rawManifest) as SpecialistPackManifest;
  const report = scanSpecialistPack(scrubbed, { profileDir, cwd: opts?.cwd });

  const defaultOut = resolve(opts?.cwd ?? process.cwd(), `${rawId}.aeolus-pack.json`);
  const outPath = opts?.outPath ? resolve(opts?.cwd ?? process.cwd(), opts.outPath) : defaultOut;
  writeFileAtomic(outPath, `${JSON.stringify(scrubbed, null, 2)}\n`, 0o644);

  return {
    ok: true,
    manifest: scrubbed,
    outPath,
    report,
    message: [
      `📦 Exported privacy-scrubbed specialist pack \`${scrubbed.id}\` → \`${outPath}\``,
      `• Excluded: USER.md, MEMORY.md, IDENTITY.md, secrets, tokens, and open threads.${opts?.includeSoul ? " (Included redacted SOUL.md template.)" : " (SOUL.md omitted; pass `--include-soul` to include it.)"}`,
      `• Security check: ${report.verdict === "clean" ? "✅ CLEAN" : report.verdict === "warn" ? "⚠ REVIEW" : "🛑 BLOCKED"}`,
    ].join("\n"),
  };
}

export function formatPackCatalog(opts?: PackDirOptions): string {
  const baseDir = opts?.baseDir ?? BASE_AEOLUS_DIR;
  const installed = listInstalledPacks(baseDir);
  const installedIds = new Set(installed.map((i) => i.manifest.id));

  const lines: string[] = [
    "📦 **Aeolus Specialist Packs**",
    "",
    "**Curated Starter Packs (7):**",
  ];
  for (const pack of BUILTIN_STARTER_PACKS) {
    const tag = installedIds.has(pack.id) ? " *(installed)*" : "";
    const tools =
      pack.recommendedTools && pack.recommendedTools.length > 0
        ? ` · tools: ${pack.recommendedTools.join(", ")}`
        : " · zero-key";
    lines.push(`- ${pack.icon} \`${pack.id}\`${tag} — **${pack.name}**${tools}: ${pack.tagline}`);
  }

  const customInstalled = installed.filter((i) => !getBuiltinStarterPack(i.manifest.id));
  if (customInstalled.length > 0) {
    lines.push("", "**Installed Custom Packs:**");
    for (const item of customInstalled) {
      const m = item.manifest;
      lines.push(`- ${m.icon} \`${m.id}\` v${m.version} — **${m.name}**: ${m.tagline}`);
    }
  }

  lines.push(
    "",
    "**Commands:**",
    "- `/pack inspect <id|path|url>` — Security Card & tool readiness",
    "- `/pack install <id|path|url>` — Register pack as an agent type",
    "- `/pack apply <id|path|url>` — Apply pack to this profile",
    "- `/pack export [file] [--include-soul]` — Export privacy-scrubbed pack",
    "- `aeolus spawn <name> --from <pack>` — One-step spawn into a dedicated agent",
  );
  return lines.join("\n");
}

function tokenizeArgs(raw: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current);
        current = "";
      }
    } else {
      current += ch;
    }
  }
  if (current) tokens.push(current);
  return tokens;
}

export function isPackCommandMutating(rawArgs: string): boolean {
  const first = tokenizeArgs(rawArgs)[0]?.toLowerCase() ?? "";
  return ["install", "add", "apply", "export", "rm", "remove", "delete"].includes(first);
}

/**
 * Unified `/pack` and `aeolus pack` command dispatcher across CLI, TUI, Telegram, and Web PWA.
 */
export async function applyPackCommand(
  rawArgs: string,
  opts?: PackDirOptions & { surface?: PackSurface },
): Promise<{ ok: boolean; message: string }> {
  const tokens = tokenizeArgs(rawArgs);
  const sub = (tokens[0] ?? "list").toLowerCase();
  const rest = tokens.slice(1);
  const baseDir = opts?.baseDir ?? BASE_AEOLUS_DIR;
  const profileDir = opts?.profileDir ?? AEOLUS_DIR;

  if (sub === "list" || sub === "ls" || sub === "catalog" || sub === "help" || sub === "-h" || sub === "--help") {
    return { ok: true, message: formatPackCatalog(opts) };
  }

  if (sub === "inspect" || sub === "info" || sub === "show") {
    const target = rest[0];
    if (!target) {
      return { ok: false, message: "Usage: `/pack inspect <id | path | owner/repo | https://...>`" };
    }
    const loaded = await loadSpecialistPackSource(target, opts);
    if (!loaded.ok) return { ok: false, message: loaded.error };
    const report = scanSpecialistPack(loaded.loaded.manifest, { profileDir, cwd: opts?.cwd });
    return {
      ok: report.verdict !== "blocked",
      message: formatPackSecurityCard(loaded.loaded, report),
    };
  }

  if (sub === "install" || sub === "add") {
    const force = rest.includes("--force") || rest.includes("-f");
    const target = rest.find((t) => !t.startsWith("-"));
    if (!target) {
      return { ok: false, message: "Usage: `/pack install <id | path | owner/repo | https://...> [--force]`" };
    }
    const res = await installSpecialistPack(target, { ...opts, force });
    return { ok: res.ok, message: res.message };
  }

  if (sub === "apply") {
    const rehatch = rest.includes("--rehatch") || rest.includes("--force");
    const enableWatches = rest.includes("--enable-watches");
    const enableSchedules = rest.includes("--enable-schedules");
    const target = rest.find((t) => !t.startsWith("-"));
    if (!target) {
      return { ok: false, message: "Usage: `/pack apply <id | path | owner/repo | https://...> [--rehatch]`" };
    }
    const loaded = await loadSpecialistPackSource(target, opts);
    if (!loaded.ok) return { ok: false, message: loaded.error };
    const report = scanSpecialistPack(loaded.loaded.manifest, { profileDir, cwd: opts?.cwd });
    if (report.verdict === "blocked") {
      return {
        ok: false,
        message: `🛑 Refused to apply pack \`${loaded.loaded.manifest.id}\` — security gate blocked it:\n\n${formatPackSecurityCard(loaded.loaded, report)}`,
      };
    }
    const applied = applySpecialistPackToProfile(loaded.loaded.manifest, {
      profileDir,
      cwd: opts?.cwd,
      surface: opts?.surface ?? "tui",
      rehatch,
      enableWatches,
      enableSchedules,
    });
    return {
      ok: applied.ok,
      message: `${applied.message}\n\n${formatPackSecurityCard(loaded.loaded, report)}`,
    };
  }

  if (sub === "export") {
    let outPath: string | undefined;
    let id: string | undefined;
    let name: string | undefined;
    let author: string | undefined;
    let includeSoul = false;
    for (let i = 0; i < rest.length; i++) {
      const tok = rest[i]!;
      if (tok === "--include-soul") {
        includeSoul = true;
      } else if (tok === "--id" && rest[i + 1]) {
        id = rest[++i];
      } else if (tok === "--name" && rest[i + 1]) {
        name = rest[++i];
      } else if (tok === "--author" && rest[i + 1]) {
        author = rest[++i];
      } else if (!tok.startsWith("-") && !outPath) {
        outPath = tok;
      }
    }
    const exported = exportProfileAsPack({
      profileDir,
      cwd: opts?.cwd,
      outPath,
      id,
      name,
      author,
      includeSoul,
    });
    return { ok: exported.ok, message: exported.message };
  }

  if (sub === "rm" || sub === "remove" || sub === "delete" || sub === "uninstall") {
    const target = rest[0];
    if (!target) {
      return { ok: false, message: "Usage: `/pack rm <pack-id>`" };
    }
    return removeInstalledPack(target, baseDir);
  }

  // Fallback: if user typed `/pack <known-id>`, show its inspection card!
  if (getBuiltinStarterPack(sub) || existsSync(join(getPacksRootDir(baseDir), sub, "pack.json"))) {
    const loaded = await loadSpecialistPackSource(sub, opts);
    if (loaded.ok) {
      const report = scanSpecialistPack(loaded.loaded.manifest, { profileDir, cwd: opts?.cwd });
      return { ok: true, message: formatPackSecurityCard(loaded.loaded, report) };
    }
  }

  return {
    ok: false,
    message: `Unknown /pack subcommand \`${sub}\`. Try: \`/pack list\`, \`/pack inspect <id>\`, \`/pack install <id|path|url>\`, \`/pack apply <id>\`, \`/pack export\`, or \`/pack rm <id>\`.`,
  };
}

export function getRegisteredPackOrAgentSpec(
  id: string,
  opts?: { dir?: string; cwd?: string; baseDir?: string },
): AgentTypeSpec | null {
  const clean = id.trim().toLowerCase();
  if (!clean) return null;
  const installedPath = join(getPacksRootDir(opts?.baseDir ?? BASE_AEOLUS_DIR), clean, "pack.json");
  if (existsSync(installedPath)) {
    try {
      const parsed = parseSpecialistPackManifest(JSON.parse(readFileSync(installedPath, "utf8")), clean);
      if (parsed.ok) return packManifestToAgentTypeSpec(parsed.manifest);
    } catch {
      // ignore
    }
  }
  const existing = getAgentTypeSpec(clean, { dir: opts?.dir, cwd: opts?.cwd });
  if (existing.id === clean) return existing;
  return null;
}
