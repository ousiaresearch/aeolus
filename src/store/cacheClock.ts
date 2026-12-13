import type { AcpTurnUsage } from "../acp/types.js";

export interface PromptCacheClockState {
  /** Wall-clock ms of the last completed turn */
  lastTurnAtMs: number | null;
  /** Model ID active on the last turn (switching models busts prompt cache) */
  modelId: string;
  /** Cumulative input tokens observed since last cache reset */
  windowInputTokens: number;
  /** Cumulative cached-read tokens observed since last cache reset */
  windowCachedReadTokens: number;
  /** Latest single-turn cache hit ratio (0..100) */
  lastTurnHitRatePct: number | null;
  /** Warm TTL duration in seconds (synced from token-guard.json coldCacheIdleSeconds, default 270s) */
  warmTtlSeconds: number;
}

export interface CacheWarmthSnapshot {
  status: "unknown" | "warm" | "expiring" | "cold";
  remainingSec: number;
  idleSec: number;
  /** Fixed-width friendly indicator string (e.g. "● live 4m", "● live <1m", "○ cold") */
  label: string;
  /** Session-window baseline-delta cache hit ratio (0..100), or null if no tokens yet */
  hitRatePct: number | null;
}

/**
 * Infers provider/model-appropriate warm prompt-cache TTL in seconds:
 * - Anthropic / Claude: 300s (5m standard prompt cache window)
 * - OpenAI / GPT / Codex / o-series: 1800s (30m server prefix cache)
 * - Gemini / default: fallbackSec (270s conservative implicit cache window)
 */
export function inferDefaultWarmTtlSeconds(modelId: string, fallbackSec = 270): number {
  const lower = (modelId || "").toLowerCase();
  if (!lower) return fallbackSec;
  if (lower.includes("claude") || lower.includes("anthropic") || lower.includes("opus") || lower.includes("sonnet") || lower.includes("haiku")) {
    return 300;
  }
  if (lower.includes("gpt") || lower.includes("codex") || /\bo[134](?:-|\b)/.test(lower) || lower.includes("openai")) {
    return 1800;
  }
  return fallbackSec;
}

export function createInitialCacheClock(warmTtlSeconds = 270): PromptCacheClockState {
  return {
    lastTurnAtMs: null,
    modelId: "",
    windowInputTokens: 0,
    windowCachedReadTokens: 0,
    lastTurnHitRatePct: null,
    warmTtlSeconds,
  };
}

export function recordTurnInCacheClock(
  prev: PromptCacheClockState,
  turnUsage: Partial<AcpTurnUsage> | undefined,
  modelId: string,
  nowMs = Date.now(),
): PromptCacheClockState {
  const modelChanged = prev.modelId !== "" && modelId !== "" && prev.modelId !== modelId;
  const baseInput = modelChanged ? 0 : prev.windowInputTokens;
  const baseCached = modelChanged ? 0 : prev.windowCachedReadTokens;

  const fresh = turnUsage?.inputTokens ?? 0;
  const cached = turnUsage?.cachedReadTokens ?? 0;
  const denom = fresh + cached;
  const lastTurnHitRatePct = denom > 0 ? (cached / denom) * 100 : prev.lastTurnHitRatePct;

  const nextModelId = modelId || prev.modelId;
  const adaptiveTtl = nextModelId ? inferDefaultWarmTtlSeconds(nextModelId, prev.warmTtlSeconds) : prev.warmTtlSeconds;

  return {
    ...prev,
    lastTurnAtMs: nowMs,
    modelId: nextModelId,
    warmTtlSeconds: adaptiveTtl,
    windowInputTokens: baseInput + fresh,
    windowCachedReadTokens: baseCached + cached,
    lastTurnHitRatePct,
  };
}

export function resetCacheClock(
  prev: PromptCacheClockState,
  nextModelId?: string,
): PromptCacheClockState {
  const modelId = nextModelId ?? prev.modelId;
  return {
    ...prev,
    lastTurnAtMs: null,
    modelId,
    warmTtlSeconds: modelId ? inferDefaultWarmTtlSeconds(modelId, prev.warmTtlSeconds) : prev.warmTtlSeconds,
    windowInputTokens: 0,
    windowCachedReadTokens: 0,
    lastTurnHitRatePct: null,
  };
}

export function getCacheWarmth(
  clock: PromptCacheClockState,
  nowMs = Date.now(),
): CacheWarmthSnapshot {
  const totalWindow = clock.windowInputTokens + clock.windowCachedReadTokens;
  const hitRatePct =
    totalWindow > 0
      ? (clock.windowCachedReadTokens / totalWindow) * 100
      : clock.lastTurnHitRatePct;

  if (clock.lastTurnAtMs === null) {
    return {
      status: "unknown",
      remainingSec: 0,
      idleSec: 0,
      label: "○ idle",
      hitRatePct,
    };
  }

  const idleSec = Math.max(0, Math.floor((nowMs - clock.lastTurnAtMs) / 1000));
  const remainingSec = Math.max(0, clock.warmTtlSeconds - idleSec);

  if (remainingSec <= 0) {
    return {
      status: "cold",
      remainingSec: 0,
      idleSec,
      label: "○ cold",
      hitRatePct,
    };
  }

  const mins = Math.ceil(remainingSec / 60);
  const timeText = remainingSec < 60 ? "<1m" : `${mins}m`;
  const status = remainingSec <= 60 ? "expiring" : "warm";
  return {
    status,
    remainingSec,
    idleSec,
    label: `● live ${timeText}`,
    hitRatePct,
  };
}

/**
 * Returns true if switching to `nextModelId` would invalidate a currently warm prompt cache
 * with meaningful context already cached.
 */
export function willBustWarmCache(
  clock: PromptCacheClockState,
  nextModelId: string,
  contextUsedTokens: number,
  nowMs = Date.now(),
): boolean {
  if (!clock.modelId || !nextModelId || clock.modelId === nextModelId) return false;
  if (contextUsedTokens < 20_000) return false;
  const warmth = getCacheWarmth(clock, nowMs);
  return warmth.status === "warm" || warmth.status === "expiring";
}
