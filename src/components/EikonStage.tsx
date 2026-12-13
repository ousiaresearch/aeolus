import { useAnimationTick } from "@opentui/react";
import { useState } from "react";
import type { AgentActivityState } from "../acp/types.js";
import { getEikonFrameLines } from "../eikon/parser.js";
import type { EikonAsset } from "../eikon/types.js";
import type { AgyTheme } from "../themes/types.js";
import { truncate } from "../utils/format.js";

interface EikonStageProps {
  asset: EikonAsset | null;
  theme: AgyTheme;
  activity: AgentActivityState | string;
  /** Optional external frame tick (e.g. paused studio scrubber or deterministic tests). */
  tick?: number;
  /** When false or when `tick` is provided, internal animation clock is paused. */
  animate?: boolean;
  /** Pause animation ticks while an overlay covers the stage. */
  occluded?: boolean;
  maxWidth: number;
  maxHeight: number;
  showCaption?: boolean;
  borderColor?: string;
  title?: string;
  onPress?: () => void;
}

/**
 * Polarity-aware native Risomorphism-1911 .eikon v1 canvas.
 * - Uses OpenTUI's native `useAnimationTick` locally (zero root App re-renders).
 * - Batches frame rows into at most 3 vertical gradient `<text>` blocks instead of 24 nodes.
 */
export function EikonStage({
  asset,
  theme,
  activity,
  tick: externalTick,
  animate = true,
  occluded = false,
  maxWidth,
  maxHeight,
  showCaption = true,
  borderColor,
  title,
  onPress,
}: EikonStageProps) {
  const [localTick, setLocalTick] = useState(0);
  const fps =
    externalTick === undefined && animate && !occluded && (asset?.frames.length ?? 0) > 1
      ? 7.4
      : undefined;

  useAnimationTick(fps, () => {
    setLocalTick((t) => t + 1);
  });

  const effectiveTick = externalTick ?? localTick;
  const p = theme.palette;
  const lines = getEikonFrameLines(asset, activity, effectiveTick, maxWidth, maxHeight);
  const inkOnPaper = asset?.polarity === "ink-on-paper";
  const lightCanvas = inkOnPaper || Boolean(theme.isLight);

  const surfaceBg = inkOnPaper ? "#f0ece1" : p.bg;

  // Group rows into 1 (monochrome/status) or 3 (halo / core / rim) color bands
  const bands: Array<{ color: string; text: string }> = [];
  if (inkOnPaper) {
    bands.push({ color: "#181715", text: lines.join("\n") });
  } else if (activity === "approving") {
    bands.push({ color: p.warning, text: lines.join("\n") });
  } else if (activity === "error") {
    bands.push({ color: p.error, text: lines.join("\n") });
  } else if (lightCanvas) {
    bands.push({ color: p.textBright, text: lines.join("\n") });
  } else {
    const total = lines.length;
    const upper: string[] = [];
    const mid: string[] = [];
    const lower: string[] = [];
    for (let i = 0; i < total; i++) {
      const frac = total > 1 ? i / (total - 1) : 0.5;
      if (frac <= 0.3) upper.push(lines[i]);
      else if (frac < 0.7) mid.push(lines[i]);
      else lower.push(lines[i]);
    }
    if (upper.length > 0) bands.push({ color: p.accent, text: upper.join("\n") });
    if (mid.length > 0) bands.push({ color: p.primary, text: mid.join("\n") });
    if (lower.length > 0) bands.push({ color: p.secondary, text: lower.join("\n") });
  }

  const verdict = asset?.diagnostics?.verdict;
  const verdictOk = verdict === "braille-dominant" || verdict === "high-contrast";
  const frameCount = asset?.frames.length ?? 0;
  const compactCaption = maxWidth < 40;
  const leftCaption = asset
    ? compactCaption
      ? truncate(`${asset.id} · ${frameCount}f`, Math.max(12, maxWidth - 10))
      : `${asset.id} · ${asset.grid.w}×${asset.grid.h} · ${frameCount}f`
    : "";
  const rightCaption = verdict
    ? compactCaption
      ? verdictOk
        ? "✓"
        : "!"
      : verdictOk
        ? `${verdict} ✓`
        : verdict
    : "";

  return (
    <box
      flexDirection="column"
      alignItems="center"
      flexShrink={0}
      backgroundColor={surfaceBg}
      border
      borderStyle={theme.borderStyle}
      borderColor={borderColor ?? p.border}
      title={title}
      titleColor={borderColor ?? p.primary}
      onMouseDown={() => {
        if (onPress) onPress();
      }}
    >
      {bands.map((band, idx) => (
        <text key={idx} wrapMode="none">
          <span fg={band.color}>{band.text}</span>
        </text>
      ))}
      {showCaption && asset ? (
        <box
          width="100%"
          height={1}
          flexShrink={0}
          flexDirection="row"
          justifyContent="space-between"
          backgroundColor={p.bgPanel}
          paddingLeft={1}
          paddingRight={1}
        >
          <text wrapMode="none">
            <span fg={p.textMuted}>{leftCaption}</span>
          </text>
          {rightCaption ? (
            <text wrapMode="none">
              <span fg={verdictOk ? p.success : p.warning}>{rightCaption}</span>
            </text>
          ) : null}
        </box>
      ) : null}
    </box>
  );
}
