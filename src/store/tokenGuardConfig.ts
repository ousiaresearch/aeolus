import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { AEOLUS_DIR } from "./discovery.js";

export type SecurityGuardAction = "ask" | "deny" | "warn";

export interface TokenGuardConfig {
  enabled: boolean;
  maxUnboundedReadLines: number;
  maxExplicitReadSpan: number;
  smallFileLineThreshold: number;
  smallFileByteThreshold: number;
  softContextPinTokens: number;
  hardContextPinTokens: number;
  coldCacheIdleSeconds: number;
  coldCacheCompactMinTokens: number;
  /** Automatically run `/compact` and immediately continue the user's turn when context crosses `hardContextPinTokens` (default: true). */
  autoCompactOnHardPin: boolean;
  injectModelNudgeOnHardPin: boolean;
  // Phase 2+ Unified Guardrails
  securityGuardEnabled: boolean;
  securityGuardAction: SecurityGuardAction;
  credentialPathGuardEnabled: boolean;
  postToolGuardEnabled: boolean;
  loopDetectorEnabled: boolean;
  loopRepeatThreshold: number;
  duplicateStubEnabled: boolean;
  duplicateStubMinChars: number;
  toolOutputClipEnabled: boolean;
  maxToolOutputChars: number;
  toolOutputArchiveMaxDays: number;
  tagInjectionScanEnabled: boolean;
  subdirAgentsHintsEnabled: boolean;
  lspCheckEnabled: boolean;
  lspCheckTimeoutMs: number;
  verifyOnStopEnabled: boolean;
  /** Opt-in post-edit auto-formatter hook (biome/prettier/ruff/gofmt/rustfmt). */
  autoFormatEnabled: boolean;
  /** Opt-in OS-level sandbox wrapper (sandbox-exec / bwrap) for Aeolus subprocesses. */
  sandboxSubprocesses: boolean;
  /** User-defined fnmatch glob patterns unconditionally blocking matching shell commands. */
  denyRules: string[];
  /** Declarative allow globs (e.g. `Bash(git status*)`, `bun test*`) evaluated strictly AFTER hard-deny & denyRules. */
  allowRules: string[];
}

export const TOKEN_GUARD_CONFIG_PATH = join(AEOLUS_DIR, "token-guard.json");

export const DEFAULT_TOKEN_GUARD_CONFIG: TokenGuardConfig = {
  enabled: true,
  maxUnboundedReadLines: 220,
  maxExplicitReadSpan: 400,
  smallFileLineThreshold: 260,
  smallFileByteThreshold: 16384,
  softContextPinTokens: 160000,
  hardContextPinTokens: 240000,
  coldCacheIdleSeconds: 270,
  coldCacheCompactMinTokens: 100000,
  autoCompactOnHardPin: true,
  injectModelNudgeOnHardPin: false,
  securityGuardEnabled: true,
  securityGuardAction: "ask",
  credentialPathGuardEnabled: true,
  postToolGuardEnabled: true,
  loopDetectorEnabled: true,
  loopRepeatThreshold: 3,
  duplicateStubEnabled: true,
  duplicateStubMinChars: 512,
  toolOutputClipEnabled: true,
  maxToolOutputChars: 16000,
  toolOutputArchiveMaxDays: 7,
  tagInjectionScanEnabled: true,
  subdirAgentsHintsEnabled: true,
  lspCheckEnabled: false,
  lspCheckTimeoutMs: 80,
  verifyOnStopEnabled: false,
  autoFormatEnabled: false,
  sandboxSubprocesses: false,
  denyRules: [],
  allowRules: [],
};

export function loadTokenGuardConfig(configPath = TOKEN_GUARD_CONFIG_PATH): TokenGuardConfig {
  try {
    if (!existsSync(configPath)) return { ...DEFAULT_TOKEN_GUARD_CONFIG };
    const parsed = JSON.parse(readFileSync(configPath, "utf8")) as Partial<TokenGuardConfig>;
    return {
      ...DEFAULT_TOKEN_GUARD_CONFIG,
      ...parsed,
      denyRules: Array.isArray(parsed.denyRules)
        ? parsed.denyRules.map((r) => String(r).trim()).filter(Boolean)
        : [],
      allowRules: Array.isArray(parsed.allowRules)
        ? parsed.allowRules.map((r) => String(r).trim()).filter(Boolean)
        : [],
    };
  } catch {
    return { ...DEFAULT_TOKEN_GUARD_CONFIG };
  }
}

export function saveTokenGuardConfig(
  patch: Partial<TokenGuardConfig>,
  configPath = TOKEN_GUARD_CONFIG_PATH,
): TokenGuardConfig {
  const next = { ...loadTokenGuardConfig(configPath), ...patch };
  try {
    mkdirSync(dirname(configPath), { recursive: true });
    const tmp = `${configPath}.tmp.${process.pid}`;
    writeFileSync(tmp, JSON.stringify(next, null, 2) + "\n", "utf8");
    renameSync(tmp, configPath);
  } catch {
    // non-fatal if read-only
  }
  return next;
}

/**
 * Update the soft/hard context pin thresholds (in thousands of tokens).
 * Setting softK (e.g. 160) defaults hardK to Math.round(softK * 1.5) unless specified.
 */
export function updateContextPin(
  softK: number,
  hardK?: number,
  configPath = TOKEN_GUARD_CONFIG_PATH,
): TokenGuardConfig {
  const clampedSoft = Math.max(40, Math.min(900, Math.round(softK)));
  const clampedHard = Math.max(
    clampedSoft + 20,
    Math.min(1000, Math.round(hardK ?? clampedSoft * 1.5)),
  );
  return saveTokenGuardConfig(
    {
      softContextPinTokens: clampedSoft * 1000,
      hardContextPinTokens: clampedHard * 1000,
    },
    configPath,
  );
}
