import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseCliArgs } from "../src/setup/cliArgs.js";
import {
  AEOLUS_MCP_SERVER_NAME,
  buildRegisterMcpToolsCommand,
  callAeolusMcpTool,
  handleMcpJsonRpcRequest,
  isPublicHttpUrl,
  listAeolusMcpTools,
  parseIcsCalendarEvents,
} from "../src/store/mcpToolsServer.js";
import {
  buildProactivePulsePrompt,
  evaluateProactiveGate,
  seedProactivePresenceForAgent,
} from "../src/store/proactive.js";
import { applyToolsCommand, setToolSecret } from "../src/store/toolVault.js";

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

describe("Built-in aeolus mcp-tools JSON-RPC server", () => {
  test("handles initialize, ping, notifications, tools/list, and unknown methods", async () => {
    const init = await handleMcpJsonRpcRequest({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-03-26" },
    });
    expect(init?.id).toBe(1);
    const initRes = init?.result as { protocolVersion: string; serverInfo: { name: string } };
    expect(initRes.protocolVersion).toBe("2025-03-26");
    expect(initRes.serverInfo.name).toBe(AEOLUS_MCP_SERVER_NAME);

    // Notification (no id) yields null
    const notif = await handleMcpJsonRpcRequest({
      jsonrpc: "2.0",
      method: "notifications/initialized",
    });
    expect(notif).toBeNull();

    const list = await handleMcpJsonRpcRequest({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
    });
    const tools = (list?.result as { tools: Array<{ name: string }> }).tools;
    expect(tools.length).toBe(listAeolusMcpTools().length);
    expect(tools.map((t) => t.name)).toContain("aeolus_web_search");
    expect(tools.map((t) => t.name)).toContain("aeolus_calendar_agenda");

    const bad = await handleMcpJsonRpcRequest({
      jsonrpc: "2.0",
      id: 3,
      method: "nonexistent/method",
    });
    expect(bad?.error?.code).toBe(-32601);
  });

  test("aeolus_web_search auto-routes Exa -> Tavily fallback and returns clean results", async () => {
    const dir = makeTempDir("aeolus-mcp-search-");
    setToolSecret("exa", "exa_test_key_1234567890", { dir });
    setToolSecret("tavily", "tvly-testkey1234567890abcdef", { dir });

    // Exa succeeds
    const exaRes = await callAeolusMcpTool(
      "aeolus_web_search",
      { query: "Aeolus Antigravity" },
      {
        dir,
        fallbackToRoot: false,
        includeEnv: false,
        fetchFn: (async (url: string | URL | Request) => {
          expect(String(url)).toContain("api.exa.ai");
          return Response.json({
            results: [
              {
                title: "Aeolus Release",
                url: "https://github.com/ousiaresearch/aeolus",
                publishedDate: "2026-12-15T00:00:00Z",
                highlights: ["First-party Antigravity harness."],
              },
            ],
          });
        }) as typeof fetch,
      },
    );
    expect(exaRes.isError).toBeUndefined();
    expect(exaRes.content[0]?.text).toContain("Aeolus Release");
    expect(exaRes.content[0]?.text).toContain("First-party Antigravity harness");

    // Exa fails -> falls back to Tavily automatically
    const fallbackRes = await callAeolusMcpTool(
      "aeolus_web_search",
      { query: "Antigravity MCP" },
      {
        dir,
        fallbackToRoot: false,
        includeEnv: false,
        fetchFn: (async (url: string | URL | Request) => {
          if (String(url).includes("exa.ai")) return new Response("err", { status: 503 });
          return Response.json({
            answer: "Antigravity supports stdio MCP servers.",
            results: [{ title: "MCP Docs", url: "https://example.com/mcp", content: "Details here." }],
          });
        }) as typeof fetch,
      },
    );
    expect(fallbackRes.isError).toBeUndefined();
    expect(fallbackRes.content[0]?.text).toContain("Tavily search results");
    expect(fallbackRes.content[0]?.text).toContain("Antigravity supports stdio MCP servers.");
  });

  test("aeolus_scrape_url enforces SSRF guard, uses Firecrawl when set, and falls back to zero-key HTML stripper", async () => {
    expect(isPublicHttpUrl("http://127.0.0.1:8787/api").ok).toBe(false);
    expect(isPublicHttpUrl("http://169.254.169.254/latest/meta-data").ok).toBe(false);
    expect(isPublicHttpUrl("http://10.0.0.5/internal").ok).toBe(false);
    expect(isPublicHttpUrl("file:///etc/passwd").ok).toBe(false);
    expect(isPublicHttpUrl("https://example.com/article").ok).toBe(true);

    const dir = makeTempDir("aeolus-mcp-scrape-");
    const blocked = await callAeolusMcpTool(
      "aeolus_scrape_url",
      { url: "http://localhost:8787" },
      { dir, fallbackToRoot: false, includeEnv: false },
    );
    expect(blocked.isError).toBe(true);

    // Zero-key HTML fallback
    const htmlRes = await callAeolusMcpTool(
      "aeolus_scrape_url",
      { url: "https://example.com/post" },
      {
        dir,
        fallbackToRoot: false,
        includeEnv: false,
        fetchFn: (async () =>
          new Response("<html><body><script>bad()</script><h1>Hello</h1><p>World &amp; friends</p></body></html>", {
            status: 200,
            headers: { "Content-Type": "text/html" },
          })) as unknown as typeof fetch,
      },
    );
    expect(htmlRes.isError).toBeUndefined();
    expect(htmlRes.content[0]?.text).toContain("Hello");
    expect(htmlRes.content[0]?.text).toContain("World & friends");
    expect(htmlRes.content[0]?.text).not.toContain("bad()");

    // Firecrawl path when key configured
    setToolSecret("firecrawl", "fc-testkey1234567890abcdef", { dir });
    const fcRes = await callAeolusMcpTool(
      "aeolus_scrape_url",
      { url: "https://example.com/post" },
      {
        dir,
        fallbackToRoot: false,
        includeEnv: false,
        fetchFn: (async (url: string | URL | Request) => {
          expect(String(url)).toContain("api.firecrawl.dev");
          return Response.json({
            data: { markdown: "Clean markdown content.", metadata: { title: "Example Post" } },
          });
        }) as typeof fetch,
      },
    );
    expect(fcRes.content[0]?.text).toContain("# Example Post");
    expect(fcRes.content[0]?.text).toContain("Clean markdown content.");
  });

  test("aeolus_calendar_agenda parses RFC 5545 ICS feeds and injects into proactive pulse prompts", async () => {
    const ics = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "BEGIN:VEVENT",
      "DTSTART:20261215T180000Z",
      "DTEND:20261215T190000Z",
      "SUMMARY:Game Design Playtest",
      "  Session",
      "LOCATION:Discord Voice",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "DTSTART:20261225T150000Z",
      "SUMMARY:Far Future Event",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");

    const now = new Date("2026-12-15T14:00:00Z");
    const parsed = parseIcsCalendarEvents(ics, now, new Date("2026-12-18T14:00:00Z"));
    expect(parsed.length).toBe(1);
    expect(parsed[0]?.summary).toBe("Game Design Playtest Session");
    expect(parsed[0]?.location).toBe("Discord Voice");

    const dir = makeTempDir("aeolus-mcp-cal-");
    setToolSecret("calendar", "https://calendar.example.com/private.ics", { dir });
    const toolRes = await callAeolusMcpTool(
      "aeolus_calendar_agenda",
      { daysAhead: 3 },
      {
        dir,
        fallbackToRoot: false,
        includeEnv: false,
        now,
        fetchFn: (async () => new Response(ics, { status: 200 })) as unknown as typeof fetch,
      },
    );
    expect(toolRes.isError).toBeUndefined();
    expect(toolRes.content[0]?.text).toContain("Game Design Playtest Session");

    // Proactive pulse prompt weaves calendar agenda cleanly
    const presenceFile = seedProactivePresenceForAgent("companion", { dir }).file!;
    const decision = evaluateProactiveGate(presenceFile, { now, force: true });
    const pulse = buildProactivePulsePrompt(presenceFile, decision, {
      dir,
      openThreads: ["Polish boss encounter feel"],
      calendarAgenda: toolRes.content[0]?.text,
    });
    expect(pulse).toContain("Upcoming calendar context");
    expect(pulse).toContain("Game Design Playtest Session");
  });

  test("aeolus_send_email, aeolus_linear_issues, and aeolus_vault_status work safely without leaking keys", async () => {
    const dir = makeTempDir("aeolus-mcp-ops-");
    setToolSecret("resend", "re_secretkey1234567890abcdef", { dir });
    setToolSecret("linear", "lin_api_secretkey1234567890abcdef", { dir });

    const emailRes = await callAeolusMcpTool(
      "aeolus_send_email",
      { to: "anduril@example.com", subject: "Build Green", text: "All tests passed." },
      {
        dir,
        fallbackToRoot: false,
        includeEnv: false,
        fetchFn: (async (url: string | URL | Request) => {
          expect(String(url)).toContain("api.resend.com");
          return Response.json({ id: "em_12345" });
        }) as typeof fetch,
      },
    );
    expect(emailRes.isError).toBeUndefined();
    expect(emailRes.content[0]?.text).toContain("em_12345");

    const linearRes = await callAeolusMcpTool(
      "aeolus_linear_issues",
      { action: "list", limit: 5 },
      {
        dir,
        fallbackToRoot: false,
        includeEnv: false,
        fetchFn: (async () =>
          Response.json({
            data: {
              issues: {
                nodes: [
                  {
                    identifier: "AEO-42",
                    title: "Ship shareable specialist packs",
                    url: "https://linear.app/aeo/issue/AEO-42",
                    state: { name: "In Progress" },
                  },
                ],
              },
            },
          })) as unknown as typeof fetch,
      },
    );
    expect(linearRes.isError).toBeUndefined();
    expect(linearRes.content[0]?.text).toContain("AEO-42");

    const vaultRes = await callAeolusMcpTool("aeolus_vault_status", {}, {
      dir,
      fallbackToRoot: false,
      includeEnv: false,
    });
    expect(vaultRes.content[0]?.text).not.toContain("re_secretkey1234567890abcdef");
    expect(vaultRes.content[0]?.text).not.toContain("lin_api_secretkey1234567890abcdef");
  });

  test("CLI parsing and buildRegisterMcpToolsCommand support standalone binaries, bun dev mode, and profiles", () => {
    expect(parseCliArgs(["mcp-tools"], "/tmp").command).toBe("mcp-tools");
    expect(applyToolsCommand("mcp-install").mcpAction).toBe("install");
    expect(applyToolsCommand("mcp-remove").mcpAction).toBe("remove");

    const binCmd = buildRegisterMcpToolsCommand({
      execPath: "/home/ubuntu/.local/bin/aeolus",
      profile: "telegram",
    });
    expect(binCmd).toEqual([
      "agy",
      "mcp",
      "add",
      "--type",
      "stdio",
      "aeolus-tools",
      "--",
      "/home/ubuntu/.local/bin/aeolus",
      "--profile",
      "telegram",
      "mcp-tools",
    ]);

    const bunCmd = buildRegisterMcpToolsCommand({
      execPath: "/home/ubuntu/.bun/bin/bun",
      scriptPath: "/repo/src/index.tsx",
      profile: "default",
    });
    expect(bunCmd).toEqual([
      "agy",
      "mcp",
      "add",
      "--type",
      "stdio",
      "aeolus-tools",
      "--",
      "/home/ubuntu/.bun/bin/bun",
      "run",
      "/repo/src/index.tsx",
      "mcp-tools",
    ]);
  });
});
