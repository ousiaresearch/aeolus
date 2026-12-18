import { useKeyboard } from "@opentui/react";
import { useMemo, useState } from "react";
import type { AcpModelInfo } from "../acp/types.js";
import type { AppState, ReasoningEffort } from "../store/appStore.js";
import { willBustWarmCache } from "../store/cacheClock.js";
import { classifyModelPool, formatBucketSummary } from "../store/quota.js";
import type { AgyTheme } from "../themes/types.js";
import { ModalFrame } from "../ui/ModalFrame.js";
import { truncate } from "../utils/format.js";

const EFFORT_LEVELS: ReasoningEffort[] = ["none", "low", "medium", "high", "xhigh", "max"];

interface ModelPickerModalProps {
  state: AppState;
  theme: AgyTheme;
  terminalWidth: number;
  onSelectModel: (modelId: string) => void;
  onSetEffort: (effort: ReasoningEffort) => void;
  onPivot: () => void;
  onClose: () => void;
}

export function ModelPickerModal({
  state,
  theme,
  terminalWidth,
  onSelectModel,
  onSetEffort,
  onPivot,
  onClose,
}: ModelPickerModalProps) {
  const p = theme.palette;
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(() => {
    const idx = state.models.findIndex((m) => m.modelId === state.currentModelId);
    return idx >= 0 ? idx : 0;
  });

  const filtered = useMemo<AcpModelInfo[]>(() => {
    const q = query.trim().toLowerCase();
    if (!q) return state.models;
    return state.models.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        m.modelId.toLowerCase().includes(q) ||
        classifyModelPool(m.modelId).includes(q),
    );
  }, [state.models, query]);

  const safeIdx = Math.min(selectedIdx, Math.max(0, filtered.length - 1));
  const highlighted = filtered[safeIdx];
  const willBust = highlighted
    ? willBustWarmCache(state.cacheClock, highlighted.modelId, state.contextUsage.used)
    : false;

  const VISIBLE = 10;
  const winStart = Math.max(
    0,
    Math.min(Math.max(0, filtered.length - VISIBLE), safeIdx - Math.floor(VISIBLE / 2)),
  );
  const visible = filtered.slice(winStart, winStart + VISIBLE);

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
      if (filtered.length > 0) setSelectedIdx((i) => (i + 1) % filtered.length);
      return;
    }
    if (key.name === "up" || (key.ctrl && key.name === "p")) {
      if (filtered.length > 0) setSelectedIdx((i) => (i - 1 + filtered.length) % filtered.length);
      return;
    }
    if (key.name === "tab") {
      const idx = EFFORT_LEVELS.indexOf(state.effort);
      onSetEffort(EFFORT_LEVELS[(idx + 1) % EFFORT_LEVELS.length]);
      return;
    }
    if (key.ctrl && key.name === "p" && !query) {
      return;
    }
    if (key.name === "return" || key.name === "enter") {
      if (highlighted) {
        onSelectModel(highlighted.modelId);
        onClose();
      }
    }
  });

  const modalW = Math.min(76, Math.max(50, terminalWidth - 8));

  return (
    <ModalFrame
      theme={theme}
      width={modalW}
      title={` ◈ Quick Model Picker (Ctrl+O) — ${filtered.length} models `}
      bottomTitle=" ↑↓ pick · Enter switch · Tab effort · Esc close "
      borderColor={p.primary}
      onClose={onClose}
    >
      {/* First-Party Dual-Pool Headroom Banner */}
      <box
        flexDirection="row"
        justifyContent="space-between"
        height={1}
        flexShrink={0}
        backgroundColor={p.bgPanel}
        paddingLeft={1}
        paddingRight={1}
      >
        <text wrapMode="none">
          <span fg={p.primary}>Gemini 5h: </span>
          <span fg={p.textBright}>{formatBucketSummary(state.quota?.gemini?.fiveHour)}</span>
          <span fg={p.borderMuted}> │ </span>
          <span fg={p.secondary}>Claude/GPT 5h: </span>
          <span fg={p.textBright}>{formatBucketSummary(state.quota?.thirdParty?.fiveHour)}</span>
        </text>
        <box
          onMouseDown={() => {
            onPivot();
            onClose();
          }}
        >
          <text wrapMode="none">
            <span fg={p.accent}>[⇄ Smart /pivot]</span>
          </text>
        </box>
      </box>

      {/* Search + Reasoning Effort */}
      <box
        flexDirection="row"
        justifyContent="space-between"
        alignItems="center"
        height={1}
        flexShrink={0}
        backgroundColor={p.bgPanel}
        paddingLeft={1}
        paddingRight={1}
        gap={1}
      >
        <text wrapMode="none">
          <span fg={p.primary}>
            <strong>⌕</strong>
          </span>
        </text>
        <input
          flexGrow={1}
          focused
          value={query}
          placeholder="Filter models (neon, carbon, helium, hydrogen, claude, orchestrator)..."
          backgroundColor={p.bgPanel}
          textColor={p.textBright}
          placeholderColor={p.textMuted}
          onInput={(v) => {
            setQuery(v);
            setSelectedIdx(0);
          }}
          onSubmit={() => {
            if (highlighted) {
              onSelectModel(highlighted.modelId);
              onClose();
            }
          }}
        />
        <text wrapMode="none">
          <span fg={p.info}>{`Effort:${state.effort}`}</span>
        </text>
      </box>

      {/* Model List */}
      <box
        flexDirection="column"
        height={VISIBLE}
        flexShrink={0}
        backgroundColor={p.bgPanel}
        paddingLeft={1}
        paddingRight={1}
      >
        {visible.length === 0 ? (
          <text>
            <span fg={p.warning}>
              {state.models.length === 0
                ? "Waiting for agy acp model catalog..."
                : `No models match "${query}"`}
            </span>
          </text>
        ) : (
          visible.map((m, idx) => {
            const absIdx = winStart + idx;
            const active = absIdx === safeIdx;
            const isCurrent = m.modelId === state.currentModelId;
            const pool = classifyModelPool(m.modelId);
            const poolTag = pool === "gemini" ? "[Gem]" : "[3P ]";
            const poolColor = pool === "gemini" ? p.primary : p.secondary;
            return (
              <box
                key={m.modelId}
                flexDirection="row"
                height={1}
                width="100%"
                backgroundColor={active ? p.bgElement : p.bgPanel}
                onMouseDown={() => {
                  onSelectModel(m.modelId);
                  onClose();
                }}
              >
                <text wrapMode="none">
                  <span fg={active ? p.primary : p.textMuted}>{active ? "▸ " : "  "}</span>
                  <span fg={isCurrent ? p.success : p.textMuted}>{isCurrent ? "● " : "  "}</span>
                  <span fg={poolColor}>{`${poolTag} `}</span>
                  <span fg={active ? p.textBright : p.text}>
                    {active ? (
                      <strong>{truncate(m.name, 30).padEnd(30)}</strong>
                    ) : (
                      truncate(m.name, 30).padEnd(30)
                    )}
                  </span>
                  <span fg={p.textMuted}>{` ${truncate(m.modelId, Math.max(12, modalW - 48))}`}</span>
                </text>
              </box>
            );
          })
        )}
      </box>

      {willBust ? (
        <text wrapMode="none">
          <span fg={p.warning}>
            ▲ Warm prompt cache active — switching models will reset cached prefix on next turn.
          </span>
        </text>
      ) : null}
    </ModalFrame>
  );
}
