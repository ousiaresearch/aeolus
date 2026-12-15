import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AcpClientOptions } from "../src/acp/client.js";
import type { AcpClientLike } from "../src/remote/acpBridge.js";
import { RemoteAcpBridge } from "../src/remote/acpBridge.js";
import {
  applyPresenceCommand,
  canDeliverUrgentInQuietHours,
  getDefaultProactiveConfig,
  loadProactivePresence,
  parseProactiveReply,
  recordUrgentBreakGlassDelivery,
  saveProactivePresence,
} from "../src/store/proactive.js";
import {
  addWatchProbe,
  applyWatchCommand,
  buildWatchAlertPulsePrompt,
  evaluateDueWatchProbes,
  loadWatchProbes,
} from "../src/store/watchProbes.js";

const tempDirs: string[] = [];

function makeTempDir(prefix = "aeolus-watch-"): string {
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
      sessionId: "sess-watch-1",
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
      opts.onSessionUpdate?.(sid, {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: replyFn(text) },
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

describe("zero-token watch probes & anti-flap state transitions", () => {
  test("refuses hard-deny destructive commands and validates URLs", () => {
    const dir = makeTempDir();
    const badCmd = addWatchProbe({ name: "nuke", target: "rm -rf /" }, dir);
    expect(badCmd.ok).toBe(false);
    expect(badCmd.message).toContain("Refused unsafe watch command");

    const badUrl = addWatchProbe({ name: "badurl", target: "http://[invalid", kind: "http" }, dir);
    expect(badUrl.ok).toBe(false);
  });

  test("anti-flap threshold, alert cooldown, recovery notification, and on-change detection", async () => {
    const dir = makeTempDir();
    const added = addWatchProbe(
      {
        name: "api",
        target: "https://example.test/health",
        intervalMinutes: 5,
        failureThreshold: 2,
        alertCooldownMinutes: 30,
        urgent: true,
      },
      dir,
    );
    expect(added.ok).toBe(true);

    let nextStatus = 200;
    const mockFetch = async () => ({
      status: nextStatus,
      ok: nextStatus >= 200 && nextStatus < 300,
      text: async () => (nextStatus === 200 ? "ok" : "db connection refused"),
    });

    // Tick 1: healthy -> 0 events
    const t1 = await evaluateDueWatchProbes({
      dir,
      now: new Date("2026-12-15T10:00:00Z"),
      fetchFn: mockFetch,
    });
    expect(t1.checkedCount).toBe(1);
    expect(t1.events.length).toBe(0);

    // Tick 2 (10:05): 1st failure (below threshold=2) -> 0 events (anti-flap!)
    nextStatus = 503;
    const t2 = await evaluateDueWatchProbes({
      dir,
      now: new Date("2026-12-15T10:05:00Z"),
      fetchFn: mockFetch,
    });
    expect(t2.events.length).toBe(0);
    expect(loadWatchProbes(dir)[0]!.consecutiveFailures).toBe(1);

    // Tick 3 (10:10): 2nd consecutive failure -> emits failure event!
    const t3 = await evaluateDueWatchProbes({
      dir,
      now: new Date("2026-12-15T10:10:00Z"),
      fetchFn: mockFetch,
    });
    expect(t3.events.length).toBe(1);
    expect(t3.events[0]!.eventType).toBe("failure");
    expect(t3.events[0]!.urgent).toBe(true);

    // Tick 4 (10:15): still failing within 30m cooldown -> 0 duplicate alerts!
    const t4 = await evaluateDueWatchProbes({
      dir,
      now: new Date("2026-12-15T10:15:00Z"),
      fetchFn: mockFetch,
    });
    expect(t4.events.length).toBe(0);

    // Tick 5 (10:20): recovers to 200 OK -> emits recovery event!
    nextStatus = 200;
    const t5 = await evaluateDueWatchProbes({
      dir,
      now: new Date("2026-12-15T10:20:00Z"),
      fetchFn: mockFetch,
    });
    expect(t5.events.length).toBe(1);
    expect(t5.events[0]!.eventType).toBe("recovery");

    // Command probe with --on-change via applyWatchCommand
    const cmdAdd = applyWatchCommand("add deploy-ver echo v1 --on-change --every 5", { dir });
    expect(cmdAdd.ok).toBe(true);

    let out = "v1";
    const mockRun = async () => ({ exitCode: 0, stdout: out, stderr: "" });
    const c1 = await evaluateDueWatchProbes({
      dir,
      targetNameOrId: "deploy-ver",
      now: new Date("2026-12-15T10:25:00Z"),
      runCommand: mockRun,
    });
    expect(c1.events.length).toBe(0); // baseline

    out = "v2";
    const c2 = await evaluateDueWatchProbes({
      dir,
      targetNameOrId: "deploy-ver",
      now: new Date("2026-12-15T10:30:00Z"),
      runCommand: mockRun,
    });
    expect(c2.events.length).toBe(1);
    expect(c2.events[0]!.eventType).toBe("change");
  });
});

describe("<aeolus-urgent /> quiet-hours break-glass", () => {
  test("parses <aeolus-urgent />, enforces daily cap, and suppresses non-urgent replies when requireUrgent is set", async () => {
    const dir = makeTempDir();
    const estopPath = join(dir, "ESTOP");

    expect(parseProactiveReply("<aeolus-urgent /> Prod API down (503)")).toEqual({
      silent: false,
      urgent: true,
      text: "Prod API down (503)",
    });

    // Companion defaults allowUrgentInQuietHours = false; ops defaults true
    expect(getDefaultProactiveConfig("companion", { dir }).allowUrgentInQuietHours).toBe(false);
    expect(getDefaultProactiveConfig("ops", { dir }).allowUrgentInQuietHours).toBe(true);

    const opsCfg = getDefaultProactiveConfig("ops", { dir, enabled: true });
    opsCfg.timezone = "UTC";
    opsCfg.maxUrgentPerDay = 1;
    saveProactivePresence(
      {
        config: opsCfg,
        runtime: {
          lastStatus: "idle",
          deliveredToday: 0,
          consecutiveUnanswered: 0,
          totalDelivered: 0,
          totalSilent: 0,
        },
      },
      dir,
    );

    const night = new Date("2026-12-15T03:00:00Z");
    const gate1 = canDeliverUrgentInQuietHours(loadProactivePresence(dir), night);
    expect(gate1.allowed).toBe(true);

    // Live bridge check with requireUrgent: true
    let nextReply = "Minor latency bump, can wait until morning.";
    const bridge = new RemoteAcpBridge({
      cwd: dir,
      onboardingDir: dir,
      estopPath,
      createClient: createMockAcpFactory(() => nextReply),
      fetchQuota: async () => ({ fetchedAt: Date.now(), groups: [] }),
    });
    await bridge.start();

    const prompt = buildWatchAlertPulsePrompt(
      [
        {
          probe: {
            id: "wp-1",
            name: "prod-api",
            kind: "http",
            target: "https://api.test/health",
            enabled: true,
            intervalMinutes: 5,
            failureThreshold: 2,
            alertCooldownMinutes: 30,
            notifyOnRecovery: true,
            alertOnChange: false,
            urgent: true,
            createdAt: night.toISOString(),
            status: "failing",
            consecutiveFailures: 2,
          },
          eventType: "failure",
          summary: "HTTP 503",
          urgent: true,
        },
      ],
      { inQuietHours: true, allowUrgentBreakGlass: true },
    );
    expect(prompt).toContain("<aeolus-urgent />");

    // 1. Reply lacks <aeolus-urgent /> -> suppressed silently!
    const suppressed = await bridge.runProactiveCheckIn(prompt, { requireUrgent: true });
    expect(suppressed.ok).toBe(true);
    expect(suppressed.silent).toBe(true);
    expect(bridge.getSnapshot().messages.length).toBe(0);

    // 2. Reply includes <aeolus-urgent /> -> delivered with 🚨 prefix and tag stripped!
    nextReply = "<aeolus-urgent /> Production API returning 503 — Postgres pool exhausted.";
    const urgent = await bridge.runProactiveCheckIn(prompt, { requireUrgent: true });
    expect(urgent.ok).toBe(true);
    expect(urgent.silent).toBe(false);
    expect(urgent.urgent).toBe(true);
    expect(urgent.text).toBe("🚨 Production API returning 503 — Postgres pool exhausted.");
    expect(bridge.getSnapshot().messages.length).toBe(1);

    // Record delivery -> daily urgent cap (1) now blocks a 2nd wake-up tonight
    recordUrgentBreakGlassDelivery(gate1.localDate, urgent.text, dir, night);
    expect(canDeliverUrgentInQuietHours(loadProactivePresence(dir), night).allowed).toBe(false);

    // /presence urgent off & on toggle
    expect(applyPresenceCommand("urgent off", { dir }).ok).toBe(true);
    expect(loadProactivePresence(dir)!.config.allowUrgentInQuietHours).toBe(false);
    expect(applyPresenceCommand("urgent on", { dir }).ok).toBe(true);
    expect(loadProactivePresence(dir)!.config.allowUrgentInQuietHours).toBe(true);

    bridge.close();
  });
});
