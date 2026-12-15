import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  chunkDiscordMessage,
  DISCORD_INTENTS_BASE,
  DISCORD_INTENTS_WITH_CONTENT,
  DiscordGateway,
  evaluateDiscordAccess,
  type DiscordApiFn,
  type DiscordSocketLike,
} from "../src/remote/discord.js";
import { PairingStore } from "../src/remote/pairing.js";
import { isBlockedOutboundSecretPath } from "../src/remote/fileTransfer.js";
import { applyFlowCommand, createFlow, dispatchFlowEvent, readFlowAudit } from "../src/store/flows.js";
import {
  applyQuotaAutopilotCommand,
  evaluateQuotaAutopilot,
  saveQuotaAutopilotConfig,
} from "../src/store/quotaAutopilot.js";
import {
  createMission,
  discardMissionWorktree,
  getMissionWorktreeDiff,
  mergeMissionWorktree,
} from "../src/store/missions.js";
import { parseCliArgs } from "../src/setup/cliArgs.js";
import { buildIdentitySystemPromptAppend, MAX_SYSTEM_PROMPT_APPEND_BYTES } from "../src/store/memory.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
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

function createMockDiscordSocket(): {
  sock: DiscordSocketLike;
  sent: any[];
  emitMessage: (payload: any) => void;
  emitClose: (code: number) => void;
} {
  const listeners = new Map<string, Array<(ev: any) => void>>();
  const sent: any[] = [];
  const sock: DiscordSocketLike = {
    send: (raw: string) => {
      sent.push(JSON.parse(raw));
    },
    close: () => {},
    addEventListener: (type, fn) => {
      const arr = listeners.get(type) ?? [];
      arr.push(fn);
      listeners.set(type, arr);
    },
  };
  return {
    sock,
    sent,
    emitMessage: (payload) => {
      for (const fn of listeners.get("message") ?? []) {
        fn({ data: JSON.stringify(payload) });
      }
    },
    emitClose: (code) => {
      for (const fn of listeners.get("close") ?? []) {
        fn({ code });
      }
    },
  };
}

describe("Wave 3: Native Discord Bridge, Event Flows, Quota Autopilot & Isolated Worktree Missions", () => {
  test("DiscordGateway enforces snowflake access control, 4014 intent fallback, DM-only YOLO, commands & buttons", async () => {
    const dir = makeTempDir("aeolus-discord-");
    const pairing = new PairingStore(join(dir, "pairing"));

    // discord.token blocked from outbound transfer
    expect(isBlockedOutboundSecretPath(join(dir, "discord.token"))).toBe(true);

    // 64-bit snowflake string safety + fail-closed access control
    const bigSnowflake = "1234567890123456789"; // > Number.MAX_SAFE_INTEGER!
    expect(
      evaluateDiscordAccess({
        userId: bigSnowflake,
        isBot: true,
        channelId: "999",
        content: "hi",
        botUserId: "111",
        allowedUsers: [bigSnowflake],
        allowedGuilds: [],
        allowedChannels: [],
        requireMention: true,
        unauthorizedDmBehavior: "ignore",
        isPairedUser: () => false,
      }).allowed,
    ).toBe(false);

    // Guild channel requires allowlist + @mention
    const guildNoMention = evaluateDiscordAccess({
      userId: bigSnowflake,
      guildId: "777000111222333444",
      channelId: "888000111222333444",
      content: "hello everyone",
      botUserId: "555000111222333444",
      allowedUsers: [bigSnowflake],
      allowedGuilds: ["777000111222333444"],
      allowedChannels: [],
      requireMention: true,
      unauthorizedDmBehavior: "ignore",
      isPairedUser: () => false,
    });
    expect(guildNoMention.allowed).toBe(false);

    const guildWithMention = evaluateDiscordAccess({
      userId: bigSnowflake,
      guildId: "777000111222333444",
      channelId: "888000111222333444",
      content: "<@555000111222333444> /status",
      botUserId: "555000111222333444",
      allowedUsers: [bigSnowflake],
      allowedGuilds: ["777000111222333444"],
      allowedChannels: [],
      requireMention: true,
      unauthorizedDmBehavior: "ignore",
      isPairedUser: () => false,
    });
    expect(guildWithMention.allowed).toBe(true);
    if (guildWithMention.allowed) {
      expect(guildWithMention.isPrivate).toBe(false);
      expect(guildWithMention.cleanedText).toBe("/status");
    }

    // Mock Gateway v10 opcodes + 4014 privileged-intent fallback
    const posted: Array<{ path: string; body?: any }> = [];
    const mockApi: DiscordApiFn = (async (method, path, opts) => {
      if (method === "GET" && path === "/users/@me") {
        return { ok: true, status: 200, data: { id: "555000111222333444", username: "aeolus_dc" } };
      }
      if (method === "POST") {
        posted.push({ path, body: opts?.body });
        return { ok: true, status: 200, data: { id: "dm_channel_01" } };
      }
      return { ok: true, status: 200, data: {} };
    }) as DiscordApiFn;

    let yoloState = false;
    const fakeBridge = {
      getOnboardingDir: () => dir,
      getSnapshot: () => ({
        cwd: dir,
        currentModelId: "gemini-2.5-pro",
        yolo: yoloState,
        sessionId: "sess-1",
      }),
      setYolo: (v: boolean) => {
        yoloState = v;
      },
      setPaused: () => {},
      pivotModel: async () => ({ ok: true, message: "Pivoted to Claude" }),
      sendPrompt: async (t: string) => ({ ok: true, assistantText: `Echo: ${t}` }),
    } as any;

    const mockWs = createMockDiscordSocket();
    const gw = new DiscordGateway({
      token: "mock-discord-token-1234567890",
      bridge: fakeBridge,
      allowedUsers: [bigSnowflake],
      allowedGuilds: ["777000111222333444"],
      dir,
      pairingStore: pairing,
      api: mockApi,
      wsFactory: () => mockWs.sock,
    });

    await gw.start();
    expect(gw.getActiveIntents()).toBe(DISCORD_INTENTS_WITH_CONTENT);

    // Send HELLO -> Gateway responds with op: 2 Identify
    await gw.handleGatewayPayload({ op: 10, d: { heartbeat_interval: 45_000 } });
    expect(mockWs.sent.some((m) => m.op === 2 && m.d.intents === DISCORD_INTENTS_WITH_CONTENT)).toBe(true);

    // Simulate 4014 Disallowed Intents close -> auto-falls back to base intents!
    mockWs.emitClose(4014);
    expect(gw.getActiveIntents()).toBe(DISCORD_INTENTS_BASE);

    // DM /yolo works; guild /yolo is refused!
    await gw.handleCommand("dm_chan", "/yolo on", true);
    expect(yoloState).toBe(true);
    await gw.handleCommand("guild_chan", "/yolo off", false);
    expect(yoloState).toBe(true); // unchanged!
    expect(posted.some((p) => String(p.body?.content ?? "").includes("private DM"))).toBe(true);

    // Interactive button callback (quota_pivot)
    const token = gw.registerTestCallback({
      action: "quota_pivot",
      payload: {},
      ownerUserId: bigSnowflake,
      channelId: "dm_chan",
    });
    await gw.handleInteractionCreate({
      type: 3,
      id: "int_1",
      token: "tok_1",
      user: { id: bigSnowflake },
      data: { custom_id: token },
    });
    expect(posted.some((p) => p.path.includes("/interactions/int_1/tok_1/callback"))).toBe(true);
    gw.stop();

    // Chunking respects 1950-char limit & Discord prompt hint fits budget
    expect(chunkDiscordMessage("a ".repeat(1500)).every((c) => c.length <= 1950)).toBe(true);
    const sys = buildIdentitySystemPromptAppend(dir, { channel: "discord" });
    expect(Buffer.byteLength(sys.append ?? "", "utf8")).toBeLessThanOrEqual(MAX_SYSTEM_PROMPT_APPEND_BYTES);
    expect(parseCliArgs(["discord", "install"]).remote.withDiscord).toBe(true);
  });

  test("Event-Driven Flows (/flow) match triggers, interpolate templates, enforce cooldown & ESTOP", async () => {
    const dir = makeTempDir("aeolus-flows-");

    const created = createFlow(
      {
        name: "Prod Alert Flow",
        trigger: "watch_fail",
        match: "prod-api",
        cooldownSec: 300,
        actions: [
          { kind: "notify", arg: "Alert on {{source}}: {{summary}}" },
          { kind: "recall_sync" },
        ],
      },
      dir,
    );
    expect(created.ok).toBe(true);

    const notifications: string[] = [];
    let synced = 0;
    const now = new Date("2026-12-15T15:00:00Z");

    // Blocked by ESTOP
    const estopRes = await dispatchFlowEvent(
      { trigger: "watch_fail", source: "prod-api", summary: "HTTP 503" },
      { dir, estopActive: true, now, executors: { notify: async (m) => { notifications.push(m); } } },
    );
    expect(estopRes.triggered.length).toBe(0);

    // Fires cleanly when active
    const run1 = await dispatchFlowEvent(
      { trigger: "watch_fail", source: "prod-api", summary: "HTTP 503" },
      {
        dir,
        estopActive: false,
        now,
        executors: {
          notify: async (m) => {
            notifications.push(m);
          },
          recallSync: async () => {
            synced++;
            return "ok";
          },
        },
      },
    );
    expect(run1.triggered.length).toBe(1);
    expect(notifications[0]).toContain("prod-api");
    expect(notifications[0]).toContain("HTTP 503");
    expect(synced).toBe(1);

    // Cooldown suppresses immediate duplicate fire
    const run2 = await dispatchFlowEvent(
      { trigger: "watch_fail", source: "prod-api", summary: "HTTP 503" },
      {
        dir,
        estopActive: false,
        now: new Date("2026-12-15T15:01:00Z"),
        executors: { notify: async (m) => { notifications.push(m); } },
      },
    );
    expect(run2.triggered.length).toBe(0);
    expect(readFlowAudit(dir).length).toBe(1);

    expect(applyFlowCommand("list", { dir }).message).toContain("Prod Alert Flow");
    expect(applyFlowCommand("add test-fl on mission_done -> notify Done {{source}}", { dir }).ok).toBe(true);
  });

  test("Smart Quota Autopilot enforces background reserve floor and suggests pool pivot", () => {
    const dir = makeTempDir("aeolus-quota-ap-");
    saveQuotaAutopilotConfig({ reserveFloorPct: 15, warnThresholdPct: 30 }, dir);

    const lowGeminiQuota = {
      fetchedAt: Date.now(),
      groups: [],
      gemini: {
        name: "Gemini",
        pool: "gemini" as const,
        buckets: [],
        fiveHour: { id: "g5", name: "5h", window: "5h", remainingFraction: 0.1, remainingPct: 10 },
      },
      thirdParty: {
        name: "Claude/GPT",
        pool: "third_party" as const,
        buckets: [],
        fiveHour: { id: "c5", name: "5h", window: "5h", remainingFraction: 0.88, remainingPct: 88 },
      },
    };

    const decision = evaluateQuotaAutopilot({
      quota: lowGeminiQuota,
      currentModelId: "gemini-2.5-pro",
      models: [
        { modelId: "gemini-2.5-pro", name: "Gemini 2.5 Pro" },
        { modelId: "claude-sonnet-4", name: "Claude Sonnet 4" },
      ],
      dir,
    });
    expect(decision.allowBackground).toBe(false);
    expect(decision.belowFloor).toBe(true);
    expect(decision.pivotSuggestion?.targetModel.modelId).toBe("claude-sonnet-4");

    expect(applyQuotaAutopilotCommand("floor 20", { dir }).ok).toBe(true);
    expect(applyQuotaAutopilotCommand("status", { dir }).message).toContain("20%");
  });

  test("Isolated Worktree Missions create branch, show diff, and cleanly merge or discard", () => {
    const dir = makeTempDir("aeolus-wt-prof-");
    const repo = makeTempDir("aeolus-wt-repo-");

    // Init temp git repo
    spawnSync("git", ["init", "-b", "main"], { cwd: repo });
    spawnSync("git", ["config", "user.email", "test@aeolus.local"], { cwd: repo });
    spawnSync("git", ["config", "user.name", "Aeolus Test"], { cwd: repo });
    writeFileSync(join(repo, "README.md"), "Hello\n");
    spawnSync("git", ["add", "."], { cwd: repo });
    spawnSync("git", ["commit", "-m", "initial"], { cwd: repo });

    // Create worktree mission -> edits inside isolated worktree -> live repo stays untouched
    const m1 = createMission({ goal: "Add feature file in worktree", cwd: repo, worktree: true }, { dir });
    expect(m1.ok).toBe(true);
    if (!m1.ok) return;
    expect(m1.mission.worktreePath).toBeTruthy();
    expect(m1.mission.worktreeBranch).toContain("agy/mission-");

    writeFileSync(join(m1.mission.worktreePath!, "feature.txt"), "built autonomously\n");
    expect(existsSync(join(repo, "feature.txt"))).toBe(false); // live repo untouched!

    const diff = getMissionWorktreeDiff(m1.mission.id, dir);
    expect(diff.ok).toBe(true);

    // Merge brings feature.txt cleanly into main repo & cleans up worktree
    const merged = mergeMissionWorktree(m1.mission.id, dir);
    expect(merged.ok).toBe(true);
    expect(existsSync(join(repo, "feature.txt"))).toBe(true);
    expect(readFileSync(join(repo, "feature.txt"), "utf8")).toContain("built autonomously");

    // Second worktree mission -> discard leaves live repo untouched
    const m2 = createMission({ goal: "Experimental discard test", cwd: repo, worktree: true }, { dir });
    expect(m2.ok).toBe(true);
    if (!m2.ok) return;
    writeFileSync(join(m2.mission.worktreePath!, "junk.txt"), "discard me\n");
    const disc = discardMissionWorktree(m2.mission.id, dir);
    expect(disc.ok).toBe(true);
    expect(existsSync(join(repo, "junk.txt"))).toBe(false);
  });
});
