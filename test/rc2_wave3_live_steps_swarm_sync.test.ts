import { describe, expect, test } from "bun:test";
import {
  extractLiveStepsFromToolCall,
  formatLiveStepsCard,
} from "../src/remote/liveStepsCard.js";
import {
  isConversationServiceAvailable,
  isLoopbackLsAddress,
  syncAgyConversationMetadata,
} from "../src/store/agyConversations.js";
import {
  createMobileWebFetchHandler,
  serializeBridgeEventForWs,
} from "../src/remote/webServer.js";
import { buildMobileAppHtml } from "../src/remote/mobileAppHtml.js";
import { COCKPIT_SLASH_COMMANDS } from "../src/store/slashCommands.js";

describe("v0.2.0-rc2 Wave 3: Live update_steps Progress Cards, /swarm & /workflow Surfaces & ConversationService Sync", () => {
  test("Pillar 7: extracts update_steps payloads, formats live progress card & serializes WS live_steps", () => {
    const snap = extractLiveStepsFromToolCall("update_steps", {
      steps: [
        { title: "Build stream-json worker", status: "done" },
        { title: "Wire Discord live card", status: "in_progress" },
        { title: "Run full test suite", status: "pending" },
        { title: "Ship release", status: "pending" },
      ],
    });
    expect(snap).not.toBeNull();
    expect(snap!.doneCount).toBe(1);
    expect(snap!.totalCount).toBe(4);
    expect(snap!.percent).toBe(25);
    expect(snap!.activeTitle).toBe("Wire Discord live card");

    const card = formatLiveStepsCard(snap!, { elapsedMs: 12_000 });
    expect(card).toContain("1/4 (25%)");
    expect(card).toContain("12s");
    expect(card).toContain("✅ Build stream-json worker");
    expect(card).toContain("⏳ Wire Discord live card");

    // Non-steps tool calls return null cleanly
    expect(extractLiveStepsFromToolCall("read_file", { Path: "/tmp/a.ts" })).toBeNull();

    // WS serialization preserves live_steps & PWA HTML includes #liveStepsBar handler
    const serialized = JSON.parse(
      serializeBridgeEventForWs({ type: "live_steps", steps: snap!, messageId: "m1" }),
    );
    expect(serialized.type).toBe("live_steps");
    expect(serialized.steps.percent).toBe(25);
    const html = buildMobileAppHtml();
    expect(html).toContain('id="liveStepsBar"');
    expect(html).toContain('msg.type === "live_steps"');
  });

  test("Pillar 7: /imagine, /swarm, /workflow & /usage registered in slash commands & PWA dispatchRemoteAction", async () => {
    const cmds = COCKPIT_SLASH_COMMANDS.map((c) => c.cmd);
    expect(cmds).toContain("/imagine");
    expect(cmds).toContain("/swarm");
    expect(cmds).toContain("/workflow");
    expect(cmds).toContain("/usage");

    const prompts: string[] = [];
    const fakeBridge = {
      sendPrompt: async (text: string) => {
        prompts.push(text);
        return { ok: true, assistantText: "ok" };
      },
      fetchAcpUsageReport: async () => ({ raw: "Context window: 18%", contextUsedPct: 18 }),
      getSnapshot: () => ({ cwd: "/tmp", sessionId: "s1" }),
    } as any;

    const handler = createMobileWebFetchHandler({ bridge: fakeBridge, token: "rc2tok" });
    const postAction = async (type: string, payload: Record<string, unknown>) => {
      const res = await handler(
        new Request("http://127.0.0.1/api/action", {
          method: "POST",
          headers: { Authorization: "Bearer rc2tok", "Content-Type": "application/json" },
          body: JSON.stringify({ type, ...payload }),
        }),
        {} as any,
      );
      return (await res!.json()) as { ok: boolean; message: string };
    };

    const img = await postAction("imagine", { prompt: "solar emblem" });
    expect(img.ok).toBe(true);
    expect(prompts[0]).toContain("image-generator");

    const sw = await postAction("swarm", { goal: "audit auth + tests" });
    expect(sw.ok).toBe(true);
    expect(prompts[1]).toContain("swarm");

    const wf = await postAction("workflow", { goal: "fan out lint across 5 dirs" });
    expect(wf.ok).toBe(true);
    expect(prompts[2]).toContain("run_workflow");

    const us = await postAction("acp_usage", {});
    expect(us.ok).toBe(true);
    expect(us.message).toContain("18%");
  });

  test("Pillar 8: ConversationService sync enforces loopback-only SSRF safety & sends Connect headers", async () => {
    expect(isLoopbackLsAddress("127.0.0.1:42100")).toBe(true);
    expect(isLoopbackLsAddress("localhost:42100")).toBe(true);
    expect(isLoopbackLsAddress("[::1]:42100")).toBe(true);
    expect(isLoopbackLsAddress("169.254.169.254:80")).toBe(false);
    expect(isLoopbackLsAddress("evil.example.com:443")).toBe(false);

    // No-op when env missing
    const noop = await syncAgyConversationMetadata({ title: "Hi" }, { env: {} });
    expect(noop.ok).toBe(true);
    expect(noop.synced).toBe(false);

    // Rejects non-loopback address
    const blocked = await syncAgyConversationMetadata(
      { conversationId: "c1", title: "Hi" },
      { env: { ANTIGRAVITY_LS_ADDRESS: "10.0.0.5:8080", ANTIGRAVITY_CSRF_TOKEN: "tok" } },
    );
    expect(blocked.ok).toBe(false);
    expect(blocked.error).toContain("non-loopback");

    // Valid loopback POST with Connect headers & deduplicated tags
    let capturedUrl = "";
    let capturedCsrf = "";
    let capturedBody: any = null;
    const mockFetch = (async (url: string | URL, init?: RequestInit) => {
      capturedUrl = String(url);
      capturedCsrf = String((init?.headers as Record<string, string>)["x-antigravity-csrf-token"] ?? "");
      capturedBody = JSON.parse(String(init?.body ?? "{}"));
      return new Response(JSON.stringify({ conversation: { id: "c-42" } }), { status: 200 });
    }) as unknown as typeof fetch;

    const env = {
      ANTIGRAVITY_LS_ADDRESS: "127.0.0.1:51234",
      ANTIGRAVITY_CSRF_TOKEN: "csrf-secret-xyz",
      ANTIGRAVITY_CONVERSATION_ID: "c-42",
    };
    expect(isConversationServiceAvailable(env)).toBe(true);
    const res = await syncAgyConversationMetadata(
      { title: "Aeolus Mission", tags: ["aeolus", "telegram", "aeolus"], pinned: true },
      { env, fetchFn: mockFetch },
    );
    expect(res.ok).toBe(true);
    expect(res.synced).toBe(true);
    expect(capturedUrl).toBe("http://127.0.0.1:51234/product.v1.ConversationService/UpdateConversation");
    expect(capturedCsrf).toBe("csrf-secret-xyz");
    expect(capturedBody.conversationId).toBe("c-42");
    expect(capturedBody.annotations.tags).toEqual(["aeolus", "telegram"]);
    expect(capturedBody.annotations.pinned).toBe(true);
  });
});
