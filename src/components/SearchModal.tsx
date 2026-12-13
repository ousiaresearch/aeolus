import { useKeyboard } from "@opentui/react";
import { useMemo, useState } from "react";
import type { SearchHit, TranscriptSource } from "../store/sessionIndex.js";
import type { AgyTheme } from "../themes/types.js";
import { ModalFrame } from "../ui/ModalFrame.js";

const SOURCES: Array<TranscriptSource | "all"> = ["all", "agy", "hermes", "claude", "codex"];

export interface SearchModalProps {
  theme: AgyTheme;
  terminalWidth: number;
  initialQuery?: string;
  onSearch: (query: string, source: TranscriptSource | "all") => SearchHit[];
  onReindex: () => string;
  onOpenHit: (hit: SearchHit) => void;
  onClose: () => void;
}

export function SearchModal({
  theme,
  terminalWidth,
  initialQuery = "",
  onSearch,
  onReindex,
  onOpenHit,
  onClose,
}: SearchModalProps) {
  const p = theme.palette;
  const [query, setQuery] = useState(initialQuery);
  const [sourceIdx, setSourceIdx] = useState(0);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [statusMsg, setStatusMsg] = useState("");

  const activeSource = SOURCES[sourceIdx] ?? "all";
  const hits = useMemo(() => {
    try {
      return onSearch(query, activeSource);
    } catch {
      return [];
    }
  }, [query, activeSource, onSearch, statusMsg]);

  const clampedIdx = Math.min(selectedIdx, Math.max(0, hits.length - 1));
  const selectedHit = hits[clampedIdx] ?? null;

  useKeyboard((key) => {
    if (key.name === "escape") {
      onClose();
      return;
    }
    if (key.name === "tab") {
      setSourceIdx((i) => (i + 1) % SOURCES.length);
      setSelectedIdx(0);
      return;
    }
    if (key.name === "down" || (key.ctrl && key.name === "n")) {
      setSelectedIdx((i) => Math.min(Math.max(0, hits.length - 1), i + 1));
      return;
    }
    if (key.name === "up" || (key.ctrl && key.name === "p")) {
      setSelectedIdx((i) => Math.max(0, i - 1));
      return;
    }
    if (key.ctrl && key.name === "r") {
      setStatusMsg(onReindex());
      return;
    }
    if (key.name === "return" && selectedHit) {
      onOpenHit(selectedHit);
    }
  });

  const modalWidth = Math.min(Math.max(66, terminalWidth - 8), 104);

  return (
    <ModalFrame
      theme={theme}
      title=" Unified FTS5 Session Search "
      bottomTitle=" Tab source · ↑↓ move · Enter open/inject · Ctrl+R reindex · Esc close "
      width={modalWidth}
      maxHeight="85%"
      onClose={onClose}
    >
      <box flexDirection="row" gap={1} alignItems="center" flexShrink={0} height={1}>
        <text fg={p.accent}>
          <strong>{"⌕"}</strong>
        </text>
        <input
          value={query}
          focused
          placeholder="Search across agy, hermes, claude & codex transcripts…"
          flexGrow={1}
          backgroundColor={p.bgPanel}
          textColor={p.textBright}
          onInput={(v) => {
            setQuery(v);
            setSelectedIdx(0);
          }}
        />
      </box>

      <box flexDirection="row" gap={1} flexShrink={0} height={1} justifyContent="space-between">
        <box flexDirection="row" gap={1}>
          {SOURCES.map((src, idx) => {
            const active = idx === sourceIdx;
            return (
              <text
                key={src}
                fg={active ? p.bg : p.textMuted}
                bg={active ? p.accent : p.bgPanel}
                onMouseDown={() => {
                  setSourceIdx(idx);
                  setSelectedIdx(0);
                }}
              >
                {` ${src.toUpperCase()} `}
              </text>
            );
          })}
        </box>
        <text fg={p.textMuted}>{statusMsg || `${hits.length} match(es)`}</text>
      </box>

      <scrollbox flexGrow={1} flexShrink={1} minHeight={6}>
        {hits.length === 0 ? (
          <text fg={p.textMuted}>
            No indexed matches. Press Ctrl+R to sync AGY & foreign transcripts.
          </text>
        ) : (
          hits.map((hit, idx) => {
            const active = idx === clampedIdx;
            return (
              <box
                key={`${hit.sessionId}-${idx}`}
                flexDirection="column"
                paddingLeft={1}
                paddingRight={1}
                backgroundColor={active ? p.bgElement : undefined}
                onMouseDown={() => {
                  setSelectedIdx(idx);
                  onOpenHit(hit);
                }}
              >
                <box flexDirection="row" justifyContent="space-between">
                  <text fg={active ? p.accent : p.textBright}>
                    <strong>{`[${hit.source}] ${hit.title.slice(0, 56)}`}</strong>
                  </text>
                  <text fg={p.textMuted}>{hit.updatedAt.slice(0, 10)}</text>
                </box>
                <text fg={p.text}>{hit.snippet.slice(0, modalWidth - 8)}</text>
              </box>
            );
          })
        )}
      </scrollbox>
    </ModalFrame>
  );
}
