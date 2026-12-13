import type { CliRenderer } from "@opentui/core";
import { usePaste, useSelectionHandler } from "@opentui/react";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { useCallback, useMemo, useRef, useState } from "react";
import { isModalLayer, type FocusLayer } from "../keys/focusLayers.js";
import type { AppState } from "../store/appStore.js";
import {
  createPasteChip,
  expandPasteChips,
  extractActiveAtMention,
  fuzzyFilterFiles,
  indexWorkspaceFiles,
  loadPromptStash,
  popPromptStash,
  pushPromptStash,
  shouldCollapseToPasteChip,
  type ClipboardImageAttachment,
  type PasteChip,
} from "../store/composerUtils.js";
import { redactSecrets } from "../store/redact.js";
import {
  buildSlashCommandCatalog,
  filterSlashCommands,
  type SlashCommandEntry,
} from "../store/slashCommands.js";
import type { ToastLevel } from "../ui/ToastHost.js";
import {
  copyTextToClipboard,
  extractLastCodeBlock,
  normalizePastedTextForInput,
} from "../utils/clipboard.js";

export interface UseComposerOptions {
  cwd: string;
  initialDraft?: string;
  state: AppState;
  renderer: CliRenderer;
  modalOpen: boolean;
  isOffline: boolean;
  showToast: (message: string, level?: ToastLevel) => void;
}

export interface ComposerController {
  draft: string;
  setDraft: React.Dispatch<React.SetStateAction<string>>;
  slashCatalog: SlashCommandEntry[];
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
  setPasteChips: React.Dispatch<React.SetStateAction<PasteChip[]>>;
  pasteChipsExpanded: boolean;
  setPasteChipsExpanded: React.Dispatch<React.SetStateAction<boolean>>;
  attachedImages: ClipboardImageAttachment[];
  setAttachedImages: React.Dispatch<React.SetStateAction<ClipboardImageAttachment[]>>;
  stashCount: number;
  setStashCount: React.Dispatch<React.SetStateAction<number>>;
  historyIdx: number | null;
  setHistoryIdx: React.Dispatch<React.SetStateAction<number | null>>;
  handleDraftChange: (val: string) => void;
  handlePickAtFile: (filePath: string) => void;
  openExternalEditor: () => Promise<void>;
  handleStashToggle: () => void;
  copyPayload: (raw: string, label: string, redact?: boolean) => boolean;
  handleCopyCommand: (modeArg: string) => void;
  pasteRawIntoDraft: (raw: string) => void;
  attachPasteHandler: (focusLayer: FocusLayer) => void;
}

export function useComposer({
  cwd,
  initialDraft,
  state,
  renderer,
  modalOpen,
  isOffline,
  showToast,
}: UseComposerOptions): Omit<ComposerController, "attachPasteHandler"> & {
  bindPasteFocusLayer: (focusLayer: FocusLayer) => void;
} {
  const [draft, setDraft] = useState(initialDraft ?? "");
  const [slashSelectedIdx, setSlashSelectedIdx] = useState(0);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [atSelectedIdx, setAtSelectedIdx] = useState(0);
  const [atDismissed, setAtDismissed] = useState(false);
  const [pasteChips, setPasteChips] = useState<PasteChip[]>([]);
  const [pasteChipsExpanded, setPasteChipsExpanded] = useState(false);
  const [attachedImages, setAttachedImages] = useState<ClipboardImageAttachment[]>([]);
  const [stashCount, setStashCount] = useState<number>(() =>
    isOffline ? 0 : loadPromptStash().length,
  );
  const [historyIdx, setHistoryIdx] = useState<number | null>(null);

  const nextChipIdRef = useRef(1);
  const workspaceFilesRef = useRef<string[] | null>(null);
  const lastCopiedSelectionRef = useRef<string>("");
  const focusLayerRef = useRef<FocusLayer>("composer");

  const bindPasteFocusLayer = useCallback((layer: FocusLayer) => {
    focusLayerRef.current = layer;
  }, []);

  const slashCatalog = useMemo(
    () => buildSlashCommandCatalog(state.availableCommands, state.customizations.skills),
    [state.availableCommands, state.customizations.skills],
  );

  const slashMenuOpen =
    state.activeTab === "chat" &&
    !modalOpen &&
    draft.startsWith("/") &&
    !draft.includes(" ") &&
    !slashDismissed;

  const slashMatches = useMemo(
    () => (slashMenuOpen ? filterSlashCommands(draft, slashCatalog) : []),
    [slashMenuOpen, draft, slashCatalog],
  );

  const safeSlashIdx =
    slashMatches.length > 0 ? Math.min(slashSelectedIdx, slashMatches.length - 1) : 0;

  const handleDraftChange = useCallback((val: string) => {
    setDraft(val);
    setSlashSelectedIdx(0);
    setSlashDismissed(false);
    setAtSelectedIdx(0);
    setAtDismissed(false);
  }, []);

  const activeAtMention = useMemo(() => {
    if (slashMenuOpen || atDismissed || state.activeTab !== "chat") return null;
    return extractActiveAtMention(draft);
  }, [slashMenuOpen, atDismissed, state.activeTab, draft]);

  const atMatches = useMemo(() => {
    if (!activeAtMention) return [];
    if (!workspaceFilesRef.current) {
      workspaceFilesRef.current = indexWorkspaceFiles(cwd, 2000);
    }
    return fuzzyFilterFiles(workspaceFilesRef.current, activeAtMention.query, 6);
  }, [activeAtMention, cwd]);

  const atMenuOpen = Boolean(activeAtMention && atMatches.length > 0 && !slashMenuOpen);
  const safeAtIdx = atMatches.length > 0 ? Math.min(atSelectedIdx, atMatches.length - 1) : 0;

  const handlePickAtFile = useCallback(
    (filePath: string) => {
      if (!activeAtMention) return;
      const before = draft.slice(0, activeAtMention.startIdx);
      setDraft(`${before}@${filePath} `);
      setAtSelectedIdx(0);
      setAtDismissed(true);
    },
    [activeAtMention, draft],
  );

  const openExternalEditor = useCallback(async () => {
    const tmpFile = join(tmpdir(), `agy-prompt-${process.pid}-${Date.now()}.md`);
    const expanded = expandPasteChips(draft, pasteChips);
    const editorCmd = process.env.VISUAL || process.env.EDITOR || "vi";
    try {
      writeFileSync(tmpFile, expanded, "utf8");
      await renderer.suspend();
      const proc = Bun.spawnSync(["/bin/sh", "-c", `${editorCmd} "$1"`, "_", tmpFile], {
        stdin: "inherit",
        stdout: "inherit",
        stderr: "inherit",
      });
      await renderer.resume();
      if (proc.exitCode === 0 && existsSync(tmpFile)) {
        const edited = readFileSync(tmpFile, "utf8").replace(/\n+$/, "");
        setDraft(edited);
        setPasteChips([]);
        showToast(`Loaded ${edited.length} chars from ${editorCmd}`, "success");
      } else {
        showToast(`Editor exited with code ${proc.exitCode}`, "warning");
      }
    } catch (err) {
      try {
        await renderer.resume();
      } catch {
        // ignore
      }
      showToast(
        `Editor error: ${err instanceof Error ? err.message : String(err)}`,
        "error",
      );
    } finally {
      try {
        if (existsSync(tmpFile)) unlinkSync(tmpFile);
      } catch {
        // ignore
      }
    }
  }, [draft, pasteChips, renderer, showToast]);

  const handleStashToggle = useCallback(() => {
    const current = expandPasteChips(draft, pasteChips);
    if (current.trim()) {
      const next = pushPromptStash(current);
      setStashCount(next.length);
      setDraft("");
      setPasteChips([]);
      showToast(`Stashed draft (${next.length} saved · Ctrl+S to pop)`, "info");
    } else {
      const { popped, remaining } = popPromptStash();
      setStashCount(remaining.length);
      if (popped) {
        setDraft(popped.text);
        showToast("Restored stashed prompt", "success");
      } else {
        showToast("Prompt stash is empty", "info");
      }
    }
  }, [draft, pasteChips, showToast]);

  // Mouse drag text selection -> native pbcopy + OSC 52 clipboard auto-copy (fires on drag release)
  useSelectionHandler((selection) => {
    if (isOffline) return;
    if (selection.isDragging) return;
    const selected = selection.getSelectedText().trim();
    if (!selected || selected === lastCopiedSelectionRef.current) return;
    const res = copyTextToClipboard(selected, renderer);
    if (res.ok) {
      lastCopiedSelectionRef.current = selected;
      showToast(`Copied ${selected.length} chars to clipboard`, "success");
    }
  });

  const copyPayload = useCallback(
    (raw: string, label: string, redact = true) => {
      const payload = redact ? redactSecrets(raw) : raw;
      if (!payload.trim()) {
        showToast(`Nothing to copy for ${label}`, "info");
        return false;
      }
      const res = copyTextToClipboard(payload, renderer);
      if (res.ok) {
        showToast(`Copied ${label} (${payload.length} chars)`, "success");
        return true;
      }
      showToast("Clipboard unavailable in this environment", "warning");
      return false;
    },
    [renderer, showToast],
  );

  const handleCopyCommand = useCallback(
    (modeArg: string) => {
      const mode = modeArg.trim().toLowerCase() || "last";
      const assistantMsgs = state.messages.filter((m) => m.role === "assistant" && m.content.trim());
      const lastAssistant = assistantMsgs[assistantMsgs.length - 1];

      if (mode === "all" || mode === "transcript") {
        const transcript = state.messages
          .map((m) => `## ${m.role.toUpperCase()}\n${m.content}`)
          .join("\n\n");
        copyPayload(transcript, "transcript", true);
        return;
      }

      if (mode === "code") {
        if (!lastAssistant) {
          showToast("No assistant response yet to copy code from", "info");
          return;
        }
        const block = extractLastCodeBlock(lastAssistant.content);
        if (!block) {
          showToast("No fenced code block found in last response", "info");
          return;
        }
        copyPayload(block, "last code block", true);
        return;
      }

      if (mode === "raw") {
        if (!lastAssistant) {
          showToast("No assistant response yet to copy", "info");
          return;
        }
        copyPayload(lastAssistant.content, "last response (raw)", false);
        return;
      }

      if (!lastAssistant) {
        showToast("No assistant response yet to copy", "info");
        return;
      }
      copyPayload(lastAssistant.content, "last response", true);
    },
    [copyPayload, showToast, state.messages],
  );

  const pasteRawIntoDraft = useCallback(
    (raw: string) => {
      if (!raw) return;
      if (shouldCollapseToPasteChip(raw)) {
        const chip = createPasteChip(nextChipIdRef.current++, raw);
        setPasteChips((prev) => [...prev, chip]);
        setDraft((prev) => (prev ? `${prev} ${chip.token}` : chip.token));
        setSlashSelectedIdx(0);
        setSlashDismissed(false);
        showToast(
          `Collapsed paste (${chip.lineCount}L) → ${chip.token} (Ctrl+P preview)`,
          "info",
        );
        return;
      }
      const normalized = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n").slice(0, 32000);
      if (!normalized.trim()) {
        const cleaned = normalizePastedTextForInput(raw, 32000);
        if (!cleaned) return;
        setDraft((prev) => (prev ? `${prev}${cleaned}` : cleaned));
        return;
      }
      const lineCount = normalized.split("\n").length;
      setDraft((prev) => (prev ? `${prev}${normalized}` : normalized));
      setSlashSelectedIdx(0);
      setSlashDismissed(false);
      if (lineCount > 1 || normalized.length >= 120) {
        showToast(
          `Pasted ${normalized.length} chars${lineCount > 1 ? ` (${lineCount} lines)` : ""}`,
          "info",
        );
      }
    },
    [showToast],
  );

  // Bracketed paste handler (handles Cmd+V / terminal paste even if focus drifted off <input>)
  usePaste((event) => {
    if (isModalLayer(focusLayerRef.current)) return;
    if (state.activeTab !== "chat") return;
    event.preventDefault();
    const text = new TextDecoder().decode(event.bytes);
    pasteRawIntoDraft(text);
  });

  return {
    draft,
    setDraft,
    slashCatalog,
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
    setPasteChips,
    pasteChipsExpanded,
    setPasteChipsExpanded,
    attachedImages,
    setAttachedImages,
    stashCount,
    setStashCount,
    historyIdx,
    setHistoryIdx,
    handleDraftChange,
    handlePickAtFile,
    openExternalEditor,
    handleStashToggle,
    copyPayload,
    handleCopyCommand,
    pasteRawIntoDraft,
    bindPasteFocusLayer,
  };
}
