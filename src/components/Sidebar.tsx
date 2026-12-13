import { basename } from "node:path";
import type { EikonAsset } from "../eikon/types.js";
import type { AppState } from "../store/appStore.js";
import type { AgyTheme } from "../themes/types.js";
import { fmtTokens, makeProgressBar, truncate } from "../utils/format.js";
import { EikonStage } from "./EikonStage.js";

interface SidebarProps {
  state: AppState;
  theme: AgyTheme;
  eikonAsset: EikonAsset | null;
  tick: number;
  terminalWidth: number;
  terminalHeight: number;
}

export function Sidebar({
  state,
  theme,
  eikonAsset,
  tick,
  terminalWidth,
  terminalHeight,
}: SidebarProps) {
  const p = theme.palette;
  const wide = terminalWidth >= 134;
  const sidebarW = wide ? 52 : 38;
  const stageW = wide ? 48 : 34;
  const stageH = Math.min(wide ? 24 : 17, Math.max(10, terminalHeight - 16));

  const stateColorMap: Record<AppState["activity"], string> = {
    connecting: p.info,
    idle: p.primary,
    thinking: p.accent,
    working: p.primary,
    tool_use: p.secondary,
    approving: p.warning,
    error: p.error,
  };
  const stateColor = stateColorMap[state.activity] ?? p.primary;

  const used = state.contextUsage.used;
  const size = Math.max(1, state.contextUsage.size);
  const ctxPct = Math.min(100, (used / size) * 100);
  const ctxColor = ctxPct >= 85 ? p.error : ctxPct >= 60 ? p.warning : p.primary;

  const thoughtLines = state.activeThought
    ? state.activeThought
        .trim()
        .split("\n")
        .slice(-3)
        .map((l) => truncate(l, sidebarW - 6))
    : [];

  return (
    <box
      flexDirection="column"
      width={sidebarW}
      flexShrink={0}
      height="100%"
      backgroundColor={p.bgPanel}
      border={["left"]}
      borderStyle="single"
      borderColor={p.border}
      paddingLeft={1}
      paddingRight={1}
      gap={1}
    >
      {/* Full-Resolution Risomorphism-1911 .eikon Stage */}
      <EikonStage
        asset={eikonAsset}
        theme={theme}
        activity={state.activity}
        tick={tick}
        maxWidth={stageW}
        maxHeight={stageH}
        showCaption
        borderColor={stateColor}
        title={` ${theme.elementBadge} · ${state.activity.toUpperCase()} `}
      />

      {/* Live Thought Cloud Peek */}
      <box
        flexDirection="column"
        backgroundColor={p.bg}
        border={["left"]}
        borderStyle="single"
        borderColor={state.activity === "thinking" ? p.accent : p.borderMuted}
        paddingLeft={1}
        paddingRight={1}
      >
        <text wrapMode="none">
          <span fg={state.activity === "thinking" ? p.accent : p.textMuted}>
            <strong>☁ Thought Cloud</strong>
          </span>
        </text>
        {thoughtLines.length > 0 ? (
          thoughtLines.map((l, idx) => (
            <text key={idx} wrapMode="none">
              <span fg={p.textMuted}>
                <em>{l}</em>
              </span>
            </text>
          ))
        ) : (
          <text wrapMode="none">
            <span fg={p.textMuted}>
              <em>Ctrl+T toggle · Alt+6 Eikon Studio</em>
            </span>
          </text>
        )}
      </box>

      {/* Telemetry & Plan */}
      <box flexDirection="column" gap={0}>
        <text wrapMode="none">
          <span fg={p.textMuted}>CTX </span>
          <span fg={ctxColor}>{makeProgressBar(ctxPct, wide ? 24 : 16)}</span>
          <span fg={p.textBright}>{` ${ctxPct.toFixed(0)}%`}</span>
          <span fg={p.textMuted}>{` (${fmtTokens(used)})`}</span>
        </text>
        {state.contextUsage.turnUsage ? (
          <text wrapMode="none">
            <span fg={p.info}>{`in:${fmtTokens(state.contextUsage.turnUsage.inputTokens)} `}</span>
            <span fg={p.success}>
              {`cache:${fmtTokens(state.contextUsage.turnUsage.cachedReadTokens)} `}
            </span>
            <span fg={p.accent}>
              {`thk:${fmtTokens(state.contextUsage.turnUsage.thoughtTokens)}`}
            </span>
          </text>
        ) : null}
      </box>

      {state.plan.length > 0 ? (
        <box
          flexDirection="column"
          backgroundColor={p.bg}
          border={["left"]}
          borderStyle="single"
          borderColor={p.secondary}
          paddingLeft={1}
        >
          <text wrapMode="none">
            <span fg={p.secondary}>
              <strong>{`Plan (${state.plan.length})`}</strong>
            </span>
          </text>
          {state.plan.slice(0, 5).map((step, i) => {
            const mark =
              step.status === "completed" ? "✔" : step.status === "in_progress" ? "▸" : "○";
            const col =
              step.status === "completed"
                ? p.success
                : step.status === "in_progress"
                  ? p.primary
                  : p.textMuted;
            return (
              <text key={i} wrapMode="none">
                <span fg={col}>{`${mark} `}</span>
                <span fg={step.status === "completed" ? p.textMuted : p.text}>
                  {truncate(step.content, sidebarW - 8)}
                </span>
              </text>
            );
          })}
        </box>
      ) : null}

      <box flexDirection="row" justifyContent="space-between">
        <text wrapMode="none">
          <span fg={p.textMuted}>{truncate(basename(state.cwd) || state.cwd, 20)}</span>
        </text>
        <text wrapMode="none">
          <span fg={p.textMuted}>
            {`S:${state.customizations.skills.length} A:${state.customizations.agents.length} M:${state.customizations.mcpServers.length}`}
          </span>
        </text>
      </box>
    </box>
  );
}
