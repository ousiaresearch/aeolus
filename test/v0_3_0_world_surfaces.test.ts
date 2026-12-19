import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RemoteAcpBridge } from "../src/remote/acpBridge.js";
import { DiscordGateway } from "../src/remote/discord.js";
import { TELEGRAM_BOT_COMMANDS, TelegramGateway } from "../src/remote/telegram.js";
import { parseCliArgs } from "../src/setup/cliArgs.js";
import { COCKPIT_SLASH_COMMANDS } from "../src/store/slashCommands.js";

async function withTmpDirAsync<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "aeolus-v030-world-surfaces-"));
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function makeFakeBridge(dir: string): RemoteAcpBridge {
  return {
    getSnapshot: () => ({
      cwd: dir,
      currentModelId: "gemini-3.1-pro",
      yolo: false,
      quota: undefined,
    }),
    getOnboardingDir: () => dir,
    isBusy: () => false,
    on: () => () => {},
  } as unknown as RemoteAcpBridge;
}

describe("v0.3.0 Track 4B — /world across CLI, TUI, Telegram & Discord", () => {
  test("CLI parser routes world subcommands and preserves flags & spaced args in subArgs", () => {
    const list = parseCliArgs(["world", "list"]);
    expect(list.command).toBe("world");
    expect(list.subArgs).toEqual(["list"]);

    const use = parseCliArgs(["world", "use", "nouns-square"]);
    expect(use.command).toBe("world");
    expect(use.subArgs).toEqual(["use", "nouns-square"]);

    const loc = parseCliArgs(["world", "location", "39.45,-75.72", "Middletown, DE"]);
    expect(loc.command).toBe("world");
    expect(loc.subArgs).toEqual(["location", "39.45,-75.72", "Middletown, DE"]);

    const inst = parseCliArgs(["world", "install", "git:user/pack", "--allow-script"]);
    expect(inst.command).toBe("world");
    expect(inst.subArgs).toEqual(["install", "git:user/pack", "--allow-script"]);

    const withProfile = parseCliArgs(["--profile", "work", "world", "status"]);
    expect(withProfile.command).toBe("world");
    expect(withProfile.profile).toBe("work");
    expect(withProfile.subArgs).toEqual(["status"]);
  });

  test("TELEGRAM_BOT_COMMANDS and COCKPIT_SLASH_COMMANDS register /world", () => {
    const tgNames = TELEGRAM_BOT_COMMANDS.map((c) => c.command);
    expect(tgNames).toContain("world");
    expect(new Set(tgNames).size).toBe(tgNames.length);
    expect(TELEGRAM_BOT_COMMANDS.length).toBeLessThanOrEqual(100);

    const tgWorld = TELEGRAM_BOT_COMMANDS.find((c) => c.command === "world");
    expect(tgWorld?.description).toBe("Switch Living Worlds & sky location");

    const worldEntries = COCKPIT_SLASH_COMMANDS.filter((c) => c.cmd === "/world");
    expect(worldEntries).toHaveLength(1);
    expect(worldEntries[0]!.busyPolicy).toBe("dispatch");
    expect(worldEntries[0]!.desc).toBe("Switch Living Worlds, sky location, labels & drop-in packs");
  });

  test("Telegram enforces private-DM guard on mutating /world commands while allowing read-only in groups", async () => {
    await withTmpDirAsync(async (dir) => {
      const apiCalls: Array<{ method: string; body?: Record<string, unknown> }> = [];
      const gw = new TelegramGateway({
        token: "123456:TESTTOKEN",
        bridge: makeFakeBridge(dir),
        allowedUsers: ["1001"],
        groupAllowedUsers: ["1001"],
        groupAllowedChats: ["-2002"],
        requireMention: false,
        routeDbPath: join(dir, "routes.sqlite"),
        botUsername: "aeolus_test_bot",
        apiCall: async <T = unknown>(method: string, body?: Record<string, unknown>) => {
          apiCalls.push({ method, body });
          return { ok: true, result: { message_id: 100 + apiCalls.length } as unknown as T };
        },
      });
      (gw as unknown as { running: boolean }).running = true;

      let updateId = 1;
      const sendGroup = async (text: string): Promise<string> => {
        apiCalls.length = 0;
        await gw.handleUpdate({
          update_id: updateId++,
          message: {
            message_id: updateId,
            chat: { id: -2002, type: "supergroup" },
            from: { id: 1001, username: "op" },
            text,
          },
        });
        const msg = apiCalls.find((c) => c.method === "sendMessage");
        return String(msg?.body?.text ?? "");
      };

      const sendDm = async (text: string): Promise<string> => {
        apiCalls.length = 0;
        await gw.handleUpdate({
          update_id: updateId++,
          message: {
            message_id: updateId,
            chat: { id: 1001, type: "private" },
            from: { id: 1001, username: "op" },
            text,
          },
        });
        const msg = apiCalls.find((c) => c.method === "sendMessage");
        return String(msg?.body?.text ?? "");
      };

      // Read-only subcommands allowed in group chat
      for (const roCmd of [
        "/world",
        "/world list",
        "/world status",
        "/world help",
        "/world -h",
        "/world --help",
      ]) {
        const reply = await sendGroup(roCmd);
        expect(reply).not.toContain("restricted to private DM");
        expect(reply.length).toBeGreaterThan(0);
      }

      // Mutating subcommands blocked in group chat
      for (const mutCmd of [
        "/world use nouns-square",
        "/world location 39.45,-75.72 Middletown, DE",
        "/world labels off",
        "/world install git:user/pack",
        "/world rm custom-world",
        "/world remove custom-world",
        "/world delete custom-world",
      ]) {
        const reply = await sendGroup(mutCmd);
        expect(reply).toContain("🛡 Managing Living Worlds is restricted to private DM chats.");
      }

      // /help mentions /world
      const helpReply = await sendDm("/help");
      expect(helpReply).toContain("/world");

      // Private DM mutation writes to profile dir
      const useReply = await sendDm("/world use nouns-square");
      expect(useReply).toContain('Active world set to "nouns-square"');
      const statePath = join(dir, "worlds.json");
      expect(existsSync(statePath)).toBe(true);
      const saved = JSON.parse(readFileSync(statePath, "utf8")) as { activeWorldId?: string };
      expect(saved.activeWorldId).toBe("nouns-square");
    });
  });

  test("Discord enforces private-DM guard on mutating /world commands while allowing read-only in guilds", async () => {
    await withTmpDirAsync(async (dir) => {
      const sent: string[] = [];
      const gw = new DiscordGateway({
        token: "test-token",
        bridge: makeFakeBridge(dir),
        allowedUsers: ["u1"],
        dir,
        api: (async (
          method: string,
          _path: string,
          opts?: { body?: Record<string, unknown> },
        ) => {
          if (method === "POST" && opts?.body && "content" in opts.body) {
            sent.push(String(opts.body.content));
          }
          return { ok: true, status: 200, data: {} };
        }) as unknown as ConstructorParameters<typeof DiscordGateway>[0]["api"],
      });

      // Read-only /world allowed in guild channels
      for (const roCmd of [
        "/world",
        "/world list",
        "/world status",
        "/world help",
        "/world -h",
        "/world --help",
      ]) {
        expect(await gw.handleCommand("ch-guild", roCmd, false)).toBe(true);
        expect(sent[sent.length - 1]).not.toMatch(/restricted to a private DM/i);
        expect((sent[sent.length - 1] ?? "").length).toBeGreaterThan(0);
      }

      // Mutating /world blocked in guild channels
      for (const mutCmd of [
        "/world use nouns-square",
        "/world location 39.45,-75.72 Middletown, DE",
        "/world labels off",
        "/world install git:user/pack",
        "/world rm custom-world",
        "/world remove custom-world",
        "/world delete custom-world",
      ]) {
        expect(await gw.handleCommand("ch-guild", mutCmd, false)).toBe(true);
        expect(sent[sent.length - 1]).toMatch(/Managing Living Worlds is restricted to a private DM/i);
      }

      // /help mentions /world
      expect(await gw.handleCommand("ch-dm", "/help", true)).toBe(true);
      expect(sent[sent.length - 1]).toContain("/world");

      // Private DM mutation writes to profile dir
      expect(await gw.handleCommand("ch-dm", "/world use nouns-square", true)).toBe(true);
      expect(sent[sent.length - 1]).toContain('Active world set to "nouns-square"');
      const statePath = join(dir, "worlds.json");
      expect(existsSync(statePath)).toBe(true);
      const saved = JSON.parse(readFileSync(statePath, "utf8")) as { activeWorldId?: string };
      expect(saved.activeWorldId).toBe("nouns-square");
    });
  });
});
