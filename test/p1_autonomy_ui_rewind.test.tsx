import { testRender } from "@opentui/react/test-utils";
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  dispatchSlashCommand,
  type SlashCommandContext,
} from "../src/commands/dispatchSlashCommand.js";
import {
  ChatView,
  computeChatMessageWindow,
  DEFAULT_CHAT_WINDOW_SIZE,
} from "../src/components/ChatView.js";
import { createInitialAppState, type AppAction, type ChatMessage } from "../src/store/appStore.js";
import { resolveTheme } from "../src/themes/builtins.js";
import {
  advanceLoopAfterTurn,
  computeLoopProgressFingerprint,
  createGoalContract,
  createLoopState,
  parseGoalArgs,
  parseLoopArgs,
  pollWaitingGoal,
} from "../src/store/autonomy.js";
import { WakeLockController } from "../src/store/composerUtils.js";
import { buildIdentitySystemPromptAppend } from "../src/store/memory.js";
import { DEFAULT_TOKEN_GUARD_CONFIG } from "../src/store/tokenGuardConfig.js";
import { BackgroundJobRegistry } from "../src/store/workflows.js";

function makeSlashCtx(overrides: Partial<SlashCommandContext> = {}): {
  ctx: SlashCommandContext;
  actions: AppAction[];
  toasts: Array<{ message: string; level?: string }>;
} {
  const actions: AppAction[] = [];
  const toasts: Array<{ message: string; level?: string }> = [];
  const state = createInitialAppState({
    cwd: "/tmp/proj",
    gitBranch: "main",
    themeId: "neon-10",
    autoThemeByModel: true,
    eikonPreset: "braille",
    pinnedEikonId: null,
    showSidebar: true,
    showThoughtCloud: true,
    soundEnabled: false,
    tokenGuard: { ...DEFAULT_TOKEN_GUARD_CONFIG },
    customizations: { skills: [], agents: [], rules: [], mcpServers: [], hooks: [] },
  });
  state.sessionId = "sess-main";

  const ctx: SlashCommandContext = {
    cwd: "/tmp/proj",
    state,
    dispatch: (a) => {
      actions.push(a);
    },
    themeId: "neon-10",
    slashCatalog: [],
    clientRef: { current: null },
    ephemeralForkBuffersRef: { current: new Map() },
    bgJobsRef: { current: new BackgroundJobRegistry() },
    wakeLockRef: { current: new WakeLockController() },
    loopTimerRef: { current: null },
    goalContractRef: { current: null },
    loopStateRef: { current: null },
    messagesRef: { current: [] },
    setSearchInitialQuery: () => {},
    setStashCount: () => {},
    setSetupLaunchOpts: () => {},
    showToast: (message, level) => toasts.push({ message, level }),
    submitPrompt: async () => {},
    handleExit: () => {},
    handleCopyCommand: () => {},
    handleSmartPivot: async () => {},
    handleStashToggle: () => {},
    handleRewindLastTurn: () => {},
    handleStopAllFanOut: async () => {},
    openExternalEditor: async () => {},
    selectThemeManual: () => {},
    selectModel: async () => {},
    selectMode: async () => {},
    setEffort: () => {},
    setEikonPreset: () => {},
    toggleEikonPreset: () => {},
    toggleAutoMorph: () => {},
    pinEikon: () => {},
    startNewSession: async () => {},
    forkSession: async () => {},
    refreshSessions: async () => {},
    refreshInsights: () => null,
    refreshCurator: () => ({
      scannedAt: new Date().toISOString(),
      skills: [],
      archived: [],
      summary: {
        total: 0,
        healthy: 0,
        needsReview: 0,
        flaggedCritical: 0,
        duplicates: 0,
        totalEstimatedTokens: 0,
      },
    }),
    refreshKanban: () => null,
    refreshSchedules: () => [],
    ...overrides,
  };

  return { ctx, actions, toasts };
}

describe("Step 6 — P1 Autonomy, /tab Identity, Honest /rewind & ChatView Virtualization", () => {
  test("/goal --wait-pid poller waits while PID is alive, launches on exit, and respects ESTOP", () => {
    const tmp = mkdtempSync(join(tmpdir(), "aeolus-waitpid-"));
    try {
      const estopPath = join(tmp, "ESTOP");
      const parsed = parseGoalArgs("Verify build passes --wait-pid 99999");
      const goal = createGoalContract(tmp, parsed, () => true);
      expect(goal.status).toBe("waiting_pid");
      expect(goal.iterations).toBe(0);

      // While PID alive -> stays waiting_pid
      const aliveRes = pollWaitingGoal(goal, { pidAliveCheck: () => true, estopPath });
      expect(aliveRes.readyToLaunch).toBe(false);
      expect(aliveRes.nextGoal?.status).toBe("waiting_pid");

      // Once PID exits -> transitions to active & readyToLaunch
      const exitedRes = pollWaitingGoal(goal, { pidAliveCheck: () => false, estopPath });
      expect(exitedRes.readyToLaunch).toBe(true);
      expect(exitedRes.nextGoal?.status).toBe("active");
      expect(exitedRes.nextGoal?.iterations).toBe(1);

      // If ESTOP is active -> pauses instead of launching
      writeFileSync(estopPath, "operator halt\n", "utf8");
      const estopRes = pollWaitingGoal(goal, { pidAliveCheck: () => false, estopPath });
      expect(estopRes.readyToLaunch).toBe(false);
      expect(estopRes.nextGoal?.status).toBe("paused_estop");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("/loop progress fingerprinting prevents backoff on real progress and escalates on identical ticks", () => {
    const tmp = mkdtempSync(join(tmpdir(), "aeolus-loop-prog-"));
    try {
      const estopPath = join(tmp, "ESTOP");
      const parsed = parseLoopArgs("Fix failing tests --base 5s --max-delay 60s --max 10");
      const loop0 = { ...createLoopState(parsed), tick: 1 };

      // Tick 1 -> real work
      const fp1 = computeLoopProgressFingerprint(
        "Fixed auth test at 2026-12-13T10:00:01Z (120ms)",
        ["edit_file:completed:45"],
        "M src/auth.ts",
      );
      const r1 = advanceLoopAfterTurn(loop0, "Fixed auth test", {
        estopPath,
        progressFingerprint: fp1,
      });
      expect(r1.nextState.consecutiveNoProgress).toBe(0);
      expect(r1.delayMs).toBe(5_000);
      expect(r1.nextState.lastProgressFingerprint).toBe(fp1);

      // Tick 2 -> DIFFERENT reply & git diff -> genuine progress -> stays at baseDelay (5s), no escalation!
      const fp2 = computeLoopProgressFingerprint(
        "Fixed parser edge case at 2026-12-13T10:00:10Z (95ms)",
        ["edit_file:completed:80"],
        "M src/auth.ts\nM src/parser.ts",
      );
      const r2 = advanceLoopAfterTurn({ ...r1.nextState, tick: 2 }, "Fixed parser edge case", {
        estopPath,
        progressFingerprint: fp2,
      });
      expect(r2.nextState.consecutiveNoProgress).toBe(0);
      expect(r2.delayMs).toBe(5_000);

      // Tick 3 -> IDENTICAL normalized reply (only timestamp/duration differs) & same diff -> no progress!
      const fp3 = computeLoopProgressFingerprint(
        "Fixed parser edge case at 2026-12-13T10:05:99Z (412ms)",
        ["edit_file:completed:80"],
        "M src/auth.ts\nM src/parser.ts",
      );
      expect(fp3).toBe(fp2);
      const r3 = advanceLoopAfterTurn({ ...r2.nextState, tick: 3 }, "Fixed parser edge case", {
        estopPath,
        progressFingerprint: fp3,
      });
      expect(r3.nextState.consecutiveNoProgress).toBe(1);
      expect(r3.delayMs).toBeGreaterThan(5_000);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("/tab new injects identity systemPromptAppend into client.newSession", async () => {
    const calls: Array<{ cwd: string; append?: string }> = [];
    const expectedAppend = buildIdentitySystemPromptAppend(undefined, { channel: "tui" }).append;

    const { ctx, actions } = makeSlashCtx({
      clientRef: {
        current: {
          cancel: () => {},
          forkSession: async () => ({ sessionId: "f-1" }),
          prompt: async () => ({ stopReason: "end_turn" }),
          newSession: async (targetCwd: string, append?: string) => {
            calls.push({ cwd: targetCwd, append });
            return { sessionId: "tab-sess-2" };
          },
        },
      },
    });

    const res = await dispatchSlashCommand("/tab new backend", ctx);
    expect(res.handled).toBe(true);
    expect(calls.length).toBe(1);
    expect(calls[0]!.cwd).toBe("/tmp/proj/backend");
    expect(calls[0]!.append).toBe(expectedAppend);
    expect(actions.some((a) => a.type === "ADD_WORKSPACE_TAB")).toBe(true);
  });

  test("/rewind forwards flags (--new / --files) and /agents stop-all is not shadowed", async () => {
    const rewindArgs: Array<string | undefined> = [];
    let stopAllCalls = 0;

    const { ctx } = makeSlashCtx({
      handleRewindLastTurn: (arg) => {
        rewindArgs.push(arg);
      },
      handleStopAllFanOut: async () => {
        stopAllCalls += 1;
      },
    });

    await dispatchSlashCommand("/rewind --new", ctx);
    await dispatchSlashCommand("/rewind --files", ctx);
    await dispatchSlashCommand("/agents stop-all", ctx);

    expect(rewindArgs).toEqual(["--new", "--files"]);
    expect(stopAllCalls).toBe(1);
  });

  test("ChatView window virtualization computes exact tail window & renders 75-message transcript cleanly", async () => {
    expect(computeChatMessageWindow(10, DEFAULT_CHAT_WINDOW_SIZE)).toEqual({
      startIndex: 0,
      hiddenCount: 0,
    });
    expect(computeChatMessageWindow(75, 40)).toEqual({
      startIndex: 35,
      hiddenCount: 35,
    });

    const messages: ChatMessage[] = Array.from({ length: 75 }, (_, idx) => ({
      id: `m-${idx}`,
      role: idx === 74 ? "assistant" : "user",
      content: `Message number ${idx + 1} content line`,
      timestamp: Date.now() + idx * 1000,
    }));

    const dir = mkdtempSync(join(tmpdir(), "aeolus-virt-"));
    try {
      const theme = resolveTheme("atelier");
      const baseState = createInitialAppState({
        cwd: dir,
        gitBranch: "main",
        themeId: theme.id,
        autoThemeByModel: false,
        eikonPreset: "braille",
        pinnedEikonId: null,
        showSidebar: false,
        showThoughtCloud: false,
        soundEnabled: false,
        customizations: { skills: [], agents: [], mcpServers: [], rules: [], hooks: [] },
      });
      const setup = await testRender(
        <ChatView
          state={{ ...baseState, sessionId: "virt-sess", messages }}
          theme={theme}
          eikonAsset={null}
          paneWidth={120}
          showInlineWelcomeEikon={false}
          disableAnimation
          syntaxStyle={null}
          draft=""
          inputFocused={false}
          slashMenuOpen={false}
          slashMatches={[]}
          slashSelectedIdx={0}
          slashTotalCount={0}
          maxRenderedMessages={12}
          onDraftChange={() => {}}
          onSubmit={() => {}}
          onPickSlash={() => {}}
          onPickAtFile={() => {}}
          onVerifyGoal={() => {}}
          onStopGoal={() => {}}
          onStopLoop={() => {}}
        />,
        { width: 120, height: 32 },
      );
      await setup.renderOnce();
      const frame = setup.captureCharFrame();
      setup.renderer.destroy();

      // Virtualized tail keeps latest message visible without mounting all 75 rows
      expect(frame).toContain("Message number 75 content line");
      expect(frame).not.toContain("Message number 1 content line");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
