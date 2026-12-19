import { expect, setSystemTime, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addSchedule, getScheduleRoutineRevision, loadSchedules, setSchedulePaused, tickDueSchedules } from "../src/store/orchestration.js";
import { parseAgyUsageJson } from "../src/store/quota.js";
import { applyQuotaAutopilotCommand, saveQuotaAutopilotConfig } from "../src/store/quotaAutopilot.js";
import { getRoutineCostDbPath, MIN_CLEAN_SAMPLES_FOR_ESTIMATE, RoutineCostStore } from "../src/store/routineCost.js";
import { saveTimedReservation } from "../src/store/reservations.js";
import { enableShadowRollout, optInRoutineRollout } from "../src/store/reserveRollout.js";
import { getRunLedgerPath, RunLedger } from "../src/store/runLedger.js";
import { buildOwnerWorkView } from "../src/store/workView.js";

const now = new Date("2031-01-01T18:30:00.000Z");

test("named-profile scheduler preserves the v0.2.3 slot key in both upgrade directions", async () => {
  const dir = mkdtempSync(join(tmpdir(), "aeolus-legacy-schedule-"));
  const filePath = join(dir, "schedules.json");
  const ledgerPath = getRunLedgerPath(dir);
  const ledger = new RunLedger(ledgerPath);
  try {
    const job = addSchedule({ name: "Digest", cron: "* * * * *", cwd: dir, model: "gemini", prompt: "fixture" }, filePath);
    const slotUtc = now.toISOString().slice(0, 16) + "Z";
    const legacy = { routineId: job.id, slotUtc, profile: "default", nowMs: now.getTime() };
    const claim = ledger.claimOccurrence(legacy);
    expect(claim.claimed).toBe(true);
    expect(ledger.markDispatched(claim.occurrence.occurrenceKey, claim.generation, now.getTime())).toBe(true);
    const script = `
      import { getActiveProfile } from ${JSON.stringify(new URL("../src/store/profile.ts", import.meta.url).pathname)};
      import { tickDueSchedules } from ${JSON.stringify(new URL("../src/store/orchestration.ts", import.meta.url).pathname)};
      const [filePath, ledgerPath] = process.argv.slice(-2);
      const calls = [];
      for (const now of [new Date("2031-01-01T18:30:00Z"), new Date("2031-01-01T18:31:00Z")]) {
        await tickDueSchedules({ filePath, ledgerPath, now, runner: async () => {
          calls.push(now.toISOString());
          return { exitCode: 0, stdout: "fixture", stderr: "" };
        } });
      }
      console.log(JSON.stringify({ profile: getActiveProfile(), calls }));`;
    const child = Bun.spawn([process.execPath, "--eval", script, "--", filePath, ledgerPath], {
      env: { ...process.env, AEOLUS_PROFILE: "named-verify", AEOLUS_HOME: dir }, stdout: "pipe", stderr: "pipe",
    });
    const [code, out, err] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
    expect(code, err).toBe(0);
    expect(JSON.parse(out)).toEqual({ profile: "named-verify", calls: ["2031-01-01T18:31:00.000Z"] });
    expect(ledger.claimOccurrence({ ...legacy, slotUtc: "2031-01-01T18:31Z" })).toMatchObject({
      claimed: false, occurrence: { profile: "named-verify", state: "completed" },
    });
  } finally {
    ledger.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the due scheduler holds protected inference without quota instead of launching it", async () => {
  const dir = mkdtempSync(join(tmpdir(), "aeolus-schedule-reserve-"));
  const filePath = join(dir, "schedules.json");
  const ledgerPath = getRunLedgerPath(dir);
  try {
    const sched = addSchedule({name:"Test digest", cron:"* * * * *", cwd:dir, model:"gemini", prompt:"never dispatch"}, filePath);
    const saved = saveTimedReservation({pool:"gemini", targetBps:6000, protectedWindow:"5h", date:"2031-01-01", startLocal:"18:00", endLocal:"20:00", timeZone:"UTC", nowMs:now.getTime()}, {dir});
    expect(saved.ok).toBe(true);
    optInRoutineRollout(sched.id, dir, now.getTime());
    let calls = 0;
    const options = {filePath, ledgerPath, now, estopPath:join(dir,"estop"), runner:async()=>{
      calls++;
      return {exitCode:0,stdout:"unexpected invocation",stderr:""};
    }};
    const ticks = await Promise.all([tickDueSchedules(options), tickDueSchedules(options)]);
    expect(calls).toBe(0);
    expect(ticks.flat().map(item=>item.outcome)).toEqual(["held_quota"]);
    const ledger = new RunLedger(ledgerPath);
    try {
      expect(ledger.listOccurrences()).toMatchObject([{routineId:sched.id, owner:"local", state:"held_quota", dispatchedAt:null}]);
    } finally {
      ledger.close();
    }
  } finally {
    rmSync(dir,{recursive:true,force:true});
  }
});

test("completing an in-flight schedule preserves a pause the owner just made", async () => {
  const dir = mkdtempSync(join(tmpdir(), "aeolus-schedule-pause-"));
  const filePath = join(dir, "schedules.json");
  try {
    const sched = addSchedule({name:"Unprotected digest", cron:"* * * * *", cwd:dir, model:"gemini", prompt:"fixture"}, filePath);
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let calls = 0;
    const runner = async () => {
      calls++;
      entered.resolve();
      await release.promise;
      return {exitCode:0,stdout:"done",stderr:""};
    };
    const first = tickDueSchedules({filePath, now, runner});
    try {
      await Promise.race([entered.promise, first.then(() => { throw new Error("schedule did not dispatch"); })]);
      expect(setSchedulePaused(sched.id, true, filePath)?.paused).toBe(true);
    } finally {
      release.resolve();
    }
    expect((await first)[0]?.outcome).toBe("completed");
    expect(loadSchedules(filePath)[0]).toMatchObject({id:sched.id,paused:true,lastStatus:"ok"});
    expect(await tickDueSchedules({filePath, now:new Date(now.getTime()+60_000), runner})).toEqual([]);
    expect(calls).toBe(1);
  } finally {
    rmSync(dir,{recursive:true,force:true});
  }
});

function reading(fiveHour: number, weekly: number, nowMs: number) {
  return parseAgyUsageJson(JSON.stringify({command:{data:{groups:[{name:"gemini",buckets:[
    {id:"gemini-5h", window:"5h", remaining_fraction:fiveHour, reset_time:"2031-01-01T22:00:00.000Z"},
    {id:"gemini-weekly", window:"weekly", remaining_fraction:weekly, reset_time:"2031-01-06T00:00:00.000Z"},
  ]}]}}}), nowMs);
}

test("a cold scheduled routine learns from shadow executions and opts in using those observations", async () => {
  const dir = mkdtempSync(join(tmpdir(), "aeolus-schedule-shadow-"));
  const filePath = join(dir, "schedules.json");
  try {
    const job = addSchedule({name:"Budgeted digest", cron:"* * * * *", cwd:dir, model:"gemini", prompt:"fixture"}, filePath);
    enableShadowRollout(dir, now.getTime());
    let calls = 0;
    const exec = (i: number) => {
      const slot = new Date(now.getTime() + i * 60_000);
      setSystemTime(slot);
      return tickDueSchedules({
        filePath, now:slot, estopPath:join(dir,"estop"),
        quotaReader:{
          before:async()=>reading(0.9,0.9,slot.getTime()),
          after:async()=>{
            const snapshot = reading(0.88,0.89,slot.getTime()+100);
            setSystemTime(slot.getTime()+300);
            return snapshot;
          },
        },
        runner:async()=>{calls++; setSystemTime(slot.getTime()+20); return {exitCode:0,stdout:"fixture",stderr:""};},
      });
    };
    for (let i=0; i<MIN_CLEAN_SAMPLES_FOR_ESTIMATE; i++) expect((await exec(i))[0]?.outcome).toBe("completed");
    const costStore = new RoutineCostStore(getRoutineCostDbPath(dir));
    try {
      const estimate = costStore.getEstimate({scope:"default",routineId:job.id,routineRevision:getScheduleRoutineRevision(job),pool:"gemini",effectiveModel:job.model,effort:job.effort,inputSizeBand:"medium"});
      expect(estimate.status).toBe("ready");
    } finally {
      costStore.close();
    }
    expect(applyQuotaAutopilotCommand("rollout status", {dir}).message).toContain("Local scope gate: **READY**");
    optInRoutineRollout(job.id, dir);
    expect((await exec(MIN_CLEAN_SAMPLES_FOR_ESTIMATE))[0]?.outcome).toBe("completed");
    expect(calls).toBe(MIN_CLEAN_SAMPLES_FOR_ESTIMATE + 1);
  } finally {
    setSystemTime();
    rmSync(dir,{recursive:true,force:true});
  }
});

test("a protected schedule rechecks ESTOP after obtaining quota and before dispatch", async () => {
  const dir = mkdtempSync(join(tmpdir(), "aeolus-schedule-estop-"));
  const filePath = join(dir, "schedules.json");
  const estopPath = join(dir,"estop");
  try {
    const job = addSchedule({name:"Budgeted digest", cron:"* * * * *", cwd:dir, model:"gemini", prompt:"fixture"}, filePath);
    optInRoutineRollout(job.id, dir);
    let calls = 0;
    const results = await tickDueSchedules({filePath,estopPath,now,quotaReader:{
      before:async()=>{writeFileSync(estopPath,"fixture");return reading(0.9,0.9,now.getTime());},after:async()=>null,
    },runner:async()=>{calls++;return {exitCode:0,stdout:"fixture",stderr:""};}});
    expect(calls).toBe(0);
    expect(results[0]?.outcome).toBe("skipped_estop");
  } finally {
    rmSync(dir,{recursive:true,force:true});
  }
});

test("a protected profile does not run an unclassified scheduled model with Autopilot disabled", async () => {
  const dir = mkdtempSync(join(tmpdir(), "aeolus-schedule-unclassified-"));
  const filePath = join(dir, "schedules.json");
  try {
    addSchedule({name:"Unknown pool digest",cron:"* * * * *",cwd:dir,model:"unknown-fixture-model",prompt:"fixture"},filePath);
    saveQuotaAutopilotConfig({enabled:false},dir);
    expect(saveTimedReservation({pool:"gemini",targetBps:6000,protectedWindow:"5h",date:"2031-01-01",startLocal:"18:00",endLocal:"20:00",timeZone:"UTC",nowMs:now.getTime()},{dir}).ok).toBe(true);
    let calls = 0;
    const results = await tickDueSchedules({filePath,now,estopPath:join(dir,"estop"),quotaReader:{before:async()=>null,after:async()=>null},runner:async()=>{
      calls++;
      return {exitCode:0,stdout:"unexpected invocation",stderr:""};
    }});
    expect(calls).toBe(0);
    expect(results[0]?.outcome).toBe("held_quota");
  } finally {
    rmSync(dir,{recursive:true,force:true});
  }
});

test("an unreadable reservation file holds schedules until the owner repairs it", async () => {
  const dir = mkdtempSync(join(tmpdir(), "aeolus-schedule-corrupt-reserve-"));
  const filePath = join(dir, "schedules.json");
  try {
    addSchedule({name:"Digest",cron:"* * * * *",cwd:dir,model:"gemini",prompt:"fixture"},filePath);
    const policyPath = join(dir, "reservations.json");
    writeFileSync(policyPath, "{ broken policy");
    let calls = 0;
    const runner = async () => {calls++;return {exitCode:0,stdout:"unexpected invocation",stderr:""};};
    for (let i=0; i<2; i++) {
      const slot = new Date(now.getTime() + i*60_000);
      const results = await tickDueSchedules({filePath, now:slot, estopPath:join(dir,"estop"),
        quotaReader:{before:async()=>reading(0.9,0.9,slot.getTime()),after:async()=>null},runner});
      expect(results[0]?.outcome).toBe("held_quota");
      const work = buildOwnerWorkView({dir,actorOwner:"local"});
      expect(work.ok && work.snapshot.surfaceLimitations.join(" ")).toContain("Reservation policy unreadable");
    }
    expect(calls).toBe(0);
    expect(readFileSync(policyPath,"utf8")).toBe("{ broken policy");
  } finally {
    rmSync(dir,{recursive:true,force:true});
  }
});
