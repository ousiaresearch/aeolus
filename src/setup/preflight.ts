import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { discoverEikonCatalog } from "../eikon/parser.js";
import { resolveBundledPluginDir } from "../runtime/selfBinary.js";
import {
  AEOLUS_CONFIG_PATH,
  AEOLUS_DIR,
  loadTuiConfig,
  type AgyTuiConfig,
} from "../store/discovery.js";
import { fetchFirstPartyQuota, type FirstPartyQuotaSnapshot } from "../store/quota.js";
import {
  loadTokenGuardConfig,
  TOKEN_GUARD_CONFIG_PATH,
  type TokenGuardConfig,
} from "../store/tokenGuardConfig.js";
import { inspectIdentityFiles, type IdentityFileStatus } from "./identityTemplates.js";

export interface SpawnResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export type CommandRunner = (cmd: string[]) => Promise<SpawnResult>;

export interface McpServerProbe {
  name: string;
  scope: "global" | "workspace";
  transport: "stdio" | "http";
  /** Sanitized endpoint/command binary (never includes credentials, query params, or env). */
  target: string;
  disabled: boolean;
  /** Optional token-budget hygiene hint for known tool-heavy MCP servers. */
  heavyHint?: string;
}

export interface ForeignAgentProbe {
  id: "hermes" | "claude" | "codex";
  label: string;
  rootDir: string;
  exists: boolean;
  skillCount: number;
  sessionCount: number;
  memoryPresent: boolean;
}

export interface PluginProbe {
  installed: boolean;
  enabled: boolean;
  version: string | null;
  configExists: boolean;
  bundledDirExists: boolean;
  source: "cli" | "filesystem" | "none";
}

export interface PreflightReport {
  checkedAt: number;
  agyBinary: {
    found: boolean;
    path: string | null;
    version: string | null;
  };
  quota: FirstPartyQuotaSnapshot;
  authenticated: boolean;
  plugin: PluginProbe;
  mcpServers: McpServerProbe[];
  eikonCatalogCount: number;
  risoPythonReady: boolean;
  foreignAgents: ForeignAgentProbe[];
  identityFiles: IdentityFileStatus[];
  configExists: boolean;
  currentConfig: AgyTuiConfig;
  currentTokenGuard: TokenGuardConfig;
}

export interface PreflightDeps {
  cwd?: string;
  homeDir?: string;
  repoRoot?: string;
  configPath?: string;
  tokenGuardConfigPath?: string;
  identityDir?: string;
  runCommand?: CommandRunner;
  fetchQuota?: () => Promise<FirstPartyQuotaSnapshot>;
  discoverEikonCount?: () => number;
}

const KNOWN_HEAVY_MCPS: Record<string, string> = {
  meshy: "~29 lazy tools — toggle off when not generating 3D assets",
  github: "high tool count — disable when working purely locally",
  playwright: "browser automation tools — disable if unused",
  "chrome-devtools": "DevTools schema — disable when not debugging browser",
};

const DEFAULT_REPO_ROOT = resolve(dirname(import.meta.path), "../..");

export async function defaultCommandRunner(cmd: string[]): Promise<SpawnResult> {
  try {
    const proc = Bun.spawn(cmd, {
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return {
      exitCode,
      stdout: stdout.trim(),
      stderr: stderr.trim(),
    };
  } catch (err) {
    return {
      exitCode: 127,
      stdout: "",
      stderr: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Sanitize an MCP endpoint or command string so we never expose query tokens or basic auth.
 */
export function sanitizeMcpTarget(raw: string, transport: "stdio" | "http"): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (transport === "http") {
    try {
      const parsed = new URL(trimmed);
      return `${parsed.protocol}//${parsed.host}${parsed.pathname}`.slice(0, 64);
    } catch {
      return trimmed.split("?")[0].slice(0, 64);
    }
  }
  // For stdio, expose only the executable token (not secret flags or args)
  return trimmed.split(/\s+/)[0].slice(0, 64);
}

/**
 * Inspect global & workspace `mcp_config.json` strictly for non-secret metadata
 * (server name, transport, sanitized binary/host, disabled flag).
 * NEVER inspects `env`, `headers`, `apiKey`, `token`, or auth values.
 */
export function probeMcpServers(cwd: string, homeDir: string): McpServerProbe[] {
  const results: McpServerProbe[] = [];
  const sources: Array<{ path: string; scope: "global" | "workspace" }> = [
    { path: join(homeDir, ".gemini", "config", "mcp_config.json"), scope: "global" },
    { path: join(cwd, ".agents", "mcp_config.json"), scope: "workspace" },
  ];

  for (const src of sources) {
    if (!existsSync(src.path)) continue;
    try {
      const raw = readFileSync(src.path, "utf8");
      const parsed = JSON.parse(raw) as {
        mcpServers?: Record<string, Record<string, unknown>>;
      };
      const servers = parsed.mcpServers ?? {};
      for (const [name, cfg] of Object.entries(servers)) {
        if (!cfg || typeof cfg !== "object") continue;
        const transport: "stdio" | "http" = cfg.serverUrl || cfg.url ? "http" : "stdio";
        const rawTarget = String(cfg.serverUrl ?? cfg.url ?? cfg.command ?? "");
        const disabled = cfg.disabled === true || cfg.enabled === false;
        const lower = name.toLowerCase();
        const heavyHint = Object.entries(KNOWN_HEAVY_MCPS).find(([key]) =>
          lower.includes(key),
        )?.[1];
        results.push({
          name,
          scope: src.scope,
          transport,
          target: sanitizeMcpTarget(rawTarget, transport),
          disabled,
          heavyHint,
        });
      }
    } catch {
      // ignore invalid JSON
    }
  }

  return results;
}

function safeCountDirEntries(dirPath: string, filterFn?: (name: string) => boolean): number {
  if (!existsSync(dirPath)) return 0;
  try {
    const entries = readdirSync(dirPath);
    return filterFn ? entries.filter(filterFn).length : entries.length;
  } catch {
    return 0;
  }
}

function safeDirExists(path: string): boolean {
  try {
    return existsSync(path) && statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Strictly non-secret scan of foreign agent directories (`~/.hermes/`, `~/.claude/`, `~/.codex/`).
 * ONLY checks directory existence and counts filenames — NEVER reads `.env`, `auth.json`,
 * `credentials/`, or any file contents.
 */
export function probeForeignAgents(homeDir: string): ForeignAgentProbe[] {
  const hermesRoot = join(homeDir, ".hermes");
  const claudeRoot = join(homeDir, ".claude");
  const codexRoot = join(homeDir, ".codex");

  const hermesExists = safeDirExists(hermesRoot);
  const claudeExists = safeDirExists(claudeRoot);
  const codexExists = safeDirExists(codexRoot);

  return [
    {
      id: "hermes",
      label: "Hermes Agent (~/.hermes)",
      rootDir: hermesRoot,
      exists: hermesExists,
      skillCount: hermesExists
        ? safeCountDirEntries(join(hermesRoot, "skills"), (n) => !n.startsWith("."))
        : 0,
      sessionCount: hermesExists
        ? safeCountDirEntries(join(hermesRoot, "sessions"), (n) => !n.startsWith("."))
        : 0,
      memoryPresent:
        hermesExists &&
        (existsSync(join(hermesRoot, "memories", "MEMORY.md")) ||
          existsSync(join(hermesRoot, "MEMORY.md"))),
    },
    {
      id: "claude",
      label: "Claude Code (~/.claude)",
      rootDir: claudeRoot,
      exists: claudeExists,
      skillCount: claudeExists
        ? safeCountDirEntries(join(claudeRoot, "skills"), (n) => !n.startsWith(".")) +
          safeCountDirEntries(join(claudeRoot, "commands"), (n) => n.endsWith(".md"))
        : 0,
      sessionCount: claudeExists
        ? safeCountDirEntries(join(claudeRoot, "projects"), (n) => !n.startsWith("."))
        : 0,
      memoryPresent: claudeExists && existsSync(join(claudeRoot, "CLAUDE.md")),
    },
    {
      id: "codex",
      label: "Codex CLI (~/.codex)",
      rootDir: codexRoot,
      exists: codexExists,
      skillCount: codexExists
        ? safeCountDirEntries(join(codexRoot, "skills"), (n) => !n.startsWith("."))
        : 0,
      sessionCount: codexExists
        ? safeCountDirEntries(join(codexRoot, "sessions"), (n) => !n.startsWith("."))
        : 0,
      memoryPresent: codexExists && existsSync(join(codexRoot, "AGENTS.md")),
    },
  ];
}

async function probeTokenGuardPlugin(
  run: CommandRunner,
  homeDir: string,
  repoRoot: string,
  tokenGuardConfigPath: string,
): Promise<PluginProbe> {
  const configExists = existsSync(tokenGuardConfigPath);
  const bundledPluginDir = resolveBundledPluginDir(repoRoot);
  const bundledDirExists = existsSync(join(bundledPluginDir, "plugin.json"));

  // First try native `agy plugin list --json`
  const cli = await run(["agy", "plugin", "list", "--json"]);
  if (cli.exitCode === 0 && cli.stdout) {
    try {
      const parsed = JSON.parse(cli.stdout) as unknown;
      const list = Array.isArray(parsed)
        ? parsed
        : ((parsed as { plugins?: unknown[]; command?: { data?: { plugins?: unknown[] } } })
            ?.plugins ??
          (parsed as { command?: { data?: { plugins?: unknown[] } } })?.command?.data?.plugins ??
          []);
      for (const item of list) {
        if (!item || typeof item !== "object") continue;
        const rec = item as Record<string, unknown>;
        if (String(rec.name ?? rec.id ?? "") === "aeolus-guard") {
          return {
            installed: true,
            enabled: rec.enabled !== false && rec.status !== "disabled",
            version: rec.version ? String(rec.version) : null,
            configExists,
            bundledDirExists,
            source: "cli",
          };
        }
      }
      return {
        installed: false,
        enabled: false,
        version: null,
        configExists,
        bundledDirExists,
        source: "cli",
      };
    } catch {
      // fall back to filesystem probe
    }
  }

  // Fallback filesystem probe (handles sandboxed or offline checks gracefully)
  const fsPluginJson = join(homeDir, ".gemini", "config", "plugins", "aeolus-guard", "plugin.json");
  if (existsSync(fsPluginJson)) {
    let version: string | null = null;
    try {
      const parsed = JSON.parse(readFileSync(fsPluginJson, "utf8")) as { version?: string };
      version = parsed.version ?? null;
    } catch {
      // ignore
    }
    return {
      installed: true,
      enabled: true,
      version,
      configExists,
      bundledDirExists,
      source: "filesystem",
    };
  }

  return {
    installed: false,
    enabled: false,
    version: null,
    configExists,
    bundledDirExists,
    source: "none",
  };
}

/**
 * Silent, read-only environment preflight for `aeolus setup` and `--non-interactive`.
 */
export async function runSetupPreflight(deps: PreflightDeps = {}): Promise<PreflightReport> {
  const cwd = deps.cwd ?? process.cwd();
  const homeDir = deps.homeDir ?? homedir();
  const repoRoot = deps.repoRoot ?? DEFAULT_REPO_ROOT;
  const configPath = deps.configPath ?? AEOLUS_CONFIG_PATH;
  const tokenGuardConfigPath = deps.tokenGuardConfigPath ?? TOKEN_GUARD_CONFIG_PATH;
  const identityDir = deps.identityDir ?? AEOLUS_DIR;
  const run = deps.runCommand ?? defaultCommandRunner;
  const quotaFetcher = deps.fetchQuota ?? fetchFirstPartyQuota;

  const [whichRes, verRes, quota, plugin, pyRes] = await Promise.all([
    run(["which", "agy"]),
    run(["agy", "--version"]),
    quotaFetcher(),
    probeTokenGuardPlugin(run, homeDir, repoRoot, tokenGuardConfigPath),
    run(["python3", "-c", "import PIL; print('ok')"]),
  ]);

  const found = whichRes.exitCode === 0 && Boolean(whichRes.stdout);
  const versionLine = verRes.exitCode === 0 ? verRes.stdout.split("\n")[0]?.trim() || null : null;
  const authenticated =
    !quota.error && (quota.groups.length > 0 || Boolean(quota.gemini || quota.thirdParty));

  let eikonCatalogCount = 0;
  try {
    eikonCatalogCount = deps.discoverEikonCount
      ? deps.discoverEikonCount()
      : discoverEikonCatalog().length;
  } catch {
    eikonCatalogCount = 0;
  }

  return {
    checkedAt: Date.now(),
    agyBinary: {
      found,
      path: found ? whichRes.stdout.split("\n")[0]?.trim() || null : null,
      version: versionLine,
    },
    quota,
    authenticated,
    plugin,
    mcpServers: probeMcpServers(cwd, homeDir),
    eikonCatalogCount,
    risoPythonReady: pyRes.exitCode === 0 && pyRes.stdout.includes("ok"),
    foreignAgents: probeForeignAgents(homeDir),
    identityFiles: inspectIdentityFiles(identityDir),
    configExists: existsSync(configPath),
    currentConfig: loadTuiConfig(configPath),
    currentTokenGuard: loadTokenGuardConfig(tokenGuardConfigPath),
  };
}

/**
 * Inspect whether `aeolus-tools` is provided by the bundled `aeolus-guard` plugin
 * and/or registered in the global agy MCP config.
 */
export function probeAeolusMcpToolsRegistration(homeDir = homedir()): {
  bundledInPlugin: boolean;
  registeredGlobally: boolean;
  duplicate: boolean;
} {
  let bundledInPlugin = false;
  const pluginMcpPath = join(homeDir, ".gemini", "config", "plugins", "aeolus-guard", "mcp_config.json");
  if (existsSync(pluginMcpPath)) {
    try {
      const parsed = JSON.parse(readFileSync(pluginMcpPath, "utf8")) as {
        mcpServers?: Record<string, unknown>;
      };
      bundledInPlugin = Boolean(parsed?.mcpServers?.["aeolus-tools"]);
    } catch {
      // ignore malformed plugin mcp config
    }
  }

  let registeredGlobally = false;
  const globalMcpPath = join(homeDir, ".gemini", "config", "mcp_config.json");
  if (existsSync(globalMcpPath)) {
    try {
      const parsed = JSON.parse(readFileSync(globalMcpPath, "utf8")) as {
        mcpServers?: Record<string, unknown>;
      };
      registeredGlobally = Boolean(parsed?.mcpServers?.["aeolus-tools"]);
    } catch {
      // ignore malformed global mcp config
    }
  }

  return {
    bundledInPlugin,
    registeredGlobally,
    duplicate: bundledInPlugin && registeredGlobally,
  };
}

/**
 * Validate and install the bundled `aeolus-guard` native plugin.
 */
export async function installBundledTokenGuard(
  repoRoot = DEFAULT_REPO_ROOT,
  run: CommandRunner = defaultCommandRunner,
  homeDir = homedir(),
): Promise<{ ok: boolean; message: string; dedupedGlobalMcp?: boolean }> {
  const pluginDir = resolveBundledPluginDir(repoRoot);
  if (!existsSync(join(pluginDir, "plugin.json"))) {
    return { ok: false, message: `Bundled plugin missing at ${pluginDir}` };
  }

  const val = await run(["agy", "plugin", "validate", "--strict", pluginDir]);
  if (val.exitCode !== 0) {
    return {
      ok: false,
      message: `Validation failed: ${(val.stderr || val.stdout || "unknown error").split("\n")[0]}`,
    };
  }

  const inst = await run(["agy", "plugin", "install", pluginDir]);
  if (inst.exitCode !== 0) {
    return {
      ok: false,
      message: `Install failed: ${(inst.stderr || inst.stdout || "unknown error").split("\n")[0]}`,
    };
  }

  let dedupedGlobalMcp = false;
  const mcpProbe = probeAeolusMcpToolsRegistration(homeDir);
  if (mcpProbe.duplicate) {
    const rm = await run(["agy", "mcp", "remove", "aeolus-tools"]);
    dedupedGlobalMcp = rm.exitCode === 0;
  }

  return {
    ok: true,
    dedupedGlobalMcp,
    message: dedupedGlobalMcp
      ? "Validated & installed aeolus-guard plugin (deduplicated global aeolus-tools MCP entry)"
      : "Validated & installed aeolus-guard plugin",
  };
}

/**
 * Toggle an MCP server live via first-party `agy mcp enable|disable`.
 */
export async function toggleMcpServer(
  name: string,
  enable: boolean,
  run: CommandRunner = defaultCommandRunner,
): Promise<{ ok: boolean; message: string }> {
  const verb = enable ? "enable" : "disable";
  const res = await run(["agy", "mcp", verb, name]);
  if (res.exitCode !== 0) {
    return {
      ok: false,
      message: `agy mcp ${verb} ${name} failed: ${(res.stderr || res.stdout || "error").split("\n")[0]}`,
    };
  }
  return { ok: true, message: `${enable ? "Enabled" : "Disabled"} MCP server '${name}'` };
}
