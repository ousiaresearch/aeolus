import type { SelectOption } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import { useState } from "react";
import type { AcpSessionSummary } from "../acp/types.js";
import type { AppState } from "../store/appStore.js";
import type { AgyTheme } from "../themes/types.js";
import { fmtRelativeTime, truncate } from "../utils/format.js";

interface SessionsViewProps {
  state: AppState;
  theme: AgyTheme;
  focused: boolean;
  onResume: (session: AcpSessionSummary) => void;
  onFork: (session: AcpSessionSummary) => void;
  onNewSession: () => void;
  onRefresh: () => void;
}

export function SessionsView({
  state,
  theme,
  focused,
  onResume,
  onFork,
  onNewSession,
  onRefresh,
}: SessionsViewProps) {
  const p = theme.palette;
  const [selectedIndex, setSelectedIndex] = useState(0);

  useKeyboard((key) => {
    if (!focused) return;
    const chosen = state.sessions[selectedIndex];
    if (key.name === "n") {
      onNewSession();
    } else if (key.name === "r") {
      onRefresh();
    } else if (key.name === "f" && chosen) {
      onFork(chosen);
    }
  });

  const options: SelectOption[] = state.sessions.map((s) => {
    const isCurrent = s.sessionId === state.sessionId;
    const prefix = isCurrent ? "● " : "  ";
    const title = s.title?.trim() || "(untitled conversation)";
    const when = fmtRelativeTime(s.updatedAt);
    return {
      name: `${prefix}${truncate(title, 54)}`,
      description: `${s.sessionId.slice(0, 8)} · ${when || "saved"} · ${truncate(s.cwd, 52)}`,
      value: s.sessionId,
    };
  });

  return (
    <box
      flexDirection="column"
      flexGrow={1}
      height="100%"
      backgroundColor={p.bg}
      border
      borderStyle={theme.borderStyle}
      borderColor={p.border}
      padding={1}
      gap={1}
      title={` ☰ Saved Antigravity Sessions (${state.sessions.length}) `}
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
        <text>
          <span fg={p.primary}>Enter</span>
          <span fg={p.textMuted}> Resume  ·  </span>
          <span fg={p.accent}>f</span>
          <span fg={p.textMuted}> Fork  ·  </span>
          <span fg={p.success}>n</span>
          <span fg={p.textMuted}> New Session  ·  </span>
          <span fg={p.info}>r</span>
          <span fg={p.textMuted}> Refresh</span>
        </text>
        <text>
          <span fg={p.textMuted}>
            {state.sessionId ? `Active: ${state.sessionId.slice(0, 8)}` : "No active session"}
          </span>
        </text>
      </box>

      {options.length === 0 ? (
        <box
          flexGrow={1}
          alignItems="center"
          justifyContent="center"
          backgroundColor={p.bgPanel}
          border
          borderStyle="single"
          borderColor={p.borderMuted}
        >
          <text>
            <span fg={p.textMuted}>No saved sessions loaded yet. Press 'r' to refresh or 'n' for new.</span>
          </text>
        </box>
      ) : (
        <box
          flexGrow={1}
          backgroundColor={p.bgPanel}
          border
          borderStyle="single"
          borderColor={p.borderActive}
          paddingLeft={1}
          paddingRight={1}
        >
          <select
            flexGrow={1}
            focused={focused}
            options={options}
            selectedIndex={Math.min(selectedIndex, Math.max(0, options.length - 1))}
            showDescription
            showScrollIndicator
            backgroundColor={p.bgPanel}
            textColor={p.text}
            selectedBackgroundColor={p.bgElevated}
            selectedTextColor={p.primary}
            descriptionColor={p.textMuted}
            selectedDescriptionColor={p.accent}
            onChange={(idx) => setSelectedIndex(idx)}
            onSelect={(idx) => {
              const target = state.sessions[idx];
              if (target) onResume(target);
            }}
          />
        </box>
      )}
    </box>
  );
}
