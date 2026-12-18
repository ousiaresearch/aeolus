import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadSchedules } from "../src/store/orchestration.js";
import { addNaturalReminder, listReminders } from "../src/store/reminders.js";
import {
  applyRoutineDraft,
  draftRoutineFromText,
  editRoutineSchedule,
  formatRoutineDraftPreview,
  pauseRoutineSchedule,
  removeRoutineSchedule,
  replaceReminderDate,
} from "../src/store/routineDraft.js";

function withTmpDir<T>(fn: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "aeolus-c02-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("C02 · Turn plain language into a routine", () => {
  test("create, preview, enable, pause, edit and delete a morning brief and topic watch in existing schedules.json", () => {
    withTmpDir((dir) => {
      const schedulesPath = join(dir, "schedules.json");
      const now = new Date("2026-12-18T12:00:00Z");

      // 1. Morning brief (zero missing integrations)
      const briefDraft = draftRoutineFromText({
        text: "Give me a morning brief every weekday at 8:00am",
        timeZone: "America/New_York",
        destination: "telegram",
        dir,
        nowMs: now.getTime(),
      });
      expect(briefDraft.kind).toBe("today_brief");
      expect(briefDraft.cron).toBe("0 8 * * 1-5");
      expect(briefDraft.missingIntegrations).toEqual([]);
      const previewText = formatRoutineDraftPreview(briefDraft);
      expect(previewText).toContain("Today Brief");
      expect(previewText).toContain("0 8 * * 1-5");

      const applied = applyRoutineDraft(briefDraft, { dir, cwd: dir, schedulesPath, now });
      expect(applied.ok).toBe(true);
      expect(applied.deduplicated).toBe(false);
      expect(applied.schedule).toBeDefined();

      // Duplicate message CANNOT add routine twice
      const duplicate = applyRoutineDraft(briefDraft, { dir, cwd: dir, schedulesPath, now });
      expect(duplicate.ok).toBe(true);
      expect(duplicate.deduplicated).toBe(true);
      expect(loadSchedules(schedulesPath).length).toBe(1);

      // Pause -> Edit -> Delete
      const paused = pauseRoutineSchedule(applied.schedule!.id, true, schedulesPath);
      expect(paused?.paused).toBe(true);

      const edited = editRoutineSchedule(
        applied.schedule!.id,
        { name: "Weekday Morning Brief", cron: "30 7 * * 1-5", paused: false },
        schedulesPath,
      );
      expect(edited?.name).toBe("Weekday Morning Brief");
      expect(edited?.cron).toBe("30 7 * * 1-5");
      expect(edited?.paused).toBe(false);

      expect(removeRoutineSchedule(applied.schedule!.id, schedulesPath)).toBe(true);
      expect(loadSchedules(schedulesPath).length).toBe(0);
    });
  });

  test("topic watch flags missing integrations for explicit one-time setup instead of silent creation or per-run loops", () => {
    withTmpDir((dir) => {
      const schedulesPath = join(dir, "schedules.json");
      const now = new Date("2026-12-18T12:00:00Z");

      const watchDraft = draftRoutineFromText({
        text: "Follow GitHub releases and RSS feeds on WebGPU at 9:00am",
        timeZone: "UTC",
        configuredIntegrations: ["rss"], // github missing!
        dir,
        nowMs: now.getTime(),
      });
      expect(watchDraft.kind).toBe("follow_topic");
      expect(watchDraft.missingIntegrations).toEqual(["github"]);
      expect(watchDraft.needsExplicitSetup).toBe(true);
      expect(watchDraft.spendRangeLabel).toContain("Learning");

      // Applying before explicit setup is refused cleanly
      const blocked = applyRoutineDraft(watchDraft, { dir, cwd: dir, schedulesPath, now });
      expect(blocked.ok).toBe(false);
      expect(blocked.needsExplicitSetup).toBe(true);
      expect(loadSchedules(schedulesPath).length).toBe(0);

      // Once configured, applies cleanly with zero per-run approval prompts
      const readyDraft = draftRoutineFromText({
        text: "Follow GitHub releases and RSS feeds on WebGPU at 9:00am",
        timeZone: "UTC",
        configuredIntegrations: ["rss", "github"],
        dir,
        nowMs: now.getTime(),
      });
      expect(readyDraft.missingIntegrations).toEqual([]);
      const ok = applyRoutineDraft(readyDraft, { dir, cwd: dir, schedulesPath, now });
      expect(ok.ok).toBe(true);
      expect(loadSchedules(schedulesPath).length).toBe(1);
    });
  });

  test("correcting a reminder date replaces the previous occurrence instead of duplicating it", () => {
    withTmpDir((dir) => {
      const now = new Date("2026-12-18T12:00:00Z");
      const initial = addNaturalReminder("in 2 hours call dentist", { dir, now });
      expect(initial.ok).toBe(true);
      if (!initial.ok) throw new Error("expected reminder");
      expect(listReminders(dir).length).toBe(1);

      const replaced = replaceReminderDate({
        reminderId: initial.reminder.id,
        newNaturalText: "tomorrow at 9am call dentist",
        timeZone: "UTC",
        dir,
        now,
      });
      expect(replaced.ok).toBe(true);
      expect(replaced.replacedReminderId).toBe(initial.reminder.id);
      if (!replaced.reminder) throw new Error("expected replacement reminder");

      const active = listReminders(dir);
      expect(active.length).toBe(1);
      expect(active[0]?.id).toBe(replaced.reminder.id);
      expect(active[0]?.id).not.toBe(initial.reminder.id);
    });
  });
});
