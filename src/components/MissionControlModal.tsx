import { useKeyboard } from "@opentui/react";
import { useMemo, useState } from "react";
import { getRecallStats, syncRecallSources } from "../store/deepRecall.js";
import { loadFlows, toggleFlow } from "../store/flows.js";
import { buildJournalBriefingSummary } from "../store/journal.js";
import {
  cancelMission,
  listMissions,
  mergeMissionWorktree,
  pauseMission,
  resumeMission,
} from "../store/missions.js";
import { loadPeopleStore } from "../store/people.js";
import { loadProjects } from "../store/projects.js";
import { loadQuotaAutopilotConfig } from "../store/quotaAutopilot.js";
import { listReminders } from "../store/reminders.js";
import type { AgyTheme } from "../themes/types.js";
import { ModalFrame } from "../ui/ModalFrame.js";
import type { ToastLevel } from "../ui/ToastHost.js";

export type MissionControlTab = "overview" | "missions" | "vault" | "flows" | "projects";

export interface MissionControlModalProps {
  theme: AgyTheme;
  terminalWidth: number;
  cwd: string;
  initialTab?: MissionControlTab;
  showToast: (text: string, level?: ToastLevel) => void;
  onPushNotice: (text: string) => void;
  onClose: () => void;
}

const TABS: Array<{ id: MissionControlTab; label: string }> = [
  { id: "overview", label: "1 Overview" },
  { id: "missions", label: "2 Missions" },
  { id: "vault", label: "3 Recall & Journal" },
  { id: "flows", label: "4 Flows & Quota" },
  { id: "projects", label: "5 Projects & People" },
];

export function MissionControlModal({
  theme,
  terminalWidth,
  cwd,
  initialTab = "overview",
  showToast,
  onPushNotice,
  onClose,
}: MissionControlModalProps) {
  const p = theme.palette;
  const [tab, setTab] = useState<MissionControlTab>(initialTab);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [refreshTick, setRefreshTick] = useState(0);

  const data = useMemo(() => {
    void refreshTick;
    return {
      missions: listMissions(),
      reminders: listReminders(),
      recall: getRecallStats(),
      journal: buildJournalBriefingSummary(),
      flows: loadFlows(),
      autopilot: loadQuotaAutopilotConfig(),
      projects: loadProjects(),
      people: loadPeopleStore(),
    };
  }, [refreshTick]);

  useKeyboard((key) => {
    if (key.name === "escape" || key.name === "q") {
      onClose();
      return;
    }
    if (key.name === "1") { setTab("overview"); setSelectedIdx(0); return; }
    if (key.name === "2") { setTab("missions"); setSelectedIdx(0); return; }
    if (key.name === "3") { setTab("vault"); setSelectedIdx(0); return; }
    if (key.name === "4") { setTab("flows"); setSelectedIdx(0); return; }
    if (key.name === "5") { setTab("projects"); setSelectedIdx(0); return; }
    if (key.name === "tab") {
      const idx = TABS.findIndex((t) => t.id === tab);
      setTab(TABS[(idx + 1) % TABS.length]!.id);
      setSelectedIdx(0);
      return;
    }
    if (key.name === "up" || key.name === "k") {
      setSelectedIdx((i) => Math.max(0, i - 1));
      return;
    }
    if (key.name === "down" || key.name === "j") {
      setSelectedIdx((i) => i + 1);
      return;
    }
    if (key.name === "s" && tab === "vault") {
      const r = syncRecallSources({ cwd });
      showToast(`Deep Recall synced: ${r.indexed} indexed (${r.totalItems} total)`, "success");
      setRefreshTick((t) => t + 1);
      return;
    }
    if (tab === "missions" && data.missions.length > 0) {
      const target = data.missions[Math.min(selectedIdx, data.missions.length - 1)]!;
      if (key.name === "p") {
        const res = pauseMission(target.id);
        showToast(res.ok ? `Paused ${target.id}` : res.error, res.ok ? "info" : "warning");
        setRefreshTick((t) => t + 1);
      } else if (key.name === "r") {
        const res = resumeMission(target.id);
        showToast(res.ok ? `Resumed ${target.id}` : res.error, res.ok ? "success" : "warning");
        setRefreshTick((t) => t + 1);
      } else if (key.name === "m" && target.worktreePath) {
        const res = mergeMissionWorktree(target.id);
        onPushNotice(res.ok ? res.message : `⚠ ${res.error}`);
        showToast(res.ok ? "Worktree merged" : "Merge failed", res.ok ? "success" : "error");
        setRefreshTick((t) => t + 1);
      } else if (key.name === "x") {
        const res = cancelMission(target.id);
        showToast(res.ok ? `Cancelled ${target.id}` : res.error, res.ok ? "warning" : "error");
        setRefreshTick((t) => t + 1);
      }
    }
    if (tab === "flows" && data.flows.length > 0 && (key.name === "t" || key.name === "return")) {
      const target = data.flows[Math.min(selectedIdx, data.flows.length - 1)]!;
      const res = toggleFlow(target.id);
      if (res.ok) {
        showToast(`Flow ${res.flow.name}: ${res.flow.enabled ? "ON" : "OFF"}`, "info");
        setRefreshTick((t) => t + 1);
      }
    }
  });

  const activeMissions = data.missions.filter((m) => m.status === "active" || m.status === "waiting_input");
  const openCommitments = data.people.commitments.filter((c) => c.status === "open");

  return (
    <ModalFrame
      theme={theme}
      title="☀ Aeolus Mission Control (/hub)"
      bottomTitle="1-5/Tab switch · j/k select · Esc close"
      width={Math.min(96, Math.max(60, terminalWidth - 6))}
      onClose={onClose}
    >
      <box style={{ flexDirection: "row", gap: 2, marginBottom: 1 }}>
        {TABS.map((t) => (
          <text
            key={t.id}
            fg={tab === t.id ? p.primary : p.textMuted}
          >
            {tab === t.id ? `[${t.label}]` : t.label}
          </text>
        ))}
      </box>

      {tab === "overview" && (
        <box style={{ flexDirection: "column", gap: 1 }}>
          <text fg={p.textBright}>
            {`🚀 Active Missions: ${activeMissions.length} / ${data.missions.length} total`}
          </text>
          <text fg={p.text}>
            {`⏰ Active Reminders: ${data.reminders.length}   ·   ⚡ Flows: ${data.flows.filter((f) => f.enabled).length}/${data.flows.length} enabled`}
          </text>
          <text fg={p.text}>
            {`🧠 Deep Recall: ${data.recall.totalItems} items (${data.recall.totalChunks} chunks) · auto=${data.recall.config.autoInject ? "ON" : "OFF"}`}
          </text>
          <text fg={p.text}>
            {`📓 Journal: ${data.journal?.entriesToday ?? 0} today · ${data.journal?.entriesLast7d ?? 0}/7d   ·   👥 Open Commitments: ${openCommitments.length}`}
          </text>
          <text fg={p.secondary}>
            {`🔋 Quota Autopilot: ${data.autopilot.enabled ? "ON" : "OFF"} · reserve floor ${data.autopilot.reserveFloorPct}% · warn ${data.autopilot.warnThresholdPct}%`}
          </text>
          <text fg={p.textMuted}>
            {`📁 Bookmarked Projects: ${data.projects.length} · cwd: ${cwd}`}
          </text>
        </box>
      )}

      {tab === "missions" && (
        <box style={{ flexDirection: "column", gap: 1 }}>
          <text fg={p.textMuted}>Keys: [p] Pause · [r] Resume · [m] Merge worktree · [x] Cancel</text>
          {data.missions.length === 0 ? (
            <text fg={p.textMuted}>No missions yet. Start one with /mission start &lt;goal&gt; [--worktree]</text>
          ) : (
            data.missions.slice(0, 10).map((m, idx) => (
              <text key={m.id} fg={idx === selectedIdx ? p.primary : p.text}>
                {`${idx === selectedIdx ? "▸ " : "  "}[${m.id}] ${m.status} (${m.currentStep}/${m.maxSteps}) ${m.title}${m.worktreeBranch ? ` 🌿${m.worktreeBranch}` : ""}`}
              </text>
            ))
          )}
        </box>
      )}

      {tab === "vault" && (
        <box style={{ flexDirection: "column", gap: 1 }}>
          <text fg={p.textMuted}>Keys: [s] Sync Deep Recall vault now</text>
          <text fg={p.textBright}>
            {`🧠 Recall DB: ${data.recall.totalItems} items · ${data.recall.totalChunks} chunks`}
          </text>
          <text fg={p.text}>
            {`📓 Journal: ${data.journal?.entriesToday ?? 0} today · ${data.journal?.entriesLast7d ?? 0} in last 7 days`}
          </text>
          {data.journal?.topStreaks.map((h) => (
            <text key={h.name} fg={h.doneToday ? p.success : p.text}>
              {`  ${h.doneToday ? "✅" : "○"} ${h.name} — ${h.streak}d streak`}
            </text>
          ))}
        </box>
      )}

      {tab === "flows" && (
        <box style={{ flexDirection: "column", gap: 1 }}>
          <text fg={p.textMuted}>Keys: [t/Enter] Toggle selected flow</text>
          <text fg={p.secondary}>
            {`🔋 Quota Autopilot: ${data.autopilot.enabled ? "ON" : "OFF"} · floor=${data.autopilot.reserveFloorPct}% · autoPivot=${data.autopilot.autoPivotOnFloor ? "ON" : "OFF"}`}
          </text>
          {data.flows.length === 0 ? (
            <text fg={p.textMuted}>No flows yet. Add one with /flow add &lt;name&gt; on watch_fail -&gt; notify ...</text>
          ) : (
            data.flows.slice(0, 10).map((f, idx) => (
              <text key={f.id} fg={idx === selectedIdx ? p.primary : p.text}>
                {`${idx === selectedIdx ? "▸ " : "  "}[${f.id}] ${f.enabled ? "🟢" : "⏸"} ${f.name} · on ${f.trigger} (${f.runCount} runs)`}
              </text>
            ))
          )}
        </box>
      )}

      {tab === "projects" && (
        <box style={{ flexDirection: "column", gap: 1 }}>
          <text fg={p.textBright}>{`📁 Bookmarked Projects (${data.projects.length})`}</text>
          {data.projects.slice(0, 5).map((pr) => (
            <text key={pr.name} fg={p.text}>
              {`  • ${pr.name} → ${pr.path}`}
            </text>
          ))}
          <text fg={p.textBright}>{`👥 Open Commitments (${openCommitments.length})`}</text>
          {openCommitments.slice(0, 5).map((c) => (
            <text key={c.id} fg={p.text}>
              {`  • [${c.id}] ${c.direction === "owed_by_me" ? "→" : "←"} ${c.personName}: ${c.text}`}
            </text>
          ))}
        </box>
      )}
    </ModalFrame>
  );
}
