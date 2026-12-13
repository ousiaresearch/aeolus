#!/usr/bin/env bun
/**
 * Validates and installs the bundled `agy-token-guard` plugin into Antigravity CLI (`agy`)
 * and initializes default config at `~/.gemini/agy-tui/token-guard.json` if absent.
 */

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

const repoRoot = resolve(dirname(import.meta.path), "..");
const pluginDir = join(repoRoot, "plugins", "agy-token-guard");
const configDir = join(homedir(), ".gemini", "agy-tui");
const configPath = join(configDir, "token-guard.json");

const DEFAULT_CONFIG = {
  enabled: true,
  maxUnboundedReadLines: 220,
  maxExplicitReadSpan: 400,
  smallFileLineThreshold: 260,
  smallFileByteThreshold: 16384,
  softContextPinTokens: 160000,
  hardContextPinTokens: 240000,
  coldCacheIdleSeconds: 270,
  coldCacheCompactMinTokens: 100000,
  injectModelNudgeOnHardPin: true,
};

function run(cmd: string[]): { code: number; stdout: string; stderr: string } {
  const proc = Bun.spawnSync(cmd, { stdout: "pipe", stderr: "pipe" });
  return {
    code: proc.exitCode,
    stdout: new TextDecoder().decode(proc.stdout).trim(),
    stderr: new TextDecoder().decode(proc.stderr).trim(),
  };
}

console.log(`Validating plugin at ${pluginDir}...`);
const val = run(["agy", "plugin", "validate", "--strict", pluginDir]);
if (val.stdout) console.log(val.stdout);
if (val.stderr) console.error(val.stderr);
if (val.code !== 0) {
  console.error(`Plugin validation failed (exit ${val.code}).`);
  process.exit(val.code);
}

console.log("Installing agy-token-guard into Antigravity...");
const inst = run(["agy", "plugin", "install", pluginDir]);
if (inst.stdout) console.log(inst.stdout);
if (inst.stderr) console.error(inst.stderr);
if (inst.code !== 0) {
  console.error(`Plugin install failed (exit ${inst.code}).`);
  process.exit(inst.code);
}

if (!existsSync(configPath)) {
  mkdirSync(configDir, { recursive: true });
  writeFileSync(configPath, JSON.stringify(DEFAULT_CONFIG, null, 2) + "\n", "utf8");
  console.log(`Initialized default config at ${configPath}`);
} else {
  console.log(`Kept existing config at ${configPath}`);
}

const list = run(["agy", "plugin", "list"]);
if (list.stdout) console.log("\nInstalled plugins:\n" + list.stdout);
