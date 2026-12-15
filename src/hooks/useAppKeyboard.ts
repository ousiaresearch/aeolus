import type { CliRenderer, ScrollBoxRenderable } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import { useCallback, useRef, type Dispatch, type MutableRefObject, type RefObject } from "react";
import type { AgyAcpClient } from "../acp/client.js";
import { isModalLayer, type FocusLayer } from "../keys/focusLayers.js";
import type { SetupMode, SetupSectionId } from "../setup/cliArgs.js";
import type { AppAction, AppState, CockpitTab } from "../store/appStore.js";
import { readClipboardImage, type ClipboardImageAttachment, type PasteChip } from "../store/composerUtils.js";
import { saveTuiConfig } from "../store/discovery.js";
import type { SlashCommandEntry } from "../store/slashCommands.js";
import type { ToastLevel } from "../ui/ToastHost.js";
import { readTextFromClipboard } from "../utils/clipboard.js";

export interface UseAppKeyboardOptions {
  state: AppState;
  dispatch: Dispatch<AppAction>;
  renderer: CliRenderer;
  height: number;
  focusLayer: FocusLayer;
  draft: string;
  setDraft: React.Dispatch<React.SetStateAction<string>>;
  slashMenuOpen: boolean;
  slashMatches: SlashCommandEntry[];
  safeSlashIdx: number;
  setSlashSelectedIdx: React.Dispatch<React.SetStateAction<number>>;
  setSlashDismissed: React.Dispatch<React.SetStateAction<boolean>>;
  atMenuOpen: boolean;
  atMatches: string[];
  safeAtIdx: number;
  setAtSelectedIdx: React.Dispatch<React.SetStateAction<number>>;
  setAtDismissed: React.Dispatch<React.SetStateAction<boolean>>;
  pasteChips: PasteChip[];
  setPasteChipsExpanded: React.Dispatch<React.SetStateAction<boolean>>;
  setAttachedImages: React.Dispatch<React.SetStateAction<ClipboardImageAttachment[]>>;
  historyIdx: number | null;
  setHistoryIdx: React.Dispatch<React.SetStateAction<number | null>>;
  chatScrollRef: RefObject<ScrollBoxRenderable | null>;
  clientRef: MutableRefObject<AgyAcpClient | null>;
  setSetupLaunchOpts: React.Dispatch<
    React.SetStateAction<{ mode?: SetupMode; section?: SetupSectionId; reset?: boolean }>
  >;
  showToast: (message: string, level?: ToastLevel) => void;
  copyPayload: (raw: string, label: string, redact?: boolean) => boolean;
  handleCopyCommand: (modeArg: string) => void;
  pasteRawIntoDraft: (raw: string) => void;
  handlePickAtFile: (filePath: string) => void;
  handleStashToggle: () => void;
  openExternalEditor: () => Promise<void>;
  handleRewindLastTurn: (arg?: string) => Promise<void> | void;
  handleExit: () => void;
  refreshSessions: () => Promise<void>;
  refreshInsights: (syncFirst?: boolean) => unknown;
  refreshCurator: () => unknown;
  refreshKanban: () => unknown;
  refreshSchedules: () => unknown;
  handleSmartPivot: (hint?: string) => Promise<void>;
  selectThemeManual: (themeId: string) => void;
  selectModel: (modelId: string) => Promise<void>;
  onCycleMode?: () => Promise<void> | void;
  toggleEikonPreset: () => void;
  toggleAutoMorph: () => void;
  startNewSession: () => Promise<void>;
  forkSession: (targetId?: string, targetCwd?: string) => Promise<void>;
  handleSubmitPrompt: (raw: string) => Promise<void>;
}

export function useAppKeyboard({
  state,
  dispatch,
  renderer,
  height,
  focusLayer,
  draft,
  setDraft,
  slashMenuOpen,
  slashMatches,
  safeSlashIdx,
  setSlashSelectedIdx,
  setSlashDismissed,
  atMenuOpen,
  atMatches,
  safeAtIdx,
  setAtSelectedIdx,
  setAtDismissed,
  pasteChips,
  setPasteChipsExpanded,
  setAttachedImages,
  historyIdx,
  setHistoryIdx,
  chatScrollRef,
  clientRef,
  setSetupLaunchOpts,
  showToast,
  copyPayload,
  handleCopyCommand,
  pasteRawIntoDraft,
  handlePickAtFile,
  handleStashToggle,
  openExternalEditor,
  handleRewindLastTurn,
  handleExit,
  refreshSessions,
  refreshInsights,
  refreshCurator,
  refreshKanban,
  refreshSchedules,
  handleSmartPivot,
  selectThemeManual,
  selectModel,
  onCycleMode,
  toggleEikonPreset,
  toggleAutoMorph,
  startNewSession,
  forkSession,
  handleSubmitPrompt,
}: UseAppKeyboardOptions): { handlePaletteAction: (actionId: string) => void } {
  const lastEscPressRef = useRef(0);

  const handlePaletteAction = useCallback(
    (actionId: string) => {
      dispatch({ type: "TOGGLE_PALETTE", open: false });
      if (actionId === "overlay:models") {
        dispatch({ type: "SET_OVERLAY", overlay: "model_picker" });
      } else if (actionId === "overlay:sessions") {
        void refreshSessions();
        dispatch({ type: "SET_OVERLAY", overlay: "session_switcher" });
      } else if (actionId === "overlay:artifacts") {
        dispatch({ type: "SET_OVERLAY", overlay: "artifacts" });
      } else if (actionId === "overlay:diff") {
        dispatch({ type: "SET_OVERLAY", overlay: "diff_drawer" });
      } else if (actionId === "overlay:terminal") {
        dispatch({ type: "SET_OVERLAY", overlay: "terminal" });
      } else if (actionId === "overlay:history") {
        dispatch({ type: "SET_OVERLAY", overlay: "history_search" });
      } else if (actionId === "overlay:setup") {
        setSetupLaunchOpts({ mode: "reconfigure" });
        dispatch({ type: "SET_OVERLAY", overlay: "setup" });
      } else if (actionId === "overlay:remote") {
        dispatch({ type: "SET_OVERLAY", overlay: "remote" });
      } else if (actionId === "overlay:doctor") {
        dispatch({ type: "SET_OVERLAY", overlay: "doctor" });
      } else if (actionId === "overlay:search") {
        void handleSubmitPrompt("/search");
      } else if (actionId === "overlay:insights") {
        refreshInsights(true);
        dispatch({ type: "SET_OVERLAY", overlay: "insights" });
      } else if (actionId === "overlay:curator") {
        refreshCurator();
        dispatch({ type: "SET_OVERLAY", overlay: "curator" });
      } else if (actionId === "overlay:agents") {
        refreshSchedules();
        dispatch({ type: "SET_OVERLAY", overlay: "agents" });
      } else if (actionId === "overlay:kanban") {
        refreshKanban();
        dispatch({ type: "SET_OVERLAY", overlay: "kanban" });
      } else if (actionId === "cmd:refine") {
        void handleSubmitPrompt("/refine");
      } else if (actionId === "cmd:save_md") {
        void handleSubmitPrompt("/save md");
      } else if (actionId === "cmd:handoff") {
        void handleSubmitPrompt("/handoff");
      } else if (actionId === "cmd:review_cross") {
        void handleSubmitPrompt("/review cross");
      } else if (actionId === "overlay:diagnostics") {
        dispatch({ type: "SET_OVERLAY", overlay: "diagnostics" });
      } else if (actionId === "overlay:hub") {
        dispatch({ type: "SET_OVERLAY", overlay: "hub" });
      } else if (actionId === "cmd:pivot") {
        void handleSmartPivot();
      } else if (actionId === "cmd:compact") {
        dispatch({ type: "SET_TAB", tab: "chat" });
        void handleSubmitPrompt("/compact");
      } else if (actionId === "cmd:copy") {
        handleCopyCommand("last");
      } else if (actionId === "cmd:copy_code") {
        handleCopyCommand("code");
      } else if (actionId === "toggle:mouse") {
        try {
          const next = !renderer.useMouse;
          renderer.useMouse = next;
          showToast(
            next
              ? "TUI mouse mode ON (clickable panels & auto-copy drag)"
              : "TUI mouse mode OFF — native OS terminal selection active",
            "info",
          );
        } catch {
          showToast("Could not toggle mouse mode", "warning");
        }
      } else if (actionId.startsWith("tab:")) {
        const tab = actionId.slice(4) as CockpitTab;
        if (tab === "sessions") void refreshSessions();
        dispatch({ type: "SET_TAB", tab });
      } else if (actionId.startsWith("theme:")) {
        selectThemeManual(actionId.slice(6));
      } else if (actionId.startsWith("model:")) {
        void selectModel(actionId.slice(6));
      } else if (actionId === "toggle:preset") {
        toggleEikonPreset();
      } else if (actionId === "toggle:morph") {
        toggleAutoMorph();
      } else if (actionId === "cmd:new") {
        void startNewSession();
      } else if (actionId === "cmd:fork") {
        void forkSession();
      } else if (actionId === "toggle:sidebar") {
        dispatch({ type: "TOGGLE_SIDEBAR" });
        saveTuiConfig({ showSidebar: !state.showSidebar });
      } else if (actionId === "toggle:thought") {
        dispatch({ type: "TOGGLE_THOUGHT_CLOUD" });
        saveTuiConfig({ showThoughtCloud: !state.showThoughtCloud });
      } else if (actionId === "toggle:sound") {
        dispatch({ type: "TOGGLE_SOUND" });
        saveTuiConfig({ soundEnabled: !state.soundEnabled });
      } else if (actionId === "cmd:quit") {
        handleExit();
      }
    },
    [
      dispatch,
      forkSession,
      handleCopyCommand,
      handleExit,
      handleSmartPivot,
      handleSubmitPrompt,
      refreshCurator,
      refreshInsights,
      refreshKanban,
      refreshSchedules,
      refreshSessions,
      renderer,
      selectModel,
      selectThemeManual,
      setSetupLaunchOpts,
      showToast,
      startNewSession,
      state.showSidebar,
      state.showThoughtCloud,
      state.soundEnabled,
      toggleAutoMorph,
      toggleEikonPreset,
    ],
  );

  // Centralized Focus-Layer Keyboard Router (eliminates modal shortcut leakage!)
  useKeyboard((key) => {
    // Explicit Copy: Cmd+C or Ctrl+Shift+C copies active selection (or last assistant response)
    if (
      (key.super && key.name === "c") ||
      (key.ctrl && key.shift && key.name === "c")
    ) {
      const sel = renderer.getSelection()?.getSelectedText().trim() ?? "";
      if (sel) {
        copyPayload(sel, "selection", false);
        renderer.clearSelection();
      } else {
        handleCopyCommand("last");
      }
      return;
    }

    if (key.ctrl && key.name === "c") {
      // Smart Ctrl+C: copy active selection instead of quitting!
      const sel = renderer.getSelection()?.getSelectedText().trim() ?? "";
      if (sel) {
        copyPayload(sel, "selection", false);
        renderer.clearSelection();
        return;
      }
      if (
        state.activity === "thinking" ||
        state.activity === "working" ||
        state.activity === "tool_use"
      ) {
        if (state.sessionId) clientRef.current?.cancel(state.sessionId);
        return;
      }
      handleExit();
      return;
    }

    // Explicit Paste into Chat composer: Cmd+V, Ctrl+V, or Ctrl+Shift+V (native pbpaste + image paste)
    if (
      !isModalLayer(focusLayer) &&
      state.activeTab === "chat" &&
      ((key.super && key.name === "v") || (key.ctrl && key.name === "v"))
    ) {
      const clip = readTextFromClipboard();
      if (clip.ok && clip.text) {
        pasteRawIntoDraft(clip.text);
      } else {
        const img = readClipboardImage();
        if (img) {
          setAttachedImages((prev) => [...prev, img]);
          showToast(`Attached clipboard ${img.label}`, "success");
        } else {
          showToast("Clipboard is empty or unreadable", "info");
        }
      }
      return;
    }

    // Toggle palette closed even while palette layer is active
    if (focusLayer === "palette" && key.ctrl && key.name === "k") {
      dispatch({ type: "TOGGLE_PALETTE", open: false });
      return;
    }

    // Modals & overlays completely absorb all other keys (their own handlers own Escape/navigation)
    if (isModalLayer(focusLayer)) return;

    if (key.ctrl && key.name === "k") {
      dispatch({ type: "TOGGLE_PALETTE", open: true });
      return;
    }
    if (key.ctrl && key.name === "o") {
      dispatch({ type: "SET_OVERLAY", overlay: "model_picker" });
      return;
    }
    if (key.ctrl && key.name === "x") {
      void refreshSessions();
      dispatch({ type: "SET_OVERLAY", overlay: "session_switcher" });
      return;
    }
    if ((key.meta || key.option) && key.name === "l") {
      dispatch({ type: "SET_OVERLAY", overlay: "diagnostics" });
      return;
    }
    if ((key.meta || key.option) && key.name === "h") {
      dispatch({ type: "SET_OVERLAY", overlay: "hub" });
      return;
    }
    if (key.ctrl && key.name === "t") {
      dispatch({ type: "TOGGLE_THOUGHT_CLOUD" });
      saveTuiConfig({ showThoughtCloud: !state.showThoughtCloud });
      showToast(`Thought Cloud ${!state.showThoughtCloud ? "ON" : "hidden"}`, "info");
      return;
    }
    if (key.ctrl && key.name === "b") {
      dispatch({ type: "TOGGLE_SIDEBAR" });
      saveTuiConfig({ showSidebar: !state.showSidebar });
      return;
    }
    if (state.activeTab === "chat" && key.ctrl && key.name === "r") {
      dispatch({ type: "SET_OVERLAY", overlay: "history_search" });
      return;
    }
    if (state.activeTab === "chat" && key.shift && key.name === "tab") {
      void onCycleMode?.();
      return;
    }
    if (state.activeTab === "chat" && key.ctrl && key.name === "s") {
      handleStashToggle();
      return;
    }
    if (state.activeTab === "chat" && key.ctrl && key.name === "g") {
      void openExternalEditor();
      return;
    }
    if (state.activeTab === "chat" && key.ctrl && key.name === "p") {
      if (pasteChips.length > 0) {
        setPasteChipsExpanded((v) => !v);
      } else {
        showToast("No paste chips in draft (paste ≥6 lines or ≥360 chars)", "info");
      }
      return;
    }

    const tabMap: Record<string, CockpitTab> = {
      "1": "chat",
      "2": "context",
      "3": "sessions",
      "4": "customizations",
      "5": "config",
      "6": "eikons",
      f1: "chat",
      f2: "context",
      f3: "sessions",
      f4: "customizations",
      f5: "config",
      f6: "eikons",
    };
    if ((key.meta || key.option || key.name.startsWith("f")) && tabMap[key.name]) {
      const nextTab = tabMap[key.name];
      if (nextTab === "sessions") void refreshSessions();
      dispatch({ type: "SET_TAB", tab: nextTab });
      return;
    }

    // Slash menu owns Esc, Up, Down, Tab (even when matches is empty — prevents history wipe!)
    if (focusLayer === "slash") {
      if (key.name === "escape") {
        setSlashDismissed(true);
        return;
      }
      if (key.name === "down") {
        if (slashMatches.length > 0) {
          setSlashSelectedIdx((idx) => (idx + 1) % slashMatches.length);
        }
        return;
      }
      if (key.name === "up") {
        if (slashMatches.length > 0) {
          setSlashSelectedIdx((idx) => (idx - 1 + slashMatches.length) % slashMatches.length);
        }
        return;
      }
      if (key.name === "tab") {
        const picked = slashMatches[safeSlashIdx];
        if (picked) {
          setDraft(picked.insertSpace ? `${picked.cmd} ` : picked.cmd);
          setSlashSelectedIdx(0);
        }
        return;
      }
    }

    // @file autocomplete owns Esc, Up, Down, Tab
    if (!slashMenuOpen && atMenuOpen) {
      if (key.name === "escape") {
        setAtDismissed(true);
        return;
      }
      if (key.name === "down") {
        setAtSelectedIdx((idx) => (idx + 1) % atMatches.length);
        return;
      }
      if (key.name === "up") {
        setAtSelectedIdx((idx) => (idx - 1 + atMatches.length) % atMatches.length);
        return;
      }
      if (key.name === "tab") {
        const picked = atMatches[safeAtIdx];
        if (picked) handlePickAtFile(picked);
        return;
      }
    }

    // Keyboard scroll for Chat stream (PgUp/PgDn / Ctrl+U / Ctrl+D)
    if (focusLayer === "composer") {
      if (key.name === "pageup" || (key.ctrl && key.name === "u")) {
        chatScrollRef.current?.scrollBy(-Math.max(4, Math.floor(height * 0.4)));
        return;
      }
      if (key.name === "pagedown" || (key.ctrl && key.name === "d")) {
        chatScrollRef.current?.scrollBy(Math.max(4, Math.floor(height * 0.4)));
        return;
      }
    }

    if (key.name === "escape") {
      if (
        state.sessionId &&
        (state.activity === "thinking" ||
          state.activity === "working" ||
          state.activity === "tool_use")
      ) {
        clientRef.current?.cancel(state.sessionId);
        return;
      }
      if (state.activeTab !== "chat") {
        dispatch({ type: "SET_TAB", tab: "chat" });
        return;
      }
      // Double-Esc (`Esc Esc`) in idle chat rewinds last turn + shadow-git checkpoint
      const now = Date.now();
      if (now - lastEscPressRef.current <= 550) {
        lastEscPressRef.current = 0;
        void handleRewindLastTurn();
      } else {
        lastEscPressRef.current = now;
        if (state.messages.some((m) => m.role === "user")) {
          showToast("Press Esc again to /rewind last turn", "info");
        }
      }
      return;
    }

    // Only cycle inputHistory when composer is single-line so multiline Up/Down moves cursor normally
    if (focusLayer === "composer" && state.inputHistory.length > 0 && !draft.includes("\n")) {
      if (key.name === "up") {
        const nextIdx =
          historyIdx === null
            ? state.inputHistory.length - 1
            : Math.max(0, historyIdx - 1);
        setHistoryIdx(nextIdx);
        setDraft(state.inputHistory[nextIdx] ?? "");
      } else if (key.name === "down" && historyIdx !== null) {
        if (historyIdx >= state.inputHistory.length - 1) {
          setHistoryIdx(null);
          setDraft("");
        } else {
          const nextIdx = historyIdx + 1;
          setHistoryIdx(nextIdx);
          setDraft(state.inputHistory[nextIdx] ?? "");
        }
      }
    }
  });

  return { handlePaletteAction };
}
