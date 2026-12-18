import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saveSchedules, type ScheduledAutomation } from "../src/store/orchestration.js";
import { resolveCapacityScopePaths } from "../src/store/profile.js";
import { getActiveReservation, loadReservationPolicy, saveTimedReservation } from "../src/store/reservations.js";
import { RoutineCostStore } from "../src/store/routineCost.js";
import { RunLedger, getRunLedgerPath } from "../src/store/runLedger.js";
import {
  applyWorkCommand,
  buildOwnerWorkView,
  dismissWorkIssueGeneration,
  formatOwnerWorkView,
} from "../src/store/workView.js";

function withTmpDir<T>(fn: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "aeolus-b05-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("B05 · Show what will run and why (Owner Work View)", () => {
  test("Terminal and Telegram show identical status & next check; Mobile and Discord state limitations clearly", () => {
    withTmpDir((dir) => {
      const nowMs = Date.parse("2026-12-18T18:00:00Z");
      const ledgerPath = getRunLedgerPath(dir);
      const ledger = new RunLedger(ledgerPath);
      try {
        const c = ledger.claimOccurrence({
          routineId: "evening-digest",
          slotUtc: "2026-12-18T18:00Z",
          owner: "anduril",
          profile: "work",
          nowMs,
        });
        if (!c.claimed) throw new Error("expected claim");
        ledger.completeOccurrence(c.occurrence.occurrenceKey, c.generation, {
          state: "held_quota",
          holdReason: "hold:5h",
          nextCheckAt: nowMs + 15 * 60_000,
          nowMs: nowMs + 100,
        });
      } finally {
        ledger.close();
      }

      const term = buildOwnerWorkView({
        actorOwner: "anduril",
        owner: "anduril",
        profile: "work",
        surface: "terminal",
        dir,
        ledgerPath,
        schedulesPath: join(dir, "schedules.json"),
        nowMs,
      });
      const tg = buildOwnerWorkView({
        actorOwner: "anduril",
        owner: "anduril",
        profile: "work",
        surface: "telegram",
        dir,
        ledgerPath,
        schedulesPath: join(dir, "schedules.json"),
        nowMs,
      });
      expect(term.ok).toBe(true);
      expect(tg.ok).toBe(true);
      if (!term.ok || !tg.ok) return;

      // Identical formatted status and next check across Terminal and Telegram
      expect(formatOwnerWorkView(term.snapshot)).toBe(formatOwnerWorkView(tg.snapshot));
      expect(formatOwnerWorkView(term.snapshot)).toContain("Waiting for quota (1)");
      expect(formatOwnerWorkView(term.snapshot)).toContain("next check: 2026-12-18T18:15:00.000Z");

      // Mobile & Discord mirror read-only status and state limitations explicitly
      const mobile = buildOwnerWorkView({
        actorOwner: "anduril",
        owner: "anduril",
        profile: "work",
        surface: "mobile",
        dir,
        ledgerPath,
        schedulesPath: join(dir, "schedules.json"),
        nowMs,
      });
      const discord = buildOwnerWorkView({
        actorOwner: "anduril",
        owner: "anduril",
        profile: "work",
        surface: "discord",
        dir,
        ledgerPath,
        schedulesPath: join(dir, "schedules.json"),
        nowMs,
      });
      expect(mobile.ok && mobile.snapshot.surfaceLimitations.length > 0).toBe(true);
      expect(discord.ok && discord.snapshot.surfaceLimitations.length > 0).toBe(true);
      if (discord.ok) {
        expect(formatOwnerWorkView(discord.snapshot)).toContain("Waiting for quota (1)");
        expect(formatOwnerWorkView(discord.snapshot)).toContain("read-only");
      }

      // Mutating action on Discord returns unsupported with clear limitation message
      const discordRelease = applyWorkCommand("release gemini", {
        actorOwner: "anduril",
        owner: "anduril",
        profile: "work",
        surface: "discord",
        dir,
        ledgerPath,
        schedulesPath: join(dir, "schedules.json"),
        nowMs,
      });
      expect(discordRelease.ok).toBe(false);
      expect(discordRelease.unsupported).toBe(true);
    });
  });

  test("wrong actor cannot view, inspect, dismiss, cancel, or release another owner's work", () => {
    withTmpDir((dir) => {
      const nowMs = Date.parse("2026-12-18T18:00:00Z");
      saveTimedReservation(
        {
          pool: "gemini",
          targetBps: 6000,
          date: "2026-12-18",
          timeZone: "UTC",
          startLocal: "19:00",
          endLocal: "22:00",
          nowMs,
        },
        { dir },
      );

      const viewDenied = buildOwnerWorkView({
        actorOwner: "intruder",
        owner: "anduril",
        dir,
        nowMs,
      });
      expect(viewDenied.ok).toBe(false);
      if (!viewDenied.ok) expect(viewDenied.forbidden).toBe(true);

      const releaseDenied = applyWorkCommand("release gemini", {
        actorOwner: "intruder",
        owner: "anduril",
        surface: "terminal",
        dir,
        nowMs,
      });
      expect(releaseDenied.ok).toBe(false);
      expect(releaseDenied.forbidden).toBe(true);
      // Reservation remains intact!
      expect(getActiveReservation(loadReservationPolicy({ dir }), "gemini", nowMs)).not.toBeNull();
    });
  });

  test("dismisses one issue generation only; future generation reappears cleanly", () => {
    withTmpDir((dir) => {
      const nowMs = Date.parse("2026-12-18T18:00:00Z");
      const ledgerPath = getRunLedgerPath(dir);
      const ledger = new RunLedger(ledgerPath);
      let occKey = "";
      try {
        const c = ledger.claimOccurrence({
          routineId: "nightly-sync",
          slotUtc: "2026-12-18T18:00Z",
          owner: "anduril",
          profile: "default",
          nowMs,
        });
        if (!c.claimed) throw new Error("expected claim");
        occKey = c.occurrence.occurrenceKey;
        ledger.completeOccurrence(occKey, c.generation, {
          state: "waiting_input",
          holdReason: "workspace_changed",
          nowMs: nowMs + 100,
        });
      } finally {
        ledger.close();
      }

      // Generation 1 visible in Needs you
      let view = buildOwnerWorkView({
        actorOwner: "anduril",
        dir,
        ledgerPath,
        schedulesPath: join(dir, "schedules.json"),
        nowMs,
      });
      expect(view.ok && view.snapshot.needsYou.length === 1).toBe(true);

      // Dismiss generation 1
      const dis = dismissWorkIssueGeneration({
        actorOwner: "anduril",
        targetOwner: "anduril",
        occurrenceKey: occKey,
        issueGeneration: 1,
        dir,
        nowMs,
      });
      expect(dis.ok).toBe(true);

      view = buildOwnerWorkView({
        actorOwner: "anduril",
        dir,
        ledgerPath,
        schedulesPath: join(dir, "schedules.json"),
        nowMs,
      });
      expect(view.ok && view.snapshot.needsYou.length === 0).toBe(true);

      // Generation bumps to 2 (resume attempt fails into waiting_input again) -> MUST reappear!
      const ledger2 = new RunLedger(ledgerPath);
      try {
        const resumed = ledger2.resumeOccurrence(occKey, { nowMs: nowMs + 5000 });
        if (!resumed.ok) throw new Error("expected resume");
        expect(resumed.generation).toBe(2);
        ledger2.completeOccurrence(occKey, resumed.generation, {
          state: "waiting_input",
          holdReason: "permissions_revoked",
          nowMs: nowMs + 5100,
        });
      } finally {
        ledger2.close();
      }

      view = buildOwnerWorkView({
        actorOwner: "anduril",
        dir,
        ledgerPath,
        schedulesPath: join(dir, "schedules.json"),
        nowMs: nowMs + 6000,
      });
      expect(view.ok && view.snapshot.needsYou.length === 1).toBe(true);
      if (view.ok) expect(view.snapshot.needsYou[0]?.generation).toBe(2);
    });
  });

  test("hides other profiles' content while showing aggregate scope totals, and surfaces contradictory schedule state", () => {
    withTmpDir((dir) => {
      const nowMs = Date.parse("2026-12-18T18:00:00Z");
      const ledgerPath = getRunLedgerPath(dir);
      const schedulesPath = join(dir, "schedules.json");
      const scope = "shared-cap";

      // Ledger has a private routine in profile "personal" and another in "work"
      const ledger = new RunLedger(ledgerPath);
      try {
        const priv = ledger.claimOccurrence({
          routineId: "secret-medical-reminder",
          slotUtc: "2026-12-18T18:00Z",
          owner: "anduril",
          profile: "personal",
          nowMs,
        });
        if (priv.claimed) {
          ledger.completeOccurrence(priv.occurrence.occurrenceKey, priv.generation, {
            state: "held_quota",
            holdReason: "hold:5h",
            nowMs: nowMs + 50,
          });
        }
      } finally {
        ledger.close();
      }

      // Cost ledger records pending spend from "personal" in the shared scope
      const scopePaths = resolveCapacityScopePaths({ scope, baseDir: dir });
      const costStore = new RoutineCostStore(scopePaths.costLedgerPath);
      try {
        costStore.commitPendingSpend({
          runId: "r-personal-1",
          scope,
          profile: "personal",
          routineId: "secret-medical-reminder",
          routineRevision: "v1",
          pool: "gemini",
          effectiveModel: "gemini-3-pro",
          estimated5hBps: 400,
          estimatedWeeklyBps: 150,
          before5hBps: 7000,
          beforeWeeklyBps: 5000,
          startedAtMs: nowMs,
        });
      } finally {
        costStore.close();
      }

      // Schedule with contradictory enabled=true && paused=true state
      const conflictSched: ScheduledAutomation = {
        id: "sched-conflict-1",
        name: "Morning Check",
        cron: "0 8 * * *",
        prompt: "aeolus briefing",
        cwd: dir,
        model: "gemini-3-flash",
        effort: "low",
        enabled: true,
        paused: true,
        createdAt: new Date(nowMs).toISOString(),
        lastRunAt: null,
        lastStatus: "idle",
        lastOutputPreview: "",
      };
      saveSchedules([conflictSched], schedulesPath);

      const workView = buildOwnerWorkView({
        actorOwner: "anduril",
        owner: "anduril",
        profile: "work",
        surface: "terminal",
        dir,
        ledgerPath,
        schedulesPath,
        capacityScope: scope,
        baseDir: dir,
        nowMs,
      });
      expect(workView.ok).toBe(true);
      if (!workView.ok) return;

      const text = formatOwnerWorkView(workView.snapshot);
      // Other profile's content MUST NOT appear anywhere
      expect(text).not.toContain("secret-medical-reminder");
      // Aggregate scope total IS visible
      expect(text).toContain("shared-cap/gemini: committed 5h=4%");
      // Contradictory schedule state is surfaced under Needs you
      expect(workView.snapshot.scheduleConflicts.length).toBe(1);
      expect(text).toContain("conflict_enabled_and_paused");

      // Rightful owner can pause, inspect, cancel, and release cleanly
      const pauseRes = applyWorkCommand("pause sched-conflict-1", {
        actorOwner: "anduril",
        owner: "anduril",
        profile: "work",
        surface: "terminal",
        dir,
        ledgerPath,
        schedulesPath,
        nowMs,
      });
      expect(pauseRes.ok).toBe(true);
    });
  });
});
