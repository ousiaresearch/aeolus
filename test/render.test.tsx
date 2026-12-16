import { testRender } from "@opentui/react/test-utils";
import { describe, expect, test } from "bun:test";
import { App } from "../src/App.js";
import type { AppState } from "../src/store/appStore.js";

const SAMPLE_STATE: Partial<AppState> = {
  activity: "idle",
  statusNote: "Ready",
  pinnedEikonId: null,
  agentInfo: "Antigravity ACP Server 1.5.30",
  sessionId: "737fd843-0fc2-4cb4-ae23-00fc9c5c3ad9",
  sessionTitle: "Elemental Cockpit Demo",
  models: [
    { modelId: "gemini-4-neon-xhigh", name: "Gemini 4 Neon (XHigh)" },
    { modelId: "gemini-4-carbon-high", name: "Gemini 4 Carbon (High)" },
    { modelId: "claude-opus-5-5-high", name: "Claude Opus 5.5 (High)" },
  ],
  currentModelId: "gemini-4-neon-xhigh",
  modes: [
    { id: "default", name: "Default", description: "Ask before edits" },
    { id: "auto", name: "Auto", description: "Sandbox auto mode" },
  ],
  currentModeId: "auto",
  sessions: [
    {
      sessionId: "737fd843-0fc2-4cb4-ae23-00fc9c5c3ad9",
      cwd: "/Users/johannross/Projects/aeolus",
      title: "Elemental Cockpit Demo",
      updatedAt: new Date().toISOString(),
    },
  ],
  contextUsage: {
    used: 48200,
    size: 1048576,
    turnUsage: {
      inputTokens: 46000,
      outputTokens: 2200,
      cachedReadTokens: 28000,
      cachedWriteTokens: 0,
      thoughtTokens: 900,
      totalTokens: 48200,
    },
  },
  turnHistory: [
    {
      turn: 1,
      timestamp: Date.now(),
      usage: {
        inputTokens: 46000,
        outputTokens: 2200,
        cachedReadTokens: 28000,
        cachedWriteTokens: 0,
        thoughtTokens: 900,
        totalTokens: 48200,
      },
    },
  ],
  plan: [
    { content: "Compile Risomorphism-1911 Eikons", status: "completed" },
    { content: "Render Eikon Studio tab", status: "in_progress" },
  ],
};

describe("OpenTUI Antigravity Elemental Cockpit rendering", () => {
  test("renders Chat with 10 Ne atomic tile and real 48x24 Braille Eikon stage", async () => {
    const setup = await testRender(
      <App
        cwd="/Users/johannross/Projects/aeolus"
        initialTheme="neon-10"
        initialPreset="braille"
        offlineTestState={SAMPLE_STATE}
      />,
      { width: 138, height: 38 },
    );
    await setup.renderOnce();
    const frame = setup.captureCharFrame();
    expect(frame).toContain("10 Ne");
    expect(frame).toContain("ANTIGRAVITY");
    expect(frame).toContain("neon-10-braille");
    expect(frame).toContain("braille-dominant");
    setup.renderer.destroy();
  });

  test("renders Eikon Studio, Context, Sessions, Skills, Config tabs and Permission modal", async () => {
    for (const [tab, expected] of [
      ["context", "Context & Token Visualizer"],
      ["sessions", "Saved Antigravity Sessions"],
      ["customizations", "Skills, Custom Agents, Rules, Hooks & MCP"],
      ["config", "Elemental Themes, Models & Cockpit Settings"],
      ["eikons", "Eikon Studio — Risomorphism-1911 Runtime & Quality Gate"],
    ] as const) {
      const setup = await testRender(
        <App
          cwd="/Users/johannross/Projects/aeolus"
          initialTheme="carbon-6"
          offlineTestState={{ ...SAMPLE_STATE, activeTab: tab }}
        />,
        { width: 136, height: 36 },
      );
      await setup.renderOnce();
      const frame = setup.captureCharFrame();
      expect(frame).toContain(expected);
      setup.renderer.destroy();
    }
  }, 45000);

  test("renders Permission modal", async () => {
    const permSetup = await testRender(
      <App
        cwd="/Users/johannross/Projects/aeolus"
        initialTheme="hydrogen-1"
        offlineTestState={{
          ...SAMPLE_STATE,
          activity: "approving",
          pendingPermission: {
            rpcId: 99,
            sessionId: "sess-1",
            toolCall: { title: "run_command", kind: "execute", rawInput: { CommandLine: "bun test" } },
            options: [
              { optionId: "allow_once", name: "Allow once", kind: "allow_once" },
              { optionId: "reject_once", name: "Deny", kind: "reject_once" },
            ],
          },
        }}
      />,
      { width: 120, height: 32 },
    );
    await permSetup.renderOnce();
    expect(permSetup.captureCharFrame()).toContain("TOOL PERMISSION REQUIRED");
    permSetup.renderer.destroy();
  }, 45000);
});
