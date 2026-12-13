import { COCKPIT_TABS, type AppState, type CockpitTab } from "../store/appStore.js";
import type { AgyTheme } from "../themes/types.js";
import { truncate } from "../utils/format.js";

interface TopBarProps {
  state: AppState;
  theme: AgyTheme;
  width: number;
  onSelectTab: (tab: CockpitTab) => void;
}

export function TopBar({ state, theme, width, onSelectTab }: TopBarProps) {
  const p = theme.palette;
  const activeModel =
    state.models.find((m) => m.modelId === state.currentModelId)?.name ??
    (state.currentModelId || "connecting...");
  const showMeta = width >= 112;
  const compactTabs = width < 88;

  return (
    <box
      flexDirection="row"
      justifyContent="space-between"
      alignItems="center"
      height={1}
      width="100%"
      backgroundColor={p.bgPanel}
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
                  <span fg={active ? p.primary : p.textMuted}>
                    {active ? <strong>{label}</strong> : label}
                  </span>
                </text>
              </box>
            );
          })}
        </box>
      </box>

      {showMeta && (
        <box flexDirection="row" gap={1} alignItems="center" flexShrink={0}>
          {state.gitBranch ? (
            <text wrapMode="none">
              <span fg={p.secondary}>{`⎇ ${truncate(state.gitBranch, 12)}`}</span>
            </text>
          ) : null}
          <text wrapMode="none">
            <span fg={p.textBright}>{truncate(activeModel, 22)}</span>
          </text>
          <text wrapMode="none">
            <span fg={p.borderMuted}>│</span>
          </text>
          <text wrapMode="none">
            <span fg={state.currentModeId === "auto" ? p.success : p.warning}>
              {state.currentModeId || "default"}
            </span>
          </text>
        </box>
      )}
    </box>
  );
}
