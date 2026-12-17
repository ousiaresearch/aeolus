import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { writeTextAtomic } from "../setup/configBackup.js";
import { defaultCommandRunner, type CommandRunner } from "../setup/preflight.js";
import { AEOLUS_DIR } from "./discovery.js";
import { staticScreenPermission } from "./guardian.js";
import { redactSecrets } from "./redact.js";

export const WATCH_PROBES_FILE_NAME = "watch-probes.json";

export type WatchProbeKind = "http" | "cmd";
export type WatchProbeStatus = "unknown" | "ok" | "failing";

export interface WatchProbe {
  id: string;
  name: string;
  kind: WatchProbeKind;
  /** URL for `http` probes or shell command for `cmd` probes */
  target: string;
  cwd?: string;
  enabled: boolean;
  /** Evaluation interval in minutes (0-token probe execution; default 5) */
  intervalMinutes: number;
  /** Consecutive failures required before raising an alert (anti-flap; default 2) */
  failureThreshold: number;
  /** Minimum minutes between repeated alerts for an ongoing outage (default 30) */
  alertCooldownMinutes: number;
  /** Notify when a previously failing probe returns to ok (default true) */
  notifyOnRecovery: boolean;
  /** Also trigger on output fingerprint change while status stays ok (default false) */
  alertOnChange: boolean;
  /** Allow this probe's failures to trigger quiet-hours `<aeolus-urgent />` triage (default false) */
  urgent: boolean;
  /** Optional expected HTTP status (defaults to 2xx) */
  expectStatus?: number;
  /** Optional substring that must appear in HTTP body or command stdout */
  expectSubstring?: string;
  createdAt: string;
  status: WatchProbeStatus;
  consecutiveFailures: number;
  lastCheckedAt?: string;
  lastChangedAt?: string;
  lastAlertedAt?: string;
  lastSummary?: string;
  lastFingerprint?: string;
}

export interface WatchProbeCheckOutcome {
  ok: boolean;
  summary: string;
  fingerprint: string;
  durationMs: number;
}

export interface WatchProbeEvent {
  probe: WatchProbe;
  eventType: "failure" | "recovery" | "change";
  summary: string;
  urgent: boolean;
}

export interface WatchProbeRunReport {
  checkedCount: number;
  events: WatchProbeEvent[];
  results: Array<{ probe: WatchProbe; outcome: WatchProbeCheckOutcome; event?: WatchProbeEvent }>;
}

export type WatchFetchFn = (
  input: string | URL,
  init?: RequestInit,
) => Promise<{ status: number; ok: boolean; text: () => Promise<string> }>;

export function getWatchProbesPath(dir = AEOLUS_DIR): string {
  return join(dir, WATCH_PROBES_FILE_NAME);
}

export function loadWatchProbes(dir = AEOLUS_DIR): WatchProbe[] {
  const filePath = getWatchProbesPath(dir);
  if (!existsSync(filePath)) return [];
  try {
    const raw = JSON.parse(readFileSync(filePath, "utf-8"));
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (item): item is WatchProbe =>
        Boolean(item && typeof item === "object" && typeof item.id === "string" && typeof item.target === "string"),
    );
  } catch {
    return [];
  }
}

export function saveWatchProbes(probes: WatchProbe[], dir = AEOLUS_DIR): WatchProbe[] {
  mkdirSync(dir, { recursive: true });
  writeTextAtomic(getWatchProbesPath(dir), JSON.stringify(probes, null, 2) + "\n");
  return probes;
}

function validateProbeCommandSafety(cmd: string, cwd?: string): { ok: boolean; reason?: string } {
  const hit = staticScreenPermission(
    {
      rpcId: 0,
      sessionId: "watch-probe",
      toolCall: {
        title: "run_command",
        kind: "execute",
        rawInput: { command: cmd },
      },
      options: [],
    },
    { cwd },
  );
  if (hit && hit.decision === "deny") {
    return { ok: false, reason: hit.reason || "Blocked by hard-deny security floor" };
  }
  return { ok: true };
}

export function addWatchProbe(
  input: {
    name: string;
    target: string;
    kind?: WatchProbeKind;
    cwd?: string;
    intervalMinutes?: number;
    failureThreshold?: number;
    alertCooldownMinutes?: number;
    notifyOnRecovery?: boolean;
    alertOnChange?: boolean;
    urgent?: boolean;
    expectStatus?: number;
    expectSubstring?: string;
    enabled?: boolean;
  },
  dir = AEOLUS_DIR,
  now = new Date(),
): { ok: boolean; probe?: WatchProbe; message: string } {
  const name = input.name.trim().replace(/\s+/g, "-").slice(0, 40);
  const target = input.target.trim();
  if (!name || !target) {
    return { ok: false, message: "Usage: `/watch add <name> <https://url | shell-command>`" };
  }

  const kind: WatchProbeKind =
    input.kind ?? (/^https?:\/\//i.test(target) ? "http" : "cmd");

  if (kind === "http") {
    try {
      const u = new URL(target);
      if (u.protocol !== "http:" && u.protocol !== "https:") {
        return { ok: false, message: "HTTP probe URL must use `http://` or `https://`." };
      }
    } catch {
      return { ok: false, message: `Invalid URL \`${target}\`.` };
    }
  } else {
    const safety = validateProbeCommandSafety(target, input.cwd);
    if (!safety.ok) {
      return { ok: false, message: `Refused unsafe watch command: ${safety.reason}` };
    }
  }

  const probes = loadWatchProbes(dir);
  if (probes.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
    return { ok: false, message: `Watch probe \`${name}\` already exists. Remove it first or pick another name.` };
  }

  const clamp = (v: number | undefined, fb: number, min: number, max: number) =>
    Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v!))) : fb;

  const probe: WatchProbe = {
    id: `wp-${randomBytes(3).toString("hex")}`,
    name,
    kind,
    target,
    ...(input.cwd ? { cwd: input.cwd } : {}),
    enabled: input.enabled ?? true,
    intervalMinutes: clamp(input.intervalMinutes, 5, 1, 1440),
    failureThreshold: clamp(input.failureThreshold, 2, 1, 10),
    alertCooldownMinutes: clamp(input.alertCooldownMinutes, 30, 1, 1440),
    notifyOnRecovery: input.notifyOnRecovery ?? true,
    alertOnChange: input.alertOnChange ?? false,
    urgent: input.urgent ?? false,
    ...(input.expectStatus ? { expectStatus: input.expectStatus } : {}),
    ...(input.expectSubstring ? { expectSubstring: input.expectSubstring } : {}),
    createdAt: now.toISOString(),
    status: "unknown",
    consecutiveFailures: 0,
  };

  probes.push(probe);
  saveWatchProbes(probes, dir);
  return {
    ok: true,
    probe,
    message: `🛰 Added ${kind.toUpperCase()} watch probe \`${probe.name}\` (\`${probe.id}\` · every ${probe.intervalMinutes}m · threshold ${probe.failureThreshold}${probe.urgent ? " · 🚨 urgent" : ""}).`,
  };
}

export function removeWatchProbe(nameOrId: string, dir = AEOLUS_DIR): boolean {
  const key = nameOrId.trim().toLowerCase();
  const probes = loadWatchProbes(dir);
  const next = probes.filter(
    (p) => p.id.toLowerCase() !== key && p.name.toLowerCase() !== key,
  );
  if (next.length === probes.length) return false;
  saveWatchProbes(next, dir);
  return true;
}

export function updateWatchProbe(
  nameOrId: string,
  updater: (p: WatchProbe) => WatchProbe,
  dir = AEOLUS_DIR,
): WatchProbe | null {
  const key = nameOrId.trim().toLowerCase();
  const probes = loadWatchProbes(dir);
  const idx = probes.findIndex(
    (p) => p.id.toLowerCase() === key || p.name.toLowerCase() === key,
  );
  if (idx < 0) return null;
  const updated = updater({ ...probes[idx]! });
  probes[idx] = updated;
  saveWatchProbes(probes, dir);
  return updated;
}

function hashText(s: string): string {
  return createHash("sha256").update(s).digest("hex").slice(0, 16);
}

/**
 * Executes a single zero-token watch probe (HTTP fetch or bounded local shell command).
 */
export async function executeWatchProbe(
  probe: WatchProbe,
  opts?: {
    fetchFn?: WatchFetchFn;
    runCommand?: CommandRunner;
    timeoutMs?: number;
  },
): Promise<WatchProbeCheckOutcome> {
  const started = Date.now();
  const timeoutMs = opts?.timeoutMs ?? 8_000;

  if (probe.kind === "http") {
    const fetchImpl: WatchFetchFn =
      opts?.fetchFn ??
      (async (url, init) => {
        const res = await fetch(url, init);
        return {
          status: res.status,
          ok: res.ok,
          text: () => res.text(),
        };
      });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(probe.target, {
        method: "GET",
        signal: controller.signal,
        headers: { "User-Agent": "Aeolus-Watch/1.0" },
      });
      const body = redactSecrets((await res.text()).slice(0, 2000));
      const statusOk = probe.expectStatus ? res.status === probe.expectStatus : res.ok;
      const substrOk = probe.expectSubstring ? body.includes(probe.expectSubstring) : true;
      const ok = statusOk && substrOk;
      const durationMs = Date.now() - started;
      const summary = ok
        ? `HTTP ${res.status} (${durationMs}ms)`
        : !statusOk
          ? `HTTP ${res.status}${probe.expectStatus ? ` (expected ${probe.expectStatus})` : ""} (${durationMs}ms)`
          : `HTTP ${res.status} missing expected text "${probe.expectSubstring}"`;
      return {
        ok,
        summary,
        fingerprint: hashText(`${res.status}:${body.trim().slice(0, 400)}`),
        durationMs,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        summary: `HTTP error: ${redactSecrets(msg).slice(0, 160)}`,
        fingerprint: hashText(`err:${msg}`),
        durationMs: Date.now() - started,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  // `cmd` probe — re-verify hard-deny safety floor before every execution
  const safety = validateProbeCommandSafety(probe.target, probe.cwd);
  if (!safety.ok) {
    return {
      ok: false,
      summary: `Blocked unsafe probe command: ${safety.reason}`,
      fingerprint: hashText(`blocked:${safety.reason}`),
      durationMs: Date.now() - started,
    };
  }

  try {
    let res: { exitCode: number; stdout: string; stderr: string };
    if (opts?.runCommand) {
      res = await opts.runCommand(["bash", "-lc", probe.target]);
    } else {
      const proc = Bun.spawn(["bash", "-lc", probe.target], {
        cwd: probe.cwd,
        stdout: "pipe",
        stderr: "pipe",
      });
      const cmdTimeoutMs = Math.max(timeoutMs, 10_000);
      let timer: ReturnType<typeof setTimeout> | null = null;
      try {
        const exitCode = await Promise.race([
          proc.exited,
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => {
              try {
                proc.kill();
              } catch {
                // ignore
              }
              reject(new Error(`Probe command timed out after ${Math.round(cmdTimeoutMs / 1000)}s`));
            }, cmdTimeoutMs);
          }),
        ]);
        const [stdout, stderr] = await Promise.all([
          new Response(proc.stdout).text(),
          new Response(proc.stderr).text(),
        ]);
        res = { exitCode, stdout, stderr };
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    const out = redactSecrets((res.stdout || "").trim());
    const err = redactSecrets((res.stderr || "").trim());
    const combined = (out || err || "(no output)").slice(0, 300);
    const substrOk = probe.expectSubstring ? out.includes(probe.expectSubstring) : true;
    const ok = res.exitCode === 0 && substrOk;
    const durationMs = Date.now() - started;
    const summary = ok
      ? `exit 0 · ${combined.split("\n")[0]!.slice(0, 120)}`
      : `exit ${res.exitCode} · ${(err || out || "command failed").split("\n")[0]!.slice(0, 140)}`;
    return {
      ok,
      summary,
      fingerprint: hashText(`${res.exitCode}:${out.slice(0, 500)}`),
      durationMs,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      summary: `Command error: ${redactSecrets(msg).slice(0, 160)}`,
      fingerprint: hashText(`cmderr:${msg}`),
      durationMs: Date.now() - started,
    };
  }
}

function minutesSince(iso: string | undefined, now: Date): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return Math.max(0, (now.getTime() - ms) / 60_000);
}

/**
 * Evaluates all due watch probes (0 LLM tokens!) and returns ONLY state-transition events
 * (confirmed failures, recoveries, or opted-in output changes) that merit waking the LLM.
 */
export async function evaluateDueWatchProbes(opts?: {
  dir?: string;
  now?: Date;
  forceAll?: boolean;
  targetNameOrId?: string;
  fetchFn?: WatchFetchFn;
  runCommand?: CommandRunner;
}): Promise<WatchProbeRunReport> {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const now = opts?.now ?? new Date();
  const iso = now.toISOString();
  const probes = loadWatchProbes(dir);
  const events: WatchProbeEvent[] = [];
  const results: WatchProbeRunReport["results"] = [];
  let checkedCount = 0;
  let dirty = false;

  const filterKey = opts?.targetNameOrId?.trim().toLowerCase();

  for (let i = 0; i < probes.length; i++) {
    const p = probes[i]!;
    if (filterKey) {
      if (p.id.toLowerCase() !== filterKey && p.name.toLowerCase() !== filterKey) continue;
    } else if (!p.enabled) {
      continue;
    }

    if (!opts?.forceAll && !filterKey) {
      const elapsed = minutesSince(p.lastCheckedAt, now);
      if (elapsed !== null && elapsed < p.intervalMinutes) continue;
    }

    checkedCount++;
    dirty = true;
    const prevStatus = p.status;
    const prevFingerprint = p.lastFingerprint;
    const outcome = await executeWatchProbe(p, {
      fetchFn: opts?.fetchFn,
      runCommand: opts?.runCommand,
    });

    p.lastCheckedAt = iso;
    p.lastSummary = outcome.summary;
    p.lastFingerprint = outcome.fingerprint;

    let emittedEvent: WatchProbeEvent | undefined;

    if (outcome.ok) {
      p.consecutiveFailures = 0;
      if (prevStatus === "failing") {
        p.status = "ok";
        p.lastChangedAt = iso;
        if (p.notifyOnRecovery) {
          emittedEvent = {
            probe: { ...p },
            eventType: "recovery",
            summary: outcome.summary,
            urgent: false,
          };
          p.lastAlertedAt = iso;
        }
      } else {
        p.status = "ok";
        if (
          p.alertOnChange &&
          prevStatus === "ok" &&
          prevFingerprint &&
          prevFingerprint !== outcome.fingerprint
        ) {
          p.lastChangedAt = iso;
          const sinceAlert = minutesSince(p.lastAlertedAt, now);
          if (sinceAlert === null || sinceAlert >= p.alertCooldownMinutes) {
            emittedEvent = {
              probe: { ...p },
              eventType: "change",
              summary: outcome.summary,
              urgent: p.urgent,
            };
            p.lastAlertedAt = iso;
          }
        }
      }
    } else {
      p.consecutiveFailures += 1;
      if (p.consecutiveFailures >= p.failureThreshold) {
        const justTransitioned = prevStatus !== "failing";
        p.status = "failing";
        if (justTransitioned) p.lastChangedAt = iso;
        const sinceAlert = minutesSince(p.lastAlertedAt, now);
        const cooldownCleared =
          justTransitioned || sinceAlert === null || sinceAlert >= p.alertCooldownMinutes;
        if (cooldownCleared) {
          emittedEvent = {
            probe: { ...p },
            eventType: "failure",
            summary: `${outcome.summary} (${p.consecutiveFailures} consecutive failure(s))`,
            urgent: p.urgent,
          };
          p.lastAlertedAt = iso;
        }
      }
    }

    if (emittedEvent) {
      events.push(emittedEvent);
    }
    results.push({ probe: { ...p }, outcome, event: emittedEvent });
  }

  if (dirty) {
    saveWatchProbes(probes, dir);
  }

  return { checkedCount, events, results };
}

export function buildWatchAlertPulsePrompt(
  events: WatchProbeEvent[],
  opts?: { inQuietHours?: boolean; allowUrgentBreakGlass?: boolean },
): string {
  const inQuiet = Boolean(opts?.inQuietHours);
  const lines = [
    "[AEOLUS ZERO-TOKEN WATCH PROBE TRIGGER — INTERNAL]",
    `Detected ${events.length} watch probe event(s):`,
    ...events.map((ev) => {
      const icon = ev.eventType === "failure" ? "🔴 FAIL" : ev.eventType === "recovery" ? "🟢 RECOVERED" : "🟡 CHANGED";
      return `- [${icon}] \`${ev.probe.name}\` (${ev.probe.kind}: \`${ev.probe.target}\`)${ev.urgent ? " [URGENT]" : ""} — ${ev.summary}`;
    }),
    "",
    "Guided by your RUNBOOK.md, summarize what happened with crisp signal (and run 1-2 fast read-only diagnostic checks if helpful; never mutate without authorization).",
  ];

  if (inQuiet && opts?.allowUrgentBreakGlass) {
    lines.push(
      "QUIET HOURS ARE ACTIVE: Only wake the human if this is genuinely a P0 / urgent issue by including `<aeolus-urgent />` in your reply. Otherwise reply with ONLY `<aeolus-silent />` to stay quiet until morning.",
    );
  } else {
    lines.push(
      "If RUNBOOK.md considers this noise that doesn't warrant interrupting the human, reply with ONLY `<aeolus-silent />`.",
    );
  }

  return lines.join("\n");
}

export function formatWatchProbeList(dir = AEOLUS_DIR): string {
  const probes = loadWatchProbes(dir);
  if (probes.length === 0) {
    return [
      "🛰 **Zero-Token Watch Probes** — none configured yet.",
      "- Probes check HTTP endpoints or local commands for **0 LLM tokens** and only wake the agent on failure/change.",
      "- Examples:",
      "  `/watch add api https://example.com/health --urgent`",
      "  `/watch add svc systemctl --user is-active aeolus-remote.service`",
    ].join("\n");
  }
  const lines = [`🛰 **Zero-Token Watch Probes** (${probes.length})`];
  for (const p of probes) {
    const dot = !p.enabled ? "⏸" : p.status === "ok" ? "🟢" : p.status === "failing" ? "🔴" : "⚪";
    const flags = [
      `every ${p.intervalMinutes}m`,
      `thr ${p.failureThreshold}`,
      p.urgent ? "🚨 urgent" : "",
      p.alertOnChange ? "on-change" : "",
    ]
      .filter(Boolean)
      .join(" · ");
    lines.push(
      `- ${dot} **${p.name}** (\`${p.id}\` · ${p.kind}) — \`${p.target.slice(0, 70)}\` (${flags})${p.lastSummary ? `\n  · ${p.lastSummary}` : ""}`,
    );
  }
  lines.push(
    "",
    "_Commands: `/watch add <name> <url|cmd> [--urgent] [--every <m>] [--on-change]` · `/watch run [name]` · `/watch urgent <name> on|off` · `/watch toggle <name>` · `/watch rm <name>`_",
  );
  return lines.join("\n");
}

export interface WatchCommandOutcome {
  ok: boolean;
  message: string;
  runTarget?: string | "all";
}

export function applyWatchCommand(
  rawArgs: string,
  opts?: { dir?: string; cwd?: string },
): WatchCommandOutcome {
  const dir = opts?.dir ?? AEOLUS_DIR;
  const tokens = rawArgs.trim().split(/\s+/).filter(Boolean);
  const sub = (tokens[0] ?? "list").toLowerCase();

  if (sub === "list" || sub === "ls" || sub === "status") {
    return { ok: true, message: formatWatchProbeList(dir) };
  }

  if (sub === "run" || sub === "check" || sub === "test") {
    return {
      ok: true,
      message: "Running zero-token watch probe(s)…",
      runTarget: tokens[1]?.trim() || "all",
    };
  }

  if (sub === "tick") {
    return {
      ok: true,
      message: "Running due zero-token watch probe(s)…",
      runTarget: "due",
    };
  }

  if (sub === "rm" || sub === "remove" || sub === "del") {
    const key = tokens[1]?.trim();
    if (!key) return { ok: false, message: "Usage: `/watch rm <name|id>`" };
    const removed = removeWatchProbe(key, dir);
    return removed
      ? { ok: true, message: `Removed watch probe \`${key}\`.` }
      : { ok: false, message: `Watch probe \`${key}\` not found.` };
  }

  if (sub === "toggle" || sub === "on" || sub === "off") {
    const key = tokens[1]?.trim();
    if (!key) return { ok: false, message: `Usage: \`/watch ${sub} <name|id>\`` };
    const updated = updateWatchProbe(
      key,
      (p) => ({ ...p, enabled: sub === "on" ? true : sub === "off" ? false : !p.enabled }),
      dir,
    );
    if (!updated) return { ok: false, message: `Watch probe \`${key}\` not found.` };
    return {
      ok: true,
      message: `Watch probe \`${updated.name}\` is now **${updated.enabled ? "ON" : "PAUSED"}**.`,
    };
  }

  if (sub === "urgent") {
    const key = tokens[1]?.trim();
    const val = tokens[2]?.toLowerCase();
    if (!key) return { ok: false, message: "Usage: `/watch urgent <name|id> [on|off]`" };
    const updated = updateWatchProbe(
      key,
      (p) => ({
        ...p,
        urgent: val === "on" ? true : val === "off" ? false : !p.urgent,
      }),
      dir,
    );
    if (!updated) return { ok: false, message: `Watch probe \`${key}\` not found.` };
    return {
      ok: true,
      message: `🚨 Quiet-hours urgent break-glass for \`${updated.name}\` is now **${updated.urgent ? "ON" : "OFF"}**.`,
    };
  }

  if (sub === "add") {
    let rawName = tokens[1]?.trim() ?? "";
    let startIdx = 2;
    let explicitKind: WatchProbeKind | undefined;

    // Support both `watch add <name> <url|cmd>`, `watch add <name> http|cmd <target>`,
    // and `watch add http|cmd <name> <target>`.
    const firstLower = rawName.toLowerCase();
    if ((firstLower === "http" || firstLower === "cmd") && tokens[2] && tokens[3]) {
      explicitKind = firstLower;
      rawName = tokens[2]!.trim();
      startIdx = 3;
    }

    const name = rawName;
    const targetParts: string[] = [];
    let urgent = false;
    let alertOnChange = false;
    let intervalMinutes: number | undefined;
    let failureThreshold: number | undefined;

    for (let i = startIdx; i < tokens.length; i++) {
      const tok = tokens[i]!;
      if (tok === "--urgent") {
        urgent = true;
      } else if (tok === "--on-change" || tok === "--change") {
        alertOnChange = true;
      } else if ((tok === "--every" || tok === "--interval") && tokens[i + 1]) {
        const n = Number.parseInt(tokens[++i]!, 10);
        if (Number.isFinite(n)) intervalMinutes = n;
      } else if (tok === "--threshold" && tokens[i + 1]) {
        const n = Number.parseInt(tokens[++i]!, 10);
        if (Number.isFinite(n)) failureThreshold = n;
      } else {
        targetParts.push(tok);
      }
    }

    if (
      !explicitKind &&
      targetParts.length >= 2 &&
      (targetParts[0]!.toLowerCase() === "http" || targetParts[0]!.toLowerCase() === "cmd")
    ) {
      const maybeKind = targetParts[0]!.toLowerCase() as WatchProbeKind;
      if (maybeKind === "cmd" || /^https?:\/\//i.test(targetParts[1]!)) {
        explicitKind = maybeKind;
        targetParts.shift();
      }
    }

    const res = addWatchProbe(
      {
        name,
        ...(explicitKind ? { kind: explicitKind } : {}),
        target: targetParts.join(" "),
        cwd: opts?.cwd,
        urgent,
        alertOnChange,
        intervalMinutes,
        failureThreshold,
      },
      dir,
    );
    return { ok: res.ok, message: res.message };
  }

  return {
    ok: false,
    message:
      "Unknown `/watch` subcommand. Try: `list`, `add <name> <url|cmd> [--urgent] [--every <m>]`, `run [name]`, `urgent <name> on|off`, `toggle <name>`, or `rm <name>`.",
  };
}
