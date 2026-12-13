import type { SelectOption } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import { useMemo, useState } from "react";
import type { AppState } from "../store/appStore.js";
import { getAllThemes } from "../themes/builtins.js";
import type { AgyTheme } from "../themes/types.js";

type Pane = "themes" | "models" | "modes";

interface ConfigViewProps {
  state: AppState;
  theme: AgyTheme;
  focused: boolean;
  onSelectTheme: (themeId: string) => void;
  onSelectModel: (modelId: string) => void;
  onSelectMode: (modeId: string) => void;
  onToggleAutoMorph: () => void;
  onToggleEikonPreset: () => void;
  onToggleSound: () => void;
  onToggleSidebar: () => void;
  onToggleThought: () => void;
}

export function ConfigView({
  state,
  theme,
  focused,
  onSelectTheme,
  onSelectModel,
  onSelectMode,
  onToggleAutoMorph,
  onToggleEikonPreset,
  onToggleSound,
  onToggleSidebar,
  onToggleThought,
}: ConfigViewProps) {
  const p = theme.palette;
  const [pane, setPane] = useState<Pane>("themes");
  const allThemes = useMemo(() => getAllThemes(), [state.themeId]);

  useKeyboard((key) => {
    if (!focused) return;
    if (key.name === "tab") {
      setPane((prev) => (prev === "themes" ? "models" : prev === "models" ? "modes" : "themes"));
    } else if (key.name === "m") {
      onToggleAutoMorph();
    } else if (key.name === "p") {
      onToggleEikonPreset();
    } else if (key.name === "s") {
      onToggleSound();
    } else if (key.name === "b") {
      onToggleSidebar();
    } else if (key.name === "t") {
      onToggleThought();
    }
  });

  const themeOptions: SelectOption[] = allThemes.map((t) => ({
    name: `${t.id === theme.id ? "● " : "  "}[${t.elementBadge}] ${t.name}${t.source === "custom" ? " [json]" : ""}`,
    description: t.description,
    value: t.id,
  }));
  const currentThemeIdx = Math.max(
    0,
    allThemes.findIndex((t) => t.id === theme.id),
  );

  const modelOptions: SelectOption[] =
    state.models.length > 0
      ? state.models.map((m) => ({
          name: `${m.modelId === state.currentModelId ? "● " : "  "}${m.name}`,
          description: m.modelId,
          value: m.modelId,
        }))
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
      title=" ⚙ Elemental Themes, Models & Cockpit Settings "
      titleColor={p.primary}
    >
      <box
        flexDirection="row"
        justifyContent="space-between"
        backgroundColor={p.bgPanel}
        paddingLeft={1}
        paddingRight={1}
        height={1}
      >
        <text wrapMode="none">
          <span fg={p.primary}>Tab</span>
          <span fg={p.textMuted}> Pane · </span>
          <span fg={p.accent}>m</span>
          <span fg={p.textMuted}>{` Auto-Morph:${state.autoThemeByModel ? "ON" : "off"} · `}</span>
          <span fg={p.secondary}>p</span>
          <span fg={p.textMuted}>{` Eikon:${state.eikonPreset}`}</span>
        </text>
        <text wrapMode="none">
          <span fg={p.info}>s</span>
          <span fg={p.textMuted}>{` SFX:${state.soundEnabled ? "ON" : "off"} `}</span>
          <span fg={p.info}>b</span>
          <span fg={p.textMuted}>{` Rail:${state.showSidebar ? "ON" : "off"} `}</span>
          <span fg={p.info}>t</span>
          <span fg={p.textMuted}>{` Cloud:${state.showThoughtCloud ? "ON" : "off"}`}</span>
        </text>
      </box>

      <box flexDirection="row" flexGrow={1} width="100%" gap={1}>
        {/* Theme Gallery */}
        <box
          flexDirection="column"
          flexGrow={1}
          flexBasis={0}
          width="50%"
          backgroundColor={p.bgPanel}
          border
          borderStyle="single"
          borderColor={pane === "themes" ? p.borderActive : p.borderMuted}
          paddingLeft={1}
          paddingRight={1}
          title={` 1. Elemental & Studio Themes (${allThemes.length}) `}
          titleColor={pane === "themes" ? p.primary : p.textMuted}
          onMouseDown={() => setPane("themes")}
        >
          <select
            flexGrow={1}
            focused={focused && pane === "themes"}
            options={themeOptions}
            selectedIndex={currentThemeIdx}
            showDescription
            showScrollIndicator
            backgroundColor={p.bgPanel}
            textColor={p.text}
            selectedBackgroundColor={p.bgElevated}
            selectedTextColor={p.primary}
            descriptionColor={p.textMuted}
            selectedDescriptionColor={p.accent}
            onChange={(_, opt) => {
              if (opt?.value) onSelectTheme(String(opt.value));
            }}
            onSelect={(_, opt) => {
              if (opt?.value) onSelectTheme(String(opt.value));
            }}
          />
          <text wrapMode="none">
            <span fg={p.textMuted}>JSON themes: ~/.gemini/agy-tui/themes/</span>
          </text>
        </box>

        {/* Right Column: Models + Modes */}
        <box flexDirection="column" flexGrow={1} flexBasis={0} width="50%" gap={1}>
          <box
            flexDirection="column"
            flexGrow={2}
            backgroundColor={p.bgPanel}
            border
            borderStyle="single"
            borderColor={pane === "models" ? p.borderActive : p.borderMuted}
            paddingLeft={1}
            paddingRight={1}
            title={` 2. ACP Models (${state.models.length}) `}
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
            borderStyle="single"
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
