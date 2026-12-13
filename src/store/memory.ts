import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { AGY_TUI_BACKUPS_DIR, writeTextAtomic } from "../setup/configBackup.js";
import { estimateTokens } from "../setup/identityTemplates.js";
import { defaultCommandRunner, type CommandRunner } from "../setup/preflight.js";
import { AGY_TUI_DIR } from "./discovery.js";
import { redactSecrets } from "./redact.js";

export const MAX_SOUL_BYTES = 2048;
export const MAX_USER_BYTES = 1536;
export const MAX_MEMORY_BYTES = 2048;

export interface IdentityLoadResult {
  append: string | undefined;
  filesLoaded: Array<{ name: string; bytes: number; tokens: number; truncated: boolean }>;
  totalBytes: number;
  totalTokens: number;
}

const IDENTITY_BUDGETS: Array<{ name: "SOUL.md" | "USER.md" | "MEMORY.md"; maxBytes: number }> = [
  { name: "SOUL.md", maxBytes: MAX_SOUL_BYTES },
  { name: "USER.md", maxBytes: MAX_USER_BYTES },
  { name: "MEMORY.md", maxBytes: MAX_MEMORY_BYTES },
];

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
 * Loads `~/.gemini/agy-tui/{SOUL.md,USER.md,MEMORY.md}` under strict byte/token ceilings
 * and formats a compact block suitable for ACP `session/new` `systemPromptAppend`.
 */
export function buildIdentitySystemPromptAppend(dir = AGY_TUI_DIR): IdentityLoadResult {
  const sections: string[] = [];
  const filesLoaded: IdentityLoadResult["filesLoaded"] = [];
  let totalBytes = 0;

  for (const spec of IDENTITY_BUDGETS) {
    const filePath = join(dir, spec.name);
    if (!existsSync(filePath)) continue;
    let raw = "";
    try {
      raw = readFileSync(filePath, "utf8").trim();
    } catch {
      continue;
    }
    if (!raw) continue;
    const { text, truncated } = trimToUtf8Bytes(raw, spec.maxBytes);
    const bytes = Buffer.byteLength(text, "utf8");
    const tokens = estimateTokens(text);
    totalBytes += bytes;
    filesLoaded.push({ name: spec.name, bytes, tokens, truncated });
    sections.push(`<${spec.name}>\n${text}\n</${spec.name}>`);
  }

  if (sections.length === 0) {
    return {
      append: undefined,
      filesLoaded: [],
      totalBytes: 0,
      totalTokens: 0,
    };
  }

  const append =
    "Persistent operator identity & memory (loaded from ~/.gemini/agy-tui/):\n\n" +
    sections.join("\n\n");

  return {
    append,
    filesLoaded,
    totalBytes,
    totalTokens: estimateTokens(append),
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
 * Atomically appends a durable, secret-redacted bullet to `~/.gemini/agy-tui/MEMORY.md`.
 */
export function appendMemoryFact(
  rawFact: string,
  dir = AGY_TUI_DIR,
  backupsDir = AGY_TUI_BACKUPS_DIR,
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
  name: "SOUL.md" | "USER.md" | "MEMORY.md",
  dir = AGY_TUI_DIR,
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
  dir = AGY_TUI_DIR,
  backupsDir = AGY_TUI_BACKUPS_DIR,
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

/**
 * Generates and writes a secret-redacted `.agy/handoffs/handoff-<ts>.md` checkpoint.
 */
export function writeSessionHandoff(opts: {
  cwd: string;
  sessionTitle: string;
  gitBranch: string;
  modelId: string;
  messages: HandoffMessageInput[];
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
 * `agy -p --model "Gemini 4 Hydrogen" --effort low --json-schema ...`, appending them to MEMORY.md.
 */
export async function distillSessionFacts(
  messages: HandoffMessageInput[],
  opts?: {
    dir?: string;
    backupsDir?: string;
    runCommand?: CommandRunner;
  },
): Promise<{ ok: boolean; facts: string[]; message: string }> {
  const dir = opts?.dir ?? AGY_TUI_DIR;
  const backupsDir = opts?.backupsDir ?? AGY_TUI_BACKUPS_DIR;
  const run = opts?.runCommand ?? defaultCommandRunner;

  const snippet = messages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .slice(-10)
    .map((m) => `${m.role.toUpperCase()}: ${redactSecrets(m.content).slice(0, 600)}`)
    .join("\n\n");

  if (!snippet.trim()) {
    return { ok: false, facts: [], message: "Nothing in the conversation to distill yet." };
  }

  const prompt =
    "Extract up to 3 concise, durable cross-session preferences or project invariants from this conversation. " +
    "Ignore ephemeral task noise and never include secrets. Return JSON matching the schema.\n\n" +
    snippet;

  const res = await run([
    "agy",
    "-p",
    "--model",
    "Gemini 4 Hydrogen",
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
    message: `Distilled ${facts.length} durable fact(s) into MEMORY.md`,
  };
}
