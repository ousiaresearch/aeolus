/**
 * Live `update_steps` Progress Checklist Extractor & Formatter (Pillar 7).
 *
 * Intercepts native Antigravity `update_steps` tool calls and renders them as a
 * compact, single live-edited progress card for Telegram, Discord, and Mobile Web PWA.
 */

export type LiveStepStatus = "pending" | "in_progress" | "done" | "skipped" | "failed";

export interface LiveStepItem {
  title: string;
  status: LiveStepStatus;
}

export interface LiveStepsSnapshot {
  steps: LiveStepItem[];
  doneCount: number;
  totalCount: number;
  percent: number;
  activeTitle?: string;
  updatedAt: number;
}

const VALID_STATUSES = new Set<LiveStepStatus>(["pending", "in_progress", "done", "skipped", "failed"]);

/**
 * Extracts a structured `LiveStepsSnapshot` from an ACP `update_steps` tool call
 * payload (`rawInput` or `update.rawInput`), returning `null` if not an `update_steps` call.
 */
export function extractLiveStepsFromToolCall(
  toolTitle: string | undefined,
  rawInput: unknown,
  now = Date.now(),
): LiveStepsSnapshot | null {
  const name = (toolTitle ?? "").trim().toLowerCase();
  const input =
    rawInput && typeof rawInput === "object" ? (rawInput as Record<string, unknown>) : null;
  if (!input) return null;

  const isUpdateSteps =
    name === "update_steps" ||
    name.endsWith(":update_steps") ||
    name.includes("update_steps") ||
    (Array.isArray(input.steps) &&
      input.steps.length > 0 &&
      typeof (input.steps[0] as Record<string, unknown>)?.title === "string" &&
      typeof (input.steps[0] as Record<string, unknown>)?.status === "string");

  if (!isUpdateSteps || !Array.isArray(input.steps)) return null;

  const steps: LiveStepItem[] = [];
  for (const raw of input.steps) {
    if (!raw || typeof raw !== "object") continue;
    const rec = raw as Record<string, unknown>;
    const title = typeof rec.title === "string" ? rec.title.trim() : "";
    const statusRaw = typeof rec.status === "string" ? rec.status.trim().toLowerCase() : "pending";
    const status: LiveStepStatus = VALID_STATUSES.has(statusRaw as LiveStepStatus)
      ? (statusRaw as LiveStepStatus)
      : statusRaw === "completed"
        ? "done"
        : "pending";
    if (title) steps.push({ title: title.slice(0, 120), status });
  }
  if (steps.length === 0) return null;

  const doneCount = steps.filter((s) => s.status === "done" || s.status === "skipped").length;
  const active = steps.find((s) => s.status === "in_progress");
  const percent = Math.round((doneCount / steps.length) * 100);
  return {
    steps,
    doneCount,
    totalCount: steps.length,
    percent,
    activeTitle: active?.title,
    updatedAt: now,
  };
}

function statusGlyph(status: LiveStepStatus): string {
  switch (status) {
    case "done":
      return "✅";
    case "in_progress":
      return "⏳";
    case "failed":
      return "❌";
    case "skipped":
      return "⏭";
    default:
      return "○";
  }
}

export function formatLiveStepsCard(
  snapshot: LiveStepsSnapshot,
  opts: { elapsedMs?: number; title?: string } = {},
): string {
  const filled = Math.round((snapshot.percent / 100) * 8);
  const bar = "█".repeat(Math.max(0, Math.min(8, filled))) + "░".repeat(Math.max(0, 8 - filled));
  const elapsed =
    typeof opts.elapsedMs === "number" && opts.elapsedMs >= 1000
      ? ` · ${Math.round(opts.elapsedMs / 1000)}s`
      : "";
  const header = `📋 **${opts.title ?? "Live Progress"}** [${bar}] ${snapshot.doneCount}/${snapshot.totalCount} (${snapshot.percent}%)${elapsed}`;
  const lines = snapshot.steps.map((s) => `${statusGlyph(s.status)} ${s.title}`);
  return [header, ...lines].join("\n");
}
