import { afterEach, expect, test } from "bun:test";
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sharedStreamJsonPool, type SpawnedStreamProcess } from "../acp/streamJsonWorker.js";
import { RemoteAcpBridge } from "../remote/acpBridge.js";
import { createMobileWebFetchHandler } from "../remote/webServer.js";
import {
  createMission,
  createWarmMissionExecutor,
  executeMissionStep,
  getMission,
  loadMissions,
  pauseMission,
  replyToMission,
  resumeMission,
  tickDueMissions,
} from "../store/missions.js";
import type { ResumeClass } from "../store/runLedger.js";
import { setWeeklyBackgroundBudget } from "../store/reservations.js";
import { getRoutineCostDbPath, RoutineCostStore } from "../store/routineCost.js";

let dir: string;
afterEach(() => rmSync(dir, { force: true, recursive: true }));

function setup(resumeClass?: ResumeClass): string {
  dir = mkdtempSync(join(tmpdir(), "aeolus-b04-"));
  // The persisted classification is set by the store, not guessed from the goal.
  const created = createMission({ goal: "Perform a synthetic action", resumeClass }, { dir });
  if (!created.ok) throw new Error(created.error);
  return created.mission.id;
}

test("B04: lost acknowledgment never invokes the same external step again", async () => {
  const id = setup("external_side_effect");
  const marker = join(dir, "fake-effect");
  const invokeStep = async () => {
    appendFileSync(marker, "effect\n");
    throw new Error("Synthetic lost acknowledgment");
  };

  await executeMissionStep(id, { dir, invokeStep });
  const retry = await executeMissionStep(id, { dir, invokeStep });

  expect(readFileSync(marker, "utf8")).toBe("effect\n");
  expect(retry).toMatchObject({ ok: false, needsInput: true });
  expect(getMission(id, dir)).toMatchObject({ status: "waiting_input", currentStep: 0 });
  expect(resumeMission(id, { dir }).ok).toBe(false);
  expect(replyToMission(id, "try again", { dir }).ok).toBe(false);
});

test("B04: an ACP refusal before dispatch does not permanently fence a mission", async () => {
  const id = setup("external_side_effect");
  const bridge = new RemoteAcpBridge({ cwd: dir, channel: "pwa", onboardingDir: dir });
  await executeMissionStep(id, { dir, invokeStep: (prompt) => bridge.runProactiveCheckIn(prompt) });
  const waiting = getMission(id, dir);
  expect(waiting).toMatchObject({ status: "active", currentStep: 0 });
  expect(waiting?.stepAttempt).toBeUndefined();
  const retried = await executeMissionStep(id, { dir, invokeStep: async () => ({
    ok: true, text: "<mission-status>complete</mission-status><mission-summary>Completed the fixture.</mission-summary>",
  }) });
  expect(retried.ok && retried.mission.status).toBe("completed");
});

test("B04: a proven pre-dispatch refusal releases the step's quota booking without refreshing quota", async () => {
  const id = setup("external_side_effect");
  const bridge = new RemoteAcpBridge({ cwd: dir, channel: "pwa", onboardingDir: dir });
  const now = new Date();
  setWeeklyBackgroundBudget("gemini", 500, { dir, nowMs: now.getTime() });
  const store = new RoutineCostStore(getRoutineCostDbPath(dir));
  let refreshes = 0;
  try {
    const result = await executeMissionStep(id, {
      dir, now,
      admission: {
        modelId: "gemini-3-pro", upperOverrideBps: [300, 100],
        quota: { fetchedAt: now.getTime(), groups: [], gemini: {
          name: "Gemini", pool: "gemini", buckets: [],
          fiveHour: { id: "5h", name: "5h", window: "5h", remainingFraction: 0.9, remainingPct: 90 },
          weekly: { id: "weekly", name: "Weekly", window: "weekly", remainingFraction: 0.9, remainingPct: 90 },
        } },
        refreshQuota: async () => { refreshes++; return null; },
      },
      invokeStep: (prompt) => {
        expect(store.getScopeAggregateTotals({ pool: "gemini" }).committedWeeklyBps).toBe(100);
        return bridge.runProactiveCheckIn(prompt);
      },
    });
    expect(result).toMatchObject({ ok: true, checkpoint: { status: "error", summary: "Step error: ACP session not ready" } });
    expect(refreshes).toBe(0);
    expect(store.getScopeAggregateTotals({ pool: "gemini" })).toMatchObject({ committedWeeklyBps: 0, weeklySpentBps: 0 });
  } finally {
    store.close();
  }
});

test("B04: the web mission action preserves proof that ACP did not dispatch", async () => {
  const id = setup("external_side_effect");
  const bridge = new RemoteAcpBridge({ cwd: dir, channel: "pwa", onboardingDir: dir });
  const handler = createMobileWebFetchHandler({ token: "synthetic-ticket", bridge, html: "test" });
  const result = await handler(new Request("http://localhost/api/action", {
    method: "POST",
    headers: { authorization: "Bearer synthetic-ticket", origin: "http://localhost", "content-type": "application/json" },
    body: JSON.stringify({ type: "mission_cmd", args: `step ${id}` }),
  }));
  const body = await result!.json() as { message: string };
  expect(body.message).toContain("ACP session not ready");
  expect(getMission(id, dir)).toMatchObject({ status: "active", currentStep: 0 });
  expect(getMission(id, dir)?.stepAttempt).toBeUndefined();
});

test.each([
  ["missing", "Here is what I may have done."],
  ["unrecognized", "<mission-status>maybe</mission-status>"],
  ["conflicting", "<mission-status>complete</mission-status><mission-status>fail</mission-status>"],
  ["status-only", "<mission-status>continue</mission-status>"],
  ["truncated summary", "<mission-status>continue</mission-status><mission-summary>Partial text"],
  ["truncated second status", "<mission-status>continue</mission-status><mission-summary>Did one thing.</mission-summary><mission-status>fail"],
  ["truncated optional field", "<mission-status>continue</mission-status><mission-summary>Did one thing.</mission-summary><mission-ne"],
  ["duplicate terminal status", "<mission-status>fail</mission-status><mission-status>continue</mission-status><mission-summary>Did one thing.</mission-summary>"],
  ["duplicate terminal summary", "<mission-status>continue</mission-status><mission-summary>First.</mission-summary><mission-summary>Second.</mission-summary>"],
  ["unrecognized terminal field", "<mission-status>continue</mission-status><mission-summary>Did one thing.</mission-summary><mission-result>Extra.</mission-result>"],
  ["prose after the final field", "<mission-status>continue</mission-status><mission-summary>Did one thing.</mission-summary>Still writing…"],
  ["checkpoint only in a blockquote", "> <mission-status>continue</mission-status><mission-summary>Quoted example.</mission-summary>"],
  ["checkpoint only in an unfinished code fence", "```xml\n<mission-status>continue</mission-status><mission-summary>Example text.</mission-summary>"],
  ["checkpoint on a nonclosing fence line", "```xml\n```<mission-status>continue</mission-status><mission-summary>Example text.</mission-summary>"],
  ["unfinished fence inside the summary", "<mission-status>continue</mission-status><mission-summary>Verified the result.\n\n```text\nUnfinished example.\n</mission-summary>"],
  ["closed fence inside the summary", "<mission-status>continue</mission-status><mission-summary>Verified the result.\n\n~~~text\nExample.\n~~~\n</mission-summary>"],
  ["unfinished fence inside an optional field", "<mission-status>continue</mission-status><mission-summary>Verified the result.</mission-summary><mission-plan>\n~~~\n- [x] Example\n</mission-plan>"],
  ["blockquote inside a field", "<mission-status>continue</mission-status><mission-summary>\n> Quoted result.\n</mission-summary>"],
  ["unfinished list fence inside the summary", "<mission-status>continue</mission-status><mission-summary>Verified.\n\n- ```text\n  Example.\n  </mission-summary>"],
  ["unfinished ordered-list fence inside a plan", "<mission-status>continue</mission-status><mission-summary>Verified.</mission-summary><mission-plan>\n\n1. ~~~text\n   Example.\n   </mission-plan>"],
  ["nonbreaking space on a fence closing line", "```text\nExample.\n```\u00a0\n<mission-status>continue</mission-status><mission-summary>Still in the example.</mission-summary>"],
])("B04: %s checkpoint cannot clear an effectful attempt", async (_label, text) => {
  const id = setup("external_side_effect");
  await executeMissionStep(id, { dir, invokeStep: async () => ({ ok: true, text }) });
  expect(getMission(id, dir)).toMatchObject({
    status: "waiting_input", currentStep: 0, holdCause: "effect_uncertain", stepAttempt: { step: 1 },
  });
});

test.each([
  ["ordinary prose", "Narrative before checkpoint."],
  ["a quoted opener", "Verified that `<mission-next>` is optional."],
  ["a quoted checkpoint", "The example `<mission-status>fail</mission-status><mission-summary>Old example.</mission-summary><mission-next>Old next step.</mission-next>` is not this result."],
  ["a quoted status on the preceding line", "> <mission-status>fail</mission-status>\n"],
  ["a closed code example", "```xml\n<mission-status>fail</mission-status>\n```\n"],
  ["a properly closed list code example", "- ```xml\n  <mission-status>fail</mission-status>\n  ```\n\n"],
  ["a list blockquote", "- > <mission-status>fail</mission-status>\n"],
])("B04: a complete final checkpoint after %s advances one effectful step", async (_label, narrative) => {
  const id = setup("external_side_effect");
  const result = await executeMissionStep(id, {
    dir, invokeStep: async () => ({ ok: true, text: [
      narrative,
      "<mission-status>continue</mission-status>",
      "<mission-summary>Completed one synthetic action.</mission-summary>",
      "<mission-next>Check the result.</mission-next>",
    ].join("\n") }),
  });
  expect(result).toMatchObject({
    ok: true, mission: { status: "active", currentStep: 1 },
    checkpoint: { status: "continue", summary: "Completed one synthetic action.", nextAction: "Check the result." },
  });
  expect(getMission(id, dir)?.stepAttempt).toBeUndefined();
});

test.each([
  "The example `<mission-next>Old next step.</mission-next>` is not relevant here.",
  "> <mission-next>Old next step.</mission-next>\n",
  "> <mission-next>\n> Old next step.\n> </mission-next>\n",
  "- > <mission-next>Old next step.</mission-next>\n",
])("B04: an optional field quoted in prose is ignored (%s)", async (narrative) => {
  const id = setup("external_side_effect");
  const result = await executeMissionStep(id, {
    dir, invokeStep: async () => ({ ok: true, text: [
      narrative,
      "<mission-status>continue</mission-status>",
      "<mission-summary>Completed one synthetic action.</mission-summary>",
    ].join("\n") }),
  });
  expect(result).toMatchObject({ ok: true, mission: { currentStep: 1 }, checkpoint: { status: "continue" } });
  expect(result.ok && result.checkpoint.nextAction).toBeUndefined();
});

test("B04: an error string alone does not prove an ACP turn was never dispatched", async () => {
  const id = setup("external_side_effect");
  await executeMissionStep(id, {
    dir, invokeStep: async () => ({ ok: false, text: "", error: "ACP session not ready" }),
  });
  expect(getMission(id, dir)).toMatchObject({ status: "waiting_input", currentStep: 0, holdCause: "effect_uncertain" });
});

function launchWorker(id: string, crash: boolean) {
  return Bun.spawn([process.execPath, "--eval", `
    import { appendFileSync } from "node:fs";
    import { join } from "node:path";
    import { executeMissionStep } from ${JSON.stringify(new URL("../store/missions.ts", import.meta.url).pathname)};
    const [dir, id, mode] = process.argv.slice(-3);
    const result = await executeMissionStep(id, { dir, invokeStep: async () => {
      appendFileSync(join(dir, "fake-effect"), "effect\\n");
      if (mode === "crash") process.kill(process.pid, "SIGKILL");
      return { ok: true, text: "<mission-status>complete</mission-status><mission-summary>Wrote one fixture record.</mission-summary>" };
    } });
    console.log(JSON.stringify(result));
  `, "--", dir, id, crash ? "crash" : "race"], { stdout: "pipe", stderr: "inherit" });
}

test("B04: a killed executor leaves its step fenced across processes", async () => {
  const id = setup("external_side_effect");
  const marker = join(dir, "fake-effect");
  const child = launchWorker(id, true);
  await child.exited;
  expect(child.signalCode).toBe("SIGKILL");
  expect(readFileSync(marker, "utf8")).toBe("effect\n");
  expect(loadMissions(dir)[0]?.stepAttempt).toMatchObject({ id: expect.any(String), step: 1, pid: child.pid });
  expect(getMission(id, dir)).toMatchObject({ status: "waiting_input", currentStep: 0 });

  const tick = await tickDueMissions({
    dir,
    estopActive: false,
    bridgeBusy: false,
    invokeStep: async () => {
      appendFileSync(marker, "effect\n");
      return { ok: true, text: "<mission-status>complete</mission-status><mission-summary>Wrote one fixture record.</mission-summary>" };
    },
  });

  expect(readFileSync(marker, "utf8")).toBe("effect\n");
  expect(tick.ran).toBeNull();
  expect(loadMissions(dir)[0]).toMatchObject({ status: "waiting_input", currentStep: 0, holdCause: "effect_uncertain" });
  expect(resumeMission(id, { dir }).ok).toBe(false);
});

test("B04: a competing process cannot invoke a live step or overwrite an operator pause", async () => {
  const id = setup("external_side_effect");
  const marker = join(dir, "fake-effect");
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => { finish = resolve; });
  const first = executeMissionStep(id, { dir, invokeStep: async () => {
    appendFileSync(marker, "effect\n");
    await pending;
    return { ok: true, text: "<mission-status>continue</mission-status><mission-summary>Wrote one fixture record.</mission-summary>" };
  } });

  try {
    const child = launchWorker(id, false);
    const result = await new Response(child.stdout).json();
    expect(await child.exited).toBe(0);
    expect(readFileSync(marker, "utf8")).toBe("effect\n");
    expect(result).toMatchObject({ ok: false });
    expect(pauseMission(id, dir).ok).toBe(true);
  } finally {
    finish();
    await first;
  }
  expect(getMission(id, dir)).toMatchObject({ status: "paused", currentStep: 1 });
});

test.each(["external_side_effect", "opaque_prompt", "idempotent_write", undefined] as const)(
  "B04: a model-declared failure is not a safe checkpoint (%s)",
  async (resumeClass) => {
    const id = setup(resumeClass);
    const first = await executeMissionStep(id, { dir, invokeStep: async () => ({
      ok: true,
      text: "<mission-status>fail</mission-status><mission-summary>Lost track of the action outcome.</mission-summary>",
    }) });

    expect(first).toMatchObject({ ok: true, checkpoint: { step: 1, status: "fail" } });
    expect(getMission(id, dir)).toMatchObject({ status: "waiting_input", currentStep: 0 });
    expect(resumeMission(id, { dir }).ok).toBe(false);
  },
);

test("B04: a warm worker exit does not silently resend a potentially effectful turn", async () => {
  const id = setup("external_side_effect");
  const marker = join(dir, "fake-effect");
  const spawnFn = (): SpawnedStreamProcess => {
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    let exit!: (code: number) => void;
    const stdout = new ReadableStream<Uint8Array>({ start: (stream) => { controller = stream; } });
    const exited = new Promise<number>((resolve) => { exit = resolve; });
    return {
      stdout,
      exited,
      kill: () => exit(0),
      stdin: { write(chunk) {
        if (String(chunk).includes("Step 2/")) {
          appendFileSync(marker, "effect\n");
          exit(1); // Effect happened before the worker could return a result.
        } else {
          controller.enqueue(new TextEncoder().encode(`${JSON.stringify({
            event: "result", status: "SUCCESS", response: "<mission-status>continue</mission-status><mission-summary>Wrote one fixture record.</mission-summary>",
          })}\n`));
        }
        return chunk.length;
      } },
    };
  };
  const invokeStep = createWarmMissionExecutor({ workerOpts: { spawnFn, idleTtlMs: 0 } });

  try {
    expect(await executeMissionStep(id, { dir, invokeStep })).toMatchObject({ ok: true, checkpoint: { step: 1 } });
    await executeMissionStep(id, { dir, invokeStep });
    expect(readFileSync(marker, "utf8")).toBe("effect\n");
    expect(getMission(id, dir)).toMatchObject({ status: "waiting_input", currentStep: 1 });
  } finally {
    sharedStreamJsonPool.close(`mission:${id}`);
  }
});

test("B04: an in-flight step does not starve another due mission", async () => {
  const id = setup("external_side_effect");
  const now = new Date(Date.parse(getMission(id, dir)!.nextStepAt) + 60_000);
  const other = createMission({ goal: "Read a synthetic status", resumeClass: "read_only", now }, { dir });
  if (!other.ok) throw new Error(other.error);
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => { finish = resolve; });
  const first = executeMissionStep(id, { dir, invokeStep: async () => {
    await pending;
    return { ok: true, text: "<mission-status>complete</mission-status><mission-summary>Completed the fixture.</mission-summary>" };
  } });
  try {
    const tick = await tickDueMissions({ dir, now, estopActive: false, bridgeBusy: false,
      invokeStep: async () => ({ ok: true, text: "<mission-status>complete</mission-status>" }),
    });
    expect(tick.ran?.mission.id).toBe(other.mission.id);
  } finally {
    finish();
    await first;
  }
});

test("B04: a successful transport without a model acknowledgment does not advance an effectful step", async () => {
  const id = setup();
  // The remote executor can report ok with empty text after cancellation.
  await executeMissionStep(id, { dir, invokeStep: async () => ({ ok: true, text: "" }) });
  expect(getMission(id, dir)).toMatchObject({ status: "waiting_input", currentStep: 0 });
});
