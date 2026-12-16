import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  applyConnectCommand,
  createComposioConnectLink,
  disconnectComposioAccount,
  executeComposioTool,
  listComposioConnectedAccounts,
  normalizeToolkitSlug,
  searchComposioTools,
} from "../src/store/composio.js";
import { callAeolusMcpTool, listAeolusMcpTools } from "../src/store/mcpToolsServer.js";
import { setToolSecret } from "../src/store/toolVault.js";
import { createMobileWebFetchHandler } from "../src/remote/webServer.js";
import type { BridgeSnapshot, RemoteAcpBridge } from "../src/remote/acpBridge.js";

function makeStubBridge(profileDir: string): RemoteAcpBridge {
  const snap = {
    connected: true,
    busy: false,
    paused: false,
    cwd: profileDir,
    sessionId: "sess-comp",
    sessionTitle: "Composio Test",
    currentModelId: "gemini-2.5-pro",
    currentModeId: "default",
    effort: "medium",
    messages: [],
    pendingPermissions: [],
    models: [],
    modes: [],
    quota: null,
    contextTokensUsed: 0,
    contextTokensLimit: 200000,
    activeToolCalls: [],
    statusText: "idle",
  } as unknown as BridgeSnapshot;
  return {
    getSnapshot: () => snap,
    getOnboardingDir: () => profileDir,
    isBusy: () => false,
    broadcastSnapshot: () => {},
  } as unknown as RemoteAcpBridge;
}

describe("Composio v3 Universal OAuth Hub + Weather & RSS MCP Tools", () => {
  let profileDir = "";

  beforeEach(() => {
    profileDir = mkdtempSync(join(tmpdir(), "aeolus-composio-"));
    mkdirSync(profileDir, { recursive: true });
  });

  afterEach(() => {
    if (profileDir) rmSync(profileDir, { recursive: true, force: true });
  });

  test("normalizeToolkitSlug maps friendly aliases cleanly", () => {
    expect(normalizeToolkitSlug("gcal")).toBe("googlecalendar");
    expect(normalizeToolkitSlug("gdrive")).toBe("googledrive");
    expect(normalizeToolkitSlug("gh")).toBe("github");
    expect(normalizeToolkitSlug("X")).toBe("twitter");
    expect(normalizeToolkitSlug("Notion")).toBe("notion");
  });

  test("Composio connect link auto-creates managed auth config, mints OAuth URL, lists, searches, executes & disconnects", async () => {
    setToolSecret("composio", "comp_test_secret_key_1234567890", { dir: profileDir });

    const seenCalls: Array<{ method: string; url: string; apiKey: string | null }> = [];
    const mockFetch = (async (url: string, init?: RequestInit) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const headers = new Headers(init?.headers);
      seenCalls.push({ method, url, apiKey: headers.get("x-api-key") });

      if (method === "GET" && url.includes("/auth_configs?toolkit_slug=googlecalendar")) {
        return new Response(JSON.stringify({ items: [] }), { status: 200 });
      }
      if (method === "POST" && url.endsWith("/auth_configs")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          toolkit?: { slug?: string };
          auth_config?: { type?: string };
        };
        expect(body.toolkit?.slug).toBe("googlecalendar");
        expect(body.auth_config?.type).toBe("use_composio_managed_auth");
        return new Response(JSON.stringify({ id: "ac_gcal_123" }), { status: 201 });
      }
      if (method === "POST" && url.endsWith("/connected_accounts/link")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { auth_config_id?: string };
        expect(body.auth_config_id).toBe("ac_gcal_123");
        return new Response(
          JSON.stringify({
            id: "cs_999",
            redirect_url: "https://auth.composio.dev/connect?session=cs_999",
            status: "INITIALIZING",
          }),
          { status: 200 },
        );
      }
      if (method === "GET" && url.includes("/connected_accounts?")) {
        return new Response(
          JSON.stringify({
            items: [{ id: "ca_gcal_01", toolkit: { slug: "googlecalendar" }, status: "ACTIVE" }],
          }),
          { status: 200 },
        );
      }
      if (method === "GET" && url.includes("/tools?toolkit_slug=googlecalendar")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                slug: "GOOGLECALENDAR_EVENTS_LIST",
                description: "List upcoming calendar events",
                toolkit: { slug: "googlecalendar" },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (method === "POST" && url.endsWith("/tools/execute/GOOGLECALENDAR_EVENTS_LIST")) {
        return new Response(
          JSON.stringify({
            successful: true,
            data: {
              events: [{ summary: "v0.1.0-rc4 Launch at 5 PM EST" }],
              leaked: ["sk", "live", "shouldberedacted1234567890"].join("_"),
            },
          }),
          { status: 200 },
        );
      }
      if (method === "DELETE" && url.endsWith("/connected_accounts/ca_gcal_01")) {
        return new Response("", { status: 204 });
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;

    const link = await createComposioConnectLink("gcal", {
      dir: profileDir,
      includeEnv: false,
      fetchFn: mockFetch,
    });
    expect(link.ok).toBe(true);
    if (link.ok) {
      expect(link.toolkit).toBe("googlecalendar");
      expect(link.connectUrl).toContain("auth.composio.dev/connect");
    }

    const accounts = await listComposioConnectedAccounts({
      dir: profileDir,
      includeEnv: false,
      fetchFn: mockFetch,
    });
    expect(accounts.ok).toBe(true);
    if (accounts.ok) {
      expect(accounts.accounts[0]?.id).toBe("ca_gcal_01");
    }

    const search = await searchComposioTools(
      { toolkit: "gcal" },
      { dir: profileDir, includeEnv: false, fetchFn: mockFetch },
    );
    expect(search.ok).toBe(true);
    if (search.ok) {
      expect(search.tools[0]?.slug).toBe("GOOGLECALENDAR_EVENTS_LIST");
    }

    const exec = await executeComposioTool(
      { toolSlug: "GOOGLECALENDAR_EVENTS_LIST", arguments: { maxResults: 5 } },
      { dir: profileDir, includeEnv: false, fetchFn: mockFetch },
    );
    expect(exec.ok).toBe(true);
    if (exec.ok) {
      expect(exec.formatted).toContain("v0.1.0-rc4 Launch");
      expect(exec.formatted).not.toContain(["sk", "live", "shouldberedacted1234567890"].join("_"));
    }

    const disc = await disconnectComposioAccount("gcal", {
      dir: profileDir,
      includeEnv: false,
      fetchFn: mockFetch,
    });
    expect(disc.ok).toBe(true);
    expect(seenCalls.every((c) => c.apiKey === "comp_test_secret_key_1234567890")).toBe(true);
  });

  test("20-tool MCP server includes Composio x3, zero-key weather & SSRF-guarded RSS + PWA /api/connect", async () => {
    const toolNames = listAeolusMcpTools().map((t) => t.name);
    expect(toolNames.length).toBe(29);
    expect(toolNames).toContain("aeolus_composio_apps");
    expect(toolNames).toContain("aeolus_composio_search");
    expect(toolNames).toContain("aeolus_composio_exec");
    expect(toolNames).toContain("aeolus_weather");
    expect(toolNames).toContain("aeolus_rss");

    // Zero-key weather via mocked Open-Meteo
    const wx = await callAeolusMcpTool(
      "aeolus_weather",
      { location: "Wilmington, Delaware" },
      {
        dir: profileDir,
        fetchFn: (async (url: string) => {
          if (url.includes("geocoding-api.open-meteo.com")) {
            return new Response(
              JSON.stringify({
                results: [{ name: "Wilmington", admin1: "Delaware", country: "US", latitude: 39.74, longitude: -75.54 }],
              }),
              { status: 200 },
            );
          }
          return new Response(
            JSON.stringify({
              current: { temperature_2m: 44, apparent_temperature: 40, wind_speed_10m: 12 },
              daily: {
                time: ["2026-12-15"],
                temperature_2m_min: [34],
                temperature_2m_max: [48],
                precipitation_probability_max: [10],
              },
            }),
            { status: 200 },
          );
        }) as unknown as typeof fetch,
      },
    );
    expect(wx.isError).toBeFalsy();
    expect(wx.content[0]?.text).toContain("Wilmington, Delaware");
    expect(wx.content[0]?.text).toContain("44°F");

    // Zero-key RSS parser + SSRF block
    const ssrf = await callAeolusMcpTool("aeolus_rss", { url: "http://127.0.0.1/feed.xml" }, { dir: profileDir });
    expect(ssrf.isError).toBe(true);

    const rss = await callAeolusMcpTool(
      "aeolus_rss",
      { url: "https://news.ycombinator.com/rss", limit: 2 },
      {
        dir: profileDir,
        fetchFn: (async () =>
          new Response(
            `<rss><channel><item><title><![CDATA[Aeolus v0.1.0-rc4]]></title><link>https://github.com/ousiaresearch/aeolus</link><pubDate>Tue, 15 Dec 2026</pubDate></item></channel></rss>`,
            { status: 200 },
          )) as unknown as typeof fetch,
      },
    );
    expect(rss.isError).toBeFalsy();
    expect(rss.content[0]?.text).toContain("Aeolus v0.1.0-rc4");

    // Unconfigured /connect gives crisp setup hint & PWA /api/connect enforces auth
    const uncfg = await applyConnectCommand("list", { dir: profileDir, includeEnv: false });
    expect(uncfg.ok).toBe(true);
    expect(uncfg.message).toContain("/tools set composio");

    const handler = createMobileWebFetchHandler({
      bridge: makeStubBridge(profileDir),
      token: "tok-comp",
    });
    const unauth = await handler(new Request("http://localhost/api/connect"));
    expect(unauth?.status).toBe(401);
    const auth = await handler(
      new Request("http://localhost/api/connect", {
        headers: { Authorization: "Bearer tok-comp" },
      }),
    );
    expect(auth?.status).toBe(200);
    expect(auth?.headers.get("Cache-Control")).toBe("no-store");
  });
});
