/**
 * Native Antigravity (`agy`) Conversation Maintenance, ACP `/usage` Parsing &
 * `ConversationService` HTTP API Sync (Pillars 3 & 8).
 *
 * - Runs `agy conversations compact` safely (non-destructive, backups preserved)
 *   during overnight `/dream` maintenance (enabled by default, opt-out supported)
 *   and on-demand via `/doctor --fix`.
 * - Syncs Aeolus channel/project/mission tags & titles onto Antigravity's native
 *   local `ConversationService` (`ANTIGRAVITY_LS_ADDRESS` + `ANTIGRAVITY_CSRF_TOKEN`)
 *   so mobile/CLI sessions show up organized in Antigravity Desktop App & IDE.
 * - Parses zero-LLM-call `agy acp` `/usage` output into structured token & quota telemetry.
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AEOLUS_DIR } from "./discovery.js";

export interface AgyCompactResult {
  ok: boolean;
  ran: boolean;
  output: string;
  skippedReason?: string;
  error?: string;
  compactedAt?: string;
}

export interface AgyCompactOptions {
  dir?: string;
  force?: boolean;
  minIntervalMs?: number;
  now?: number;
  /** Test seam for running `agy conversations compact`. */
  execFn?: (args: string[]) => { ok: boolean; stdout: string; stderr: string };
}

interface MaintenanceState {
  lastCompactAt?: number;
  lastCompactSummary?: string;
}

const MAINTENANCE_FILE = "agy-maintenance.json";
const DEFAULT_COMPACT_INTERVAL_MS = 24 * 60 * 60_000;

function loadMaintenanceState(dir = AEOLUS_DIR): MaintenanceState {
  const path = join(dir, MAINTENANCE_FILE);
  if (!existsSync(path)) return {};
  try {
    return JSON.parse(readFileSync(path, "utf8")) as MaintenanceState;
  } catch {
    return {};
  }
}

function saveMaintenanceState(state: MaintenanceState, dir = AEOLUS_DIR): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, MAINTENANCE_FILE), JSON.stringify(state, null, 2) + "\n", {
    encoding: "utf8",
    mode: 0o600,
  });
}

function defaultExecAgy(args: string[]): { ok: boolean; stdout: string; stderr: string } {
  const res = spawnSync("agy", args, {
    encoding: "utf8",
    timeout: 30_000,
    maxBuffer: 2 * 1024 * 1024,
  });
  return {
    ok: res.status === 0 && !res.error,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? (res.error ? String(res.error) : ""),
  };
}

/**
 * Safely runs `agy conversations compact` (which shrinks idle saved conversations
 * on disk while keeping originals as backups). Throttled to at most once every 24h
 * unless `force: true`.
 */
export function compactIdleAgyConversations(opts: AgyCompactOptions = {}): AgyCompactResult {
  const dir = opts.dir ?? AEOLUS_DIR;
  const now = opts.now ?? Date.now();
  const minInterval = opts.minIntervalMs ?? DEFAULT_COMPACT_INTERVAL_MS;
  const state = loadMaintenanceState(dir);

  if (!opts.force && state.lastCompactAt && now - state.lastCompactAt < minInterval) {
    return {
      ok: true,
      ran: false,
      output: "",
      skippedReason: `Compacted recently (${new Date(state.lastCompactAt).toISOString()})`,
    };
  }

  const exec = opts.execFn ?? defaultExecAgy;
  const res = exec(["conversations", "compact"]);
  const combined = [res.stdout.trim(), res.stderr.trim()].filter(Boolean).join("\n").slice(0, 1200);
  if (!res.ok) {
    return {
      ok: false,
      ran: true,
      output: combined,
      error: combined || "agy conversations compact failed",
    };
  }

  const iso = new Date(now).toISOString();
  saveMaintenanceState(
    {
      ...state,
      lastCompactAt: now,
      lastCompactSummary: combined.slice(0, 240) || "Compacted idle conversations",
    },
    dir,
  );
  return {
    ok: true,
    ran: true,
    output: combined || "Compacted idle conversations cleanly.",
    compactedAt: iso,
  };
}

export function getLastCompactSummary(dir = AEOLUS_DIR): MaintenanceState {
  return loadMaintenanceState(dir);
}

// ---------------------------------------------------------------------------
// Native Antigravity ConversationService HTTP+JSON Sync (Pillar 8)
// ---------------------------------------------------------------------------

export interface ConversationServiceEnv {
  ANTIGRAVITY_LS_ADDRESS?: string;
  ANTIGRAVITY_CSRF_TOKEN?: string;
  ANTIGRAVITY_CONVERSATION_ID?: string;
  ANTIGRAVITY_PROJECT_ID?: string;
  [key: string]: string | undefined;
}

export interface ConversationMetadataPatch {
  conversationId?: string;
  title?: string;
  tags?: string[];
  pinned?: boolean;
  starred?: boolean;
  archived?: boolean;
}

export interface ConversationSyncResult {
  ok: boolean;
  synced: boolean;
  conversationId?: string;
  reason?: string;
  error?: string;
}

/**
 * Validates that ANTIGRAVITY_LS_ADDRESS strictly targets loopback (`127.0.0.1`,
 * `localhost`, or `[::1]`) to prevent SSRF via untrusted environment values.
 */
export function isLoopbackLsAddress(addr: string): boolean {
  const trimmed = addr.trim();
  if (!trimmed || trimmed.includes("/") || trimmed.includes("@") || /\s/.test(trimmed)) {
    return false;
  }
  return /^(127\.0\.0\.1|localhost|\[::1\]):\d{1,5}$/i.test(trimmed);
}

export function isConversationServiceAvailable(
  env: ConversationServiceEnv = process.env,
): boolean {
  return Boolean(
    env.ANTIGRAVITY_LS_ADDRESS &&
      isLoopbackLsAddress(env.ANTIGRAVITY_LS_ADDRESS) &&
      env.ANTIGRAVITY_CSRF_TOKEN?.trim(),
  );
}

export async function syncAgyConversationMetadata(
  patch: ConversationMetadataPatch,
  opts: {
    env?: ConversationServiceEnv;
    fetchFn?: typeof fetch;
    timeoutMs?: number;
  } = {},
): Promise<ConversationSyncResult> {
  const env = opts.env ?? process.env;
  const addr = env.ANTIGRAVITY_LS_ADDRESS?.trim() ?? "";
  const csrf = env.ANTIGRAVITY_CSRF_TOKEN?.trim() ?? "";
  const conversationId = (patch.conversationId ?? env.ANTIGRAVITY_CONVERSATION_ID ?? "").trim();

  if (!addr || !csrf) {
    return { ok: true, synced: false, reason: "ConversationService env not set" };
  }
  if (!isLoopbackLsAddress(addr)) {
    return { ok: false, synced: false, error: `Refused non-loopback ANTIGRAVITY_LS_ADDRESS: ${addr}` };
  }
  if (!conversationId) {
    return { ok: true, synced: false, reason: "No conversationId to sync" };
  }

  const annotations: Record<string, unknown> = {};
  if (patch.title !== undefined) annotations.title = patch.title.slice(0, 120);
  if (patch.tags !== undefined) {
    annotations.tags = [...new Set(patch.tags.map((t) => t.trim()).filter(Boolean))].slice(0, 12);
  }
  if (patch.pinned !== undefined) annotations.pinned = patch.pinned;
  if (patch.starred !== undefined) annotations.starred = patch.starred;
  if (patch.archived !== undefined) annotations.archived = patch.archived;

  if (Object.keys(annotations).length === 0) {
    return { ok: true, synced: false, conversationId, reason: "Empty annotation patch" };
  }

  const fetchImpl = opts.fetchFn ?? fetch;
  try {
    const res = await fetchImpl(
      `http://${addr}/product.v1.ConversationService/UpdateConversation`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Connect-Protocol-Version": "1",
          "x-antigravity-csrf-token": csrf,
        },
        body: JSON.stringify({ conversationId, annotations }),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 4000),
      },
    );
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      return {
        ok: false,
        synced: false,
        conversationId,
        error: `ConversationService HTTP ${res.status}: ${txt.slice(0, 200)}`,
      };
    }
    return { ok: true, synced: true, conversationId };
  } catch (err) {
    return {
      ok: false,
      synced: false,
      conversationId,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

// ---------------------------------------------------------------------------
// Zero-LLM-Call ACP `/usage` Output Parser (Pillar 3)
// ---------------------------------------------------------------------------

export interface ParsedAcpUsageReport {
  raw: string;
  contextUsedPct?: number;
  cumulativeInputTokens?: number;
  cumulativeOutputTokens?: number;
  cumulativeCachedTokens?: number;
  geminiRemainingPct?: number;
  thirdPartyRemainingPct?: number;
}

function parseFormattedCount(raw: string): number | undefined {
  const cleaned = raw.replace(/,/g, "").trim().toLowerCase();
  const m = cleaned.match(/^([\d.]+)\s*([kmb])?$/);
  if (!m) return undefined;
  const n = Number(m[1]);
  if (!Number.isFinite(n)) return undefined;
  const suffix = m[2];
  if (suffix === "k") return Math.round(n * 1_000);
  if (suffix === "m") return Math.round(n * 1_000_000);
  if (suffix === "b") return Math.round(n * 1_000_000_000);
  return Math.round(n);
}

/**
 * Parses text output from `agy acp`'s native zero-LLM-call `/usage` command
 * into structured token and pool quota metrics.
 */
export function parseAcpUsageReport(text: string): ParsedAcpUsageReport {
  const report: ParsedAcpUsageReport = { raw: text.trim() };
  const ctxMatch = text.match(/context(?:\s+window)?[^\d%]*(\d{1,3}(?:\.\d+)?)\s*%/i);
  if (ctxMatch) report.contextUsedPct = Number(ctxMatch[1]);

  const inMatch = text.match(/input(?:\s+tokens)?[:\s]+([\d.,]+[kmb]?)/i);
  if (inMatch) report.cumulativeInputTokens = parseFormattedCount(inMatch[1]!);

  const outMatch = text.match(/output(?:\s+tokens)?[:\s]+([\d.,]+[kmb]?)/i);
  if (outMatch) report.cumulativeOutputTokens = parseFormattedCount(outMatch[1]!);

  const cacheMatch = text.match(/cache(?:d)?(?:\s+read)?(?:\s+tokens)?[:\s]+([\d.,]+[kmb]?)/i);
  if (cacheMatch) report.cumulativeCachedTokens = parseFormattedCount(cacheMatch[1]!);

  const gemMatch = text.match(/gemini[^\n%]*?(\d{1,3})\s*%/i);
  if (gemMatch) report.geminiRemainingPct = Number(gemMatch[1]);

  const tpMatch = text.match(/(?:claude|gpt|third[- ]party)[^\n%]*?(\d{1,3})\s*%/i);
  if (tpMatch) report.thirdPartyRemainingPct = Number(tpMatch[1]);

  return report;
}
