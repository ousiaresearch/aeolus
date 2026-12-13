import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setEstopState } from "../src/remote/remoteConfig.js";
import {
  advanceLoopAfterTurn,
  buildGoalPrompt,
  buildLoopTickPrompt,
  computeLoopBackoffMs,
  containsLoopSentinel,
  createGoalContract,
  createLoopState,
  evaluateGoalGates,
  loadGoalContract,
  LOOP_SENTINEL,
  parseGoalArgs,
  parseLoopArgs,
  saveGoalContract,
  snapshotFrozenFiles,
  verifyFrozenFiles,
} from "../src/store/autonomy.js";

let tempDir: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), "agy-p3-autonomy-"));
});

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe("Phase 3+ Autonomy — /goal Standing Contract & Anti-Cheat Freeze Gates", () => {
  test("parses --freeze, --verify, --wait-pid, and --max cleanly", () => {
    const parsed = parseGoalArgs(
      'Ship parser tests --freeze test/a.test.ts,test/b.test.ts --verify "bun test" --wait-pid 4242 --max 12',
    );
    expect(parsed.subcommand).toBe("start");
    expect(parsed.objective).toBe("Ship parser tests");
    expect(parsed.freezePaths).toEqual(["test/a.test.ts", "test/b.test.ts"]);
    expect(parsed.verifyCmd).toBe("bun test");
    expect(parsed.waitPid).toBe(4242);
    expect(parsed.maxIterations).toBe(12);
  });

  test("detects modified and deleted frozen files via SHA-256 anti-cheat gate", () => {
    const specFile = join(tempDir, "spec.test.ts");
    const lockFile = join(tempDir, "lock.json");
    writeFileSync(specFile, "expect(1 + 1).toBe(2);\n", "utf8");
    writeFileSync(lockFile, '{"strict":true}\n', "utf8");

    const snaps = snapshotFrozenFiles(tempDir, ["spec.test.ts", "lock.json"]);
    expect(snaps.length).toBe(2);
    expect(verifyFrozenFiles(snaps).ok).toBe(true);

    // Tamper with specFile & delete lockFile
    writeFileSync(specFile, "expect(true).toBe(true); // cheated!\n", "utf8");
    unlinkSync(lockFile);

    const check = verifyFrozenFiles(snaps);
    expect(check.ok).toBe(false);
    expect(check.tampered.length).toBe(2);
    expect(check.tampered.find((t) => t.path === specFile)?.reason).toBe("modified");
    expect(check.tampered.find((t) => t.path === lockFile)?.reason).toBe("deleted");
  });

  test("honors PID wait barrier, ESTOP gate, and verify gate pass/fail", async () => {
    const estopPath = join(tempDir, "ESTOP");
    const testFile = join(tempDir, "locked.ts");
    writeFileSync(testFile, "export const x = 1;\n", "utf8");

    const parsed = parseGoalArgs("Fix bug --freeze locked.ts --wait-pid 99999 --verify echo");
    const goal = createGoalContract(tempDir, parsed, () => true);
    expect(goal.status).toBe("waiting_pid");

    // Persistence round-trip
    const goalStatePath = join(tempDir, "goals.json");
    saveGoalContract(goal, goalStatePath);
    expect(loadGoalContract(goalStatePath)?.id).toBe(goal.id);

    // Still waiting on PID
    const waitingRes = await evaluateGoalGates(goal, {
      estopPath,
      pidAliveCheck: () => true,
      verifyRunner: async () => ({ cwd: tempDir, ok: true, totalDurationMs: 5, steps: [], ranAt: new Date().toISOString() }),
    });
    expect(waitingRes.gate.ok).toBe(false);
    expect(waitingRes.gate.waitPidAlive).toBe(true);
    expect(waitingRes.goal.status).toBe("waiting_pid");

    // ESTOP active overrides everything
    setEstopState(true, "emergency halt", estopPath);
    const estopRes = await evaluateGoalGates(goal, {
      estopPath,
      pidAliveCheck: () => false,
    });
    expect(estopRes.gate.estopActive).toBe(true);
    expect(estopRes.goal.status).toBe("paused_estop");
    setEstopState(false, "", estopPath);

    // PID exited + frozen file intact + verify passes -> achieved!
    const achievedRes = await evaluateGoalGates(goal, {
      estopPath,
      pidAliveCheck: () => false,
      verifyRunner: async () => ({
        cwd: tempDir,
        ok: true,
        totalDurationMs: 12,
        steps: [{ name: "test", command: "bun test", ok: true, exitCode: 0, durationMs: 12, outputTail: "ok" }],
        ranAt: new Date().toISOString(),
      }),
    });
    expect(achievedRes.gate.ok).toBe(true);
    expect(achievedRes.goal.status).toBe("achieved");

    // Prompt builder mentions frozen files
    const prompt = buildGoalPrompt(goal, "Verify gate failed");
    expect(prompt).toContain("FROZEN ANTI-CHEAT FILES");
    expect(prompt).toContain("locked.ts");
  });
});

describe("Phase 3+ Autonomy — /loop Exponential Backoff, Sentinel & ESTOP", () => {
  test("parses loop flags and computes capped exponential backoff", () => {
    const parsed = parseLoopArgs("Check CI status --max 6 --base 2s --max-delay 30s --backoff 2");
    expect(parsed.subcommand).toBe("start");
    expect(parsed.prompt).toBe("Check CI status");
    expect(parsed.maxTicks).toBe(6);
    expect(parsed.baseDelayMs).toBe(2000);
    expect(parsed.maxDelayMs).toBe(30_000);

    expect(computeLoopBackoffMs(0, 2000, 30_000, 2)).toBe(2000);
    expect(computeLoopBackoffMs(1, 2000, 30_000, 2)).toBe(4000);
    expect(computeLoopBackoffMs(2, 2000, 30_000, 2)).toBe(8000);
    expect(computeLoopBackoffMs(6, 2000, 30_000, 2)).toBe(30_000);
  });

  test("halts on LOOP_COMPLETE sentinel, maxTicks cap, and ESTOP", () => {
    const estopPath = join(tempDir, "ESTOP");
    const parsed = parseLoopArgs("Monitor build --max 3 --base 1s --max-delay 10s");
    let loop = { ...createLoopState(parsed), tick: 1 };

    expect(containsLoopSentinel(`All green!\n${LOOP_SENTINEL}`)).toBe(true);
    expect(containsLoopSentinel("Still waiting for CI...")).toBe(false);
    expect(buildLoopTickPrompt(loop)).toContain(LOOP_SENTINEL);

    // Tick 1 without sentinel -> schedules backoff wait
    const step1 = advanceLoopAfterTurn(loop, "Still building...", { nowMs: 1000, estopPath });
    expect(step1.nextState.status).toBe("waiting");
    expect(step1.delayMs).toBe(2000);
    expect(step1.nextState.nextTickAt).toBe(3000);

    // Sentinel stops loop immediately
    const stepSentinel = advanceLoopAfterTurn(
      { ...step1.nextState, status: "running", tick: 2 },
      "Build passed!\n`LOOP_COMPLETE`",
      { nowMs: 5000, estopPath },
    );
    expect(stepSentinel.nextState.status).toBe("completed");
    expect(stepSentinel.delayMs).toBeNull();

    // Reaching maxTicks stops loop
    const stepMax = advanceLoopAfterTurn(
      { ...loop, tick: 3 },
      "Still not done",
      { nowMs: 6000, estopPath },
    );
    expect(stepMax.nextState.status).toBe("completed");
    expect(stepMax.reason).toContain("max ticks");

    // ESTOP halts loop
    setEstopState(true, "user paused", estopPath);
    const stepEstop = advanceLoopAfterTurn(loop, "Working...", { nowMs: 7000, estopPath });
    expect(stepEstop.nextState.status).toBe("paused_estop");
    expect(stepEstop.delayMs).toBeNull();
  });
});
