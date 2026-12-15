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
  outputs: string[];
  error?: string;
}

export interface FlowActionExecutors {
  notify?: (message: string) => Promise<void>;
  briefing?: (arg?: string) => Promise<string>;
  recallSync?: () => Promise<string>;
  startMission?: (goal: string) => Promise<string>;
  runCouncil?: (question: string) => Promise<string>;
  prompt?: (text: string) => Promise<string>;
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

/**
 * Evaluates matching flows for a daemon event with cooldown, cycle guard, and ESTOP safety.
 */
export async function dispatchFlowEvent(
  event: FlowEventPayload,
  opts: {
    dir?: string;
    estopActive: boolean;
    executors: FlowActionExecutors;
    now?: Date;
  },
): Promise<{ triggered: FlowAuditEntry[] }> {
  if (opts.estopActive) return { triggered: [] };
  const dir = opts.dir ?? AEOLUS_DIR;
  const now = opts.now ?? new Date();
  const nowMs = now.getTime();
  const all = loadFlows(dir);
  const triggered: FlowAuditEntry[] = [];

  for (const flow of all) {
    if (!flow.enabled || flow.trigger !== event.trigger) continue;
    if (flow.match) {
      const hay = `${event.source} ${event.summary}`.toLowerCase();
      if (!hay.includes(flow.match.toLowerCase())) continue;
    }
    if (flow.lastTriggeredAt && flow.cooldownSec > 0) {
      const elapsedSec = (nowMs - Date.parse(flow.lastTriggeredAt)) / 1000;
      if (Number.isFinite(elapsedSec) && elapsedSec < flow.cooldownSec) continue;
    }

    const outputs: string[] = [];
    let ok = true;
    let errorMsg: string | undefined;

    for (const act of flow.actions.slice(0, 4)) {
      const arg = act.arg ? interpolateTemplate(act.arg, event) : `${event.source}: ${event.summary}`;
      try {
        if (act.kind === "notify" && opts.executors.notify) {
          await opts.executors.notify(`⚡ [Flow: ${flow.name}] ${arg}`);
          outputs.push("notified");
        } else if (act.kind === "briefing" && opts.executors.briefing) {
          const out = await opts.executors.briefing(act.arg);
          outputs.push(out.slice(0, 200));
        } else if (act.kind === "recall_sync" && opts.executors.recallSync) {
          const out = await opts.executors.recallSync();
          outputs.push(out.slice(0, 140));
        } else if (act.kind === "start_mission" && opts.executors.startMission) {
          const out = await opts.executors.startMission(arg);
          outputs.push(out.slice(0, 160));
        } else if (act.kind === "run_council" && opts.executors.runCouncil) {
          const out = await opts.executors.runCouncil(arg);
          outputs.push(out.slice(0, 200));
        } else if (act.kind === "prompt" && opts.executors.prompt) {
          const out = await opts.executors.prompt(arg);
          outputs.push(out.slice(0, 200));
        }
      } catch (err) {
        ok = false;
        errorMsg = redactSecrets(err instanceof Error ? err.message : String(err)).slice(0, 200);
        break;
      }
    }

    flow.lastTriggeredAt = now.toISOString();
    flow.runCount += 1;

    const audit: FlowAuditEntry = {
      timestamp: now.toISOString(),
      flowId: flow.id,
      flowName: flow.name,
      trigger: event.trigger,
      source: event.source,
      ok,
      outputs,
      ...(errorMsg ? { error: errorMsg } : {}),
    };
    appendFlowAudit(audit, dir);
    triggered.push(audit);
  }

  if (triggered.length > 0) saveFlows(all, dir);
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
