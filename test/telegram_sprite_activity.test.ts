import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  SpriteFileIdCache,
  formatSpriteActivityCaption,
  listAvailableSpriteStates,
  loadSpriteActivityConfig,
  resolveSpriteAsset,
  saveSpriteActivityConfig,
} from "../src/remote/spriteActivity.js";
import { TelegramGateway, type TelegramApiCaller } from "../src/remote/telegram.js";
import type { BridgeEvent, BridgeSnapshot, RemoteAcpBridge } from "../src/remote/acpBridge.js";

function createFakeBridge(cwd: string, profileDir: string) {
  const listeners = new Set<(ev: BridgeEvent) => void>();
  const snap: BridgeSnapshot = {
    connected: true,
    sessionId: "sess-sprite-1",
    cwd,
    model: "gemini-4-neon-high",
    mode: "auto",
    busy: false,
    pendingApproval: null,
    history: [],
    quota: null,
    contextPct: 12,
    cacheReadTokens: 0,
    totalInputTokens: 0,
    lastActivityAt: Date.now(),
  } as unknown as BridgeSnapshot;

  const bridge = {
    getSnapshot: () => snap,
    getOnboardingDir: () => profileDir,
    subscribe: (fn: (ev: BridgeEvent) => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    emit: (ev: BridgeEvent) => {
      for (const fn of listeners) fn(ev);
    },
    sendPrompt: async () => ({ ok: true }),
    cancel: async () => {},
    resolveApproval: () => true,
  } as unknown as RemoteAcpBridge & { emit: (ev: BridgeEvent) => void };
  return bridge;
}

describe("Telegram Auto-Cleaning Live-Morphing Sprite Activity Card", () => {
  let tempDir: string;
  let profileDir: string;
  let spritesDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "aeolus-sprite-test-"));
    profileDir = join(tempDir, "profile");
    spritesDir = join(profileDir, "sprites");
    mkdirSync(spritesDir, { recursive: true });
    writeFileSync(join(spritesDir, "helios_thinking.mp4"), Buffer.from("FAKE_MP4_THINKING"));
    writeFileSync(join(spritesDir, "helios_working.mp4"), Buffer.from("FAKE_MP4_WORKING"));
    writeFileSync(join(spritesDir, "helios_celebrating.mp4"), Buffer.from("FAKE_MP4_CELEBRATING"));
    writeFileSync(join(spritesDir, "helios_thinking.gif"), Buffer.from("FAKE_GIF_THINKING"));
    writeFileSync(
      join(spritesDir, "manifest.json"),
      JSON.stringify({
        name: "Helios",
        states: {
          thinking: { mp4: "helios_thinking.mp4", gif: "helios_thinking.gif" },
          working: { mp4: "helios_working.mp4" },
          celebrating: { mp4: "helios_celebrating.mp4" },
          idle: { mp4: "../../etc/passwd" }, // traversal attempt must be rejected
        },
      }),
    );
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  test("config persistence, asset resolution (.mp4 priority + traversal block), file_id cache & caption formatting", () => {
    const defCfg = loadSpriteActivityConfig(profileDir);
    expect(defCfg.enabled).toBe(true);
    expect(defCfg.delayMs).toBe(1600);

    const saved = saveSpriteActivityConfig(profileDir, { enabled: false, delayMs: 250 });
    expect(saved.enabled).toBe(false);
    expect(saved.delayMs).toBe(250);
    expect(statSync(join(profileDir, "sprite-activity.json")).mode & 0o777).toBe(0o600);

    const loaded = loadSpriteActivityConfig(profileDir);
    expect(loaded).toEqual({ enabled: false, delayMs: 250, celebrateMs: 3200 });

    const thinking = resolveSpriteAsset("thinking", { profileDir });
    expect(thinking).not.toBeNull();
    expect(thinking!.filename).toBe("helios_thinking.mp4");
    expect(thinking!.mimeType).toBe("video/mp4");

    // Traversal inside manifest is strictly rejected
    const badIdle = resolveSpriteAsset("idle", { profileDir });
    expect(badIdle).toBeNull();

    const avail = listAvailableSpriteStates({ profileDir });
    expect(Object.keys(avail).sort()).toEqual(["celebrating", "thinking", "working"]);

    const cache = new SpriteFileIdCache();
    expect(cache.get(thinking!)).toBeNull();
    cache.set(thinking!, "AgAC_file_id_1");
    expect(cache.get(thinking!)).toBe("AgAC_file_id_1");
    // Invalidate when size/mtime changes
    expect(cache.get({ ...thinking!, sizeBytes: thinking!.sizeBytes + 1 })).toBeNull();

    const cap = formatSpriteActivityCaption("working", "_Working…_\n> ▸ `run_command`");
    expect(cap).toBe("☀ Working…\n> ▸ `run_command`");
    const longCap = formatSpriteActivityCaption("working", "a".repeat(2000), 200);
    expect(longCap.length).toBeLessThanOrEqual(200);
    expect(longCap.endsWith("…")).toBe(true);
  });

  test("TelegramGateway live-morphs thinking -> working -> caption edit -> auto-delete and caches file_id", async () => {
    saveSpriteActivityConfig(profileDir, { enabled: true, delayMs: 20 });
    const bridge = createFakeBridge(tempDir, profileDir);
    const calls: Array<{ method: string; body?: Record<string, unknown> }> = [];
    let nextMsgId = 500;

    const api: TelegramApiCaller = async (method, body) => {
      calls.push({ method, body });
      if (method === "sendAnimation") {
        const fname = String(body?.filename ?? body?.animation ?? "anim");
        const id = ++nextMsgId;
        return {
          ok: true,
          result: { message_id: id, animation: { file_id: `cached_${fname}` } } as never,
        };
      }
      if (method === "editMessageMedia") {
        const fname = String(body?.filename ?? (body?.media as { media?: string } | undefined)?.media ?? "morph");
        return {
          ok: true,
          result: {
            message_id: Number(body?.message_id ?? 501),
            animation: { file_id: `cached_${fname}` },
          } as never,
        };
      }
      if (method === "sendMessage") {
        return { ok: true, result: { message_id: ++nextMsgId } as never };
      }
      return { ok: true, result: true as never };
    };

    const gw = new TelegramGateway({
      token: "0:fake",
      allowedUsers: ["42"],
      bridge,
      receiptsPath: join(profileDir, "receipts.json"),
      routeDbPath: null,
      streamDebounceMs: 0,
      cleanupProgress: true,
      apiCall: api,
    });

    // Attach active route + start typing (schedules thinking card after 20ms)
    const gwAny = gw as unknown as {
      activeRoute: { chatId: number; isPrivate: boolean; routeKey: string };
      startTyping: (chatId: number, threadId?: number) => void;
      handleBridgeEvent: (ev: BridgeEvent) => Promise<void>;
    };
    gwAny.activeRoute = { chatId: 1001, isPrivate: true, routeKey: "dm:1001" };
    gwAny.startTyping(1001);

    // Wait for 20ms thinking delay timer to post sendAnimation
    await new Promise((r) => setTimeout(r, 140));
    const firstAnim = calls.find((c) => c.method === "sendAnimation");
    expect(firstAnim).toBeDefined();
    expect(firstAnim!.body?.filename).toBe("helios_thinking.mp4");
    expect(firstAnim!.body?.disable_notification).toBe(true);

    // Tool call fires -> live-morphs the SAME message_id into working via editMessageMedia!
    await gwAny.handleBridgeEvent({
      type: "tool_call",
      toolCall: {
        toolCallId: "tc1",
        title: "run_command",
        kind: "execute",
        status: "in_progress",
      },
    } as BridgeEvent);

    const morph = calls.find((c) => c.method === "editMessageMedia");
    expect(morph).toBeDefined();
    expect(morph!.body?.message_id).toBe(501);
    expect(morph!.body?.filename).toBe("helios_working.mp4");

    // Second tool call while already working -> edits ONLY caption (no media restart!)
    await gwAny.handleBridgeEvent({
      type: "tool_call",
      toolCall: {
        toolCallId: "tc2",
        title: "read_file",
        kind: "read",
        status: "in_progress",
      },
    } as BridgeEvent);

    const capEdit = calls.find((c) => c.method === "editMessageCaption");
    expect(capEdit).toBeDefined();
    expect(capEdit!.body?.message_id).toBe(501);

    // Turn done -> auto-deletes the activity card (message_id 501) before final reply!
    await gwAny.handleBridgeEvent({
      type: "turn_done",
      assistantText: "All done!",
      hadProgressMessages: false,
    } as BridgeEvent);

    const del = calls.find((c) => c.method === "deleteMessage" && c.body?.message_id === 501);
    expect(del).toBeDefined();

    // Turn 2: verify cached file_id is reused on sendAnimation + editMessageMedia (ZERO binary re-upload!)
    calls.length = 0;
    gwAny.startTyping(1001);
    await new Promise((r) => setTimeout(r, 140));
    const secondAnim = calls.find((c) => c.method === "sendAnimation");
    expect(secondAnim).toBeDefined();
    expect(secondAnim!.body?.animation).toBe("cached_helios_thinking.mp4");
    expect(secondAnim!.body?.content).toBeUndefined();

    await gwAny.handleBridgeEvent({
      type: "tool_call",
      toolCall: { toolCallId: "tc3", title: "edit_file", kind: "edit", status: "in_progress" },
    } as BridgeEvent);
    const secondMorph = calls.find((c) => c.method === "editMessageMedia");
    expect(secondMorph).toBeDefined();
    expect((secondMorph!.body?.media as { media?: string } | undefined)?.media).toBe("cached_helios_working.mp4");
    expect(secondMorph!.body?.content).toBeUndefined();

    await gwAny.handleBridgeEvent({
      type: "turn_done",
      assistantText: "Clean second turn!",
      hadProgressMessages: false,
    } as BridgeEvent);
  });
});
