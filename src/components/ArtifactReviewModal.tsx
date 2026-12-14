import { useMemo, useState } from "react";
import type { LineColorConfig, LineSign, SyntaxStyle } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import {
  addArtifactComment,
  formatArtifactApprovalPrompt,
  formatArtifactCommentsPrompt,
  formatArtifactLineRef,
  listSessionArtifacts,
  markArtifactReviewStatus,
  readSessionArtifact,
  removeArtifactComment,
  type ArtifactDocument,
  type ArtifactStoreOptions,
} from "../store/artifacts.js";
import type { AgyTheme } from "../themes/types.js";
import { ModalFrame } from "../ui/ModalFrame.js";

export interface ArtifactReviewModalProps {
  sessionId: string | null;
  theme: AgyTheme;
  syntaxStyle?: SyntaxStyle | null;
  terminalWidth?: number;
  terminalHeight?: number;
  storeOptions?: ArtifactStoreOptions;
  initialQuery?: string;
  onApprove: (artifact: ArtifactDocument, promptText: string) => void;
  onSubmitComments: (artifact: ArtifactDocument, promptText: string) => void;
  onClose: () => void;
}

export function ArtifactReviewModal({
  sessionId,
  theme,
  syntaxStyle = null,
  terminalWidth = 114,
  terminalHeight = 36,
  storeOptions,
  initialQuery = "",
  onApprove,
  onSubmitComments,
  onClose,
}: ArtifactReviewModalProps) {
  const p = theme.palette;
  const [refreshTick, setRefreshTick] = useState(0);
  const [viewMode, setViewMode] = useState<"review" | "read">("review");
  const [activeLine, setActiveLine] = useState(1);
  const [rangeAnchor, setRangeAnchor] = useState<number | null>(null);
  const [commentMode, setCommentMode] = useState<"none" | "line" | "general">("none");
  const [commentDraft, setCommentDraft] = useState("");
  const [feedback, setFeedback] = useState("");

  const summaries = useMemo(
    () => listSessionArtifacts(sessionId, storeOptions),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sessionId, storeOptions, refreshTick],
  );

  const initialIndex = useMemo(() => {
    if (!initialQuery.trim() || summaries.length === 0) return 0;
    const q = initialQuery.trim().toLowerCase();
    const idx = summaries.findIndex(
      (a) =>
        a.name.toLowerCase() === q ||
        a.name.toLowerCase().includes(q) ||
        a.title.toLowerCase().includes(q),
    );
    return idx >= 0 ? idx : 0;
  }, [initialQuery, summaries]);

  const [selectedIdx, setSelectedIdx] = useState(initialIndex);
  const safeIdx = Math.max(0, Math.min(selectedIdx, Math.max(0, summaries.length - 1)));
  const activeSummary = summaries[safeIdx] ?? null;

  const doc = useMemo(
    () =>
      activeSummary && sessionId
        ? readSessionArtifact(sessionId, activeSummary.name, storeOptions)
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeSummary?.name, sessionId, storeOptions, refreshTick],
  );

  const totalLines = Math.max(1, doc?.lines.length ?? 1);
  const clampedLine = Math.max(1, Math.min(activeLine, totalLines));
  const selStart = rangeAnchor !== null ? Math.min(rangeAnchor, clampedLine) : clampedLine;
  const selEnd = rangeAnchor !== null ? Math.max(rangeAnchor, clampedLine) : clampedLine;

  const { lineSigns, lineColors } = useMemo(() => {
    const signs = new Map<number, LineSign>();
    const colors = new Map<number, LineColorConfig>();
    if (!doc) return { lineSigns: signs, lineColors: colors };

    const commentedLines = new Set<number>();
    for (const c of doc.comments) {
      if (c.startLine <= 0) continue;
      const from = Math.max(1, c.startLine);
      const to = Math.min(totalLines, Math.max(from, c.endLine));
      for (let ln = from; ln <= to; ln++) {
        commentedLines.add(ln);
        colors.set(ln - 1, { gutter: p.bgElement, content: p.bgElement });
        signs.set(ln - 1, { after: "◆", afterColor: p.warning });
      }
    }

    for (let ln = selStart; ln <= selEnd; ln++) {
      colors.set(ln - 1, { gutter: p.bgElevated, content: p.bgElevated });
      const hasComment = commentedLines.has(ln);
      signs.set(ln - 1, {
        before: ln === clampedLine ? "▸" : "│",
        beforeColor: p.primary,
        ...(hasComment ? { after: "◆", afterColor: p.warning } : {}),
      });
    }
    return { lineSigns: signs, lineColors: colors };
  }, [doc, totalLines, selStart, selEnd, clampedLine, p]);

  const submitInlineComment = (raw: string) => {
    const text = raw.trim();
    if (!text || !doc || !sessionId) {
      setCommentMode("none");
      setCommentDraft("");
      return;
    }
    const startLine = commentMode === "general" ? 0 : selStart;
    const endLine = commentMode === "general" ? 0 : selEnd;
    addArtifactComment(sessionId, doc.name, { startLine, endLine, text }, storeOptions);
    setCommentDraft("");
    setCommentMode("none");
    setRangeAnchor(null);
    setFeedback(`Pinned comment on ${formatArtifactLineRef(startLine, endLine)}`);
    setRefreshTick((n) => n + 1);
  };

  useKeyboard((key) => {
    if (commentMode !== "none") {
      if (key.name === "escape") {
        setCommentMode("none");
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
      setFeedback("Rescanned artifacts");
      return;
    }
    if (!doc || !sessionId) return;

    if (key.name === "tab" || key.name === "]") {
      if (summaries.length > 1) {
        setSelectedIdx((i) => (i + 1) % summaries.length);
        setActiveLine(1);
        setRangeAnchor(null);
      }
      return;
    }
    if (key.name === "[") {
      if (summaries.length > 1) {
        setSelectedIdx((i) => (i - 1 + summaries.length) % summaries.length);
        setActiveLine(1);
        setRangeAnchor(null);
      }
      return;
    }
    if (key.name === "v") {
      setViewMode((m) => (m === "review" ? "read" : "review"));
      return;
    }
    if (key.name === "down" || key.name === "j") {
      setActiveLine((l) => Math.min(totalLines, l + 1));
      return;
    }
    if (key.name === "up" || key.name === "k") {
      setActiveLine((l) => Math.max(1, l - 1));
      return;
    }
    if (key.name === "pagedown" || (key.ctrl && key.name === "d")) {
      setActiveLine((l) => Math.min(totalLines, l + 10));
      return;
    }
    if (key.name === "pageup" || (key.ctrl && key.name === "u")) {
      setActiveLine((l) => Math.max(1, l - 10));
      return;
    }
    if (key.name === "m") {
      setRangeAnchor((prev) => (prev === null ? clampedLine : null));
      return;
    }
    if (key.name === "c") {
      setViewMode("review");
      setCommentDraft("");
      setCommentMode("line");
      return;
    }
    if (key.name === "g") {
      setCommentDraft("");
      setCommentMode("general");
      return;
    }
    if (key.name === "x") {
      const target =
        doc.comments.find((c) => c.startLine <= clampedLine && c.endLine >= clampedLine) ??
        doc.comments[doc.comments.length - 1];
      if (target && removeArtifactComment(sessionId, doc.name, target.id, storeOptions)) {
        setFeedback(`Removed comment on ${formatArtifactLineRef(target.startLine, target.endLine)}`);
        setRefreshTick((n) => n + 1);
      }
      return;
    }
    if (key.name === "a") {
      markArtifactReviewStatus(sessionId, doc.name, "approved", storeOptions);
      const promptText = formatArtifactApprovalPrompt(doc);
      onApprove(doc, promptText);
      onClose();
      return;
    }
    if (key.name === "s") {
      if (doc.comments.length === 0) {
        setFeedback("Add at least one comment (c or g) before sending changes");
        return;
      }
      markArtifactReviewStatus(sessionId, doc.name, "changes_requested", storeOptions);
      const promptText = formatArtifactCommentsPrompt(doc, doc.comments);
      onSubmitComments(doc, promptText);
      onClose();
    }
  });

  const modalW = Math.min(134, Math.max(70, terminalWidth - 6));
  const viewerH = Math.max(10, Math.min(22, terminalHeight - 16));
  const statusColor =
    doc?.status === "approved"
      ? p.success
      : doc?.status === "changes_requested"
        ? p.warning
        : p.info;

  return (
    <ModalFrame
      theme={theme}
      width={modalW}
      borderColor={p.primary}
      title={` ◈ ARTIFACT REVIEW (${summaries.length}) `}
      bottomTitle=" j/k line · m range · c comment · g general · v view · a approve · s send comments · Esc close "
    >
      {summaries.length === 0 || !doc ? (
        <box padding={1} backgroundColor={p.bg} border borderColor={p.borderMuted} flexShrink={0}>
          <text>
            <span fg={p.textMuted}>
              {sessionId
                ? `No markdown artifacts found yet for session ${sessionId.slice(0, 10)}. Press r to rescan once AGY writes a plan or report.`
                : "No active session ID yet. Start or resume a session to review artifacts."}
            </span>
          </text>
        </box>
      ) : (
        <box flexDirection="column" gap={1} width="100%">
          {/* Artifact switcher strip */}
          {summaries.length > 1 ? (
            <box flexDirection="row" gap={1} height={1} flexShrink={0}>
              {summaries.slice(0, 5).map((item, idx) => {
                const active = idx === safeIdx;
                const badge =
                  item.status === "approved"
                    ? "✔"
                    : item.commentCount > 0
                      ? `◆${item.commentCount}`
                      : "○";
                return (
                  <box
                    key={item.name}
                    paddingLeft={1}
                    paddingRight={1}
                    backgroundColor={active ? p.bgElevated : p.bgElement}
                    onMouseDown={() => {
                      setSelectedIdx(idx);
                      setActiveLine(1);
                      setRangeAnchor(null);
                    }}
                  >
                    <text wrapMode="none">
                      <span fg={active ? p.primary : p.textMuted}>
                        {`${badge} ${item.name}`}
                      </span>
                    </text>
                  </box>
                );
              })}
            </box>
          ) : null}

          {/* Header metadata row */}
          <box flexDirection="row" justifyContent="space-between" height={1} flexShrink={0}>
            <text wrapMode="none">
              <span fg={p.textBright}>
                <strong>{doc.title}</strong>
              </span>
              <span fg={p.textMuted}>{`  (${doc.name} · ${doc.lineCount}L)`}</span>
            </text>
            <text wrapMode="none">
              <span fg={statusColor}>
                <strong>{`[${doc.status.toUpperCase()}]`}</strong>
              </span>
              <span fg={p.textMuted}>
                {`  mode:${viewMode} · ${formatArtifactLineRef(selStart, selEnd)} · 💬${doc.comments.length}`}
              </span>
            </text>
          </box>

          {feedback ? (
            <box height={1} flexShrink={0}>
              <text wrapMode="none">
                <span fg={p.info}>{feedback}</span>
              </text>
            </box>
          ) : null}

          {/* Main artifact viewer */}
          <box
            flexDirection="column"
            height={viewerH + 2}
            flexShrink={0}
            border
            borderStyle="single"
            borderColor={p.border}
            backgroundColor={p.bg}
            title={
              viewMode === "review"
                ? ` Review Mode — ${formatArtifactLineRef(selStart, selEnd)}${rangeAnchor !== null ? " (MARKING)" : ""} `
                : ` Rendered Markdown — ${doc.name} `
            }
            titleColor={p.accent}
          >
            <scrollbox maxHeight={viewerH} backgroundColor={p.bg}>
              {viewMode === "read" && syntaxStyle ? (
                <markdown content={doc.content} syntaxStyle={syntaxStyle} conceal />
              ) : (
                <line-number
                  fg={p.textMuted}
                  bg={p.bg}
                  paddingRight={1}
                  lineSigns={lineSigns}
                  lineColors={lineColors}
                >
                  {syntaxStyle ? (
                    <code
                      content={doc.content}
                      filetype="markdown"
                      syntaxStyle={syntaxStyle}
                      conceal={false}
                    />
                  ) : (
                    <text>
                      <span fg={p.text}>{doc.content}</span>
                    </text>
                  )}
                </line-number>
              )}
            </scrollbox>
          </box>

          {/* Inline comment composer */}
          {commentMode !== "none" ? (
            <box
              flexDirection="column"
              height={4}
              flexShrink={0}
              border
              borderColor={p.warning}
              backgroundColor={p.bg}
              paddingLeft={1}
              paddingRight={1}
              title={
                commentMode === "general"
                  ? " Add General Artifact Comment (Enter save · Esc cancel) "
                  : ` Comment on ${formatArtifactLineRef(selStart, selEnd)} (Enter save · Esc cancel) `
              }
              titleColor={p.warning}
            >
              <input
                focused
                value={commentDraft}
                placeholder="Type your review feedback for AGY…"
                backgroundColor={p.bg}
                textColor={p.textBright}
                onInput={setCommentDraft}
                onSubmit={(val) => submitInlineComment(typeof val === "string" ? val : commentDraft)}
              />
            </box>
          ) : (
            /* Pinned comments list + action buttons */
            <box flexDirection="column" gap={1} flexShrink={0}>
              {doc.comments.length > 0 ? (
                <box
                  flexDirection="column"
                  height={Math.min(4, doc.comments.length) + 2}
                  flexShrink={0}
                  border
                  borderColor={p.borderMuted}
                  backgroundColor={p.bg}
                  paddingLeft={1}
                  paddingRight={1}
                  title={` Pinned Comments (${doc.comments.length}) · x remove · s send to AGY `}
                  titleColor={p.warning}
                >
                  <scrollbox maxHeight={Math.min(4, doc.comments.length)} backgroundColor={p.bg}>
                    {doc.comments.map((c) => (
                      <text key={c.id} wrapMode="none">
                        <span fg={p.warning}>
                          <strong>{`[${formatArtifactLineRef(c.startLine, c.endLine)}] `}</strong>
                        </span>
                        <span fg={p.text}>{c.text}</span>
                      </text>
                    ))}
                  </scrollbox>
                </box>
              ) : null}

              <box flexDirection="row" gap={2} height={1} flexShrink={0}>
                <box
                  paddingLeft={1}
                  paddingRight={1}
                  backgroundColor={p.bgElement}
                  onMouseDown={() => {
                    if (!sessionId) return;
                    markArtifactReviewStatus(sessionId, doc.name, "approved", storeOptions);
                    onApprove(doc, formatArtifactApprovalPrompt(doc));
                    onClose();
                  }}
                >
                  <text wrapMode="none">
                    <span fg={p.success}>
                      <strong>[a] Approve &amp; Proceed</strong>
                    </span>
                  </text>
                </box>
                <box
                  paddingLeft={1}
                  paddingRight={1}
                  backgroundColor={p.bgElement}
                  onMouseDown={() => {
                    setViewMode("review");
                    setCommentMode("line");
                  }}
                >
                  <text wrapMode="none">
                    <span fg={p.primary}>{`[c] Comment ${formatArtifactLineRef(selStart, selEnd)}`}</span>
                  </text>
                </box>
                {doc.comments.length > 0 ? (
                  <box
                    paddingLeft={1}
                    paddingRight={1}
                    backgroundColor={p.bgElement}
                    onMouseDown={() => {
                      if (!sessionId) return;
                      markArtifactReviewStatus(sessionId, doc.name, "changes_requested", storeOptions);
                      onSubmitComments(doc, formatArtifactCommentsPrompt(doc, doc.comments));
                      onClose();
                    }}
                  >
                    <text wrapMode="none">
                      <span fg={p.warning}>
                        <strong>{`[s] Send ${doc.comments.length} Comment${doc.comments.length === 1 ? "" : "s"}`}</strong>
                      </span>
                    </text>
                  </box>
                ) : null}
              </box>
            </box>
          )}
        </box>
      )}
    </ModalFrame>
  );
}
