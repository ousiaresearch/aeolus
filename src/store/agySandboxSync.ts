/**
 * Native Antigravity OS Sandbox (`settings.json` permissions) Sync & Ephemeral
 * `--settings` Envelope Builder (Pillar 6).
 *
 * Aligns Aeolus's `.aeolus/policy.json` & Guardrails config with `agy 1.5.31`'s
 * native `settings.json` `permissions` (`allow`, `deny`, `ask`) rules so Linux
 * kernel namespaces / macOS `sandbox-exec` / Windows AppContainer automatically
 * enforce approved filesystem mounts (`read_file`/`write_file`) and outbound
 * network domains (`read_url`).
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

export interface AgyPermissionsRules {
  allow: string[];
  deny: string[];
  ask: string[];
}

export interface AgySettingsSnapshot {
  $schema?: string;
  agentMode?: string;
  enableTerminalSandbox?: boolean;
  permissions?: Partial<AgyPermissionsRules>;
  [key: string]: unknown;
}

export interface AeolusPolicySyncInput {
  readPaths?: string[];
  writePaths?: string[];
  allowedDomains?: string[];
  allowedCommands?: string[];
  deniedCommands?: string[];
  askCommands?: string[];
  enableTerminalSandbox?: boolean;
}

export function getDefaultAgySettingsPath(home = homedir()): string {
  return join(home, ".gemini", "antigravity-cli", "settings.json");
}

function dedupeStrings(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

/**
 * Translates high-level Aeolus sandbox/policy rules into `agy 1.5.31` canonical
 * `permissions` entries (`read_file(...)`, `write_file(...)`, `read_url(...)`, `command(...)`).
 */
export function buildAgyPermissionRules(input: AeolusPolicySyncInput): AgyPermissionsRules {
  const allow: string[] = [];
  const deny: string[] = [];
  const ask: string[] = [];

  for (const p of input.readPaths ?? []) {
    const clean = p.trim();
    if (!clean || clean.includes("\n") || clean.includes("\0")) continue;
    allow.push(`read_file(${clean === "*" ? "*" : resolve(clean)})`);
  }
  for (const p of input.writePaths ?? []) {
    const clean = p.trim();
    if (!clean || clean.includes("\n") || clean.includes("\0")) continue;
    allow.push(`write_file(${clean === "*" ? "*" : resolve(clean)})`);
  }
  for (const domain of input.allowedDomains ?? []) {
    const clean = domain
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/\/.*$/, "");
    if (!clean || !/^[a-z0-9.*-]+(?::\d{1,5})?$/.test(clean)) continue;
    allow.push(`read_url(${clean})`);
  }
  for (const cmd of input.allowedCommands ?? []) {
    const clean = cmd.trim();
    if (!clean || clean.includes("\n") || clean.includes("\0")) continue;
    allow.push(clean.startsWith("command(") ? clean : `command(${clean})`);
  }
  for (const cmd of input.deniedCommands ?? []) {
    const clean = cmd.trim();
    if (!clean || clean.includes("\n") || clean.includes("\0")) continue;
    deny.push(clean.startsWith("command(") ? clean : `command(${clean})`);
  }
  for (const cmd of input.askCommands ?? []) {
    const clean = cmd.trim();
    if (!clean || clean.includes("\n") || clean.includes("\0")) continue;
    ask.push(clean.startsWith("command(") ? clean : `command(${clean})`);
  }

  return {
    allow: dedupeStrings(allow),
    deny: dedupeStrings(deny),
    ask: dedupeStrings(ask),
  };
}

/**
 * Builds an ephemeral `--settings <json>` object for scoped background runs
 * (missions, watch probes, council turns) without ever mutating global `settings.json`.
 */
export function buildEphemeralAgySettings(opts: {
  cwd?: string;
  readOnly?: boolean;
  sandbox?: boolean;
  allowedDomains?: string[];
  extraDenyCommands?: string[];
}): Record<string, unknown> {
  const sandbox = opts.sandbox ?? true;
  const rules = buildAgyPermissionRules({
    readPaths: opts.cwd ? [opts.cwd] : undefined,
    writePaths: !opts.readOnly && opts.cwd ? [opts.cwd] : undefined,
    allowedDomains: opts.allowedDomains,
    deniedCommands: [
      "rm -rf /",
      "git push --force",
      ...(opts.extraDenyCommands ?? []),
    ],
  });
  const settings: Record<string, unknown> = {
    enableTerminalSandbox: sandbox,
    permissions: rules,
  };
  if (opts.readOnly) {
    settings.agentMode = "plan";
  }
  return settings;
}

export function loadAgySettings(settingsPath = getDefaultAgySettingsPath()): AgySettingsSnapshot {
  if (!existsSync(settingsPath)) return {};
  try {
    const parsed = JSON.parse(readFileSync(settingsPath, "utf8"));
    return parsed && typeof parsed === "object" ? (parsed as AgySettingsSnapshot) : {};
  } catch {
    return {};
  }
}

export interface SyncAgySettingsResult {
  ok: boolean;
  settingsPath: string;
  backupPath?: string;
  addedAllow: number;
  addedDeny: number;
  addedAsk: number;
  sandboxEnabled?: boolean;
  dryRun: boolean;
  preview: AgySettingsSnapshot;
}

/**
 * Non-destructively merges Aeolus permission rules into `~/.gemini/antigravity-cli/settings.json`
 * (creating a timestamped backup before writing unless `dryRun: true`).
 */
export function syncAeolusPolicyToAgySettings(
  input: AeolusPolicySyncInput,
  opts: {
    settingsPath?: string;
    dryRun?: boolean;
  } = {},
): SyncAgySettingsResult {
  const settingsPath = opts.settingsPath ?? getDefaultAgySettingsPath();
  const dryRun = Boolean(opts.dryRun);
  const current = loadAgySettings(settingsPath);
  const incoming = buildAgyPermissionRules(input);

  const curPerm = current.permissions ?? {};
  const prevAllow = Array.isArray(curPerm.allow) ? curPerm.allow.map(String) : [];
  const prevDeny = Array.isArray(curPerm.deny) ? curPerm.deny.map(String) : [];
  const prevAsk = Array.isArray(curPerm.ask) ? curPerm.ask.map(String) : [];

  const nextAllow = dedupeStrings([...prevAllow, ...incoming.allow]);
  const nextDeny = dedupeStrings([...prevDeny, ...incoming.deny]);
  const nextAsk = dedupeStrings([...prevAsk, ...incoming.ask]);

  const merged: AgySettingsSnapshot = {
    $schema: current.$schema ?? "https://antigravity.google/schemas/v1/settings.json",
    ...current,
    ...(input.enableTerminalSandbox !== undefined
      ? { enableTerminalSandbox: input.enableTerminalSandbox }
      : {}),
    permissions: {
      allow: nextAllow,
      deny: nextDeny,
      ask: nextAsk,
    },
  };

  let backupPath: string | undefined;
  if (!dryRun) {
    mkdirSync(dirname(settingsPath), { recursive: true });
    if (existsSync(settingsPath)) {
      backupPath = `${settingsPath}.pre-aeolus-${Date.now()}.bak`;
      writeFileSync(backupPath, readFileSync(settingsPath, "utf8"), { encoding: "utf8", mode: 0o600 });
    }
    writeFileSync(settingsPath, JSON.stringify(merged, null, 2) + "\n", {
      encoding: "utf8",
      mode: 0o600,
    });
  }

  return {
    ok: true,
    settingsPath,
    backupPath,
    addedAllow: nextAllow.length - prevAllow.length,
    addedDeny: nextDeny.length - prevDeny.length,
    addedAsk: nextAsk.length - prevAsk.length,
    sandboxEnabled: merged.enableTerminalSandbox,
    dryRun,
    preview: merged,
  };
}
