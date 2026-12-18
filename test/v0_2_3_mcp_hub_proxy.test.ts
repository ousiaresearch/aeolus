import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BUILTIN_MCP_RECIPES,
  applyMcpCommand,
  buildAgyProxyRegistration,
  doctorMcpServers,
  findMcpRecipe,
  getMcpHubPath,
  getMcpHubSnapshot,
  installCuratedMcpServer,
  listInstalledMcpServers,
  loadMcpHub,
  validateMcpEndpointUrl,
  validateMcpServerId,
} from "../src/store/mcpHub.js";
import {
  forwardHttpMcpJsonRpc,
  resolveMcpProxySecrets,
  runAeolusMcpProxy,
} from "../src/store/mcpProxy.js";
import { setToolSecret } from "../src/store/toolVault.js";

const tempDirs: string[] = [];

function makeTempDir(prefix = "aeolus-mcp-hub-test-"): string {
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

describe("Managed MCP Hub catalog & security validation", () => {
  test("curated catalog has exactly 14 recipes and excludes supabase, vercel, stripe, home-assistant", () => {
    expect(BUILTIN_MCP_RECIPES.length).toBe(14);
    const ids = new Set(BUILTIN_MCP_RECIPES.map((r) => r.id));
    expect(ids.size).toBe(14);

    for (const requiredId of [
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
      expect(findMcpRecipe(requiredId)).toBeDefined();
    }

    for (const excludedId of ["supabase", "vercel", "stripe", "home-assistant"]) {
      expect(ids.has(excludedId)).toBe(false);
      expect(findMcpRecipe(excludedId)).toBeUndefined();
    }
  });

  test("validates MCP server IDs strictly (rejects traversal, reserved, uppercase, spaces, control chars)", () => {
    expect(validateMcpServerId("firecrawl").ok).toBe(true);
    expect(validateMcpServerId("my_custom-mcp01").ok).toBe(true);

    for (const bad of [
      "",
      "../evil",
      "foo/bar",
      "foo\\bar",
      "aeolus-tools",
      "aeolus-guard_aeolus-tools",
      "has space",
      "UpperCase",
      "bad\nid",
      "-leading-dash",
    ]) {
      expect(validateMcpServerId(bad).ok).toBe(false);
    }
  });

  test("enforces HTTPS for remote endpoints while allowing http:// ONLY on loopback", () => {
    expect(validateMcpEndpointUrl("https://mcp.sentry.dev/mcp").ok).toBe(true);
    expect(validateMcpEndpointUrl("http://127.0.0.1:9999/mcp").ok).toBe(true);
    expect(validateMcpEndpointUrl("http://localhost:8080/mcp").ok).toBe(true);
    expect(validateMcpEndpointUrl("http://[::1]:9999/mcp").ok).toBe(true);

    expect(validateMcpEndpointUrl("http://example.com/mcp").ok).toBe(false);
    expect(validateMcpEndpointUrl("http://10.0.0.5:8080/mcp").ok).toBe(false);
    expect(validateMcpEndpointUrl("https://user:secret@example.com/mcp").ok).toBe(false);
    expect(validateMcpEndpointUrl("https://user@example.com/mcp").ok).toBe(false);
    expect(validateMcpEndpointUrl("ftp://example.com/mcp").ok).toBe(false);
    expect(validateMcpEndpointUrl("https://example.com/mcp\nX-Injected: 1").ok).toBe(false);
  });

  test("quarantines corrupt mcp-hub.json cleanly on load", () => {
    const dir = makeTempDir();
    const hubPath = getMcpHubPath(dir);
    writeFileSync(hubPath, "{corrupt json!!!", "utf8");

    const origWarn = console.warn;
    const warnings: string[] = [];
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map(String).join(" "));
    };
    try {
      const loaded = loadMcpHub(dir);
      expect(loaded.version).toBe(1);
      expect(Object.keys(loaded.servers)).toEqual([]);
    } finally {
      console.warn = origWarn;
    }

    const files = readdirSync(dir);
    expect(files.some((f) => f.startsWith("mcp-hub.json.corrupt-"))).toBe(true);
    expect(warnings.some((w) => w.includes("quarantined"))).toBe(true);
  });
});

describe("Managed MCP Hub lifecycle & zero-plaintext guarantees", () => {
  test("install, custom add (--cmd and --url --secret), enable, disable, rm, doctor, and snapshot never leak secrets", () => {
    const dir = makeTempDir();
    const firecrawlSecret = "fc-super-secret-firecrawl-9988776655";
    const stdioSecret = "sk-custom-stdio-secret-1122334455";
    const httpSecret = "tok-custom-http-secret-5566778899";
    const allSecrets = [firecrawlSecret, stdioSecret, httpSecret];

    expect(setToolSecret("FIRECRAWL_API_KEY", firecrawlSecret, { dir }).ok).toBe(true);
    expect(setToolSecret("MY_STDIO_TOKEN", stdioSecret, { dir }).ok).toBe(true);
    expect(setToolSecret("MY_HTTP_TOKEN", httpSecret, { dir }).ok).toBe(true);

    const recordedCalls: string[][] = [];
    const mockRunCmd = (argv: string[]) => {
      recordedCalls.push(argv);
      return { exitCode: 0, stdout: "ok", stderr: "" };
    };
    const commonOpts = {
      dir,
      rootDir: dir,
      fallbackToRoot: false,
      includeEnv: false,
      profile: "work",
      execPath: "/usr/local/bin/aeolus",
      forceCompiled: true,
      runCmd: mockRunCmd,
      whichCmd: (cmd: string) => (cmd === "npx" || cmd === "node" ? `/usr/bin/${cmd}` : null),
    };

    // 1. Install curated recipe (`firecrawl`)
    const inst = applyMcpCommand("install firecrawl", commonOpts);
    expect(inst.ok).toBe(true);
    expect(inst.mutated).toBe(true);
    expect(inst.requiresRestartHint).toBe(true);

    // Check proxy registration argv structure
    const reg = buildAgyProxyRegistration("firecrawl", commonOpts);
    expect(reg.argv).toEqual([
      "agy",
      "mcp",
      "add",
      "--type",
      "stdio",
      "firecrawl",
      "--",
      "/usr/local/bin/aeolus",
      "--profile",
      "work",
      "mcp-proxy",
      "firecrawl",
    ]);
    expect(recordedCalls[0]).toEqual(reg.argv);

    // Check file permissions (0o600)
    const hubMode = statSync(getMcpHubPath(dir)).mode & 0o777;
    expect(hubMode).toBe(0o600);

    // 2. Add custom stdio server via --cmd & --secret
    const addStdio = applyMcpCommand(
      'add my-stdio --cmd "node /opt/custom-mcp/index.js --stdio" --secret SERVICE_TOKEN=MY_STDIO_TOKEN',
      commonOpts,
    );
    expect(addStdio.ok).toBe(true);

    // 3. Add custom HTTP server via --url & --secret
    const addHttp = applyMcpCommand(
      "add my-http --url https://mcp.example.com/mcp --secret X-Api-Key=MY_HTTP_TOKEN",
      commonOpts,
    );
    expect(addHttp.ok).toBe(true);

    // 4. Reject insecure remote HTTP URL
    const badHttp = applyMcpCommand(
      "add bad-http --url http://example.com/mcp --secret X-Api-Key=MY_HTTP_TOKEN",
      commonOpts,
    );
    expect(badHttp.ok).toBe(false);

    // 5. Disable & enable
    const dis = applyMcpCommand("disable my-stdio", commonOpts);
    expect(dis.ok).toBe(true);
    expect(recordedCalls.at(-1)).toEqual(["agy", "mcp", "disable", "my-stdio"]);

    const en = applyMcpCommand("enable my-stdio", commonOpts);
    expect(en.ok).toBe(true);
    expect(recordedCalls.at(-1)).toEqual(["agy", "mcp", "enable", "my-stdio"]);

    // 6. Doctor checks all installed servers & masks secrets
    const docReport = doctorMcpServers(undefined, commonOpts);
    expect(docReport.ok).toBe(true);
    expect(docReport.checked).toBe(3);
    expect(docReport.healthy).toBe(3);

    const docCmd = applyMcpCommand("doctor", commonOpts);
    expect(docCmd.ok).toBe(true);

    // 7. Snapshot for PWA /api/connections
    const snap = getMcpHubSnapshot(commonOpts);
    expect(snap.summary.catalogCount).toBe(14);
    expect(snap.summary.installedCount).toBe(3);
    expect(snap.summary.enabledCount).toBe(3);
    expect(snap.summary.readyCount).toBe(3);
    expect(snap.installed.every((s) => s.secretsReady)).toBe(true);

    // 8. Verify ZERO raw secret values in agy argv, mcp-hub.json, doctor output, or PWA snapshot!
    const allArgvText = recordedCalls.map((c) => c.join(" ")).join("\n");
    const hubDiskText = readFileSync(getMcpHubPath(dir), "utf8");
    const snapText = JSON.stringify(snap);
    const doctorText = `${JSON.stringify(docReport)}\n${docCmd.message}`;

    for (const secret of allSecrets) {
      expect(allArgvText).not.toContain(secret);
      expect(hubDiskText).not.toContain(secret);
      expect(snapText).not.toContain(secret);
      expect(doctorText).not.toContain(secret);
    }

    // 9. Remove server
    const rmRes = applyMcpCommand("rm my-http", commonOpts);
    expect(rmRes.ok).toBe(true);
    expect(recordedCalls.at(-1)).toEqual(["agy", "mcp", "remove", "my-http"]);
    expect(listInstalledMcpServers(dir).map((s) => s.id)).toEqual(["firecrawl", "my-stdio"]);
  });
});

describe("MCP Secret Vault Proxy (resolveMcpProxySecrets & HTTP/SSE forwarding)", () => {
  test("resolveMcpProxySecrets fails closed when required secrets are missing and resolves cleanly when present", () => {
    const dir = makeTempDir();
    const res = installCuratedMcpServer("sentry", {
      dir,
      rootDir: dir,
      fallbackToRoot: false,
      includeEnv: false,
      syncAgy: false,
    });
    expect(res.ok).toBe(true);
    const sentryEntry = res.entry!;

    // Missing required secret -> fail closed
    const missing = resolveMcpProxySecrets(sentryEntry, {
      dir,
      rootDir: dir,
      fallbackToRoot: false,
      includeEnv: false,
    });
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.missing).toEqual(["SENTRY_AUTH_TOKEN"]);
    }

    // Configure secret in vault -> resolves header with Bearer prefix
    setToolSecret("SENTRY_AUTH_TOKEN", "sntrys_test_token_1234567890", { dir });
    const present = resolveMcpProxySecrets(sentryEntry, {
      dir,
      rootDir: dir,
      fallbackToRoot: false,
      includeEnv: false,
    });
    expect(present.ok).toBe(true);
    if (present.ok) {
      expect(present.headers.Authorization).toBe("Bearer sntrys_test_token_1234567890");
    }

    // Postgres resolves both env AND positional arg at spawn time
    const pgInstall = installCuratedMcpServer("postgres", {
      dir,
      rootDir: dir,
      fallbackToRoot: false,
      includeEnv: false,
      syncAgy: false,
    });
    setToolSecret("POSTGRES_URL", "postgresql://ro:pw@db.local:5432/app", { dir });
    const pgSecrets = resolveMcpProxySecrets(pgInstall.entry!, {
      dir,
      rootDir: dir,
      fallbackToRoot: false,
      includeEnv: false,
    });
    expect(pgSecrets.ok).toBe(true);
    if (pgSecrets.ok) {
      expect(pgSecrets.env.POSTGRES_URL).toBe("postgresql://ro:pw@db.local:5432/app");
      expect(pgSecrets.extraArgs).toEqual(["postgresql://ro:pw@db.local:5432/app"]);
    }

    // Context7 works zero-key (optional secret omitted)
    const c7Install = installCuratedMcpServer("context7", {
      dir,
      rootDir: dir,
      fallbackToRoot: false,
      includeEnv: false,
      syncAgy: false,
    });
    const c7Secrets = resolveMcpProxySecrets(c7Install.entry!, {
      dir,
      rootDir: dir,
      fallbackToRoot: false,
      includeEnv: false,
    });
    expect(c7Secrets.ok).toBe(true);
  });

  test("forwardHttpMcpJsonRpc handles application/json, text/event-stream SSE, Mcp-Session-Id, secret injection, and error scrubbing against local Bun.serve", async () => {
    const expectedToken = "secret-bearer-token-9876543210";
    const observedHeaders: Array<{ auth: string | null; session: string | null; method: string }> = [];

    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        const body = (await req.json()) as { id?: number; method: string };
        observedHeaders.push({
          auth: req.headers.get("authorization"),
          session: req.headers.get("mcp-session-id"),
          method: body.method,
        });

        if (body.method === "initialize") {
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body.id,
              result: { protocolVersion: "2025-03-26", serverInfo: { name: "mock-http-mcp" } },
            }),
            {
              status: 200,
              headers: {
                "Content-Type": "application/json",
                "Mcp-Session-Id": "sess-abc-123",
              },
            },
          );
        }

        if (body.method === "notifications/initialized") {
          return new Response(null, {
            status: 202,
            headers: { "Mcp-Session-Id": "sess-abc-123" },
          });
        }

        if (body.method === "tools/list") {
          const sse = [
            ": keepalive comment",
            "event: message",
            `data: ${JSON.stringify({
              jsonrpc: "2.0",
              id: body.id,
              result: { tools: [{ name: "ping" }] },
            })}`,
            "",
            "",
          ].join("\n");
          return new Response(sse, {
            status: 200,
            headers: {
              "Content-Type": "text/event-stream",
              "Mcp-Session-Id": "sess-abc-123",
            },
          });
        }

        // Simulate upstream echoing secret in 401 error body to verify scrubbing!
        return new Response(`Unauthorized token: ${expectedToken}`, {
          status: 401,
          statusText: "Unauthorized",
        });
      },
    });

    try {
      const url = `http://127.0.0.1:${server.port}/mcp`;
      const headers = { Authorization: `Bearer ${expectedToken}` };

      // 1. JSON response + session issuance
      const r1 = await forwardHttpMcpJsonRpc(url, headers, {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
      });
      expect(r1.ok).toBe(true);
      expect(r1.sessionId).toBe("sess-abc-123");
      expect(r1.messages).toEqual([
        {
          jsonrpc: "2.0",
          id: 1,
          result: { protocolVersion: "2025-03-26", serverInfo: { name: "mock-http-mcp" } },
        },
      ]);

      // 2. Notification (202 Accepted) -> empty messages, propagates Mcp-Session-Id
      const r2 = await forwardHttpMcpJsonRpc(
        url,
        headers,
        { jsonrpc: "2.0", method: "notifications/initialized" },
        { sessionId: r1.sessionId },
      );
      expect(r2.ok).toBe(true);
      expect(r2.status).toBe(202);
      expect(r2.messages).toEqual([]);

      // 3. SSE text/event-stream response + Mcp-Session-Id propagation
      const r3 = await forwardHttpMcpJsonRpc(
        url,
        headers,
        { jsonrpc: "2.0", id: 2, method: "tools/list" },
        { sessionId: r2.sessionId },
      );
      expect(r3.ok).toBe(true);
      expect(r3.messages).toEqual([
        { jsonrpc: "2.0", id: 2, result: { tools: [{ name: "ping" }] } },
      ]);

      // 4. Error response must NEVER leak secret header value
      const r4 = await forwardHttpMcpJsonRpc(
        url,
        headers,
        { jsonrpc: "2.0", id: 3, method: "fail/auth" },
        { sessionId: r3.sessionId },
      );
      expect(r4.ok).toBe(false);
      expect(r4.status).toBe(401);
      expect(r4.error).toBeDefined();
      expect(r4.error!).not.toContain(expectedToken);
      expect(r4.error!).toContain("[REDACTED:MCP_SECRET]");

      // Verify headers & session ID propagation on server side
      expect(observedHeaders[0]).toEqual({
        auth: `Bearer ${expectedToken}`,
        session: null,
        method: "initialize",
      });
      expect(observedHeaders[1]).toEqual({
        auth: `Bearer ${expectedToken}`,
        session: "sess-abc-123",
        method: "notifications/initialized",
      });
      expect(observedHeaders[2]).toEqual({
        auth: `Bearer ${expectedToken}`,
        session: "sess-abc-123",
        method: "tools/list",
      });

      // 5. End-to-end runAeolusMcpProxy HTTP bridge over ReadableStream / WritableStream
      const dir = makeTempDir();
      setToolSecret("LOCAL_MCP_KEY", expectedToken, { dir });
      const addRes = applyMcpCommand(
        `add local-http --url ${url} --header "Authorization: Bearer \${LOCAL_MCP_KEY}"`,
        {
          dir,
          rootDir: dir,
          fallbackToRoot: false,
          includeEnv: false,
          syncAgy: false,
        },
      );
      expect(addRes.ok).toBe(true);

      const inputPayload =
        [
          JSON.stringify({ jsonrpc: "2.0", id: 10, method: "initialize" }),
          JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
          JSON.stringify({ jsonrpc: "2.0", id: 11, method: "tools/list" }),
        ].join("\n") + "\n";

      const stdin = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(inputPayload));
          controller.close();
        },
      });
      let stdoutBuf = "";
      const stdout = new WritableStream<Uint8Array>({
        write(chunk) {
          stdoutBuf += new TextDecoder().decode(chunk);
        },
      });
      let stderrBuf = "";
      const stderr = new WritableStream<Uint8Array>({
        write(chunk) {
          stderrBuf += new TextDecoder().decode(chunk);
        },
      });

      const exitCode = await runAeolusMcpProxy("local-http", {
        dir,
        rootDir: dir,
        fallbackToRoot: false,
        includeEnv: false,
        stdin,
        stdout,
        stderr,
      });

      expect(exitCode).toBe(0);
      expect(stderrBuf).toBe("");
      const outLines = stdoutBuf
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l));
      // Only 2 lines (initialize + tools/list); 202 notification writes nothing!
      expect(outLines.length).toBe(2);
      expect(outLines[0].id).toBe(10);
      expect(outLines[1].id).toBe(11);
      expect(outLines[1].result.tools).toEqual([{ name: "ping" }]);

      // Disabled server fails closed with non-zero exit code
      applyMcpCommand("disable local-http", { dir, syncAgy: false });
      let disabledErr = "";
      const disabledExit = await runAeolusMcpProxy("local-http", {
        dir,
        rootDir: dir,
        fallbackToRoot: false,
        includeEnv: false,
        stderr: new WritableStream<Uint8Array>({
          write(chunk) {
            disabledErr += new TextDecoder().decode(chunk);
          },
        }),
      });
      expect(disabledExit).toBe(1);
      expect(disabledErr).toContain("disabled");
      expect(disabledErr).not.toContain(expectedToken);
    } finally {
      server.stop(true);
    }
  });
});
