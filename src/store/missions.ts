import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { AEOLUS_DIR } from "./discovery.js";
import {
  admitBackgroundWork,
  settleAdmissionLease,
  type AdmissionLease,
} from "./admission.js";
import type { AcpModelInfo } from "../acp/types.js";
import { resolvePreferredModelId, type FirstPartyQuotaSnapshot } from "./quota.js";
import type { ResumeClass } from "./runLedger.js";
import { scanPromptSecurity } from "./memory.js";
import { redactSecrets } from "./redact.js";
import { createWorktree, removeWorktree } from "./worktree.js";
import { sharedStreamJsonPool, type StreamJsonWorkerOptions } from "../acp/streamJsonWorker.js";
import { buildEphemeralAgySettings } from "./agySandboxSync.js";

export const MISSIONS_FILENAME = "missions.json";
export const MISSIONS_DIRNAME = "missions";

const DEFAULT_MAX_STEPS = 8;
const MAX_ALLOWED_STEPS = 25;
const DEFAULT_INTERVAL_MINUTES = 5;
const MAX_CONSECUTIVE_FAILURES = 3;

export type MissionStatus =
  | "active"
  | "paused"
  | "paused_estop"
  | "waiting_input"
  | "completed"
  | "failed"
  | "cancelled";

export type MissionStepSignal = "continue" | "complete" | "blocked" | "fail" | "error";

export interface MissionCheckpoint {
  step: number;
  timestamp: string;
  status: MissionStepSignal;
  summary: string;
  nextAction?: string;
  blockerQuestion?: string;
  durationMs?: number;
}

export interface MissionRecord {
  id: string;
  title: string;
  goal: string;
  cwd?: string;
  /** Original repo cwd when running inside an isolated git worktree (`--worktree`). */
  originCwd?: string;
  worktreePath?: string;
  worktreeBranch?: string;
  /** Offload execution to Antigravity Cloud Remote Agents (`--remote-agent`). */
  remoteAgent?: boolean;
  status: MissionStatus;
  maxSteps: number;
  currentStep: number;
  intervalMinutes: number;
  nextStepAt: string;
  consecutiveFailures: number;
  plan: string[];
  checkpoints: MissionCheckpoint[];
  pendingOperatorReply?: string;
  blockerQuestion?: string;
  lastError?: string;
  /** Safe-resume metadata (B04): class, hold cause, deadline, required permissions & pending receipt. */
  resumeClass?: ResumeClass;
  holdCause?: string;
  resumeDeadlineAt?: string;
  requiredPermissions?: string[];
  pendingDeliveryText?: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

interface MissionsFile {
  version: 1;
  missions: MissionRecord[];
  updatedAt: string;
}

export interface MissionStepInvocationResult {
  ok: boolean;
  text: string;
  error?: string;
}

export type MissionStepExecutor = (
  prompt: string,
  mission: MissionRecord,
) => Promise<MissionStepInvocationResult>;

export interface MissionCommandOutcome {
  ok: boolean;
  message: string;
  mutated?: boolean;
  mission?: MissionRecord;
  needsStep?: string;
}

export interface MissionTickResult {
  ran: {
    mission: MissionRecord;
    checkpoint: MissionCheckpoint;
  } | null;
  estopPaused: MissionRecord[];
  skippedReason?: "estop" | "bridge_busy" | "none_due";
}

export function getMissionsPath(dir = AEOLUS_DIR): string {
  return join(dir, MISSIONS_FILENAME);
}

export function getMissionJournalPath(missionId: string, dir = AEOLUS_DIR): string {
  const safeId = missionId.replace(/[^a-zA-Z0-9_-]/g, "");
  return join(dir, MISSIONS_DIRNAME, `${safeId}.jsonl`);
}

function makeMissionId(): string {
  return `m_${randomBytes(3).toString("hex")}`;
}

export function loadMissions(dir = AEOLUS_DIR): MissionRecord[] {
  const path = getMissionsPath(dir);
  if (!existsSync(path)) return [];
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<MissionsFile>;
    return Array.isArray(parsed.missions) ? parsed.missions : [];
  } catch {
    return [];
  }
}

export function saveMissions(missions: MissionRecord[], dir = AEOLUS_DIR): void {
  const path = getMissionsPath(dir);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const payload: MissionsFile = {
    version: 1,
    missions,
    updatedAt: new Date().toISOString(),
  };
  const tmpPath = `${path}.tmp.${process.pid}.${Date.now()}`;
  writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  renameSync(tmpPath, path);
  try {
    chmodSync(path, 0o600);
  } catch {
    // ignore chmod restrictions
  }
}

function appendMissionJournal(missionId: string, checkpoint: MissionCheckpoint, dir = AEOLUS_DIR): void {
  const journalPath = getMissionJournalPath(missionId, dir);
  mkdirSync(dirname(journalPath), { recursive: true, mode: 0o700 });
  appendFileSync(journalPath, `${JSON.stringify(checkpoint)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  try {
    chmodSync(journalPath, 0o600);
  } catch {
    // ignore chmod restrictions
  }
}

export function listMissions(dir = AEOLUS_DIR): MissionRecord[] {
  return loadMissions(dir).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

export function getMission(idOrPrefix: string, dir = AEOLUS_DIR): MissionRecord | null {
  const key = idOrPrefix.trim().toLowerCase();
  if (!key) return null;
  const all = loadMissions(dir);
  return (
    all.find((m) => m.id.toLowerCase() === key) ??
    all.find((m) => m.id.toLowerCase().startsWith(key)) ??
    null
  );
}

export function parseStartMissionArgs(raw: string): {
  goal: string;
  maxSteps: number;
  intervalMinutes: number;
  cwd?: string;
  worktree: boolean;
  remoteAgent: boolean;
} {
  let text = raw.trim();
  let maxSteps = DEFAULT_MAX_STEPS;
  let intervalMinutes = DEFAULT_INTERVAL_MINUTES;
  let cwd: string | undefined;
  let worktree = false;
  let remoteAgent = false;

  if (/(?:^|\s)(?:--worktree|-w)(?=\s|$)/i.test(text)) {
    worktree = true;
    text = text.replace(/(?:^|\s)(?:--worktree|-w)(?=\s|$)/gi, " ");
  }

  if (/(?:^|\s)(?:--remote|--remote-agent)(?=\s|$)/i.test(text)) {
    remoteAgent = true;
    text = text.replace(/(?:^|\s)(?:--remote|--remote-agent)(?=\s|$)/gi, " ");
  }

  const stepsMatch = text.match(/(?:^|\s)--steps(?:=|\s+)(\d+)/i);
  if (stepsMatch) {
    maxSteps = Math.max(1, Math.min(MAX_ALLOWED_STEPS, Number.parseInt(stepsMatch[1]!, 10)));
    text = text.replace(stepsMatch[0], " ");
  }

  const everyMatch = text.match(/(?:^|\s)--every(?:=|\s+)(\d+)(m|h)?/i);
  if (everyMatch) {
    const val = Number.parseInt(everyMatch[1]!, 10);
    const unit = (everyMatch[2] ?? "m").toLowerCase();
    const mins = unit === "h" ? val * 60 : val;
    intervalMinutes = Math.max(0, Math.min(1440, mins));
    text = text.replace(everyMatch[0], " ");
  }

  const cwdMatch = text.match(/(?:^|\s)--cwd(?:=|\s+)(?:"([^"]+)"|'([^']+)'|(\S+))/i);
  if (cwdMatch) {
    const picked = cwdMatch[1] ?? cwdMatch[2] ?? cwdMatch[3];
    if (picked) cwd = resolve(picked);
    text = text.replace(cwdMatch[0], " ");
  }

  const goal = text.replace(/\s+/g, " ").trim();
  return { goal, maxSteps, intervalMinutes, cwd, worktree, remoteAgent };
}

export function createMission(
  input: {
    goal: string;
    title?: string;
    cwd?: string;
    worktree?: boolean;
    remoteAgent?: boolean;
    maxSteps?: number;
    intervalMinutes?: number;
    now?: Date;
  },
  opts?: { dir?: string; worktreesRoot?: string },
): { ok: true; mission: MissionRecord } | { ok: false; error: string } {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const cleanGoal = scanPromptSecurity(redactSecrets(input.goal.trim())).cleanedText.trim();
  if (!cleanGoal || cleanGoal.length < 4) {
    return { ok: false, error: "Mission goal must be at least 4 characters." };
  }

  const now = input.now ?? new Date();
  const iso = now.toISOString();
  const id = makeMissionId();
  const title = (input.title?.trim() || cleanGoal).replace(/\s+/g, " ").slice(0, 72);
  const maxSteps = Math.max(1, Math.min(MAX_ALLOWED_STEPS, Math.floor(input.maxSteps ?? DEFAULT_MAX_STEPS)));
  const intervalMinutes = Math.max(
    0,
    Math.min(1440, Math.floor(input.intervalMinutes ?? DEFAULT_INTERVAL_MINUTES)),
  );

  let effectiveCwd = input.cwd ? resolve(input.cwd) : undefined;
  let originCwd: string | undefined;
  let worktreePath: string | undefined;
  let worktreeBranch: string | undefined;

  if (input.worktree) {
    const baseRepo = effectiveCwd ?? process.cwd();
    const wt = createWorktree(baseRepo, `mission-${id}`, opts?.worktreesRoot ?? join(dir, "worktrees"));
    if (!wt.ok || !wt.path || !wt.branch) {
      return { ok: false, error: `Could not create isolated worktree: ${wt.error ?? "unknown error"}` };
    }
    originCwd = baseRepo;
    worktreePath = wt.path;
    worktreeBranch = wt.branch;
    effectiveCwd = wt.path;
  }

  const mission: MissionRecord = {
    id,
    title,
    goal: cleanGoal.slice(0, 1500),
    ...(effectiveCwd ? { cwd: effectiveCwd } : {}),
    ...(originCwd ? { originCwd } : {}),
    ...(worktreePath ? { worktreePath } : {}),
    ...(worktreeBranch ? { worktreeBranch } : {}),
    ...(input.remoteAgent ? { remoteAgent: true } : {}),
    status: "active",
    maxSteps,
    currentStep: 0,
    intervalMinutes,
    nextStepAt: iso,
    consecutiveFailures: 0,
    plan: [],
    checkpoints: [],
    createdAt: iso,
    updatedAt: iso,
  };

  const all = loadMissions(dir);
  all.unshift(mission);
  saveMissions(all.slice(0, 50), dir);
  return { ok: true, mission };
}

export function getMissionWorktreeDiff(
  idOrPrefix: string,
  dir = AEOLUS_DIR,
): { ok: true; summary: string; hasChanges: boolean } | { ok: false; error: string } {
  const m = getMission(idOrPrefix, dir);
  if (!m) return { ok: false, error: `Mission "${idOrPrefix}" not found.` };
  if (!m.worktreePath || !m.originCwd || !m.worktreeBranch) {
    return { ok: false, error: `Mission ${m.id} is not running in an isolated worktree.` };
  }
  const statRes = spawnSync("git", ["diff", "--stat", "HEAD"], {
    cwd: m.worktreePath,
    encoding: "utf8",
    timeout: 5000,
  });
  const logRes = spawnSync("git", ["log", "--oneline", `HEAD..${m.worktreeBranch}`], {
    cwd: m.originCwd,
    encoding: "utf8",
    timeout: 5000,
  });
  const branchDiff = spawnSync("git", ["diff", "--stat", `HEAD...${m.worktreeBranch}`], {
    cwd: m.originCwd,
    encoding: "utf8",
    timeout: 5000,
  });
  const commits = (logRes.stdout ?? "").trim();
  const diffStat = (branchDiff.stdout ?? "").trim() || (statRes.stdout ?? "").trim();
  const hasChanges = Boolean(commits || diffStat);
  const summary = [
    `🌿 **Worktree Diff [\`${m.id}\`]** (\`${m.worktreeBranch}\`)`,
    commits ? `Commits:\n${commits}` : "Commits: (none committed yet)",
    diffStat ? `Diff stat:\n${diffStat}` : "Working tree diff: clean",
  ].join("\n\n");
  return { ok: true, summary, hasChanges };
}

export function mergeMissionWorktree(
  idOrPrefix: string,
  dir = AEOLUS_DIR,
): { ok: true; message: string } | { ok: false; error: string } {
  const m = getMission(idOrPrefix, dir);
  if (!m) return { ok: false, error: `Mission "${idOrPrefix}" not found.` };
  if (!m.worktreePath || !m.originCwd || !m.worktreeBranch) {
    return { ok: false, error: `Mission ${m.id} has no isolated worktree to merge.` };
  }
  const originStatus = spawnSync("git", ["status", "--porcelain"], {
    cwd: m.originCwd,
    encoding: "utf8",
    timeout: 5000,
  });
  if ((originStatus.stdout ?? "").trim().length > 0) {
    return {
      ok: false,
      error: "Main workspace has uncommitted changes — commit or stash them before merging the mission worktree.",
    };
  }
  // Auto-commit any uncommitted edits inside the isolated mission worktree before merging
  const wtStatus = spawnSync("git", ["status", "--porcelain"], {
    cwd: m.worktreePath,
    encoding: "utf8",
    timeout: 5000,
  });
  if ((wtStatus.stdout ?? "").trim().length > 0) {
    spawnSync("git", ["add", "-A"], { cwd: m.worktreePath, encoding: "utf8", timeout: 5000 });
    spawnSync("git", ["commit", "-m", `mission(${m.id}): ${m.title}`], {
      cwd: m.worktreePath,
      encoding: "utf8",
      timeout: 5000,
    });
  }
  const merged = spawnSync(
    "git",
    ["merge", "--no-ff", m.worktreeBranch, "-m", `Merge autonomous mission ${m.id}: ${m.title}`],
    { cwd: m.originCwd, encoding: "utf8", timeout: 10_000 },
  );
  if (merged.status !== 0) {
    spawnSync("git", ["merge", "--abort"], { cwd: m.originCwd, encoding: "utf8", timeout: 5000 });
    return {
      ok: false,
      error: `Merge conflict on \`${m.worktreeBranch}\` (aborted cleanly): ${(merged.stderr || merged.stdout || "").trim().slice(0, 200)}`,
    };
  }
  removeWorktree(m.originCwd, m.worktreePath, true);
  updateMissionRecord(
    m.id,
    (rec) => {
      rec.status = "completed";
      rec.completedAt = rec.completedAt ?? new Date().toISOString();
      rec.worktreePath = undefined;
      return { ok: true };
    },
    dir,
  );
  return { ok: true, message: `✅ Merged \`${m.worktreeBranch}\` into workspace & cleaned up worktree.` };
}

export function discardMissionWorktree(
  idOrPrefix: string,
  dir = AEOLUS_DIR,
): { ok: true; message: string } | { ok: false; error: string } {
  const m = getMission(idOrPrefix, dir);
  if (!m) return { ok: false, error: `Mission "${idOrPrefix}" not found.` };
  if (!m.worktreePath || !m.originCwd) {
    return { ok: false, error: `Mission ${m.id} has no isolated worktree to discard.` };
  }
  const rm = removeWorktree(m.originCwd, m.worktreePath, true);
  if (m.worktreeBranch) {
    spawnSync("git", ["branch", "-D", m.worktreeBranch], {
      cwd: m.originCwd,
      encoding: "utf8",
      timeout: 5000,
    });
  }
  updateMissionRecord(
    m.id,
    (rec) => {
      rec.status = rec.status === "active" ? "cancelled" : rec.status;
      rec.worktreePath = undefined;
      return { ok: true };
    },
    dir,
  );
  return rm.ok
    ? { ok: true, message: `🗑 Discarded isolated worktree & branch \`${m.worktreeBranch ?? m.id}\`.` }
    : { ok: false, error: rm.error ?? "Failed to remove worktree." };
}

function updateMissionRecord(
  idOrPrefix: string,
  mutator: (m: MissionRecord) => { ok: boolean; error?: string },
  dir = AEOLUS_DIR,
): { ok: true; mission: MissionRecord } | { ok: false; error: string } {
  const all = loadMissions(dir);
  const key = idOrPrefix.trim().toLowerCase();
  const idx = all.findIndex(
    (m) => m.id.toLowerCase() === key || m.id.toLowerCase().startsWith(key),
  );
  if (idx === -1) {
    return { ok: false, error: `Mission "${idOrPrefix}" not found.` };
  }
  const target = all[idx]!;
  const res = mutator(target);
  if (!res.ok) {
    return { ok: false, error: res.error ?? "Mission update rejected." };
  }
  target.updatedAt = new Date().toISOString();
  saveMissions(all, dir);
  return { ok: true, mission: target };
}

export function pauseMission(
  idOrPrefix: string,
  dir = AEOLUS_DIR,
  reason?: string,
): { ok: true; mission: MissionRecord } | { ok: false; error: string } {
  return updateMissionRecord(
    idOrPrefix,
    (m) => {
      if (m.status === "completed" || m.status === "cancelled") {
        return { ok: false, error: `Mission ${m.id} is already ${m.status}.` };
      }
      m.status = "paused";
      if (reason) m.lastError = reason;
      return { ok: true };
    },
    dir,
  );
}

export function resumeMission(
  idOrPrefix: string,
  opts?: { dir?: string; extraSteps?: number; now?: Date },
): { ok: true; mission: MissionRecord } | { ok: false; error: string } {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const now = opts?.now ?? new Date();
  return updateMissionRecord(
    idOrPrefix,
    (m) => {
      if (m.status === "completed" || m.status === "cancelled") {
        return { ok: false, error: `Mission ${m.id} is already ${m.status}.` };
      }
      if (opts?.extraSteps && opts.extraSteps > 0) {
        m.maxSteps = Math.min(MAX_ALLOWED_STEPS, m.maxSteps + Math.floor(opts.extraSteps));
      } else if (m.currentStep >= m.maxSteps) {
        m.maxSteps = Math.min(MAX_ALLOWED_STEPS, m.maxSteps + 4);
      }
      m.status = "active";
      m.consecutiveFailures = 0;
      m.lastError = undefined;
      m.blockerQuestion = undefined;
      m.nextStepAt = now.toISOString();
      return { ok: true };
    },
    dir,
  );
}

export function replyToMission(
  idOrPrefix: string,
  replyText: string,
  opts?: { dir?: string; now?: Date },
): { ok: true; mission: MissionRecord } | { ok: false; error: string } {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const cleanReply = scanPromptSecurity(redactSecrets(replyText.trim())).cleanedText.trim();
  if (!cleanReply) {
    return { ok: false, error: "Reply text cannot be empty." };
  }
  const now = opts?.now ?? new Date();
  return updateMissionRecord(
    idOrPrefix,
    (m) => {
      if (m.status === "completed" || m.status === "cancelled") {
        return { ok: false, error: `Mission ${m.id} is already ${m.status}.` };
      }
      m.pendingOperatorReply = cleanReply.slice(0, 1000);
      m.blockerQuestion = undefined;
      m.status = "active";
      m.consecutiveFailures = 0;
      m.nextStepAt = now.toISOString();
      return { ok: true };
    },
    dir,
  );
}

export function cancelMission(
  idOrPrefix: string,
  dir = AEOLUS_DIR,
): { ok: true; mission: MissionRecord } | { ok: false; error: string } {
  return updateMissionRecord(
    idOrPrefix,
    (m) => {
      if (m.status === "completed" || m.status === "cancelled") {
        return { ok: false, error: `Mission ${m.id} is already ${m.status}.` };
      }
      m.status = "cancelled";
      m.completedAt = new Date().toISOString();
      return { ok: true };
    },
    dir,
  );
}

export function buildMissionStepPrompt(mission: MissionRecord): string {
  const nextStepNum = mission.currentStep + 1;
  const recentCheckpoints = mission.checkpoints.slice(-4);
  const checkpointBlock =
    recentCheckpoints.length > 0
      ? recentCheckpoints
          .map(
            (cp) =>
              `- Step ${cp.step} (${cp.status}): ${cp.summary}${cp.nextAction ? ` | Next: ${cp.nextAction}` : ""}`,
          )
          .join("\n")
      : "- (First step — no prior checkpoints yet)";

  const planBlock =
    mission.plan.length > 0
      ? `\nCurrent Milestone Checklist:\n${mission.plan.slice(0, 10).join("\n")}\n`
      : "";

  const replyBlock = mission.pendingOperatorReply
    ? `\nOperator Reply to Previous Blocker:\n${mission.pendingOperatorReply}\n`
    : "";

  return [
    `[AEOLUS AUTONOMOUS MISSION | ${mission.id} | Step ${nextStepNum}/${mission.maxSteps}]`,
    `Goal: ${mission.goal}`,
    ...(mission.cwd ? [`Workspace: ${mission.cwd}`] : []),
    planBlock,
    "Recent Checkpoints:",
    checkpointBlock,
    replyBlock,
    "Instructions:",
    "1. Execute ONE concrete, verifiable slice of progress toward the mission goal right now.",
    "2. Keep changes tight, verify your work, and do not repeat completed steps.",
    "3. If you genuinely need an operator decision or missing credential, mark status as `blocked` and ask one crisp question.",
    "4. End your response with these exact tags:",
    "<mission-status>continue|complete|blocked|fail</mission-status>",
    "<mission-summary>1-3 concise sentences of what you did and verified</mission-summary>",
    "<mission-next>Optional next concrete step if continuing</mission-next>",
    "<mission-blocker>Optional single question if blocked</mission-blocker>",
    "<mission-plan>Optional updated checklist lines (- [x] done / - [ ] todo)</mission-plan>",
  ]
    .filter(Boolean)
    .join("\n");
}

function extractTag(text: string, tag: string): string | undefined {
  const re = new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, "i");
  const m = text.match(re);
  return m?.[1]?.trim() || undefined;
}

export function parseMissionStepOutcome(rawOutput: string): {
  status: MissionStepSignal;
  summary: string;
  nextAction?: string;
  blockerQuestion?: string;
  plan?: string[];
} {
  const redacted = redactSecrets(rawOutput.trim());
  const rawStatus = (extractTag(redacted, "mission-status") ?? "").toLowerCase();
  let status: MissionStepSignal = "continue";
  if (rawStatus === "complete" || rawStatus === "completed" || rawStatus === "done") {
    status = "complete";
  } else if (rawStatus === "blocked" || rawStatus === "waiting_input") {
    status = "blocked";
  } else if (rawStatus === "fail" || rawStatus === "failed") {
    status = "fail";
  }

  const rawSummary =
    extractTag(redacted, "mission-summary") ??
    redacted
      .replace(/<mission-[a-z-]+>[\s\S]*?<\/mission-[a-z-]+>/gi, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 320);

  const cleanSummary =
    scanPromptSecurity(rawSummary || "Completed mission step.").cleanedText.trim().slice(0, 360) ||
    "Completed mission step.";

  const rawNext = extractTag(redacted, "mission-next");
  const nextAction = rawNext
    ? scanPromptSecurity(rawNext).cleanedText.replace(/\s+/g, " ").trim().slice(0, 200)
    : undefined;

  const rawBlocker = extractTag(redacted, "mission-blocker");
  const blockerQuestion = rawBlocker
    ? scanPromptSecurity(rawBlocker).cleanedText.replace(/\s+/g, " ").trim().slice(0, 260)
    : undefined;

  const rawPlan = extractTag(redacted, "mission-plan");
  const plan = rawPlan
    ? rawPlan
        .split("\n")
        .map((l) => scanPromptSecurity(l.trim()).cleanedText.trim())
        .filter((l) => l.length > 0)
        .slice(0, 12)
    : undefined;

  return {
    status,
    summary: cleanSummary,
    ...(nextAction ? { nextAction } : {}),
    ...(blockerQuestion ? { blockerQuestion } : {}),
    ...(plan && plan.length > 0 ? { plan } : {}),
  };
}

export interface MissionAdmissionOptions {
  quota?: FirstPartyQuotaSnapshot | null;
  refreshQuota?: () => Promise<FirstPartyQuotaSnapshot | null>;
  availableModels?: readonly AcpModelInfo[];
  modelId?: string;
  estopActive?: boolean;
  capacityScope?: string;
  baseDir?: string;
  profileId?: string;
  upperOverrideBps?: [number | null, number | null];
  enforceAdmission?: boolean;
  /** Active caller workspace to verify against mission's original workspace (prevents cross-project resume). */
  currentWorkspace?: string;
  /** Optional permission verifier re-checked on wake before resuming a step. */
  checkPermissions?: (required: string[]) => boolean;
}

export async function executeMissionStep(
  missionId: string,
  opts: {
    dir?: string;
    invokeStep: MissionStepExecutor;
    now?: Date;
    admission?: MissionAdmissionOptions;
  },
): Promise<{
  ok: true;
  mission: MissionRecord;
  checkpoint: MissionCheckpoint;
} | { ok: false; error: string; heldVerdict?: string; needsInput?: boolean }> {
  const dir = opts.dir ?? AEOLUS_DIR;
  const now = opts.now ?? new Date();
  const nowMs = now.getTime();
  const all = loadMissions(dir);
  const idx = all.findIndex((m) => m.id === missionId);
  if (idx === -1) return { ok: false, error: `Mission "${missionId}" not found.` };
  const mission = all[idx]!;
  if (mission.status !== "active") {
    return { ok: false, error: `Mission ${mission.id} is ${mission.status}, not active.` };
  }

  // B04 workspace guard: refuse cross-project execution when active workspace switched
  const expectedWorkspace = mission.originCwd ?? mission.cwd;
  if (
    opts.admission?.currentWorkspace &&
    expectedWorkspace &&
    resolve(opts.admission.currentWorkspace) !== resolve(expectedWorkspace)
  ) {
    mission.status = "waiting_input";
    mission.blockerQuestion = `Workspace switched from ${expectedWorkspace} to ${opts.admission.currentWorkspace}. Confirm before resuming.`;
    mission.holdCause = "workspace_changed";
    mission.updatedAt = now.toISOString();
    saveMissions(all, dir);
    return {
      ok: false,
      needsInput: true,
      error: `Blocked cross-project execution: mission belongs to ${expectedWorkspace}, current workspace is ${opts.admission.currentWorkspace}.`,
    };
  }

  // B04 permission guard: re-verify required permissions on wake
  if (
    mission.requiredPermissions &&
    mission.requiredPermissions.length > 0 &&
    opts.admission?.checkPermissions &&
    !opts.admission.checkPermissions(mission.requiredPermissions)
  ) {
    mission.status = "waiting_input";
    mission.blockerQuestion = `Required permissions revoked (${mission.requiredPermissions.join(", ")}). Re-authorize to resume.`;
    mission.holdCause = "permissions_revoked";
    mission.updatedAt = now.toISOString();
    saveMissions(all, dir);
    return {
      ok: false,
      needsInput: true,
      error: `Blocked resume: required permissions revoked (${mission.requiredPermissions.join(", ")}).`,
    };
  }

  // B04 resume-class guard: if waking from a prior hold with non-idempotent/opaque resumeClass, require owner input
  if (
    mission.holdCause &&
    (mission.resumeClass === "opaque_prompt" || mission.resumeClass === "external_side_effect")
  ) {
    mission.status = "waiting_input";
    mission.blockerQuestion = `Mission step has resumeClass="${mission.resumeClass}" after hold (${mission.holdCause}); confirm before retrying.`;
    mission.updatedAt = now.toISOString();
    saveMissions(all, dir);
    return {
      ok: false,
      needsInput: true,
      error: `Mission requires owner input before replaying "${mission.resumeClass}" step.`,
    };
  }

  // B04 deadline guard: expire mission step if resume deadline passed
  if (mission.resumeDeadlineAt && Date.parse(mission.resumeDeadlineAt) < nowMs) {
    mission.status = "cancelled";
    mission.holdCause = "deadline_passed";
    mission.lastError = "Expired past resume deadline";
    mission.updatedAt = now.toISOString();
    saveMissions(all, dir);
    return {
      ok: false,
      error: "Mission expired past resume deadline.",
    };
  }

  // Unified checkpoint admission gate (B03) — stops mid-mission if ESTOP or quota/reserve holds
  let stepLease: AdmissionLease | undefined;
  if (opts.admission && (opts.admission.enforceAdmission || opts.admission.quota !== undefined || opts.admission.estopActive)) {
    const adm = admitBackgroundWork({
      routineId: `mission:${mission.id}`,
      routineRevision: `step-${mission.currentStep + 1}`,
      entryPath: "mission_step",
      dir,
      baseDir: opts.admission.baseDir,
      capacityScope: opts.admission.capacityScope,
      profileId: opts.admission.profileId,
      modelId:
        opts.admission.modelId ??
        resolvePreferredModelId(opts.admission.availableModels, {
          tier: "flagship",
          quota: opts.admission.quota,
        }),
      quota: opts.admission.quota ?? null,
      estop: opts.admission.estopActive === true,
      upperOverrideBps: opts.admission.upperOverrideBps,
      nowMs,
    });
    if (!adm.allow) {
      // Persist hold cause on mission so restart + refresh resumes cleanly at the next safe step
      mission.holdCause = adm.verdict;
      mission.updatedAt = now.toISOString();
      saveMissions(all, dir);
      return {
        ok: false,
        heldVerdict: adm.verdict,
        error: `Held at mission checkpoint (${adm.verdict}): ${adm.reason}`,
      };
    }
    stepLease = adm.lease;
  }

  const startedAt = Date.now();
  const prompt = buildMissionStepPrompt(mission);
  let invokeRes: MissionStepInvocationResult;
  try {
    invokeRes = await opts.invokeStep(prompt, mission);
  } catch (err) {
    invokeRes = {
      ok: false,
      text: "",
      error: err instanceof Error ? err.message : String(err),
    };
  }
  if (stepLease) {
    let postQuota: FirstPartyQuotaSnapshot | null = null;
    if (opts.admission?.refreshQuota) {
      postQuota = await opts.admission.refreshQuota().catch(() => null);
    }
    settleAdmissionLease(stepLease, {
      outcome: invokeRes.ok ? "completed" : "failed",
      postQuota,
      stale: !postQuota || Boolean(postQuota.error),
    });
  }
  const durationMs = Math.max(0, Date.now() - startedAt);
  const nowIso = now.toISOString();

  // Reload to preserve any operator pause/cancel that happened while step was running
  const freshAll = loadMissions(dir);
  const freshIdx = freshAll.findIndex((m) => m.id === missionId);
  if (freshIdx === -1) return { ok: false, error: `Mission "${missionId}" was removed.` };
  const fresh = freshAll[freshIdx]!;

  let checkpoint: MissionCheckpoint;

  if (!invokeRes.ok) {
    const errMsg = redactSecrets(invokeRes.error ?? "Step execution error").slice(0, 240);
    fresh.consecutiveFailures += 1;
    fresh.lastError = errMsg;
    checkpoint = {
      step: fresh.currentStep + 1,
      timestamp: nowIso,
      status: "error",
      summary: `Step error: ${errMsg}`,
      durationMs,
    };
    fresh.checkpoints.push(checkpoint);
    if (fresh.consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
      fresh.status = "paused";
      fresh.lastError = `Auto-paused after ${MAX_CONSECUTIVE_FAILURES} consecutive errors: ${errMsg}`;
    } else if (fresh.status === "active") {
      fresh.nextStepAt = new Date(
        now.getTime() + Math.max(1, fresh.intervalMinutes) * 60_000,
      ).toISOString();
    }
  } else {
    const parsed = parseMissionStepOutcome(invokeRes.text);
    fresh.currentStep += 1;
    fresh.consecutiveFailures = 0;
    fresh.lastError = undefined;
    fresh.holdCause = undefined;
    fresh.pendingOperatorReply = undefined;
    if (parsed.plan) fresh.plan = parsed.plan;

    checkpoint = {
      step: fresh.currentStep,
      timestamp: nowIso,
      status: parsed.status,
      summary: parsed.summary,
      ...(parsed.nextAction ? { nextAction: parsed.nextAction } : {}),
      ...(parsed.blockerQuestion ? { blockerQuestion: parsed.blockerQuestion } : {}),
      durationMs,
    };
    fresh.checkpoints.push(checkpoint);

    // Only transition state if operator didn't cancel/pause mid-step
    if (fresh.status === "active") {
      if (parsed.status === "complete") {
        fresh.status = "completed";
        fresh.completedAt = nowIso;
      } else if (parsed.status === "blocked") {
        fresh.status = "waiting_input";
        fresh.blockerQuestion = parsed.blockerQuestion ?? parsed.summary;
      } else if (parsed.status === "fail") {
        fresh.status = "failed";
        fresh.completedAt = nowIso;
        fresh.lastError = parsed.summary;
      } else if (fresh.currentStep >= fresh.maxSteps) {
        fresh.status = "paused";
        fresh.lastError = `Reached step budget (${fresh.maxSteps}/${fresh.maxSteps}). Use /mission resume ${fresh.id} to grant more steps.`;
      } else {
        fresh.nextStepAt = new Date(
          now.getTime() + fresh.intervalMinutes * 60_000,
        ).toISOString();
      }
    }
  }

  fresh.checkpoints = fresh.checkpoints.slice(-30);
  fresh.updatedAt = nowIso;
  saveMissions(freshAll, dir);
  appendMissionJournal(fresh.id, checkpoint, dir);

  if (fresh.status === "completed" || fresh.status === "failed" || fresh.status === "cancelled") {
    sharedStreamJsonPool.close(`mission:${fresh.id}`);
  }

  return { ok: true, mission: fresh, checkpoint };
}

/**
 * Creates a persistent warm `agy --input-format stream-json --output-format stream-json`
 * mission executor so multi-step missions keep a hot prompt cache across steps,
 * apply scoped ephemeral `--settings` sandboxing, and honor `--remote-agent`.
 */
export function createWarmMissionExecutor(opts: {
  model?: string;
  effort?: string;
  sandbox?: boolean;
  timeoutMs?: number;
  workerOpts?: Partial<StreamJsonWorkerOptions>;
} = {}): MissionStepExecutor {
  return async (prompt, mission) => {
    const cwd = mission.cwd ?? process.cwd();
    const ephemeralSettings = buildEphemeralAgySettings({
      cwd,
      sandbox: opts.sandbox ?? true,
    });
    const worker = sharedStreamJsonPool.getOrCreate(`mission:${mission.id}`, {
      cwd,
      model: opts.model,
      effort: opts.effort,
      sandbox: opts.sandbox ?? true,
      remoteAgent: mission.remoteAgent,
      ephemeralSettings,
      ...opts.workerOpts,
    });
    const res = await worker.sendTurn(prompt, opts.timeoutMs ?? 180_000);
    return {
      ok: res.ok,
      text: res.response,
      error: res.error,
    };
  };
}

export async function tickDueMissions(opts: {
  dir?: string;
  estopActive: boolean;
  bridgeBusy: boolean;
  invokeStep: MissionStepExecutor;
  now?: Date;
  admission?: MissionAdmissionOptions;
}): Promise<MissionTickResult> {
  const dir = opts.dir ?? AEOLUS_DIR;
  const now = opts.now ?? new Date();
  const all = loadMissions(dir);

  if (opts.estopActive) {
    const estopPaused: MissionRecord[] = [];
    for (const m of all) {
      if (m.status === "active") {
        m.status = "paused_estop";
        m.updatedAt = now.toISOString();
        m.lastError = "Paused by global ESTOP";
        estopPaused.push(m);
      }
    }
    if (estopPaused.length > 0) {
      saveMissions(all, dir);
    }
    return { ran: null, estopPaused, skippedReason: "estop" };
  }

  if (opts.bridgeBusy) {
    return { ran: null, estopPaused: [], skippedReason: "bridge_busy" };
  }

  const nowMs = now.getTime();
  const due = all
    .filter((m) => m.status === "active" && Date.parse(m.nextStepAt) <= nowMs)
    .sort((a, b) => Date.parse(a.nextStepAt) - Date.parse(b.nextStepAt));

  if (due.length === 0) {
    return { ran: null, estopPaused: [], skippedReason: "none_due" };
  }

  const target = due[0]!;
  const res = await executeMissionStep(target.id, {
    dir,
    invokeStep: opts.invokeStep,
    now,
    admission: opts.admission
      ? { ...opts.admission, estopActive: opts.estopActive }
      : undefined,
  });
  if (!res.ok) {
    return { ran: null, estopPaused: [], skippedReason: "none_due" };
  }
  return {
    ran: { mission: res.mission, checkpoint: res.checkpoint },
    estopPaused: [],
  };
}

function statusBadge(status: MissionStatus): string {
  switch (status) {
    case "active":
      return "🟢 active";
    case "paused":
      return "⏸ paused";
    case "paused_estop":
      return "🛑 estop";
    case "waiting_input":
      return "❓ waiting_input";
    case "completed":
      return "✅ completed";
    case "failed":
      return "✖ failed";
    case "cancelled":
      return "⊘ cancelled";
  }
}

export function formatMissionTelegramCard(
  mission: MissionRecord,
  checkpoint: MissionCheckpoint,
): string {
  const header =
    mission.status === "completed"
      ? `✅ **Mission Completed** [\`${mission.id}\`]`
      : mission.status === "waiting_input"
        ? `❓ **Mission Needs Input** [\`${mission.id}\`]`
        : mission.status === "failed"
          ? `✖ **Mission Failed** [\`${mission.id}\`]`
          : `🚀 **Mission Beat ${checkpoint.step}/${mission.maxSteps}** [\`${mission.id}\`]`;

  const lines = [
    `${header} — ${mission.title}`,
    "",
    checkpoint.summary,
  ];
  if (checkpoint.nextAction && mission.status === "active") {
    lines.push(`\n_Next:_ ${checkpoint.nextAction}`);
  }
  if (mission.status === "waiting_input" && mission.blockerQuestion) {
    lines.push(
      `\n**Blocker:** ${mission.blockerQuestion}`,
      `_Reply with:_ \`/mission reply ${mission.id} <your answer>\``,
    );
  }
  if (mission.status === "paused" && mission.lastError) {
    lines.push(`\n⚠ ${mission.lastError}`);
  }
  return lines.join("\n");
}

export function formatMissionsOverview(dir = AEOLUS_DIR): string {
  const missions = listMissions(dir);
  if (missions.length === 0) {
    return [
      "🚀 **Autonomous Missions** (first-party `agy` quota, disk-checkpointed)",
      "No missions yet.",
      "",
      "Start one:",
      "• `/mission start Refactor save system and run tests --steps 6 --every 5m`",
      "• `/mission list` | `/mission status <id>` | `/mission pause <id>` | `/mission resume <id>`",
    ].join("\n");
  }

  const lines = missions.slice(0, 12).map((m) => {
    const last = m.checkpoints[m.checkpoints.length - 1];
    const hint =
      m.status === "waiting_input" && m.blockerQuestion
        ? ` — ❓ ${m.blockerQuestion.slice(0, 64)}`
        : last
          ? ` — ${last.summary.slice(0, 64)}`
          : "";
    return `• [\`${m.id}\`] ${statusBadge(m.status)} (${m.currentStep}/${m.maxSteps}) **${m.title}**${hint}`;
  });
  return [
    `🚀 **Autonomous Missions (${missions.length})**`,
    ...lines,
    "",
    "_Use `/mission status <id>`, `/mission pause|resume|cancel <id>`, or `/mission reply <id> <answer>`._",
  ].join("\n");
}

export function formatMissionDetail(mission: MissionRecord): string {
  const lines = [
    `🚀 **Mission [\`${mission.id}\`] — ${mission.title}**`,
    `• Status: ${statusBadge(mission.status)} (${mission.currentStep}/${mission.maxSteps} steps · every ${mission.intervalMinutes}m)`,
    `• Goal: ${mission.goal}`,
    ...(mission.cwd ? [`• Workspace: \`${mission.cwd}\``] : []),
    ...(mission.remoteAgent ? [`• Execution: ☁ Antigravity Remote Agent (\`--remote-agent\`)`] : []),
    ...(mission.blockerQuestion ? [`• ❓ Blocker: ${mission.blockerQuestion}`] : []),
    ...(mission.lastError ? [`• ⚠ Note: ${mission.lastError}`] : []),
  ];
  if (mission.plan.length > 0) {
    lines.push("", "**Checklist:**", ...mission.plan.slice(0, 8));
  }
  if (mission.checkpoints.length > 0) {
    lines.push("", "**Recent Checkpoints:**");
    for (const cp of mission.checkpoints.slice(-5)) {
      lines.push(`• Step ${cp.step} [${cp.status}]: ${cp.summary}`);
    }
  }
  return lines.join("\n");
}

export function applyMissionCommand(
  rawArg: string,
  opts?: { dir?: string; cwd?: string },
): MissionCommandOutcome {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const trimmed = rawArg.trim();

  if (!trimmed || trimmed === "list" || trimmed === "ls" || trimmed === "help") {
    return { ok: true, message: formatMissionsOverview(dir) };
  }

  const parts = trimmed.split(/\s+/);
  const sub = (parts[0] ?? "").toLowerCase();
  const rest = trimmed.slice(sub.length).trim();

  if (sub === "start" || sub === "new" || sub === "add") {
    const parsed = parseStartMissionArgs(rest);
    if (!parsed.goal) {
      return {
        ok: false,
        message: "Usage: `/mission start <goal> [--steps 8] [--every 5m] [--cwd <path>]`",
      };
    }
    const created = createMission(
      {
        goal: parsed.goal,
        maxSteps: parsed.maxSteps,
        intervalMinutes: parsed.intervalMinutes,
        cwd: parsed.cwd ?? opts?.cwd,
        worktree: parsed.worktree,
        remoteAgent: parsed.remoteAgent,
      },
      { dir },
    );
    if (!created.ok) return { ok: false, message: `⚠ ${created.error}` };
    const m = created.mission;
    return {
      ok: true,
      mutated: true,
      mission: m,
      message: [
        `🚀 **Mission started** [\`${m.id}\`] — **${m.title}**`,
        ...(m.worktreeBranch ? [`• Isolated worktree: \`${m.worktreeBranch}\` (live branch stays untouched!)`] : []),
        ...(m.remoteAgent ? [`• Execution: ☁ Antigravity Cloud Remote Agent (\`--remote-agent\`)`] : []),
        `• Budget: ${m.maxSteps} steps · cadence: every ${m.intervalMinutes}m (runs on first-party \`agy\` quota whenever idle)`,
        `• Respects \`/pause\` ESTOP instantly. Track with \`/mission status ${m.id}\`.`,
      ].join("\n"),
    };
  }

  if (sub === "diff") {
    if (!rest) return { ok: false, message: "Usage: `/mission diff <id>`" };
    const d = getMissionWorktreeDiff(rest, dir);
    return d.ok ? { ok: true, message: d.summary } : { ok: false, message: `⚠ ${d.error}` };
  }

  if (sub === "merge") {
    if (!rest) return { ok: false, message: "Usage: `/mission merge <id>`" };
    const r = mergeMissionWorktree(rest, dir);
    return r.ok ? { ok: true, mutated: true, message: r.message } : { ok: false, message: `⚠ ${r.error}` };
  }

  if (sub === "discard") {
    if (!rest) return { ok: false, message: "Usage: `/mission discard <id>`" };
    const r = discardMissionWorktree(rest, dir);
    return r.ok ? { ok: true, mutated: true, message: r.message } : { ok: false, message: `⚠ ${r.error}` };
  }

  if (sub === "status" || sub === "show" || sub === "inspect") {
    if (!rest) return { ok: true, message: formatMissionsOverview(dir) };
    const m = getMission(rest, dir);
    if (!m) return { ok: false, message: `Mission \`${rest}\` not found.` };
    return { ok: true, mission: m, message: formatMissionDetail(m) };
  }

  if (sub === "pause") {
    if (!rest) return { ok: false, message: "Usage: `/mission pause <id>`" };
    const res = pauseMission(rest, dir);
    return res.ok
      ? { ok: true, mutated: true, mission: res.mission, message: `⏸ Paused mission [\`${res.mission.id}\`] — ${res.mission.title}.` }
      : { ok: false, message: `⚠ ${res.error}` };
  }

  if (sub === "resume" || sub === "continue") {
    const [idTok, extraTok] = rest.split(/\s+/);
    if (!idTok) return { ok: false, message: "Usage: `/mission resume <id> [+N]`" };
    const extraSteps = extraTok && /^\+?\d+$/.test(extraTok) ? Number.parseInt(extraTok.replace(/^\+/, ""), 10) : undefined;
    const res = resumeMission(idTok, { dir, extraSteps });
    return res.ok
      ? {
          ok: true,
          mutated: true,
          mission: res.mission,
          message: `▶ Resumed mission [\`${res.mission.id}\`] (${res.mission.currentStep}/${res.mission.maxSteps} steps).`,
        }
      : { ok: false, message: `⚠ ${res.error}` };
  }

  if (sub === "reply" || sub === "unblock") {
    const spaceIdx = rest.indexOf(" ");
    if (spaceIdx === -1) {
      return { ok: false, message: "Usage: `/mission reply <id> <your answer>`" };
    }
    const idTok = rest.slice(0, spaceIdx).trim();
    const answer = rest.slice(spaceIdx + 1).trim();
    const res = replyToMission(idTok, answer, { dir });
    return res.ok
      ? {
          ok: true,
          mutated: true,
          mission: res.mission,
          message: `💬 Reply recorded for [\`${res.mission.id}\`] — mission unblocked & queued for next step.`,
        }
      : { ok: false, message: `⚠ ${res.error}` };
  }

  if (sub === "cancel" || sub === "stop" || sub === "rm") {
    if (!rest) return { ok: false, message: "Usage: `/mission cancel <id>`" };
    const res = cancelMission(rest, dir);
    return res.ok
      ? { ok: true, mutated: true, mission: res.mission, message: `🛑 Cancelled mission [\`${res.mission.id}\`] — ${res.mission.title}.` }
      : { ok: false, message: `⚠ ${res.error}` };
  }

  if (sub === "step" || sub === "run") {
    if (!rest) return { ok: false, message: "Usage: `/mission step <id>`" };
    const m = getMission(rest, dir);
    if (!m) return { ok: false, message: `Mission \`${rest}\` not found.` };
    if (m.status !== "active") {
      return { ok: false, message: `Mission \`${m.id}\` is ${m.status}. Use \`/mission resume ${m.id}\` first.` };
    }
    return {
      ok: true,
      mission: m,
      needsStep: m.id,
      message: `🚀 Stepping mission [\`${m.id}\`] (${m.currentStep + 1}/${m.maxSteps})…`,
    };
  }

  // Fallback: inspect by ID if matches an existing mission
  const byId = getMission(sub, dir);
  if (byId) {
    return { ok: true, mission: byId, message: formatMissionDetail(byId) };
  }

  return {
    ok: false,
    message:
      "Unknown `/mission` subcommand. Try `/mission list`, `/mission start <goal>`, `/mission status <id>`, `/mission pause|resume|reply|cancel <id>`.",
  };
}
