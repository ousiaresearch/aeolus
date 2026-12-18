import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RemoteAcpBridge } from "../src/remote/acpBridge.js";
import { buildMobileAppHtml } from "../src/remote/mobileAppHtml.js";
import { createMobileWebFetchHandler } from "../src/remote/webServer.js";
import { TOOL_VAULT_FILENAME } from "../src/store/toolVault.js";
import { MCP_HUB_FILENAME } from "../src/store/mcpHub.js";

function makeFakeBridge(profileDir: string): RemoteAcpBridge {
  return {
    getOnboardingDir: () => profileDir,
    getSnapshot: () => ({
      cwd: profileDir,
      connected: true,
      sessionId: "sess-test-conn",
      sessions: [],
      messages: [],
      pendingApproval: null,
      model: "gemini-2.5-pro",
      effort: "medium",
      paused: false,
      running: false,
      agentName: "Aeolus",
    }),
    broadcastSnapshot: () => {},
  } as unknown as RemoteAcpBridge;
}

describe("v0.2.3 PWA Connections API & Field Instrument Sheet", () => {
  const TOKEN = "test-connections-bearer-token-2026";
  const authHeaders = {
    Authorization: `Bearer ${TOKEN}`,
    "Content-Type": "application/json",
  };

  test("rejects unauthenticated requests with 401 and cross-origin POSTs with 403 on all 4 endpoints", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aeolus-pwa-conn-auth-"));
    try {
      const handler = createMobileWebFetchHandler({
        bridge: makeFakeBridge(dir),
        token: TOKEN,
        mcpActionOpts: {
          syncAgy: false,
          fallbackToRoot: false,
          includeEnv: false,
          env: {},
          profile: "test-auth",
        },
      });

      const unauthReqs = [
        new Request("http://127.0.0.1:4199/api/connections", { method: "GET" }),
        new Request("http://127.0.0.1:4199/api/connections/test", {
          method: "POST",
          body: JSON.stringify({ target: "all" }),
        }),
        new Request("http://127.0.0.1:4199/api/connections/secret", {
          method: "POST",
          body: JSON.stringify({ action: "set", key: "exa", value: "sk-test-12345678" }),
        }),
        new Request("http://127.0.0.1:4199/api/connections/mcp", {
          method: "POST",
          body: JSON.stringify({ action: "install", id: "context7" }),
        }),
      ];

      for (const req of unauthReqs) {
        const res = await handler(req);
        expect(res).toBeDefined();
        expect(res!.status).toBe(401);
        expect(res!.headers.get("cache-control")).toBe("no-store");
      }

      // Cross-origin POST blocked with 403 even with valid token
      const crossOrigin = await handler(
        new Request("http://127.0.0.1:4199/api/connections/secret", {
          method: "POST",
          headers: {
            ...authHeaders,
            Origin: "https://evil.example",
          },
          body: JSON.stringify({ action: "set", key: "exa", value: "sk-evil-12345678" }),
        }),
      );
      expect(crossOrigin!.status).toBe(403);
      expect(crossOrigin!.headers.get("cache-control")).toBe("no-store");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("GET /api/connections returns connectors + 14 curated MCP recipes (excluding removed recipes) and never leaks raw secrets", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aeolus-pwa-conn-get-"));
    const rawExaSecret = "exa_live_SUPER_SECRET_RAW_VALUE_987654321";
    const rawComposioSecret = "cmp_live_SUPER_SECRET_COMPOSIO_11223344";

    try {
      const handler = createMobileWebFetchHandler({
        bridge: makeFakeBridge(dir),
        token: TOKEN,
        mcpActionOpts: {
          syncAgy: false,
          fallbackToRoot: false,
          includeEnv: false,
          env: {},
          profile: "test-get",
        },
      });

      // Store two secrets via POST /api/connections/secret
      const setExa = await handler(
        new Request("http://127.0.0.1:4199/api/connections/secret", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ action: "set", key: "exa", value: rawExaSecret }),
        }),
      );
      expect(setExa!.status).toBe(200);
      const setExaText = await setExa!.text();
      expect(setExaText).not.toContain(rawExaSecret);

      const setComposio = await handler(
        new Request("http://127.0.0.1:4199/api/connections/secret", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ action: "set", key: "composio", value: rawComposioSecret }),
        }),
      );
      expect(setComposio!.status).toBe(200);
      const setComposioText = await setComposio!.text();
      expect(setComposioText).not.toContain(rawComposioSecret);

      // Query GET /api/connections
      const res = await handler(
        new Request("http://127.0.0.1:4199/api/connections", {
          method: "GET",
          headers: { Authorization: `Bearer ${TOKEN}` },
        }),
      );
      expect(res!.status).toBe(200);
      expect(res!.headers.get("cache-control")).toBe("no-store");

      const rawJson = await res!.text();
      expect(rawJson).not.toContain(rawExaSecret);
      expect(rawJson).not.toContain(rawComposioSecret);

      const body = JSON.parse(rawJson);
      expect(body.ok).toBe(true);
      expect(Array.isArray(body.connectors)).toBe(true);
      expect(body.connectors.length).toBeGreaterThan(10);

      const exa = body.connectors.find((c: { id: string }) => c.id === "exa");
      expect(exa).toBeDefined();
      expect(exa.configured).toBe(true);
      expect(exa.source).toBe("profile");
      expect(typeof exa.masked).toBe("string");
      expect(exa.masked).not.toBe(rawExaSecret);

      const zeroKey = body.connectors.find((c: { zeroKey: boolean }) => c.zeroKey === true);
      expect(zeroKey).toBeDefined();

      expect(body.composio.configured).toBe(true);
      expect(typeof body.composio.userId).toBe("string");
      expect((body.composio as Record<string, unknown>).apiKey).toBeUndefined();

      // Verify MCP catalog has 14 recipes and excludes supabase/vercel/stripe/home-assistant
      const catalogIds: string[] = body.mcp.catalog.map((r: { id: string }) => r.id);
      expect(catalogIds.length).toBe(14);
      for (const expectedId of [
        "context7",
        "firecrawl",
        "playwright",
        "github",
        "postgres",
        "sqlite",
        "cloudflare",
        "sentry",
        "figma",
        "tailscale",
        "notion",
        "obsidian",
        "linear",
        "slack",
      ]) {
        expect(catalogIds).toContain(expectedId);
      }
      for (const excludedId of ["supabase", "vercel", "stripe", "home-assistant"]) {
        expect(catalogIds).not.toContain(excludedId);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("POST /api/connections/secret persists in 0o600 vault, supports set + unset, and never echoes raw secret", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aeolus-pwa-conn-secret-"));
    const rawSecret = "fc_live_secret_value_XYZ_44556677";

    try {
      const handler = createMobileWebFetchHandler({
        bridge: makeFakeBridge(dir),
        token: TOKEN,
        mcpActionOpts: {
          syncAgy: false,
          fallbackToRoot: false,
          includeEnv: false,
          env: {},
          profile: "test-secret",
        },
      });

      // Set secret
      const setRes = await handler(
        new Request("http://127.0.0.1:4199/api/connections/secret", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ action: "set", key: "firecrawl", value: rawSecret }),
        }),
      );
      expect(setRes!.status).toBe(200);
      expect(setRes!.headers.get("cache-control")).toBe("no-store");
      const setRawText = await setRes!.text();
      expect(setRawText).not.toContain(rawSecret);
      const setJson = JSON.parse(setRawText);
      expect(setJson.ok).toBe(true);
      expect(setJson.key).toBe("FIRECRAWL_API_KEY");
      expect(typeof setJson.masked).toBe("string");

      // Check 0o600 permissions on vault file
      const vaultPath = join(dir, TOOL_VAULT_FILENAME);
      expect(existsSync(vaultPath)).toBe(true);
      const mode = statSync(vaultPath).mode & 0o777;
      expect(mode).toBe(0o600);

      // Error path with multiline secret MUST NOT echo the raw secret
      const badSecret = "line1_SECRET_TOKEN\nline2_SECRET_TOKEN";
      const badRes = await handler(
        new Request("http://127.0.0.1:4199/api/connections/secret", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ action: "set", key: "firecrawl", value: badSecret }),
        }),
      );
      expect(badRes!.status).toBe(400);
      const badText = await badRes!.text();
      expect(badText).not.toContain("line1_SECRET_TOKEN");
      expect(badText).not.toContain("line2_SECRET_TOKEN");

      // Unset secret
      const unsetRes = await handler(
        new Request("http://127.0.0.1:4199/api/connections/secret", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ action: "unset", key: "FIRECRAWL_API_KEY" }),
        }),
      );
      expect(unsetRes!.status).toBe(200);
      const unsetJson = await unsetRes!.json();
      expect(unsetJson.ok).toBe(true);
      expect(unsetJson.key).toBe("FIRECRAWL_API_KEY");

      const vaultData = JSON.parse(readFileSync(vaultPath, "utf8"));
      expect(vaultData.secrets.FIRECRAWL_API_KEY).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("POST /api/connections/mcp handles install, disable, enable, rm without touching host mcp_config.json", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aeolus-pwa-conn-mcp-"));
    const recordedArgvs: string[][] = [];

    try {
      const handler = createMobileWebFetchHandler({
        bridge: makeFakeBridge(dir),
        token: TOKEN,
        mcpActionOpts: {
          syncAgy: true,
          profile: "isolated-pwa-test",
          fallbackToRoot: false,
          includeEnv: false,
          env: {},
          whichCmd: () => "/usr/bin/npx",
          runCmd: (argv) => {
            recordedArgvs.push(argv);
            return { exitCode: 0, stdout: "ok", stderr: "" };
          },
        },
      });

      // Install firecrawl
      const instRes = await handler(
        new Request("http://127.0.0.1:4199/api/connections/mcp", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ action: "install", id: "firecrawl" }),
        }),
      );
      expect(instRes!.status).toBe(200);
      expect(instRes!.headers.get("cache-control")).toBe("no-store");
      const instJson = await instRes!.json();
      expect(instJson.ok).toBe(true);
      expect(instJson.mcp.installed.length).toBe(1);
      expect(instJson.mcp.installed[0].id).toBe("firecrawl");
      expect(instJson.mcp.installed[0].enabled).toBe(true);
      expect(instJson.mcp.installed[0].missingRequiredKeys).toContain("FIRECRAWL_API_KEY");
      expect(existsSync(join(dir, MCP_HUB_FILENAME))).toBe(true);
      expect(recordedArgvs[0]).toContain("add");
      expect(recordedArgvs[0]).toContain("firecrawl");
      expect(recordedArgvs[0]).toContain("--profile");
      expect(recordedArgvs[0]).toContain("isolated-pwa-test");

      // Disable firecrawl
      const disRes = await handler(
        new Request("http://127.0.0.1:4199/api/connections/mcp", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ action: "disable", id: "firecrawl" }),
        }),
      );
      expect(disRes!.status).toBe(200);
      const disJson = await disRes!.json();
      expect(disJson.ok).toBe(true);
      expect(disJson.mcp.installed[0].enabled).toBe(false);
      expect(recordedArgvs[1]).toEqual(["agy", "mcp", "disable", "firecrawl"]);

      // Enable firecrawl
      const enRes = await handler(
        new Request("http://127.0.0.1:4199/api/connections/mcp", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ action: "enable", id: "firecrawl" }),
        }),
      );
      expect(enRes!.status).toBe(200);
      const enJson = await enRes!.json();
      expect(enJson.ok).toBe(true);
      expect(enJson.mcp.installed[0].enabled).toBe(true);
      expect(recordedArgvs[2]).toEqual(["agy", "mcp", "enable", "firecrawl"]);

      // Remove firecrawl
      const rmRes = await handler(
        new Request("http://127.0.0.1:4199/api/connections/mcp", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ action: "rm", id: "firecrawl" }),
        }),
      );
      expect(rmRes!.status).toBe(200);
      const rmJson = await rmRes!.json();
      expect(rmJson.ok).toBe(true);
      expect(rmJson.mcp.installed.length).toBe(0);
      expect(recordedArgvs[3]).toEqual(["agy", "mcp", "remove", "firecrawl"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("POST /api/connections/test and /api/action tools_command test return structured results and report", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aeolus-pwa-conn-test-"));
    const fakeFetch: typeof fetch = (async () =>
      new Response(JSON.stringify({ results: [{ title: "ok" }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })) as unknown as typeof fetch;

    try {
      const handler = createMobileWebFetchHandler({
        bridge: makeFakeBridge(dir),
        token: TOKEN,
        mcpActionOpts: {
          syncAgy: false,
          profile: "test-probe",
          fallbackToRoot: false,
          includeEnv: false,
          env: {},
          whichCmd: () => "/usr/bin/npx",
        },
        toolHealthFetchImpl: fakeFetch,
      });

      // Configure exa key first
      await handler(
        new Request("http://127.0.0.1:4199/api/connections/secret", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ action: "set", key: "exa", value: "exa-probe-secret-key-9999" }),
        }),
      );

      // Single-target live probe
      const singleRes = await handler(
        new Request("http://127.0.0.1:4199/api/connections/test", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ target: "exa" }),
        }),
      );
      expect(singleRes!.status).toBe(200);
      expect(singleRes!.headers.get("cache-control")).toBe("no-store");
      const singleText = await singleRes!.text();
      expect(singleText).not.toContain("exa-probe-secret-key-9999");
      const singleJson = JSON.parse(singleText);
      expect(singleJson.ok).toBe(true);
      expect(singleJson.results.length).toBe(1);
      expect(singleJson.results[0].id).toBe("exa");
      expect(singleJson.results[0].status).toBe("ok");
      expect(typeof singleJson.results[0].latencyMs).toBe("number");
      expect(singleJson.mcpDoctor).toBeDefined();
      expect(typeof singleJson.report).toBe("string");
      expect(singleJson.report).toContain("Exa");

      // Full probe (target: "all")
      const allRes = await handler(
        new Request("http://127.0.0.1:4199/api/connections/test", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ target: "all" }),
        }),
      );
      expect(allRes!.status).toBe(200);
      const allJson = await allRes!.json();
      expect(allJson.ok).toBe(true);
      expect(allJson.results.length).toBeGreaterThan(10);
      expect(typeof allJson.report).toBe("string");

      // /api/action tools_command "test exa" wires outcome.testTarget
      const actionRes = await handler(
        new Request("http://127.0.0.1:4199/api/action", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ type: "tools_command", args: "test exa" }),
        }),
      );
      expect(actionRes!.status).toBe(200);
      const actionJson = await actionRes!.json();
      expect(actionJson.ok).toBe(true);
      expect(actionJson.message).toContain("Aeolus Connector Health");
      expect(actionJson.message).toContain("Exa");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("buildMobileAppHtml() renders valid inline JS and wires Connections sheet + all 4 API routes", () => {
    const html = buildMobileAppHtml();

    expect(html).toContain('data-sheet="connections"');
    expect(html).toContain("loadConnectionsSheet");
    expect(html).toContain('"/api/connections"');
    expect(html).toContain('"/api/connections/test"');
    expect(html).toContain('"/api/connections/secret"');
    expect(html).toContain('"/api/connections/mcp"');
    expect(html).toContain('inp.type = "password"');
    expect(html).toContain('inp.autocomplete = "off"');

    // Verify extracted inline <script> parses cleanly via new Function(js)
    const scriptMatches = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)];
    expect(scriptMatches.length).toBeGreaterThan(0);
    for (const match of scriptMatches) {
      const js = match[1]?.trim() ?? "";
      if (!js) continue;
      expect(() => new Function(js)).not.toThrow();
    }

    // Verify zero emojis in our new Connections sheet implementation
    const connFnStart = html.indexOf("async function loadConnectionsSheet");
    const connFnEnd = html.indexOf("async function loadRemindersSheet");
    expect(connFnStart).toBeGreaterThan(0);
    expect(connFnEnd).toBeGreaterThan(connFnStart);
    const connSlice = html.slice(connFnStart, connFnEnd);
    expect(/\p{Extended_Pictographic}/u.test(connSlice)).toBe(false);
  });
});
