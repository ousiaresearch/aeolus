import { hashRoutineRevision } from "./runLedger.js";

// Kept independent of the scheduler/briefing executors so quota previews use the same
// schedule identity and cron rules without importing the admission path back into itself.
export interface ScheduledAutomation {
  id: string;
  name: string;
  cron: string;
  prompt: string;
  cwd: string;
  model: string;
  effort: "none" | "low" | "medium" | "high";
  enabled: boolean;
  /** Explicit pause takes precedence over enabled. */
  paused?: boolean;
  createdAt: string;
  lastRunAt: string | null;
  lastStatus: "idle" | "ok" | "error" | "skipped_estop" | "skipped_paused" | "uncertain";
  lastOutputPreview: string;
}

export const BRIEFING_SCHEDULE_PREFIX = "daily-briefing-";
export const BRIEFING_PROMPT_TAG = "[AEOLUS_DAILY_BRIEFING]";

export function isBriefingSchedule(job: Pick<ScheduledAutomation, "name" | "prompt">): boolean {
  return job.name.startsWith(BRIEFING_SCHEDULE_PREFIX) || job.prompt.includes(BRIEFING_PROMPT_TAG);
}

export function getScheduleRoutineRevision(job: ScheduledAutomation): string {
  return hashRoutineRevision({ cron: job.cron, prompt: job.prompt, model: job.model, effort: job.effort, cwd: job.cwd });
}

function matchesCronField(field: string, value: number, min: number, max: number): boolean {
  const trimmed = field.trim();
  if (trimmed === "*") return true;

  for (const part of trimmed.split(",")) {
    const stepParts = part.split("/");
    const rangeExpr = stepParts[0]!;
    const step = stepParts[1] ? Number.parseInt(stepParts[1], 10) : 1;
    if (!Number.isInteger(step) || step <= 0) return false;

    if (rangeExpr === "*") {
      if ((value - min) % step === 0) return true;
      continue;
    }

    if (rangeExpr.includes("-")) {
      const [loStr, hiStr] = rangeExpr.split("-");
      const lo = Number.parseInt(loStr ?? "", 10);
      const hi = Number.parseInt(hiStr ?? "", 10);
      if (
        Number.isInteger(lo) &&
        Number.isInteger(hi) &&
        lo >= min &&
        hi <= max &&
        value >= lo &&
        value <= hi &&
        (value - lo) % step === 0
      ) {
        return true;
      }
      continue;
    }

    const exact = Number.parseInt(rangeExpr, 10);
    if (Number.isInteger(exact) && exact === value) return true;
  }

  return false;
}

export function isValidCronExpression(expr: string): boolean {
  const fields = expr.trim().split(/\s+/);
  if (fields.length !== 5) return false;
  return fields.every((f) => /^[\d*,\-/]+$/.test(f));
}

export function matchesCronExpression(expr: string, date: Date): boolean {
  const fields = expr.trim().split(/\s+/);
  if (fields.length !== 5) return false;
  const [minF, hourF, domF, monF, dowF] = fields as [string, string, string, string, string];
  return (
    matchesCronField(minF, date.getMinutes(), 0, 59) &&
    matchesCronField(hourF, date.getHours(), 0, 23) &&
    matchesCronField(domF, date.getDate(), 1, 31) &&
    matchesCronField(monF, date.getMonth() + 1, 1, 12) &&
    matchesCronField(dowF, date.getDay(), 0, 6)
  );
}
