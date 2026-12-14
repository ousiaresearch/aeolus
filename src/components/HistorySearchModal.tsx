import { useMemo, useState } from "react";
import { useKeyboard } from "@opentui/react";
import type { AgyTheme } from "../themes/types.js";
import { ModalFrame } from "../ui/ModalFrame.js";

export interface HistorySearchModalProps {
  history: string[];
  theme: AgyTheme;
  terminalWidth?: number;
  terminalHeight?: number;
  onSelect: (prompt: string) => void;
  onClose: () => void;
}

function fuzzyScore(haystack: string, query: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  const lower = haystack.toLowerCase();
  const idx = lower.indexOf(q);
  if (idx >= 0) return 1000 - idx;
  const tokens = q.split(/\s+/).filter(Boolean);
  if (tokens.length > 1 && tokens.every((t) => lower.includes(t))) {
    return 500;
  }
  let qi = 0;
  for (let i = 0; i < lower.length && qi < q.length; i++) {
    if (lower[i] === q[qi]) qi++;
  }
  return qi === q.length ? 100 : 0;
}

export function HistorySearchModal({
  history,
  theme,
  terminalWidth = 100,
  terminalHeight = 32,
  onSelect,
  onClose,
}: HistorySearchModalProps) {
  const p = theme.palette;
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);

  // Newest-first deduplicated list
  const ordered = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (let i = history.length - 1; i >= 0; i--) {
      const item = history[i]?.trim();
      if (!item || seen.has(item)) continue;
      seen.add(item);
      out.push(item);
    }
    return out;
  }, [history]);

  const matches = useMemo(() => {
    if (!query.trim()) return ordered.slice(0, 60);
    return ordered
      .map((item) => ({ item, score: fuzzyScore(item, query) }))
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 60)
      .map((r) => r.item);
  }, [ordered, query]);

  const safeIdx = Math.max(0, Math.min(selectedIdx, Math.max(0, matches.length - 1)));
  const active = matches[safeIdx] ?? null;

  useKeyboard((key) => {
    if (key.name === "escape" || (key.ctrl && key.name === "r")) {
      onClose();
      return;
    }
    if (matches.length === 0) return;
    if (key.name === "down" || (key.ctrl && key.name === "n")) {
      setSelectedIdx((i) => Math.min(matches.length - 1, i + 1));
    } else if (key.name === "up" || (key.ctrl && key.name === "p")) {
      setSelectedIdx((i) => Math.max(0, i - 1));
    }
  });

  const modalW = Math.min(92, Math.max(58, terminalWidth - 10));
  const listH = Math.max(6, Math.min(14, terminalHeight - 14));

  return (
    <ModalFrame
      theme={theme}
      width={modalW}
      borderColor={p.primary}
      title={` ⌕ PROMPT HISTORY SEARCH (${matches.length}/${ordered.length}) `}
      bottomTitle=" ↑/↓ select · Enter insert into composer · Esc close "
    >
      <box
        height={3}
        flexShrink={0}
        border
        borderColor={p.border}
        backgroundColor={p.bg}
        paddingLeft={1}
        paddingRight={1}
      >
        <input
          focused
          value={query}
          placeholder="Fuzzy-filter past prompts (Ctrl+R)…"
          backgroundColor={p.bg}
          textColor={p.textBright}
          onInput={(val) => {
            setQuery(val);
            setSelectedIdx(0);
          }}
          onSubmit={() => {
            if (active) {
              onSelect(active);
              onClose();
            }
          }}
        />
      </box>

      {matches.length === 0 ? (
        <box padding={1} backgroundColor={p.bg} border borderColor={p.borderMuted} flexShrink={0}>
          <text>
            <span fg={p.textMuted}>
              {ordered.length === 0
                ? "No prompt history recorded yet."
                : `No prompts matching "${query}".`}
            </span>
          </text>
        </box>
      ) : (
        <box
          flexDirection="column"
          height={listH + 2}
          flexShrink={0}
          border
          borderColor={p.borderMuted}
          backgroundColor={p.bg}
          paddingLeft={1}
          paddingRight={1}
        >
          <scrollbox maxHeight={listH} backgroundColor={p.bg}>
            {matches.map((item, idx) => {
              const isSelected = idx === safeIdx;
              const oneLine = item.replace(/\s+/g, " ");
              const truncated =
                oneLine.length > modalW - 10 ? `${oneLine.slice(0, modalW - 11)}…` : oneLine;
              return (
                <box
                  key={`${idx}-${item.slice(0, 24)}`}
                  backgroundColor={isSelected ? p.bgElevated : p.bg}
                  paddingLeft={1}
                  paddingRight={1}
                  onMouseDown={() => {
                    onSelect(item);
                    onClose();
                  }}
                >
                  <text wrapMode="none">
                    <span fg={isSelected ? p.primary : p.text}>
                      {`${isSelected ? "▸ " : "  "}${truncated}`}
                    </span>
                  </text>
                </box>
              );
            })}
          </scrollbox>
        </box>
      )}
    </ModalFrame>
  );
}
