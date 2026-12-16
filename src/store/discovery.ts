import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { getAeolusDir } from "./profile.js";

export interface DiscoveredItem {
  name: string;
  description: string;
  scope: "global" | "workspace";
  path: string;
  meta?: string;
}

export interface LocalCustomizations {
  skills: DiscoveredItem[];
  agents: DiscoveredItem[];
  rules: DiscoveredItem[];
  hooks: DiscoveredItem[];
  mcpServers: DiscoveredItem[];
}

export interface AgyTuiConfig {
  theme: string;
  autoThemeByModel: boolean;
  eikonPreset: "braille" | "d30";
  pinnedEikonId: string | null;
  showSidebar: boolean;
  showThoughtCloud: boolean;
  soundEnabled: boolean;
  effort?: "none" | "low" | "medium" | "high" | "xhigh" | "max";
  defaultMode?: "default" | "accept-edits" | "auto" | "plan";
  defaultModel?: string;
  /** Configurable fast auxiliary model for guardian, /distill, /refine, /btw fallback & cron (default: pool-aware "Gemini 4 Hydrogen"). */
  auxiliaryModel?: string;
  pivotPreference?: "auto" | "gemini" | "claude";
  importSources?: Array<"hermes" | "claude" | "codex">;
  setupCompletedAt?: string;
  configVersion?: number;
  density?: "comfortable" | "compact";
  detailsExpanded?: boolean;
  focusMode?: boolean;
  mouseCapture?: boolean;
  approvalGuardianMode?: "off" | "advisory" | "smart";
  // CLI / `agy acp` launch flag equivalents (persisted in config.json; CLI flags override)
  acpSandbox?: boolean;
  acpYolo?: boolean;
  acpProcessPerSession?: boolean;
  acpDisableTelemetry?: boolean;
  acpIncludeDefaultCustomizations?: boolean;
  acpAgent?: string;
  acpAddDirs?: string[];
  acpIdeMcpPort?: number;
  acpLogFile?: string;
  defaultWorktree?: boolean;
  autoRemoteControl?: boolean;
  acpRemoteAgent?: boolean;
}

/**
 * Merges persisted `AgyTuiConfig` ACP launch flags with explicit CLI `extraAcpArgs`.
 * Explicit CLI arguments always take precedence and are never duplicated.
 */
export function buildAcpArgsFromConfig(
  cfg: Partial<AgyTuiConfig>,
  cliExtraArgs: readonly string[] = [],
): string[] {
  const args: string[] = [];
  const hasFlag = (name: string) =>
    cliExtraArgs.some((a) => a === name || a.startsWith(`${name}=`));

  if (cfg.acpSandbox && !hasFlag("--sandbox")) {
    args.push("--sandbox");
  }
  if (cfg.acpYolo && !hasFlag("--dangerously-skip-permissions")) {
    args.push("--dangerously-skip-permissions");
  }
  if (cfg.acpProcessPerSession && !hasFlag("--process-per-session")) {
    args.push("--process-per-session");
  }
  if (cfg.acpDisableTelemetry && !hasFlag("--disable-telemetry")) {
    args.push("--disable-telemetry");
  }
  if (
    cfg.acpIncludeDefaultCustomizations === false &&
    !hasFlag("--include-default-customizations")
  ) {
    args.push("--include-default-customizations=false");
  }
  if (cfg.acpAgent && cfg.acpAgent.trim() && !hasFlag("--agent")) {
    args.push("--agent", cfg.acpAgent.trim());
  }
  if (Array.isArray(cfg.acpAddDirs)) {
    const cliDirs = new Set<string>();
    for (let i = 0; i < cliExtraArgs.length; i++) {
      if (cliExtraArgs[i] === "--add-dir" && cliExtraArgs[i + 1]) {
        cliDirs.add(cliExtraArgs[i + 1]);
      }
    }
    for (const dir of cfg.acpAddDirs) {
      const trimmed = dir.trim();
      if (trimmed && !cliDirs.has(trimmed)) {
        args.push("--add-dir", trimmed);
      }
    }
  }
  if (
    typeof cfg.acpIdeMcpPort === "number" &&
    cfg.acpIdeMcpPort > 0 &&
    !hasFlag("--ide-mcp-port")
  ) {
    args.push("--ide-mcp-port", String(cfg.acpIdeMcpPort));
  }
  if (cfg.acpLogFile && cfg.acpLogFile.trim() && !hasFlag("--log-file")) {
    args.push("--log-file", cfg.acpLogFile.trim());
  }
  if (cfg.acpRemoteAgent && !hasFlag("--remote-agent")) {
    args.push("--remote-agent");
  }

  return [...args, ...cliExtraArgs];
}

export function describeEffectiveAcpCommand(
  cfg: Partial<AgyTuiConfig>,
  cliExtraArgs: readonly string[] = [],
): string {
  const effective = buildAcpArgsFromConfig(cfg, cliExtraArgs);
  return effective.length > 0 ? `agy acp ${effective.join(" ")}` : "agy acp";
}

export const AEOLUS_DIR = getAeolusDir();
export const AEOLUS_THEMES_DIR = join(AEOLUS_DIR, "themes");
export const AEOLUS_CONFIG_PATH = join(AEOLUS_DIR, "config.json");

export const DEFAULT_TUI_CONFIG: AgyTuiConfig = {
  theme: "neon-10",
  autoThemeByModel: true,
  eikonPreset: "braille",
  pinnedEikonId: null,
  showSidebar: true,
  showThoughtCloud: true,
  soundEnabled: false,
};

export function loadTuiConfig(configPath = AEOLUS_CONFIG_PATH): AgyTuiConfig {
  try {
    if (!existsSync(configPath)) return { ...DEFAULT_TUI_CONFIG };
    const parsed = JSON.parse(readFileSync(configPath, "utf8")) as Partial<AgyTuiConfig>;
    return {
      ...DEFAULT_TUI_CONFIG,
      ...parsed,
    };
  } catch {
    return { ...DEFAULT_TUI_CONFIG };
  }
}

export function saveTuiConfig(
  patch: Partial<AgyTuiConfig>,
  configPath = AEOLUS_CONFIG_PATH,
): AgyTuiConfig {
  const next = { ...loadTuiConfig(configPath), ...patch };
  try {
    mkdirSync(dirname(configPath), { recursive: true });
    const tmp = `${configPath}.tmp.${process.pid}.${Date.now()}`;
    writeFileSync(tmp, JSON.stringify(next, null, 2) + "\n", "utf8");
    renameSync(tmp, configPath);
  } catch {
    // non-fatal if read-only
  }
  return next;
}

function parseFrontmatter(content: string): Record<string, string> {
  const m = content.match(/^---\s*\n([\s\S]*?)\n---/);
  if (!m) return {};
  const result: Record<string, string> = {};
  let currentKey = "";
  for (const rawLine of m[1].split("\n")) {
    const kv = rawLine.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
    if (kv) {
      currentKey = kv[1].trim();
      const val = kv[2].trim();
      if (val && val !== ">-" && val !== ">" && val !== "|") {
        result[currentKey] = val.replace(/^["']|["']$/g, "");
      } else {
        result[currentKey] = "";
      }
    } else if (currentKey && /^\s+/.test(rawLine)) {
      result[currentKey] = (result[currentKey] ? result[currentKey] + " " : "") + rawLine.trim();
    }
  }
  return result;
}

function safeReadText(filePath: string): string | null {
  try {
    return readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
}

function safeReadDir(dirPath: string): string[] {
  try {
    return readdirSync(dirPath);
  } catch {
    return [];
  }
}

function discoverSkillsIn(dir: string, scope: "global" | "workspace"): DiscoveredItem[] {
  const items: DiscoveredItem[] = [];
  for (const entry of safeReadDir(dir)) {
    const skillMd = join(dir, entry, "SKILL.md");
    const text = safeReadText(skillMd);
    if (!text) continue;
    const fm = parseFrontmatter(text);
    items.push({
      name: fm.name || entry,
      description: fm.description || "Custom skill",
      scope,
      path: skillMd,
      meta: `/${fm.name || entry}`,
    });
  }
  return items;
}

function discoverAgentsIn(dir: string, scope: "global" | "workspace"): DiscoveredItem[] {
  const items: DiscoveredItem[] = [];
  for (const entry of safeReadDir(dir)) {
    const full = join(dir, entry);
    let mdPath = "";
    try {
      const st = statSync(full);
      if (st.isDirectory()) {
        const candidate = join(full, "agent.md");
        if (existsSync(candidate)) mdPath = candidate;
      } else if (entry.endsWith(".md")) {
        mdPath = full;
      }
    } catch {
      continue;
    }
    if (!mdPath) continue;
    const text = safeReadText(mdPath);
    if (!text) continue;
    const fm = parseFrontmatter(text);
    items.push({
      name: fm.name || entry.replace(/\.md$/, ""),
      description: fm.description || "Custom agent persona",
      scope,
      path: mdPath,
      meta: fm.model ? `model:${fm.model}` : undefined,
    });
  }
  return items;
}

function discoverRules(cwd: string): DiscoveredItem[] {
  const items: DiscoveredItem[] = [];
  const home = homedir();
  const standalone: Array<{ path: string; scope: "global" | "workspace" }> = [
    { path: join(home, ".gemini", "GEMINI.md"), scope: "global" },
    { path: join(home, ".gemini", "AGENTS.md"), scope: "global" },
    { path: join(home, ".gemini", "config", "GEMINI.md"), scope: "global" },
    { path: join(home, ".gemini", "config", "AGENTS.md"), scope: "global" },
    { path: join(cwd, "GEMINI.md"), scope: "workspace" },
    { path: join(cwd, "AGENTS.md"), scope: "workspace" },
  ];
  for (const s of standalone) {
    const text = safeReadText(s.path);
    if (!text) continue;
    const firstHeading =
      text
        .split("\n")
        .find((l) => l.trim().length > 0)
        ?.replace(/^#+\s*/, "")
        .slice(0, 80) || "Always-on rule";
    items.push({
      name: basename(s.path),
      description: firstHeading,
      scope: s.scope,
      path: s.path,
      meta: "always_on",
    });
  }

  for (const dirInfo of [
    { dir: join(home, ".gemini", "config", "rules"), scope: "global" as const },
    { dir: join(cwd, ".agents", "rules"), scope: "workspace" as const },
  ]) {
    for (const file of safeReadDir(dirInfo.dir)) {
      if (!file.endsWith(".md")) continue;
      const p = join(dirInfo.dir, file);
      const text = safeReadText(p);
      if (!text) continue;
      const fm = parseFrontmatter(text);
      items.push({
        name: file.replace(/\.md$/, ""),
        description: fm.description || "Modular rule",
        scope: dirInfo.scope,
        path: p,
        meta: fm.trigger || "rule",
      });
    }
  }
  return items;
}

function discoverHooks(cwd: string): DiscoveredItem[] {
  const items: DiscoveredItem[] = [];
  const sources: Array<{ path: string; scope: "global" | "workspace" }> = [
    { path: join(homedir(), ".gemini", "config", "hooks.json"), scope: "global" },
    { path: join(cwd, ".agents", "hooks.json"), scope: "workspace" },
  ];
  for (const src of sources) {
    const text = safeReadText(src.path);
    if (!text) continue;
    try {
      const parsed = JSON.parse(text) as Record<string, Record<string, unknown>>;
      for (const [name, spec] of Object.entries(parsed)) {
        if (!spec || typeof spec !== "object") continue;
        const enabled = spec.enabled !== false;
        const events = Object.keys(spec).filter((k) => k !== "enabled");
        items.push({
          name,
          description: `Events: ${events.join(", ") || "none"}`,
          scope: src.scope,
          path: src.path,
          meta: enabled ? "enabled" : "disabled",
        });
      }
    } catch {
      // ignore invalid json
    }
  }
  return items;
}

function discoverMcp(cwd: string): DiscoveredItem[] {
  const items: DiscoveredItem[] = [];
  const sources: Array<{ path: string; scope: "global" | "workspace" }> = [
    { path: join(homedir(), ".gemini", "config", "mcp_config.json"), scope: "global" },
    { path: join(cwd, ".agents", "mcp_config.json"), scope: "workspace" },
  ];
  for (const src of sources) {
    const text = safeReadText(src.path);
    if (!text) continue;
    try {
      const parsed = JSON.parse(text) as { mcpServers?: Record<string, Record<string, unknown>> };
      const servers = parsed.mcpServers ?? {};
      for (const [name, cfg] of Object.entries(servers)) {
        const transport = cfg.serverUrl || cfg.url ? "http" : "stdio";
        const target = String(cfg.serverUrl ?? cfg.url ?? cfg.command ?? "");
        items.push({
          name,
          description: target.slice(0, 70) || "MCP server",
          scope: src.scope,
          path: src.path,
          meta: transport,
        });
      }
    } catch {
      // ignore
    }
  }
  return items;
}

export function discoverLocalCustomizations(cwd: string): LocalCustomizations {
  const globalRoot = join(homedir(), ".gemini", "config");
  const wsRoot = join(cwd, ".agents");
  return {
    skills: [
      ...discoverSkillsIn(join(wsRoot, "skills"), "workspace"),
      ...discoverSkillsIn(join(AEOLUS_DIR, "skills"), "global"),
      ...discoverSkillsIn(join(globalRoot, "skills"), "global"),
    ],
    agents: [
      ...discoverAgentsIn(join(wsRoot, "agents"), "workspace"),
      ...discoverAgentsIn(join(globalRoot, "agents"), "global"),
    ],
    rules: discoverRules(cwd),
    hooks: discoverHooks(cwd),
    mcpServers: discoverMcp(cwd),
  };
}

export function readGitBranchFast(startDir: string): string {
  try {
    let cur = resolve(startDir);
    for (let depth = 0; depth < 12; depth++) {
      const gitPath = join(cur, ".git");
      if (existsSync(gitPath)) {
        let headFile = join(gitPath, "HEAD");
        const st = statSync(gitPath);
        if (st.isFile()) {
          const ref = readFileSync(gitPath, "utf8").trim();
          if (ref.startsWith("gitdir:")) {
            const target = ref.slice("gitdir:".length).trim();
            headFile = join(resolve(cur, target), "HEAD");
          }
        }
        const head = readFileSync(headFile, "utf8").trim();
        if (head.startsWith("ref: refs/heads/")) {
          return head.slice("ref: refs/heads/".length);
        }
        if (head.startsWith("ref:")) {
          return head.split("/").pop() || "";
        }
        return head.slice(0, 7);
      }
      const parent = resolve(cur, "..");
      if (parent === cur) break;
      cur = parent;
    }
  } catch {
    // ignore
  }
  return "";
}
