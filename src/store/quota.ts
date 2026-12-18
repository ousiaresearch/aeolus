import type { AcpModelInfo } from "../acp/types.js";
import { fmtCountdown } from "../utils/format.js";

export interface QuotaBucket {
  id: string;
  name: string;
  window: "5h" | "weekly" | string;
  /** Raw validated remaining fraction in [0, 1], or null when missing/malformed. Never fabricated. */
  remainingFraction: number | null;
  /** Rounded display percentage (0-100), or null when unknown. Never use for admission checks. */
  remainingPct: number | null;
  /** Explicit validity marker for the parsed fraction. */
  valid?: boolean;
  resetTime?: string;
  description?: string;
}

export interface QuotaGroup {
  name: string;
  pool: "gemini" | "third_party" | "other";
  description?: string;
  buckets: QuotaBucket[];
  fiveHour?: QuotaBucket;
  weekly?: QuotaBucket;
}

export interface FirstPartyQuotaSnapshot {
  fetchedAt: number;
  groups: QuotaGroup[];
  gemini?: QuotaGroup;
  thirdParty?: QuotaGroup;
  error?: string;
}

function classifyPool(name: string, bucketIds: string[]): QuotaGroup["pool"] {
  const lower = name.toLowerCase();
  if (lower.includes("gemini") || bucketIds.some((b) => b.startsWith("gemini"))) {
    return "gemini";
  }
  if (
    lower.includes("claude") ||
    lower.includes("gpt") ||
    bucketIds.some((b) => b.startsWith("3p"))
  ) {
    return "third_party";
  }
  return "other";
}

export function classifyModelPoolStrict(modelIdOrName: string): "gemini" | "third_party" | "unknown" {
  const lower = modelIdOrName.trim().toLowerCase();
  if (!lower) return "unknown";
  if (
    lower.includes("claude") ||
    lower.includes("opus") ||
    lower.includes("sonnet") ||
    lower.includes("haiku") ||
    lower.includes("gpt") ||
    lower.includes("openai") ||
    lower.includes("anthropic") ||
    lower.includes("third_party") ||
    lower.startsWith("3p")
  ) {
    return "third_party";
  }
  if (
    lower.includes("gemini") ||
    lower.includes("neon") ||
    lower.includes("carbon") ||
    lower.includes("hydrogen") ||
    lower.includes("orchestrator") ||
    lower.includes("flash") ||
    lower.includes("google")
  ) {
    return "gemini";
  }
  return "unknown";
}

export function classifyModelPool(modelIdOrName: string): "gemini" | "third_party" {
  const strict = classifyModelPoolStrict(modelIdOrName);
  return strict === "third_party" ? "third_party" : "gemini";
}

/**
 * Returns the validated remaining fraction in [0, 1], or null if missing/malformed.
 * Prefers full-precision `remainingFraction` over display-rounded `remainingPct`.
 */
export function getBucketRemainingFraction(
  bucket?: Partial<QuotaBucket> | null,
): number | null {
  if (!bucket || bucket.valid === false) return null;
  if (bucket.remainingFraction !== undefined) {
    if (
      typeof bucket.remainingFraction === "number" &&
      Number.isFinite(bucket.remainingFraction) &&
      bucket.remainingFraction >= 0 &&
      bucket.remainingFraction <= 1
    ) {
      return bucket.remainingFraction;
    }
    return null;
  }
  if (
    typeof bucket.remainingPct === "number" &&
    Number.isFinite(bucket.remainingPct) &&
    bucket.remainingPct >= 0 &&
    bucket.remainingPct <= 100
  ) {
    return bucket.remainingPct / 100;
  }
  return null;
}

/** Converts a validated bucket fraction into integer basis points (100 bps = 1 percentage point). */
export function getBucketRemainingBps(bucket?: Partial<QuotaBucket> | null): number | null {
  const frac = getBucketRemainingFraction(bucket);
  if (frac === null) return null;
  return Math.floor(frac * 10_000 + 1e-9);
}

/**
 * Parses the JSON stdout emitted by `agy usage --json`.
 * Pure and resilient to leading shell noise lines (e.g. `.zshenv` warnings).
 */
export function parseAgyUsageJson(rawStdout: string, nowMs = Date.now()): FirstPartyQuotaSnapshot {
  const jsonStart = rawStdout.indexOf("{");
  if (jsonStart < 0) {
    return {
      fetchedAt: nowMs,
      groups: [],
      error: "No JSON object in agy usage output",
    };
  }
  try {
    const parsed = JSON.parse(rawStdout.slice(jsonStart)) as {
      status?: string;
      command?: {
        data?: {
          groups?: Array<{
            name?: string;
            description?: string;
            buckets?: Array<{
              id?: string;
              name?: string;
              window?: string;
              remaining_fraction?: number;
              reset_time?: string;
              description?: string;
            }>;
          }>;
        };
      };
    };

    const rawGroups = parsed.command?.data?.groups ?? [];
    const groups: QuotaGroup[] = rawGroups.map((g) => {
      const buckets: QuotaBucket[] = (g.buckets ?? []).map((b) => {
        const rawFrac = b.remaining_fraction;
        const isValidFrac =
          typeof rawFrac === "number" &&
          Number.isFinite(rawFrac) &&
          rawFrac >= 0 &&
          rawFrac <= 1;
        const frac = isValidFrac ? rawFrac : null;
        return {
          id: b.id ?? "",
          name: b.name ?? b.window ?? "limit",
          window: b.window ?? (b.id?.includes("5h") ? "5h" : "weekly"),
          remainingFraction: frac,
          remainingPct: frac === null ? null : Math.round(frac * 100),
          valid: isValidFrac,
          resetTime: b.reset_time,
          description: b.description,
        };
      });
      const pool = classifyPool(
        g.name ?? "",
        buckets.map((b) => b.id),
      );
      return {
        name: g.name ?? "Unknown Pool",
        pool,
        description: g.description,
        buckets,
        fiveHour: buckets.find((b) => b.window === "5h" || b.id.endsWith("-5h")),
        weekly: buckets.find((b) => b.window === "weekly" || b.id.endsWith("-weekly")),
      };
    });

    return {
      fetchedAt: nowMs,
      groups,
      gemini: groups.find((g) => g.pool === "gemini"),
      thirdParty: groups.find((g) => g.pool === "third_party"),
    };
  } catch (err) {
    return {
      fetchedAt: nowMs,
      groups: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function fetchFirstPartyQuota(timeoutMs = 6000): Promise<FirstPartyQuotaSnapshot> {
  try {
    const proc = Bun.spawn(["agy", "usage", "--json"], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });

    const timer = setTimeout(() => {
      try {
        proc.kill();
      } catch {
        // ignore
      }
    }, timeoutMs);

    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    clearTimeout(timer);

    if (exitCode !== 0 && !stdout.includes("{")) {
      const cleanErr =
        stderr
          .split("\n")
          .map((l) => l.trim())
          .find((l) => l.startsWith("Failed") || l.startsWith("Error") || l.includes("error:")) ??
        stderr.trim().split("\n")[0] ??
        `agy usage exited with ${exitCode}`;
      return {
        fetchedAt: Date.now(),
        groups: [],
        error: cleanErr.slice(0, 120),
      };
    }
    return parseAgyUsageJson(stdout);
  } catch (err) {
    return {
      fetchedAt: Date.now(),
      groups: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export interface PivotSuggestion {
  targetModel: AcpModelInfo;
  reason: string;
  poolChanged: boolean;
}

/**
 * Recommends the smartest first-party model pivot based on live Gemini vs Claude/GPT 5h headroom.
 */
export function suggestPivotModel(
  quota: FirstPartyQuotaSnapshot | null,
  currentModelId: string,
  models: AcpModelInfo[],
  preferredHint?: string,
): PivotSuggestion | null {
  if (models.length === 0) return null;

  if (preferredHint) {
    const q = preferredHint.trim().toLowerCase();
    const direct =
      models.find((m) => m.modelId.toLowerCase() === q || m.name.toLowerCase() === q) ??
      models.find((m) => m.modelId.toLowerCase().includes(q) || m.name.toLowerCase().includes(q));
    if (direct) {
      return {
        targetModel: direct,
        reason: `Explicit pivot to ${direct.name}`,
        poolChanged: classifyModelPool(direct.modelId) !== classifyModelPool(currentModelId),
      };
    }
  }

  const currentPool = classifyModelPool(currentModelId);
  const g5Frac = getBucketRemainingFraction(quota?.gemini?.fiveHour);
  const c5Frac = getBucketRemainingFraction(quota?.thirdParty?.fiveHour);
  const g5 = g5Frac === null ? null : Math.round(g5Frac * 100);
  const c5 = c5Frac === null ? null : Math.round(c5Frac * 100);

  // If on Gemini and Gemini 5h is tighter than Claude/GPT, pivot to best Claude/GPT pool model
  if (currentPool === "gemini" && g5 !== null && (g5 <= 45 || (c5 !== null && g5 + 20 < c5))) {
    const claudeCandidate =
      models.find((m) => m.modelId !== currentModelId && /sonnet/i.test(m.name + m.modelId)) ??
      models.find((m) => m.modelId !== currentModelId && /opus|claude/i.test(m.name + m.modelId));
    if (claudeCandidate && c5 !== null && c5 > g5) {
      return {
        targetModel: claudeCandidate,
        reason: `Gemini 5h at ${g5}% vs Claude/GPT 5h at ${c5}% — switching to untouched first-party pool`,
        poolChanged: true,
      };
    }
    // Otherwise downshift within Gemini to fast/cost-effective Hydrogen or Orchestrator
    const saver =
      models.find((m) => m.modelId !== currentModelId && /hydrogen/i.test(m.name + m.modelId)) ??
      models.find((m) => m.modelId !== currentModelId && /carbon/i.test(m.name + m.modelId)) ??
      models.find((m) => m.modelId !== currentModelId && /orchestrator/i.test(m.name + m.modelId));
    if (saver) {
      return {
        targetModel: saver,
        reason: `Gemini 5h at ${g5}% — downshifting to cost-effective ${saver.name}`,
        poolChanged: false,
      };
    }
  }

  // If on Claude/GPT and it's tighter than Gemini, pivot back to Gemini
  if (currentPool === "third_party" && g5 !== null && c5 !== null && g5 > c5) {
    const geminiCandidate =
      models.find((m) => m.modelId !== currentModelId && /neon/i.test(m.name + m.modelId)) ??
      models.find((m) => m.modelId !== currentModelId && /carbon|hydrogen/i.test(m.name + m.modelId));
    if (geminiCandidate) {
      return {
        targetModel: geminiCandidate,
        reason: `Claude/GPT 5h at ${c5}% vs Gemini 5h at ${g5}% — pivoting back to Gemini pool`,
        poolChanged: true,
      };
    }
  }

  // General ergonomic toggle: switch to opposite pool if healthy, else next alternative
  const opposite = models.find(
    (m) => m.modelId !== currentModelId && classifyModelPool(m.modelId) !== currentPool,
  );
  if (opposite) {
    return {
      targetModel: opposite,
      reason: `Balancing pools (Gemini 5h ${g5 ?? "?"}% · Claude/GPT 5h ${c5 ?? "?"}%)`,
      poolChanged: true,
    };
  }
  const fallback = models.find((m) => m.modelId !== currentModelId);
  return fallback
    ? {
        targetModel: fallback,
        reason: `Switching to ${fallback.name}`,
        poolChanged: false,
      }
    : null;
}

export function formatQuotaCompact(quota: FirstPartyQuotaSnapshot | null): string {
  if (!quota || quota.groups.length === 0) return "";
  const g5 = quota.gemini?.fiveHour?.remainingPct;
  const c5 = quota.thirdParty?.fiveHour?.remainingPct;
  const parts: string[] = [];
  if (typeof g5 === "number") parts.push(`G:${g5}%`);
  if (typeof c5 === "number") parts.push(`C:${c5}%`);
  return parts.join(" ");
}

export function formatBucketSummary(bucket?: QuotaBucket, nowMs = Date.now()): string {
  if (!bucket) return "n/a";
  if (bucket.remainingPct === null || bucket.remainingPct === undefined) return "unknown";
  const cd = bucket.resetTime ? ` (resets ${fmtCountdown(bucket.resetTime, nowMs)})` : "";
  return `${bucket.remainingPct}%${cd}`;
}

export const DEFAULT_AUXILIARY_MODEL = "Gemini 4 Hydrogen";
export const FALLBACK_THIRD_PARTY_AUXILIARY_MODEL = "Claude Sonnet 5.5";

/**
 * Resolves the auxiliary first-party model used by background helpers (guardian, /distill,
 * /refine, /btw fallback, and scheduled cron jobs).
 *
 * Precedence:
 * 1. Explicit per-call override (`opts.explicit`)
 * 2. Persisted `config.json` `auxiliaryModel` (when non-empty and not `"auto"`)
 * 3. Pool-aware default: falls back to `Claude Sonnet 5.5` when Gemini 5h quota is critically
 *    low (<= 10%) and Claude/GPT 5h has healthy headroom (>= 25%); otherwise `Gemini 4 Hydrogen`.
 */
export function resolveAuxiliaryModel(opts?: {
  explicit?: string;
  configuredModel?: string;
  quota?: FirstPartyQuotaSnapshot | null;
}): string {
  const explicit = opts?.explicit?.trim();
  if (explicit && explicit.toLowerCase() !== "auto") return explicit;

  const configured = opts?.configuredModel?.trim();
  if (configured && configured.toLowerCase() !== "auto") return configured;

  const g5 = opts?.quota?.gemini?.fiveHour?.remainingPct;
  const c5 = opts?.quota?.thirdParty?.fiveHour?.remainingPct;
  if (typeof g5 === "number" && g5 <= 10 && (typeof c5 !== "number" || c5 >= 25)) {
    return FALLBACK_THIRD_PARTY_AUXILIARY_MODEL;
  }
  return DEFAULT_AUXILIARY_MODEL;
}

export interface QuotaSample {
  timestamp: number;
  geminiFiveHourPct?: number;
  thirdPartyFiveHourPct?: number;
}

export interface QuotaBurnForecast {
  pool: "gemini" | "third_party";
  remainingPct: number;
  burnPctPerHour: number | null;
  etaMinutes: number | null;
  summary: string;
}

const quotaHistory: QuotaSample[] = [];

export function recordQuotaSample(snapshot: FirstPartyQuotaSnapshot | null | undefined): void {
  if (!snapshot || snapshot.error) return;
  const g5 = snapshot.gemini?.fiveHour?.remainingPct;
  const c5 = snapshot.thirdParty?.fiveHour?.remainingPct;
  const sample: QuotaSample = {
    timestamp: snapshot.fetchedAt || Date.now(),
    geminiFiveHourPct: typeof g5 === "number" ? g5 : undefined,
    thirdPartyFiveHourPct: typeof c5 === "number" ? c5 : undefined,
  };
  const last = quotaHistory[quotaHistory.length - 1];
  if (last && sample.timestamp - last.timestamp < 5_000) return;
  quotaHistory.push(sample);
  if (quotaHistory.length > 60) quotaHistory.splice(0, quotaHistory.length - 60);
}

export function computeQuotaBurnForecast(
  pool: "gemini" | "third_party",
  samples: readonly QuotaSample[] = quotaHistory,
): QuotaBurnForecast | null {
  const pts = samples
    .map((s) => ({
      t: s.timestamp,
      pct: pool === "gemini" ? s.geminiFiveHourPct : s.thirdPartyFiveHourPct,
    }))
    .filter((p): p is { t: number; pct: number } => typeof p.pct === "number");

  if (pts.length === 0) return null;
  const latest = pts[pts.length - 1]!;
  if (pts.length < 2) {
    return {
      pool,
      remainingPct: latest.pct,
      burnPctPerHour: null,
      etaMinutes: null,
      summary: `${latest.pct}% left (calibrating burn rate…)`,
    };
  }

  // Find earliest point in the same monotonically decreasing window (ignore quota reset jumps)
  let anchor = pts[0]!;
  for (let i = pts.length - 1; i >= 1; i--) {
    if (pts[i]!.pct > pts[i - 1]!.pct + 5) {
      anchor = pts[i]!;
      break;
    }
  }
  const dtHours = (latest.t - anchor.t) / 3_600_000;
  const burned = anchor.pct - latest.pct;
  if (dtHours <= 0 || burned <= 0) {
    return {
      pool,
      remainingPct: latest.pct,
      burnPctPerHour: 0,
      etaMinutes: null,
      summary: `${latest.pct}% left · steady (0%/hr)`,
    };
  }
  const burnPctPerHour = Number((burned / dtHours).toFixed(1));
  const etaMinutes = Math.max(1, Math.round((latest.pct / burnPctPerHour) * 60));
  const hrs = Math.floor(etaMinutes / 60);
  const mins = etaMinutes % 60;
  const etaStr = hrs > 0 ? `~${hrs}h ${mins}m` : `~${mins}m`;
  return {
    pool,
    remainingPct: latest.pct,
    burnPctPerHour,
    etaMinutes,
    summary: `${latest.pct}% left · ${burnPctPerHour}%/hr (ETA ${etaStr})`,
  };
}
