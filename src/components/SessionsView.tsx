import type { SelectOption } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import { useMemo, useState } from "react";
import type { AcpSessionSummary } from "../acp/types.js";
import type { AppState } from "../store/appStore.js";
import type { AgyTheme } from "../themes/types.js";
import { fmtRelativeTime, truncate } from "../utils/format.js";

interface SessionsViewProps {
  state: AppState;
  theme: AgyTheme;
  width: number;
  focused: boolean;
  onResume: (session: AcpSessionSummary) => void;
  onFork: (session: AcpSessionSummary) => void;
  onNewSession: () => void;
  onRefresh: () => void;
}

export function SessionsView({
  state,
  theme,
  width,
  focused,
  onResume,
  onFork,
  onNewSession,
  onRefresh,
}: SessionsViewProps) {
  const p = theme.palette;
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [filterText, setFilterText] = useState("");
  const [filtering, setFiltering] = useState(false);

  const filtered = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return state.sessions;
    return state.sessions.filter(
      (s) =>
        (s.title ?? "").toLowerCase().includes(q) ||
        s.cwd.toLowerCase().includes(q) ||
        s.sessionId.toLowerCase().includes(q),
    );
  }, [state.sessions, filterText]);

  const safeIndex = Math.min(selectedIndex, Math.max(0, filtered.length - 1));
  const selectedSession = filtered[safeIndex];

  useKeyboard((key) => {
    if (!focused) return;
    if (filtering) {
      if (key.name === "escape" || key.name === "return" || key.name === "enter") {
        setFiltering(false);
      }
      return;
    }
    if (key.sequence === "/") {
      setFiltering(true);
      return;
    }
    if (key.name === "escape" && filterText) {
      setFilterText("");
      return;
    }
    if (key.name === "n") {
      onNewSession();
    } else if (key.name === "r") {
      onRefresh();
    } else if (key.name === "f" && selectedSession) {
      onFork(selectedSession);
    }
  });

  const showDetailPane = width >= 94 && filtered.length > 0;
  const listNameBudget = showDetailPane ? Math.max(24, Math.floor(width * 0.48) - 8) : Math.max(28, width - 16);

  const options: SelectOption[] = filtered.map((s) => {
    const isCurrent = s.sessionId === state.sessionId;
    const prefix = isCurrent ? "● " : "  ";
    const title = s.title?.trim() || "(untitled conversation)";
    const when = fmtRelativeTime(s.updatedAt);
    return {
      name: `${prefix}${truncate(title, listNameBudget)}`,
      description: `${s.sessionId.slice(0, 8)} · ${when || "saved"} · ${truncate(s.cwd, listNameBudget)}`,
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
      title={` ☰ Saved Antigravity Sessions (${filtered.length}${filterText ? `/${state.sessions.length}` : ""}) `}
      titleColor={p.primary}
    >
      {/* Action Bar */}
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
          <box onMouseDown={() => selectedSession && onResume(selectedSession)}>
            <text wrapMode="none">
              <span fg={p.primary}>Enter</span>
              <span fg={p.textMuted}> Resume</span>
            </text>
          </box>
          <box onMouseDown={() => selectedSession && onFork(selectedSession)}>
            <text wrapMode="none">
              <span fg={p.accent}>f</span>
              <span fg={p.textMuted}> Fork</span>
            </text>
          </box>
          <box onMouseDown={onNewSession}>
            <text wrapMode="none">
              <span fg={p.success}>n</span>
              <span fg={p.textMuted}> New</span>
            </text>
          </box>
          <box onMouseDown={onRefresh}>
            <text wrapMode="none">
              <span fg={p.info}>r</span>
              <span fg={p.textMuted}>{state.isRefreshingSessions ? " Refreshing…" : " Refresh"}</span>
            </text>
          </box>
          <box onMouseDown={() => setFiltering(true)}>
            <text wrapMode="none">
              <span fg={p.secondary}>/</span>
              <span fg={p.textMuted}> Filter</span>
            </text>
          </box>
        </box>
        <text wrapMode="none">
          <span fg={p.textMuted}>
            {state.sessionId ? `Active: ${state.sessionId.slice(0, 8)}` : "No active session"}
          </span>
        </text>
      </box>

      {/* Filter Bar (when active or non-empty) */}
      {filtering || filterText ? (
        <box
          flexDirection="row"
          alignItems="center"
          height={1}
          flexShrink={0}
          backgroundColor={p.bgElevated}
          paddingLeft={1}
          paddingRight={1}
          gap={1}
        >
          <text wrapMode="none">
            <span fg={p.primary}>Filter:</span>
          </text>
          <input
            flexGrow={1}
            value={filterText}
            focused={focused && filtering}
            placeholder="Match title, workspace path, or session ID..."
            backgroundColor={p.bgElevated}
            textColor={p.textBright}
            placeholderColor={p.textMuted}
            onInput={(v) => {
              setFilterText(v);
              setSelectedIndex(0);
            }}
            onSubmit={() => setFiltering(false)}
          />
          <text wrapMode="none">
            <span fg={p.textMuted}>Enter/Esc done</span>
          </text>
        </box>
      ) : null}

      {options.length === 0 ? (
        <box
          flexGrow={1}
          alignItems="center"
          justifyContent="center"
          backgroundColor={p.bgPanel}
          border
          borderStyle={theme.borderStyle}
          borderColor={p.borderMuted}
        >
          <text>
            <span fg={p.textMuted}>
              {filterText
                ? `No sessions matching "${filterText}". Press Esc to clear filter.`
                : "No saved sessions loaded yet. Press 'r' to refresh or 'n' for new."}
            </span>
          </text>
        </box>
      ) : (
        <box flexDirection="row" flexGrow={1} gap={1}>
          <box
            flexGrow={3}
            flexBasis={0}
            backgroundColor={p.bgPanel}
            border
            borderStyle={theme.borderStyle}
            borderColor={p.borderActive}
            paddingLeft={1}
            paddingRight={1}
          >
            <select
              flexGrow={1}
              focused={focused && !filtering}
              options={options}
              selectedIndex={safeIndex}
              showDescription
              showScrollIndicator
              wrapSelection
              backgroundColor={p.bgPanel}
              textColor={p.text}
              selectedBackgroundColor={p.bgElevated}
              selectedTextColor={p.primary}
              descriptionColor={p.textMuted}
              selectedDescriptionColor={p.accent}
              onChange={(idx) => setSelectedIndex(idx)}
              onSelect={(idx) => {
                const target = filtered[idx];
                if (target) onResume(target);
              }}
            />
          </box>

          {showDetailPane && selectedSession ? (
            <box
              flexDirection="column"
              flexGrow={2}
              flexBasis={0}
              backgroundColor={p.bgPanel}
              border
              borderStyle={theme.borderStyle}
              borderColor={p.border}
              padding={1}
              gap={1}
              title=" Session Inspector "
              titleColor={p.secondary}
            >
              <text>
                <span fg={p.textBright}>
                  <strong>{selectedSession.title?.trim() || "(untitled conversation)"}</strong>
                </span>
              </text>
              <box flexDirection="column" gap={0}>
                <text>
                  <span fg={p.textMuted}>ID: </span>
                  <span fg={p.info}>{selectedSession.sessionId}</span>
                </text>
                <text>
                  <span fg={p.textMuted}>Updated: </span>
                  <span fg={p.text}>
                    {selectedSession.updatedAt
                      ? `${fmtRelativeTime(selectedSession.updatedAt)} (${selectedSession.updatedAt})`
                      : "unknown"}
                  </span>
                </text>
                <text>
                  <span fg={p.textMuted}>Workspace: </span>
                  <span fg={selectedSession.cwd === state.cwd ? p.success : p.text}>
                    {selectedSession.cwd}
                  </span>
                </text>
                <text>
                  <span fg={p.textMuted}>Status: </span>
                  <span fg={selectedSession.sessionId === state.sessionId ? p.primary : p.textMuted}>
                    {selectedSession.sessionId === state.sessionId ? "● Active in cockpit" : "Saved"}
                  </span>
                </text>
              </box>
            </box>
          ) : null}
        </box>
      )}
    </box>
  );
}
