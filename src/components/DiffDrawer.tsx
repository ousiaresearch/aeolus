import { useMemo, useState } from "react";
import type { SyntaxStyle } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import { getSessionDiff, type SessionDiffSnapshot } from "../store/checkpoints.js";
import type { AgyTheme } from "../themes/types.js";
import { ModalFrame } from "../ui/ModalFrame.js";

interface DiffDrawerProps {
  cwd: string;
  baseSha?: string;
  theme: AgyTheme;
  syntaxStyle?: SyntaxStyle | null;
  terminalWidth?: number;
  terminalHeight?: number;
  initialSnapshot?: SessionDiffSnapshot | null;
  onClose: () => void;
}

export function DiffDrawer({
  cwd,
  baseSha,
  theme,
  syntaxStyle = null,
  terminalWidth = 110,
  terminalHeight = 34,
  initialSnapshot = null,
  onClose,
}: DiffDrawerProps) {
  const p = theme.palette;
  const [refreshTick, setRefreshTick] = useState(0);
  const [selectedIdx, setSelectedIdx] = useState(0);

  const snapshot = useMemo(() => {
    if (initialSnapshot && refreshTick === 0) return initialSnapshot;
    return getSessionDiff(cwd, baseSha);
  }, [cwd, baseSha, refreshTick, initialSnapshot]);

  const files = snapshot.files;
  const safeIdx = Math.max(0, Math.min(selectedIdx, Math.max(0, files.length - 1)));
  const current = files[safeIdx] ?? null;

  useKeyboard((key) => {
    if (key.name === "escape" || key.name === "q") {
      onClose();
      return;
    }
    if (key.name === "r") {
      setRefreshTick((n) => n + 1);
      return;
    }
    if (files.length > 0) {
      if (key.name === "down" || key.name === "j") {
        setSelectedIdx((i) => Math.min(files.length - 1, i + 1));
      } else if (key.name === "up" || key.name === "k") {
        setSelectedIdx((i) => Math.max(0, i - 1));
      }
    }
  });

  const modalW = Math.min(132, Math.max(66, terminalWidth - 6));
  const diffH = Math.max(8, Math.min(20, terminalHeight - 15));
  const diffView = modalW >= 112 ? "split" : "unified";

  return (
    <ModalFrame
      theme={theme}
      width={modalW}
      borderColor={p.primary}
      title={` ◈ SESSION DIFF DRAWER (${snapshot.baseLabel}) `}
      bottomTitle=" ↑/↓ or j/k file · r refresh · Esc/q close "
    >
      <box flexDirection="row" justifyContent="space-between" width="100%" flexShrink={0}>
        <text>
          <span fg={p.textBright}>
            <strong>{`${files.length} changed file${files.length === 1 ? "" : "s"}`}</strong>
          </span>
          <span fg={p.success}>{`  +${snapshot.totalAdded}`}</span>
          <span fg={p.error}>{` -${snapshot.totalRemoved}`}</span>
        </text>
        <text>
          <span fg={p.textMuted}>{`view: ${diffView}`}</span>
        </text>
      </box>

      {files.length === 0 ? (
        <box padding={1} backgroundColor={p.bg} border borderColor={p.borderMuted}>
          <text>
            <span fg={p.textMuted}>
              Working tree is clean relative to {snapshot.baseLabel}. Press r to refresh.
            </span>
          </text>
        </box>
      ) : (
        <box flexDirection="column" gap={1} width="100%">
          {/* Changed files strip */}
          <box
            flexDirection="column"
            height={Math.min(6, files.length) + 2}
            flexShrink={0}
            border
            borderStyle="single"
            borderColor={p.borderMuted}
            backgroundColor={p.bg}
            paddingLeft={1}
            paddingRight={1}
            title=" Changed Files "
            titleColor={p.textMuted}
          >
            <scrollbox maxHeight={Math.min(6, files.length)} backgroundColor={p.bg}>
              {files.map((f, idx) => {
                const active = idx === safeIdx;
                return (
                  <box
                    key={f.path}
                    flexDirection="row"
                    justifyContent="space-between"
                    backgroundColor={active ? p.bgElement : p.bg}
                    paddingLeft={1}
                    paddingRight={1}
                  >
                    <text wrapMode="none">
                      <span fg={active ? p.primary : p.text}>
                        {active ? "▸ " : "  "}
                        {f.path}
                      </span>
                    </text>
                    <text wrapMode="none">
                      <span fg={p.success}>{`+${f.added}`}</span>
                      <span fg={p.error}>{` -${f.removed}`}</span>
                    </text>
                  </box>
                );
              })}
            </scrollbox>
          </box>

          {/* Contextual diff viewer */}
          {current ? (
            <box
              flexDirection="column"
              height={diffH + 2}
              flexShrink={0}
              border
              borderStyle="single"
              borderColor={p.border}
              backgroundColor={p.bg}
              title={` ${current.path} (+${current.added} -${current.removed}) `}
              titleColor={p.accent}
            >
              <scrollbox maxHeight={diffH} backgroundColor={p.bg}>
                {syntaxStyle ? (
                  <diff
                    diff={current.diff}
                    view={diffView}
                    syntaxStyle={syntaxStyle}
                    showLineNumbers
                    addedBg={p.diffAdd}
                    removedBg={p.diffDel}
                  />
                ) : (
                  <box flexDirection="column">
                    {current.diff.split("\n").map((line, i) => {
                      const color = line.startsWith("+")
                        ? p.success
                        : line.startsWith("-")
                          ? p.error
                          : line.startsWith("@@")
                            ? p.accent
                            : p.text;
                      return (
                        <text key={i}>
                          <span fg={color}>{line}</span>
                        </text>
                      );
                    })}
                  </box>
                )}
              </scrollbox>
            </box>
          ) : null}
        </box>
      )}
    </ModalFrame>
  );
}
