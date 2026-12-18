import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AEOLUS_MCP_TOOLS,
  callAeolusMcpTool,
  extractYouTubeVideoId,
  extractYtInitialPlayerResponse,
  parseYouTubeTranscriptJson3,
  parseYouTubeTranscriptXml,
} from "../src/store/mcpToolsServer.js";
import {
  formatToolHealthReport,
  testAllToolConnectors,
  testToolConnector,
} from "../src/store/toolHealth.js";
import {
  applyToolsCommand,
  BUILTIN_TOOL_CONNECTORS,
  formatToolVaultSummary,
  resolveCanonicalSecretKey,
  setToolSecret,
} from "../src/store/toolVault.js";

const tempDirs: string[] = [];

function makeTempDir(prefix = "aeolus-v023-conn-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Track 1 — toolVault new built-in connectors & /tools test command", () => {
  test("registers all 8 new built-in connectors with expected keys and aliases", () => {
    const byId = new Map(BUILTIN_TOOL_CONNECTORS.map((c) => [c.id, c]));
    expect(byId.get("jina")?.secretKey).toBe("JINA_API_KEY");
    expect(byId.get("jina")?.category).toBe("research");
    expect(byId.get("perplexity")?.secretKey).toBe("PERPLEXITY_API_KEY");
    expect(byId.get("perplexity")?.aliases).toContain("sonar");
    expect(byId.get("perplexity")?.aliases).toContain("pplx");
    expect(byId.get("youtube")?.zeroKey).toBe(true);
    expect(byId.get("youtube")?.aliases).toContain("yt-transcript");
    expect(byId.get("ntfy")?.secretKey).toBe("NTFY_URL");
    expect(byId.get("ntfy")?.category).toBe("ops");
    expect(byId.get("pushover")?.secretKey).toBe("PUSHOVER_TOKEN");
    expect(byId.get("readwise")?.secretKey).toBe("READWISE_TOKEN");
    expect(byId.get("raindrop")?.secretKey).toBe("RAINDROP_TOKEN");
    expect(byId.get("todoist")?.secretKey).toBe("TODOIST_API_TOKEN");

    expect(resolveCanonicalSecretKey("sonar")).toBe("PERPLEXITY_API_KEY");
    expect(resolveCanonicalSecretKey("jina-reader")).toBe("JINA_API_KEY");
    expect(resolveCanonicalSecretKey("todoist")).toBe("TODOIST_API_TOKEN");
  });

  test("handles /tools test|check|ping and includes /tools test in help & summary", () => {
    const dir = makeTempDir();
    expect(applyToolsCommand("test", { dir, fallbackToRoot: false, includeEnv: false }).testTarget).toBe("all");
    expect(applyToolsCommand("test github", { dir, fallbackToRoot: false, includeEnv: false }).testTarget).toBe("github");
    expect(applyToolsCommand("check exa", { dir, fallbackToRoot: false, includeEnv: false }).testTarget).toBe("exa");
    expect(applyToolsCommand("ping", { dir, fallbackToRoot: false, includeEnv: false }).testTarget).toBe("all");

    const help = applyToolsCommand("help", { dir, fallbackToRoot: false, includeEnv: false });
    expect(help.ok).toBe(true);
    expect(help.message).toContain("/tools test [connector]");

    const summary = formatToolVaultSummary({ dir, fallbackToRoot: false, includeEnv: false });
    expect(summary).toContain("/tools test [connector]");
  });
});

describe("Track 1 — MCP tool annotations (32 tools)", () => {
  test("all 32 MCP tools expose valid readOnlyHint, destructiveHint, and openWorldHint", () => {
    expect(AEOLUS_MCP_TOOLS.length).toBe(32);
    const byName = new Map(AEOLUS_MCP_TOOLS.map((t) => [t.name, t]));
    for (const tool of AEOLUS_MCP_TOOLS) {
      expect(typeof tool.annotations.readOnlyHint).toBe("boolean");
      expect(typeof tool.annotations.destructiveHint).toBe("boolean");
      expect(typeof tool.annotations.openWorldHint).toBe("boolean");
    }

    expect(byName.get("aeolus_scrape_url")?.annotations).toEqual({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    });
    expect(byName.get("aeolus_youtube_transcript")?.annotations).toEqual({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    });
    expect(byName.get("aeolus_reading_list")?.annotations.readOnlyHint).toBe(false);
    expect(byName.get("aeolus_reading_list")?.annotations.destructiveHint).toBe(false);
    expect(byName.get("aeolus_reading_list")?.annotations.openWorldHint).toBe(true);
    expect(byName.get("aeolus_todoist")?.annotations.readOnlyHint).toBe(false);
    expect(byName.get("aeolus_todoist")?.annotations.destructiveHint).toBe(false);
    expect(byName.get("aeolus_todoist")?.annotations.openWorldHint).toBe(true);
  });
});

describe("Track 1 — Perplexity search, Firecrawl modes & Jina Reader fallback", () => {
  test("aeolus_web_search supports Perplexity Sonar structured answer + citations", async () => {
    const dir = makeTempDir();
    setToolSecret("perplexity", "pplx-secret-test-token-12345", { dir });

    let capturedUrl = "";
    let capturedBody = "";
    const res = await callAeolusMcpTool(
      "aeolus_web_search",
      { query: "What is Bun runtime?", provider: "perplexity" },
      {
        dir,
        fallbackToRoot: false,
        includeEnv: false,
        fetchFn: (async (url: string | URL | Request, init?: RequestInit) => {
          capturedUrl = String(url);
          capturedBody = String(init?.body ?? "");
          return Response.json({
            choices: [{ message: { content: "Bun is an all-in-one JavaScript runtime." } }],
            citations: ["https://bun.sh/docs", "https://github.com/oven-sh/bun"],
          });
        }) as typeof fetch,
      },
    );

    expect(res.isError).toBeUndefined();
    expect(capturedUrl).toBe("https://api.perplexity.ai/chat/completions");
    expect(JSON.parse(capturedBody).model).toBe("sonar");
    const parsed = JSON.parse(res.content[0]!.text) as {
      provider: string;
      answer: string;
      citations: string[];
    };
    expect(parsed.provider).toBe("perplexity");
    expect(parsed.answer).toContain("Bun is an all-in-one JavaScript runtime.");
    expect(parsed.citations).toEqual(["https://bun.sh/docs", "https://github.com/oven-sh/bun"]);
  });

  test("aeolus_scrape_url uses Jina Reader fallback when Firecrawl key is absent", async () => {
    const dir = makeTempDir();
    setToolSecret("jina", "jina_test_key_abcdef123456", { dir });

    const seenUrls: string[] = [];
    let authHeader = "";
    const res = await callAeolusMcpTool(
      "aeolus_scrape_url",
      { url: "https://example.com/guide" },
      {
        dir,
        fallbackToRoot: false,
        includeEnv: false,
        fetchFn: (async (url: string | URL | Request, init?: RequestInit) => {
          seenUrls.push(String(url));
          const headers = new Headers(init?.headers);
          authHeader = headers.get("authorization") ?? "";
          return new Response("# Guide Title\n\nClean Jina markdown content.", {
            status: 200,
            headers: { "Content-Type": "text/markdown; charset=utf-8" },
          });
        }) as typeof fetch,
      },
    );

    expect(res.isError).toBeUndefined();
    expect(seenUrls).toEqual(["https://r.jina.ai/https://example.com/guide"]);
    expect(authHeader).toBe("Bearer jina_test_key_abcdef123456");
    expect(res.content[0]!.text).toContain("Clean Jina markdown content.");
  });

  test("aeolus_scrape_url Firecrawl map, extract, and search modes enforce key + SSRF", async () => {
    const dir = makeTempDir();

    // Missing Firecrawl key returns actionable error
    const missingKey = await callAeolusMcpTool(
      "aeolus_scrape_url",
      { mode: "map", url: "https://example.com" },
      { dir, fallbackToRoot: false, includeEnv: false },
    );
    expect(missingKey.isError).toBe(true);
    expect(missingKey.content[0]!.text).toContain("FIRECRAWL_API_KEY");

    setToolSecret("firecrawl", "fc-test-key-1234567890", { dir });

    // SSRF guard on map & extract
    const ssrfMap = await callAeolusMcpTool(
      "aeolus_scrape_url",
      { mode: "map", url: "http://127.0.0.1:8080/admin" },
      { dir, fallbackToRoot: false, includeEnv: false },
    );
    expect(ssrfMap.isError).toBe(true);

    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      calls.push({ url: u, body });
      if (u.endsWith("/v1/map")) {
        return Response.json({ links: ["https://example.com/docs", "https://example.com/blog"] });
      }
      if (u.endsWith("/v1/extract")) {
        return Response.json({ data: { pricing: "$19/mo" } });
      }
      if (u.endsWith("/v1/search")) {
        return Response.json({
          data: [{ title: "Aeolus Docs", url: "https://example.com/aeolus", description: "Fast agent harness" }],
        });
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const mapRes = await callAeolusMcpTool(
      "aeolus_scrape_url",
      { mode: "map", url: "https://example.com", limit: 10 },
      { dir, fallbackToRoot: false, includeEnv: false, fetchFn: mockFetch },
    );
    expect(mapRes.isError).toBeUndefined();
    expect(JSON.parse(mapRes.content[0]!.text).links).toHaveLength(2);

    const extractRes = await callAeolusMcpTool(
      "aeolus_scrape_url",
      { mode: "extract", url: "https://example.com/pricing", prompt: "Extract monthly price" },
      { dir, fallbackToRoot: false, includeEnv: false, fetchFn: mockFetch },
    );
    expect(extractRes.isError).toBeUndefined();
    expect(JSON.parse(extractRes.content[0]!.text).data.pricing).toBe("$19/mo");

    const searchRes = await callAeolusMcpTool(
      "aeolus_scrape_url",
      { mode: "search", query: "aeolus harness", limit: 3 },
      { dir, fallbackToRoot: false, includeEnv: false, fetchFn: mockFetch },
    );
    expect(searchRes.isError).toBeUndefined();
    expect(JSON.parse(searchRes.content[0]!.text).results[0].title).toBe("Aeolus Docs");
    expect(calls.map((c) => c.url)).toEqual([
      "https://api.firecrawl.dev/v1/map",
      "https://api.firecrawl.dev/v1/extract",
      "https://api.firecrawl.dev/v1/search",
    ]);
  });
});

describe("Track 1 — ntfy & Pushover notifications", () => {
  test("aeolus_notify_channel delivers to ntfy with Title + Bearer token and blocks SSRF", async () => {
    const dir = makeTempDir();
    setToolSecret("ntfy", "http://127.0.0.1:9000/private", { dir });
    const blocked = await callAeolusMcpTool(
      "aeolus_notify_channel",
      { channel: "ntfy", message: "hello" },
      { dir, fallbackToRoot: false, includeEnv: false },
    );
    expect(blocked.isError).toBe(true);

    setToolSecret("ntfy", "https://ntfy.sh/aeolus-test-topic", { dir });
    setToolSecret("NTFY_TOKEN", "tk_ntfy_secret_token_999", { dir });

    let capturedHeaders: Headers | null = null;
    let capturedBody = "";
    const res = await callAeolusMcpTool(
      "aeolus_notify_channel",
      { channel: "ntfy", title: "Build Green", message: "All checks passed." },
      {
        dir,
        fallbackToRoot: false,
        includeEnv: false,
        fetchFn: (async (_url: string | URL | Request, init?: RequestInit) => {
          capturedHeaders = new Headers(init?.headers);
          capturedBody = String(init?.body ?? "");
          return new Response("ok", { status: 200 });
        }) as typeof fetch,
      },
    );
    expect(res.isError).toBeUndefined();
    expect(res.content[0]!.text).toContain("ntfy");
    expect(capturedHeaders!.get("title")).toBe("Build Green");
    expect(capturedHeaders!.get("authorization")).toBe("Bearer tk_ntfy_secret_token_999");
    expect(capturedBody).toBe("All checks passed.");
  });

  test("aeolus_notify_channel delivers to Pushover and warns if PUSHOVER_USER missing", async () => {
    const dir = makeTempDir();
    setToolSecret("pushover", "po_app_token_12345678", { dir });

    const missingUser = await callAeolusMcpTool(
      "aeolus_notify_channel",
      { channel: "pushover", message: "Alert" },
      { dir, fallbackToRoot: false, includeEnv: false },
    );
    expect(missingUser.isError).toBe(true);
    expect(missingUser.content[0]!.text).toContain("PUSHOVER_USER");

    setToolSecret("PUSHOVER_USER", "po_user_key_87654321", { dir });
    let capturedPayload: Record<string, string> = {};
    const res = await callAeolusMcpTool(
      "aeolus_notify_channel",
      { channel: "pushover", title: "Deploy", message: "v0.2.3 shipped" },
      {
        dir,
        fallbackToRoot: false,
        includeEnv: false,
        fetchFn: (async (url: string | URL | Request, init?: RequestInit) => {
          expect(String(url)).toBe("https://api.pushover.net/1/messages.json");
          capturedPayload = JSON.parse(String(init?.body ?? "{}")) as Record<string, string>;
          return Response.json({ status: 1 });
        }) as typeof fetch,
      },
    );
    expect(res.isError).toBeUndefined();
    expect(capturedPayload.token).toBe("po_app_token_12345678");
    expect(capturedPayload.user).toBe("po_user_key_87654321");
    expect(capturedPayload.title).toBe("Deploy");
    expect(capturedPayload.message).toBe("v0.2.3 shipped");
  });
});

describe("Track 1 — YouTube transcript tool & parsers", () => {
  test("extractYouTubeVideoId parses watch, youtu.be, shorts, embed, and raw 11-char IDs", () => {
    expect(extractYouTubeVideoId("dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(extractYouTubeVideoId("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s")).toBe("dQw4w9WgXcQ");
    expect(extractYouTubeVideoId("https://youtu.be/dQw4w9WgXcQ?si=abc")).toBe("dQw4w9WgXcQ");
    expect(extractYouTubeVideoId("https://youtube.com/shorts/dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(extractYouTubeVideoId("https://www.youtube.com/embed/dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(extractYouTubeVideoId("https://example.com/not-youtube")).toBeNull();
  });

  test("parseYouTubeTranscriptXml and parseYouTubeTranscriptJson3 decode captions cleanly", () => {
    const xml = `<transcript><text start="0.5" dur="2.1">Hello &amp; welcome</text><text start="2.6" dur="3.0">It&#39;s Aeolus!</text></transcript>`;
    const xmlSegs = parseYouTubeTranscriptXml(xml);
    expect(xmlSegs).toHaveLength(2);
    expect(xmlSegs[0]!.text).toBe("Hello & welcome");
    expect(xmlSegs[1]!.text).toBe("It's Aeolus!");

    const srv3 = `<timedtext><body><p t="1000" d="2000"><s>First</s> <s>line</s></p></body></timedtext>`;
    expect(parseYouTubeTranscriptXml(srv3)[0]!.text).toBe("First line");

    const json3 = JSON.stringify({
      events: [
        { tStartMs: 1200, dDurationMs: 2500, segs: [{ utf8: "JSON3 " }, { utf8: "works!" }] },
        { tStartMs: 4000, segs: [{ utf8: "\n" }] },
      ],
    });
    const j3Segs = parseYouTubeTranscriptJson3(json3);
    expect(j3Segs).toHaveLength(1);
    expect(j3Segs[0]!.text).toBe("JSON3 works!");
    expect(j3Segs[0]!.startSec).toBe(1.2);
  });

  test("aeolus_youtube_transcript extracts ytInitialPlayerResponse and returns structured transcript", async () => {
    const playerPayload = {
      videoDetails: { title: "Aeolus Architecture Walkthrough" },
      captions: {
        playerCaptionsTracklistRenderer: {
          captionTracks: [
            {
              baseUrl: "https://www.youtube.com/api/timedtext?v=dQw4w9WgXcQ&lang=en",
              languageCode: "en",
            },
          ],
        },
      },
    };
    const fakeHtml = `<html><script>var ytInitialPlayerResponse = ${JSON.stringify(playerPayload)}; var other = 1;</script></html>`;
    expect(extractYtInitialPlayerResponse(fakeHtml)?.videoDetails).toBeDefined();

    const res = await callAeolusMcpTool(
      "aeolus_youtube_transcript",
      { url: "https://youtu.be/dQw4w9WgXcQ", lang: "en" },
      {
        fetchFn: (async (url: string | URL | Request) => {
          const u = String(url);
          if (u.includes("/watch?")) {
            return new Response(fakeHtml, { status: 200, headers: { "Content-Type": "text/html" } });
          }
          if (u.includes("timedtext")) {
            return Response.json({
              events: [
                { tStartMs: 0, dDurationMs: 1500, segs: [{ utf8: "Welcome to Aeolus." }] },
                { tStartMs: 1500, dDurationMs: 2000, segs: [{ utf8: "Zero-key transcripts work." }] },
              ],
            });
          }
          return new Response("not found", { status: 404 });
        }) as typeof fetch,
      },
    );

    expect(res.isError).toBeUndefined();
    const parsed = JSON.parse(res.content[0]!.text) as {
      videoId: string;
      title: string;
      language: string;
      segmentCount: number;
      transcript: string;
    };
    expect(parsed.videoId).toBe("dQw4w9WgXcQ");
    expect(parsed.title).toBe("Aeolus Architecture Walkthrough");
    expect(parsed.language).toBe("en");
    expect(parsed.segmentCount).toBe(2);
    expect(parsed.transcript).toBe("Welcome to Aeolus. Zero-key transcripts work.");
  });
});

describe("Track 1 — Reading List (Readwise & Raindrop) and Todoist tools", () => {
  test("aeolus_reading_list supports Readwise list, search, and save", async () => {
    const dir = makeTempDir();
    setToolSecret("readwise", "rw_token_test_12345678", { dir });

    const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.includes("/api/v3/list/")) {
        return Response.json({
          results: [
            { id: "1", title: "SQLite WAL Deep Dive", source_url: "https://sqlite.org/wal", author: "D. Hipp" },
            { id: "2", title: "Pixel Art Loops", source_url: "https://example.com/art", author: "Artist" },
          ],
        });
      }
      if (u.includes("/api/v3/save/") && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as { url: string; tags?: string[] };
        return Response.json({ id: "saved-99", url: body.url });
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const listRes = await callAeolusMcpTool(
      "aeolus_reading_list",
      { provider: "readwise", action: "list" },
      { dir, fallbackToRoot: false, includeEnv: false, fetchFn: mockFetch },
    );
    expect(JSON.parse(listRes.content[0]!.text).count).toBe(2);

    const searchRes = await callAeolusMcpTool(
      "aeolus_reading_list",
      { provider: "readwise", action: "search", query: "sqlite" },
      { dir, fallbackToRoot: false, includeEnv: false, fetchFn: mockFetch },
    );
    const searchData = JSON.parse(searchRes.content[0]!.text);
    expect(searchData.count).toBe(1);
    expect(searchData.items[0].title).toContain("SQLite");

    const saveRes = await callAeolusMcpTool(
      "aeolus_reading_list",
      { provider: "readwise", action: "save", url: "https://example.com/paper", tags: ["research"] },
      { dir, fallbackToRoot: false, includeEnv: false, fetchFn: mockFetch },
    );
    expect(JSON.parse(saveRes.content[0]!.text).saved).toBe(true);
  });

  test("aeolus_reading_list supports Raindrop list, search, and save", async () => {
    const dir = makeTempDir();
    setToolSecret("raindrop", "rd_token_test_12345678", { dir });

    const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.includes("/rest/v1/raindrops/0")) {
        return Response.json({
          items: [{ _id: 42, title: "Bun Docs", link: "https://bun.sh", tags: ["dev"] }],
        });
      }
      if (u.endsWith("/rest/v1/raindrop") && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as { link: string; title?: string };
        return Response.json({ item: { _id: 77, link: body.link, title: body.title ?? "" } });
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const searchRes = await callAeolusMcpTool(
      "aeolus_reading_list",
      { provider: "raindrop", action: "search", query: "bun" },
      { dir, fallbackToRoot: false, includeEnv: false, fetchFn: mockFetch },
    );
    expect(JSON.parse(searchRes.content[0]!.text).items[0].id).toBe("42");

    const saveRes = await callAeolusMcpTool(
      "aeolus_reading_list",
      { provider: "raindrop", action: "save", url: "https://example.com/ref", title: "Ref" },
      { dir, fallbackToRoot: false, includeEnv: false, fetchFn: mockFetch },
    );
    expect(JSON.parse(saveRes.content[0]!.text).id).toBe("77");
  });

  test("aeolus_todoist supports list, add, and complete", async () => {
    const dir = makeTempDir();
    setToolSecret("todoist", "td_token_test_1234567890", { dir });

    const seen: string[] = [];
    const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      seen.push(`${init?.method ?? "GET"} ${u}`);
      if (u.includes("/rest/v2/tasks") && (!init?.method || init.method === "GET")) {
        return Response.json([
          { id: "task-1", content: "Ship v0.2.3", priority: 4, due: { string: "today" }, url: "https://todoist.com/t/1" },
        ]);
      }
      if (u.endsWith("/rest/v2/tasks") && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as { content: string; due_string?: string; priority?: number };
        return Response.json({ id: "task-2", content: body.content, priority: body.priority ?? 1, due: { string: body.due_string ?? "" } });
      }
      if (u.endsWith("/rest/v2/tasks/task-2/close") && init?.method === "POST") {
        return new Response(null, { status: 204 });
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const listRes = await callAeolusMcpTool(
      "aeolus_todoist",
      { action: "list", filter: "today" },
      { dir, fallbackToRoot: false, includeEnv: false, fetchFn: mockFetch },
    );
    expect(JSON.parse(listRes.content[0]!.text).tasks[0].content).toBe("Ship v0.2.3");

    const addRes = await callAeolusMcpTool(
      "aeolus_todoist",
      { action: "add", content: "Write release notes", due_string: "tomorrow 9am", priority: 3 },
      { dir, fallbackToRoot: false, includeEnv: false, fetchFn: mockFetch },
    );
    expect(JSON.parse(addRes.content[0]!.text).task.id).toBe("task-2");

    const completeRes = await callAeolusMcpTool(
      "aeolus_todoist",
      { action: "complete", task_id: "task-2" },
      { dir, fallbackToRoot: false, includeEnv: false, fetchFn: mockFetch },
    );
    expect(JSON.parse(completeRes.content[0]!.text).completed).toBe(true);
    expect(seen.some((s) => s.includes("filter=today"))).toBe(true);
  });
});

describe("Track 1 — toolHealth live connection probes & report formatting", () => {
  test("probes ok, 401 invalid (without leaking secret), unconfigured, zero_key, and non-destructive webhooks", async () => {
    const dir = makeTempDir();
    const secretGh = "ghp_superSecretTokenValue987654321";
    const secretExa = "exa_invalid_secret_should_not_leak_999";

    setToolSecret("github", secretGh, { dir });
    setToolSecret("exa", secretExa, { dir });
    setToolSecret("readwise", "rw_valid_token_123456", { dir });
    setToolSecret("discord", "https://discord.com/api/webhooks/12345/abcdef", { dir });
    setToolSecret("slack", "https://hooks.slack.com/services/T0001/B0002/XXXXXXXX", { dir });
    setToolSecret("ntfy", "https://ntfy.sh/aeolus-health-topic", { dir });
    setToolSecret("calendar", "https://example.com/private.ics", { dir });

    const methodsByUrl = new Map<string, string>();
    const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      methodsByUrl.set(u, init?.method ?? "GET");
      if (u === "https://api.github.com/user") {
        return Response.json({ login: "octocat" });
      }
      if (u === "https://api.exa.ai/search") {
        return new Response(`Unauthorized for ${secretExa}`, { status: 401 });
      }
      if (u === "https://readwise.io/api/v2/auth/") {
        return new Response(null, { status: 204 });
      }
      if (u.startsWith("https://discord.com/api/webhooks/")) {
        return Response.json({ name: "Deploy Bot" });
      }
      if (u === "https://ntfy.sh/aeolus-health-topic") {
        return new Response(null, { status: 200 });
      }
      if (u === "https://example.com/private.ics") {
        return new Response("BEGIN:VCALENDAR\nVERSION:2.0\nEND:VCALENDAR", { status: 200 });
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const opts = { dir, fallbackToRoot: false, includeEnv: false, fetchImpl: mockFetch };

    const gh = await testToolConnector("gh", opts);
    expect(gh.status).toBe("ok");
    expect(gh.detail).toContain("@octocat");
    expect(gh.detail).not.toContain(secretGh);

    const exa = await testToolConnector("exa", opts);
    expect(exa.status).toBe("error");
    expect(exa.detail).toContain("401");
    expect(exa.detail).not.toContain(secretExa);

    const rw = await testToolConnector("readwise", opts);
    expect(rw.status).toBe("ok");

    const discord = await testToolConnector("discord", opts);
    expect(discord.status).toBe("ok");
    expect(discord.detail).toContain("Deploy Bot");
    expect(methodsByUrl.get("https://discord.com/api/webhooks/12345/abcdef")).toBe("GET");

    const slack = await testToolConnector("slack", opts);
    expect(slack.status).toBe("ok");

    const ntfy = await testToolConnector("ntfy", opts);
    expect(ntfy.status).toBe("ok");
    expect(methodsByUrl.get("https://ntfy.sh/aeolus-health-topic")).toBe("HEAD");

    const cal = await testToolConnector("calendar", opts);
    expect(cal.status).toBe("ok");
    expect(cal.detail).toContain("BEGIN:VCALENDAR");

    // Zero-key & unconfigured
    const jinaZero = await testToolConnector("jina", opts);
    expect(jinaZero.status).toBe("zero_key");
    expect(jinaZero.detail).toContain("zero-key");

    const ytZero = await testToolConnector("youtube", opts);
    expect(ytZero.status).toBe("zero_key");

    const unconf = await testToolConnector("todoist", opts);
    expect(unconf.status).toBe("unconfigured");

    // onlyConfigured tests only configured secret connectors
    const configuredOnly = await testAllToolConnectors({ ...opts, onlyConfigured: true });
    expect(configuredOnly.length).toBe(7);
    expect(configuredOnly.every((r) => r.status === "ok" || r.status === "error")).toBe(true);

    // Report formatting
    const report = formatToolHealthReport([gh, exa, jinaZero, unconf]);
    expect(report).toContain("Aeolus Connector Health");
    expect(report).toContain("🟢 1 ok");
    expect(report).toContain("⚡ 1 zero-key");
    expect(report).toContain("🔴 1 error");
    expect(report).toContain("○ 1 unconfigured");
    expect(report).toContain("@octocat");
    expect(report).not.toContain(secretGh);
    expect(report).not.toContain(secretExa);
  });

  test("SSRF blocks private calendar & ntfy URLs in health probes without calling fetch", async () => {
    const dir = makeTempDir();
    setToolSecret("calendar", "http://169.254.169.254/latest/meta-data", { dir });
    setToolSecret("ntfy", "http://127.0.0.1:8080/topic", { dir });
    let fetchCalled = false;
    const mockFetch = (async () => {
      fetchCalled = true;
      return new Response("ok");
    }) as unknown as typeof fetch;

    const opts = { dir, fallbackToRoot: false, includeEnv: false, fetchImpl: mockFetch };
    const cal = await testToolConnector("calendar", opts);
    const ntfy = await testToolConnector("ntfy", opts);
    expect(cal.status).toBe("error");
    expect(ntfy.status).toBe("error");
    expect(fetchCalled).toBe(false);
  });
});
