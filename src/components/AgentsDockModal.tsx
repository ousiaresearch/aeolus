import { useKeyboard } from "@opentui/react";
import { useState } from "react";
import type {
  ScheduledAutomation,
  SubagentActivity,
  WorkspaceTabSnapshot,
} from "../store/orchestration.js";
import type { BackgroundJob } from "../store/workflows.js";
import { sharedWorktreeSwarm, type WorktreeWorkerRecord } from "../store/worktreeSwarm.js";
import type { AgyTheme } from "../themes/types.js";
import { ModalFrame } from "../ui/ModalFrame.js";

export interface AgentsDockModalProps {
  theme: AgyTheme;
  terminalWidth: number;
  workspaceTabs: WorkspaceTabSnapshot[];
  activeWorkspaceTabId: string;
  subagents: SubagentActivity[];
  backgroundJobs: BackgroundJob[];
  schedules: ScheduledAutomation[];
  swarmWorkers?: WorktreeWorkerRecord[];
  onSwitchWorkspaceTab: (tabId: string) => void;
  onKillBgJob: (jobId: string) => void;
  onRunScheduleNow: (job: ScheduledAutomation) => void;
  onToggleSchedule: (jobId: string) => void;
  onStopAllFanOut: () => void;
  onClose: () => void;
}

export function AgentsDockModal({
  theme,
  terminalWidth,
  workspaceTabs,
  activeWorkspaceTabId,
  subagents,
  backgroundJobs,
  schedules,
  swarmWorkers,
  onSwitchWorkspaceTab,
  onKillBgJob,
  onRunScheduleNow,
  onToggleSchedule,
  onStopAllFanOut,
  onClose,
}: AgentsDockModalProps) {
  const p = theme.palette;
  const [section, setSection] = useState<"agents" | "tabs" | "schedules">("agents");
  const [selectedIdx, setSelectedIdx] = useState(0);

  const workers = swarmWorkers ?? sharedWorktreeSwarm.listWorkers();
  const runningJobs = backgroundJobs.filter((j) => j.status === "running");
  const runningSubagents =
    subagents.filter((s) => s.status === "running").length +
    workers.filter((w) => w.status === "running").length;

  const activeListLen =
    section === "tabs"
      ? workspaceTabs.length
      : section === "schedules"
        ? schedules.length
        : backgroundJobs.length + subagents.length + workers.length;

  useKeyboard((key) => {
    if (key.name === "escape" || key.name === "q") {
      onClose();
      return;
    }
    if (key.name === "tab") {
      setSection((s) => (s === "agents" ? "tabs" : s === "tabs" ? "schedules" : "agents"));
      setSelectedIdx(0);
      return;
    }
    if (key.name === "down" || key.name === "j") {
      setSelectedIdx((i) => Math.min(Math.max(0, activeListLen - 1), i + 1));
      return;
    }
    if (key.name === "up" || key.name === "k") {
      setSelectedIdx((i) => Math.max(0, i - 1));
      return;
    }
    if (key.name === "x" || (key.shift && key.name === "x")) {
      sharedWorktreeSwarm.stopAll();
      onStopAllFanOut();
      return;
    }
    if (key.name === "return") {
      if (section === "tabs" && workspaceTabs[selectedIdx]) {
        onSwitchWorkspaceTab(workspaceTabs[selectedIdx]!.id);
        onClose();
      } else if (section === "schedules" && schedules[selectedIdx]) {
        onRunScheduleNow(schedules[selectedIdx]!);
      } else if (section === "agents" && selectedIdx < backgroundJobs.length) {
        const job = backgroundJobs[selectedIdx];
        if (job && job.status === "running") onKillBgJob(job.id);
      }
      return;
    }
    if (key.name === "space" && section === "schedules" && schedules[selectedIdx]) {
      onToggleSchedule(schedules[selectedIdx]!.id);
    }
  });

  const modalWidth = Math.min(Math.max(70, terminalWidth - 8), 104);

  return (
    <ModalFrame
      theme={theme}
      title=" Live Agents, Workspaces & Automations Dock "
      bottomTitle=" Tab section · ↑↓ move · Enter act · Space toggle · x STOP ALL · Esc close "
      width={modalWidth}
      maxHeight="85%"
      onClose={onClose}
    >
      <box flexDirection="row" justifyContent="space-between" flexShrink={0} height={1}>
        <box flexDirection="row" gap={1}>
          {(["agents", "tabs", "schedules"] as const).map((sec) => {
            const active = section === sec;
            const label =
              sec === "agents"
                ? ` AGENTS & BG (${runningSubagents + runningJobs.length}) `
                : sec === "tabs"
                  ? ` WORKSPACE TABS (${workspaceTabs.length}) `
                  : ` SCHEDULES (${schedules.length}) `;
            return (
              <text
                key={sec}
                fg={active ? p.bg : p.textMuted}
                bg={active ? p.accent : p.bgPanel}
                onMouseDown={() => {
                  setSection(sec);
                  setSelectedIdx(0);
                }}
              >
                {label}
              </text>
            );
          })}
        </box>
        <text fg={p.error} onMouseDown={onStopAllFanOut}>
          <strong>[x Stop-All Fan-Out]</strong>
        </text>
      </box>

      <scrollbox flexGrow={1} flexShrink={1} minHeight={8}>
        {section === "agents" ? (
          <box flexDirection="column" gap={1}>
            <text fg={p.secondary}>
              <strong>{`Background Processes (${backgroundJobs.length})`}</strong>
            </text>
            {backgroundJobs.length === 0 ? (
              <text fg={p.textMuted}>No background jobs. Launch one with /bg &lt;cmd&gt;.</text>
            ) : (
              backgroundJobs.map((job, idx) => {
                const active = idx === selectedIdx;
                const col =
                  job.status === "running"
                    ? p.accent
                    : job.status === "done"
                      ? p.success
                      : p.error;
                return (
                  <box
                    key={job.id}
                    flexDirection="column"
                    paddingLeft={1}
                    backgroundColor={active ? p.bgElement : undefined}
                  >
                    <text fg={col}>
                      {`${active ? "▸ " : "  "}[${job.status}] ${job.id} (pid:${job.pid ?? "-"}) — ${job.command}`}
                    </text>
                    {job.tailLines.length > 0 ? (
                      <text fg={p.textMuted}>{`    ${job.tailLines[job.tailLines.length - 1]?.slice(0, modalWidth - 10) ?? ""}`}</text>
                    ) : null}
                  </box>
                );
              })
            )}

            <text fg={p.secondary}>
              <strong>{`Subagents & Ephemeral Forks (${subagents.length})`}</strong>
            </text>
            {subagents.length === 0 ? (
              <text fg={p.textMuted}>No subagent forks recorded this session (/btw, /refine, /review).</text>
            ) : (
              subagents.slice(-10).map((sub, idx) => {
                const active = idx + backgroundJobs.length === selectedIdx;
                const col =
                  sub.status === "running"
                    ? p.warning
                    : sub.status === "completed"
                      ? p.success
                      : p.error;
                return (
                  <box
                    key={sub.id}
                    flexDirection="row"
                    justifyContent="space-between"
                    paddingLeft={1}
                    backgroundColor={active ? p.bgElement : undefined}
                  >
                    <text fg={col}>
                      {`${active ? "▸ " : "  "}[${sub.kind}:${sub.status}] ${sub.label.slice(0, 48)}`}
                    </text>
                    <text fg={p.textMuted}>{sub.summary?.slice(0, 26) ?? ""}</text>
                  </box>
                );
              })
            )}
            <text fg={p.secondary}>
              <strong>{`Worktree Swarm Workers (/batch · ${workers.length})`}</strong>
            </text>
            {workers.length === 0 ? (
              <text fg={p.textMuted}>No parallel worktree workers yet. Run /batch task1 | task2 or /batch --from-kanban.</text>
            ) : (
              workers.slice(0, 10).map((w, idx) => {
                const active = idx + backgroundJobs.length + subagents.length === selectedIdx;
                const col =
                  w.status === "running"
                    ? p.accent
                    : w.status === "done"
                      ? p.success
                      : w.status === "queued"
                        ? p.info
                        : p.error;
                const prefix = w.parentId ? "  └─ " : "├─ ";
                const lastLine = w.outputLines[w.outputLines.length - 1] ?? w.diffSummary ?? "";
                return (
                  <box
                    key={w.id}
                    flexDirection="column"
                    paddingLeft={1}
                    backgroundColor={active ? p.bgElement : undefined}
                  >
                    <text fg={col} wrapMode="none">
                      {`${active ? "▸ " : "  "}${prefix}[${w.status}] ${w.branch} — ${w.task.slice(0, 48)}`}
                    </text>
                    {lastLine ? (
                      <text fg={p.textMuted} wrapMode="none">
                        {`      ${lastLine.slice(0, modalWidth - 12)}`}
                      </text>
                    ) : null}
                  </box>
                );
              })
            )}
          </box>
        ) : section === "tabs" ? (
          <box flexDirection="column" gap={1}>
            {workspaceTabs.map((tab, idx) => {
              const active = idx === selectedIdx;
              const current = tab.id === activeWorkspaceTabId;
              return (
                <box
                  key={tab.id}
                  flexDirection="row"
                  justifyContent="space-between"
                  paddingLeft={1}
                  paddingRight={1}
                  backgroundColor={active ? p.bgElement : undefined}
                  onMouseDown={() => {
                    onSwitchWorkspaceTab(tab.id);
                    onClose();
                  }}
                >
                  <text fg={current ? p.accent : p.textBright}>
                    <strong>{`${current ? "●" : "○"} ${tab.label}`}</strong>
                    {`  (${tab.cwd})`}
                  </text>
                  <text fg={p.textMuted}>{`${tab.messages.length} msgs · ${tab.currentModeId}`}</text>
                </box>
              );
            })}
            <text fg={p.textMuted}>Use /tab new [path] to open an isolated workspace tab (--process-per-session).</text>
          </box>
        ) : (
          <box flexDirection="column" gap={1}>
            {schedules.length === 0 ? (
              <text fg={p.textMuted}>No scheduled automations. Add one via /schedule add "*/30 * * * *" &lt;prompt&gt;.</text>
            ) : (
              schedules.map((job, idx) => {
                const active = idx === selectedIdx;
                return (
                  <box
                    key={job.id}
                    flexDirection="column"
                    paddingLeft={1}
                    backgroundColor={active ? p.bgElement : undefined}
                  >
                    <box flexDirection="row" justifyContent="space-between">
                      <text fg={job.enabled ? p.accent : p.textMuted}>
                        <strong>{`${active ? "▸ " : "  "}[${job.enabled ? "ON" : "OFF"}] ${job.name} (${job.cron})`}</strong>
                      </text>
                      <text fg={job.lastStatus === "ok" ? p.success : job.lastStatus === "error" ? p.error : p.textMuted}>
                        {job.lastStatus}
                      </text>
                    </box>
                    <text fg={p.text}>{`    ${job.prompt.slice(0, modalWidth - 12)}`}</text>
                  </box>
                );
              })
            )}
          </box>
        )}
      </scrollbox>
    </ModalFrame>
  );
}
