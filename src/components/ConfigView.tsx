import type { SelectOption } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import { join } from "node:path";
import { useMemo, useState } from "react";
import type { RemoteConfig, RemoteTunnelMode } from "../remote/remoteConfig.js";
import type { NamedCloudflareTunnelInfo } from "../remote/tunnel.js";
import type {
  AppState,
  ApprovalGuardianSetting,
  ChatDensity,
  ReasoningEffort,
} from "../store/appStore.js";
import {
  AEOLUS_DIR,
  describeEffectiveAcpCommand,
  type AgyTuiConfig,
} from "../store/discovery.js";
import { syncAeolusPolicyToAgySettings } from "../store/agySandboxSync.js";
import { classifyModelPool } from "../store/quota.js";
import type { SecurityGuardAction, TokenGuardConfig } from "../store/tokenGuardConfig.js";
import { getAllThemes } from "../themes/builtins.js";
import type { AgyTheme } from "../themes/types.js";
import { fmtTokens } from "../utils/format.js";

export type ConfigSection = "appearance" | "models" | "cli" | "guardrails" | "remote";

const SECTION_ORDER: ConfigSection[] = ["appearance", "models", "cli", "guardrails", "remote"];
const EFFORT_ORDER: ReasoningEffort[] = ["none", "low", "medium", "high", "xhigh", "max"];
const PIVOT_ORDER: Array<"auto" | "gemini" | "claude"> = ["auto", "gemini", "claude"];
const GUARDIAN_ORDER: ApprovalGuardianSetting[] = ["off", "advisory", "smart"];
const AUX_MODEL_ORDER: string[] = [
  "auto",
  "Gemini Hydrogen",
  "Gemini Helium",
  "Gemini Carbon",
  "Claude Sonnet 5.5",
];
const SECURITY_ACTION_ORDER: SecurityGuardAction[] = ["ask", "deny", "warn"];
const TUNNEL_MODE_ORDER: RemoteTunnelMode[] = [
  "auto",
  "cloudflared-named",
  "tailscale",
  "cloudflared",
  "none",
];
const IDE_MCP_PORTS = [0, 3000, 8080, 9222];
const WEB_PORTS = [8787, 8788, 9000];
const COLD_CACHE_TTLS = [270, 300, 450];
const DEBOUNCE_PRESETS = [600, 900, 1500];
const APPROVAL_TIMEOUT_PRESETS = [180_000, 300_000, 600_000];
const PIN_PRESETS: Array<{ label: string; soft: number; hard: number }> = [
  { label: "Strict (120K / 180K)", soft: 120_000, hard: 180_000 },
  { label: "Balanced (160K / 240K)", soft: 160_000, hard: 240_000 },
  { label: "Relaxed (200K / 300K)", soft: 200_000, hard: 300_000 },
];
const READ_CAP_PRESETS: Array<{ label: string; unbounded: number; span: number }> = [
  { label: "Tight (220 / 400 lines)", unbounded: 220, span: 400 },
  { label: "Standard (260 / 480 lines)", unbounded: 260, span: 480 },
  { label: "Generous (400 / 800 lines)", unbounded: 400, span: 800 },
];

export interface ConfigViewProps {
  state: AppState;
  theme: AgyTheme;
  width: number;
  focused: boolean;
  tuiConfig: AgyTuiConfig;
  remoteConfig: RemoteConfig;
  cliExtraAcpArgs?: string[];
  activeAcpCommand?: string;
  localCloudflareTunnels?: NamedCloudflareTunnelInfo[];
  mouseCapture?: boolean;
  onSelectTheme: (themeId: string) => void;
  onSelectModel: (modelId: string) => void;
  onSelectMode: (modeId: string) => void;
  onSetEffort: (effort: ReasoningEffort) => void;
  onToggleAutoMorph: () => void;
  onToggleEikonPreset: () => void;
  onToggleSound: () => void;
  onToggleSidebar: () => void;
  onToggleThought: () => void;
  onSetDensity?: (density: ChatDensity) => void;
  onToggleDetails?: () => void;
  onToggleFocusMode?: () => void;
  onToggleMouseCapture?: () => void;
  onSetGuardianMode?: (mode: ApprovalGuardianSetting) => void;
  onUpdateTuiConfig?: (patch: Partial<AgyTuiConfig>, toastMsg?: string) => void;
  onUpdateTokenGuard?: (patch: Partial<TokenGuardConfig>, toastMsg?: string) => void;
  onUpdateRemoteConfig?: (patch: Partial<RemoteConfig>, toastMsg?: string) => void;
  onRestartAcp?: () => void;
  onOpenRemoteHub?: () => void;
}

export function ConfigView({
  state,
  theme,
  width,
  focused,
  tuiConfig,
  remoteConfig,
  cliExtraAcpArgs = [],
  activeAcpCommand,
  localCloudflareTunnels = [],
  mouseCapture = true,
  onSelectTheme,
  onSelectModel,
  onSelectMode,
  onSetEffort,
  onToggleAutoMorph,
  onToggleEikonPreset,
  onToggleSound,
  onToggleSidebar,
  onToggleThought,
  onSetDensity,
  onToggleDetails,
  onToggleFocusMode,
  onToggleMouseCapture,
  onSetGuardianMode,
  onUpdateTuiConfig,
  onUpdateTokenGuard,
  onUpdateRemoteConfig,
  onRestartAcp,
  onOpenRemoteHub,
}: ConfigViewProps) {
  const [section, setSection] = useState<ConfigSection>("appearance");
  const [subPane, setSubPane] = useState<"left" | "right" | "rightBottom">("left");
  const allThemes = useMemo(() => getAllThemes(), []);
  const [previewThemeId, setPreviewThemeId] = useState<string | null>(null);

  const previewTheme = useMemo(
    () => (previewThemeId ? allThemes.find((t) => t.id === previewThemeId) ?? theme : theme),
    [previewThemeId, allThemes, theme],
  );
  const p = previewTheme.palette;
  const pp = previewTheme.palette;
  const tg = state.tokenGuard;

  const effectiveAcpCmd = useMemo(
    () => describeEffectiveAcpCommand(tuiConfig, cliExtraAcpArgs),
    [tuiConfig, cliExtraAcpArgs],
  );
  const acpNeedsRestart = Boolean(activeAcpCommand && activeAcpCommand !== effectiveAcpCmd);

  const cycleSubPane = (reverse = false) => {
    if (section === "appearance") {
      setSubPane((cur) => (cur === "left" ? "right" : "left"));
      return;
    }
    if (section === "models") {
      const order: Array<"left" | "right" | "rightBottom"> = ["left", "right", "rightBottom"];
      const idx = order.indexOf(subPane);
      setSubPane(order[(idx + (reverse ? order.length - 1 : 1)) % order.length]);
      return;
    }
    const idx = SECTION_ORDER.indexOf(section);
    const next = SECTION_ORDER[(idx + (reverse ? SECTION_ORDER.length - 1 : 1)) % SECTION_ORDER.length];
    setSection(next);
    setSubPane("left");
  };

  useKeyboard((key) => {
    if (!focused) return;
    if (key.name === "tab") {
      cycleSubPane(Boolean(key.shift));
    } else if (key.name === "escape" && previewThemeId) {
      setPreviewThemeId(null);
    } else if (key.name === "1") {
      setSection("appearance");
      setSubPane("left");
    } else if (key.name === "2") {
      setSection("models");
      setSubPane("left");
    } else if (key.name === "3") {
      setSection("cli");
      setSubPane("left");
    } else if (key.name === "4") {
      setSection("guardrails");
      setSubPane("left");
    } else if (key.name === "5") {
      setSection("remote");
      setSubPane("left");
    } else if (key.name === "r" && section === "cli") {
      onRestartAcp?.();
    } else if (key.name === "m" && section === "appearance") {
      onToggleAutoMorph();
    } else if (key.name === "p" && section === "appearance") {
      onToggleEikonPreset();
    } else if (key.name === "e" && (section === "appearance" || section === "models")) {
      const idx = EFFORT_ORDER.indexOf(state.effort);
      onSetEffort(EFFORT_ORDER[(idx + 1) % EFFORT_ORDER.length]);
    } else if (key.name === "s" && section === "appearance") {
      onToggleSound();
    } else if (key.name === "b" && section === "appearance") {
      onToggleSidebar();
    } else if (key.name === "t" && section === "appearance") {
      onToggleThought();
    }
  });

  // ── Section 1: Appearance & Cockpit ──
  const themeOptions: SelectOption[] = allThemes.map((t) => ({
    name: `${t.id === theme.id ? "● " : "  "}[${t.elementBadge}] ${t.name}${t.source === "custom" ? " [json]" : ""}${t.isLight ? " ☀" : ""}`,
    description: t.description,
    value: t.id,
  }));
  const activeThemeIdx = Math.max(
    0,
    allThemes.findIndex((t) => t.id === (previewThemeId ?? theme.id)),
  );

  const cockpitOptions: SelectOption[] = [
    {
      name: `Auto-Morph Theme      [${state.autoThemeByModel ? "ON" : "off"}]`,
      description: "Automatically switch elemental palette on model change (m)",
      value: "autoMorph",
    },
    {
      name: `Eikon Render Preset   [${state.eikonPreset}]`,
      description: "CLI --preset braille|d30 — animated 48×24 sidebar sprite mode (p)",
      value: "eikonPreset",
    },
    {
      name: `Chat Density          [${state.density}]`,
      description: "Slash /density — comfortable vs compact transcript spacing",
      value: "density",
    },
    {
      name: `Tool Details          [${state.showDetails ? "expanded" : "collapsed"}]`,
      description: "Slash /details — auto-expand tool outputs and thought blocks",
      value: "details",
    },
    {
      name: `Focus Mode            [${state.focusMode ? "ON" : "off"}]`,
      description: "Slash /focus — hide sidebar rail for maximum chat width",
      value: "focus",
    },
    {
      name: `Sidebar Eikon Rail    [${state.showSidebar ? "ON" : "off"}]`,
      description: "Toggle right Eikon stage & context sidebar (b / Ctrl+B)",
      value: "sidebar",
    },
    {
      name: `Thought Cloud         [${state.showThoughtCloud ? "ON" : "off"}]`,
      description: "Show live reasoning preview in sidebar (t / Ctrl+T)",
      value: "thought",
    },
    {
      name: `Sound Chimes          [${state.soundEnabled ? "ON" : "off"}]`,
      description: "macOS chimes on turn completion and tool approvals (s)",
      value: "sound",
    },
    {
      name: `Mouse Capture         [${mouseCapture ? "ON" : "off"}]`,
      description: "Slash /mouse — disable for native OS terminal text selection",
      value: "mouse",
    },
  ];

  const handleCockpitAction = (key: string) => {
    switch (key) {
      case "autoMorph":
        onToggleAutoMorph();
        break;
      case "eikonPreset":
        onToggleEikonPreset();
        break;
      case "density": {
        const next: ChatDensity = state.density === "compact" ? "comfortable" : "compact";
        onSetDensity?.(next);
        break;
      }
      case "details":
        onToggleDetails?.();
        break;
      case "focus":
        onToggleFocusMode?.();
        break;
      case "sidebar":
        onToggleSidebar();
        break;
      case "thought":
        onToggleThought();
        break;
      case "sound":
        onToggleSound();
        break;
      case "mouse":
        onToggleMouseCapture?.();
        break;
    }
  };

  // ── Section 2: Models, Modes & Policy ──
  const modelOptions: SelectOption[] =
    state.models.length > 0
      ? state.models.map((m) => {
          const pool = classifyModelPool(m.modelId) === "gemini" ? "Gem" : "3P";
          return {
            name: `${m.modelId === state.currentModelId ? "● " : "  "}${m.name} [${pool}]`,
            description: `${m.modelId} (CLI --model)`,
            value: m.modelId,
          };
        })
      : [{ name: "Waiting for agy acp...", description: "Connecting", value: "" }];
  const currentModelIdx = Math.max(
    0,
    state.models.findIndex((m) => m.modelId === state.currentModelId),
  );

  const modeOptions: SelectOption[] =
    state.modes.length > 0
      ? state.modes.map((m) => ({
          name: `${m.id === state.currentModeId ? "● " : "  "}${m.name}`,
          description: `${m.description ?? m.id} (CLI --mode)`,
          value: m.id,
        }))
      : [
          { name: "default", description: "Ask before edits and commands (--mode default)", value: "default" },
          { name: "accept-edits", description: "Auto-approve workspace edits (--mode accept-edits)", value: "accept-edits" },
          { name: "auto", description: "Sandbox auto mode (--mode auto)", value: "auto" },
          { name: "plan", description: "Plan before editing (--mode plan)", value: "plan" },
        ];
  const currentModeIdx = Math.max(
    0,
    modeOptions.findIndex((m) => m.value === state.currentModeId),
  );

  const pivotPref = tuiConfig.pivotPreference ?? "auto";
  const auxModelPref = tuiConfig.auxiliaryModel?.trim() || "auto";
  const policyOptions: SelectOption[] = [
    {
      name: `Reasoning Effort      [${state.effort}]`,
      description: "Live ACP thought_level + CLI --effort none|low|medium|high|xhigh|max (e)",
      value: "effort",
    },
    {
      name: `Auxiliary Model       [${auxModelPref}]`,
      description: "Background helper model for guardian, /distill, /refine, /btw & cron",
      value: "auxModel",
    },
    {
      name: `Low-Quota Pivot       [${pivotPref}]`,
      description: "Slash /pivot target pool when 5h quota runs low (auto|gemini|claude)",
      value: "pivot",
    },
    {
      name: `Approval Guardian     [${state.approvalGuardianMode}]`,
      description: "Slash /guardian — off | advisory risk banner | smart low-risk auto-allow",
      value: "guardian",
    },
  ];

  const handlePolicyAction = (key: string) => {
    if (key === "effort") {
      const idx = EFFORT_ORDER.indexOf(state.effort);
      onSetEffort(EFFORT_ORDER[(idx + 1) % EFFORT_ORDER.length]);
    } else if (key === "auxModel") {
      const idx = AUX_MODEL_ORDER.indexOf(auxModelPref);
      const next = AUX_MODEL_ORDER[(idx + 1) % AUX_MODEL_ORDER.length];
      onUpdateTuiConfig?.(
        { auxiliaryModel: next === "auto" ? undefined : next },
        `Auxiliary model → ${next === "auto" ? "auto (pool-aware Gemini Hydrogen)" : next}`,
      );
    } else if (key === "pivot") {
      const idx = PIVOT_ORDER.indexOf(pivotPref);
      const next = PIVOT_ORDER[(idx + 1) % PIVOT_ORDER.length];
      onUpdateTuiConfig?.({ pivotPreference: next }, `Low-quota /pivot preference → ${next}`);
    } else if (key === "guardian") {
      const idx = GUARDIAN_ORDER.indexOf(state.approvalGuardianMode);
      const next = GUARDIAN_ORDER[(idx + 1) % GUARDIAN_ORDER.length];
      onSetGuardianMode?.(next);
    }
  };

  // ── Section 3: CLI & ACP Launch Flags ──
  const agentNames = useMemo(
    () => ["", ...state.customizations.agents.map((a) => a.name)],
    [state.customizations.agents],
  );
  const currentAgent = tuiConfig.acpAgent ?? "";
  const extraDirs = tuiConfig.acpAddDirs ?? [];
  const defaultLogPath = join(AEOLUS_DIR, "logs", "acp.log");

  const cliFlagOptions: SelectOption[] = [
    {
      name: `Terminal Sandbox        [${tuiConfig.acpSandbox ? "ON" : "off"}]`,
      description: "CLI --sandbox — run agy acp terminal commands inside OS sandbox",
      value: "acpSandbox",
    },
    {
      name: `Skip Permissions (YOLO) [${tuiConfig.acpYolo ? "ON ⚠" : "off"}]`,
      description: "CLI --yolo / --dangerously-skip-permissions — auto-approve all tools",
      value: "acpYolo",
    },
    {
      name: `Process Per Session     [${tuiConfig.acpProcessPerSession ? "ON" : "off"}]`,
      description: "CLI --process-per-session — isolated ACP worker per workspace tab",
      value: "acpProcessPerSession",
    },
    {
      name: `Disable Telemetry       [${tuiConfig.acpDisableTelemetry ? "ON" : "off"}]`,
      description: "CLI --disable-telemetry — disable Antigravity CLI telemetry",
      value: "acpDisableTelemetry",
    },
    {
      name: `Default Customizations  [${tuiConfig.acpIncludeDefaultCustomizations === false ? "off" : "ON"}]`,
      description: "CLI --include-default-customizations — load built-in AGY skills/agents",
      value: "acpIncludeDefaultCustomizations",
    },
    {
      name: `Startup Agent Persona   [${currentAgent || "default"}]`,
      description: `CLI --agent <name> — cycle ${state.customizations.agents.length} discovered local agent(s)`,
      value: "acpAgent",
    },
    {
      name: `Isolated Git Worktree   [${tuiConfig.defaultWorktree ? "ON" : "off"}]`,
      description: "CLI -w / --worktree — launch new aeolus sessions in a git worktree",
      value: "defaultWorktree",
    },
    {
      name: `Auto Remote Control     [${tuiConfig.autoRemoteControl ? "ON" : "off"}]`,
      description: "CLI --remote-control — start native agy remote-control on startup",
      value: "autoRemoteControl",
    },
    {
      name: `Cloud Remote Agent      [${tuiConfig.acpRemoteAgent ? "ON" : "off"}]`,
      description: "CLI --remote-agent — offload sessions to Antigravity Cloud Remote Agents",
      value: "acpRemoteAgent",
    },
    {
      name: "Sync OS Sandbox Rules   [settings.json]",
      description: "Merge Aeolus workspace & deny rules into native agy settings.json sandbox permissions",
      value: "syncAgySandbox",
    },
    {
      name: `Host IDE MCP Port       [${tuiConfig.acpIdeMcpPort ? String(tuiConfig.acpIdeMcpPort) : "off"}]`,
      description: "CLI --ide-mcp-port <port> — connect ACP to a host IDE MCP server",
      value: "acpIdeMcpPort",
    },
    {
      name: `ACP Log File            [${tuiConfig.acpLogFile ? "ON" : "off"}]`,
      description: `CLI --log-file <path> — ${tuiConfig.acpLogFile || defaultLogPath}`,
      value: "acpLogFile",
    },
    {
      name: `Extra Workspace Dirs    [${extraDirs.length > 0 ? `${extraDirs.length} dir(s)` : "none"}]`,
      description:
        extraDirs.length > 0
          ? `CLI --add-dir: ${extraDirs.join(", ")} (Enter clears saved extra dirs)`
          : "CLI --add-dir <path> — pass extra workspace directories on launch",
      value: "acpAddDirs",
    },
    {
      name: acpNeedsRestart
        ? "↻ Restart ACP Server Now  [PENDING CHANGES]"
        : "↻ Restart ACP Server Now",
      description: "Apply updated CLI/ACP flags live without quitting aeolus (r)",
      value: "restartAcp",
    },
  ];

  const handleCliFlagAction = (key: string) => {
    switch (key) {
      case "acpSandbox": {
        const next = !tuiConfig.acpSandbox;
        onUpdateTuiConfig?.({ acpSandbox: next }, `--sandbox ${next ? "ON" : "off"} (press r to restart ACP)`);
        break;
      }
      case "acpYolo": {
        const next = !tuiConfig.acpYolo;
        onUpdateTuiConfig?.(
          { acpYolo: next },
          `--dangerously-skip-permissions ${next ? "ON" : "off"} (press r to restart ACP)`,
        );
        break;
      }
      case "acpProcessPerSession": {
        const next = !tuiConfig.acpProcessPerSession;
        onUpdateTuiConfig?.(
          { acpProcessPerSession: next },
          `--process-per-session ${next ? "ON" : "off"} (press r to restart ACP)`,
        );
        break;
      }
      case "acpDisableTelemetry": {
        const next = !tuiConfig.acpDisableTelemetry;
        onUpdateTuiConfig?.(
          { acpDisableTelemetry: next },
          `--disable-telemetry ${next ? "ON" : "off"} (press r to restart ACP)`,
        );
        break;
      }
      case "acpIncludeDefaultCustomizations": {
        const next = tuiConfig.acpIncludeDefaultCustomizations === false;
        onUpdateTuiConfig?.(
          { acpIncludeDefaultCustomizations: next },
          `--include-default-customizations ${next ? "ON" : "off"} (press r to restart ACP)`,
        );
        break;
      }
      case "acpAgent": {
        const idx = Math.max(0, agentNames.indexOf(currentAgent));
        const next = agentNames[(idx + 1) % agentNames.length] ?? "";
        onUpdateTuiConfig?.(
          { acpAgent: next || undefined },
          `--agent ${next || "(default)"} (press r to restart ACP)`,
        );
        break;
      }
      case "defaultWorktree": {
        const next = !tuiConfig.defaultWorktree;
        onUpdateTuiConfig?.({ defaultWorktree: next }, `Default -w/--worktree ${next ? "ON" : "off"}`);
        break;
      }
      case "autoRemoteControl": {
        const next = !tuiConfig.autoRemoteControl;
        onUpdateTuiConfig?.({ autoRemoteControl: next }, `Auto --remote-control ${next ? "ON" : "off"}`);
        break;
      }
      case "acpRemoteAgent": {
        const next = !tuiConfig.acpRemoteAgent;
        onUpdateTuiConfig?.(
          { acpRemoteAgent: next },
          `--remote-agent ${next ? "ON" : "off"} (press r to restart ACP)`,
        );
        break;
      }
      case "syncAgySandbox": {
        const sync = syncAeolusPolicyToAgySettings({
          enableTerminalSandbox: tuiConfig.acpSandbox ?? true,
          deniedCommands: state.tokenGuard.denyRules,
        });
        onUpdateTuiConfig?.(
          {},
          `Synced OS sandbox to settings.json (+${sync.addedAllow} allow / +${sync.addedDeny} deny)`,
        );
        break;
      }
      case "acpIdeMcpPort": {
        const cur = tuiConfig.acpIdeMcpPort ?? 0;
        const idx = IDE_MCP_PORTS.indexOf(cur);
        const next = IDE_MCP_PORTS[(idx + 1) % IDE_MCP_PORTS.length];
        onUpdateTuiConfig?.(
          { acpIdeMcpPort: next || undefined },
          `--ide-mcp-port ${next ? next : "off"} (press r to restart ACP)`,
        );
        break;
      }
      case "acpLogFile": {
        const next = tuiConfig.acpLogFile ? undefined : defaultLogPath;
        onUpdateTuiConfig?.(
          { acpLogFile: next },
          `--log-file ${next ? "enabled" : "off"} (press r to restart ACP)`,
        );
        break;
      }
      case "acpAddDirs": {
        if (extraDirs.length > 0) {
          onUpdateTuiConfig?.({ acpAddDirs: [] }, "Cleared saved --add-dir entries");
        } else {
          onUpdateTuiConfig?.({}, "Use `aeolus --add-dir <path>` or edit ~/.gemini/aeolus/config.json");
        }
        break;
      }
      case "restartAcp":
        onRestartAcp?.();
        break;
    }
  };

  // ── Section 4: Guardrails & Token Pin (`token-guard.json`) ──
  const pinSummary = `${fmtTokens(tg.softContextPinTokens)} / ${fmtTokens(tg.hardContextPinTokens)}`;
  const guardrailOptions: SelectOption[] = [
    {
      name: `Guardrail Plugin Master [${tg.enabled ? "ON" : "off"}]`,
      description: "Master switch for ~/.gemini/aeolus/token-guard.json hooks",
      value: "enabled",
    },
    {
      name: `Context Pin Thresholds  [${pinSummary}]`,
      description: "Cycle Strict (120K/180K) → Balanced (160K/240K) → Relaxed (200K/300K) (/pin)",
      value: "pinPreset",
    },
    {
      name: `Cold-Cache Idle TTL     [${tg.coldCacheIdleSeconds}s]`,
      description: "Cycle 270s / 300s / 450s — warn before busting a cold prompt cache",
      value: "coldCacheIdleSeconds",
    },
    {
      name: `Auto-Compact Hard Pin   [${tg.autoCompactOnHardPin !== false ? "ON" : "off"}]`,
      description: "Automatically run /compact and continue when context crosses hard pin",
      value: "autoCompactOnHardPin",
    },
    {
      name: `Hard-Pin Model Nudge    [${tg.injectModelNudgeOnHardPin ? "ON" : "off"}]`,
      description: "Inject terse compaction nudge into model when hard pin is exceeded",
      value: "injectModelNudgeOnHardPin",
    },
    {
      name: `Read File Line Caps     [${tg.maxUnboundedReadLines} / ${tg.maxExplicitReadSpan}]`,
      description: "PreToolUse read_guard.py unbounded & explicit span caps",
      value: "readCaps",
    },
    {
      name: `25-Rule Code Security   [${tg.securityGuardEnabled ? "ON" : "off"}]`,
      description: "PreToolUse security_guard.py static rules (eval, shell=True, XSS, etc.)",
      value: "securityGuardEnabled",
    },
    {
      name: `Security Guard Action   [${tg.securityGuardAction}]`,
      description: "Cycle ask | deny | warn when a static security rule triggers",
      value: "securityGuardAction",
    },
    {
      name: `Credential-Path Block   [${tg.credentialPathGuardEnabled ? "ON" : "off"}]`,
      description: "Block reads/writes to .env, auth.json, SSH keys, and credential dirs",
      value: "credentialPathGuardEnabled",
    },
    {
      name: `Post-Tool Guard Master  [${tg.postToolGuardEnabled ? "ON" : "off"}]`,
      description: "PostToolUse post_tool_guard.py master switch",
      value: "postToolGuardEnabled",
    },
    {
      name: `Loop / Cycle Detector   [${tg.loopDetectorEnabled ? "ON" : "off"}]`,
      description: `Flag repeated identical calls & A,B,A,B cycles (threshold ${tg.loopRepeatThreshold})`,
      value: "loopDetectorEnabled",
    },
    {
      name: `Duplicate Output Stub   [${tg.duplicateStubEnabled ? "ON" : "off"}]`,
      description: `Stub byte-identical repeat tool outputs >=${tg.duplicateStubMinChars} chars`,
      value: "duplicateStubEnabled",
    },
    {
      name: `TAG / Injection Scanner [${tg.tagInjectionScanEnabled ? "ON" : "off"}]`,
      description: "Detect Unicode TAG smuggling & prompt-injection markers in tool results",
      value: "tagInjectionScanEnabled",
    },
    {
      name: `Subdir AGENTS.md Hints  [${tg.subdirAgentsHintsEnabled ? "ON" : "off"}]`,
      description: "Progressively surface nested subdirectory AGENTS.md rules once per dir",
      value: "subdirAgentsHintsEnabled",
    },
    {
      name: `Verify-on-Stop Gate     [${tg.verifyOnStopEnabled ? "ON" : "off"}]`,
      description: "Stop hook verify_stop_guard.py — prompt verification after code edits",
      value: "verifyOnStopEnabled",
    },
    {
      name: `Post-Edit Syntax / LSP  [${tg.lspCheckEnabled ? `ON (${tg.lspCheckTimeoutMs}ms)` : "off"}]`,
      description: "Run fast syntax check on edited .py/.json/.ts/.tsx files after edit",
      value: "lspCheckEnabled",
    },
  ];

  const handleGuardrailAction = (key: string) => {
    switch (key) {
      case "enabled":
        onUpdateTokenGuard?.({ enabled: !tg.enabled }, `aeolus-guard ${!tg.enabled ? "ON" : "off"}`);
        break;
      case "pinPreset": {
        const curIdx = PIN_PRESETS.findIndex((x) => x.soft === tg.softContextPinTokens);
        const next = PIN_PRESETS[(curIdx + 1) % PIN_PRESETS.length];
        onUpdateTokenGuard?.(
          { softContextPinTokens: next.soft, hardContextPinTokens: next.hard },
          `Context Pin → ${next.label}`,
        );
        break;
      }
      case "coldCacheIdleSeconds": {
        const idx = COLD_CACHE_TTLS.indexOf(tg.coldCacheIdleSeconds);
        const next = COLD_CACHE_TTLS[(idx + 1) % COLD_CACHE_TTLS.length];
        onUpdateTokenGuard?.({ coldCacheIdleSeconds: next }, `Cold-cache TTL → ${next}s`);
        break;
      }
      case "autoCompactOnHardPin":
        onUpdateTokenGuard?.(
          { autoCompactOnHardPin: tg.autoCompactOnHardPin === false },
          `Auto-compact on hard pin ${tg.autoCompactOnHardPin === false ? "ON" : "off"}`,
        );
        break;
      case "injectModelNudgeOnHardPin":
        onUpdateTokenGuard?.(
          { injectModelNudgeOnHardPin: !tg.injectModelNudgeOnHardPin },
          `Hard-pin model nudge ${!tg.injectModelNudgeOnHardPin ? "ON" : "off"}`,
        );
        break;
      case "readCaps": {
        const curIdx = READ_CAP_PRESETS.findIndex((x) => x.unbounded === tg.maxUnboundedReadLines);
        const next = READ_CAP_PRESETS[(curIdx + 1) % READ_CAP_PRESETS.length];
        onUpdateTokenGuard?.(
          { maxUnboundedReadLines: next.unbounded, maxExplicitReadSpan: next.span },
          `Read caps → ${next.label}`,
        );
        break;
      }
      case "securityGuardEnabled":
        onUpdateTokenGuard?.(
          { securityGuardEnabled: !tg.securityGuardEnabled },
          `25-rule security guard ${!tg.securityGuardEnabled ? "ON" : "off"}`,
        );
        break;
      case "securityGuardAction": {
        const idx = SECURITY_ACTION_ORDER.indexOf(tg.securityGuardAction);
        const next = SECURITY_ACTION_ORDER[(idx + 1) % SECURITY_ACTION_ORDER.length];
        onUpdateTokenGuard?.({ securityGuardAction: next }, `Security guard action → ${next}`);
        break;
      }
      case "credentialPathGuardEnabled":
        onUpdateTokenGuard?.(
          { credentialPathGuardEnabled: !tg.credentialPathGuardEnabled },
          `Credential-path block ${!tg.credentialPathGuardEnabled ? "ON" : "off"}`,
        );
        break;
      case "postToolGuardEnabled":
        onUpdateTokenGuard?.(
          { postToolGuardEnabled: !tg.postToolGuardEnabled },
          `Post-tool guard ${!tg.postToolGuardEnabled ? "ON" : "off"}`,
        );
        break;
      case "loopDetectorEnabled":
        onUpdateTokenGuard?.(
          { loopDetectorEnabled: !tg.loopDetectorEnabled },
          `Loop/cycle detector ${!tg.loopDetectorEnabled ? "ON" : "off"}`,
        );
        break;
      case "duplicateStubEnabled":
        onUpdateTokenGuard?.(
          { duplicateStubEnabled: !tg.duplicateStubEnabled },
          `Duplicate-output stubbing ${!tg.duplicateStubEnabled ? "ON" : "off"}`,
        );
        break;
      case "tagInjectionScanEnabled":
        onUpdateTokenGuard?.(
          { tagInjectionScanEnabled: !tg.tagInjectionScanEnabled },
          `TAG/injection scanner ${!tg.tagInjectionScanEnabled ? "ON" : "off"}`,
        );
        break;
      case "subdirAgentsHintsEnabled":
        onUpdateTokenGuard?.(
          { subdirAgentsHintsEnabled: !tg.subdirAgentsHintsEnabled },
          `Subdir AGENTS.md hints ${!tg.subdirAgentsHintsEnabled ? "ON" : "off"}`,
        );
        break;
      case "verifyOnStopEnabled":
        onUpdateTokenGuard?.(
          { verifyOnStopEnabled: !tg.verifyOnStopEnabled },
          `Verify-on-Stop gate ${!tg.verifyOnStopEnabled ? "ON" : "off"}`,
        );
        break;
      case "lspCheckEnabled":
        onUpdateTokenGuard?.(
          { lspCheckEnabled: !tg.lspCheckEnabled },
          `Post-edit syntax/LSP check ${!tg.lspCheckEnabled ? "ON" : "off"}`,
        );
        break;
    }
  };

  // ── Section 5: Remote & Tunnel (`remote.json`, non-secret fields) ──
  const tunnelNames = useMemo(
    () => ["", ...localCloudflareTunnels.map((t) => t.name)],
    [localCloudflareTunnels],
  );
  const currentNamedTunnel = remoteConfig.cloudflaredTunnelName ?? "";

  const remoteOptions: SelectOption[] = [
    {
      name: `Cellular Tunnel Mode    [${remoteConfig.tunnelMode}]`,
      description: "CLI --tunnel auto | cloudflared-named | tailscale | cloudflared | none",
      value: "tunnelMode",
    },
    {
      name: `Named Cloudflare Tunnel [${currentNamedTunnel || "none"}]`,
      description:
        localCloudflareTunnels.length > 0
          ? `CLI --tunnel-name — cycle ${localCloudflareTunnels.length} local Cloudflare tunnel(s)`
          : "CLI --tunnel-name <name> — set persistent named Cloudflare tunnel",
      value: "cloudflaredTunnelName",
    },
    {
      name: `Web PWA Bind Host       [${remoteConfig.webHost}]`,
      description: "CLI --host — 127.0.0.1 (loopback hardened for tunnels) vs 0.0.0.0 (LAN)",
      value: "webHost",
    },
    {
      name: `Web PWA Port            [${remoteConfig.webPort}]`,
      description: "CLI --port — local port for Mobile Web Companion PWA (8787/8788/9000)",
      value: "webPort",
    },
    {
      name: `Redact Remote Outputs   [${remoteConfig.redactRemoteOutputs ? "ON" : "off"}]`,
      description: "Automatically redact tokens/secrets before sending to PWA or Telegram",
      value: "redactRemoteOutputs",
    },
    {
      name: `Telegram Stream Delay   [${remoteConfig.telegramStreamDebounceMs}ms]`,
      description: "Edit-in-place throttle interval for Telegram streaming replies",
      value: "telegramStreamDebounceMs",
    },
    {
      name: `Approval Card Timeout   [${Math.round(remoteConfig.telegramApprovalTimeoutMs / 1000)}s]`,
      description: "Auto-deny unanswered remote tool permission requests after timeout",
      value: "telegramApprovalTimeoutMs",
    },
    {
      name: "↗ Open Remote Control Hub (/remote)",
      description: "Inspect live daemon status, QR code, Telegram gateway & native agy RC",
      value: "openRemoteHub",
    },
  ];

  const handleRemoteAction = (key: string) => {
    switch (key) {
      case "tunnelMode": {
        const idx = TUNNEL_MODE_ORDER.indexOf(remoteConfig.tunnelMode);
        const next = TUNNEL_MODE_ORDER[(idx + 1) % TUNNEL_MODE_ORDER.length];
        onUpdateRemoteConfig?.(
          { tunnelMode: next },
          `Remote --tunnel → ${next} (run \`aeolus daemon restart\` to apply)`,
        );
        break;
      }
      case "cloudflaredTunnelName": {
        if (tunnelNames.length <= 1) {
          onUpdateRemoteConfig?.(
            {},
            "Configure via `aeolus daemon install --tunnel-name <name> --tunnel-url https://...`",
          );
          break;
        }
        const idx = Math.max(0, tunnelNames.indexOf(currentNamedTunnel));
        const next = tunnelNames[(idx + 1) % tunnelNames.length] ?? "";
        onUpdateRemoteConfig?.(
          {
            cloudflaredTunnelName: next || undefined,
            ...(next ? { tunnelMode: "cloudflared-named" } : {}),
          },
          next
            ? `Named Cloudflare tunnel → ${next} (set --tunnel-url & restart daemon)`
            : "Cleared named Cloudflare tunnel",
        );
        break;
      }
      case "webHost": {
        const next = remoteConfig.webHost === "127.0.0.1" ? "0.0.0.0" : "127.0.0.1";
        onUpdateRemoteConfig?.(
          { webHost: next },
          `Web bind host → ${next} (restart daemon to apply)`,
        );
        break;
      }
      case "webPort": {
        const idx = WEB_PORTS.indexOf(remoteConfig.webPort);
        const next = WEB_PORTS[(idx + 1) % WEB_PORTS.length];
        onUpdateRemoteConfig?.(
          { webPort: next },
          `Web port → ${next} (restart daemon to apply)`,
        );
        break;
      }
      case "redactRemoteOutputs":
        onUpdateRemoteConfig?.(
          { redactRemoteOutputs: !remoteConfig.redactRemoteOutputs },
          `Remote secret redaction ${!remoteConfig.redactRemoteOutputs ? "ON" : "off"}`,
        );
        break;
      case "telegramStreamDebounceMs": {
        const idx = DEBOUNCE_PRESETS.indexOf(remoteConfig.telegramStreamDebounceMs);
        const next = DEBOUNCE_PRESETS[(idx + 1) % DEBOUNCE_PRESETS.length];
        onUpdateRemoteConfig?.({ telegramStreamDebounceMs: next }, `Telegram debounce → ${next}ms`);
        break;
      }
      case "telegramApprovalTimeoutMs": {
        const idx = APPROVAL_TIMEOUT_PRESETS.indexOf(remoteConfig.telegramApprovalTimeoutMs);
        const next = APPROVAL_TIMEOUT_PRESETS[(idx + 1) % APPROVAL_TIMEOUT_PRESETS.length];
        onUpdateRemoteConfig?.(
          { telegramApprovalTimeoutMs: next },
          `Approval timeout → ${Math.round(next / 1000)}s`,
        );
        break;
      }
      case "openRemoteHub":
        onOpenRemoteHub?.();
        break;
    }
  };

  const twoCol = width >= 88;
  const sectionsMeta: Array<{ id: ConfigSection; key: string; label: string }> = [
    { id: "appearance", key: "1", label: "Appearance" },
    { id: "models", key: "2", label: "Models" },
    { id: "cli", key: "3", label: acpNeedsRestart ? "CLI/ACP*" : "CLI/ACP" },
    { id: "guardrails", key: "4", label: "Guardrails" },
    { id: "remote", key: "5", label: "Remote" },
  ];

  return (
    <box
      flexDirection="column"
      flexGrow={1}
      height="100%"
      backgroundColor={p.bg}
      border
      borderStyle={previewTheme.borderStyle}
      borderColor={p.border}
      padding={1}
      gap={1}
      title=" ⚙ Elemental Themes, Models & Cockpit Settings "
      titleColor={p.primary}
    >
      {/* Top Section Navigation Strip */}
      <box
        flexDirection="row"
        justifyContent="space-between"
        backgroundColor={p.bgPanel}
        paddingLeft={1}
        paddingRight={1}
        height={1}
        flexShrink={0}
      >
        <box flexDirection="row" gap={1}>
          {sectionsMeta.map((s) => {
            const active = section === s.id;
            return (
              <box
                key={s.id}
                onMouseDown={() => {
                  setSection(s.id);
                  setSubPane("left");
                }}
              >
                <text wrapMode="none">
                  <span fg={active ? p.primary : p.textMuted}>
                    {active ? `●[${s.key}] ${s.label}` : `[${s.key}] ${s.label}`}
                  </span>
                </text>
              </box>
            );
          })}
        </box>
        {width >= 92 ? (
          <text wrapMode="none">
            <span fg={p.accent}>1-5</span>
            <span fg={p.textMuted}> Section · </span>
            <span fg={p.accent}>Tab</span>
            <span fg={p.textMuted}> Pane · </span>
            <span fg={p.accent}>Enter</span>
            <span fg={p.textMuted}> Toggle/Apply</span>
          </text>
        ) : null}
      </box>

      {/* Active Section Content */}
      {section === "appearance" ? (
        <box flexDirection={twoCol ? "row" : "column"} flexGrow={1} width="100%" gap={1}>
          <box
            flexDirection="column"
            flexGrow={1}
            flexBasis={0}
            backgroundColor={p.bgPanel}
            border
            borderStyle={previewTheme.borderStyle}
            borderColor={subPane === "left" ? p.borderActive : p.borderMuted}
            paddingLeft={1}
            paddingRight={1}
            title={
              previewThemeId && previewThemeId !== theme.id
                ? ` Themes (${allThemes.length}) — Preview: ${previewTheme.id} (Enter apply · Esc revert) `
                : ` Elemental & Studio Themes (${allThemes.length}) `
            }
            titleColor={subPane === "left" ? p.primary : p.textMuted}
            onMouseDown={() => setSubPane("left")}
          >
            <select
              flexGrow={1}
              focused={focused && subPane === "left"}
              options={themeOptions}
              selectedIndex={activeThemeIdx}
              showDescription
              showScrollIndicator
              wrapSelection
              backgroundColor={p.bgPanel}
              textColor={p.text}
              selectedBackgroundColor={p.bgElevated}
              selectedTextColor={p.primary}
              descriptionColor={p.textMuted}
              selectedDescriptionColor={p.accent}
              onChange={(_, opt) => {
                if (opt?.value) setPreviewThemeId(String(opt.value));
              }}
              onSelect={(_, opt) => {
                if (opt?.value) {
                  const chosen = String(opt.value);
                  setPreviewThemeId(null);
                  onSelectTheme(chosen);
                }
              }}
            />
            <box
              flexDirection="column"
              flexShrink={0}
              height={3}
              backgroundColor={pp.bg}
              border={["top"]}
              borderStyle="single"
              borderColor={pp.borderMuted}
            >
              <text wrapMode="none">
                <span fg={pp.primary}>██ pri </span>
                <span fg={pp.secondary}>██ sec </span>
                <span fg={pp.accent}>██ acc </span>
                <span fg={pp.success}>██ ok </span>
                <span fg={pp.warning}>██ wrn </span>
                <span fg={pp.error}>██ err</span>
              </text>
              <text wrapMode="none">
                <span fg={pp.syntaxKeyword}>const </span>
                <span fg={pp.syntaxFunction}>orbit</span>
                <span fg={pp.textMuted}>: </span>
                <span fg={pp.syntaxType}>Element</span>
                <span fg={pp.accent}> = </span>
                <span fg={pp.syntaxString}>{`"${previewTheme.elementBadge}"`}</span>
                <span fg={pp.syntaxComment}>{` // ${previewTheme.borderStyle}`}</span>
              </text>
            </box>
          </box>

          <box
            flexDirection="column"
            flexGrow={1}
            flexBasis={0}
            backgroundColor={p.bgPanel}
            border
            borderStyle={previewTheme.borderStyle}
            borderColor={subPane === "right" ? p.borderActive : p.borderMuted}
            paddingLeft={1}
            paddingRight={1}
            title=" Cockpit Display & Ergonomics (Tab to focus · Enter toggle) "
            titleColor={subPane === "right" ? p.primary : p.textMuted}
            onMouseDown={() => setSubPane("right")}
          >
            <select
              flexGrow={1}
              focused={focused && subPane === "right"}
              options={cockpitOptions}
              showDescription
              showScrollIndicator
              wrapSelection
              backgroundColor={p.bgPanel}
              textColor={p.text}
              selectedBackgroundColor={p.bgElevated}
              selectedTextColor={p.primary}
              descriptionColor={p.textMuted}
              selectedDescriptionColor={p.accent}
              onSelect={(_, opt) => {
                if (opt?.value) handleCockpitAction(String(opt.value));
              }}
            />
          </box>
        </box>
      ) : section === "models" ? (
        <box flexDirection={twoCol ? "row" : "column"} flexGrow={1} width="100%" gap={1}>
          <box
            flexDirection="column"
            flexGrow={1}
            flexBasis={0}
            backgroundColor={p.bgPanel}
            border
            borderStyle={previewTheme.borderStyle}
            borderColor={subPane === "left" ? p.borderActive : p.borderMuted}
            paddingLeft={1}
            paddingRight={1}
            title={` ACP Models (${state.models.length}) · Ctrl+O quick picker `}
            titleColor={subPane === "left" ? p.primary : p.textMuted}
            onMouseDown={() => setSubPane("left")}
          >
            <select
              flexGrow={1}
              focused={focused && subPane === "left"}
              options={modelOptions}
              selectedIndex={currentModelIdx}
              showDescription
              showScrollIndicator
              wrapSelection
              backgroundColor={p.bgPanel}
              textColor={p.text}
              selectedBackgroundColor={p.bgElevated}
              selectedTextColor={p.primary}
              descriptionColor={p.textMuted}
              selectedDescriptionColor={p.accent}
              onSelect={(_, opt) => {
                if (opt?.value) onSelectModel(String(opt.value));
              }}
            />
          </box>

          <box flexDirection="column" flexGrow={1} flexBasis={0} gap={1}>
            <box
              flexDirection="column"
              flexGrow={2}
              backgroundColor={p.bgPanel}
              border
              borderStyle={previewTheme.borderStyle}
              borderColor={subPane === "right" ? p.borderActive : p.borderMuted}
              paddingLeft={1}
              paddingRight={1}
              title=" Execution Mode (--mode) "
              titleColor={subPane === "right" ? p.primary : p.textMuted}
              onMouseDown={() => setSubPane("right")}
            >
              <select
                flexGrow={1}
                focused={focused && subPane === "right"}
                options={modeOptions}
                selectedIndex={currentModeIdx}
                showDescription
                wrapSelection
                backgroundColor={p.bgPanel}
                textColor={p.text}
                selectedBackgroundColor={p.bgElevated}
                selectedTextColor={p.primary}
                descriptionColor={p.textMuted}
                selectedDescriptionColor={p.accent}
                onSelect={(_, opt) => {
                  if (opt?.value) onSelectMode(String(opt.value));
                }}
              />
            </box>

            <box
              flexDirection="column"
              flexGrow={1}
              backgroundColor={p.bgPanel}
              border
              borderStyle={previewTheme.borderStyle}
              borderColor={subPane === "rightBottom" ? p.borderActive : p.borderMuted}
              paddingLeft={1}
              paddingRight={1}
              title=" Reasoning Effort, Quota Pivot & Guardian "
              titleColor={subPane === "rightBottom" ? p.primary : p.textMuted}
              onMouseDown={() => setSubPane("rightBottom")}
            >
              <select
                flexGrow={1}
                focused={focused && subPane === "rightBottom"}
                options={policyOptions}
                showDescription
                wrapSelection
                backgroundColor={p.bgPanel}
                textColor={p.text}
                selectedBackgroundColor={p.bgElevated}
                selectedTextColor={p.primary}
                descriptionColor={p.textMuted}
                selectedDescriptionColor={p.accent}
                onSelect={(_, opt) => {
                  if (opt?.value) handlePolicyAction(String(opt.value));
                }}
              />
            </box>
          </box>
        </box>
      ) : section === "cli" ? (
        <box flexDirection="column" flexGrow={1} width="100%" gap={1}>
          <box
            flexDirection="column"
            flexGrow={1}
            backgroundColor={p.bgPanel}
            border
            borderStyle={previewTheme.borderStyle}
            borderColor={p.borderActive}
            paddingLeft={1}
            paddingRight={1}
            title=" CLI & agy acp Launch Arguments (saved to config.json · Enter toggle · r restart ACP) "
            titleColor={p.primary}
          >
            <select
              key="cli-flags"
              flexGrow={1}
              focused={focused}
              options={cliFlagOptions}
              showDescription
              showScrollIndicator
              wrapSelection
              backgroundColor={p.bgPanel}
              textColor={p.text}
              selectedBackgroundColor={p.bgElevated}
              selectedTextColor={p.primary}
              descriptionColor={p.textMuted}
              selectedDescriptionColor={p.accent}
              onSelect={(_, opt) => {
                if (opt?.value) handleCliFlagAction(String(opt.value));
              }}
            />
          </box>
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
              <span fg={p.textMuted}>Effective: </span>
              <span fg={p.info}>{effectiveAcpCmd}</span>
            </text>
            <text wrapMode="none">
              <span fg={acpNeedsRestart ? p.warning : p.success}>
                {acpNeedsRestart ? "⚠ Press r to restart ACP" : "● Live in sync"}
              </span>
            </text>
          </box>
        </box>
      ) : section === "guardrails" ? (
        <box flexDirection="column" flexGrow={1} width="100%" gap={1}>
          <box
            flexDirection="column"
            flexGrow={1}
            backgroundColor={p.bgPanel}
            border
            borderStyle={previewTheme.borderStyle}
            borderColor={p.borderActive}
            paddingLeft={1}
            paddingRight={1}
            title=" Unified aeolus-guard Plugin (~/.gemini/aeolus/token-guard.json · live immediately) "
            titleColor={p.primary}
          >
            <select
              key="guardrails"
              flexGrow={1}
              focused={focused}
              options={guardrailOptions}
              showDescription
              showScrollIndicator
              wrapSelection
              backgroundColor={p.bgPanel}
              textColor={p.text}
              selectedBackgroundColor={p.bgElevated}
              selectedTextColor={p.primary}
              descriptionColor={p.textMuted}
              selectedDescriptionColor={p.accent}
              onSelect={(_, opt) => {
                if (opt?.value) handleGuardrailAction(String(opt.value));
              }}
            />
          </box>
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
              <span fg={p.textMuted}>Hooks: </span>
              <span fg={tg.enabled ? p.success : p.warning}>
                {tg.enabled ? "PreToolUse · PostToolUse · PreInvocation · Stop" : "disabled"}
              </span>
            </text>
            <text wrapMode="none">
              <span fg={p.textMuted}>Pin: </span>
              <span fg={p.accent}>{pinSummary}</span>
            </text>
          </box>
        </box>
      ) : (
        <box flexDirection="column" flexGrow={1} width="100%" gap={1}>
          <box
            flexDirection="column"
            flexGrow={1}
            backgroundColor={p.bgPanel}
            border
            borderStyle={previewTheme.borderStyle}
            borderColor={p.borderActive}
            paddingLeft={1}
            paddingRight={1}
            title=" Remote Hub, Cellular Tunnel & Telegram (~/.gemini/aeolus/remote.json) "
            titleColor={p.primary}
          >
            <select
              key="remote"
              flexGrow={1}
              focused={focused}
              options={remoteOptions}
              showDescription
              showScrollIndicator
              wrapSelection
              backgroundColor={p.bgPanel}
              textColor={p.text}
              selectedBackgroundColor={p.bgElevated}
              selectedTextColor={p.primary}
              descriptionColor={p.textMuted}
              selectedDescriptionColor={p.accent}
              onSelect={(_, opt) => {
                if (opt?.value) handleRemoteAction(String(opt.value));
              }}
            />
          </box>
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
              <span fg={p.textMuted}>Allowlist: </span>
              <span fg={p.info}>{`${remoteConfig.telegramAllowedUsers.length} Telegram ID(s)`}</span>
              {remoteConfig.cloudflaredPublicUrl ? (
                <span fg={p.success}>{` · URL: ${remoteConfig.cloudflaredPublicUrl}`}</span>
              ) : null}
            </text>
            <text wrapMode="none">
              <span fg={p.textMuted}>Apply daemon changes: </span>
              <span fg={p.accent}>aeolus daemon restart</span>
            </text>
          </box>
        </box>
      )}
    </box>
  );
}
