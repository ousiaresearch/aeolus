import type { EikonAsset } from "../eikon/types.js";
import type { AppState } from "../store/appStore.js";
import type { AgyTheme } from "../themes/types.js";
import { fmtTokens, makeProgressBar } from "../utils/format.js";

interface StatusFooterProps {
  state: AppState;
  theme: AgyTheme;
  eikonAsset: EikonAsset | null;
  tick: number;
  width: number;
}

export function StatusFooter({ state, theme, eikonAsset, tick, width }: StatusFooterProps) {
  const p = theme.palette;
  const isBusy =
    state.activity === "thinking" ||
    state.activity === "working" ||
    state.activity === "tool_use" ||
    state.activity === "connecting";

  const spin = theme.spinnerFrames[tick % theme.spinnerFrames.length];
  const verb = theme.thinkingVerbs[Math.floor(tick / 10) % theme.thinkingVerbs.length];

  const used = state.contextUsage.used;
  const size = Math.max(1, state.contextUsage.size);
  const pct = Math.min(100, (used / size) * 100);
  const pctColor = pct >= 85 ? p.error : pct >= 60 ? p.warning : p.success;

  const eikonLabel = eikonAsset ? `${eikonAsset.id}` : `${theme.eikonBaseId}-${state.eikonPreset}`;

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
        {isBusy ? (
          <text wrapMode="none">
            <span fg={p.primary}>
              <strong>{spin}</strong>
            </span>
            <span fg={p.accent}>{` ${verb}`}</span>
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
              <strong>✖ ERROR</strong>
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
        <text wrapMode="none">
          <span fg={pctColor}>{makeProgressBar(pct, 8)}</span>
          <span fg={p.textMuted}>{` ${pct.toFixed(0)}% (${fmtTokens(used)})`}</span>
        </text>
      </box>

      <box flexDirection="row" gap={1} alignItems="center" flexShrink={0}>
        {width >= 104 ? (
          <text wrapMode="none">
            <span fg={p.textMuted}>Alt+1-6 Tabs · Ctrl+K Palette · Ctrl+T Cloud · Ctrl+B Rail</span>
          </text>
        ) : (
          <text wrapMode="none">
            <span fg={p.textMuted}>Ctrl+K Palette · Alt+6 Eikons</span>
          </text>
        )}
        <text wrapMode="none">
          <span fg={p.borderMuted}>│</span>
        </text>
        <text wrapMode="none">
          <span fg={p.secondary}>{`⣿ ${eikonLabel}`}</span>
        </text>
        {state.autoThemeByModel ? (
          <text wrapMode="none">
            <span fg={p.info}>auto</span>
          </text>
        ) : null}
        {state.soundEnabled ? (
          <text wrapMode="none">
            <span fg={p.accent}>♪</span>
          </text>
        ) : null}
      </box>
    </box>
  );
}
