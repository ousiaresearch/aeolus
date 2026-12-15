import { useState } from "react";
import type { SyntaxStyle } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import {
  commitPendingHatch,
  getLatestPendingHatch,
  skipOnboarding,
  updatePendingHatchStatus,
  type CommitHatchResult,
  type PendingHatchRecord,
} from "../store/onboarding.js";
import { getActiveProfile } from "../store/profile.js";
import type { AgyTheme } from "../themes/types.js";
import { ModalFrame } from "../ui/ModalFrame.js";

export interface HatchCardModalProps {
  theme: AgyTheme;
  syntaxStyle?: SyntaxStyle | null;
  terminalWidth?: number;
  terminalHeight?: number;
  initialRecord?: PendingHatchRecord | null;
  onboardingDir?: string;
  onApproved?: (result: CommitHatchResult) => void;
  onTweak?: (record: PendingHatchRecord) => void;
  onSkipped?: () => void;
  onClose: () => void;
}

export function HatchCardModal({
  theme,
  syntaxStyle = null,
  terminalWidth = 100,
  terminalHeight = 32,
  initialRecord,
  onboardingDir,
  onApproved,
  onTweak,
  onSkipped,
  onClose,
}: HatchCardModalProps) {
  const p = theme.palette;
  const [record] = useState<PendingHatchRecord | null>(() =>
    initialRecord !== undefined ? initialRecord : getLatestPendingHatch(onboardingDir),
  );
  const [selectedFileIdx, setSelectedFileIdx] = useState(0);
  const [feedback, setFeedback] = useState("");

  const files = record?.files ?? [];
  const safeIdx = Math.max(0, Math.min(selectedFileIdx, Math.max(0, files.length - 1)));
  const currentFile = files[safeIdx] ?? null;

  useKeyboard((key) => {
    if (key.name === "escape" || key.name === "q") {
      onClose();
      return;
    }
    if (!record) return;
    if (key.name === "down" || key.name === "j" || key.name === "tab") {
      setSelectedFileIdx((i) => (files.length > 0 ? (i + 1) % files.length : 0));
    } else if (key.name === "up" || key.name === "k") {
      setSelectedFileIdx((i) => (files.length > 0 ? (i - 1 + files.length) % files.length : 0));
    } else if (key.name === "a" || key.name === "return") {
      const res = commitPendingHatch(record.id, { dir: onboardingDir, surface: "tui" });
      if (res.ok) {
        onApproved?.(res);
        onClose();
      } else {
        setFeedback(`Activation failed: ${res.message}`);
      }
    } else if (key.name === "t") {
      const updated = updatePendingHatchStatus(record.id, "tweaking", onboardingDir) ?? record;
      onTweak?.(updated);
      onClose();
    } else if (key.name === "s" || key.name === "x") {
      skipOnboarding(onboardingDir, { surface: "tui" });
      onSkipped?.();
      onClose();
    }
  });

  const modalW = Math.min(98, Math.max(60, terminalWidth - 8));
  const previewHeight = Math.max(8, Math.min(16, terminalHeight - 16));
  const profile = getActiveProfile();
  const totalTokens = files.reduce((sum, f) => sum + f.tokens, 0);

  return (
    <ModalFrame
      theme={theme}
      width={modalW}
      borderColor={p.primary}
      title=" 🌬 AEOLUS HATCH CARD — READY TO ACTIVATE "
      bottomTitle=" ↑/↓/Tab file · a/Enter hatch & activate · t tweak · s skip · Esc close "
    >
      {feedback ? (
        <text>
          <span fg={p.warning}>{feedback}</span>
        </text>
      ) : null}

      {!record ? (
        <box padding={1} backgroundColor={p.bg} border borderColor={p.borderMuted}>
          <text>
            <span fg={p.textMuted}>
              No staged Hatch Card waiting right now. Run /onboard to start First-Breath onboarding.
            </span>
          </text>
        </box>
      ) : (
        <box flexDirection="column" gap={1} width="100%">
          {/* Identity Summary Header */}
          <box
            flexDirection="column"
            border
            borderColor={p.borderMuted}
            backgroundColor={p.bg}
            paddingLeft={1}
            paddingRight={1}
            gap={0}
            title={` Summary · ${profile ? `${profile} · ` : ""}${record.agentType} · ~${totalTokens} tok `}
            titleColor={p.accent}
          >
            {record.summary.agentName ? (
              <text>
                <span fg={p.textMuted}>Name: </span>
                <span fg={p.primary}>
                  <strong>
                    {record.summary.agentName}
                    {record.summary.sigil ? ` (${record.summary.sigil})` : ""}
                  </strong>
                </span>
              </text>
            ) : null}
            {record.summary.vibe ? (
              <text>
                <span fg={p.textMuted}>Vibe: </span>
                <span fg={p.text}>{record.summary.vibe}</span>
              </text>
            ) : null}
            {record.summary.userName ? (
              <text>
                <span fg={p.textMuted}>Human: </span>
                <span fg={p.textBright}>{record.summary.userName}</span>
              </text>
            ) : null}
            {record.warnings.length > 0 ? (
              <text>
                <span fg={p.warning}>{`⚠ ${record.warnings.slice(0, 2).join("; ")}`}</span>
              </text>
            ) : null}
          </box>

          {/* Core Files Picker */}
          <box
            flexDirection="column"
            height={Math.min(5, files.length) + 2}
            flexShrink={0}
            border
            borderColor={p.borderMuted}
            backgroundColor={p.bg}
            paddingLeft={1}
            paddingRight={1}
            title={` Core Files (${files.length}) `}
            titleColor={p.textMuted}
          >
            {files.map((f, idx) => {
              const active = idx === safeIdx;
              return (
                <text key={f.name} wrapMode="none">
                  <span fg={active ? p.primary : p.text}>
                    {active ? "▸ " : "  "}
                    {`${f.name} (${f.bytes}B · ~${f.tokens} tok)`}
                  </span>
                </text>
              );
            })}
          </box>

          {/* Selected Core File Markdown Preview */}
          {currentFile ? (
            <box
              flexDirection="column"
              border
              borderColor={p.border}
              backgroundColor={p.bg}
              paddingLeft={1}
              paddingRight={1}
              height={previewHeight}
              flexShrink={0}
              title={` Preview: ${currentFile.name} `}
              titleColor={p.accent}
            >
              <scrollbox maxHeight={Math.max(4, previewHeight - 2)} backgroundColor={p.bg}>
                {syntaxStyle ? (
                  <code
                    content={currentFile.content.trimEnd()}
                    filetype="markdown"
                    syntaxStyle={syntaxStyle}
                    conceal={false}
                  />
                ) : (
                  <text>
                    <span fg={p.text}>{currentFile.content.trimEnd()}</span>
                  </text>
                )}
              </scrollbox>
            </box>
          ) : null}
        </box>
      )}
    </ModalFrame>
  );
}
