import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import type { AcpContextUsage, AcpPlanEntry } from "../acp/types.js";
import type { ChatMessage } from "./appStore.js";
import { ESTOP_PATH, isEstopActive, readEstopReason } from "../remote/remoteConfig.js";
import { saveJsonAtomic } from "../setup/configBackup.js";
import { defaultCommandRunner, type CommandRunner } from "../setup/preflight.js";
import { AEOLUS_DIR, loadTuiConfig } from "./discovery.js";
import { classifyModelPoolStrict, fetchFirstPartyQuota, resolveAuxiliaryModel, type FirstPartyQuotaSnapshot } from "./quota.js";
import { abortAdmissionLease, admitBackgroundWork, settleAdmissionLease, type AdmissionLease } from "./admission.js";
import { getActiveProfile } from "./profile.js";
import { getQuotaAutopilotPath, loadQuotaAutopilotConfig } from "./quotaAutopilot.js";
import { redactSecrets } from "./redact.js";
import { loadReserveRollout } from "./reserveRollout.js";
import { getEffectiveReserveBps, getEffectiveWeeklyBudgetBps, loadReservationPolicy } from "./reservations.js";
import {
  computeScheduleSlotUtc,
  RUN_LEDGER_FILENAME,
  withRunLedger,
} from "./runLedger.js";
import { getScheduleRoutineRevision, isBriefingSchedule, isValidCronExpression, matchesCronExpression, type ScheduledAutomation } from "./scheduleSpec.js";

export { getScheduleRoutineRevision, isValidCronExpression, matchesCronExpression, type ScheduledAutomation } from "./scheduleSpec.js";

export const SCHEDULES_FILE_PATH = join(AEOLUS_DIR, "schedules.json");
export const KANBAN_DB_PATH = join(AEOLUS_DIR, "kanban.db");

// ── Concurrent Workspace Tabs (agy acp --process-per-session) ───────────────

export interface WorkspaceTabSnapshot {
  id: string;
  label: string;
  cwd: string;
  sessionId: string | null;
  sessionTitle: string;
  currentModelId: string;
  currentModeId: string;
  messages: ChatMessage[];
  plan: AcpPlanEntry[];
  contextUsage: AcpContextUsage;
  createdAt: number;
}

export function createWorkspaceTabSnapshot(opts: {
  cwd: string;
  sessionId: string | null;
  sessionTitle?: string;
  currentModelId: string;
  currentModeId: string;
  messages?: ChatMessage[];
  plan?: AcpPlanEntry[];
  contextUsage?: AcpContextUsage;
}): WorkspaceTabSnapshot {
  const absCwd = resolve(opts.cwd);
  return {
    id: `wt_${randomUUID().slice(0, 6)}`,
    label: basename(absCwd) || absCwd,
    cwd: absCwd,
    sessionId: opts.sessionId,
    sessionTitle: opts.sessionTitle || basename(absCwd) || "Workspace",
    currentModelId: opts.currentModelId,
    currentModeId: opts.currentModeId,
    messages: opts.messages ?? [],
    plan: opts.plan ?? [],
    contextUsage: opts.contextUsage ?? {
      used: 0,
      size: 1_048_576,
    },
    createdAt: Date.now(),
  };
}

// ── Live Subagent / Ephemeral Fork Tracking & Stop Fan-Out Invariant ────────

export type SubagentKind = "btw" | "refine" | "review" | "goal" | "schedule" | "worker";
export type SubagentStatus = "running" | "completed" | "cancelled" | "failed";

export interface SubagentActivity {
  id: string;
  kind: SubagentKind;
  label: string;
  sessionId?: string;
  status: SubagentStatus;
  startedAt: number;
  finishedAt?: number;
  summary?: string;
}

export interface StopFanOutReport {
  cancelledSessions: number;
  cancelledSubagents: number;
  killedBgJobs: number;
  stoppedLoop: boolean;
  stoppedGoal: boolean;
}

export async function executeStopFanOut(handlers: {
  activeSessionIds: string[];
  cancelSession: (sid: string) => Promise<void> | void;
  runningSubagentIds: string[];
  markSubagentsCancelled: (ids: string[]) => void;
  stopBgJobs: () => number;
  stopLoop: () => boolean;
  stopGoal: () => boolean;
}): Promise<StopFanOutReport> {
  const stoppedLoop = handlers.stopLoop();
  const stoppedGoal = handlers.stopGoal();
  const killedBgJobs = handlers.stopBgJobs();

  const uniqueSids = [...new Set(handlers.activeSessionIds.filter(Boolean))];
  let cancelledSessions = 0;
  await Promise.allSettled(
    uniqueSids.map(async (sid) => {
      await handlers.cancelSession(sid);
      cancelledSessions += 1;
    }),
  );

  if (handlers.runningSubagentIds.length > 0) {
    handlers.markSubagentsCancelled(handlers.runningSubagentIds);
  }

  return {
    cancelledSessions,
    cancelledSubagents: handlers.runningSubagentIds.length,
    killedBgJobs,
    stoppedLoop,
    stoppedGoal,
  };
}

// ── Scheduled `agy -p` Automations ──────────────────────────────────────────

export type AutomationOutcomeTag =
  | "completed"
  | "failed"
  | "held_quota"
  | "skipped_estop"
  | "skipped_duplicate"
  | "skipped_paused"
  | "uncertain"
  | "stale_generation";

export interface AutomationRunResult {
  job: ScheduledAutomation;
  ok: boolean;
  skippedEstop?: boolean;
  skippedDuplicate?: boolean;
  uncertain?: boolean;
  outcome?: AutomationOutcomeTag;
  occurrenceKey?: string;
  generation?: number;
  voiceScript?: string;
  output: string;
}

/** True when a schedule is marked both enabled and paused (paused always wins). */
export function hasScheduleConflict(job: Pick<ScheduledAutomation, "enabled" | "paused">): boolean {
  return Boolean(job.enabled && job.paused);
}

export function loadSchedules(filePath = SCHEDULES_FILE_PATH): ScheduledAutomation[] {
  if (!existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8")) as unknown;
    return Array.isArray(parsed) ? (parsed as ScheduledAutomation[]) : [];
  } catch {
    return [];
  }
}

export function saveSchedules(
  schedules: ScheduledAutomation[],
  filePath = SCHEDULES_FILE_PATH,
): void {
  mkdirSync(dirname(filePath), { recursive: true });
  saveJsonAtomic(filePath, schedules);
}

export function addSchedule(
  opts: {
    name: string;
    cron: string;
    prompt: string;
    cwd: string;
    model?: string;
    effort?: ScheduledAutomation["effort"];
    enabled?: boolean;
  },
  filePath = SCHEDULES_FILE_PATH,
): ScheduledAutomation {
  if (!isValidCronExpression(opts.cron)) {
    throw new Error(`Invalid 5-field cron expression: "${opts.cron}"`);
  }
  const schedules = loadSchedules(filePath);
  const job: ScheduledAutomation = {
    id: `sched_${randomUUID().slice(0, 8)}`,
    name: opts.name.trim() || "Automation",
    cron: opts.cron.trim(),
    prompt: opts.prompt.trim(),
    cwd: resolve(opts.cwd),
    model: opts.model?.trim() || resolveAuxiliaryModel({ configuredModel: loadTuiConfig().auxiliaryModel }),
    effort: opts.effort ?? "low",
    enabled: opts.enabled ?? true,
    createdAt: new Date().toISOString(),
    lastRunAt: null,
    lastStatus: "idle",
    lastOutputPreview: "",
  };
  schedules.push(job);
  saveSchedules(schedules, filePath);
  return job;
}

export function removeSchedule(idOrName: string, filePath = SCHEDULES_FILE_PATH): boolean {
  const schedules = loadSchedules(filePath);
  const next = schedules.filter((s) => s.id !== idOrName && s.name !== idOrName);
  if (next.length === schedules.length) return false;
  saveSchedules(next, filePath);
  return true;
}

export function toggleSchedule(
  idOrName: string,
  filePath = SCHEDULES_FILE_PATH,
): ScheduledAutomation | null {
  const schedules = loadSchedules(filePath);
  let updated: ScheduledAutomation | null = null;
  const next = schedules.map((s) => {
    if (s.id === idOrName || s.name === idOrName) {
      updated = { ...s, enabled: !s.enabled };
      return updated;
    }
    return s;
  });
  if (updated) saveSchedules(next, filePath);
  return updated;
}

export function setSchedulePaused(
  idOrName: string,
  paused: boolean,
  filePath = SCHEDULES_FILE_PATH,
): ScheduledAutomation | null {
  const schedules = loadSchedules(filePath);
  let updated: ScheduledAutomation | null = null;
  const next = schedules.map((s) => {
    if (s.id === idOrName || s.name === idOrName) {
      updated = { ...s, paused };
      return updated;
    }
    return s;
  });
  if (updated) saveSchedules(next, filePath);
  return updated;
}

export function renameSchedule(
  idOrName: string,
  newName: string,
  filePath = SCHEDULES_FILE_PATH,
): ScheduledAutomation | null {
  const cleanName = newName.trim();
  if (!cleanName) return null;
  const schedules = loadSchedules(filePath);
  let updated: ScheduledAutomation | null = null;
  const next = schedules.map((s) => {
    if (s.id === idOrName || s.name === idOrName) {
      // Preserve stable job.id so scheduled slot identity survives renames
      updated = { ...s, name: cleanName };
      return updated;
    }
    return s;
  });
  if (updated) saveSchedules(next, filePath);
  return updated;
}

export function getDueSchedules(
  schedules: ScheduledAutomation[],
  now = new Date(),
): ScheduledAutomation[] {
  const minuteBucket = now.toISOString().slice(0, 16); // YYYY-MM-DDTHH:MM
  return schedules.filter((job) => {
    // Paused always beats enabled
    if (!job.enabled || job.paused === true) return false;
    if (!matchesCronExpression(job.cron, now)) return false;
    if (job.lastRunAt && job.lastRunAt.slice(0, 16) === minuteBucket) return false;
    return true;
  });
}

export type ScheduleCommandRunner = (
  cmd: string[],
  cwd?: string,
) => Promise<{ exitCode: number; stdout: string; stderr: string }>;

async function runCommandInCwd(
  cmd: string[],
  cwd?: string,
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  try {
    const proc = Bun.spawn(cmd, {
      cwd: cwd || process.cwd(),
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { exitCode, stdout, stderr };
  } catch (err) {
    return {
      exitCode: 127,
      stdout: "",
      stderr: err instanceof Error ? err.message : String(err),
    };
  }
}

export type ScheduleCustomExecutor = (
  job: ScheduledAutomation,
) => Promise<{ exitCode: number; stdout: string; stderr: string } | null>;

export interface ScheduleQuotaReader {
  before: () => Promise<FirstPartyQuotaSnapshot | null>;
  after: () => Promise<FirstPartyQuotaSnapshot | null>;
}

function scheduleQuotaIsConfigured(job: ScheduledAutomation, dir: string, scope: string | undefined, nowMs: number): boolean {
  const pool = classifyModelPoolStrict(job.model);
  const pools = pool === "unknown" ? ["gemini", "third_party"] as const : [pool];
  const policy = loadReservationPolicy(scope ? { scope, baseDir: dir } : { dir }, true);
  return Boolean(policy.unreadable) || pools.some((p) => getEffectiveReserveBps(policy, p, nowMs).some((target) => target > 0)
      || Number.isFinite(getEffectiveWeeklyBudgetBps(policy, p)))
    || loadReserveRollout(dir).stage !== "disabled"
    || (existsSync(getQuotaAutopilotPath(dir)) && loadQuotaAutopilotConfig(dir).enabled);
}

export interface ExistingRunClaim {
  occurrenceKey: string;
  generation: number;
  ledgerPath: string;
}

export async function runScheduledAutomation(
  job: ScheduledAutomation,
  options: {
    filePath?: string;
    ledgerPath?: string;
    estopPath?: string;
    runner?: ScheduleCommandRunner;
    customExecutor?: ScheduleCustomExecutor;
    quotaReader?: ScheduleQuotaReader;
    now?: Date;
    slotUtc?: string;
    requestId?: string;
    scope?: string;
    profile?: string;
    owner?: string;
    destination?: string;
    /** Pre-claimed ledger token for delegated executors so they consume the claim without re-claiming. */
    existingClaim?: ExistingRunClaim;
    claimerPid?: number;
    claimerId?: string;
    leaseMs?: number;
    isPidAlive?: (pid: number) => boolean;
    /** Optional Aeolus state dir for deterministic daily briefing execution (defaults to dirname(filePath)). */
    briefingDir?: string;
  } = {},
): Promise<AutomationRunResult> {
  const filePath = options.filePath ?? SCHEDULES_FILE_PATH;
  const ledgerPath =
    options.existingClaim?.ledgerPath ??
    options.ledgerPath ??
    join(dirname(filePath), RUN_LEDGER_FILENAME);
  const estopPath = options.estopPath ?? ESTOP_PATH;
  const runner = options.runner ?? runCommandInCwd;
  const now = options.now ?? new Date();
  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  const slotUtc = options.slotUtc ?? computeScheduleSlotUtc(now);
  const trackedAtClaim = loadSchedules(filePath).some((saved) => saved.id === job.id);
  const policyDir = options.briefingDir ?? dirname(filePath);
  const profile = options.profile ?? getActiveProfile() ?? "default";
  const routineRevision = getScheduleRoutineRevision(job);

  // Paused always beats enabled
  if (job.paused === true) {
    return {
      job,
      ok: false,
      outcome: "skipped_paused",
      output: "Skipped: schedule is paused",
    };
  }

  if (isEstopActive(estopPath)) {
    const reason = readEstopReason(estopPath);
    const updated: ScheduledAutomation = {
      ...job,
      lastRunAt: nowIso,
      lastStatus: "skipped_estop",
      lastOutputPreview: `Skipped due to ESTOP (${reason})`,
    };
    const currentJob = persistScheduleRunResult(updated, filePath) ?? updated;
    return {
      job: currentJob,
      ok: false,
      skippedEstop: true,
      outcome: "skipped_estop",
      output: updated.lastOutputPreview,
    };
  }

  // Atomic SQLite occurrence claim (or consume delegated claim without re-claiming)
  let occurrenceKey: string;
  let generation: number;
  if (options.existingClaim) {
    occurrenceKey = options.existingClaim.occurrenceKey;
    generation = options.existingClaim.generation;
  } else {
    const claimRes = withRunLedger(ledgerPath, (ledger) =>
      ledger.claimOccurrence({
        scope: options.scope ?? "default",
        profile,
        // Keep the old key on profile-local ledgers so upgrading or rolling back cannot replay a slot.
        keyProfile: options.profile ?? "default",
        routineId: job.id,
        routineRevision,
        slotUtc,
        requestId: options.requestId,
        owner: options.owner ?? "local",
        workspace: job.cwd,
        destination: options.destination,
        claimerPid: options.claimerPid,
        claimerId: options.claimerId,
        leaseMs: options.leaseMs,
        nowMs,
        isPidAlive: options.isPidAlive,
      }),
    );
    if (!claimRes.claimed) {
      const uncertain = claimRes.reason === "uncertain";
      return {
        job,
        ok: false,
        skippedDuplicate: true,
        uncertain,
        outcome: uncertain ? "uncertain" : "skipped_duplicate",
        occurrenceKey: claimRes.occurrence.occurrenceKey,
        generation: claimRes.generation,
        output: uncertain
          ? `Uncertain prior execution for slot ${slotUtc}; manual reconciliation required`
          : `Duplicate slot ${slotUtc} already claimed (${claimRes.occurrence.state})`,
      };
    }
    occurrenceKey = claimRes.occurrence.occurrenceKey;
    generation = claimRes.generation;
  }

  function finishUnstarted(outcome: "held_quota" | "skipped_paused" | "skipped_estop", reason: string): AutomationRunResult {
    const accepted = withRunLedger(ledgerPath, (ledger) => ledger.completeOccurrence(occurrenceKey, generation, {
      state: outcome === "skipped_paused" ? "cancelled" : outcome,
      outcomeTag: outcome,
      holdReason: reason,
      nowMs: options.now?.getTime() ?? Date.now(),
    })).accepted;
    return { job, ok: false, outcome: accepted ? outcome : "stale_generation", occurrenceKey, generation, output: reason };
  }

  const localBrief = isBriefingSchedule(job);
  const quotaReader = options.quotaReader ?? { before: fetchFirstPartyQuota, after: fetchFirstPartyQuota };
  // A custom executor may be billable, even for a schedule configured as a local briefing.
  const billable = !localBrief || Boolean(options.customExecutor);
  const needsQuota = () => billable && scheduleQuotaIsConfigured(job, policyDir, options.scope, options.now?.getTime() ?? Date.now());
  const preQuota = needsQuota() ? await Promise.resolve().then(() => quotaReader.before()).catch(() => null) : null;
  if (isEstopActive(estopPath)) return finishUnstarted("skipped_estop", "Skipped: ESTOP activated before dispatch.");
  const current = loadSchedules(filePath).find((saved) => saved.id === job.id);
  if ((trackedAtClaim && !current) || current?.paused || (job.enabled && current?.enabled === false)
      || (current && getScheduleRoutineRevision(current) !== routineRevision)) {
    return finishUnstarted("skipped_paused", "Skipped: schedule was paused, removed, or changed before dispatch.");
  }

  let quotaLease: AdmissionLease | undefined;
  if (needsQuota()) {
    try {
      const admission = admitBackgroundWork({
        runId: `schedule:${occurrenceKey}:${generation}`,
        routineId: job.id,
        routineRevision,
        entryPath: "schedule",
        dir: policyDir,
        capacityScope: options.scope,
        baseDir: options.scope ? policyDir : undefined,
        profileId: profile,
        modelId: job.model,
        effort: job.effort,
        quota: preQuota,
        nowMs: options.now?.getTime() ?? Date.now(),
      });
      if (!admission.allow) return finishUnstarted("held_quota", admission.reason);
      quotaLease = admission.lease;
    } catch (error) {
      console.warn(`[schedule] quota admission unavailable for ${job.id}: ${redactSecrets(error instanceof Error ? error.message : String(error))}`);
      return finishUnstarted("held_quota", "Held: quota admission could not be verified.");
    }
  }

  // Transition to 'dispatched' for exact generation before any side effect.
  const dispatched = withRunLedger(ledgerPath, (ledger) =>
    ledger.markDispatched(occurrenceKey, generation, options.now?.getTime() ?? Date.now()),
  );
  if (!dispatched) {
    if (quotaLease) abortAdmissionLease(quotaLease);
    return {
      job,
      ok: false,
      outcome: "stale_generation",
      occurrenceKey,
      generation,
      output: "Superseded claim generation before dispatch",
    };
  }

  let voiceScript: string | undefined;
  let res: { exitCode: number; stdout: string; stderr: string };
  const customRes = options.customExecutor ? await options.customExecutor(job) : null;
  if (customRes) {
    res = customRes;
  } else if (localBrief) {
    // Shared zero-model deterministic briefing executor across daemon, TUI, and direct CLI calls
    const briefingMod = await import("./briefing.js");
    const period = briefingMod.getBriefingSchedulePeriod(job);
    const dir = options.briefingDir ?? dirname(filePath);
    const briefing = await briefingMod.buildDailyBriefing({ dir, period, includeQuota: false });
    const formatted = briefingMod.formatDailyBriefing(briefing);
    if (briefingMod.isVoiceBriefingSchedule(job)) {
      voiceScript = briefingMod.formatDailyBriefingSpeechScript(briefing);
    }
    res = { exitCode: 0, stdout: formatted, stderr: "" };
  } else {
    res = await runner(
      [
        "agy",
        "-p",
        job.prompt,
        "--model",
        job.model,
        "--effort",
        job.effort,
        "--disable-slash-commands",
      ],
      job.cwd,
    );
  }

  const finishedAtMs = Date.now();
  const safeOut = redactSecrets((res.stdout || res.stderr || "").trim());
  const ok = res.exitCode === 0;
  const preview =
    safeOut.replace(/\s+/g, " ").slice(0, 240) || (ok ? "(no output)" : `exit ${res.exitCode}`);

  const completion = withRunLedger(ledgerPath, (ledger) =>
    ledger.completeOccurrence(occurrenceKey, generation, {
      state: ok ? "completed" : "failed",
      outcomeTag: ok ? "completed" : "failed",
      outputPreview: preview,
      nowMs: finishedAtMs,
    }),
  );

  if (quotaLease) {
    const postQuota = await Promise.resolve().then(() => quotaReader.after()).catch(() => null);
    // A missing reading keeps the booking unresolved; failure here must not replay dispatched work.
    try {
      settleAdmissionLease(quotaLease, {
        outcome: ok ? "completed" : "failed",
        postQuota,
        stale: !postQuota || Boolean(postQuota.error) || !preQuota || postQuota.fetchedAt <= preQuota.fetchedAt,
        finishedAtMs,
      });
    } catch (error) {
      console.warn(`[schedule] could not settle quota observation for ${job.id}: ${redactSecrets(error instanceof Error ? error.message : String(error))}`);
    }
  }

  if (!completion.accepted) {
    return {
      job,
      ok: false,
      outcome: "stale_generation",
      occurrenceKey,
      generation,
      output: "Stale completion generation rejected",
    };
  }

  const updated: ScheduledAutomation = {
    ...job,
    lastRunAt: nowIso,
    lastStatus: ok ? "ok" : "error",
    lastOutputPreview: preview,
  };
  const currentJob = persistScheduleRunResult(updated, filePath) ?? updated;
  return {
    job: currentJob,
    ok,
    outcome: ok ? "completed" : "failed",
    occurrenceKey,
    generation,
    ...(voiceScript ? { voiceScript } : {}),
    output: safeOut,
  };
}

/**
 * Evaluates all due scheduled automations for the current minute and executes them
 * sequentially in their configured `job.cwd` (ESTOP-gated, SQLite atomically claimed).
 * Used by the headless VPS/background daemon ticker (`runner.ts`), the TUI, and `aeolus schedule tick`.
 */
export async function tickDueSchedules(
  options: {
    filePath?: string;
    ledgerPath?: string;
    estopPath?: string;
    runner?: ScheduleCommandRunner;
    customExecutor?: ScheduleCustomExecutor;
    quotaReader?: ScheduleQuotaReader;
    now?: Date;
    slotUtc?: string;
    scope?: string;
    profile?: string;
    owner?: string;
    destination?: string;
    briefingDir?: string;
    onRun?: (result: AutomationRunResult) => void;
  } = {},
): Promise<AutomationRunResult[]> {
  const filePath = options.filePath ?? SCHEDULES_FILE_PATH;
  const now = options.now ?? new Date();
  const slotUtc = options.slotUtc ?? computeScheduleSlotUtc(now);
  const due = getDueSchedules(loadSchedules(filePath), now);
  const results: AutomationRunResult[] = [];
  for (const job of due) {
    const res = await runScheduledAutomation(job, {
      filePath,
      ledgerPath: options.ledgerPath,
      estopPath: options.estopPath,
      runner: options.runner,
      customExecutor: options.customExecutor,
      quotaReader: options.quotaReader,
      now: options.now,
      slotUtc,
      scope: options.scope,
      profile: options.profile,
      owner: options.owner,
      destination: options.destination,
      briefingDir: options.briefingDir,
    });
    if (res.skippedDuplicate || res.outcome === "skipped_paused") {
      continue;
    }
    results.push(res);
    options.onRun?.(res);
  }
  return results;
}

function persistScheduleRunResult(updated: ScheduledAutomation, filePath: string): ScheduledAutomation | undefined {
  const all = loadSchedules(filePath);
  const idx = all.findIndex((s) => s.id === updated.id);
  const current = all[idx];
  if (!current || (current.lastRunAt && updated.lastRunAt && current.lastRunAt > updated.lastRunAt)) return current;
  // Only execution metadata belongs to the runner; never restore pre-dispatch settings over an edit or pause.
  const next = { ...current, lastRunAt: updated.lastRunAt, lastStatus: updated.lastStatus, lastOutputPreview: updated.lastOutputPreview };
  all[idx] = next;
  saveSchedules(all, filePath);
  return next;
}

// ── Durable SQLite /kanban DAG Board ────────────────────────────────────────

export type KanbanStatus = "todo" | "in_progress" | "blocked" | "done" | "failed";

export interface KanbanTask {
  id: string;
  title: string;
  description: string;
  status: KanbanStatus;
  priority: number;
  cwd: string;
  dependsOn: string[];
  createdAt: string;
  updatedAt: string;
}

export class KanbanStore {
  readonly db: Database;
  readonly dbPath: string;

  constructor(dbPath = KANBAN_DB_PATH) {
    this.dbPath = dbPath;
    if (dbPath !== ":memory:") {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new Database(dbPath);
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'todo',
        priority INTEGER NOT NULL DEFAULT 2,
        cwd TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS task_deps (
        task_id TEXT NOT NULL,
        depends_on_id TEXT NOT NULL,
        PRIMARY KEY (task_id, depends_on_id),
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
        FOREIGN KEY (depends_on_id) REFERENCES tasks(id) ON DELETE CASCADE
      );
    `);
  }

  close(): void {
    this.db.close();
  }

  createTask(opts: {
    title: string;
    description?: string;
    priority?: number;
    cwd?: string;
    dependsOn?: string[];
  }): KanbanTask {
    const id = `kb_${randomUUID().slice(0, 6)}`;
    const now = new Date().toISOString();
    const priority = Math.max(1, Math.min(5, opts.priority ?? 2));
    this.db
      .query(
        `INSERT INTO tasks (id, title, description, status, priority, cwd, created_at, updated_at)
         VALUES (?, ?, ?, 'todo', ?, ?, ?, ?)`,
      )
      .run(id, opts.title.trim(), opts.description?.trim() ?? "", priority, opts.cwd ?? "", now, now);

    if (opts.dependsOn) {
      for (const depId of opts.dependsOn) {
        this.addDependency(id, depId);
      }
    }

    return this.getTask(id)!;
  }

  getTask(id: string): KanbanTask | null {
    const row = this.db
      .query<
        {
          id: string;
          title: string;
          description: string;
          status: KanbanStatus;
          priority: number;
          cwd: string;
          created_at: string;
          updated_at: string;
        },
        [string]
      >("SELECT * FROM tasks WHERE id = ?")
      .get(id);
    if (!row) return null;
    const deps = this.db
      .query<{ depends_on_id: string }, [string]>(
        "SELECT depends_on_id FROM task_deps WHERE task_id = ?",
      )
      .all(id)
      .map((r) => r.depends_on_id);
    return {
      id: row.id,
      title: row.title,
      description: row.description,
      status: row.status,
      priority: row.priority,
      cwd: row.cwd,
      dependsOn: deps,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  listTasks(): KanbanTask[] {
    const rows = this.db
      .query<
        {
          id: string;
          title: string;
          description: string;
          status: KanbanStatus;
          priority: number;
          cwd: string;
          created_at: string;
          updated_at: string;
        },
        []
      >("SELECT * FROM tasks ORDER BY priority ASC, created_at ASC")
      .all();

    const depRows = this.db
      .query<{ task_id: string; depends_on_id: string }, []>(
        "SELECT task_id, depends_on_id FROM task_deps",
      )
      .all();
    const depMap = new Map<string, string[]>();
    for (const d of depRows) {
      const list = depMap.get(d.task_id) ?? [];
      list.push(d.depends_on_id);
      depMap.set(d.task_id, list);
    }

    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      description: row.description,
      status: row.status,
      priority: row.priority,
      cwd: row.cwd,
      dependsOn: depMap.get(row.id) ?? [],
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  wouldCreateCycle(taskId: string, dependsOnId: string): boolean {
    if (taskId === dependsOnId) return true;
    const depRows = this.db
      .query<{ task_id: string; depends_on_id: string }, []>(
        "SELECT task_id, depends_on_id FROM task_deps",
      )
      .all();
    const adj = new Map<string, string[]>();
    for (const r of depRows) {
      const list = adj.get(r.task_id) ?? [];
      list.push(r.depends_on_id);
      adj.set(r.task_id, list);
    }

    // Adding taskId -> dependsOnId creates a cycle iff dependsOnId can already reach taskId
    const visited = new Set<string>();
    const stack = [dependsOnId];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (cur === taskId) return true;
      if (visited.has(cur)) continue;
      visited.add(cur);
      for (const nxt of adj.get(cur) ?? []) {
        stack.push(nxt);
      }
    }
    return false;
  }

  addDependency(taskId: string, dependsOnId: string): void {
    if (!this.getTask(taskId)) throw new Error(`Task not found: ${taskId}`);
    if (!this.getTask(dependsOnId)) throw new Error(`Dependency task not found: ${dependsOnId}`);
    if (this.wouldCreateCycle(taskId, dependsOnId)) {
      throw new Error(`Cycle detected: ${taskId} cannot depend on ${dependsOnId}`);
    }
    this.db
      .query("INSERT OR IGNORE INTO task_deps (task_id, depends_on_id) VALUES (?, ?)")
      .run(taskId, dependsOnId);
  }

  removeDependency(taskId: string, dependsOnId: string): void {
    this.db
      .query("DELETE FROM task_deps WHERE task_id = ? AND depends_on_id = ?")
      .run(taskId, dependsOnId);
  }

  updateStatus(id: string, status: KanbanStatus): KanbanTask | null {
    const now = new Date().toISOString();
    const res = this.db
      .query("UPDATE tasks SET status = ?, updated_at = ? WHERE id = ?")
      .run(status, now, id);
    if (res.changes === 0) return null;
    return this.getTask(id);
  }

  deleteTask(id: string): boolean {
    const res = this.db.query("DELETE FROM tasks WHERE id = ?").run(id);
    return res.changes > 0;
  }

  getReadyTasks(): KanbanTask[] {
    const all = this.listTasks();
    const byId = new Map(all.map((t) => [t.id, t]));
    return all.filter((t) => {
      if (t.status !== "todo") return false;
      return t.dependsOn.every((depId) => byId.get(depId)?.status === "done");
    });
  }

  getBlockedTasks(): KanbanTask[] {
    const all = this.listTasks();
    const byId = new Map(all.map((t) => [t.id, t]));
    return all.filter((t) => {
      if (t.status === "blocked") return true;
      if (t.status !== "todo") return false;
      return t.dependsOn.some((depId) => byId.get(depId)?.status !== "done");
    });
  }
}
