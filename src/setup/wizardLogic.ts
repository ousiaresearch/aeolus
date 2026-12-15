import {
  AEOLUS_CONFIG_PATH,
  AEOLUS_DIR,
  DEFAULT_TUI_CONFIG,
  type AgyTuiConfig,
} from "../store/discovery.js";
import type { ReasoningEffort } from "../store/appStore.js";
import {
  DEFAULT_TOKEN_GUARD_CONFIG,
  TOKEN_GUARD_CONFIG_PATH,
  type TokenGuardConfig,
} from "../store/tokenGuardConfig.js";
import type { SetupMode, SetupSectionId } from "./cliArgs.js";
import { ensureBootstrapSeeded } from "../store/onboarding.js";
import {
  AEOLUS_BACKUPS_DIR,
  CURRENT_CONFIG_VERSION,
  saveJsonAtomic,
} from "./configBackup.js";
import {
  applyIdentityPreset,
  type ApplyIdentityFileResult,
  type IdentityPresetId,
} from "./identityTemplates.js";
import type { PreflightReport } from "./preflight.js";

export type SetupStepId = "gate" | SetupSectionId | "scorecard";
export type PinPresetId = "balanced" | "strict" | "relaxed" | "keep" | "disabled";
export type DefaultExecutionMode = "default" | "accept-edits" | "auto" | "plan";
export type PivotPreference = "auto" | "gemini" | "claude";

export interface PinPresetSpec {
  id: PinPresetId;
  label: string;
  summary: string;
  patch: Partial<TokenGuardConfig> | null;
}

export const PIN_PRESETS: PinPresetSpec[] = [
  {
    id: "balanced",
    label: "Balanced (Recommended)",
    summary: "Soft 160K / Hard 240K · 220L reads · 270s cache guard",
    patch: {
      enabled: true,
      maxUnboundedReadLines: 220,
      maxExplicitReadSpan: 400,
      softContextPinTokens: 160000,
      hardContextPinTokens: 240000,
      coldCacheIdleSeconds: 270,
    },
  },
  {
    id: "strict",
    label: "Strict Token Saver",
    summary: "Soft 120K / Hard 180K · 180L reads · aggressive compaction nudge",
    patch: {
      enabled: true,
      maxUnboundedReadLines: 180,
      maxExplicitReadSpan: 320,
      softContextPinTokens: 120000,
      hardContextPinTokens: 180000,
      coldCacheIdleSeconds: 240,
    },
  },
  {
    id: "relaxed",
    label: "Relaxed / Long Context",
    summary: "Soft 200K / Hard 300K · 260L reads · larger code spans",
    patch: {
      enabled: true,
      maxUnboundedReadLines: 260,
      maxExplicitReadSpan: 480,
      softContextPinTokens: 200000,
      hardContextPinTokens: 300000,
      coldCacheIdleSeconds: 300,
    },
  },
  {
    id: "keep",
    label: "Keep Existing Settings",
    summary: "Do not modify ~/.gemini/aeolus/token-guard.json",
    patch: null,
  },
  {
    id: "disabled",
    label: "Disable Guardrails",
    summary: "Write enabled: false to token-guard.json (no read/context nudges)",
    patch: { enabled: false },
  },
];

export const EFFORT_OPTIONS: ReasoningEffort[] = ["none", "low", "medium", "high", "xhigh", "max"];
export const EXECUTION_MODE_OPTIONS: DefaultExecutionMode[] = [
  "default",
  "accept-edits",
  "auto",
  "plan",
];
export const PIVOT_PREFERENCE_OPTIONS: PivotPreference[] = ["auto", "gemini", "claude"];

export const STEP_LABELS: Record<SetupStepId, string> = {
  gate: "Start",
  auth: "Auth & Pools",
  plugin: "Token Guard",
  theme: "Elemental Theme",
  model: "Model & Effort",
  identity: "Identity Files",
  mcp: "MCP Budget",
  import: "Foreign Agents",
  scorecard: "Scorecard",
};

export interface SetupDraft {
  theme: string;
  autoThemeByModel: boolean;
  eikonPreset: "braille" | "d30";
  effort: ReasoningEffort;
  defaultMode: DefaultExecutionMode;
  pivotPreference: PivotPreference;
  pinPreset: PinPresetId;
  identityPreset: IdentityPresetId;
  overwriteIdentity: boolean;
  applyIdentity: boolean;
  importSources: Array<"hermes" | "claude" | "codex">;
  dirty: boolean;
}

export function inferPinPreset(tg: TokenGuardConfig): PinPresetId {
  if (!tg.enabled) return "disabled";
  if (tg.softContextPinTokens <= 130000) return "strict";
  if (tg.softContextPinTokens >= 190000) return "relaxed";
  return "balanced";
}

export function createInitialSetupDraft(report: PreflightReport, reset = false): SetupDraft {
  const baseCfg = reset ? { ...DEFAULT_TUI_CONFIG } : report.currentConfig;
  const existingIdentity = report.identityFiles.some((f) => f.exists);
  const detectedForeign = report.foreignAgents.filter((a) => a.exists).map((a) => a.id);

  return {
    theme: baseCfg.theme || DEFAULT_TUI_CONFIG.theme,
    autoThemeByModel: baseCfg.autoThemeByModel ?? DEFAULT_TUI_CONFIG.autoThemeByModel,
    eikonPreset: baseCfg.eikonPreset ?? DEFAULT_TUI_CONFIG.eikonPreset,
    effort: baseCfg.effort ?? "high",
    defaultMode: baseCfg.defaultMode ?? "default",
    pivotPreference: baseCfg.pivotPreference ?? "auto",
    pinPreset: reset ? "balanced" : report.plugin.configExists ? inferPinPreset(report.currentTokenGuard) : "balanced",
    identityPreset: existingIdentity && !reset ? "blank" : "conversational",
    overwriteIdentity: false,
    applyIdentity: false,
    importSources: reset ? [] : (baseCfg.importSources ?? detectedForeign),
    dirty: reset,
  };
}

/**
 * Determine the ordered list of wizard steps for a given launch mode or section jump.
 */
export function buildSetupStepPlan(opts: {
  mode?: SetupMode;
  section?: SetupSectionId;
  report: PreflightReport;
}): SetupStepId[] {
  if (opts.section) {
    return [opts.section, "scorecard"];
  }

  switch (opts.mode) {
    case "express":
      return ["auth", "plugin", "theme", "scorecard"];
    case "full":
      return ["auth", "plugin", "theme", "model", "identity", "mcp", "import", "scorecard"];
    case "minimal":
      return ["scorecard"];
    case "quick": {
      const steps: SetupStepId[] = [];
      if (!opts.report.agyBinary.found || !opts.report.authenticated) steps.push("auth");
      if (!opts.report.plugin.installed || !opts.report.plugin.configExists) steps.push("plugin");
      if (!opts.report.configExists) steps.push("theme");
      if (opts.report.mcpServers.some((m) => !m.disabled && Boolean(m.heavyHint))) steps.push("mcp");
      if (steps.length === 0) {
        steps.push("auth", "plugin", "theme");
      }
      steps.push("scorecard");
      return steps;
    }
    case "first-run":
    case "reconfigure":
    default:
      return ["gate"];
  }
}

export interface SetupCommitOptions {
  reset?: boolean;
  configPath?: string;
  tokenGuardConfigPath?: string;
  identityDir?: string;
  backupsDir?: string;
  now?: Date;
}

export interface SetupCommitResult {
  config: AgyTuiConfig;
  tokenGuard: TokenGuardConfig;
  configBackupPath: string | null;
  tokenGuardBackupPath: string | null;
  identityResults: ApplyIdentityFileResult[];
  committedAt: string;
}

/**
 * Atomically persist the setup draft to disk with timestamped pre-setup backups.
 * Never mutates config before this explicit commit step (so `Esc` abort is 100% lossless).
 */
export function commitSetupDraft(
  draft: SetupDraft,
  report: PreflightReport,
  opts: SetupCommitOptions = {},
): SetupCommitResult {
  const now = opts.now ?? new Date();
  const committedAt = now.toISOString();
  const backupReason = opts.reset ? "pre-reset" : "pre-setup";
  const configPath = opts.configPath ?? AEOLUS_CONFIG_PATH;
  const tokenGuardConfigPath = opts.tokenGuardConfigPath ?? TOKEN_GUARD_CONFIG_PATH;
  const identityDir = opts.identityDir ?? AEOLUS_DIR;
  const backupsDir = opts.backupsDir ?? AEOLUS_BACKUPS_DIR;

  const baseConfig: AgyTuiConfig = opts.reset
    ? { ...DEFAULT_TUI_CONFIG }
    : { ...report.currentConfig };

  const nextConfig: AgyTuiConfig = {
    ...baseConfig,
    theme: draft.theme,
    autoThemeByModel: draft.autoThemeByModel,
    eikonPreset: draft.eikonPreset,
    effort: draft.effort,
    defaultMode: draft.defaultMode,
    pivotPreference: draft.pivotPreference,
    importSources: draft.importSources,
    setupCompletedAt: committedAt,
    configVersion: CURRENT_CONFIG_VERSION,
  };

  const configSave = saveJsonAtomic(configPath, nextConfig, {
    backupReason,
    backupsDir,
    now,
  });

  let nextTokenGuard: TokenGuardConfig = opts.reset
    ? { ...DEFAULT_TOKEN_GUARD_CONFIG }
    : { ...report.currentTokenGuard };
  let tokenGuardBackupPath: string | null = null;

  const presetSpec = PIN_PRESETS.find((p) => p.id === draft.pinPreset);
  if (presetSpec && presetSpec.patch) {
    nextTokenGuard = {
      ...nextTokenGuard,
      ...presetSpec.patch,
    };
    const tgSave = saveJsonAtomic(tokenGuardConfigPath, nextTokenGuard, {
      backupReason,
      backupsDir,
      now,
    });
    tokenGuardBackupPath = tgSave.backupPath;
  }

  const identityResults: ApplyIdentityFileResult[] = draft.applyIdentity
    ? applyIdentityPreset(draft.identityPreset, {
        dir: identityDir,
        overwrite: draft.overwriteIdentity,
        backupsDir,
      })
    : [];

  // Always seed conversational First-Breath onboarding (`BOOTSTRAP.md`) on fresh instances
  // unless the user explicitly chose the Blank Slate preset or already has core identity files.
  if (draft.identityPreset !== "blank") {
    ensureBootstrapSeeded(identityDir, { surface: "cli", now });
  }

  return {
    config: nextConfig,
    tokenGuard: nextTokenGuard,
    configBackupPath: configSave.backupPath,
    tokenGuardBackupPath,
    identityResults,
    committedAt,
  };
}
