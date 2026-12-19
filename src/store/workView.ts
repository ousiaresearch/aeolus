import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { AEOLUS_DIR } from "./discovery.js";
import { cancelMission, listMissions, pauseMission } from "./missions.js";
import {
  SCHEDULES_FILE_PATH,
  hasScheduleConflict,
  loadSchedules,
  setSchedulePaused,
  type ScheduledAutomation,
} from "./orchestration.js";
import { resolveCapacityScopePaths } from "./profile.js";
import {
  getActiveReservation,
  loadReservationPolicy,
  releaseTimedReservation,
  type ReservationPool,
} from "./reservations.js";
import { RoutineCostStore } from "./routineCost.js";
import { RunLedger, getRunLedgerPath, type RunOccurrence } from "./runLedger.js";
import { formatBps } from "./admissionCore.js";

export const WORK_DISMISSALS_FILENAME = "work-dismissals.json";

export type WorkSurface = "terminal" | "telegram" | "mobile" | "discord";

export interface WorkDismissalEntry {
  owner: string;
  occurrenceKey: string;
  issueGeneration: number;
  dismissedAt: string;
}

interface WorkDismissalsFile {
  version: 1;
  entries: WorkDismissalEntry[];
}

export interface WorkItemSummary {
  kind: "occurrence" | "mission" | "schedule_conflict" | "upcoming_schedule";
  id: string;
  title: string;
  owner: string;
  profile: string;
  state: string;
  reason?: string;
  nextCheckAt?: string | null;
  generation?: number;
  deliveryPending?: boolean;
}

export interface OtherProfileAggregateSummary {
  scope: string;
  pool: ReservationPool;
  committed5hBps: number;
  committedWeeklyBps: number;
  weeklySpentBps: number;
  unsettledCount: number;
}

export interface OwnerWorkViewSnapshot {
  owner: string;
  profile: string;
  surface: WorkSurface;
  generatedAt: string;
  running: WorkItemSummary[];
  waitingForQuota: WorkItemSummary[];
  needsYou: WorkItemSummary[];
  done: WorkItemSummary[];
  upcoming: WorkItemSummary[];
  history: WorkItemSummary[];
  scheduleConflicts: Array<{ id: string; name: string; reason: string }>;
  /** Aggregate scope totals only — NEVER exposes another profile's prompts, titles, or recipients. */
  scopeAggregates: OtherProfileAggregateSummary[];
  activeReserves: Array<{ pool: ReservationPool; targetBps: number; window: string; until: string }>;
  surfaceLimitations: string[];
}

export interface WorkActionResult {
  ok: boolean;
  forbidden?: boolean;
  unsupported?: boolean;
  mutated?: boolean;
  message: string;
  snapshot?: OwnerWorkViewSnapshot;
}

function getDismissalsPath(dir = AEOLUS_DIR): string {
  return join(dir, WORK_DISMISSALS_FILENAME);
}

export function loadWorkDismissals(dir = AEOLUS_DIR): WorkDismissalEntry[] {
  const path = getDismissalsPath(dir);
  if (!existsSync(path)) return [];
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as Partial<WorkDismissalsFile>;
    return Array.isArray(raw.entries) ? raw.entries : [];
  } catch {
    return [];
  }
}

function saveWorkDismissals(entries: WorkDismissalEntry[], dir = AEOLUS_DIR): void {
  const path = getDismissalsPath(dir);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.tmp.${process.pid}.${Date.now()}`;
  writeFileSync(tmp, `${JSON.stringify({ version: 1, entries }, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  renameSync(tmp, path);
  try {
    chmodSync(path, 0o600);
  } catch {
    // ignore
  }
}

/**
 * Dismisses a single `(owner, occurrenceKey, issueGeneration)` entry so future
 * issue generations for the same occurrence reappear cleanly.
 */
export function dismissWorkIssueGeneration(opts: {
  actorOwner: string;
  targetOwner: string;
  occurrenceKey: string;
  issueGeneration: number;
  dir?: string;
  nowMs?: number;
}): WorkActionResult {
  if (opts.actorOwner !== opts.targetOwner) {
    return {
      ok: false,
      forbidden: true,
      message: "Forbidden: cannot dismiss another owner's work item.",
    };
  }
  const dir = opts.dir ?? AEOLUS_DIR;
  const entries = loadWorkDismissals(dir);
  const exists = entries.some(
    (e) =>
      e.owner === opts.targetOwner &&
      e.occurrenceKey === opts.occurrenceKey &&
      e.issueGeneration === opts.issueGeneration,
  );
  if (!exists) {
    entries.push({
      owner: opts.targetOwner,
      occurrenceKey: opts.occurrenceKey,
      issueGeneration: opts.issueGeneration,
      dismissedAt: new Date(opts.nowMs ?? Date.now()).toISOString(),
    });
    saveWorkDismissals(entries, dir);
  }
  return {
    ok: true,
    mutated: !exists,
    message: `Dismissed issue generation ${opts.issueGeneration} for ${opts.occurrenceKey} (future generations will still surface).`,
  };
}

export function isIssueDismissed(
  entries: WorkDismissalEntry[],
  owner: string,
  occurrenceKey: string,
  issueGeneration: number,
): boolean {
  return entries.some(
    (e) =>
      e.owner === owner &&
      e.occurrenceKey === occurrenceKey &&
      e.issueGeneration === issueGeneration,
  );
}

function surfaceCapabilities(surface: WorkSurface): {
  canMutate: boolean;
  limitations: string[];
} {
  if (surface === "terminal" || surface === "telegram") {
    return { canMutate: true, limitations: [] };
  }
  if (surface === "mobile") {
    return {
      canMutate: false,
      limitations: [
        "Mobile web shows read-only Work status; use Terminal or private Telegram DM for pause/cancel/release actions.",
      ],
    };
  }
  return {
    canMutate: false,
    limitations: [
      "Discord mirrors read-only Work status; interactive release/cancel buttons are unavailable here — use Terminal or private Telegram DM.",
    ],
  };
}

function nextCheckIso(occ: RunOccurrence): string | null {
  if (typeof occ.nextCheckAt === "number" && Number.isFinite(occ.nextCheckAt)) {
    return new Date(occ.nextCheckAt).toISOString();
  }
  return null;
}

/**
 * Builds the canonical owner-scoped Work view from the SQLite run ledger, schedules,
 * missions, active reservations, and aggregate capacity scope totals.
 *
 * Security invariants:
 * - Enforces `actorOwner === owner` (wrong actor cannot view another owner's work).
 * - Filters ledger rows strictly to `owner` and `profile` — never reveals another profile's content.
 * - Exposes only aggregate capacity totals for shared capacity scopes.
 * - Surfaces contradictory `enabled && paused` schedules explicitly under `Needs you`.
 */
export function buildOwnerWorkView(opts: {
  actorOwner: string;
  owner?: string;
  profile?: string;
  surface?: WorkSurface;
  dir?: string;
  ledgerPath?: string;
  schedulesPath?: string;
  capacityScope?: string;
  baseDir?: string;
  nowMs?: number;
}): { ok: true; snapshot: OwnerWorkViewSnapshot } | { ok: false; forbidden: true; error: string } {
  const targetOwner = (opts.owner ?? opts.actorOwner).trim() || "local";
  if (opts.actorOwner.trim() !== targetOwner) {
    return {
      ok: false,
      forbidden: true,
      error: `Forbidden: actor "${opts.actorOwner}" cannot view work owned by "${targetOwner}".`,
    };
  }

  const dir = opts.dir ?? AEOLUS_DIR;
  const profile = (opts.profile ?? "default").trim() || "default";
  const surface: WorkSurface = opts.surface ?? "terminal";
  const nowMs = opts.nowMs ?? Date.now();
  const ledgerPath = opts.ledgerPath ?? getRunLedgerPath(dir);
  const schedulesPath = opts.schedulesPath ?? SCHEDULES_FILE_PATH;
  const dismissals = loadWorkDismissals(dir);

  const running: WorkItemSummary[] = [];
  const waitingForQuota: WorkItemSummary[] = [];
  const needsYou: WorkItemSummary[] = [];
  const done: WorkItemSummary[] = [];
  const upcoming: WorkItemSummary[] = [];
  const history: WorkItemSummary[] = [];
  const scheduleConflicts: Array<{ id: string; name: string; reason: string }> = [];

  // 1. Run ledger occurrences (owner + profile isolated)
  if (existsSync(ledgerPath)) {
    const ledger = new RunLedger(ledgerPath);
    try {
      const rows = ledger
        .listOccurrences({ owner: targetOwner, limit: 200 })
        .filter((occ) => occ.profile === profile);

      for (const occ of rows) {
        const base: WorkItemSummary = {
          kind: "occurrence",
          id: occ.occurrenceKey,
          title: `${occ.routineId} (${occ.slotUtc})`,
          owner: occ.owner ?? targetOwner,
          profile: occ.profile,
          state: occ.state,
          reason: occ.holdReason ?? occ.outcomeTag ?? undefined,
          nextCheckAt: nextCheckIso(occ),
          generation: occ.generation,
          deliveryPending: occ.deliveryPending,
        };

        if (occ.state === "claimed" || occ.state === "dispatched") {
          running.push(base);
        } else if (occ.state === "held_quota" || occ.state === "deferred_busy") {
          waitingForQuota.push(base);
        } else if (occ.state === "uncertain" || occ.state === "waiting_input") {
          if (!isIssueDismissed(dismissals, targetOwner, occ.occurrenceKey, occ.generation)) {
            needsYou.push(base);
          }
        } else if (occ.state === "completed") {
          done.push(base);
        } else if (occ.state === "failed" || occ.state === "cancelled" || occ.state === "expired") {
          history.push(base);
        }
      }
    } finally {
      ledger.close();
    }
  }

  // 2. Missions in this profile
  const missions = listMissions(dir);
  for (const m of missions) {
    const item: WorkItemSummary = {
      kind: "mission",
      id: m.id,
      title: m.title,
      owner: targetOwner,
      profile,
      state: m.status,
      reason: m.holdCause ?? m.blockerQuestion ?? m.lastError,
      nextCheckAt: m.status === "active" ? m.nextStepAt : null,
      generation: m.currentStep,
    };
    if (m.status === "active" && m.holdCause) {
      waitingForQuota.push(item);
    } else if (m.status === "active") {
      running.push(item);
    } else if (m.status === "waiting_input" || m.status === "paused_estop") {
      if (!isIssueDismissed(dismissals, targetOwner, `mission:${m.id}`, m.currentStep)) {
        needsYou.push(item);
      }
    } else if (m.status === "completed") {
      done.push(item);
    } else if (m.status === "failed" || m.status === "cancelled") {
      history.push(item);
    }
  }

  // 3. Schedules: upcoming + contradictory enabled && paused conflict surfacing
  const schedules: ScheduledAutomation[] = existsSync(schedulesPath)
    ? loadSchedules(schedulesPath)
    : [];
  for (const s of schedules) {
    if (hasScheduleConflict(s)) {
      const reason = `Schedule "${s.name}" (${s.id}) is both enabled and paused; paused wins until resumed or disabled.`;
      scheduleConflicts.push({ id: s.id, name: s.name, reason });
      needsYou.push({
        kind: "schedule_conflict",
        id: s.id,
        title: s.name,
        owner: targetOwner,
        profile,
        state: "conflict_enabled_and_paused",
        reason,
        nextCheckAt: null,
      });
    } else if (s.enabled && !s.paused) {
      upcoming.push({
        kind: "upcoming_schedule",
        id: s.id,
        title: s.name,
        owner: targetOwner,
        profile,
        state: "upcoming",
        reason: `cron: ${s.cron}`,
        nextCheckAt: s.lastRunAt ?? null,
      });
    }
  }

  // 4. Active reserves + aggregate scope totals (no cross-profile content!)
  const resOpts = opts.capacityScope || opts.baseDir
    ? { scope: opts.capacityScope ?? "default", baseDir: opts.baseDir ?? dir }
    : { dir };
  const policy = loadReservationPolicy(resOpts, true);
  const activeReserves: OwnerWorkViewSnapshot["activeReserves"] = [];
  for (const pool of ["gemini", "third_party"] as const) {
    const active = getActiveReservation(policy, pool, nowMs);
    if (active) {
      activeReserves.push({
        pool,
        targetBps: active.targetBps,
        window: active.protectedWindow,
        until: `${active.endDate} ${active.endLocal} ${active.timeZone}`,
      });
    }
  }

  const scopeAggregates: OtherProfileAggregateSummary[] = [];
  const scopePaths = resolveCapacityScopePaths({
    scope: opts.capacityScope ?? "default",
    baseDir: opts.baseDir ?? dir,
  });
  if (existsSync(scopePaths.costLedgerPath)) {
    const store = new RoutineCostStore(scopePaths.costLedgerPath);
    try {
      for (const pool of ["gemini", "third_party"] as const) {
        const totals = store.getScopeAggregateTotals({ scope: scopePaths.scope, pool });
        if (totals.committed5hBps > 0 || totals.weeklySpentBps > 0 || totals.unsettledCount > 0) {
          scopeAggregates.push({
            scope: totals.scope,
            pool,
            committed5hBps: totals.committed5hBps,
            committedWeeklyBps: totals.committedWeeklyBps,
            weeklySpentBps: totals.weeklySpentBps,
            unsettledCount: totals.unsettledCount,
          });
        }
      }
    } finally {
      store.close();
    }
  }

  const caps = surfaceCapabilities(surface);

  return {
    ok: true,
    snapshot: {
      owner: targetOwner,
      profile,
      surface,
      generatedAt: new Date(nowMs).toISOString(),
      running,
      waitingForQuota,
      needsYou,
      done,
      upcoming,
      history,
      scheduleConflicts,
      scopeAggregates,
      activeReserves,
      surfaceLimitations: policy.unreadable
        ? [...caps.limitations, "Reservation policy unreadable; background inference is held until repaired."]
        : caps.limitations,
    },
  };
}

/**
 * Formats the canonical Work view. Terminal and Telegram render IDENTICAL status
 * and next-check text; Mobile and Discord mirror the same status and append their
 * explicit read-only / surface limitation notices.
 */
export function formatOwnerWorkView(snapshot: OwnerWorkViewSnapshot): string {
  const lines: string[] = [
    `**Work View** (${snapshot.owner} · profile: ${snapshot.profile})`,
  ];

  const renderSection = (label: string, items: WorkItemSummary[]) => {
    lines.push(`- ${label} (${items.length}):`);
    if (items.length === 0) {
      lines.push("  - none");
      return;
    }
    for (const item of items.slice(0, 8)) {
      const nextStr = item.nextCheckAt ? ` · next check: ${item.nextCheckAt}` : "";
      const reasonStr = item.reason ? ` · ${item.reason}` : "";
      const deliveryStr = item.deliveryPending ? " · delivery pending" : "";
      lines.push(`  - [${item.state}] ${item.title}${reasonStr}${nextStr}${deliveryStr}`);
    }
  };

  renderSection("Running", snapshot.running);
  renderSection("Waiting for quota", snapshot.waitingForQuota);
  renderSection("Needs you", snapshot.needsYou);
  renderSection("Upcoming", snapshot.upcoming);
  renderSection("Done", snapshot.done);
  if (snapshot.history.length > 0) {
    renderSection("History (Failed/Cancelled/Expired)", snapshot.history);
  }

  if (snapshot.activeReserves.length > 0) {
    lines.push("- Active reserves:");
    for (const r of snapshot.activeReserves) {
      lines.push(`  - ${r.pool}: keep ${formatBps(r.targetBps)} (${r.window}) until ${r.until}`);
    }
  }

  if (snapshot.scopeAggregates.length > 0) {
    lines.push("- Shared scope totals (aggregate only):");
    for (const agg of snapshot.scopeAggregates) {
      lines.push(
        `  - ${agg.scope}/${agg.pool}: committed 5h=${formatBps(agg.committed5hBps)}, wk=${formatBps(agg.committedWeeklyBps)}, weekly spent=${formatBps(agg.weeklySpentBps)}`,
      );
    }
  }

  if (snapshot.surfaceLimitations.length > 0) {
    for (const lim of snapshot.surfaceLimitations) {
      lines.push(`- Note: ${lim}`);
    }
  }

  return lines.join("\n");
}

/**
 * Executes owner-scoped `/work` commands (`status`, `inspect`, `pause`, `cancel`, `release`, `dismiss`).
 * Enforces owner boundaries and states surface limitations explicitly for unsupported actions.
 */
export function applyWorkCommand(
  rawArg: string,
  opts: {
    actorOwner: string;
    owner?: string;
    profile?: string;
    surface?: WorkSurface;
    dir?: string;
    ledgerPath?: string;
    schedulesPath?: string;
    capacityScope?: string;
    baseDir?: string;
    nowMs?: number;
  },
): WorkActionResult {
  const targetOwner = (opts.owner ?? opts.actorOwner).trim() || "local";
  if (opts.actorOwner.trim() !== targetOwner) {
    return {
      ok: false,
      forbidden: true,
      message: `Forbidden: actor "${opts.actorOwner}" cannot view or control work owned by "${targetOwner}".`,
    };
  }

  const surface: WorkSurface = opts.surface ?? "terminal";
  const caps = surfaceCapabilities(surface);
  const parts = rawArg.trim().split(/\s+/).filter(Boolean);
  const sub = (parts[0] ?? "status").toLowerCase();
  const arg1 = parts[1] ?? "";
  const arg2 = parts[2] ?? "";
  const dir = opts.dir ?? AEOLUS_DIR;
  const profile = (opts.profile ?? "default").trim() || "default";
  const ledgerPath = opts.ledgerPath ?? getRunLedgerPath(dir);
  const schedulesPath = opts.schedulesPath ?? SCHEDULES_FILE_PATH;

  if (sub === "help") {
    return {
      ok: true,
      message: [
        "**Work Ledger (`/work`)**",
        "• `/work` or `/work status` — show running, waiting, needs-you, upcoming, and active reserves",
        "• `/work inspect <occurrenceKey>` — inspect a single ledger occurrence",
        "• `/work pause <scheduleId|missionId>` — pause a schedule or mission",
        "• `/work cancel <occurrenceKey|missionId>` — cancel an occurrence or mission",
        "• `/work release [gemini|third_party]` — release an active timed reserve",
        "• `/work dismiss <occurrenceKey> [generation]` — dismiss the current issue generation",
      ].join("\n"),
    };
  }

  if (sub === "status" || sub === "list") {
    const view = buildOwnerWorkView(opts);
    if (!view.ok) return { ok: false, forbidden: true, message: view.error };
    return { ok: true, message: formatOwnerWorkView(view.snapshot), snapshot: view.snapshot };
  }

  if (sub === "inspect") {
    if (!arg1) return { ok: false, message: "Usage: `/work inspect <id>`" };
    if (existsSync(ledgerPath)) {
      const ledger = new RunLedger(ledgerPath);
      try {
        const occ = ledger.getOccurrence(arg1);
        if (occ) {
          if (occ.owner !== targetOwner || occ.profile !== (opts.profile ?? "default")) {
            return {
              ok: false,
              forbidden: true,
              message: "Forbidden: cannot inspect another owner's or profile's work item.",
            };
          }
          return {
            ok: true,
            message: [
              `**Inspect ${occ.occurrenceKey}**`,
              `- Routine: ${occ.routineId} (slot ${occ.slotUtc})`,
              `- State: ${occ.state} · gen ${occ.generation}`,
              `- Reason: ${occ.holdReason ?? occ.outcomeTag ?? "none"}`,
              `- Next check: ${nextCheckIso(occ) ?? "none"}`,
              `- Delivery pending: ${occ.deliveryPending ? "yes" : "no"}`,
            ].join("\n"),
          };
        }
      } finally {
        ledger.close();
      }
    }
    return { ok: false, message: `Work item "${arg1}" not found for owner "${targetOwner}".` };
  }

  // Mutating actions require a surface that supports them
  if (!caps.canMutate && ["pause", "cancel", "release", "dismiss"].includes(sub)) {
    return {
      ok: false,
      unsupported: true,
      message: `Action "${sub}" is not supported on ${surface}. ${caps.limitations[0] ?? "Use Terminal or private Telegram DM."}`,
    };
  }

  if (sub === "release") {
    const poolRaw = arg1.trim().toLowerCase();
    let pool: ReservationPool;
    if (!poolRaw || poolRaw === "gemini") {
      pool = "gemini";
    } else if (poolRaw === "third_party") {
      pool = "third_party";
    } else {
      return {
        ok: false,
        message: `Unknown pool "${arg1}". Expected: gemini or third_party.`,
      };
    }
    const resOpts = opts.capacityScope || opts.baseDir
      ? { scope: opts.capacityScope ?? "default", baseDir: opts.baseDir ?? dir, nowMs: opts.nowMs }
      : { dir, nowMs: opts.nowMs };
    const out = releaseTimedReservation(pool, resOpts);
    return { ok: true, mutated: out.released, message: out.message };
  }

  if (sub === "pause") {
    if (!arg1) return { ok: false, message: "Usage: `/work pause <scheduleId|missionId>`" };
    if (existsSync(schedulesPath)) {
      const existingSched = loadSchedules(schedulesPath).find(
        (s) => s.id === arg1 || s.name === arg1,
      ) as (ScheduledAutomation & { owner?: string; profile?: string }) | undefined;
      if (existingSched) {
        if (
          (existingSched.owner && existingSched.owner !== targetOwner) ||
          (existingSched.profile && existingSched.profile !== profile)
        ) {
          return {
            ok: false,
            forbidden: true,
            message: "Forbidden: cannot pause another owner's or profile's schedule.",
          };
        }
        const sched = setSchedulePaused(arg1, true, schedulesPath);
        if (sched) {
          return { ok: true, mutated: true, message: `Paused schedule "${sched.name}" (${sched.id}).` };
        }
      }
    }
    const existingMission = listMissions(dir).find((m) => m.id === arg1) as
      | (ReturnType<typeof listMissions>[number] & { owner?: string; profile?: string })
      | undefined;
    if (existingMission) {
      if (
        (existingMission.owner && existingMission.owner !== targetOwner) ||
        (existingMission.profile && existingMission.profile !== profile)
      ) {
        return {
          ok: false,
          forbidden: true,
          message: "Forbidden: cannot pause another owner's or profile's mission.",
        };
      }
    }
    const mRes = pauseMission(arg1, dir);
    if (mRes.ok) {
      return { ok: true, mutated: true, message: `Paused mission "${mRes.mission.title}" (${mRes.mission.id}).` };
    }
    return { ok: false, message: `No active schedule or mission found for "${arg1}".` };
  }

  if (sub === "cancel") {
    if (!arg1) return { ok: false, message: "Usage: `/work cancel <occurrenceKey|missionId>`" };
    if (existsSync(ledgerPath)) {
      const ledger = new RunLedger(ledgerPath);
      try {
        const occ = ledger.getOccurrence(arg1);
        if (occ) {
          if (occ.owner !== targetOwner || occ.profile !== profile) {
            return { ok: false, forbidden: true, message: "Forbidden: cannot cancel another owner's or profile's occurrence." };
          }
          ledger.transitionState(arg1, "cancelled", { holdReason: "cancelled_by_owner", nowMs: opts.nowMs });
          return { ok: true, mutated: true, message: `Cancelled occurrence ${arg1}.` };
        }
      } finally {
        ledger.close();
      }
    }
    const existingMission = listMissions(dir).find((m) => m.id === arg1) as
      | (ReturnType<typeof listMissions>[number] & { owner?: string; profile?: string })
      | undefined;
    if (existingMission) {
      if (
        (existingMission.owner && existingMission.owner !== targetOwner) ||
        (existingMission.profile && existingMission.profile !== profile)
      ) {
        return {
          ok: false,
          forbidden: true,
          message: "Forbidden: cannot cancel another owner's or profile's mission.",
        };
      }
    }
    const mRes = cancelMission(arg1, dir);
    if (mRes.ok) {
      return { ok: true, mutated: true, message: `Cancelled mission "${mRes.mission.title}" (${mRes.mission.id}).` };
    }
    return { ok: false, message: `No occurrence or mission found for "${arg1}".` };
  }

  if (sub === "dismiss") {
    if (!arg1) return { ok: false, message: "Usage: `/work dismiss <occurrenceKey> [generation]`" };
    let gen = arg2 ? Number.parseInt(arg2, 10) : NaN;
    if (!Number.isFinite(gen) && existsSync(ledgerPath)) {
      const ledger = new RunLedger(ledgerPath);
      try {
        const occ = ledger.getOccurrence(arg1);
        if (occ) {
          if (occ.owner !== targetOwner || occ.profile !== profile) {
            return { ok: false, forbidden: true, message: "Forbidden: cannot dismiss another owner's or profile's work item." };
          }
          gen = occ.generation;
        }
      } finally {
        ledger.close();
      }
    }
    if (!Number.isFinite(gen)) {
      return { ok: false, message: `Could not resolve issue generation for "${arg1}".` };
    }
    return dismissWorkIssueGeneration({
      actorOwner: opts.actorOwner,
      targetOwner,
      occurrenceKey: arg1,
      issueGeneration: gen,
      dir,
      nowMs: opts.nowMs,
    });
  }

  return {
    ok: false,
    unsupported: true,
    message: `Unsupported /work action "${sub}". Supported: status, inspect, pause, cancel, release, dismiss.`,
  };
}
