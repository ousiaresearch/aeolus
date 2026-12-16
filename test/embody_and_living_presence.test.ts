import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  formatSpriteActivityCaption,
  loadSpriteActivityConfig,
  resolveSpriteAsset,
  resolveSpriteAssetWithFallback,
  saveSpriteActivityConfig,
} from "../src/remote/spriteActivity.js";
import { TelegramGateway } from "../src/remote/telegram.js";
import { parseCliArgs } from "../src/setup/cliArgs.js";
import { probeAeolusMcpToolsRegistration } from "../src/setup/preflight.js";
import { runCockpitDoctor, runDoctorAutoFix } from "../src/store/doctor.js";
import {
  buildEmbodyPrompt,
  compileSpriteSheet,
  decodePngRgb,
  encodePngRgb,
  formatEmbodyStatus,
  getEmbodyStatus,
  type RgbImage,
} from "../src/store/embody.js";
import { staticScreenPermission } from "../src/store/guardian.js";
import {
  callAeolusMcpTool,
  installAeolusMcpToolsServer,
  listAeolusMcpTools,
} from "../src/store/mcpToolsServer.js";
import type { FirstPartyQuotaSnapshot } from "../src/store/quota.js";
import { COCKPIT_SLASH_COMMANDS } from "../src/store/slashCommands.js";

function makeTempDir(prefix = "aeolus-embody-test-"): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function makeSynthetic2x2Sheet(colors: Array<[number, number, number]>, tileSize = 32): RgbImage {
  const w = tileSize * 2;
  const h = tileSize * 2;
  const rgb = new Uint8Array(w * h * 3);
  // Fill flat #0E2024 background
  for (let i = 0; i < w * h; i++) {
    rgb[i * 3] = 14;
    rgb[i * 3 + 1] = 32;
    rgb[i * 3 + 2] = 36;
  }
  const quads: Array<[number, number]> = [
    [0, 0],
    [tileSize, 0],
    [0, tileSize],
    [tileSize, tileSize],
  ];
  for (let q = 0; q < 4; q++) {
    const [ox, oy] = quads[q]!;
    const [r, g, b] = colors[q]!;
    // Draw a distinct centered sprite block per quadrant
    for (let y = 6; y < tileSize - 4; y++) {
      for (let x = 10; x < tileSize - 10; x++) {
        const idx = ((oy + y) * w + (ox + x)) * 3;
        rgb[idx] = r;
        rgb[idx + 1] = g;
        rgb[idx + 2] = b;
      }
    }
  }
  return { width: w, height: h, rgb };
}

describe("Guardian file-edit hard-deny scoping", () => {
  test("allows edit_file on workspace source whose comment mentions protected config paths", () => {
    const verdict = staticScreenPermission(
      {
        rpcId: 1,
        sessionId: "s1",
        toolCall: {
          toolCallId: "tc1",
          title: "edit_file",
          kind: "edit",
          rawInput: {
            Path: "/workspace/src/setup/preflight.ts",
            Target: "// old comment",
            Replacement: "// Checks ~/.gemini/config/mcp_config.json for duplicate entries",
          },
        },
        options: [{ optionId: "allow_once", name: "Allow", kind: "allow_once" }],
      },
      { cwd: "/workspace" },
    );
    expect(verdict?.decision).not.toBe("deny");
  });

  test("still hard-denies edit_file directly targeting protected credential paths and shell reads", () => {
    const directEdit = staticScreenPermission({
      rpcId: 2,
      sessionId: "s1",
      toolCall: {
        toolCallId: "tc2",
        title: "edit_file",
        kind: "edit",
        rawInput: {
          Path: "/home/user/.gemini/config/mcp_config.json",
          Target: "{}",
          Replacement: "{\"mcpServers\":{}}",
        },
      },
      options: [{ optionId: "allow_once", name: "Allow", kind: "allow_once" }],
    });
    expect(directEdit?.decision).toBe("deny");

    const shellRead = staticScreenPermission({
      rpcId: 3,
      sessionId: "s1",
      toolCall: {
        toolCallId: "tc3",
        title: "run_command",
        kind: "execute",
        rawInput: { CommandLine: "cat ~/.gemini/config/mcp_config.json" },
      },
      options: [{ optionId: "allow_once", name: "Allow", kind: "allow_once" }],
    });
    expect(shellRead?.decision).toBe("deny");
  });
});

describe("MCP double-load deduplication", () => {
  test("detects duplicate bundled + global aeolus-tools and deduplicates cleanly in doctor --fix", async () => {
    const tmp = makeTempDir("aeolus-mcp-dedupe-");
    try {
      const homeDir = join(tmp, "home");
      const profileDir = join(homeDir, ".gemini", "aeolus");
      const pluginDir = join(homeDir, ".gemini", "config", "plugins", "aeolus-guard");
      const globalMcpPath = join(homeDir, ".gemini", "config", "mcp_config.json");
      mkdirSync(profileDir, { recursive: true });
      mkdirSync(pluginDir, { recursive: true });

      writeFileSync(join(pluginDir, "plugin.json"), JSON.stringify({ name: "aeolus-guard", version: "0.2.1" }));
      writeFileSync(
        join(pluginDir, "mcp_config.json"),
        JSON.stringify({ mcpServers: { "aeolus-tools": { command: "aeolus", args: ["mcp-tools"] } } }),
      );
      writeFileSync(
        globalMcpPath,
        JSON.stringify({ mcpServers: { "aeolus-tools": { command: "aeolus", args: ["mcp-tools"] } } }),
      );

      const probe = probeAeolusMcpToolsRegistration(homeDir);
      expect(probe.bundledInPlugin).toBe(true);
      expect(probe.registeredGlobally).toBe(true);
      expect(probe.duplicate).toBe(true);

      // Skipping duplicate install via installAeolusMcpToolsServer
      const skipRes = await installAeolusMcpToolsServer({ homeDir });
      expect(skipRes.ok).toBe(true);
      expect(skipRes.message).toContain("aeolus-guard");

      const commands: string[][] = [];
      const mockRunner = async (cmd: string[]) => {
        commands.push(cmd);
        if (cmd[0] === "agy" && cmd[1] === "mcp" && cmd[2] === "remove" && cmd[3] === "aeolus-tools") {
          writeFileSync(globalMcpPath, JSON.stringify({ mcpServers: {} }));
        }
        return { exitCode: 0, stdout: "ok", stderr: "" };
      };
      const fetchQuota = async (): Promise<FirstPartyQuotaSnapshot> =>
        ({
          fetchedAt: Date.now(),
          ok: true,
          groups: [],
          gemini: { fiveHour: { usedPercent: 5, resetAt: null }, weekly: null },
          thirdParty: null,
        }) as unknown as FirstPartyQuotaSnapshot;

      const deps = {
        cwd: tmp,
        homeDir,
        profileDir,
        identityDir: profileDir,
        configPath: join(profileDir, "config.json"),
        remoteConfigPath: join(profileDir, "remote.json"),
        telegramTokenPath: join(profileDir, "telegram.token"),
        nativeRcStatus: { running: false, instanceName: null, rawOutput: "" },
        fetchQuota,
        discoverEikonCount: () => 5,
        runCommand: mockRunner,
      };

      const before = await runCockpitDoctor(deps);
      expect(before.checks.find((c) => c.id === "mcp_tools")?.severity).toBe("warn");
      expect(before.checks.find((c) => c.id === "mcp_tools")?.detail).toContain("Duplicate");

      const fixed = await runDoctorAutoFix(deps);
      expect(fixed.actions.find((a) => a.id === "mcp_tools")?.status).toBe("fixed");
      expect(commands.some((c) => c.join(" ") === "agy mcp remove aeolus-tools")).toBe(true);
      expect(fixed.after.checks.find((c) => c.id === "mcp_tools")?.severity).toBe("pass");
      expect(fixed.after.checks.find((c) => c.id === "mcp_tools")?.detail).toContain("bundled aeolus-guard");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("Zero-dep /embody sprite compiler & MCP tool", () => {
  test("compiles 2x2 keyposes + 2x2 in-betweens into 8-frame pure-TS PNG sheet, GIF89a, and manifest.json", async () => {
    const tmp = makeTempDir("aeolus-embody-compile-");
    try {
      const profileDir = join(tmp, "profile");
      const keysPath = join(tmp, "keys.png");
      const inbPath = join(tmp, "inbetweens.png");

      const keysImg = makeSynthetic2x2Sheet([
        [220, 160, 60],
        [60, 200, 220],
        [240, 210, 90],
        [180, 120, 70],
      ]);
      const inbImg = makeSynthetic2x2Sheet([
        [140, 180, 140],
        [150, 205, 160],
        [210, 170, 80],
        [200, 140, 65],
      ]);
      writeFileSync(keysPath, encodePngRgb(keysImg));
      writeFileSync(inbPath, encodePngRgb(inbImg));

      // Force pure-TS path (ffmpegPath: null) to verify zero-external-dep compilation
      const res = compileSpriteSheet({
        state: "listening",
        keysPath,
        inbetweensPath: inbPath,
        profileDir,
        characterName: "Helios",
        sigil: "☀",
        prefix: "helios",
        ffmpegPath: null,
      });

      expect(res.ok).toBe(true);
      expect(res.frames).toBe(8);
      expect(res.tileWidth).toBe(32);
      expect(res.tileHeight).toBe(32);
      expect(res.mp4Path).toBeNull();
      expect(existsSync(res.sheetPath)).toBe(true);
      expect(existsSync(res.gifPath)).toBe(true);
      expect(existsSync(res.manifestPath)).toBe(true);
      expect(statSync(res.manifestPath).mode & 0o777).toBe(0o600);

      // Verify lossless 8x1 PNG sheet dimensions
      const decodedSheet = decodePngRgb(readFileSync(res.sheetPath));
      expect(decodedSheet.width).toBe(32 * 8);
      expect(decodedSheet.height).toBe(32);

      // Verify valid GIF89a header, NETSCAPE2.0 infinite loop, and trailer
      const gifBytes = readFileSync(res.gifPath);
      expect(gifBytes.subarray(0, 6).toString("ascii")).toBe("GIF89a");
      expect(gifBytes.includes(Buffer.from("NETSCAPE2.0", "ascii"))).toBe(true);
      expect(gifBytes[gifBytes.length - 1]).toBe(0x3b);

      // Verify spriteActivity resolves the freshly compiled state immediately
      const resolved = resolveSpriteAsset("listening", { profileDir });
      expect(resolved?.filename).toBe("helios_listening.gif");
      expect(resolved?.mimeType).toBe("image/gif");

      // Verify status & prompt helpers + CLI & slash command wiring
      const status = getEmbodyStatus({ profileDir });
      expect(status.characterName).toBe("Helios");
      expect(status.installedStates.map((s) => s.state)).toContain("listening");
      expect(formatEmbodyStatus(status)).toContain("Embodiment Pack — Helios");
      expect(buildEmbodyPrompt("pixel lantern owl", { profileDir })).toContain("aeolus_embody_compile");
      expect(parseCliArgs(["embody", "status"]).command).toBe("embody");
      expect(COCKPIT_SLASH_COMMANDS.some((c) => c.cmd === "/embody")).toBe(true);

      // Verify MCP tool #29 registration & end-to-end call
      expect(listAeolusMcpTools().some((t) => t.name === "aeolus_embody_compile")).toBe(true);
      const toolOut = await callAeolusMcpTool(
        "aeolus_embody_compile",
        { state: "celebrating", keysPath, prefix: "helios" },
        { cwd: tmp, dir: profileDir },
      );
      expect(toolOut.isError).not.toBe(true);
      expect(toolOut.content[0]?.text).toContain("Compiled `celebrating` (4 frames");
      expect(resolveSpriteAsset("celebrating", { profileDir })).not.toBeNull();
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("Living Telegram presence (listening fallback + celebrating milestone flash)", () => {
  test("supports listening caption/fallback and auto-cleaning celebrating flash on mission completion", async () => {
    const tmp = makeTempDir("aeolus-tg-living-");
    try {
      const profileDir = join(tmp, "profile");
      const spritesDir = join(profileDir, "sprites");
      mkdirSync(spritesDir, { recursive: true });
      writeFileSync(join(spritesDir, "helios_thinking.mp4"), Buffer.from("fake-thinking-mp4"));
      writeFileSync(join(spritesDir, "helios_celebrating.mp4"), Buffer.from("fake-celebrating-mp4"));

      expect(formatSpriteActivityCaption("listening")).toBe("🎙 Listening…");
      expect(
        formatSpriteActivityCaption(
          "working",
          "_Milestones (2/4)_ `████░░░░`\n> ✓ Step 1\n> ▸ Step 2\n\n_Working…_\n> ▸ `read_file`",
        ),
      ).toBe("☀ Working…\n_Milestones (2/4)_ `████░░░░`\n> ✓ Step 1\n> ▸ Step 2\n\n> ▸ `read_file`");
      const fallback = resolveSpriteAssetWithFallback("listening", "thinking", { profileDir });
      expect(fallback?.state).toBe("thinking");

      const cfg = saveSpriteActivityConfig(profileDir, { enabled: true, delayMs: 200, celebrateMs: 60 });
      expect(loadSpriteActivityConfig(profileDir).celebrateMs).toBe(60);
      expect(cfg.celebrateMs).toBe(60);

      const apiCalls: Array<{ method: string; body: Record<string, unknown> }> = [];
      let nextMsgId = 100;
      const fakeBridge = {
        getSnapshot: () => ({ cwd: tmp, pendingApproval: null, sessionId: "s1", yolo: true, paused: false }),
        getOnboardingDir: () => profileDir,
        subscribe: () => () => {},
        onEvent: () => () => {},
      } as unknown as ConstructorParameters<typeof TelegramGateway>[0]["bridge"];

      const gw = new TelegramGateway({
        token: "test-token",
        allowedUsers: ["42"],
        bridge: fakeBridge,
        receiptsPath: join(tmp, "receipts.json"),
        routeDbPath: null,
        apiCall: async <T>(method: string, body: Record<string, unknown> = {}) => {
          apiCalls.push({ method, body });
          if (method === "sendMessage") {
            return { ok: true, result: { message_id: ++nextMsgId } as T };
          }
          if (method === "sendAnimation") {
            return {
              ok: true,
              result: { message_id: ++nextMsgId, animation: { file_id: "file_cel_1" } } as T,
            };
          }
          return { ok: true, result: true as T };
        },
      });

      const delivered = await gw.notifyMissionUpdate(
        {
          id: "m1",
          title: "Ship Embody",
          objective: "Build /embody",
          status: "completed",
          steps: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        } as unknown as Parameters<TelegramGateway["notifyMissionUpdate"]>[0],
        {
          id: "c1",
          stepIndex: 1,
          summary: "All tests pass",
          createdAt: new Date().toISOString(),
        } as unknown as Parameters<TelegramGateway["notifyMissionUpdate"]>[1],
      );

      expect(delivered).toBe(1);
      // Wait past celebrateMs (60ms) so auto-delete fires
      await new Promise((r) => setTimeout(r, 150));

      const animCall = apiCalls.find((c) => c.method === "sendAnimation");
      expect(animCall).toBeDefined();
      expect(animCall?.body.disable_notification).toBe(true);
      expect(animCall?.body.filename).toBe("helios_celebrating.mp4");

      const delCall = apiCalls.find((c) => c.method === "deleteMessage");
      expect(delCall).toBeDefined();
      expect(delCall?.body.chat_id).toBe(42);
      gw.stop();
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("persists private-DM /yolo across restarts and strictly enforces non-YOLO on shared group turns", async () => {
    const tmp = makeTempDir("aeolus-persist-yolo-");
    try {
      const persisted: boolean[] = [];
      let yoloState = false;
      const fakeBridge = {
        getSnapshot: () => ({ cwd: tmp, pendingApproval: null, sessionId: "s1", yolo: yoloState, paused: false }),
        getOnboardingDir: () => tmp,
        setYolo: (v: boolean) => {
          yoloState = v;
          return { ok: true, yolo: v, message: v ? "YOLO mode ON" : "YOLO mode OFF" };
        },
        toggleYolo: () => {
          yoloState = !yoloState;
          return { ok: true, yolo: yoloState, message: yoloState ? "YOLO mode ON" : "YOLO mode OFF" };
        },
        sendPrompt: async () => ({ ok: true, text: "done" }),
        subscribe: () => () => {},
        onEvent: () => () => {},
      } as unknown as ConstructorParameters<typeof TelegramGateway>[0]["bridge"];

      const gw = new TelegramGateway({
        token: "test-token",
        allowedUsers: ["42"],
        groupAllowedUsers: ["42"],
        groupAllowedChats: ["-100999"],
        requireMention: false,
        privateDmYolo: false,
        onPrivateDmYoloChange: (v) => persisted.push(v),
        bridge: fakeBridge,
        receiptsPath: join(tmp, "receipts.json"),
        routeDbPath: null,
        apiCall: async <T>() => ({ ok: true, result: { message_id: 1 } as T }),
      });

      // Private DM `/yolo on` persists true
      await gw.handleUpdate({
        update_id: 1,
        message: { message_id: 1, from: { id: 42 }, chat: { id: 42, type: "private" }, text: "/yolo on" },
      });
      expect(yoloState).toBe(true);
      expect(persisted).toEqual([true]);

      // Group `/yolo off` is refused and does NOT touch persisted preference
      await gw.handleUpdate({
        update_id: 2,
        message: { message_id: 2, from: { id: 42 }, chat: { id: -100999, type: "supergroup" }, text: "/yolo off" },
      });
      expect(persisted).toEqual([true]);

      // Private DM `/yolo off` persists false
      await gw.handleUpdate({
        update_id: 3,
        message: { message_id: 3, from: { id: 42 }, chat: { id: 42, type: "private" }, text: "/yolo off" },
      });
      expect(yoloState).toBe(false);
      expect(persisted).toEqual([true, false]);

      gw.stop();
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
