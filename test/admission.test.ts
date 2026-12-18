import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  admitBackgroundWork,
  checkCheckpointAdmission,
  decideAdmissionVector,
  runGuardedBackgroundWork,
  settleAdmissionLease,
  type AdmissionVectorInput,
  type AdmissionVerdict,
  type BackgroundEntryPath,
} from "../src/store/admission.js";
import { runDreamSparkCuriosity } from "../src/store/dreamSparks.js";
import { createFlow, dispatchFlowEvent } from "../src/store/flows.js";
import { createMission, executeMissionStep } from "../src/store/missions.js";
import {
  getDefaultProactiveConfig,
  runProactiveDreamTick,
  runProactivePresenceTick,
  saveProactivePresence,
} from "../src/store/proactive.js";
import type { FirstPartyQuotaSnapshot } from "../src/store/quota.js";
import { saveTimedReservation, setWeeklyBackgroundBudget } from "../src/store/reservations.js";
import { RoutineCostStore } from "../src/store/routineCost.js";
import { resolveCapacityScopePaths } from "../src/store/profile.js";

function withTmpDir<T>(fn: (dir: string) => Promise<T> | T): Promise<T> | T {
  const dir = mkdtempSync(join(tmpdir(), "aeolus-b03-"));
  const finish = () => rmSync(dir, { recursive: true, force: true });
  try {
    const out = fn(dir);
    if (out && typeof (out as Promise<T>).finally === "function") {
      return (out as Promise<T>).finally(finish);
    }
    finish();
    return out;
  } catch (err) {
    finish();
    throw err;
  }
}

function makeQuota(fiveHourFrac: number, weeklyFrac: number, fetchedAt = Date.now()): FirstPartyQuotaSnapshot {
  return {
    fetchedAt,
    groups: [],
    gemini: {
      name: "Gemini",
      pool: "gemini",
      buckets: [],
      fiveHour: {
        id: "g5",
        name: "Gemini 5h",
        window: "5h",
        remainingFraction: fiveHourFrac,
        remainingPct: Math.round(fiveHourFrac * 100),
      },
      weekly: {
        id: "gw",
        name: "Gemini Weekly",
        window: "weekly",
        remainingFraction: weeklyFrac,
        remainingPct: Math.round(weeklyFrac * 100),
      },
    },
    thirdParty: {
      name: "Claude/GPT",
      pool: "third_party",
      buckets: [],
      fiveHour: {
        id: "t5",
        name: "3P 5h",
        window: "5h",
        remainingFraction: fiveHourFrac,
        remainingPct: Math.round(fiveHourFrac * 100),
      },
      weekly: {
        id: "tw",
        name: "3P Weekly",
        window: "weekly",
        remainingFraction: weeklyFrac,
        remainingPct: Math.round(weeklyFrac * 100),
      },
    },
  };
}

describe("B03 · Enforce one background decision", () => {
  test("validates all 30 canonical V01–V30 acceptance vectors plus ESTOP during dispatch", () => {
    const fixturePath = join(import.meta.dir, "fixtures", "admission_v01_v30.json");
    const parsed = JSON.parse(readFileSync(fixturePath, "utf8")) as {
      cases: Array<{ id: string; name: string; inputs: AdmissionVectorInput; expected: AdmissionVerdict }>;
    };
    expect(parsed.cases.length).toBe(30);
    for (const c of parsed.cases) {
      const actual = decideAdmissionVector(c.inputs);
      expect(actual, `${c.id} (${c.name})`).toBe(c.expected);
    }

    // ESTOP during dispatch always stops even with ample quota and interactive/local modes
    expect(
      decideAdmissionVector({
        ...parsed.cases[0]!.inputs,
        estop: true,
        mode: "background",
      }),
    ).toBe("stop");
    expect(
      decideAdmissionVector({
        ...parsed.cases[0]!.inputs,
        estop: true,
        mode: "interactive",
      }),
    ).toBe("stop");
  });

  test("one provider spy per background entry path + unknown billable path: zero calls on hold", async () => {
    await withTmpDir(async (dir) => {
      const nowMs = Date.parse("2026-12-18T17:00:00Z");
      saveTimedReservation(
        {
          pool: "gemini",
          targetBps: 6000,
          date: "2026-12-18",
          timeZone: "UTC",
          startLocal: "18:00",
          endLocal: "22:00",
          nowMs,
        },
        { dir },
      );

      const lowQuota = makeQuota(0.55, 0.4, nowMs);
      const entryPaths: Array<BackgroundEntryPath | string> = [
        "schedule",
        "watch_triage",
        "mission_step",
        "proactive_presence",
        "dream",
        "dream_spark",
        "flow_prompt",
        "webhook_prompt",
        "mystery_plugin_billable",
      ];

      for (const entryPath of entryPaths) {
        let providerCalls = 0;
        const out = await runGuardedBackgroundWork(
          {
            routineId: `routine:${entryPath}`,
            entryPath,
            dir,
            modelId: "gemini-3-pro",
            quota: entryPath === "mystery_plugin_billable" ? makeQuota(0.95, 0.95, nowMs) : lowQuota,
            upperOverrideBps: [600, 200],
            nowMs,
          },
          async () => {
            providerCalls += 1;
            return { result: "should-not-run" };
          },
        );
        expect(out.executed, `${entryPath} must not execute`).toBe(false);
        expect(providerCalls, `${entryPath} must invoke provider 0 times`).toBe(0);
        if (entryPath === "mystery_plugin_billable") {
          expect(out.decision.verdict).toBe("hold:unknown");
        } else {
          expect(out.decision.verdict).toBe("hold:5h");
        }
      }
    });
  });

  test("two jobs fit separately but not together; two profiles racing admit only one atomically", async () => {
    await withTmpDir(async (baseDir) => {
      const nowMs = Date.parse("2026-12-18T17:00:00Z");
      const scope = "shared-acct";
      saveTimedReservation(
        {
          pool: "gemini",
          targetBps: 6000,
          date: "2026-12-18",
          timeZone: "UTC",
          startLocal: "18:00",
          endLocal: "22:00",
          nowMs,
        },
        { scope, baseDir },
      );
      setWeeklyBackgroundBudget("gemini", 2000, { scope, baseDir, nowMs });

      const quota = makeQuota(0.72, 0.36, nowMs);
      let spyWork = 0;
      let spyPersonal = 0;

      // Profile "work" claims Digest A (6% 5h, 2% wk -> leaves 65% after 1% cushion -> admitted)
      const first = admitBackgroundWork({
        routineId: "digest-a",
        entryPath: "schedule",
        profileId: "work",
        capacityScope: scope,
        baseDir,
        dir: baseDir,
        modelId: "gemini-3-pro",
        quota,
        upperOverrideBps: [600, 200],
        nowMs,
      });
      expect(first.allow).toBe(true);
      expect(first.verdict).toBe("run");
      if (first.allow) spyWork += 1;

      // Profile "personal" races immediately for Digest B on the SAME capacity scope:
      // 72% - 6% committed - 6% upper - 1% cushion = 59% < 60% reserve -> MUST HOLD!
      const second = admitBackgroundWork({
        routineId: "digest-b",
        entryPath: "schedule",
        profileId: "personal",
        capacityScope: scope,
        baseDir,
        dir: baseDir,
        modelId: "gemini-3-pro",
        quota,
        upperOverrideBps: [600, 200],
        nowMs,
      });
      expect(second.allow).toBe(false);
      expect(second.verdict).toBe("hold:5h");
      if (second.allow) spyPersonal += 1;

      expect(spyWork).toBe(1);
      expect(spyPersonal).toBe(0);

      // Once Digest A settles cleanly at 66% / 34%, Digest B still sees 59% -> STILL holds (no double-debit, no premature release)
      expect(first.lease).toBeDefined();
      settleAdmissionLease(first.lease!, {
        outcome: "completed",
        postQuota: makeQuota(0.66, 0.34, nowMs + 5_000),
      });
      const third = admitBackgroundWork({
        routineId: "digest-b",
        entryPath: "schedule",
        profileId: "personal",
        capacityScope: scope,
        baseDir,
        dir: baseDir,
        modelId: "gemini-3-pro",
        quota: makeQuota(0.66, 0.34, nowMs + 5_000),
        upperOverrideBps: [600, 200],
        nowMs: nowMs + 5_000,
      });
      expect(third.allow).toBe(false);
      expect(third.verdict).toBe("hold:5h");
    });
  });

  test("nested child job with parentRunId never double-books cost", () => {
    withTmpDir((baseDir) => {
      const nowMs = Date.parse("2026-12-18T17:00:00Z");
      const scope = "nested-scope";
      const quota = makeQuota(0.72, 0.36, nowMs);

      const parent = admitBackgroundWork({
        routineId: "dream_consolidation",
        entryPath: "dream",
        capacityScope: scope,
        baseDir,
        dir: baseDir,
        modelId: "gemini-3-pro",
        quota,
        upperOverrideBps: [600, 200],
        nowMs,
      });
      expect(parent.allow).toBe(true);
      expect(parent.lease?.booked5hBps).toBe(600);

      // Nested follow-on curiosity job under parentRunId must NOT book another 600/200
      const child = admitBackgroundWork({
        routineId: "dream_spark",
        entryPath: "dream_spark",
        parentRunId: parent.lease!.runId,
        capacityScope: scope,
        baseDir,
        dir: baseDir,
        modelId: "gemini-3-pro",
        quota,
        upperOverrideBps: [600, 200],
        nowMs,
      });
      expect(child.allow).toBe(true);
      expect(child.lease?.booked5hBps).toBe(0);
      expect(child.lease?.bookedWeeklyBps).toBe(0);

      const paths = resolveCapacityScopePaths({ scope, baseDir });
      const store = new RoutineCostStore(paths.costLedgerPath);
      try {
        const totals = store.getScopeAggregateTotals({ scope, pool: "gemini" });
        expect(totals.committed5hBps).toBe(600);
        expect(totals.committedWeeklyBps).toBe(200);
      } finally {
        store.close();
      }
    });
  });

  test("real entry points (mission, flow prompt, proactive presence, dream, spark) invoke zero provider calls on hold or ESTOP", async () => {
    await withTmpDir(async (dir) => {
      const now = new Date("2026-12-18T17:00:00Z");
      const lowQuota = makeQuota(0.10, 0.40, now.getTime());

      // 1. Mission step held at checkpoint
      const created = createMission({ goal: "Audit build", cwd: dir }, { dir });
      expect(created.ok).toBe(true);
      if (!created.ok) throw new Error("expected mission");
      let missionCalls = 0;
      const mRes = await executeMissionStep(created.mission.id, {
        dir,
        now,
        admission: { quota: lowQuota, modelId: "gemini-3-pro", upperOverrideBps: [300, 100] },
        invokeStep: async () => {
          missionCalls += 1;
          return { ok: true, text: "done" };
        },
      });
      expect(mRes.ok).toBe(false);
      expect(missionCalls).toBe(0);

      // 2. Flow prompt action held while notify stays unaffected
      const flow = createFlow(
        { name: "Watch prompt", trigger: "watch_fail", actions: [{ kind: "prompt", arg: "triage" }] },
        dir,
      );
      expect(flow.ok).toBe(true);
      let flowPromptCalls = 0;
      await dispatchFlowEvent(
        { trigger: "watch_fail", source: "api", summary: "503" },
        {
          dir,
          now,
          estopActive: false,
          admission: { quota: lowQuota, modelId: "gemini-3-pro", upperOverrideBps: [300, 100] },
          executors: {
            prompt: async () => {
              flowPromptCalls += 1;
              return { status: "completed", output: "ok" };
            },
          },
        },
      );
      expect(flowPromptCalls).toBe(0);

      // 3. Proactive presence held
      const pCfg = getDefaultProactiveConfig("companion", { dir, enabled: true });
      saveProactivePresence(
        {
          config: { ...pCfg, quietHours: null, minIdleMinutes: 0, intervalMinutes: 1 },
          runtime: {
            deliveredToday: 0,
            deliveredDay: "2026-12-18",
            consecutiveUnanswered: 0,
            lastUserActivityAt: new Date(now.getTime() - 3600_000).toISOString(),
            lastStatus: "idle",
            totalDelivered: 0,
            totalSilent: 0,
          },
        },
        dir,
      );
      let presenceCalls = 0;
      const pRes = await runProactivePresenceTick({
        dir,
        now,
        estopActive: false,
        bridgeBusy: false,
        quota: lowQuota,
        modelId: "gemini-3-flash",
        upperOverrideBps: [200, 100],
        invokeCheckIn: async () => {
          presenceCalls += 1;
          return { ok: true, silent: false, text: "hi" };
        },
      });
      expect(pRes.ran).toBe(false);
      expect(presenceCalls).toBe(0);

      // 4. Dream consolidation held
      let dreamCalls = 0;
      const dRes = await runProactiveDreamTick({
        messages: [{ role: "user", content: "hello" }],
        dir,
        now,
        force: true,
        quota: lowQuota,
        upperOverrideBps: [200, 100],
        runCommand: async () => {
          dreamCalls += 1;
          return { exitCode: 0, stdout: "{}", stderr: "" };
        },
      });
      expect(dRes.ran).toBe(false);
      expect(dreamCalls).toBe(0);

      // 5. Dream spark held
      let sparkCalls = 0;
      const sRes = await runDreamSparkCuriosity([{ role: "user", content: "hello" }], {
        dir,
        now,
        force: true,
        quota: lowQuota,
        upperOverrideBps: [200, 100],
        runCommand: async () => {
          sparkCalls += 1;
          return { exitCode: 0, stdout: "{}", stderr: "" };
        },
      });
      expect(sRes.created).toBe(false);
      expect(sparkCalls).toBe(0);

      // 6. Mid-run checkpoint stops immediately on ESTOP
      const chk = checkCheckpointAdmission({
        request: {
          routineId: "mission:m1",
          entryPath: "mission_step",
          dir,
          modelId: "gemini-3-pro",
          quota: makeQuota(0.90, 0.90, now.getTime()),
          upperOverrideBps: [200, 100],
        },
        freshQuota: makeQuota(0.90, 0.90, now.getTime()),
        estop: true,
        nowMs: now.getTime(),
      });
      expect(chk.allow).toBe(false);
      expect(chk.verdict).toBe("stop");
    });
  });
});
