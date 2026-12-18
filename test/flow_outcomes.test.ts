// A03 honest flow outcomes, shared zero-model briefing path, and incident recovery reset
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BRIEFING_PROMPT_TAG, BRIEFING_SCHEDULE_PREFIX } from "../src/store/briefing.js";
import { createFlow, dispatchFlowEvent, loadFlows } from "../src/store/flows.js";
import { addSchedule, runScheduledAutomation, tickDueSchedules } from "../src/store/orchestration.js";

test("busy, missing_executor, partial, failed, and completed settle distinctly without burning completion cooldown", async () => {
  const dir = mkdtempSync(join(tmpdir(), "a03-outcomes-"));
  try {
    const c = createFlow(
      {
        name: "Check fixture",
        trigger: "schedule",
        actions: [{ kind: "prompt", arg: "fixture" }],
        cooldownSec: 300,
      },
      dir,
    );
    expect(c.ok).toBe(true);
    const event = { trigger: "schedule" as const, source: "fixture", summary: "due" };

    // 1. Legacy "skipped: busy" string settles as busy (ok=false), does NOT increment runCount or consume 300s cooldown
    let calls = 0;
    const t0 = new Date("2026-12-18T17:00:00.000Z");
    const first = await dispatchFlowEvent(event, {
      dir,
      estopActive: false,
      now: t0,
      executors: {
        prompt: async () => {
          calls += 1;
          return "skipped: busy";
        },
      },
    });
    expect(first.triggered[0]?.ok).toBe(false);
    expect(first.triggered[0]?.outcome).toBe("busy");
    expect(loadFlows(dir)[0]?.runCount).toBe(0);
    expect(loadFlows(dir)[0]?.lastTriggeredAt).toBeUndefined();

    // 2. Retry after busy with separate retry delay (15s) respects retry delay without burning 300s cooldown
    const withDelay = await dispatchFlowEvent(event, {
      dir,
      estopActive: false,
      now: new Date("2026-12-18T17:00:05.000Z"),
      executors: {
        prompt: async () => {
          calls += 1;
          return { status: "busy", output: "skipped: busy", retryAfterSec: 15 };
        },
      },
    });
    expect(withDelay.triggered.length).toBe(1);
    expect(withDelay.triggered[0]?.outcome).toBe("busy");
    expect(calls).toBe(2);

    // Within 15s retry delay -> deferred
    const duringDelay = await dispatchFlowEvent(event, {
      dir,
      estopActive: false,
      now: new Date("2026-12-18T17:00:10.000Z"),
      executors: {
        prompt: async () => {
          calls += 1;
          return "done";
        },
      },
    });
    expect(duringDelay.triggered.length).toBe(0);
    expect(calls).toBe(2);

    // After 15s retry delay (still well inside 300s cooldown) -> executes and completes!
    const afterDelay = await dispatchFlowEvent(event, {
      dir,
      estopActive: false,
      now: new Date("2026-12-18T17:00:25.000Z"),
      executors: {
        prompt: async () => {
          calls += 1;
          return { status: "completed", output: "ran-ok" };
        },
      },
    });
    expect(afterDelay.triggered.length).toBe(1);
    expect(afterDelay.triggered[0]?.ok).toBe(true);
    expect(afterDelay.triggered[0]?.outcome).toBe("completed");
    expect(loadFlows(dir)[0]?.runCount).toBe(1);

    // 3. Missing executor settles as missing_executor (ok=false)
    const dir2 = mkdtempSync(join(tmpdir(), "a03-missing-"));
    try {
      createFlow(
        {
          name: "Missing exec",
          trigger: "webhook",
          actions: [{ kind: "run_council", arg: "q" }],
          cooldownSec: 60,
        },
        dir2,
      );
      const rMissing = await dispatchFlowEvent(
        { trigger: "webhook", source: "gh", summary: "push" },
        { dir: dir2, estopActive: false, executors: {} },
      );
      expect(rMissing.triggered[0]?.ok).toBe(false);
      expect(rMissing.triggered[0]?.outcome).toBe("missing_executor");
      expect(loadFlows(dir2)[0]?.runCount).toBe(0);
    } finally {
      rmSync(dir2, { recursive: true, force: true });
    }

    // 4. Partial outcome when action 1 completes and action 2 fails
    const dir3 = mkdtempSync(join(tmpdir(), "a03-partial-"));
    try {
      createFlow(
        {
          name: "Partial flow",
          trigger: "webhook",
          actions: [
            { kind: "notify", arg: "step1" },
            { kind: "prompt", arg: "step2" },
          ],
          cooldownSec: 60,
        },
        dir3,
      );
      const rPartial = await dispatchFlowEvent(
        { trigger: "webhook", source: "gh", summary: "push" },
        {
          dir: dir3,
          estopActive: false,
          executors: {
            notify: async () => undefined,
            prompt: async () => ({ status: "failed", error: "provider down" }),
          },
        },
      );
      expect(rPartial.triggered[0]?.ok).toBe(false);
      expect(rPartial.triggered[0]?.outcome).toBe("partial");
      expect(rPartial.triggered[0]?.outputs).toContain("notified");
      expect(loadFlows(dir3)[0]?.runCount).toBe(0);
    } finally {
      rmSync(dir3, { recursive: true, force: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("direct scheduled briefing uses shared deterministic local builder and invokes zero model calls", async () => {
  const dir = mkdtempSync(join(tmpdir(), "a03-briefing-"));
  try {
    const filePath = join(dir, "schedules.json");
    const job = addSchedule(
      {
        name: `${BRIEFING_SCHEDULE_PREFIX}morning`,
        cron: "* * * * *",
        cwd: dir,
        model: "gemini",
        prompt: `${BRIEFING_PROMPT_TAG} morning`,
      },
      filePath,
    );
    let modelCalls = 0;
    const runner = async () => {
      modelCalls += 1;
      return { exitCode: 0, stdout: "should not be called", stderr: "" };
    };

    const res = await runScheduledAutomation(job, {
      filePath,
      briefingDir: dir,
      estopPath: join(dir, "estop"),
      runner,
      now: new Date("2026-12-18T17:10:00.000Z"),
    });
    expect(res.ok).toBe(true);
    expect(res.outcome).toBe("completed");
    expect(modelCalls).toBe(0);
    expect(res.output).toContain("briefing");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("scheduled slot emits exactly one event; duplicate/racing ticks emit no phantom event", async () => {
  const dir = mkdtempSync(join(tmpdir(), "a03-no-phantom-"));
  try {
    const filePath = join(dir, "schedules.json");
    addSchedule({ name: "Hourly", cron: "* * * * *", cwd: dir, model: "fixture", prompt: "go" }, filePath);
    const emitted: string[] = [];
    const now = new Date("2026-12-18T17:20:00.000Z");
    const opts = {
      filePath,
      now,
      estopPath: join(dir, "estop"),
      runner: async () => {
        await Bun.sleep(10);
        return { exitCode: 0, stdout: "ok", stderr: "" };
      },
      onRun: (r: { job: { id: string } }) => emitted.push(r.job.id),
    };
    await Promise.all([tickDueSchedules(opts), tickDueSchedules(opts)]);
    expect(emitted.length).toBe(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("failure -> repeated poll -> recovery -> identical failure yields fresh incident once", async () => {
  const dir = mkdtempSync(join(tmpdir(), "a03-incident-"));
  try {
    createFlow(
      {
        name: "Prod alert",
        trigger: "watch_fail",
        cooldownSec: 600,
        actions: [{ kind: "notify", arg: "Alert {{source}}" }],
      },
      dir,
    );
    const notices: string[] = [];
    const executors = { notify: async (m: string) => { notices.push(m); } };

    // 1. Initial failure -> alerts once
    const f1 = await dispatchFlowEvent(
      { trigger: "watch_fail", source: "api-health", summary: "HTTP 503" },
      { dir, estopActive: false, executors, now: new Date("2026-12-18T17:30:00.000Z") },
    );
    expect(f1.triggered.length).toBe(1);

    // 2. Repeated poll even after cooldown -> suppressed while incident is still open
    const f2 = await dispatchFlowEvent(
      { trigger: "watch_fail", source: "api-health", summary: "HTTP 503" },
      { dir, estopActive: false, executors, now: new Date("2026-12-18T17:50:00.000Z") },
    );
    expect(f2.triggered.length).toBe(0);

    // 3. Recovery clears incident state
    await dispatchFlowEvent(
      { trigger: "watch_recover", source: "api-health", summary: "HTTP 200" },
      { dir, estopActive: false, executors, now: new Date("2026-12-18T17:51:00.000Z") },
    );

    // 4. Identical failure recurs immediately -> fresh incident fires once!
    const f3 = await dispatchFlowEvent(
      { trigger: "watch_fail", source: "api-health", summary: "HTTP 503" },
      { dir, estopActive: false, executors, now: new Date("2026-12-18T17:52:00.000Z") },
    );
    expect(f3.triggered.length).toBe(1);
    expect(notices.length).toBe(2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
