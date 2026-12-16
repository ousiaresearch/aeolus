import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CdpClient,
  findChromeBinary,
  runBrowserActionWithClient,
  validateBrowserUrl,
  type CdpSocketLike,
} from "../src/store/browserCdp.js";
import {
  buildBriefingCardHtml,
  buildDiagramCardHtml,
  buildSummaryCardHtml,
  parseSimpleFlowchartSyntax,
  renderVisualCardToPng,
} from "../src/store/visualCards.js";
import { buildDailyBriefing } from "../src/store/briefing.js";
import { callAeolusMcpTool } from "../src/store/mcpToolsServer.js";
import { createMobileWebFetchHandler } from "../src/remote/webServer.js";
import { resolveTheme } from "../src/themes/builtins.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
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

function createMockCdpSocket(handler: (msg: any, emit: (payload: any) => void) => void): CdpSocketLike {
  const listeners = new Map<string, Array<(ev: any) => void>>();
  const emit = (payload: any) => {
    for (const fn of listeners.get("message") ?? []) {
      fn({ data: JSON.stringify(payload) });
    }
  };
  return {
    send: (raw: string) => {
      const msg = JSON.parse(raw);
      queueMicrotask(() => handler(msg, emit));
    },
    close: () => {
      for (const fn of listeners.get("close") ?? []) fn({});
    },
    addEventListener: (type: string, fn: (ev: any) => void) => {
      const arr = listeners.get(type) ?? [];
      arr.push(fn);
      listeners.set(type, arr);
    },
  };
}

describe("Wave 2: Headless Chrome CDP Browser & Elemental Visual Cards", () => {
  test("enforces strict SSRF-safe URL validation with explicit opt-in localhost only", () => {
    expect(validateBrowserUrl("https://example.com/docs").ok).toBe(true);
    // Blocked by default (SSRF safety)
    expect(validateBrowserUrl("http://localhost:3000").ok).toBe(false);
    expect(validateBrowserUrl("http://127.0.0.1:8080").ok).toBe(false);
    expect(validateBrowserUrl("http://[::1]:5173").ok).toBe(false);
    expect(validateBrowserUrl("http://169.254.169.254/latest/meta-data").ok).toBe(false);
    expect(validateBrowserUrl("http://10.0.0.5/internal").ok).toBe(false);
    expect(validateBrowserUrl("http://192.168.1.10").ok).toBe(false);
    expect(validateBrowserUrl("file:///etc/passwd").ok).toBe(false);
    expect(validateBrowserUrl("chrome://settings").ok).toBe(false);

    // Explicit opt-in unlocks ONLY loopback, never metadata or RFC1918 LAN
    expect(validateBrowserUrl("http://localhost:3000", { allowLocalhost: true }).ok).toBe(true);
    expect(
      validateBrowserUrl("http://127.0.0.1:5173", { env: { AEOLUS_BROWSER_ALLOW_LOCALHOST: "1" } }).ok,
    ).toBe(true);
    expect(validateBrowserUrl("http://169.254.169.254/latest", { allowLocalhost: true }).ok).toBe(false);
    expect(validateBrowserUrl("http://10.0.0.5/admin", { allowLocalhost: true }).ok).toBe(false);
    expect(validateBrowserUrl("file:///etc/hosts", { allowLocalhost: true }).ok).toBe(false);
  });

  test("runs CDP navigation, console capture, post-redirect SSRF guard, interact & screenshot", async () => {
    const work = makeTempDir("aeolus-cdp-work-");
    const fakePngBase64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString("base64");

    // 1. Happy path with console error, click step & screenshot
    const sock = createMockCdpSocket((msg, emit) => {
      if (msg.method === "Page.navigate") {
        emit({ id: msg.id, result: {} });
        emit({
          method: "Runtime.consoleAPICalled",
          params: { type: "error", args: [{ value: "Failed to load sprite.png" }] },
        });
        emit({ method: "Page.loadEventFired", params: {} });
        return;
      }
      if (msg.method === "Runtime.evaluate") {
        const expr = String(msg.params?.expression ?? "");
        if (expr === "window.location.href") {
          emit({ id: msg.id, result: { result: { value: "https://example.com/app" } } });
        } else if (expr.includes("document.title")) {
          emit({ id: msg.id, result: { result: { value: { title: "Demo App", text: "Hello World" } } } });
        } else {
          emit({ id: msg.id, result: { result: { value: "OK" } } });
        }
        return;
      }
      if (msg.method === "Page.captureScreenshot") {
        emit({ id: msg.id, result: { data: fakePngBase64 } });
        return;
      }
      emit({ id: msg.id, result: {} });
    });

    const cdp = new CdpClient(sock);
    const res = await runBrowserActionWithClient(
      cdp,
      {
        action: "interact",
        url: "https://example.com/app",
        waitMs: 10,
        steps: [{ op: "click", selector: "#play" }],
      },
      { cwd: work },
    );
    expect(res.ok).toBe(true);
    expect(res.title).toBe("Demo App");
    expect(res.consoleErrors).toContain("Failed to load sprite.png");
    expect(res.stepResults).toEqual(["click(#play): OK"]);
    expect(res.screenshotPath).toBeTruthy();
    expect(existsSync(res.screenshotPath!)).toBe(true);

    // 2. Post-navigation 302-to-metadata SSRF redirect MUST be blocked
    const evilSock = createMockCdpSocket((msg, emit) => {
      if (msg.method === "Page.navigate") {
        emit({ id: msg.id, result: {} });
        emit({ method: "Page.loadEventFired", params: {} });
        return;
      }
      if (msg.method === "Runtime.evaluate" && msg.params?.expression === "window.location.href") {
        emit({ id: msg.id, result: { result: { value: "http://169.254.169.254/latest/meta-data" } } });
        return;
      }
      emit({ id: msg.id, result: {} });
    });
    const evilRes = await runBrowserActionWithClient(
      new CdpClient(evilSock),
      { action: "screenshot", url: "https://example.com/redirect", waitMs: 5 },
      { cwd: work },
    );
    expect(evilRes.ok).toBe(false);
    expect(evilRes.error).toContain("redirect");
  });

  test("builds theme-styled briefing/diagram/summary cards and renders real PNG via local Chrome CDP", async () => {
    const dir = makeTempDir("aeolus-cards-");
    const theme = resolveTheme("neon");

    const parsed = parseSimpleFlowchartSyntax("A[Telegram] --> B[ACP Bridge]\nB --> |recall| C[FTS5 Vault]");
    expect(parsed.nodes.length).toBe(3);
    expect(parsed.edges.length).toBe(2);

    const diagramHtml = buildDiagramCardHtml(
      { title: "Aeolus Pipeline", mermaidLike: "A[Telegram] --> B[ACP Bridge]\nB --> C[FTS5 Vault]" },
      theme,
    );
    expect(diagramHtml).toContain("Aeolus Pipeline");
    expect(diagramHtml).toContain(theme.palette.primary);

    const brief = await buildDailyBriefing({ dir, includeQuota: false });
    const briefHtml = buildBriefingCardHtml(brief, theme);
    expect(briefHtml).toContain("Briefing");

    const sumHtml = buildSummaryCardHtml(
      { title: "Council Verdict", badges: ["3 seats"], sections: [{ heading: "Move", items: ["Ship v0.2"] }] },
      theme,
    );
    expect(sumHtml).toContain("Council Verdict");

    // Live headless Chrome CDP render smoke test when Chrome is available
    const chrome = findChromeBinary();
    if (chrome) {
      const rendered = await renderVisualCardToPng(diagramHtml, {
        dir,
        filenamePrefix: "test-diagram",
        chromePath: chrome,
      });
      expect(rendered.ok).toBe(true);
      if (rendered.ok) {
        const bytes = readFileSync(rendered.path);
        expect(bytes.length).toBeGreaterThan(1000);
        // Valid PNG magic signature
        expect(bytes[0]).toBe(0x89);
        expect(bytes[1]).toBe(0x50);
        expect(bytes[2]).toBe(0x4e);
        expect(bytes[3]).toBe(0x47);
      }
    }
  }, 45_000);

  test("PWA /api/file?inline=1 serves images inline with nosniff and MCP aeolus_browser enforces SSRF", async () => {
    const work = makeTempDir("aeolus-pwa-img-");
    const imgPath = join(work, "shot.png");
    writeFileSync(imgPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

    const fakeBridge = {
      getOnboardingDir: () => work,
      getSnapshot: () => ({ cwd: work, sessionId: null }),
    } as any;
    const handler = createMobileWebFetchHandler({ bridge: fakeBridge, token: "imgtok" });
    const res = await handler(
      new Request(`http://127.0.0.1/api/file?path=${encodeURIComponent(imgPath)}&inline=1`, {
        headers: { Authorization: "Bearer imgtok" },
      }),
      {} as any,
    );
    expect(res?.status).toBe(200);
    expect(res?.headers.get("Content-Disposition")).toContain("inline");
    expect(res?.headers.get("X-Content-Type-Options")).toBe("nosniff");

    // MCP aeolus_browser rejects localhost when allowLocalhost omitted
    const blocked = await callAeolusMcpTool("aeolus_browser", { url: "http://localhost:3000" }, { cwd: work, env: {} });
    expect(blocked.isError).toBe(true);
    expect(blocked.content[0]!.text).toContain("SSRF");
  });
});
