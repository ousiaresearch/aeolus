import type { SelectOption } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import { getAllThemes } from "../themes/builtins.js";
import type { AgyTheme } from "../themes/types.js";

export interface PaletteAction {
  id: string;
  label: string;
  description: string;
}

interface CommandPaletteProps {
  theme: AgyTheme;
  onExecute: (actionId: string) => void;
  onClose: () => void;
}

export function CommandPalette({ theme, onExecute, onClose }: CommandPaletteProps) {
  const p = theme.palette;
  const themes = getAllThemes();

  useKeyboard((key) => {
    if (key.name === "escape") {
      onClose();
    }
  });

  const actions: PaletteAction[] = [
    { id: "tab:chat", label: "◈ Switch to Chat", description: "Editorial conversation stream (Alt+1)" },
    { id: "tab:context", label: "◔ Open Context Visualizer", description: "Token breakdown & cache hit rate (Alt+2)" },
    { id: "tab:sessions", label: "☰ Browse Saved Sessions", description: "Resume or fork any agy session (Alt+3)" },
    { id: "tab:customizations", label: "❖ Inspect Skills, Agents, Hooks & MCP", description: "Local customization dashboard (Alt+4)" },
    { id: "tab:config", label: "⚙ Open Elemental Themes & Model Picker", description: "Live themes, 20+ models, modes (Alt+5)" },
    { id: "tab:eikons", label: "⣿ Open Eikon Studio", description: "Browse .eikon files, braille/d30, Risomorphism quality gate (Alt+6)" },
    { id: "toggle:preset", label: "⣿ Flip Eikon Preset (braille ↔ d30)", description: "Switch active Risomorphism-1911 preset" },
    { id: "toggle:morph", label: "✦ Toggle Model Auto-Morph", description: "Auto-match element theme & Eikon to active Gemini model" },
    { id: "cmd:new", label: "✦ Start New Session", description: "Open a clean agy acp session" },
    { id: "cmd:fork", label: "⎇ Fork Current Session", description: "Branch conversation into a new session" },
    { id: "toggle:sidebar", label: "◫ Toggle Right Eikon Stage Rail", description: "Show/hide 48×24 Eikon stage & plan (Ctrl+B)" },
    { id: "toggle:thought", label: "☁ Toggle Thought Cloud", description: "Show/hide streaming reasoning blocks (Ctrl+T)" },
    { id: "toggle:sound", label: "♪ Toggle macOS Sound Chimes", description: "Play Glass/Ping/Basso on events" },
    ...themes.map((t) => ({
      id: `theme:${t.id}`,
      label: `[${t.elementBadge}] ${t.name}`,
      description: t.description,
    })),
    { id: "cmd:quit", label: "✖ Quit agy-tui", description: "Cleanly close agy acp and exit" },
  ];

  const options: SelectOption[] = actions.map((a) => ({
    name: a.label,
    description: a.description,
    value: a.id,
  }));

  return (
    <box
      position="absolute"
      top={0}
      left={0}
      width="100%"
      height="100%"
      alignItems="center"
      justifyContent="center"
    >
      <box
        flexDirection="column"
        width={72}
        maxWidth="92%"
        height={22}
        backgroundColor={p.bgElevated}
        border
        borderStyle="single"
        borderColor={p.primary}
        padding={1}
        gap={1}
        title={` ${theme.elementBadge} · Command Palette (Esc to close) `}
        titleColor={p.primary}
      >
        <select
          flexGrow={1}
          focused
          options={options}
          showDescription
          showScrollIndicator
          backgroundColor={p.bgPanel}
          textColor={p.text}
          selectedBackgroundColor={p.bgElement}
          selectedTextColor={p.primary}
          descriptionColor={p.textMuted}
          selectedDescriptionColor={p.accent}
          onSelect={(_, opt) => {
            if (opt?.value) onExecute(String(opt.value));
          }}
        />
      </box>
    </box>
  );
}
