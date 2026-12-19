/**
 * Pure canonical admission decision function for Aeolus background work.
 *
 * Units: integer basis points of the relevant provider window (100 bps = 1%).
 * Window vectors are `[5h, weekly]`.
 *
 * Precedence (matches Aeolus Final Plan Section 07, 13 & V01–V30):
 *  1. `estop || !enabled`             -> "stop"
 *  2. `unknownOutcome`                -> "reconcile"
 *  3. `duplicate`                     -> "skip:duplicate"
 *  4. `mode === "interactive"`        -> "run:interactive"
 *  5. `changeOnly`:
 *       `cacheExpired`                -> "refresh:inputs"
 *       `!changed`                    -> "skip:unchanged"
 *  6. `mode === "local"`              -> "run:local"
 *  7. `stale || resetPending || !dataOK || null in remaining or upper`
 *                                     -> "hold:unknown"
 *  8. Dual-window remaining check (5h, then weekly):
 *       `remaining[i] - committed[i] - upper[i] - margin[i] < max(floor[i], reserve[i])`
 *                                     -> "hold:5h" | "hold:weekly"
 *  9. Local weekly background budget cap:
 *       `weeklySpent + weeklyPromised + upper[1] > weeklyBudget`
 *                                     -> "hold:budget"
 * 10. Otherwise                       -> "run"
 */

export type AdmissionMode = "background" | "interactive" | "local";

export type AdmissionVerdict =
  | "stop"
  | "reconcile"
  | "skip:duplicate"
  | "run:interactive"
  | "refresh:inputs"
  | "skip:unchanged"
  | "run:local"
  | "hold:unknown"
  | "hold:5h"
  | "hold:weekly"
  | "hold:budget"
  | "run";

export type WindowPair<T = number> = [T, T];

export interface AdmissionVectorInput {
  remaining: WindowPair<number | null>;
  floor: WindowPair<number>;
  reserve: WindowPair<number>;
  committed: WindowPair<number>;
  upper: WindowPair<number | null>;
  margin: WindowPair<number>;
  weeklyBudget: number;
  weeklySpent: number;
  weeklyPromised: number;
  stale: boolean;
  resetPending: boolean;
  estop: boolean;
  mode: AdmissionMode;
  dataOK: boolean;
  unknownOutcome: boolean;
  duplicate: boolean;
  changed: boolean;
  changeOnly: boolean;
  cacheExpired: boolean;
  enabled: boolean;
}

export interface AdmissionEvaluationDetail {
  verdict: AdmissionVerdict;
  allow: boolean;
  projectedRemainingBps: WindowPair<number | null>;
  effectiveTargetBps: WindowPair<number>;
  projectedWeeklySpentBps: number | null;
  reason: string;
}

export const DEFAULT_ADMISSION_MARGIN_BPS: WindowPair<number> = [100, 100];

function isValidFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

export function decideAdmissionVector(input: AdmissionVectorInput): AdmissionVerdict {
  if (input.estop || !input.enabled) return "stop";
  if (input.unknownOutcome) return "reconcile";
  if (input.duplicate) return "skip:duplicate";
  if (input.mode === "interactive") return "run:interactive";
  if (input.changeOnly) {
    if (input.cacheExpired) return "refresh:inputs";
    if (!input.changed) return "skip:unchanged";
  }
  if (input.mode === "local") return "run:local";
  if (input.stale || input.resetPending || !input.dataOK) return "hold:unknown";

  const r0 = input.remaining[0];
  const r1 = input.remaining[1];
  const u0 = input.upper[0];
  const u1 = input.upper[1];
  if (
    !isValidFiniteNumber(r0) ||
    !isValidFiniteNumber(r1) ||
    !isValidFiniteNumber(u0) ||
    !isValidFiniteNumber(u1) ||
    r0 < 0 ||
    r0 > 10_000 ||
    r1 < 0 ||
    r1 > 10_000 ||
    u0 < 0 ||
    u1 < 0
  ) {
    return "hold:unknown";
  }

  const labels: readonly ["5h", "weekly"] = ["5h", "weekly"];
  const rem: WindowPair<number> = [r0, r1];
  const up: WindowPair<number> = [u0, u1];
  for (let i = 0; i < 2; i += 1) {
    const available = rem[i] - input.committed[i] - up[i] - input.margin[i];
    const target = Math.max(input.floor[i], input.reserve[i]);
    if (available < target) {
      return labels[i] === "5h" ? "hold:5h" : "hold:weekly";
    }
  }

  if (
    Number.isFinite(input.weeklyBudget) &&
    input.weeklySpent + input.weeklyPromised + up[1] > input.weeklyBudget
  ) {
    return "hold:budget";
  }

  return "run";
}

export function evaluateAdmissionVector(input: AdmissionVectorInput): AdmissionEvaluationDetail {
  const verdict = decideAdmissionVector(input);
  const allow = verdict === "run" || verdict === "run:interactive" || verdict === "run:local";
  const effectiveTargetBps: WindowPair<number> = [
    Math.max(input.floor[0], input.reserve[0]),
    Math.max(input.floor[1], input.reserve[1]),
  ];

  const r0 = input.remaining[0];
  const r1 = input.remaining[1];
  const u0 = input.upper[0];
  const u1 = input.upper[1];
  const projectedRemainingBps: WindowPair<number | null> = [
    isValidFiniteNumber(r0) && isValidFiniteNumber(u0)
      ? r0 - input.committed[0] - u0 - input.margin[0]
      : null,
    isValidFiniteNumber(r1) && isValidFiniteNumber(u1)
      ? r1 - input.committed[1] - u1 - input.margin[1]
      : null,
  ];
  const projectedWeeklySpentBps = isValidFiniteNumber(u1)
    ? input.weeklySpent + input.weeklyPromised + u1
    : null;

  const reasonMap: Record<AdmissionVerdict, string> = {
    stop: input.estop
      ? "Stopped by emergency stop (ESTOP)."
      : "Stopped because routine or policy is disabled.",
    reconcile: "Previous run has an uncertain outcome; reconcile before retrying.",
    "skip:duplicate": "Occurrence was already claimed or executed.",
    "run:interactive": "Interactive owner turn bypasses background quota holds.",
    "refresh:inputs": "Change-only input cache expired; refresh local inputs first.",
    "skip:unchanged": "No input changes detected; skipping inference.",
    "run:local": "Proven local non-inference action runs without provider quota.",
    "hold:unknown": input.stale
      ? "Held: quota telemetry is stale."
      : input.resetPending
        ? "Held: provider window reset pending observation."
        : !input.dataOK
          ? "Held: quota telemetry unavailable or invalid."
          : "Held: missing balance or routine cost estimate.",
    "hold:5h": `Held: projected 5h balance (${formatBps(projectedRemainingBps[0])}) below target (${formatBps(effectiveTargetBps[0])}).`,
    "hold:weekly": `Held: projected weekly balance (${formatBps(projectedRemainingBps[1])}) below target (${formatBps(effectiveTargetBps[1])}).`,
    "hold:budget": describeWeeklyBudgetHold(projectedWeeklySpentBps, input.weeklyBudget),
    run: "Admitted within 5h, weekly, and background budget bounds.",
  };

  return {
    verdict,
    allow,
    projectedRemainingBps,
    effectiveTargetBps,
    projectedWeeklySpentBps,
    reason: reasonMap[verdict],
  };
}

export function describeWeeklyBudgetHold(projectedBps: number | null, budgetBps: number): string {
  return `Held: projected weekly background spend (${formatBps(projectedBps)}) exceeds local cap (${formatBps(budgetBps)}).`;
}

export function formatBps(bps: number | null | undefined): string {
  if (typeof bps !== "number" || !Number.isFinite(bps)) return "unknown";
  const pct = bps / 100;
  return `${Number.isInteger(pct) ? String(pct) : pct.toFixed(2).replace(/\.?0+$/, "")}%`;
}
