import { randomBytes } from "node:crypto";
import { useMemo, useState } from "react";
import { pathToFiletype, type SyntaxStyle } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import {
  formatDiffCommentsPrompt,
  type DiffReviewComment,
} from "../store/artifacts.js";
import {
  getSessionDiff,
  listCheckpoints,
  type SessionDiffSnapshot,
} from "../store/checkpoints.js";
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
  onSubmitComments?: (promptText: string) => void;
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
  onSubmitComments,
  onClose,
}: DiffDrawerProps) {
  const p = theme.palette;
  const [refreshTick, setRefreshTick] = useState(0);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [scope, setScope] = useState<"head" | "turn">(baseSha ? "turn" : "head");
  const [comments, setComments] = useState<DiffReviewComment[]>([]);
  const [commenting, setCommenting] = useState(false);
  const [commentDraft, setCommentDraft] = useState("");
  const [feedback, setFeedback] = useState("");

  const latestCheckpointSha = useMemo(() => {
    if (baseSha) return baseSha;
    try {
      return listCheckpoints(cwd, 1)[0]?.sha;
    } catch {
      return undefined;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cwd, baseSha, refreshTick]);

  const snapshot = useMemo(() => {
    if (initialSnapshot && refreshTick === 0 && scope === (baseSha ? "turn" : "head")) {
      return initialSnapshot;
    }
    if (scope === "turn" && latestCheckpointSha) {
      return getSessionDiff(cwd, latestCheckpointSha);
    }
    return getSessionDiff(cwd, undefined);
  }, [cwd, baseSha, scope, latestCheckpointSha, refreshTick, initialSnapshot]);

  const files = snapshot.files;
  const safeIdx = Math.max(0, Math.min(selectedIdx, Math.max(0, files.length - 1)));
  const current = files[safeIdx] ?? null;

  const saveComment = (raw: string) => {
    const clean = raw.trim();
    if (!clean || !current) {
      setCommenting(false);
      setCommentDraft("");
      return;
    }
    setComments((prev) => [
      ...prev,
      {
        id: `dc_${randomBytes(3).toString("hex")}`,
        filePath: current.path,
        text: clean,
        createdAt: Date.now(),
      },
    ]);
    setCommentDraft("");
    setCommenting(false);
    setFeedback(`Pinned comment on ${current.path}`);
  };

  useKeyboard((key) => {
    if (commenting) {
      if (key.name === "escape") {
        setCommenting(false);
        setCommentDraft("");
      }
      return;
    }
    if (key.name === "escape" || key.name === "q") {
      onClose();
      return;
    }
    if (key.name === "r") {
      setRefreshTick((n) => n + 1);
      return;
    }
    if (key.name === "t") {
      if (scope === "head" && !latestCheckpointSha) {
        setFeedback("No shadow-git turn checkpoint yet — showing git HEAD");
      } else {
        setScope((s) => (s === "head" ? "turn" : "head"));
        setSelectedIdx(0);
      }
      return;
    }
    if (key.name === "c" && current && onSubmitComments) {
      setCommentDraft("");
      setCommenting(true);
      return;
    }
    if (key.name === "x" && comments.length > 0) {
      setComments((prev) => prev.slice(0, -1));
      setFeedback("Removed last diff comment");
      return;
    }
    if (key.name === "s" && onSubmitComments) {
      if (comments.length === 0) {
        setFeedback("Press c to pin a diff comment first");
      } else {
        onSubmitComments(formatDiffCommentsPrompt(snapshot.baseLabel, comments));
        onClose();
      }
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
  const diffH = Math.max(8, Math.min(18, terminalHeight - (commenting || comments.length > 0 ? 19 : 15)));
  const diffView = modalW >= 112 ? "split" : "unified";

  return (
    <ModalFrame
      theme={theme}
      width={modalW}
      borderColor={p.primary}
      title={` ◈ SESSION DIFF DRAWER (${snapshot.baseLabel}) `}
      bottomTitle={` ↑/↓ file · t scope(${scope}) · ${onSubmitComments ? "c comment · s send · " : ""}r refresh · Esc close `}
    >
      <box flexDirection="row" justifyContent="space-between" width="100%" flexShrink={0}>
        <text>
          <span fg={p.textBright}>
            <strong>{`${files.length} changed file${files.length === 1 ? "" : "s"}`}</strong>
          </span>
          <span fg={p.success}>{`  +${snapshot.totalAdded}`}</span>
          <span fg={p.error}>{` -${snapshot.totalRemoved}`}</span>
          {comments.length > 0 ? (
            <span fg={p.warning}>{`  💬${comments.length}`}</span>
          ) : null}
        </text>
        <text>
          <span fg={p.textMuted}>{`scope: ${scope === "turn" ? "last-turn" : "working-tree"} · view: ${diffView}`}</span>
        </text>
      </box>
      {feedback ? (
        <box height={1} flexShrink={0}>
          <text wrapMode="none">
            <span fg={p.info}>{feedback}</span>
          </text>
        </box>
      ) : null}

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
                    filetype={pathToFiletype(current.path)}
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

          {commenting && current ? (
            <box
              flexDirection="column"
              height={4}
              flexShrink={0}
              border
              borderColor={p.warning}
              backgroundColor={p.bg}
              paddingLeft={1}
              paddingRight={1}
              title={` Comment on ${current.path} (Enter save · Esc cancel) `}
              titleColor={p.warning}
            >
              <input
                focused
                value={commentDraft}
                placeholder="Type review note for this file…"
                backgroundColor={p.bg}
                textColor={p.textBright}
                onInput={setCommentDraft}
                onSubmit={(val) => saveComment(typeof val === "string" ? val : commentDraft)}
              />
            </box>
          ) : comments.length > 0 ? (
            <box
              flexDirection="column"
              height={Math.min(3, comments.length) + 2}
              flexShrink={0}
              border
              borderColor={p.borderMuted}
              backgroundColor={p.bg}
              paddingLeft={1}
              paddingRight={1}
              title={` Diff Comments (${comments.length}) · s send to AGY · x remove last `}
              titleColor={p.warning}
            >
              <scrollbox maxHeight={Math.min(3, comments.length)} backgroundColor={p.bg}>
                {comments.map((c) => (
                  <text key={c.id} wrapMode="none">
                    <span fg={p.warning}>
                      <strong>{`[${c.filePath}] `}</strong>
                    </span>
                    <span fg={p.text}>{c.text}</span>
                  </text>
                ))}
              </scrollbox>
            </box>
          ) : null}
        </box>
      )}
    </ModalFrame>
  );
}
