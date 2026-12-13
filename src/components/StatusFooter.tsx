import { useAnimationTick } from "@opentui/react";
import { useState } from "react";
import type { EikonAsset } from "../eikon/types.js";
import type { AppState, CockpitTab } from "../store/appStore.js";
import { getCacheWarmth } from "../store/cacheClock.js";
import { formatQuotaCompact } from "../store/quota.js";
import type { AgyTheme } from "../themes/types.js";
import { fmtDuration, fmtTokens, makeProgressBar, truncate } from "../utils/format.js";

interface StatusFooterProps {
  state: AppState;
  theme: AgyTheme;
  eikonAsset: EikonAsset | null;
  width: number;
  occluded?: boolean;
  disableAnimation?: boolean;
  onSelectTab?: (tab: CockpitTab) => void;
  onToggleAutoMorph?: () => void;
  onToggleSound?: () => void;
}

const VERB_PAD_LEN = 18;

function tabHintsFor(tab: CockpitTab, wide: boolean): string {
  if (!wide) return "Ctrl+K · Ctrl+O · Ctrl+X";
  switch (tab) {
    case "chat":
      return "Ctrl+O Model · Ctrl+X Sessions · Ctrl+K Palette · PgUp/Dn Scroll";
    case "context":
      return "c Compact · r Refresh Quota · Alt+1 Chat · Ctrl+K Palette";
    case "sessions":
      return "Enter Resume · f Fork · n New · / Filter · r Refresh";
    case "customizations":
      return "↑↓ Inspect · Enter Run Skill · Space Toggle MCP · r Rescan";
    case "config":
      return "Tab Pane · Enter Apply · Esc Revert · m Morph · p Preset";
    case "eikons":
      return "Enter Pin · Space Play · ←→ Step · s State · p Preset";
  }
}

export function StatusFooter({
  state,
  theme,
  eikonAsset,
  width,
  occluded = false,
  disableAnimation = false,
  onSelectTab,
  onToggleAutoMorph,
  onToggleSound,
}: StatusFooterProps) {
  const [spinTick, setSpinTick] = useState(0);
  const [clockNow, setClockNow] = useState(() => Date.now());

  const isBusy =
    state.activity === "thinking" ||
    state.activity === "working" ||
    state.activity === "tool_use" ||
    state.activity === "connecting";

  // High-rate tick ONLY while actively busy and visible (zero idle CPU)
  useAnimationTick(isBusy && !occluded && !disableAnimation ? 7.4 : undefined, () => {
    setSpinTick((t) => t + 1);
    setClockNow(Date.now());
  });

  // Gentle 1 Hz clock only while warm cache countdown needs ticking
  const hasWarmClock = state.cacheClock.lastTurnAtMs !== null;
  useAnimationTick(!isBusy && hasWarmClock && !occluded && !disableAnimation ? 1 : undefined, () => {
    setClockNow(Date.now());
  });

  const p = theme.palette;
  const spin = theme.spinnerFrames[spinTick % theme.spinnerFrames.length];
  const rotatingVerb =
    theme.thinkingVerbs[Math.floor(spinTick / 10) % theme.thinkingVerbs.length];
  const hasCustomNote =
    state.statusNote &&
    state.statusNote !== "Thinking..." &&
    state.statusNote !== "Streaming..." &&
    state.statusNote !== "Reasoning..." &&
    state.statusNote !== "Ready";
  const busyText = truncate(hasCustomNote ? state.statusNote : rotatingVerb, VERB_PAD_LEN).padEnd(
    Math.min(VERB_PAD_LEN, 14),
  );
  const elapsedStr =
    isBusy && state.turnStartedAt ? fmtDuration(clockNow - state.turnStartedAt).padStart(5) : "";

  const used = state.contextUsage.used;
  const size = Math.max(1, state.contextUsage.size);
  const pct = Math.min(100, (used / size) * 100);
  const pctColor =
    used >= state.tokenGuard.hardContextPinTokens || pct >= 85
      ? p.error
      : used >= state.tokenGuard.softContextPinTokens || pct >= 60
        ? p.warning
        : p.success;

  const warmth = getCacheWarmth(state.cacheClock, clockNow);
  const warmthColor =
    warmth.status === "warm"
      ? p.success
      : warmth.status === "expiring"
        ? p.warning
        : warmth.status === "cold"
          ? p.warning
          : p.textMuted;

  const quotaCompact = formatQuotaCompact(state.quota);
  const lowestQuota = Math.min(
    state.quota?.gemini?.fiveHour?.remainingPct ?? 100,
    state.quota?.thirdParty?.fiveHour?.remainingPct ?? 100,
  );
  const quotaColor =
    lowestQuota <= 15 ? p.error : lowestQuota <= 35 ? p.warning : p.info;

  const eikonLabel = eikonAsset ? eikonAsset.id : `${theme.eikonBaseId}-${state.eikonPreset}`;

  // Priority-budgeted progressive disclosure by terminal width
  const showQuota = Boolean(quotaCompact) && width >= 90;
  const showCache = warmth.status !== "unknown" && width >= 106;
  const showHints = width >= 116;
  const showEikonBadge = width >= 76;
  const barWidth = width >= 96 ? 8 : 5;
  const activeGoalBadge =
    state.goalContract && state.goalContract.status !== "aborted"
      ? `◈G:${state.goalContract.iterations}/${state.goalContract.maxIterations}`
      : "";
  const activeLoopBadge =
    state.loopState && state.loopState.status !== "stopped" && state.loopState.status !== "completed"
      ? `↻L:${state.loopState.tick}/${state.loopState.maxTicks}`
      : "";
  const runningSubagents = state.subagents.filter((s) => s.status === "running").length;

  return (
    <box
      flexDirection="row"
      justifyContent="space-between"
      alignItems="center"
      height={1}
      flexShrink={0}
      width="100%"
      backgroundColor={p.bgPanel}
      paddingLeft={1}
      paddingRight={1}
    >
      {/* Left Essentials */}
      <box flexDirection="row" gap={1} alignItems="center" flexShrink={0}>
        {isBusy ? (
          <text wrapMode="none">
            <span fg={p.primary}>
              <strong>{spin}</strong>
            </span>
            <span fg={p.accent}>{` ${busyText}`}</span>
            {elapsedStr ? <span fg={p.textMuted}>{` ${elapsedStr}`}</span> : null}
            {width >= 88 ? <span fg={p.borderMuted}> · Esc</span> : null}
          </text>
        ) : state.activity === "approving" ? (
          <text wrapMode="none">
            <span fg={p.warning}>
              <strong>▲ PERMISSION REQUIRED</strong>
            </span>
          </text>
        ) : state.activity === "error" ? (
          <text wrapMode="none">
            <span fg={p.error}>
              <strong>{`✖ ${truncate(state.statusNote || "ERROR", 22)}`}</strong>
            </span>
          </text>
        ) : (
          <text wrapMode="none">
            <span fg={p.success}>
              <strong>{`${theme.symbol} READY`}</strong>
            </span>
          </text>
        )}

        <text wrapMode="none">
          <span fg={p.borderMuted}>│</span>
        </text>
        <box
          flexShrink={0}
          onMouseDown={() => {
            if (onSelectTab) onSelectTab("context");
          }}
        >
          <text wrapMode="none">
            <span fg={pctColor}>{makeProgressBar(pct, barWidth)}</span>
            <span fg={p.textMuted}>{` ${pct.toFixed(0)}% (${fmtTokens(used)})`}</span>
          </text>
        </box>

        {showQuota ? (
          <box
            flexDirection="row"
            gap={1}
            flexShrink={0}
            onMouseDown={() => {
              if (onSelectTab) onSelectTab("context");
            }}
          >
            <text wrapMode="none">
              <span fg={p.borderMuted}>│</span>
            </text>
            <text wrapMode="none">
              <span fg={quotaColor}>{quotaCompact}</span>
            </text>
          </box>
        ) : null}

        {showCache ? (
          <box flexDirection="row" gap={1} flexShrink={0}>
            <text wrapMode="none">
              <span fg={p.borderMuted}>│</span>
            </text>
            <text wrapMode="none">
              <span fg={warmthColor}>{warmth.label}</span>
              {warmth.hitRatePct !== null ? (
                <span fg={p.textMuted}>{` ◎${warmth.hitRatePct.toFixed(0)}%`}</span>
              ) : null}
            </text>
          </box>
        ) : null}

        {activeGoalBadge || activeLoopBadge || runningSubagents > 0 ? (
          <box flexDirection="row" gap={1} flexShrink={0}>
            <text wrapMode="none">
              <span fg={p.borderMuted}>│</span>
            </text>
            <text wrapMode="none">
              {activeGoalBadge ? <span fg={p.accent}>{`${activeGoalBadge} `}</span> : null}
              {activeLoopBadge ? <span fg={p.secondary}>{`${activeLoopBadge} `}</span> : null}
              {runningSubagents > 0 ? <span fg={p.warning}>{`⚡${runningSubagents}`}</span> : null}
            </text>
          </box>
        ) : null}
      </box>

      {/* Right Contextual Hints & Badges */}
      <box flexDirection="row" gap={1} alignItems="center" flexShrink={0}>
        {showHints ? (
          <text wrapMode="none">
            <span fg={p.textMuted}>{tabHintsFor(state.activeTab, width >= 134)}</span>
          </text>
        ) : null}
        {showHints && showEikonBadge ? (
          <text wrapMode="none">
            <span fg={p.borderMuted}>│</span>
          </text>
        ) : null}
        {showEikonBadge ? (
          <box
            flexShrink={0}
            onMouseDown={() => {
              if (onSelectTab) onSelectTab("eikons");
            }}
          >
            <text wrapMode="none">
              <span fg={p.secondary}>{`⣿ ${truncate(eikonLabel, 20)}`}</span>
            </text>
          </box>
        ) : null}
        {state.autoThemeByModel ? (
          <box
            flexShrink={0}
            onMouseDown={() => {
              if (onToggleAutoMorph) onToggleAutoMorph();
            }}
          >
            <text wrapMode="none">
              <span fg={p.info}>auto</span>
            </text>
          </box>
        ) : null}
        {state.soundEnabled ? (
          <box
            flexShrink={0}
            onMouseDown={() => {
              if (onToggleSound) onToggleSound();
            }}
          >
            <text wrapMode="none">
              <span fg={p.accent}>♪</span>
            </text>
          </box>
        ) : null}
      </box>
    </box>
  );
}
