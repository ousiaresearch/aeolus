import { useKeyboard } from "@opentui/react";
import type { AppState } from "../store/appStore.js";
import type { AgyTheme } from "../themes/types.js";
import { ModalFrame } from "../ui/ModalFrame.js";
import { fmtTokens } from "../utils/format.js";

interface DiagnosticsDrawerProps {
  state: AppState;
  theme: AgyTheme;
  terminalWidth: number;
  onCopyLogs?: () => void;
  onClose: () => void;
}

export function DiagnosticsDrawer({
  state,
  theme,
  terminalWidth,
  onCopyLogs,
  onClose,
}: DiagnosticsDrawerProps) {
  const p = theme.palette;

  useKeyboard((key) => {
    if (key.name === "escape" || key.name === "q") {
      onClose();
    } else if (key.name === "c" && onCopyLogs) {
      onCopyLogs();
    }
  });

  const modalW = Math.min(86, Math.max(54, terminalWidth - 8));

  return (
    <ModalFrame
      theme={theme}
      width={modalW}
      title={` ⎙ ACP & Stderr Diagnostics (Alt+L) — ${state.stderrLogs.length} lines `}
      bottomTitle=" ↑↓ scroll · c copy logs · Esc close "
      borderColor={p.info}
      onClose={onClose}
    >
      <box
        flexDirection="column"
        flexShrink={0}
        backgroundColor={p.bgPanel}
        paddingLeft={1}
        paddingRight={1}
      >
        <text wrapMode="none">
          <span fg={p.textMuted}>Agent: </span>
          <span fg={p.textBright}>{state.agentInfo}</span>
          <span fg={p.borderMuted}> │ </span>
          <span fg={p.textMuted}>Status: </span>
          <span fg={state.activity === "error" ? p.error : p.success}>
            {`${state.activity} (${state.statusNote})`}
          </span>
        </text>
        <text wrapMode="none">
          <span fg={p.textMuted}>Session: </span>
          <span fg={p.info}>{state.sessionId ?? "none"}</span>
          <span fg={p.borderMuted}> │ </span>
          <span fg={p.textMuted}>Pin: </span>
          <span fg={p.accent}>
            {`${fmtTokens(state.tokenGuard.softContextPinTokens)}/${fmtTokens(state.tokenGuard.hardContextPinTokens)}`}
          </span>
          <span fg={p.borderMuted}> │ </span>
          <span fg={p.textMuted}>CWD: </span>
          <span fg={p.text}>{state.cwd}</span>
        </text>
      </box>

      <box
        flexDirection="column"
        height={14}
        flexShrink={0}
        backgroundColor={p.bg}
        border
        borderStyle="single"
        borderColor={p.borderMuted}
        paddingLeft={1}
        paddingRight={1}
        title=" agy acp stderr tail "
        titleColor={p.textMuted}
      >
        <scrollbox flexGrow={1} focused stickyScroll stickyStart="bottom">
          {state.stderrLogs.length === 0 ? (
            <text>
              <span fg={p.textMuted}>No stderr output recorded from agy acp in this session.</span>
            </text>
          ) : (
            state.stderrLogs.map((line, i) => (
              <text key={i}>
                <span fg={p.textMuted}>{`${String(i + 1).padStart(2, "0")} `}</span>
                <span fg={/error|fatal|fail/i.test(line) ? p.error : p.text}>{line}</span>
              </text>
            ))
          )}
        </scrollbox>
      </box>
    </ModalFrame>
  );
}
