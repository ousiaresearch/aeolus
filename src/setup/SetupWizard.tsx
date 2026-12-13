import { useKeyboard, useTerminalDimensions } from "@opentui/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { EikonStage } from "../components/EikonStage.js";
import { loadEikonAsset } from "../eikon/parser.js";
import { formatBucketSummary } from "../store/quota.js";
import { getAllThemes, resolveTheme } from "../themes/builtins.js";
import type { AgyTheme } from "../themes/types.js";
import { ModalFrame } from "../ui/ModalFrame.js";
import { fmtTokens, truncate } from "../utils/format.js";
import type { SetupMode, SetupSectionId } from "./cliArgs.js";
import { formatBackupRestoreHint } from "./configBackup.js";
import {
  getIdentityPresetSummary,
  IDENTITY_PRESET_IDS,
  type IdentityPresetId,
} from "./identityTemplates.js";
import {
  installBundledTokenGuard,
  runSetupPreflight,
  toggleMcpServer,
  type PreflightReport,
} from "./preflight.js";
import {
  buildSetupStepPlan,
  commitSetupDraft,
  createInitialSetupDraft,
  EFFORT_OPTIONS,
  EXECUTION_MODE_OPTIONS,
  PIN_PRESETS,
  PIVOT_PREFERENCE_OPTIONS,
  STEP_LABELS,
  type SetupCommitOptions,
  type SetupCommitResult,
  type SetupDraft,
  type SetupStepId,
} from "./wizardLogic.js";

export interface SetupWizardProps {
  cwd: string;
  mode?: SetupMode;
  section?: SetupSectionId;
  reset?: boolean;
  /** "standalone" renders full viewport; "overlay" renders inside ModalFrame over active Chat. */
  variant?: "standalone" | "overlay";
  /** Pre-computed preflight report (also used in tests for deterministic renders). */
  initialReport?: PreflightReport;
  /** Optional custom preflight runner for Re-check (`r`). */
  onRunPreflight?: () => Promise<PreflightReport>;
  /** Optional interactive `agy acp --login` handler (suspends renderer in standalone mode). */
  onRequestLogin?: () => Promise<{ ok: boolean; message: string }>;
  /** Optional custom plugin installer (for tests). */
  onInstallPlugin?: () => Promise<{ ok: boolean; message: string }>;
  /** Optional custom MCP toggler (for tests). */
  onToggleMcp?: (name: string, enable: boolean) => Promise<{ ok: boolean; message: string }>;
  /** Override commit file paths (primarily for hermetic tests). */
  commitOptions?: SetupCommitOptions;
  /** Disable Eikon animation ticks (for deterministic tests). */
  disableAnimation?: boolean;
  /** Called when setup finishes and user chooses Launch / Return to Chat. */
  onComplete: (result: SetupCommitResult, action: "launch" | "exit") => void;
  /** Called when user aborts via Esc without saving. */
  onAbort: () => void;
}

const GATE_CHOICES: Array<{
  id: "express" | "full" | "minimal";
  badge: string;
  label: string;
  eta: string;
  desc: string;
}> = [
  {
    id: "express",
    badge: "★",
    label: "Express Setup (Recommended)",
    eta: "~10s",
    desc: "Verify auth & quota pools · calibrate agy-token-guard · live Elemental Theme picker",
  },
  {
    id: "full",
    badge: "◈",
    label: "Full Guided Setup",
    eta: "~60s",
    desc: "All 6 sections: Auth · Plugin · Theme · Model/Effort · Identity Files · MCP & Foreign Agents",
  },
  {
    id: "minimal",
    badge: "○",
    label: "Minimal / Blank Slate",
    eta: "~2s",
    desc: "Write clean default config without identity templates or extra prompts",
  },
];

function cycleOption<T>(list: readonly T[], current: T): T {
  const idx = list.indexOf(current);
  return list[(idx + 1 + list.length) % list.length];
}

export function SetupWizard({
  cwd,
  mode,
  section,
  reset = false,
  variant = "standalone",
  initialReport,
  onRunPreflight,
  onRequestLogin,
  onInstallPlugin,
  onToggleMcp,
  commitOptions,
  disableAnimation = false,
  onComplete,
  onAbort,
}: SetupWizardProps) {
  const { width, height } = useTerminalDimensions();
  const themes = useMemo(() => getAllThemes(), []);

  const [report, setReport] = useState<PreflightReport | null>(initialReport ?? null);
  const [plan, setPlan] = useState<SetupStepId[]>(() =>
    initialReport ? buildSetupStepPlan({ mode, section, report: initialReport }) : ["gate"],
  );
  const [history, setHistory] = useState<SetupStepId[]>(() => {
    const initialPlan = initialReport
      ? buildSetupStepPlan({ mode, section, report: initialReport })
      : (["gate"] as SetupStepId[]);
    return [initialPlan[0] ?? "gate"];
  });
  const [draft, setDraft] = useState<SetupDraft | null>(() =>
    initialReport ? createInitialSetupDraft(initialReport, reset) : null,
  );
  const [commitResult, setCommitResult] = useState<SetupCommitResult | null>(null);
  const [statusNotice, setStatusNotice] = useState<{ text: string; tone: "info" | "ok" | "warn" } | null>(
    null,
  );
  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const [confirmAbort, setConfirmAbort] = useState(false);

  // Per-section cursor indices
  const [gateIdx, setGateIdx] = useState(0);
  const [pluginIdx, setPluginIdx] = useState(0);
  const [themeIdx, setThemeIdx] = useState(0);
  const [modelRowIdx, setModelRowIdx] = useState(0);
  const [identityIdx, setIdentityIdx] = useState(0);
  const [mcpIdx, setMcpIdx] = useState(0);
  const [importIdx, setImportIdx] = useState(0);

  const currentStep: SetupStepId = history[history.length - 1] ?? "gate";

  // Run initial preflight if not supplied synchronously
  useEffect(() => {
    if (initialReport) return;
    let alive = true;
    setBusyMessage("Running silent environment preflight…");
    const probeFn = onRunPreflight ?? (() => runSetupPreflight({ cwd }));
    probeFn()
      .then((res) => {
        if (!alive) return;
        const nextPlan = buildSetupStepPlan({ mode, section, report: res });
        const nextDraft = createInitialSetupDraft(res, reset);
        setReport(res);
        setDraft(nextDraft);
        setPlan(nextPlan);
        setHistory([nextPlan[0] ?? "gate"]);
        setBusyMessage(null);

        // Sync initial list cursors with draft
        const tIdx = themes.findIndex((t) => t.id === nextDraft.theme);
        if (tIdx >= 0) setThemeIdx(tIdx);
        const pIdx = PIN_PRESETS.findIndex((p) => p.id === nextDraft.pinPreset);
        if (pIdx >= 0) setPluginIdx(pIdx);
        const iIdx = IDENTITY_PRESET_IDS.indexOf(nextDraft.identityPreset);
        if (iIdx >= 0) setIdentityIdx(iIdx);
      })
      .catch((err) => {
        if (!alive) return;
        setBusyMessage(null);
        setStatusNotice({
          text: `Preflight error: ${err instanceof Error ? err.message : String(err)}`,
          tone: "warn",
        });
      });
    return () => {
      alive = false;
    };
  }, [cwd, initialReport, mode, onRunPreflight, reset, section, themes]);

  // Sync cursors on initialReport mount
  useEffect(() => {
    if (!initialReport || !draft) return;
    const tIdx = themes.findIndex((t) => t.id === draft.theme);
    if (tIdx >= 0) setThemeIdx(tIdx);
    const pIdx = PIN_PRESETS.findIndex((p) => p.id === draft.pinPreset);
    if (pIdx >= 0) setPluginIdx(pIdx);
    const iIdx = IDENTITY_PRESET_IDS.indexOf(draft.identityPreset);
    if (iIdx >= 0) setIdentityIdx(iIdx);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialReport]);

  // Auto-commit when entering the scorecard step
  useEffect(() => {
    if (currentStep !== "scorecard" || !draft || !report || commitResult) return;
    try {
      const result = commitSetupDraft(draft, report, {
        reset,
        ...commitOptions,
      });
      setCommitResult(result);
    } catch (err) {
      setStatusNotice({
        text: `Save failed: ${err instanceof Error ? err.message : String(err)}`,
        tone: "warn",
      });
    }
  }, [commitOptions, commitResult, currentStep, draft, report, reset]);

  const activeTheme: AgyTheme = useMemo(
    () => resolveTheme(draft?.theme ?? report?.currentConfig.theme ?? "neon-10"),
    [draft?.theme, report?.currentConfig.theme],
  );
  const p = activeTheme.palette;

  const previewEikon = useMemo(
    () => loadEikonAsset(activeTheme.eikonBaseId, draft?.eikonPreset ?? "braille"),
    [activeTheme.eikonBaseId, draft?.eikonPreset],
  );

  const advanceStep = useCallback(
    (nextOverridePlan?: SetupStepId[], draftOverride?: SetupDraft) => {
      setStatusNotice(null);
      setConfirmAbort(false);
      const activePlan = nextOverridePlan ?? plan;
      if (nextOverridePlan) setPlan(nextOverridePlan);
      if (draftOverride) setDraft(draftOverride);

      const curIdx = activePlan.indexOf(currentStep);
      const nextStep =
        curIdx >= 0 && curIdx + 1 < activePlan.length
          ? activePlan[curIdx + 1]
          : activePlan[0] && activePlan[0] !== currentStep
            ? activePlan[0]
            : "scorecard";
      if (nextStep === "scorecard") {
        setCommitResult(null);
      }
      setHistory((prev) => [...prev, nextStep]);
    },
    [currentStep, plan],
  );

  const goBack = useCallback(() => {
    setStatusNotice(null);
    setConfirmAbort(false);
    setHistory((prev) => {
      if (prev.length <= 1) return prev;
      const next = prev.slice(0, -1);
      if (prev[prev.length - 1] === "scorecard") {
        setCommitResult(null);
      }
      return next;
    });
  }, []);

  const refreshPreflight = useCallback(async () => {
    setBusyMessage("Refreshing first-party preflight…");
    setStatusNotice(null);
    try {
      const probeFn = onRunPreflight ?? (() => runSetupPreflight({ cwd }));
      const next = await probeFn();
      setReport(next);
      setStatusNotice({
        text: next.authenticated
          ? "First-party auth & dual-pool quota verified"
          : `Re-checked: ${next.quota.error ?? "auth still required"}`,
        tone: next.authenticated ? "ok" : "warn",
      });
    } catch (err) {
      setStatusNotice({
        text: `Refresh failed: ${err instanceof Error ? err.message : String(err)}`,
        tone: "warn",
      });
    } finally {
      setBusyMessage(null);
    }
  }, [cwd, onRunPreflight]);

  const handleInstallPlugin = useCallback(async () => {
    setBusyMessage("Validating & installing agy-token-guard plugin…");
    setStatusNotice(null);
    try {
      const installer = onInstallPlugin ?? (() => installBundledTokenGuard());
      const res = await installer();
      setStatusNotice({ text: res.message, tone: res.ok ? "ok" : "warn" });
      if (res.ok) {
        const probeFn = onRunPreflight ?? (() => runSetupPreflight({ cwd }));
        const refreshed = await probeFn();
        setReport(refreshed);
      }
    } finally {
      setBusyMessage(null);
    }
  }, [cwd, onInstallPlugin, onRunPreflight]);

  const handleLogin = useCallback(async () => {
    if (!onRequestLogin) {
      setStatusNotice({
        text: "Run `agy acp --login` in your terminal, then press [r] to re-check.",
        tone: "info",
      });
      return;
    }
    setBusyMessage("Launching agy acp --login…");
    setStatusNotice(null);
    try {
      const res = await onRequestLogin();
      setStatusNotice({ text: res.message, tone: res.ok ? "ok" : "warn" });
      await refreshPreflight();
    } finally {
      setBusyMessage(null);
    }
  }, [onRequestLogin, refreshPreflight]);

  const handleToggleMcp = useCallback(
    async (serverName: string, currentlyDisabled: boolean) => {
      setBusyMessage(`${currentlyDisabled ? "Enabling" : "Disabling"} MCP '${serverName}'…`);
      setStatusNotice(null);
      try {
        const toggler =
          onToggleMcp ?? ((name: string, enable: boolean) => toggleMcpServer(name, enable));
        const res = await toggler(serverName, currentlyDisabled);
        setStatusNotice({ text: res.message, tone: res.ok ? "ok" : "warn" });
        if (res.ok) {
          setReport((prev) =>
            prev
              ? {
                  ...prev,
                  mcpServers: prev.mcpServers.map((m) =>
                    m.name === serverName ? { ...m, disabled: !currentlyDisabled } : m,
                  ),
                }
              : prev,
          );
        }
      } finally {
        setBusyMessage(null);
      }
    },
    [onToggleMcp],
  );

  useKeyboard((key) => {
    if (busyMessage) return;

    // Abort confirmation prompt takes top priority
    if (confirmAbort) {
      if (key.name === "y" || key.name === "return") {
        onAbort();
        return;
      }
      if (key.name === "n" || key.name === "escape") {
        setConfirmAbort(false);
        return;
      }
      return;
    }

    // Esc: safe abort without mutating config (or close from scorecard)
    if (key.name === "escape") {
      if (currentStep === "scorecard" && commitResult) {
        onComplete(commitResult, "launch");
        return;
      }
      if (draft?.dirty) {
        setConfirmAbort(true);
      } else {
        onAbort();
      }
      return;
    }

    if (!report || !draft) return;

    // Fearless back navigation (`←` or `Backspace`) everywhere except gate/scorecard first entry
    if ((key.name === "left" || key.name === "backspace") && history.length > 1) {
      goBack();
      return;
    }

    // Step-specific key bindings
    if (currentStep === "gate") {
      if (key.name === "up" || key.name === "k") {
        setGateIdx((i) => Math.max(0, i - 1));
        return;
      }
      if (key.name === "down" || key.name === "j") {
        setGateIdx((i) => Math.min(GATE_CHOICES.length - 1, i + 1));
        return;
      }
      if (key.name === "return") {
        const choice = GATE_CHOICES[gateIdx];
        if (!choice) return;
        if (choice.id === "minimal") {
          const minimalDraft: SetupDraft = {
            ...draft,
            pinPreset: "keep",
            identityPreset: "blank",
            applyIdentity: false,
            dirty: true,
          };
          const nextPlan: SetupStepId[] = ["gate", "scorecard"];
          advanceStep(nextPlan, minimalDraft);
        } else {
          const steps = buildSetupStepPlan({ mode: choice.id, report });
          const nextPlan: SetupStepId[] = ["gate", ...steps];
          advanceStep(nextPlan);
        }
        return;
      }
      // Quick section jumps from gate: 1..6
      const quickMap: Record<string, SetupSectionId> = {
        "1": "auth",
        "2": "plugin",
        "3": "theme",
        "4": "model",
        "5": "identity",
        "6": "mcp",
      };
      if (key.name && quickMap[key.name]) {
        const target = quickMap[key.name];
        advanceStep(["gate", target, "scorecard"]);
        return;
      }
      return;
    }

    if (currentStep === "auth") {
      if (key.name === "r") {
        void refreshPreflight();
        return;
      }
      if (key.name === "l") {
        void handleLogin();
        return;
      }
      if (key.name === "return" || key.name === "right") {
        advanceStep();
        return;
      }
      return;
    }

    if (currentStep === "plugin") {
      if (key.name === "up" || key.name === "k") {
        const nextIdx = Math.max(0, pluginIdx - 1);
        setPluginIdx(nextIdx);
        setDraft((d) => (d ? { ...d, pinPreset: PIN_PRESETS[nextIdx].id, dirty: true } : d));
        return;
      }
      if (key.name === "down" || key.name === "j") {
        const nextIdx = Math.min(PIN_PRESETS.length - 1, pluginIdx + 1);
        setPluginIdx(nextIdx);
        setDraft((d) => (d ? { ...d, pinPreset: PIN_PRESETS[nextIdx].id, dirty: true } : d));
        return;
      }
      if (key.name === "i") {
        void handleInstallPlugin();
        return;
      }
      if (key.name === "return" || key.name === "right") {
        advanceStep();
        return;
      }
      return;
    }

    if (currentStep === "theme") {
      if (key.name === "up" || key.name === "k") {
        const nextIdx = Math.max(0, themeIdx - 1);
        setThemeIdx(nextIdx);
        const picked = themes[nextIdx];
        if (picked) {
          setDraft((d) => (d ? { ...d, theme: picked.id, dirty: true } : d));
        }
        return;
      }
      if (key.name === "down" || key.name === "j") {
        const nextIdx = Math.min(themes.length - 1, themeIdx + 1);
        setThemeIdx(nextIdx);
        const picked = themes[nextIdx];
        if (picked) {
          setDraft((d) => (d ? { ...d, theme: picked.id, dirty: true } : d));
        }
        return;
      }
      if (key.name === "m") {
        setDraft((d) => (d ? { ...d, autoThemeByModel: !d.autoThemeByModel, dirty: true } : d));
        return;
      }
      if (key.name === "p") {
        setDraft((d) =>
          d ? { ...d, eikonPreset: d.eikonPreset === "braille" ? "d30" : "braille", dirty: true } : d,
        );
        return;
      }
      if (key.name === "return" || key.name === "right") {
        advanceStep();
        return;
      }
      return;
    }

    if (currentStep === "model") {
      if (key.name === "up" || key.name === "k") {
        setModelRowIdx((i) => Math.max(0, i - 1));
        return;
      }
      if (key.name === "down" || key.name === "j") {
        setModelRowIdx((i) => Math.min(2, i + 1));
        return;
      }
      if (key.name === "space" || key.name === "tab") {
        setDraft((d) => {
          if (!d) return d;
          if (modelRowIdx === 0) {
            return { ...d, effort: cycleOption(EFFORT_OPTIONS, d.effort), dirty: true };
          }
          if (modelRowIdx === 1) {
            return {
              ...d,
              defaultMode: cycleOption(EXECUTION_MODE_OPTIONS, d.defaultMode),
              dirty: true,
            };
          }
          return {
            ...d,
            pivotPreference: cycleOption(PIVOT_PREFERENCE_OPTIONS, d.pivotPreference),
            dirty: true,
          };
        });
        return;
      }
      if (key.name === "return" || key.name === "right") {
        advanceStep();
        return;
      }
      return;
    }

    if (currentStep === "identity") {
      if (key.name === "up" || key.name === "k") {
        const nextIdx = Math.max(0, identityIdx - 1);
        setIdentityIdx(nextIdx);
        const presetId = IDENTITY_PRESET_IDS[nextIdx];
        setDraft((d) =>
          d
            ? {
                ...d,
                identityPreset: presetId,
                applyIdentity: presetId !== "blank",
                dirty: true,
              }
            : d,
        );
        return;
      }
      if (key.name === "down" || key.name === "j") {
        const nextIdx = Math.min(IDENTITY_PRESET_IDS.length - 1, identityIdx + 1);
        setIdentityIdx(nextIdx);
        const presetId = IDENTITY_PRESET_IDS[nextIdx];
        setDraft((d) =>
          d
            ? {
                ...d,
                identityPreset: presetId,
                applyIdentity: presetId !== "blank",
                dirty: true,
              }
            : d,
        );
        return;
      }
      if (key.name === "o") {
        setDraft((d) => (d ? { ...d, overwriteIdentity: !d.overwriteIdentity, dirty: true } : d));
        return;
      }
      if (key.name === "return" || key.name === "right") {
        const presetId = IDENTITY_PRESET_IDS[identityIdx] ?? "blank";
        advanceStep(undefined, {
          ...draft,
          identityPreset: presetId,
          applyIdentity: presetId !== "blank",
        });
        return;
      }
      return;
    }

    if (currentStep === "mcp") {
      const list = report.mcpServers;
      if (key.name === "up" || key.name === "k") {
        setMcpIdx((i) => Math.max(0, i - 1));
        return;
      }
      if (key.name === "down" || key.name === "j") {
        setMcpIdx((i) => Math.min(Math.max(0, list.length - 1), i + 1));
        return;
      }
      if (key.name === "space" && list[mcpIdx]) {
        const target = list[mcpIdx];
        void handleToggleMcp(target.name, target.disabled);
        return;
      }
      if (key.name === "return" || key.name === "right") {
        advanceStep();
        return;
      }
      return;
    }

    if (currentStep === "import") {
      const detected = report.foreignAgents;
      if (key.name === "up" || key.name === "k") {
        setImportIdx((i) => Math.max(0, i - 1));
        return;
      }
      if (key.name === "down" || key.name === "j") {
        setImportIdx((i) => Math.min(Math.max(0, detected.length - 1), i + 1));
        return;
      }
      if (key.name === "space" && detected[importIdx]?.exists) {
        const id = detected[importIdx].id;
        setDraft((d) => {
          if (!d) return d;
          const has = d.importSources.includes(id);
          const next = has
            ? d.importSources.filter((s) => s !== id)
            : [...d.importSources, id];
          return { ...d, importSources: next, dirty: true };
        });
        return;
      }
      if (key.name === "return" || key.name === "right") {
        advanceStep();
        return;
      }
      return;
    }

    if (currentStep === "scorecard" && commitResult) {
      if (key.name === "return") {
        onComplete(commitResult, "launch");
        return;
      }
      if (key.name === "q") {
        onComplete(commitResult, "exit");
        return;
      }
    }
  });

  const frameWidth = Math.max(64, Math.min(variant === "overlay" ? 104 : 112, width - 4));
  const frameHeight = Math.max(20, Math.min(variant === "overlay" ? 34 : 38, height - 2));
  const innerWidth = frameWidth - 6;

  // Build progress breadcrumb line
  const visiblePlan = plan.filter((s) => s !== "gate");
  const activeStepNumber =
    currentStep === "gate" ? 0 : Math.max(1, visiblePlan.indexOf(currentStep) + 1);
  const progressText =
    currentStep === "gate"
      ? "Choose setup track (Express ~10s · Full ~60s · Minimal)"
      : visiblePlan
          .map((s) => {
            const label = STEP_LABELS[s];
            if (s === currentStep) return `● ${label}`;
            const done = history.includes(s);
            return `${done ? "✓" : "○"} ${label}`;
          })
          .join("  →  ");

  const renderStepBody = () => {
    if (!report || !draft) {
      return (
        <box flexDirection="column" gap={1} padding={1}>
          <text>
            <span fg={p.primary}>◐ Inspecting Antigravity CLI, quota pools, plugins &amp; Eikon catalog…</span>
          </text>
          <text>
            <span fg={p.textMuted}>Read-only preflight · zero credentials read · zero files modified</span>
          </text>
        </box>
      );
    }

    if (currentStep === "gate") {
      const authBadge = report.authenticated ? "✓ Auth ready" : "⚠ Sign-in needed";
      const pluginBadge = report.plugin.installed ? "✓ Token Guard installed" : "○ Token Guard available";
      const foreignDetected = report.foreignAgents.filter((a) => a.exists).length;
      return (
        <box flexDirection="column" gap={1}>
          <box
            border
            borderStyle="single"
            borderColor={p.border}
            backgroundColor={p.bgPanel}
            paddingLeft={1}
            paddingRight={1}
            flexShrink={0}
          >
            <text wrapMode="none">
              <span fg={p.textMuted}>Preflight: </span>
              <span fg={report.authenticated ? p.success : p.warning}>{authBadge}</span>
              <span fg={p.textMuted}> · </span>
              <span fg={report.plugin.installed ? p.success : p.accent}>{pluginBadge}</span>
              <span fg={p.textMuted}> · {report.eikonCatalogCount} .eikons</span>
              {foreignDetected > 0 ? (
                <span fg={p.secondary}> · {foreignDetected} foreign agent dirs</span>
              ) : null}
            </text>
          </box>

          <box flexDirection="column" gap={1}>
            {GATE_CHOICES.map((choice, idx) => {
              const selected = idx === gateIdx;
              return (
                <box
                  key={choice.id}
                  flexDirection="column"
                  border
                  borderStyle={selected ? activeTheme.borderStyle : "single"}
                  borderColor={selected ? p.borderActive : p.border}
                  backgroundColor={selected ? p.bgElement : p.bgPanel}
                  paddingLeft={1}
                  paddingRight={1}
                  flexShrink={0}
                  onMouseDown={() => setGateIdx(idx)}
                >
                  <text wrapMode="none">
                    <span fg={selected ? p.primary : p.textMuted}>
                      {selected ? "▸ " : "  "}
                      {choice.badge}{" "}
                    </span>
                    <span fg={selected ? p.textBright : p.text}>{choice.label}</span>
                    <span fg={p.accent}>  [{choice.eta}]</span>
                  </text>
                  <text wrapMode="none">
                    <span fg={p.textMuted}>    {truncate(choice.desc, innerWidth - 6)}</span>
                  </text>
                </box>
              );
            })}
          </box>

          <text wrapMode="none">
            <span fg={p.textMuted}>
              Direct jump: [1] Auth  [2] Plugin  [3] Theme  [4] Model  [5] Identity  [6] MCP
            </span>
          </text>
        </box>
      );
    }

    if (currentStep === "auth") {
      const gSummary = `Weekly ${formatBucketSummary(report.quota.gemini?.weekly)}`;
      const cSummary = `Weekly ${formatBucketSummary(report.quota.thirdParty?.weekly)}`;
      const g5h = `5h ${formatBucketSummary(report.quota.gemini?.fiveHour)}`;
      const c5h = `5h ${formatBucketSummary(report.quota.thirdParty?.fiveHour)}`;

      return (
        <box flexDirection="column" gap={1}>
          <text>
            <span fg={p.textBright}>1 · First-Party Antigravity CLI &amp; Dual-Pool Auth</span>
          </text>
          <text>
            <span fg={p.textMuted}>
              agy-tui runs 100% first-party through `agy acp` — zero third-party API keys needed.
            </span>
          </text>

          <box
            flexDirection="column"
            border
            borderStyle="single"
            borderColor={report.authenticated ? p.success : p.warning}
            backgroundColor={p.bgPanel}
            padding={1}
            gap={1}
            flexShrink={0}
          >
            <text wrapMode="none">
              <span fg={report.agyBinary.found ? p.success : p.error}>
                {report.agyBinary.found ? "✓" : "✖"} agy binary:{" "}
              </span>
              <span fg={p.text}>
                {report.agyBinary.found
                  ? `${report.agyBinary.version ?? "detected"} (${truncate(report.agyBinary.path ?? "", 46)})`
                  : "Not found on PATH"}
              </span>
            </text>

            <text wrapMode="none">
              <span fg={report.authenticated ? p.success : p.warning}>
                {report.authenticated ? "✓" : "⚠"} Auth status:{" "}
              </span>
              <span fg={p.text}>
                {report.authenticated
                  ? "Authenticated via first-party Antigravity session"
                  : report.quota.error ?? "Not authenticated yet — press [l] to run `agy acp --login`"}
              </span>
            </text>

            <text wrapMode="none">
              <span fg={p.primary}>  Pool A (Gemini):     </span>
              <span fg={p.text}>{gSummary}  ·  {g5h}</span>
            </text>
            <text wrapMode="none">
              <span fg={p.secondary}>  Pool B (Claude/GPT): </span>
              <span fg={p.text}>{cSummary}  ·  {c5h}</span>
            </text>
          </box>

          <text wrapMode="none">
            <span fg={p.accent}>[l]</span>
            <span fg={p.textMuted}> Run `agy acp --login`   </span>
            <span fg={p.accent}>[r]</span>
            <span fg={p.textMuted}> Re-check auth &amp; pools   </span>
            <span fg={p.accent}>[Enter]</span>
            <span fg={p.textMuted}> Continue</span>
          </text>
        </box>
      );
    }

    if (currentStep === "plugin") {
      return (
        <box flexDirection="column" gap={1}>
          <text>
            <span fg={p.textBright}>2 · Unified `agy-token-guard` Plugin &amp; Context Pin</span>
          </text>
          <text>
            <span fg={p.textMuted}>
              Caps unbounded file reads and protects your 5-minute prompt-cache window across turns.
            </span>
          </text>

          <box
            border
            borderStyle="single"
            borderColor={report.plugin.installed ? p.success : p.warning}
            backgroundColor={p.bgPanel}
            paddingLeft={1}
            paddingRight={1}
            flexShrink={0}
          >
            <text wrapMode="none">
              <span fg={report.plugin.installed ? p.success : p.warning}>
                {report.plugin.installed ? "✓ Installed" : "⚠ Not installed"}
              </span>
              <span fg={p.textMuted}>
                {report.plugin.version ? ` v${report.plugin.version}` : ""} · Current pin:{" "}
                soft {fmtTokens(report.currentTokenGuard.softContextPinTokens)} / hard{" "}
                {fmtTokens(report.currentTokenGuard.hardContextPinTokens)}
              </span>
            </text>
          </box>

          <box flexDirection="column" gap={0}>
            {PIN_PRESETS.map((preset, idx) => {
              const selected = idx === pluginIdx;
              return (
                <box
                  key={preset.id}
                  flexDirection="row"
                  justifyContent="space-between"
                  backgroundColor={selected ? p.bgElement : undefined}
                  paddingLeft={1}
                  paddingRight={1}
                  height={1}
                  flexShrink={0}
                  onMouseDown={() => {
                    setPluginIdx(idx);
                    setDraft((d) => (d ? { ...d, pinPreset: preset.id, dirty: true } : d));
                  }}
                >
                  <text wrapMode="none">
                    <span fg={selected ? p.primary : p.textMuted}>
                      {selected ? "▸ " : "  "}
                    </span>
                    <span fg={selected ? p.textBright : p.text}>{preset.label}</span>
                  </text>
                  <text wrapMode="none">
                    <span fg={p.textMuted}>{truncate(preset.summary, Math.max(24, innerWidth - 32))}</span>
                  </text>
                </box>
              );
            })}
          </box>

          <text wrapMode="none">
            <span fg={p.accent}>[i]</span>
            <span fg={p.textMuted}> Validate &amp; install plugin now   </span>
            <span fg={p.accent}>[↑/↓]</span>
            <span fg={p.textMuted}> Pick pin preset   </span>
            <span fg={p.accent}>[Enter]</span>
            <span fg={p.textMuted}> Continue</span>
          </text>
        </box>
      );
    }

    if (currentStep === "theme") {
      const showRightStage = innerWidth >= 68;
      const leftWidth = showRightStage ? Math.min(38, Math.floor(innerWidth * 0.42)) : innerWidth;
      const stageW = Math.min(44, Math.max(24, innerWidth - leftWidth - 6));
      const stageH = Math.min(14, Math.max(8, frameHeight - 16));
      const visibleCount = Math.max(6, Math.min(themes.length, frameHeight - 14));
      const start = Math.max(0, Math.min(themeIdx - Math.floor(visibleCount / 2), themes.length - visibleCount));
      const slice = themes.slice(start, start + visibleCount);

      return (
        <box flexDirection="column" gap={1} flexGrow={1}>
          <text wrapMode="none">
            <span fg={p.textBright}>3 · Elemental Theme &amp; Risomorphism-1911 Eikon Preview</span>
            <span fg={p.textMuted}>  ({activeTheme.name} · {activeTheme.borderStyle})</span>
          </text>

          <box flexDirection="row" gap={2} flexGrow={1}>
            <box flexDirection="column" width={leftWidth} flexShrink={0} gap={0}>
              {slice.map((t, i) => {
                const absIdx = start + i;
                const selected = absIdx === themeIdx;
                return (
                  <box
                    key={t.id}
                    height={1}
                    flexShrink={0}
                    backgroundColor={selected ? p.bgElement : undefined}
                    paddingLeft={1}
                    onMouseDown={() => {
                      setThemeIdx(absIdx);
                      setDraft((d) => (d ? { ...d, theme: t.id, dirty: true } : d));
                    }}
                  >
                    <text wrapMode="none">
                      <span fg={selected ? p.primary : p.textMuted}>
                        {selected ? "▸ " : "  "}
                      </span>
                      <span fg={t.palette.primary}>[{t.elementBadge}] </span>
                      <span fg={selected ? p.textBright : p.text}>
                        {truncate(t.name, leftWidth - 11)}
                      </span>
                    </text>
                  </box>
                );
              })}

              <box marginTop={1} flexDirection="column" flexShrink={0}>
                <text wrapMode="none">
                  <span fg={p.accent}>[m]</span>
                  <span fg={p.textMuted}> Auto-morph by model: </span>
                  <span fg={draft.autoThemeByModel ? p.success : p.textMuted}>
                    {draft.autoThemeByModel ? "ON" : "off"}
                  </span>
                </text>
                <text wrapMode="none">
                  <span fg={p.accent}>[p]</span>
                  <span fg={p.textMuted}> Eikon preset: </span>
                  <span fg={p.primary}>{draft.eikonPreset}</span>
                </text>
              </box>
            </box>

            {showRightStage ? (
              <box flexDirection="column" flexGrow={1} gap={1} alignItems="center">
                <EikonStage
                  asset={previewEikon}
                  theme={activeTheme}
                  activity="idle"
                  animate={!disableAnimation}
                  maxWidth={stageW}
                  maxHeight={stageH}
                  showCaption
                  title={
                    activeTheme.name.startsWith(activeTheme.elementBadge)
                      ? ` ${activeTheme.name} `
                      : ` ${activeTheme.elementBadge} · ${activeTheme.name} `
                  }
                />
                <text wrapMode="none">
                  <span fg={p.primary}>██ primary </span>
                  <span fg={p.secondary}>██ secondary </span>
                  <span fg={p.accent}>██ accent </span>
                  <span fg={p.success}>██ ok </span>
                  <span fg={p.warning}>██ warn</span>
                </text>
              </box>
            ) : null}
          </box>
        </box>
      );
    }

    if (currentStep === "model") {
      const rows = [
        {
          label: "Default Reasoning Effort",
          value: draft.effort,
          hint: "Passed to reasoning-capable models (none → max)",
        },
        {
          label: "Default Execution Mode",
          value: draft.defaultMode,
          hint: "ACP approval mode on fresh sessions (default | accept-edits | auto | plan)",
        },
        {
          label: "Low-Quota /pivot Preference",
          value: draft.pivotPreference,
          hint: "Which pool /pivot favors when headroom dips (auto = highest remaining)",
        },
      ];

      return (
        <box flexDirection="column" gap={1}>
          <text>
            <span fg={p.textBright}>4 · Reasoning Effort, Execution Mode &amp; Quota Pivot</span>
          </text>
          <box
            border
            borderStyle="single"
            borderColor={p.border}
            backgroundColor={p.bgPanel}
            paddingLeft={1}
            paddingRight={1}
            flexShrink={0}
          >
            <text wrapMode="none">
              <span fg={p.primary}>
                Gemini: {formatBucketSummary(report.quota.gemini?.fiveHour ?? report.quota.gemini?.weekly)}
              </span>
              <span fg={p.textMuted}>   |   </span>
              <span fg={p.secondary}>
                Claude/GPT: {formatBucketSummary(report.quota.thirdParty?.fiveHour ?? report.quota.thirdParty?.weekly)}
              </span>
            </text>
          </box>

          <box flexDirection="column" gap={1}>
            {rows.map((row, idx) => {
              const selected = idx === modelRowIdx;
              return (
                <box
                  key={row.label}
                  flexDirection="column"
                  border
                  borderStyle={selected ? activeTheme.borderStyle : "single"}
                  borderColor={selected ? p.borderActive : p.border}
                  backgroundColor={selected ? p.bgElement : p.bgPanel}
                  paddingLeft={1}
                  paddingRight={1}
                  flexShrink={0}
                  onMouseDown={() => setModelRowIdx(idx)}
                >
                  <box flexDirection="row" justifyContent="space-between">
                    <text wrapMode="none">
                      <span fg={selected ? p.primary : p.textMuted}>
                        {selected ? "▸ " : "  "}
                      </span>
                      <span fg={selected ? p.textBright : p.text}>{row.label}</span>
                    </text>
                    <text wrapMode="none">
                      <span fg={p.accent}>[ {row.value} ]</span>
                    </text>
                  </box>
                  <text wrapMode="none">
                    <span fg={p.textMuted}>  {truncate(row.hint, innerWidth - 6)}</span>
                  </text>
                </box>
              );
            })}
          </box>

          <text wrapMode="none">
            <span fg={p.accent}>[Space / Tab]</span>
            <span fg={p.textMuted}> Cycle highlighted value   </span>
            <span fg={p.accent}>[Enter]</span>
            <span fg={p.textMuted}> Continue</span>
          </text>
        </box>
      );
    }

    if (currentStep === "identity") {
      const selectedPresetId: IdentityPresetId = IDENTITY_PRESET_IDS[identityIdx] ?? "blank";
      const summary = getIdentityPresetSummary(selectedPresetId);
      const existingNames = report.identityFiles.filter((f) => f.exists).map((f) => f.name);
      const soulPreview =
        summary.files.find((f) => f.name === "SOUL.md")?.content.split("\n").slice(0, 5) ?? [];

      return (
        <box flexDirection="column" gap={1}>
          <text>
            <span fg={p.textBright}>5 · Persistent Identity Templates (~/.gemini/agy-tui/)</span>
          </text>
          <text wrapMode="none">
            <span fg={p.textMuted}>
              Existing: {existingNames.length > 0 ? existingNames.join(", ") : "none"} · Exact prompt-cache cost shown per preset
            </span>
          </text>

          <box flexDirection="column" gap={0}>
            {IDENTITY_PRESET_IDS.map((pid, idx) => {
              const info = getIdentityPresetSummary(pid);
              const selected = idx === identityIdx;
              return (
                <box
                  key={pid}
                  flexDirection="row"
                  justifyContent="space-between"
                  height={1}
                  flexShrink={0}
                  backgroundColor={selected ? p.bgElement : undefined}
                  paddingLeft={1}
                  paddingRight={1}
                  onMouseDown={() => {
                    setIdentityIdx(idx);
                    setDraft((d) =>
                      d ? { ...d, identityPreset: pid, applyIdentity: pid !== "blank", dirty: true } : d,
                    );
                  }}
                >
                  <text wrapMode="none">
                    <span fg={selected ? p.primary : p.textMuted}>
                      {selected ? "▸ " : "  "}
                    </span>
                    <span fg={selected ? p.textBright : p.text}>{info.label}</span>
                  </text>
                  <text wrapMode="none">
                    <span fg={info.totalTokens === 0 ? p.success : p.accent}>
                      ~{info.totalTokens} tok ({info.totalBytes} B)
                    </span>
                  </text>
                </box>
              );
            })}
          </box>

          <box
            flexDirection="column"
            border
            borderStyle="single"
            borderColor={p.border}
            backgroundColor={p.bgPanel}
            paddingLeft={1}
            paddingRight={1}
            flexShrink={0}
          >
            <text wrapMode="none">
              <span fg={p.textMuted}>{summary.description}</span>
            </text>
            {soulPreview.map((line, idx) => (
              <text key={idx} wrapMode="none">
                <span fg={p.text}>{truncate(line, innerWidth - 6)}</span>
              </text>
            ))}
          </box>

          {existingNames.length > 0 ? (
            <text wrapMode="none">
              <span fg={p.accent}>[o]</span>
              <span fg={p.textMuted}> Overwrite existing files (backs up first): </span>
              <span fg={draft.overwriteIdentity ? p.warning : p.success}>
                {draft.overwriteIdentity ? "YES (backup first)" : "NO (preserve existing)"}
              </span>
            </text>
          ) : null}
        </box>
      );
    }

    if (currentStep === "mcp") {
      return (
        <box flexDirection="column" gap={1}>
          <text>
            <span fg={p.textBright}>6a · MCP Prompt-Budget Hygiene Audit</span>
          </text>
          <text wrapMode="none">
            <span fg={p.textMuted}>
              Disable tool-heavy MCP servers you rarely need to save prompt tokens. (Zero secrets inspected.)
            </span>
          </text>

          {report.mcpServers.length === 0 ? (
            <box
              border
              borderStyle="single"
              borderColor={p.border}
              backgroundColor={p.bgPanel}
              padding={1}
            >
              <text>
                <span fg={p.success}>✓ No MCP servers configured — zero extra tool schema overhead.</span>
              </text>
            </box>
          ) : (
            <box flexDirection="column" gap={0}>
              {report.mcpServers.slice(0, 8).map((srv, idx) => {
                const selected = idx === mcpIdx;
                return (
                  <box
                    key={`${srv.scope}:${srv.name}`}
                    flexDirection="column"
                    backgroundColor={selected ? p.bgElement : undefined}
                    paddingLeft={1}
                    paddingRight={1}
                    flexShrink={0}
                    onMouseDown={() => setMcpIdx(idx)}
                  >
                    <box flexDirection="row" justifyContent="space-between">
                      <text wrapMode="none">
                        <span fg={selected ? p.primary : p.textMuted}>
                          {selected ? "▸ " : "  "}
                        </span>
                        <span fg={srv.disabled ? p.textMuted : p.success}>
                          [{srv.disabled ? "OFF" : "ON "}]{" "}
                        </span>
                        <span fg={selected ? p.textBright : p.text}>{srv.name}</span>
                        <span fg={p.textMuted}> ({srv.scope} · {srv.transport})</span>
                      </text>
                      <text wrapMode="none">
                        <span fg={p.textMuted}>{truncate(srv.target, 30)}</span>
                      </text>
                    </box>
                    {srv.heavyHint && !srv.disabled ? (
                      <text wrapMode="none">
                        <span fg={p.warning}>      ⚠ {truncate(srv.heavyHint, innerWidth - 10)}</span>
                      </text>
                    ) : null}
                  </box>
                );
              })}
            </box>
          )}

          <text wrapMode="none">
            <span fg={p.accent}>[Space]</span>
            <span fg={p.textMuted}> Toggle via `agy mcp enable/disable`   </span>
            <span fg={p.accent}>[Enter]</span>
            <span fg={p.textMuted}> Continue</span>
          </text>
        </box>
      );
    }

    if (currentStep === "import") {
      return (
        <box flexDirection="column" gap={1}>
          <text>
            <span fg={p.textBright}>6b · Foreign Agent Discovery (Non-Secret Scan)</span>
          </text>
          <text wrapMode="none">
            <span fg={p.success}>✓ Zero credentials read</span>
            <span fg={p.textMuted}> — only directory presence and skill/session counts inspected.</span>
          </text>

          <box flexDirection="column" gap={0}>
            {report.foreignAgents.map((agent, idx) => {
              const selected = idx === importIdx;
              const optedIn = draft.importSources.includes(agent.id);
              return (
                <box
                  key={agent.id}
                  flexDirection="row"
                  justifyContent="space-between"
                  height={1}
                  flexShrink={0}
                  backgroundColor={selected ? p.bgElement : undefined}
                  paddingLeft={1}
                  paddingRight={1}
                  onMouseDown={() => setImportIdx(idx)}
                >
                  <text wrapMode="none">
                    <span fg={selected ? p.primary : p.textMuted}>
                      {selected ? "▸ " : "  "}
                    </span>
                    <span fg={agent.exists ? (optedIn ? p.success : p.textMuted) : p.textMuted}>
                      {agent.exists ? (optedIn ? "[✓]" : "[ ]") : "[—]"}{" "}
                    </span>
                    <span fg={agent.exists ? p.textBright : p.textMuted}>{agent.label}</span>
                  </text>
                  <text wrapMode="none">
                    <span fg={agent.exists ? p.accent : p.textMuted}>
                      {agent.exists
                        ? `${agent.skillCount} skills · ${agent.sessionCount} sessions${agent.memoryPresent ? " · memory" : ""}`
                        : "not detected"}
                    </span>
                  </text>
                </box>
              );
            })}
          </box>

          <text wrapMode="none">
            <span fg={p.accent}>[Space]</span>
            <span fg={p.textMuted}> Mark opt-in sources for importer   </span>
            <span fg={p.accent}>[Enter]</span>
            <span fg={p.textMuted}> Save &amp; View Scorecard</span>
          </text>
        </box>
      );
    }

    // Scorecard step
    const activeHeavyMcps = report.mcpServers.filter((m) => !m.disabled && m.heavyHint).length;
    const saved = commitResult;
    const createdCount = saved?.identityResults.filter((r) => r.status === "created" || r.status === "updated").length ?? 0;
    const keptCount = saved?.identityResults.filter((r) => r.status === "kept").length ?? 0;

    return (
      <box flexDirection="column" gap={1}>
        <text>
          <span fg={p.success}>✓ Setup Saved — Readiness Scorecard</span>
        </text>

        <box
          flexDirection="column"
          border
          borderStyle="single"
          borderColor={p.success}
          backgroundColor={p.bgPanel}
          padding={1}
          gap={0}
          flexShrink={0}
        >
          <text wrapMode="none">
            <span fg={report.agyBinary.found ? p.success : p.error}>
              {`${report.agyBinary.found ? "✓" : "✖"} CLI Binary`.padEnd(20)}
            </span>
            <span fg={p.text}>{report.agyBinary.version ?? (report.agyBinary.found ? "found" : "missing")}</span>
          </text>
          <text wrapMode="none">
            <span fg={report.authenticated ? p.success : p.warning}>
              {`${report.authenticated ? "✓" : "⚠"} First-Party Auth`.padEnd(20)}
            </span>
            <span fg={p.text}>
              {report.authenticated
                ? `Gemini ${formatBucketSummary(report.quota.gemini?.fiveHour ?? report.quota.gemini?.weekly)} | Claude/GPT ${formatBucketSummary(report.quota.thirdParty?.fiveHour ?? report.quota.thirdParty?.weekly)}`
                : "Run `agy acp --login` before starting chat"}
            </span>
          </text>
          <text wrapMode="none">
            <span fg={report.plugin.installed ? p.success : p.warning}>
              {`${report.plugin.installed ? "✓" : "⚠"} Token Guard`.padEnd(20)}
            </span>
            <span fg={p.text}>
              {saved
                ? `${saved.tokenGuard.enabled ? "enabled" : "disabled"} · soft ${fmtTokens(saved.tokenGuard.softContextPinTokens)} / hard ${fmtTokens(saved.tokenGuard.hardContextPinTokens)}`
                : "pending"}
            </span>
          </text>
          <text wrapMode="none">
            <span fg={p.success}>{"✓ Elemental Theme".padEnd(20)}</span>
            <span fg={p.text}>
              {activeTheme.name} ({draft.eikonPreset} · autoMorph={draft.autoThemeByModel ? "on" : "off"})
            </span>
          </text>
          <text wrapMode="none">
            <span fg={p.success}>{"✓ Defaults".padEnd(20)}</span>
            <span fg={p.text}>
              effort={draft.effort} · mode={draft.defaultMode} · pivot={draft.pivotPreference}
            </span>
          </text>
          <text wrapMode="none">
            <span fg={p.success}>{"✓ Identity Files".padEnd(20)}</span>
            <span fg={p.text}>
              {createdCount > 0
                ? `${createdCount} written${keptCount > 0 ? `, ${keptCount} preserved` : ""}`
                : keptCount > 0
                  ? `${keptCount} existing preserved`
                  : "Blank slate (0 extra cached tokens)"}
            </span>
          </text>
          <text wrapMode="none">
            <span fg={activeHeavyMcps > 0 ? p.warning : p.success}>
              {`${activeHeavyMcps > 0 ? "⚠" : "✓"} MCP Hygiene`.padEnd(20)}
            </span>
            <span fg={p.text}>
              {activeHeavyMcps > 0
                ? `${activeHeavyMcps} heavy MCP server(s) still active — toggle anytime in Alt+4`
                : `${report.mcpServers.length} configured · clean budget`}
            </span>
          </text>
        </box>

        {saved?.configBackupPath ? (
          <text wrapMode="none">
            <span fg={p.textMuted}>
              Backup saved · restore:{" "}
              {truncate(formatBackupRestoreHint(saved.configBackupPath, "~/.gemini/agy-tui/config.json"), innerWidth - 24)}
            </span>
          </text>
        ) : null}

        <text wrapMode="none">
          <span fg={p.primary}>[Enter]</span>
          <span fg={p.textBright}>
            {" "}
            {variant === "overlay" ? "Apply & Return to Chat" : "Launch agy-tui Chat"}
          </span>
          <span fg={p.textMuted}>    </span>
          <span fg={p.accent}>[q]</span>
          <span fg={p.textMuted}> Exit</span>
          <span fg={p.textMuted}>    Re-run anytime via `/setup` or `agy-tui setup &lt;section&gt;`</span>
        </text>
      </box>
    );
  };

  const wizardContent = (
    <box flexDirection="column" width="100%" height="100%" gap={1}>
      {/* Header */}
      <box
        height={2}
        flexShrink={0}
        flexDirection="column"
        backgroundColor={p.bgPanel}
        paddingLeft={1}
        paddingRight={1}
      >
        <box flexDirection="row" justifyContent="space-between">
          <text wrapMode="none">
            <span fg={p.primary}>✦ ANTIGRAVITY SETUP</span>
            <span fg={p.textMuted}>
              {" · "}
              {activeTheme.name.startsWith(activeTheme.elementBadge)
                ? activeTheme.name
                : `${activeTheme.elementBadge} · ${activeTheme.name}`}
            </span>
          </text>
          <text wrapMode="none">
            <span fg={p.textMuted}>
              {currentStep === "gate"
                ? "Onboarding"
                : `Step ${activeStepNumber}/${Math.max(1, visiblePlan.length)}`}
            </span>
          </text>
        </box>
        <text wrapMode="none">
          <span fg={p.accent}>{truncate(progressText, innerWidth)}</span>
        </text>
      </box>

      {/* Main Step Body */}
      <box flexDirection="column" flexGrow={1} flexShrink={1} minHeight={6}>
        {renderStepBody()}
      </box>

      {/* Status / Busy / Abort Confirmation Bar */}
      {confirmAbort ? (
        <box
          height={1}
          flexShrink={0}
          backgroundColor={p.bgElement}
          paddingLeft={1}
          paddingRight={1}
        >
          <text wrapMode="none">
            <span fg={p.warning}>Discard unsaved setup changes? Config will NOT be modified. </span>
            <span fg={p.error}>[y] Discard</span>
            <span fg={p.textMuted}>  </span>
            <span fg={p.success}>[n] Keep editing</span>
          </text>
        </box>
      ) : busyMessage ? (
        <box height={1} flexShrink={0} paddingLeft={1}>
          <text wrapMode="none">
            <span fg={p.primary}>◐ {truncate(busyMessage, innerWidth - 4)}</span>
          </text>
        </box>
      ) : statusNotice ? (
        <box height={1} flexShrink={0} paddingLeft={1}>
          <text wrapMode="none">
            <span
              fg={
                statusNotice.tone === "ok"
                  ? p.success
                  : statusNotice.tone === "warn"
                    ? p.warning
                    : p.accent
              }
            >
              {truncate(statusNotice.text, innerWidth - 2)}
            </span>
          </text>
        </box>
      ) : null}

      {/* Footer Key Legend */}
      <box
        height={1}
        flexShrink={0}
        flexDirection="row"
        justifyContent="space-between"
        backgroundColor={p.bgPanel}
        paddingLeft={1}
        paddingRight={1}
      >
        <text wrapMode="none">
          <span fg={p.textMuted}>
            {history.length > 1 ? "[←/Bksp] Back · " : ""}
            [↑/↓] Navigate · [Enter] {currentStep === "scorecard" ? "Finish" : "Continue"}
          </span>
        </text>
        <text wrapMode="none">
          <span fg={p.textMuted}>[Esc] {currentStep === "scorecard" ? "Close" : "Cancel (no save)"}</span>
        </text>
      </box>
    </box>
  );

  if (variant === "overlay") {
    return (
      <ModalFrame
        theme={activeTheme}
        title=" agy-tui setup "
        bottomTitle=" ← Back · Esc Cancel "
        width={frameWidth}
        height={frameHeight}
        borderColor={p.borderActive}
        onClose={() => {
          if (currentStep === "scorecard" && commitResult) {
            onComplete(commitResult, "launch");
          } else if (draft?.dirty) {
            setConfirmAbort(true);
          } else {
            onAbort();
          }
        }}
      >
        {wizardContent}
      </ModalFrame>
    );
  }

  return (
    <box
      width="100%"
      height="100%"
      backgroundColor={p.bg}
      justifyContent="center"
      alignItems="center"
    >
      <box
        width={frameWidth}
        height={frameHeight}
        border
        borderStyle={activeTheme.borderStyle}
        borderColor={p.borderActive}
        backgroundColor={p.bgElevated}
        title=" agy-tui setup "
        bottomTitle=" First-Party Antigravity Cockpit "
        bottomTitleAlignment="right"
        padding={1}
      >
        {wizardContent}
      </box>
    </box>
  );
}
