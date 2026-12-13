import type { GoalContract, LoopState } from "../store/autonomy.js";
import type { AgyTheme } from "../themes/types.js";

function truncateInline(text: string, maxLen: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= maxLen) return flat;
  return `${flat.slice(0, Math.max(1, maxLen - 1))}…`;
}

export interface GoalBarProps {
  goal: GoalContract;
  theme: AgyTheme;
  width: number;
  onVerify?: () => void;
  onStop?: () => void;
}

/**
 * Compact 1-row standing GoalBar (explicit height + flexShrink={0} for OpenTUI Yoga safety).
 */
export function GoalBar({ goal, theme, width, onVerify, onStop }: GoalBarProps) {
  const p = theme.palette;
  const statusIcon =
    goal.status === "achieved"
      ? "✓"
      : goal.status === "waiting_pid"
        ? "⧖"
        : goal.status === "paused_estop"
          ? "⛔"
          : goal.status === "verifying"
            ? "◎"
            : goal.status === "aborted"
              ? "✕"
              : "◈";
  const statusColor =
    goal.status === "achieved"
      ? p.success
      : goal.status === "paused_estop" || goal.status === "aborted"
        ? p.error
        : goal.status === "waiting_pid"
          ? p.warning
          : p.accent;

  const freezeTag =
    goal.frozenFiles.length > 0 ? ` ❄${goal.frozenFiles.length}` : "";
  const pidTag = goal.waitPid ? ` pid:${goal.waitPid}` : "";
  const iterTag = ` ${goal.iterations}/${goal.maxIterations}`;
  const budget = Math.max(16, width - 44);
  const objPreview = truncateInline(goal.objective, budget);

  return (
    <box
      flexDirection="row"
      height={1}
      flexShrink={0}
      paddingLeft={1}
      paddingRight={1}
      backgroundColor={p.bgElevated}
      justifyContent="space-between"
      alignItems="center"
    >
      <box flexDirection="row" gap={1} alignItems="center">
        <text fg={statusColor}>
          <strong>{`${statusIcon} GOAL`}</strong>
        </text>
        <text fg={p.textBright}>{objPreview}</text>
        <text fg={p.textMuted}>{`${iterTag}${freezeTag}${pidTag}`}</text>
      </box>
      <box flexDirection="row" gap={1} alignItems="center">
        {goal.lastGateResult ? (
          <text fg={goal.lastGateResult.ok ? p.success : p.warning}>
            {truncateInline(goal.lastGateResult.summary, 28)}
          </text>
        ) : null}
        {onVerify ? (
          <text fg={p.secondary} onMouseDown={onVerify}>
            [verify]
          </text>
        ) : null}
        {onStop ? (
          <text fg={p.error} onMouseDown={onStop}>
            [stop]
          </text>
        ) : null}
      </box>
    </box>
  );
}

export interface LoopBarProps {
  loop: LoopState;
  theme: AgyTheme;
  width: number;
  nowMs?: number;
  onStop?: () => void;
}

/**
 * Compact 1-row self-paced LoopBar with backoff countdown and ESTOP status.
 */
export function LoopBar({ loop, theme, width, nowMs, onStop }: LoopBarProps) {
  const p = theme.palette;
  const currentNow = nowMs ?? Date.now();
  const countdownSec =
    loop.status === "waiting" && loop.nextTickAt
      ? Math.max(0, Math.ceil((loop.nextTickAt - currentNow) / 1000))
      : null;

  const statusColor =
    loop.status === "completed"
      ? p.success
      : loop.status === "paused_estop" || loop.status === "stopped"
        ? p.error
        : loop.status === "waiting"
          ? p.warning
          : p.secondary;

  const badge =
    loop.status === "paused_estop"
      ? "⛔ LOOP ESTOP"
      : loop.status === "completed"
        ? "✓ LOOP DONE"
        : loop.status === "waiting"
          ? `↻ LOOP ${countdownSec !== null ? `${countdownSec}s` : "wait"}`
          : loop.status === "stopped"
            ? "■ LOOP STOP"
            : "↻ LOOP RUN";

  const budget = Math.max(16, width - 46);
  const promptPreview = truncateInline(loop.prompt, budget);

  return (
    <box
      flexDirection="row"
      height={1}
      flexShrink={0}
      paddingLeft={1}
      paddingRight={1}
      backgroundColor={p.bgElevated}
      justifyContent="space-between"
      alignItems="center"
    >
      <box flexDirection="row" gap={1} alignItems="center">
        <text fg={statusColor}>
          <strong>{badge}</strong>
        </text>
        <text fg={p.textBright}>{promptPreview}</text>
        <text fg={p.textMuted}>{`tick ${loop.tick}/${loop.maxTicks}`}</text>
      </box>
      <box flexDirection="row" gap={1} alignItems="center">
        <text fg={p.textMuted}>{truncateInline(loop.lastOutcome, 26)}</text>
        {onStop ? (
          <text fg={p.error} onMouseDown={onStop}>
            [stop]
          </text>
        ) : null}
      </box>
    </box>
  );
}
