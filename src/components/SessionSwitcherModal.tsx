import { useKeyboard } from "@opentui/react";
import { useMemo, useState } from "react";
import type { AcpSessionSummary } from "../acp/types.js";
import type { AppState } from "../store/appStore.js";
import type { AgyTheme } from "../themes/types.js";
import { ModalFrame } from "../ui/ModalFrame.js";
import { fmtRelativeTime, truncate } from "../utils/format.js";

interface SessionSwitcherModalProps {
  state: AppState;
  theme: AgyTheme;
  terminalWidth: number;
  onNewSession: () => void;
  onResume: (session: AcpSessionSummary) => void;
  onFork: (session: AcpSessionSummary) => void;
  onRefresh: () => void;
  onClose: () => void;
}

type SwitcherRow =
  | { kind: "new" }
  | { kind: "session"; session: AcpSessionSummary };

export function SessionSwitcherModal({
  state,
  theme,
  terminalWidth,
  onNewSession,
  onResume,
  onFork,
  onRefresh,
  onClose,
}: SessionSwitcherModalProps) {
  const p = theme.palette;
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);

  const rows = useMemo<SwitcherRow[]>(() => {
    const q = query.trim().toLowerCase();
    const matched = q
      ? state.sessions.filter(
          (s) =>
            (s.title ?? "").toLowerCase().includes(q) ||
            s.cwd.toLowerCase().includes(q) ||
            s.sessionId.toLowerCase().includes(q),
        )
      : state.sessions;
    return [{ kind: "new" }, ...matched.map((session): SwitcherRow => ({ kind: "session", session }))];
  }, [state.sessions, query]);

  const safeIdx = Math.min(selectedIdx, Math.max(0, rows.length - 1));
  const highlighted = rows[safeIdx];
  const VISIBLE = 11;
  const winStart = Math.max(
    0,
    Math.min(Math.max(0, rows.length - VISIBLE), safeIdx - Math.floor(VISIBLE / 2)),
  );
  const visible = rows.slice(winStart, winStart + VISIBLE);

  const activate = (row?: SwitcherRow) => {
    if (!row) return;
    if (row.kind === "new") {
      onNewSession();
    } else {
      onResume(row.session);
    }
    onClose();
  };

  useKeyboard((key) => {
    if (key.name === "escape") {
      if (query) {
        setQuery("");
        setSelectedIdx(0);
      } else {
        onClose();
      }
      return;
    }
    if (key.name === "down" || (key.ctrl && key.name === "n")) {
      setSelectedIdx((i) => (i + 1) % rows.length);
      return;
    }
    if (key.name === "up" || (key.ctrl && key.name === "p")) {
      setSelectedIdx((i) => (i - 1 + rows.length) % rows.length);
      return;
    }
    if (key.ctrl && key.name === "f" && highlighted?.kind === "session") {
      onFork(highlighted.session);
      onClose();
      return;
    }
    if (key.ctrl && key.name === "r") {
      onRefresh();
      return;
    }
    if (key.name === "return" || key.name === "enter") {
      activate(highlighted);
    }
  });

  const modalW = Math.min(78, Math.max(52, terminalWidth - 8));

  return (
    <ModalFrame
      theme={theme}
      width={modalW}
      title={` ☰ Quick Session Switcher (Ctrl+X) — ${state.sessions.length} saved `}
      bottomTitle=" ↑↓ select · Enter open · Ctrl+F fork · Ctrl+R refresh · Esc close "
      borderColor={p.secondary}
      onClose={onClose}
    >
      <box
        flexDirection="row"
        alignItems="center"
        height={1}
        flexShrink={0}
        backgroundColor={p.bgPanel}
        paddingLeft={1}
        paddingRight={1}
        gap={1}
      >
        <text wrapMode="none">
          <span fg={p.secondary}>
            <strong>⌕</strong>
          </span>
        </text>
        <input
          flexGrow={1}
          focused
          value={query}
          placeholder="Filter sessions by title, workspace path, or ID..."
          backgroundColor={p.bgPanel}
          textColor={p.textBright}
          placeholderColor={p.textMuted}
          onInput={(v) => {
            setQuery(v);
            setSelectedIdx(0);
          }}
          onSubmit={() => activate(highlighted)}
        />
      </box>

      <box
        flexDirection="column"
        height={VISIBLE}
        flexShrink={0}
        backgroundColor={p.bgPanel}
        paddingLeft={1}
        paddingRight={1}
      >
        {visible.map((row, idx) => {
          const absIdx = winStart + idx;
          const active = absIdx === safeIdx;
          if (row.kind === "new") {
            return (
              <box
                key="__new__"
                flexDirection="row"
                height={1}
                width="100%"
                backgroundColor={active ? p.bgElement : p.bgPanel}
                onMouseDown={() => activate(row)}
              >
                <text wrapMode="none">
                  <span fg={active ? p.primary : p.textMuted}>{active ? "▸ " : "  "}</span>
                  <span fg={p.success}>
                    <strong>+ Start New Antigravity Session</strong>
                  </span>
                </text>
              </box>
            );
          }
          const s = row.session;
          const isCurrent = s.sessionId === state.sessionId;
          const titleW = Math.max(24, Math.floor(modalW * 0.48));
          const when = fmtRelativeTime(s.updatedAt) || "saved";
          return (
            <box
              key={s.sessionId}
              flexDirection="row"
              height={1}
              width="100%"
              backgroundColor={active ? p.bgElement : p.bgPanel}
              onMouseDown={() => activate(row)}
            >
              <text wrapMode="none">
                <span fg={active ? p.primary : p.textMuted}>{active ? "▸ " : "  "}</span>
                <span fg={isCurrent ? p.primary : p.textMuted}>{isCurrent ? "● " : "  "}</span>
                <span fg={active ? p.textBright : p.text}>
                  {truncate(s.title?.trim() || "(untitled)", titleW).padEnd(titleW)}
                </span>
                <span fg={p.accent}>{` ${when.padEnd(8)}`}</span>
                <span fg={p.textMuted}>{` ${s.sessionId.slice(0, 8)}`}</span>
              </text>
            </box>
          );
        })}
      </box>
    </ModalFrame>
  );
}
