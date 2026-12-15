import { useKeyboard } from "@opentui/react";
import { useMemo, useState } from "react";
import { BUILTIN_STARTER_PACKS } from "../store/builtinPacks.js";
import {
  listFleetProfiles,
  setFleetAgentPaused,
  spawnFleetAgent,
  type FleetAgentSummary,
} from "../store/fleet.js";
import { readFleetRelayAudit, type FleetRelayRecord } from "../store/fleetRelay.js";
import {
  formatPackSecurityCard,
  installSpecialistPack,
  listInstalledPacks,
  loadSpecialistPackSource,
  scanSpecialistPack,
  type SpecialistPackManifest,
} from "../store/packs.js";
import type { AgyTheme } from "../themes/types.js";
import { ModalFrame } from "../ui/ModalFrame.js";
import type { ToastLevel } from "../ui/ToastHost.js";

export type FleetPacksTab = "fleet" | "packs" | "relays";

export interface FleetPacksModalProps {
  theme: AgyTheme;
  terminalWidth: number;
  cwd: string;
  initialTab?: FleetPacksTab;
  showToast: (text: string, level?: ToastLevel) => void;
  onPushNotice: (text: string) => void;
  onInsertPromptDraft?: (draft: string) => void;
  onClose: () => void;
}

interface PackRowItem {
  manifest: SpecialistPackManifest;
  installed: boolean;
  builtin: boolean;
}

export function FleetPacksModal({
  theme,
  terminalWidth,
  cwd,
  initialTab = "fleet",
  showToast,
  onPushNotice,
  onInsertPromptDraft,
  onClose,
}: FleetPacksModalProps) {
  const p = theme.palette;
  const [tab, setTab] = useState<FleetPacksTab>(initialTab);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [refreshTick, setRefreshTick] = useState(0);

  const profiles: FleetAgentSummary[] = useMemo(
    () => listFleetProfiles({ cwd }),
    [cwd, refreshTick],
  );

  const packs: PackRowItem[] = useMemo(() => {
    const installed = listInstalledPacks();
    const installedIds = new Set(installed.map((i) => i.manifest.id));
    const builtinIds = new Set(BUILTIN_STARTER_PACKS.map((b) => b.id));
    const rows: PackRowItem[] = BUILTIN_STARTER_PACKS.map((m) => ({
      manifest: m,
      installed: installedIds.has(m.id),
      builtin: true,
    }));
    for (const item of installed) {
      if (!builtinIds.has(item.manifest.id)) {
        rows.push({ manifest: item.manifest, installed: true, builtin: false });
      }
    }
    return rows;
  }, [refreshTick]);

  const relays: FleetRelayRecord[] = useMemo(
    () => readFleetRelayAudit(undefined, 20),
    [refreshTick],
  );

  const activeLen =
    tab === "fleet" ? profiles.length : tab === "packs" ? packs.length : relays.length;
  const clampedIdx = activeLen > 0 ? Math.min(selectedIdx, activeLen - 1) : 0;

  const inspectSelectedPack = (item: PackRowItem) => {
    void loadSpecialistPackSource(item.manifest.id, { cwd }).then((loaded) => {
      if (!loaded.ok) {
        showToast(loaded.error, "warning");
        return;
      }
      const report = scanSpecialistPack(loaded.loaded.manifest, { cwd });
      onPushNotice(formatPackSecurityCard(loaded.loaded, report));
      showToast(`Inspected ${item.manifest.id} (${report.verdict.toUpperCase()})`, "info");
      onClose();
    });
  };

  const installSelectedPack = (item: PackRowItem) => {
    void installSpecialistPack(item.manifest.id, { cwd, force: item.installed }).then((res) => {
      showToast(res.ok ? `Installed pack ${item.manifest.id}` : res.message, res.ok ? "success" : "warning");
      if (res.ok) setRefreshTick((t) => t + 1);
    });
  };

  const spawnSelectedPack = (item: PackRowItem) => {
    const suggested = item.manifest.agent.defaults?.suggestedProfile ?? item.manifest.id;
    showToast(`Spawning ${suggested} from ${item.manifest.id}…`, "info");
    void spawnFleetAgent({
      agentType: "",
      name: suggested,
      packSource: item.manifest.id,
      cwd,
    }).then((res) => {
      onPushNotice(res.message);
      showToast(res.ok ? `Spawned ${res.profile}` : res.message, res.ok ? "success" : "warning");
      setRefreshTick((t) => t + 1);
    });
  };

  useKeyboard((key) => {
    if (key.name === "escape" || key.name === "q") {
      onClose();
      return;
    }
    if (key.name === "tab" || key.name === "left" || key.name === "right") {
      const order: FleetPacksTab[] = ["fleet", "packs", "relays"];
      const dir = key.name === "left" ? -1 : 1;
      const next = order[(order.indexOf(tab) + dir + order.length) % order.length]!;
      setTab(next);
      setSelectedIdx(0);
      return;
    }
    if (key.name === "down" || key.name === "j") {
      if (activeLen > 0) setSelectedIdx((i) => Math.min(activeLen - 1, i + 1));
      return;
    }
    if (key.name === "up" || key.name === "k") {
      if (activeLen > 0) setSelectedIdx((i) => Math.max(0, i - 1));
      return;
    }
    if (key.name === "r") {
      setRefreshTick((t) => t + 1);
      showToast("Refreshed fleet & packs", "info");
      return;
    }

    if (tab === "fleet" && profiles[clampedIdx]) {
      const prof = profiles[clampedIdx]!;
      if (key.name === "p") {
        const res = setFleetAgentPaused(prof.profile, !prof.estopActive);
        showToast(res.message, res.ok ? "success" : "warning");
        setRefreshTick((t) => t + 1);
        return;
      }
      if (key.name === "return" || key.name === "a") {
        if (onInsertPromptDraft) {
          onInsertPromptDraft(`/fleet ask ${prof.profile} `);
          showToast(`Drafted /fleet ask ${prof.profile}`, "info");
          onClose();
        }
        return;
      }
    }

    if (tab === "packs" && packs[clampedIdx]) {
      const item = packs[clampedIdx]!;
      if (key.name === "return") {
        inspectSelectedPack(item);
        return;
      }
      if (key.name === "i") {
        installSelectedPack(item);
        return;
      }
      if (key.name === "s") {
        spawnSelectedPack(item);
        return;
      }
    }
  });

  const modalWidth = Math.min(Math.max(72, terminalWidth - 8), 108);
  const bottomHelp =
    tab === "fleet"
      ? " Tab switch · ↑↓ move · Enter/a ask · p pause/unpause · r refresh · Esc close "
      : tab === "packs"
        ? " Tab switch · ↑↓ move · Enter inspect · i install · s spawn · Esc close "
        : " Tab switch · ↑↓ scroll · r refresh · Esc close ";

  return (
    <ModalFrame
      theme={theme}
      width={modalWidth}
      maxHeight="85%"
      title=" 🛰 Fleet & Specialist Packs "
      bottomTitle={bottomHelp}
      onClose={onClose}
    >
      {/* Tab bar */}
      <box flexDirection="row" gap={2} paddingBottom={1}>
        {(
          [
            { id: "fleet", label: `🛰 Fleet (${profiles.length})` },
            { id: "packs", label: `📦 Packs (${packs.length})` },
            { id: "relays", label: `🔗 Relays (${relays.length})` },
          ] as const
        ).map((t) => {
          const active = tab === t.id;
          return (
            <box
              key={t.id}
              onMouseDown={() => {
                setTab(t.id);
                setSelectedIdx(0);
              }}
              paddingLeft={1}
              paddingRight={1}
              backgroundColor={active ? p.accent : p.bgPanel}
            >
              <text fg={active ? p.bg : p.textMuted}>
                {active ? <strong>{t.label}</strong> : t.label}
              </text>
            </box>
          );
        })}
      </box>

      {/* Body */}
      <scrollbox flexGrow={1} flexShrink={1} minHeight={10}>
        {tab === "fleet" && (
          <box flexDirection="column" gap={1}>
            {profiles.length === 0 ? (
              <text fg={p.textMuted}>No Aeolus profiles found. Run `aeolus spawn &lt;type&gt; [name]` or press Tab → Packs.</text>
            ) : (
              profiles.map((prof, idx) => {
                const selected = idx === clampedIdx;
                const dot = prof.estopActive ? "⏸" : prof.daemonAlive ? "●" : "○";
                const dotColor = prof.estopActive
                  ? p.warning
                  : prof.daemonAlive
                    ? p.success
                    : p.textMuted;
                const title = prof.identityName
                  ? `${prof.identitySigil ? `${prof.identitySigil} ` : ""}${prof.identityName} (${prof.profile})`
                  : prof.profile;
                const statusStr = prof.estopActive
                  ? "PAUSED"
                  : prof.daemonAlive
                    ? `LIVE pid:${prof.daemonPid ?? "?"}`
                    : "IDLE";
                return (
                  <box
                    key={prof.profile}
                    flexDirection="column"
                    paddingLeft={1}
                    paddingRight={1}
                    backgroundColor={selected ? p.bgPanel : undefined}
                    onMouseDown={() => setSelectedIdx(idx)}
                  >
                    <text>
                      <span fg={dotColor}>{dot} </span>
                      <span fg={selected ? p.accent : p.text}>
                        <strong>{title}</strong>
                      </span>
                      <span fg={p.textMuted}>
                        {` — ${prof.agentTypeIcon} ${prof.agentType} · ${statusStr} · :${prof.webPort}`}
                      </span>
                    </text>
                    <text fg={p.textMuted}>
                      {`   ${prof.telegramConfigured ? `TG:${prof.telegramBotUsername ? `@${prof.telegramBotUsername}` : "set"}` : "TG:off"} · presence:${prof.presenceEnabled ? "on" : "off"} · threads:${prof.openThreadCount}${prof.isCurrentProfile ? " · [active]" : ""}`}
                    </text>
                  </box>
                );
              })
            )}
          </box>
        )}

        {tab === "packs" && (
          <box flexDirection="column" gap={1}>
            {packs.map((item, idx) => {
              const selected = idx === clampedIdx;
              const m = item.manifest;
              const extraFile = m.agent.coreFiles
                .map((f) => f.name)
                .find((n) => !["IDENTITY.md", "SOUL.md", "USER.md", "MEMORY.md"].includes(n));
              const toolsLabel =
                m.recommendedTools && m.recommendedTools.length > 0
                  ? `tools: ${m.recommendedTools.join(", ")}`
                  : "zero-key";
              return (
                <box
                  key={m.id}
                  flexDirection="column"
                  paddingLeft={1}
                  paddingRight={1}
                  backgroundColor={selected ? p.bgPanel : undefined}
                  onMouseDown={() => setSelectedIdx(idx)}
                >
                  <text>
                    <span fg={selected ? p.accent : p.text}>
                      <strong>{`${m.icon} ${m.name}`}</strong>
                    </span>
                    <span fg={p.textMuted}>
                      {` (${m.id} v${m.version})${item.installed ? " ✓ installed" : ""} · ${extraFile ?? "core"} · ${toolsLabel}`}
                    </span>
                  </text>
                  <text fg={p.textMuted}>{`   ${m.tagline}`}</text>
                </box>
              );
            })}
          </box>
        )}

        {tab === "relays" && (
          <box flexDirection="column" gap={1}>
            {relays.length === 0 ? (
              <text fg={p.textMuted}>
                No inter-agent relays recorded yet. Use `/fleet ask &lt;profile&gt; &lt;task&gt;` or `aeolus_fleet_ask`.
              </text>
            ) : (
              relays.map((r, idx) => {
                const selected = idx === clampedIdx;
                const badge = r.status === "ok" ? "✅" : r.status === "blocked" ? "🛑" : "⚠";
                const dur = r.durationMs >= 1000 ? `${(r.durationMs / 1000).toFixed(1)}s` : `${r.durationMs}ms`;
                return (
                  <box
                    key={r.id}
                    flexDirection="column"
                    paddingLeft={1}
                    paddingRight={1}
                    backgroundColor={selected ? p.bgPanel : undefined}
                    onMouseDown={() => setSelectedIdx(idx)}
                  >
                    <text>
                      <span fg={selected ? p.accent : p.text}>
                        <strong>{`${badge} ${r.from} → ${r.to}`}</strong>
                      </span>
                      <span fg={p.textMuted}>
                        {` (${r.id} · hop ${r.hop}/${r.maxHops} · ${dur})`}
                      </span>
                    </text>
                    <text fg={p.textMuted}>{`   Task: ${r.taskPreview}`}</text>
                    {r.error ? (
                      <text fg={p.error}>{`   Error: ${r.error}`}</text>
                    ) : r.replyPreview ? (
                      <text fg={p.textMuted}>{`   Reply: ${r.replyPreview}`}</text>
                    ) : null}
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
