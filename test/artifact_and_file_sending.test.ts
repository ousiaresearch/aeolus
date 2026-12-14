import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RemoteAcpBridge, type AcpClientLike } from "../src/remote/acpBridge.js";
import {
  guessMimeType,
  isBlockedOutboundSecretPath,
  parseSendFileDirectives,
  resolveSafeOutboundFile,
} from "../src/remote/fileTransfer.js";
import { buildMobileAppHtml } from "../src/remote/mobileAppHtml.js";
import {
  TelegramGateway,
  type TelegramApiCaller,
} from "../src/remote/telegram.js";
import { sanitizeStreamingMarkdown } from "../src/remote/telegramFormat.js";
import { createMobileWebFetchHandler } from "../src/remote/webServer.js";

function makeTempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function makeMockBridge(
  cwd: string,
  sessionId: string,
  onPrompt?: (text: string, emit: (u: Record<string, unknown>) => void) => Promise<void>,
): RemoteAcpBridge {
  let onUpdate: ((u: Record<string, unknown>) => void) | undefined;
  return new RemoteAcpBridge({
    cwd,
    estopPath: join(cwd, "ESTOP"),
    fetchQuota: async () => ({ fetchedAt: Date.now(), groups: [] }),
    createClient: (cOpts): AcpClientLike => {
      onUpdate = (u) => cOpts.onSessionUpdate?.(sessionId, u);
      return {
        async start() {
          return { protocolVersion: 1, agentInfo: { name: "mock-acp", version: "1.5.30" } };
        },
        async newSession() {
          return {
            sessionId,
            models: { currentModelId: "gemini-4-neon-high", availableModels: [] },
            modes: { currentModeId: "default", availableModes: [] },
          };
        },
        async listSessions() {
          return [];
        },
        async resumeSession(id) {
          return { sessionId: id };
        },
        async setMode() {},
        async setModel() {},
        async prompt(_sid, text) {
          if (onPrompt && onUpdate) await onPrompt(text, onUpdate);
          return { stopReason: "end_turn" };
        },
        cancel() {},
        respondPermission() {},
        close() {},
      };
    },
  });
}

describe("Outbound File Transfer & Zero-Truncation Artifacts", () => {
  test("parseSendFileDirectives, sanitizeStreamingMarkdown, and secret-path blocking (including symlinks)", () => {
    const parsed = parseSendFileDirectives(
      'Here is your report.\n<aeolus-send-file path="/tmp/report.md" caption="Full Audit" />\n<aeolus-send-file path="notes.txt">Extra</aeolus-send-file>',
    );
    expect(parsed.cleanText).toBe("Here is your report.");
    expect(parsed.files).toEqual([
      { path: "/tmp/report.md", caption: "Full Audit" },
      { path: "notes.txt", caption: "Extra" },
    ]);

    expect(sanitizeStreamingMarkdown("Sending now\n<aeolus-send-file path=\"/tmp/foo")).toBe("Sending now");
    expect(guessMimeType("audit.md")).toContain("text/markdown");
    expect(guessMimeType("chart.png")).toBe("image/png");
    expect(isBlockedOutboundSecretPath("/home/user/.env")).toBe(true);
    expect(isBlockedOutboundSecretPath("/home/user/.gemini/aeolus/telegram.token")).toBe(true);
    expect(isBlockedOutboundSecretPath("/home/user/.ssh/id_ed25519")).toBe(true);

    const dir = makeTempDir("aeolus-file-sec-");
    try {
      const okFile = join(dir, "audit.md");
      const envFile = join(dir, ".env");
      const symlinkToEnv = join(dir, "innocent.md");
      writeFileSync(okFile, "# Full Report\nHello world\n", "utf8");
      writeFileSync(envFile, "SECRET=123\n", "utf8");
      symlinkSync(envFile, symlinkToEnv);

      const good = resolveSafeOutboundFile("audit.md", { cwd: dir });
      expect(good.ok).toBe(true);
      if (good.ok) {
        expect(good.filename).toBe("audit.md");
        expect(good.mimeType).toContain("text/markdown");
      }

      const blockedDirect = resolveSafeOutboundFile(".env", { cwd: dir });
      expect(blockedDirect.ok).toBe(false);

      const blockedSymlink = resolveSafeOutboundFile("innocent.md", { cwd: dir });
      expect(blockedSymlink.ok).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("Telegram /artifact sends FULL long artifact (zero truncation) + attaches .md, /sendfile & <aeolus-send-file> work", async () => {
    const dir = makeTempDir("aeolus-tg-art-");
    const origBrainRoot = process.env.AEOLUS_BRAIN_DIR;
    const sid = `sess-art-${Date.now()}`;
    const brainRoot = join(dir, "brain");
    const artDir = join(brainRoot, sid);
    mkdirSync(artDir, { recursive: true });
    process.env.AEOLUS_BRAIN_DIR = brainRoot;

    const longBody = Array.from(
      { length: 85 },
      (_, i) => `Section ${i + 1}: Detailed finding about item ${i + 1} with concrete evidence.`,
    ).join("\n");
    const artPath = join(artDir, "full_audit.md");
    writeFileSync(artPath, `# Full Comparative Audit\n\n${longBody}\n\nFINAL_SENTINEL_LINE_999`, "utf8");
    const wsFile = join(dir, "summary.txt");
    writeFileSync(wsFile, "Workspace summary file payload\n", "utf8");
    writeFileSync(join(dir, ".env"), "TOP_SECRET=nope\n", "utf8");

    const bridge = makeMockBridge(dir, sid, async (_text, emit) => {
      emit({
        sessionUpdate: "agent_message_chunk",
        content: {
          type: "text",
          text: `Attached the full audit below.\n<aeolus-send-file path="${artPath}" caption="Comparative Audit" />`,
        },
      });
    });
    await bridge.start();

    const apiCalls: Array<{ method: string; body: Record<string, unknown> }> = [];
    let msgSeq = 500;
    const apiCall: TelegramApiCaller = async (method, body = {}) => {
      apiCalls.push({ method, body });
      if (method === "sendMessage" || method === "sendDocument") {
        return { ok: true, result: { message_id: ++msgSeq } as never };
      }
      return { ok: true, result: true as never };
    };

    const gw = new TelegramGateway({
      token: "123:test",
      allowedUsers: ["42"],
      bridge,
      receiptsPath: join(dir, "receipts.json"),
      streamingTransport: "off",
      apiCall,
    });
    gw.start();

    try {
      // 1. /artifact delivers FULL text (including FINAL_SENTINEL_LINE_999, zero truncation) AND auto-attaches .md
      await gw.handleUpdate({
        update_id: 1,
        message: { message_id: 1, from: { id: 42 }, chat: { id: 42, type: "private" }, text: "/artifact" },
      });
      await gw.waitForIdle();

      const artSends = apiCalls.filter((c) => c.method === "sendMessage").map((c) => String(c.body.text ?? ""));
      const combinedArtText = artSends.join("\n");
      expect(combinedArtText).not.toContain("truncated");
      expect(combinedArtText).toContain("FINAL_SENTINEL_LINE_999");

      const artDocs = apiCalls.filter((c) => c.method === "sendDocument");
      expect(artDocs.length).toBe(1);
      expect(artDocs[0]?.body.filename).toBe("full_audit.md");
      expect(String(artDocs[0]?.body.content)).toContain("FINAL_SENTINEL_LINE_999");

      // 2. /sendfile sends workspace file and blocks .env
      apiCalls.length = 0;
      await gw.handleUpdate({
        update_id: 2,
        message: { message_id: 2, from: { id: 42 }, chat: { id: 42, type: "private" }, text: "/sendfile summary.txt" },
      });
      await gw.handleUpdate({
        update_id: 3,
        message: { message_id: 3, from: { id: 42 }, chat: { id: 42, type: "private" }, text: "/sendfile .env" },
      });
      await gw.waitForIdle();

      const sentFiles = apiCalls.filter((c) => c.method === "sendDocument");
      expect(sentFiles.length).toBe(1);
      expect(sentFiles[0]?.body.filename).toBe("summary.txt");
      expect(
        apiCalls.some((c) => c.method === "sendMessage" && String(c.body.text ?? "").includes("Blocked")),
      ).toBe(true);

      // 3. Agent-emitted <aeolus-send-file> strips XML from prose and attaches the file via sendDocument
      apiCalls.length = 0;
      await gw.handleUpdate({
        update_id: 4,
        message: { message_id: 4, from: { id: 42 }, chat: { id: 42, type: "private" }, text: "send me the audit" },
      });
      await gw.waitForIdle();

      const replyTexts = apiCalls.filter((c) => c.method === "sendMessage").map((c) => String(c.body.text ?? ""));
      expect(replyTexts.some((t) => t.includes("Attached the full audit below."))).toBe(true);
      expect(replyTexts.some((t) => t.includes("<aeolus-send-file"))).toBe(false);
      const agentDocs = apiCalls.filter((c) => c.method === "sendDocument");
      expect(agentDocs.length).toBe(1);
      expect(agentDocs[0]?.body.filename).toBe("full_audit.md");
      expect(String(agentDocs[0]?.body.caption)).toContain("Comparative Audit");

      // 4. Mobile PWA download endpoints & full-artifact HTML (no 300-line slice)
      const handler = createMobileWebFetchHandler({ bridge, token: "pwa-tok" });
      const dlArt = await handler(
        new Request("http://127.0.0.1:8787/api/artifact/download?name=full_audit.md", {
          headers: { Authorization: "Bearer pwa-tok" },
        }),
      );
      expect(dlArt?.status).toBe(200);
      expect(dlArt?.headers.get("Content-Disposition")).toContain("full_audit.md");
      expect(await dlArt?.text()).toContain("FINAL_SENTINEL_LINE_999");

      const dlFile = await handler(
        new Request("http://127.0.0.1:8787/api/file?path=summary.txt", {
          headers: { Authorization: "Bearer pwa-tok" },
        }),
      );
      expect(dlFile?.status).toBe(200);
      expect(await dlFile?.text()).toContain("Workspace summary file payload");

      const blockedPwa = await handler(
        new Request("http://127.0.0.1:8787/api/file?path=.env", {
          headers: { Authorization: "Bearer pwa-tok" },
        }),
      );
      expect(blockedPwa?.status).toBe(403);

      const html = buildMobileAppHtml();
      expect(html).not.toContain("lines.slice(0, 300)");
      expect(html).toContain("/api/artifact/download");
    } finally {
      gw.stop();
      bridge.close();
      if (origBrainRoot === undefined) delete process.env.AEOLUS_BRAIN_DIR;
      else process.env.AEOLUS_BRAIN_DIR = origBrainRoot;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
