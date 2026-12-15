import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  unlinkSync,
} from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import {
  AEOLUS_BACKUPS_DIR,
  backupConfigFile,
  writeTextAtomic,
} from "../setup/configBackup.js";
import { estimateTokens } from "../setup/identityTemplates.js";
import {
  DEFAULT_AGENT_TYPE_ID,
  getAgentTypeSpec,
  getSpecialistExtraFiles,
  resolveAgentTypeForDir,
  type AgentTypeDefaults,
  type AgentTypeSpec,
  type CoreFileSpec,
} from "./agentTypes.js";
import { AEOLUS_DIR } from "./discovery.js";
import { scanPromptSecurity, type PromptChannel } from "./memory.js";
import { getActiveProfile } from "./profile.js";
import {
  formatProactiveOneLiner,
  getDefaultProactiveConfig,
  seedProactivePresenceForAgent,
} from "./proactive.js";

export const BOOTSTRAP_FILE_NAME = "BOOTSTRAP.md";
export const ONBOARDING_STATE_FILE_NAME = "onboarding.json";

export type OnboardingStatus = "pending" | "completed" | "skipped";

export interface OnboardingState {
  version: 1;
  agentType: string;
  status: OnboardingStatus;
  seededAt?: string;
  completedAt?: string;
  skippedAt?: string;
  surface?: PromptChannel | "cli";
  hatchedFiles?: string[];
}

export interface HatchProposedFile {
  name: string;
  content: string;
  bytes: number;
  tokens: number;
  truncated: boolean;
  warnings: string[];
}

export interface ParsedHatchResult {
  /** User-facing assistant text with `<aeolus-hatch>...</aeolus-hatch>` blocks stripped. */
  cleanText: string;
  /** Whether a `<aeolus-hatch>` directive was detected. */
  found: boolean;
  /** True when the model emitted `<aeolus-hatch skip="true" />`. */
  skipRequested: boolean;
  /** Optional explicit agentType attribute on the directive. */
  agentType: string;
  /** Validated proposed files allowed by the active agent type. */
  files: HatchProposedFile[];
  /** Non-fatal parse/validation warnings (e.g. disallowed filenames, truncation, security notices). */
  warnings: string[];
}

export type PendingHatchStatus = "pending" | "approved" | "tweaking" | "skipped" | "superseded";

export interface PendingHatchRecord {
  id: string;
  agentType: string;
  status: PendingHatchStatus;
  createdAt: string;
  resolvedAt?: string;
  surface?: PromptChannel | "cli";
  files: HatchProposedFile[];
  warnings: string[];
  summary: {
    agentName?: string;
    sigil?: string;
    vibe?: string;
    userName?: string;
  };
}

export interface CommitHatchResult {
  ok: boolean;
  message: string;
  writtenFiles: string[];
  backupPaths: string[];
  bootstrapArchivedPath: string | null;
  record?: PendingHatchRecord;
  appliedDefaults?: AgentTypeDefaults;
  proactiveSeeded?: boolean;
}

function isSafeChildPath(filePath: string, rootDir: string): boolean {
  try {
    const realRoot = realpathSync(rootDir);
    const stat = lstatSync(filePath);
    if (stat.isSymbolicLink()) {
      const realTarget = realpathSync(filePath);
      const rel = relative(realRoot, realTarget);
      return !rel.startsWith("..") && resolve(realRoot, rel) === realTarget;
    }
    const realTarget = realpathSync(filePath);
    const rel = relative(realRoot, realTarget);
    return !rel.startsWith("..") && resolve(realRoot, rel) === realTarget;
  } catch {
    return false;
  }
}

export function getBootstrapPath(dir = AEOLUS_DIR): string {
  return join(dir, BOOTSTRAP_FILE_NAME);
}

export function getOnboardingStatePath(dir = AEOLUS_DIR): string {
  return join(dir, ONBOARDING_STATE_FILE_NAME);
}

export function getPendingHatchDir(dir = AEOLUS_DIR): string {
  return join(dir, "pending-hatch");
}

export function readOnboardingState(dir = AEOLUS_DIR): OnboardingState | null {
  const path = getOnboardingStatePath(dir);
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<OnboardingState>;
    if (
      parsed &&
      (parsed.status === "pending" || parsed.status === "completed" || parsed.status === "skipped")
    ) {
      return {
        version: 1,
        agentType:
          typeof parsed.agentType === "string" && parsed.agentType.trim()
            ? parsed.agentType.trim().toLowerCase()
            : DEFAULT_AGENT_TYPE_ID,
        status: parsed.status,
        seededAt: typeof parsed.seededAt === "string" ? parsed.seededAt : undefined,
        completedAt: typeof parsed.completedAt === "string" ? parsed.completedAt : undefined,
        skippedAt: typeof parsed.skippedAt === "string" ? parsed.skippedAt : undefined,
        surface: parsed.surface,
        hatchedFiles: Array.isArray(parsed.hatchedFiles)
          ? parsed.hatchedFiles.filter((x): x is string => typeof x === "string")
          : undefined,
      };
    }
  } catch {
    // Ignore corrupted state file
  }
  return null;
}

export function writeOnboardingState(
  state: OnboardingState,
  dir = AEOLUS_DIR,
): OnboardingState {
  mkdirSync(dir, { recursive: true });
  writeTextAtomic(getOnboardingStatePath(dir), `${JSON.stringify(state, null, 2)}\n`);
  return state;
}

/**
 * Returns true if any core identity-marker file for the agent type already exists and is non-empty.
 */
export function hasExistingIdentityFiles(
  dir = AEOLUS_DIR,
  agentTypeId?: string,
): boolean {
  const spec = agentTypeId ? getAgentTypeSpec(agentTypeId, { dir }) : resolveAgentTypeForDir(dir);
  for (const fileSpec of spec.coreFiles) {
    if (!fileSpec.identityMarker) continue;
    const p = join(dir, fileSpec.name);
    if (!existsSync(p)) continue;
    try {
      const content = readFileSync(p, "utf8").trim();
      if (content.length > 0) return true;
    } catch {
      // ignore unreadable file
    }
  }
  return false;
}

/**
 * True when `BOOTSTRAP.md` exists inside `dir` and onboarding has not been completed or skipped.
 */
export function isOnboardingActive(dir = AEOLUS_DIR): boolean {
  const bootstrapPath = getBootstrapPath(dir);
  if (!existsSync(bootstrapPath)) return false;
  if (!isSafeChildPath(bootstrapPath, dir)) return false;
  const state = readOnboardingState(dir);
  if (state && (state.status === "completed" || state.status === "skipped")) {
    return false;
  }
  try {
    return readFileSync(bootstrapPath, "utf8").trim().length > 0;
  } catch {
    return false;
  }
}

export interface EnsureBootstrapResult {
  seeded: boolean;
  active: boolean;
  reason: "seeded" | "already-seeded" | "already-configured" | "completed" | "skipped";
  bootstrapPath: string;
  agentType: string;
}

/**
 * Idempotently seeds `BOOTSTRAP.md` on a brand-new Aeolus instance or profile
 * when no core identity files exist and onboarding has not been completed or skipped.
 */
export function ensureBootstrapSeeded(
  dir = AEOLUS_DIR,
  opts?: { agentType?: string; surface?: PromptChannel | "cli"; now?: Date },
): EnsureBootstrapResult {
  const bootstrapPath = getBootstrapPath(dir);
  const existingState = readOnboardingState(dir);
  const spec = getAgentTypeSpec(opts?.agentType ?? existingState?.agentType, { dir });

  if (existingState?.status === "completed") {
    return {
      seeded: false,
      active: false,
      reason: "completed",
      bootstrapPath,
      agentType: spec.id,
    };
  }
  if (existingState?.status === "skipped") {
    return {
      seeded: false,
      active: false,
      reason: "skipped",
      bootstrapPath,
      agentType: spec.id,
    };
  }
  if (existsSync(bootstrapPath) && isSafeChildPath(bootstrapPath, dir)) {
    return {
      seeded: false,
      active: true,
      reason: "already-seeded",
      bootstrapPath,
      agentType: spec.id,
    };
  }
  if (hasExistingIdentityFiles(dir, spec.id)) {
    return {
      seeded: false,
      active: false,
      reason: "already-configured",
      bootstrapPath,
      agentType: spec.id,
    };
  }

  mkdirSync(dir, { recursive: true });
  writeTextAtomic(bootstrapPath, spec.bootstrapTemplate);
  writeOnboardingState(
    {
      version: 1,
      agentType: spec.id,
      status: "pending",
      seededAt: (opts?.now ?? new Date()).toISOString(),
      surface: opts?.surface,
    },
    dir,
  );

  return {
    seeded: true,
    active: true,
    reason: "seeded",
    bootstrapPath,
    agentType: spec.id,
  };
}

/**
 * Explicitly starts or restarts conversational onboarding (`/onboard` or `aeolus onboard`).
 * Never deletes existing identity files — they remain intact until the user approves a Hatch Card.
 */
export function startConversationalOnboarding(
  dir = AEOLUS_DIR,
  opts?: { agentType?: string; surface?: PromptChannel | "cli"; now?: Date },
): { bootstrapPath: string; agentType: string; hadExistingIdentity: boolean } {
  const spec = getAgentTypeSpec(opts?.agentType ?? resolveAgentTypeForDir(dir).id, { dir });
  const bootstrapPath = getBootstrapPath(dir);
  const hadExistingIdentity = hasExistingIdentityFiles(dir, spec.id);

  mkdirSync(dir, { recursive: true });
  writeTextAtomic(bootstrapPath, spec.bootstrapTemplate);
  writeOnboardingState(
    {
      version: 1,
      agentType: spec.id,
      status: "pending",
      seededAt: (opts?.now ?? new Date()).toISOString(),
      surface: opts?.surface,
    },
    dir,
  );

  return { bootstrapPath, agentType: spec.id, hadExistingIdentity };
}

function archiveAndRemoveBootstrap(
  dir = AEOLUS_DIR,
  backupsDir = join(dir, "backups"),
  now = new Date(),
): string | null {
  const bootstrapPath = getBootstrapPath(dir);
  if (!existsSync(bootstrapPath)) return null;
  let archivedPath: string | null = null;
  try {
    if (isSafeChildPath(bootstrapPath, dir)) {
      archivedPath = backupConfigFile(bootstrapPath, "post-onboard", backupsDir, undefined, now);
    }
    unlinkSync(bootstrapPath);
  } catch {
    // Best-effort cleanup
  }
  return archivedPath;
}

/**
 * Archives/removes `BOOTSTRAP.md`, clears any pending hatch cards, and marks onboarding skipped.
 */
export function skipOnboarding(
  dir = AEOLUS_DIR,
  opts?: { surface?: PromptChannel | "cli"; backupsDir?: string; now?: Date },
): { archivedPath: string | null; state: OnboardingState } {
  const now = opts?.now ?? new Date();
  const prev = readOnboardingState(dir);
  const archivedPath = archiveAndRemoveBootstrap(
    dir,
    opts?.backupsDir ?? join(dir, "backups"),
    now,
  );
  // Mark any pending hatch records skipped and prune old resolved records
  for (const rec of listPendingHatches(dir)) {
    if (rec.status === "pending" || rec.status === "tweaking") {
      updatePendingHatchStatus(rec.id, "skipped", dir, now);
    }
  }
  pruneResolvedPendingHatches(dir);
  const state = writeOnboardingState(
    {
      version: 1,
      agentType: prev?.agentType ?? DEFAULT_AGENT_TYPE_ID,
      status: "skipped",
      seededAt: prev?.seededAt,
      skippedAt: now.toISOString(),
      surface: opts?.surface ?? prev?.surface,
    },
    dir,
  );
  return { archivedPath, state };
}

function trimToUtf8Bytes(text: string, maxBytes: number): { text: string; truncated: boolean } {
  const buf = Buffer.from(text, "utf8");
  if (buf.length <= maxBytes) return { text, truncated: false };
  const sliced = buf.subarray(0, maxBytes).toString("utf8").replace(/\uFFFD+$/, "");
  return {
    text: `${sliced.trimEnd()}\n… [trimmed to ${maxBytes}B cache budget]`,
    truncated: true,
  };
}

function parseXmlAttr(attrs: string, name: string): string | undefined {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
  const match = re.exec(attrs);
  return match ? (match[1] ?? match[2] ?? "").trim() : undefined;
}

function findAllowedFileSpec(spec: AgentTypeSpec, rawName: string): CoreFileSpec | undefined {
  const cleanBase = basename(rawName.trim());
  if (!cleanBase || cleanBase !== rawName.trim() || rawName.includes("..") || rawName.includes("/") || rawName.includes("\\")) {
    return undefined;
  }
  return spec.coreFiles.find((f) => f.name.toLowerCase() === cleanBase.toLowerCase());
}

/**
 * Strips closed `<aeolus-hatch ...>...</aeolus-hatch>` / `<aeolus-hatch ... />` blocks
 * as well as in-flight unclosed `<aeolus-hatch...` streaming tails so raw XML never renders in UI.
 */
export function stripHatchXmlForDisplay(rawText: string): string {
  if (!rawText || !rawText.includes("<aeolus-hatch")) return rawText;
  let cleaned = rawText.replace(/<aeolus-hatch\b[^>]*?(?:\/>|>[\s\S]*?<\/aeolus-hatch>)/gi, "");
  const openIdx = cleaned.search(/<aeolus-hatch\b/i);
  if (openIdx >= 0) {
    cleaned = cleaned.slice(0, openIdx);
  }
  return cleaned.replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * Parses and strips `<aeolus-hatch>...</aeolus-hatch>` (or `<aeolus-hatch skip="true" />`)
 * from assistant output, validating filenames against the active `AgentTypeSpec`,
 * enforcing cache byte ceilings, and running prompt-security scanning.
 */
export function parseHatchDirectives(
  rawText: string,
  opts?: { agentType?: string; dir?: string },
): ParsedHatchResult {
  const resolvedSpec = opts?.agentType
    ? getAgentTypeSpec(opts.agentType, { dir: opts?.dir })
    : resolveAgentTypeForDir(opts?.dir ?? AEOLUS_DIR);

  const hatchRe = /<aeolus-hatch\b([^>]*?)(?:\/>|>([\s\S]*?)<\/aeolus-hatch>)/gi;
  let found = false;
  let skipRequested = false;
  let activeSpec = resolvedSpec;
  const filesByName = new Map<string, HatchProposedFile>();
  const warnings: string[] = [];

  const cleanText = rawText
    .replace(hatchRe, (_whole, attrsRaw: string, body?: string) => {
      found = true;
      const attrs = attrsRaw ?? "";
      const explicitType = parseXmlAttr(attrs, "agentType") ?? parseXmlAttr(attrs, "type");
      if (explicitType) {
        activeSpec = getAgentTypeSpec(explicitType, { dir: opts?.dir });
      }
      const skipAttr = parseXmlAttr(attrs, "skip");
      if (skipAttr && /^(?:true|1|yes)$/i.test(skipAttr)) {
        skipRequested = true;
        return "";
      }

      if (!body) return "";
      const fileRe = /<file\b([^>]*?)>([\s\S]*?)<\/file>/gi;
      let fileMatch: RegExpExecArray | null;
      while ((fileMatch = fileRe.exec(body)) !== null) {
        const fileAttrs = fileMatch[1] ?? "";
        const rawName = parseXmlAttr(fileAttrs, "name") ?? "";
        const allowed = findAllowedFileSpec(activeSpec, rawName);
        if (!allowed) {
          warnings.push(`Ignored unsupported hatch file "${rawName || "(unnamed)"}"`);
          continue;
        }
        const rawBody = (fileMatch[2] ?? "").trim();
        if (!rawBody) continue;

        const scan = scanPromptSecurity(rawBody);
        const fileWarnings: string[] = [];
        if (!scan.safe) {
          fileWarnings.push(...scan.findings);
          warnings.push(`${allowed.name}: security notice (${scan.findings.join(", ")})`);
        }
        const cleaned = scan.cleanedText.trim();
        if (!cleaned) continue;

        const { text, truncated } = trimToUtf8Bytes(cleaned, allowed.maxBytes);
        if (truncated) {
          warnings.push(`${allowed.name} trimmed to ${allowed.maxBytes}B budget`);
        }
        const normalizedText = `${text.trimEnd()}\n`;
        const bytes = Buffer.byteLength(normalizedText, "utf8");
        filesByName.set(allowed.name, {
          name: allowed.name,
          content: normalizedText,
          bytes,
          tokens: estimateTokens(normalizedText),
          truncated,
          warnings: fileWarnings,
        });
      }
      return "";
    })
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  // Order files according to the agent type's coreFiles order
  const orderedFiles: HatchProposedFile[] = [];
  for (const spec of activeSpec.coreFiles) {
    const f = filesByName.get(spec.name);
    if (f) orderedFiles.push(f);
  }

  return {
    cleanText,
    found,
    skipRequested,
    agentType: activeSpec.id,
    files: orderedFiles,
    warnings,
  };
}

function extractBulletField(markdown: string, keys: string[]): string | undefined {
  for (const key of keys) {
    const re = new RegExp(`^\\s*(?:[-*]\\s*)?(?:\\*\\*)?${key}(?:\\*\\*)?\\s*[:—-]\\s*(.+)$`, "im");
    const m = re.exec(markdown);
    if (m?.[1]) {
      const cleaned = m[1].replace(/\*\*/g, "").trim();
      if (cleaned) return cleaned.slice(0, 80);
    }
  }
  return undefined;
}

export function extractHatchSummary(
  files: readonly HatchProposedFile[],
): PendingHatchRecord["summary"] {
  const identity = files.find((f) => f.name === "IDENTITY.md")?.content ?? "";
  const soul = files.find((f) => f.name === "SOUL.md")?.content ?? "";
  const user = files.find((f) => f.name === "USER.md")?.content ?? "";

  return {
    agentName:
      extractBulletField(identity, ["Name", "Call me"]) ??
      extractBulletField(soul, ["Name"]),
    sigil: extractBulletField(identity, ["Sigil", "Element", "Emoji", "Symbol"]),
    vibe: extractBulletField(identity, ["Vibe", "Tone", "Archetype", "Style"]),
    userName: extractBulletField(user, ["Name", "Human", "Operator", "Call them"]),
  };
}

export function stagePendingHatch(
  parsed: ParsedHatchResult,
  opts?: { dir?: string; surface?: PromptChannel | "cli"; now?: Date },
): PendingHatchRecord {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const pendingDir = getPendingHatchDir(dir);
  mkdirSync(pendingDir, { recursive: true });
  const now = opts?.now ?? new Date();

  // Supersede any older open hatch cards so only the newest proposal stays active
  for (const existing of listPendingHatches(dir)) {
    if (existing.status === "pending" || existing.status === "tweaking") {
      updatePendingHatchStatus(existing.id, "superseded", dir, now);
    }
  }

  const id = `hatch_${now.getTime().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

  const record: PendingHatchRecord = {
    id,
    agentType: parsed.agentType,
    status: "pending",
    createdAt: now.toISOString(),
    surface: opts?.surface,
    files: parsed.files,
    warnings: parsed.warnings,
    summary: extractHatchSummary(parsed.files),
  };

  writeTextAtomic(join(pendingDir, `${id}.json`), `${JSON.stringify(record, null, 2)}\n`);
  pruneResolvedPendingHatches(dir);
  return record;
}

/**
 * Deletes older resolved (`approved`, `superseded`, `skipped`) pending-hatch records,
 * retaining all active (`pending`, `tweaking`) records plus the `keepRecent` newest resolved ones.
 */
export function pruneResolvedPendingHatches(dir = AEOLUS_DIR, keepRecent = 5): number {
  const pendingDir = getPendingHatchDir(dir);
  if (!existsSync(pendingDir)) return 0;
  const resolved = listPendingHatches(dir).filter(
    (r) => r.status !== "pending" && r.status !== "tweaking",
  );
  const maxKeep = Math.max(0, Math.floor(keepRecent));
  if (resolved.length <= maxKeep) return 0;
  let removed = 0;
  for (const rec of resolved.slice(maxKeep)) {
    try {
      const target = join(pendingDir, `${rec.id}.json`);
      if (existsSync(target) && isSafeChildPath(target, pendingDir)) {
        unlinkSync(target);
        removed++;
      }
    } catch {
      // Best-effort cleanup
    }
  }
  return removed;
}

export function getPendingHatch(id: string, dir = AEOLUS_DIR): PendingHatchRecord | null {
  if (!/^hatch_[a-z0-9_]+$/i.test(id)) return null;
  const path = join(getPendingHatchDir(dir), `${id}.json`);
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as PendingHatchRecord;
  } catch {
    return null;
  }
}

export function listPendingHatches(dir = AEOLUS_DIR): PendingHatchRecord[] {
  const pendingDir = getPendingHatchDir(dir);
  if (!existsSync(pendingDir)) return [];
  const records: PendingHatchRecord[] = [];
  for (const entry of readdirSync(pendingDir)) {
    if (!entry.startsWith("hatch_") || !entry.endsWith(".json")) continue;
    try {
      const rec = JSON.parse(readFileSync(join(pendingDir, entry), "utf8")) as PendingHatchRecord;
      if (rec?.id && Array.isArray(rec.files)) {
        records.push(rec);
      }
    } catch {
      // skip malformed record
    }
  }
  return records.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function getLatestPendingHatch(dir = AEOLUS_DIR): PendingHatchRecord | null {
  return (
    listPendingHatches(dir).find(
      (r) => r.status === "pending" || r.status === "tweaking",
    ) ?? null
  );
}

export function updatePendingHatchStatus(
  id: string,
  status: PendingHatchStatus,
  dir = AEOLUS_DIR,
  now = new Date(),
): PendingHatchRecord | null {
  const rec = getPendingHatch(id, dir);
  if (!rec) return null;
  const updated: PendingHatchRecord = {
    ...rec,
    status,
    resolvedAt: status === "pending" ? undefined : now.toISOString(),
  };
  writeTextAtomic(
    join(getPendingHatchDir(dir), `${id}.json`),
    `${JSON.stringify(updated, null, 2)}\n`,
  );
  return updated;
}

/**
 * Atomically commits a staged Hatch Card:
 * 1. Backs up any pre-existing core files
 * 2. Writes all hatched core files into `AEOLUS_DIR`
 * 3. Archives & deletes `BOOTSTRAP.md`
 * 4. Marks `onboarding.json` as `"completed"` and resolves the pending hatch record
 */
export function commitPendingHatch(
  id: string,
  opts?: { dir?: string; backupsDir?: string; surface?: PromptChannel | "cli"; now?: Date },
): CommitHatchResult {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const backupsDir = opts?.backupsDir ?? (dir === AEOLUS_DIR ? AEOLUS_BACKUPS_DIR : join(dir, "backups"));
  const now = opts?.now ?? new Date();
  const rec = getPendingHatch(id, dir);

  if (!rec) {
    return {
      ok: false,
      message: `Staged hatch "${id}" not found.`,
      writtenFiles: [],
      backupPaths: [],
      bootstrapArchivedPath: null,
    };
  }
  if (rec.status === "approved") {
    return {
      ok: false,
      message: "This Hatch Card has already been activated.",
      writtenFiles: [],
      backupPaths: [],
      bootstrapArchivedPath: null,
      record: rec,
    };
  }
  if (rec.files.length === 0) {
    return {
      ok: false,
      message: "Staged hatch contains no valid core files.",
      writtenFiles: [],
      backupPaths: [],
      bootstrapArchivedPath: null,
      record: rec,
    };
  }

  const spec = getAgentTypeSpec(rec.agentType, { dir });
  mkdirSync(dir, { recursive: true });
  const writtenFiles: string[] = [];
  const backupPaths: string[] = [];

  for (const file of rec.files) {
    const allowed = findAllowedFileSpec(spec, file.name);
    if (!allowed) continue;
    const targetPath = join(dir, allowed.name);
    const alreadyExists = existsSync(targetPath) && isSafeChildPath(targetPath, dir);
    const { backupPath } = writeTextAtomic(targetPath, file.content, {
      backupReason: alreadyExists ? "pre-hatch" : undefined,
      backupsDir,
      now,
    });
    if (backupPath) {
      backupPaths.push(backupPath);
    }
    writtenFiles.push(allowed.name);
  }

  const bootstrapArchivedPath = archiveAndRemoveBootstrap(dir, backupsDir, now);
  const prevState = readOnboardingState(dir);
  writeOnboardingState(
    {
      version: 1,
      agentType: spec.id,
      status: "completed",
      seededAt: prevState?.seededAt,
      completedAt: now.toISOString(),
      surface: opts?.surface ?? rec.surface ?? prevState?.surface,
      hatchedFiles: writtenFiles,
    },
    dir,
  );

  const approvedRec = updatePendingHatchStatus(rec.id, "approved", dir, now) ?? rec;
  pruneResolvedPendingHatches(dir);

  const proactiveSeed = seedProactivePresenceForAgent(spec.id, { dir, now });

  const label = approvedRec.summary.agentName
    ? `${approvedRec.summary.agentName}${approvedRec.summary.sigil ? ` ${approvedRec.summary.sigil}` : ""}`
    : "Your Aeolus instance";

  const presenceNote =
    proactiveSeed.seeded && proactiveSeed.file
      ? `\n✨ Proactive presence armed: \`${formatProactiveOneLiner(proactiveSeed.file.config)}\` (\`/presence\` to tune or pause).`
      : "";
  const quickWinsNote =
    "\n\n**Next 60s:** `/briefing` (daily brief) · `/remind in 30m ...` · `/project add` · `/connect gmail` (250+ apps) · `/fleet council <question>`";

  return {
    ok: true,
    message: `✦ **${label} is awake.** Activated ${writtenFiles.map((f) => `\`${f}\``).join(", ")}, archived \`BOOTSTRAP.md\`, and refreshed your session.${presenceNote}${quickWinsNote}`,
    writtenFiles,
    backupPaths,
    bootstrapArchivedPath,
    record: approvedRec,
    ...(spec.defaults ? { appliedDefaults: spec.defaults } : {}),
    ...(proactiveSeed.seeded ? { proactiveSeeded: true } : {}),
  };
}

export function formatHatchPreviewCard(rec: PendingHatchRecord, dir = AEOLUS_DIR): string {
  const spec = getAgentTypeSpec(rec.agentType, { dir });
  const lines: string[] = [`${spec.icon} **Aeolus Hatch Card — Ready to Activate**`];
  const profile = getActiveProfile();
  if (profile) {
    lines.push(`- Profile: \`${profile}\` · Agent type: \`${spec.id}\` (${spec.label})`);
  } else {
    lines.push(`- Agent type: \`${spec.id}\` (${spec.label})`);
  }
  if (spec.defaults?.effort || spec.defaults?.guardianMode || spec.defaults?.proactiveCheckIns) {
    const defParts: string[] = [];
    if (spec.defaults.effort) defParts.push(`effort=${spec.defaults.effort}`);
    if (spec.defaults.guardianMode) defParts.push(`guardian=${spec.defaults.guardianMode}`);
    if (spec.defaults.proactiveCheckIns) defParts.push("proactive=on");
    lines.push(`- Smart defaults: \`${defParts.join(" · ")}\``);
  }
  if (spec.defaults?.proactiveCheckIns) {
    const previewCfg = getDefaultProactiveConfig(spec.id, { dir, enabled: true });
    lines.push(
      `- Proactive presence: \`${formatProactiveOneLiner(previewCfg)}\` (\`/presence off\` to pause)`,
    );
  }
  if (rec.summary.agentName) {
    lines.push(
      `- Name: **${rec.summary.agentName}**${rec.summary.sigil ? ` (${rec.summary.sigil})` : ""}`,
    );
  }
  if (rec.summary.vibe) {
    lines.push(`- Vibe: ${rec.summary.vibe}`);
  }
  if (rec.summary.userName) {
    lines.push(`- Human: **${rec.summary.userName}**`);
  }

  const totalTokens = rec.files.reduce((sum, f) => sum + f.tokens, 0);
  lines.push("");
  lines.push(`**Core files (${totalTokens} est. tokens):**`);
  for (const file of rec.files) {
    const firstNonHeader = file.content
      .split("\n")
      .map((l) => l.trim())
      .find((l) => l.length > 0 && !l.startsWith("#"));
    const snippet = firstNonHeader
      ? ` — ${firstNonHeader.slice(0, 72)}${firstNonHeader.length > 72 ? "…" : ""}`
      : "";
    lines.push(`- \`${file.name}\` (${file.bytes}B / ~${file.tokens} tok)${snippet}`);
  }

  if (rec.warnings.length > 0) {
    lines.push("");
    lines.push(`⚠ ${rec.warnings.slice(0, 3).join("; ")}`);
  }

  return lines.join("\n");
}

export function formatHatchFullFiles(rec: PendingHatchRecord): string {
  const sections = rec.files.map(
    (f) => `**${f.name}** (${f.bytes}B · ~${f.tokens} tok)\n\`\`\`markdown\n${f.content.trimEnd()}\n\`\`\``,
  );
  return sections.join("\n\n");
}

export function buildFirstBreathGreeting(opts?: {
  profile?: string;
  agentType?: string;
  dir?: string;
}): string {
  const spec = getAgentTypeSpec(opts?.agentType, { dir: opts?.dir });
  const profileLine = opts?.profile
    ? ` on your \`${opts.profile}\` profile`
    : "";
  const isSpecialist = spec.id !== DEFAULT_AGENT_TYPE_ID;
  const extraFiles = getSpecialistExtraFiles(spec);
  const titleLine = isSpecialist
    ? `${spec.icon} **First Breath — ${spec.label} (Aeolus)**`
    : `🌬 **First Breath — Aeolus**`;
  const introLine = isSpecialist
    ? `A fresh **${spec.label}** instance just woke up${profileLine} — ${spec.description}.${extraFiles.length > 0 ? ` We'll shape \`${extraFiles.join("`, `")}\` alongside your core identity.` : ""}`
    : `The winds are still. A fresh Aeolus instance just woke up${profileLine} — no name, no preset persona, no assumptions yet.`;
  const defParts: string[] = [];
  if (spec.defaults?.effort) defParts.push(`effort=${spec.defaults.effort}`);
  if (spec.defaults?.guardianMode) defParts.push(`guardian=${spec.defaults.guardianMode}`);
  const defaultsLine =
    isSpecialist && defParts.length > 0
      ? `\n_Smart defaults: \`${defParts.join(" · ")}\` (never overrides your explicit config or YOLO)._`
      : "";
  return [
    titleLine,
    "",
    introLine + defaultsLine,
    "",
    "Just reply naturally to shape who we are to each other: what would you like to call me, what vibe or working style fits you best, and what should I call you?",
    "",
    "_(Or tap **Skip** / run `/onboard skip` if you'd rather start blank.)_",
  ].join("\n");
}
