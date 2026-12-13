import type { AgentActivityState } from "../acp/types.js";
import { getEikonFrameLines } from "../eikon/parser.js";
import type { EikonAsset } from "../eikon/types.js";
import type { AgyTheme } from "../themes/types.js";

interface EikonStageProps {
  asset: EikonAsset | null;
  theme: AgyTheme;
  activity: AgentActivityState | string;
  tick: number;
  maxWidth: number;
  maxHeight: number;
  showCaption?: boolean;
  borderColor?: string;
  title?: string;
}

/**
 * Polarity-aware native Risomorphism-1911 .eikon v1 canvas.
 * - braille-detail / D30: light-on-dark with elemental gradient tint
 * - dense-ref (stroke-clarity): archival dark-ink-on-paper polarity
 */
export function EikonStage({
  asset,
  theme,
  activity,
  tick,
  maxWidth,
  maxHeight,
  showCaption = true,
  borderColor,
  title,
}: EikonStageProps) {
  const p = theme.palette;
  const lines = getEikonFrameLines(asset, activity, tick, maxWidth, maxHeight);
  const inkOnPaper = asset?.polarity === "ink-on-paper";

  const surfaceBg = inkOnPaper ? "#f0ece1" : p.bg;
  const lineColor = (rowIdx: number, total: number): string => {
    if (inkOnPaper) return "#181715";
    if (activity === "approving") return p.warning;
    if (activity === "error") return p.error;
    // Subtle vertical elemental shading: upper halo -> bright core -> secondary lower rim
    const frac = total > 1 ? rowIdx / (total - 1) : 0.5;
    if (frac > 0.30 && frac < 0.70) return p.primary;
    if (frac <= 0.30) return p.accent;
    return p.secondary;
  };

  const verdict = asset?.diagnostics?.verdict;
  const verdictOk = verdict === "braille-dominant" || verdict === "high-contrast";
  const frameCount = asset?.frames.length ?? 0;

  return (
    <box
      flexDirection="column"
      alignItems="center"
      backgroundColor={surfaceBg}
      border
      borderStyle="single"
      borderColor={borderColor ?? p.border}
      title={title}
      titleColor={borderColor ?? p.primary}
    >
      {lines.map((line, i) => (
        <text key={i} wrapMode="none">
          <span fg={lineColor(i, lines.length)}>{line}</span>
        </text>
      ))}
      {showCaption && asset ? (
        <box
          width="100%"
          flexDirection="row"
          justifyContent="space-between"
          backgroundColor={p.bgPanel}
          paddingLeft={1}
          paddingRight={1}
        >
          <text wrapMode="none">
            <span fg={p.textMuted}>{`${asset.id} · ${asset.grid.w}×${asset.grid.h} · ${frameCount}f`}</span>
          </text>
          {verdict ? (
            <text wrapMode="none">
              <span fg={verdictOk ? p.success : p.warning}>
                {verdictOk ? `${verdict} ✓` : verdict}
              </span>
            </text>
          ) : null}
        </box>
      ) : null}
    </box>
  );
}
