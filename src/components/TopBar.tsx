import { COCKPIT_TABS, type AppState, type CockpitTab } from "../store/appStore.js";
import type { AgyTheme } from "../themes/types.js";
import { truncate } from "../utils/format.js";

interface TopBarProps {
  state: AppState;
  theme: AgyTheme;
  width: number;
  onSelectTab: (tab: CockpitTab) => void;
  onOpenModelPicker?: () => void;
  onCycleMode?: () => void;
}

export function TopBar({
  state,
  theme,
  width,
  onSelectTab,
  onOpenModelPicker,
  onCycleMode,
}: TopBarProps) {
  const p = theme.palette;
  const activeModel =
    state.models.find((m) => m.modelId === state.currentModelId)?.name ??
    (state.currentModelId || "connecting...");
  const showMeta = width >= 96;
  const showGitAndTitle = width >= 122;
  const compactTabs = width < 90;

  const isBusy =
    state.activity === "thinking" ||
    state.activity === "working" ||
    state.activity === "tool_use";
  const ctxPct = Math.min(
    100,
    (state.contextUsage.used / Math.max(1, state.contextUsage.size)) * 100,
  );
  const ctxWarn =
    ctxPct >= 80 || state.contextUsage.used >= state.tokenGuard.softContextPinTokens;
  const ctxCrit =
    ctxPct >= 92 || state.contextUsage.used >= state.tokenGuard.hardContextPinTokens;

  return (
    <box
      flexDirection="row"
      justifyContent="space-between"
      alignItems="center"
      height={2}
      flexShrink={0}
      width="100%"
      backgroundColor={p.bgPanel}
      border={["bottom"]}
      borderStyle="single"
      borderColor={p.borderMuted}
      paddingLeft={1}
      paddingRight={1}
    >
      <box flexDirection="row" gap={1} alignItems="center" flexShrink={0}>
        {/* Periodic-table Atomic Element Tile */}
        <box backgroundColor={p.primary} paddingLeft={1} paddingRight={1} flexShrink={0}>
          <text wrapMode="none">
            <span fg={p.bg}>
              <strong>{theme.elementBadge}</strong>
            </span>
          </text>
        </box>
        <text wrapMode="none">
          <span fg={p.textBright}>
            <strong>ANTIGRAVITY</strong>
          </span>
        </text>
        <text wrapMode="none">
          <span fg={p.borderMuted}>│</span>
        </text>

        <box flexDirection="row" gap={0} flexShrink={0}>
          {COCKPIT_TABS.map((t) => {
            const active = state.activeTab === t.id;
            const label = compactTabs ? `${t.key}:${t.icon}` : `${t.key} ${t.label}`;
            let badgeDot = "";
            let badgeColor = p.primary;
            if (t.id === "chat" && state.pendingPermission) {
              badgeDot = " ▲";
              badgeColor = p.warning;
            } else if (t.id === "chat" && isBusy && !active) {
              badgeDot = " ●";
              badgeColor = p.accent;
            } else if (t.id === "context" && ctxCrit) {
              badgeDot = " ●";
              badgeColor = p.error;
            } else if (t.id === "context" && ctxWarn) {
              badgeDot = " ●";
              badgeColor = p.warning;
            }

            return (
              <box
                key={t.id}
                flexShrink={0}
                backgroundColor={active ? p.bgElevated : p.bgPanel}
                paddingLeft={1}
                paddingRight={1}
                onMouseDown={() => onSelectTab(t.id)}
              >
                <text wrapMode="none">
                  {active ? <span fg={p.primary}>▸ </span> : null}
                  <span fg={active ? p.primary : p.textMuted}>
                    {active ? <strong>{label}</strong> : label}
                  </span>
                  {badgeDot ? <span fg={badgeColor}>{badgeDot}</span> : null}
                </text>
              </box>
            );
          })}
        </box>
      </box>

      {showMeta && (
        <box flexDirection="row" gap={1} alignItems="center" flexShrink={0}>
          {state.workspaceTabs.length > 1 ? (
            <text wrapMode="none">
              <span fg={p.accent}>{`⧉ ${state.workspaceTabs.findIndex((t) => t.id === state.activeWorkspaceTabId) + 1}/${state.workspaceTabs.length}`}</span>
            </text>
          ) : null}
          {showGitAndTitle && state.sessionTitle ? (
            <text wrapMode="none">
              <span fg={p.textMuted}>{truncate(state.sessionTitle, 18)}</span>
            </text>
          ) : null}
          {showGitAndTitle && state.gitBranch ? (
            <text wrapMode="none">
              <span fg={p.secondary}>{`⎇ ${truncate(state.gitBranch, 12)}`}</span>
            </text>
          ) : null}
          <box
            flexShrink={0}
            onMouseDown={() => {
              if (onOpenModelPicker) onOpenModelPicker();
            }}
          >
            <text wrapMode="none">
              <span fg={p.textBright}>{truncate(activeModel, width >= 122 ? 22 : 16)}</span>
            </text>
          </box>
          <text wrapMode="none">
            <span fg={p.borderMuted}>│</span>
          </text>
          <box
            flexShrink={0}
            onMouseDown={() => {
              if (onCycleMode) onCycleMode();
            }}
          >
            <text wrapMode="none">
              <span
                fg={
                  state.currentModeId === "auto"
                    ? p.success
                    : state.currentModeId === "plan"
                      ? p.info
                      : p.warning
                }
              >
                {state.currentModeId || "default"}
              </span>
            </text>
          </box>
        </box>
      )}
    </box>
  );
}
