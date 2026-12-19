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
  /** Model display names extracted from `groups[].description` (e.g. `"Models within this group: ..."`). */
  listedModels?: string[];
  buckets: QuotaBucket[];
  fiveHour?: QuotaBucket;
  weekly?: QuotaBucket;
  /** The source declared contradictory, ambiguous or malformed window identities. */
  invalidWindows?: true;
}

export interface FirstPartyQuotaSnapshot {
  fetchedAt: number;
  groups: QuotaGroup[];
  gemini?: QuotaGroup;
  thirdParty?: QuotaGroup;
  error?: string;
}

const KNOWN_GEMINI_CODENAME_RE =
  /(?:^|[\s\-_./:(])(?:neon|carbon|hydrogen|argon|helium)(?:$|[\s\-_./:)])/;

const discoveredPoolModels: Record<"gemini" | "third_party", Set<string>> = {
  gemini: new Set(),
  third_party: new Set(),
};

/** Clears dynamically registered models parsed from `agy usage --json` descriptions (for test isolation). */
export function clearDiscoveredModelPools(): void {
  discoveredPoolModels.gemini.clear();
  discoveredPoolModels.third_party.clear();
}

/**
 * Extracts explicit model names listed in `agy usage --json` group descriptions, e.g.:
 * `"Models within this group: Gemini Neon, Gemini Carbon, Gemini Helium, ..."`
 */
export function parseGroupDescriptionModels(description?: string): string[] {
  if (!description) return [];
  const m = description.match(/models?\s+within\s+this\s+group\s*:\s*(.+)$/i);
  if (!m?.[1]) return [];
  return m[1]
    .split(",")
    .map((s) => s.trim().replace(/\.$/, ""))
    .filter((s) => s.length >= 3);
}

function normTokens(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function matchesListedModel(lowerInput: string, entry: string): boolean {
  const lowerEntry = entry.trim().toLowerCase();
  if (!lowerEntry) return false;
  if (lowerInput === lowerEntry) return true;
  const inputTokens = normTokens(lowerInput);
  const entryTokens = normTokens(lowerEntry);
  if (inputTokens.length === 0 || entryTokens.length === 0) return false;
  const inputSet = new Set(inputTokens);
  if (entryTokens.length === 1) {
    return inputSet.has(entryTokens[0]!);
  }
  if (entryTokens.every((tok) => inputSet.has(tok))) {
    return true;
  }
  // Safe codename match for `"Gemini <Codename>"` / `"Claude <Codename>"` entries (e.g. `"krypton"` or `"krypton-high"`)
  const first = entryTokens[0]!;
  const second = entryTokens[1]!;
  if (
    entryTokens.length === 2 &&
    (first === "gemini" || first === "claude") &&
    second.length >= 4 &&
    !/^\d+$/.test(second) &&
    inputSet.has(second)
  ) {
    return true;
  }
  return false;
}

function classifyFromQuotaGroups(
  lowerInput: string,
  groups: readonly QuotaGroup[],
): "gemini" | "third_party" | "unknown" {
  for (const g of groups) {
    if (g.pool !== "gemini" && g.pool !== "third_party") continue;
    const listed = g.listedModels ?? parseGroupDescriptionModels(g.description);
    if (listed.some((entry) => matchesListedModel(lowerInput, entry))) {
      return g.pool;
    }
  }
  return "unknown";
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

export function classifyModelPoolStrict(
  modelIdOrName: string,
  quota?: FirstPartyQuotaSnapshot | null,
): "gemini" | "third_party" | "unknown" {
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
    lower.includes("orchestrator") ||
    lower.includes("flash") ||
    lower.includes("google") ||
    KNOWN_GEMINI_CODENAME_RE.test(lower)
  ) {
    return "gemini";
  }
  if (quota?.groups?.length) {
    const fromSnapshot = classifyFromQuotaGroups(lower, quota.groups);
    if (fromSnapshot !== "unknown") return fromSnapshot;
  }
  for (const entry of discoveredPoolModels.third_party) {
    if (matchesListedModel(lower, entry)) return "third_party";
  }
  for (const entry of discoveredPoolModels.gemini) {
    if (matchesListedModel(lower, entry)) return "gemini";
  }
  return "unknown";
}

export function classifyModelPool(
  modelIdOrName: string,
  quota?: FirstPartyQuotaSnapshot | null,
): "gemini" | "third_party" {
  const strict = classifyModelPoolStrict(modelIdOrName, quota);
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

export function isFreshQuotaTimestamp(fetchedAt: number | undefined, nowMs: number, maxAgeMs: number): fetchedAt is number {
  return fetchedAt !== undefined && Number.isFinite(fetchedAt) && fetchedAt > 0 &&
    fetchedAt <= nowMs && nowMs - fetchedAt <= maxAgeMs;
}

/** An absent deadline is optional; a supplied but invalid one requires a new observation. */
export function quotaResetDeadlineMs(reset: unknown): number {
  if (reset === undefined) return Infinity;
  if (typeof reset !== "string") return -Infinity;
  // Date.parse alone accepts numbers, partial dates and some impossible dates.
  const iso = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(reset);
  if (!iso?.[1]) return -Infinity;
  const midnight = new Date(`${iso[1]}T00:00:00Z`);
  if (!Number.isFinite(midnight.getTime()) || midnight.toISOString().slice(0, 10) !== iso[1]) return -Infinity;
  const timestamp = Date.parse(reset);
  return Number.isFinite(timestamp) ? timestamp : -Infinity;
}

type QuotaWindow = "5h" | "weekly";

function windowFromBucketId(id: string): QuotaWindow | undefined {
  const lower = id.toLowerCase();
  if (lower === "5h" || lower.endsWith("-5h")) return "5h";
  if (lower === "weekly" || lower.endsWith("-weekly")) return "weekly";
}

/** Shared window checks, including for snapshots supplied directly rather than parsed from JSON. */
export function readQuotaGroupWindows(group?: QuotaGroup) {
  const { fiveHour, weekly } = group ?? {};
  const matches = (bucket: QuotaBucket | undefined, expected: QuotaWindow) => {
    if (bucket === undefined) return true;
    if (!bucket || typeof bucket.id !== "string" || bucket.window !== expected) return false;
    return (windowFromBucketId(bucket.id) ?? expected) === expected;
  };
  const distinct = !fiveHour || !weekly || (fiveHour !== weekly && (!fiveHour.id || fiveHour.id !== weekly.id));
  const reset5hAt = quotaResetDeadlineMs(fiveHour?.resetTime);
  const resetWeeklyAt = quotaResetDeadlineMs(weekly?.resetTime);
  const resetAt = Math.min(reset5hAt, resetWeeklyAt);
  return {
    fiveHour, weekly, resetAt, reset5hAt, resetWeeklyAt,
    valid: Boolean(group && !group.invalidWindows && distinct && matches(fiveHour, "5h") &&
      matches(weekly, "weekly") && resetAt !== -Infinity),
  };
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
              id?: unknown;
              name?: string;
              window?: unknown;
              remaining_fraction?: number;
              reset_time?: unknown;
              description?: string;
            }>;
          }>;
        };
      };
    };

    const rawGroups = parsed.command?.data?.groups ?? [];
    const groups: QuotaGroup[] = rawGroups.map((g) => {
      let invalidWindows = false;
      const buckets: QuotaBucket[] = (g.buckets ?? []).map((b) => {
        const id = typeof b.id === "string" ? b.id : "";
        const idWindow = windowFromBucketId(id);
        const badIdentity = (b.id !== undefined && typeof b.id !== "string") ||
          (b.window !== undefined && (typeof b.window !== "string" || (idWindow !== undefined && b.window !== idWindow)));
        if (badIdentity) invalidWindows = true;
        const window = badIdentity ? "unknown" : (typeof b.window === "string" ? b.window : idWindow ?? "unknown");
        const rawFrac = b.remaining_fraction;
        const isValidFrac =
          typeof rawFrac === "number" &&
          Number.isFinite(rawFrac) &&
          rawFrac >= 0 &&
          rawFrac <= 1;
        const frac = isValidFrac ? rawFrac : null;
        return {
          id,
          name: b.name ?? window,
          window,
          remainingFraction: frac,
          remainingPct: frac === null ? null : Math.round(frac * 100),
          valid: isValidFrac,
          // Do not turn a supplied value of the wrong type into an absent field.
          resetTime: b.reset_time === undefined || typeof b.reset_time === "string" ? b.reset_time : "",
          description: b.description,
        };
      });
      const pool = classifyPool(
        g.name ?? "",
        buckets.map((b) => b.id),
      );
      const listedModels = parseGroupDescriptionModels(g.description);
      if ((pool === "gemini" || pool === "third_party") && listedModels.length > 0) {
        const target = discoveredPoolModels[pool];
        for (const modelName of listedModels) {
          target.add(modelName);
          if (target.size > 64) break;
        }
      }
      const short = buckets.filter((b) => b.window === "5h");
      const weekly = buckets.filter((b) => b.window === "weekly");
      return {
        name: g.name ?? "Unknown Pool",
        pool,
        description: g.description,
        ...(listedModels.length > 0 ? { listedModels } : {}),
        buckets,
        fiveHour: short[0],
        weekly: weekly[0],
        ...(invalidWindows || short.length > 1 || weekly.length > 1 ? { invalidWindows: true as const } : {}),
      };
    });

    const selectPool = (pool: "gemini" | "third_party") => {
      const matches = groups.filter((group) => group.pool === pool);
      if (matches.length > 1) {
        // Do not let input order decide which balance or duplicated window wins.
        for (const group of matches) group.invalidWindows = true;
      }
      return matches[0];
    };
    return { fetchedAt: nowMs, groups, gemini: selectPool("gemini"), thirdParty: selectPool("third_party") };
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

function poolHeadroomFraction(group?: QuotaGroup | null): number | null {
  const fiveH = getBucketRemainingFraction(group?.fiveHour);
  const weekly = getBucketRemainingFraction(group?.weekly);
  if (fiveH !== null && weekly !== null) return Math.min(fiveH, weekly);
  return fiveH ?? weekly;
}

/**
 * Recommends the smartest first-party model pivot based on live Gemini vs Claude/GPT
 * effective headroom (`Math.min(fiveHour, weekly)`).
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
        poolChanged:
          classifyModelPool(direct.modelId, quota) !== classifyModelPool(currentModelId, quota),
      };
    }
  }

  const currentPool = classifyModelPool(currentModelId, quota);
  const g5Frac = getBucketRemainingFraction(quota?.gemini?.fiveHour);
  const gWFrac = getBucketRemainingFraction(quota?.gemini?.weekly);
  const c5Frac = getBucketRemainingFraction(quota?.thirdParty?.fiveHour);
  const cWFrac = getBucketRemainingFraction(quota?.thirdParty?.weekly);
  const gHeadFrac = poolHeadroomFraction(quota?.gemini);
  const cHeadFrac = poolHeadroomFraction(quota?.thirdParty);

  const pct = (f: number | null): number | null => (f === null ? null : Math.round(f * 100));
  const g5 = pct(g5Frac);
  const gW = pct(gWFrac);
  const c5 = pct(c5Frac);
  const cW = pct(cWFrac);
  const gHead = pct(gHeadFrac);
  const cHead = pct(cHeadFrac);

  const fmtWin = (head: number | null, h5: number | null, wk: number | null): string =>
    head === null ? "?" : `${head}% (5h ${h5 ?? "?"}% · wk ${wk ?? "?"}%)`;

  // If on Gemini and Gemini effective headroom is tighter than Claude/GPT, pivot to best Claude/GPT model
  if (
    currentPool === "gemini" &&
    gHead !== null &&
    (gHead <= 45 || (cHead !== null && gHead + 20 < cHead))
  ) {
    const claudeCandidate =
      models.find((m) => m.modelId !== currentModelId && /sonnet/i.test(m.name + m.modelId)) ??
      models.find((m) => m.modelId !== currentModelId && /opus|claude/i.test(m.name + m.modelId));
    if (claudeCandidate && cHead !== null && cHead > gHead) {
      return {
        targetModel: claudeCandidate,
        reason: `Gemini headroom ${fmtWin(gHead, g5, gW)} vs Claude/GPT ${fmtWin(cHead, c5, cW)} — switching to healthier first-party pool`,
        poolChanged: true,
      };
    }
    // Otherwise downshift within Gemini to cost-effective Hydrogen, Helium, Carbon, or Orchestrator
    const saver =
      models.find((m) => m.modelId !== currentModelId && /hydrogen/i.test(m.name + m.modelId)) ??
      models.find((m) => m.modelId !== currentModelId && /helium/i.test(m.name + m.modelId)) ??
      models.find((m) => m.modelId !== currentModelId && /carbon/i.test(m.name + m.modelId)) ??
      models.find((m) => m.modelId !== currentModelId && /orchestrator/i.test(m.name + m.modelId));
    if (saver) {
      return {
        targetModel: saver,
        reason: `Gemini headroom ${fmtWin(gHead, g5, gW)} — downshifting to cost-effective ${saver.name}`,
        poolChanged: false,
      };
    }
  }

  // If on Claude/GPT and its effective headroom is tighter than Gemini, pivot back to Gemini
  if (currentPool === "third_party" && gHead !== null && cHead !== null && gHead > cHead) {
    const geminiCandidate =
      models.find((m) => m.modelId !== currentModelId && /neon/i.test(m.name + m.modelId)) ??
      models.find((m) => m.modelId !== currentModelId && /helium/i.test(m.name + m.modelId)) ??
      models.find((m) => m.modelId !== currentModelId && /carbon|hydrogen/i.test(m.name + m.modelId));
    if (geminiCandidate) {
      return {
        targetModel: geminiCandidate,
        reason: `Claude/GPT headroom ${fmtWin(cHead, c5, cW)} vs Gemini ${fmtWin(gHead, g5, gW)} — pivoting back to Gemini pool`,
        poolChanged: true,
      };
    }
  }

  // General ergonomic toggle: switch to opposite pool only if it isn't exhausted when current pool has headroom
  const oppositeHead = currentPool === "gemini" ? cHead : gHead;
  const currentHead = currentPool === "gemini" ? gHead : cHead;
  const oppositeExhausted =
    oppositeHead !== null && oppositeHead <= 0 && (currentHead === null || currentHead > 0);
  const opposite = oppositeExhausted
    ? undefined
    : models.find(
        (m) =>
          m.modelId !== currentModelId &&
          classifyModelPool(m.modelId, quota) !== currentPool,
      );
  if (opposite) {
    return {
      targetModel: opposite,
      reason: `Balancing pools (Gemini ${fmtWin(gHead, g5, gW)} · Claude/GPT ${fmtWin(cHead, c5, cW)})`,
      poolChanged: true,
    };
  }
  const fallback =
    models.find(
      (m) =>
        m.modelId !== currentModelId &&
        classifyModelPool(m.modelId, quota) === currentPool &&
        /hydrogen|helium|carbon|neon/i.test(m.name + m.modelId),
    ) ?? models.find((m) => m.modelId !== currentModelId);
  return fallback
    ? {
        targetModel: fallback,
        reason: `Switching to ${fallback.name}`,
        poolChanged: classifyModelPool(fallback.modelId, quota) !== currentPool,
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

export const DEFAULT_AUXILIARY_MODEL = "Gemini Hydrogen";
export const FALLBACK_THIRD_PARTY_AUXILIARY_MODEL = "Claude Sonnet 5.5";

/**
 * Resolves a model ID from the live `availableModels` catalog when present,
 * avoiding stale hardcoded IDs like `gemini-3-pro` / `gemini-3-flash`.
 */
export function resolvePreferredModelId(
  models: readonly AcpModelInfo[] | undefined,
  opts?: {
    tier?: "fast" | "flagship";
    pool?: "gemini" | "third_party";
    fallback?: string;
    quota?: FirstPartyQuotaSnapshot | null;
  },
): string {
  const tier = opts?.tier ?? "fast";
  const pool = opts?.pool ?? "gemini";
  const fallback =
    opts?.fallback ??
    (pool === "third_party"
      ? FALLBACK_THIRD_PARTY_AUXILIARY_MODEL
      : tier === "flagship"
        ? "gemini-4-neon-high"
        : "gemini-4-hydrogen-low");

  if (!models || models.length === 0) return fallback;

  const inPool = models.filter(
    (m) => classifyModelPool(m.modelId, opts?.quota) === pool,
  );
  const candidates = inPool.length > 0 ? inPool : [...models];

  const patterns =
    pool === "third_party"
      ? tier === "fast"
        ? [/sonnet.*low/i, /sonnet/i, /opus/i, /claude/i]
        : [/opus.*high/i, /sonnet.*high/i, /opus/i, /sonnet/i]
      : tier === "fast"
        ? [/hydrogen.*low/i, /hydrogen/i, /helium.*low/i, /helium/i, /carbon.*low/i, /carbon/i, /flash/i]
        : [/neon.*high/i, /neon/i, /helium.*high/i, /helium/i, /carbon.*high/i, /carbon/i, /hydrogen/i];

  for (const re of patterns) {
    const hit = candidates.find((m) => re.test(`${m.modelId} ${m.name}`));
    if (hit) return hit.modelId;
  }
  return candidates[0]!.modelId;
}

/**
 * Resolves the auxiliary first-party model used by background helpers (guardian, /distill,
 * /refine, /btw fallback, and scheduled cron jobs).
 *
 * Precedence:
 * 1. Explicit per-call override (`opts.explicit`)
 * 2. Persisted `config.json` `auxiliaryModel` (when non-empty and not `"auto"`)
 * 3. Pool-aware default: falls back to `Claude Sonnet 5.5` (or live Sonnet model) when Gemini 5h quota is critically
 *    low (<= 10%) and Claude/GPT 5h has healthy headroom (>= 25%); otherwise `Gemini Hydrogen` (or live Hydrogen/Helium model).
 */
export function resolveAuxiliaryModel(opts?: {
  explicit?: string;
  configuredModel?: string;
  quota?: FirstPartyQuotaSnapshot | null;
  availableModels?: readonly AcpModelInfo[];
}): string {
  const explicit = opts?.explicit?.trim();
  if (explicit && explicit.toLowerCase() !== "auto") return explicit;

  const configured = opts?.configuredModel?.trim();
  if (configured && configured.toLowerCase() !== "auto") return configured;

  const g5 = opts?.quota?.gemini?.fiveHour?.remainingPct;
  const c5 = opts?.quota?.thirdParty?.fiveHour?.remainingPct;
  const useThirdParty =
    typeof g5 === "number" && g5 <= 10 && (typeof c5 !== "number" || c5 >= 25);

  if (opts?.availableModels && opts.availableModels.length > 0) {
    return resolvePreferredModelId(opts.availableModels, {
      tier: "fast",
      pool: useThirdParty ? "third_party" : "gemini",
      quota: opts?.quota,
      fallback: useThirdParty ? FALLBACK_THIRD_PARTY_AUXILIARY_MODEL : DEFAULT_AUXILIARY_MODEL,
    });
  }

  return useThirdParty ? FALLBACK_THIRD_PARTY_AUXILIARY_MODEL : DEFAULT_AUXILIARY_MODEL;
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
