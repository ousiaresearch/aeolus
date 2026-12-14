import { useState } from "react";
import { pathToFiletype, type SyntaxStyle } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import {
  approvePendingWrite,
  computeSimpleDiffPreview,
  listPendingWrites,
  rejectPendingWrite,
  type PendingWriteRecord,
} from "../store/pendingWrites.js";
import type { AgyTheme } from "../themes/types.js";
import { ModalFrame } from "../ui/ModalFrame.js";

interface PendingWritesModalProps {
  theme: AgyTheme;
  syntaxStyle?: SyntaxStyle | null;
  terminalWidth?: number;
  initialRecords?: PendingWriteRecord[];
  onResolved?: (action: "approved" | "rejected", record: PendingWriteRecord) => void;
  onClose: () => void;
}

export function PendingWritesModal({
  theme,
  syntaxStyle = null,
  terminalWidth = 100,
  initialRecords,
  onResolved,
  onClose,
}: PendingWritesModalProps) {
  const p = theme.palette;
  const [records, setRecords] = useState<PendingWriteRecord[]>(
    () => initialRecords ?? listPendingWrites(),
  );
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [feedback, setFeedback] = useState<string>("");

  const safeIdx = Math.max(0, Math.min(selectedIdx, Math.max(0, records.length - 1)));
  const current = records[safeIdx] ?? null;

  const refresh = () => {
    setRecords(listPendingWrites());
  };

  useKeyboard((key) => {
    if (key.name === "escape" || key.name === "q") {
      onClose();
      return;
    }
    if (records.length === 0) return;
    if (key.name === "down" || key.name === "j") {
      setSelectedIdx((i) => Math.min(records.length - 1, i + 1));
    } else if (key.name === "up" || key.name === "k") {
      setSelectedIdx((i) => Math.max(0, i - 1));
    } else if (key.name === "a" && current) {
      const res = approvePendingWrite(current.id);
      if (res.ok && res.record) {
        setFeedback(`Approved ${current.id} → ${current.targetPath}`);
        onResolved?.("approved", res.record);
        refresh();
      } else {
        setFeedback(`Failed: ${res.error ?? "unknown error"}`);
      }
    } else if (key.name === "x" && current) {
      const res = rejectPendingWrite(current.id);
      if (res.ok && res.record) {
        setFeedback(`Rejected ${current.id}`);
        onResolved?.("rejected", res.record);
        refresh();
      }
    }
  });

  const modalW = Math.min(96, Math.max(58, terminalWidth - 8));

  return (
    <ModalFrame
      theme={theme}
      width={modalW}
      borderColor={p.warning}
      title=" ◈ STAGED WRITE APPROVALS (MEMORY / SKILL) "
      bottomTitle=" ↑/↓ pick · a approve & write · x reject · Esc close "
    >
      {feedback ? (
        <text>
          <span fg={p.info}>{feedback}</span>
        </text>
      ) : null}

      {records.length === 0 ? (
        <box padding={1} backgroundColor={p.bg} border borderColor={p.borderMuted}>
          <text>
            <span fg={p.textMuted}>
              No staged writes pending approval in ~/.gemini/aeolus/pending/.
            </span>
          </text>
        </box>
      ) : (
        <box flexDirection="column" gap={1} width="100%">
          <box
            flexDirection="column"
            height={Math.min(5, records.length) + 2}
            flexShrink={0}
            border
            borderColor={p.borderMuted}
            backgroundColor={p.bg}
            paddingLeft={1}
            paddingRight={1}
            title={` Pending (${records.length}) `}
            titleColor={p.textMuted}
          >
            {records.slice(0, 5).map((rec, idx) => {
              const active = idx === safeIdx;
              return (
                <text key={rec.id} wrapMode="none">
                  <span fg={active ? p.primary : p.text}>
                    {active ? "▸ " : "  "}
                    {`[${rec.kind.toUpperCase()}] ${rec.summary} (${rec.id})`}
                  </span>
                </text>
              );
            })}
          </box>

          {current ? (
            <box
              flexDirection="column"
              border
              borderColor={p.border}
              backgroundColor={p.bg}
              paddingLeft={1}
              paddingRight={1}
              height={12}
              flexShrink={0}
              title={` Diff Preview: ${current.targetPath} `}
              titleColor={p.accent}
            >
              <scrollbox maxHeight={10} backgroundColor={p.bg}>
                {syntaxStyle ? (
                  <code
                    content={computeSimpleDiffPreview(current.beforeContent, current.afterContent)}
                    filetype={pathToFiletype(current.targetPath) ?? "diff"}
                    syntaxStyle={syntaxStyle}
                    conceal={false}
                  />
                ) : (
                  computeSimpleDiffPreview(current.beforeContent, current.afterContent)
                    .split("\n")
                    .map((line, idx) => {
                      const color = line.startsWith("+")
                        ? p.success
                        : line.startsWith("-")
                          ? p.error
                          : p.textMuted;
                      return (
                        <text key={idx}>
                          <span fg={color}>{line}</span>
                        </text>
                      );
                    })
                )}
              </scrollbox>
            </box>
          ) : null}
        </box>
      )}
    </ModalFrame>
  );
}
