import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AcpClientOptions } from "../src/acp/client.js";
import { RemoteAcpBridge, type AcpClientLike } from "../src/remote/acpBridge.js";
import {
  TelegramGateway,
  buildTelegramStreamingPreview,
  chunkTelegramHtmlAware,
  chunkTelegramMessage,
  classifyTelegramError,
  markdownToTelegramHtml,
  sanitizeStreamingMarkdown,
  simplifyMarkdownForPlainFallback,
  type TelegramApiCaller,
} from "../src/remote/telegram.js";

function makeMockBridge(opts: {
  onPrompt: (text: string, emit: (u: Record<string, unknown>) => void) => Promise<void>;
}): RemoteAcpBridge {
  let onUpdate: ((u: Record<string, unknown>) => void) | undefined;
  return new RemoteAcpBridge({
    cwd: process.cwd(),
    estopPath: join(tmpdir(), `aeolus-tgfmt-estop-${Date.now()}-${Math.random()}`),
    createClient: (clientOpts: AcpClientOptions): AcpClientLike => {
      onUpdate = (u) => clientOpts.onSessionUpdate?.("sess-fmt-1", u);
      return {
        async start() {
          return { protocolVersion: 1, agentInfo: { name: "mock-acp", version: "1.0.0" } };
        },
        async newSession() {
          return {
            sessionId: "sess-fmt-1",
            models: {
              currentModelId: "gemini-4-neon-high",
              availableModels: [{ modelId: "gemini-4-neon-high", name: "Gemini 4 Neon" }],
            },
            modes: { currentModeId: "default", availableModes: [{ id: "default", name: "Default" }] },
          };
        },
        async prompt(_sid: string, text: string) {
          if (onUpdate) await opts.onPrompt(text, onUpdate);
          return { stopReason: "end_turn" };
        },
        async cancel() {},
        async listSessions() {
          return [];
        },
        async resumeSession() {
          return { sessionId: "sess-fmt-1" };
        },
        async forkSession() {
          return { sessionId: "sess-fmt-fork" };
        },
        async setModel() {},
        async setMode() {},
        respondPermission() {},
        close() {},
      };
    },
  });
}

describe("Hermes-grade Telegram rich-text formatting & chunking", () => {
  test("prevents illegal nested <code><code> on code-wrapped file:// and conversation:// links", () => {
    const html = markdownToTelegramHtml(
      "Edit [`acpBridge.ts`](file:///Users/dev/aeolus/src/remote/acpBridge.ts#L10-L20) and [`sess-1`](conversation://sess-1).",
    );
    expect(html).not.toContain("<code><code>");
    expect(html).not.toContain("</code></code>");
    expect(html).toContain("<code>acpBridge.ts#L10-L20</code>");
    expect(html).toContain("<code>sess-1</code>");
  });

  test("renders nested bold + italic, escaped/code table pipes, and Hermes expandable **> blockquotes", () => {
    const md = [
      "Check **bold with *italic* inside** and normal *italic* plus `2 * 3 * 4`.",
      "",
      "**> Expandable summary line",
      "**> - bullet inside quote||",
      "",
      "| Command | Modes | Description |",
      "| --- | --- | --- |",
      "| `/verbose` | `off|compact|normal` | Controls tool \\| progress |",
    ].join("\n");

    const html = markdownToTelegramHtml(md);
    expect(html).toContain("<b>bold with <i>italic</i> inside</b>");
    expect(html).toContain("<i>italic</i>");
    expect(html).toContain("<code>2 * 3 * 4</code>");
    expect(html).toContain("<blockquote expandable>Expandable summary line\n• bullet inside quote</blockquote>");
    expect(html).toContain("• Modes: <code>off|compact|normal</code>");
    expect(html).toContain("• Description: Controls tool | progress");
  });

  test("chunkTelegramMessage retreats out of open links/inline backticks and repeats GFM table headers", () => {
    const link = "[hermes_vs_aeolus_deep_dive.md](file:///Users/johannross/.gemini/antigravity-cli/brain/3449b711/hermes_vs_aeolus_deep_dive.md#L268-L280)";
    const text = `${"word ".repeat(50)}${link} trailing text after link ${"more ".repeat(40)}`;
    const chunks = chunkTelegramMessage(text, 320);
    expect(chunks.length).toBeGreaterThan(1);
    // The link must remain intact in whichever chunk contains it (never split mid-URL)
    const linkChunk = chunks.find((c) => c.includes("hermes_vs_aeolus_deep_dive.md"));
    expect(linkChunk).toBeDefined();
    expect(linkChunk).toContain(link);

    // Tall GFM table split repeats header + separator cleanly
    const rows = Array.from({ length: 40 }, (_, i) => `| Row_${i} | Value_${i} | Details for item ${i} |`).join("\n");
    const tableMd = `| Name | Val | Notes |\n| --- | --- | --- |\n${rows}`;
    const tableChunks = chunkTelegramMessage(tableMd, 600);
    expect(tableChunks.length).toBeGreaterThan(1);
    expect(tableChunks[1]).toContain("| Name | Val | Notes |");
    expect(tableChunks[1]).toContain("| --- | --- | --- |");
  });

  test("sanitizeStreamingMarkdown hides incomplete trailing file:// links and balances open formatting", () => {
    const partial = "Check **Next Up and [ROADMAP.md](file:///Users/johannross/Proj";
    const sanitized = sanitizeStreamingMarkdown(partial);
    expect(sanitized).not.toContain("file:///");
    expect(sanitized).toContain("ROADMAP.md");
    expect(markdownToTelegramHtml(sanitized)).toContain("<b>Next Up and ROADMAP.md</b>");
  });

  test("classifyTelegramError separates parse_error, too_long, not_modified, flood, and uncertain 5xx", () => {
    expect(classifyTelegramError({ ok: false, error_code: 400, description: "Bad Request: message is too long" })).toBe("too_long");
    expect(classifyTelegramError({ ok: false, error_code: 400, description: "Bad Request: can't parse entities: Tag \"code\" cannot be nested" })).toBe("parse_error");
    expect(classifyTelegramError({ ok: false, error_code: 400, description: "Bad Request: message is not modified" })).toBe("not_modified");
    expect(classifyTelegramError({ ok: false, error_code: 429, description: "Too Many Requests" })).toBe("flood");
    expect(classifyTelegramError({ ok: false, error_code: 502, description: "Bad Gateway" })).toBe("uncertain");
    expect(classifyTelegramError({ ok: false, description: "network timeout" })).toBe("uncertain");
  });

  test("simplifyMarkdownForPlainFallback collapses verbose file:// URIs cleanly", () => {
    const plain = simplifyMarkdownForPlainFallback(
      "See [ROADMAP.md](file:///Users/johannross/Projects/aeolus/ROADMAP.md#L10-L20).",
    );
    expect(plain).toBe("See ROADMAP.md#L10-L20.");
  });
});

describe("Hermes-grade Telegram streaming & anti-truncation delivery", () => {
  let tempDir: string;
  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "aeolus-tg-fmt-"));
  });
  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  test("NEVER truncates >3600 raw-markdown final reply with file:// links when edited into stream bubble", async () => {
    // Mirrors the exact live reply: >4,200 raw markdown chars due to file:// links, ~2,500 chars of HTML!
    const links = Array.from(
      { length: 22 },
      (_, i) =>
        `- **Item ${i + 1}** in [hermes_vs_aeolus_deep_dive.md](file:///Users/johannross/.gemini/antigravity-cli/brain/3449b711-1e84-4067-94b7-ff583d775041/hermes_vs_aeolus_deep_dive.md#L${i * 10}-L${i * 10 + 9}): concise description.`,
    ).join("\n");
    const fullReply = `### Next Up\n${links}\n\nFINAL_TAIL_MARKER_100_PERCENT_INTACT`;
    expect(fullReply.length).toBeGreaterThan(4200);
    expect(markdownToTelegramHtml(fullReply).length).toBeLessThan(4096);

    const bridge = makeMockBridge({
      onPrompt: async (_text, emit) => {
        emit({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: fullReply.slice(0, 1200) } });
        emit({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: fullReply.slice(1200) } });
      },
    });
    await bridge.start();

    const apiCalls: Array<{ method: string; body: Record<string, unknown> }> = [];
    let msgSeq = 100;
    const apiCall: TelegramApiCaller = async (method, body = {}) => {
      apiCalls.push({ method, body });
      if (method === "sendMessage") return { ok: true, result: { message_id: ++msgSeq } as never };
      return { ok: true, result: true as never };
    };

    const gw = new TelegramGateway({
      token: "123:test",
      allowedUsers: ["42"],
      bridge,
      receiptsPath: join(tempDir, "receipts.json"),
      streamingTransport: "edit",
      streamDebounceMs: 0,
      apiCall,
    });
    gw.start();

    try {
      await gw.handleUpdate({
        update_id: 1,
        message: { message_id: 1, from: { id: 42 }, chat: { id: 42, type: "private" }, text: "plans?" },
      });
      await gw.waitForIdle();

      const edits = apiCalls.filter((c) => c.method === "editMessageText");
      expect(edits.length).toBeGreaterThan(0);
      const finalEdit = edits[edits.length - 1]!;
      expect(finalEdit.body.parse_mode).toBe("HTML");
      expect(String(finalEdit.body.text)).toContain("FINAL_TAIL_MARKER_100_PERCENT_INTACT");
      expect(String(finalEdit.body.text)).toContain("<code>hermes_vs_aeolus_deep_dive.md#L210-L219</code>");
    } finally {
      gw.stop();
      bridge.close();
    }
  });

  test("retires tool-progress bubble for formatted HTML sendMessageDraft and recovers from draft parse_error", async () => {
    const bridge = makeMockBridge({
      onPrompt: async (_text, emit) => {
        emit({
          sessionUpdate: "tool_call",
          toolCallId: "t1",
          title: "read_file",
          kind: "read",
          status: "in_progress",
        });
        emit({
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "Streaming **formatted** reply with [file.ts](file:///tmp/partial" },
        });
        emit({
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "/file.ts) done!" },
        });
      },
    });
    await bridge.start();

    const apiCalls: Array<{ method: string; body: Record<string, unknown> }> = [];
    let msgSeq = 200;
    let firstDraftRejected = false;
    const apiCall: TelegramApiCaller = async (method, body = {}) => {
      apiCalls.push({ method, body });
      if (method === "sendMessage") return { ok: true, result: { message_id: ++msgSeq } as never };
      if (method === "sendMessageDraft" && !firstDraftRejected) {
        firstDraftRejected = true;
        return { ok: false, error_code: 400, description: "Bad Request: can't parse entities" };
      }
      return { ok: true, result: true as never };
    };

    const gw = new TelegramGateway({
      token: "123:test",
      allowedUsers: ["42"],
      bridge,
      receiptsPath: join(tempDir, "receipts.json"),
      toolVerbosity: "compact",
      cleanupProgress: true,
      streamingTransport: "auto",
      streamDebounceMs: 0,
      apiCall,
    });
    gw.start();

    try {
      await gw.handleUpdate({
        update_id: 2,
        message: { message_id: 2, from: { id: 42 }, chat: { id: 42, type: "private" }, text: "go" },
      });
      await gw.waitForIdle();

      // Tool progress bubble was deleted when prose started so native draft could stream
      expect(apiCalls.some((c) => c.method === "deleteMessage")).toBe(true);
      const drafts = apiCalls.filter((c) => c.method === "sendMessageDraft");
      expect(drafts.length).toBeGreaterThanOrEqual(2);
      // First draft attempted HTML and hid raw partial file:/// URL
      expect(drafts[0]!.body.parse_mode).toBe("HTML");
      expect(String(drafts[0]!.body.text)).not.toContain("file:///");
      // Second draft was plain fallback without poisoning draft transport!
      expect(drafts[1]!.body.parse_mode).toBeUndefined();
      // Final reply delivered via sendMessage in HTML
      const finalSends = apiCalls.filter((c) => c.method === "sendMessage");
      const lastSend = finalSends[finalSends.length - 1]!;
      expect(lastSend.body.parse_mode).toBe("HTML");
      expect(String(lastSend.body.text)).toContain("<code>file.ts</code> done!");
    } finally {
      gw.stop();
      bridge.close();
    }
  });

  test("recovers from reactive 400 MESSAGE_TOO_LONG on final edit via overflow split (zero truncation)", async () => {
    const reply = Array.from(
      { length: 65 },
      (_, i) => `Line ${i + 1}: **detail** about item ${i + 1} with extra context here.`,
    ).join("\n");
    expect(markdownToTelegramHtml(reply).length).toBeLessThan(4096);
    expect(markdownToTelegramHtml(reply).length).toBeGreaterThan(3300);

    const bridge = makeMockBridge({
      onPrompt: async (_text, emit) => {
        emit({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: reply } });
      },
    });
    await bridge.start();

    const apiCalls: Array<{ method: string; body: Record<string, unknown> }> = [];
    let msgSeq = 300;
    const apiCall: TelegramApiCaller = async (method, body = {}) => {
      apiCalls.push({ method, body });
      if (method === "sendMessage") return { ok: true, result: { message_id: ++msgSeq } as never };
      // Simulate Telegram rejecting an HTML edit > 3300 chars as MESSAGE_TOO_LONG
      if (method === "editMessageText" && String(body.text ?? "").length > 3300) {
        return { ok: false, error_code: 400, description: "Bad Request: message is too long" };
      }
      return { ok: true, result: true as never };
    };

    const gw = new TelegramGateway({
      token: "123:test",
      allowedUsers: ["42"],
      bridge,
      receiptsPath: join(tempDir, "receipts.json"),
      streamingTransport: "edit",
      streamDebounceMs: 0,
      apiCall,
    });
    gw.start();

    try {
      await gw.handleUpdate({
        update_id: 3,
        message: { message_id: 3, from: { id: 42 }, chat: { id: 42, type: "private" }, text: "long" },
      });
      await gw.waitForIdle();

      const combinedDelivered = [
        ...apiCalls
          .filter((c) => c.method === "editMessageText" && String(c.body.text ?? "").length <= 3300)
          .map((c) => String(c.body.text)),
        ...apiCalls
          .filter((c) => c.method === "sendMessage" && c.body.reply_parameters !== undefined)
          .map((c) => String(c.body.text)),
      ].join("\n");
      expect(combinedDelivered).toContain("Line 1:");
      expect(combinedDelivered).toContain("Line 65:");
      // Continuation message was chained onto the edited message
      const cont = apiCalls.find((c) => c.method === "sendMessage" && c.body.reply_parameters !== undefined);
      expect(cont).toBeDefined();
    } finally {
      gw.stop();
      bridge.close();
    }
  });

  test("deduplicates identical overflow streaming previews and builds bounded preview HTML", () => {
    const huge = Array.from({ length: 120 }, (_, i) => `Paragraph ${i}: **hello** world text here.`).join("\n\n");
    const p1 = buildTelegramStreamingPreview(huge.slice(0, 5000), 3850);
    const p2 = buildTelegramStreamingPreview(huge, 3850);
    expect(p1.overflowed).toBe(true);
    expect(p1.html.length).toBeLessThanOrEqual(3850);
    expect(p2.html.length).toBeLessThanOrEqual(3850);
    expect(p1.markdown).toContain("… ▍");
    expect(chunkTelegramHtmlAware(huge).every((c) => markdownToTelegramHtml(c).length <= 4096)).toBe(true);
  });

  test("separates intermediate progress messages, tool milestones, and final reply into distinct messages and drafts", async () => {
    const bridge = makeMockBridge({
      onPrompt: async (_text, emit) => {
        // Segment 0: intermediate progress message before tools run
        emit({
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "Step 1: inspecting config and patching parser." },
        });
        // Tool call seals Segment 0 as its own milestone message and opens dedicated progress card
        emit({
          sessionUpdate: "tool_call",
          toolCallId: "tc-steps",
          title: "update_steps",
          kind: "other",
          status: "in_progress",
          rawInput: {
            steps: [
              { title: "Patch parser", status: "done" },
              { title: "Run verification suite", status: "in_progress" },
            ],
          },
        });
        emit({
          sessionUpdate: "tool_call_update",
          toolCallId: "tc-steps",
          title: "update_steps",
          status: "completed",
        });
        // Segment 1: second milestone update before another tool call
        emit({
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "Step 2: parser fixed, running tests now." },
        });
        emit({
          sessionUpdate: "tool_call",
          toolCallId: "tc-run",
          title: "run_command",
          kind: "execute",
          status: "in_progress",
        });
        emit({
          sessionUpdate: "tool_call_update",
          toolCallId: "tc-run",
          title: "run_command",
          status: "completed",
        });
        // Segment 2: final answer
        emit({
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "All checks green — shipped cleanly!" },
        });
      },
    });
    await bridge.start();

    const apiCalls: Array<{ method: string; body: Record<string, unknown> }> = [];
    let msgSeq = 300;
    const apiCall: TelegramApiCaller = async (method, body = {}) => {
      apiCalls.push({ method, body });
      if (method === "sendMessage") return { ok: true, result: { message_id: ++msgSeq } as never };
      return { ok: true, result: true as never };
    };

    const gw = new TelegramGateway({
      token: "123:test",
      allowedUsers: ["42"],
      bridge,
      receiptsPath: join(tempDir, "receipts-seg.json"),
      toolVerbosity: "compact",
      cleanupProgress: true,
      streamingTransport: "auto",
      streamDebounceMs: 0,
      apiCall,
    });
    gw.start();

    try {
      await gw.handleUpdate({
        update_id: 9,
        message: { message_id: 9, from: { id: 42 }, chat: { id: 42, type: "private" }, text: "ship it" },
      });
      await gw.waitForIdle();

      const sends = apiCalls.filter((c) => c.method === "sendMessage").map((c) => String(c.body.text ?? ""));
      const drafts = apiCalls.filter((c) => c.method === "sendMessageDraft");

      // 1. Each intermediate progress message became its OWN standalone message
      const step1Msg = sends.find((t) => t.includes("Step 1: inspecting config"));
      const step2Msg = sends.find((t) => t.includes("Step 2: parser fixed"));
      const finalMsg = sends[sends.length - 1]!;
      expect(step1Msg).toBeDefined();
      expect(step2Msg).toBeDefined();
      expect(step1Msg).not.toContain("Step 2:");
      expect(step2Msg).not.toContain("Step 1:");
      // 2. Final message contains ONLY the final answer (zero re-dump of earlier progress messages!)
      expect(finalMsg).toContain("All checks green — shipped cleanly!");
      expect(finalMsg).not.toContain("Step 1:");
      expect(finalMsg).not.toContain("Step 2:");
      // 3. Dedicated progress card rendered milestones even AFTER Step 1 prose had streamed
      expect(sends.some((t) => t.includes("Milestones") && t.includes("Patch parser"))).toBe(true);
      // 4. Each prose segment streamed into its own distinct draft_id containing ONLY that segment
      const distinctDraftIds = new Set(drafts.map((d) => d.body.draft_id));
      expect(distinctDraftIds.size).toBeGreaterThanOrEqual(3);
      const lastDraftText = String(drafts[drafts.length - 1]!.body.text ?? "");
      expect(lastDraftText).toContain("All checks green");
      expect(lastDraftText).not.toContain("Step 1:");
    } finally {
      gw.stop();
      bridge.close();
    }
  });

  test("suppresses historical session/load replay chunks during resumeSession so new messages never re-send old trail", async () => {
    let onUpdate: ((u: Record<string, unknown>) => void) | undefined;
    const bridge = new RemoteAcpBridge({
      cwd: process.cwd(),
      estopPath: join(tmpdir(), `aeolus-tgreplay-estop-${Date.now()}`),
      fetchQuota: async () => ({ fetchedAt: Date.now(), groups: [] }),
      createClient: (clientOpts: AcpClientOptions): AcpClientLike => {
        onUpdate = (u) => clientOpts.onSessionUpdate?.("sess-old-1", u);
        return {
          async start() {
            return { protocolVersion: 1, agentInfo: { name: "mock-acp", version: "1.5.30" } };
          },
          async newSession() {
            return { sessionId: "sess-boot-fresh" };
          },
          async listSessions() {
            return [];
          },
          async resumeSession(id) {
            // Simulate agy acp replaying 2 historical turns during session/load
            onUpdate?.({
              sessionUpdate: "agent_message_chunk",
              content: { type: "text", text: "HISTORICAL_TURN_1_PROSE" },
            });
            onUpdate?.({
              sessionUpdate: "tool_call",
              toolCallId: "old-tc-1",
              title: "read_file",
              status: "completed",
            });
            onUpdate?.({
              sessionUpdate: "agent_message_chunk",
              content: { type: "text", text: "HISTORICAL_TURN_2_PROSE" },
            });
            return { sessionId: id };
          },
          async setModel() {},
          async setMode() {},
          async prompt() {
            onUpdate?.({
              sessionUpdate: "agent_message_chunk",
              content: { type: "text", text: "Brand-new fresh answer only." },
            });
            return { stopReason: "end_turn" };
          },
          cancel() {},
          respondPermission() {},
          close() {},
        };
      },
    });
    await bridge.start();

    const apiCalls: Array<{ method: string; body: Record<string, unknown> }> = [];
    let msgSeq = 600;
    const apiCall: TelegramApiCaller = async (method, body = {}) => {
      apiCalls.push({ method, body });
      if (method === "sendMessage") return { ok: true, result: { message_id: ++msgSeq } as never };
      return { ok: true, result: true as never };
    };

    const gw = new TelegramGateway({
      token: "123:test",
      allowedUsers: ["42"],
      bridge,
      receiptsPath: join(tempDir, "receipts-replay.json"),
      streamingTransport: "auto",
      streamDebounceMs: 0,
      apiCall,
    });
    // Pre-bind route to the previous session (simulating /restart persistence)
    (gw as unknown as { routeSessions: Map<string, string> }).routeSessions.set("42", "sess-old-1");
    gw.start();

    try {
      await gw.handleUpdate({
        update_id: 77,
        message: { message_id: 77, from: { id: 42 }, chat: { id: 42, type: "private" }, text: "hello after restart" },
      });
      await gw.waitForIdle();

      const allTexts = apiCalls
        .filter((c) => c.method === "sendMessage" || c.method === "sendMessageDraft")
        .map((c) => String(c.body.text ?? ""));
      expect(allTexts.some((t) => t.includes("HISTORICAL_TURN_1_PROSE"))).toBe(false);
      expect(allTexts.some((t) => t.includes("HISTORICAL_TURN_2_PROSE"))).toBe(false);
      const sentMsgs = apiCalls.filter((c) => c.method === "sendMessage").map((c) => String(c.body.text ?? ""));
      expect(sentMsgs).toHaveLength(1);
      expect(sentMsgs[0]).toContain("Brand-new fresh answer only.");
    } finally {
      gw.stop();
      bridge.close();
    }
  });
});
