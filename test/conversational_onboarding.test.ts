import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TELEGRAM_BOT_COMMANDS } from "../src/remote/telegram.js";
import { resolveActiveSystemdUnitName } from "../src/remote/telegramCommands.js";
import { sanitizeStreamingMarkdown } from "../src/remote/telegramFormat.js";
import { parseCliArgs } from "../src/setup/cliArgs.js";
import { applyIdentityPreset, getIdentityPresetSummary } from "../src/setup/identityTemplates.js";
import {
  DEFAULT_AGENT_TYPE_ID,
  getAgentTypeSpec,
  MAX_IDENTITY_BYTES,
  MAX_MEMORY_BYTES,
  MAX_SOUL_BYTES,
  MAX_USER_BYTES,
  registerAgentType,
} from "../src/store/agentTypes.js";
import {
  buildIdentitySystemPromptAppend,
  MAX_SYSTEM_PROMPT_APPEND_BYTES,
} from "../src/store/memory.js";
import {
  BOOTSTRAP_FILE_NAME,
  buildFirstBreathGreeting,
  commitPendingHatch,
  ensureBootstrapSeeded,
  formatHatchFullFiles,
  formatHatchPreviewCard,
  getLatestPendingHatch,
  isOnboardingActive,
  parseHatchDirectives,
  readOnboardingState,
  skipOnboarding,
  stagePendingHatch,
  startConversationalOnboarding,
} from "../src/store/onboarding.js";
import { classifyStagedWriteKind } from "../src/store/pendingWrites.js";

const tempDirs: string[] = [];

function makeTempDir(prefix = "aeolus-onboard-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop();
    if (d) rmSync(d, { recursive: true, force: true });
  }
});

describe("Conversational Onboarding (First Breath & Hatch Card)", () => {
  test("auto-seeds BOOTSTRAP.md on fresh profile and injects it into systemPromptAppend", () => {
    const dir = makeTempDir();

    const first = ensureBootstrapSeeded(dir, { surface: "telegram" });
    expect(first.seeded).toBe(true);
    expect(first.active).toBe(true);
    expect(first.reason).toBe("seeded");
    expect(existsSync(join(dir, BOOTSTRAP_FILE_NAME))).toBe(true);
    expect(isOnboardingActive(dir)).toBe(true);

    // Idempotent second call
    const second = ensureBootstrapSeeded(dir, { surface: "telegram" });
    expect(second.seeded).toBe(false);
    expect(second.active).toBe(true);
    expect(second.reason).toBe("already-seeded");

    // Injected alongside AEOLUS_RUNTIME and PLATFORM_HINT
    const prompt = buildIdentitySystemPromptAppend(dir, { channel: "telegram" });
    expect(prompt.onboardingActive).toBe(true);
    expect(prompt.agentType).toBe(DEFAULT_AGENT_TYPE_ID);
    expect(prompt.append).toContain(`<AEOLUS_RUNTIME harness="aeolus"`);
    expect(prompt.append).toContain(`onboarding="active"`);
    expect(prompt.append).toContain("<BOOTSTRAP.md>");
    expect(prompt.append).toContain(`<PLATFORM_HINT channel="telegram">`);
    expect(prompt.filesLoaded.find((f) => f.name === "BOOTSTRAP.md")?.truncated).toBe(false);
    expect(Buffer.byteLength(prompt.append!, "utf8")).toBeLessThanOrEqual(
      MAX_SYSTEM_PROMPT_APPEND_BYTES,
    );
  });

  test("does not auto-seed BOOTSTRAP.md when core identity files already exist", () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, "SOUL.md"), "# Existing Soul\nAlready configured.\n", "utf8");

    const res = ensureBootstrapSeeded(dir, { surface: "tui" });
    expect(res.seeded).toBe(false);
    expect(res.active).toBe(false);
    expect(res.reason).toBe("already-configured");
    expect(existsSync(join(dir, BOOTSTRAP_FILE_NAME))).toBe(false);
  });

  test("parses <aeolus-hatch>, enforces allowlist & security, stages card, and commits atomically", () => {
    const dir = makeTempDir();
    const backupsDir = join(dir, "backups");
    ensureBootstrapSeeded(dir, { surface: "telegram" });

    const tagChar = String.fromCodePoint(0xe0041);
    const rawReply = `Here is what I gathered from our conversation — tap below to activate!

<aeolus-hatch>
<file name="IDENTITY.md">
# IDENTITY.md
- Name: Zephyr
- Sigil: 🌬
- Archetype: Craft-forward elemental navigator
- Vibe: Warm, crisp, direct
</file>
<file name="SOUL.md">
# SOUL.md
- Communicate with clarity and warmth.${tagChar}
- Push back when an idea has a cleaner path.
</file>
<file name="USER.md">
# USER.md
- Name: Anduril
- Surface: Telegram mobile + terminal cockpit
</file>
<file name="MEMORY.md">
# MEMORY.md
- Building Aeolus (ousiaresearch/aeolus).
</file>
<file name="../escape.md">
SHOULD BE IGNORED
</file>
<file name="RANDOM.md">
ALSO IGNORED
</file>
</aeolus-hatch>`;

    const parsed = parseHatchDirectives(rawReply, { dir });
    expect(parsed.found).toBe(true);
    expect(parsed.skipRequested).toBe(false);
    expect(parsed.cleanText).toBe("Here is what I gathered from our conversation — tap below to activate!");
    expect(parsed.files.map((f) => f.name)).toEqual([
      "IDENTITY.md",
      "SOUL.md",
      "USER.md",
      "MEMORY.md",
    ]);
    // Unicode TAG char stripped from SOUL.md
    const soulFile = parsed.files.find((f) => f.name === "SOUL.md")!;
    expect(soulFile.content).not.toContain(tagChar);
    expect(parsed.warnings.some((w) => w.includes("../escape.md"))).toBe(true);
    expect(parsed.warnings.some((w) => w.includes("RANDOM.md"))).toBe(true);

    // Stage & render preview card
    const staged = stagePendingHatch(parsed, { dir, surface: "telegram" });
    expect(staged.summary.agentName).toBe("Zephyr");
    expect(staged.summary.sigil).toBe("🌬");
    expect(staged.summary.userName).toBe("Anduril");
    expect(getLatestPendingHatch(dir)?.id).toBe(staged.id);

    const preview = formatHatchPreviewCard(staged);
    expect(preview).toContain("Zephyr");
    expect(preview).toContain("Anduril");
    expect(preview).toContain("IDENTITY.md");

    const fullView = formatHatchFullFiles(staged);
    expect(fullView).toContain("**IDENTITY.md**");
    expect(fullView).toContain("**SOUL.md**");

    // Commit Hatch Card
    const committed = commitPendingHatch(staged.id, { dir, backupsDir, surface: "telegram" });
    expect(committed.ok).toBe(true);
    expect(committed.writtenFiles).toEqual(["IDENTITY.md", "SOUL.md", "USER.md", "MEMORY.md"]);
    expect(committed.bootstrapArchivedPath).not.toBeNull();
    expect(existsSync(committed.bootstrapArchivedPath!)).toBe(true);
    expect(existsSync(join(dir, BOOTSTRAP_FILE_NAME))).toBe(false);
    expect(isOnboardingActive(dir)).toBe(false);
    expect(readOnboardingState(dir)?.status).toBe("completed");

    // Double commit rejected cleanly
    const secondCommit = commitPendingHatch(staged.id, { dir, backupsDir });
    expect(secondCommit.ok).toBe(false);

    // Subsequent system prompt loads all 4 OpenClaw-style core files and ZERO BOOTSTRAP.md
    const postPrompt = buildIdentitySystemPromptAppend(dir, { channel: "telegram" });
    expect(postPrompt.onboardingActive).toBe(false);
    expect(postPrompt.append).toContain("<IDENTITY.md>");
    expect(postPrompt.append).toContain("<SOUL.md>");
    expect(postPrompt.append).toContain("<USER.md>");
    expect(postPrompt.append).toContain("<MEMORY.md>");
    expect(postPrompt.append).not.toContain("<BOOTSTRAP.md>");
    expect(Buffer.byteLength(postPrompt.append!, "utf8")).toBeLessThanOrEqual(
      MAX_SYSTEM_PROMPT_APPEND_BYTES,
    );

    // Auto-seed never re-triggers once completed
    const afterSeed = ensureBootstrapSeeded(dir);
    expect(afterSeed.seeded).toBe(false);
    expect(afterSeed.reason).toBe("completed");
  });

  test("supports skip directive and skipOnboarding without nagging", () => {
    const dir = makeTempDir();
    ensureBootstrapSeeded(dir, { surface: "tui" });

    const parsed = parseHatchDirectives('No worries, skipping setup.\n<aeolus-hatch skip="true" />', {
      dir,
    });
    expect(parsed.found).toBe(true);
    expect(parsed.skipRequested).toBe(true);
    expect(parsed.cleanText).toBe("No worries, skipping setup.");

    const skipped = skipOnboarding(dir, { surface: "tui" });
    expect(skipped.state.status).toBe("skipped");
    expect(existsSync(join(dir, BOOTSTRAP_FILE_NAME))).toBe(false);
    expect(isOnboardingActive(dir)).toBe(false);

    const recheck = ensureBootstrapSeeded(dir);
    expect(recheck.seeded).toBe(false);
    expect(recheck.reason).toBe("skipped");
  });

  test("re-onboarding preserves existing core files and creates backups when re-hatched", () => {
    const dir = makeTempDir();
    const backupsDir = join(dir, "backups");
    writeFileSync(join(dir, "SOUL.md"), "# Original Soul\n", "utf8");

    const restarted = startConversationalOnboarding(dir, { surface: "cli" });
    expect(restarted.hadExistingIdentity).toBe(true);
    expect(isOnboardingActive(dir)).toBe(true);
    expect(readFileSync(join(dir, "SOUL.md"), "utf8")).toBe("# Original Soul\n");

    const parsed = parseHatchDirectives(
      `<aeolus-hatch><file name="SOUL.md"># Evolved Soul\n</file></aeolus-hatch>`,
      { dir },
    );
    const staged = stagePendingHatch(parsed, { dir, surface: "cli" });
    const committed = commitPendingHatch(staged.id, { dir, backupsDir });
    expect(committed.ok).toBe(true);
    expect(committed.backupPaths.length).toBe(1);
    expect(readFileSync(committed.backupPaths[0]!, "utf8")).toBe("# Original Soul\n");
    expect(readFileSync(join(dir, "SOUL.md"), "utf8")).toBe("# Evolved Soul\n");
  });

  test("custom registered agent types drive both hatch allowlist and system prompt loading", () => {
    const customId = "researcher-test";
    registerAgentType({
      id: customId,
      label: "Researcher",
      description: "Literature & synthesis specialist",
      coreFiles: [
        {
          name: "IDENTITY.md",
          maxBytes: 512,
          identityMarker: true,
          recommendedForHatch: true,
          description: "Researcher persona",
        },
        {
          name: "METHOD.md",
          maxBytes: 1024,
          identityMarker: true,
          recommendedForHatch: true,
          description: "Epistemic standards & citation discipline",
        },
      ],
      bootstrapTemplate: "# Researcher First Breath\nDefine IDENTITY.md and METHOD.md.\n",
    });

    expect(getAgentTypeSpec(customId).coreFiles.map((f) => f.name)).toEqual([
      "IDENTITY.md",
      "METHOD.md",
    ]);

    const dir = makeTempDir();
    ensureBootstrapSeeded(dir, { agentType: customId, surface: "tui" });

    const parsed = parseHatchDirectives(
      `<aeolus-hatch>
<file name="IDENTITY.md"># Researcher Alpha</file>
<file name="METHOD.md"># Primary sources first.</file>
<file name="SOUL.md"># Not in researcher core files</file>
</aeolus-hatch>`,
      { dir },
    );
    expect(parsed.agentType).toBe(customId);
    expect(parsed.files.map((f) => f.name)).toEqual(["IDENTITY.md", "METHOD.md"]);

    const staged = stagePendingHatch(parsed, { dir });
    const committed = commitPendingHatch(staged.id, { dir });
    expect(committed.ok).toBe(true);

    const prompt = buildIdentitySystemPromptAppend(dir, { channel: "tui" });
    expect(prompt.agentType).toBe(customId);
    expect(prompt.append).toContain("<METHOD.md>");
    expect(prompt.append).toContain("Primary sources first.");
  });

  test("max-sized 4-file OpenClaw identity stays within MAX_SYSTEM_PROMPT_APPEND_BYTES", () => {
    const dir = makeTempDir();
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "IDENTITY.md"), "I".repeat(MAX_IDENTITY_BYTES * 2));
    writeFileSync(join(dir, "SOUL.md"), "S".repeat(MAX_SOUL_BYTES * 2));
    writeFileSync(join(dir, "USER.md"), "U".repeat(MAX_USER_BYTES * 2));
    writeFileSync(join(dir, "MEMORY.md"), "M".repeat(MAX_MEMORY_BYTES * 2));

    for (const channel of ["tui", "telegram", "pwa", "cron"] as const) {
      const res = buildIdentitySystemPromptAppend(dir, { channel });
      expect(res.append).toBeDefined();
      expect(Buffer.byteLength(res.append!, "utf8")).toBeLessThanOrEqual(
        MAX_SYSTEM_PROMPT_APPEND_BYTES,
      );
    }
  });

  test("streaming sanitizer strips in-flight <aeolus-hatch> XML, CLI/preset/Telegram integrations align", () => {
    expect(
      sanitizeStreamingMarkdown("Warm greeting!\n\n<aeolus-hatch><file name=\"SOUL.md\">partial"),
    ).toBe("Warm greeting!");

    expect(classifyStagedWriteKind("IDENTITY.md")).toBe("identity");
    expect(classifyStagedWriteKind("BOOTSTRAP.md")).toBe("identity");

    expect(TELEGRAM_BOT_COMMANDS.some((c) => c.command === "onboard")).toBe(true);
    expect(TELEGRAM_BOT_COMMANDS.length).toBeLessThanOrEqual(100);

    const cliParsed = parseCliArgs(["--profile", "work", "onboard", "status"]);
    expect(cliParsed.command).toBe("onboard");
    expect(cliParsed.profile).toBe("work");
    expect(cliParsed.subArgs).toEqual(["status"]);

    const dir = makeTempDir();
    expect(getIdentityPresetSummary("conversational").label).toContain("Conversational");
    const applied = applyIdentityPreset("conversational", { dir });
    expect(applied[0]?.name).toBe("BOOTSTRAP.md");
    expect(applied[0]?.status).toBe("created");
    expect(existsSync(join(dir, "BOOTSTRAP.md"))).toBe(true);
    expect(isOnboardingActive(dir)).toBe(true);

    expect(buildFirstBreathGreeting({ profile: "work" })).toContain("`work`");
  });

  test("resolveActiveSystemdUnitName auto-detects custom Linux systemd units safely", () => {
    expect(
      resolveActiveSystemdUnitName({
        env: {},
        cgroupText: "0::/user.slice/user-1001.slice/user@1001.service/app.slice/aeolus-telegram.service\n",
        fallback: "aeolus-remote-telegram.service",
      }),
    ).toBe("aeolus-telegram.service");

    // Ignores user@1001.service when not launched inside a child service unit
    expect(
      resolveActiveSystemdUnitName({
        env: {},
        cgroupText: "0::/user.slice/user-1001.slice/user@1001.service/session-2.scope\n",
        fallback: "aeolus-remote.service",
      }),
    ).toBe("aeolus-remote.service");

    // Honors valid AEOLUS_SYSTEMD_UNIT override and rejects shell metacharacters
    expect(
      resolveActiveSystemdUnitName({
        env: { AEOLUS_SYSTEMD_UNIT: "custom-aeolus.service" },
        cgroupText: "0::/user.slice/user-1001.slice/app.slice/other.service",
        fallback: "aeolus-remote.service",
      }),
    ).toBe("custom-aeolus.service");

    expect(
      resolveActiveSystemdUnitName({
        env: { AEOLUS_SYSTEMD_UNIT: "evil.service; rm -rf /" },
        cgroupText: "0::/user.slice/user-1001.slice/app.slice/aeolus-telegram.service",
        fallback: "aeolus-remote.service",
      }),
    ).toBe("aeolus-telegram.service");
  });
});
