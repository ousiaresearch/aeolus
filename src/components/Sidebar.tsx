import { basename } from "node:path";
import type { EikonAsset } from "../eikon/types.js";
import type { AppState, CockpitTab } from "../store/appStore.js";
import { getCacheWarmth } from "../store/cacheClock.js";
import { formatQuotaCompact } from "../store/quota.js";
import type { AgyTheme } from "../themes/types.js";
import { fmtTokens, makeProgressBar, truncate } from "../utils/format.js";
import { EikonStage } from "./EikonStage.js";

interface SidebarProps {
  state: AppState;
  theme: AgyTheme;
  eikonAsset: EikonAsset | null;
  terminalWidth: number;
  terminalHeight: number;
  occluded?: boolean;
  disableAnimation?: boolean;
  onSelectTab?: (tab: CockpitTab) => void;
  onToggleThoughtCloud?: () => void;
}

export function Sidebar({
  state,
  theme,
  eikonAsset,
  terminalWidth,
  terminalHeight,
  occluded = false,
  disableAnimation = false,
  onSelectTab,
  onToggleThoughtCloud,
}: SidebarProps) {
  const p = theme.palette;
  const wide = terminalWidth >= 134;
  const sidebarW = wide ? 52 : 38;
  const stageW = wide ? 48 : 34;

  // Compute safe vertical budget so Plan & bottom bar never clip on short terminals
  const reservedRows =
    4 +
    (state.showThoughtCloud ? 5 : 0) +
    (state.plan.length > 0 ? Math.min(state.plan.length, 4) + 3 : 0) +
    (state.quota ? 2 : 0);
  const stageH = Math.min(wide ? 24 : 17, Math.max(8, terminalHeight - reservedRows - 4));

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
  const ctxColor =
    used >= state.tokenGuard.hardContextPinTokens || ctxPct >= 85
      ? p.error
      : used >= state.tokenGuard.softContextPinTokens || ctxPct >= 60
        ? p.warning
        : p.primary;

  const thoughtExcerpt = state.activeThought
    ? truncate(state.activeThought.trim().replace(/\s+/g, " "), (sidebarW - 6) * 3)
    : "";

  const quotaCompact = formatQuotaCompact(state.quota);
  const warmth = getCacheWarmth(state.cacheClock);
  const maxPlanItems = terminalHeight <= 32 ? 3 : 5;
  const extraPlanCount = Math.max(0, state.plan.length - maxPlanItems);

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
        animate={!disableAnimation}
        occluded={occluded}
        maxWidth={stageW}
        maxHeight={stageH}
        showCaption
        borderColor={stateColor}
        title={` ${theme.elementBadge} · ${state.activity.toUpperCase()} `}
        onPress={() => {
          if (onSelectTab) onSelectTab("eikons");
        }}
      />

      {/* Live Thought Cloud Peek (respects Ctrl+T toggle) */}
      {state.showThoughtCloud ? (
        <box
          flexDirection="column"
          flexShrink={0}
          backgroundColor={p.bg}
          border={["left"]}
          borderStyle={theme.borderStyle}
          borderColor={state.activity === "thinking" ? p.accent : p.borderMuted}
          paddingLeft={1}
          paddingRight={1}
          onMouseDown={() => {
            if (onToggleThoughtCloud) onToggleThoughtCloud();
          }}
        >
          <text wrapMode="none">
            <span fg={state.activity === "thinking" ? p.accent : p.textMuted}>
              <strong>☁ Thought Cloud</strong>
            </span>
          </text>
          {thoughtExcerpt ? (
            <text>
              <span fg={p.textMuted}>
                <em>{thoughtExcerpt}</em>
              </span>
            </text>
          ) : (
            <text wrapMode="none">
              <span fg={p.textMuted}>
                <em>Ctrl+T toggle · Alt+6 Eikon Studio</em>
              </span>
            </text>
          )}
        </box>
      ) : null}

      {/* Telemetry: Context Pin, First-Party Quota & Prompt Cache */}
      <box
        flexDirection="column"
        flexShrink={0}
        gap={0}
        onMouseDown={() => {
          if (onSelectTab) onSelectTab("context");
        }}
      >
        <text wrapMode="none">
          <span fg={p.textMuted}>CTX </span>
          <span fg={ctxColor}>{makeProgressBar(ctxPct, wide ? 22 : 14)}</span>
          <span fg={p.textBright}>{` ${ctxPct.toFixed(0)}%`}</span>
          <span fg={p.textMuted}>{` (${fmtTokens(used)})`}</span>
        </text>
        <text wrapMode="none">
          <span fg={p.textMuted}>
            {`pin:${fmtTokens(state.tokenGuard.softContextPinTokens)}/${fmtTokens(state.tokenGuard.hardContextPinTokens)}`}
          </span>
          {warmth.status !== "unknown" ? (
            <span fg={warmth.status === "warm" ? p.success : p.warning}>
              {` · ${warmth.label}`}
            </span>
          ) : null}
        </text>
        {quotaCompact ? (
          <text wrapMode="none">
            <span fg={p.info}>{`Pools ${quotaCompact}`}</span>
            {typeof state.quota?.gemini?.fiveHour?.remainingPct === "number" &&
            state.quota.gemini.fiveHour.remainingPct <= 35 ? (
              <span fg={p.warning}> · /pivot</span>
            ) : null}
          </text>
        ) : state.contextUsage.turnUsage ? (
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
          flexShrink={1}
          backgroundColor={p.bg}
          border={["left"]}
          borderStyle={theme.borderStyle}
          borderColor={p.secondary}
          paddingLeft={1}
        >
          <text wrapMode="none">
            <span fg={p.secondary}>
              <strong>{`Plan (${state.plan.length})`}</strong>
            </span>
          </text>
          {state.plan.slice(0, maxPlanItems).map((step, i) => {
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
          {extraPlanCount > 0 ? (
            <text wrapMode="none">
              <span fg={p.textMuted}>{`  +${extraPlanCount} more steps`}</span>
            </text>
          ) : null}
        </box>
      ) : null}

      <box
        flexDirection="row"
        justifyContent="space-between"
        flexShrink={0}
        onMouseDown={() => {
          if (onSelectTab) onSelectTab("customizations");
        }}
      >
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
