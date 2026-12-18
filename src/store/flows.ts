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
import { dirname, join } from "node:path";
import { AEOLUS_DIR } from "./discovery.js";
import {
  admitBackgroundWork,
  settleAdmissionLease,
  type AdmissionLease,
} from "./admission.js";
import type { AcpModelInfo } from "../acp/types.js";
import { resolvePreferredModelId, type FirstPartyQuotaSnapshot } from "./quota.js";
import { scanPromptSecurity } from "./memory.js";
import { redactSecrets } from "./redact.js";

export const FLOWS_FILENAME = "flows.json";
export const FLOWS_AUDIT_FILENAME = "flows-audit.jsonl";

export type FlowTriggerKind =
  | "watch_fail"
  | "watch_recover"
  | "watch_change"
  | "webhook"
  | "mission_done"
  | "mission_blocked"
  | "schedule";

export type FlowActionKind =
  | "notify"
  | "briefing"
  | "recall_sync"
  | "start_mission"
  | "run_council"
  | "prompt";

export interface FlowActionSpec {
  kind: FlowActionKind;
  arg?: string;
}

export type FlowActionStatus = "completed" | "busy" | "missing_executor" | "partial" | "failed";

export interface FlowActionResult {
  status: FlowActionStatus;
  output?: string;
  error?: string;
  retryAfterSec?: number;
}

export type FlowActionReturn = string | void | FlowActionResult;

export interface AutomationFlow {
  id: string;
  name: string;
  enabled: boolean;
  trigger: FlowTriggerKind;
  /** Optional substring filter on trigger source (e.g. probe name, webhook id, or mission title). */
  match?: string;
  cooldownSec: number;
  actions: FlowActionSpec[];
  lastTriggeredAt?: string;
  /** Separate short retry delay for transient busy outcomes — never consumes completion cooldown. */
  retryAfterAt?: string;
  /** Open incident keys (by normalized source) cleared on watch_recover so repeat failures re-alert once. */
  activeIncidents?: Record<string, string>;
  runCount: number;
  createdAt: string;
}

interface FlowsFile {
  version: 1;
  flows: AutomationFlow[];
  updatedAt: string;
}

export interface FlowEventPayload {
  trigger: FlowTriggerKind;
  source: string;
  summary: string;
  timestamp?: string;
}

export interface FlowAuditEntry {
  timestamp: string;
  flowId: string;
  flowName: string;
  trigger: FlowTriggerKind;
  source: string;
  ok: boolean;
  outcome: FlowActionStatus;
  outputs: string[];
  error?: string;
}

export interface FlowActionExecutors {
  notify?: (message: string) => Promise<FlowActionReturn>;
  briefing?: (arg?: string) => Promise<FlowActionReturn>;
  recallSync?: () => Promise<FlowActionReturn>;
  startMission?: (goal: string) => Promise<FlowActionReturn>;
  runCouncil?: (question: string) => Promise<FlowActionReturn>;
  prompt?: (text: string) => Promise<FlowActionReturn>;
}

export interface FlowCommandOutcome {
  ok: boolean;
  message: string;
  mutated?: boolean;
}

const VALID_TRIGGERS = new Set<FlowTriggerKind>([
  "watch_fail",
  "watch_recover",
  "watch_change",
  "webhook",
  "mission_done",
  "mission_blocked",
  "schedule",
]);

const VALID_ACTIONS = new Set<FlowActionKind>([
  "notify",
  "briefing",
  "recall_sync",
  "start_mission",
  "run_council",
  "prompt",
]);

export function getFlowsPath(dir = AEOLUS_DIR): string {
  return join(dir, FLOWS_FILENAME);
}

export function getFlowsAuditPath(dir = AEOLUS_DIR): string {
  return join(dir, FLOWS_AUDIT_FILENAME);
}

export function loadFlows(dir = AEOLUS_DIR): AutomationFlow[] {
  const path = getFlowsPath(dir);
  if (!existsSync(path)) return [];
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as Partial<FlowsFile>;
    return Array.isArray(raw.flows) ? raw.flows : [];
  } catch {
    return [];
  }
}

export function saveFlows(flows: AutomationFlow[], dir = AEOLUS_DIR): void {
  const path = getFlowsPath(dir);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const payload: FlowsFile = { version: 1, flows, updatedAt: new Date().toISOString() };
  const tmp = `${path}.tmp.${process.pid}.${Date.now()}`;
  writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  renameSync(tmp, path);
  try {
    chmodSync(path, 0o600);
  } catch {
    // ignore chmod restrictions
  }
}

function appendFlowAudit(entry: FlowAuditEntry, dir = AEOLUS_DIR): void {
  const path = getFlowsAuditPath(dir);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  appendFileSync(path, `${JSON.stringify(entry)}\n`, { encoding: "utf8", mode: 0o600 });
  try {
    chmodSync(path, 0o600);
  } catch {
    // ignore chmod restrictions
  }
}

export function readFlowAudit(dir = AEOLUS_DIR, limit = 15): FlowAuditEntry[] {
  const path = getFlowsAuditPath(dir);
  if (!existsSync(path)) return [];
  try {
    return readFileSync(path, "utf8")
      .trim()
      .split("\n")
      .filter(Boolean)
      .slice(-limit)
      .reverse()
      .map((l) => JSON.parse(l) as FlowAuditEntry);
  } catch {
    return [];
  }
}

export function createFlow(
  input: {
    name: string;
    trigger: FlowTriggerKind;
    match?: string;
    cooldownSec?: number;
    actions: FlowActionSpec[];
  },
  dir = AEOLUS_DIR,
): { ok: true; flow: AutomationFlow } | { ok: false; error: string } {
  if (!VALID_TRIGGERS.has(input.trigger)) {
    return {
      ok: false,
      error: `Invalid trigger "${input.trigger}". Allowed: ${Array.from(VALID_TRIGGERS).join(", ")}.`,
    };
  }
  const cleanName = scanPromptSecurity(redactSecrets(input.name.trim())).cleanedText
    .replace(/\s+/g, " ")
    .slice(0, 64);
  if (!cleanName || cleanName.length < 2) {
    return { ok: false, error: "Flow name must be at least 2 characters." };
  }
  const actions = input.actions
    .filter((a) => VALID_ACTIONS.has(a.kind))
    .slice(0, 4)
    .map((a) => ({
      kind: a.kind,
      ...(a.arg?.trim()
        ? { arg: scanPromptSecurity(redactSecrets(a.arg.trim())).cleanedText.slice(0, 400) }
        : {}),
    }));
  if (actions.length === 0) {
    return {
      ok: false,
      error: `At least one valid action is required (${Array.from(VALID_ACTIONS).join(", ")}).`,
    };
  }

  const flow: AutomationFlow = {
    id: `fl_${randomBytes(3).toString("hex")}`,
    name: cleanName,
    enabled: true,
    trigger: input.trigger,
    ...(input.match?.trim() ? { match: input.match.trim().slice(0, 80) } : {}),
    cooldownSec: Math.max(0, Math.min(86_400, Math.floor(input.cooldownSec ?? 120))),
    actions,
    runCount: 0,
    createdAt: new Date().toISOString(),
  };

  const all = loadFlows(dir);
  all.push(flow);
  saveFlows(all.slice(0, 40), dir);
  return { ok: true, flow };
}

export function toggleFlow(idOrName: string, dir = AEOLUS_DIR): { ok: true; flow: AutomationFlow } | { ok: false; error: string } {
  const key = idOrName.trim().toLowerCase();
  const all = loadFlows(dir);
  const target = all.find(
    (f) => f.id.toLowerCase() === key || f.name.toLowerCase() === key || f.id.toLowerCase().startsWith(key),
  );
  if (!target) return { ok: false, error: `Flow "${idOrName}" not found.` };
  target.enabled = !target.enabled;
  saveFlows(all, dir);
  return { ok: true, flow: target };
}

export function removeFlow(idOrName: string, dir = AEOLUS_DIR): boolean {
  const key = idOrName.trim().toLowerCase();
  const all = loadFlows(dir);
  const idx = all.findIndex(
    (f) => f.id.toLowerCase() === key || f.name.toLowerCase() === key || f.id.toLowerCase().startsWith(key),
  );
  if (idx === -1) return false;
  all.splice(idx, 1);
  saveFlows(all, dir);
  return true;
}

function interpolateTemplate(template: string, event: FlowEventPayload): string {
  return template
    .replace(/\{\{source\}\}/gi, event.source)
    .replace(/\{\{summary\}\}/gi, event.summary)
    .replace(/\{\{trigger\}\}/gi, event.trigger);
}

function normalizeActionReturn(
  ret: FlowActionReturn,
  fallbackOutput: string,
): FlowActionResult {
  if (ret && typeof ret === "object" && "status" in ret) {
    return ret;
  }
  if (typeof ret === "string") {
    const trimmed = ret.trim();
    if (/^skipped:\s*busy\b/i.test(trimmed)) {
      return { status: "busy", output: trimmed };
    }
    return { status: "completed", output: trimmed };
  }
  return { status: "completed", output: fallbackOutput };
}

/**
 * Evaluates matching flows for a daemon event with honest tagged outcomes,
 * separate retry delay vs completion cooldown, incident recovery reset, and ESTOP safety.
 */
export interface FlowAdmissionOptions {
  quota?: FirstPartyQuotaSnapshot | null;
  refreshQuota?: () => Promise<FirstPartyQuotaSnapshot | null>;
  availableModels?: readonly AcpModelInfo[];
  modelId?: string;
  capacityScope?: string;
  baseDir?: string;
  profileId?: string;
  upperOverrideBps?: [number | null, number | null];
  enforceAdmission?: boolean;
}

export async function dispatchFlowEvent(
  event: FlowEventPayload,
  opts: {
    dir?: string;
    estopActive: boolean;
    executors: FlowActionExecutors;
    now?: Date;
    /** Optional default retry delay (seconds) when an action reports busy without specifying retryAfterSec. */
    busyRetryDelaySec?: number;
    admission?: FlowAdmissionOptions;
  },
): Promise<{ triggered: FlowAuditEntry[] }> {
  if (opts.estopActive) return { triggered: [] };
  const dir = opts.dir ?? AEOLUS_DIR;
  const now = opts.now ?? new Date();
  const nowMs = now.getTime();
  const all = loadFlows(dir);
  const triggered: FlowAuditEntry[] = [];
  let stateMutated = false;

  const sourceKey = event.source.trim().toLowerCase();

  // Recovery clears open failure incidents & alert cooldowns on matching watch_fail flows
  if (event.trigger === "watch_recover") {
    for (const flow of all) {
      if (flow.trigger !== "watch_fail") continue;
      if (flow.activeIncidents && flow.activeIncidents[sourceKey]) {
        delete flow.activeIncidents[sourceKey];
        if (Object.keys(flow.activeIncidents).length === 0) {
          delete flow.activeIncidents;
        }
        delete flow.lastTriggeredAt;
        delete flow.retryAfterAt;
        stateMutated = true;
      }
    }
  }

  for (const flow of all) {
    if (!flow.enabled || flow.trigger !== event.trigger) continue;
    if (flow.match) {
      const hay = `${event.source} ${event.summary}`.toLowerCase();
      if (!hay.includes(flow.match.toLowerCase())) continue;
    }

    // Separate transient retry delay check (for busy deferrals)
    if (flow.retryAfterAt) {
      const retryUntil = Date.parse(flow.retryAfterAt);
      if (Number.isFinite(retryUntil) && nowMs < retryUntil) continue;
    }

    // Incident deduplication for watch_fail: one alert per unresolved incident, not one per poll
    if (event.trigger === "watch_fail" && flow.activeIncidents?.[sourceKey]) {
      continue;
    }

    // Completion cooldown (only stamped after a genuine completed run)
    if (flow.lastTriggeredAt && flow.cooldownSec > 0) {
      const elapsedSec = (nowMs - Date.parse(flow.lastTriggeredAt)) / 1000;
      if (Number.isFinite(elapsedSec) && elapsedSec < flow.cooldownSec) continue;
    }

    const outputs: string[] = [];
    const statuses: FlowActionStatus[] = [];
    let errorMsg: string | undefined;
    let requestedRetryAfterSec: number | undefined;

    for (const act of flow.actions.slice(0, 4)) {
      const arg = act.arg ? interpolateTemplate(act.arg, event) : `${event.source}: ${event.summary}`;
      try {
        let res: FlowActionResult;
        if (act.kind === "notify") {
          if (!opts.executors.notify) {
            res = { status: "missing_executor", error: "Missing notify executor" };
          } else {
            res = normalizeActionReturn(
              await opts.executors.notify(`⚡ [Flow: ${flow.name}] ${arg}`),
              "notified",
            );
          }
        } else if (act.kind === "briefing") {
          if (!opts.executors.briefing) {
            res = { status: "missing_executor", error: "Missing briefing executor" };
          } else {
            res = normalizeActionReturn(await opts.executors.briefing(act.arg), "briefing");
          }
        } else if (act.kind === "recall_sync") {
          if (!opts.executors.recallSync) {
            res = { status: "missing_executor", error: "Missing recallSync executor" };
          } else {
            res = normalizeActionReturn(await opts.executors.recallSync(), "synced");
          }
        } else if (act.kind === "start_mission") {
          if (!opts.executors.startMission) {
            res = { status: "missing_executor", error: "Missing startMission executor" };
          } else {
            res = normalizeActionReturn(await opts.executors.startMission(arg), "started");
          }
        } else if (act.kind === "run_council") {
          if (!opts.executors.runCouncil) {
            res = { status: "missing_executor", error: "Missing runCouncil executor" };
          } else {
            res = normalizeActionReturn(await opts.executors.runCouncil(arg), "council");
          }
        } else if (act.kind === "prompt") {
          if (!opts.executors.prompt) {
            res = { status: "missing_executor", error: "Missing prompt executor" };
          } else if (
            opts.admission &&
            (opts.admission.enforceAdmission || opts.admission.quota !== undefined)
          ) {
            const adm = admitBackgroundWork({
              routineId: `flow:${flow.id}`,
              entryPath: "flow_prompt",
              dir,
              baseDir: opts.admission.baseDir,
              capacityScope: opts.admission.capacityScope,
              profileId: opts.admission.profileId,
              modelId:
                opts.admission.modelId ??
                resolvePreferredModelId(opts.admission.availableModels, {
                  tier: "fast",
                  quota: opts.admission.quota,
                }),
              quota: opts.admission.quota ?? null,
              estop: opts.estopActive,
              upperOverrideBps: opts.admission.upperOverrideBps,
              nowMs,
            });
            if (!adm.allow) {
              res = {
                status: "busy",
                error: `Held by admission (${adm.verdict}): ${adm.reason}`,
                retryAfterSec: 60,
              };
            } else {
              const lease: AdmissionLease | undefined = adm.lease;
              let promptSucceeded = false;
              try {
                res = normalizeActionReturn(await opts.executors.prompt(arg), "done");
                promptSucceeded = res.status === "completed";
              } finally {
                if (lease) {
                  let postQuota: FirstPartyQuotaSnapshot | null = null;
                  if (opts.admission?.refreshQuota) {
                    postQuota = await opts.admission.refreshQuota().catch(() => null);
                  }
                  settleAdmissionLease(lease, {
                    outcome: promptSucceeded ? "completed" : "failed",
                    postQuota,
                    stale: !postQuota || Boolean(postQuota.error),
                  });
                }
              }
            }
          } else {
            res = normalizeActionReturn(await opts.executors.prompt(arg), "done");
          }
        } else {
          res = { status: "missing_executor", error: `Unsupported action kind: ${act.kind}` };
        }

        statuses.push(res.status);
        if (res.output) outputs.push(res.output.slice(0, 200));
        if (res.error) errorMsg = redactSecrets(res.error).slice(0, 200);
        if (typeof res.retryAfterSec === "number" && res.retryAfterSec > 0) {
          requestedRetryAfterSec = Math.max(requestedRetryAfterSec ?? 0, res.retryAfterSec);
        }
        if (res.status === "failed" || res.status === "busy" || res.status === "missing_executor") {
          break;
        }
      } catch (err) {
        statuses.push("failed");
        errorMsg = redactSecrets(err instanceof Error ? err.message : String(err)).slice(0, 200);
        break;
      }
    }

    const completedCount = statuses.filter((s) => s === "completed").length;
    let outcome: FlowActionStatus;
    if (statuses.length > 0 && completedCount === statuses.length) {
      outcome = "completed";
    } else if (completedCount > 0 || statuses.includes("partial")) {
      outcome = "partial";
    } else if (statuses.includes("busy")) {
      outcome = "busy";
    } else if (statuses.includes("missing_executor")) {
      outcome = "missing_executor";
    } else {
      outcome = "failed";
    }

    const ok = outcome === "completed";

    if (ok) {
      flow.lastTriggeredAt = now.toISOString();
      delete flow.retryAfterAt;
      flow.runCount += 1;
      if (event.trigger === "watch_fail") {
        flow.activeIncidents = { ...(flow.activeIncidents ?? {}), [sourceKey]: now.toISOString() };
      }
      stateMutated = true;
    } else if (outcome === "busy") {
      // Never consume completion cooldown or increment runCount on busy deferral
      const delaySec = requestedRetryAfterSec ?? opts.busyRetryDelaySec ?? 0;
      if (delaySec > 0) {
        flow.retryAfterAt = new Date(nowMs + delaySec * 1000).toISOString();
        stateMutated = true;
      } else if (flow.retryAfterAt) {
        delete flow.retryAfterAt;
        stateMutated = true;
      }
    }

    const audit: FlowAuditEntry = {
      timestamp: now.toISOString(),
      flowId: flow.id,
      flowName: flow.name,
      trigger: event.trigger,
      source: event.source,
      ok,
      outcome,
      outputs,
      ...(errorMsg ? { error: errorMsg } : {}),
    };
    appendFlowAudit(audit, dir);
    triggered.push(audit);
  }

  if (stateMutated) saveFlows(all, dir);
  return { triggered };
}

export function formatFlowsOverview(dir = AEOLUS_DIR): string {
  const flows = loadFlows(dir);
  if (flows.length === 0) {
    return [
      "⚡ **Event-Driven Flows (`/flow`)** — zero-token triggers, ESTOP-safe",
      "No flows configured yet.",
      "",
      "Example:",
      "• `/flow add prod-triage on watch_fail -> run_council Triage {{source}}: {{summary}}`",
      "• `/flow add post-mission on mission_done -> recall_sync | notify Mission done: {{source}}`",
      "• Triggers: `watch_fail`, `watch_recover`, `watch_change`, `webhook`, `mission_done`, `mission_blocked`, `schedule`",
      "• Actions: `notify`, `briefing`, `recall_sync`, `start_mission`, `run_council`, `prompt`",
    ].join("\n");
  }

  const lines = [`⚡ **Event-Driven Flows (${flows.length})**`];
  for (const f of flows) {
    const acts = f.actions.map((a) => `${a.kind}${a.arg ? `(${a.arg.slice(0, 28)})` : ""}`).join(" → ");
    lines.push(
      `• [\`${f.id}\`] ${f.enabled ? "🟢" : "⏸"} **${f.name}** · on \`${f.trigger}\`${f.match ? ` ~"${f.match}"` : ""} → ${acts} (${f.runCount} runs)`,
    );
  }
  return lines.join("\n");
}

export function applyFlowCommand(
  rawArg: string,
  opts?: { dir?: string },
): FlowCommandOutcome {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const trimmed = rawArg.trim();

  if (!trimmed || trimmed === "list" || trimmed === "ls" || trimmed === "help") {
    return { ok: true, message: formatFlowsOverview(dir) };
  }

  const parts = trimmed.split(/\s+/);
  const sub = (parts[0] ?? "").toLowerCase();
  const rest = trimmed.slice(sub.length).trim();

  if (sub === "add" || sub === "new") {
    // Syntax: add <name> on <trigger> [match <substr>] -> <action1> [| <action2>]
    const m = rest.match(/^(.+?)\s+on\s+([a-z_]+)(?:\s+match\s+(.+?))?\s*->\s*(.+)$/i);
    if (!m) {
      return {
        ok: false,
        message:
          "Usage: `/flow add <name> on <trigger> [match <filter>] -> <action> [arg] [| <action2> [arg]]`",
      };
    }
    const name = m[1]!.trim();
    const trigger = m[2]!.trim().toLowerCase() as FlowTriggerKind;
    const match = m[3]?.trim();
    const rawActions = m[4]!
      .split("|")
      .map((s) => s.trim())
      .filter(Boolean);

    const actions: FlowActionSpec[] = [];
    for (const seg of rawActions) {
      const sp = seg.indexOf(" ");
      const kind = (sp === -1 ? seg : seg.slice(0, sp)).toLowerCase() as FlowActionKind;
      const arg = sp === -1 ? undefined : seg.slice(sp + 1).trim();
      actions.push({ kind, ...(arg ? { arg } : {}) });
    }

    const res = createFlow({ name, trigger, match, actions }, dir);
    return res.ok
      ? {
          ok: true,
          mutated: true,
          message: `⚡ Created flow [\`${res.flow.id}\`] **${res.flow.name}** (on \`${res.flow.trigger}\` → ${res.flow.actions.map((a) => a.kind).join(" → ")}).`,
        }
      : { ok: false, message: `⚠ ${res.error}` };
  }

  if (sub === "toggle") {
    if (!rest) return { ok: false, message: "Usage: `/flow toggle <id|name>`" };
    const res = toggleFlow(rest, dir);
    return res.ok
      ? {
          ok: true,
          mutated: true,
          message: `⚡ Flow **${res.flow.name}** is now **${res.flow.enabled ? "ENABLED" : "PAUSED"}**.`,
        }
      : { ok: false, message: `⚠ ${res.error}` };
  }

  if (sub === "rm" || sub === "delete") {
    if (!rest) return { ok: false, message: "Usage: `/flow rm <id|name>`" };
    const removed = removeFlow(rest, dir);
    return removed
      ? { ok: true, mutated: true, message: `🗑 Removed flow "${rest}".` }
      : { ok: false, message: `Flow "${rest}" not found.` };
  }

  if (sub === "history" || sub === "audit") {
    const logs = readFlowAudit(dir, 10);
    if (logs.length === 0) return { ok: true, message: "⚡ No flow runs recorded yet." };
    const lines = ["⚡ **Recent Flow Runs**"];
    for (const l of logs) {
      lines.push(
        `• ${l.timestamp.slice(0, 16).replace("T", " ")}Z ${l.ok ? "✅" : "✖"} **${l.flowName}** (\`${l.trigger}\` · ${l.source})${l.error ? ` — ${l.error}` : ""}`,
      );
    }
    return { ok: true, message: lines.join("\n") };
  }

  return {
    ok: false,
    message: "Unknown `/flow` subcommand. Use `/flow list`, `/flow add ...`, `/flow toggle <id>`, `/flow history`, or `/flow rm <id>`.",
  };
}
