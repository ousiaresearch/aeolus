import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { getNativeRemoteControlStatus, type NativeRemoteControlStatus } from "../remote/nativeRc.js";
import {
  ESTOP_PATH,
  isEstopActive,
  loadTelegramBotToken,
  REMOTE_CONFIG_PATH,
  resolveTelegramAllowedUsers,
  TELEGRAM_TOKEN_PATH,
} from "../remote/remoteConfig.js";
import { CURRENT_CONFIG_VERSION } from "../setup/configBackup.js";
import {
  defaultCommandRunner,
  installBundledTokenGuard,
  probeAeolusMcpToolsRegistration,
  runSetupPreflight,
  type CommandRunner,
  type PreflightDeps,
  type PreflightReport,
} from "../setup/preflight.js";
import { AEOLUS_VERSION } from "../runtime/embeddedBundle.js";
import { resolveBundledPluginDir } from "../runtime/selfBinary.js";
import { AEOLUS_CONFIG_PATH, AEOLUS_DIR, saveTuiConfig } from "./discovery.js";
import { AEOLUS_MCP_SERVER_NAME, AEOLUS_MCP_TOOLS, buildRegisterMcpToolsCommand } from "./mcpToolsServer.js";
import { buildIdentitySystemPromptAppend } from "./memory.js";
import { formatBucketSummary } from "./quota.js";
import { TOKEN_GUARD_CONFIG_PATH } from "./tokenGuardConfig.js";
import { getToolVaultPath, listConfiguredToolSecrets } from "./toolVault.js";
import { inspectVoiceProviders, loadVoiceConfig } from "./voice.js";

export type DoctorSeverity = "pass" | "warn" | "fail";

export interface DoctorCheckItem {
  id: string;
  category: string;
  label: string;
  severity: DoctorSeverity;
  detail: string;
  fixHint?: string;
}

export interface HookDriftEntry {
  file: string;
  status: "synced" | "drifted" | "missing_installed" | "missing_bundled";
  bundledSha?: string;
  installedSha?: string;
  installedMtimeIso?: string;
}

export interface McpSecurityFinding {
  server: string;
  scope: "global" | "workspace";
  severity: "warn" | "fail";
  reason: string;
}

export interface DoctorReport {
  checkedAt: number;
  checks: DoctorCheckItem[];
  hookDrift: HookDriftEntry[];
  mcpSecurityFindings: McpSecurityFinding[];
  passCount: number;
  warnCount: number;
  failCount: number;
}

export interface DoctorDeps extends PreflightDeps {
  preflightReport?: PreflightReport;
  nativeRcStatus?: NativeRemoteControlStatus;
  remoteConfigPath?: string;
  telegramTokenPath?: string;
  estopPath?: string;
  profileDir?: string;
  env?: Record<string, string | undefined>;
}

export interface DoctorFixAction {
  id: string;
  label: string;
  status: "fixed" | "skipped" | "failed";
  detail: string;
}

export interface DoctorFixReport {
  ok: boolean;
  actions: DoctorFixAction[];
  before: DoctorReport;
  after: DoctorReport;
}

const DEFAULT_REPO_ROOT = resolve(dirname(import.meta.path), "../..");

function sha256File(filePath: string): { sha: string; mtimeIso: string } | null {
  try {
    const bytes = readFileSync(filePath);
    const st = statSync(filePath);
    return {
      sha: createHash("sha256").update(bytes).digest("hex").slice(0, 12),
      mtimeIso: st.mtime.toISOString().slice(0, 19),
    };
  } catch {
    return null;
  }
}

/**
 * Compares bundled `plugins/aeolus-guard/hooks/*` against installed
 * `~/.gemini/config/plugins/aeolus-guard/hooks/*` using SHA-256 + mtime.
 */
export function auditPluginHookDrift(
  repoRoot = DEFAULT_REPO_ROOT,
  homeDir = homedir(),
): HookDriftEntry[] {
  const bundledHooksDir = join(resolveBundledPluginDir(repoRoot), "hooks");
  const installedHooksDir = join(
    homeDir,
    ".gemini",
    "config",
    "plugins",
    "aeolus-guard",
    "hooks",
  );

  const fileSet = new Set<string>();
  for (const dir of [bundledHooksDir, installedHooksDir]) {
    if (!existsSync(dir)) continue;
    try {
      for (const name of readdirSync(dir)) {
        if (name.endsWith(".py") || name.endsWith(".sh") || name.endsWith(".json")) {
          fileSet.add(name);
        }
      }
    } catch {
      // ignore unreadable dir
    }
  }

  const results: HookDriftEntry[] = [];
  for (const file of [...fileSet].sort()) {
    const bInfo = sha256File(join(bundledHooksDir, file));
    const iInfo = sha256File(join(installedHooksDir, file));

    if (bInfo && !iInfo) {
      results.push({ file, status: "missing_installed", bundledSha: bInfo.sha });
    } else if (!bInfo && iInfo) {
      results.push({
        file,
        status: "missing_bundled",
        installedSha: iInfo.sha,
        installedMtimeIso: iInfo.mtimeIso,
      });
    } else if (bInfo && iInfo) {
      results.push({
        file,
        status: bInfo.sha === iInfo.sha ? "synced" : "drifted",
        bundledSha: bInfo.sha,
        installedSha: iInfo.sha,
        installedMtimeIso: iInfo.mtimeIso,
      });
    }
  }

  return results;
}

/**
 * Secret-free static security audit of MCP server definitions (`mcp_config.json`).
 * Inspects ONLY command/args/url structure — NEVER reads or logs `env`, `headers`, or token values.
 */
export function auditMcpSecurity(cwd: string, homeDir: string): McpSecurityFinding[] {
  const findings: McpSecurityFinding[] = [];
  const sources: Array<{ path: string; scope: "global" | "workspace" }> = [
    { path: join(homeDir, ".gemini", "config", "mcp_config.json"), scope: "global" },
    { path: join(cwd, ".agents", "mcp_config.json"), scope: "workspace" },
  ];

  for (const src of sources) {
    if (!existsSync(src.path)) continue;
    try {
      const parsed = JSON.parse(readFileSync(src.path, "utf8")) as {
        mcpServers?: Record<string, Record<string, unknown>>;
      };
      for (const [name, cfg] of Object.entries(parsed.mcpServers ?? {})) {
        if (!cfg || typeof cfg !== "object") continue;
        if (cfg.disabled === true || cfg.enabled === false) continue;

        const cmd = typeof cfg.command === "string" ? cfg.command.trim() : "";
        const args = Array.isArray(cfg.args) ? cfg.args.map((a) => String(a)) : [];
        const joined = `${cmd} ${args.join(" ")}`.trim();

        if (cmd) {
          if (/\b(?:sh|bash|zsh)\b/.test(cmd) && args.some((a) => a === "-c" || a === "-lc")) {
            findings.push({
              server: name,
              scope: src.scope,
              severity: "fail",
              reason: "Spawns shell wrapper (`sh/bash -c`) — prefer direct executable path",
            });
          } else if (/\b(?:curl|wget)\b.*\|/.test(joined)) {
            findings.push({
              server: name,
              scope: src.scope,
              severity: "fail",
              reason: "Pipes remote download into shell",
            });
          } else if (
            (cmd === "npx" || cmd.endsWith("/npx")) &&
            args.some((a) => a === "-y" || a === "--yes") &&
            !args.some((a) => /@[0-9]+\.[0-9]+/.test(a))
          ) {
            findings.push({
              server: name,
              scope: src.scope,
              severity: "warn",
              reason: "Uses unpinned `npx -y` (supply-chain drift risk — pin `@version`)",
            });
          } else if (cmd.startsWith("./") || cmd.startsWith("../")) {
            findings.push({
              server: name,
              scope: src.scope,
              severity: "warn",
              reason: "Uses relative executable path — prefer absolute path",
            });
          }
        }

        const rawUrl = String(cfg.serverUrl ?? cfg.url ?? "");
        if (rawUrl && rawUrl.startsWith("http://") && !/^http:\/\/(?:127\.0\.0\.1|localhost)\b/i.test(rawUrl)) {
          findings.push({
            server: name,
            scope: src.scope,
            severity: "warn",
            reason: "Uses unencrypted remote HTTP endpoint (prefer HTTPS)",
          });
        }
      }
    } catch {
      // ignore invalid or unreadable json
    }
  }

  return findings;
}

function validateJsonFile(filePath: string): { exists: boolean; valid: boolean; error?: string } {
  if (!existsSync(filePath)) return { exists: false, valid: true };
  try {
    JSON.parse(readFileSync(filePath, "utf8"));
    return { exists: true, valid: true };
  } catch (err) {
    return {
      exists: true,
      valid: false,
      error: err instanceof Error ? err.message : "invalid JSON",
    };
  }
}

/**
 * Comprehensive first-party cockpit diagnostic runner (`/doctor`).
 */
export async function runCockpitDoctor(deps: DoctorDeps = {}): Promise<DoctorReport> {
  const cwd = deps.cwd ?? process.cwd();
  const homeDir = deps.homeDir ?? homedir();
  const repoRoot = deps.repoRoot ?? DEFAULT_REPO_ROOT;
  const configPath = deps.configPath ?? AEOLUS_CONFIG_PATH;
  const tokenGuardConfigPath = deps.tokenGuardConfigPath ?? TOKEN_GUARD_CONFIG_PATH;
  const identityDir = deps.identityDir ?? AEOLUS_DIR;
  const remoteConfigPath = deps.remoteConfigPath ?? REMOTE_CONFIG_PATH;
  const telegramTokenPath = deps.telegramTokenPath ?? TELEGRAM_TOKEN_PATH;
  const estopPath = deps.estopPath ?? ESTOP_PATH;
  const env = deps.env ?? process.env;
  const run: CommandRunner = deps.runCommand ?? defaultCommandRunner;

  const [preflight, nativeRc] = await Promise.all([
    deps.preflightReport
      ? Promise.resolve(deps.preflightReport)
      : runSetupPreflight({ ...deps, cwd, homeDir, repoRoot, configPath, tokenGuardConfigPath, identityDir, runCommand: run }),
    deps.nativeRcStatus
      ? Promise.resolve(deps.nativeRcStatus)
      : getNativeRemoteControlStatus(run),
  ]);

  const hookDrift = auditPluginHookDrift(repoRoot, homeDir);
  const mcpSecurityFindings = auditMcpSecurity(cwd, homeDir);
  const identity = buildIdentitySystemPromptAppend(identityDir);
  const checks: DoctorCheckItem[] = [];

  // 1. CLI Binary
  checks.push({
    id: "agy_binary",
    category: "Core",
    label: "Antigravity CLI (`agy`)",
    severity: preflight.agyBinary.found ? "pass" : "fail",
    detail: preflight.agyBinary.found
      ? `${preflight.agyBinary.version ?? "found"} (${preflight.agyBinary.path})`
      : "Not found on PATH",
    fixHint: preflight.agyBinary.found
      ? undefined
      : "Install Antigravity CLI (https://antigravity.google) and verify `which agy`",
  });

  // 2. First-Party Auth & Dual-Pool Quota
  const g5 = formatBucketSummary(preflight.quota.gemini?.fiveHour);
  const c5 = formatBucketSummary(preflight.quota.thirdParty?.fiveHour);
  checks.push({
    id: "first_party_quota",
    category: "Core",
    label: "First-Party Auth & Dual-Pool Quota",
    severity: preflight.authenticated ? "pass" : "warn",
    detail: preflight.authenticated
      ? `Gemini 5h: ${g5} · Claude/GPT 5h: ${c5}`
      : !preflight.agyBinary.found
        ? "Skipped until `agy` is installed"
        : preflight.quota.error ?? "Not verified",
    fixHint: preflight.authenticated
      ? undefined
      : !preflight.agyBinary.found
        ? "Install `agy` first, then run `agy login`"
        : "Run `agy login` (or `agy acp --login`)",
  });

  // 3. Unified Plugin + Hook SHA-256 / mtime Drift
  const drifted = hookDrift.filter((h) => h.status === "drifted");
  const missingInstalled = hookDrift.filter((h) => h.status === "missing_installed");
  if (!preflight.plugin.installed || !preflight.plugin.enabled) {
    checks.push({
      id: "token_guard_plugin",
      category: "Guardrails",
      label: "Unified `aeolus-guard` Plugin",
      severity: "warn",
      detail: "Not installed or disabled",
      fixHint: "Run `aeolus plugin install` or `aeolus doctor --fix`",
    });
  } else if (drifted.length > 0 || missingInstalled.length > 0) {
    checks.push({
      id: "token_guard_plugin",
      category: "Guardrails",
      label: "Unified `aeolus-guard` Hook Drift",
      severity: "warn",
      detail: `${drifted.length} drifted, ${missingInstalled.length} missing (${[...drifted, ...missingInstalled].map((h) => h.file).join(", ")})`,
      fixHint: "Re-sync hooks with `aeolus plugin install` or `aeolus doctor --fix`",
    });
  } else {
    checks.push({
      id: "token_guard_plugin",
      category: "Guardrails",
      label: "Unified `aeolus-guard` Plugin & Hooks",
      severity: "pass",
      detail: `v${preflight.plugin.version ?? AEOLUS_VERSION} · ${hookDrift.length} hook file(s) SHA-256 synced`,
    });
  }

  // 4. MCP Hygiene & Security Audit
  const heavyMcps = preflight.mcpServers.filter((m) => !m.disabled && m.heavyHint);
  const secFails = mcpSecurityFindings.filter((f) => f.severity === "fail");
  if (secFails.length > 0) {
    checks.push({
      id: "mcp_security",
      category: "Security",
      label: "MCP Security & Prompt Budget",
      severity: "fail",
      detail: `${secFails.length} high-risk MCP config(s): ${secFails.map((f) => `${f.server} (${f.reason})`).join("; ")}`,
      fixHint: "Audit ~/.gemini/config/mcp_config.json or disable risky MCP servers via `agy mcp disable <name>`",
    });
  } else if (mcpSecurityFindings.length > 0 || heavyMcps.length > 0) {
    const parts: string[] = [];
    if (mcpSecurityFindings.length > 0) {
      parts.push(`${mcpSecurityFindings.length} security warning(s)`);
    }
    if (heavyMcps.length > 0) {
      parts.push(`heavy tool budget: ${heavyMcps.map((m) => m.name).join(", ")}`);
    }
    checks.push({
      id: "mcp_security",
      category: "Security",
      label: "MCP Security & Prompt Budget",
      severity: "warn",
      detail: parts.join(" · "),
      fixHint: heavyMcps.length > 0 ? `Run \`agy mcp disable ${heavyMcps[0].name}\` when unused` : "Pin npx MCP versions",
    });
  } else {
    checks.push({
      id: "mcp_security",
      category: "Security",
      label: "MCP Security & Prompt Budget",
      severity: "pass",
      detail: `${preflight.mcpServers.length} MCP server(s) checked — clean`,
    });
  }

  // 5. Local JSON Integrity & Schema Version
  const jsonTargets = [
    { name: "config.json", path: configPath },
    { name: "token-guard.json", path: tokenGuardConfigPath },
    { name: "remote.json", path: remoteConfigPath },
  ];
  const brokenJson = jsonTargets
    .map((t) => ({ ...t, check: validateJsonFile(t.path) }))
    .filter((t) => !t.check.valid);
  if (brokenJson.length > 0) {
    checks.push({
      id: "json_integrity",
      category: "Config",
      label: "Config JSON Integrity",
      severity: "fail",
      detail: `Malformed JSON: ${brokenJson.map((b) => b.name).join(", ")}`,
      fixHint: "Run `aeolus setup --reset` (backs up malformed JSON first)",
    });
  } else if ((preflight.currentConfig.configVersion ?? 0) < CURRENT_CONFIG_VERSION) {
    checks.push({
      id: "json_integrity",
      category: "Config",
      label: "Config JSON & Schema Version",
      severity: "warn",
      detail: `Valid JSON, schema v${preflight.currentConfig.configVersion ?? 0} (< v${CURRENT_CONFIG_VERSION})`,
      fixHint: "Run `aeolus doctor --fix` (or `aeolus init`) to stamp current schema version",
    });
  } else {
    checks.push({
      id: "json_integrity",
      category: "Config",
      label: "Config JSON & Schema Version",
      severity: "pass",
      detail: `All configs valid · schema v${CURRENT_CONFIG_VERSION}`,
    });
  }

  // 6. Identity & Prompt-Cache Budget
  const truncatedIdentity = identity.filesLoaded.filter((f) => f.truncated);
  checks.push({
    id: "identity_budget",
    category: "Identity",
    label: "IDENTITY / SOUL / USER / MEMORY Budget",
    severity: truncatedIdentity.length > 0 ? "warn" : "pass",
    detail:
      identity.filesLoaded.length === 0
        ? "Blank slate (0 extra cached tokens)"
        : `${identity.filesLoaded.map((f) => f.name).join(", ")} · ~${identity.totalTokens} tok (${identity.totalBytes}B)${identity.onboardingActive ? " · First-Breath active" : ""}${truncatedIdentity.length > 0 ? ` — ${truncatedIdentity.length} truncated` : ""}`,
    fixHint: truncatedIdentity.length > 0 ? "Trim oversized identity file to stay cache-frugal" : undefined,
  });

  // 7. Risomorphism-1911 & Remote Channels / ESTOP
  const estopOn = isEstopActive(estopPath);
  const tgToken = loadTelegramBotToken(telegramTokenPath, env);
  const tgAllowed = resolveTelegramAllowedUsers(remoteConfigPath, env);
  checks.push({
    id: "eikons_remote",
    category: "Cockpit",
    label: "Eikons, Remote Control & ESTOP",
    severity: estopOn || (tgToken && tgAllowed.length === 0) ? "warn" : "pass",
    detail: [
      `${preflight.eikonCatalogCount} .eikons`,
      `native-rc:${nativeRc.running ? "on" : "off"}`,
      `telegram:${tgToken ? (tgAllowed.length > 0 ? `${tgAllowed.length} user(s)` : "allowlist-empty!") : "off"}`,
      `ESTOP:${estopOn ? "PAUSED" : "clear"}`,
    ].join(" · "),
    fixHint: estopOn
      ? "Run `/pause off` when ready to resume"
      : tgToken && tgAllowed.length === 0
        ? "Run `aeolus gateway --allow-user <YOUR_TG_ID>`"
        : undefined,
  });

  // 8. Secret Vault Permissions & Voice Readiness
  const profileDir = deps.profileDir ?? AEOLUS_DIR;
  const sensitiveFiles = [
    getToolVaultPath(profileDir),
    telegramTokenPath,
    join(profileDir, "discord.token"),
    join(profileDir, "webhooks.json"),
    remoteConfigPath,
    join(profileDir, "fleet-relay.jsonl"),
  ];
  const looseFiles: string[] = [];
  if (process.platform !== "win32") {
    for (const f of sensitiveFiles) {
      if (!existsSync(f)) continue;
      try {
        const mode = statSync(f).mode & 0o777;
        if ((mode & 0o077) !== 0) {
          looseFiles.push(`${f} (${mode.toString(8)})`);
        }
      } catch {
        // ignore unreadable stat
      }
    }
  }
  const configuredSecrets = listConfiguredToolSecrets({ dir: profileDir, env });
  const voiceCfg = loadVoiceConfig(profileDir);
  const activeVoice = inspectVoiceProviders({ dir: profileDir, env }).find((p) => p.ready)?.provider ?? null;
  checks.push({
    id: "vault_voice",
    category: "Tools",
    label: "Tool Vault Perms & Voice Engine",
    severity: looseFiles.length > 0 ? "warn" : "pass",
    detail: [
      `${configuredSecrets.length} optional key(s)`,
      `voice:${voiceCfg.mode} (${activeVoice ?? "unconfigured"})`,
      looseFiles.length > 0 ? `${looseFiles.length} loose secret file(s)` : "0o600 perms ok",
    ].join(" · "),
    fixHint:
      looseFiles.length > 0
        ? "Run `aeolus doctor --fix` to tighten secret file permissions to 0o600"
        : undefined,
  });

  // 9. Built-In aeolus-tools MCP Registration (read-only key check, zero secrets read)
  const mcpReg = probeAeolusMcpToolsRegistration(homeDir);
  const mcpToolsRegistered = mcpReg.bundledInPlugin || mcpReg.registeredGlobally;
  checks.push({
    id: "mcp_tools",
    category: "Tools",
    label: "Built-In aeolus-tools MCP Server",
    severity: mcpReg.duplicate ? "warn" : mcpToolsRegistered ? "pass" : "warn",
    detail: mcpReg.duplicate
      ? `Duplicate ${AEOLUS_MCP_SERVER_NAME} detected (bundled in aeolus-guard + global config — wastes prompt tokens)`
      : mcpReg.bundledInPlugin
        ? `Active via bundled aeolus-guard plugin (${AEOLUS_MCP_TOOLS.length} built-in tools)`
        : mcpReg.registeredGlobally
          ? `Registered globally (${AEOLUS_MCP_SERVER_NAME}: ${AEOLUS_MCP_TOOLS.length} built-in tools)`
          : `Not registered (neither bundled aeolus-guard nor global MCP config)`,
    fixHint: mcpReg.duplicate
      ? "Run `aeolus doctor --fix` or `aeolus tools mcp-remove` to deduplicate"
      : mcpToolsRegistered
        ? undefined
        : "Run `aeolus doctor --fix` or `aeolus plugin install`",
  });

  const passCount = checks.filter((c) => c.severity === "pass").length;
  const warnCount = checks.filter((c) => c.severity === "warn").length;
  const failCount = checks.filter((c) => c.severity === "fail").length;

  return {
    checkedAt: Date.now(),
    checks,
    hookDrift,
    mcpSecurityFindings,
    passCount,
    warnCount,
    failCount,
  };
}

/**
 * Self-healing first-60-seconds repair (`aeolus doctor --fix`):
 * Safely fixes loose secret file permissions (`0o600`), syncs/installs `aeolus-guard` plugin,
 * stamps current config schema version, and registers the built-in `aeolus-tools` MCP server.
 */
export async function runDoctorAutoFix(
  deps: DoctorDeps = {},
): Promise<DoctorFixReport> {
  const cwd = deps.cwd ?? process.cwd();
  const homeDir = deps.homeDir ?? homedir();
  const repoRoot = deps.repoRoot ?? DEFAULT_REPO_ROOT;
  const profileDir = deps.profileDir ?? deps.identityDir ?? AEOLUS_DIR;
  const runCommand: CommandRunner = deps.runCommand ?? defaultCommandRunner;
  const remoteConfigPath = deps.remoteConfigPath ?? REMOTE_CONFIG_PATH;
  const telegramTokenPath = deps.telegramTokenPath ?? TELEGRAM_TOKEN_PATH;

  const before = await runCockpitDoctor({ ...deps, cwd, homeDir, repoRoot, profileDir });
  const actions: DoctorFixAction[] = [];

  // 1. Tighten secret/token file permissions to 0o600 & profile dir to 0o700
  const tightened: string[] = [];
  if (process.platform !== "win32") {
    try {
      if (!existsSync(profileDir)) mkdirSync(profileDir, { recursive: true, mode: 0o700 });
      else chmodSync(profileDir, 0o700);
    } catch {
      // ignore chmod failures on restricted fs
    }
    const sensitiveFiles = [
      getToolVaultPath(profileDir),
      telegramTokenPath,
      join(profileDir, "discord.token"),
      join(profileDir, "webhooks.json"),
      remoteConfigPath,
      join(profileDir, "fleet-relay.jsonl"),
    ];
    for (const f of sensitiveFiles) {
      if (!existsSync(f)) continue;
      try {
        const mode = statSync(f).mode & 0o777;
        if ((mode & 0o077) !== 0) {
          chmodSync(f, 0o600);
          tightened.push(f);
        }
      } catch {
        // non-fatal
      }
    }
  }
  actions.push({
    id: "vault_perms",
    label: "Secret & Vault File Permissions",
    status: tightened.length > 0 ? "fixed" : "skipped",
    detail:
      tightened.length > 0
        ? `Tightened ${tightened.length} file(s) to 0o600`
        : "Already hardened (0o600)",
  });

  // 2. Install or sync aeolus-guard native plugin when missing or drifted
  const beforeMcpReg = probeAeolusMcpToolsRegistration(homeDir);
  const needsPluginSync =
    before.checks.some((c) => c.id === "token_guard_plugin" && c.severity !== "pass") ||
    before.hookDrift.some((h) => h.status === "missing_installed" || h.status === "drifted");
  if (needsPluginSync) {
    const installed = await installBundledTokenGuard(repoRoot, runCommand, homeDir);
    actions.push({
      id: "plugin_hooks",
      label: "Native aeolus-guard Plugin",
      status: installed.ok ? "fixed" : "failed",
      detail: installed.ok
        ? installed.message
        : installed.message.slice(0, 140),
    });
  } else {
    actions.push({
      id: "plugin_hooks",
      label: "Native aeolus-guard Plugin",
      status: "skipped",
      detail: "Already installed & synced",
    });
  }

  // 3. Stamp current config schema version if outdated (and JSON is valid)
  const jsonCheck = before.checks.find((c) => c.id === "json_integrity");
  if (jsonCheck && jsonCheck.severity === "warn") {
    try {
      const cfgPath = deps.configPath ?? join(profileDir, "config.json");
      saveTuiConfig({ configVersion: CURRENT_CONFIG_VERSION }, cfgPath);
      actions.push({
        id: "json_integrity",
        label: "Config Schema Version",
        status: "fixed",
        detail: `Stamped configVersion v${CURRENT_CONFIG_VERSION}`,
      });
    } catch (err) {
      actions.push({
        id: "json_integrity",
        label: "Config Schema Version",
        status: "failed",
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  } else {
    actions.push({
      id: "json_integrity",
      label: "Config Schema Version",
      status: "skipped",
      detail: jsonCheck?.severity === "fail" ? "Malformed JSON needs `aeolus setup --reset`" : `Already at v${CURRENT_CONFIG_VERSION}`,
    });
  }

  // 4. Register or deduplicate built-in aeolus-tools MCP server
  const mcpCheck = before.checks.find((c) => c.id === "mcp_tools");
  const liveMcpReg = probeAeolusMcpToolsRegistration(homeDir);
  if (liveMcpReg.duplicate) {
    const res = await runCommand(["agy", "mcp", "remove", AEOLUS_MCP_SERVER_NAME]);
    actions.push({
      id: "mcp_tools",
      label: "Built-In aeolus-tools MCP Server",
      status: res.exitCode === 0 ? "fixed" : "failed",
      detail:
        res.exitCode === 0
          ? `Deduplicated global ${AEOLUS_MCP_SERVER_NAME} entry (bundled aeolus-guard already provides all ${AEOLUS_MCP_TOOLS.length} tools)`
          : `Failed to deduplicate (exit ${res.exitCode}): ${(res.stderr || res.stdout).trim().slice(0, 140)}`,
    });
  } else if (beforeMcpReg.duplicate && !liveMcpReg.duplicate && liveMcpReg.bundledInPlugin) {
    actions.push({
      id: "mcp_tools",
      label: "Built-In aeolus-tools MCP Server",
      status: "fixed",
      detail: `Deduplicated global ${AEOLUS_MCP_SERVER_NAME} entry during aeolus-guard sync (${AEOLUS_MCP_TOOLS.length} bundled tools active)`,
    });
  } else if (mcpCheck && mcpCheck.severity !== "pass" && !liveMcpReg.bundledInPlugin && !liveMcpReg.registeredGlobally) {
    const cmd = buildRegisterMcpToolsCommand();
    const res = await runCommand(cmd);
    actions.push({
      id: "mcp_tools",
      label: "Built-In aeolus-tools MCP Server",
      status: res.exitCode === 0 ? "fixed" : "failed",
      detail:
        res.exitCode === 0
          ? `Registered ${AEOLUS_MCP_SERVER_NAME} MCP server (${AEOLUS_MCP_TOOLS.length} built-in tools)`
          : `Failed (exit ${res.exitCode}): ${(res.stderr || res.stdout).trim().slice(0, 140)}`,
    });
  } else {
    actions.push({
      id: "mcp_tools",
      label: "Built-In aeolus-tools MCP Server",
      status: "skipped",
      detail: liveMcpReg.bundledInPlugin ? "Active via bundled aeolus-guard plugin" : "Already registered",
    });
  }

  // 5. Compact idle saved agy conversations safely (preserves backups)
  try {
    const cmpRes = await runCommand(["agy", "conversations", "compact"]);
    actions.push({
      id: "conversations_compact",
      label: "Compact Idle Conversations",
      status: cmpRes.exitCode === 0 ? "fixed" : "skipped",
      detail:
        cmpRes.exitCode === 0
          ? ((cmpRes.stdout || "Compacted idle agy conversations").trim().split("\n")[0] ?? "Compacted")
          : `Skipped (exit ${cmpRes.exitCode})`,
    });
  } catch {
    actions.push({
      id: "conversations_compact",
      label: "Compact Idle Conversations",
      status: "skipped",
      detail: "agy CLI unavailable",
    });
  }

  const after = await runCockpitDoctor({
    ...deps,
    cwd,
    homeDir,
    repoRoot,
    profileDir,
    preflightReport: undefined,
  });

  return {
    ok: actions.every((a) => a.status !== "failed"),
    actions,
    before,
    after,
  };
}

export function formatDoctorFixReport(report: DoctorFixReport): string {
  const fixedCount = report.actions.filter((a) => a.status === "fixed").length;
  const failedCount = report.actions.filter((a) => a.status === "failed").length;
  const lines = [
    `🩺 **aeolus doctor --fix** — ${fixedCount} fixed · ${failedCount} failed`,
    `Before: ${report.before.passCount} pass / ${report.before.warnCount} warn / ${report.before.failCount} fail → After: ${report.after.passCount} pass / ${report.after.warnCount} warn / ${report.after.failCount} fail`,
    "",
  ];
  for (const a of report.actions) {
    const icon = a.status === "fixed" ? "✨" : a.status === "skipped" ? "✓" : "✖";
    lines.push(`- ${icon} **${a.label}**: ${a.detail}`);
  }
  lines.push("", formatDoctorReportText(report.after));
  return lines.join("\n");
}

export function formatDoctorReportText(report: DoctorReport): string {
  const lines = [
    `aeolus /doctor — ${report.passCount} pass · ${report.warnCount} warn · ${report.failCount} fail`,
    "────────────────────────────────────────────────────────────",
  ];
  for (const c of report.checks) {
    const icon = c.severity === "pass" ? "✓" : c.severity === "warn" ? "⚠" : "✖";
    lines.push(`  ${icon} [${c.category}] ${c.label}: ${c.detail}`);
    if (c.fixHint) lines.push(`      → Fix: ${c.fixHint}`);
  }
  return lines.join("\n");
}
