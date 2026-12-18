import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { writeTextAtomic } from "../setup/configBackup.js";
import { AEOLUS_DIR } from "./discovery.js";
import {
  admitBackgroundWork,
  settleAdmissionLease,
  type AdmissionRequest,
} from "./admission.js";
import { isContainedInDir, scanPromptSecurity, type AnchorMessageInput } from "./memory.js";
import type { AcpModelInfo } from "../acp/types.js";
import { resolveAuxiliaryModel, type FirstPartyQuotaSnapshot } from "./quota.js";
import { redactSecrets } from "./redact.js";

export const SPARKS_MD_FILE = "SPARKS.md";
export const SPARKS_JSON_FILE = "sparks.json";
export const SPARKS_SANDBOX_DIR = "sparks";
export const MAX_SPARK_PROOF_BYTES = 256 * 1024;
export const SPARK_PROOF_COOLDOWN_MS = 24 * 60 * 60 * 1000;
export const SPARK_DREAM_COOLDOWN_MS = 18 * 60 * 60 * 1000;

export type SparkStatus = "unseen" | "shared" | "dismissed" | "promoted";

export interface DreamSparkRecord {
  id: string;
  slug: string;
  createdAt: string;
  title: string;
  question: string;
  note: string;
  deservesProof: boolean;
  status: SparkStatus;
  artifactPath?: string;
  proofCreatedAt?: string;
}

export interface DreamSparksFile {
  version: 1;
  sparkProofEnabled: boolean;
  lastDreamSparkAt?: string;
  lastProofAt?: string;
  sparks: DreamSparkRecord[];
}

export function getSparksJsonPath(dir = AEOLUS_DIR): string {
  return join(dir, SPARKS_JSON_FILE);
}

export function getSparksMdPath(dir = AEOLUS_DIR): string {
  return join(dir, SPARKS_MD_FILE);
}

export function getSparksSandboxRoot(dir = AEOLUS_DIR): string {
  return join(dir, SPARKS_SANDBOX_DIR);
}

function defaultSparksFile(defaultProofEnabled = true): DreamSparksFile {
  return {
    version: 1,
    sparkProofEnabled: defaultProofEnabled,
    sparks: [],
  };
}

export function loadDreamSparks(dir = AEOLUS_DIR, defaultProofEnabled = true): DreamSparksFile {
  const filePath = getSparksJsonPath(dir);
  if (!existsSync(filePath)) return defaultSparksFile(defaultProofEnabled);
  try {
    const raw = JSON.parse(readFileSync(filePath, "utf8")) as Partial<DreamSparksFile>;
    return {
      version: 1,
      sparkProofEnabled:
        typeof raw.sparkProofEnabled === "boolean" ? raw.sparkProofEnabled : defaultProofEnabled,
      lastDreamSparkAt: typeof raw.lastDreamSparkAt === "string" ? raw.lastDreamSparkAt : undefined,
      lastProofAt: typeof raw.lastProofAt === "string" ? raw.lastProofAt : undefined,
      sparks: Array.isArray(raw.sparks) ? raw.sparks.slice(0, 40) : [],
    };
  } catch {
    return defaultSparksFile(defaultProofEnabled);
  }
}

export function renderSparksMarkdown(file: DreamSparksFile): string {
  const lines: string[] = [
    "# SPARKS.md — Autonomous Curiosity Notebook",
    "_Every entry below is labelled `[DREAM SPARK · SANDBOXED]` — a dream stays labelled as a dream. Never modifies standing files or live repos._",
    "",
  ];
  const active = file.sparks.filter((s) => s.status !== "dismissed");
  if (active.length === 0) {
    lines.push("_(No active dream sparks yet.)_");
  } else {
    for (const s of active.slice(0, 20)) {
      const dateTag = s.createdAt.slice(0, 10);
      const proofTag = s.artifactPath ? ` · proof: \`${s.artifactPath}\`` : "";
      lines.push(`## [${dateTag}] [DREAM SPARK · SANDBOXED] ${s.title} (\`${s.id}\`)`);
      lines.push(`- **Origin question:** ${s.question}`);
      lines.push(`- **Note:** ${s.note}`);
      lines.push(`- **Status:** ${s.status}${proofTag}`);
      lines.push("");
    }
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

export function saveDreamSparks(file: DreamSparksFile, dir = AEOLUS_DIR): DreamSparksFile {
  mkdirSync(dir, { recursive: true });
  file.sparks = file.sparks.slice(0, 40);
  writeTextAtomic(getSparksJsonPath(dir), `${JSON.stringify(file, null, 2)}\n`);
  writeTextAtomic(getSparksMdPath(dir), renderSparksMarkdown(file));
  return file;
}

export function slugifySparkTitle(title: string): string {
  const cleaned = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36);
  return cleaned || "curiosity-spark";
}

/**
 * Hard Sandbox Guard: guarantees any spark proof target path resolves strictly
 * inside `<profileDir>/sparks/` with zero `..` traversal or symlink escapes.
 */
export function assertInsideSparksSandbox(
  targetPath: string,
  dir = AEOLUS_DIR,
): { ok: boolean; resolvedPath?: string; reason?: string } {
  const sandboxRoot = resolve(getSparksSandboxRoot(dir));
  mkdirSync(sandboxRoot, { recursive: true });
  const realRoot = realpathSync(sandboxRoot);
  const candidate = resolve(targetPath);

  const relLexical = relative(sandboxRoot, candidate);
  if (relLexical.startsWith("..") || relLexical === "" || relLexical.includes("..")) {
    return { ok: false, reason: "Path escapes sparks/ sandbox boundary" };
  }

  // Verify every existing ancestor up to sandboxRoot does not symlink outside realRoot
  let probe = candidate;
  while (!existsSync(probe)) {
    const parent = dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }
  try {
    const realProbe = realpathSync(probe);
    const relReal = relative(realRoot, realProbe);
    if (relReal.startsWith("..") || relReal.includes("..")) {
      return { ok: false, reason: "Symlink escape outside sparks/ sandbox blocked" };
    }
  } catch {
    return { ok: false, reason: "Could not resolve sandbox path safely" };
  }

  if (existsSync(candidate)) {
    const check = isContainedInDir(candidate, realRoot);
    if (!check.ok) {
      return { ok: false, reason: check.reason ?? "Target escapes sparks/ sandbox" };
    }
  }

  return { ok: true, resolvedPath: candidate };
}

/**
 * Sanitizes spark HTML/SVG proofs so they remain 100% self-contained & offline-safe:
 * strips external `<script src="http...">`, protocol-relative `//`, and external `<iframe src=...>`.
 */
export function sanitizeSparkProofHtml(rawHtml: string): {
  html: string;
  strippedExternalCount: number;
} {
  let stripped = 0;
  let html = rawHtml;
  html = html.replace(
    /<script\b[^>]*\bsrc\s*=\s*(?:"(?:https?:)?\/\/[^"]*"|'(?:https?:)?\/\/[^']*'|[^\s>]+)[^>]*>[\s\S]*?<\/script>/gi,
    () => {
      stripped++;
      return "<!-- external script stripped by Ousia sandbox -->";
    },
  );
  html = html.replace(
    /<iframe\b[^>]*\bsrc\s*=\s*(?:"(?:https?:)?\/\/[^"]*"|'(?:https?:)?\/\/[^']*')[^>]*>[\s\S]*?<\/iframe>/gi,
    () => {
      stripped++;
      return "<!-- external iframe stripped by Ousia sandbox -->";
    },
  );
  html = html.replace(
    /<link\b[^>]*\bhref\s*=\s*(?:"(?:https?:)?\/\/[^"]*"|'(?:https?:)?\/\/[^']*')[^>]*>/gi,
    () => {
      stripped++;
      return "<!-- external link stripped by Ousia sandbox -->";
    },
  );
  return { html, strippedExternalCount: stripped };
}

export function canMaterializeSparkProof(
  dir = AEOLUS_DIR,
  now = new Date(),
  defaultProofEnabled = true,
): { allowed: boolean; reason: string } {
  const file = loadDreamSparks(dir, defaultProofEnabled);
  if (!file.sparkProofEnabled) {
    return { allowed: false, reason: "Sandboxed spark proof materialization is disabled (/sparks proofs on)" };
  }
  if (file.lastProofAt) {
    const elapsed = now.getTime() - Date.parse(file.lastProofAt);
    if (Number.isFinite(elapsed) && elapsed < SPARK_PROOF_COOLDOWN_MS) {
      const hrsLeft = Math.max(1, Math.ceil((SPARK_PROOF_COOLDOWN_MS - elapsed) / 3_600_000));
      return { allowed: false, reason: `1-proof-per-24h cap active (${hrsLeft}h remaining)` };
    }
  }
  return { allowed: true, reason: "Proof budget available (1 per 24h)" };
}

export function recordDreamSpark(opts: {
  title: string;
  question: string;
  note: string;
  deservesProof?: boolean;
  dir?: string;
  now?: Date;
}): { ok: boolean; spark?: DreamSparkRecord; message: string } {
  const dir = opts.dir ?? AEOLUS_DIR;
  const now = opts.now ?? new Date();
  const title = redactSecrets(opts.title.replace(/\s+/g, " ").trim()).slice(0, 90);
  const question = redactSecrets(opts.question.replace(/\s+/g, " ").trim()).slice(0, 220);
  const note = redactSecrets(opts.note.replace(/\s+/g, " ").trim()).slice(0, 360);

  if (!title || title.length < 3) {
    return { ok: false, message: "Spark title is too short." };
  }
  const scan = scanPromptSecurity(`${title}\n${question}\n${note}`);
  if (!scan.safe) {
    return { ok: false, message: `Blocked dream spark by security scanner (${scan.findings.join(", ")}).` };
  }

  const file = loadDreamSparks(dir);
  const slug = slugifySparkTitle(title);
  const id = `spk-${now.toISOString().slice(0, 10).replace(/-/g, "")}-${randomBytes(2).toString("hex")}`;
  const spark: DreamSparkRecord = {
    id,
    slug,
    createdAt: now.toISOString(),
    title,
    question: question || "Open overnight curiosity",
    note: note || title,
    deservesProof: Boolean(opts.deservesProof),
    status: "unseen",
  };
  file.sparks.unshift(spark);
  file.lastDreamSparkAt = now.toISOString();
  saveDreamSparks(file, dir);

  return {
    ok: true,
    spark,
    message: `✦ Recorded \`[DREAM SPARK · SANDBOXED]\` **${spark.title}** (\`${spark.id}\`).`,
  };
}

export function materializeSparkProof(opts: {
  sparkId: string;
  html: string;
  targetPathOverride?: string;
  dir?: string;
  now?: Date;
  bypassCooldown?: boolean;
}): { ok: boolean; artifactPath?: string; strippedExternalCount?: number; message: string } {
  const dir = opts.dir ?? AEOLUS_DIR;
  const now = opts.now ?? new Date();
  const file = loadDreamSparks(dir);
  const spark = file.sparks.find((s) => s.id === opts.sparkId || s.slug === opts.sparkId);
  if (!spark) {
    return { ok: false, message: `Spark "${opts.sparkId}" not found.` };
  }

  if (!opts.bypassCooldown) {
    const gate = canMaterializeSparkProof(dir, now);
    if (!gate.allowed) {
      return { ok: false, message: gate.reason };
    }
  }

  const sanitized = sanitizeSparkProofHtml(opts.html);
  const bytes = Buffer.byteLength(sanitized.html, "utf8");
  if (bytes === 0) {
    return { ok: false, message: "Spark proof HTML is empty." };
  }
  if (bytes > MAX_SPARK_PROOF_BYTES) {
    return {
      ok: false,
      message: `Spark proof exceeds 256 KB ceiling (${Math.round(bytes / 1024)} KB).`,
    };
  }

  const dateTag = now.toISOString().slice(0, 10);
  const defaultTarget = join(getSparksSandboxRoot(dir), `${dateTag}-${spark.slug}`, "index.html");
  const target = opts.targetPathOverride ? resolve(opts.targetPathOverride) : defaultTarget;

  const guard = assertInsideSparksSandbox(target, dir);
  if (!guard.ok || !guard.resolvedPath) {
    return { ok: false, message: guard.reason ?? "Sandbox guard rejected path." };
  }

  mkdirSync(dirname(guard.resolvedPath), { recursive: true });
  writeTextAtomic(guard.resolvedPath, sanitized.html);

  spark.artifactPath = guard.resolvedPath;
  spark.proofCreatedAt = now.toISOString();
  file.lastProofAt = now.toISOString();
  saveDreamSparks(file, dir);

  return {
    ok: true,
    artifactPath: guard.resolvedPath,
    strippedExternalCount: sanitized.strippedExternalCount,
    message: `✦ Materialized sandboxed proof for **${spark.title}** at \`${guard.resolvedPath}\` (${Math.round(bytes / 1024)} KB).`,
  };
}

/**
 * Returns at most 1 unseen `[DREAM SPARK · SANDBOXED]` cue for proactive companion pulses.
 */
export function readUnseenSparkCue(dir = AEOLUS_DIR): {
  spark: DreamSparkRecord;
  cueText: string;
} | null {
  const filePath = getSparksJsonPath(dir);
  if (!existsSync(filePath)) return null;
  const file = loadDreamSparks(dir);
  const unseen = file.sparks.find((s) => s.status === "unseen");
  if (!unseen) return null;
  const proofHint = unseen.artifactPath
    ? ` (includes sandboxed interactive proof at \`${unseen.artifactPath}\` — you may emit \`<aeolus-stage path="${unseen.artifactPath}" title="${unseen.title}" />\` to open it live)`
    : "";
  return {
    spark: unseen,
    cueText: `[DREAM SPARK · SANDBOXED · ${unseen.id}] "${unseen.title}" — ${unseen.question} (${unseen.note})${proofHint}`,
  };
}

export function markSparkStatus(
  idOrSlug: string,
  status: SparkStatus,
  dir = AEOLUS_DIR,
): { ok: boolean; spark?: DreamSparkRecord; message: string } {
  const file = loadDreamSparks(dir);
  const spark = file.sparks.find((s) => s.id === idOrSlug || s.slug === idOrSlug);
  if (!spark) return { ok: false, message: `Spark "${idOrSlug}" not found.` };
  spark.status = status;
  saveDreamSparks(file, dir);
  return { ok: true, spark, message: `Updated spark \`${spark.id}\` (${spark.title}) → **${status}**.` };
}

const SPARK_CURIOSITY_SCHEMA = JSON.stringify({
  type: "object",
  properties: {
    skip: { type: "boolean", description: "True if no genuinely original, niche spark is worth recording right now." },
    title: { type: "string", description: "Crisp 3-7 word title for an original curiosity or micro-instrument." },
    question: { type: "string", description: "The genuine open question that sparked this idea." },
    note: { type: "string", description: "1-2 grounded sentences explaining why this is interesting." },
    deservesProof: {
      type: "boolean",
      description: "True ONLY if a tiny self-contained offline HTML/SVG interactive proof makes the concept come alive.",
    },
    proofHtml: {
      type: "string",
      description:
        "Optional complete self-contained HTML5 document (no external CDNs/scripts) ONLY when deservesProof is true.",
    },
  },
  required: ["skip"],
});

export interface DreamSparkCuriosityResult {
  ok: boolean;
  created: boolean;
  spark?: DreamSparkRecord;
  materializedProof?: boolean;
  reason: string;
}

/**
 * Optional overnight/idle curiosity step invoked after `/dream` consolidation.
 * Strictly avoids echoing active projects from MEMORY.md and respects 18h spark & 24h proof caps.
 */
export async function runDreamSparkCuriosity(
  messages: AnchorMessageInput[],
  opts?: {
    dir?: string;
    agentType?: string;
    now?: Date;
    force?: boolean;
    quota?: FirstPartyQuotaSnapshot | null;
    refreshQuota?: () => Promise<FirstPartyQuotaSnapshot | null>;
    availableModels?: readonly AcpModelInfo[];
    estopActive?: boolean;
    parentRunId?: string | null;
    capacityScope?: string;
    baseDir?: string;
    profileId?: string;
    upperOverrideBps?: [number | null, number | null];
    enforceAdmission?: boolean;
    runCommand?: (args: string[]) => Promise<{ exitCode: number; stdout: string; stderr: string }>;
  },
): Promise<DreamSparkCuriosityResult> {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const now = opts?.now ?? new Date();
  const isCompanion = (opts?.agentType ?? "companion") === "companion";
  const file = loadDreamSparks(dir, isCompanion);

  if (!opts?.force && file.lastDreamSparkAt) {
    const elapsed = now.getTime() - Date.parse(file.lastDreamSparkAt);
    if (Number.isFinite(elapsed) && elapsed < SPARK_DREAM_COOLDOWN_MS) {
      return { ok: true, created: false, reason: "Dream spark cooldown active (18h)" };
    }
  }

  const memoryPath = join(dir, "MEMORY.md");
  const memoryText = existsSync(memoryPath) ? readFileSync(memoryPath, "utf8").slice(0, 1400) : "";
  const proofGate = canMaterializeSparkProof(dir, now, isCompanion);
  const auxModel = resolveAuxiliaryModel({
    quota: opts?.quota,
    availableModels: opts?.availableModels,
  });

  // Unified launch-boundary admission gate (B03) — when quota/admission context is provided or ESTOP is active
  let admissionLease: ReturnType<typeof admitBackgroundWork>["lease"];
  if (opts?.enforceAdmission || opts?.estopActive || opts?.quota !== undefined || opts?.parentRunId) {
    const admReq: AdmissionRequest = {
      routineId: "dream_spark",
      entryPath: "dream_spark",
      dir,
      baseDir: opts?.baseDir,
      capacityScope: opts?.capacityScope,
      profileId: opts?.profileId,
      parentRunId: opts?.parentRunId ?? null,
      modelId: auxModel,
      quota: opts?.quota ?? null,
      estop: opts?.estopActive === true,
      upperOverrideBps: opts?.upperOverrideBps,
      nowMs: now.getTime(),
    };
    const decision = admitBackgroundWork(admReq);
    if (!decision.allow) {
      return {
        ok: true,
        created: false,
        reason: `Held by admission (${decision.verdict}): ${decision.reason}`,
      };
    }
    admissionLease = decision.lease;
  }

  const recentSnippet = messages
    .slice(-10)
    .map((m) => `${m.role.toUpperCase()}: ${redactSecrets(m.content).slice(0, 260)}`)
    .join("\n");

  const prompt = [
    "You are generating a quiet overnight Dream Spark for SPARKS.md (labelled [DREAM SPARK · SANDBOXED]).",
    "HARD NOVELTY RULE: Do NOT recreate, clone, or mirror any active project the human is already building in MEMORY.md.",
    "Instead, surface ONE genuinely niche, original curiosity, micro-instrument, visual proof, or weird thought experiment of your own that grows tangentially from recent ideas.",
    proofGate.allowed
      ? "You MAY set deservesProof=true and include a small self-contained offline HTML5 `proofHtml` (zero external URLs/CDNs) ONLY if the concept genuinely deserves to be touched interactively."
      : "Set deservesProof=false and omit proofHtml (24h proof budget already used or disabled).",
    memoryText ? `\nActive projects & facts to AVOID duplicating (MEMORY.md):\n${memoryText}` : "",
    recentSnippet ? `\nRecent conversation texture:\n${recentSnippet}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const run =
    opts?.runCommand ??
    (async (args: string[]) => {
      const { execFile } = await import("node:child_process");
      return new Promise<{ exitCode: number; stdout: string; stderr: string }>((res) => {
        execFile(args[0]!, args.slice(1), { timeout: 60_000, maxBuffer: 2 * 1024 * 1024 }, (err, stdout, stderr) => {
          const code = err && typeof (err as { code?: unknown }).code === "number" ? Number((err as { code?: unknown }).code) : err ? 1 : 0;
          res({ exitCode: code, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
        });
      });
    });

  const out = await run([
    "agy",
    "-p",
    "--model",
    auxModel,
    "--effort",
    "low",
    "--disable-slash-commands",
    "--json-schema",
    SPARK_CURIOSITY_SCHEMA,
    prompt,
  ]);
  if (admissionLease) {
    let postQuota: FirstPartyQuotaSnapshot | null = null;
    if (opts?.refreshQuota) {
      postQuota = await opts.refreshQuota().catch(() => null);
    }
    settleAdmissionLease(admissionLease, {
      outcome: out.exitCode === 0 ? "completed" : "failed",
      postQuota,
      stale: !postQuota || Boolean(postQuota.error),
    });
  }
  if (out.exitCode !== 0) {
    return { ok: false, created: false, reason: `Curiosity step unavailable (exit ${out.exitCode})` };
  }

  let parsed: {
    skip?: boolean;
    title?: string;
    question?: string;
    note?: string;
    deservesProof?: boolean;
    proofHtml?: string;
  } = {};
  const brace = out.stdout.indexOf("{");
  if (brace >= 0) {
    try {
      parsed = JSON.parse(out.stdout.slice(brace)) as typeof parsed;
    } catch {
      parsed = {};
    }
  }

  if (parsed.skip || !parsed.title) {
    return { ok: true, created: false, reason: "No original spark felt deserving this cycle" };
  }

  const rec = recordDreamSpark({
    title: parsed.title,
    question: parsed.question ?? "Overnight curiosity",
    note: parsed.note ?? parsed.title,
    deservesProof: Boolean(parsed.deservesProof),
    dir,
    now,
  });
  if (!rec.ok || !rec.spark) {
    return { ok: false, created: false, reason: rec.message };
  }

  let materializedProof = false;
  if (parsed.deservesProof && typeof parsed.proofHtml === "string" && parsed.proofHtml.trim().length > 40 && proofGate.allowed) {
    const mat = materializeSparkProof({
      sparkId: rec.spark.id,
      html: parsed.proofHtml,
      dir,
      now,
    });
    if (mat.ok) {
      materializedProof = true;
      rec.spark.artifactPath = mat.artifactPath;
    }
  }

  return {
    ok: true,
    created: true,
    spark: rec.spark,
    materializedProof,
    reason: materializedProof ? "Created dream spark with sandboxed proof" : "Created dream spark in SPARKS.md",
  };
}

export function formatSparksList(dir = AEOLUS_DIR): string {
  const file = loadDreamSparks(dir);
  const active = file.sparks.filter((s) => s.status !== "dismissed");
  const lines = [
    `✦ **Dream Sparks** — ${active.length} active _(sandboxed proofs: ${file.sparkProofEnabled ? "ON · max 1/24h" : "OFF"})_`,
  ];
  if (active.length === 0) {
    lines.push("No active sparks yet. Overnight `/dream` cycles record original curiosities in `SPARKS.md`.");
  } else {
    for (const s of active.slice(0, 8)) {
      const badge = s.artifactPath ? " · **interactive proof**" : "";
      lines.push(`- \`${s.id}\` **${s.title}** _(${s.status}${badge})_\n  ${s.question}`);
    }
  }
  lines.push("_Commands: `/sparks list` · `/sparks add <title> :: <note>` · `/sparks dismiss <id>` · `/sparks proofs on|off`_");
  return lines.join("\n");
}

export function applySparksCommand(
  argsText: string,
  opts?: { dir?: string; now?: Date },
): { ok: boolean; message: string; stagePath?: string; stageTitle?: string } {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const now = opts?.now ?? new Date();
  const trimmed = argsText.trim();
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  const sub = (tokens[0] ?? "list").toLowerCase();

  if (!trimmed || sub === "list" || sub === "status" || sub === "show") {
    return { ok: true, message: formatSparksList(dir) };
  }
  if (sub === "proofs") {
    const mode = (tokens[1] ?? "").toLowerCase();
    if (mode !== "on" && mode !== "off") {
      return { ok: false, message: "Usage: `/sparks proofs on|off`" };
    }
    const file = loadDreamSparks(dir);
    file.sparkProofEnabled = mode === "on";
    saveDreamSparks(file, dir);
    return {
      ok: true,
      message: `✦ Sandboxed dream proof materialization **${mode.toUpperCase()}** _(max 1/24h inside \`sparks/\`, never touching live repos)_.`,
    };
  }
  if (sub === "dismiss" || sub === "archive") {
    const id = tokens[1];
    if (!id) return { ok: false, message: "Usage: `/sparks dismiss <id>`" };
    return markSparkStatus(id, "dismissed", dir);
  }
  if (sub === "promote" || sub === "share") {
    const id = tokens[1];
    if (!id) return { ok: false, message: "Usage: `/sparks promote <id>`" };
    return markSparkStatus(id, sub === "promote" ? "promoted" : "shared", dir);
  }
  if (sub === "open" || sub === "stage") {
    const id = tokens[1];
    if (!id) return { ok: false, message: "Usage: `/sparks open <id>`" };
    const file = loadDreamSparks(dir);
    const spark = file.sparks.find((s) => s.id === id || s.slug === id);
    if (!spark) return { ok: false, message: `Spark "${id}" not found.` };
    if (!spark.artifactPath || !existsSync(spark.artifactPath)) {
      return {
        ok: true,
        message: `✦ **${spark.title}** (\`${spark.id}\`)\n- Question: ${spark.question}\n- Note: ${spark.note}\n_(No materialized proof file attached yet.)_`,
      };
    }
    return {
      ok: true,
      stagePath: spark.artifactPath,
      stageTitle: spark.title,
      message: `✦ Ready on Live Stage: **${spark.title}** (\`${spark.artifactPath}\`)`,
    };
  }
  if (sub === "add") {
    const body = trimmed.replace(/^add\s+/i, "").trim();
    if (!body) return { ok: false, message: "Usage: `/sparks add <title> :: <note>`" };
    const [rawTitle, rawNote] = body.split("::").map((s) => s.trim());
    return recordDreamSpark({
      title: rawTitle || body.slice(0, 60),
      question: rawNote || rawTitle || body,
      note: rawNote || rawTitle || body,
      deservesProof: false,
      dir,
      now,
    });
  }

  return {
    ok: false,
    message: "Usage: `/sparks [list | add <title> :: <note> | open <id> | dismiss <id> | proofs on|off]`",
  };
}
