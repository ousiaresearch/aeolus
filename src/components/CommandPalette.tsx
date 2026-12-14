import { useKeyboard } from "@opentui/react";
import { useMemo, useState } from "react";
import type { AppState } from "../store/appStore.js";
import { getAllThemes } from "../themes/builtins.js";
import type { AgyTheme } from "../themes/types.js";
import { ModalFrame } from "../ui/ModalFrame.js";
import { truncate } from "../utils/format.js";

export interface PaletteAction {
  id: string;
  category: string;
  label: string;
  description: string;
}

interface CommandPaletteProps {
  state: AppState;
  theme: AgyTheme;
  terminalWidth: number;
  onExecute: (actionId: string) => void;
  onClose: () => void;
}

function fuzzyScore(text: string, query: string): number {
  if (!query) return 1;
  const hay = text.toLowerCase();
  const q = query.toLowerCase();
  if (hay.startsWith(q)) return 100;
  const idx = hay.indexOf(q);
  if (idx >= 0) return 70 - Math.min(30, idx);
  // Ordered subsequence match
  let qi = 0;
  for (let i = 0; i < hay.length && qi < q.length; i++) {
    if (hay[i] === q[qi]) qi++;
  }
  return qi === q.length ? 30 : 0;
}

export function CommandPalette({
  state,
  theme,
  terminalWidth,
  onExecute,
  onClose,
}: CommandPaletteProps) {
  const p = theme.palette;
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);

  const allActions = useMemo<PaletteAction[]>(() => {
    const themes = getAllThemes();
    return [
      { id: "overlay:models", category: "Quick", label: "◈ Quick Model Picker", description: "Switch model across Gemini & Claude/GPT pools (Ctrl+O)" },
      { id: "overlay:sessions", category: "Quick", label: "☰ Quick Session Switcher", description: "Jump, fork, or start a new session (Ctrl+X)" },
      { id: "overlay:artifacts", category: "Quick", label: "◈ Artifact Review Studio (/artifact)", description: "Inspect plans & reports, pin inline comments & approve" },
      { id: "overlay:diff", category: "Quick", label: "± Session Diff Drawer (/diff)", description: "Review working-tree or last-turn diffs with inline comments" },
      { id: "overlay:terminal", category: "Quick", label: "▸ Embedded PTY Terminal (/term)", description: "Interactive shell drawer inside OpenTUI (Esc / Ctrl+] close)" },
      { id: "overlay:history", category: "Quick", label: "⌕ Prompt History Search (Ctrl+R)", description: "Fuzzy-search past prompts and insert into composer" },
      { id: "overlay:setup", category: "Quick", label: "✦ Interactive Setup Wizard (/setup)", description: "Calibrate auth, aeolus-guard, theme, effort, identity & MCP" },
      { id: "overlay:remote", category: "Quick", label: "⇄ Mobile & Remote Control Hub (/remote)", description: "Manage Telegram Gateway, iPhone Web PWA, native agy remote-control & ESTOP" },
      { id: "overlay:doctor", category: "Quick", label: "✚ Cockpit Doctor (/doctor)", description: "Audit CLI, quota pools, hook SHA-256 drift, MCP security & configs" },
      { id: "overlay:search", category: "Phase 3+", label: "⌕ Unified FTS5 Search (/search)", description: "Full-text search across agy, hermes, claude & codex sessions" },
      { id: "overlay:insights", category: "Phase 3+", label: "▤ Session Insights (/insights)", description: "Pool mix, prompt-cache hit %, top tools & workspace analytics" },
      { id: "overlay:curator", category: "Phase 3+", label: "❖ Skills Curator & Audit (/curator)", description: "Run skills_guard security audit, linter & .tar.gz archiving" },
      { id: "overlay:agents", category: "Phase 3+", label: "⚡ Live Agents & Workspaces Dock (/agents)", description: "Manage subagents, bg jobs, workspace tabs, schedules & stop fan-out" },
      { id: "overlay:kanban", category: "Phase 3+", label: "▦ SQLite Kanban DAG Board (/kanban)", description: "Dependency-aware task board with cycle detection & ready queue" },
      { id: "cmd:refine", category: "Phase 3+", label: "✦ Refine Session Knowledge (/refine)", description: "Run background review fork & stage MEMORY.md/SKILL.md proposals" },
      { id: "cmd:save_md", category: "Phase 3+", label: "⇣ Export Session Markdown (/save md)", description: "Save secret-redacted Markdown transcript export" },
      { id: "cmd:handoff", category: "Workflow", label: "⇣ Save Session Handoff (/handoff)", description: "Write secret-redacted .agy/handoffs/ checkpoint" },
      { id: "cmd:review_cross", category: "Workflow", label: "⇄ Cross-Pool Code Review (/review cross)", description: "Review git diff using the opposite Gemini ↔ Claude/GPT quota pool" },
      { id: "cmd:pivot", category: "Quota", label: "⇄ Smart Quota /pivot", description: "Pivot across Gemini & Claude/GPT first-party pools" },
      { id: "cmd:compact", category: "Quota", label: "◔ Compact Context (/compact)", description: "Summarize conversation history to reclaim tokens" },
      { id: "cmd:copy", category: "Clipboard", label: "⎘ Copy Last Response (/copy)", description: "Copy last assistant reply via native pbcopy + OSC 52 (secret-redacted)" },
      { id: "cmd:copy_code", category: "Clipboard", label: "⎘ Copy Last Code Block (/copy code)", description: "Extract and copy the last fenced code block to clipboard" },
      { id: "toggle:mouse", category: "Clipboard", label: "↖ Toggle Mouse Capture (/mouse)", description: "Switch between TUI click/drag and native OS terminal selection" },
      { id: "overlay:diagnostics", category: "Debug", label: "⎙ ACP & Stderr Diagnostics", description: `View ACP status and ${state.stderrLogs.length} stderr log lines (Alt+L)` },
      { id: "tab:chat", category: "Tabs", label: "◈ Switch to Chat", description: "Editorial conversation stream (Alt+1)" },
      { id: "tab:context", category: "Tabs", label: "◔ Open Context Visualizer", description: "Token breakdown, quota pools & cache clock (Alt+2)" },
      { id: "tab:sessions", category: "Tabs", label: "☰ Browse Saved Sessions", description: "Resume or fork any agy session (Alt+3)" },
      { id: "tab:customizations", category: "Tabs", label: "❖ Inspect Skills, Agents, Rules, Hooks & MCP", description: "Interactive customization inspector & MCP toggles (Alt+4)" },
      { id: "tab:config", category: "Tabs", label: "⚙ Open Themes, Models & Settings", description: "Live theme preview, models, modes & effort (Alt+5)" },
      { id: "tab:eikons", category: "Tabs", label: "⣿ Open Eikon Studio", description: "Browse .eikon files, scrubber & Risomorphism gate (Alt+6)" },
      { id: "toggle:preset", category: "Toggle", label: `⣿ Flip Eikon Preset [${state.eikonPreset}]`, description: "Switch active Risomorphism-1911 preset (braille ↔ d30)" },
      { id: "toggle:morph", category: "Toggle", label: `✦ Model Auto-Morph [${state.autoThemeByModel ? "ON" : "off"}]`, description: "Auto-match element theme & Eikon to active model" },
      { id: "toggle:sidebar", category: "Toggle", label: `◫ Right Eikon Stage Rail [${state.showSidebar ? "ON" : "off"}]`, description: "Show/hide 48×24 Eikon stage & plan (Ctrl+B)" },
      { id: "toggle:thought", category: "Toggle", label: `☁ Thought Cloud [${state.showThoughtCloud ? "ON" : "off"}]`, description: "Show/hide streaming reasoning blocks (Ctrl+T)" },
      { id: "toggle:sound", category: "Toggle", label: `♪ macOS Sound Chimes [${state.soundEnabled ? "ON" : "off"}]`, description: "Play Glass/Ping/Basso on events" },
      { id: "cmd:new", category: "Session", label: "✦ Start New Session", description: "Open a clean agy acp session" },
      { id: "cmd:fork", category: "Session", label: "⎇ Fork Current Session", description: "Branch conversation into a new session" },
      ...state.models.map((m) => ({
        id: `model:${m.modelId}`,
        category: "Model",
        label: `${m.modelId === state.currentModelId ? "● " : ""}Model: ${m.name}`,
        description: m.modelId,
      })),
      ...themes.map((t) => ({
        id: `theme:${t.id}`,
        category: "Theme",
        label: `[${t.elementBadge}] ${t.name}${t.id === theme.id ? " ●" : ""}`,
        description: t.description,
      })),
      { id: "cmd:quit", category: "Exit", label: "✖ Quit aeolus", description: "Cleanly close agy acp and exit" },
    ];
  }, [state, theme.id]);

  const filtered = useMemo(() => {
    const q = query.trim();
    if (!q) return allActions;
    return allActions
      .map((a) => ({
        action: a,
        score: Math.max(
          fuzzyScore(a.label, q) * 2,
          fuzzyScore(a.category, q),
          fuzzyScore(a.description, q),
        ),
      }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((x) => x.action);
  }, [allActions, query]);

  const safeIdx = Math.min(selectedIdx, Math.max(0, filtered.length - 1));
  const VISIBLE = 12;
  const winStart = Math.max(
    0,
    Math.min(Math.max(0, filtered.length - VISIBLE), safeIdx - Math.floor(VISIBLE / 2)),
  );
  const visibleItems = filtered.slice(winStart, winStart + VISIBLE);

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
    if (key.name === "return" || key.name === "enter") {
      const picked = filtered[safeIdx];
      if (picked) onExecute(picked.id);
    }
  });

  const modalW = Math.min(76, Math.max(48, terminalWidth - 8));

  return (
    <ModalFrame
      theme={theme}
      width={modalW}
      title={` ${theme.elementBadge} · Command Palette (${filtered.length}/${allActions.length}) `}
      bottomTitle=" ↑↓ select · Enter run · Esc close "
      borderColor={p.primary}
      onClose={onClose}
    >
      {/* Live Fuzzy Search Input */}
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
          <span fg={p.primary}>
            <strong>⌕</strong>
          </span>
        </text>
        <input
          flexGrow={1}
          focused
          value={query}
          placeholder="Type to filter tabs, models, themes, toggles..."
          backgroundColor={p.bgPanel}
          textColor={p.textBright}
          placeholderColor={p.textMuted}
          onInput={(v) => {
            setQuery(v);
            setSelectedIdx(0);
          }}
          onSubmit={() => {
            const picked = filtered[safeIdx];
            if (picked) onExecute(picked.id);
          }}
        />
      </box>

      {/* Filtered Results Window */}
      <box
        flexDirection="column"
        height={VISIBLE}
        flexShrink={0}
        backgroundColor={p.bgPanel}
        paddingLeft={1}
        paddingRight={1}
      >
        {visibleItems.length === 0 ? (
          <text>
            <span fg={p.warning}>{`No actions match "${query}"`}</span>
          </text>
        ) : (
          visibleItems.map((item, idx) => {
            const absIdx = winStart + idx;
            const active = absIdx === safeIdx;
            const tag = `[${item.category}]`.padEnd(9);
            const labelW = Math.max(22, Math.floor(modalW * 0.44));
            const descW = Math.max(12, modalW - labelW - 18);
            return (
              <box
                key={item.id}
                flexDirection="row"
                height={1}
                width="100%"
                backgroundColor={active ? p.bgElement : p.bgPanel}
                onMouseDown={() => onExecute(item.id)}
              >
                <text wrapMode="none">
                  <span fg={active ? p.primary : p.textMuted}>{active ? "▸ " : "  "}</span>
                  <span fg={active ? p.accent : p.textMuted}>{tag}</span>
                  <span fg={active ? p.textBright : p.primary}>
                    {active ? (
                      <strong>{truncate(item.label, labelW).padEnd(labelW)}</strong>
                    ) : (
                      truncate(item.label, labelW).padEnd(labelW)
                    )}
                  </span>
                  <span fg={active ? p.text : p.textMuted}>{` ${truncate(item.description, descW)}`}</span>
                </text>
              </box>
            );
          })
        )}
      </box>
    </ModalFrame>
  );
}
