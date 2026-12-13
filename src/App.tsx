import type { SyntaxStyle } from "@opentui/core";
import { useKeyboard, useRenderer, useTerminalDimensions } from "@opentui/react";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { AgyAcpClient } from "./acp/client.js";
import type { AcpSessionSummary } from "./acp/types.js";
import { ChatView } from "./components/ChatView.js";
import { CommandPalette } from "./components/CommandPalette.js";
import { ConfigView } from "./components/ConfigView.js";
import { ContextView } from "./components/ContextView.js";
import { CustomizationsView } from "./components/CustomizationsView.js";
import { EikonStudioView } from "./components/EikonStudioView.js";
import { PermissionModal } from "./components/PermissionModal.js";
import { SessionsView } from "./components/SessionsView.js";
import { Sidebar } from "./components/Sidebar.js";
import { StatusFooter } from "./components/StatusFooter.js";
import { TopBar } from "./components/TopBar.js";
import { loadEikonAsset } from "./eikon/parser.js";
import {
  appReducer,
  createInitialAppState,
  type AppState,
  type CockpitTab,
} from "./store/appStore.js";
import {
  discoverLocalCustomizations,
  loadTuiConfig,
  readGitBranchFast,
  saveTuiConfig,
} from "./store/discovery.js";
import { buildSlashCommandCatalog, filterSlashCommands } from "./store/slashCommands.js";
import { getAllThemes, resolveTheme } from "./themes/builtins.js";
import { buildSyntaxStyle } from "./themes/types.js";
import { playChime } from "./utils/format.js";

export interface AppProps {
  cwd: string;
  initialTheme?: string;
  initialPreset?: "braille" | "d30";
  initialDraft?: string;
  resumeSessionId?: string;
  extraAcpArgs?: string[];
  /** Disable spawning real `agy acp` (for headless visual tests) */
  offlineTestState?: Partial<AppState>;
  onQuit?: () => void;
}

export function App({
  cwd,
  initialTheme,
  initialPreset,
  initialDraft,
  resumeSessionId,
  extraAcpArgs,
  offlineTestState,
  onQuit,
}: AppProps) {
  const renderer = useRenderer();
  const { width, height } = useTerminalDimensions();

  const savedCfg = useMemo(() => loadTuiConfig(), []);
  const [state, dispatch] = useReducer(
    appReducer,
    undefined,
    () => ({
      ...createInitialAppState({
        cwd,
        gitBranch: readGitBranchFast(cwd),
        themeId: initialTheme || savedCfg.theme,
        autoThemeByModel: initialTheme ? false : savedCfg.autoThemeByModel,
        eikonPreset: initialPreset || savedCfg.eikonPreset,
        pinnedEikonId: savedCfg.pinnedEikonId,
        showSidebar: savedCfg.showSidebar,
        showThoughtCloud: savedCfg.showThoughtCloud,
        soundEnabled: savedCfg.soundEnabled,
        customizations: discoverLocalCustomizations(cwd),
      }),
      ...(offlineTestState ?? {}),
    }),
  );

  const [draft, setDraft] = useState(initialDraft ?? "");
  const [slashSelectedIdx, setSlashSelectedIdx] = useState(0);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [historyIdx, setHistoryIdx] = useState<number | null>(null);
  const [tick, setTick] = useState(0);
  const clientRef = useRef<AgyAcpClient | null>(null);
  const soundRef = useRef(state.soundEnabled);
  soundRef.current = state.soundEnabled;

  const modalOpen = Boolean(state.pendingPermission) || state.showCommandPalette;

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
  }, []);

  const theme = useMemo(() => resolveTheme(state.themeId), [state.themeId]);

  // Load active Risomorphism-1911 .eikon asset (pinned override or auto-matched to active element & preset)
  const activeEikonAsset = useMemo(() => {
    if (state.pinnedEikonId) {
      return loadEikonAsset(state.pinnedEikonId, state.eikonPreset);
    }
    return loadEikonAsset(theme.eikonBaseId, state.eikonPreset);
  }, [state.pinnedEikonId, theme.eikonBaseId, state.eikonPreset]);

  // Build and dispose SyntaxStyle whenever theme changes
  const [syntaxStyle, setSyntaxStyle] = useState<SyntaxStyle | null>(null);
  useEffect(() => {
    const owner = (renderer as unknown as { nativeScene?: Parameters<typeof buildSyntaxStyle>[1] })
      .nativeScene;
    if (!owner) return;
    let style: SyntaxStyle | null = null;
    try {
      style = buildSyntaxStyle(theme, owner);
      setSyntaxStyle(style);
    } catch {
      setSyntaxStyle(null);
    }
    return () => {
      try {
        style?.destroy();
      } catch {
        // ignore
      }
    };
  }, [theme, renderer]);

  // Smooth ~7.5 fps animation tick for Risomorphism .eikon v1 frames & elemental spinner
  useEffect(() => {
    if (offlineTestState) return;
    const t = setInterval(() => setTick((n) => n + 1), 135);
    return () => clearInterval(t);
  }, [offlineTestState]);

  const handleExit = useCallback(() => {
    clientRef.current?.close();
    if (onQuit) {
      onQuit();
    } else {
      renderer.destroy();
      process.exit(0);
    }
  }, [onQuit, renderer]);

  // Boot live `agy acp` session
  useEffect(() => {
    if (offlineTestState) return;
    let cancelled = false;
    const client = new AgyAcpClient({
      cwd,
      extraArgs: extraAcpArgs,
      onSessionUpdate: (_sid, update) => {
        if (!cancelled) dispatch({ type: "ACP_SESSION_UPDATE", update });
      },
      onPermissionRequest: (req) => {
        if (!cancelled) {
          dispatch({ type: "SET_PERMISSION", req });
          playChime("approve", soundRef.current);
        }
      },
      onStderr: (line) => {
        if (!cancelled) dispatch({ type: "APPEND_STDERR", line });
      },
      onExit: (code) => {
        if (!cancelled) {
          dispatch({
            type: "SET_ACTIVITY",
            activity: "error",
            note: `agy acp exited (${code ?? "?"})`,
          });
          dispatch({
            type: "PUSH_SYSTEM_NOTICE",
            text: `agy acp process exited (code ${code ?? "unknown"}). Run /new or restart agy-tui.`,
          });
        }
      },
    });
    clientRef.current = client;

    (async () => {
      try {
        dispatch({ type: "SET_ACTIVITY", activity: "connecting", note: "Initializing agy acp..." });
        const init = await client.start();
        if (cancelled) return;
        const info = `${init.agentInfo?.name ?? "Antigravity ACP"} ${init.agentInfo?.version ?? ""}`.trim();
        dispatch({ type: "SET_AGENT_INFO", info });

        let sess;
        if (resumeSessionId) {
          dispatch({ type: "SET_ACTIVITY", activity: "connecting", note: "Resuming session..." });
          sess = await client.resumeSession(resumeSessionId, cwd);
        } else {
          dispatch({ type: "SET_ACTIVITY", activity: "connecting", note: "Opening session..." });
          sess = await client.newSession(cwd);
        }
        if (cancelled) return;

        dispatch({
          type: "SESSION_READY",
          sessionId: sess.sessionId,
          models: sess.models?.availableModels,
          currentModelId: sess.models?.currentModelId,
          modes: sess.modes?.availableModes,
          currentModeId: sess.modes?.currentModeId,
        });

        try {
          const list = await client.listSessions();
          if (!cancelled) dispatch({ type: "SET_SESSIONS", sessions: list });
        } catch {
          // non-fatal
        }
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        dispatch({ type: "SET_ACTIVITY", activity: "error", note: "ACP launch failed" });
        dispatch({
          type: "PUSH_SYSTEM_NOTICE",
          text: `Failed to connect to agy acp: ${msg}`,
        });
      }
    })();

    return () => {
      cancelled = true;
      client.close();
      clientRef.current = null;
    };
  }, [cwd, resumeSessionId, extraAcpArgs, offlineTestState]);

  const selectThemeManual = useCallback((themeId: string) => {
    const resolved = resolveTheme(themeId);
    dispatch({ type: "SET_THEME", themeId: resolved.id, manual: true });
    saveTuiConfig({ theme: resolved.id, autoThemeByModel: false });
  }, []);

  const toggleAutoMorph = useCallback(() => {
    const next = !state.autoThemeByModel;
    dispatch({ type: "TOGGLE_AUTO_MORPH" });
    saveTuiConfig({ autoThemeByModel: next });
  }, [state.autoThemeByModel]);

  const setEikonPreset = useCallback((preset: "braille" | "d30") => {
    dispatch({ type: "SET_EIKON_PRESET", preset });
    saveTuiConfig({ eikonPreset: preset });
  }, []);

  const toggleEikonPreset = useCallback(() => {
    const next = state.eikonPreset === "braille" ? "d30" : "braille";
    setEikonPreset(next);
  }, [state.eikonPreset, setEikonPreset]);

  const pinEikon = useCallback((eikonId: string | null) => {
    dispatch({ type: "SET_PINNED_EIKON", eikonId });
    saveTuiConfig({ pinnedEikonId: eikonId });
  }, []);

  const refreshSessions = useCallback(async () => {
    const client = clientRef.current;
    if (!client) return;
    try {
      const list = await client.listSessions();
      dispatch({ type: "SET_SESSIONS", sessions: list });
    } catch (err) {
      dispatch({
        type: "PUSH_SYSTEM_NOTICE",
        text: `Could not refresh sessions: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }, []);

  const startNewSession = useCallback(async () => {
    const client = clientRef.current;
    if (!client) {
      dispatch({ type: "CLEAR_CHAT" });
      return;
    }
    try {
      dispatch({ type: "SET_ACTIVITY", activity: "connecting", note: "Creating session..." });
      const sess = await client.newSession(cwd);
      dispatch({
        type: "SESSION_READY",
        sessionId: sess.sessionId,
        models: sess.models?.availableModels,
        currentModelId: sess.models?.currentModelId,
        modes: sess.modes?.availableModes,
        currentModeId: sess.modes?.currentModeId,
        clearMessages: true,
      });
      dispatch({ type: "SET_TAB", tab: "chat" });
      void refreshSessions();
    } catch (err) {
      dispatch({ type: "SET_ACTIVITY", activity: "error", note: "New session failed" });
      dispatch({
        type: "PUSH_SYSTEM_NOTICE",
        text: `Failed to create session: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }, [cwd, refreshSessions]);

  const resumeSession = useCallback(
    async (session: AcpSessionSummary) => {
      const client = clientRef.current;
      if (!client) return;
      try {
        dispatch({ type: "SET_ACTIVITY", activity: "connecting", note: "Loading session..." });
        dispatch({ type: "CLEAR_CHAT" });
        const sess = await client.resumeSession(session.sessionId, session.cwd || cwd);
        dispatch({
          type: "SESSION_READY",
          sessionId: sess.sessionId,
          models: sess.models?.availableModels,
          currentModelId: sess.models?.currentModelId,
          modes: sess.modes?.availableModes,
          currentModeId: sess.modes?.currentModeId,
          title: session.title,
        });
        dispatch({ type: "SET_TAB", tab: "chat" });
        dispatch({
          type: "PUSH_SYSTEM_NOTICE",
          text: `Resumed session: ${session.title || session.sessionId.slice(0, 8)}`,
        });
      } catch (err) {
        dispatch({ type: "SET_ACTIVITY", activity: "error", note: "Resume failed" });
        dispatch({
          type: "PUSH_SYSTEM_NOTICE",
          text: `Failed to resume session: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    },
    [cwd],
  );

  const forkSession = useCallback(
    async (targetId?: string, targetCwd?: string) => {
      const client = clientRef.current;
      const sid = targetId || state.sessionId;
      if (!client || !sid) return;
      try {
        dispatch({ type: "SET_ACTIVITY", activity: "connecting", note: "Forking session..." });
        const sess = await client.forkSession(sid, targetCwd || cwd);
        dispatch({
          type: "SESSION_READY",
          sessionId: sess.sessionId,
          models: sess.models?.availableModels,
          currentModelId: sess.models?.currentModelId,
          modes: sess.modes?.availableModes,
          currentModeId: sess.modes?.currentModeId,
        });
        dispatch({ type: "SET_TAB", tab: "chat" });
        dispatch({
          type: "PUSH_SYSTEM_NOTICE",
          text: `Forked into new session ${sess.sessionId.slice(0, 8)}`,
        });
        void refreshSessions();
      } catch (err) {
        dispatch({ type: "SET_ACTIVITY", activity: "idle", note: "Fork failed" });
        dispatch({
          type: "PUSH_SYSTEM_NOTICE",
          text: `Failed to fork: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    },
    [cwd, state.sessionId, refreshSessions],
  );

  const selectModel = useCallback(
    async (modelId: string) => {
      const client = clientRef.current;
      dispatch({ type: "SET_MODEL", modelId });
      if (!client || !state.sessionId) return;
      try {
        await client.setModel(state.sessionId, modelId);
        const label = state.models.find((m) => m.modelId === modelId)?.name ?? modelId;
        dispatch({ type: "PUSH_SYSTEM_NOTICE", text: `Model switched to ${label}` });
      } catch (err) {
        dispatch({
          type: "PUSH_SYSTEM_NOTICE",
          text: `Model switch failed: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    },
    [state.sessionId, state.models],
  );

  const selectMode = useCallback(
    async (modeId: string) => {
      const client = clientRef.current;
      dispatch({ type: "SET_MODE", modeId });
      if (!client || !state.sessionId) return;
      try {
        await client.setMode(state.sessionId, modeId);
        dispatch({ type: "PUSH_SYSTEM_NOTICE", text: `Execution mode set to '${modeId}'` });
      } catch (err) {
        dispatch({
          type: "PUSH_SYSTEM_NOTICE",
          text: `Mode switch failed: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    },
    [state.sessionId],
  );

  const handleSubmitPrompt = useCallback(
    async (rawText: string) => {
      let text = rawText.trim();
      if (slashMenuOpen && slashMatches.length > 0) {
        const picked = slashMatches[safeSlashIdx];
        if (picked) {
          text = picked.cmd;
        }
      }
      setDraft("");
      setSlashSelectedIdx(0);
      setSlashDismissed(false);
      setHistoryIdx(null);
      if (!text) return;

      if (text.startsWith("/")) {
        const [cmd, ...rest] = text.split(/\s+/);
        const arg = rest.join(" ").trim();
        const lower = cmd.toLowerCase();

        if (lower === "/quit" || lower === "/exit") {
          handleExit();
          return;
        }
        if (lower === "/help") {
          dispatch({ type: "TOGGLE_PALETTE", open: true });
          return;
        }
        if (lower === "/eikon" || lower === "/eikons") {
          if (!arg) {
            dispatch({ type: "SET_TAB", tab: "eikons" });
          } else if (arg === "auto" || arg === "unpin") {
            pinEikon(null);
            dispatch({
              type: "PUSH_SYSTEM_NOTICE",
              text: "Eikon unpinned — now auto-matching active Gemini model.",
            });
          } else {
            const found = loadEikonAsset(arg, state.eikonPreset);
            if (found) {
              pinEikon(found.id);
              dispatch({
                type: "PUSH_SYSTEM_NOTICE",
                text: `Pinned Eikon: ${found.id} (${found.grid.w}×${found.grid.h}, ${found.frames.length}f)`,
              });
            } else {
              dispatch({
                type: "PUSH_SYSTEM_NOTICE",
                text: `No .eikon matching '${arg}'. Press Alt+6 to browse Eikon Studio.`,
              });
            }
          }
          return;
        }
        if (lower === "/preset") {
          if (arg === "braille" || arg === "d30") {
            setEikonPreset(arg);
            dispatch({
              type: "PUSH_SYSTEM_NOTICE",
              text: `Risomorphism Eikon preset set to '${arg}'.`,
            });
          } else {
            toggleEikonPreset();
            dispatch({
              type: "PUSH_SYSTEM_NOTICE",
              text: `Risomorphism Eikon preset flipped to '${state.eikonPreset === "braille" ? "d30" : "braille"}'.`,
            });
          }
          return;
        }
        if (lower === "/morph") {
          toggleAutoMorph();
          dispatch({
            type: "PUSH_SYSTEM_NOTICE",
            text: `Model auto-morph ${!state.autoThemeByModel ? "ENABLED" : "disabled (theme pinned)"}.`,
          });
          return;
        }
        if (lower === "/theme" || lower === "/skin") {
          if (!arg || arg === "list") {
            const list = getAllThemes()
              .map((t) => `${t.id === theme.id ? "●" : "○"} ${t.id}`)
              .join("  ");
            dispatch({
              type: "PUSH_SYSTEM_NOTICE",
              text: `Themes: ${list}  (use /theme <id> or press Alt+5)`,
            });
          } else {
            const resolved = resolveTheme(arg);
            selectThemeManual(resolved.id);
            dispatch({
              type: "PUSH_SYSTEM_NOTICE",
              text: `Theme pinned to [${resolved.elementBadge}] ${resolved.name}`,
            });
          }
          return;
        }
        if (lower === "/model") {
          if (!arg) {
            dispatch({ type: "SET_TAB", tab: "config" });
          } else {
            const match = state.models.find(
              (m) =>
                m.modelId.toLowerCase().includes(arg.toLowerCase()) ||
                m.name.toLowerCase().includes(arg.toLowerCase()),
            );
            if (match) {
              await selectModel(match.modelId);
            } else {
              dispatch({
                type: "PUSH_SYSTEM_NOTICE",
                text: `No model matching '${arg}'. Open Alt+5 to pick from ${state.models.length} models.`,
              });
            }
          }
          return;
        }
        if (lower === "/mode") {
          if (!arg) {
            dispatch({ type: "SET_TAB", tab: "config" });
          } else {
            await selectMode(arg);
          }
          return;
        }
        if (lower === "/new" || lower === "/clear") {
          await startNewSession();
          return;
        }
        if (lower === "/fork") {
          await forkSession();
          return;
        }
        if (lower === "/sessions" || lower === "/resume") {
          void refreshSessions();
          dispatch({ type: "SET_TAB", tab: "sessions" });
          return;
        }
        if (lower === "/context") {
          dispatch({ type: "SET_TAB", tab: "context" });
          return;
        }
        if (lower === "/skills" || lower === "/agents" || lower === "/mcp") {
          dispatch({ type: "SET_CUSTOMIZATIONS", customizations: discoverLocalCustomizations(cwd) });
          dispatch({ type: "SET_TAB", tab: "customizations" });
          return;
        }
        if (lower === "/thought") {
          dispatch({ type: "TOGGLE_THOUGHT_CLOUD" });
          saveTuiConfig({ showThoughtCloud: !state.showThoughtCloud });
          return;
        }
        if (lower === "/sidebar") {
          dispatch({ type: "TOGGLE_SIDEBAR" });
          saveTuiConfig({ showSidebar: !state.showSidebar });
          return;
        }
        if (lower === "/sound") {
          dispatch({ type: "TOGGLE_SOUND" });
          saveTuiConfig({ soundEnabled: !state.soundEnabled });
          dispatch({
            type: "PUSH_SYSTEM_NOTICE",
            text: `macOS sound chimes ${!state.soundEnabled ? "ENABLED ♪" : "muted"}`,
          });
          return;
        }
      }

      const client = clientRef.current;
      if (!client || !state.sessionId) {
        dispatch({
          type: "PUSH_SYSTEM_NOTICE",
          text: "Not connected to an active agy acp session yet.",
        });
        return;
      }

      dispatch({ type: "PUSH_USER_MESSAGE", text });
      try {
        const res = await client.prompt(state.sessionId, text);
        dispatch({ type: "TURN_FINISHED", stopReason: res?.stopReason, usage: res?.usage });
        playChime("done", soundRef.current);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        dispatch({ type: "TURN_FINISHED", stopReason: "error" });
        dispatch({ type: "SET_ACTIVITY", activity: "error", note: "Turn failed" });
        dispatch({ type: "PUSH_SYSTEM_NOTICE", text: `Error: ${msg}` });
        playChime("error", soundRef.current);
      }
    },
    [
      cwd,
      forkSession,
      handleExit,
      pinEikon,
      refreshSessions,
      safeSlashIdx,
      selectMode,
      selectModel,
      selectThemeManual,
      setEikonPreset,
      slashMatches,
      slashMenuOpen,
      startNewSession,
      state.autoThemeByModel,
      state.eikonPreset,
      state.models,
      state.sessionId,
      state.showSidebar,
      state.showThoughtCloud,
      state.soundEnabled,
      theme.id,
      toggleAutoMorph,
      toggleEikonPreset,
    ],
  );

  const handlePermissionRespond = useCallback(
    (optionId: string | null) => {
      const req = state.pendingPermission;
      if (!req) return;
      clientRef.current?.respondPermission(req.rpcId, optionId);
      dispatch({ type: "SET_PERMISSION", req: null });
    },
    [state.pendingPermission],
  );

  const handlePaletteAction = useCallback(
    (actionId: string) => {
      dispatch({ type: "TOGGLE_PALETTE", open: false });
      if (actionId.startsWith("tab:")) {
        const tab = actionId.slice(4) as CockpitTab;
        if (tab === "sessions") void refreshSessions();
        dispatch({ type: "SET_TAB", tab });
      } else if (actionId.startsWith("theme:")) {
        selectThemeManual(actionId.slice(6));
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
      forkSession,
      handleExit,
      refreshSessions,
      selectThemeManual,
      startNewSession,
      state.showSidebar,
      state.showThoughtCloud,
      state.soundEnabled,
      toggleAutoMorph,
      toggleEikonPreset,
    ],
  );

  useKeyboard((key) => {
    if (key.ctrl && key.name === "c") {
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

    if (state.pendingPermission) return;

    if (key.ctrl && key.name === "k") {
      dispatch({ type: "TOGGLE_PALETTE" });
      return;
    }
    if (key.ctrl && key.name === "t") {
      dispatch({ type: "TOGGLE_THOUGHT_CLOUD" });
      saveTuiConfig({ showThoughtCloud: !state.showThoughtCloud });
      return;
    }
    if (key.ctrl && key.name === "b") {
      dispatch({ type: "TOGGLE_SIDEBAR" });
      saveTuiConfig({ showSidebar: !state.showSidebar });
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

    if (slashMenuOpen) {
      if (key.name === "escape") {
        setSlashDismissed(true);
        return;
      }
      if (slashMatches.length > 0) {
        if (key.name === "down") {
          setSlashSelectedIdx((idx) => (idx + 1) % slashMatches.length);
          return;
        }
        if (key.name === "up") {
          setSlashSelectedIdx((idx) => (idx - 1 + slashMatches.length) % slashMatches.length);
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
    }

    if (key.name === "escape") {
      if (state.showCommandPalette) {
        dispatch({ type: "TOGGLE_PALETTE", open: false });
        return;
      }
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
      }
      return;
    }

    if (state.activeTab === "chat" && !state.showCommandPalette && state.inputHistory.length > 0) {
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

  // Hide right Eikon rail inside Eikon Studio (Tab 6 already has its own full-size Eikon stage!)
  const showRightSidebar = state.showSidebar && width >= 108 && state.activeTab !== "eikons";
  const p = theme.palette;

  return (
    <box flexDirection="column" width="100%" height="100%" backgroundColor={p.bg}>
      <TopBar
        state={state}
        theme={theme}
        width={width}
        onSelectTab={(tab) => {
          if (tab === "sessions") void refreshSessions();
          dispatch({ type: "SET_TAB", tab });
        }}
      />

      <box flexDirection="row" flexGrow={1} width="100%" gap={0}>
        <box flexDirection="column" flexGrow={1} height="100%">
          {state.activeTab === "chat" ? (
            <ChatView
              state={state}
              theme={theme}
              eikonAsset={activeEikonAsset}
              tick={tick}
              showInlineWelcomeEikon={!showRightSidebar || width >= 148}
              syntaxStyle={syntaxStyle}
              draft={draft}
              inputFocused={!modalOpen}
              slashMenuOpen={slashMenuOpen}
              slashMatches={slashMatches}
              slashSelectedIdx={safeSlashIdx}
              slashTotalCount={slashCatalog.length}
              onDraftChange={handleDraftChange}
              onSubmit={handleSubmitPrompt}
            />
          ) : state.activeTab === "context" ? (
            <ContextView state={state} theme={theme} width={width} />
          ) : state.activeTab === "sessions" ? (
            <SessionsView
              state={state}
              theme={theme}
              focused={!modalOpen}
              onResume={resumeSession}
              onFork={(s) => void forkSession(s.sessionId, s.cwd)}
              onNewSession={() => void startNewSession()}
              onRefresh={() => void refreshSessions()}
            />
          ) : state.activeTab === "customizations" ? (
            <CustomizationsView
              state={state}
              theme={theme}
              focused={!modalOpen}
              onRescan={() =>
                dispatch({
                  type: "SET_CUSTOMIZATIONS",
                  customizations: discoverLocalCustomizations(cwd),
                })
              }
            />
          ) : state.activeTab === "config" ? (
            <ConfigView
              state={state}
              theme={theme}
              focused={!modalOpen}
              onSelectTheme={selectThemeManual}
              onSelectModel={(m) => void selectModel(m)}
              onSelectMode={(m) => void selectMode(m)}
              onToggleAutoMorph={toggleAutoMorph}
              onToggleEikonPreset={toggleEikonPreset}
              onToggleSound={() => {
                dispatch({ type: "TOGGLE_SOUND" });
                saveTuiConfig({ soundEnabled: !state.soundEnabled });
              }}
              onToggleSidebar={() => {
                dispatch({ type: "TOGGLE_SIDEBAR" });
                saveTuiConfig({ showSidebar: !state.showSidebar });
              }}
              onToggleThought={() => {
                dispatch({ type: "TOGGLE_THOUGHT_CLOUD" });
                saveTuiConfig({ showThoughtCloud: !state.showThoughtCloud });
              }}
            />
          ) : (
            <EikonStudioView
              state={state}
              theme={theme}
              tick={tick}
              width={width}
              height={height}
              focused={!modalOpen}
              onPinEikon={pinEikon}
              onTogglePreset={toggleEikonPreset}
            />
          )}
        </box>

        {showRightSidebar ? (
          <Sidebar
            state={state}
            theme={theme}
            eikonAsset={activeEikonAsset}
            tick={tick}
            terminalWidth={width}
            terminalHeight={height}
          />
        ) : null}
      </box>

      <StatusFooter
        state={state}
        theme={theme}
        eikonAsset={activeEikonAsset}
        tick={tick}
        width={width}
      />

      {state.pendingPermission ? (
        <PermissionModal
          request={state.pendingPermission}
          theme={theme}
          onRespond={handlePermissionRespond}
        />
      ) : null}

      {state.showCommandPalette && !state.pendingPermission ? (
        <CommandPalette
          theme={theme}
          onExecute={handlePaletteAction}
          onClose={() => dispatch({ type: "TOGGLE_PALETTE", open: false })}
        />
      ) : null}
    </box>
  );
}
