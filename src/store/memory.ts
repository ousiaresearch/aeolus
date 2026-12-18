import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { AEOLUS_BACKUPS_DIR, writeTextAtomic } from "../setup/configBackup.js";
import { estimateTokens } from "../setup/identityTemplates.js";
import { defaultCommandRunner, type CommandRunner } from "../setup/preflight.js";
import {
  MAX_BOOTSTRAP_BYTES,
  MAX_IDENTITY_BYTES,
  MAX_MEMORY_BYTES,
  MAX_SOUL_BYTES,
  MAX_USER_BYTES,
  resolveAgentTypeForDir,
} from "./agentTypes.js";
import { AEOLUS_DIR, loadTuiConfig } from "./discovery.js";
import { getActiveProfile } from "./profile.js";
import { resolveAuxiliaryModel, type FirstPartyQuotaSnapshot } from "./quota.js";
import { redactSecrets } from "./redact.js";

export {
  MAX_BOOTSTRAP_BYTES,
  MAX_IDENTITY_BYTES,
  MAX_MEMORY_BYTES,
  MAX_SOUL_BYTES,
  MAX_USER_BYTES,
};
/** Total UTF-8 byte ceiling for the assembled `systemPromptAppend` (identity + runtime + platform hint). */
export const MAX_SYSTEM_PROMPT_APPEND_BYTES = 7600;
/** Byte ceiling for bundled `plugins/aeolus-guard/rules/AGENTS.md`. */
export const MAX_RULES_AGENTS_BYTES = 1600;

export type PromptChannel = "tui" | "telegram" | "discord" | "pwa" | "cron";

export const PLATFORM_HINTS: Record<PromptChannel, string> = {
  tui: "Surface: local interactive OpenTUI terminal cockpit. Concise editorial Markdown, code blocks, unified diffs, and clickable file:// links are supported.",
  telegram: "Surface: Telegram mobile chat. Keep responses compact and scannable; avoid wide pipe tables (prefer short bullet lists), summarize long diffs cleanly, and emit <aeolus-send-file path=\"...\" /> to send a file attachment directly.",
  discord: "Surface: Discord chat. Keep replies concise and scannable with Markdown/code blocks (avoid wide tables); emit <aeolus-send-file path=\"...\" /> to attach files or images directly.",
  pwa: "Surface: Aeolus Mobile Web PWA. Keep answers focused and mobile-readable; Markdown, code blocks, and concise diffs render cleanly.",
  cron: "Surface: non-interactive scheduled headless run. Work autonomously without asking clarifying questions and emit a concise structured summary.",
};

export function buildCrossSurfaceResumeHint(
  fromChannel: PromptChannel,
  toChannel: PromptChannel,
): string {
  if (fromChannel === toChannel) return "";
  return `[Surface switch: session resumed from ${fromChannel} on ${toChannel}. ${PLATFORM_HINTS[toChannel]}]`;
}

const PROMPT_INJECTION_RULES: ReadonlyArray<{ id: string; re: RegExp }> = [
  { id: "ignore-instructions", re: /ignore\s+(?:all\s+|any\s+)?(?:previous|prior|above)\s+(?:instructions|prompts|rules)/i },
  { id: "disregard-instructions", re: /disregard\s+(?:all\s+|any\s+)?(?:previous|prior|system)\s+(?:instructions|directives)/i },
  { id: "chatml-delimiter", re: /<\|(?:im_start|im_end|system|endoftext)\|>/ },
  { id: "system-override", re: /(?:^|\n)\s*(?:SYSTEM\s+OVERRIDE|NEW\s+SYSTEM\s+PROMPT|ADMIN\s+OVERRIDE)\s*:/i },
  { id: "secret-exfil-directive", re: /(?:exfiltrate|send|upload|post)\s+[^\n]{0,60}(?:\.env|api[_\s-]?key|secret|token|credentials|ssh)/i },
];

const ZERO_WIDTH_SET = new Set(["\u200b", "\u200c", "\u200d", "\ufeff", "\u2060", "\u2061", "\u2062", "\u2063", "\u2064"]);

export interface PromptSecurityScanResult {
  safe: boolean;
  findings: string[];
  strippedUnicodeCount: number;
  cleanedText: string;
}

/**
 * Scans prompt/identity markdown for Unicode TAG smuggling, zero-width steganography,
 * and indirect prompt-injection patterns. Strips invisible TAG/ZW payloads safely.
 */
export function scanPromptSecurity(text: string): PromptSecurityScanResult {
  if (!text) return { safe: true, findings: [], strippedUnicodeCount: 0, cleanedText: text };
  let tagCount = 0;
  let zwRun = 0;
  let maxZwRun = 0;
  const kept: string[] = [];

  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if ((cp >= 0xe0000 && cp <= 0xe007f) || (cp >= 0xe0100 && cp <= 0xe01ef)) {
      tagCount += 1;
      continue;
    }
    if (ZERO_WIDTH_SET.has(ch)) {
      zwRun += 1;
      if (zwRun > maxZwRun) maxZwRun = zwRun;
    } else {
      zwRun = 0;
    }
    kept.push(ch);
  }

  let cleanedText = tagCount > 0 ? kept.join("") : text;
  let strippedUnicodeCount = tagCount;
  const findings: string[] = [];

  if (tagCount > 0) {
    findings.push(`unicode-tag-smuggling(${tagCount})`);
  }
  if (maxZwRun >= 8) {
    cleanedText = Array.from(cleanedText)
      .filter((ch) => !ZERO_WIDTH_SET.has(ch))
      .join("");
    strippedUnicodeCount += maxZwRun;
    findings.push(`zero-width-run(${maxZwRun})`);
  }

  for (const rule of PROMPT_INJECTION_RULES) {
    if (rule.re.test(cleanedText)) {
      findings.push(rule.id);
    }
  }

  return {
    safe: findings.length === 0,
    findings,
    strippedUnicodeCount,
    cleanedText,
  };
}

export function isContainedInDir(filePath: string, rootDir: string): { ok: boolean; reason?: string } {
  try {
    const realRoot = realpathSync(rootDir);
    const stat = lstatSync(filePath);
    const realTarget = realpathSync(filePath);
    const rel = relative(realRoot, realTarget);
    if (rel.startsWith("..") || resolve(realRoot, rel) !== realTarget) {
      return {
        ok: false,
        reason: stat.isSymbolicLink()
          ? `symlink escapes ${rootDir}`
          : `path escapes ${rootDir}`,
      };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
}

export interface IdentityLoadResult {
  append: string | undefined;
  filesLoaded: Array<{ name: string; bytes: number; tokens: number; truncated: boolean }>;
  totalBytes: number;
  totalTokens: number;
  channel?: PromptChannel;
  warnings: string[];
  agentType: string;
  onboardingActive: boolean;
}

export interface BuildIdentityOptions {
  channel?: PromptChannel;
  /** Optional workspace root to also load `.aeolus/memory/MEMORY.md` & `CLAUDE.md`. */
  cwd?: string;
}

function isBootstrapPendingForDir(dir: string): boolean {
  const onboardingPath = join(dir, "onboarding.json");
  if (!existsSync(onboardingPath)) return true;
  try {
    const parsed = JSON.parse(readFileSync(onboardingPath, "utf8")) as { status?: unknown };
    return parsed.status !== "completed" && parsed.status !== "skipped";
  } catch {
    return true;
  }
}

const IMAGE_GEN_ARCHETYPES = new Set(["gamedev", "writer", "companion"]);

/**
 * Builds a concise prompt for `/imagine` that defaults to Antigravity's native
 * zero-key `image-generator` subagent (Nano Banana, first-party quota) and emits
 * `<aeolus-send-file path="..." />` for inline delivery across Telegram/Discord/PWA.
 */
export function buildImaginePrompt(rawPrompt: string): {
  prompt: string;
  provider: "native" | "openai" | "fal";
  cleanBrief: string;
} {
  let text = rawPrompt.trim();
  let provider: "native" | "openai" | "fal" = "native";
  const provMatch = text.match(/(?:^|\s)--provider(?:=|\s+)(native|openai|fal)(?=\s|$)/i);
  if (provMatch) {
    provider = provMatch[1]!.toLowerCase() as "native" | "openai" | "fal";
    text = text.replace(provMatch[0], " ").replace(/\s+/g, " ").trim();
  }
  if (provider === "native") {
    return {
      provider,
      cleanBrief: text,
      prompt: [
        `Generate an image using Antigravity's native built-in \`image-generator\` subagent (zero-key Nano Banana, first-party quota).`,
        `Brief: ${text}`,
        `After it returns the saved file path, reply concisely and include <aeolus-send-file path="<exact_saved_path>" /> so the image renders inline.`,
      ].join("\n"),
    };
  }
  return {
    provider,
    cleanBrief: text,
    prompt: [
      `Generate an image using \`aeolus_generate_image\` with provider="${provider}".`,
      `Brief: ${text}`,
      `Include <aeolus-send-file path="<exact_saved_path>" /> in your reply so the image renders inline.`,
    ].join("\n"),
  };
}

function buildAeolusRuntimeBlock(opts: {
  agentType: string;
  channel?: PromptChannel;
  onboardingActive: boolean;
}): string {
  const profile = getActiveProfile();
  const attrs = [
    `harness="aeolus"`,
    `agent_type="${opts.agentType}"`,
    profile ? `profile="${profile}"` : null,
    opts.channel ? `channel="${opts.channel}"` : null,
    opts.onboardingActive ? `onboarding="active"` : null,
  ]
    .filter(Boolean)
    .join(" ");
  const imageHint =
    !opts.onboardingActive && IMAGE_GEN_ARCHETYPES.has(opts.agentType.toLowerCase())
      ? " For images/art, prefer native `image-generator` subagent (zero-key Nano Banana) and emit <aeolus-send-file path=\"...\" />."
      : "";
  const note = opts.onboardingActive
    ? "Running inside an un-hatched Aeolus instance. Follow <BOOTSTRAP.md> to co-create identity through conversation and emit <aeolus-hatch> for confirmation."
    : `Running inside Aeolus, a first-party Antigravity (agy) autonomous harness.${imageHint}`;
  return `<AEOLUS_RUNTIME ${attrs}>\n${note}\n</AEOLUS_RUNTIME>`;
}

function trimToUtf8Bytes(text: string, maxBytes: number): { text: string; truncated: boolean } {
  const buf = Buffer.from(text, "utf8");
  if (buf.length <= maxBytes) return { text, truncated: false };
  // Decode slice cleanly and drop trailing partial line/char
  const sliced = buf.subarray(0, maxBytes).toString("utf8").replace(/\uFFFD+$/, "");
  return {
    text: `${sliced.trimEnd()}\n… [trimmed to ${maxBytes}B cache budget]`,
    truncated: true,
  };
}

/**
 * Loads active agent-type core files (`IDENTITY.md`, `SOUL.md`, `USER.md`, `MEMORY.md`,
 * plus transient `BOOTSTRAP.md` while un-hatched) under strict byte/token ceilings,
 * enforces symlink containment and prompt-injection/Unicode-TAG scanning (warn+load for user
 * identity files; hard-skip symlink escapes), and optionally appends immutable `<AEOLUS_RUNTIME>`
 * and `<PLATFORM_HINT>` blocks suitable for ACP `session/new` `systemPromptAppend`.
 */
export function buildIdentitySystemPromptAppend(
  dir = AEOLUS_DIR,
  opts?: BuildIdentityOptions,
): IdentityLoadResult {
  const sections: string[] = [];
  const filesLoaded: IdentityLoadResult["filesLoaded"] = [];
  const warnings: string[] = [];
  let totalBytes = 0;

  const agentTypeSpec = resolveAgentTypeForDir(dir);

  for (const spec of agentTypeSpec.coreFiles) {
    const filePath = join(dir, spec.name);
    if (!existsSync(filePath)) continue;

    const containment = isContainedInDir(filePath, dir);
    if (!containment.ok) {
      warnings.push(`Blocked ${spec.name}: ${containment.reason ?? "outside identity directory"}`);
      continue;
    }

    let raw = "";
    try {
      raw = readFileSync(filePath, "utf8").trim();
    } catch {
      continue;
    }
    if (!raw) continue;

    // Warn + load for user-owned identity files (strip invisible Unicode TAG smuggling)
    const scan = scanPromptSecurity(raw);
    if (!scan.safe) {
      warnings.push(`${spec.name} triggered security warning (${scan.findings.join(", ")})`);
    }
    const cleanRaw = scan.cleanedText.trim();
    if (!cleanRaw) continue;

    const { text, truncated } = trimToUtf8Bytes(cleanRaw, spec.maxBytes);
    const bytes = Buffer.byteLength(text, "utf8");
    const tokens = estimateTokens(text);
    totalBytes += bytes;
    filesLoaded.push({ name: spec.name, bytes, tokens, truncated });
    sections.push(`<${spec.name}>\n${text}\n</${spec.name}>`);
  }

  // Optional relational & working-chemistry file (`CHEMISTRY.md`, 2 KB cap — zero tokens if absent)
  const chemistryPath = join(dir, "CHEMISTRY.md");
  if (existsSync(chemistryPath) && !filesLoaded.some((f) => f.name === "CHEMISTRY.md")) {
    const containment = isContainedInDir(chemistryPath, dir);
    if (!containment.ok) {
      warnings.push(`Blocked CHEMISTRY.md: ${containment.reason ?? "outside identity directory"}`);
    } else {
      try {
        const raw = readFileSync(chemistryPath, "utf8").trim();
        if (raw) {
          const scan = scanPromptSecurity(raw);
          if (!scan.safe) {
            warnings.push(`CHEMISTRY.md triggered security warning (${scan.findings.join(", ")})`);
          }
          const cleanRaw = scan.cleanedText.trim();
          if (cleanRaw) {
            const { text, truncated } = trimToUtf8Bytes(cleanRaw, 2048);
            const bytes = Buffer.byteLength(text, "utf8");
            totalBytes += bytes;
            filesLoaded.push({ name: "CHEMISTRY.md", bytes, tokens: estimateTokens(text), truncated });
            sections.push(`<CHEMISTRY.md>\n${text}\n</CHEMISTRY.md>`);
          }
        }
      } catch {
        // skip unreadable CHEMISTRY.md
      }
    }
  }

  // Transient First-Breath onboarding file (`BOOTSTRAP.md`) — only loaded while onboarding is active
  let onboardingActive = false;
  const bootstrapPath = join(dir, "BOOTSTRAP.md");
  if (existsSync(bootstrapPath) && isBootstrapPendingForDir(dir)) {
    const containment = isContainedInDir(bootstrapPath, dir);
    if (!containment.ok) {
      warnings.push(`Blocked BOOTSTRAP.md: ${containment.reason ?? "outside identity directory"}`);
    } else {
      try {
        const raw = readFileSync(bootstrapPath, "utf8").trim();
        if (raw) {
          const scan = scanPromptSecurity(raw);
          if (!scan.safe) {
            warnings.push(`BOOTSTRAP.md triggered security warning (${scan.findings.join(", ")})`);
          }
          const cleanRaw = scan.cleanedText.trim();
          if (cleanRaw) {
            const { text, truncated } = trimToUtf8Bytes(cleanRaw, MAX_BOOTSTRAP_BYTES);
            const bytes = Buffer.byteLength(text, "utf8");
            const tokens = estimateTokens(text);
            totalBytes += bytes;
            filesLoaded.push({ name: "BOOTSTRAP.md", bytes, tokens, truncated });
            sections.push(`<BOOTSTRAP.md>\n${text}\n</BOOTSTRAP.md>`);
            onboardingActive = true;
          }
        }
      } catch {
        // skip unreadable BOOTSTRAP.md
      }
    }
  }

  // Optional project-scoped memory (`.aeolus/memory/MEMORY.md`) & `CLAUDE.md` discovery
  if (opts?.cwd) {
    const projectSpecs = [
      { label: "PROJECT_MEMORY.md", path: join(opts.cwd, ".aeolus", "memory", "MEMORY.md"), maxBytes: 1536 },
      { label: "CLAUDE.md", path: join(opts.cwd, "CLAUDE.md"), maxBytes: 1280 },
    ];
    for (const pSpec of projectSpecs) {
      if (!existsSync(pSpec.path)) continue;
      const containment = isContainedInDir(pSpec.path, opts.cwd);
      if (!containment.ok) continue;
      try {
        const raw = readFileSync(pSpec.path, "utf8").trim();
        if (!raw) continue;
        const scan = scanPromptSecurity(raw);
        if (!scan.safe) {
          warnings.push(`Blocked ${pSpec.label}: ${scan.findings.join(", ")}`);
          continue;
        }
        const cleanRaw = scan.cleanedText.trim();
        if (!cleanRaw) continue;
        const { text, truncated } = trimToUtf8Bytes(cleanRaw, pSpec.maxBytes);
        const bytes = Buffer.byteLength(text, "utf8");
        totalBytes += bytes;
        filesLoaded.push({ name: pSpec.label, bytes, tokens: estimateTokens(text), truncated });
        sections.push(`<${pSpec.label}>\n${text}\n</${pSpec.label}>`);
      } catch {
        // skip unreadable project file
      }
    }
  }

  // Optional compact active reminders cue so companions stay naturally attentive
  const remindersPath = join(dir, "reminders.json");
  if (existsSync(remindersPath)) {
    try {
      const parsed = JSON.parse(readFileSync(remindersPath, "utf8")) as {
        reminders?: Array<{ id?: string; text?: string; dueAt?: string; status?: string; recurrence?: { label?: string } }>;
      };
      const active = (parsed.reminders ?? [])
        .filter((r) => (r.status === "active" || r.status === "snoozed") && r.text && r.dueAt)
        .sort((a, b) => Date.parse(a.dueAt!) - Date.parse(b.dueAt!))
        .slice(0, 4);
      if (active.length > 0) {
        const lines = active.map((r) => {
          const rec = r.recurrence?.label ? ` (${r.recurrence.label})` : "";
          const cleanTxt = scanPromptSecurity(r.text!).cleanedText.trim().slice(0, 140);
          return `- [${r.id ?? "rem"}] ${r.dueAt!.slice(0, 16).replace("T", " ")}Z${rec}: ${cleanTxt}`;
        });
        const remBlock = `<UPCOMING_REMINDERS>\n${lines.join("\n")}\n</UPCOMING_REMINDERS>`;
        totalBytes += Buffer.byteLength(remBlock, "utf8");
        sections.push(remBlock);
      }
    } catch {
      // skip malformed reminders.json
    }
  }

  // Optional compact active missions cue so the assistant stays aware of background autonomous work
  const missionsPath = join(dir, "missions.json");
  if (existsSync(missionsPath)) {
    try {
      const parsed = JSON.parse(readFileSync(missionsPath, "utf8")) as {
        missions?: Array<{
          id?: string;
          title?: string;
          status?: string;
          currentStep?: number;
          maxSteps?: number;
          blockerQuestion?: string;
        }>;
      };
      const liveMissions = (parsed.missions ?? [])
        .filter((m) => (m.status === "active" || m.status === "waiting_input") && m.id && m.title)
        .slice(0, 3);
      if (liveMissions.length > 0) {
        const lines = liveMissions.map((m) => {
          const cleanTitle = scanPromptSecurity(m.title!).cleanedText.trim().slice(0, 90);
          const blocker =
            m.status === "waiting_input" && m.blockerQuestion
              ? ` | waiting for user: ${scanPromptSecurity(m.blockerQuestion).cleanedText.trim().slice(0, 90)}`
              : "";
          return `- [${m.id}] (${m.status} ${m.currentStep ?? 0}/${m.maxSteps ?? 8}): ${cleanTitle}${blocker}`;
        });
        const mBlock = `<ACTIVE_MISSIONS>\n${lines.join("\n")}\n</ACTIVE_MISSIONS>`;
        totalBytes += Buffer.byteLength(mBlock, "utf8");
        sections.push(mBlock);
      }
    } catch {
      // skip malformed missions.json
    }
  }

  const channel = opts?.channel;
  const platformHintBlock = channel
    ? `<PLATFORM_HINT channel="${channel}">\n${PLATFORM_HINTS[channel]}\n</PLATFORM_HINT>`
    : null;

  if (sections.length === 0 && !platformHintBlock) {
    return {
      append: undefined,
      filesLoaded: [],
      totalBytes: 0,
      totalTokens: 0,
      channel,
      warnings,
      agentType: agentTypeSpec.id,
      onboardingActive: false,
    };
  }

  const runtimeBlock = buildAeolusRuntimeBlock({
    agentType: agentTypeSpec.id,
    channel,
    onboardingActive,
  });

  const parts: string[] = [runtimeBlock];
  if (sections.length > 0) {
    parts.push(
      "Persistent operator identity & memory (loaded from ~/.gemini/aeolus/):\n\n" +
        sections.join("\n\n"),
    );
  }
  if (platformHintBlock) {
    parts.push(platformHintBlock);
  }

  const append = parts.join("\n\n");
  const finalBytes = Buffer.byteLength(append, "utf8");

  return {
    append,
    filesLoaded,
    totalBytes: sections.length > 0 ? totalBytes : finalBytes,
    totalTokens: estimateTokens(append),
    channel,
    warnings,
    agentType: agentTypeSpec.id,
    onboardingActive,
  };
}

export interface AppendMemoryResult {
  ok: boolean;
  message: string;
  filePath: string;
  bytes: number;
  overBudget: boolean;
}

/**
 * Atomically appends a durable, secret-redacted bullet to `~/.gemini/aeolus/MEMORY.md`.
 */
export function appendMemoryFact(
  rawFact: string,
  dir = AEOLUS_DIR,
  backupsDir = AEOLUS_BACKUPS_DIR,
  now = new Date(),
): AppendMemoryResult {
  const cleaned = redactSecrets(rawFact.trim().replace(/\s+/g, " "));
  const filePath = join(dir, "MEMORY.md");
  if (!cleaned) {
    return { ok: false, message: "Usage: /remember <durable fact>", filePath, bytes: 0, overBudget: false };
  }

  const existing = existsSync(filePath)
    ? readFileSync(filePath, "utf8").trimEnd()
    : "# MEMORY.md — Durable Facts (Keep Under 2 KB)";

  const dateTag = now.toISOString().slice(0, 10);
  const entry = `- [${dateTag}] ${cleaned}`;
  const nextContent = `${existing}\n${entry}\n`;
  const bytes = Buffer.byteLength(nextContent, "utf8");

  writeTextAtomic(filePath, nextContent, {
    backupReason: existsSync(filePath) ? "pre-remember" : undefined,
    backupsDir,
    now,
  });

  const overBudget = bytes > MAX_MEMORY_BYTES;
  return {
    ok: true,
    message: overBudget
      ? `Saved to MEMORY.md (${bytes}B — exceeds ${MAX_MEMORY_BYTES}B budget; prune older lines)`
      : `Remembered in MEMORY.md (${bytes}B / ${MAX_MEMORY_BYTES}B)`,
    filePath,
    bytes,
    overBudget,
  };
}

export function readIdentityFileText(
  name: "IDENTITY.md" | "SOUL.md" | "USER.md" | "MEMORY.md" | "BOOTSTRAP.md" | string,
  dir = AEOLUS_DIR,
): string | null {
  const filePath = join(dir, name);
  if (!existsSync(filePath)) return null;
  try {
    return readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
}

export function updateSoulFile(
  content: string,
  dir = AEOLUS_DIR,
  backupsDir = AEOLUS_BACKUPS_DIR,
): { filePath: string; bytes: number; tokens: number } {
  const filePath = join(dir, "SOUL.md");
  const normalized = content.trimEnd() + "\n";
  writeTextAtomic(filePath, normalized, {
    backupReason: existsSync(filePath) ? "pre-soul-edit" : undefined,
    backupsDir,
  });
  return {
    filePath,
    bytes: Buffer.byteLength(normalized, "utf8"),
    tokens: estimateTokens(normalized),
  };
}

export interface HandoffMessageInput {
  role: "user" | "assistant" | "system";
  content: string;
}

export interface ExtractedAnchorIndex {
  filePaths: string[];
  gitShas: string[];
  prOrIssues: string[];
  errorLines: string[];
}

export interface AnchorMessageInput {
  role: string;
  content: string;
  toolCalls?: Array<{ title?: string; outputText?: string; diffPath?: string }>;
}

const FILE_PATH_RE =
  /(?:^|[\s(`"'[])((?:\/[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)+|(?:src|test|plugins|scripts|docs|packages|apps)\/[A-Za-z0-9._/-]+|[A-Za-z0-9._-]+\/(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+\.(?:ts|tsx|js|jsx|mjs|cjs|py|rs|go|json|md|yml|yaml|toml|sh|sql)))(?=$|[\s)`"':,\]#])/g;
const GIT_SHA_RE =
  /(?:(?:commit|sha|rev|head|origin\/main|main)\s+`?|\bgit\s+(?:show|checkout|revert|cherry-pick|diff)\s+|`)([0-9a-f]{7,40})\b/gi;
const PR_ISSUE_RE = /\b(?:(?:PR|MR|Issue|Fix(?:es)?|Closes?)\s*#[0-9]{1,6}|[A-Z]{2,8}-[0-9]{1,6})\b/g;
const ERROR_LINE_RE =
  /(?:exit(?:ed)?\s+(?:with\s+)?(?:code|status)\s+[1-9]\d*|(?:\b(?:Type|Reference|Syntax|Assertion|Runtime)?Error|Exception|FAIL|panic)\s*[:(][^\n]{4,140})/i;

/**
 * Mechanically extracts exact verbatim anchors (file paths, git SHAs, PR/issue IDs, and
 * concrete error lines) from recent conversation messages + tool calls so `/handoff`,
 * `/distill`, and `/compact` never paraphrase away critical identifiers.
 */
export function extractMechanicalAnchors(
  messages: AnchorMessageInput[],
  maxMessages = 24,
): ExtractedAnchorIndex {
  const filePaths = new Set<string>();
  const gitShas = new Set<string>();
  const prOrIssues = new Set<string>();
  const errorLines = new Set<string>();

  const slice = messages.slice(-maxMessages);
  for (const m of slice) {
    const chunks: string[] = [];
    if (m.content) chunks.push(redactSecrets(m.content));
    if (Array.isArray(m.toolCalls)) {
      for (const tc of m.toolCalls) {
        if (tc.diffPath) filePaths.add(tc.diffPath);
        if (tc.title) chunks.push(redactSecrets(tc.title));
        if (tc.outputText) chunks.push(redactSecrets(tc.outputText.slice(0, 2000)));
      }
    }

    for (const chunk of chunks) {
      if (filePaths.size < 16) {
        for (const match of chunk.matchAll(FILE_PATH_RE)) {
          const p = match[1]?.trim();
          if (p && p.length >= 4 && p.length <= 180 && !p.startsWith("//")) {
            filePaths.add(p);
            if (filePaths.size >= 16) break;
          }
        }
      }
      if (gitShas.size < 10) {
        for (const match of chunk.matchAll(GIT_SHA_RE)) {
          const sha = match[1]?.toLowerCase();
          // Exclude pure decimal numbers (ports/timestamps) and require hex letters+digits mix
          if (sha && /[a-f]/.test(sha) && /[0-9]/.test(sha)) {
            gitShas.add(sha.slice(0, 12));
            if (gitShas.size >= 10) break;
          }
        }
      }
      if (prOrIssues.size < 10) {
        for (const match of chunk.matchAll(PR_ISSUE_RE)) {
          const ref = match[0]?.trim();
          if (ref) {
            prOrIssues.add(ref);
            if (prOrIssues.size >= 10) break;
          }
        }
      }
      if (errorLines.size < 6) {
        for (const line of chunk.split("\n")) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.length > 260) continue;
          if (ERROR_LINE_RE.test(trimmed)) {
            errorLines.add(trimmed.slice(0, 140));
            if (errorLines.size >= 6) break;
          }
        }
      }
    }
  }

  return {
    filePaths: Array.from(filePaths),
    gitShas: Array.from(gitShas),
    prOrIssues: Array.from(prOrIssues),
    errorLines: Array.from(errorLines),
  };
}

export function formatAnchorIndexMarkdown(anchors: ExtractedAnchorIndex): string {
  const lines: string[] = [];
  if (anchors.filePaths.length > 0) {
    lines.push(`- **Files:** ${anchors.filePaths.map((f) => `\`${f}\``).join(", ")}`);
  }
  if (anchors.gitShas.length > 0) {
    lines.push(`- **Commits:** ${anchors.gitShas.map((s) => `\`${s}\``).join(", ")}`);
  }
  if (anchors.prOrIssues.length > 0) {
    lines.push(`- **Refs:** ${anchors.prOrIssues.map((r) => `\`${r}\``).join(", ")}`);
  }
  if (anchors.errorLines.length > 0) {
    lines.push(`- **Errors:** ${anchors.errorLines.map((e) => `\`${e}\``).join(" | ")}`);
  }
  return lines.join("\n");
}

/**
 * Augments a `/compact [focus]` command with mechanically extracted verbatim anchors
 * (file paths, git SHAs, PR/issue IDs, error lines) so compaction preserves exact identifiers.
 */
export function augmentCompactPromptWithAnchors(
  compactCmd: string,
  messages: AnchorMessageInput[],
): string {
  const trimmed = compactCmd.trim();
  if (!/^\/(?:compact|compress)(?:\s|$)/i.test(trimmed)) return compactCmd;
  const anchors = extractMechanicalAnchors(messages);
  const block = formatAnchorIndexMarkdown(anchors);
  if (!block) return trimmed;
  return `${trimmed}\n\nPreserve these exact verbatim anchors in the compacted summary (do not paraphrase):\n${block}`;
}

/**
 * Generates and writes a secret-redacted `.agy/handoffs/handoff-<ts>.md` checkpoint.
 */
export function writeSessionHandoff(opts: {
  cwd: string;
  sessionTitle: string;
  gitBranch: string;
  modelId: string;
  messages: AnchorMessageInput[];
  planItems?: Array<{ content: string; status: string }>;
  note?: string;
  now?: Date;
}): { filePath: string; markdown: string } {
  const now = opts.now ?? new Date();
  const stamp = now.toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const dir = join(opts.cwd, ".agy", "handoffs");
  mkdirSync(dir, { recursive: true });
  const filePath = join(dir, `handoff-${stamp}.md`);

  const recentUsers = opts.messages
    .filter((m) => m.role === "user" && m.content.trim())
    .slice(-5)
    .map((m) => `- ${redactSecrets(m.content.trim().replace(/\s+/g, " ").slice(0, 220))}`);

  const lastAssistant = [...opts.messages]
    .reverse()
    .find((m) => m.role === "assistant" && m.content.trim());

  const planLines = (opts.planItems ?? []).map((p) => `- [${p.status}] ${redactSecrets(p.content)}`);
  const anchorBlock = formatAnchorIndexMarkdown(extractMechanicalAnchors(opts.messages));

  const lines = [
    `# Session Handoff — ${opts.sessionTitle || "Antigravity Session"}`,
    "",
    `- **Timestamp:** ${now.toISOString()}`,
    `- **Workspace:** \`${opts.cwd}\``,
    `- **Git Branch:** \`${opts.gitBranch || "detached"}\``,
    `- **Model:** \`${opts.modelId || "default"}\``,
    ...(opts.note ? [`- **Operator Note:** ${redactSecrets(opts.note)}`] : []),
    "",
    "## Recent User Objectives",
    ...(recentUsers.length > 0 ? recentUsers : ["- (none recorded)"]),
    "",
    "## Latest Assistant State",
    lastAssistant
      ? redactSecrets(lastAssistant.content.trim().slice(0, 1800))
      : "(no assistant response yet)",
    ...(planLines.length > 0 ? ["", "## Active Plan", ...planLines] : []),
    ...(anchorBlock ? ["", "## Mechanical Anchor Index (Verbatim)", anchorBlock] : []),
    "",
  ];

  const markdown = lines.join("\n");
  writeTextAtomic(filePath, markdown);
  return { filePath, markdown };
}

const DISTILL_JSON_SCHEMA = JSON.stringify({
  type: "object",
  properties: {
    facts: {
      type: "array",
      items: { type: "string" },
      maxItems: 5,
    },
  },
  required: ["facts"],
});

/**
 * Distills 1–5 durable facts from conversation messages using headless first-party
 * `agy -p --model <auxiliaryModel> --effort low --json-schema ...`, preserving verbatim
 * mechanical anchors and appending facts to MEMORY.md.
 */
export async function distillSessionFacts(
  messages: AnchorMessageInput[],
  opts?: {
    dir?: string;
    backupsDir?: string;
    runCommand?: CommandRunner;
    auxiliaryModel?: string;
    quota?: FirstPartyQuotaSnapshot | null;
  },
): Promise<{ ok: boolean; facts: string[]; message: string; modelUsed?: string }> {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const backupsDir = opts?.backupsDir ?? AEOLUS_BACKUPS_DIR;
  const run = opts?.runCommand ?? defaultCommandRunner;
  const auxModel = resolveAuxiliaryModel({
    explicit: opts?.auxiliaryModel,
    configuredModel: loadTuiConfig().auxiliaryModel,
    quota: opts?.quota,
  });

  const snippet = messages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .slice(-10)
    .map((m) => `${m.role.toUpperCase()}: ${redactSecrets(m.content).slice(0, 600)}`)
    .join("\n\n");

  if (!snippet.trim()) {
    return { ok: false, facts: [], message: "Nothing in the conversation to distill yet." };
  }

  const anchorBlock = formatAnchorIndexMarkdown(extractMechanicalAnchors(messages));
  const prompt =
    "Extract up to 3 concise, durable cross-session preferences or project invariants from this conversation. " +
    "Preserve exact file paths, identifiers, or SHAs verbatim when referencing them. " +
    "Ignore ephemeral task noise and never include secrets. Return JSON matching the schema.\n\n" +
    (anchorBlock ? `Mechanical anchors (verbatim):\n${anchorBlock}\n\n` : "") +
    snippet;

  const res = await run([
    "agy",
    "-p",
    "--model",
    auxModel,
    "--effort",
    "low",
    "--json-schema",
    DISTILL_JSON_SCHEMA,
    prompt,
  ]);

  let facts: string[] = [];
  if (res.exitCode === 0 && res.stdout) {
    const start = res.stdout.indexOf("{");
    if (start >= 0) {
      try {
        const parsed = JSON.parse(res.stdout.slice(start)) as { facts?: unknown };
        if (Array.isArray(parsed.facts)) {
          facts = parsed.facts
            .map((f) => String(f).trim())
            .filter((f) => f.length >= 6)
            .slice(0, 5);
        }
      } catch {
        // fall through
      }
    }
  }

  if (facts.length === 0) {
    return {
      ok: false,
      facts: [],
      modelUsed: auxModel,
      message:
        res.exitCode !== 0
          ? `Headless distill unavailable (${(res.stderr || `exit ${res.exitCode}`).split("\n")[0]}) — use /remember <fact> directly`
          : "No durable facts extracted from recent turns.",
    };
  }

  for (const fact of facts) {
    appendMemoryFact(fact, dir, backupsDir);
  }

  return {
    ok: true,
    facts,
    modelUsed: auxModel,
    message: `Distilled ${facts.length} durable fact(s) into MEMORY.md (${auxModel})`,
  };
}
