import { testRender } from "@opentui/react/test-utils";
import { describe, expect, test } from "bun:test";
import { App } from "../src/App.js";
import { isModalLayer, resolveActiveFocusLayer } from "../src/keys/focusLayers.js";
import type { AppState } from "../src/store/appStore.js";
import {
  createInitialCacheClock,
  getCacheWarmth,
  recordTurnInCacheClock,
  resetCacheClock,
  willBustWarmCache,
} from "../src/store/cacheClock.js";
import {
  formatQuotaCompact,
  parseAgyUsageJson,
  suggestPivotModel,
} from "../src/store/quota.js";
import { getAllThemes, invalidateThemeCache, resolveTheme } from "../src/themes/builtins.js";
import { buildUnifiedDiff, fmtCountdown, fmtDuration, tintHex } from "../src/utils/format.js";

const SAMPLE_USAGE_STDOUT = `/Users/johannross/.zshenv:.:1: no such file or directory: /Users/johannross/.cargo/env
{"status":"SUCCESS","command":{"name":"usage","data":{"groups":[{"name":"Gemini Models","buckets":[{"id":"gemini-weekly","name":"Weekly Limit Remaining","window":"weekly","remaining_fraction":0.824},{"id":"gemini-5h","name":"Five Hour Limit Remaining","window":"5h","remaining_fraction":0.34,"reset_time":"2026-12-13T08:11:55Z"}]},{"name":"Claude and GPT models","buckets":[{"id":"3p-weekly","name":"Weekly Limit Remaining","window":"weekly","remaining_fraction":1},{"id":"3p-5h","name":"Five Hour Limit Remaining","window":"5h","remaining_fraction":0.98}]}]}}}`;

const SAMPLE_MODELS = [
  { modelId: "gemini-4-neon", name: "Gemini 4 Neon" },
  { modelId: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
  { modelId: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
];

describe("Phase 0 telemetry, diff, focus layers & themes", () => {
  test("parses agy usage --json robustly even with leading shell noise and recommends cross-pool pivot", () => {
    const snap = parseAgyUsageJson(SAMPLE_USAGE_STDOUT, 1_700_000_000_000);
    expect(snap.error).toBeUndefined();
    expect(snap.gemini?.fiveHour?.remainingPct).toBe(34);
    expect(snap.gemini?.weekly?.remainingPct).toBe(82);
    expect(snap.thirdParty?.fiveHour?.remainingPct).toBe(98);
    expect(formatQuotaCompact(snap)).toBe("G:34% C:98%");

    const suggestion = suggestPivotModel(snap, "gemini-4-neon", SAMPLE_MODELS);
    expect(suggestion?.targetModel.modelId).toBe("claude-sonnet-5-5");
    expect(suggestion?.poolChanged).toBe(true);
  });

  test("tracks prompt cache warmth TTL, hit ratio, and warm-cache model-switch bust warning", () => {
    const t0 = 1_000_000;
    let clock = createInitialCacheClock(270);
    expect(getCacheWarmth(clock, t0).status).toBe("unknown");

    clock = recordTurnInCacheClock(
      clock,
      {
        inputTokens: 20_000,
        cachedReadTokens: 80_000,
        cachedWriteTokens: 5_000,
        outputTokens: 1_000,
        thoughtTokens: 500,
        totalTokens: 101_500,
      },
      "gemini-4-neon",
      t0,
    );

    const warm = getCacheWarmth(clock, t0 + 60_000);
    expect(warm.status).toBe("warm");
    expect(warm.label).toBe("● live 4m");
    expect(warm.hitRatePct).toBeCloseTo(80, 1);
    expect(willBustWarmCache(clock, "claude-sonnet-5-5", 100_000, t0 + 60_000)).toBe(true);
    expect(willBustWarmCache(clock, "gemini-4-neon", 100_000, t0 + 60_000)).toBe(false);

    const expiring = getCacheWarmth(clock, t0 + 230_000);
    expect(expiring.status).toBe("expiring");
    expect(expiring.label).toBe("● live <1m");

    const cold = getCacheWarmth(clock, t0 + 300_000);
    expect(cold.status).toBe("cold");
    expect(cold.label).toBe("○ cold");

    const reset = resetCacheClock(clock, "claude-sonnet-5-5");
    expect(getCacheWarmth(reset, t0 + 301_000).status).toBe("unknown");
  });

  test("builds genuine contextual unified diffs and utility formatters", () => {
    const oldSrc = ["line1", "line2", "line3", "line4", "line5", "line6", "line7"].join("\n");
    const newSrc = ["line1", "line2", "line3", "line4-edited", "line5", "line6", "line7"].join("\n");
    const diff = buildUnifiedDiff(oldSrc, newSrc, "src/example.ts", 2);
    expect(diff).toContain("--- a/src/example.ts");
    expect(diff).toContain("+++ b/src/example.ts");
    expect(diff).toContain("@@ -2,5 +2,5 @@");
    expect(diff).toContain(" line3");
    expect(diff).toContain("-line4");
    expect(diff).toContain("+line4-edited");
    expect(diff).not.toContain("-line1");

    expect(fmtDuration(450)).toBe("450ms");
    expect(fmtDuration(3420)).toBe("3.4s");
    expect(fmtDuration(125_000)).toBe("2m 05s");
    expect(fmtCountdown(1_000_000 + 3_720_000, 1_000_000)).toBe("1h 2m");
    expect(tintHex("#ffffff", "#000000", 0.5)).toBe("#808080");
  });

  test("enforces focus layer priority and caches theme catalog including vellum-light", () => {
    expect(
      resolveActiveFocusLayer({
        hasPendingPermission: true,
        activeOverlay: "model_picker",
        commandPaletteOpen: true,
        activeTab: "chat",
        slashMenuOpen: true,
      }),
    ).toBe("permission");

    const paletteLayer = resolveActiveFocusLayer({
      hasPendingPermission: false,
      activeOverlay: null,
      commandPaletteOpen: true,
      activeTab: "chat",
      slashMenuOpen: true,
    });
    expect(paletteLayer).toBe("palette");
    expect(isModalLayer(paletteLayer)).toBe(true);

    invalidateThemeCache();
    const first = getAllThemes();
    const second = getAllThemes();
    expect(first).toBe(second);
    const vellum = resolveTheme("vellum-light");
    expect(vellum.isLight).toBe(true);
    expect(vellum.borderStyle).toBe("rounded");
  });
});

describe("Phase 0 OpenTUI visual polish, overlays & safety assertions", () => {
  const richState: Partial<AppState> = {
    activity: "idle",
    statusNote: "Ready",
    pinnedEikonId: null,
    showSidebar: true,
    sessionId: "phase0-session-1234",
    sessionTitle: "Phase 0 Polish",
    currentModelId: "gemini-4-neon",
    currentModeId: "accept-edits",
    models: SAMPLE_MODELS,
    quota: parseAgyUsageJson(SAMPLE_USAGE_STDOUT),
    cacheClock: recordTurnInCacheClock(
      createInitialCacheClock(270),
      {
        inputTokens: 20_000,
        cachedReadTokens: 80_000,
        cachedWriteTokens: 0,
        outputTokens: 1_200,
        thoughtTokens: 400,
        totalTokens: 101_600,
      },
      "gemini-4-neon",
      Date.now(),
    ),
    contextUsage: { used: 101_600, size: 1_048_576 },
    sessions: [
      {
        sessionId: "phase0-session-1234",
        cwd: "/Users/johannross/Projects/agy-tui",
        title: "Phase 0 Polish",
        updatedAt: new Date().toISOString(),
      },
    ],
    stderrLogs: ["[acp] initialized v1.5.30", "[acp] session ready"],
  };

  test("renders dual-pool quota & live cache clock in footer/context and avoids duplicate welcome Eikon", async () => {
    const setup = await testRender(
      <App cwd="/Users/johannross/Projects/agy-tui" initialTheme="neon-10" offlineTestState={richState} />,
      { width: 154, height: 40 },
    );
    await setup.renderOnce();
    const chatFrame = setup.captureCharFrame();
    expect(chatFrame).toContain("G:34% C:98%");
    expect(chatFrame).toContain("● live");
    // Only ONE EikonStage caption should appear (in Sidebar), never duplicated in welcome center
    const matches = chatFrame.match(/neon-10-braille · 48×24/g) ?? [];
    expect(matches.length).toBe(1);
    setup.renderer.destroy();

    const ctxSetup = await testRender(
      <App
        cwd="/Users/johannross/Projects/agy-tui"
        initialTheme="vellum-light"
        offlineTestState={{ ...richState, activeTab: "context" }}
      />,
      { width: 128, height: 38 },
    );
    await ctxSetup.renderOnce();
    const ctxFrame = ctxSetup.captureCharFrame();
    expect(ctxFrame).toContain("First-Party Quota Pools");
    expect(ctxFrame).toContain("Gemini Models");
    expect(ctxFrame).toContain("Claude & GPT Models");
    expect(ctxFrame).toContain("Context Pin");
    ctxSetup.renderer.destroy();
  });

  test("renders ModelPicker (Ctrl+O), SessionSwitcher (Ctrl+X), Diagnostics (Alt+L) and full PermissionModal payload", async () => {
    const modelSetup = await testRender(
      <App
        cwd="/Users/johannross/Projects/agy-tui"
        initialTheme="neon-10"
        offlineTestState={{ ...richState, activeOverlay: "model_picker" }}
      />,
      { width: 120, height: 34 },
    );
    await modelSetup.renderOnce();
    const modelFrame = modelSetup.captureCharFrame();
    expect(modelFrame).toContain("Quick Model Picker (Ctrl+O)");
    expect(modelFrame).toContain("Gemini 5h: 34%");
    expect(modelFrame).toContain("Claude Sonnet 5.5");
    modelSetup.renderer.destroy();

    const sessSetup = await testRender(
      <App
        cwd="/Users/johannross/Projects/agy-tui"
        initialTheme="neon-10"
        offlineTestState={{ ...richState, activeOverlay: "session_switcher" }}
      />,
      { width: 120, height: 34 },
    );
    await sessSetup.renderOnce();
    const sessFrame = sessSetup.captureCharFrame();
    expect(sessFrame).toContain("Quick Session Switcher (Ctrl+X)");
    expect(sessFrame).toContain("Start New Antigravity Session");
    sessSetup.renderer.destroy();

    const diagSetup = await testRender(
      <App
        cwd="/Users/johannross/Projects/agy-tui"
        initialTheme="neon-10"
        offlineTestState={{ ...richState, activeOverlay: "diagnostics" }}
      />,
      { width: 120, height: 34 },
    );
    await diagSetup.renderOnce();
    const diagFrame = diagSetup.captureCharFrame();
    expect(diagFrame).toContain("ACP & Stderr Diagnostics");
    expect(diagFrame).toContain("[acp] initialized v1.5.30");
    diagSetup.renderer.destroy();

    // Verify PermissionModal does NOT truncate risky command payloads past 360 chars
    const longCommand = `${"echo padding_arg_segment && ".repeat(16)}TAIL_SECRET_MARKER_999`;
    const permSetup = await testRender(
      <App
        cwd="/Users/johannross/Projects/agy-tui"
        initialTheme="neon-10"
        offlineTestState={{
          ...richState,
          activity: "approving",
          pendingPermission: {
            rpcId: 42,
            sessionId: "phase0-session-1234",
            toolCall: {
              title: "run_command",
              kind: "execute",
              rawInput: { CommandLine: longCommand },
            },
            options: [
              { optionId: "allow_once", name: "Allow once", kind: "allow_once" },
              { optionId: "allow_always", name: "Allow always", kind: "allow_always" },
              { optionId: "reject_once", name: "Deny", kind: "reject_once" },
            ],
          },
        }}
      />,
      { width: 120, height: 36 },
    );
    await permSetup.renderOnce();
    const permFrame = permSetup.captureCharFrame();
    expect(permFrame).toContain("TOOL PERMISSION REQUIRED");
    expect(permFrame).toContain("[EXECUTE]");
    expect(permFrame).toContain("TAIL_SECRET_MARKER_999");
    expect(permFrame).toContain("Allow always");
    permSetup.renderer.destroy();
  });

  test("CommandPalette fuzzy-filters and isolates keyboard shortcuts on narrow and wide screens", async () => {
    const setup = await testRender(
      <App
        cwd="/Users/johannross/Projects/agy-tui"
        initialTheme="neon-10"
        offlineTestState={{ ...richState, showCommandPalette: true }}
      />,
      { width: 120, height: 34 },
    );
    await setup.renderOnce();
    const initialFrame = setup.captureCharFrame();
    expect(initialFrame).toContain("Command Palette");

    await setup.mockInput.typeText("vellum");
    await setup.renderOnce();
    const filteredFrame = setup.captureCharFrame();
    expect(filteredFrame).toContain("Vellum Light");
    setup.renderer.destroy();

    // Narrow 80x24 screen renders cleanly without crashing
    const narrowSetup = await testRender(
      <App cwd="/Users/johannross/Projects/agy-tui" initialTheme="neon-10" offlineTestState={richState} />,
      { width: 80, height: 24 },
    );
    await narrowSetup.renderOnce();
    expect(narrowSetup.captureCharFrame()).toContain("ANTIGRAVITY");
    narrowSetup.renderer.destroy();
  });
});
