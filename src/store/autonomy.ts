import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { ESTOP_PATH, isEstopActive, isProcessAlive, readEstopReason } from "../remote/remoteConfig.js";
import { saveJsonAtomic } from "../setup/configBackup.js";
import { AEOLUS_DIR } from "./discovery.js";
import { runVerifySuite, type VerifyRunReport } from "./verify.js";

export const GOALS_STATE_PATH = join(AEOLUS_DIR, "goals.json");
export const LOOP_SENTINEL = "LOOP_COMPLETE";

export type GoalStatus =
  | "active"
  | "waiting_pid"
  | "verifying"
  | "achieved"
  | "paused_estop"
  | "aborted";

export interface FrozenFileSnapshot {
  path: string;
  sha256: string;
  sizeBytes: number;
  missing?: boolean;
}

export interface GoalFreezeCheckResult {
  ok: boolean;
  checkedCount: number;
  tampered: Array<{
    path: string;
    reason: "modified" | "deleted" | "unreadable";
    expectedSha256: string;
    actualSha256?: string;
  }>;
}

export interface GoalGateResult {
  checkedAt: string;
  ok: boolean;
  freezeCheck: GoalFreezeCheckResult;
  verifyReport: VerifyRunReport | null;
  waitPidAlive: boolean;
  estopActive: boolean;
  summary: string;
}

export interface GoalContract {
  id: string;
  objective: string;
  cwd: string;
  status: GoalStatus;
  iterations: number;
  maxIterations: number;
  verifyCmd?: string;
  frozenFiles: FrozenFileSnapshot[];
  waitPid?: number;
  lastGateResult: GoalGateResult | null;
  startedAt: string;
  updatedAt: string;
}

export interface ParsedGoalArgs {
  subcommand: "start" | "status" | "verify" | "stop" | "clear";
  objective: string;
  freezePaths: string[];
  verifyCmd?: string;
  waitPid?: number;
  maxIterations: number;
}

export type LoopStatus = "running" | "waiting" | "paused_estop" | "completed" | "stopped";

export interface LoopState {
  id: string;
  prompt: string;
  status: LoopStatus;
  tick: number;
  maxTicks: number;
  baseDelayMs: number;
  maxDelayMs: number;
  backoffFactor: number;
  consecutiveNoProgress: number;
  sentinel: string;
  nextTickAt: number | null;
  lastTickAt: number | null;
  lastOutcome: string;
  /** SHA-256 progress fingerprint from the previous tick (reply + tools + workspace diff) to drive real backoff. */
  lastProgressFingerprint?: string;
  startedAt: string;
}

export interface ParsedLoopArgs {
  subcommand: "start" | "status" | "stop" | "pause" | "resume";
  prompt: string;
  maxTicks: number;
  baseDelayMs: number;
  maxDelayMs: number;
  backoffFactor: number;
  sentinel: string;
}

// ── SHA-256 Anti-Cheat Freeze Gates ─────────────────────────────────────────

export function hashFileSha256(absPath: string): { sha256: string; sizeBytes: number } {
  const buf = readFileSync(absPath);
  const sha256 = createHash("sha256").update(buf).digest("hex");
  return { sha256, sizeBytes: buf.byteLength };
}

export function snapshotFrozenFiles(cwd: string, paths: string[]): FrozenFileSnapshot[] {
  const root = resolve(cwd);
  const snapshots: FrozenFileSnapshot[] = [];
  const seen = new Set<string>();

  for (const raw of paths) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const abs = isAbsolute(trimmed) ? resolve(trimmed) : resolve(root, trimmed);
    if (seen.has(abs)) continue;
    seen.add(abs);

    if (!existsSync(abs)) {
      snapshots.push({
        path: abs,
        sha256: "",
        sizeBytes: 0,
        missing: true,
      });
      continue;
    }

    const st = statSync(abs);
    if (!st.isFile()) {
      throw new Error(`--freeze target is not a regular file: ${trimmed}`);
    }
    const { sha256, sizeBytes } = hashFileSha256(abs);
    snapshots.push({ path: abs, sha256, sizeBytes });
  }

  return snapshots;
}

export function verifyFrozenFiles(snapshots: FrozenFileSnapshot[]): GoalFreezeCheckResult {
  const tampered: GoalFreezeCheckResult["tampered"] = [];

  for (const snap of snapshots) {
    if (snap.missing) {
      // Frozen as missing: must still be missing
      if (existsSync(snap.path)) {
        let actualSha256: string | undefined;
        try {
          actualSha256 = hashFileSha256(snap.path).sha256;
        } catch {
          // ignore
        }
        tampered.push({
          path: snap.path,
          reason: "modified",
          expectedSha256: "(absent)",
          actualSha256,
        });
      }
      continue;
    }

    if (!existsSync(snap.path)) {
      tampered.push({
        path: snap.path,
        reason: "deleted",
        expectedSha256: snap.sha256,
      });
      continue;
    }

    try {
      const current = hashFileSha256(snap.path);
      if (current.sha256 !== snap.sha256) {
        tampered.push({
          path: snap.path,
          reason: "modified",
          expectedSha256: snap.sha256,
          actualSha256: current.sha256,
        });
      }
    } catch {
      tampered.push({
        path: snap.path,
        reason: "unreadable",
        expectedSha256: snap.sha256,
      });
    }
  }

  return {
    ok: tampered.length === 0,
    checkedCount: snapshots.length,
    tampered,
  };
}

// ── Shell-Style Tokenizer & Arg Parsers ─────────────────────────────────────

function splitShellArgs(input: string): string[] {
  const tokens: string[] = [];
  let cur = "";
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else if (ch === "\\" && quote === '"' && i + 1 < input.length) {
        cur += input[i + 1];
        i += 1;
      } else {
        cur += ch;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur.length > 0) {
        tokens.push(cur);
        cur = "";
      }
    } else {
      cur += ch;
    }
  }

  if (cur.length > 0) tokens.push(cur);
  return tokens;
}

export function parseGoalArgs(rawArg: string): ParsedGoalArgs {
  const trimmed = rawArg.trim();
  if (!trimmed || trimmed === "status") {
    return { subcommand: "status", objective: "", freezePaths: [], maxIterations: 8 };
  }
  if (trimmed === "verify" || trimmed === "check") {
    return { subcommand: "verify", objective: "", freezePaths: [], maxIterations: 8 };
  }
  if (trimmed === "stop" || trimmed === "abort" || trimmed === "cancel") {
    return { subcommand: "stop", objective: "", freezePaths: [], maxIterations: 8 };
  }
  if (trimmed === "clear" || trimmed === "reset") {
    return { subcommand: "clear", objective: "", freezePaths: [], maxIterations: 8 };
  }

  const tokens = splitShellArgs(trimmed);
  const freezePaths: string[] = [];
  let verifyCmd: string | undefined;
  let waitPid: number | undefined;
  let maxIterations = 8;
  const objectiveParts: string[] = [];

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]!;
    if (tok === "--freeze" || tok === "-f") {
      const next = tokens[i + 1];
      if (next && !next.startsWith("-")) {
        for (const piece of next.split(",")) {
          if (piece.trim()) freezePaths.push(piece.trim());
        }
        i += 1;
      }
    } else if (tok.startsWith("--freeze=")) {
      const val = tok.slice("--freeze=".length);
      for (const piece of val.split(",")) {
        if (piece.trim()) freezePaths.push(piece.trim());
      }
    } else if (tok === "--verify" || tok === "-v") {
      const next = tokens[i + 1];
      if (next) {
        verifyCmd = next;
        i += 1;
      }
    } else if (tok.startsWith("--verify=")) {
      verifyCmd = tok.slice("--verify=".length);
    } else if (tok === "--wait-pid" || tok === "--pid") {
      const next = tokens[i + 1];
      const parsed = next ? Number.parseInt(next, 10) : Number.NaN;
      if (Number.isInteger(parsed) && parsed > 0) {
        waitPid = parsed;
        i += 1;
      }
    } else if (tok.startsWith("--wait-pid=")) {
      const parsed = Number.parseInt(tok.slice("--wait-pid=".length), 10);
      if (Number.isInteger(parsed) && parsed > 0) waitPid = parsed;
    } else if (tok === "--max" || tok === "--max-iterations") {
      const next = tokens[i + 1];
      const parsed = next ? Number.parseInt(next, 10) : Number.NaN;
      if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 100) {
        maxIterations = parsed;
        i += 1;
      }
    } else if (tok.startsWith("--max=")) {
      const parsed = Number.parseInt(tok.slice("--max=".length), 10);
      if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 100) maxIterations = parsed;
    } else {
      objectiveParts.push(tok);
    }
  }

  return {
    subcommand: "start",
    objective: objectiveParts.join(" ").trim(),
    freezePaths,
    verifyCmd,
    waitPid,
    maxIterations,
  };
}

export function createGoalContract(
  cwd: string,
  parsed: ParsedGoalArgs,
  pidAliveCheck: (pid: number) => boolean = isProcessAlive,
): GoalContract {
  const now = new Date().toISOString();
  const frozenFiles = snapshotFrozenFiles(cwd, parsed.freezePaths);
  const waitingPid = parsed.waitPid !== undefined && pidAliveCheck(parsed.waitPid);

  return {
    id: `goal_${randomUUID().slice(0, 8)}`,
    objective: parsed.objective,
    cwd: resolve(cwd),
    status: waitingPid ? "waiting_pid" : "active",
    iterations: 0,
    maxIterations: parsed.maxIterations,
    verifyCmd: parsed.verifyCmd,
    frozenFiles,
    waitPid: parsed.waitPid,
    lastGateResult: null,
    startedAt: now,
    updatedAt: now,
  };
}

export function loadGoalContract(statePath = GOALS_STATE_PATH): GoalContract | null {
  if (!existsSync(statePath)) return null;
  try {
    const raw = JSON.parse(readFileSync(statePath, "utf8")) as GoalContract | null;
    if (!raw || typeof raw !== "object" || !raw.objective) return null;
    return raw;
  } catch {
    return null;
  }
}

export function saveGoalContract(
  goal: GoalContract | null,
  statePath = GOALS_STATE_PATH,
): void {
  mkdirSync(dirname(statePath), { recursive: true });
  saveJsonAtomic(statePath, goal);
}

export interface EvaluateGoalOptions {
  estopPath?: string;
  ledgerPath?: string;
  pidAliveCheck?: (pid: number) => boolean;
  verifyRunner?: (cwd: string, customCmd?: string, ledgerPath?: string) => Promise<VerifyRunReport>;
}

export async function evaluateGoalGates(
  goal: GoalContract,
  opts: EvaluateGoalOptions = {},
): Promise<{ goal: GoalContract; gate: GoalGateResult }> {
  const estopPath = opts.estopPath ?? ESTOP_PATH;
  const pidAliveCheck = opts.pidAliveCheck ?? isProcessAlive;
  const verifyRunner = opts.verifyRunner ?? runVerifySuite;
  const now = new Date().toISOString();

  const estopActive = isEstopActive(estopPath);
  const waitPidAlive = goal.waitPid !== undefined ? pidAliveCheck(goal.waitPid) : false;
  const freezeCheck = verifyFrozenFiles(goal.frozenFiles);

  if (estopActive) {
    const reason = readEstopReason(estopPath);
    const gate: GoalGateResult = {
      checkedAt: now,
      ok: false,
      freezeCheck,
      verifyReport: null,
      waitPidAlive,
      estopActive: true,
      summary: `Paused by ESTOP (${reason})`,
    };
    return {
      goal: { ...goal, status: "paused_estop", lastGateResult: gate, updatedAt: now },
      gate,
    };
  }

  if (waitPidAlive && goal.waitPid !== undefined) {
    const gate: GoalGateResult = {
      checkedAt: now,
      ok: false,
      freezeCheck,
      verifyReport: null,
      waitPidAlive: true,
      estopActive: false,
      summary: `Waiting on PID ${goal.waitPid} to exit before advancing`,
    };
    return {
      goal: { ...goal, status: "waiting_pid", lastGateResult: gate, updatedAt: now },
      gate,
    };
  }

  if (!freezeCheck.ok) {
    const names = freezeCheck.tampered
      .map((t) => `${relative(goal.cwd, t.path) || t.path} (${t.reason})`)
      .join(", ");
    const gate: GoalGateResult = {
      checkedAt: now,
      ok: false,
      freezeCheck,
      verifyReport: null,
      waitPidAlive: false,
      estopActive: false,
      summary: `ANTI-CHEAT FREEZE VIOLATION: ${names}`,
    };
    return {
      goal: { ...goal, status: "active", lastGateResult: gate, updatedAt: now },
      gate,
    };
  }

  const verifyReport = await verifyRunner(goal.cwd, goal.verifyCmd, opts.ledgerPath);
  const ok = verifyReport.ok && freezeCheck.ok;
  const failedSteps = verifyReport.steps.filter((s) => !s.ok).map((s) => s.name);
  const summary = ok
    ? `All gates passed (${verifyReport.steps.length} verify step(s), ${freezeCheck.checkedCount} frozen file(s) intact)`
    : `Verify gate failed: ${failedSteps.join(", ") || "command failed"}`;

  const gate: GoalGateResult = {
    checkedAt: now,
    ok,
    freezeCheck,
    verifyReport,
    waitPidAlive: false,
    estopActive: false,
    summary,
  };

  return {
    goal: {
      ...goal,
      status: ok ? "achieved" : "active",
      lastGateResult: gate,
      updatedAt: now,
    },
    gate,
  };
}

export function buildGoalPrompt(goal: GoalContract, gateFailureNote?: string): string {
  const lines = [
    `[STANDING GOAL CONTRACT: ${goal.id} | iteration ${goal.iterations + 1}/${goal.maxIterations}]`,
    `Objective: ${goal.objective}`,
  ];
  if (goal.frozenFiles.length > 0) {
    const frozenList = goal.frozenFiles
      .map((f) => `${relative(goal.cwd, f.path) || f.path} (sha256:${f.sha256.slice(0, 12)})`)
      .join(", ");
    lines.push(`FROZEN ANTI-CHEAT FILES (DO NOT MODIFY): ${frozenList}`);
  }
  if (goal.verifyCmd) {
    lines.push(`Verification Gate Command: ${goal.verifyCmd}`);
  }
  if (gateFailureNote) {
    lines.push(`Previous Gate Result: ${gateFailureNote}`);
    lines.push("Fix the failing gate(s) without modifying any frozen files, then verify.");
  } else {
    lines.push("Work autonomously toward the objective. Keep changes tight and verifiable.");
  }
  return lines.join("\n");
}

// ── Self-Paced Exponential Backoff /loop ────────────────────────────────────

function parseDurationMs(raw: string): number | null {
  const m = raw.trim().match(/^(\d+(?:\.\d+)?)(ms|s|m|h)?$/i);
  if (!m) return null;
  const val = Number.parseFloat(m[1]!);
  const unit = (m[2] ?? "s").toLowerCase();
  if (!Number.isFinite(val) || val <= 0) return null;
  if (unit === "ms") return Math.round(val);
  if (unit === "s") return Math.round(val * 1000);
  if (unit === "m") return Math.round(val * 60_000);
  if (unit === "h") return Math.round(val * 3_600_000);
  return null;
}

export function parseLoopArgs(rawArg: string): ParsedLoopArgs {
  const trimmed = rawArg.trim();
  const defaults: ParsedLoopArgs = {
    subcommand: "status",
    prompt: "",
    maxTicks: 10,
    baseDelayMs: 5_000,
    maxDelayMs: 300_000,
    backoffFactor: 2,
    sentinel: LOOP_SENTINEL,
  };

  if (!trimmed || trimmed === "status") return defaults;
  if (trimmed === "stop" || trimmed === "cancel") return { ...defaults, subcommand: "stop" };
  if (trimmed === "pause") return { ...defaults, subcommand: "pause" };
  if (trimmed === "resume") return { ...defaults, subcommand: "resume" };

  const tokens = splitShellArgs(trimmed);
  let maxTicks = defaults.maxTicks;
  let baseDelayMs = defaults.baseDelayMs;
  let maxDelayMs = defaults.maxDelayMs;
  let backoffFactor = defaults.backoffFactor;
  let sentinel = defaults.sentinel;
  const promptParts: string[] = [];

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]!;
    if (tok === "--max" || tok === "--max-ticks") {
      const parsed = Number.parseInt(tokens[i + 1] ?? "", 10);
      if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 500) {
        maxTicks = parsed;
        i += 1;
      }
    } else if (tok.startsWith("--max=")) {
      const parsed = Number.parseInt(tok.slice("--max=".length), 10);
      if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 500) maxTicks = parsed;
    } else if (tok === "--base" || tok === "--interval") {
      const ms = parseDurationMs(tokens[i + 1] ?? "");
      if (ms !== null) {
        baseDelayMs = Math.max(500, ms);
        i += 1;
      }
    } else if (tok.startsWith("--base=")) {
      const ms = parseDurationMs(tok.slice("--base=".length));
      if (ms !== null) baseDelayMs = Math.max(500, ms);
    } else if (tok === "--max-delay") {
      const ms = parseDurationMs(tokens[i + 1] ?? "");
      if (ms !== null) {
        maxDelayMs = Math.max(baseDelayMs, ms);
        i += 1;
      }
    } else if (tok.startsWith("--max-delay=")) {
      const ms = parseDurationMs(tok.slice("--max-delay=".length));
      if (ms !== null) maxDelayMs = Math.max(baseDelayMs, ms);
    } else if (tok === "--backoff") {
      const factor = Number.parseFloat(tokens[i + 1] ?? "");
      if (Number.isFinite(factor) && factor >= 1 && factor <= 5) {
        backoffFactor = factor;
        i += 1;
      }
    } else if (tok === "--sentinel") {
      const next = tokens[i + 1];
      if (next) {
        sentinel = next;
        i += 1;
      }
    } else {
      promptParts.push(tok);
    }
  }

  return {
    subcommand: "start",
    prompt: promptParts.join(" ").trim(),
    maxTicks,
    baseDelayMs,
    maxDelayMs: Math.max(baseDelayMs, maxDelayMs),
    backoffFactor,
    sentinel,
  };
}

export function createLoopState(parsed: ParsedLoopArgs): LoopState {
  return {
    id: `loop_${randomUUID().slice(0, 8)}`,
    prompt: parsed.prompt,
    status: "running",
    tick: 0,
    maxTicks: parsed.maxTicks,
    baseDelayMs: parsed.baseDelayMs,
    maxDelayMs: parsed.maxDelayMs,
    backoffFactor: parsed.backoffFactor,
    consecutiveNoProgress: 0,
    sentinel: parsed.sentinel,
    nextTickAt: null,
    lastTickAt: null,
    lastOutcome: "Initialized",
    startedAt: new Date().toISOString(),
  };
}

export function computeLoopBackoffMs(
  consecutiveNoProgress: number,
  baseDelayMs: number,
  maxDelayMs: number,
  backoffFactor = 2,
): number {
  const exponent = Math.max(0, consecutiveNoProgress);
  const raw = Math.round(baseDelayMs * Math.pow(backoffFactor, exponent));
  return Math.min(maxDelayMs, Math.max(baseDelayMs, raw));
}

export function containsLoopSentinel(text: string, sentinel = LOOP_SENTINEL): boolean {
  if (!text || !sentinel) return false;
  const escaped = sentinel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?:^|[\\s\`*_"'(\\[])(${escaped})(?:$|[\\s\`*_"'.)\\]!:;])`, "m");
  return re.test(text);
}

/**
 * Polls a `waiting_pid` standing goal to see if the external PID has exited (or ESTOP engaged).
 * Used by the 5s PID-liveness interval in `useAutonomy` so `--wait-pid` goals automatically launch!
 */
export function pollWaitingGoal(
  goal: GoalContract | null,
  options: {
    pidAliveCheck?: (pid: number) => boolean;
    estopPath?: string;
  } = {},
): { readyToLaunch: boolean; nextGoal: GoalContract | null; reason: string } {
  if (!goal || goal.status !== "waiting_pid") {
    return { readyToLaunch: false, nextGoal: goal, reason: "Goal is not waiting on a PID" };
  }
  const estopPath = options.estopPath ?? ESTOP_PATH;
  if (isEstopActive(estopPath)) {
    const paused: GoalContract = {
      ...goal,
      status: "paused_estop",
      updatedAt: new Date().toISOString(),
    };
    return {
      readyToLaunch: false,
      nextGoal: paused,
      reason: `ESTOP active (${readEstopReason(estopPath)})`,
    };
  }
  const pidAlive = options.pidAliveCheck ?? isProcessAlive;
  if (goal.waitPid && pidAlive(goal.waitPid)) {
    return {
      readyToLaunch: false,
      nextGoal: goal,
      reason: `PID ${goal.waitPid} still running`,
    };
  }
  const launched: GoalContract = {
    ...goal,
    status: "active",
    iterations: Math.max(1, goal.iterations + 1),
    updatedAt: new Date().toISOString(),
  };
  return {
    readyToLaunch: true,
    nextGoal: launched,
    reason: goal.waitPid ? `PID ${goal.waitPid} exited` : "Wait barrier cleared",
  };
}

/**
 * Computes a normalized SHA-256 fingerprint of a loop turn's assistant reply, tool calls,
 * and workspace diff so `advanceLoopAfterTurn` detects genuine progress instead of
 * unconditionally escalating backoff on every tick.
 */
export function computeLoopProgressFingerprint(
  assistantReply: string,
  toolSummaries: readonly string[] = [],
  gitStatusSummary = "",
): string {
  const normalizedReply = assistantReply
    .replace(/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?\b/g, "<ts>")
    .replace(/\b\d+(?:\.\d+)?\s*(?:ms|s)\b/gi, "<dur>")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  const payload = JSON.stringify({
    reply: normalizedReply,
    tools: toolSummaries,
    git: gitStatusSummary.trim(),
  });
  return createHash("sha256").update(payload).digest("hex").slice(0, 16);
}

/** Fast non-throwing workspace diff snapshot (`git status --porcelain`) for loop progress detection. */
export function readWorkspaceDiffFingerprint(cwd: string): string {
  try {
    const proc = Bun.spawnSync(["git", "status", "--porcelain"], {
      cwd,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
    });
    if (proc.exitCode === 0) {
      return proc.stdout.toString("utf8").trim().slice(0, 4000);
    }
  } catch {
    // non-git workspace
  }
  return "";
}

export function advanceLoopAfterTurn(
  loop: LoopState,
  assistantReply: string,
  options: {
    nowMs?: number;
    estopPath?: string;
    hadProgress?: boolean;
    progressFingerprint?: string;
  } = {},
): { nextState: LoopState; delayMs: number | null; reason: string } {
  const nowMs = options.nowMs ?? Date.now();
  const estopPath = options.estopPath ?? ESTOP_PATH;

  if (isEstopActive(estopPath)) {
    const reason = `ESTOP active (${readEstopReason(estopPath)})`;
    return {
      nextState: {
        ...loop,
        status: "paused_estop",
        nextTickAt: null,
        lastTickAt: nowMs,
        lastOutcome: reason,
      },
      delayMs: null,
      reason,
    };
  }

  if (containsLoopSentinel(assistantReply, loop.sentinel)) {
    const reason = `Sentinel ${loop.sentinel} detected`;
    return {
      nextState: {
        ...loop,
        status: "completed",
        nextTickAt: null,
        lastTickAt: nowMs,
        lastOutcome: reason,
      },
      delayMs: null,
      reason,
    };
  }

  if (loop.tick >= loop.maxTicks) {
    const reason = `Reached max ticks (${loop.maxTicks})`;
    return {
      nextState: {
        ...loop,
        status: "completed",
        nextTickAt: null,
        lastTickAt: nowMs,
        lastOutcome: reason,
      },
      delayMs: null,
      reason,
    };
  }

  let effectiveHadProgress: boolean;
  if (options.hadProgress !== undefined) {
    effectiveHadProgress = options.hadProgress;
  } else if (options.progressFingerprint !== undefined) {
    if (loop.lastProgressFingerprint === undefined) {
      // First tick counts as progress if the model produced a non-empty reply or tool/workspace activity
      effectiveHadProgress = assistantReply.trim().length > 0;
    } else {
      effectiveHadProgress = options.progressFingerprint !== loop.lastProgressFingerprint;
    }
  } else {
    effectiveHadProgress = false;
  }

  const nextNoProgress = effectiveHadProgress ? 0 : loop.consecutiveNoProgress + 1;
  const delayMs = computeLoopBackoffMs(
    nextNoProgress,
    loop.baseDelayMs,
    loop.maxDelayMs,
    loop.backoffFactor,
  );

  const progressTag = effectiveHadProgress ? "progress" : `no-change ×${nextNoProgress}`;
  const reason = `Next tick ${loop.tick + 1}/${loop.maxTicks} in ${Math.round(delayMs / 1000)}s (${progressTag})`;
  return {
    nextState: {
      ...loop,
      status: "waiting",
      consecutiveNoProgress: nextNoProgress,
      lastTickAt: nowMs,
      nextTickAt: nowMs + delayMs,
      lastOutcome: reason,
      lastProgressFingerprint: options.progressFingerprint ?? loop.lastProgressFingerprint,
    },
    delayMs,
    reason,
  };
}

export function buildLoopTickPrompt(loop: LoopState): string {
  const nextTick = loop.tick + 1;
  return [
    `[AUTONOMOUS LOOP ${loop.id} | tick ${nextTick}/${loop.maxTicks}]`,
    loop.prompt,
    `When the objective is fully satisfied and verified, emit \`${loop.sentinel}\` on its own line to halt the loop.`,
  ].join("\n");
}
