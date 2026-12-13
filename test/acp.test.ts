import { describe, expect, test } from "bun:test";
import { parseJsonRpcLine } from "../src/acp/client.js";
import {
  discoverEikonCatalog,
  fitFrameToBox,
  getEikonFrameLines,
  loadEikonAsset,
} from "../src/eikon/parser.js";
import { appReducer, createInitialAppState } from "../src/store/appStore.js";
import { getAllThemes, resolveTheme, resolveThemeForModel } from "../src/themes/builtins.js";

function makeBaseState() {
  return createInitialAppState({
    cwd: "/tmp/demo",
    gitBranch: "main",
    themeId: "neon-10",
    autoThemeByModel: true,
    eikonPreset: "braille",
    pinnedEikonId: null,
    showSidebar: true,
    showThoughtCloud: true,
    soundEnabled: false,
    customizations: { skills: [], agents: [], rules: [], hooks: [], mcpServers: [] },
  });
}

describe("ACP protocol, model auto-morph & Risomorphism .eikon runtime", () => {
  test("parses valid NDJSON lines and ignores noise", () => {
    expect(parseJsonRpcLine("")).toBeNull();
    expect(parseJsonRpcLine("warning log")).toBeNull();
    expect(parseJsonRpcLine('{"jsonrpc":"2.0","id":1,"result":{}}')?.id).toBe(1);
  });

  test("auto-morphs elemental theme across Gemini, Orchestrator, and Claude models", () => {
    expect(resolveThemeForModel("gemini-4-neon-xhigh").id).toBe("neon-10");
    expect(resolveThemeForModel("gemini-4-carbon-high").id).toBe("carbon-6");
    expect(resolveThemeForModel("gemini-4-hydrogen-medium").id).toBe("hydrogen-1");
    expect(resolveThemeForModel("gemini-4-argon-medium").id).toBe("argon-18");
    expect(resolveThemeForModel("gemini-pro-orchestrator-neon").id).toBe("orchestrator");
    expect(resolveThemeForModel("claude-opus-5-5-high").id).toBe("atelier");

    let s = makeBaseState();
    s = appReducer(s, { type: "SET_MODEL", modelId: "gemini-4-carbon-high" });
    expect(s.themeId).toBe("carbon-6");
    s = appReducer(s, { type: "SET_MODEL", modelId: "claude-opus-5-5-high" });
    expect(s.themeId).toBe("atelier");

    // Manual theme selection pins and disables auto-morph
    s = appReducer(s, { type: "SET_THEME", themeId: "argon-18", manual: true });
    expect(s.autoThemeByModel).toBe(false);
    s = appReducer(s, { type: "SET_MODEL", modelId: "gemini-4-hydrogen-low" });
    expect(s.themeId).toBe("argon-18");
  });

  test("reduces thought, message, tool_call, and usage updates cleanly", () => {
    let s = makeBaseState();
    s = appReducer(s, {
      type: "SESSION_READY",
      sessionId: "sess-1",
      models: [{ modelId: "gemini-4-neon-xhigh", name: "Gemini 4 Neon (XHigh)" }],
      currentModelId: "gemini-4-neon-xhigh",
      modes: [{ id: "auto", name: "Auto" }],
      currentModeId: "auto",
    });
    expect(s.activity).toBe("idle");
    expect(s.themeId).toBe("neon-10");

    s = appReducer(s, { type: "PUSH_USER_MESSAGE", text: "Hello Neon" });
    s = appReducer(s, {
      type: "ACP_SESSION_UPDATE",
      update: { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Ionizing..." } },
    });
    expect(s.activeThought).toContain("Ionizing");

    s = appReducer(s, {
      type: "ACP_SESSION_UPDATE",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "tc-1",
        title: "Read file",
        kind: "read",
        status: "in_progress",
      },
    });
    expect(s.activity).toBe("tool_use");

    s = appReducer(s, {
      type: "ACP_SESSION_UPDATE",
      update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Done." } },
    });
    s = appReducer(s, {
      type: "TURN_FINISHED",
      stopReason: "end_turn",
      usage: { inputTokens: 11500, outputTokens: 500, cachedReadTokens: 4000, totalTokens: 12000 },
    });
    expect(s.activity).toBe("idle");
    expect(s.turnHistory).toHaveLength(1);
  });

  test("discovers and loads quality-gated Risomorphism-1911 .eikon v1 assets", () => {
    const catalog = discoverEikonCatalog();
    const elemental = catalog.filter((c) => c.source === "elemental");
    expect(elemental.length).toBe(12); // 6 elements × (braille + d30)

    const neon = loadEikonAsset("neon-10", "braille");
    expect(neon).not.toBeNull();
    expect(neon?.id).toBe("neon-10-braille");
    expect(neon?.grid).toEqual({ w: 48, h: 24 });
    expect(neon?.frames.length).toBe(40);
    expect(neon?.states).toEqual(["idle", "thinking", "speaking"]);
    expect(neon?.diagnostics?.verdict).toBe("braille-dominant");

    const lines = getEikonFrameLines(neon, "thinking", 3, 48, 24);
    expect(lines.length).toBe(24);
    expect(lines[0].length).toBe(48);

    // Downscaling large grids preserves bounds
    const scaled = fitFrameToBox(lines, 32, 16);
    expect(scaled.length).toBeLessThanOrEqual(16);
    expect(scaled[0].length).toBeLessThanOrEqual(32);

    expect(getAllThemes().length).toBeGreaterThanOrEqual(9);
    expect(resolveTheme("carbon").id).toBe("carbon-6");
  });
});
