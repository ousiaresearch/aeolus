import type { SelectOption } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import { useMemo, useState } from "react";
import {
  clearEikonCache,
  discoverEikonCatalog,
  loadEikonAsset,
  USER_EIKONS_DIR,
} from "../eikon/parser.js";
import type { EikonCatalogEntry } from "../eikon/types.js";
import type { AppState } from "../store/appStore.js";
import type { AgyTheme } from "../themes/types.js";
import { EikonStage } from "./EikonStage.js";

interface EikonStudioViewProps {
  state: AppState;
  theme: AgyTheme;
  tick: number;
  width: number;
  height: number;
  focused: boolean;
  onPinEikon: (eikonId: string | null) => void;
  onTogglePreset: () => void;
}

const PREVIEW_STATES = ["idle", "thinking", "speaking"] as const;

export function EikonStudioView({
  state,
  theme,
  tick,
  width,
  height,
  focused,
  onPinEikon,
  onTogglePreset,
}: EikonStudioViewProps) {
  const p = theme.palette;
  const [scanRev, setScanRev] = useState(0);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [paused, setPaused] = useState(false);
  const [manualFrame, setManualFrame] = useState(0);
  const [stateIdx, setStateIdx] = useState(0);

  const catalog = useMemo(() => discoverEikonCatalog(), [scanRev]);
  const safeIdx = Math.min(selectedIdx, Math.max(0, catalog.length - 1));
  const selectedEntry: EikonCatalogEntry | undefined = catalog[safeIdx];
  const selectedAsset = useMemo(
    () => (selectedEntry ? loadEikonAsset(selectedEntry) : null),
    [selectedEntry?.path, scanRev],
  );

  const previewState = PREVIEW_STATES[stateIdx % PREVIEW_STATES.length];
  const activeTick = paused ? manualFrame : tick;

  useKeyboard((key) => {
    if (!focused) return;
    if (key.name === "space") {
      setPaused((v) => !v);
    } else if (key.name === "s") {
      setStateIdx((i) => (i + 1) % PREVIEW_STATES.length);
    } else if (key.name === "p") {
      onTogglePreset();
    } else if (key.name === "u") {
      onPinEikon(null);
    } else if (key.name === "r") {
      clearEikonCache();
      setScanRev((n) => n + 1);
    } else if (key.name === "left") {
      setPaused(true);
      setManualFrame((f) => Math.max(0, f - 1));
    } else if (key.name === "right") {
      setPaused(true);
      setManualFrame((f) => f + 1);
    }
  });

  const options: SelectOption[] = catalog.map((e) => {
    const pinned = state.pinnedEikonId === e.id;
    const tag = e.source === "elemental" ? "elem" : e.source === "ousia-film" ? "film" : "user";
    const verdict = e.diagnostics?.verdict ?? e.preset;
    return {
      name: `${pinned ? "● " : "  "}${e.id} [${tag}]`,
      description: `${e.grid.w}×${e.grid.h} · ${e.frameCount}f · ${e.preset} · ${verdict}`,
      value: e.id,
    };
  });

  const diag = selectedAsset?.diagnostics;
  const verdict = diag?.verdict ?? "ungraded";
  const verdictColor =
    verdict === "braille-dominant" || verdict === "high-contrast"
      ? p.success
      : verdict === "low-contrast-garble-risk"
        ? p.error
        : p.warning;

  const stageW = Math.min(48, Math.max(30, width - 54));
  const stageH = Math.min(24, Math.max(12, height - 14));

  return (
    <box
      flexDirection="column"
      flexGrow={1}
      height="100%"
      backgroundColor={p.bg}
      border
      borderStyle="single"
      borderColor={p.border}
      padding={1}
      gap={1}
      title=" ⣿ Eikon Studio — Risomorphism-1911 Runtime & Quality Gate "
      titleColor={p.primary}
    >
      {/* Studio Controls Strip */}
      <box
        flexDirection="row"
        justifyContent="space-between"
        backgroundColor={p.bgPanel}
        paddingLeft={1}
        paddingRight={1}
        height={1}
      >
        <text wrapMode="none">
          <span fg={p.primary}>Enter</span>
          <span fg={p.textMuted}> Pin  ·  </span>
          <span fg={p.accent}>u</span>
          <span fg={p.textMuted}> Auto-Follow Model  ·  </span>
          <span fg={p.info}>s</span>
          <span fg={p.textMuted}>{` State:${previewState}  ·  `}</span>
          <span fg={p.secondary}>p</span>
          <span fg={p.textMuted}>{` Preset:${state.eikonPreset}  ·  `}</span>
          <span fg={p.success}>Space</span>
          <span fg={p.textMuted}>{paused ? " Play" : " Pause"}</span>
        </text>
        <text wrapMode="none">
          <span fg={p.textMuted}>
            {state.pinnedEikonId ? `Pinned: ${state.pinnedEikonId}` : `Auto: ${theme.eikonBaseId}-${state.eikonPreset}`}
          </span>
        </text>
      </box>

      <box flexDirection="row" flexGrow={1} width="100%" gap={1}>
        {/* Left: Eikon Catalog */}
        <box
          flexDirection="column"
          width={42}
          flexShrink={0}
          backgroundColor={p.bgPanel}
          border
          borderStyle="single"
          borderColor={p.borderActive}
          paddingLeft={1}
          paddingRight={1}
          title={` Catalog (${catalog.length} .eikon files) `}
          titleColor={p.primary}
        >
          <select
            flexGrow={1}
            focused={focused}
            options={options}
            selectedIndex={safeIdx}
            showDescription
            showScrollIndicator
            backgroundColor={p.bgPanel}
            textColor={p.text}
            selectedBackgroundColor={p.bgElevated}
            selectedTextColor={p.primary}
            descriptionColor={p.textMuted}
            selectedDescriptionColor={p.accent}
            onChange={(idx) => setSelectedIdx(idx)}
            onSelect={(_, opt) => {
              if (opt?.value) onPinEikon(String(opt.value));
            }}
          />
          <text wrapMode="none">
            <span fg={p.textMuted}>{`Drop .eikon in ~/.gemini/agy-tui/eikons/`}</span>
          </text>
        </box>

        {/* Right: Live 48x24 Stage + Risomorphism Quality Gate Diagnostics */}
        <box flexDirection="column" flexGrow={1} gap={1}>
          <EikonStage
            asset={selectedAsset}
            theme={theme}
            activity={previewState}
            tick={activeTick}
            maxWidth={stageW}
            maxHeight={stageH}
            showCaption={false}
            borderColor={p.borderActive}
            title={
              selectedAsset
                ? ` ${selectedAsset.id} · state:${previewState} · ${paused ? "PAUSED" : "LIVE"} `
                : " No Eikon Selected "
            }
          />

          {/* Quality Gate Diagnostics Card */}
          <box
            flexDirection="column"
            flexShrink={0}
            height={5}
            backgroundColor={p.bgPanel}
            border
            borderStyle="single"
            borderColor={p.border}
            paddingLeft={1}
            paddingRight={1}
            title=" Risomorphism-1911 Quality Gate "
            titleColor={verdictColor}
          >
            {selectedAsset ? (
              <>
                <text wrapMode="none">
                  <span fg={p.textMuted}>Verdict: </span>
                  <span fg={verdictColor}>
                    <strong>{verdict}</strong>
                  </span>
                  <span fg={p.textMuted}>{"  ·  Grid: "}</span>
                  <span fg={p.textBright}>{`${selectedAsset.grid.w}×${selectedAsset.grid.h}`}</span>
                  <span fg={p.textMuted}>{"  ·  Frames: "}</span>
                  <span fg={p.primary}>{String(selectedAsset.frames.length)}</span>
                  <span fg={p.textMuted}>{"  ·  States: "}</span>
                  <span fg={p.accent}>{selectedAsset.states.join(", ")}</span>
                </text>
                {diag ? (
                  <text wrapMode="none">
                    <span fg={p.textMuted}>{`Fill:${((diag.fill_ratio_mean ?? 0) * 100).toFixed(0)}%  `}</span>
                    <span fg={p.textMuted}>{`Heavy:${((diag.heavy_ratio_mean ?? 0) * 100).toFixed(0)}%  `}</span>
                    <span fg={p.textMuted}>{`Light:${((diag.light_ratio_mean ?? 0) * 100).toFixed(0)}%  `}</span>
                    <span fg={p.info}>{`Braille:${((diag.braille_ratio_mean ?? 0) * 100).toFixed(0)}%  `}</span>
                    <span fg={p.secondary}>{`Motion:${((diag.motion_char_diff_mean ?? 0) * 100).toFixed(1)}%  `}</span>
                    <span fg={p.textMuted}>{`Unique:${Math.round(diag.unique_glyphs_mean ?? 0)}`}</span>
                  </text>
                ) : (
                  <text wrapMode="none">
                    <span fg={p.textMuted}>No .diagnostics.json sidecar found — run ascii-pipeline diagnose.</span>
                  </text>
                )}
                <text wrapMode="none">
                  <span fg={p.textMuted}>{`Polarity: ${selectedAsset.polarity}  ·  Drop dir: ${USER_EIKONS_DIR}`}</span>
                </text>
              </>
            ) : (
              <text>
                <span fg={p.textMuted}>Press r to rescan .eikon files.</span>
              </text>
            )}
          </box>
        </box>
      </box>
    </box>
  );
}
