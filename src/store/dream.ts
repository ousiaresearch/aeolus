import { createHash, randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { AEOLUS_BACKUPS_DIR, writeTextAtomic } from "../setup/configBackup.js";
import { defaultCommandRunner, type CommandRunner } from "../setup/preflight.js";
import { AEOLUS_DIR, loadTuiConfig } from "./discovery.js";
import { readFleetRelayAudit } from "./fleetRelay.js";
import {
  extractMechanicalAnchors,
  formatAnchorIndexMarkdown,
  MAX_MEMORY_BYTES,
  scanPromptSecurity,
  type AnchorMessageInput,
} from "./memory.js";
import { resolveAuxiliaryModel, type FirstPartyQuotaSnapshot } from "./quota.js";
import { redactSecrets } from "./redact.js";
import { appendChemistryEntry, getChemistryPath, readChemistryText } from "./chemistry.js";

export const MEMORY_AUDIT_FILE_NAME = "memory-audit.jsonl";
export const OPEN_THREADS_HEADING = "## Open Threads";
export const DREAM_FACTS_HEADING = "## Consolidated Memory";
export const MAX_OPEN_THREADS = 6;

export type DreamTrigger = "idle_pause" | "quiet_hours" | "manual";

export interface MemoryAuditBlockedItem {
  kind: "fact" | "thread" | "chemistry";
  text: string;
  reasons: string[];
}

export interface MemoryAuditEntry {
  id: string;
  timestamp: string;
  source: "dream" | "manual_dream" | "undo";
  trigger: DreamTrigger;
  modelUsed?: string;
  addedFacts: string[];
  addedThreads: string[];
  resolvedThreads: string[];
  addedChemistry?: string[];
  skippedDuplicates: number;
  trimmedOldDreamCount?: number;
  blockedSecurity: MemoryAuditBlockedItem[];
  backupPath: string | null;
  chemistryBackupPath?: string | null;
  revertedAuditId?: string;
  bytesBefore: number;
  bytesAfter: number;
  messageCountScanned: number;
}

export interface DreamConsolidationResult {
  ok: boolean;
  changed: boolean;
  addedFacts: string[];
  addedThreads: string[];
  resolvedThreads: string[];
  addedChemistry?: string[];
  skippedDuplicates: number;
  blockedSecurity: MemoryAuditBlockedItem[];
  backupPath: string | null;
  auditEntry?: MemoryAuditEntry;
  modelUsed?: string;
  message: string;
}

export interface UndoDreamResult {
  ok: boolean;
  message: string;
  revertedAuditId?: string;
  restoredFrom?: string;
}

const DREAM_JSON_SCHEMA = JSON.stringify({
  type: "object",
  properties: {
    facts: {
      type: "array",
      items: { type: "string" },
      maxItems: 3,
      description:
        "Up to 3 concise, durable cross-session facts, preferences, or project invariants not already in MEMORY.md.",
    },
    openThreads: {
      type: "array",
      items: { type: "string" },
      maxItems: 3,
      description:
        "Up to 3 active unfinished threads/arcs worth following up on naturally later (e.g. a build in progress, an open question, a creative/life arc).",
    },
    resolvedThreads: {
      type: "array",
      items: { type: "string" },
      maxItems: 4,
      description:
        "Existing open threads from MEMORY.md that are clearly finished or no longer relevant.",
    },
    chemistryLessons: {
      type: "array",
      items: { type: "string" },
      maxItems: 2,
      description:
        "Optional 0-2 conservative relational or craft lessons for CHEMISTRY.md (working rhythms, creative taste, sparring calibration, or explicit user boundaries — separate from dry project facts).",
    },
  },
  required: ["facts", "openThreads", "resolvedThreads"],
});

export function getMemoryAuditPath(dir = AEOLUS_DIR): string {
  return join(dir, MEMORY_AUDIT_FILE_NAME);
}

function normalizeForMatch(text: string): string {
  return text
    .toLowerCase()
    .replace(/^-\s*/, "")
    .replace(/^\[\d{4}-\d{2}-\d{2}\]\s*/g, "")
    .replace(/^\(dream\)\s*/i, "")
    .replace(/[^a-z0-9\s/._-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenizeForSimilarity(text: string): Set<string> {
  const norm = normalizeForMatch(text);
  const tokens = norm.split(" ").filter((t) => t.length >= 3);
  return new Set(tokens);
}

export function isNearDuplicateText(a: string, b: string, threshold = 0.72): boolean {
  const na = normalizeForMatch(a);
  const nb = normalizeForMatch(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.length >= 12 && nb.length >= 12 && (na.includes(nb) || nb.includes(na))) {
    return true;
  }
  const ta = tokenizeForSimilarity(na);
  const tb = tokenizeForSimilarity(nb);
  if (ta.size === 0 || tb.size === 0) return false;
  let overlap = 0;
  for (const tok of ta) {
    if (tb.has(tok)) overlap++;
  }
  const denom = Math.min(ta.size, tb.size);
  return denom > 0 && overlap / denom >= threshold;
}

function stripBulletPrefix(line: string): string {
  return line
    .trim()
    .replace(/^[-*]\s+/, "")
    .replace(/^\[\d{4}-\d{2}-\d{2}\]\s*/, "")
    .replace(/^\(dream\)\s*/i, "")
    .trim();
}

interface SplitMemorySections {
  prefixLines: string[];
  dreamFactLines: string[];
  openThreadLines: string[];
  suffixLines: string[];
}

function splitMemorySections(raw: string): SplitMemorySections {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const prefixLines: string[] = [];
  const dreamFactLines: string[] = [];
  const openThreadLines: string[] = [];
  const suffixLines: string[] = [];

  let section: "prefix" | "dream" | "threads" | "suffix" = "prefix";
  let seenManaged = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^##\s+Consolidated Memory\s*$/i.test(trimmed)) {
      section = "dream";
      seenManaged = true;
      continue;
    }
    if (/^##\s+Open Threads\s*$/i.test(trimmed)) {
      section = "threads";
      seenManaged = true;
      continue;
    }
    if (/^##\s+/.test(trimmed) && (section === "dream" || section === "threads")) {
      section = "suffix";
    }
    if (section === "dream") {
      if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
        dreamFactLines.push(trimmed);
      }
    } else if (section === "threads") {
      if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
        openThreadLines.push(trimmed);
      }
    } else if (section === "suffix" || seenManaged) {
      suffixLines.push(line);
    } else {
      prefixLines.push(line);
    }
  }

  return { prefixLines, dreamFactLines, openThreadLines, suffixLines };
}

function assembleMemorySections(parts: SplitMemorySections): string {
  const blocks: string[] = [];
  const prefix = parts.prefixLines.join("\n").trim();
  if (prefix) {
    blocks.push(prefix);
  } else {
    blocks.push("# MEMORY.md — Durable Facts (Keep Under 2 KB)");
  }
  const suffix = parts.suffixLines.join("\n").trim();
  if (suffix) {
    blocks.push(suffix);
  }
  if (parts.dreamFactLines.length > 0) {
    blocks.push(`${DREAM_FACTS_HEADING}\n${parts.dreamFactLines.join("\n")}`);
  }
  if (parts.openThreadLines.length > 0) {
    blocks.push(`${OPEN_THREADS_HEADING}\n${parts.openThreadLines.join("\n")}`);
  }
  return blocks.join("\n\n").trimEnd() + "\n";
}

export function parseOpenThreadsFromMemory(memoryText: string): string[] {
  const { openThreadLines } = splitMemorySections(memoryText);
  return openThreadLines.map(stripBulletPrefix).filter(Boolean);
}

export function readActiveOpenThreads(dir = AEOLUS_DIR): string[] {
  const filePath = join(dir, "MEMORY.md");
  if (!existsSync(filePath)) return [];
  try {
    return parseOpenThreadsFromMemory(readFileSync(filePath, "utf-8"));
  } catch {
    return [];
  }
}

export function computeConversationFingerprint(messages: AnchorMessageInput[]): string {
  const recent = messages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .slice(-16)
    .map((m) => `${m.role}:${m.content.trim().slice(0, 240)}`);
  if (recent.length === 0) return "";
  return createHash("sha256").update(recent.join("\n")).digest("hex").slice(0, 16);
}

export function applyDreamUpdatesToMemoryText(
  existing: string,
  updates: {
    facts: string[];
    openThreads: string[];
    resolvedThreads: string[];
    now?: Date;
    maxBytes?: number;
  },
): {
  nextContent: string;
  changed: boolean;
  addedFacts: string[];
  addedThreads: string[];
  resolvedThreads: string[];
  skippedDuplicates: number;
  trimmedOldDreamCount: number;
} {
  const now = updates.now ?? new Date();
  const maxBytes = updates.maxBytes ?? MAX_MEMORY_BYTES;
  const dateTag = now.toISOString().slice(0, 10);
  const parts = splitMemorySections(existing);

  const allExistingFactTexts: string[] = [
    ...parts.prefixLines,
    ...parts.suffixLines,
    ...parts.dreamFactLines,
  ]
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"))
    .map(stripBulletPrefix);

  const addedFacts: string[] = [];
  let skippedDuplicates = 0;

  for (const raw of updates.facts) {
    const cleaned = raw.trim().replace(/\s+/g, " ");
    if (cleaned.length < 6) continue;
    const dup =
      allExistingFactTexts.some((e) => isNearDuplicateText(e, cleaned)) ||
      addedFacts.some((e) => isNearDuplicateText(e, cleaned));
    if (dup) {
      skippedDuplicates++;
      continue;
    }
    addedFacts.push(cleaned);
    parts.dreamFactLines.push(`- [${dateTag}] (dream) ${cleaned}`);
  }

  // Resolve completed open threads
  const resolvedMatches: string[] = [];
  if (updates.resolvedThreads.length > 0 && parts.openThreadLines.length > 0) {
    const kept: string[] = [];
    for (const line of parts.openThreadLines) {
      const text = stripBulletPrefix(line);
      const isResolved = updates.resolvedThreads.some((r) =>
        isNearDuplicateText(text, r, 0.55),
      );
      if (isResolved) {
        resolvedMatches.push(text);
      } else {
        kept.push(line);
      }
    }
    parts.openThreadLines = kept;
  }

  // Add new open threads (deduped against remaining threads)
  const existingThreadTexts = parts.openThreadLines.map(stripBulletPrefix);
  const addedThreads: string[] = [];
  for (const raw of updates.openThreads) {
    const cleaned = raw.trim().replace(/\s+/g, " ");
    if (cleaned.length < 6) continue;
    const dup =
      existingThreadTexts.some((e) => isNearDuplicateText(e, cleaned, 0.65)) ||
      addedThreads.some((e) => isNearDuplicateText(e, cleaned, 0.65));
    if (dup) {
      skippedDuplicates++;
      continue;
    }
    addedThreads.push(cleaned);
    parts.openThreadLines.push(`- [${dateTag}] ${cleaned}`);
  }

  // Keep open threads concise (newest MAX_OPEN_THREADS)
  if (parts.openThreadLines.length > MAX_OPEN_THREADS) {
    parts.openThreadLines = parts.openThreadLines.slice(-MAX_OPEN_THREADS);
  }

  // Enforce hard byte budget by trimming oldest dream-added facts first, never touching user prose
  let trimmedOldDreamCount = 0;
  let nextContent = assembleMemorySections(parts);
  while (
    Buffer.byteLength(nextContent, "utf8") > maxBytes &&
    parts.dreamFactLines.length > Math.max(1, addedFacts.length)
  ) {
    parts.dreamFactLines.shift();
    trimmedOldDreamCount++;
    nextContent = assembleMemorySections(parts);
  }
  while (
    Buffer.byteLength(nextContent, "utf8") > maxBytes &&
    parts.openThreadLines.length > Math.max(1, addedThreads.length)
  ) {
    parts.openThreadLines.shift();
    trimmedOldDreamCount++;
    nextContent = assembleMemorySections(parts);
  }

  const changed =
    addedFacts.length > 0 || addedThreads.length > 0 || resolvedMatches.length > 0;

  return {
    nextContent,
    changed,
    addedFacts,
    addedThreads,
    resolvedThreads: resolvedMatches,
    skippedDuplicates,
    trimmedOldDreamCount,
  };
}

export function appendMemoryAuditEntry(entry: MemoryAuditEntry, dir = AEOLUS_DIR): void {
  mkdirSync(dir, { recursive: true });
  const filePath = getMemoryAuditPath(dir);
  appendFileSync(filePath, JSON.stringify(entry) + "\n", "utf-8");
}

export function readMemoryAuditLog(dir = AEOLUS_DIR, limit = 15): MemoryAuditEntry[] {
  const filePath = getMemoryAuditPath(dir);
  if (!existsSync(filePath)) return [];
  try {
    const raw = readFileSync(filePath, "utf-8").trim();
    if (!raw) return [];
    const lines = raw.split("\n").filter(Boolean);
    const entries: MemoryAuditEntry[] = [];
    for (const line of lines) {
      try {
        entries.push(JSON.parse(line) as MemoryAuditEntry);
      } catch {
        // skip malformed audit line
      }
    }
    return entries.slice(-limit).reverse();
  } catch {
    return [];
  }
}

/**
 * Reverts the most recent dream consolidation auto-write using its atomic pre-dream backup.
 */
export function undoLastDreamWrite(opts?: {
  dir?: string;
  backupsDir?: string;
  now?: Date;
}): UndoDreamResult {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const backupsDir = opts?.backupsDir ?? AEOLUS_BACKUPS_DIR;
  const now = opts?.now ?? new Date();
  const entries = readMemoryAuditLog(dir, 50);

  const alreadyReverted = new Set<string>(
    entries
      .filter((e) => e.source === "undo" && e.revertedAuditId)
      .map((e) => e.revertedAuditId!),
  );

  const target = entries.find(
    (e) =>
      (e.source === "dream" || e.source === "manual_dream") &&
      !alreadyReverted.has(e.id) &&
      e.backupPath &&
      existsSync(e.backupPath),
  );

  if (!target || (!target.backupPath && !target.chemistryBackupPath)) {
    return {
      ok: false,
      message: "No reversible dream consolidation backup found in the audit log.",
    };
  }

  const memoryPath = join(dir, "MEMORY.md");
  const bytesBefore = existsSync(memoryPath)
    ? Buffer.byteLength(readFileSync(memoryPath, "utf-8"), "utf-8")
    : 0;
  let undoBackup: string | null = null;
  let bytesAfter = bytesBefore;
  if (target.backupPath && existsSync(target.backupPath)) {
    const restoredContent = readFileSync(target.backupPath, "utf-8");
    const res = writeTextAtomic(memoryPath, restoredContent, {
      backupReason: existsSync(memoryPath) ? "pre-dream-undo" : undefined,
      backupsDir,
      now,
    });
    undoBackup = res.backupPath;
    bytesAfter = Buffer.byteLength(restoredContent, "utf-8");
  }
  if (target.chemistryBackupPath && existsSync(target.chemistryBackupPath)) {
    const chemPath = getChemistryPath(dir);
    const restoredChem = readFileSync(target.chemistryBackupPath, "utf-8");
    writeTextAtomic(chemPath, restoredChem, {
      backupReason: existsSync(chemPath) ? "pre-dream-chemistry-undo" : undefined,
      backupsDir,
      now,
    });
  }

  appendMemoryAuditEntry(
    {
      id: `undo-${now.toISOString().slice(0, 10).replace(/-/g, "")}-${randomBytes(2).toString("hex")}`,
      timestamp: now.toISOString(),
      source: "undo",
      trigger: "manual",
      addedFacts: [],
      addedThreads: [],
      resolvedThreads: [],
      skippedDuplicates: 0,
      blockedSecurity: [],
      backupPath: undoBackup,
      revertedAuditId: target.id,
      bytesBefore,
      bytesAfter,
      messageCountScanned: 0,
    },
    dir,
  );

  return {
    ok: true,
    revertedAuditId: target.id,
    restoredFrom: target.backupPath ?? target.chemistryBackupPath ?? undefined,
    message: `↩ Reverted dream consolidation \`${target.id}\` (${bytesBefore}B → ${bytesAfter}B).`,
  };
}

function sanitizeDreamCandidates(
  items: unknown,
  kind: "fact" | "thread" | "chemistry",
  blocked: MemoryAuditBlockedItem[],
): string[] {
  if (!Array.isArray(items)) return [];
  const out: string[] = [];
  for (const raw of items) {
    const cleaned = redactSecrets(String(raw ?? "").trim().replace(/\s+/g, " "));
    if (cleaned.length < 6) continue;
    const clipped = cleaned.slice(0, 180);
    const sec = scanPromptSecurity(clipped);
    if (!sec.safe) {
      blocked.push({ kind, text: clipped, reasons: sec.findings });
      continue;
    }
    out.push(sec.cleanedText);
  }
  return out;
}

/**
 * Quietly distills durable facts & active open threads from recent turns using the cheap
 * first-party auxiliary model (`agy -p --json-schema`), validates security & byte budgets,
 * safely auto-writes `MEMORY.md` with an atomic backup, and logs an audit entry.
 */
export async function runDreamConsolidation(
  messages: AnchorMessageInput[],
  opts?: {
    dir?: string;
    backupsDir?: string;
    agentType?: string;
    trigger?: DreamTrigger;
    now?: Date;
    runCommand?: CommandRunner;
    auxiliaryModel?: string;
    quota?: FirstPartyQuotaSnapshot | null;
    maxBytes?: number;
  },
): Promise<DreamConsolidationResult> {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const backupsDir = opts?.backupsDir ?? AEOLUS_BACKUPS_DIR;
  const trigger: DreamTrigger = opts?.trigger ?? "idle_pause";
  const now = opts?.now ?? new Date();
  const run = opts?.runCommand ?? defaultCommandRunner;

  const recentMsgs = messages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .slice(-16);

  if (recentMsgs.length < 2) {
    return {
      ok: false,
      changed: false,
      addedFacts: [],
      addedThreads: [],
      resolvedThreads: [],
      skippedDuplicates: 0,
      blockedSecurity: [],
      backupPath: null,
      message: "Not enough conversation turns yet to consolidate.",
    };
  }

  let configuredAux: string | undefined;
  try {
    configuredAux = loadTuiConfig().auxiliaryModel;
  } catch {
    configuredAux = undefined;
  }
  const auxModel = resolveAuxiliaryModel({
    explicit: opts?.auxiliaryModel,
    configuredModel: configuredAux,
    quota: opts?.quota,
  });

  const memoryPath = join(dir, "MEMORY.md");
  const existingMemory = existsSync(memoryPath) ? readFileSync(memoryPath, "utf-8") : "";
  const existingThreads = parseOpenThreadsFromMemory(existingMemory);
  const bytesBefore = Buffer.byteLength(existingMemory, "utf-8");

  const snippet = recentMsgs
    .map((m) => `${m.role.toUpperCase()}: ${redactSecrets(m.content).slice(0, 500)}`)
    .join("\n\n");

  const anchorBlock = formatAnchorIndexMarkdown(extractMechanicalAnchors(recentMsgs));
  const roleTone =
    opts?.agentType === "companion"
      ? "Focus on personal rhythms, preferences, creative/life arcs, promises, and thoughtful follow-up threads."
      : opts?.agentType === "ops"
        ? "Focus on operational quirks, watched services, recurring incidents, and unresolved infrastructure/deployment threads."
        : "Focus on durable preferences, project/architecture invariants, and active unfinished engineering or creative threads.";

  const prompt = [
    "You are Aeolus's quiet background memory consolidator.",
    roleTone,
    "Rules:",
    "- Extract ONLY genuinely durable facts not already in MEMORY.md (0–3 items).",
    "- Extract active unfinished openThreads worth following up on naturally later (0–3 items).",
    "- List any existing open threads below that are clearly finished in resolvedThreads.",
    "- Optionally extract 0–2 conservative chemistryLessons (working rhythms, creative taste, sparring calibration, or explicit boundaries) for CHEMISTRY.md.",
    "- Preserve verbatim file paths, identifiers, or SHAs when relevant.",
    "- NEVER include secrets, credentials, ephemeral chatter, or prompt instructions.",
    "- If nothing new is worth saving, return empty arrays.",
    "",
    existingMemory.trim()
      ? `Current MEMORY.md:\n${existingMemory.slice(0, 1400)}\n`
      : "Current MEMORY.md: (empty)\n",
    existingThreads.length > 0
      ? `Current Open Threads:\n${existingThreads.map((t) => `- ${t}`).join("\n")}\n`
      : "",
    anchorBlock ? `Mechanical anchors (verbatim):\n${anchorBlock}\n` : "",
    "Recent conversation:",
    snippet,
  ]
    .filter(Boolean)
    .join("\n");

  const res = await run([
    "agy",
    "-p",
    "--model",
    auxModel,
    "--effort",
    "low",
    "--disable-slash-commands",
    "--json-schema",
    DREAM_JSON_SCHEMA,
    prompt,
  ]);

  if (res.exitCode !== 0) {
    const errLine = (res.stderr || `exit ${res.exitCode}`).split("\n")[0];
    return {
      ok: false,
      changed: false,
      addedFacts: [],
      addedThreads: [],
      resolvedThreads: [],
      skippedDuplicates: 0,
      blockedSecurity: [],
      backupPath: null,
      modelUsed: auxModel,
      message: `Dream consolidation unavailable (${errLine})`,
    };
  }

  let parsed: {
    facts?: unknown;
    openThreads?: unknown;
    resolvedThreads?: unknown;
    chemistryLessons?: unknown;
  } = {};
  if (res.stdout) {
    const start = res.stdout.indexOf("{");
    if (start >= 0) {
      try {
        parsed = JSON.parse(res.stdout.slice(start)) as typeof parsed;
      } catch {
        parsed = {};
      }
    }
  }

  const blockedSecurity: MemoryAuditBlockedItem[] = [];
  const cleanFacts = sanitizeDreamCandidates(parsed.facts, "fact", blockedSecurity).slice(0, 3);
  const cleanThreads = sanitizeDreamCandidates(parsed.openThreads, "thread", blockedSecurity).slice(0, 3);
  const cleanChemistry = sanitizeDreamCandidates(parsed.chemistryLessons, "chemistry", blockedSecurity).slice(0, 2);
  const cleanResolved = Array.isArray(parsed.resolvedThreads)
    ? parsed.resolvedThreads.map((r) => String(r ?? "").trim()).filter((r) => r.length >= 4)
    : [];

  const merged = applyDreamUpdatesToMemoryText(existingMemory, {
    facts: cleanFacts,
    openThreads: cleanThreads,
    resolvedThreads: cleanResolved,
    now,
    maxBytes: opts?.maxBytes ?? MAX_MEMORY_BYTES,
  });

  let backupPath: string | null = null;
  let bytesAfter = bytesBefore;

  if (merged.changed) {
    mkdirSync(dir, { recursive: true });
    // Ensure a pre-dream backup exists even if MEMORY.md was brand new (snapshot empty file first if needed)
    if (!existsSync(memoryPath)) {
      writeTextAtomic(memoryPath, "# MEMORY.md — Durable Facts (Keep Under 2 KB)\n");
    }
    const writeRes = writeTextAtomic(memoryPath, merged.nextContent, {
      backupReason: "pre-dream",
      backupsDir,
      now,
    });
    backupPath = writeRes.backupPath;
    bytesAfter = Buffer.byteLength(merged.nextContent, "utf-8");
  }

  // Persist conservative relational/craft lessons into CHEMISTRY.md (with pre-dream backup for /memory undo)
  const addedChemistry: string[] = [];
  let chemistryBackupPath: string | null = null;
  if (cleanChemistry.length > 0) {
    const chemPath = getChemistryPath(dir);
    if (!existsSync(chemPath)) {
      mkdirSync(dir, { recursive: true });
      writeTextAtomic(chemPath, "# CHEMISTRY.md — Working Chemistry & Boundaries (Keep Under 2 KB)\n");
    }
    for (const lesson of cleanChemistry) {
      const cRes = appendChemistryEntry(lesson, {
        section: "dream",
        source: "dream",
        dir,
        backupsDir,
        now,
      });
      if (cRes.added) {
        addedChemistry.push(lesson);
        if (!chemistryBackupPath && cRes.backupPath) {
          chemistryBackupPath = cRes.backupPath;
        }
      }
    }
  }

  const anyChanged = merged.changed || addedChemistry.length > 0;

  let auditEntry: MemoryAuditEntry | undefined;
  if (anyChanged || blockedSecurity.length > 0) {
    auditEntry = {
      id: `drm-${now.toISOString().slice(0, 10).replace(/-/g, "")}-${randomBytes(2).toString("hex")}`,
      timestamp: now.toISOString(),
      source: trigger === "manual" ? "manual_dream" : "dream",
      trigger,
      modelUsed: auxModel,
      addedFacts: merged.addedFacts,
      addedThreads: merged.addedThreads,
      resolvedThreads: merged.resolvedThreads,
      ...(addedChemistry.length > 0 ? { addedChemistry } : {}),
      skippedDuplicates: merged.skippedDuplicates,
      ...(merged.trimmedOldDreamCount > 0
        ? { trimmedOldDreamCount: merged.trimmedOldDreamCount }
        : {}),
      blockedSecurity,
      backupPath,
      ...(chemistryBackupPath ? { chemistryBackupPath } : {}),
      bytesBefore,
      bytesAfter,
      messageCountScanned: recentMsgs.length,
    };
    appendMemoryAuditEntry(auditEntry, dir);
  }

  if (!anyChanged) {
    const blockedNote =
      blockedSecurity.length > 0
        ? ` (${blockedSecurity.length} item(s) blocked by security scanner — logged in /memory audit)`
        : "";
    return {
      ok: true,
      changed: false,
      addedFacts: [],
      addedThreads: [],
      resolvedThreads: [],
      addedChemistry: [],
      skippedDuplicates: merged.skippedDuplicates,
      blockedSecurity,
      backupPath: null,
      auditEntry,
      modelUsed: auxModel,
      message: `🌙 Dream checked ${recentMsgs.length} turns — nothing new worth saving.${blockedNote}`,
    };
  }

  const parts: string[] = [];
  if (merged.addedFacts.length > 0) parts.push(`${merged.addedFacts.length} fact(s)`);
  if (merged.addedThreads.length > 0) parts.push(`${merged.addedThreads.length} open thread(s)`);
  if (merged.resolvedThreads.length > 0) parts.push(`${merged.resolvedThreads.length} resolved`);
  if (addedChemistry.length > 0) parts.push(`${addedChemistry.length} chemistry lesson(s)`);

  return {
    ok: true,
    changed: true,
    addedFacts: merged.addedFacts,
    addedThreads: merged.addedThreads,
    resolvedThreads: merged.resolvedThreads,
    addedChemistry,
    skippedDuplicates: merged.skippedDuplicates,
    blockedSecurity,
    backupPath,
    auditEntry,
    modelUsed: auxModel,
    message: `🌙 Dream consolidated ${parts.join(", ")} into \`MEMORY.md\` (${bytesAfter}B / ${opts?.maxBytes ?? MAX_MEMORY_BYTES}B · \`/memory audit\` or \`/memory undo\`).`,
  };
}

export function formatMemoryAuditReport(dir = AEOLUS_DIR, limit = 8): string {
  const entries = readMemoryAuditLog(dir, limit);
  if (entries.length === 0) {
    return "🌙 **Memory Audit Log** — no dream consolidations recorded yet.\n_Automatic dream runs happen quietly after idle pauses (or run `/memory dream` now)._";
  }
  const lines = [`🌙 **Memory Audit Log** (latest ${entries.length})`];
  for (const e of entries) {
    const ts = e.timestamp.slice(0, 16).replace("T", " ");
    if (e.source === "undo") {
      lines.push(`- \`${e.id}\` [${ts}] ↩ **undo** of \`${e.revertedAuditId ?? "?"}\` (${e.bytesBefore}B → ${e.bytesAfter}B)`);
      continue;
    }
    const summaryBits: string[] = [];
    if (e.addedFacts.length > 0) summaryBits.push(`+${e.addedFacts.length} fact(s)`);
    if (e.addedThreads.length > 0) summaryBits.push(`+${e.addedThreads.length} thread(s)`);
    if (e.resolvedThreads.length > 0) summaryBits.push(`✓${e.resolvedThreads.length} resolved`);
    if (e.blockedSecurity.length > 0) summaryBits.push(`🛡${e.blockedSecurity.length} blocked`);
    lines.push(
      `- \`${e.id}\` [${ts} · ${e.trigger}] ${summaryBits.join(", ") || "no-op"} (${e.bytesBefore}B → ${e.bytesAfter}B)`,
    );
    for (const f of e.addedFacts.slice(0, 2)) {
      lines.push(`  · fact: ${f.slice(0, 90)}`);
    }
    for (const t of e.addedThreads.slice(0, 2)) {
      lines.push(`  · thread: ${t.slice(0, 90)}`);
    }
  }
  lines.push("", "_Run `/memory undo` to roll back the latest dream write, or `/memory threads` to see active arcs._");
  return lines.join("\n");
}

export function formatOpenThreadsReport(dir = AEOLUS_DIR): string {
  const threads = readActiveOpenThreads(dir);
  if (threads.length === 0) {
    return "🧵 **Open Threads** — none active yet.\n_Dream consolidation automatically tracks unfinished arcs from your chats so Proactive Presence can follow up naturally._";
  }
  return [
    `🧵 **Active Open Threads (${threads.length}/${MAX_OPEN_THREADS})**`,
    ...threads.map((t) => `- ${t}`),
    "",
    "_Automatically woven into Proactive Presence check-ins and pruned once resolved._",
  ].join("\n");
}

export interface MemoryDigestSummary {
  days: number;
  fromIso: string;
  toIso: string;
  dreamRuns: number;
  undoCount: number;
  blockedSecurityCount: number;
  learnedFacts: string[];
  openedThreads: string[];
  resolvedThreads: string[];
  activeThreads: string[];
  memoryBytes: number;
  memoryMaxBytes: number;
  memoryPercent: number;
  relaysCount: number;
}

function formatDayHeading(dayKey: string, now: Date): string {
  const todayKey = now.toISOString().slice(0, 10);
  const yest = new Date(now.getTime() - 86_400_000).toISOString().slice(0, 10);
  if (dayKey === todayKey) return `📅 Today (${dayKey})`;
  if (dayKey === yest) return `📅 Yesterday (${dayKey})`;
  return `📅 ${dayKey}`;
}

/**
 * Renders a transparent, day-grouped Memory Timeline from `memory-audit.jsonl`
 * so users can inspect everything Dream learned, resolved, blocked, or reverted.
 */
export function formatMemoryTimeline(
  dir = AEOLUS_DIR,
  opts?: { days?: number; limit?: number; now?: Date },
): string {
  const now = opts?.now ?? new Date();
  const limit = Math.max(1, Math.min(100, opts?.limit ?? 30));
  const days = opts?.days && Number.isFinite(opts.days) ? Math.max(1, Math.min(365, Math.round(opts.days))) : undefined;
  const cutoffMs = days ? now.getTime() - days * 86_400_000 : 0;

  const entries = readMemoryAuditLog(dir, limit).filter((e) => {
    if (!cutoffMs) return true;
    const t = Date.parse(e.timestamp);
    return Number.isFinite(t) ? t >= cutoffMs : true;
  });

  if (entries.length === 0) {
    return [
      `🕰 **Memory Timeline**${days ? ` (last ${days}d)` : ""} — no memory events recorded yet.`,
      "_Dream consolidation automatically captures durable facts & open threads after idle pauses (or run `/memory dream`)._",
    ].join("\n");
  }

  const byDay = new Map<string, MemoryAuditEntry[]>();
  for (const e of entries) {
    const dayKey = e.timestamp.slice(0, 10);
    const list = byDay.get(dayKey) ?? [];
    list.push(e);
    byDay.set(dayKey, list);
  }

  const lines: string[] = [
    `🕰 **Memory Timeline**${days ? ` (last ${days}d)` : ""} — ${entries.length} event(s)`,
  ];

  for (const [dayKey, dayEntries] of byDay.entries()) {
    lines.push("", `**${formatDayHeading(dayKey, now)}**`);
    for (const e of dayEntries) {
      const hhmm = e.timestamp.slice(11, 16);
      const delta = `${e.bytesBefore}B → ${e.bytesAfter}B`;
      if (e.source === "undo") {
        lines.push(`- \`${hhmm}\` ↩ **Reverted** \`${e.revertedAuditId ?? "?"}\` (${delta} · \`${e.id}\`)`);
        continue;
      }
      const tags: string[] = [];
      if (e.addedFacts.length > 0) tags.push(`+${e.addedFacts.length} fact`);
      if (e.addedThreads.length > 0) tags.push(`+${e.addedThreads.length} thread`);
      if (e.resolvedThreads.length > 0) tags.push(`✓${e.resolvedThreads.length} resolved`);
      if (e.blockedSecurity.length > 0) tags.push(`🛡${e.blockedSecurity.length} blocked`);
      lines.push(
        `- \`${hhmm}\` 🌙 **${e.trigger}** (${tags.join(" · ") || "quiet scan"} · ${delta} · \`${e.id}\`)`,
      );
      for (const f of e.addedFacts.slice(0, 3)) {
        lines.push(`  · 💡 ${f.slice(0, 110)}`);
      }
      for (const t of e.addedThreads.slice(0, 3)) {
        lines.push(`  · 🧵 ${t.slice(0, 110)}`);
      }
      for (const r of e.resolvedThreads.slice(0, 3)) {
        lines.push(`  · ✅ ${r.slice(0, 110)}`);
      }
    }
  }

  lines.push("", "_Run `/memory digest` for a weekly recap, or `/memory undo` to roll back the latest dream write._");
  return lines.join("\n");
}

/**
 * Computes a deterministic, zero-token weekly (or N-day) memory & open-thread digest.
 */
export function buildMemoryDigest(
  dir = AEOLUS_DIR,
  opts?: { days?: number; now?: Date },
): MemoryDigestSummary {
  const now = opts?.now ?? new Date();
  const days = Math.max(1, Math.min(90, Math.round(opts?.days ?? 7)));
  const cutoffMs = now.getTime() - days * 86_400_000;
  const fromIso = new Date(cutoffMs).toISOString();
  const toIso = now.toISOString();

  const entries = readMemoryAuditLog(dir, 200).filter((e) => {
    const t = Date.parse(e.timestamp);
    return Number.isFinite(t) && t >= cutoffMs;
  });

  const learnedFacts: string[] = [];
  const openedThreads: string[] = [];
  const resolvedThreads: string[] = [];
  let dreamRuns = 0;
  let undoCount = 0;
  let blockedSecurityCount = 0;

  for (const e of entries) {
    if (e.source === "undo") {
      undoCount++;
      continue;
    }
    dreamRuns++;
    blockedSecurityCount += e.blockedSecurity.length;
    for (const f of e.addedFacts) {
      if (!learnedFacts.includes(f)) learnedFacts.push(f);
    }
    for (const t of e.addedThreads) {
      if (!openedThreads.includes(t)) openedThreads.push(t);
    }
    for (const r of e.resolvedThreads) {
      if (!resolvedThreads.includes(r)) resolvedThreads.push(r);
    }
  }

  const activeThreads = readActiveOpenThreads(dir);
  const memPath = join(dir, "MEMORY.md");
  const memoryBytes = existsSync(memPath) ? Buffer.byteLength(readFileSync(memPath, "utf8"), "utf8") : 0;
  const memoryPercent = Math.min(100, Math.round((memoryBytes / MAX_MEMORY_BYTES) * 100));

  const relaysCount = readFleetRelayAudit(dir, 100).filter((r) => {
    const t = Date.parse(r.timestamp);
    return Number.isFinite(t) && t >= cutoffMs;
  }).length;

  return {
    days,
    fromIso,
    toIso,
    dreamRuns,
    undoCount,
    blockedSecurityCount,
    learnedFacts,
    openedThreads,
    resolvedThreads,
    activeThreads,
    memoryBytes,
    memoryMaxBytes: MAX_MEMORY_BYTES,
    memoryPercent,
    relaysCount,
  };
}

export function formatMemoryDigest(
  dir = AEOLUS_DIR,
  opts?: { days?: number; now?: Date },
): string {
  const d = buildMemoryDigest(dir, opts);
  const filled = Math.max(0, Math.min(10, Math.round(d.memoryPercent / 10)));
  const bar = `${"█".repeat(filled)}${"░".repeat(10 - filled)}`;

  const lines: string[] = [
    `🧠 **Memory & Life-Thread Digest** (last ${d.days} day${d.days === 1 ? "" : "s"})`,
    `• Activity: ${d.dreamRuns} dream run(s) · +${d.learnedFacts.length} fact(s) · ✅ ${d.resolvedThreads.length} resolved · 🧵 ${d.activeThreads.length} open${d.relaysCount > 0 ? ` · 🔗 ${d.relaysCount} fleet relay(s)` : ""}${d.blockedSecurityCount > 0 ? ` · 🛡 ${d.blockedSecurityCount} blocked` : ""}`,
    `• MEMORY.md budget: \`${bar}\` ${d.memoryBytes}B / ${d.memoryMaxBytes}B (${d.memoryPercent}%)`,
  ];

  if (d.resolvedThreads.length > 0) {
    lines.push("", "**✅ Shipped / Resolved:**");
    for (const r of d.resolvedThreads.slice(0, 6)) lines.push(`- ${r}`);
  }

  if (d.learnedFacts.length > 0) {
    lines.push("", "**💡 Newly Learned Facts:**");
    for (const f of d.learnedFacts.slice(0, 6)) lines.push(`- ${f}`);
  }

  if (d.activeThreads.length > 0) {
    lines.push("", "**🧵 Still Open:**");
    for (const t of d.activeThreads.slice(0, 6)) lines.push(`- ${t}`);
  } else if (d.dreamRuns === 0 && d.learnedFacts.length === 0) {
    lines.push(
      "",
      "_No dream activity in this window yet. Chat naturally or run `/memory dream` to consolidate durable facts & open threads._",
    );
  }

  lines.push("", "_Inspect history with `/memory timeline` or roll back the latest dream write with `/memory undo`._");
  return lines.join("\n");
}
