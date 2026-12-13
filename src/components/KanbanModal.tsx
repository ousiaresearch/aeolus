import { useKeyboard } from "@opentui/react";
import { useState } from "react";
import type { KanbanStatus, KanbanTask } from "../store/orchestration.js";
import type { AgyTheme } from "../themes/types.js";
import { ModalFrame } from "../ui/ModalFrame.js";

const NEXT_STATUS: Record<KanbanStatus, KanbanStatus> = {
  todo: "in_progress",
  in_progress: "done",
  done: "todo",
  blocked: "todo",
  failed: "todo",
};

export interface KanbanModalProps {
  theme: AgyTheme;
  terminalWidth: number;
  tasks: KanbanTask[];
  readyIds: Set<string>;
  onCycleStatus: (task: KanbanTask, next: KanbanStatus) => void;
  onDispatchTask: (task: KanbanTask) => void;
  onDeleteTask: (taskId: string) => void;
  onClose: () => void;
}

export function KanbanModal({
  theme,
  terminalWidth,
  tasks,
  readyIds,
  onCycleStatus,
  onDispatchTask,
  onDeleteTask,
  onClose,
}: KanbanModalProps) {
  const p = theme.palette;
  const [selectedIdx, setSelectedIdx] = useState(0);
  const clamped = Math.min(selectedIdx, Math.max(0, tasks.length - 1));
  const selected = tasks[clamped] ?? null;

  useKeyboard((key) => {
    if (key.name === "escape" || key.name === "q") {
      onClose();
      return;
    }
    if (key.name === "down" || key.name === "j") {
      setSelectedIdx((i) => Math.min(Math.max(0, tasks.length - 1), i + 1));
      return;
    }
    if (key.name === "up" || key.name === "k") {
      setSelectedIdx((i) => Math.max(0, i - 1));
      return;
    }
    if (key.name === "space" && selected) {
      onCycleStatus(selected, NEXT_STATUS[selected.status]);
      return;
    }
    if (key.name === "return" && selected) {
      onDispatchTask(selected);
      onClose();
      return;
    }
    if (key.name === "d" && selected) {
      onDeleteTask(selected.id);
    }
  });

  const modalWidth = Math.min(Math.max(70, terminalWidth - 8), 108);
  const readyCount = tasks.filter((t) => readyIds.has(t.id)).length;
  const inProgCount = tasks.filter((t) => t.status === "in_progress").length;
  const doneCount = tasks.filter((t) => t.status === "done").length;

  return (
    <ModalFrame
      theme={theme}
      title=" Durable SQLite Kanban DAG Board "
      bottomTitle=" ↑↓ select · Enter run ready task · Space cycle status · d delete · Esc close "
      width={modalWidth}
      maxHeight="85%"
      onClose={onClose}
    >
      <box flexDirection="row" justifyContent="space-between" flexShrink={0} height={1}>
        <text fg={p.accent}>
          <strong>{`Total: ${tasks.length}  Ready: ${readyCount}  In-Progress: ${inProgCount}  Done: ${doneCount}`}</strong>
        </text>
        <text fg={p.textMuted}>Add via /kanban add &lt;title&gt; · /kanban dep &lt;id&gt; &lt;depId&gt;</text>
      </box>

      <scrollbox flexGrow={1} flexShrink={1} minHeight={8}>
        {tasks.length === 0 ? (
          <text fg={p.textMuted}>
            Kanban DAG is empty. Create a task with `/kanban add "Implement feature X"`.
          </text>
        ) : (
          tasks.map((task, idx) => {
            const active = idx === clamped;
            const isReady = readyIds.has(task.id);
            const badge =
              task.status === "done"
                ? "✓ DONE"
                : task.status === "in_progress"
                  ? "▶ RUN "
                  : task.status === "failed"
                    ? "✕ FAIL"
                    : isReady
                      ? "★ RDY "
                      : "⧖ WAIT";
            const badgeColor =
              task.status === "done"
                ? p.success
                : task.status === "in_progress"
                  ? p.accent
                  : task.status === "failed"
                    ? p.error
                    : isReady
                      ? p.secondary
                      : p.warning;
            const depStr =
              task.dependsOn.length > 0 ? ` ← [${task.dependsOn.join(", ")}]` : "";

            return (
              <box
                key={task.id}
                flexDirection="row"
                justifyContent="space-between"
                paddingLeft={1}
                paddingRight={1}
                backgroundColor={active ? p.bgElement : undefined}
                onMouseDown={() => setSelectedIdx(idx)}
              >
                <box flexDirection="row" gap={1}>
                  <text fg={badgeColor}>
                    <strong>{`${active ? "▸" : " "} ${badge}`}</strong>
                  </text>
                  <text fg={p.textMuted}>{task.id}</text>
                  <text fg={active ? p.accent : p.textBright}>
                    {`${task.title.slice(0, Math.max(20, modalWidth - 42))}${depStr}`}
                  </text>
                </box>
                <text fg={p.textMuted}>{`P${task.priority}`}</text>
              </box>
            );
          })
        )}
      </scrollbox>
    </ModalFrame>
  );
}
