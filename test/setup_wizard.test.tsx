import { testRender } from "@opentui/react/test-utils";
import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isModalLayer, resolveActiveFocusLayer } from "../src/keys/focusLayers.js";
import {
  formatNonInteractiveSetupReport,
  isNonInteractiveSetup,
  parseCliArgs,
} from "../src/setup/cliArgs.js";
import {
  backupConfigFile,
  CURRENT_CONFIG_VERSION,
  listBackupsForFile,
  needsFirstRunSetup,
  needsSetupSchemaNudge,
  saveJsonAtomic,
} from "../src/setup/configBackup.js";
import {
  applyIdentityPreset,
  getIdentityPresetSummary,
  inspectIdentityFiles,
} from "../src/setup/identityTemplates.js";
import {
  probeForeignAgents,
  probeMcpServers,
  runSetupPreflight,
  sanitizeMcpTarget,
  type PreflightReport,
} from "../src/setup/preflight.js";
import { SetupWizard } from "../src/setup/SetupWizard.js";
import type { SetupCommitResult } from "../src/setup/wizardLogic.js";
import { DEFAULT_TUI_CONFIG } from "../src/store/discovery.js";
import { parseAgyUsageJson } from "../src/store/quota.js";
import { buildSlashCommandCatalog } from "../src/store/slashCommands.js";
import { DEFAULT_TOKEN_GUARD_CONFIG } from "../src/store/tokenGuardConfig.js";

const tempDirs: string[] = [];

function makeTempDir(prefix = "agy-tui-setup-test-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

const SAMPLE_USAGE_JSON = JSON.stringify({
  status: "SUCCESS",
  command: {
    name: "usage",
    data: {
      groups: [
        {
          name: "Gemini Models",
          buckets: [
            { id: "gemini-weekly", name: "Weekly", window: "weekly", remaining_fraction: 0.91 },
            { id: "gemini-5h", name: "5h", window: "5h", remaining_fraction: 0.84 },
          ],
        },
        {
          name: "Claude and GPT models",
          buckets: [
            { id: "3p-weekly", name: "Weekly", window: "weekly", remaining_fraction: 1 },
            { id: "3p-5h", name: "5h", window: "5h", remaining_fraction: 0.96 },
          ],
        },
      ],
    },
  },
});

function makeMockReport(overrides: Partial<PreflightReport> = {}): PreflightReport {
  return {
    checkedAt: 1_700_000_000_000,
    agyBinary: {
      found: true,
      path: "/usr/local/bin/agy",
      version: "agy 2.0.1",
    },
    quota: parseAgyUsageJson(SAMPLE_USAGE_JSON, 1_700_000_000_000),
    authenticated: true,
    plugin: {
      installed: true,
      enabled: true,
      version: "0.1.0",
      configExists: true,
      bundledDirExists: true,
      source: "cli",
    },
    mcpServers: [
      {
        name: "meshy",
        scope: "global",
        transport: "http",
        target: "https://mcp.meshy.ai/mcp",
        disabled: false,
        heavyHint: "~29 lazy tools — toggle off when not generating 3D assets",
      },
    ],
    eikonCatalogCount: 22,
    risoPythonReady: true,
    foreignAgents: [
      {
        id: "hermes",
        label: "Hermes Agent (~/.hermes)",
        rootDir: "/tmp/mock/.hermes",
        exists: true,
        skillCount: 14,
        sessionCount: 9,
        memoryPresent: true,
      },
      {
        id: "claude",
        label: "Claude Code (~/.claude)",
        rootDir: "/tmp/mock/.claude",
        exists: false,
        skillCount: 0,
        sessionCount: 0,
        memoryPresent: false,
      },
      {
        id: "codex",
        label: "Codex CLI (~/.codex)",
        rootDir: "/tmp/mock/.codex",
        exists: false,
        skillCount: 0,
        sessionCount: 0,
        memoryPresent: false,
      },
    ],
    identityFiles: [
      { name: "SOUL.md", path: "/tmp/SOUL.md", exists: false, bytes: 0, tokens: 0 },
      { name: "USER.md", path: "/tmp/USER.md", exists: false, bytes: 0, tokens: 0 },
      { name: "MEMORY.md", path: "/tmp/MEMORY.md", exists: false, bytes: 0, tokens: 0 },
    ],
    configExists: true,
    currentConfig: { ...DEFAULT_TUI_CONFIG },
    currentTokenGuard: { ...DEFAULT_TOKEN_GUARD_CONFIG },
    ...overrides,
  };
}

describe("Phase 0.5 backup, identity, preflight & CLI arg helpers", () => {
  test("backupConfigFile dedupes byte-identical backups, prunes to last 5, and protects malformed JSON", () => {
    const dir = makeTempDir();
    const cfgPath = join(dir, "config.json");
    const backupsDir = join(dir, "backups");

    // Non-existent file returns null
    expect(backupConfigFile(cfgPath, "pre-setup", backupsDir)).toBeNull();
    expect(needsFirstRunSetup(cfgPath)).toBe(true);

    // Malformed existing file gets backed up before atomic JSON replacement
    writeFileSync(cfgPath, "{ broken json", "utf8");
    expect(needsFirstRunSetup(cfgPath)).toBe(false);

    const firstSave = saveJsonAtomic(cfgPath, { v: 1 }, { backupReason: "pre-setup", backupsDir });
    expect(firstSave.written).toBe(true);
    expect(firstSave.backupPath).not.toBeNull();
    expect(readFileSync(firstSave.backupPath!, "utf8")).toBe("{ broken json");

    // Byte-identical backup does not create a duplicate
    const b1 = backupConfigFile(cfgPath, "pre-setup", backupsDir);
    const b2 = backupConfigFile(cfgPath, "pre-setup", backupsDir);
    expect(b1).toBe(b2);

    // Creating 7 distinct versions prunes backups down to 5
    for (let i = 2; i <= 8; i++) {
      saveJsonAtomic(
        cfgPath,
        { v: i },
        {
          backupReason: "pre-setup",
          backupsDir,
          now: new Date(1_700_000_000_000 + i * 1000),
        },
      );
    }
    const backups = listBackupsForFile("config.json", backupsDir);
    expect(backups.length).toBe(5);
    expect(JSON.parse(readFileSync(cfgPath, "utf8")).v).toBe(8);

    // Schema upgrade nudge logic
    expect(needsSetupSchemaNudge({ ...DEFAULT_TUI_CONFIG }, true)).toBe(true);
    expect(needsSetupSchemaNudge({ ...DEFAULT_TUI_CONFIG }, false)).toBe(false);
    expect(
      needsSetupSchemaNudge(
        {
          ...DEFAULT_TUI_CONFIG,
          setupCompletedAt: "2026-12-13T00:00:00Z",
          configVersion: CURRENT_CONFIG_VERSION,
        },
        true,
      ),
    ).toBe(false);
  });

  test("identityTemplates reports accurate token cost and preserves existing files unless overwrite=true", () => {
    const dir = makeTempDir();
    const backupsDir = join(dir, "backups");

    const ousia = getIdentityPresetSummary("ousia-editorial");
    const minimal = getIdentityPresetSummary("minimal-technical");
    const blank = getIdentityPresetSummary("blank");
    expect(ousia.totalTokens).toBeGreaterThan(minimal.totalTokens);
    expect(minimal.totalTokens).toBeGreaterThan(0);
    expect(blank.totalTokens).toBe(0);

    // Seed custom SOUL.md
    const customSoul = "# My Custom Soul\nKeep me intact.\n";
    writeFileSync(join(dir, "SOUL.md"), customSoul, "utf8");

    // Non-destructive apply keeps SOUL.md, creates USER.md and MEMORY.md
    const res1 = applyIdentityPreset("minimal-technical", { dir, overwrite: false, backupsDir });
    expect(res1.find((r) => r.name === "SOUL.md")?.status).toBe("kept");
    expect(res1.find((r) => r.name === "USER.md")?.status).toBe("created");
    expect(readFileSync(join(dir, "SOUL.md"), "utf8")).toBe(customSoul);

    // Explicit overwrite backs up SOUL.md first and replaces it
    const res2 = applyIdentityPreset("ousia-editorial", { dir, overwrite: true, backupsDir });
    const soulUpdate = res2.find((r) => r.name === "SOUL.md");
    expect(soulUpdate?.status).toBe("updated");
    expect(soulUpdate?.backupPath).not.toBeNull();
    expect(readFileSync(soulUpdate!.backupPath!, "utf8")).toBe(customSoul);

    const inspected = inspectIdentityFiles(dir);
    expect(inspected.every((f) => f.exists && f.tokens > 0)).toBe(true);
  });

  test("preflight enforces strict non-secret boundaries on MCP & foreign agent directories", async () => {
    const fakeHome = makeTempDir("agy-home-");
    const fakeCwd = makeTempDir("agy-cwd-");

    // Populate MCP config WITH secret env & token query param — must NEVER leak!
    mkdirSync(join(fakeHome, ".gemini", "config"), { recursive: true });
    writeFileSync(
      join(fakeHome, ".gemini", "config", "mcp_config.json"),
      JSON.stringify({
        mcpServers: {
          meshy: {
            url: "https://user:SUPER_SECRET_PASS@mcp.meshy.ai/mcp?api_key=TOP_SECRET_KEY",
            headers: { Authorization: "Bearer TOP_SECRET_BEARER" },
            env: { MESHY_API_KEY: "TOP_SECRET_ENV" },
          },
          localTool: {
            command: "/usr/local/bin/my-mcp --secret=SHOULD_NOT_SHOW",
            disabled: true,
          },
        },
      }),
      "utf8",
    );

    const mcps = probeMcpServers(fakeCwd, fakeHome);
    expect(mcps.length).toBe(2);
    const serialized = JSON.stringify(mcps);
    expect(serialized).not.toContain("TOP_SECRET");
    expect(serialized).not.toContain("SUPER_SECRET");
    expect(serialized).not.toContain("SHOULD_NOT_SHOW");
    const meshy = mcps.find((m) => m.name === "meshy");
    expect(meshy?.target).toBe("https://mcp.meshy.ai/mcp");
    expect(meshy?.heavyHint).toContain("29 lazy tools");
    expect(mcps.find((m) => m.name === "localTool")?.disabled).toBe(true);
    expect(sanitizeMcpTarget("npx -y foo --token=abc", "stdio")).toBe("npx");

    // Populate foreign agent dirs including fake .env/auth.json
    mkdirSync(join(fakeHome, ".hermes", "skills", "skill-a"), { recursive: true });
    mkdirSync(join(fakeHome, ".hermes", "sessions"), { recursive: true });
    writeFileSync(join(fakeHome, ".hermes", "sessions", "s1.jsonl"), "{}", "utf8");
    writeFileSync(join(fakeHome, ".hermes", ".env"), "SECRET_KEY=DO_NOT_READ\n", "utf8");
    writeFileSync(join(fakeHome, ".hermes", "MEMORY.md"), "# mem\n", "utf8");

    const foreign = probeForeignAgents(fakeHome);
    const hermes = foreign.find((a) => a.id === "hermes");
    expect(hermes?.exists).toBe(true);
    expect(hermes?.skillCount).toBe(1);
    expect(hermes?.sessionCount).toBe(1);
    expect(hermes?.memoryPresent).toBe(true);
    expect(JSON.stringify(foreign)).not.toContain("DO_NOT_READ");

    // Full injectable preflight run
    const report = await runSetupPreflight({
      cwd: fakeCwd,
      homeDir: fakeHome,
      configPath: join(fakeHome, ".gemini", "agy-tui", "config.json"),
      tokenGuardConfigPath: join(fakeHome, ".gemini", "agy-tui", "token-guard.json"),
      identityDir: join(fakeHome, ".gemini", "agy-tui"),
      discoverEikonCount: () => 22,
      fetchQuota: async () => parseAgyUsageJson(SAMPLE_USAGE_JSON),
      runCommand: async (cmd) => {
        if (cmd[0] === "which") return { exitCode: 0, stdout: "/usr/local/bin/agy", stderr: "" };
        if (cmd[1] === "--version") return { exitCode: 0, stdout: "agy 2.0.1", stderr: "" };
        if (cmd[1] === "plugin") {
          return {
            exitCode: 0,
            stdout: JSON.stringify([{ name: "agy-token-guard", enabled: true, version: "0.1.0" }]),
            stderr: "",
          };
        }
        return { exitCode: 0, stdout: "ok", stderr: "" };
      },
    });
    expect(report.agyBinary.found).toBe(true);
    expect(report.authenticated).toBe(true);
    expect(report.plugin.installed).toBe(true);
    expect(report.eikonCatalogCount).toBe(22);
    expect(report.mcpServers.length).toBe(2);
  });

  test("parses setup CLI subcommands & emits clean non-interactive report without TUI", () => {
    const p1 = parseCliArgs(["setup", "theme", "--reset"]);
    expect(p1.command).toBe("setup");
    expect(p1.setup.section).toBe("theme");
    expect(p1.setup.reset).toBe(true);

    const p2 = parseCliArgs(["setup", "--express", "--non-interactive"]);
    expect(p2.command).toBe("setup");
    expect(p2.setup.mode).toBe("express");
    expect(p2.setup.nonInteractive).toBe(true);

    expect(isNonInteractiveSetup(p1.setup, false, {})).toBe(true);
    expect(isNonInteractiveSetup(p1.setup, true, { AGY_TUI_NONINTERACTIVE: "1" })).toBe(true);
    expect(isNonInteractiveSetup(p1.setup, true, {})).toBe(false);

    const okReport = formatNonInteractiveSetupReport(makeMockReport());
    expect(okReport.exitCode).toBe(0);
    expect(okReport.text).toContain("First-party auth active");
    expect(okReport.text).toContain("agy mcp disable meshy");

    const unauthReport = formatNonInteractiveSetupReport(
      makeMockReport({
        authenticated: false,
        quota: { fetchedAt: 0, groups: [], error: "Not logged in" },
      }),
    );
    expect(unauthReport.exitCode).toBe(1);
    expect(unauthReport.text).toContain("agy acp --login");

    // Slash command & FocusLayer registration
    const slash = buildSlashCommandCatalog([], []);
    expect(slash.some((c) => c.cmd === "/setup")).toBe(true);
    const layer = resolveActiveFocusLayer({
      hasPendingPermission: false,
      activeOverlay: "setup",
      commandPaletteOpen: false,
      activeTab: "chat",
      slashMenuOpen: true,
    });
    expect(layer).toBe("overlay");
    expect(isModalLayer(layer)).toBe(true);
  });
});

describe("Phase 0.5 OpenTUI SetupWizard interactive rendering", () => {
  test("Express flow supports ← back-navigation preserving edits, live theme preview, and atomic Scorecard save", async () => {
    const dir = makeTempDir("agy-wiz-");
    const cfgPath = join(dir, "config.json");
    const tgPath = join(dir, "token-guard.json");
    const backupsDir = join(dir, "backups");
    writeFileSync(cfgPath, JSON.stringify({ ...DEFAULT_TUI_CONFIG, theme: "neon-10" }), "utf8");

    const completedEvents: Array<{ result: SetupCommitResult; action: "launch" | "exit" }> = [];
    const report = makeMockReport();

    const { mockInput, renderOnce, captureCharFrame, renderer } = await testRender(
      <SetupWizard
        cwd={dir}
        variant="standalone"
        mode="first-run"
        initialReport={report}
        disableAnimation
        commitOptions={{
          configPath: cfgPath,
          tokenGuardConfigPath: tgPath,
          identityDir: dir,
          backupsDir,
        }}
        onComplete={(result, action) => {
          completedEvents.push({ result, action });
        }}
        onAbort={() => {}}
      />,
      { width: 116, height: 36 },
    );

    try {
      await renderOnce();
      let frame = captureCharFrame();
      expect(frame).toContain("ANTIGRAVITY SETUP");
      expect(frame).toContain("Express Setup (Recommended)");
      expect(frame).toContain("Full Guided Setup");
      expect(frame).toContain("Minimal / Blank Slate");

      // Enter -> Express track -> Auth step
      mockInput.pressEnter();
      await renderOnce();
      frame = captureCharFrame();
      expect(frame).toContain("First-Party Antigravity CLI");
      expect(frame).toContain("agy 2.0.1");

      // Enter -> Plugin step; arrow down to Strict Token Saver
      mockInput.pressEnter();
      await renderOnce();
      frame = captureCharFrame();
      expect(frame).toContain("agy-token-guard");
      mockInput.pressArrow("down");
      await renderOnce();

      // Enter -> Theme step (live two-column Eikon preview)
      mockInput.pressEnter();
      await renderOnce();
      frame = captureCharFrame();
      expect(frame).toContain("Elemental Theme");
      expect(frame).toContain("Auto-morph by model");
      mockInput.pressArrow("down");
      await renderOnce();

      // Fearless `←` back-navigation back to Plugin step — verifies Strict preset stayed selected
      mockInput.pressArrow("left");
      await renderOnce();
      frame = captureCharFrame();
      expect(frame).toContain("▸ Strict Token Saver");

      // Advance forward through Theme -> Scorecard (triggers atomic save)
      mockInput.pressEnter();
      await renderOnce();
      mockInput.pressEnter();
      await renderOnce();
      await new Promise((r) => setTimeout(r, 20));
      await renderOnce();
      frame = captureCharFrame();
      expect(frame).toContain("Readiness Scorecard");
      expect(frame).toContain("120k / hard 180k");
      expect(frame).toContain("Backup saved");

      // Verify atomic files written on disk
      const savedCfg = JSON.parse(readFileSync(cfgPath, "utf8"));
      const savedTg = JSON.parse(readFileSync(tgPath, "utf8"));
      expect(savedCfg.configVersion).toBe(CURRENT_CONFIG_VERSION);
      expect(typeof savedCfg.setupCompletedAt).toBe("string");
      expect(savedTg.softContextPinTokens).toBe(120000);
      expect(savedTg.hardContextPinTokens).toBe(180000);
      expect(listBackupsForFile("config.json", backupsDir).length).toBe(1);

      // Press Enter on Scorecard to Launch Chat
      mockInput.pressEnter();
      await renderOnce();
      expect(completedEvents.length).toBe(1);
      expect(completedEvents[0]?.action).toBe("launch");
    } finally {
      renderer.destroy();
    }
  });

  test("Direct section jump (mcp) toggles server live and Esc abort never mutates disk config", async () => {
    const dir = makeTempDir("agy-wiz-abort-");
    const cfgPath = join(dir, "config.json");
    const original = JSON.stringify({ ...DEFAULT_TUI_CONFIG, theme: "neon-10" }, null, 2);
    writeFileSync(cfgPath, original, "utf8");

    const toggled: Array<{ name: string; enable: boolean }> = [];
    let aborted = false;

    const { mockInput, renderOnce, captureCharFrame, renderer } = await testRender(
      <SetupWizard
        cwd={dir}
        variant="overlay"
        section="mcp"
        initialReport={makeMockReport()}
        disableAnimation
        commitOptions={{ configPath: cfgPath, backupsDir: join(dir, "backups") }}
        onToggleMcp={async (name, enable) => {
          toggled.push({ name, enable });
          return { ok: true, message: `Disabled MCP server '${name}'` };
        }}
        onComplete={() => {}}
        onAbort={() => {
          aborted = true;
        }}
      />,
      { width: 112, height: 34 },
    );

    try {
      await renderOnce();
      let frame = captureCharFrame();
      expect(frame).toContain("MCP Prompt-Budget Hygiene Audit");
      expect(frame).toContain("meshy");
      expect(frame).toContain("29 lazy tools");

      // Toggle meshy off with Space
      mockInput.pressKey(" ");
      await new Promise((r) => setTimeout(r, 25));
      await renderOnce();
      expect(toggled).toEqual([{ name: "meshy", enable: false }]);
      frame = captureCharFrame();
      expect(frame).toContain("[OFF]");

      // Esc cleanly aborts without writing config.json
      mockInput.pressEscape();
      await new Promise((r) => setTimeout(r, 65));
      await renderOnce();
      expect(aborted).toBe(true);
      expect(readFileSync(cfgPath, "utf8")).toBe(original);
    } finally {
      renderer.destroy();
    }
  });

  test("Dirty Esc triggers confirmation prompt and confirming discard leaves config untouched", async () => {
    const dir = makeTempDir("agy-wiz-dirty-abort-");
    const cfgPath = join(dir, "config.json");
    const original = JSON.stringify({ ...DEFAULT_TUI_CONFIG, theme: "neon-10" }, null, 2);
    writeFileSync(cfgPath, original, "utf8");

    let aborted = false;
    const { mockInput, renderOnce, captureCharFrame, renderer } = await testRender(
      <SetupWizard
        cwd={dir}
        variant="overlay"
        section="theme"
        initialReport={makeMockReport()}
        disableAnimation
        commitOptions={{ configPath: cfgPath, backupsDir: join(dir, "backups") }}
        onComplete={() => {}}
        onAbort={() => {
          aborted = true;
        }}
      />,
      { width: 112, height: 34 },
    );

    try {
      await renderOnce();
      // Modify theme to make draft dirty
      mockInput.pressArrow("down");
      await renderOnce();

      // Press Esc -> shows discard confirmation instead of losing changes immediately
      mockInput.pressEscape();
      await new Promise((r) => setTimeout(r, 65));
      await renderOnce();
      expect(aborted).toBe(false);
      expect(captureCharFrame()).toContain("Discard unsaved setup changes?");

      // Press 'y' -> aborts without writing config.json
      mockInput.pressKey("y");
      await renderOnce();
      expect(aborted).toBe(true);
      expect(readFileSync(cfgPath, "utf8")).toBe(original);
    } finally {
      renderer.destroy();
    }
  });
});
