import { testRender } from "@opentui/react/test-utils";
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AcpClientOptions } from "../src/acp/client.js";
import type { AcpNewSessionResult, AcpPromptResult } from "../src/acp/types.js";
import {
  formatToolInputSummary,
  splitSettledMarkdownBlocks,
} from "../src/components/ChatView.js";
import { RemoteControlModal } from "../src/components/RemoteControlModal.js";
import { isModalLayer, resolveActiveFocusLayer } from "../src/keys/focusLayers.js";
import { RemoteAcpBridge, type AcpClientLike } from "../src/remote/acpBridge.js";
import {
  acquireDaemonPidLock,
  buildLaunchdPlistXml,
  installAndStartDaemon,
  releaseDaemonPidLock,
  stopDaemon,
  uninstallDaemon,
} from "../src/remote/daemon.js";
import {
  parseNativeRemoteControlStatus,
  startNativeRemoteControl,
  stopNativeRemoteControl,
} from "../src/remote/nativeRc.js";
import { parseCloudflaredUrlFromLog } from "../src/remote/tunnel.js";
import { generateQrMatrix, renderQrHalfBlocks } from "../src/remote/qr.js";
import {
  constantTimeTokenEqual,
  ensureWebBearerToken,
  isEstopActive,
  loadTelegramBotToken,
  resolveTelegramAllowedUsers,
  saveRemoteConfig,
  saveTelegramBotToken,
  setEstopState,
} from "../src/remote/remoteConfig.js";
import {
  chunkTelegramHtmlAware,
  chunkTelegramMessage,
  isAuthorizedTelegramUser,
  markdownToTelegramHtml,
  TelegramGateway,
  type TelegramApiResponse,
} from "../src/remote/telegram.js";
import { createMobileWebFetchHandler, startMobileWebServer } from "../src/remote/webServer.js";
import { parseCliArgs } from "../src/setup/cliArgs.js";
import { parseAgyUsageJson } from "../src/store/quota.js";
import { buildSlashCommandCatalog } from "../src/store/slashCommands.js";
import { resolveTheme } from "../src/themes/builtins.js";

const tempDirs: string[] = [];

function makeTempDir(prefix = "agy-remote-test-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  }
});

interface MockAcpController {
  opts: AcpClientOptions;
  lastPermissionResponse: { rpcId: number | string; optionId: string | null } | null;
  switchedModel: string | null;
  client: AcpClientLike;
}

function createMockAcpController(
  onPrompt?: (
    text: string,
    opts: AcpClientOptions,
  ) => Promise<AcpPromptResult>,
): MockAcpController {
  const ctrl: MockAcpController = {
    opts: { cwd: "/tmp" },
    lastPermissionResponse: null,
    switchedModel: null,
    client: null as unknown as AcpClientLike,
  };

  ctrl.client = {
    async start() {
      return {
        protocolVersion: 1,
        agentInfo: { name: "Antigravity ACP", version: "2.0.1" },
      };
    },
    async newSession(): Promise<AcpNewSessionResult> {
      return {
        sessionId: "sess-remote-001",
        models: {
          currentModelId: "gemini-4-neon",
          availableModels: [
            { modelId: "gemini-4-neon", name: "Gemini 4 Neon" },
            { modelId: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
          ],
        },
        modes: {
          currentModeId: "default",
          availableModes: [
            { id: "default", name: "Default" },
            { id: "plan", name: "Plan" },
          ],
        },
      };
    },
    async listSessions() {
      return [{ sessionId: "sess-remote-001", cwd: "/tmp", title: "Alpha Session" }];
    },
    async resumeSession(sessionId: string) {
      return { sessionId };
    },
    async setMode() {},
    async setModel(_sid: string, modelId: string) {
      ctrl.switchedModel = modelId;
    },
    async prompt(_sid: string, text: string): Promise<AcpPromptResult> {
      if (onPrompt) return onPrompt(text, ctrl.opts);
      ctrl.opts.onSessionUpdate?.("sess-remote-001", {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: `Echo: ${text} (key sk-proj-secret1234567890abcdef1234)` },
      });
      return { stopReason: "end_turn" };
    },
    cancel() {},
    respondPermission(rpcId, optionId) {
      ctrl.lastPermissionResponse = { rpcId, optionId };
    },
    close() {},
  };

  return ctrl;
}

const SAMPLE_USAGE = parseAgyUsageJson(
  JSON.stringify({
    status: "SUCCESS",
    command: {
      data: {
        groups: [
          {
            name: "Gemini Models",
            buckets: [
              { id: "gemini-weekly", window: "weekly", remaining_fraction: 0.9 },
              { id: "gemini-5h", window: "5h", remaining_fraction: 0.85 },
            ],
          },
          {
            name: "Claude and GPT models",
            buckets: [
              { id: "3p-weekly", window: "weekly", remaining_fraction: 1 },
              { id: "3p-5h", window: "5h", remaining_fraction: 0.95 },
            ],
          },
        ],
      },
    },
  }),
);

describe("Remote config, native agy remote-control & QR generator", () => {
  test("manages bearer tokens, Telegram allowlist, and global ESTOP state cleanly", () => {
    const dir = makeTempDir();
    const cfgPath = join(dir, "remote.json");
    const tokPath = join(dir, "telegram.token");
    const estopPath = join(dir, "ESTOP");

    const tok1 = ensureWebBearerToken(cfgPath, {});
    const tok2 = ensureWebBearerToken(cfgPath, {});
    expect(tok1.length).toBe(48);
    expect(tok1).toBe(tok2);
    expect(constantTimeTokenEqual(tok1, tok2)).toBe(true);
    expect(constantTimeTokenEqual(tok1, "wrong")).toBe(false);

    saveTelegramBotToken("12345678:AABBCCDD_token_value", tokPath);
    expect(loadTelegramBotToken(tokPath, {})).toBe("12345678:AABBCCDD_token_value");

    saveRemoteConfig({ telegramAllowedUsers: ["111"] }, cfgPath);
    expect(resolveTelegramAllowedUsers(cfgPath, { AEOLUS_TELEGRAM_ALLOWED_USERS: "222, 111" })).toEqual([
      "111",
      "222",
    ]);

    expect(isEstopActive(estopPath)).toBe(false);
    setEstopState(true, "Test halt", estopPath);
    expect(isEstopActive(estopPath)).toBe(true);
    setEstopState(false, "", estopPath);
    expect(isEstopActive(estopPath)).toBe(false);
  });

  test("parses and controls native agy remote-control daemon status", async () => {
    const stopped = parseNativeRemoteControlStatus(
      "Daemon status: not running\nInstance name: not assigned yet; the daemon generates one on its first start.",
      "",
      0,
    );
    expect(stopped.running).toBe(false);
    expect(stopped.instanceName).toBeNull();

    const running = parseNativeRemoteControlStatus(
      "Daemon status: running\nInstance name: johann-macbook-air",
      "",
      0,
    );
    expect(running.running).toBe(true);
    expect(running.instanceName).toBe("johann-macbook-air");

    const calls: string[][] = [];
    const mockRun = async (cmd: string[]) => {
      calls.push(cmd);
      if (cmd[2] === "status") {
        return { exitCode: 0, stdout: "Daemon status: running\nInstance name: mac-studio", stderr: "" };
      }
      return { exitCode: 0, stdout: "ok", stderr: "" };
    };

    const started = await startNativeRemoteControl({ name: "mac-studio", sessionScoped: true }, mockRun);
    expect(started.ok).toBe(true);
    expect(started.message).toContain("mac-studio");
    expect(calls[0]).toEqual(["agy", "remote-control", "start", "--name", "mac-studio", "--session"]);

    const stopRes = await stopNativeRemoteControl(mockRun);
    expect(stopRes.ok).toBe(true);
    expect(calls[calls.length - 1]).toEqual(["agy", "remote-control", "stop"]);
  });

  test("generates standards-compliant QR matrix with finder patterns and half-block output", () => {
    const url = "http://100.88.12.34:8787/?token=abcdef0123456789abcdef0123456789";
    const matrix = generateQrMatrix(url);
    expect(matrix.length).toBeGreaterThanOrEqual(29);
    expect(matrix.length).toBe(matrix[0].length);
    // Top-left 7x7 finder outer border + 3x3 dark core
    expect(matrix[0][0]).toBe(true);
    expect(matrix[0][6]).toBe(true);
    expect(matrix[3][3]).toBe(true);
    expect(matrix[1][1]).toBe(false);

    const lines = renderQrHalfBlocks(url, 2);
    expect(lines.length).toBeGreaterThan(14);
    expect(lines.every((l) => l.length === matrix.length + 4)).toBe(true);
    expect(lines.join("")).toMatch(/[█▀▄ ]+/);
  });
});

describe("RemoteAcpBridge & Telegram Bot Gateway", () => {
  test("RemoteAcpBridge redacts secrets, handles approvals, and enforces ESTOP /pause", async () => {
    const dir = makeTempDir();
    const estopPath = join(dir, "ESTOP");
    const mock = createMockAcpController();

    const bridge = new RemoteAcpBridge({
      cwd: dir,
      estopPath,
      redactOutputs: true,
      fetchQuota: async () => SAMPLE_USAGE,
      createClient: (opts) => {
        mock.opts = opts;
        return mock.client;
      },
    });

    await bridge.start();
    const res = await bridge.sendPrompt("hello");
    expect(res.ok).toBe(true);
    expect(res.assistantText).toContain("Echo: hello");
    expect(res.assistantText).toContain("[REDACTED:API_KEY]");
    expect(res.assistantText).not.toContain("sk-proj-secret");

    // Permission approval flow + duplicate click guard
    mock.opts.onPermissionRequest?.({
      rpcId: 42,
      sessionId: "sess-remote-001",
      toolCall: { title: "Run tests", kind: "execute", rawInput: { cmd: "bun test" } },
      options: [
        { optionId: "allow_once", name: "Allow Once", kind: "allow_once" },
        { optionId: "deny", name: "Deny", kind: "reject_once" },
      ],
    });
    const pending = bridge.getSnapshot().pendingApproval;
    expect(pending).not.toBeNull();
    const first = bridge.respondPermission(pending!.approvalId, "allow_once");
    expect(first.ok).toBe(true);
    expect(mock.lastPermissionResponse).toEqual({ rpcId: 42, optionId: "allow_once" });
    // Second tap on same approval is rejected cleanly
    expect(bridge.respondPermission(pending!.approvalId, "allow_once").ok).toBe(false);

    // ESTOP blocks prompts and immediately denies new permission requests
    bridge.setPaused(true, "Emergency stop");
    const blocked = await bridge.sendPrompt("should be blocked");
    expect(blocked.ok).toBe(false);
    expect(blocked.error).toContain("ESTOP");

    mock.opts.onPermissionRequest?.({
      rpcId: 99,
      sessionId: "sess-remote-001",
      toolCall: { title: "Dangerous rm", kind: "execute" },
      options: [{ optionId: "allow_once", name: "Allow", kind: "allow_once" }],
    });
    expect(mock.lastPermissionResponse).toEqual({ rpcId: 99, optionId: null });
    expect(bridge.getSnapshot().pendingApproval).toBeNull();
    bridge.close();
  });

  test("Telegram chunker closes/reopens code fences and HTML converter escapes safely", () => {
    const longCode = "```ts\n" + Array.from({ length: 180 }, (_, i) => `const line_${i} = ${i};`).join("\n") + "\n```";
    const chunks = chunkTelegramMessage(longCode, 1200);
    expect(chunks.length).toBeGreaterThanOrEqual(3);
    expect(chunks[0]).toContain("```ts");
    expect(chunks[0]).toContain("```\n(1/");
    expect(chunks[1].startsWith("```ts\n")).toBe(true);

    const html = markdownToTelegramHtml("Hello **world** `<script>`\n```js\n1 < 2 && 3 > 1\n```");
    expect(html).toContain("<b>world</b>");
    expect(html).toContain("<code>&lt;script&gt;</code>");
    expect(html).toContain('<pre><code class="language-js">1 &lt; 2 &amp;&amp; 3 &gt; 1</code></pre>');

    const rich = markdownToTelegramHtml(
      [
        "# **Release Summary**",
        "## Changes",
        "##### Deep Section",
        "- [x] Added *italic*, _underscore_, ||secret||, and a \\rightarrow b with ``code with `tick` ``",
        "- [ ] Keep `**stars_inside_code**` literal and snake_case_var untouched",
        "  - Nested bullet with [Wiki](https://en.wikipedia.org/wiki/Foo_(bar)), bare https://example.com/my_path_here. and [App.tsx](file:///src/App.tsx#L10)",
        "    - Deep third-level bullet",
        "",
        "> [!TIP] Tap buttons directly in Telegram.",
        "",
        "| Pool | Left |",
        "| :--- | :--- |",
        "| Gemini | 92% |",
        "",
        "Model | Pool | Latency | Notes",
        "--- | --- | --- | ---",
        "**Gemini 4 Neon** | Gemini | 1.2s | Primary `acp` default",
        "Claude Opus | 3P | 2.1s | Cross-pool review",
        "",
        "~~~ts",
        "const unclosed_streaming = true;",
      ].join("\n"),
    );
    expect(rich).toContain("<b>Release Summary</b>");
    expect(rich).not.toContain("🔷");
    expect(rich).not.toContain("<b><b>");
    expect(rich).toContain("\n\n<b>Changes</b>");
    expect(rich).toContain("<b>Deep Section</b>");
    expect(rich).toContain("☑ Added <i>italic</i>, <i>underscore</i>, <tg-spoiler>secret</tg-spoiler>, and a → b with <code>code with `tick`</code>");
    expect(rich).toContain("☐ Keep <code>**stars_inside_code**</code> literal and snake_case_var untouched");
    expect(rich).toContain('<a href="https://en.wikipedia.org/wiki/Foo_(bar)">Wiki</a>');
    expect(rich).toContain('<a href="https://example.com/my_path_here">https://example.com/my_path_here</a>.');
    expect(rich).toContain("<code>App.tsx#L10</code>");
    expect(rich).toContain("    ▪ Deep third-level bullet");
    expect(rich).toContain("<blockquote><b>Tip:</b> Tap buttons directly in Telegram.</blockquote>");
    // Compact 2-col table stays crisp <pre>
    expect(rich).toContain("<pre>Pool   │ Left");
    // Wide 4-col outer-pipe-free table converts to mobile-friendly bold card + bullets
    expect(rich).toContain("<b>Gemini 4 Neon</b>\n• Pool: Gemini\n• Latency: 1.2s\n• Notes: Primary <code>acp</code> default");
    expect(rich).toContain('<pre><code class="language-ts">const unclosed_streaming = true;</code></pre>');

    // Regression: inline triple-backticks inside prose (e.g. ```` ` ``` ` ````) must NEVER open a <pre> code block
    const inlineTriple = markdownToTelegramHtml(
      "- **Parser & link fixes:** Line-start fence parsing (` ``` ` and `~~~`), multi-backtick inline code (```` ``code with `tick` `` ````), and **bold** after.",
    );
    expect(inlineTriple).not.toContain("<pre>");
    expect(inlineTriple).toContain("<code>```</code>");
    expect(inlineTriple).toContain("<code>~~~</code>");
    expect(inlineTriple).toContain("<code>``code with `tick` ``</code>");
    expect(inlineTriple).toContain("<b>bold</b> after.");
    expect(markdownToTelegramHtml("See [9e7fbb7a](conversation://9e7fbb7a-1234)")).toBe(
      "See <code>9e7fbb7a</code>",
    );

    // Entity-heavy content stays within 4096 HTML chars per chunk via chunkTelegramHtmlAware
    const entityHeavy = Array.from({ length: 180 }, (_, idx) => `Item ${idx}: <tag_${idx}> & **bold_${idx}**`).join("\n");
    const htmlChunks = chunkTelegramHtmlAware(entityHeavy);
    expect(htmlChunks.length).toBeGreaterThan(1);
    for (const c of htmlChunks) {
      expect(markdownToTelegramHtml(c).length).toBeLessThanOrEqual(4096);
    }

    // Desktop StreamingMarkdown settled-block splitter & tool summary
    const split = splitSettledMarkdownBlocks(
      "Intro paragraph.\n\n```ts\nconst a = 1;\n\nconst b = 2;\n```\n\nTrailing live block",
    );
    expect(split.settled.length).toBe(2);
    expect(split.settled[1]).toContain("const b = 2;");
    expect(split.tail).toBe("Trailing live block");

    const toolSummary = formatToolInputSummary(
      { Path: "/Users/johannross/Projects/aeolus/src/App.tsx", StartLine: 10, EndLine: 50 },
      80,
    );
    expect(toolSummary).toBe("Path=src/App.tsx · StartLine=10 · EndLine=50");
  });

  test("TelegramGateway enforces fail-closed authz, inline approvals, anti-truncation & HTML fallback", async () => {
    const dir = makeTempDir();
    const estopPath = join(dir, "ESTOP");
    const mock = createMockAcpController();
    const bridge = new RemoteAcpBridge({
      cwd: dir,
      estopPath,
      fetchQuota: async () => SAMPLE_USAGE,
      createClient: (opts) => {
        mock.opts = opts;
        return mock.client;
      },
    });
    await bridge.start();

    expect(isAuthorizedTelegramUser({ id: 555 }, [])).toBe(false);
    expect(isAuthorizedTelegramUser({ id: 555, is_bot: true }, ["555"])).toBe(false);
    expect(isAuthorizedTelegramUser({ id: 555 }, ["555"])).toBe(true);

    const apiCalls: Array<{ method: string; body?: Record<string, unknown> }> = [];
    const logs: string[] = [];
    let forceFirstHtmlFail = true;
    let nextMsgId = 100;

    const gateway = new TelegramGateway({
      token: "12345:TEST_TOKEN",
      allowedUsers: ["777"],
      bridge,
      onLog: (l) => logs.push(l),
      apiCall: async <T,>(method: string, body?: Record<string, unknown>): Promise<TelegramApiResponse<T>> => {
        apiCalls.push({ method, body });
        if (method === "sendMessage" && body?.parse_mode === "HTML" && forceFirstHtmlFail) {
          forceFirstHtmlFail = false;
          return { ok: false, error_code: 400, description: "Bad Request: can't parse entities" };
        }
        if (method === "sendMessage") {
          return { ok: true, result: { message_id: ++nextMsgId } as T };
        }
        return { ok: true, result: true as T };
      },
    });
    gateway.start();

    // 1. Unauthorized user is silently blocked (zero Telegram replies sent, logged locally)
    await gateway.handleUpdate({
      update_id: 1,
      message: { message_id: 1, from: { id: 999, username: "intruder" }, chat: { id: 999, type: "private" }, text: "/status" },
    });
    expect(apiCalls.filter((c) => c.method === "sendMessage").length).toBe(0);
    expect(logs.some((l) => l.includes("user_id=999"))).toBe(true);

    // 2. Authorized /status succeeds AND exercises plain-text fallback on entity parse error
    await gateway.handleUpdate({
      update_id: 2,
      message: { message_id: 2, from: { id: 777 }, chat: { id: 777, type: "private" }, text: "/status" },
    });
    const statusSends = apiCalls.filter((c) => c.method === "sendMessage");
    expect(statusSends.length).toBe(2); // 1st failed HTML, 2nd plain-text fallback succeeded!
    expect(statusSends[1].body?.parse_mode).toBeUndefined();

    // 3. Authorized /model displays inline buttons; tapping md:1 switches model
    await gateway.handleUpdate({
      update_id: 3,
      message: { message_id: 3, from: { id: 777 }, chat: { id: 777, type: "private" }, text: "/model" },
    });
    await gateway.handleUpdate({
      update_id: 4,
      callback_query: {
        id: "cb-model",
        from: { id: 777 },
        message: { message_id: 102, chat: { id: 777, type: "private" } },
        data: "md:1",
      },
    });
    expect(mock.switchedModel).toBe("claude-sonnet-5-5");

    // 4. Compact truncated approval card (keeps TG chat clean + <64B callback_data)
    const bigCmd = "echo " + "x".repeat(2000);
    mock.opts.onPermissionRequest?.({
      rpcId: 77,
      sessionId: "sess-remote-001",
      toolCall: { title: "Long command", kind: "execute", rawInput: bigCmd },
      options: [
        { optionId: "allow_once", name: "Allow Once", kind: "allow_once" },
        { optionId: "deny", name: "Deny", kind: "reject_once" },
      ],
    });
    await new Promise((r) => setTimeout(r, 20));
    const approvalCardSends = apiCalls.filter(
      (c) => c.method === "sendMessage" && String(c.body?.text ?? "").includes("Permission Required"),
    );
    expect(approvalCardSends.length).toBeGreaterThanOrEqual(1);
    const approvalText = String(approvalCardSends.at(-1)?.body?.text ?? "");
    expect(approvalText).toContain("… (+");
    expect(approvalText.length).toBeLessThan(700);
    expect(
      apiCalls.some(
        (c) => c.method === "sendMessage" && String(c.body?.text ?? "").includes("Full payload"),
      ),
    ).toBe(false);

    const apId = bridge.getSnapshot().pendingApproval!.approvalId;
    await gateway.handleUpdate({
      update_id: 5,
      callback_query: {
        id: "cb-approve",
        from: { id: 777 },
        message: { message_id: nextMsgId, chat: { id: 777, type: "private" } },
        data: `ap:${apId}:0`,
      },
    });
    expect(mock.lastPermissionResponse).toEqual({ rpcId: 77, optionId: "allow_once" });
    // Card replaced cleanly with a concise approved note (no lingering command text)
    const resolvedEdit = apiCalls
      .filter((c) => c.method === "editMessageText")
      .map((c) => String(c.body?.text ?? ""))
      .at(-1) ?? "";
    expect(resolvedEdit).toContain("Approved");
    expect(resolvedEdit).toContain("Long command");
    expect(resolvedEdit).not.toContain("Permission Required");
    expect(resolvedEdit).not.toContain("xxxxxxxxxx");

    gateway.stop();
    bridge.close();
  });
});

describe("Mobile Web PWA server, CLI parsing & RemoteControlModal UI", () => {
  test("parses remote & gateway CLI flags and exposes /remote + /pause commands", () => {
    const r = parseCliArgs(["remote", "--port", "9090", "--host", "100.64.0.1", "--telegram", "--no-qr"]);
    expect(r.command).toBe("remote");
    expect(r.remote.withWeb).toBe(true);
    expect(r.remote.withTelegram).toBe(true);
    expect(r.remote.port).toBe(9090);
    expect(r.remote.host).toBe("100.64.0.1");
    expect(r.remote.noQr).toBe(true);

    const g = parseCliArgs(["gateway", "--web", "--set-token", "123:ABC", "--allow-user", "11,22"]);
    expect(g.command).toBe("gateway");
    expect(g.remote.withTelegram).toBe(true);
    expect(g.remote.withWeb).toBe(true);
    expect(g.remote.setToken).toBe("123:ABC");
    expect(g.remote.allowUsers).toEqual(["11", "22"]);

    const slash = buildSlashCommandCatalog([], []);
    expect(slash.some((c) => c.cmd === "/remote")).toBe(true);
    expect(slash.some((c) => c.cmd === "/pause")).toBe(true);
    expect(
      isModalLayer(
        resolveActiveFocusLayer({
          hasPendingPermission: false,
          activeOverlay: "remote",
          commandPaletteOpen: false,
          activeTab: "chat",
          slashMenuOpen: false,
        }),
      ),
    ).toBe(true);
  });

  test("Mobile Web Companion PWA serves manifest/HTML and enforces bearer token auth", async () => {
    const dir = makeTempDir();
    const mock = createMockAcpController();
    const bridge = new RemoteAcpBridge({
      cwd: dir,
      estopPath: join(dir, "ESTOP"),
      fetchQuota: async () => SAMPLE_USAGE,
      createClient: (opts) => {
        mock.opts = opts;
        return mock.client;
      },
    });
    await bridge.start();

    try {
      const handler = createMobileWebFetchHandler({
        bridge,
        token: "test-secret-token-xyz",
      });
      const base = "http://127.0.0.1:8787";

      const htmlRes = await handler(new Request(`${base}/`));
      expect(htmlRes?.status).toBe(200);
      const html = await htmlRes!.text();
      expect(html).toContain("apple-mobile-web-app-capable");
      expect(html).toContain("Antigravity Cockpit");
      expect(html).toContain("execCommand");

      const manifestRes = await handler(new Request(`${base}/manifest.webmanifest`));
      expect(manifestRes?.status).toBe(200);
      expect(((await manifestRes!.json()) as { display: string }).display).toBe("standalone");

      // Unauthenticated /api/state & /ws rejected with 401
      const unauth = await handler(new Request(`${base}/api/state`));
      expect(unauth?.status).toBe(401);
      const wsUnauth = await handler(new Request(`${base}/ws?token=wrong`));
      expect(wsUnauth?.status).toBe(401);

      // Authenticated /api/state returns live snapshot
      const authed = await handler(
        new Request(`${base}/api/state`, {
          headers: { Authorization: "Bearer test-secret-token-xyz" },
        }),
      );
      expect(authed?.status).toBe(200);
      const body = (await authed!.json()) as { ok: boolean; snapshot: { sessionId: string } };
      expect(body.ok).toBe(true);
      expect(body.snapshot.sessionId).toBe("sess-remote-001");

      // Authenticated POST /api/action dispatches prompt and redacts secrets
      const act = await handler(
        new Request(`${base}/api/action`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer test-secret-token-xyz",
          },
          body: JSON.stringify({ type: "prompt", text: "from iphone" }),
        }),
      );
      expect(act?.status).toBe(200);
      const actJson = (await act!.json()) as {
        ok: boolean;
        snapshot: { messages: Array<{ content: string }> };
      };
      expect(actJson.ok).toBe(true);
      expect(actJson.snapshot.messages.some((m) => m.content.includes("Echo: from iphone"))).toBe(true);

      // Verify Bun.serve lifecycle cleanly binds & stops
      const server = startMobileWebServer({
        bridge,
        token: "test-secret-token-xyz",
        hostname: "127.0.0.1",
        port: 0,
      });
      expect(server.port).toBeGreaterThan(0);
      expect(server.localUrl).toContain("token=test-secret-token-xyz");
      server.stop();
    } finally {
      bridge.close();
    }
  });

  test("RemoteControlModal renders all 3 mobile channels and handles native RC toggle & copy", async () => {
    let started = false;
    let copiedCmd = "";

    const { mockInput, renderOnce, captureCharFrame, renderer } = await testRender(
      <RemoteControlModal
        theme={resolveTheme("neon-10")}
        terminalWidth={104}
        initialNativeStatus={{ running: false, instanceName: null, rawOutput: "not running" }}
        initialDaemonStatus={{
          plistInstalled: true,
          plistPath: "/tmp/com.aeolus.remote.plist",
          launchdLoaded: true,
          running: true,
          pid: 12345,
          state: {
            pid: 12345,
            startedAt: "2026-12-13T12:00:00Z",
            cwd: "/tmp",
            port: 8787,
            localUrl: "http://127.0.0.1:8787/?token=abc",
            lanUrl: null,
            publicUrl: "https://cool-demo.trycloudflare.com/?token=abc",
            tunnelProvider: "cloudflared",
            telegramEnabled: true,
            telegramBotUsername: "agy_bot",
            sessionId: "sess-1",
            alive: true,
          },
          stdoutLog: "/tmp/remote.log",
          stderrLog: "/tmp/remote.err.log",
        }}
        onStartNativeRc={async () => {
          started = true;
          return { ok: true, message: "Native RC started" };
        }}
        onCopyCommand={(cmd) => {
          copiedCmd = cmd;
        }}
        onClose={() => {}}
      />,
      { width: 108, height: 32 },
    );

    try {
      await renderOnce();
      let frame = captureCharFrame();
      expect(frame).toContain("Mobile & Remote Control Hub");
      expect(frame).toContain("Background Hub");
      expect(frame).toContain("cool-demo.trycloudflare.com");
      expect(frame).toContain("Telegram Bot Gateway");
      expect(frame).toContain("Native `agy remote-control` Daemon");

      // Press 's' to start native RC mock
      mockInput.pressKey("s");
      await new Promise((r) => setTimeout(r, 25));
      await renderOnce();
      expect(started).toBe(true);
      frame = captureCharFrame();
      expect(frame).toContain("● RUNNING");

      // Press 'c' to copy daemon install command
      mockInput.pressKey("c");
      await renderOnce();
      expect(copiedCmd).toContain("aeolus daemon install");
    } finally {
      renderer.destroy();
    }
  });

  test("TelegramGateway polls and resolves inline permissions CONCURRENTLY while a prompt turn is blocked", async () => {
    const dir = makeTempDir("agy-tg-concurrent-");
    const receiptsPath = join(dir, "receipts.json");

    // Simulate a real `agy acp` turn that blocks until permission is approved via Telegram!
    let resolvePermWaiter!: (opt: string | null) => void;
    const permPromise = new Promise<string | null>((res) => {
      resolvePermWaiter = res;
    });

    const mock = createMockAcpController(async (_text, opts) => {
      opts.onPermissionRequest?.({
        rpcId: 501,
        sessionId: "sess-remote-001",
        toolCall: { title: "Run bun test", kind: "execute", rawInput: { cmd: "bun test" } },
        options: [
          { optionId: "allow_once", name: "Allow Once", kind: "allow_once" },
          { optionId: "deny", name: "Deny", kind: "reject_once" },
        ],
      });
      const chosen = await permPromise;
      opts.onSessionUpdate?.("sess-remote-001", {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: chosen ? "Tests passed after approval!" : "Denied by user." },
      });
      return { stopReason: "end_turn" };
    });
    const origRespond = mock.client.respondPermission.bind(mock.client);
    mock.client.respondPermission = (rpcId, optionId) => {
      origRespond(rpcId, optionId);
      resolvePermWaiter(optionId);
    };

    const bridge = new RemoteAcpBridge({
      cwd: dir,
      estopPath: join(dir, "ESTOP"),
      fetchQuota: async () => SAMPLE_USAGE,
      createClient: (opts) => {
        mock.opts = opts;
        return mock.client;
      },
    });
    await bridge.start();

    let pollCount = 0;
    let approvalCardSent = false;
    let approvalCardMsgId = 0;
    let nextMsgId = 300;
    const sentTexts: string[] = [];
    const editedTexts: string[] = [];

    const gateway = new TelegramGateway({
      token: "12345:CONCURRENT",
      allowedUsers: ["777"],
      bridge,
      receiptsPath,
      getPublicWebUrl: () => "https://cellular-test.trycloudflare.com/?token=tok123",
      apiCall: async <T,>(method: string, body?: Record<string, unknown>): Promise<TelegramApiResponse<T>> => {
        if (method === "getUpdates") {
          pollCount++;
          if (pollCount === 1) {
            return {
              ok: true,
              result: [
                {
                  update_id: 10,
                  message: {
                    message_id: 10,
                    from: { id: 777 },
                    chat: { id: 777, type: "private" },
                    text: "run the test suite",
                  },
                },
              ] as T,
            };
          }
          if (pollCount === 2) {
            // Wait briefly for the detached turn to emit the permission card
            for (let i = 0; i < 30 && !approvalCardSent; i++) {
              await new Promise((r) => setTimeout(r, 10));
            }
            const apId = bridge.getSnapshot().pendingApproval?.approvalId;
            return {
              ok: true,
              result: apId
                ? ([
                    {
                      update_id: 11,
                      callback_query: {
                        id: "cb-live-approve",
                        from: { id: 777 },
                        message: { message_id: approvalCardMsgId, chat: { id: 777, type: "private" } },
                        data: `ap:${apId}:0`,
                      },
                    },
                  ] as T)
                : ([] as T),
            };
          }
          if (pollCount === 3) {
            // Also test `/web` cellular HTTPS button + duplicate update_id 10 (must be deduped!)
            return {
              ok: true,
              result: [
                {
                  update_id: 10,
                  message: {
                    message_id: 10,
                    from: { id: 777 },
                    chat: { id: 777, type: "private" },
                    text: "DUPLICATE_SHOULD_NOT_RUN",
                  },
                },
                {
                  update_id: 12,
                  message: {
                    message_id: 12,
                    from: { id: 777 },
                    chat: { id: 777, type: "private" },
                    text: "/web",
                  },
                },
              ] as T,
            };
          }
          await new Promise((r) => setTimeout(r, 40));
          return { ok: true, result: [] as T };
        }
        if (method === "sendMessage") {
          const mid = ++nextMsgId;
          const txt = String(body?.text ?? "");
          sentTexts.push(txt);
          if (txt.includes("Permission Required")) {
            approvalCardSent = true;
            approvalCardMsgId = mid;
          }
          return { ok: true, result: { message_id: mid } as T };
        }
        if (method === "editMessageText") {
          editedTexts.push(String(body?.text ?? ""));
          return { ok: true, result: true as T };
        }
        return { ok: true, result: true as T };
      },
    });

    gateway.start();
    // Wait until poll 3 has run and the detached prompt turn has completed after approval!
    for (let i = 0; i < 60 && pollCount < 3; i++) {
      await new Promise((r) => setTimeout(r, 15));
    }
    await gateway.waitForIdle();
    await new Promise((r) => setTimeout(r, 25));
    gateway.stop();
    bridge.close();

    // Proves pollLoop NEVER deadlocked — it received update 11 WHILE update 10 was blocked!
    expect(pollCount).toBeGreaterThanOrEqual(3);
    expect(mock.lastPermissionResponse).toEqual({ rpcId: 501, optionId: "allow_once" });
    expect(sentTexts.some((t) => t.includes("Tests passed after approval!"))).toBe(true);
    // Audited approval card edit preserved original command text + appended decision!
    expect(
      editedTexts.some((t) => t.includes("Run bun test") && t.includes("Approved (allow_once)")),
    ).toBe(true);
    // /web sent the Cellular HTTPS Mobile Web Companion link
    expect(sentTexts.some((t) => t.includes("Cellular HTTPS"))).toBe(true);
    // Duplicate update_id 10 was dropped cleanly by receipts
    expect(sentTexts.some((t) => t.includes("DUPLICATE_SHOULD_NOT_RUN"))).toBe(false);
  });

  test("TelegramGateway un-buries final reply after approval cards and serializes slow bridge events", async () => {
    const dir = makeTempDir("agy-tg-order-");
    const mock = createMockAcpController();
    let resolvePrompt!: (r: { stopReason: string }) => void;

    mock.client.prompt = async () => {
      // 1. First tool starts -> creates transient "Working…" bubble
      mock.opts.onSessionUpdate?.("sess-remote-001", {
        sessionUpdate: "tool_call",
        toolCallId: "tc-1",
        title: "Run deploy check",
        kind: "execute",
        status: "in_progress",
      });
      // 2. Permission card is emitted below it
      const approved = new Promise<void>((res) => {
        const origRespond = mock.client.respondPermission.bind(mock.client);
        mock.client.respondPermission = (rpcId: number, optionId: string | null) => {
          origRespond(rpcId, optionId);
          res();
        };
      });
      mock.opts.onPermissionRequest?.({
        rpcId: 808,
        sessionId: "sess-remote-001",
        toolCall: { title: "Run deploy check", kind: "execute", rawInput: { CommandLine: "bun test" } },
        options: [{ optionId: "allow_once", name: "Allow Once", kind: "allow_once" }],
      });
      await approved;
      // 3. Tool finishes + prose streams + turn completes
      mock.opts.onSessionUpdate?.("sess-remote-001", {
        sessionUpdate: "tool_call_update",
        toolCallId: "tc-1",
        title: "Run deploy check",
        status: "completed",
      });
      mock.opts.onSessionUpdate?.("sess-remote-001", {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "Partial streaming text that is longer than twenty-four characters." },
      });
      mock.opts.onSessionUpdate?.("sess-remote-001", {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: " Final verified answer!" },
      });
      return await new Promise<{ stopReason: string }>((res) => {
        resolvePrompt = res;
        queueMicrotask(() => resolvePrompt({ stopReason: "end_turn" }));
      });
    };

    const bridge = new RemoteAcpBridge({
      cwd: dir,
      estopPath: join(dir, "ESTOP"),
      fetchQuota: async () => SAMPLE_USAGE,
      createClient: (opts) => {
        mock.opts = opts;
        return mock.client;
      },
    });
    await bridge.start();

    let nextMsgId = 200;
    const ops: Array<{ method: string; messageId?: number; text?: string }> = [];
    let approvalCardMsgId = 0;

    const gateway = new TelegramGateway({
      token: "12345:ORDER_TEST",
      allowedUsers: ["777"],
      bridge,
      streamDebounceMs: 0,
      apiCall: async <T,>(method: string, body?: Record<string, unknown>): Promise<TelegramApiResponse<T>> => {
        // Introduce artificial latency on early Working… / streaming edits to prove FIFO serialization
        const txt = String(body?.text ?? "");
        if (txt.includes("Working…") || txt.includes("▍")) {
          await new Promise((r) => setTimeout(r, 35));
        }
        if (method === "sendMessage") {
          const mid = ++nextMsgId;
          ops.push({ method, messageId: mid, text: txt });
          if (txt.includes("Permission Required")) {
            approvalCardMsgId = mid;
          }
          return { ok: true, result: { message_id: mid } as T };
        }
        if (method === "editMessageText") {
          ops.push({ method, messageId: Number(body?.message_id), text: txt });
          return { ok: true, result: true as T };
        }
        if (method === "deleteMessage") {
          ops.push({ method, messageId: Number(body?.message_id) });
          return { ok: true, result: true as T };
        }
        return { ok: true, result: true as T };
      },
    });
    gateway.start();

    await gateway.handleUpdate({
      update_id: 90,
      message: { message_id: 90, from: { id: 777 }, chat: { id: 777, type: "private" }, text: "deploy" },
    });

    // Wait for approval card, then tap approve
    for (let i = 0; i < 60 && !approvalCardMsgId; i++) {
      await new Promise((r) => setTimeout(r, 15));
    }
    expect(approvalCardMsgId).toBeGreaterThan(200);
    const apId = bridge.getSnapshot().pendingApproval!.approvalId;
    await gateway.handleUpdate({
      update_id: 91,
      callback_query: {
        id: "cb-order-ok",
        from: { id: 777 },
        message: { message_id: approvalCardMsgId, chat: { id: 777, type: "private" } },
        data: `ap:${apId}:0`,
      },
    });
    await gateway.waitForIdle();
    gateway.stop();
    bridge.close();

    // 1. Transient "Working…" bubble (msg 201) was deleted before/when approval card posted
    const workingSend = ops.find((o) => o.method === "sendMessage" && o.text?.includes("Working…"));
    expect(workingSend).toBeDefined();
    expect(
      ops.some((o) => o.method === "deleteMessage" && o.messageId === workingSend!.messageId),
    ).toBe(true);

    // 2. Final answer was delivered in a message NEWER than the approval card (never buried above it!)
    const finalOp = [...ops].reverse().find((o) => o.text?.includes("Final verified answer!"));
    expect(finalOp).toBeDefined();
    expect(finalOp!.messageId!).toBeGreaterThan(approvalCardMsgId);

    // 3. No stale "Working…" or "▍" edit landed AFTER the final answer on that message
    const finalIdx = ops.lastIndexOf(finalOp!);
    const trailingOverwrite = ops
      .slice(finalIdx + 1)
      .find((o) => o.messageId === finalOp!.messageId && (o.text?.includes("Working…") || o.text?.includes("▍")));
    expect(trailingOverwrite).toBeUndefined();
  });

  test("Cellular tunnel URL parser & macOS launchd daemon plist/lockfile/lifecycle work cleanly", async () => {
    const sampleLog = `2026-12-13 INF |  Your quick Tunnel has been created! Visit it at:
2026-12-13 INF |  https://solar-prism-42.trycloudflare.com  |`;
    expect(parseCloudflaredUrlFromLog(sampleLog)).toBe("https://solar-prism-42.trycloudflare.com");
    expect(parseCloudflaredUrlFromLog("no url yet")).toBeNull();

    // CLI daemon & tunnel flags
    const dInstall = parseCliArgs(["daemon", "install", "--tunnel", "cloudflared"]);
    expect(dInstall.command).toBe("daemon");
    expect(dInstall.remote.action).toBe("install");
    expect(dInstall.remote.tunnelMode).toBe("cloudflared");

    const rDetach = parseCliArgs(["remote", "--telegram", "-d", "--tunnel", "auto"]);
    expect(rDetach.remote.detach).toBe(true);
    expect(rDetach.remote.tunnelMode).toBe("auto");

    // Launchd plist verification
    const plist = buildLaunchdPlistXml({
      bunBin: "/opt/homebrew/bin/bun",
      entryScript: "/Users/test/aeolus/src/index.tsx",
      cwd: "/Users/test/project",
      port: 8787,
      host: "127.0.0.1",
      tunnelMode: "auto",
      withWeb: true,
      withTelegram: true,
      homeDir: "/Users/test",
    });
    expect(plist).toContain("com.aeolus.remote");
    expect(plist).toContain("<key>NumberOfFiles</key>");
    expect(plist).toContain("<integer>4096</integer>");
    expect(plist).toContain("<key>ExitTimeOut</key>");
    expect(plist).toContain("/Users/test/.local/bin");
    expect(plist).toContain("--daemon-child");
    expect(plist).toContain("--tunnel");

    // PID lockfile prevents duplicate live instance
    const dir = makeTempDir("agy-daemon-");
    const pidPath = join(dir, "remote-daemon.pid");
    expect(acquireDaemonPidLock(pidPath, process.pid).ok).toBe(true);
    // Different PID sees current live process.pid holding the lock -> rejected!
    const dup = acquireDaemonPidLock(pidPath, process.pid + 99999);
    expect(dup.ok).toBe(false);
    expect(dup.existingPid).toBe(process.pid);
    releaseDaemonPidLock(pidPath, process.pid);
    expect(existsSync(pidPath)).toBe(false);

    // Install / stop / uninstall lifecycle with mock launchctl
    const plistPath = join(dir, "com.aeolus.remote.plist");
    const launchctlCalls: string[][] = [];
    const mockRun = async (cmd: string[]) => {
      launchctlCalls.push(cmd);
      return { exitCode: 0, stdout: "", stderr: "" };
    };
    const inst = await installAndStartDaemon({
      cwd: dir,
      plistPath,
      platform: "darwin",
      runCommand: mockRun,
    });
    expect(inst.ok).toBe(true);
    expect(existsSync(plistPath)).toBe(true);
    expect(launchctlCalls.some((c) => c[1] === "bootstrap")).toBe(true);

    const stopped = await stopDaemon({
      plistPath,
      statePath: join(dir, "state.json"),
      pidPath,
      platform: "darwin",
      runCommand: mockRun,
    });
    expect(stopped.ok).toBe(true);

    const removed = await uninstallDaemon({
      plistPath,
      statePath: join(dir, "state.json"),
      pidPath,
      platform: "darwin",
      runCommand: mockRun,
    });
    expect(removed.ok).toBe(true);
    expect(existsSync(plistPath)).toBe(false);
  });
});
