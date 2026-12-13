import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AcpClientOptions } from "../src/acp/client.js";
import type { AcpPermissionRequest } from "../src/acp/types.js";
import {
  deriveAlwaysAllowKeys,
  RemoteAcpBridge,
  type AcpClientLike,
} from "../src/remote/acpBridge.js";
import { CallbackStore } from "../src/remote/callbackStore.js";
import {
  parseStructuredChoices,
  TelegramGateway,
  type TelegramApiCaller,
} from "../src/remote/telegram.js";
import { inferDefaultWarmTtlSeconds } from "../src/store/cacheClock.js";
import { COCKPIT_SLASH_COMMANDS } from "../src/store/slashCommands.js";

function makeRichMockBridge(opts?: {
  models?: Array<{ modelId: string; name: string }>;
  sessions?: Array<{ sessionId: string; title: string; cwd: string }>;
  onPrompt?: (text: string, emitUpdate: (u: Record<string, unknown>) => void) => Promise<void>;
}) {
  let onUpdate: ((u: Record<string, unknown>) => void) | undefined;
  let onPermission: ((req: AcpPermissionRequest) => void) | undefined;
  const models = opts?.models ?? [
    { modelId: "gemini-4-neon", name: "Gemini 4 Neon" },
    { modelId: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
    { modelId: "gemini-4-carbon", name: "Gemini 4 Carbon" },
    { modelId: "gemini-4-helium", name: "Gemini 4 Helium" },
    { modelId: "claude-opus-4-6", name: "Claude Opus 4.6" },
    { modelId: "claude-sonnet-4-6", name: "Claude Sonnet 4.6" },
    { modelId: "gpt-5-4", name: "GPT-5.4" },
    { modelId: "gpt-5-4-mini", name: "GPT-5.4 Mini" },
  ];
  const sessions = opts?.sessions ?? [
    { sessionId: "sess-01", title: "Session One", cwd: "/repo" },
    { sessionId: "sess-02", title: "Session Two", cwd: "/repo" },
    { sessionId: "sess-03", title: "Session Three", cwd: "/repo" },
    { sessionId: "sess-04", title: "Session Four", cwd: "/repo" },
    { sessionId: "sess-05", title: "Session Five", cwd: "/repo" },
    { sessionId: "sess-06", title: "Session Six", cwd: "/repo" },
    { sessionId: "sess-07", title: "Session Seven", cwd: "/repo" },
  ];
  const prompts: string[] = [];
  let switchedModel = "";
  let switchedMode = "";
  let resumedSid = "";
  const permissionResponses: Array<{ rpcId: number | string; optionId: string | null }> = [];

  const bridge = new RemoteAcpBridge({
    cwd: process.cwd(),
    redactOutputs: true,
    approvalTimeoutMs: 5_000,
    estopPath: join(tmpdir(), `aeolus-p1-no-estop-${Date.now()}-${Math.random()}`),
    fetchQuota: async () => {
      const gemini = {
        name: "Gemini Models",
        pool: "gemini" as const,
        buckets: [
          { id: "gemini-5h", name: "5h", window: "5h", remainingFraction: 0.8, remainingPct: 80 },
          { id: "gemini-weekly", name: "weekly", window: "weekly", remainingFraction: 0.9, remainingPct: 90 },
        ],
        fiveHour: { id: "gemini-5h", name: "5h", window: "5h", remainingFraction: 0.8, remainingPct: 80 },
        weekly: { id: "gemini-weekly", name: "weekly", window: "weekly", remainingFraction: 0.9, remainingPct: 90 },
      };
      const thirdParty = {
        name: "Claude and GPT models",
        pool: "third_party" as const,
        buckets: [
          { id: "3p-5h", name: "5h", window: "5h", remainingFraction: 0.95, remainingPct: 95 },
          { id: "3p-weekly", name: "weekly", window: "weekly", remainingFraction: 1, remainingPct: 100 },
        ],
        fiveHour: { id: "3p-5h", name: "5h", window: "5h", remainingFraction: 0.95, remainingPct: 95 },
        weekly: { id: "3p-weekly", name: "weekly", window: "weekly", remainingFraction: 1, remainingPct: 100 },
      };
      return {
        fetchedAt: Date.now(),
        groups: [gemini, thirdParty],
        gemini,
        thirdParty,
      };
    },
    createClient: (clientOpts: AcpClientOptions): AcpClientLike => {
      onUpdate = (u) => clientOpts.onSessionUpdate?.("sess-01", u);
      onPermission = clientOpts.onPermissionRequest;
      return {
        async start() {
          return { protocolVersion: 1, agentInfo: { name: "MockAgy", version: "1.0" } };
        },
        async newSession() {
          return {
            sessionId: "sess-01",
            models: { availableModels: models, currentModelId: models[0]!.modelId },
            modes: {
              availableModes: [
                { id: "default", name: "Default" },
                { id: "plan", name: "Plan" },
                { id: "auto", name: "Auto" },
              ],
              currentModeId: "default",
            },
          };
        },
        async listSessions() {
          return sessions;
        },
        async resumeSession(sid) {
          resumedSid = sid;
          return {
            sessionId: sid,
            models: { availableModels: models, currentModelId: models[0]!.modelId },
            modes: {
              availableModes: [
                { id: "default", name: "Default" },
                { id: "plan", name: "Plan" },
                { id: "auto", name: "Auto" },
              ],
              currentModeId: "default",
            },
          };
        },
        async forkSession(sid) {
          return {
            sessionId: `${sid}-branch`,
            models: { availableModels: models, currentModelId: models[0]!.modelId },
            modes: {
              availableModes: [
                { id: "default", name: "Default" },
                { id: "plan", name: "Plan" },
                { id: "auto", name: "Auto" },
              ],
              currentModeId: "default",
            },
          };
        },
        async setMode(_sid, modeId) {
          switchedMode = modeId;
        },
        async setModel(_sid, modelId) {
          switchedModel = modelId;
        },
        async prompt(_sid, text) {
          prompts.push(text);
          if (opts?.onPrompt && onUpdate) {
            await opts.onPrompt(text, onUpdate);
          }
          return { stopReason: "end_turn" };
        },
        cancel() {},
        respondPermission(rpcId, optionId) {
          permissionResponses.push({ rpcId, optionId });
        },
        close() {},
      };
    },
  });

  return {
    bridge,
    prompts,
    permissionResponses,
    get switchedModel() {
      return switchedModel;
    },
    get switchedMode() {
      return switchedMode;
    },
    get resumedSid() {
      return resumedSid;
    },
    emitUpdate: (u: Record<string, unknown>) => onUpdate?.(u),
    triggerPermission: (req: AcpPermissionRequest) => onPermission?.(req),
  };
}

describe("P1-A: First-time oversized tool-output clipper + byte-exact spill archive", () => {
  const hookPath = join(process.cwd(), "plugins/aeolus-guard/hooks/post_tool_guard.py");

  test("clips oversized run_command output (60% head + 30% tail) and archives byte-exact original at 0600", () => {
    const tmp = mkdtempSync(join(tmpdir(), "aeolus-p1a-"));
    try {
      const cfgPath = join(tmp, "token-guard.json");
      writeFileSync(
        cfgPath,
        JSON.stringify({
          toolOutputClipEnabled: true,
          maxToolOutputChars: 2000,
          duplicateStubEnabled: true,
        }),
        "utf8",
      );
      const lines = Array.from({ length: 200 }, (_, i) => `LOG_LINE_${String(i).padStart(4, "0")}: ${"x".repeat(40)}`);
      const bigOutput = lines.join("\n"); // ~11,000 chars

      const payload = {
        conversationId: "conv-clip-test",
        stepIdx: 7,
        cwd: tmp,
        artifactDirectoryPath: tmp,
        toolCall: { id: "tc-big", name: "run_command", args: { CommandLine: "bun test" } },
        result: bigOutput,
      };
      const proc = Bun.spawnSync(["python3", hookPath], {
        stdin: new TextEncoder().encode(JSON.stringify(payload)),
        env: { ...process.env, AEOLUS_HOME: tmp, AEOLUS_GUARD_CONFIG: cfgPath },
      });
      const res = JSON.parse(new TextDecoder().decode(proc.stdout).trim()) as {
        overwriteResult?: string;
      };
      expect(typeof res.overwriteResult).toBe("string");
      const clipped = res.overwriteResult!;
      expect(clipped.length).toBeLessThan(bigOutput.length);
      expect(clipped).toContain("LOG_LINE_0000"); // head preserved
      expect(clipped).toContain("LOG_LINE_0199"); // tail preserved
      expect(clipped).toContain("aeolus-guard clipped");
      const pathMatch = clipped.match(/archived at: ([^\s]+?\.txt)/);
      expect(pathMatch).not.toBeNull();
      const archivedPath = pathMatch![1]!;
      expect(existsSync(archivedPath)).toBe(true);
      expect(readFileSync(archivedPath, "utf8")).toBe(bigOutput);
      expect(statSync(archivedPath).mode & 0o777).toBe(0o600);

      // read_file is exempt from clipping (read_guard handles line slicing)
      const readRes = Bun.spawnSync(["python3", hookPath], {
        stdin: new TextEncoder().encode(
          JSON.stringify({
            ...payload,
            stepIdx: 8,
            toolCall: { id: "tc-read", name: "read_file", args: { Path: "/tmp/a.ts" } },
            result: bigOutput + "\nunique",
          }),
        ),
        env: { ...process.env, AEOLUS_HOME: tmp, AEOLUS_GUARD_CONFIG: cfgPath },
      });
      const parsedRead = JSON.parse(new TextDecoder().decode(readRes.stdout).trim()) as Record<string, unknown>;
      expect(parsedRead.overwriteResult).toBeUndefined();
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("P1-B: CallbackStore, Paginated Pickers, [Deny & Steer], & Multiple-Choice Inline Keyboards", () => {
  let tempDir: string;
  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "aeolus-p1b-"));
  });
  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  test("CallbackStore enforces compact tokens, TTL expiry, owner binding, and atomic group invalidation", () => {
    const store = new CallbackStore();
    const t0 = 1_700_000_000_000;
    const tok1 = store.register(
      { action: "model_select", payload: { modelId: "m1" }, ownerUserId: "42", chatId: 1, groupId: "g1", ttlMs: 10_000 },
      t0,
    );
    const tok2 = store.register(
      { action: "model_select", payload: { modelId: "m2" }, ownerUserId: "42", chatId: 1, groupId: "g1", ttlMs: 10_000 },
      t0,
    );
    expect(tok1.length).toBeLessThanOrEqual(20);
    // Different user blocked
    const wrongUser = store.resolve(tok1, "999", t0 + 100);
    expect(wrongUser).toEqual({ ok: false, reason: "not_owner" });
    // Owner resolves tok1 -> atomically invalidates sibling tok2 in group g1
    const ok = store.resolve(tok1, "42", t0 + 100);
    expect(ok.ok).toBe(true);
    expect(store.resolve(tok2, "42", t0 + 100)).toEqual({ ok: false, reason: "not_found_or_expired" });

    // Expiry check
    const tokExp = store.register(
      { action: "menu_close", ownerUserId: "42", chatId: 1, ttlMs: 5_000 },
      t0,
    );
    expect(store.resolve(tokExp, "42", t0 + 10_000)).toEqual({
      ok: false,
      reason: "not_found_or_expired",
    });
  });

  test("parseStructuredChoices extracts single/multi-select options and strips XML cleanly", () => {
    const single = parseStructuredChoices(
      'Pick a framework:\n\n<aeolus-choices mode="single" question="Framework?">\n- Next.js\n- Remix\n- Astro\n</aeolus-choices>',
    );
    expect(single.cleanText).toBe("Pick a framework:");
    expect(single.choices).toEqual({
      mode: "single",
      question: "Framework?",
      options: ["Next.js", "Remix", "Astro"],
    });

    const multi = parseStructuredChoices(
      'Select targets:\n<aeolus-choices mode="multi">["macOS", "Linux", "Docker"]</aeolus-choices>',
    );
    expect(multi.cleanText).toBe("Select targets:");
    expect(multi.choices?.mode).toBe("multi");
    expect(multi.choices?.options).toEqual(["macOS", "Linux", "Docker"]);
  });

  test("paginated /model (pool -> model), /mode, /sessions, [Deny & Steer], and multi-select choices work end-to-end", async () => {
    const mock = makeRichMockBridge({
      onPrompt: async (text, emitUpdate) => {
        if (text === "ask choices") {
          emitUpdate({
            sessionUpdate: "agent_message_chunk",
            content: {
              type: "text",
              text: 'Choose platforms:\n<aeolus-choices mode="multi" question="Platforms">\n- macOS\n- Linux\n- Windows\n</aeolus-choices>',
            },
          });
        } else {
          emitUpdate({
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: `Echo: ${text}` },
          });
        }
      },
    });
    await mock.bridge.start();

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
      bridge: mock.bridge,
      receiptsPath: join(tempDir, "receipts.json"),
      streamingTransport: "edit",
      streamDebounceMs: 10,
      apiCall,
    });
    gw.start();

    try {
      // 1. /model opens Step 1 pool picker -> tap Claude/GPT pool -> select Claude Opus 4.6
      await gw.handleUpdate({
        update_id: 1,
        message: { message_id: 1, from: { id: 42 }, chat: { id: 42, type: "private" }, text: "/model" },
      });
      const poolSend = apiCalls.filter((c) => c.method === "sendMessage").pop()!;
      const poolKb = (poolSend.body.reply_markup as { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> }).inline_keyboard;
      const thirdPartyBtn = poolKb.flat().find((b) => b.text.includes("Claude / GPT"))!;
      expect(thirdPartyBtn.callback_data.startsWith("cb:")).toBe(true);

      await gw.handleUpdate({
        update_id: 2,
        callback_query: {
          id: "q-pool",
          from: { id: 42 },
          message: { message_id: msgSeq, chat: { id: 42, type: "private" } },
          data: thirdPartyBtn.callback_data,
        },
      });
      const pageEdit = apiCalls.filter((c) => c.method === "editMessageText").pop()!;
      const modelKb = (pageEdit.body.reply_markup as { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> }).inline_keyboard;
      const opusBtn = modelKb.flat().find((b) => b.text.includes("Claude Opus 4.6"))!;
      await gw.handleUpdate({
        update_id: 3,
        callback_query: {
          id: "q-opus",
          from: { id: 42 },
          message: { message_id: msgSeq, chat: { id: 42, type: "private" } },
          data: opusBtn.callback_data,
        },
      });
      expect(mock.switchedModel).toBe("claude-opus-4-6");

      // 2. /mode inline picker -> select "plan"
      await gw.handleUpdate({
        update_id: 4,
        message: { message_id: 4, from: { id: 42 }, chat: { id: 42, type: "private" }, text: "/mode" },
      });
      const modeSend = apiCalls.filter((c) => c.method === "sendMessage").pop()!;
      const modeKb = (modeSend.body.reply_markup as { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> }).inline_keyboard;
      const planBtn = modeKb.flat().find((b) => b.text.includes("(plan)"))!;
      await gw.handleUpdate({
        update_id: 5,
        callback_query: {
          id: "q-mode",
          from: { id: 42 },
          message: { message_id: msgSeq, chat: { id: 42, type: "private" } },
          data: planBtn.callback_data,
        },
      });
      expect(mock.switchedMode).toBe("plan");

      // 3. /sessions pagination (7 sessions -> page 1 has 6 + Next ▶ -> page 2 has sess-07)
      await gw.handleUpdate({
        update_id: 6,
        message: { message_id: 6, from: { id: 42 }, chat: { id: 42, type: "private" }, text: "/sessions" },
      });
      const sessSend = apiCalls.filter((c) => c.method === "sendMessage").pop()!;
      const sessKb1 = (sessSend.body.reply_markup as { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> }).inline_keyboard;
      const nextBtn = sessKb1.flat().find((b) => b.text.includes("Next"))!;
      await gw.handleUpdate({
        update_id: 7,
        callback_query: {
          id: "q-snext",
          from: { id: 42 },
          message: { message_id: msgSeq, chat: { id: 42, type: "private" } },
          data: nextBtn.callback_data,
        },
      });
      const sessEdit2 = apiCalls.filter((c) => c.method === "editMessageText").pop()!;
      const sessKb2 = (sessEdit2.body.reply_markup as { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> }).inline_keyboard;
      const s7Btn = sessKb2.flat().find((b) => b.text.includes("Session Seven"))!;
      await gw.handleUpdate({
        update_id: 8,
        callback_query: {
          id: "q-s7",
          from: { id: 42 },
          message: { message_id: msgSeq, chat: { id: 42, type: "private" } },
          data: s7Btn.callback_data,
        },
      });
      expect(mock.resumedSid).toBe("sess-07");

      // 4. Multi-select `<aeolus-choices>` -> toggle macOS + Linux -> Submit -> dispatches "macOS, Linux"
      await gw.handleUpdate({
        update_id: 9,
        message: { message_id: 9, from: { id: 42 }, chat: { id: 42, type: "private" }, text: "ask choices" },
      });
      await gw.waitForIdle();
      const choiceSend = apiCalls
        .filter((c) => (c.method === "sendMessage" || c.method === "editMessageText") && c.body.reply_markup)
        .pop()!;
      const choiceMsgId = msgSeq;
      const kb0 = (choiceSend.body.reply_markup as { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> }).inline_keyboard;
      expect(String(choiceSend.body.text)).not.toContain("<aeolus-choices");
      const macBtn = kb0.flat().find((b) => b.text.includes("macOS"))!;
      await gw.handleUpdate({
        update_id: 10,
        callback_query: {
          id: "q-mac",
          from: { id: 42 },
          message: { message_id: choiceMsgId, chat: { id: 42, type: "private" } },
          data: macBtn.callback_data,
        },
      });
      const toggledMarkup1 = apiCalls.filter((c) => c.method === "editMessageReplyMarkup").pop()!;
      const kb1 = (toggledMarkup1.body.reply_markup as { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> }).inline_keyboard;
      expect(kb1.flat().some((b) => b.text.includes("☑ 1. macOS"))).toBe(true);
      const linuxBtn = kb1.flat().find((b) => b.text.includes("Linux"))!;
      await gw.handleUpdate({
        update_id: 11,
        callback_query: {
          id: "q-linux",
          from: { id: 42 },
          message: { message_id: choiceMsgId, chat: { id: 42, type: "private" } },
          data: linuxBtn.callback_data,
        },
      });
      const toggledMarkup2 = apiCalls.filter((c) => c.method === "editMessageReplyMarkup").pop()!;
      const kb2 = (toggledMarkup2.body.reply_markup as { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> }).inline_keyboard;
      const submitBtn = kb2.flat().find((b) => b.text.includes("Submit (2)"))!;
      await gw.handleUpdate({
        update_id: 12,
        callback_query: {
          id: "q-submit",
          from: { id: 42 },
          message: { message_id: choiceMsgId, chat: { id: 42, type: "private" } },
          data: submitBtn.callback_data,
        },
      });
      await gw.waitForIdle();
      expect(mock.prompts).toContain("macOS, Linux");

      // 5. [💬 Deny & Steer…] on approval card denies tool & routes next reply as steering prompt
      mock.triggerPermission({
        rpcId: 55,
        sessionId: "sess-07",
        toolCall: { toolCallId: "tc-55", title: "deploy_prod", kind: "execute", rawInput: { CommandLine: "deploy" } },
        options: [{ optionId: "allow_once", name: "Allow", kind: "allow_once" }],
      });
      await new Promise((r) => setTimeout(r, 20));
      const apCard = apiCalls
        .filter((c) => c.method === "sendMessage" && String(c.body.text).includes("deploy_prod"))
        .pop()!;
      const apKb = (apCard.body.reply_markup as { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> }).inline_keyboard;
      const steerBtn = apKb.flat().find((b) => b.text.includes("Deny & Steer"))!;
      await gw.handleUpdate({
        update_id: 13,
        callback_query: {
          id: "q-steer",
          from: { id: 42 },
          message: { message_id: msgSeq, chat: { id: 42, type: "private" } },
          data: steerBtn.callback_data,
        },
      });
      expect(mock.permissionResponses).toEqual([{ rpcId: 55, optionId: null }]);
      await gw.handleUpdate({
        update_id: 14,
        message: { message_id: 14, from: { id: 42 }, chat: { id: 42, type: "private" }, text: "deploy to staging instead" },
      });
      await gw.waitForIdle();
      expect(mock.prompts.some((p) => p.includes("deploy to staging instead") && p.includes("deploy_prod"))).toBe(true);
    } finally {
      gw.stop();
      mock.bridge.close();
    }
  });
});

describe("P1-C & P1-D: /verbose log, Bot API 9.5 sendMessageDraft, .md overflow, & Remote Cache Telemetry", () => {
  let tempDir: string;
  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "aeolus-p1cd-"));
  });
  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  test("supports /verbose log (redacted audit file), Bot API 9.5 sendMessageDraft, >6-chunk .md upload, and live context/cache in /status", async () => {
    const bigReply = Array.from({ length: 700 }, (_, i) => `Paragraph ${i}: ${"lorem ipsum ".repeat(6)}`).join("\n\n");
    const mock = makeRichMockBridge({
      onPrompt: async (text, emitUpdate) => {
        emitUpdate({
          sessionUpdate: "tool_call",
          toolCallId: "tc-log-1",
          title: "run_command",
          kind: "execute",
          status: "in_progress",
          rawInput: { CommandLine: "curl -H 'Authorization: Bearer secretbearertoken987654321' https://api.test" },
        });
        emitUpdate({
          sessionUpdate: "usage_update",
          used: 48_000,
          size: 200_000,
          _meta: {
            antigravity: {
              turnUsage: { inputTokens: 6_000, cachedReadTokens: 42_000, outputTokens: 800 },
            },
          },
        });
        if (text === "huge") {
          emitUpdate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: bigReply } });
        } else {
          emitUpdate({
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "Streaming draft reply with enough characters to flush!" },
          });
        }
      },
    });
    await mock.bridge.start();

    const apiCalls: Array<{ method: string; body: Record<string, unknown> }> = [];
    let msgSeq = 200;
    const apiCall: TelegramApiCaller = async (method, body = {}) => {
      apiCalls.push({ method, body });
      if (method === "sendMessage" || method === "sendDocument") {
        return { ok: true, result: { message_id: ++msgSeq } as never };
      }
      return { ok: true, result: true as never };
    };

    const toolLogPath = join(tempDir, "tool_calls.log");
    const gw = new TelegramGateway({
      token: "123:test",
      allowedUsers: ["42"],
      bridge: mock.bridge,
      receiptsPath: join(tempDir, "receipts.json"),
      toolVerbosity: "log",
      toolLogPath,
      streamingTransport: "auto",
      streamDebounceMs: 0,
      apiCall,
    });
    gw.start();

    try {
      // 1. Private DM turn uses Bot API 9.5 `sendMessageDraft` + writes redacted tool_calls.log (no chat progress bubble!)
      await gw.handleUpdate({
        update_id: 1,
        message: { message_id: 1, from: { id: 42 }, chat: { id: 42, type: "private" }, text: "stream test" },
      });
      await gw.waitForIdle();
      expect(apiCalls.some((c) => c.method === "sendMessageDraft")).toBe(true);
      expect(existsSync(toolLogPath)).toBe(true);
      const logContent = readFileSync(toolLogPath, "utf8");
      expect(logContent).toContain("run_command");
      expect(logContent).not.toContain("secretbearertoken987654321");
      expect(logContent).toContain("[REDACTED:BEARER]");

      // 2. /status displays live Context + Cache warmth + Dual-Pool Quotas + inline quick-action bar
      await gw.handleUpdate({
        update_id: 2,
        message: { message_id: 2, from: { id: 42 }, chat: { id: 42, type: "private" }, text: "/status" },
      });
      const statusSend = apiCalls.filter((c) => c.method === "sendMessage").pop()!;
      expect(String(statusSend.body.text)).toContain("Context:");
      expect(String(statusSend.body.text)).toContain("24%");
      expect(String(statusSend.body.text)).toContain("◎88%");
      expect(String(statusSend.body.text)).toContain("Quota (Gemini):");
      expect(String(statusSend.body.text)).toContain("80%");
      expect(String(statusSend.body.text)).toContain("Quota (Claude/GPT):");
      expect(String(statusSend.body.text)).toContain("95%");
      expect(statusSend.body.reply_markup).toBeDefined();

      // 3. >6-chunk response uploads cleanly as `.md` via `sendDocument`
      await gw.handleUpdate({
        update_id: 3,
        message: { message_id: 3, from: { id: 42 }, chat: { id: 42, type: "private" }, text: "huge" },
      });
      await gw.waitForIdle();
      const docCall = apiCalls.find((c) => c.method === "sendDocument");
      expect(docCall).toBeDefined();
      expect(String(docCall!.body.filename)).toEndWith(".md");

      // 4. Switching model while warm (>=20K ctx) reports warm cache reset
      const sw = await mock.bridge.setModel("claude-opus-4-6");
      expect(sw.ok).toBe(true);
      expect(sw.message).toContain("warm cache reset");

      // 5. Model-aware cache TTL & deduped /skills + new /verbose in slash catalog
      expect(inferDefaultWarmTtlSeconds("claude-opus-4-6")).toBe(300);
      expect(inferDefaultWarmTtlSeconds("gpt-5-4-codex")).toBe(1800);
      expect(inferDefaultWarmTtlSeconds("gemini-4-neon")).toBe(270);

      expect(COCKPIT_SLASH_COMMANDS.filter((c) => c.cmd === "/skills").length).toBe(1);
      expect(COCKPIT_SLASH_COMMANDS.some((c) => c.cmd === "/verbose")).toBe(true);
    } finally {
      gw.stop();
      mock.bridge.close();
    }
  });

  test("Telegram command approvals render a ✓ Always button, remember safe session patterns, and never bypass hard-deny or subshells", async () => {
    expect(deriveAlwaysAllowKeys({ rawInput: { CommandLine: "cd /repo && git -C /repo status --short" } })).toEqual({
      keys: ["cmd:git status"],
      label: "git status",
      autoAllowable: true,
    });
    expect(deriveAlwaysAllowKeys({ rawInput: { CommandLine: "git status $(whoami)" } }).autoAllowable).toBe(false);

    const mock = makeRichMockBridge();
    await mock.bridge.start();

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
      bridge: mock.bridge,
      receiptsPath: join(tempDir, "receipts.json"),
      streamingTransport: "edit",
      streamDebounceMs: 10,
      apiCall,
    });
    gw.start();

    try {
      // Establish active Telegram route for chat 42 before triggering permissions
      await gw.handleUpdate({
        update_id: 1,
        message: { message_id: 1, from: { id: 42 }, chat: { id: 42, type: "private" }, text: "/status" },
      });

      // 1. Shell command approval with only Allow once + Deny -> Telegram injects ✓ Always (2x2 grid)
      mock.triggerPermission({
        rpcId: 101,
        sessionId: "sess-01",
        toolCall: {
          toolCallId: "tc-101",
          title: "run_command",
          kind: "execute",
          rawInput: { CommandLine: "bun test test/p1_hermes_upgrades.test.ts" },
        },
        options: [
          { optionId: "allow_once", name: "Allow once", kind: "allow_once" },
          { optionId: "reject_once", name: "Deny", kind: "reject_once" },
        ],
      });
      await new Promise((r) => setTimeout(r, 20));
      const card1 = apiCalls.filter((c) => c.method === "sendMessage" && String(c.body.text).includes("bun test")).pop()!;
      const kb1 = (card1.body.reply_markup as { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> }).inline_keyboard;
      expect(kb1.length).toBe(2);
      expect(kb1[0].map((b) => b.text)).toEqual(["Allow once", "✓ Always"]);
      expect(kb1[1].map((b) => b.text)).toEqual(["Deny", "💬 Deny & Steer…"]);

      // Tap ✓ Always
      const alwaysBtn = kb1[0][1];
      await gw.handleUpdate({
        update_id: 2,
        callback_query: {
          id: "q-always-1",
          from: { id: 42 },
          message: { message_id: msgSeq, chat: { id: 42, type: "private" } },
          data: alwaysBtn.callback_data,
        },
      });
      expect(mock.permissionResponses).toEqual([{ rpcId: 101, optionId: "allow_once" }]);
      expect(mock.bridge.getAlwaysAllowedKeys()).toEqual(["cmd:bun test"]);

      // 2. Subsequent matching command (even with leading `cd`) auto-approves without sending a new card
      const sendsBefore = apiCalls.filter((c) => c.method === "sendMessage").length;
      mock.triggerPermission({
        rpcId: 102,
        sessionId: "sess-01",
        toolCall: {
          toolCallId: "tc-102",
          title: "run_command",
          kind: "execute",
          rawInput: { CommandLine: "cd /repo && bun test test/acp.test.ts" },
        },
        options: [
          { optionId: "allow_once", name: "Allow once", kind: "allow_once" },
          { optionId: "reject_once", name: "Deny", kind: "reject_once" },
        ],
      });
      await new Promise((r) => setTimeout(r, 20));
      expect(mock.permissionResponses).toContainEqual({ rpcId: 102, optionId: "allow_once" });
      expect(apiCalls.filter((c) => c.method === "sendMessage").length).toBe(sendsBefore);

      // 3. Different subcommand (`bun run build`) or subshell (`bun test $(id)`) still prompts!
      mock.triggerPermission({
        rpcId: 103,
        sessionId: "sess-01",
        toolCall: {
          toolCallId: "tc-103",
          title: "run_command",
          kind: "execute",
          rawInput: { CommandLine: "bun test $(whoami)" },
        },
        options: [
          { optionId: "allow_once", name: "Allow once", kind: "allow_once" },
          { optionId: "reject_once", name: "Deny", kind: "reject_once" },
        ],
      });
      await new Promise((r) => setTimeout(r, 20));
      expect(mock.bridge.getSnapshot().pendingApproval?.rpcId).toBe(103);
      mock.bridge.respondPermission(mock.bridge.getSnapshot().pendingApproval!.approvalId, null);

      // 4. Hard-deny floor STILL blocks even if `cmd:bun test` is allowed
      mock.triggerPermission({
        rpcId: 104,
        sessionId: "sess-01",
        toolCall: {
          toolCallId: "tc-104",
          title: "run_command",
          kind: "execute",
          rawInput: { CommandLine: "bun test && rm -rf /" },
        },
        options: [
          { optionId: "allow_once", name: "Allow once", kind: "allow_once" },
          { optionId: "reject_once", name: "Deny", kind: "reject_once" },
        ],
      });
      await new Promise((r) => setTimeout(r, 20));
      expect(mock.permissionResponses).toContainEqual({ rpcId: 104, optionId: null });

      // 5. Native `allow_always` option from ACP is NOT duplicated
      mock.triggerPermission({
        rpcId: 105,
        sessionId: "sess-01",
        toolCall: {
          toolCallId: "tc-105",
          title: "write_file",
          kind: "edit",
          rawInput: { Path: "/repo/a.ts" },
        },
        options: [
          { optionId: "allow_once", name: "Allow once", kind: "allow_once" },
          { optionId: "allow_always", name: "Allow always", kind: "allow_always" },
          { optionId: "reject_once", name: "Deny", kind: "reject_once" },
        ],
      });
      await new Promise((r) => setTimeout(r, 20));
      const card5 = apiCalls.filter((c) => c.method === "sendMessage" && String(c.body.text).includes("write_file")).pop()!;
      const kb5 = (card5.body.reply_markup as { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> }).inline_keyboard;
      expect(kb5.flat().filter((b) => b.text.toLowerCase().includes("always")).length).toBe(1);
    } finally {
      gw.stop();
      mock.bridge.close();
    }
  });

  test("Telegram /yolo toggles private-DM auto-approval while enforcing group refusal, hard-deny, promptvars, and ESTOP", async () => {
    const mock = makeRichMockBridge();
    await mock.bridge.start();

    const apiCalls: Array<{ method: string; body: Record<string, unknown> }> = [];
    let msgSeq = 400;
    const apiCall: TelegramApiCaller = async (method, body = {}) => {
      apiCalls.push({ method, body });
      if (method === "sendMessage") return { ok: true, result: { message_id: ++msgSeq } as never };
      return { ok: true, result: true as never };
    };

    const gw = new TelegramGateway({
      token: "123:test",
      allowedUsers: ["42"],
      groupAllowedChats: ["-100999"],
      requireMention: false,
      bridge: mock.bridge,
      receiptsPath: join(tempDir, "receipts.json"),
      streamingTransport: "edit",
      streamDebounceMs: 10,
      apiCall,
    });
    gw.start();

    try {
      // 1. Group chat /yolo is refused and never enables YOLO
      await gw.handleUpdate({
        update_id: 1,
        message: {
          message_id: 1,
          from: { id: 42 },
          chat: { id: -100999, type: "supergroup" },
          text: "/yolo",
        },
      });
      expect(mock.bridge.getSnapshot().yolo).toBe(false);
      expect(String(apiCalls.filter((c) => c.method === "sendMessage").pop()!.body.text)).toContain(
        "restricted to private DM",
      );

      // 2. Private DM /yolo enables YOLO and auto-approves normal commands
      await gw.handleUpdate({
        update_id: 2,
        message: { message_id: 2, from: { id: 42 }, chat: { id: 42, type: "private" }, text: "/yolo" },
      });
      expect(mock.bridge.getSnapshot().yolo).toBe(true);

      mock.triggerPermission({
        rpcId: 201,
        sessionId: "sess-01",
        toolCall: {
          toolCallId: "tc-201",
          title: "run_command",
          kind: "execute",
          rawInput: { CommandLine: "mkdir -p /tmp/aeolus-yolo-test" },
        },
        options: [
          { optionId: "allow_once", name: "Allow once", kind: "allow_once" },
          { optionId: "reject_once", name: "Deny", kind: "reject_once" },
        ],
      });
      await new Promise((r) => setTimeout(r, 15));
      expect(mock.permissionResponses).toContainEqual({ rpcId: 201, optionId: "allow_once" });

      // 3. Hard-deny floor STILL blocks rm -rf / even in YOLO mode
      mock.triggerPermission({
        rpcId: 202,
        sessionId: "sess-01",
        toolCall: {
          toolCallId: "tc-202",
          title: "run_command",
          kind: "execute",
          rawInput: { CommandLine: "rm -rf /" },
        },
        options: [
          { optionId: "allow_once", name: "Allow once", kind: "allow_once" },
          { optionId: "reject_once", name: "Deny", kind: "reject_once" },
        ],
      });
      await new Promise((r) => setTimeout(r, 15));
      expect(mock.permissionResponses).toContainEqual({ rpcId: 202, optionId: null });

      // 4. Bash promptvars STILL require explicit manual approval even in YOLO mode
      mock.triggerPermission({
        rpcId: 203,
        sessionId: "sess-01",
        toolCall: {
          toolCallId: "tc-203",
          title: "run_command",
          kind: "execute",
          rawInput: { CommandLine: "echo ${foo@P}" },
        },
        options: [
          { optionId: "allow_once", name: "Allow once", kind: "allow_once" },
          { optionId: "reject_once", name: "Deny", kind: "reject_once" },
        ],
      });
      await new Promise((r) => setTimeout(r, 15));
      expect(mock.bridge.getSnapshot().pendingApproval?.rpcId).toBe(203);
      mock.bridge.respondPermission(mock.bridge.getSnapshot().pendingApproval!.approvalId, null);

      // 5. ESTOP /pause forces YOLO off and blocks /yolo on until unpaused
      mock.bridge.setPaused(true, "test estop");
      expect(mock.bridge.getSnapshot().yolo).toBe(false);
      await gw.handleUpdate({
        update_id: 3,
        message: { message_id: 3, from: { id: 42 }, chat: { id: 42, type: "private" }, text: "/yolo on" },
      });
      expect(mock.bridge.getSnapshot().yolo).toBe(false);
      mock.bridge.setPaused(false, "clear estop");

      // 6. /yolo on then /yolo off restores interactive approvals cleanly
      await gw.handleUpdate({
        update_id: 4,
        message: { message_id: 4, from: { id: 42 }, chat: { id: 42, type: "private" }, text: "/yolo on" },
      });
      expect(mock.bridge.getSnapshot().yolo).toBe(true);
      await gw.handleUpdate({
        update_id: 5,
        message: { message_id: 5, from: { id: 42 }, chat: { id: 42, type: "private" }, text: "/yolo off" },
      });
      expect(mock.bridge.getSnapshot().yolo).toBe(false);
    } finally {
      gw.stop();
      mock.bridge.close();
    }
  });

  test("Telegram Hermes innate slash commands (/compress, /context, /usage, /branch, /retry, /title, /btw, /goal, /loop, /plan, /approvals, /version, /whoami, /restart, /update) work end-to-end", async () => {
    const mock = makeRichMockBridge({
      onPrompt: async (text, emitUpdate) => {
        const reply = text.includes("check status") ? "All green LOOP_COMPLETE" : `Ack: ${text.slice(0, 40)}`;
        emitUpdate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: reply } });
      },
    });
    await mock.bridge.start();

    const apiCalls: Array<{ method: string; body: Record<string, unknown> }> = [];
    let msgSeq = 500;
    const apiCall: TelegramApiCaller = async (method, body = {}) => {
      apiCalls.push({ method, body });
      if (method === "sendMessage") return { ok: true, result: { message_id: ++msgSeq } as never };
      return { ok: true, result: true as never };
    };

    let restartCount = 0;
    const receiptsPath = join(tempDir, "receipts.json");
    const goalsPath = join(tempDir, "goals.json");
    const gw = new TelegramGateway({
      token: "123:test",
      allowedUsers: ["42"],
      groupAllowedChats: ["-100999"],
      requireMention: false,
      bridge: mock.bridge,
      receiptsPath,
      goalsPath,
      streamingTransport: "edit",
      streamDebounceMs: 10,
      runBtw: async (q) => ({ ok: true, answer: `Side answer for: ${q}` }),
      onRestartRequested: () => {
        restartCount += 1;
        return { ok: true, message: "Restart scheduled (test)" };
      },
      onUpdateRequested: async () => ({
        ok: true,
        updated: true,
        needsRestart: true,
        summary: "✓ Updated abc123 → def456 and rebuilt binary.",
      }),
      apiCall,
    });
    gw.start();

    const lastSentText = () => String(apiCalls.filter((c) => c.method === "sendMessage").pop()!.body.text);

    try {
      let uid = 1;
      const dm = (text: string) =>
        gw.handleUpdate({
          update_id: uid++,
          message: { message_id: uid, from: { id: 42 }, chat: { id: 42, type: "private" }, text },
        });

      // /help, /context, /usage, /version, /whoami, /approvals
      await dm("/help");
      expect(lastSentText()).toContain("/restart");
      expect(lastSentText()).toContain("/compress");
      expect(lastSentText()).toContain("/goal");

      await dm("/context");
      expect(lastSentText()).toContain("Context &amp; Prompt Cache");

      await dm("/usage");
      expect(lastSentText()).toContain("80%");
      expect(lastSentText()).toContain("Context:");

      await dm("/version");
      expect(lastSentText()).toContain("Aeolus Version");

      await dm("/whoami");
      expect(lastSentText()).toContain("42");
      expect(lastSentText()).toContain("private DM");

      await dm("/approvals");
      expect(lastSentText()).toContain("Approval &amp; Safety State");

      // /title & /branch
      await dm("/title Ship P2");
      expect(mock.bridge.getSnapshot().sessionTitle).toBe("Ship P2");
      await dm("/branch");
      expect(mock.bridge.getSnapshot().sessionId).toBe("sess-01-branch");

      // /btw (ephemeral — must NOT enqueue a main prompt!)
      const promptsBeforeBtw = mock.prompts.length;
      await dm("/btw what port is PWA on?");
      expect(lastSentText()).toContain("Side answer for: what port is PWA on?");
      expect(mock.prompts.length).toBe(promptsBeforeBtw);

      // /compress forwards `/compact <focus>`
      await dm("/compress focus on auth");
      await gw.waitForIdle();
      expect(mock.prompts).toContain("/compact focus on auth");

      // Plain prompt + /retry
      await dm("inspect build pipeline");
      await gw.waitForIdle();
      const countBeforeRetry = mock.prompts.filter((p) => p === "inspect build pipeline").length;
      await dm("/retry");
      await gw.waitForIdle();
      expect(mock.prompts.filter((p) => p === "inspect build pipeline").length).toBe(countBeforeRetry + 1);

      // /goal create -> status -> clear
      await dm("/goal pass all unit tests --max 4");
      await gw.waitForIdle();
      expect(existsSync(goalsPath)).toBe(true);
      await dm("/goal status");
      expect(lastSentText()).toContain("pass all unit tests");
      await dm("/goal clear");
      expect(lastSentText()).toContain("Cleared active");

      // /loop completes cleanly on LOOP_COMPLETE sentinel
      await dm("/loop 1m check status");
      await gw.waitForIdle();
      expect(apiCalls.some((c) => c.method === "sendMessage" && String(c.body.text).includes("Loop ended"))).toBe(true);

      // /plan switches mode to plan
      await dm("/plan");
      expect(mock.switchedMode).toBe("plan");

      // Group /restart & /update are refused
      await gw.handleUpdate({
        update_id: uid++,
        message: { message_id: uid, from: { id: 42 }, chat: { id: -100999, type: "supergroup" }, text: "/restart" },
      });
      expect(restartCount).toBe(0);
      expect(lastSentText()).toContain("restricted to private DM");

      // Private /update returns one-tap Restart Now button, tapping it triggers restart & writes notify marker
      await dm("/update");
      const updateMsg = apiCalls.filter((c) => c.method === "sendMessage").pop()!;
      expect(String(updateMsg.body.text)).toContain("Updated abc123");
      const updateKb = (updateMsg.body.reply_markup as { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> }).inline_keyboard;
      const restartBtn = updateKb.flat().find((b) => b.text.includes("Restart Now"))!;
      await gw.handleUpdate({
        update_id: uid++,
        callback_query: {
          id: "q-restart-now",
          from: { id: 42 },
          message: { message_id: msgSeq, chat: { id: 42, type: "private" } },
          data: restartBtn.callback_data,
        },
      });
      expect(restartCount).toBe(1);
      expect(existsSync(join(tempDir, ".restart_notify.json"))).toBe(true);

      // Simulated fresh daemon boot consumes `.restart_notify.json` and pings chat 42 "back online"
      gw.stop();
      const gw2 = new TelegramGateway({
        token: "123:test",
        allowedUsers: ["42"],
        bridge: mock.bridge,
        receiptsPath,
        apiCall,
      });
      gw2.start();
      await new Promise((r) => setTimeout(r, 25));
      expect(
        apiCalls.some((c) => c.method === "sendMessage" && String(c.body.text).includes("restarted and back online")),
      ).toBe(true);
      expect(existsSync(join(tempDir, ".restart_notify.json"))).toBe(false);
      gw2.stop();
    } finally {
      gw.stop();
      mock.bridge.close();
    }
  });
});
