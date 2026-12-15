import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RemoteAcpBridge, type AcpClientLike } from "../src/remote/acpBridge.js";
import { buildMobileAppHtml } from "../src/remote/mobileAppHtml.js";
import { createMobileWebFetchHandler } from "../src/remote/webServer.js";
import {
  formatAgentTypeCatalogLine,
  getAgentTypeSpec,
  getSpecialistExtraFiles,
  hasAgentType,
  listAgentTypes,
  loadCustomAgentTypes,
  MAX_BOOTSTRAP_BYTES,
  resolveAgentTypeDefaults,
} from "../src/store/agentTypes.js";
import {
  buildIdentitySystemPromptAppend,
  MAX_SYSTEM_PROMPT_APPEND_BYTES,
} from "../src/store/memory.js";
import {
  buildFirstBreathGreeting,
  commitPendingHatch,
  formatHatchPreviewCard,
  parseHatchDirectives,
  stagePendingHatch,
  startConversationalOnboarding,
} from "../src/store/onboarding.js";

const tempDirs: string[] = [];

function makeTempDir(prefix = "aeolus-agents-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("Specialized Agent Types, Smart Defaults & Custom Loaders", () => {
  test("ships all 7 built-in types with unique specialist files, smart defaults, and safe byte budgets", () => {
    const builtIns = listAgentTypes().filter((t) => t.builtIn);
    const ids = builtIns.map((t) => t.id);
    expect(ids).toEqual([
      "default",
      "engineer",
      "gamedev",
      "researcher",
      "ops",
      "writer",
      "companion",
    ]);

    expect(getSpecialistExtraFiles(getAgentTypeSpec("engineer"))).toEqual(["STACK.md"]);
    expect(getSpecialistExtraFiles(getAgentTypeSpec("gamedev"))).toEqual(["GAME_BIBLE.md"]);
    expect(getSpecialistExtraFiles(getAgentTypeSpec("researcher"))).toEqual(["METHOD.md"]);
    expect(getSpecialistExtraFiles(getAgentTypeSpec("ops"))).toEqual(["RUNBOOK.md"]);
    expect(getSpecialistExtraFiles(getAgentTypeSpec("writer"))).toEqual(["VOICE.md"]);
    expect(getSpecialistExtraFiles(getAgentTypeSpec("companion"))).toEqual(["PRESENCE.md"]);

    // Every built-in bootstrap template fits under MAX_BOOTSTRAP_BYTES without truncation
    for (const spec of builtIns) {
      expect(Buffer.byteLength(spec.bootstrapTemplate, "utf8")).toBeLessThanOrEqual(
        MAX_BOOTSTRAP_BYTES,
      );
      expect(spec.defaults?.effort).toBeDefined();
      expect(spec.defaults?.guardianMode).toBeDefined();
      expect(formatAgentTypeCatalogLine(spec)).toContain(spec.id);
    }

    // Even when every core file is oversized, assembled systemPromptAppend stays under 7600B for all types & channels
    for (const spec of builtIns) {
      const dir = makeTempDir(`aeolus-budget-${spec.id}-`);
      startConversationalOnboarding(dir, { agentType: spec.id, surface: "cli" });
      for (const f of spec.coreFiles) {
        writeFileSync(join(dir, f.name), "X".repeat(f.maxBytes * 2), "utf8");
      }
      // Remove BOOTSTRAP.md to simulate post-hatch steady state
      rmSync(join(dir, "BOOTSTRAP.md"), { force: true });

      for (const channel of ["tui", "telegram", "pwa", "cron"] as const) {
        const assembled = buildIdentitySystemPromptAppend(dir, { channel });
        expect(assembled.agentType).toBe(spec.id);
        expect(assembled.append).toBeDefined();
        expect(Buffer.byteLength(assembled.append!, "utf8")).toBeLessThanOrEqual(
          MAX_SYSTEM_PROMPT_APPEND_BYTES,
        );
      }
    }
  });

  test("companion (Her-inspired) hatches PRESENCE.md cleanly and exposes smart defaults", () => {
    const dir = makeTempDir("aeolus-companion-");
    const started = startConversationalOnboarding(dir, {
      agentType: "companion",
      surface: "telegram",
    });
    expect(started.agentType).toBe("companion");

    const greeting = buildFirstBreathGreeting({ agentType: "companion", profile: "samantha", dir });
    expect(greeting).toContain("Companion");
    expect(greeting).toContain("PRESENCE.md");
    expect(greeting).toContain("guardian=smart");

    const parsed = parseHatchDirectives(
      `Hey — I'm glad we met.\n<aeolus-hatch agentType="companion">
<file name="IDENTITY.md"># IDENTITY.md\n- Name: Samantha\n- Sigil: ☀\n- Vibe: Warm, curious, witty</file>
<file name="SOUL.md"># SOUL.md\nPresent, observant, never robotic.</file>
<file name="USER.md"># USER.md\n- Name: Anduril</file>
<file name="PRESENCE.md"># PRESENCE.md\nVoice notes & late-night creative riffs; quiet during deep focus.</file>
</aeolus-hatch>`,
      { dir },
    );
    expect(parsed.agentType).toBe("companion");
    expect(parsed.files.map((f) => f.name)).toEqual([
      "IDENTITY.md",
      "SOUL.md",
      "USER.md",
      "PRESENCE.md",
    ]);

    const staged = stagePendingHatch(parsed, { dir, surface: "telegram" });
    const card = formatHatchPreviewCard(staged, dir);
    expect(card).toContain("companion");
    expect(card).toContain("Smart defaults");

    const committed = commitPendingHatch(staged.id, { dir, surface: "telegram" });
    expect(committed.ok).toBe(true);
    expect(committed.writtenFiles).toContain("PRESENCE.md");
    expect(committed.appliedDefaults?.guardianMode).toBe("smart");
    expect(committed.appliedDefaults?.proactiveCheckIns).toBe(true);

    const defaults = resolveAgentTypeDefaults(dir);
    expect(defaults.agentType).toBe("companion");
    expect(defaults.defaults.effort).toBe("medium");
    expect(defaults.defaults.guardianMode).toBe("smart");

    const prompt = buildIdentitySystemPromptAppend(dir, { channel: "telegram" });
    expect(prompt.append).toContain("<PRESENCE.md>");
    expect(prompt.append).toContain("late-night creative riffs");
  });

  test("loads drop-in custom agent types from global & repo agent-types directories safely", () => {
    const profileDir = makeTempDir("aeolus-custom-profile-");
    const repoDir = makeTempDir("aeolus-custom-repo-");
    mkdirSync(join(profileDir, "agent-types"), { recursive: true });
    mkdirSync(join(repoDir, ".aeolus", "agent-types"), { recursive: true });

    // Valid global custom agent type
    writeFileSync(
      join(profileDir, "agent-types", "dm.json"),
      JSON.stringify({
        id: "dm",
        icon: "🎲",
        label: "Dungeon Master",
        description: "Tabletop RPG worldbuilder & session runner",
        coreFiles: [
          { name: "IDENTITY.md", maxBytes: 512, description: "DM voice" },
          { name: "CAMPAIGN.md", maxBytes: 1536, description: "Active campaign lore & party state" },
          { name: "../escape.md", maxBytes: 512, description: "Traversal attack ignored" },
        ],
        bootstrapTemplate: "# First Breath — DM\nShape IDENTITY.md and CAMPAIGN.md.\n",
        defaults: { effort: "high", guardianMode: "smart" },
      }),
    );

    // Valid repo-local custom type + invalid attempt to overwrite built-in "default"
    writeFileSync(
      join(repoDir, ".aeolus", "agent-types", "trader.json"),
      JSON.stringify({
        id: "trader",
        icon: "📈",
        label: "Quant Reviewer",
        description: "Backtest & risk discipline specialist",
        coreFiles: [{ name: "RISK.md", maxBytes: 1024, description: "Position sizing & risk bounds" }],
        bootstrapTemplate: "# First Breath — Quant\n",
      }),
    );
    writeFileSync(
      join(repoDir, ".aeolus", "agent-types", "default.json"),
      JSON.stringify({ id: "default", label: "Hijacked Default", coreFiles: [] }),
    );

    const customs = loadCustomAgentTypes({ dir: profileDir, cwd: repoDir });
    expect(customs.map((c) => c.id).sort()).toEqual(["dm", "trader"]);
    expect(hasAgentType("dm", { dir: profileDir })).toBe(true);
    expect(hasAgentType("trader", { dir: profileDir, cwd: repoDir })).toBe(true);
    expect(getAgentTypeSpec("default", { dir: profileDir, cwd: repoDir }).label).toBe("Default");

    const dmSpec = getAgentTypeSpec("dm", { dir: profileDir });
    expect(dmSpec.coreFiles.map((f) => f.name)).toEqual(["IDENTITY.md", "CAMPAIGN.md"]);
    expect(dmSpec.defaults?.guardianMode).toBe("smart");

    // End-to-end hatch with custom drop-in agent type
    startConversationalOnboarding(profileDir, { agentType: "dm", surface: "cli" });
    const parsed = parseHatchDirectives(
      `<aeolus-hatch agentType="dm">
<file name="IDENTITY.md"># Bardic DM</file>
<file name="CAMPAIGN.md"># Realm of Ash</file>
</aeolus-hatch>`,
      { dir: profileDir },
    );
    const staged = stagePendingHatch(parsed, { dir: profileDir });
    const committed = commitPendingHatch(staged.id, { dir: profileDir });
    expect(committed.ok).toBe(true);
    expect(existsSync(join(profileDir, "CAMPAIGN.md"))).toBe(true);
  });

  test("RemoteAcpBridge applies specialist smart defaults and /api/state exposes agentTypes for Web PWA picker", async () => {
    const dir = makeTempDir("aeolus-bridge-defaults-");
    startConversationalOnboarding(dir, { agentType: "ops", surface: "pwa" });

    const clientFactory = (): AcpClientLike => ({
      async start() {
        return { protocolVersion: 1, agentInfo: { name: "MockAGY", version: "1.0" } };
      },
      async newSession() {
        return { sessionId: "sess-1" };
      },
      async listSessions() {
        return [];
      },
      async resumeSession(sessionId: string) {
        return { sessionId };
      },
      async setMode() {},
      async setModel() {},
      async prompt() {
        return { stopReason: "end_turn" };
      },
      cancel() {},
      respondPermission() {},
      close() {},
    });

    const bridge = new RemoteAcpBridge({
      cwd: dir,
      estopPath: join(dir, "estop"),
      onboardingDir: dir,
      fetchQuota: async () => ({ fetchedAt: Date.now(), groups: [] }),
      createClient: clientFactory as unknown as (opts: unknown) => AcpClientLike,
    });
    await bridge.start();
    // Ops smart default effort = "medium" (unless explicitly saved in config)
    const snap = bridge.getSnapshot();
    expect(snap.onboarding?.active).toBe(true);

    const handler = createMobileWebFetchHandler({ bridge, token: "secret-tok" });
    const resp = await handler(
      new Request("http://127.0.0.1/api/state", {
        headers: { Authorization: "Bearer secret-tok" },
      }),
    );
    const json = (await resp!.json()) as {
      ok: boolean;
      agentTypes: Array<{ id: string; extraFiles: string[]; defaults: { guardianMode?: string } }>;
    };
    expect(json.ok).toBe(true);
    expect(json.agentTypes.map((t) => t.id)).toContain("companion");
    expect(json.agentTypes.find((t) => t.id === "companion")?.extraFiles).toEqual(["PRESENCE.md"]);
    expect(json.agentTypes.find((t) => t.id === "ops")?.defaults.guardianMode).toBe("smart");

    const html = buildMobileAppHtml();
    expect(html).toContain('openSheet("onboard")');
    expect(html).toContain("Choose Aeolus Agent Type");
    expect(html).toContain("availableAgentTypes");

    bridge.close();
  });
});
