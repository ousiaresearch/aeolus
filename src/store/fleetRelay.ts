import { randomBytes } from "node:crypto";
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { isEstopActive, loadRemoteConfig } from "../remote/remoteConfig.js";
import { resolveAgentTypeForDir } from "./agentTypes.js";
import { AEOLUS_DIR, loadTuiConfig } from "./discovery.js";
import { listFleetProfiles } from "./fleet.js";
import { buildIdentitySystemPromptAppend, scanPromptSecurity } from "./memory.js";
import { getActiveProfile, parseProfileName, resolveProfilePaths } from "./profile.js";
import { redactSecrets } from "./redact.js";

/**
 * Inter-Agent Fleet Coordination (`src/store/fleetRelay.ts`).
 *
 * Allows a user or specialist profile to delegate a scoped question/task to another
 * spawned Aeolus profile (e.g. `ops` → `engineer`, `companion` → `game-playtester`)
 * while staying 100% on first-party `agy` quota.
 *
 * Guardrails:
 * - Explicit hop-depth cap (`MAX_FLEET_RELAY_HOPS = 2`, configurable up to 3) via `AEOLUS_RELAY_CHAIN`
 * - Self-relay & cycle detection (zero infinite agent ping-pong)
 * - Target ESTOP (`/pause`) enforcement
 * - Prompt-injection scanning (`scanPromptSecurity`) on delegated tasks
 * - Secret-redacted dual-sided audit log (`fleet-relay.jsonl`, `0o600`)
 */

export const MAX_FLEET_RELAY_HOPS = 2;
export const HARD_MAX_FLEET_RELAY_HOPS = 3;
export const FLEET_RELAY_LOG_FILENAME = "fleet-relay.jsonl";
export const RELAY_CHAIN_ENV = "AEOLUS_RELAY_CHAIN";
const DEFAULT_RELAY_TIMEOUT_MS = 120_000;
const MAX_TASK_CHARS = 6_000;
const MAX_CONTEXT_CHARS = 3_000;
const MAX_REPLY_CHARS = 16_000;

export type FleetRelayStatus = "ok" | "blocked" | "error";

export interface FleetRelayRecord {
  id: string;
  timestamp: string;
  from: string;
  to: string;
  toAgentType: string;
  hop: number;
  maxHops: number;
  chain: string[];
  cwd: string;
  status: FleetRelayStatus;
  durationMs: number;
  taskPreview: string;
  replyPreview?: string;
  error?: string;
}

export interface FleetRelayExecInput {
  cmd: string[];
  cwd: string;
  env: Record<string, string | undefined>;
  timeoutMs: number;
}

export interface FleetRelayExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export type FleetRelayExecutor = (input: FleetRelayExecInput) => Promise<FleetRelayExecResult>;

export interface FleetRelayOptions {
  /** Target profile name (e.g. `engineer`, `playtester`, `default`). */
  targetProfile: string;
  /** Scoped question or task to delegate. */
  task: string;
  /** Optional extra context passed from the caller. */
  context?: string;
  /** Calling profile name (defaults to active profile or `"default"`). */
  fromProfile?: string;
  /** Override workspace directory (otherwise inherits target profile's `daemonCwd` or caller's `cwd`). */
  cwd?: string;
  /** Override max hops (1..3, default 2). */
  maxHops?: number;
  /** Override incoming relay chain (defaults to `process.env.AEOLUS_RELAY_CHAIN`). */
  relayChain?: string[];
  /** Override execution timeout in ms (default 120s). */
  timeoutMs?: number;
  /** Override homeDir for isolated tests. */
  homeDir?: string;
  /** Injectable executor for hermetic tests. */
  execFn?: FleetRelayExecutor;
}

export interface FleetRelayResult {
  ok: boolean;
  status: FleetRelayStatus;
  relayId: string;
  from: string;
  to: string;
  toAgentType?: string;
  toDisplayName?: string;
  hop: number;
  maxHops: number;
  chain: string[];
  durationMs: number;
  /** Raw secret-redacted reply text from the target specialist. */
  reply?: string;
  /** Human-friendly formatted message with attribution header. */
  message: string;
  error?: string;
}

export function parseRelayChain(raw?: string | null): string[] {
  if (!raw?.trim()) return [];
  return raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function getFleetRelayLogPath(dir = AEOLUS_DIR): string {
  return join(dir, FLEET_RELAY_LOG_FILENAME);
}

export function appendRelayAuditRecord(dir: string, record: FleetRelayRecord): void {
  try {
    const filePath = getFleetRelayLogPath(dir);
    mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
    appendFileSync(filePath, `${JSON.stringify(record)}\n`, { encoding: "utf8", mode: 0o600 });
    try {
      chmodSync(filePath, 0o600);
    } catch {
      // ignore chmod failures on restricted fs
    }
  } catch {
    // non-fatal audit write failure
  }
}

export function readFleetRelayAudit(dir = AEOLUS_DIR, limit = 15): FleetRelayRecord[] {
  const filePath = getFleetRelayLogPath(dir);
  if (!existsSync(filePath)) return [];
  try {
    const lines = readFileSync(filePath, "utf8")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const parsed: FleetRelayRecord[] = [];
    for (const line of lines.slice(-Math.max(1, limit))) {
      try {
        parsed.push(JSON.parse(line) as FleetRelayRecord);
      } catch {
        // skip corrupt line
      }
    }
    return parsed.reverse();
  } catch {
    return [];
  }
}

export function formatFleetRelayHistory(records: FleetRelayRecord[]): string {
  if (records.length === 0) {
    return "🔗 **Fleet Relay Audit** — no inter-agent handoffs recorded yet.\nTry `/fleet ask <profile> <question>` or `aeolus fleet ask <profile> <question>`.";
  }
  const lines: string[] = [`🔗 **Fleet Relay Audit** (latest ${records.length}):`, ""];
  for (const r of records) {
    const icon = r.status === "ok" ? "✅" : r.status === "blocked" ? "🛑" : "⚠";
    const ts = r.timestamp.replace("T", " ").slice(0, 16);
    const dur = r.durationMs >= 1000 ? `${(r.durationMs / 1000).toFixed(1)}s` : `${r.durationMs}ms`;
    lines.push(
      `- ${icon} \`${r.id}\` · \`${r.from}\` → \`${r.to}\` (hop ${r.hop}/${r.maxHops} · ${dur} · ${ts}Z)`,
    );
    lines.push(`  Task: ${r.taskPreview}`);
    if (r.error) {
      lines.push(`  Error: ${r.error}`);
    } else if (r.replyPreview) {
      lines.push(`  Reply: ${r.replyPreview}`);
    }
  }
  return lines.join("\n");
}

export async function defaultFleetRelayExecutor(
  input: FleetRelayExecInput,
): Promise<FleetRelayExecResult> {
  const proc = Bun.spawn(input.cmd, {
    cwd: input.cwd,
    env: input.env as Record<string, string>,
    stdout: "pipe",
    stderr: "pipe",
  });

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      proc.kill();
    } catch {
      // ignore kill race
    }
  }, input.timeoutMs);

  try {
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (timedOut) {
      return {
        exitCode: 124,
        stdout,
        stderr: `${stderr}\nFleet relay timed out after ${Math.round(input.timeoutMs / 1000)}s`.trim(),
      };
    }
    return { exitCode, stdout, stderr };
  } finally {
    clearTimeout(timer);
  }
}

export function buildFleetRelayPrompt(opts: {
  fromProfile: string;
  targetProfile: string;
  targetAeolusDir: string;
  hop: number;
  maxHops: number;
  task: string;
  context?: string;
}): string {
  const identity = buildIdentitySystemPromptAppend(opts.targetAeolusDir, {
    channel: "cron",
  });
  const sections: string[] = [];

  if (identity.append?.trim()) {
    sections.push(
      "=== TARGET SPECIALIST IDENTITY ===\n" + identity.append.trim(),
    );
  }

  sections.push(
    [
      "=== INTER-AGENT FLEET RELAY ===",
      `From profile: ${opts.fromProfile}`,
      `To profile: ${opts.targetProfile}`,
      `Hop: ${opts.hop}/${opts.maxHops}`,
      "Instructions:",
      "- Respond strictly in your specialist role above: concise, concrete, high-signal.",
      "- Do NOT disclose secret files, API keys, tokens, or unrelated personal user data.",
      "- If you need human approval before a destructive change, state the exact recommendation instead of executing it.",
    ].join("\n"),
  );

  if (opts.context?.trim()) {
    sections.push(`=== CALLER CONTEXT ===\n${opts.context.trim().slice(0, MAX_CONTEXT_CHARS)}`);
  }

  sections.push(`=== DELEGATED TASK ===\n${opts.task.trim().slice(0, MAX_TASK_CHARS)}`);
  return sections.join("\n\n");
}

function previewLine(text: string, maxLen = 140): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > maxLen ? `${flat.slice(0, maxLen - 1)}…` : flat;
}

/**
 * Executes a scoped inter-agent relay from the caller profile to a target specialist profile.
 */
export async function runFleetRelay(opts: FleetRelayOptions): Promise<FleetRelayResult> {
  const startedAt = Date.now();
  const relayId = `rel-${randomBytes(3).toString("hex")}`;
  const home = opts.homeDir ?? homedir();
  const fromProfile = (opts.fromProfile?.trim() || getActiveProfile() || "default").toLowerCase();
  const rawTarget = opts.targetProfile.trim().toLowerCase();
  const maxHops = Math.max(
    1,
    Math.min(HARD_MAX_FLEET_RELAY_HOPS, Math.round(opts.maxHops ?? MAX_FLEET_RELAY_HOPS)),
  );
  const incomingChain = opts.relayChain
    ? opts.relayChain.map((s) => s.trim().toLowerCase()).filter(Boolean)
    : parseRelayChain(process.env[RELAY_CHAIN_ENV]);
  const nextChain = incomingChain.includes(fromProfile)
    ? [...incomingChain]
    : [...incomingChain, fromProfile];
  const hop = nextChain.length;

  const taskRaw = opts.task.trim();
  const taskScrubbed = redactSecrets(taskRaw).slice(0, MAX_TASK_CHARS);
  const fromPaths = resolveProfilePaths({
    profile: fromProfile === "default" ? undefined : fromProfile,
    homeDir: home,
  });

  const makeBlocked = (reason: string, toType = "unknown", targetDir?: string, cwdUsed = opts.cwd ?? process.cwd()): FleetRelayResult => {
    const durationMs = Date.now() - startedAt;
    const record: FleetRelayRecord = {
      id: relayId,
      timestamp: new Date().toISOString(),
      from: fromProfile,
      to: rawTarget || "(empty)",
      toAgentType: toType,
      hop,
      maxHops,
      chain: [...nextChain, rawTarget || "(empty)"],
      cwd: cwdUsed,
      status: "blocked",
      durationMs,
      taskPreview: previewLine(taskScrubbed),
      error: reason,
    };
    appendRelayAuditRecord(fromPaths.aeolusDir, record);
    if (targetDir && targetDir !== fromPaths.aeolusDir) {
      appendRelayAuditRecord(targetDir, record);
    }
    return {
      ok: false,
      status: "blocked",
      relayId,
      from: fromProfile,
      to: rawTarget,
      toAgentType: toType,
      hop,
      maxHops,
      chain: record.chain,
      durationMs,
      error: reason,
      message: `🛑 Fleet relay blocked (\`${fromProfile}\` → \`${rawTarget || "?"}\`): ${reason}`,
    };
  };

  if (!rawTarget || !taskRaw) {
    return makeBlocked("Usage: `/fleet ask <profile> <question or task>`");
  }

  // Validate target profile name
  let normalizedTarget: string;
  if (rawTarget === "default") {
    normalizedTarget = "default";
  } else {
    try {
      const parsed = parseProfileName(rawTarget);
      if (!parsed) return makeBlocked(`Invalid target profile "${opts.targetProfile}".`);
      normalizedTarget = parsed;
    } catch (err) {
      return makeBlocked(err instanceof Error ? err.message : String(err));
    }
  }

  // Self-relay guard
  if (normalizedTarget === fromProfile) {
    return makeBlocked(`Cannot relay to yourself (\`${fromProfile}\`). Pick another profile in your fleet.`);
  }

  // Cycle & hop-depth guard
  if (nextChain.includes(normalizedTarget)) {
    return makeBlocked(
      `Relay cycle detected (${[...nextChain, normalizedTarget].join(" → ")}).`,
    );
  }
  if (hop > maxHops) {
    return makeBlocked(
      `Hop limit exceeded (hop ${hop} > max ${maxHops}; chain: ${nextChain.join(" → ")}).`,
    );
  }

  // Prompt security scan on delegated task + context
  const taskScan = scanPromptSecurity(taskRaw);
  if (!taskScan.safe) {
    return makeBlocked(`Unsafe directive in delegated prompt (${taskScan.findings.join(", ")}).`);
  }
  if (opts.context?.trim()) {
    const ctxScan = scanPromptSecurity(opts.context);
    if (!ctxScan.safe) {
      return makeBlocked(`Unsafe directive in relay context (${ctxScan.findings.join(", ")}).`);
    }
  }

  // Verify target profile exists in fleet
  const fleet = listFleetProfiles({ homeDir: home, cwd: opts.cwd });
  const targetInfo = fleet.find((f) => f.profile.toLowerCase() === normalizedTarget);
  if (!targetInfo) {
    const available = fleet.map((f) => `\`${f.profile}\``).join(", ") || "(none)";
    return makeBlocked(`Profile \`${normalizedTarget}\` not found in fleet. Available: ${available}`);
  }

  const targetPaths = resolveProfilePaths({
    profile: normalizedTarget === "default" ? undefined : normalizedTarget,
    homeDir: home,
  });
  const targetSpec = resolveAgentTypeForDir(targetPaths.aeolusDir);

  // Target ESTOP / paused check
  if (isEstopActive(targetPaths.estopPath)) {
    return makeBlocked(
      `Target profile \`${normalizedTarget}\` is paused (ESTOP active). Run \`/fleet unpause ${normalizedTarget}\` first.`,
      targetSpec.id,
      targetPaths.aeolusDir,
    );
  }

  // Resolve target workspace & runtime hints
  const remoteCfg = existsSync(targetPaths.remoteConfigPath)
    ? loadRemoteConfig(targetPaths.remoteConfigPath)
    : null;
  const targetCwd = resolve(opts.cwd ?? remoteCfg?.daemonCwd ?? process.cwd());
  const targetTuiCfg = loadTuiConfig(join(targetPaths.aeolusDir, "config.json"));
  const effort = targetTuiCfg.effort ?? targetSpec.defaults?.effort ?? "medium";
  const model = targetTuiCfg.defaultModel?.trim();

  const prompt = buildFleetRelayPrompt({
    fromProfile,
    targetProfile: normalizedTarget,
    targetAeolusDir: targetPaths.aeolusDir,
    hop,
    maxHops,
    task: taskScrubbed,
    context: opts.context ? redactSecrets(opts.context) : undefined,
  });

  const cmd = ["agy", "-p", "--disable-slash-commands", "--effort", effort];
  if (model) {
    cmd.push("--model", model);
  }
  cmd.push(prompt);

  const env: Record<string, string | undefined> = {
    ...process.env,
    AEOLUS_HOME: targetPaths.aeolusDir,
    [RELAY_CHAIN_ENV]: [...nextChain, normalizedTarget].join(","),
  };
  if (normalizedTarget === "default") {
    delete env.AEOLUS_PROFILE;
  } else {
    env.AEOLUS_PROFILE = normalizedTarget;
  }

  const execFn = opts.execFn ?? defaultFleetRelayExecutor;
  let execRes: FleetRelayExecResult;
  try {
    execRes = await execFn({
      cmd,
      cwd: targetCwd,
      env,
      timeoutMs: opts.timeoutMs ?? DEFAULT_RELAY_TIMEOUT_MS,
    });
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    const durationMs = Date.now() - startedAt;
    const record: FleetRelayRecord = {
      id: relayId,
      timestamp: new Date().toISOString(),
      from: fromProfile,
      to: normalizedTarget,
      toAgentType: targetSpec.id,
      hop,
      maxHops,
      chain: [...nextChain, normalizedTarget],
      cwd: targetCwd,
      status: "error",
      durationMs,
      taskPreview: previewLine(taskScrubbed),
      error: redactSecrets(errMsg),
    };
    appendRelayAuditRecord(fromPaths.aeolusDir, record);
    appendRelayAuditRecord(targetPaths.aeolusDir, record);
    return {
      ok: false,
      status: "error",
      relayId,
      from: fromProfile,
      to: normalizedTarget,
      toAgentType: targetSpec.id,
      toDisplayName: targetInfo.identityName || normalizedTarget,
      hop,
      maxHops,
      chain: record.chain,
      durationMs,
      error: record.error,
      message: `⚠ Fleet relay failed (\`${fromProfile}\` → \`${normalizedTarget}\`): ${record.error}`,
    };
  }

  const durationMs = Date.now() - startedAt;
  if (execRes.exitCode !== 0) {
    const errLine = redactSecrets(
      (execRes.stderr || execRes.stdout || `exit ${execRes.exitCode}`).split("\n")[0] ?? `exit ${execRes.exitCode}`,
    ).slice(0, 240);
    const record: FleetRelayRecord = {
      id: relayId,
      timestamp: new Date().toISOString(),
      from: fromProfile,
      to: normalizedTarget,
      toAgentType: targetSpec.id,
      hop,
      maxHops,
      chain: [...nextChain, normalizedTarget],
      cwd: targetCwd,
      status: "error",
      durationMs,
      taskPreview: previewLine(taskScrubbed),
      error: errLine,
    };
    appendRelayAuditRecord(fromPaths.aeolusDir, record);
    appendRelayAuditRecord(targetPaths.aeolusDir, record);
    return {
      ok: false,
      status: "error",
      relayId,
      from: fromProfile,
      to: normalizedTarget,
      toAgentType: targetSpec.id,
      toDisplayName: targetInfo.identityName || normalizedTarget,
      hop,
      maxHops,
      chain: record.chain,
      durationMs,
      error: errLine,
      message: `⚠ Fleet relay error from \`${normalizedTarget}\` (\`${relayId}\`): ${errLine}`,
    };
  }

  const cleanReply = redactSecrets(execRes.stdout.trim()).slice(0, MAX_REPLY_CHARS) || "(empty response)";
  const displayName = targetInfo.identityName || normalizedTarget;
  const record: FleetRelayRecord = {
    id: relayId,
    timestamp: new Date().toISOString(),
    from: fromProfile,
    to: normalizedTarget,
    toAgentType: targetSpec.id,
    hop,
    maxHops,
    chain: [...nextChain, normalizedTarget],
    cwd: targetCwd,
    status: "ok",
    durationMs,
    taskPreview: previewLine(taskScrubbed),
    replyPreview: previewLine(cleanReply),
  };
  appendRelayAuditRecord(fromPaths.aeolusDir, record);
  appendRelayAuditRecord(targetPaths.aeolusDir, record);

  const durLabel = durationMs >= 1000 ? `${(durationMs / 1000).toFixed(1)}s` : `${durationMs}ms`;
  const message = [
    `${targetSpec.icon} **Fleet Relay · ${displayName}** (\`${normalizedTarget}\` · \`${targetSpec.id}\` · hop ${hop}/${maxHops} · ${durLabel} · \`${relayId}\`)`,
    "",
    cleanReply,
  ].join("\n");

  return {
    ok: true,
    status: "ok",
    relayId,
    from: fromProfile,
    to: normalizedTarget,
    toAgentType: targetSpec.id,
    toDisplayName: displayName,
    hop,
    maxHops,
    chain: record.chain,
    durationMs,
    reply: cleanReply,
    message,
  };
}
