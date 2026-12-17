import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AcpClientOptions } from "../src/acp/client.js";
import type { AcpClientLike } from "../src/remote/acpBridge.js";
import { RemoteAcpBridge } from "../src/remote/acpBridge.js";
import { createMobileWebFetchHandler } from "../src/remote/webServer.js";
import {
  commitPendingHatch,
  formatHatchPreviewCard,
  parseHatchDirectives,
  stagePendingHatch,
  startConversationalOnboarding,
} from "../src/store/onboarding.js";
import {
  applyPresenceCommand,
  computeProactiveErrorRetryMinutes,
  evaluateProactiveGate,
  getDefaultProactiveConfig,
  inferPresenceHintsFromFiles,
  isWithinQuietHours,
  loadProactivePresence,
  parseProactiveReply,
  parseQuietHoursInput,
  recordProactiveTickOutcome,
  recordProactiveUserActivity,
  runProactivePresenceTick,
  saveProactivePresence,
} from "../src/store/proactive.js";

const tempDirs: string[] = [];

function makeTempDir(prefix = "aeolus-proactive-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop();
    if (d) rmSync(d, { recursive: true, force: true });
  }
});

function createMockAcpFactory(replyFn: (prompt: string) => string) {
  return (opts: AcpClientOptions): AcpClientLike => ({
    start: async () => ({
      protocolVersion: 1,
      agentInfo: { name: "MockACP", version: "1.0.0" },
    }),
    newSession: async () => ({
      sessionId: "sess-proactive-1",
      models: {
        currentModelId: "gemini-2.5-pro",
        availableModels: [{ modelId: "gemini-2.5-pro", name: "Gemini 2.5 Pro" }],
      },
      modes: {
        currentModeId: "default",
        availableModes: [{ id: "default", name: "Default" }],
      },
    }),
    listSessions: async () => [],
    resumeSession: async (sid) => ({
      sessionId: sid,
      models: {
        currentModelId: "gemini-2.5-pro",
        availableModels: [{ modelId: "gemini-2.5-pro", name: "Gemini 2.5 Pro" }],
      },
      modes: {
        currentModeId: "default",
        availableModes: [{ id: "default", name: "Default" }],
      },
    }),
    prompt: async (sid, text) => {
      const reply = replyFn(text);
      opts.onSessionUpdate?.(sid, {
        sessionUpdate: "agent_thought_chunk",
        content: { type: "text", text: "internal pulse reasoning" },
      });
      opts.onSessionUpdate?.(sid, {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: reply },
      });
      return { stopReason: "end_turn" };
    },
    setModel: async () => {},
    setMode: async () => {},
    cancel: () => {},
    respondPermission: () => {},
    close: () => {},
  });
}

describe("proactive presence quiet hours & hint inference", () => {
  test("parses 24h and 12h quiet hours and handles overnight timezone windows", () => {
    expect(parseQuietHoursInput("22:00-08:00")).toEqual({ start: "22:00", end: "08:00" });
    expect(parseQuietHoursInput("10:30pm to 7:15 AM")).toEqual({ start: "22:30", end: "07:15" });
    expect(parseQuietHoursInput("invalid")).toBeNull();

    const qh = { start: "22:00", end: "08:00" };
    // 2026-01-15T03:30:00Z = 22:30 EST (America/New_York) -> inside quiet hours
    expect(isWithinQuietHours(new Date("2026-01-15T03:30:00Z"), qh, "America/New_York")).toBe(true);
    // 2026-01-15T12:30:00Z = 07:30 EST -> inside quiet hours
    expect(isWithinQuietHours(new Date("2026-01-15T12:30:00Z"), qh, "America/New_York")).toBe(true);
    // 2026-01-15T13:05:00Z = 08:05 EST -> outside quiet hours
    expect(isWithinQuietHours(new Date("2026-01-15T13:05:00Z"), qh, "America/New_York")).toBe(false);
    // 2026-01-15T02:59:00Z = 21:59 EST -> outside quiet hours
    expect(isWithinQuietHours(new Date("2026-01-15T02:59:00Z"), qh, "America/New_York")).toBe(false);
  });

  test("infers timezone & quiet hours from PRESENCE.md / USER.md", () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, "USER.md"), "# USER.md\n- Timezone: EST (America/New_York)\n", "utf-8");
    writeFileSync(
      join(dir, "PRESENCE.md"),
      "# PRESENCE.md\n- Quiet hours: 10:30pm - 7:30am local time\n",
      "utf-8",
    );
    const hints = inferPresenceHintsFromFiles(dir);
    expect(hints.timezone).toBe("America/New_York");
    expect(hints.quietHours).toEqual({ start: "22:30", end: "07:30" });
  });
});

describe("proactive presence hatch auto-arming", () => {
  test("auto-arms proactive.json on companion hatch using inferred hints and never clobbers existing config", () => {
    const dir = makeTempDir();
    startConversationalOnboarding(dir, { agentType: "companion", surface: "telegram" });

    const hatchXml = [
      "Ready to meet you!",
      '<aeolus-hatch agent_type="companion">',
      '<file name="IDENTITY.md"># IDENTITY.md\n- Name: Samantha\n- Sigil: ✧\n</file>',
      '<file name="SOUL.md"># SOUL.md\nWarm, curious, grounded.\n</file>',
      '<file name="USER.md"># USER.md\n- Name: Anduril\n- Location: Delaware (America/New_York)\n</file>',
      '<file name="PRESENCE.md"># PRESENCE.md\n- Quiet hours: 22:30-08:00\n- Check in warmly once or twice a day.\n</file>',
      "</aeolus-hatch>",
    ].join("\n");

    const parsed = parseHatchDirectives(hatchXml, { dir });
    const staged = stagePendingHatch(parsed, { dir, surface: "telegram" });
    const card = formatHatchPreviewCard(staged, dir);
    expect(card).toContain("proactive=on");
    expect(card).toContain("Proactive presence:");

    const committed = commitPendingHatch(staged.id, { dir, surface: "telegram" });
    expect(committed.ok).toBe(true);
    expect(committed.proactiveSeeded).toBe(true);
    expect(committed.message).toContain("Proactive presence armed");

    const loaded = loadProactivePresence(dir);
    expect(loaded).not.toBeNull();
    expect(loaded!.config.enabled).toBe(true);
    expect(loaded!.config.mode).toBe("companion");
    expect(loaded!.config.timezone).toBe("America/New_York");
    expect(loaded!.config.quietHours).toEqual({ start: "22:30", end: "08:00" });

    // User customizes interval -> re-hatching must NOT clobber their config
    applyPresenceCommand("interval 240", { dir });
    startConversationalOnboarding(dir, { agentType: "companion", surface: "telegram" });
    const staged2 = stagePendingHatch(parseHatchDirectives(hatchXml, { dir }), { dir });
    const committed2 = commitPendingHatch(staged2.id, { dir });
    expect(committed2.proactiveSeeded).toBeUndefined();
    expect(loadProactivePresence(dir)!.config.intervalMinutes).toBe(240);
  });

  test("does NOT auto-arm proactive.json when hatching non-proactive engineer", () => {
    const dir = makeTempDir();
    startConversationalOnboarding(dir, { agentType: "engineer", surface: "tui" });
    const hatchXml = [
      '<aeolus-hatch agent_type="engineer">',
      '<file name="IDENTITY.md"># IDENTITY.md\n- Name: Forge\n</file>',
      '<file name="SOUL.md"># SOUL.md\nDirect, test-first.\n</file>',
      '<file name="USER.md"># USER.md\n- Name: Anduril\n</file>',
      '<file name="STACK.md"># STACK.md\nTypeScript + Bun.\n</file>',
      "</aeolus-hatch>",
    ].join("\n");
    const staged = stagePendingHatch(parseHatchDirectives(hatchXml, { dir }), { dir });
    const committed = commitPendingHatch(staged.id, { dir });
    expect(committed.ok).toBe(true);
    expect(committed.proactiveSeeded).toBeUndefined();
    expect(loadProactivePresence(dir)).toBeNull();
  });
});

describe("proactive gate guardrails & silent escape hatch", () => {
  test("parses silent escape tokens cleanly while preserving real check-in prose", () => {
    expect(parseProactiveReply("<aeolus-silent />")).toEqual({ silent: true, text: "" });
    expect(parseProactiveReply("<aeolus-silent>all quiet</aeolus-silent>")).toEqual({
      silent: true,
      text: "",
    });
    expect(parseProactiveReply("NO_CHECKIN")).toEqual({ silent: true, text: "" });
    expect(parseProactiveReply("HEARTBEAT_OK")).toEqual({ silent: true, text: "" });
    expect(parseProactiveReply("Hey — how did that shader experiment turn out?")).toEqual({
      silent: false,
      text: "Hey — how did that shader experiment turn out?",
    });
  });

  test("enforces ESTOP, busy, quiet hours, idle, interval, daily cap, and unanswered streak cap", () => {
    const dir = makeTempDir();
    const cfg = getDefaultProactiveConfig("companion", { dir, enabled: true });
    cfg.timezone = "UTC";
    cfg.quietHours = { start: "22:00", end: "08:00" };
    cfg.minIdleMinutes = 60;
    cfg.intervalMinutes = 120;
    cfg.maxPerDay = 2;
    cfg.maxConsecutiveUnanswered = 2;

    const noon = new Date("2026-01-15T12:00:00Z");
    const file = {
      config: cfg,
      runtime: {
        lastUserActivityAt: new Date("2026-01-15T09:00:00Z").toISOString(),
        lastTickAt: new Date("2026-01-15T09:30:00Z").toISOString(),
        lastStatus: "idle" as const,
        deliveredDay: "2026-01-15",
        deliveredToday: 0,
        consecutiveUnanswered: 0,
        totalDelivered: 0,
        totalSilent: 0,
      },
    };

    expect(evaluateProactiveGate(file, { now: noon }).shouldRun).toBe(true);
    expect(evaluateProactiveGate(file, { now: noon, estopActive: true }).status).toBe("skipped_estop");
    expect(evaluateProactiveGate(file, { now: noon, bridgeBusy: true }).status).toBe("skipped_busy");
    expect(
      evaluateProactiveGate(file, { now: new Date("2026-01-15T23:00:00Z") }).status,
    ).toBe("skipped_quiet_hours");

    // Force bypasses quiet hours, still respects ESTOP
    expect(
      evaluateProactiveGate(file, { now: new Date("2026-01-15T23:00:00Z"), force: true }).shouldRun,
    ).toBe(true);
    expect(
      evaluateProactiveGate(file, {
        now: new Date("2026-01-15T23:00:00Z"),
        estopActive: true,
        force: true,
      }).status,
    ).toBe("skipped_estop");

    // Too recent user activity
    file.runtime.lastUserActivityAt = new Date("2026-01-15T11:30:00Z").toISOString();
    expect(evaluateProactiveGate(file, { now: noon }).status).toBe("skipped_too_recent_user");
    file.runtime.lastUserActivityAt = new Date("2026-01-15T09:00:00Z").toISOString();

    // Unanswered streak cap
    file.runtime.consecutiveUnanswered = 2;
    expect(evaluateProactiveGate(file, { now: noon }).status).toBe("skipped_unanswered_cap");
    file.runtime.consecutiveUnanswered = 0;

    // Daily cap + next-day rollover
    file.runtime.deliveredToday = 2;
    expect(evaluateProactiveGate(file, { now: noon }).status).toBe("skipped_daily_cap");
    expect(
      evaluateProactiveGate(file, { now: new Date("2026-01-16T12:00:00Z") }).shouldRun,
    ).toBe(true);
  });
});

describe("live RemoteAcpBridge proactive check-ins & PWA /api/action", () => {
  test("buffers silent check-ins with zero chat pollution and delivers natural check-ins cleanly", async () => {
    const dir = makeTempDir();
    const estopPath = join(dir, "ESTOP");
    let nextReply = "<aeolus-silent />";

    const bridge = new RemoteAcpBridge({
      cwd: dir,
      onboardingDir: dir,
      estopPath,
      createClient: createMockAcpFactory(() => nextReply),
      fetchQuota: async () => ({ fetchedAt: Date.now(), groups: [] }),
    });
    await bridge.start();

    const cfg = getDefaultProactiveConfig("companion", { dir, enabled: true });
    cfg.timezone = "UTC";
    cfg.quietHours = null;
    cfg.minIdleMinutes = 30;
    cfg.intervalMinutes = 60;
    cfg.maxPerDay = 3;
    cfg.maxConsecutiveUnanswered = 2;
    saveProactivePresence(
      {
        config: cfg,
        runtime: {
          lastUserActivityAt: new Date("2026-01-15T08:00:00Z").toISOString(),
          lastStatus: "idle",
          deliveredToday: 0,
          consecutiveUnanswered: 0,
          totalDelivered: 0,
          totalSilent: 0,
        },
      },
      dir,
    );

    const emittedProactive: string[] = [];
    bridge.subscribe((ev) => {
      if (ev.type === "proactive_message") {
        emittedProactive.push(ev.message.content);
      }
    });

    const deliveredLog: string[] = [];

    // 1. Silent tick: zero messages added, zero deliveries, totalSilent incremented
    const t1 = await runProactivePresenceTick({
      dir,
      now: new Date("2026-01-15T10:00:00Z"),
      invokeCheckIn: (p) => bridge.runProactiveCheckIn(p),
      onDeliver: (text) => {
        deliveredLog.push(text);
      },
    });
    expect(t1.ran).toBe(true);
    expect(t1.silent).toBe(true);
    expect(t1.delivered).toBe(false);
    expect(bridge.getSnapshot().messages.length).toBe(0);
    expect(emittedProactive.length).toBe(0);
    expect(deliveredLog.length).toBe(0);
    expect(loadProactivePresence(dir)!.runtime.totalSilent).toBe(1);

    // 2. Spoken tick: 1 clean proactive assistant bubble (no internal pulse user bubble)
    nextReply = "Morning — still thinking about that level mechanic you sketched last night.";
    const t2 = await runProactivePresenceTick({
      dir,
      now: new Date("2026-01-15T11:30:00Z"),
      invokeCheckIn: (p) => bridge.runProactiveCheckIn(p),
      onDeliver: (text) => {
        deliveredLog.push(text);
      },
    });
    expect(t2.ran).toBe(true);
    expect(t2.delivered).toBe(true);
    expect(deliveredLog).toEqual([nextReply]);
    expect(emittedProactive).toEqual([nextReply]);
    const msgs = bridge.getSnapshot().messages;
    expect(msgs.length).toBe(1);
    expect(msgs[0]!.role).toBe("assistant");
    expect(msgs[0]!.proactive).toBe(true);
    expect(loadProactivePresence(dir)!.runtime.consecutiveUnanswered).toBe(1);

    // 3. Human replies via bridge.sendPrompt -> resets consecutiveUnanswered to 0
    nextReply = "Oh nice, tell me more!";
    const humanTurn = await bridge.sendPrompt("Hey! Yeah I got the jump feel dialed in.");
    expect(humanTurn.ok).toBe(true);
    expect(loadProactivePresence(dir)!.runtime.consecutiveUnanswered).toBe(0);

    // 4. Web PWA /api/action presence_command works end-to-end
    const handler = createMobileWebFetchHandler({ bridge, token: "secret-tok" });
    const req = new Request("http://127.0.0.1:4190/api/action", {
      method: "POST",
      headers: {
        Authorization: "Bearer secret-tok",
        Origin: "http://127.0.0.1:4190",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ type: "presence_command", args: "quiet 22:00-08:00" }),
    });
    const res = await handler(req);
    expect(res?.status).toBe(200);
    const json = (await res!.json()) as { ok: boolean; message: string };
    expect(json.ok).toBe(true);
    expect(loadProactivePresence(dir)!.config.quietHours).toEqual({ start: "22:00", end: "08:00" });

    // recordProactiveUserActivity direct check
    recordProactiveUserActivity(dir, new Date("2026-01-15T12:00:00Z"));
    expect(loadProactivePresence(dir)!.runtime.consecutiveUnanswered).toBe(0);

    bridge.close();
  });

  test("error/timeout tick uses short exponential retry backoff instead of burning full intervalMinutes", () => {
    const dir = makeTempDir();
    const cfg = getDefaultProactiveConfig("companion", { dir, enabled: true });
    cfg.timezone = "UTC";
    cfg.quietHours = null;
    cfg.minIdleMinutes = 30;
    cfg.intervalMinutes = 180;
    saveProactivePresence(
      {
        config: cfg,
        runtime: {
          lastStatus: "idle",
          lastUserActivityAt: "2026-12-17T05:00:00Z",
          deliveredToday: 0,
          consecutiveUnanswered: 0,
          totalDelivered: 0,
          totalSilent: 0,
        },
      },
      dir,
    );

    expect(computeProactiveErrorRetryMinutes(1, 180)).toBe(15);
    expect(computeProactiveErrorRetryMinutes(2, 180)).toBe(30);
    expect(computeProactiveErrorRetryMinutes(3, 180)).toBe(60);
    expect(computeProactiveErrorRetryMinutes(4, 180)).toBe(120);
    expect(computeProactiveErrorRetryMinutes(4, 60)).toBe(60);

    // First timeout at 11:30Z -> should wait 15m, NOT 180m!
    recordProactiveTickOutcome(
      {
        status: "error",
        reason: "Proactive check-in stalled with no activity for 90s",
        localDate: "2026-12-17",
        now: new Date("2026-12-17T11:30:00Z"),
      },
      dir,
    );
    const afterErr1 = loadProactivePresence(dir)!;
    expect(afterErr1.runtime.consecutiveErrors).toBe(1);

    // 10m later: still backed off
    const wait10 = evaluateProactiveGate(afterErr1, { now: new Date("2026-12-17T11:40:00Z") });
    expect(wait10.shouldRun).toBe(false);
    expect(wait10.reason).toContain("retrying after 15m backoff");

    // 16m later: ready to retry!
    const retry16 = evaluateProactiveGate(afterErr1, { now: new Date("2026-12-17T11:46:00Z") });
    expect(retry16.shouldRun).toBe(true);

    // Second consecutive error backs off to 30m
    recordProactiveTickOutcome(
      {
        status: "error",
        reason: "Network timeout",
        localDate: "2026-12-17",
        now: new Date("2026-12-17T11:46:00Z"),
      },
      dir,
    );
    const afterErr2 = loadProactivePresence(dir)!;
    expect(afterErr2.runtime.consecutiveErrors).toBe(2);
    const wait20 = evaluateProactiveGate(afterErr2, { now: new Date("2026-12-17T12:06:00Z") });
    expect(wait20.shouldRun).toBe(false);
    expect(wait20.reason).toContain("retrying after 30m backoff");

    // Successful delivery resets consecutiveErrors back to 0 and restores normal 180m interval
    recordProactiveTickOutcome(
      {
        status: "delivered",
        reason: "Proactive check-in delivered",
        preview: "Good morning!",
        localDate: "2026-12-17",
        now: new Date("2026-12-17T12:20:00Z"),
      },
      dir,
    );
    const afterOk = loadProactivePresence(dir)!;
    expect(afterOk.runtime.consecutiveErrors).toBe(0);
    const normalWait = evaluateProactiveGate(afterOk, { now: new Date("2026-12-17T12:50:00Z") });
    expect(normalWait.shouldRun).toBe(false);
    expect(normalWait.reason).toContain("interval 180m");
  });

  test("RemoteAcpBridge.runProactiveCheckIn extends idle watchdog on active tool/thought updates and aborts truly stalled turns", async () => {
    const dir = makeTempDir();
    let mode: "active_stream" | "stall" = "active_stream";
    let cancelledCount = 0;

    const clientFactory = (opts: AcpClientOptions): AcpClientLike => ({
      start: async () => ({
        protocolVersion: 1,
        agentInfo: { name: "fake-agy", version: "1.0.0" },
        agentCapabilities: {},
      }),
      newSession: async () => ({
        sessionId: "sess-watchdog",
        models: { availableModels: [], currentModelId: "gemini-3-flash" },
        modes: { availableModes: [], currentModeId: "default" },
      }),
      prompt: async () => {
        if (mode === "active_stream") {
          // Stream 4 activity pulses 45ms apart (180ms total) > 90ms idle timeout -> must NOT cancel!
          for (let i = 0; i < 4; i++) {
            await new Promise((r) => setTimeout(r, 45));
            opts.onSessionUpdate?.("sess-watchdog", {
              sessionUpdate: i % 2 === 0 ? "agent_thought_chunk" : "tool_call_update",
              toolCallId: `tc-${i}`,
              title: `Step ${i}`,
              status: "completed",
              content: { type: "text", text: "working..." },
            });
          }
          opts.onSessionUpdate?.("sess-watchdog", {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "Morning surprise built cleanly!" },
          });
          return { stopReason: "end_turn" };
        }
        // Stall completely without sending any updates
        await new Promise((r) => setTimeout(r, 500));
        return { stopReason: "cancelled" };
      },
      cancel: () => {
        cancelledCount += 1;
      },
      listSessions: async () => [],
      resumeSession: async () => ({
        sessionId: "sess-watchdog",
        models: { availableModels: [], currentModelId: "gemini-3-flash" },
        modes: { availableModes: [], currentModeId: "default" },
      }),
      respondPermission: () => {},
      setModel: async () => {},
      setMode: async () => {},
      close: () => {},
    });

    const bridge = new RemoteAcpBridge({
      cwd: dir,
      onboardingDir: dir,
      estopPath: join(dir, "ESTOP"),
      createClient: clientFactory,
      fetchQuota: async () => ({ fetchedAt: Date.now(), groups: [] }),
    });
    await bridge.start();

    // 1. Active tool/thought work exceeds idle timeoutMs (90ms) but finishes well within maxTotalTimeoutMs (600ms)
    mode = "active_stream";
    const okRes = await bridge.runProactiveCheckIn("Build morning deliverable", {
      timeoutMs: 90,
      maxTotalTimeoutMs: 600,
    });
    expect(okRes.ok).toBe(true);
    expect(okRes.silent).toBe(false);
    expect(okRes.text).toBe("Morning surprise built cleanly!");
    expect(cancelledCount).toBe(0);

    // 2. Truly stalled turn with zero updates aborts cleanly at idle timeoutMs
    mode = "stall";
    const stallRes = await bridge.runProactiveCheckIn("Stalled pulse", {
      timeoutMs: 70,
      maxTotalTimeoutMs: 600,
    });
    expect(stallRes.ok).toBe(false);
    expect(stallRes.error).toContain("stalled with no activity");
    expect(cancelledCount).toBe(1);

    bridge.close();
  });
});
