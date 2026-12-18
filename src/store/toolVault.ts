import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { AEOLUS_DIR } from "./discovery.js";
import { BASE_AEOLUS_DIR } from "./profile.js";

/**
 * Profile-scoped Tool Secrets Vault & Connector Registry (`src/store/toolVault.ts`).
 *
 * Aeolus keeps all LLM reasoning/coding/dreaming 100% on first-party `agy` quota
 * (zero third-party LLM API keys), while letting users plug in optional BYO API keys
 * for external sensory & action tooling (studio-grade TTS voice, web search, calendar,
 * email, issue trackers).
 *
 * Security invariants:
 * - Stored in `<profileDir>/tool-secrets.json` with `0o600` permissions via atomic rename.
 * - Protected from model reads and shell exfiltration by `plugins/aeolus-guard/hooks/security_guard.py`.
 * - Never injected into system prompts or returned unmasked in CLI/Telegram/Web status output.
 */

export const TOOL_VAULT_FILENAME = "tool-secrets.json";

export type ToolConnectorCategory = "voice" | "research" | "ops" | "life";

export interface ToolConnectorSpec {
  id: string;
  label: string;
  category: ToolConnectorCategory;
  /** Primary canonical secret key (omitted for zero-key connectors). */
  secretKey?: string;
  /** Short friendly aliases accepted by `aeolus tools set <alias> <val>`. */
  aliases: readonly string[];
  zeroKey?: boolean;
  recommendedFor: readonly string[];
  description: string;
  setupHint: string;
}

export const BUILTIN_TOOL_CONNECTORS: readonly ToolConnectorSpec[] = [
  {
    id: "elevenlabs",
    label: "ElevenLabs Voice",
    category: "voice",
    secretKey: "ELEVENLABS_API_KEY",
    aliases: ["elevenlabs", "11labs", "eleven"],
    recommendedFor: ["companion", "default"],
    description: "Studio-grade expressive voice notes (native OGG/Opus, zero ffmpeg needed)",
    setupHint: "aeolus tools set elevenlabs <ELEVENLABS_API_KEY>",
  },
  {
    id: "openai-tts",
    label: "OpenAI Voice (TTS)",
    category: "voice",
    secretKey: "OPENAI_API_KEY",
    aliases: ["openai", "openai-tts"],
    recommendedFor: ["companion", "default", "ops"],
    description: "Fast, natural OGG/Opus voice replies (gpt-4o-mini-tts / tts-1)",
    setupHint: "aeolus tools set openai <OPENAI_API_KEY>",
  },
  {
    id: "edge-tts",
    label: "Edge Neural TTS",
    category: "voice",
    aliases: ["edge", "edge-tts"],
    zeroKey: true,
    recommendedFor: ["companion", "default"],
    description: "Zero-key neural TTS via local `edge-tts` CLI (pipx install edge-tts)",
    setupHint: "pipx install edge-tts  # zero API key required",
  },
  {
    id: "local-tts",
    label: "Local OS / Piper TTS",
    category: "voice",
    aliases: ["local", "piper", "say"],
    zeroKey: true,
    recommendedFor: ["companion", "default"],
    description: "Offline local TTS via `piper`, macOS `say`, or `espeak-ng`",
    setupHint: "Uses piper, macOS say, or espeak-ng when installed locally",
  },
  {
    id: "exa",
    label: "Exa Neural Search",
    category: "research",
    secretKey: "EXA_API_KEY",
    aliases: ["exa"],
    recommendedFor: ["researcher"],
    description: "High-signal semantic web, paper & docs search",
    setupHint: "aeolus tools set exa <EXA_API_KEY>",
  },
  {
    id: "tavily",
    label: "Tavily Research Search",
    category: "research",
    secretKey: "TAVILY_API_KEY",
    aliases: ["tavily"],
    recommendedFor: ["researcher", "writer"],
    description: "Structured web search & citation extraction",
    setupHint: "aeolus tools set tavily <TAVILY_API_KEY>",
  },
  {
    id: "firecrawl",
    label: "Firecrawl Web Extractor",
    category: "research",
    secretKey: "FIRECRAWL_API_KEY",
    aliases: ["firecrawl"],
    recommendedFor: ["researcher", "engineer"],
    description: "Clean Markdown extraction from JS-heavy web pages",
    setupHint: "aeolus tools set firecrawl <FIRECRAWL_API_KEY>",
  },
  {
    id: "brave",
    label: "Brave Search",
    category: "research",
    secretKey: "BRAVE_API_KEY",
    aliases: ["brave", "brave-search"],
    recommendedFor: ["researcher", "default"],
    description: "Independent web & news search index",
    setupHint: "aeolus tools set brave <BRAVE_API_KEY>",
  },
  {
    id: "jina",
    label: "Jina Reader",
    category: "research",
    secretKey: "JINA_API_KEY",
    aliases: ["jina", "jina-reader"],
    recommendedFor: ["researcher", "writer", "engineer"],
    description: "Clean Markdown reader for URLs & PDFs (zero-key fallback; optional key for higher limits)",
    setupHint: "aeolus tools set jina <JINA_API_KEY>  # optional; zero-key works out of the box",
  },
  {
    id: "perplexity",
    label: "Perplexity Sonar Search",
    category: "research",
    secretKey: "PERPLEXITY_API_KEY",
    aliases: ["perplexity", "sonar", "pplx"],
    recommendedFor: ["researcher", "default"],
    description: "Live cited web research answers via Perplexity Sonar",
    setupHint: "aeolus tools set perplexity <PERPLEXITY_API_KEY>",
  },
  {
    id: "youtube",
    label: "YouTube Transcripts",
    category: "research",
    aliases: ["youtube", "yt", "yt-transcript"],
    zeroKey: true,
    recommendedFor: ["researcher", "writer", "companion"],
    description: "Zero-key YouTube transcript extraction into notes & Deep Recall",
    setupHint: "Zero-key ready via aeolus_youtube_transcript",
  },
  {
    id: "calendar-ics",
    label: "Calendar ICS Feed",
    category: "life",
    secretKey: "CALENDAR_ICS_URL",
    aliases: ["calendar", "calendar-ics", "ics"],
    recommendedFor: ["companion", "default"],
    description: "Read-only private .ics calendar URL (zero OAuth setup)",
    setupHint: "aeolus tools set calendar <PRIVATE_ICS_URL>",
  },
  {
    id: "resend",
    label: "Resend Email",
    category: "ops",
    secretKey: "RESEND_API_KEY",
    aliases: ["resend", "email"],
    recommendedFor: ["ops", "writer"],
    description: "Transactional email digests & alert delivery",
    setupHint: "aeolus tools set resend <RESEND_API_KEY>",
  },
  {
    id: "linear",
    label: "Linear Issues",
    category: "ops",
    secretKey: "LINEAR_API_KEY",
    aliases: ["linear"],
    recommendedFor: ["engineer", "gamedev"],
    description: "Issue & roadmap sync for engineering teams",
    setupHint: "aeolus tools set linear <LINEAR_API_KEY>",
  },
  {
    id: "github",
    label: "GitHub Token",
    category: "ops",
    secretKey: "GITHUB_TOKEN",
    aliases: ["github", "gh"],
    recommendedFor: ["engineer", "ops"],
    description: "GitHub API access for PRs, CI & repo automation",
    setupHint: "aeolus tools set github <GITHUB_TOKEN>",
  },
  {
    id: "fal",
    label: "Fal.ai Image Generation",
    category: "life",
    secretKey: "FAL_KEY",
    aliases: ["fal", "fal-ai", "image"],
    recommendedFor: ["gamedev", "writer", "companion"],
    description: "Fast Flux image generation for game sprites, concept art & visuals",
    setupHint: "aeolus tools set fal <FAL_KEY>",
  },
  {
    id: "discord-webhook",
    label: "Discord Webhook",
    category: "ops",
    secretKey: "DISCORD_WEBHOOK_URL",
    aliases: ["discord", "discord-webhook"],
    recommendedFor: ["ops", "gamedev", "default"],
    description: "Post updates, build alerts & announcements to Discord",
    setupHint: "aeolus tools set discord <DISCORD_WEBHOOK_URL>",
  },
  {
    id: "slack-webhook",
    label: "Slack Webhook",
    category: "ops",
    secretKey: "SLACK_WEBHOOK_URL",
    aliases: ["slack", "slack-webhook"],
    recommendedFor: ["ops", "engineer"],
    description: "Post updates & alerts to a Slack incoming webhook",
    setupHint: "aeolus tools set slack <SLACK_WEBHOOK_URL>",
  },
  {
    id: "ntfy",
    label: "ntfy Push Alerts",
    category: "ops",
    secretKey: "NTFY_URL",
    aliases: ["ntfy"],
    recommendedFor: ["ops", "default"],
    description: "Instant mobile push alerts via ntfy topic URL (optional NTFY_TOKEN)",
    setupHint: "aeolus tools set ntfy https://ntfy.sh/<your-topic>  # optional: NTFY_TOKEN",
  },
  {
    id: "pushover",
    label: "Pushover Mobile Alerts",
    category: "ops",
    secretKey: "PUSHOVER_TOKEN",
    aliases: ["pushover"],
    recommendedFor: ["ops", "default"],
    description: "Instant Pushover mobile alerts (pair with PUSHOVER_USER)",
    setupHint: "aeolus tools set pushover <APP_TOKEN> && aeolus tools set PUSHOVER_USER <USER_KEY>",
  },
  {
    id: "readwise",
    label: "Readwise & Reader",
    category: "life",
    secretKey: "READWISE_TOKEN",
    aliases: ["readwise"],
    recommendedFor: ["researcher", "writer", "companion"],
    description: "Sync personal Readwise highlights & Reader articles",
    setupHint: "aeolus tools set readwise <READWISE_TOKEN>",
  },
  {
    id: "raindrop",
    label: "Raindrop.io Bookmarks",
    category: "life",
    secretKey: "RAINDROP_TOKEN",
    aliases: ["raindrop"],
    recommendedFor: ["researcher", "default"],
    description: "Search & save Raindrop.io bookmarks and collections",
    setupHint: "aeolus tools set raindrop <RAINDROP_TOKEN>",
  },
  {
    id: "todoist",
    label: "Todoist Tasks",
    category: "life",
    secretKey: "TODOIST_API_TOKEN",
    aliases: ["todoist"],
    recommendedFor: ["companion", "default", "ops"],
    description: "Fast personal task capture, listing & completion",
    setupHint: "aeolus tools set todoist <TODOIST_API_TOKEN>",
  },
  {
    id: "notes-vault",
    label: "Local Obsidian / Markdown Notes",
    category: "life",
    aliases: ["notes", "obsidian"],
    zeroKey: true,
    recommendedFor: ["companion", "researcher", "writer", "default"],
    description: "Zero-key local Markdown/Obsidian notes vault (optional NOTES_DIR override)",
    setupHint: "Zero-key by default (uses profile notes/); optionally set NOTES_DIR",
  },
  {
    id: "composio",
    label: "Composio App Hub (250+ OAuth Apps)",
    category: "ops",
    secretKey: "COMPOSIO_API_KEY",
    aliases: ["composio", "apps"],
    recommendedFor: ["companion", "default", "ops", "engineer", "writer"],
    description: "1-click OAuth access to Gmail, Calendar, Notion, Slack, Drive, Spotify & 250+ apps (/connect)",
    setupHint: "aeolus tools set composio <COMPOSIO_API_KEY>  # then run: aeolus connect gmail",
  },
];

export interface ToolSecretEntry {
  value: string;
  updatedAt: string;
  note?: string;
}

export interface ToolVaultFile {
  version: 1;
  secrets: Record<string, ToolSecretEntry>;
  updatedAt: string;
}

export type ToolSecretSource = "profile" | "shared" | "env";

export interface ResolvedToolSecret {
  key: string;
  value: string;
  source: ToolSecretSource;
  masked: string;
  updatedAt?: string;
}

const VALID_KEY_RE = /^[A-Z][A-Z0-9_]{1,63}$/;

export function getToolVaultPath(dir = AEOLUS_DIR): string {
  return join(dir, TOOL_VAULT_FILENAME);
}

/**
 * Resolve friendly alias (e.g. `elevenlabs`, `openai`, `exa`) or raw env key
 * (`ELEVENLABS_API_KEY`) into a validated canonical uppercase key name.
 */
export function resolveCanonicalSecretKey(rawKey: string): string | null {
  const trimmed = rawKey.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  for (const spec of BUILTIN_TOOL_CONNECTORS) {
    if (!spec.secretKey) continue;
    if (
      spec.id.toLowerCase() === lower ||
      spec.secretKey.toLowerCase() === lower ||
      spec.aliases.some((a) => a.toLowerCase() === lower)
    ) {
      return spec.secretKey;
    }
  }
  const upper = trimmed.toUpperCase().replace(/[^A-Z0-9_]/g, "_");
  if (!VALID_KEY_RE.test(upper)) return null;
  return upper;
}

export function maskSecretValue(value: string): string {
  const clean = value.trim();
  if (clean.length <= 6) return "••••••";
  if (clean.length < 14) return `${clean.slice(0, 2)}••••${clean.slice(-2)}`;
  return `${clean.slice(0, 4)}…${clean.slice(-4)}`;
}

export function loadToolVault(dir = AEOLUS_DIR): ToolVaultFile {
  const path = getToolVaultPath(dir);
  if (!existsSync(path)) {
    return { version: 1, secrets: {}, updatedAt: new Date(0).toISOString() };
  }
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<ToolVaultFile>;
    const secrets: Record<string, ToolSecretEntry> = {};
    if (parsed.secrets && typeof parsed.secrets === "object") {
      for (const [k, entry] of Object.entries(parsed.secrets)) {
        if (
          VALID_KEY_RE.test(k) &&
          entry &&
          typeof entry === "object" &&
          typeof (entry as ToolSecretEntry).value === "string" &&
          (entry as ToolSecretEntry).value.trim().length > 0
        ) {
          secrets[k] = {
            value: (entry as ToolSecretEntry).value,
            updatedAt:
              typeof (entry as ToolSecretEntry).updatedAt === "string"
                ? (entry as ToolSecretEntry).updatedAt
                : new Date(0).toISOString(),
            ...(typeof (entry as ToolSecretEntry).note === "string"
              ? { note: (entry as ToolSecretEntry).note }
              : {}),
          };
        }
      }
    }
    return {
      version: 1,
      secrets,
      updatedAt:
        typeof parsed.updatedAt === "string" ? parsed.updatedAt : new Date(0).toISOString(),
    };
  } catch {
    return { version: 1, secrets: {}, updatedAt: new Date(0).toISOString() };
  }
}

export function saveToolVault(vault: ToolVaultFile, dir = AEOLUS_DIR): void {
  const path = getToolVaultPath(dir);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.tmp.${process.pid}.${Date.now()}`;
  const payload: ToolVaultFile = {
    version: 1,
    secrets: vault.secrets,
    updatedAt: new Date().toISOString(),
  };
  writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  renameSync(tmp, path);
}

export function setToolSecret(
  rawKey: string,
  rawValue: string,
  opts?: { dir?: string; note?: string },
): { ok: true; key: string; masked: string } | { ok: false; error: string } {
  const key = resolveCanonicalSecretKey(rawKey);
  if (!key) {
    return {
      ok: false,
      error: `Invalid secret key "${rawKey}". Use a connector alias (e.g. elevenlabs, openai, exa) or UPPER_SNAKE_CASE key.`,
    };
  }
  const value = rawValue.trim();
  if (!value) {
    return { ok: false, error: `Secret value for ${key} cannot be empty.` };
  }
  if (/[\r\n\0]/.test(value)) {
    return { ok: false, error: `Secret value for ${key} must be a single line.` };
  }
  const dir = opts?.dir ?? AEOLUS_DIR;
  const vault = loadToolVault(dir);
  const nowIso = new Date().toISOString();
  vault.secrets[key] = {
    value,
    updatedAt: nowIso,
    ...(opts?.note ? { note: opts.note.trim() } : {}),
  };
  vault.updatedAt = nowIso;
  saveToolVault(vault, dir);
  return { ok: true, key, masked: maskSecretValue(value) };
}

export function unsetToolSecret(
  rawKey: string,
  opts?: { dir?: string },
): { ok: true; key: string; removed: boolean } | { ok: false; error: string } {
  const key = resolveCanonicalSecretKey(rawKey);
  if (!key) {
    return { ok: false, error: `Invalid secret key "${rawKey}".` };
  }
  const dir = opts?.dir ?? AEOLUS_DIR;
  const vault = loadToolVault(dir);
  const existed = Boolean(vault.secrets[key]);
  if (existed) {
    delete vault.secrets[key];
    saveToolVault(vault, dir);
  }
  return { ok: true, key, removed: existed };
}

export function getToolSecret(
  rawKey: string,
  opts?: {
    dir?: string;
    rootDir?: string;
    fallbackToRoot?: boolean;
    includeEnv?: boolean;
    env?: NodeJS.ProcessEnv;
  },
): ResolvedToolSecret | null {
  const key = resolveCanonicalSecretKey(rawKey);
  if (!key) return null;

  const dir = opts?.dir ?? AEOLUS_DIR;
  const profileVault = loadToolVault(dir);
  const localEntry = profileVault.secrets[key];
  if (localEntry?.value) {
    return {
      key,
      value: localEntry.value,
      source: "profile",
      masked: maskSecretValue(localEntry.value),
      updatedAt: localEntry.updatedAt,
    };
  }

  const fallbackToRoot = opts?.fallbackToRoot ?? true;
  const rootDir = opts?.rootDir ?? BASE_AEOLUS_DIR;
  if (fallbackToRoot && rootDir !== dir) {
    const rootVault = loadToolVault(rootDir);
    const sharedEntry = rootVault.secrets[key];
    if (sharedEntry?.value) {
      return {
        key,
        value: sharedEntry.value,
        source: "shared",
        masked: maskSecretValue(sharedEntry.value),
        updatedAt: sharedEntry.updatedAt,
      };
    }
  }

  if (opts?.includeEnv !== false) {
    const envObj = opts?.env ?? process.env;
    const envVal = envObj[key]?.trim();
    if (envVal) {
      return {
        key,
        value: envVal,
        source: "env",
        masked: maskSecretValue(envVal),
      };
    }
  }

  return null;
}

export interface ListedToolSecret {
  key: string;
  masked: string;
  source: ToolSecretSource;
  updatedAt?: string;
  connectorId?: string;
}

export function listConfiguredToolSecrets(opts?: {
  dir?: string;
  rootDir?: string;
  fallbackToRoot?: boolean;
  includeEnv?: boolean;
  env?: NodeJS.ProcessEnv;
}): ListedToolSecret[] {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const rootDir = opts?.rootDir ?? BASE_AEOLUS_DIR;
  const fallbackToRoot = opts?.fallbackToRoot ?? true;
  const includeEnv = opts?.includeEnv ?? true;
  const envObj = opts?.env ?? process.env;

  const seen = new Map<string, ListedToolSecret>();
  const connectorByKey = new Map<string, string>();
  for (const spec of BUILTIN_TOOL_CONNECTORS) {
    if (spec.secretKey) connectorByKey.set(spec.secretKey, spec.id);
  }

  const profileVault = loadToolVault(dir);
  for (const [k, entry] of Object.entries(profileVault.secrets)) {
    seen.set(k, {
      key: k,
      masked: maskSecretValue(entry.value),
      source: "profile",
      updatedAt: entry.updatedAt,
      connectorId: connectorByKey.get(k),
    });
  }

  if (fallbackToRoot && rootDir !== dir) {
    const rootVault = loadToolVault(rootDir);
    for (const [k, entry] of Object.entries(rootVault.secrets)) {
      if (!seen.has(k)) {
        seen.set(k, {
          key: k,
          masked: maskSecretValue(entry.value),
          source: "shared",
          updatedAt: entry.updatedAt,
          connectorId: connectorByKey.get(k),
        });
      }
    }
  }

  if (includeEnv) {
    for (const spec of BUILTIN_TOOL_CONNECTORS) {
      if (!spec.secretKey || seen.has(spec.secretKey)) continue;
      const v = envObj[spec.secretKey]?.trim();
      if (v) {
        seen.set(spec.secretKey, {
          key: spec.secretKey,
          masked: maskSecretValue(v),
          source: "env",
          connectorId: spec.id,
        });
      }
    }
  }

  return Array.from(seen.values()).sort((a, b) => a.key.localeCompare(b.key));
}

export function formatToolVaultSummary(opts?: {
  dir?: string;
  rootDir?: string;
  fallbackToRoot?: boolean;
  includeEnv?: boolean;
  env?: NodeJS.ProcessEnv;
}): string {
  const categories: Array<{ id: ToolConnectorCategory; title: string }> = [
    { id: "voice", title: "Voice & Presence" },
    { id: "research", title: "Research & Web" },
    { id: "life", title: "Personal & Calendar" },
    { id: "ops", title: "Ops & Engineering" },
  ];

  const lines: string[] = [
    "🧰 **Aeolus Tool Vault & Connectors**",
    "_LLM reasoning stays 100% first-party `agy` quota. Optional BYO keys below unlock voice & external tooling._",
    "",
  ];

  for (const cat of categories) {
    const specs = BUILTIN_TOOL_CONNECTORS.filter((c) => c.category === cat.id);
    if (specs.length === 0) continue;
    lines.push(`**${cat.title}**`);
    for (const spec of specs) {
      if (spec.zeroKey) {
        lines.push(`• \`${spec.id}\` — zero-key · ${spec.description}`);
        continue;
      }
      const resolved = spec.secretKey ? getToolSecret(spec.secretKey, opts) : null;
      if (resolved) {
        lines.push(
          `• 🟢 \`${spec.id}\` (\`${spec.secretKey}\`) — \`${resolved.masked}\` (${resolved.source})`,
        );
      } else {
        lines.push(`• ○ \`${spec.id}\` (\`${spec.secretKey}\`) — ${spec.description}`);
      }
    }
    lines.push("");
  }

  const configured = listConfiguredToolSecrets(opts);
  const customKeys = configured.filter((entry) => !entry.connectorId);
  if (customKeys.length > 0) {
    lines.push("**Custom Vault Keys**");
    for (const entry of customKeys) {
      lines.push(`• 🟢 \`${entry.key}\` — \`${entry.masked}\` (${entry.source})`);
    }
    lines.push("");
  }

  lines.push(
    "Usage: `/tools set <alias|KEY> <value>` · `/tools unset <alias|KEY>` · `/tools test [connector]` · `/tools mcp-install` · `/tools keys`",
  );
  return lines.join("\n").trim();
}

export interface ToolsCommandOutcome {
  ok: boolean;
  message: string;
  /** True when the raw command contained a secret value (callers like Telegram should delete the message). */
  containedSecret?: boolean;
  mutated?: boolean;
  mcpAction?: "install" | "remove";
  testTarget?: string;
}

export function applyToolsCommand(
  rawArgs: string,
  opts?: {
    dir?: string;
    rootDir?: string;
    fallbackToRoot?: boolean;
    includeEnv?: boolean;
    env?: NodeJS.ProcessEnv;
  },
): ToolsCommandOutcome {
  const trimmed = rawArgs.trim();
  const tokens = trimmed ? trimmed.split(/\s+/) : [];
  const sub = (tokens[0] ?? "list").toLowerCase();

  if (sub === "list" || sub === "status" || sub === "") {
    return {
      ok: true,
      message: formatToolVaultSummary(opts),
    };
  }

  if (sub === "help" || sub === "-h" || sub === "--help") {
    return {
      ok: true,
      message: [
        "🧰 **Tool Vault Commands**",
        "• `/tools` — show connector registry & configured keys (masked)",
        "• `/tools set <alias|KEY> <value>` — store an optional BYO tooling key (`0o600` vault)",
        "• `/tools unset <alias|KEY>` — remove a key from this profile's vault",
        "• `/tools test [connector]` — run live non-destructive health checks on configured connectors",
        "• `/tools keys` — list active vault/env keys (masked)",
        "• `/tools mcp-install` — register built-in `aeolus-tools` MCP server with `agy` (search, scrape, calendar, email, linear, fleet)",
        "• `/tools mcp-remove` — unregister `aeolus-tools` MCP server from `agy`",
        "",
        "Aliases: `elevenlabs`, `openai`, `exa`, `tavily`, `firecrawl`, `brave`, `jina`, `perplexity`, `calendar`, `resend`, `linear`, `github`, `discord`, `slack`, `ntfy`, `pushover`, `readwise`, `raindrop`, `todoist`, `composio`.",
      ].join("\n"),
    };
  }

  if (sub === "test" || sub === "check" || sub === "ping") {
    return {
      ok: true,
      testTarget: tokens[1]?.trim() || "all",
      message: "Running live connection health checks…",
    };
  }

  if (sub === "keys") {
    const keys = listConfiguredToolSecrets(opts);
    if (keys.length === 0) {
      return {
        ok: true,
        message: "🧰 No BYO tooling keys stored yet. Run `/tools set elevenlabs <key>` or `/tools` to view connectors.",
      };
    }
    const lines = [
      `🧰 **Configured Tool Keys (${keys.length})**`,
      ...keys.map((k) => `• \`${k.key}\` — \`${k.masked}\` (${k.source})`),
    ];
    return { ok: true, message: lines.join("\n") };
  }

  if (sub === "mcp-install" || sub === "install-mcp" || sub === "mcp") {
    return {
      ok: true,
      mcpAction: "install",
      message: "Installing `aeolus-tools` MCP server into `agy`…",
    };
  }

  if (sub === "mcp-remove" || sub === "remove-mcp" || sub === "mcp-uninstall") {
    return {
      ok: true,
      mcpAction: "remove",
      message: "Removing `aeolus-tools` MCP server from `agy`…",
    };
  }

  if (sub === "set") {
    const match = trimmed.match(/^set\s+(\S+)\s+([\s\S]+)$/i);
    const rawKey = match?.[1] ?? "";
    const rawVal = match?.[2]?.trim() ?? "";
    if (!rawKey || !rawVal) {
      return {
        ok: false,
        message: "Usage: `/tools set <alias|KEY> <value>` (e.g. `/tools set elevenlabs sk_...`)",
      };
    }
    const res = setToolSecret(rawKey, rawVal, { dir: opts?.dir });
    if (!res.ok) {
      return { ok: false, message: `⚠ ${res.error}`, containedSecret: true };
    }
    const isVoiceKey = res.key === "ELEVENLABS_API_KEY" || res.key === "OPENAI_API_KEY";
    const tip = isVoiceKey
      ? " Try `/voice mirror` + `/voice test`."
      : " Run `/tools mcp-install` once so `agy` can call this tool live.";
    return {
      ok: true,
      mutated: true,
      containedSecret: true,
      message: `✓ Saved \`${res.key}\` (\`${res.masked}\`) into profile vault (\`0o600\`, shielded by \`aeolus-guard\`).${tip}`,
    };
  }

  if (sub === "unset" || sub === "rm" || sub === "remove" || sub === "delete") {
    const rawKey = tokens[1] ?? "";
    if (!rawKey) {
      return { ok: false, message: "Usage: `/tools unset <alias|KEY>`" };
    }
    const res = unsetToolSecret(rawKey, { dir: opts?.dir });
    if (!res.ok) {
      return { ok: false, message: `⚠ ${res.error}` };
    }
    return {
      ok: true,
      mutated: res.removed,
      message: res.removed
        ? `✓ Removed \`${res.key}\` from this profile's tool vault.`
        : `ℹ \`${res.key}\` was not stored in this profile's tool vault.`,
    };
  }

  return {
    ok: false,
    message: `Unknown \`/tools\` subcommand "${sub}". Try \`/tools\`, \`/tools set <alias|KEY> <value>\`, \`/tools unset <alias|KEY>\`, or \`/tools keys\`.`,
  };
}
