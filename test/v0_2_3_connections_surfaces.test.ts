import { describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RemoteAcpBridge } from "../src/remote/acpBridge.js";
import { DiscordGateway } from "../src/remote/discord.js";
import { TELEGRAM_BOT_COMMANDS, TelegramGateway } from "../src/remote/telegram.js";
import { parseCliArgs } from "../src/setup/cliArgs.js";
import { COCKPIT_SLASH_COMMANDS } from "../src/store/slashCommands.js";
import * as toolHealthMod from "../src/store/toolHealth.js";

async function withTmpDirAsync<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "aeolus-v023-conn-surfaces-"));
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

describe("v0.2.3 Track 3A — /mcp, mcp-proxy, and /tools test across CLI, TUI, Telegram & Discord", () => {
  test("CLI parser routes mcp, mcp-proxy, and tools test while preserving all flags in subArgs", () => {
    const catalog = parseCliArgs(["mcp", "catalog"]);
    expect(catalog.command).toBe("mcp");
    expect(catalog.subArgs).toEqual(["catalog"]);

    const addHttp = parseCliArgs([
      "mcp",
      "add",
      "myapi",
      "--url",
      "https://example.com/mcp",
      "--secret",
      "Authorization=MY_KEY",
    ]);
    expect(addHttp.command).toBe("mcp");
    expect(addHttp.subArgs).toEqual([
      "add",
      "myapi",
      "--url",
      "https://example.com/mcp",
      "--secret",
      "Authorization=MY_KEY",
    ]);

    const addStdio = parseCliArgs([
      "mcp",
      "add",
      "mycmd",
      "--cmd",
      "npx -y @foo/bar",
      "--header",
      "X-Api-Key: Bearer ${MY_KEY}",
      "--arg",
      "--read-only",
      "--force",
    ]);
    expect(addStdio.command).toBe("mcp");
    expect(addStdio.subArgs).toEqual([
      "add",
      "mycmd",
      "--cmd",
      "npx -y @foo/bar",
      "--header",
      "X-Api-Key: Bearer ${MY_KEY}",
      "--arg",
      "--read-only",
      "--force",
    ]);

    const proxy = parseCliArgs(["mcp-proxy", "context7"]);
    expect(proxy.command).toBe("mcp-proxy");
    expect(proxy.subArgs).toEqual(["context7"]);

    const toolsTest = parseCliArgs(["tools", "test", "firecrawl"]);
    expect(toolsTest.command).toBe("tools");
    expect(toolsTest.subArgs).toEqual(["test", "firecrawl"]);

    const withProfile = parseCliArgs(["--profile", "work", "mcp", "doctor"]);
    expect(withProfile.command).toBe("mcp");
    expect(withProfile.profile).toBe("work");
    expect(withProfile.subArgs).toEqual(["doctor"]);
  });

  test("TELEGRAM_BOT_COMMANDS and COCKPIT_SLASH_COMMANDS register /mcp and document /tools test", () => {
    const tgNames = TELEGRAM_BOT_COMMANDS.map((c) => c.command);
    expect(tgNames).toContain("mcp");
    expect(new Set(tgNames).size).toBe(tgNames.length);
    expect(TELEGRAM_BOT_COMMANDS.length).toBeLessThanOrEqual(100);

    const mcpEntries = COCKPIT_SLASH_COMMANDS.filter((c) => c.cmd === "/mcp");
    expect(mcpEntries).toHaveLength(1);
    expect(mcpEntries[0]!.desc).toMatch(/vault-proxied MCP servers/i);
    expect(mcpEntries[0]!.desc).toContain("catalog");
    expect(mcpEntries[0]!.desc).toContain("doctor");

    const toolsEntry = COCKPIT_SLASH_COMMANDS.find((c) => c.cmd === "/tools");
    expect(toolsEntry).toBeDefined();
    expect(`${toolsEntry!.usage ?? ""} ${toolsEntry!.desc}`).toContain("test");
  });

  test("Telegram enforces private-DM guard on mutating /mcp commands while allowing read-only in groups", async () => {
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
      const catalogReply = await sendGroup("/mcp catalog");
      expect(catalogReply).toContain("Aeolus Managed MCP Hub Catalog");

      const listReply = await sendGroup("/mcp list");
      expect(listReply).toContain("MCP Hub");

      const doctorReply = await sendGroup("/mcp doctor");
      expect(doctorReply).toMatch(/MCP|server/i);

      // Mutating subcommands blocked in group chat
      for (const mutCmd of [
        "/mcp install context7",
        "/mcp add myapi --url https://example.com/mcp",
        "/mcp enable context7",
        "/mcp disable context7",
        "/mcp rm context7",
        "/mcp remove context7",
        "/mcp delete context7",
      ]) {
        const reply = await sendGroup(mutCmd);
        expect(reply).toContain("Managing MCP servers is restricted to private DM chats.");
      }

      // /help mentions /mcp
      const helpReply = await sendDm("/help");
      expect(helpReply).toContain("/mcp");

      // /tools test firecrawl wires to testToolConnector with profile dir
      const testSpy = spyOn(toolHealthMod, "testToolConnector").mockResolvedValueOnce({
        id: "firecrawl",
        label: "Firecrawl",
        category: "research",
        status: "ok",
        latencyMs: 42,
        detail: "Reachable",
        maskedKey: "fc-***99",
      });
      try {
        const healthReply = await sendDm("/tools test firecrawl");
        expect(testSpy).toHaveBeenCalledTimes(1);
        expect(testSpy.mock.calls[0]?.[0]).toBe("firecrawl");
        expect(testSpy.mock.calls[0]?.[1]?.dir).toBe(dir);
        expect(healthReply).toContain("Aeolus Connector Health");
        expect(healthReply).toContain("firecrawl");
        expect(healthReply).toContain("Reachable");
      } finally {
        testSpy.mockRestore();
      }
    });
  });

  test("Discord enforces private-DM guard on mutating /mcp commands and handles /tools test", async () => {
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

      // Read-only /mcp allowed in guild channels
      expect(await gw.handleCommand("ch-guild", "/mcp catalog", false)).toBe(true);
      expect(sent[sent.length - 1]).toContain("Aeolus Managed MCP Hub Catalog");

      expect(await gw.handleCommand("ch-guild", "/mcp list", false)).toBe(true);
      expect(sent[sent.length - 1]).toContain("MCP Hub");

      expect(await gw.handleCommand("ch-guild", "/mcp doctor", false)).toBe(true);
      expect(sent[sent.length - 1]).toMatch(/MCP|server/i);

      // Mutating /mcp blocked in guild channels
      for (const mutCmd of [
        "/mcp install context7",
        "/mcp add myapi --url https://example.com/mcp",
        "/mcp enable context7",
        "/mcp disable context7",
        "/mcp rm context7",
        "/mcp remove context7",
        "/mcp delete context7",
      ]) {
        expect(await gw.handleCommand("ch-guild", mutCmd, false)).toBe(true);
        expect(sent[sent.length - 1]).toMatch(/restricted to a private DM/i);
      }

      // /help mentions /mcp
      expect(await gw.handleCommand("ch-dm", "/help", true)).toBe(true);
      expect(sent[sent.length - 1]).toContain("/mcp");

      // /tools test firecrawl wires to testToolConnector with dir
      const testSpy = spyOn(toolHealthMod, "testToolConnector").mockResolvedValueOnce({
        id: "firecrawl",
        label: "Firecrawl",
        category: "research",
        status: "unconfigured",
        detail: "Key not set",
      });
      try {
        expect(await gw.handleCommand("ch-dm", "/tools test firecrawl", true)).toBe(true);
        expect(testSpy).toHaveBeenCalledTimes(1);
        expect(testSpy.mock.calls[0]?.[0]).toBe("firecrawl");
        expect(testSpy.mock.calls[0]?.[1]?.dir).toBe(dir);
        expect(sent[sent.length - 1]).toContain("Aeolus Connector Health");
        expect(sent[sent.length - 1]).toContain("firecrawl");
        expect(sent[sent.length - 1]).toContain("Key not set");
      } finally {
        testSpy.mockRestore();
      }
    });
  });
});
