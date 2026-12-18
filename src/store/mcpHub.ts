import { randomBytes } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { AEOLUS_DIR } from "./discovery.js";
import { BASE_AEOLUS_DIR, getActiveProfile } from "./profile.js";
import { redactSecrets } from "./redact.js";
import {
  getToolSecret,
  resolveCanonicalSecretKey,
  type ToolSecretSource,
} from "./toolVault.js";

/**
 * Profile-scoped Managed MCP Hub (`src/store/mcpHub.ts`).
 *
 * Security invariants:
 * - Secrets NEVER touch `~/.gemini/config/mcp_config.json` or `mcp-hub.json` in plaintext.
 * - Every hub-managed MCP server (both `stdio` and `http`) is registered with `agy` as a
 *   thin local proxy command (`aeolus [--profile <p>] mcp-proxy <serverId>`).
 * - At launch/request time, `mcpProxy.ts` resolves vault secrets from `<profileDir>/tool-secrets.json`
 *   (or env) and injects them into child env / outbound HTTPS headers on the fly.
 * - Remote HTTP MCP endpoints MUST use `https://`; `http://` is permitted ONLY for loopback
 *   (`localhost`, `127.0.0.1`, `[::1]`) matching `agy 1.6.0` security policy.
 */

export const MCP_HUB_FILENAME = "mcp-hub.json";

export const SAFE_MCP_SERVER_ID_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/;
const SAFE_ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const SAFE_HEADER_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export const RESERVED_MCP_SERVER_IDS: ReadonlySet<string> = new Set([
  "aeolus-tools",
  "aeolus-guard_aeolus-tools",
]);

export type McpRecipeCategory = "builder" | "infra" | "knowledge";
export type McpTransport = "stdio" | "http";

export interface McpEnvSecretSpec {
  /** Target environment variable injected into the spawned stdio MCP process. */
  env: string;
  /** Canonical key looked up in Aeolus Tool Vault (`tool-secrets.json` / env). */
  vaultKey: string;
  /** Whether the server requires this secret to start (defaults to true). */
  required?: boolean;
  /** Optional CLI flag injected before the resolved secret value at spawn time (e.g. `--db-path`). */
  argFlag?: string;
  /** When true, appends the resolved secret value as a positional arg at spawn time. */
  appendAsArg?: boolean;
  description?: string;
}

export interface McpHeaderSecretSpec {
  /** Target HTTP header name (e.g. `Authorization`, `X-Figma-Token`). */
  header: string;
  /** Optional prefix prepended before the secret value (e.g. `Bearer `). */
  prefix?: string;
  /** Canonical key looked up in Aeolus Tool Vault (`tool-secrets.json` / env). */
  vaultKey: string;
  /** Whether the server requires this header secret (defaults to true). */
  required?: boolean;
  description?: string;
}

export interface McpRecipeSpec {
  id: string;
  label: string;
  category: McpRecipeCategory;
  transport: McpTransport;
  command?: string;
  args?: readonly string[];
  url?: string;
  envSecrets?: readonly McpEnvSecretSpec[];
  headerSecrets?: readonly McpHeaderSecretSpec[];
  readOnlyDefault?: boolean;
  description: string;
}

/**
 * Curated 14-recipe Managed MCP Hub catalog.
 * Covers high-signal builder, infra, and knowledge workflows without low-signal bloat.
 */
export const BUILTIN_MCP_RECIPES: readonly McpRecipeSpec[] = [
  {
    id: "context7",
    label: "Context7 Docs",
    category: "builder",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@upstash/context7-mcp"],
    envSecrets: [
      {
        env: "CONTEXT7_API_KEY",
        vaultKey: "CONTEXT7_API_KEY",
        required: false,
        description: "Optional API key for higher Context7 rate limits (works zero-key too)",
      },
    ],
    readOnlyDefault: true,
    description: "Up-to-date library & framework documentation lookup (works zero-key)",
  },
  {
    id: "firecrawl",
    label: "Firecrawl",
    category: "builder",
    transport: "stdio",
    command: "npx",
    args: ["-y", "firecrawl-mcp"],
    envSecrets: [
      {
        env: "FIRECRAWL_API_KEY",
        vaultKey: "FIRECRAWL_API_KEY",
        required: true,
        description: "Firecrawl API key for JS-rendered scraping and crawl extraction",
      },
    ],
    readOnlyDefault: true,
    description: "Clean Markdown web scraping, crawling, and structured extraction",
  },
  {
    id: "playwright",
    label: "Playwright Browser",
    category: "builder",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@playwright/mcp@latest"],
    envSecrets: [],
    readOnlyDefault: false,
    description: "Zero-key local browser automation, DOM inspection, and visual testing",
  },
  {
    id: "github",
    label: "GitHub",
    category: "builder",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-github"],
    envSecrets: [
      {
        env: "GITHUB_PERSONAL_ACCESS_TOKEN",
        vaultKey: "GITHUB_TOKEN",
        required: true,
        description: "GitHub personal access token stored under GITHUB_TOKEN in Tool Vault",
      },
    ],
    readOnlyDefault: false,
    description: "GitHub repositories, PRs, issues, code search, and branch workflows",
  },
  {
    id: "postgres",
    label: "PostgreSQL",
    category: "infra",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-postgres"],
    envSecrets: [
      {
        env: "POSTGRES_URL",
        vaultKey: "POSTGRES_URL",
        required: true,
        appendAsArg: true,
        description: "PostgreSQL connection URI (prefer a read-only database role)",
      },
    ],
    readOnlyDefault: true,
    description: "PostgreSQL schema inspection & querying (use a read-only connection URI)",
  },
  {
    id: "sqlite",
    label: "SQLite",
    category: "infra",
    transport: "stdio",
    command: "uvx",
    args: ["mcp-server-sqlite"],
    envSecrets: [
      {
        env: "SQLITE_DB_PATH",
        vaultKey: "SQLITE_DB_PATH",
        required: true,
        argFlag: "--db-path",
        description: "Path to local SQLite database file (or override with --arg)",
      },
    ],
    readOnlyDefault: false,
    description: "Local SQLite schema inspection and SQL queries via uvx",
  },
  {
    id: "cloudflare",
    label: "Cloudflare",
    category: "infra",
    transport: "http",
    url: "https://bindings.mcp.cloudflare.com/mcp",
    headerSecrets: [
      {
        header: "Authorization",
        prefix: "Bearer ",
        vaultKey: "CLOUDFLARE_API_TOKEN",
        required: false,
        description: "Optional Cloudflare API token for Workers/KV/D1/R2 bindings",
      },
    ],
    readOnlyDefault: true,
    description: "Cloudflare Workers bindings, KV, D1, R2, and platform inspection via HTTPS",
  },
  {
    id: "sentry",
    label: "Sentry",
    category: "infra",
    transport: "http",
    url: "https://mcp.sentry.dev/mcp",
    headerSecrets: [
      {
        header: "Authorization",
        prefix: "Bearer ",
        vaultKey: "SENTRY_AUTH_TOKEN",
        required: true,
        description: "Sentry auth token for issue triage and stacktrace inspection",
      },
    ],
    readOnlyDefault: true,
    description: "Sentry error tracking, issue triage, and release health over HTTPS",
  },
  {
    id: "figma",
    label: "Figma",
    category: "builder",
    transport: "http",
    url: "https://mcp.figma.com/mcp",
    headerSecrets: [
      {
        header: "X-Figma-Token",
        vaultKey: "FIGMA_ACCESS_TOKEN",
        required: true,
        description: "Figma personal access token",
      },
    ],
    readOnlyDefault: true,
    description: "Figma design tokens, frames, components, and layout inspection",
  },
  {
    id: "tailscale",
    label: "Tailscale",
    category: "infra",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@tailscale/mcp-server"],
    envSecrets: [
      {
        env: "TAILSCALE_API_KEY",
        vaultKey: "TAILSCALE_API_KEY",
        required: true,
        description: "Tailscale API key for tailnet device & ACL inspection",
      },
      {
        env: "TAILSCALE_TAILNET",
        vaultKey: "TAILSCALE_TAILNET",
        required: false,
        description: "Optional tailnet organization/domain name",
      },
    ],
    readOnlyDefault: true,
    description: "Tailscale mesh devices, MagicDNS, and tailnet status inspection",
  },
  {
    id: "notion",
    label: "Notion",
    category: "knowledge",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@notionhq/notion-mcp-server"],
    envSecrets: [
      {
        env: "NOTION_TOKEN",
        vaultKey: "NOTION_TOKEN",
        required: true,
        description: "Notion internal integration token",
      },
    ],
    readOnlyDefault: false,
    description: "Notion workspace search, pages, and database management",
  },
  {
    id: "obsidian",
    label: "Obsidian",
    category: "knowledge",
    transport: "stdio",
    command: "npx",
    args: ["-y", "obsidian-mcp-server"],
    envSecrets: [
      {
        env: "OBSIDIAN_API_KEY",
        vaultKey: "OBSIDIAN_API_KEY",
        required: true,
        description: "Obsidian Local REST API plugin key",
      },
      {
        env: "OBSIDIAN_VAULT",
        vaultKey: "OBSIDIAN_VAULT",
        required: false,
        description: "Optional Obsidian vault path/name",
      },
    ],
    readOnlyDefault: false,
    description: "Obsidian vault search, note reading, and knowledge graph editing",
  },
  {
    id: "linear",
    label: "Linear",
    category: "builder",
    transport: "http",
    url: "https://mcp.linear.app/mcp",
    headerSecrets: [
      {
        header: "Authorization",
        prefix: "Bearer ",
        vaultKey: "LINEAR_API_KEY",
        required: true,
        description: "Linear personal API key",
      },
    ],
    readOnlyDefault: false,
    description: "Linear issues, cycles, projects, and team roadmaps over HTTPS",
  },
  {
    id: "slack",
    label: "Slack",
    category: "knowledge",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-slack"],
    envSecrets: [
      {
        env: "SLACK_BOT_TOKEN",
        vaultKey: "SLACK_BOT_TOKEN",
        required: true,
        description: "Slack bot OAuth token (xoxb-...)",
      },
      {
        env: "SLACK_TEAM_ID",
        vaultKey: "SLACK_TEAM_ID",
        required: false,
        description: "Optional Slack workspace team ID (T...)",
      },
    ],
    readOnlyDefault: false,
    description: "Slack channel history, threads, search, and team messaging",
  },
];

export interface McpHubServerEntry {
  id: string;
  label: string;
  source: "curated" | "custom";
  recipeId?: string;
  category: McpRecipeCategory | "custom";
  transport: McpTransport;
  command?: string;
  args?: string[];
  url?: string;
  envSecrets: McpEnvSecretSpec[];
  headerSecrets: McpHeaderSecretSpec[];
  enabled: boolean;
  readOnlyDefault?: boolean;
  description?: string;
  installedAt: string;
  updatedAt: string;
}

export interface McpHubFile {
  version: 1;
  servers: Record<string, McpHubServerEntry>;
  updatedAt: string;
}

export interface McpDoctorSecretCheck {
  target: string;
  kind: "env" | "header";
  vaultKey: string;
  required: boolean;
  present: boolean;
  masked?: string;
  source?: ToolSecretSource;
}

export interface McpDoctorEntry {
  id: string;
  enabled: boolean;
  transport: McpTransport;
  ok: boolean;
  transportOk: boolean;
  transportDetail: string;
  secretsOk: boolean;
  secrets: McpDoctorSecretCheck[];
  missingRequiredKeys: string[];
  issues: string[];
}

export interface McpDoctorReport {
  ok: boolean;
  checked: number;
  healthy: number;
  entries: McpDoctorEntry[];
  missingServerId?: string;
}

export type McpSyncAction = "add" | "remove" | "enable" | "disable";

export interface McpSyncRunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export type McpSyncRunCmd = (argv: string[]) => McpSyncRunResult;

export interface McpProxyRegistration {
  name: string;
  command: string;
  args: string[];
  argv: string[];
}

export interface McpSyncOptions {
  agyBin?: string;
  execPath?: string;
  scriptPath?: string;
  profile?: string;
  forceCompiled?: boolean;
  runCmd?: McpSyncRunCmd;
}

export interface McpSyncOutcome {
  ok: boolean;
  action: McpSyncAction;
  serverId: string;
  argv: string[];
  exitCode: number;
  message: string;
}

export interface McpHubActionOptions extends McpSyncOptions {
  dir?: string;
  rootDir?: string;
  fallbackToRoot?: boolean;
  includeEnv?: boolean;
  env?: NodeJS.ProcessEnv;
  syncAgy?: boolean;
  whichCmd?: (cmd: string) => string | null;
}

export interface CustomMcpServerSpec {
  id: string;
  label?: string;
  transport?: McpTransport;
  command?: string;
  args?: string[];
  url?: string;
  envSecrets?: McpEnvSecretSpec[];
  headerSecrets?: McpHeaderSecretSpec[];
  readOnlyDefault?: boolean;
  description?: string;
}

export interface McpCommandOutcome {
  ok: boolean;
  message: string;
  mutated?: boolean;
  requiresRestartHint?: boolean;
}

export interface McpHubSnapshot {
  catalog: Array<{
    id: string;
    label: string;
    category: McpRecipeCategory;
    transport: McpTransport;
    readOnlyDefault: boolean;
    description: string;
    installed: boolean;
    enabled: boolean;
    requiredKeys: string[];
    optionalKeys: string[];
    missingRequiredKeys: string[];
    secretsReady: boolean;
  }>;
  installed: Array<{
    id: string;
    label: string;
    source: "curated" | "custom";
    category: McpRecipeCategory | "custom";
    transport: McpTransport;
    enabled: boolean;
    readOnlyDefault: boolean;
    description: string;
    requiredKeys: string[];
    optionalKeys: string[];
    missingRequiredKeys: string[];
    secretsReady: boolean;
    installedAt: string;
    updatedAt: string;
  }>;
  summary: {
    catalogCount: number;
    installedCount: number;
    enabledCount: number;
    readyCount: number;
  };
}

export function findMcpRecipe(id: string): McpRecipeSpec | undefined {
  const normalized = id.trim().toLowerCase();
  if (!normalized) return undefined;
  return BUILTIN_MCP_RECIPES.find((r) => r.id === normalized);
}

export function validateMcpServerId(
  rawId: string,
): { ok: true; id: string } | { ok: false; error: string } {
  if (typeof rawId !== "string" || rawId.length === 0) {
    return { ok: false, error: "MCP server ID cannot be empty." };
  }
  if (/[\x00-\x1f\x7f\s]/.test(rawId)) {
    return {
      ok: false,
      error: `Invalid MCP server ID "${rawId}": whitespace and control characters are not allowed.`,
    };
  }
  if (rawId.includes("..") || rawId.includes("/") || rawId.includes("\\")) {
    return {
      ok: false,
      error: `Invalid MCP server ID "${rawId}": path separators and ".." are not allowed.`,
    };
  }
  if (!SAFE_MCP_SERVER_ID_RE.test(rawId)) {
    return {
      ok: false,
      error: `Invalid MCP server ID "${rawId}": use 1–48 lowercase letters, digits, '_' or '-' starting with a letter or digit.`,
    };
  }
  if (RESERVED_MCP_SERVER_IDS.has(rawId)) {
    return {
      ok: false,
      error: `MCP server ID "${rawId}" is reserved by Aeolus.`,
    };
  }
  return { ok: true, id: rawId };
}

function isLoopbackHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === "localhost" || lower === "127.0.0.1" || lower === "[::1]" || lower === "::1";
}

export function validateMcpEndpointUrl(
  rawUrl: string,
): { ok: true; url: string } | { ok: false; error: string } {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    return { ok: false, error: "MCP HTTP endpoint URL cannot be empty." };
  }
  const trimmed = rawUrl.trim();
  if (/[\x00-\x1f\x7f\s]/.test(trimmed)) {
    return {
      ok: false,
      error: "MCP HTTP endpoint URL cannot contain whitespace or control characters.",
    };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: `Invalid MCP endpoint URL: "${trimmed}".` };
  }

  if (parsed.username !== "" || parsed.password !== "") {
    return {
      ok: false,
      error: "MCP endpoint URL must not contain embedded credentials (user:pass@host).",
    };
  }

  // Guard against empty-password `@host` authority syntax as well.
  const schemeIdx = trimmed.indexOf("://");
  if (schemeIdx >= 0) {
    const rest = trimmed.slice(schemeIdx + 3);
    const slashIdx = rest.search(/[/?#]/);
    const authority = slashIdx >= 0 ? rest.slice(0, slashIdx) : rest;
    if (authority.includes("@")) {
      return {
        ok: false,
        error: "MCP endpoint URL must not contain embedded credentials (@ in authority).",
      };
    }
  }

  if (!parsed.hostname) {
    return { ok: false, error: `Invalid MCP endpoint URL: missing hostname.` };
  }

  if (parsed.protocol === "https:") {
    return { ok: true, url: parsed.toString() };
  }
  if (parsed.protocol === "http:") {
    if (isLoopbackHostname(parsed.hostname)) {
      return { ok: true, url: parsed.toString() };
    }
    return {
      ok: false,
      error: `Insecure http:// MCP endpoint "${parsed.hostname}" rejected. Use https:// for remote hosts (http:// is allowed only for loopback: localhost, 127.0.0.1, [::1]).`,
    };
  }

  return {
    ok: false,
    error: `Unsupported MCP endpoint protocol "${parsed.protocol}". Use https:// (or http:// on loopback).`,
  };
}

export function getMcpHubPath(dir = AEOLUS_DIR): string {
  return join(dir, MCP_HUB_FILENAME);
}

function emptyMcpHubFile(): McpHubFile {
  return {
    version: 1,
    servers: {},
    updatedAt: new Date(0).toISOString(),
  };
}

function quarantineCorruptHubFile(path: string, err: unknown): string | undefined {
  const suffix = `${Date.now()}-${randomBytes(4).toString("hex")}`;
  const quarantinePath = `${path}.corrupt-${suffix}`;
  try {
    try {
      renameSync(path, quarantinePath);
    } catch {
      copyFileSync(path, quarantinePath);
    }
    const detail = err instanceof Error ? err.message : String(err);
    console.warn(
      `[mcpHub] Corrupt mcp-hub JSON at ${path} quarantined to ${quarantinePath} (${detail}); resetting to empty hub.`,
    );
    return quarantinePath;
  } catch (qErr) {
    const detail = qErr instanceof Error ? qErr.message : String(qErr);
    console.warn(
      `[mcpHub] Corrupt mcp-hub JSON at ${path} could not be quarantined (${detail}); resetting to empty hub.`,
    );
    return undefined;
  }
}

function sanitizeEnvSecretSpec(raw: unknown): McpEnvSecretSpec | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.env !== "string" || !SAFE_ENV_NAME_RE.test(obj.env)) return null;
  if (typeof obj.vaultKey !== "string") return null;
  const vaultKey = resolveCanonicalSecretKey(obj.vaultKey);
  if (!vaultKey) return null;
  return {
    env: obj.env,
    vaultKey,
    required: obj.required !== false,
    ...(typeof obj.argFlag === "string" && obj.argFlag.trim()
      ? { argFlag: obj.argFlag.trim() }
      : {}),
    ...(obj.appendAsArg === true ? { appendAsArg: true } : {}),
    ...(typeof obj.description === "string" && obj.description.trim()
      ? { description: obj.description.trim() }
      : {}),
  };
}

function sanitizeHeaderSecretSpec(raw: unknown): McpHeaderSecretSpec | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.header !== "string" || !SAFE_HEADER_NAME_RE.test(obj.header)) return null;
  if (typeof obj.vaultKey !== "string") return null;
  const vaultKey = resolveCanonicalSecretKey(obj.vaultKey);
  if (!vaultKey) return null;
  if (typeof obj.prefix === "string" && /[\r\n\0]/.test(obj.prefix)) return null;
  return {
    header: obj.header,
    ...(typeof obj.prefix === "string" && obj.prefix.length > 0 ? { prefix: obj.prefix } : {}),
    vaultKey,
    required: obj.required !== false,
    ...(typeof obj.description === "string" && obj.description.trim()
      ? { description: obj.description.trim() }
      : {}),
  };
}

function sanitizeHubEntry(key: string, raw: unknown): McpHubServerEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const idCheck = validateMcpServerId(typeof obj.id === "string" ? obj.id : key);
  if (!idCheck.ok) return null;
  const transport = obj.transport === "http" ? "http" : obj.transport === "stdio" ? "stdio" : null;
  if (!transport) return null;

  if (transport === "stdio") {
    if (typeof obj.command !== "string" || !obj.command.trim() || /[\r\n\0]/.test(obj.command)) {
      return null;
    }
  } else {
    if (typeof obj.url !== "string" || !validateMcpEndpointUrl(obj.url).ok) {
      return null;
    }
  }

  const args = Array.isArray(obj.args)
    ? obj.args.filter((a): a is string => typeof a === "string" && !/[\0]/.test(a))
    : undefined;

  const envSecrets = Array.isArray(obj.envSecrets)
    ? obj.envSecrets.map(sanitizeEnvSecretSpec).filter((x): x is McpEnvSecretSpec => x !== null)
    : [];
  const headerSecrets = Array.isArray(obj.headerSecrets)
    ? obj.headerSecrets
        .map(sanitizeHeaderSecretSpec)
        .filter((x): x is McpHeaderSecretSpec => x !== null)
    : [];

  const category =
    obj.category === "builder" ||
    obj.category === "infra" ||
    obj.category === "knowledge" ||
    obj.category === "custom"
      ? obj.category
      : "custom";

  return {
    id: idCheck.id,
    label: typeof obj.label === "string" && obj.label.trim() ? obj.label.trim() : idCheck.id,
    source: obj.source === "curated" ? "curated" : "custom",
    ...(typeof obj.recipeId === "string" && obj.recipeId.trim()
      ? { recipeId: obj.recipeId.trim() }
      : {}),
    category,
    transport,
    ...(transport === "stdio" ? { command: (obj.command as string).trim(), args: args ?? [] } : {}),
    ...(transport === "http" ? { url: (obj.url as string).trim() } : {}),
    envSecrets,
    headerSecrets,
    enabled: obj.enabled !== false,
    ...(typeof obj.readOnlyDefault === "boolean" ? { readOnlyDefault: obj.readOnlyDefault } : {}),
    ...(typeof obj.description === "string" && obj.description.trim()
      ? { description: obj.description.trim() }
      : {}),
    installedAt:
      typeof obj.installedAt === "string" ? obj.installedAt : new Date(0).toISOString(),
    updatedAt: typeof obj.updatedAt === "string" ? obj.updatedAt : new Date(0).toISOString(),
  };
}

export function loadMcpHub(dir = AEOLUS_DIR): McpHubFile {
  const path = getMcpHubPath(dir);
  if (!existsSync(path)) {
    return emptyMcpHubFile();
  }
  try {
    const rawText = readFileSync(path, "utf8");
    const parsed = JSON.parse(rawText) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Root JSON value must be an object");
    }
    const obj = parsed as Record<string, unknown>;
    if (obj.servers !== undefined && (typeof obj.servers !== "object" || obj.servers === null || Array.isArray(obj.servers))) {
      throw new Error("`servers` field must be an object");
    }
    const servers: Record<string, McpHubServerEntry> = {};
    if (obj.servers && typeof obj.servers === "object") {
      for (const [k, v] of Object.entries(obj.servers as Record<string, unknown>)) {
        const entry = sanitizeHubEntry(k, v);
        if (entry) {
          servers[entry.id] = entry;
        }
      }
    }
    return {
      version: 1,
      servers,
      updatedAt:
        typeof obj.updatedAt === "string" ? obj.updatedAt : new Date(0).toISOString(),
    };
  } catch (err) {
    quarantineCorruptHubFile(path, err);
    return emptyMcpHubFile();
  }
}

export function saveMcpHub(hub: McpHubFile, dir = AEOLUS_DIR): void {
  const path = getMcpHubPath(dir);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.tmp.${process.pid}.${Date.now()}.${randomBytes(6).toString("hex")}`;
  const payload: McpHubFile = {
    version: 1,
    servers: hub.servers,
    updatedAt: new Date().toISOString(),
  };
  writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  renameSync(tmp, path);
}

export function listInstalledMcpServers(dir = AEOLUS_DIR): McpHubServerEntry[] {
  const hub = loadMcpHub(dir);
  return Object.values(hub.servers).sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Computes the exact `agy mcp add` registration for an Aeolus-proxied MCP server.
 * Zero secrets are ever passed in argv or written into `~/.gemini/config/mcp_config.json`.
 */
export function buildAgyProxyRegistration(
  serverId: string,
  opts?: {
    agyBin?: string;
    execPath?: string;
    scriptPath?: string;
    profile?: string;
    forceCompiled?: boolean;
  },
): McpProxyRegistration {
  const idCheck = validateMcpServerId(serverId);
  if (!idCheck.ok) {
    throw new Error(idCheck.error);
  }
  const agyBin = opts?.agyBin ?? "agy";
  const execPath = opts?.execPath ?? process.execPath;
  const profile = opts?.profile !== undefined ? opts.profile : getActiveProfile();
  const isBunRuntime = !opts?.forceCompiled && /(?:^|\/)bun(?:\.exe)?$/i.test(execPath);

  const serverArgs: string[] = [];
  if (isBunRuntime) {
    let resolvedScript = opts?.scriptPath;
    if (!resolvedScript) {
      try {
        const candidate = resolve(dirname(fileURLToPath(import.meta.url)), "..", "index.tsx");
        if (existsSync(candidate)) resolvedScript = candidate;
      } catch {
        // fallback below
      }
      if (!resolvedScript && process.argv[1] && /\.[cm]?[jt]sx?$/i.test(process.argv[1])) {
        resolvedScript = resolve(process.argv[1]);
      }
    }
    if (resolvedScript) {
      serverArgs.push("run", resolvedScript);
    }
  }
  if (profile && profile !== "default") {
    serverArgs.push("--profile", profile);
  }
  serverArgs.push("mcp-proxy", idCheck.id);

  return {
    name: idCheck.id,
    command: execPath,
    args: serverArgs,
    argv: [agyBin, "mcp", "add", "--type", "stdio", idCheck.id, "--", execPath, ...serverArgs],
  };
}

function defaultRunAgyCmd(argv: string[]): McpSyncRunResult {
  const proc = Bun.spawnSync(argv, {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    exitCode: proc.exitCode,
    stdout: proc.stdout ? Buffer.from(proc.stdout).toString("utf8") : "",
    stderr: proc.stderr ? Buffer.from(proc.stderr).toString("utf8") : "",
  };
}

export function syncMcpServerWithAgy(
  action: McpSyncAction,
  serverId: string,
  opts?: McpSyncOptions,
): McpSyncOutcome {
  const idCheck = validateMcpServerId(serverId);
  if (!idCheck.ok) {
    return {
      ok: false,
      action,
      serverId,
      argv: [],
      exitCode: 1,
      message: idCheck.error,
    };
  }
  const agyBin = opts?.agyBin ?? "agy";
  let argv: string[];
  if (action === "add") {
    argv = buildAgyProxyRegistration(idCheck.id, opts).argv;
  } else {
    argv = [agyBin, "mcp", action, idCheck.id];
  }

  const runCmd = opts?.runCmd ?? defaultRunAgyCmd;
  try {
    const res = runCmd(argv);
    if (res.exitCode !== 0) {
      const detail = redactSecrets((res.stderr || res.stdout).trim()).slice(0, 220);
      return {
        ok: false,
        action,
        serverId: idCheck.id,
        argv,
        exitCode: res.exitCode,
        message: `\`${agyBin} mcp ${action} ${idCheck.id}\` failed (exit ${res.exitCode})${detail ? `: ${detail}` : ""}`,
      };
    }
    return {
      ok: true,
      action,
      serverId: idCheck.id,
      argv,
      exitCode: 0,
      message: `Synced \`${idCheck.id}\` (${action}) with \`${agyBin}\`.`,
    };
  } catch (err) {
    const detail = redactSecrets(err instanceof Error ? err.message : String(err));
    return {
      ok: false,
      action,
      serverId: idCheck.id,
      argv,
      exitCode: 1,
      message: `Could not execute \`${agyBin} mcp ${action} ${idCheck.id}\`: ${detail}`,
    };
  }
}

function collectSecretKeys(entry: {
  envSecrets?: readonly McpEnvSecretSpec[];
  headerSecrets?: readonly McpHeaderSecretSpec[];
}): { requiredKeys: string[]; optionalKeys: string[] } {
  const requiredSet = new Set<string>();
  const optionalSet = new Set<string>();

  for (const s of entry.envSecrets ?? []) {
    if (s.required === false) optionalSet.add(s.vaultKey);
    else requiredSet.add(s.vaultKey);
  }
  for (const s of entry.headerSecrets ?? []) {
    if (s.required === false) optionalSet.add(s.vaultKey);
    else requiredSet.add(s.vaultKey);
  }
  for (const req of requiredSet) {
    optionalSet.delete(req);
  }
  return {
    requiredKeys: Array.from(requiredSet),
    optionalKeys: Array.from(optionalSet),
  };
}

function isArgFlagSatisfied(args: readonly string[] | undefined, argFlag: string | undefined): boolean {
  if (!argFlag || !args || args.length === 0) return false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === argFlag && i + 1 < args.length && args[i + 1]!.trim().length > 0) {
      return true;
    }
    if (a.startsWith(`${argFlag}=`) && a.length > argFlag.length + 1) {
      return true;
    }
  }
  return false;
}

function checkEntrySecrets(
  entry: {
    args?: readonly string[];
    envSecrets?: readonly McpEnvSecretSpec[];
    headerSecrets?: readonly McpHeaderSecretSpec[];
  },
  opts?: Pick<McpHubActionOptions, "dir" | "rootDir" | "fallbackToRoot" | "includeEnv" | "env">,
): { checks: McpDoctorSecretCheck[]; missingRequiredKeys: string[] } {
  const vaultOpts = {
    dir: opts?.dir ?? AEOLUS_DIR,
    rootDir: opts?.rootDir ?? BASE_AEOLUS_DIR,
    fallbackToRoot: opts?.fallbackToRoot,
    includeEnv: opts?.includeEnv,
    env: opts?.env,
  };
  const checks: McpDoctorSecretCheck[] = [];
  const missingSet = new Set<string>();

  for (const spec of entry.envSecrets ?? []) {
    const resolved = getToolSecret(spec.vaultKey, vaultOpts);
    const satisfiedByArg = isArgFlagSatisfied(entry.args, spec.argFlag);
    const required = spec.required !== false && !satisfiedByArg;
    const present = Boolean(resolved) || satisfiedByArg;
    checks.push({
      target: spec.env,
      kind: "env",
      vaultKey: spec.vaultKey,
      required,
      present,
      ...(resolved ? { masked: resolved.masked, source: resolved.source } : {}),
    });
    if (required && !present) {
      missingSet.add(spec.vaultKey);
    }
  }

  for (const spec of entry.headerSecrets ?? []) {
    const resolved = getToolSecret(spec.vaultKey, vaultOpts);
    const required = spec.required !== false;
    const present = Boolean(resolved);
    checks.push({
      target: spec.header,
      kind: "header",
      vaultKey: spec.vaultKey,
      required,
      present,
      ...(resolved ? { masked: resolved.masked, source: resolved.source } : {}),
    });
    if (required && !present) {
      missingSet.add(spec.vaultKey);
    }
  }

  return { checks, missingRequiredKeys: Array.from(missingSet) };
}

export function installCuratedMcpServer(
  id: string,
  opts?: McpHubActionOptions & { force?: boolean; extraArgs?: string[] },
): {
  ok: boolean;
  entry?: McpHubServerEntry;
  sync?: McpSyncOutcome;
  missingRequiredKeys?: string[];
  message: string;
  mutated?: boolean;
  requiresRestartHint?: boolean;
} {
  const recipe = findMcpRecipe(id);
  if (!recipe) {
    return {
      ok: false,
      message: `Unknown MCP recipe "${id}". Run \`aeolus mcp catalog\` to view the ${BUILTIN_MCP_RECIPES.length} curated servers.`,
    };
  }
  const dir = opts?.dir ?? AEOLUS_DIR;
  const hub = loadMcpHub(dir);
  const existing = hub.servers[recipe.id];
  if (existing && !opts?.force) {
    return {
      ok: false,
      entry: existing,
      message: `MCP server \`${recipe.id}\` is already installed. Pass \`--force\` to reinstall/re-sync.`,
    };
  }

  if (recipe.transport === "http") {
    const urlCheck = validateMcpEndpointUrl(recipe.url ?? "");
    if (!urlCheck.ok) {
      return { ok: false, message: urlCheck.error };
    }
  }

  const now = new Date().toISOString();
  const baseArgs = recipe.args ? [...recipe.args] : [];
  const mergedArgs = opts?.extraArgs?.length ? [...baseArgs, ...opts.extraArgs] : baseArgs;

  const entry: McpHubServerEntry = {
    id: recipe.id,
    label: recipe.label,
    source: "curated",
    recipeId: recipe.id,
    category: recipe.category,
    transport: recipe.transport,
    ...(recipe.transport === "stdio" ? { command: recipe.command!, args: mergedArgs } : {}),
    ...(recipe.transport === "http" ? { url: recipe.url! } : {}),
    envSecrets: (recipe.envSecrets ?? []).map((s) => ({ ...s })),
    headerSecrets: (recipe.headerSecrets ?? []).map((s) => ({ ...s })),
    enabled: true,
    readOnlyDefault: recipe.readOnlyDefault,
    description: recipe.description,
    installedAt: existing?.installedAt ?? now,
    updatedAt: now,
  };

  hub.servers[recipe.id] = entry;
  saveMcpHub(hub, dir);

  let sync: McpSyncOutcome | undefined;
  if (opts?.syncAgy !== false) {
    sync = syncMcpServerWithAgy("add", recipe.id, opts);
    if (!sync.ok) {
      if (existing) hub.servers[recipe.id] = existing;
      else delete hub.servers[recipe.id];
      saveMcpHub(hub, dir);
      return {
        ok: false,
        sync,
        message: `Failed to register \`${recipe.id}\` with agy: ${sync.message}`,
      };
    }
  }

  const { missingRequiredKeys } = checkEntrySecrets(entry, opts);
  const secretHint =
    missingRequiredKeys.length > 0
      ? `\nNext: configure required Tool Vault key(s): ${missingRequiredKeys.map((k) => `\`aeolus tools set ${k} <value>\``).join(", ")}`
      : `\nAll required secrets are ready (vault-proxied — zero plaintext in mcp_config.json).`;

  return {
    ok: true,
    entry,
    sync,
    missingRequiredKeys,
    mutated: true,
    requiresRestartHint: true,
    message: `✓ Installed MCP server \`${recipe.id}\` (${recipe.label}, ${recipe.transport}) via Aeolus secret-vault proxy.${secretHint}`,
  };
}

export function addCustomMcpServer(
  spec: CustomMcpServerSpec,
  opts?: McpHubActionOptions & { force?: boolean },
): {
  ok: boolean;
  entry?: McpHubServerEntry;
  sync?: McpSyncOutcome;
  missingRequiredKeys?: string[];
  message: string;
  mutated?: boolean;
  requiresRestartHint?: boolean;
} {
  const idCheck = validateMcpServerId(spec.id);
  if (!idCheck.ok) {
    return { ok: false, message: idCheck.error };
  }

  const transport: McpTransport = spec.transport ?? (spec.url ? "http" : "stdio");
  let normalizedUrl: string | undefined;
  let normalizedCommand: string | undefined;
  let normalizedArgs: string[] | undefined;

  if (transport === "http") {
    const urlCheck = validateMcpEndpointUrl(spec.url ?? "");
    if (!urlCheck.ok) {
      return { ok: false, message: urlCheck.error };
    }
    normalizedUrl = urlCheck.url;
  } else {
    const cmd = spec.command?.trim() ?? "";
    if (!cmd || /[\r\n\0]/.test(cmd)) {
      return { ok: false, message: "Custom stdio MCP server requires a valid non-empty command." };
    }
    normalizedCommand = cmd;
    normalizedArgs = (spec.args ?? []).map((a) => {
      if (/[\0]/.test(a)) {
        throw new Error("MCP command arguments cannot contain null bytes.");
      }
      return a;
    });
  }

  const envSecrets: McpEnvSecretSpec[] = [];
  for (const raw of spec.envSecrets ?? []) {
    if (!SAFE_ENV_NAME_RE.test(raw.env)) {
      return {
        ok: false,
        message: `Invalid environment variable name "${raw.env}". Use letters, digits, and '_' starting with a letter or '_'.`,
      };
    }
    const vaultKey = resolveCanonicalSecretKey(raw.vaultKey);
    if (!vaultKey) {
      return { ok: false, message: `Invalid Tool Vault key "${raw.vaultKey}".` };
    }
    envSecrets.push({
      env: raw.env,
      vaultKey,
      required: raw.required !== false,
      ...(raw.argFlag ? { argFlag: raw.argFlag } : {}),
      ...(raw.appendAsArg ? { appendAsArg: true } : {}),
      ...(raw.description ? { description: raw.description } : {}),
    });
  }

  const headerSecrets: McpHeaderSecretSpec[] = [];
  for (const raw of spec.headerSecrets ?? []) {
    if (!SAFE_HEADER_NAME_RE.test(raw.header)) {
      return {
        ok: false,
        message: `Invalid HTTP header name "${raw.header}".`,
      };
    }
    if (raw.prefix && /[\r\n\0]/.test(raw.prefix)) {
      return { ok: false, message: `Invalid header prefix for "${raw.header}".` };
    }
    const vaultKey = resolveCanonicalSecretKey(raw.vaultKey);
    if (!vaultKey) {
      return { ok: false, message: `Invalid Tool Vault key "${raw.vaultKey}".` };
    }
    headerSecrets.push({
      header: raw.header,
      ...(raw.prefix ? { prefix: raw.prefix } : {}),
      vaultKey,
      required: raw.required !== false,
      ...(raw.description ? { description: raw.description } : {}),
    });
  }

  const dir = opts?.dir ?? AEOLUS_DIR;
  const hub = loadMcpHub(dir);
  const existing = hub.servers[idCheck.id];
  if (existing && !opts?.force) {
    return {
      ok: false,
      entry: existing,
      message: `MCP server \`${idCheck.id}\` already exists. Pass \`--force\` to overwrite.`,
    };
  }

  const now = new Date().toISOString();
  const entry: McpHubServerEntry = {
    id: idCheck.id,
    label: spec.label?.trim() || idCheck.id,
    source: "custom",
    category: "custom",
    transport,
    ...(transport === "stdio" ? { command: normalizedCommand, args: normalizedArgs } : {}),
    ...(transport === "http" ? { url: normalizedUrl } : {}),
    envSecrets,
    headerSecrets,
    enabled: true,
    ...(typeof spec.readOnlyDefault === "boolean"
      ? { readOnlyDefault: spec.readOnlyDefault }
      : {}),
    description:
      spec.description?.trim() ||
      (transport === "http" ? `Custom HTTP MCP server (${normalizedUrl})` : `Custom stdio MCP server (${normalizedCommand})`),
    installedAt: existing?.installedAt ?? now,
    updatedAt: now,
  };

  hub.servers[idCheck.id] = entry;
  saveMcpHub(hub, dir);

  let sync: McpSyncOutcome | undefined;
  if (opts?.syncAgy !== false) {
    sync = syncMcpServerWithAgy("add", idCheck.id, opts);
    if (!sync.ok) {
      if (existing) hub.servers[idCheck.id] = existing;
      else delete hub.servers[idCheck.id];
      saveMcpHub(hub, dir);
      return {
        ok: false,
        sync,
        message: `Failed to register \`${idCheck.id}\` with agy: ${sync.message}`,
      };
    }
  }

  const { missingRequiredKeys } = checkEntrySecrets(entry, opts);
  const secretHint =
    missingRequiredKeys.length > 0
      ? `\nNext: configure required Tool Vault key(s): ${missingRequiredKeys.map((k) => `\`aeolus tools set ${k} <value>\``).join(", ")}`
      : "";

  return {
    ok: true,
    entry,
    sync,
    missingRequiredKeys,
    mutated: true,
    requiresRestartHint: true,
    message: `✓ Added custom MCP server \`${idCheck.id}\` (${transport}) via Aeolus secret-vault proxy.${secretHint}`,
  };
}

export function removeMcpServer(
  id: string,
  opts?: McpHubActionOptions,
): {
  ok: boolean;
  removed: boolean;
  sync?: McpSyncOutcome;
  message: string;
  mutated?: boolean;
  requiresRestartHint?: boolean;
} {
  const idCheck = validateMcpServerId(id);
  if (!idCheck.ok) {
    return { ok: false, removed: false, message: idCheck.error };
  }
  const dir = opts?.dir ?? AEOLUS_DIR;
  const hub = loadMcpHub(dir);
  const existing = hub.servers[idCheck.id];
  if (!existing) {
    return {
      ok: false,
      removed: false,
      message: `MCP server \`${idCheck.id}\` is not installed in this profile's MCP Hub.`,
    };
  }

  let sync: McpSyncOutcome | undefined;
  if (opts?.syncAgy !== false) {
    sync = syncMcpServerWithAgy("remove", idCheck.id, opts);
    if (!sync.ok) {
      return {
        ok: false,
        removed: false,
        sync,
        message: `Failed to remove \`${idCheck.id}\` from agy: ${sync.message}`,
      };
    }
  }

  delete hub.servers[idCheck.id];
  saveMcpHub(hub, dir);

  return {
    ok: true,
    removed: true,
    sync,
    mutated: true,
    requiresRestartHint: true,
    message: `✓ Removed MCP server \`${idCheck.id}\` from Aeolus MCP Hub and agy.`,
  };
}

export function setMcpServerEnabled(
  id: string,
  enabled: boolean,
  opts?: McpHubActionOptions,
): {
  ok: boolean;
  entry?: McpHubServerEntry;
  sync?: McpSyncOutcome;
  message: string;
  mutated?: boolean;
  requiresRestartHint?: boolean;
} {
  const idCheck = validateMcpServerId(id);
  if (!idCheck.ok) {
    return { ok: false, message: idCheck.error };
  }
  const dir = opts?.dir ?? AEOLUS_DIR;
  const hub = loadMcpHub(dir);
  const existing = hub.servers[idCheck.id];
  if (!existing) {
    return {
      ok: false,
      message: `MCP server \`${idCheck.id}\` is not installed in this profile's MCP Hub.`,
    };
  }

  let sync: McpSyncOutcome | undefined;
  if (opts?.syncAgy !== false) {
    sync = syncMcpServerWithAgy(enabled ? "enable" : "disable", idCheck.id, opts);
    if (!sync.ok) {
      return {
        ok: false,
        entry: existing,
        sync,
        message: `Failed to ${enabled ? "enable" : "disable"} \`${idCheck.id}\` in agy: ${sync.message}`,
      };
    }
  }

  const updated: McpHubServerEntry = {
    ...existing,
    enabled,
    updatedAt: new Date().toISOString(),
  };
  hub.servers[idCheck.id] = updated;
  saveMcpHub(hub, dir);

  return {
    ok: true,
    entry: updated,
    sync,
    mutated: true,
    requiresRestartHint: true,
    message: `✓ ${enabled ? "Enabled" : "Disabled"} MCP server \`${idCheck.id}\`.`,
  };
}

function resolveExecutablePath(
  cmd: string,
  opts?: { whichCmd?: (cmd: string) => string | null; env?: NodeJS.ProcessEnv },
): string | null {
  if (opts?.whichCmd) {
    return opts.whichCmd(cmd);
  }
  if (cmd.includes("/") || cmd.includes("\\")) {
    return existsSync(cmd) ? cmd : null;
  }
  if (typeof Bun !== "undefined" && typeof Bun.which === "function") {
    return Bun.which(cmd, { PATH: opts?.env?.PATH ?? process.env.PATH });
  }
  return null;
}

export function doctorMcpServers(
  idOrAll?: string,
  opts?: McpHubActionOptions,
): McpDoctorReport {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const hub = loadMcpHub(dir);
  const targetId = idOrAll?.trim();

  if (targetId && targetId.toLowerCase() !== "all") {
    const entry = hub.servers[targetId];
    if (!entry) {
      return {
        ok: false,
        checked: 0,
        healthy: 0,
        entries: [],
        missingServerId: targetId,
      };
    }
    const diag = diagnoseEntry(entry, opts);
    return {
      ok: diag.ok,
      checked: 1,
      healthy: diag.ok ? 1 : 0,
      entries: [diag],
    };
  }

  const entries = Object.values(hub.servers)
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((entry) => diagnoseEntry(entry, opts));

  const healthy = entries.filter((e) => e.ok).length;
  return {
    ok: entries.every((e) => e.ok),
    checked: entries.length,
    healthy,
    entries,
  };
}

function diagnoseEntry(
  entry: McpHubServerEntry,
  opts?: McpHubActionOptions,
): McpDoctorEntry {
  const issues: string[] = [];
  let transportOk = true;
  let transportDetail = "";

  if (entry.transport === "stdio") {
    const cmd = entry.command ?? "";
    const resolved = cmd ? resolveExecutablePath(cmd, opts) : null;
    if (resolved) {
      transportDetail = `binary ok (${cmd} -> ${resolved})`;
    } else {
      transportOk = false;
      transportDetail = `binary not found on PATH: ${cmd || "(empty)"}`;
      issues.push(transportDetail);
    }
  } else {
    const urlCheck = validateMcpEndpointUrl(entry.url ?? "");
    if (urlCheck.ok) {
      transportDetail = `endpoint ok (${urlCheck.url})`;
    } else {
      transportOk = false;
      transportDetail = urlCheck.error;
      issues.push(urlCheck.error);
    }
  }

  const { checks, missingRequiredKeys } = checkEntrySecrets(entry, opts);
  const secretsOk = missingRequiredKeys.length === 0;
  if (!secretsOk) {
    issues.push(`missing required Tool Vault key(s): ${missingRequiredKeys.join(", ")}`);
  }
  if (!entry.enabled) {
    issues.push("disabled");
  }

  const ok = transportOk && secretsOk;
  return {
    id: entry.id,
    enabled: entry.enabled,
    transport: entry.transport,
    ok,
    transportOk,
    transportDetail,
    secretsOk,
    secrets: checks,
    missingRequiredKeys,
    issues,
  };
}

export function getMcpHubSnapshot(opts?: McpHubActionOptions): McpHubSnapshot {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const hub = loadMcpHub(dir);

  const catalog = BUILTIN_MCP_RECIPES.map((recipe) => {
    const inst = hub.servers[recipe.id];
    const target = inst ?? recipe;
    const { requiredKeys, optionalKeys } = collectSecretKeys(target);
    const { missingRequiredKeys } = checkEntrySecrets(target, opts);
    return {
      id: recipe.id,
      label: recipe.label,
      category: recipe.category,
      transport: recipe.transport,
      readOnlyDefault: Boolean(recipe.readOnlyDefault),
      description: recipe.description,
      installed: Boolean(inst),
      enabled: Boolean(inst?.enabled),
      requiredKeys,
      optionalKeys,
      missingRequiredKeys,
      secretsReady: missingRequiredKeys.length === 0,
    };
  });

  const installed = Object.values(hub.servers)
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((entry) => {
      const { requiredKeys, optionalKeys } = collectSecretKeys(entry);
      const { missingRequiredKeys } = checkEntrySecrets(entry, opts);
      return {
        id: entry.id,
        label: entry.label,
        source: entry.source,
        category: entry.category,
        transport: entry.transport,
        enabled: entry.enabled,
        readOnlyDefault: Boolean(entry.readOnlyDefault),
        description: entry.description ?? "",
        requiredKeys,
        optionalKeys,
        missingRequiredKeys,
        secretsReady: missingRequiredKeys.length === 0,
        installedAt: entry.installedAt,
        updatedAt: entry.updatedAt,
      };
    });

  return {
    catalog,
    installed,
    summary: {
      catalogCount: catalog.length,
      installedCount: installed.length,
      enabledCount: installed.filter((s) => s.enabled).length,
      readyCount: installed.filter((s) => s.enabled && s.secretsReady).length,
    },
  };
}

/**
 * Shell-like tokenizer for CLI/Telegram/Discord `mcp` command arguments.
 * Supports single and double quotes plus backslash escaping inside double quotes.
 */
function tokenizeArgs(raw: string): { ok: true; tokens: string[] } | { ok: false; error: string } {
  const tokens: string[] = [];
  let cur = "";
  let inSingle = false;
  let inDouble = false;
  let hasToken = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (inSingle) {
      if (ch === "'") {
        inSingle = false;
      } else {
        cur += ch;
      }
      continue;
    }
    if (inDouble) {
      if (ch === '"') {
        inDouble = false;
      } else if (ch === "\\" && i + 1 < raw.length) {
        const next = raw[i + 1]!;
        if (next === '"' || next === "\\" || next === "$") {
          cur += next;
          i++;
        } else {
          cur += ch;
        }
      } else {
        cur += ch;
      }
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      hasToken = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      hasToken = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(cur);
        cur = "";
        hasToken = false;
      }
      continue;
    }
    cur += ch;
    hasToken = true;
  }

  if (inSingle || inDouble) {
    return { ok: false, error: "Unterminated quote in MCP command arguments." };
  }
  if (hasToken) {
    tokens.push(cur);
  }
  return { ok: true, tokens };
}

function parseHeaderFlag(
  raw: string,
): { ok: true; spec: McpHeaderSecretSpec } | { ok: false; error: string } {
  const colonIdx = raw.indexOf(":");
  if (colonIdx <= 0) {
    return {
      ok: false,
      error: `Invalid --header "${raw}". Expected format: "Header-Name: prefix=\${VAULT_KEY}" or "Authorization: Bearer \${VAULT_KEY}".`,
    };
  }
  const header = raw.slice(0, colonIdx).trim();
  const valueExpr = raw.slice(colonIdx + 1).trim();
  if (!SAFE_HEADER_NAME_RE.test(header)) {
    return { ok: false, error: `Invalid HTTP header name "${header}".` };
  }

  // Support `prefix=${VAULT_KEY}`, `Bearer ${VAULT_KEY}`, or `${VAULT_KEY}`
  const match = valueExpr.match(/^(.*?)\$\{([A-Za-z0-9_.-]+)\}$/);
  if (!match) {
    return {
      ok: false,
      error: `Header "${header}" must reference a Tool Vault placeholder \${VAULT_KEY} (plaintext secrets are not allowed).`,
    };
  }
  let prefix = match[1] ?? "";
  if (prefix.startsWith("prefix=")) {
    prefix = prefix.slice("prefix=".length);
  }
  const vaultKey = resolveCanonicalSecretKey(match[2]!);
  if (!vaultKey) {
    return { ok: false, error: `Invalid Tool Vault key "${match[2]}" in --header "${header}".` };
  }
  return {
    ok: true,
    spec: {
      header,
      ...(prefix.length > 0 ? { prefix } : {}),
      vaultKey,
      required: true,
    },
  };
}

function parseSecretFlag(
  raw: string,
): { ok: true; target: string; vaultKey: string; required: boolean } | { ok: false; error: string } {
  const eqIdx = raw.indexOf("=");
  let targetRaw: string;
  let keyRaw: string;
  let required = true;

  if (eqIdx === -1) {
    targetRaw = raw.trim();
    keyRaw = targetRaw;
  } else {
    targetRaw = raw.slice(0, eqIdx).trim();
    keyRaw = raw.slice(eqIdx + 1).trim();
    if (targetRaw.endsWith("?")) {
      required = false;
      targetRaw = targetRaw.slice(0, -1).trim();
    }
  }

  if (!targetRaw || !keyRaw) {
    return {
      ok: false,
      error: `Invalid --secret "${raw}". Expected TARGET=VAULT_KEY.`,
    };
  }
  const vaultKey = resolveCanonicalSecretKey(keyRaw);
  if (!vaultKey) {
    return {
      ok: false,
      error: `Invalid Tool Vault key "${keyRaw}" in --secret "${raw}".`,
    };
  }
  return { ok: true, target: targetRaw, vaultKey, required };
}

function formatCatalogText(categoryFilter?: string, opts?: McpHubActionOptions): string {
  const snap = getMcpHubSnapshot(opts);
  const filter = categoryFilter?.trim().toLowerCase();
  const validCategories = new Set(["builder", "infra", "knowledge"]);
  if (filter && !validCategories.has(filter)) {
    return `Unknown category "${categoryFilter}". Valid categories: builder, infra, knowledge.`;
  }
  const items = filter
    ? snap.catalog.filter((c) => c.category === filter)
    : snap.catalog;

  const lines: string[] = [
    `Aeolus Managed MCP Hub Catalog (${items.length} recipe${items.length === 1 ? "" : "s"}${filter ? ` · ${filter}` : ""}):`,
  ];
  for (const item of items) {
    const status = item.installed
      ? item.enabled
        ? "[installed]"
        : "[disabled]"
      : "[available]";
    const keyHint =
      item.requiredKeys.length > 0
        ? `keys: ${item.requiredKeys.join(", ")}`
        : item.optionalKeys.length > 0
          ? `zero-key (optional: ${item.optionalKeys.join(", ")})`
          : "zero-key";
    lines.push(
      `  • ${item.id} (${item.category}/${item.transport}) ${status} — ${item.description} [${keyHint}]`,
    );
  }
  lines.push("");
  lines.push("Install with: aeolus mcp install <id>");
  return lines.join("\n");
}

function formatInstalledListText(opts?: McpHubActionOptions): string {
  const snap = getMcpHubSnapshot(opts);
  if (snap.installed.length === 0) {
    return [
      "No MCP Hub servers installed in this profile yet.",
      `Browse ${snap.summary.catalogCount} curated recipes with: aeolus mcp catalog`,
      "Install one with: aeolus mcp install context7",
    ].join("\n");
  }
  const lines: string[] = [
    `Aeolus Managed MCP Hub (${snap.summary.installedCount} installed · ${snap.summary.enabledCount} enabled · ${snap.summary.readyCount} ready):`,
  ];
  for (const s of snap.installed) {
    const state = !s.enabled
      ? "disabled"
      : s.secretsReady
        ? "ready"
        : `missing keys: ${s.missingRequiredKeys.join(", ")}`;
    lines.push(`  • ${s.id} (${s.transport}, ${s.source}) — ${state}`);
  }
  return lines.join("\n");
}

function formatDoctorText(report: McpDoctorReport): string {
  if (report.missingServerId) {
    return `MCP server \`${report.missingServerId}\` is not installed.`;
  }
  if (report.checked === 0) {
    return "No MCP Hub servers installed to diagnose. Run `aeolus mcp catalog` to install one.";
  }
  const lines: string[] = [
    `MCP Hub Doctor (${report.healthy}/${report.checked} healthy):`,
  ];
  for (const entry of report.entries) {
    const icon = entry.ok ? "✓" : "✗";
    const state = entry.enabled ? "enabled" : "disabled";
    lines.push(`  ${icon} ${entry.id} (${entry.transport}, ${state}) — ${entry.transportDetail}`);
    for (const s of entry.secrets) {
      const sIcon = s.present ? "✓" : s.required ? "✗" : "○";
      const val = s.present
        ? `${s.masked ?? "configured"}${s.source ? ` (${s.source})` : ""}`
        : s.required
          ? "MISSING (required)"
          : "not set (optional)";
      lines.push(`      ${sIcon} ${s.kind}:${s.target} ← ${s.vaultKey}: ${val}`);
    }
  }
  return lines.join("\n");
}

const MCP_HELP_TEXT = [
  "Aeolus Managed MCP Hub (zero-plaintext secret vault proxy):",
  "  mcp list | status                                   List installed MCP Hub servers",
  "  mcp catalog [builder|infra|knowledge]               Browse curated MCP recipes",
  "  mcp install <id> [--force] [--arg <val>...]         Install a curated MCP server",
  '  mcp add <name> (--cmd "<cmd> [args]" | --url <url>) [--secret TARGET=VAULT_KEY]... [--header "Name: Bearer ${VAULT_KEY}"]...',
  "  mcp enable <id> | disable <id>                      Toggle an installed MCP server",
  "  mcp rm <id> | remove <id>                           Uninstall an MCP server",
  "  mcp doctor [id]                                     Verify binaries, HTTPS policy & vault keys (masked)",
  "  mcp help                                            Show this help message",
].join("\n");

export function applyMcpCommand(
  rawArgs: string,
  opts?: McpHubActionOptions,
): McpCommandOutcome {
  const tokenized = tokenizeArgs(rawArgs.trim());
  if (!tokenized.ok) {
    return { ok: false, message: tokenized.error };
  }
  const tokens = tokenized.tokens;
  const sub = (tokens[0] ?? "list").toLowerCase();
  const rest = tokens.slice(1);

  if (sub === "help" || sub === "-h" || sub === "--help") {
    return { ok: true, message: MCP_HELP_TEXT };
  }

  if (sub === "list" || sub === "status" || sub === "") {
    return { ok: true, message: formatInstalledListText(opts) };
  }

  if (sub === "catalog") {
    const filter = rest[0];
    if (filter && !["builder", "infra", "knowledge"].includes(filter.toLowerCase())) {
      return {
        ok: false,
        message: `Unknown catalog category "${filter}". Use: builder, infra, or knowledge.`,
      };
    }
    return { ok: true, message: formatCatalogText(filter, opts) };
  }

  if (sub === "install") {
    const id = rest[0];
    if (!id) {
      return { ok: false, message: "Usage: mcp install <id> [--force] [--arg <val>...]" };
    }
    let force = false;
    const extraArgs: string[] = [];
    for (let i = 1; i < rest.length; i++) {
      const tok = rest[i]!;
      if (tok === "--force" || tok === "-f") {
        force = true;
      } else if (tok === "--arg") {
        const val = rest[++i];
        if (val === undefined) {
          return { ok: false, message: "Flag --arg requires a value." };
        }
        extraArgs.push(val);
      } else if (tok.startsWith("--arg=")) {
        extraArgs.push(tok.slice("--arg=".length));
      } else {
        return { ok: false, message: `Unknown flag "${tok}" for \`mcp install\`.` };
      }
    }
    const res = installCuratedMcpServer(id, { ...opts, force, extraArgs });
    return {
      ok: res.ok,
      message: res.message,
      mutated: res.mutated,
      requiresRestartHint: res.requiresRestartHint,
    };
  }

  if (sub === "add") {
    const name = rest[0];
    if (!name || name.startsWith("-")) {
      return {
        ok: false,
        message:
          'Usage: mcp add <name> (--cmd "<cmd> [args...]" | --url <url>) [--secret TARGET=VAULT_KEY]... [--header "Name: prefix=${VAULT_KEY}"]...',
      };
    }

    let cmdRaw: string | undefined;
    let urlRaw: string | undefined;
    let force = false;
    const rawSecrets: Array<{ target: string; vaultKey: string; required: boolean }> = [];
    const headerSecrets: McpHeaderSecretSpec[] = [];

    for (let i = 1; i < rest.length; i++) {
      const tok = rest[i]!;
      if (tok === "--force" || tok === "-f") {
        force = true;
      } else if (tok === "--cmd") {
        const val = rest[++i];
        if (!val) return { ok: false, message: "Flag --cmd requires a command string." };
        cmdRaw = val;
      } else if (tok.startsWith("--cmd=")) {
        cmdRaw = tok.slice("--cmd=".length);
      } else if (tok === "--url") {
        const val = rest[++i];
        if (!val) return { ok: false, message: "Flag --url requires an endpoint URL." };
        urlRaw = val;
      } else if (tok.startsWith("--url=")) {
        urlRaw = tok.slice("--url=".length);
      } else if (tok === "--secret" || tok === "-s") {
        const val = rest[++i];
        if (!val) return { ok: false, message: "Flag --secret requires TARGET=VAULT_KEY." };
        const parsed = parseSecretFlag(val);
        if (!parsed.ok) return { ok: false, message: parsed.error };
        rawSecrets.push(parsed);
      } else if (tok.startsWith("--secret=")) {
        const parsed = parseSecretFlag(tok.slice("--secret=".length));
        if (!parsed.ok) return { ok: false, message: parsed.error };
        rawSecrets.push(parsed);
      } else if (tok === "--header" || tok === "-H") {
        const val = rest[++i];
        if (!val) return { ok: false, message: "Flag --header requires a header mapping." };
        const parsed = parseHeaderFlag(val);
        if (!parsed.ok) return { ok: false, message: parsed.error };
        headerSecrets.push(parsed.spec);
      } else if (tok.startsWith("--header=")) {
        const parsed = parseHeaderFlag(tok.slice("--header=".length));
        if (!parsed.ok) return { ok: false, message: parsed.error };
        headerSecrets.push(parsed.spec);
      } else {
        return { ok: false, message: `Unknown argument "${tok}" for \`mcp add\`.` };
      }
    }

    if ((cmdRaw && urlRaw) || (!cmdRaw && !urlRaw)) {
      return {
        ok: false,
        message: "Specify exactly one of `--cmd \"<cmd> [args...]\"` or `--url <url>`.",
      };
    }

    if (urlRaw) {
      for (const sec of rawSecrets) {
        headerSecrets.push({
          header: sec.target,
          ...(sec.target.toLowerCase() === "authorization" ? { prefix: "Bearer " } : {}),
          vaultKey: sec.vaultKey,
          required: sec.required,
        });
      }
      const res = addCustomMcpServer(
        {
          id: name,
          transport: "http",
          url: urlRaw,
          headerSecrets,
        },
        { ...opts, force },
      );
      return {
        ok: res.ok,
        message: res.message,
        mutated: res.mutated,
        requiresRestartHint: res.requiresRestartHint,
      };
    }

    const cmdTokens = tokenizeArgs(cmdRaw!);
    if (!cmdTokens.ok || cmdTokens.tokens.length === 0) {
      return {
        ok: false,
        message: !cmdTokens.ok ? cmdTokens.error : "Flag --cmd cannot be empty.",
      };
    }
    const [command, ...args] = cmdTokens.tokens;
    const envSecrets: McpEnvSecretSpec[] = rawSecrets.map((sec) => ({
      env: sec.target,
      vaultKey: sec.vaultKey,
      required: sec.required,
    }));
    const res = addCustomMcpServer(
      {
        id: name,
        transport: "stdio",
        command,
        args,
        envSecrets,
        headerSecrets,
      },
      { ...opts, force },
    );
    return {
      ok: res.ok,
      message: res.message,
      mutated: res.mutated,
      requiresRestartHint: res.requiresRestartHint,
    };
  }

  if (sub === "enable" || sub === "disable") {
    const id = rest[0];
    if (!id) {
      return { ok: false, message: `Usage: mcp ${sub} <id>` };
    }
    const res = setMcpServerEnabled(id, sub === "enable", opts);
    return {
      ok: res.ok,
      message: res.message,
      mutated: res.mutated,
      requiresRestartHint: res.requiresRestartHint,
    };
  }

  if (sub === "rm" || sub === "remove") {
    const id = rest[0];
    if (!id) {
      return { ok: false, message: "Usage: mcp rm <id>" };
    }
    const res = removeMcpServer(id, opts);
    return {
      ok: res.ok,
      message: res.message,
      mutated: res.mutated,
      requiresRestartHint: res.requiresRestartHint,
    };
  }

  if (sub === "doctor") {
    const report = doctorMcpServers(rest[0], opts);
    return {
      ok: report.ok && !report.missingServerId,
      message: formatDoctorText(report),
    };
  }

  return {
    ok: false,
    message: `Unknown mcp subcommand "${sub}". Run \`mcp help\` for available commands.`,
  };
}
