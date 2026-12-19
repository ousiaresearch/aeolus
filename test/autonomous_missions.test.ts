import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  applyMissionCommand,
  buildMissionStepPrompt,
  cancelMission,
  createMission,
  executeMissionStep,
  getMission,
  getMissionJournalPath,
  listMissions,
  parseMissionStepOutcome,
  parseStartMissionArgs,
  pauseMission,
  replyToMission,
  resumeMission,
  tickDueMissions,
} from "../src/store/missions.js";
import { buildIdentitySystemPromptAppend } from "../src/store/memory.js";
import { callAeolusMcpTool, listAeolusMcpTools } from "../src/store/mcpToolsServer.js";
import { parseCliArgs } from "../src/setup/cliArgs.js";
import { createMobileWebFetchHandler } from "../src/remote/webServer.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("Autonomous Missions runner", () => {
  test("parses flags, creates disk-persisted missions, and executes continue -> blocked -> reply -> complete lifecycle", async () => {
    const dir = makeTempDir("aeolus-mission-");

    const parsed = parseStartMissionArgs(
      "Refactor save slots and verify migrations --steps 6 --every 10m --cwd /tmp/game",
    );
    expect(parsed.goal).toBe("Refactor save slots and verify migrations");
    expect(parsed.maxSteps).toBe(6);
    expect(parsed.intervalMinutes).toBe(10);
    expect(parsed.cwd).toBe("/tmp/game");

    const created = createMission(parsed, { dir });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const id = created.mission.id;
    expect(id).toMatch(/^m_[a-f0-9]{6}$/);

    // Step 1: continue with updated plan
    const step1 = await executeMissionStep(id, {
      dir,
      invokeStep: async (prompt) => {
        expect(prompt).toContain("Step 1/6");
        expect(prompt).toContain("Refactor save slots");
        return {
          ok: true,
          text: [
            "<mission-status>continue</mission-status>",
            "<mission-summary>Audited SaveManager.gd and drafted v2 schema.</mission-summary>",
            "<mission-next>Implement v1->v2 migration test</mission-next>",
            "<mission-plan>- [x] Audit SaveManager\n- [ ] Write migration tests</mission-plan>",
          ].join("\n"),
        };
      },
    });
    expect(step1.ok).toBe(true);
    if (!step1.ok) return;
    expect(step1.mission.status).toBe("active");
    expect(step1.mission.currentStep).toBe(1);
    expect(step1.mission.plan.length).toBe(2);
    expect(existsSync(getMissionJournalPath(id, dir))).toBe(true);

    // Step 2: blocked needing operator decision
    const step2 = await executeMissionStep(id, {
      dir,
      invokeStep: async () => ({
        ok: true,
        text: [
          "<mission-status>blocked</mission-status>",
          "<mission-summary>Ready to migrate legacy slots; need retention preference.</mission-summary>",
          "<mission-blocker>Should we keep .bak backups of v1 save files?</mission-blocker>",
        ].join("\n"),
      }),
    });
    expect(step2.ok).toBe(true);
    if (!step2.ok) return;
    expect(step2.mission.status).toBe("waiting_input");
    expect(step2.mission.blockerQuestion).toContain(".bak backups");

    // System prompt surfaces <ACTIVE_MISSIONS> cue for waiting_input mission
    const sys = buildIdentitySystemPromptAppend(dir);
    expect(sys.append).toContain("<ACTIVE_MISSIONS>");
    expect(sys.append).toContain(".bak backups");

    // Operator replies -> unblocks & resumes
    const replied = replyToMission(id, "Yes, keep .bak backups for 30 days.", { dir });
    expect(replied.ok).toBe(true);
    if (!replied.ok) return;
    expect(replied.mission.status).toBe("active");
    expect(buildMissionStepPrompt(replied.mission)).toContain("keep .bak backups");

    // Step 3: complete
    const step3 = await executeMissionStep(id, {
      dir,
      invokeStep: async () => ({
        ok: true,
        text: "<mission-status>complete</mission-status><mission-summary>Implemented migration with .bak backups; all 14 tests green.</mission-summary>",
      }),
    });
    expect(step3.ok).toBe(true);
    if (!step3.ok) return;
    expect(step3.mission.status).toBe("completed");
    expect(step3.mission.completedAt).toBeTruthy();

    // JSONL journal has 3 checkpoints
    const journalLines = readFileSync(getMissionJournalPath(id, dir), "utf8").trim().split("\n");
    expect(journalLines.length).toBe(3);
  });

  test("enforces global ESTOP, yields when bridgeBusy, caps step budgets, and auto-pauses on repeated errors", async () => {
    const dir = makeTempDir("aeolus-mission-guard-");
    const baseNow = new Date("2026-12-15T12:00:00.000Z");

    // Only a known read-only mission may retry a failed invocation automatically.
    const c = createMission({ goal: "Overnight benchmark sweep", resumeClass: "read_only", maxSteps: 1, intervalMinutes: 0, now: baseNow }, { dir });
    expect(c.ok).toBe(true);
    if (!c.ok) return;
    const id = c.mission.id;

    // Yields when bridge is busy
    const busyTick = await tickDueMissions({
      dir,
      estopActive: false,
      bridgeBusy: true,
      now: baseNow,
      invokeStep: async () => ({ ok: true, text: "should not run" }),
    });
    expect(busyTick.ran).toBeNull();
    expect(busyTick.skippedReason).toBe("bridge_busy");

    // ESTOP immediately pauses active missions
    const estopTick = await tickDueMissions({
      dir,
      estopActive: true,
      bridgeBusy: false,
      now: baseNow,
      invokeStep: async () => ({ ok: true, text: "should not run" }),
    });
    expect(estopTick.estopPaused.length).toBe(1);
    expect(getMission(id, dir)?.status).toBe("paused_estop");

    // Resume and hit step cap (1/1 -> auto-pauses cleanly)
    const resumed = resumeMission(id, { dir, now: baseNow });
    expect(resumed.ok).toBe(true);
    const capTick = await tickDueMissions({
      dir,
      estopActive: false,
      bridgeBusy: false,
      now: baseNow,
      invokeStep: async () => ({
        ok: true,
        text: "<mission-status>continue</mission-status><mission-summary>Finished pass 1.</mission-summary>",
      }),
    });
    expect(capTick.ran?.mission.status).toBe("paused");
    expect(capTick.ran?.mission.lastError).toContain("step budget");

    // Resume with +5 extra steps and trigger 3 consecutive errors -> auto-pause
    resumeMission(id, { dir, extraSteps: 5, now: baseNow });
    for (let i = 0; i < 3; i++) {
      await executeMissionStep(id, {
        dir,
        invokeStep: async () => ({ ok: false, text: "", error: "Transient RPC timeout" }),
      });
    }
    const afterErrs = getMission(id, dir)!;
    expect(afterErrs.status).toBe("paused");
    expect(afterErrs.lastError).toContain("3 consecutive errors");

    // Redaction on raw output parsing
    const fakeGhTok = ["ghp", "1234567890abcdefghijklmnopqrstuvwxyz1234"].join("_");
    const parsedOut = parseMissionStepOutcome(`Used token ${fakeGhTok} to check PR.`);
    expect(parsedOut.summary).not.toContain(fakeGhTok);
  });

  test("supports /mission commands, CLI args, MCP aeolus_mission tool, and PWA /api/missions", async () => {
    const dir = makeTempDir("aeolus-mission-surf-");

    const cli = parseCliArgs(["mission", "start", "Polish game audio", "--steps", "4"]);
    expect(cli.command).toBe("mission");
    expect(cli.subArgs).toEqual(["start", "Polish game audio", "--steps", "4"]);

    const started = applyMissionCommand("start Polish game audio --steps 4 --every 3m", { dir });
    expect(started.ok).toBe(true);
    expect(started.mission).toBeTruthy();
    const id = started.mission!.id;

    expect(pauseMission(id, dir).ok).toBe(true);
    expect(resumeMission(id, { dir }).ok).toBe(true);
    expect(applyMissionCommand(`status ${id}`, { dir }).message).toContain("Polish game audio");

    // MCP tool count is now 28
    const tools = listAeolusMcpTools();
    expect(tools.length).toBe(32);
    expect(tools.some((t) => t.name === "aeolus_mission")).toBe(true);

    const mcpList = await callAeolusMcpTool("aeolus_mission", { action: "list" }, { dir });
    expect(mcpList.isError).toBeUndefined();
    expect(mcpList.content[0]!.text).toContain(id);

    // PWA GET /api/missions + POST /api/action mission_cmd
    const fakeBridge = {
      getOnboardingDir: () => dir,
      getSnapshot: () => ({ cwd: dir }),
    } as any;
    const handler = createMobileWebFetchHandler({ bridge: fakeBridge, token: "tok123" });
    const getRes = await handler(
      new Request("http://127.0.0.1/api/missions", { headers: { Authorization: "Bearer tok123" } }),
      {} as any,
    );
    expect(getRes?.status).toBe(200);
    const json = (await getRes!.json()) as { ok: boolean; missions: Array<{ id: string }> };
    expect(json.missions.length).toBe(1);
    expect(json.missions[0]!.id).toBe(id);

    const cancelHttp = await handler(
      new Request("http://127.0.0.1/api/action", {
        method: "POST",
        headers: { Authorization: "Bearer tok123", "Content-Type": "application/json" },
        body: JSON.stringify({ type: "mission_cmd", args: `cancel ${id}` }),
      }),
      {} as any,
    );
    expect(cancelHttp?.status).toBe(200);
    expect(listMissions(dir)[0]!.status).toBe("cancelled");
    expect(cancelMission(id, dir).ok).toBe(false);
  });
});
