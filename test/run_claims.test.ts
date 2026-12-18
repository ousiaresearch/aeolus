// A02 atomic SQLite run claims contract
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  addSchedule,
  getDueSchedules,
  hasScheduleConflict,
  loadSchedules,
  renameSchedule,
  runScheduledAutomation,
  setSchedulePaused,
  tickDueSchedules,
} from "../src/store/orchestration.js";
import {
  computeScheduleSlotUtc,
  RunLedger,
  RUN_LEDGER_FILENAME,
} from "../src/store/runLedger.js";

test("concurrent tickDueSchedules for the same slot invokes runner exactly once", async () => {
  const dir = mkdtempSync(join(tmpdir(), "a02-race-"));
  try {
    const filePath = join(dir, "schedules.json");
    let calls = 0;
    const runner = async () => {
      calls += 1;
      await Bun.sleep(15);
      return { exitCode: 0, stdout: "done", stderr: "" };
    };
    addSchedule({ name: "Fixture", cron: "* * * * *", cwd: dir, model: "fixture", prompt: "unused" }, filePath);
    const now = new Date("2026-12-18T16:00:00.000Z");
    const opts = { filePath, runner, now, estopPath: join(dir, "estop") };

    const [r1, r2] = await Promise.all([tickDueSchedules(opts), tickDueSchedules(opts)]);
    expect(calls).toBe(1);
    expect(r1.length + r2.length).toBe(1);

    const third = await tickDueSchedules(opts);
    expect(third.length).toBe(0);
    expect(calls).toBe(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("two independent OS processes racing on SQLite ledger produce exactly one claim winner", async () => {
  const dir = mkdtempSync(join(tmpdir(), "a02-proc-race-"));
  try {
    const dbPath = join(dir, RUN_LEDGER_FILENAME);
    const workerScript = join(dir, "race-worker.ts");
    const ledgerMod = join(process.cwd(), "src/store/runLedger.ts");
    writeFileSync(
      workerScript,
      `import { RunLedger } from ${JSON.stringify(ledgerMod)};
const ledger = new RunLedger(${JSON.stringify(dbPath)});
const res = ledger.claimOccurrence({
  scope: "acct",
  profile: "work",
  routineId: "sched_race",
  slotUtc: "2026-12-18T16:05Z",
});
if (res.claimed) {
  ledger.markDispatched(res.occurrence.occurrenceKey, res.generation);
  await Bun.sleep(25);
  ledger.completeOccurrence(res.occurrence.occurrenceKey, res.generation, { state: "completed" });
}
ledger.close();
console.log(res.claimed ? "WIN" : "LOSE");
`,
    );

    const p1 = Bun.spawn(["bun", "run", workerScript], { stdout: "pipe", stderr: "pipe" });
    const p2 = Bun.spawn(["bun", "run", workerScript], { stdout: "pipe", stderr: "pipe" });
    const [o1, o2, c1, c2] = await Promise.all([
      new Response(p1.stdout).text(),
      new Response(p2.stdout).text(),
      p1.exited,
      p2.exited,
    ]);
    expect(c1).toBe(0);
    expect(c2).toBe(0);
    const outcomes = [o1.trim(), o2.trim()].sort();
    expect(outcomes).toEqual(["LOSE", "WIN"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("winner killed before dispatch can be reclaimed with generation+1; stale completion rejected", () => {
  const dir = mkdtempSync(join(tmpdir(), "a02-kill-pre-"));
  try {
    const ledger = new RunLedger(join(dir, RUN_LEDGER_FILENAME));
    try {
      const deadPid = 999_999;
      const c1 = ledger.claimOccurrence({
        routineId: "sched_1",
        slotUtc: "2026-12-18T16:10Z",
        claimerPid: deadPid,
        nowMs: 1_000,
        leaseMs: 5_000,
        isPidAlive: () => false,
      });
      expect(c1.claimed).toBe(true);
      expect(c1.generation).toBe(1);

      // Winner died BEFORE markDispatched -> second caller safely reclaims generation 2
      const c2 = ledger.claimOccurrence({
        routineId: "sched_1",
        slotUtc: "2026-12-18T16:10Z",
        claimerPid: process.pid,
        nowMs: 2_000,
        isPidAlive: (pid) => pid === process.pid,
      });
      expect(c2.claimed).toBe(true);
      expect(c2.recoveredPreDispatch).toBe(true);
      expect(c2.generation).toBe(2);

      // Late completion from dead generation 1 is rejected
      const stale = ledger.completeOccurrence(c1.occurrence.occurrenceKey, 1, {
        state: "completed",
        outputPreview: "stale",
      });
      expect(stale.accepted).toBe(false);
      expect(stale.reason).toBe("stale_generation");

      // Generation 2 dispatches and completes cleanly
      expect(ledger.markDispatched(c2.occurrence.occurrenceKey, 2)).toBe(true);
      const ok = ledger.completeOccurrence(c2.occurrence.occurrenceKey, 2, {
        state: "completed",
        outputPreview: "winner-2",
      });
      expect(ok.accepted).toBe(true);
      expect(ok.occurrence?.outputPreview).toBe("winner-2");
    } finally {
      ledger.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("V17: winner killed after dispatch transitions to uncertain and NEVER auto-replays", () => {
  const dir = mkdtempSync(join(tmpdir(), "a02-kill-post-"));
  try {
    const ledger = new RunLedger(join(dir, RUN_LEDGER_FILENAME));
    try {
      const c1 = ledger.claimOccurrence({
        routineId: "sched_send",
        slotUtc: "2026-12-18T16:15Z",
        claimerPid: 888_888,
        nowMs: 1_000,
        leaseMs: 5_000,
      });
      expect(c1.claimed).toBe(true);
      expect(ledger.markDispatched(c1.occurrence.occurrenceKey, 1, 1_100)).toBe(true);

      // Process dies after dispatch -> next attempt MUST mark uncertain and refuse auto-replay
      const c2 = ledger.claimOccurrence({
        routineId: "sched_send",
        slotUtc: "2026-12-18T16:15Z",
        claimerPid: process.pid,
        nowMs: 2_000,
        isPidAlive: (pid) => pid === process.pid,
      });
      expect(c2.claimed).toBe(false);
      expect(c2.reason).toBe("uncertain");
      expect(c2.occurrence.state).toBe("uncertain");
      expect(c2.occurrence.outcomeTag).toBe("uncertain_effect");
    } finally {
      ledger.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("delegated executor consumes an existing claim without creating a second claim", async () => {
  const dir = mkdtempSync(join(tmpdir(), "a02-delegate-"));
  try {
    const filePath = join(dir, "schedules.json");
    const ledgerPath = join(dir, RUN_LEDGER_FILENAME);
    const job = addSchedule(
      { name: "Delegated", cron: "* * * * *", cwd: dir, model: "fixture", prompt: "echo hi" },
      filePath,
    );
    const slotUtc = computeScheduleSlotUtc(new Date("2026-12-18T16:20:00.000Z"));
    const ledger = new RunLedger(ledgerPath);
    const claim = ledger.claimOccurrence({ routineId: job.id, slotUtc });
    ledger.close();
    expect(claim.claimed).toBe(true);

    let calls = 0;
    const res = await runScheduledAutomation(job, {
      filePath,
      ledgerPath,
      estopPath: join(dir, "estop"),
      existingClaim: {
        occurrenceKey: claim.occurrence.occurrenceKey,
        generation: claim.generation,
        ledgerPath,
      },
      runner: async () => {
        calls += 1;
        return { exitCode: 0, stdout: "delegated-ok", stderr: "" };
      },
    });
    expect(res.ok).toBe(true);
    expect(calls).toBe(1);

    const checkLedger = new RunLedger(ledgerPath);
    const all = checkLedger.listOccurrences({ routineId: job.id });
    checkLedger.close();
    expect(all.length).toBe(1);
    expect(all[0]?.state).toBe("completed");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("rename and late wakeup preserve slot identity; paused always beats enabled", async () => {
  const dir = mkdtempSync(join(tmpdir(), "a02-rename-paused-"));
  try {
    const filePath = join(dir, "schedules.json");
    const job = addSchedule(
      { name: "Morning Check", cron: "* * * * *", cwd: dir, model: "fixture", prompt: "check" },
      filePath,
    );
    const slotTime = new Date("2026-12-18T16:30:00.000Z");
    const slotUtc = computeScheduleSlotUtc(slotTime);
    let calls = 0;
    const runner = async () => {
      calls += 1;
      return { exitCode: 0, stdout: "ok", stderr: "" };
    };

    const first = await runScheduledAutomation(job, {
      filePath,
      estopPath: join(dir, "estop"),
      now: slotTime,
      slotUtc,
      runner,
    });
    expect(first.ok).toBe(true);
    expect(calls).toBe(1);

    // Rename schedule + simulate late wakeup for the same original slot -> still deduplicated
    const renamed = renameSchedule(job.id, "Renamed Check", filePath)!;
    expect(renamed.id).toBe(job.id);
    const lateRetry = await runScheduledAutomation(renamed, {
      filePath,
      estopPath: join(dir, "estop"),
      now: new Date("2026-12-18T16:34:00.000Z"),
      slotUtc,
      runner,
    });
    expect(lateRetry.skippedDuplicate).toBe(true);
    expect(calls).toBe(1);

    // Paused always beats enabled (conflict surfaced by hasScheduleConflict)
    const pausedJob = setSchedulePaused(job.id, true, filePath)!;
    expect(pausedJob.enabled).toBe(true);
    expect(pausedJob.paused).toBe(true);
    expect(hasScheduleConflict(pausedJob)).toBe(true);
    expect(getDueSchedules(loadSchedules(filePath), new Date("2026-12-18T16:35:00.000Z"))).toEqual([]);

    const directPaused = await runScheduledAutomation(pausedJob, {
      filePath,
      estopPath: join(dir, "estop"),
      now: new Date("2026-12-18T16:35:00.000Z"),
      runner,
    });
    expect(directPaused.outcome).toBe("skipped_paused");
    expect(calls).toBe(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
