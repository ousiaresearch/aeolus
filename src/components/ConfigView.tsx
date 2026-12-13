import type { SelectOption } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import { useMemo, useState } from "react";
import type { AppState, ReasoningEffort } from "../store/appStore.js";
import { classifyModelPool } from "../store/quota.js";
import { getAllThemes } from "../themes/builtins.js";
import type { AgyTheme } from "../themes/types.js";

type Pane = "themes" | "models" | "modes";
const EFFORT_ORDER: ReasoningEffort[] = ["none", "low", "medium", "high", "xhigh", "max"];

interface ConfigViewProps {
  state: AppState;
  theme: AgyTheme;
  width: number;
  focused: boolean;
  onSelectTheme: (themeId: string) => void;
  onSelectModel: (modelId: string) => void;
  onSelectMode: (modeId: string) => void;
  onSetEffort: (effort: ReasoningEffort) => void;
  onToggleAutoMorph: () => void;
  onToggleEikonPreset: () => void;
  onToggleSound: () => void;
  onToggleSidebar: () => void;
  onToggleThought: () => void;
}

export function ConfigView({
  state,
  theme,
  width,
  focused,
  onSelectTheme,
  onSelectModel,
  onSelectMode,
  onSetEffort,
  onToggleAutoMorph,
  onToggleEikonPreset,
  onToggleSound,
  onToggleSidebar,
  onToggleThought,
}: ConfigViewProps) {
  const [pane, setPane] = useState<Pane>("themes");
  const allThemes = useMemo(() => getAllThemes(), []);
  // Non-destructive hover/arrow preview: browsing themes never kills autoThemeByModel or writes disk
  const [previewThemeId, setPreviewThemeId] = useState<string | null>(null);

  const previewTheme = useMemo(
    () => (previewThemeId ? allThemes.find((t) => t.id === previewThemeId) ?? theme : theme),
    [previewThemeId, allThemes, theme],
  );
  const p = previewTheme.palette;

  useKeyboard((key) => {
    if (!focused) return;
    if (key.name === "tab") {
      const order: Pane[] = ["themes", "models", "modes"];
      const idx = order.indexOf(pane);
      const next = order[(idx + (key.shift ? order.length - 1 : 1)) % order.length];
      setPane(next);
    } else if (key.name === "escape" && previewThemeId) {
      setPreviewThemeId(null);
    } else if (key.name === "1") {
      setPane("themes");
    } else if (key.name === "2") {
      setPane("models");
    } else if (key.name === "3") {
      setPane("modes");
    } else if (key.name === "m") {
      onToggleAutoMorph();
    } else if (key.name === "p") {
      onToggleEikonPreset();
    } else if (key.name === "e") {
      const idx = EFFORT_ORDER.indexOf(state.effort);
      onSetEffort(EFFORT_ORDER[(idx + 1) % EFFORT_ORDER.length]);
    } else if (key.name === "s") {
      onToggleSound();
    } else if (key.name === "b") {
      onToggleSidebar();
    } else if (key.name === "t") {
      onToggleThought();
    }
  });

  const themeOptions: SelectOption[] = allThemes.map((t) => ({
    name: `${t.id === theme.id ? "● " : "  "}[${t.elementBadge}] ${t.name}${t.source === "custom" ? " [json]" : ""}${t.isLight ? " ☀" : ""}`,
    description: t.description,
    value: t.id,
  }));
  const activeThemeIdx = Math.max(
    0,
    allThemes.findIndex((t) => t.id === (previewThemeId ?? theme.id)),
  );

  const modelOptions: SelectOption[] =
    state.models.length > 0
      ? state.models.map((m) => {
          const pool = classifyModelPool(m.modelId) === "gemini" ? "Gem" : "3P";
          return {
            name: `${m.modelId === state.currentModelId ? "● " : "  "}${m.name} [${pool}]`,
            description: m.modelId,
            value: m.modelId,
          };
        })
      : [{ name: "Waiting for agy acp...", description: "Connecting", value: "" }];
  const currentModelIdx = Math.max(
    0,
    state.models.findIndex((m) => m.modelId === state.currentModelId),
  );

  const modeOptions: SelectOption[] =
    state.modes.length > 0
      ? state.modes.map((m) => ({
          name: `${m.id === state.currentModeId ? "● " : "  "}${m.name}`,
          description: m.description ?? m.id,
          value: m.id,
        }))
      : [
          { name: "default", description: "Ask before edits and commands", value: "default" },
          { name: "accept-edits", description: "Auto-approve workspace edits", value: "accept-edits" },
          { name: "auto", description: "Sandbox auto mode", value: "auto" },
          { name: "plan", description: "Plan before editing", value: "plan" },
        ];
  const currentModeIdx = Math.max(
    0,
    modeOptions.findIndex((m) => m.value === state.currentModeId),
  );

  const twoCol = width >= 88;
  const pp = previewTheme.palette;

  return (
    <box
      flexDirection="column"
      flexGrow={1}
      height="100%"
      backgroundColor={p.bg}
      border
      borderStyle={previewTheme.borderStyle}
      borderColor={p.border}
      padding={1}
      gap={1}
      title=" ⚙ Elemental Themes, Models & Cockpit Settings "
      titleColor={p.primary}
    >
      {/* Clickable Toggle Strip */}
      <box
        flexDirection="row"
        justifyContent="space-between"
        backgroundColor={p.bgPanel}
        paddingLeft={1}
        paddingRight={1}
        height={1}
        flexShrink={0}
      >
        <box flexDirection="row" gap={1}>
          <text wrapMode="none">
            <span fg={p.primary}>Tab/1-3</span>
            <span fg={p.textMuted}> Pane</span>
          </text>
          <box onMouseDown={onToggleAutoMorph}>
            <text wrapMode="none">
              <span fg={p.accent}>m</span>
              <span fg={p.textMuted}>{` Morph:${state.autoThemeByModel ? "ON" : "off"}`}</span>
            </text>
          </box>
          <box onMouseDown={onToggleEikonPreset}>
            <text wrapMode="none">
              <span fg={p.secondary}>p</span>
              <span fg={p.textMuted}>{` Eikon:${state.eikonPreset}`}</span>
            </text>
          </box>
          <box
            onMouseDown={() => {
              const idx = EFFORT_ORDER.indexOf(state.effort);
              onSetEffort(EFFORT_ORDER[(idx + 1) % EFFORT_ORDER.length]);
            }}
          >
            <text wrapMode="none">
              <span fg={p.info}>e</span>
              <span fg={p.textMuted}>{` Effort:${state.effort}`}</span>
            </text>
          </box>
        </box>
        {width >= 92 ? (
          <box flexDirection="row" gap={1}>
            <box onMouseDown={onToggleSound}>
              <text wrapMode="none">
                <span fg={p.info}>s</span>
                <span fg={p.textMuted}>{` SFX:${state.soundEnabled ? "ON" : "off"}`}</span>
              </text>
            </box>
            <box onMouseDown={onToggleSidebar}>
              <text wrapMode="none">
                <span fg={p.info}>b</span>
                <span fg={p.textMuted}>{` Rail:${state.showSidebar ? "ON" : "off"}`}</span>
              </text>
            </box>
            <box onMouseDown={onToggleThought}>
              <text wrapMode="none">
                <span fg={p.info}>t</span>
                <span fg={p.textMuted}>{` Cloud:${state.showThoughtCloud ? "ON" : "off"}`}</span>
              </text>
            </box>
          </box>
        ) : null}
      </box>

      <box flexDirection={twoCol ? "row" : "column"} flexGrow={1} width="100%" gap={1}>
        {/* Theme Gallery + Live Palette Swatch */}
        <box
          flexDirection="column"
          flexGrow={1}
          flexBasis={0}
          backgroundColor={p.bgPanel}
          border
          borderStyle={previewTheme.borderStyle}
          borderColor={pane === "themes" ? p.borderActive : p.borderMuted}
          paddingLeft={1}
          paddingRight={1}
          title={
            previewThemeId && previewThemeId !== theme.id
              ? ` 1. Themes (${allThemes.length}) — Preview: ${previewTheme.id} (Enter apply · Esc revert) `
              : ` 1. Elemental & Studio Themes (${allThemes.length}) `
          }
          titleColor={pane === "themes" ? p.primary : p.textMuted}
          onMouseDown={() => setPane("themes")}
        >
          <select
            flexGrow={1}
            focused={focused && pane === "themes"}
            options={themeOptions}
            selectedIndex={activeThemeIdx}
            showDescription
            showScrollIndicator
            wrapSelection
            backgroundColor={p.bgPanel}
            textColor={p.text}
            selectedBackgroundColor={p.bgElevated}
            selectedTextColor={p.primary}
            descriptionColor={p.textMuted}
            selectedDescriptionColor={p.accent}
            onChange={(_, opt) => {
              if (opt?.value) setPreviewThemeId(String(opt.value));
            }}
            onSelect={(_, opt) => {
              if (opt?.value) {
                const chosen = String(opt.value);
                setPreviewThemeId(null);
                onSelectTheme(chosen);
              }
            }}
          />

          {/* Compact Palette Swatch + Sample Syntax Line */}
          <box
            flexDirection="column"
            flexShrink={0}
            backgroundColor={pp.bg}
            border={["top"]}
            borderStyle="single"
            borderColor={pp.borderMuted}
            paddingTop={0}
          >
            <text wrapMode="none">
              <span fg={pp.primary}>██ pri </span>
              <span fg={pp.secondary}>██ sec </span>
              <span fg={pp.accent}>██ acc </span>
              <span fg={pp.success}>██ ok </span>
              <span fg={pp.warning}>██ wrn </span>
              <span fg={pp.error}>██ err</span>
            </text>
            <text wrapMode="none">
              <span fg={pp.syntaxKeyword}>const </span>
              <span fg={pp.syntaxFunction}>orbit</span>
              <span fg={pp.textMuted}>: </span>
              <span fg={pp.syntaxType}>Element</span>
              <span fg={pp.accent}> = </span>
              <span fg={pp.syntaxString}>{`"${previewTheme.elementBadge}"`}</span>
              <span fg={pp.syntaxComment}>{` // ${previewTheme.borderStyle}`}</span>
            </text>
          </box>
        </box>

        {/* Right Column: Models + Modes */}
        <box flexDirection="column" flexGrow={1} flexBasis={0} gap={1}>
          <box
            flexDirection="column"
            flexGrow={2}
            backgroundColor={p.bgPanel}
            border
            borderStyle={previewTheme.borderStyle}
            borderColor={pane === "models" ? p.borderActive : p.borderMuted}
            paddingLeft={1}
            paddingRight={1}
            title={` 2. ACP Models (${state.models.length}) · Ctrl+O quick picker `}
            titleColor={pane === "models" ? p.primary : p.textMuted}
            onMouseDown={() => setPane("models")}
          >
            <select
              flexGrow={1}
              focused={focused && pane === "models"}
              options={modelOptions}
              selectedIndex={currentModelIdx}
              showDescription
              showScrollIndicator
              wrapSelection
              backgroundColor={p.bgPanel}
              textColor={p.text}
              selectedBackgroundColor={p.bgElevated}
              selectedTextColor={p.primary}
              descriptionColor={p.textMuted}
              selectedDescriptionColor={p.accent}
              onSelect={(_, opt) => {
                if (opt?.value) onSelectModel(String(opt.value));
              }}
            />
          </box>

          <box
            flexDirection="column"
            flexGrow={1}
            backgroundColor={p.bgPanel}
            border
            borderStyle={previewTheme.borderStyle}
            borderColor={pane === "modes" ? p.borderActive : p.borderMuted}
            paddingLeft={1}
            paddingRight={1}
            title=" 3. Execution Mode "
            titleColor={pane === "modes" ? p.primary : p.textMuted}
            onMouseDown={() => setPane("modes")}
          >
            <select
              flexGrow={1}
              focused={focused && pane === "modes"}
              options={modeOptions}
              selectedIndex={currentModeIdx}
              showDescription
              wrapSelection
              backgroundColor={p.bgPanel}
              textColor={p.text}
              selectedBackgroundColor={p.bgElevated}
              selectedTextColor={p.primary}
              descriptionColor={p.textMuted}
              selectedDescriptionColor={p.accent}
              onSelect={(_, opt) => {
                if (opt?.value) onSelectMode(String(opt.value));
              }}
            />
          </box>
        </box>
      </box>
    </box>
  );
}
