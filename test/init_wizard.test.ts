import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseCliArgs } from "../src/setup/cliArgs.js";
import {
  parseInitWizardArgs,
  runInitWizard,
  verifyTelegramBotToken,
} from "../src/setup/initWizard.js";
import type { PreflightReport } from "../src/setup/preflight.js";
import { loadRemoteConfig, loadTelegramBotToken } from "../src/remote/remoteConfig.js";
import { getToolSecret } from "../src/store/toolVault.js";
import { loadProjects } from "../src/store/projects.js";
import { getRecallStats } from "../src/store/deepRecall.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeFakePreflight(overrides?: Partial<PreflightReport>): PreflightReport {
  return {
    checkedAt: Date.now(),
    agyBinary: { found: true, path: "/usr/local/bin/agy", version: "agy 0.9.0" },
    quota: { groups: [], fetchedAt: Date.now() },
    authenticated: true,
    plugin: {
      installed: false,
      enabled: false,
      version: null,
      configExists: false,
      bundledDirExists: true,
      source: "none",
    },
    mcpServers: [],
    eikonCatalogCount: 12,
    risoPythonReady: true,
    foreignAgents: [],
    identityFiles: [],
    configExists: false,
    currentConfig: {} as any,
    currentTokenGuard: {} as any,
    ...overrides,
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("45-Second Guided aeolus init Setup Wizard", () => {
  test("parses CLI args and verifies Telegram bot tokens safely", async () => {
    const parsed = parseCliArgs(["init", "--yes", "--pack", "indie-launch", "--skip-telegram"]);
    expect(parsed.command).toBe("init");
    expect(parsed.subArgs).toEqual(["--yes", "--pack", "indie-launch", "--skip-telegram"]);

    const initArgs = parseInitWizardArgs(parsed.subArgs);
    expect(initArgs.nonInteractive).toBe(true);
    expect(initArgs.packId).toBe("indie-launch");
    expect(initArgs.skipTelegram).toBe(true);

    // Format rejection
    const badFmt = await verifyTelegramBotToken("not-a-valid-token");
    expect(badFmt.ok).toBe(false);

    // HTTP 401 rejection
    const badAuth = await verifyTelegramBotToken(
      "123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZ12345",
      (async () => new Response("Unauthorized", { status: 401 })) as unknown as typeof fetch,
    );
    expect(badAuth.ok).toBe(false);

    // Valid getMe response
    const good = await verifyTelegramBotToken(
      "123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZ12345",
      (async () =>
        new Response(
          JSON.stringify({
            ok: true,
            result: { id: 123456789, username: "helios_test_bot", first_name: "Helios" },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        )) as unknown as typeof fetch,
    );
    expect(good.ok).toBe(true);
    if (good.ok) {
      expect(good.bot.username).toBe("helios_test_bot");
      expect(good.bot.firstName).toBe("Helios");
    }
  });

  test("runs full interactive 5-step guided flow without leaking secrets", async () => {
    const dir = makeTempDir("aeolus-init-dir-");
    const work = makeTempDir("aeolus-init-work-");
    writeFileSync(join(work, "package.json"), JSON.stringify({ name: "solar-app" }));
    mkdirSync(join(work, ".aeolus", "memory"), { recursive: true });
    writeFileSync(join(work, ".aeolus", "memory", "MEMORY.md"), "Solar App uses Bun and Godot.\n");

    const tgToken = "987654321:AAAABBBBCCCCDDDDEEEEFFFFGGGG1234";
    const composioKey = "comp_live_supersecretvalue_999999";
    const openaiKey = ["sk", "proj", "supersecretvalue_888888"].join("-");

    const answers = [
      "y", // Install aeolus-guard plugin
      "2", // Pick Starter Pack #2 (indie-launch)
      "y", // Connect Telegram bot
      tgToken, // BotFather token
      "424242", // Numeric Telegram allowlist user ID
      composioKey, // Composio API key
      openaiKey, // Voice TTS OpenAI key
      "y", // Bookmark current project
    ];
    let answerIdx = 0;
    const printed: string[] = [];

    const res = await runInitWizard({
      dir,
      cwd: work,
      io: {
        ask: async () => answers[answerIdx++] ?? "",
        print: (line) => printed.push(line),
      },
      preflightFn: async () => makeFakePreflight(),
      installPluginFn: async () => ({ ok: true, message: "Validated & installed aeolus-guard" }),
      fetchFn: (async () =>
        new Response(
          JSON.stringify({
            ok: true,
            result: { id: 987654321, username: "aeolus_pilot_bot", first_name: "Aeolus Pilot" },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        )) as unknown as typeof fetch,
    });

    expect(res.ok).toBe(true);
    expect(res.exitCode).toBe(0);
    expect(res.pluginInstalled).toBe(true);
    expect(res.appliedPackId).toBe("indie-launch");
    expect(res.telegramConfigured).toBe(true);
    expect(res.telegramBotUsername).toBe("aeolus_pilot_bot");
    expect(res.configuredSecretKeys).toEqual(["COMPOSIO_API_KEY", "OPENAI_API_KEY"]);
    expect(res.bookmarkedProject).toBeTruthy();

    // Verify persisted artifacts & secrets
    expect(loadTelegramBotToken(join(dir, "telegram.token"), {})).toBe(tgToken);
    const remoteCfg = loadRemoteConfig(join(dir, "remote.json"));
    expect(remoteCfg.telegramAllowedUsers).toContain("424242");
    expect(getToolSecret("composio", { dir, fallbackToRoot: false, includeEnv: false })?.value).toBe(composioKey);
    expect(getToolSecret("openai", { dir, fallbackToRoot: false, includeEnv: false })?.value).toBe(openaiKey);
    expect(loadProjects(dir).length).toBe(1);
    expect(getRecallStats(dir).totalItems).toBeGreaterThanOrEqual(1);

    // Raw secrets MUST NOT appear anywhere in terminal output
    const fullOutput = printed.join("\n");
    expect(fullOutput).not.toContain(tgToken);
    expect(fullOutput).not.toContain(composioKey);
    expect(fullOutput).not.toContain(openaiKey);
    expect(fullOutput).toContain("@aeolus_pilot_bot");
    expect(fullOutput).toContain("Aeolus is ready.");
    expect(fullOutput).toContain("Built by Ousia Research");
  });

  test("supports --yes non-interactive bootstrap and --check dry-run mode", async () => {
    const dir = makeTempDir("aeolus-init-yes-");
    const work = makeTempDir("aeolus-init-work2-");
    const printed: string[] = [];

    // --check when agy missing -> exit 1 & writes nothing
    const checkFail = await runInitWizard({
      subArgs: ["--check"],
      dir,
      cwd: work,
      stdinIsTTY: false,
      io: { ask: async () => "", print: (l) => printed.push(l) },
      preflightFn: async () =>
        makeFakePreflight({
          agyBinary: { found: false, path: null, version: null },
          authenticated: false,
        }),
    });
    expect(checkFail.checkOnly).toBe(true);
    expect(checkFail.exitCode).toBe(1);
    expect(existsSync(join(dir, "projects.json"))).toBe(false);

    // --yes --pack code-reviewer --skip-telegram --skip-keys -> clean zero-prompt bootstrap
    const yesRes = await runInitWizard({
      subArgs: ["--yes", "--pack", "code-reviewer", "--skip-telegram", "--skip-keys"],
      dir,
      cwd: work,
      stdinIsTTY: false,
      io: { ask: async () => "", print: (l) => printed.push(l) },
      preflightFn: async () =>
        makeFakePreflight({
          plugin: {
            installed: true,
            enabled: true,
            version: "1.0.0",
            configExists: true,
            bundledDirExists: true,
            source: "filesystem",
          },
        }),
    });
    expect(yesRes.ok).toBe(true);
    expect(yesRes.appliedPackId).toBe("code-reviewer");
    expect(yesRes.telegramConfigured).toBe(false);
    expect(yesRes.bookmarkedProject).toBeTruthy();
    expect(existsSync(join(dir, "agent-types", "code-reviewer.json"))).toBe(true);
  });
});
