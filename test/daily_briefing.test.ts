import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  applyBriefingCommand,
  buildDailyBriefing,
  formatDailyBriefing,
  formatDailyBriefingSpeechScript,
  getBriefingSchedulePeriod,
  isBriefingSchedule,
  isVoiceBriefingSchedule,
  listBriefingSchedules,
  parseBriefingTime,
  scheduleDailyBriefing,
  unscheduleDailyBriefing,
} from "../src/store/briefing.js";
import { callAeolusMcpTool, listAeolusMcpTools } from "../src/store/mcpToolsServer.js";
import { tickDueSchedules } from "../src/store/orchestration.js";
import { stagePendingWrite } from "../src/store/pendingWrites.js";
import { saveWatchProbes } from "../src/store/watchProbes.js";
import { createMobileWebFetchHandler } from "../src/remote/webServer.js";
import type { BridgeSnapshot, RemoteAcpBridge } from "../src/remote/acpBridge.js";

function makeTempWorkspace(): { homeDir: string; profileDir: string } {
  const homeDir = mkdtempSync(join(tmpdir(), "aeolus-briefing-"));
  const profileDir = join(homeDir, ".aeolus");
  mkdirSync(profileDir, { recursive: true });
  writeFileSync(
    join(profileDir, "IDENTITY.md"),
    "# IDENTITY.md\n- Name: Helios\n- Sigil: ☀\n",
    "utf8",
  );
  writeFileSync(
    join(profileDir, "USER.md"),
    "# USER.md\n- **Name**: Anduril\n",
    "utf8",
  );
  writeFileSync(
    join(profileDir, "MEMORY.md"),
    [
      "# MEMORY.md",
      "- Ships standalone binaries on first-party agy quota.",
      "",
      "## Open Threads",
      "- [ ] Cut v0.1.0-rc4 release before 5 PM EST",
      "- [ ] Draft grounded Reddit post",
      "",
    ].join("\n"),
    "utf8",
  );
  return { homeDir, profileDir };
}

function makeStubBridge(profileDir: string): RemoteAcpBridge {
  const snap: BridgeSnapshot = {
    connected: true,
    busy: false,
    paused: false,
    cwd: profileDir,
    sessionId: "sess-briefing",
    sessionTitle: "Briefing Test",
    currentModelId: "gemini-2.5-pro",
    currentModeId: "default",
    effort: "medium",
    messages: [],
    pendingPermissions: [],
    models: [],
    modes: [],
    quota: null,
    contextTokensUsed: 0,
    contextTokensLimit: 200000,
    activeToolCalls: [],
    statusText: "idle",
  } as unknown as BridgeSnapshot;
  return {
    getSnapshot: () => snap,
    getOnboardingDir: () => profileDir,
    isBusy: () => false,
    broadcastSnapshot: () => {},
  } as unknown as RemoteAcpBridge;
}

describe("Daily Briefing & Voice Ritual", () => {
  let homeDir = "";
  let profileDir = "";

  beforeEach(() => {
    const tmp = makeTempWorkspace();
    homeDir = tmp.homeDir;
    profileDir = tmp.profileDir;
  });

  afterEach(() => {
    if (homeDir) rmSync(homeDir, { recursive: true, force: true });
  });

  test("parseBriefingTime parses 24h and 12h formats and rejects invalid input", () => {
    expect(parseBriefingTime("08:30")).toEqual({ hour: 8, minute: 30, formatted: "08:30" });
    expect(parseBriefingTime("8:05am")).toEqual({ hour: 8, minute: 5, formatted: "08:05" });
    expect(parseBriefingTime("8pm")).toEqual({ hour: 20, minute: 0, formatted: "20:00" });
    expect(parseBriefingTime("12am")).toEqual({ hour: 0, minute: 0, formatted: "00:00" });
    expect(parseBriefingTime("12:30pm")).toEqual({ hour: 12, minute: 30, formatted: "12:30" });
    expect(parseBriefingTime("25:00")).toBeNull();
    expect(parseBriefingTime("not-a-time")).toBeNull();
  });

  test("buildDailyBriefing aggregates threads, failing probes, pending writes & speech script", async () => {
    saveWatchProbes(
      [
        {
          id: "probe-ci",
          name: "ci-main",
          kind: "http",
          target: "https://example.com/health",
          enabled: true,
          intervalMinutes: 5,
          failureThreshold: 1,
          alertCooldownMinutes: 30,
          notifyOnRecovery: true,
          alertOnChange: false,
          urgent: true,
          createdAt: "2026-12-15T10:00:00.000Z",
          status: "failing",
          consecutiveFailures: 2,
          lastSummary: "HTTP 503 Service Unavailable",
        },
      ],
      profileDir,
    );
    stagePendingWrite(
      {
        targetPath: join(profileDir, "SOUL.md"),
        afterContent: "# Updated Soul\n",
        summary: "Refine tone guidance",
        kind: "identity",
      },
      join(profileDir, "pending"),
    );

    const briefing = await buildDailyBriefing({
      dir: profileDir,
      homeDir,
      period: "morning",
      now: new Date("2026-12-15T13:30:00.000Z"),
      includeQuota: false,
      voiceInspectOpts: { includeEnv: false, hasBinary: () => false },
    });

    expect(briefing.agentName).toBe("Helios");
    expect(briefing.agentSigil).toBe("☀");
    expect(briefing.userName).toBe("Anduril");
    expect(briefing.watchProbes.failing.length).toBe(1);
    expect(briefing.pendingWrites.count).toBe(1);
    expect(briefing.digest.activeThreads.length).toBe(2);

    const text = formatDailyBriefing(briefing);
    expect(text).toContain("Good morning, Anduril");
    expect(text).toContain("ci-main");
    expect(text).toContain("pending write(s)");
    expect(text).toContain("Cut v0.1.0-rc4 release");

    const speech = formatDailyBriefingSpeechScript(briefing);
    expect(speech).toContain("Good morning, Anduril");
    expect(speech).toContain("Helios");
    expect(speech).toContain("ci-main");
    expect(speech).not.toContain("**");
  });

  test("scheduleDailyBriefing is idempotent and runs zero-token through tickDueSchedules", async () => {
    const s1 = scheduleDailyBriefing({
      time: "08:30",
      voice: true,
      cadence: "weekdays",
      dir: profileDir,
      cwd: profileDir,
    });
    expect(s1.ok).toBe(true);
    if (!s1.ok) return;
    expect(s1.schedule.cron).toBe("30 8 * * 1-5");
    expect(s1.schedule.voice).toBe(true);
    expect(s1.replaced).toBe(false);

    // Updating morning time replaces cleanly without duplicating
    const s2 = scheduleDailyBriefing({
      time: "09:15",
      voice: true,
      cadence: "daily",
      dir: profileDir,
      cwd: profileDir,
    });
    expect(s2.ok).toBe(true);
    if (!s2.ok) return;
    expect(s2.replaced).toBe(true);
    expect(listBriefingSchedules(profileDir).length).toBe(1);

    let llmRunnerCalls = 0;
    const dueTime = new Date(2026, 11, 15, 9, 15, 0);
    const runs = await tickDueSchedules({
      filePath: join(profileDir, "schedules.json"),
      estopPath: join(profileDir, "ESTOP"),
      now: dueTime,
      runner: async () => {
        llmRunnerCalls++;
        return { exitCode: 0, stdout: "should not run", stderr: "" };
      },
      customExecutor: async (job) => {
        if (!isBriefingSchedule(job)) return null;
        expect(isVoiceBriefingSchedule(job)).toBe(true);
        expect(getBriefingSchedulePeriod(job)).toBe("morning");
        const b = await buildDailyBriefing({
          dir: profileDir,
          homeDir,
          includeQuota: false,
          voiceInspectOpts: { includeEnv: false, hasBinary: () => false },
        });
        return { exitCode: 0, stdout: formatDailyBriefing(b), stderr: "" };
      },
    });

    expect(runs.length).toBe(1);
    expect(runs[0]?.ok).toBe(true);
    expect(llmRunnerCalls).toBe(0);
    expect(runs[0]?.output).toContain("Anduril");

    const removed = unscheduleDailyBriefing({ period: "all", dir: profileDir });
    expect(removed.removed).toBe(1);
    expect(listBriefingSchedules(profileDir).length).toBe(0);
  });

  test("applyBriefingCommand, MCP aeolus_daily_briefing & Web /api/briefing work end-to-end", async () => {
    const cmdRes = await applyBriefingCommand("--voice --days 3", {
      dir: profileDir,
      homeDir,
      includeQuota: false,
      voiceInspectOpts: { includeEnv: false, hasBinary: () => false },
    });
    expect(cmdRes.ok).toBe(true);
    expect(cmdRes.wantsVoice).toBe(true);
    expect(cmdRes.speakText).toContain("Anduril");

    expect(listAeolusMcpTools().some((t) => t.name === "aeolus_daily_briefing")).toBe(true);
    const mcpRes = await callAeolusMcpTool(
      "aeolus_daily_briefing",
      { days: 2, period: "evening" },
      { dir: profileDir, homeDir },
    );
    expect(mcpRes.isError).toBeFalsy();
    expect(mcpRes.content[0]?.text).toContain("Good evening, Anduril");

    const handler = createMobileWebFetchHandler({
      bridge: makeStubBridge(profileDir),
      token: "secret-tok",
    });
    const unauth = await handler(new Request("http://localhost/api/briefing"));
    expect(unauth?.status).toBe(401);

    const auth = await handler(
      new Request("http://localhost/api/briefing?quota=0", {
        headers: { Authorization: "Bearer secret-tok" },
      }),
    );
    expect(auth?.status).toBe(200);
    expect(auth?.headers.get("Cache-Control")).toBe("no-store");
    const json = (await auth?.json()) as { ok: boolean; formatted: string };
    expect(json.ok).toBe(true);
    expect(json.formatted).toContain("Anduril");
  });
});
