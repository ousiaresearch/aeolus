import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  buildAgyPermissionRules,
  buildEphemeralAgySettings,
  syncAeolusPolicyToAgySettings,
} from "../src/store/agySandboxSync.js";
import { buildAcpArgsFromConfig } from "../src/store/discovery.js";
import { importExternalAgyPlugins, parseInitWizardArgs } from "../src/setup/initWizard.js";
import { parseCliArgs } from "../src/setup/cliArgs.js";

const REPO_ROOT = resolve(import.meta.dir, "..");
const PLUGIN_DIR = join(REPO_ROOT, "plugins", "aeolus-guard");
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("v0.2.0-rc2 Wave 2: Full Hook Lifecycle, Bundled Plugin Ecosystem & OS Sandbox Sync", () => {
  test("Pillar 4: SessionStart, PostInvocation, and PreToolUse security_guard all exit 0 with canonical JSON", () => {
    const dir = makeTempDir("aeolus-hooks-");
    writeFileSync(
      join(dir, "missions.json"),
      JSON.stringify([{ id: "m1", status: "active" }, { id: "m2", status: "waiting_input" }]),
    );
    writeFileSync(join(dir, "reminders.json"), JSON.stringify([{ id: "r1", status: "pending" }]));
    writeFileSync(join(dir, "projects.json"), JSON.stringify({ active: "aeolus", projects: [] }));

    // 1. SessionStart hook
    const startRes = spawnSync("python3", [join(PLUGIN_DIR, "hooks", "session_start_hook.py")], {
      input: JSON.stringify({ hookEventName: "SessionStart", conversationId: "c1" }),
      env: { ...process.env, AEOLUS_HOME: dir },
      encoding: "utf8",
    });
    expect(startRes.status).toBe(0);
    const startOut = JSON.parse(startRes.stdout);
    expect(startOut.additionalContext).toContain("missions=1 active/1 waiting");
    expect(startOut.additionalContext).toContain("reminders=1 pending");
    expect(startOut.additionalContext).toContain("project=aeolus");

    // 2. PostInvocation hook
    const postRes = spawnSync("python3", [join(PLUGIN_DIR, "hooks", "post_invocation_hook.py")], {
      input: JSON.stringify({
        hookEventName: "PostInvocation",
        conversationId: "conv-post-1",
        modelName: "gemini-4-neon-high",
      }),
      env: { ...process.env, AEOLUS_HOME: dir },
      encoding: "utf8",
    });
    expect(postRes.status).toBe(0);
    expect(JSON.parse(postRes.stdout)).toEqual({});
    const logPath = join(dir, "invocation-telemetry.jsonl");
    expect(existsSync(logPath)).toBe(true);
    const entry = JSON.parse(readFileSync(logPath, "utf8").trim());
    expect(entry.modelName).toBe("gemini-4-neon-high");

    // 3. PreToolUse security_guard MUST exit 0 with {"decision":"deny"} (fail-closed)
    const denyRes = spawnSync("python3", [join(PLUGIN_DIR, "hooks", "security_guard.py")], {
      input: JSON.stringify({
        hookEventName: "PreToolUse",
        toolCall: {
          name: "run_command",
          args: { CommandLine: "systemctl --user stop aeolus-telegram.service" },
        },
      }),
      env: { ...process.env, AEOLUS_HOME: dir, AEOLUS_SUPERVISED_DAEMON: "1" },
      encoding: "utf8",
    });
    expect(denyRes.status).toBe(0);
    const denyOut = JSON.parse(denyRes.stdout);
    expect(denyOut.decision).toBe("deny");
  });

  test("Pillar 5: aeolus-guard bundles mcp_config.json, 5 agents, sidecar & init supports --import-plugins", async () => {
    const mcpCfg = JSON.parse(readFileSync(join(PLUGIN_DIR, "mcp_config.json"), "utf8"));
    expect(mcpCfg.mcpServers["aeolus-tools"].command).toBe("aeolus");
    expect(mcpCfg.mcpServers["aeolus-tools"].args).toEqual(["mcp-tools"]);

    for (const agent of ["aeolus-engineer", "aeolus-gamedev", "aeolus-researcher", "aeolus-ops", "aeolus-writer"]) {
      const p = join(PLUGIN_DIR, "agents", `${agent}.md`);
      expect(existsSync(p)).toBe(true);
      expect(readFileSync(p, "utf8")).toContain(`name: ${agent}`);
    }

    const sidecar = JSON.parse(readFileSync(join(PLUGIN_DIR, "sidecars", "aeolus-watch", "sidecar.json"), "utf8"));
    expect(sidecar.command).toBe("aeolus");
    expect(sidecar.args).toEqual(["watch", "tick"]);

    const hooks = JSON.parse(readFileSync(join(PLUGIN_DIR, "hooks.json"), "utf8"));
    expect(Array.isArray(hooks["aeolus-guard"].SessionStart)).toBe(true);
    expect(Array.isArray(hooks["aeolus-guard"].PostInvocation)).toBe(true);

    const parsed = parseInitWizardArgs(["--yes", "--import-plugins", "claude"]);
    expect(parsed.importPlugins).toBe("claude");
    const imp = await importExternalAgyPlugins("claude", (args) => {
      expect(args).toEqual(["plugin", "import", "claude"]);
      return { ok: true, stdout: "Imported 2 plugins from claude", stderr: "" };
    });
    expect(imp.ok).toBe(true);
    expect(imp.message).toContain("Imported 2");
  });

  test("Pillar 6: OS sandbox permissions sync merges cleanly with backup & ephemeral --settings works", () => {
    const dir = makeTempDir("aeolus-sandbox-");
    const settingsPath = join(dir, "settings.json");
    writeFileSync(settingsPath, JSON.stringify({ agentMode: "auto", permissions: { allow: ["read_url(github.com)"] } }));

    const rules = buildAgyPermissionRules({
      readPaths: [dir],
      writePaths: [dir],
      allowedDomains: ["https://api.github.com/repos", "github.com"],
      deniedCommands: ["rm -rf /"],
    });
    expect(rules.allow).toContain("read_url(api.github.com)");
    expect(rules.allow).toContain("read_url(github.com)");
    expect(rules.deny).toContain("command(rm -rf /)");

    const eph = buildEphemeralAgySettings({ cwd: dir, readOnly: true, allowedDomains: ["antigravity.google"] });
    expect(eph.enableTerminalSandbox).toBe(true);
    expect(eph.agentMode).toBe("plan");

    const dry = syncAeolusPolicyToAgySettings(
      { allowedDomains: ["api.github.com"], deniedCommands: ["rm -rf /"], enableTerminalSandbox: true },
      { settingsPath, dryRun: true },
    );
    expect(dry.dryRun).toBe(true);
    expect(dry.addedAllow).toBe(1);
    expect(dry.addedDeny).toBe(1);
    expect(dry.backupPath).toBeUndefined();

    const real = syncAeolusPolicyToAgySettings(
      { allowedDomains: ["api.github.com"], deniedCommands: ["rm -rf /"], enableTerminalSandbox: true },
      { settingsPath },
    );
    expect(real.ok).toBe(true);
    expect(real.backupPath && existsSync(real.backupPath)).toBe(true);
    const saved = JSON.parse(readFileSync(settingsPath, "utf8"));
    expect(saved.enableTerminalSandbox).toBe(true);
    expect(saved.permissions.allow).toContain("read_url(github.com)");
    expect(saved.permissions.allow).toContain("read_url(api.github.com)");
    expect(saved.permissions.deny).toContain("command(rm -rf /)");

    // ACP config --remote-agent & CLI sandbox/remote mic parsing
    expect(buildAcpArgsFromConfig({ acpRemoteAgent: true })).toContain("--remote-agent");
    expect(parseCliArgs(["sandbox", "--dry-run"]).command).toBe("sandbox");
    expect(parseCliArgs(["remote", "mic", "--check"]).remote.action).toBe("mic");
  });
});
