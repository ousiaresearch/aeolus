---
name: aeolus-watch
description: Design low-noise uptime probes, event-driven flows, read-only incident triage, and safe recovery across Aeolus watch probes and daemons. Use when setting up monitoring, investigating outages, or automating alerts.
version: 1.0.0
author: Ousia Research
license: MIT
---

# Aeolus Watch — Monitoring, Flows, and Safe Incident Triage

Operational discipline for **The Far Watch**: zero-token health probes, deduplicated event-driven flows, strict read-only triage before any remediation, and honest post-incident recovery verification.

For probe templates, flow recipes, incident checklists, and worked outage scenarios, see [Extended Playbook & Checklists](./references/playbook.md).

## Real Surface Inventory

Verify the active profile and live runtime before mutating watches, flows, or services:

| Surface | Tool / Command | Role & Cost |
|---|---|---|
| Watch probes | `aeolus watch list\|add\|run\|toggle\|urgent\|rm` | Zero-LLM-token HTTP or bounded local command probes (`watch-probes.json`). |
| Event flows | `aeolus_flow` / `aeolus flow list\|add\|toggle\|history\|rm` | Trigger-to-action pipelines (`flows.json`, audit trail in `flows-audit.jsonl`). |
| External alerts | `aeolus_notify_channel` | Secret-scrubbed webhook dispatch to Discord or Slack (`discord` \| `slack` \| `auto`). |
| Daemon health | `aeolus daemon status` | Inspect live gateway/remote service PID, profile, and transport status. |
| Host diagnostics | `aeolus doctor` | Read-only installation/runtime check (`--fix` mutates state — never run implicitly). |
| Deep triage | `aeolus-ops` subagent | Specialist delegation for read-only service, log, port, disk, and process inspection. |

Always place global CLI flags before subcommands: `aeolus --profile <name> watch list`. Never confuse the current working directory with the active Aeolus profile.

## 1. Designing Low-Noise Probes

A watch probe checks a deterministic signal on a schedule without invoking an LLM. Separate **detection** (zero-token probe) from **reasoning** (optional downstream triage).

### Probe Selection Decision Tree

1. **HTTP/HTTPS endpoint available?** (health route, status page, API readiness endpoint)
   - Prefer an HTTP probe (`aeolus watch add <name> https://service.example/health --every <m>`).
   - Pick a lightweight read-only endpoint that verifies real readiness (not just a static 200 landing page) without triggering side effects.
   - Use `--on-change` only when tracking intentional content changes (releases, feeds, status text), never on endpoints with dynamic timestamps or request IDs.
2. **Local service, socket, or resource check needed?** (systemd unit, TCP port check, disk watermark)
   - Use a bounded, strictly read-only command probe (`aeolus watch add svc systemctl --user is-active aeolus-remote.service`).
   - **Critical safety distinction:** A command probe still executes local code on every interval even though it spends zero model tokens. Keep probe commands strictly read-only, deterministic, fast (<5s), and free of mutating flags or untrusted remote input.
   - Never execute commands parsed from an HTTP response, RSS feed, webhook payload, or log line.
3. **Threshold & cadence calibration**
   - Set `--every <m>` proportional to impact (e.g., 1–5m for critical public APIs, 15–60m for background jobs).
   - Rely on `failureThreshold` (consecutive failures before alerting) to absorb single-packet blips instead of paging on every transient timeout.
   - Mark `--urgent` only for actionable production or owner-critical failures; noisy urgent probes train operators to mute real outages.

## 2. Event-Driven Flows & Incident State Machine

Connect watch transitions to actions with `aeolus_flow` (or `aeolus flow`). Supported triggers are `watch_fail`, `watch_recover`, `watch_change`, `webhook`, `mission_done`, `mission_blocked`, and `schedule`. Supported actions are `notify`, `briefing`, `recall_sync`, `start_mission`, `run_council`, and `prompt`.

### Incident-to-Recovery Lifecycle

Model every monitored service through explicit state transitions:

```text
OK ──(consecutive failures >= threshold)──> FAILURE (incident open, alert once)
 │                                              │
 │                                              ├── repeat watch_fail while open: DEDUPLICATED (silent)
 │                                              │
 └──────────(probe passes again)──────────< RECOVERY (watch_recover fires; clears activeIncidents)
```

- **Deduplication (`activeIncidents`):** A `watch_fail` flow alerts once per unresolved incident per normalized source rather than spamming on every poll tick.
- **Clean recovery reset:** When `watch_recover` arrives for that source, Aeolus clears the open incident entry, `lastTriggeredAt`, and `retryAfterAt` on matching `watch_fail` flows. Pair every critical `watch_fail` notify flow with a matching `watch_recover` notify flow so operators know when an outage closes—and so the next distinct outage alerts immediately.
- **Separate retry backoff from completion cooldown:**
  - `retryAfterAt` handles short transient retries when an executor returns `busy` — it must **never** consume the flow's completion `cooldownSec`.
  - `lastTriggeredAt` + `cooldownSec` throttles repeat executions only after an action actually runs (`completed`), preventing alert storms without silencing an alert that was merely deferred by a busy worker.
- **Inspect flow outcomes honestly:** Check `aeolus_flow` with `args: "history"` (backed by `flows-audit.jsonl`). Treat the five outcome tags distinctly: `completed`, `busy`, `missing_executor`, `partial`, and `failed`. A `busy` skip or `partial` outcome is not a delivered alert.
- **Quota awareness on AI actions:** `notify`, `briefing`, and `recall_sync` are cheap/deterministic; `prompt`, `start_mission`, and `run_council` consume first-party `agy` quota. Never attach `run_council` or broad `prompt` actions to flapping probes.

## 3. Strict Blast-Radius Discipline During Triage

When an alert fires or an operator reports an outage, follow a strict **read-only-first** sequence. Do not restart daemons, run `aeolus doctor --fix`, edit configs, or re-run jobs before establishing root cause.

### Phase A — Read-Only Evidence Gathering (Mandatory First)

Delegate broad multi-command host inspection to `aeolus-ops` when investigating complex runtime failures, or execute tightly bounded read-only checks directly:

1. **Identity & scope:** Confirm profile (`--profile`), workspace, service name, and process owner. Run `aeolus daemon status` and `aeolus doctor` (without `--fix`).
2. **Process & service state:** Check whether the expected PID/unit is running, recently restarted, or crash-looping (`systemctl --user status`, `ps`, uptime).
3. **Ports & health:** Verify listening sockets (`ss -tlnp` / loopback vs external bind) and test the local health endpoint directly with bounded timeouts.
4. **Logs (bounded & redacted):** Read only the relevant tail (`journalctl --user -u <unit> -n 80 --no-pager` or targeted log slice). Never dump entire environment blocks, bearer tokens, webhook URLs, or private transcripts into chat or channel alerts.
5. **Host resources:** Inspect disk usage (`df -h`), inodes (`df -i`), memory/swap (`free -m`), and load averages to rule out OOM kills or full-disk write failures.
6. **Watch & flow ledger:** Check `aeolus watch list` and `aeolus_flow` (`args: "history"`) to verify whether the failure is isolated, flapping, or cascading across probes.

### Phase B — Scoped Remediation & Approval Gate

- **Pause before mutating:** Present the verified diagnosis, exact failing layer (transport, process, upstream dependency, config, or resource exhaustion), proposed fix, blast radius, and rollback path before making state changes—unless the user explicitly pre-authorized remediation.
- **Never auto-replay uncertain external effects after crashes:** If a daemon, flow, or mission crashed mid-flight after calling an external API, webhook, email, or payment/deployment endpoint, **inspect the remote target first**. Never blindly re-trigger a failed flow or restart a duplicate poller to compensate for a missed run.
- **Smallest reversible fix:** Prefer restarting one verified unit or fixing one confirmed config key over broad `--fix` sweeps or rebooting unrelated services. Never weaken security posture (no `--yolo`, no binding private services to `0.0.0.0`, no editing allowlists just to debug).

### Phase C — Recovery Verification & Post-Incident Report

After any authorized fix, verify end-to-end across all five status boundaries:
1. **Configured:** Intended unit/probe/flow config matches disk.
2. **Admitted:** Service started under the expected profile and executable path.
3. **Ran:** Fresh probe execution (`aeolus watch run <name>`) succeeds cleanly.
4. **Effect confirmed:** Real endpoint/socket responds healthy over multiple checks (not a one-shot stale cache).
5. **Delivered:** Recovery notification reached the intended destination (`aeolus_notify_channel` or Telegram) if external alerting is active.

## 4. Failure Modes & Anti-Patterns

| Failure Mode | Symptom | Root Prevention |
|---|---|---|
| Flapping alert storm | Repeated notifications every 2 minutes | Raise `failureThreshold`, add `cooldownSec`, and rely on `watch_fail`/`watch_recover` incident deduplication. |
| Masked follow-up outage | Service recovers then fails again with no alert | Ensure `watch_recover` clears `activeIncidents`, `lastTriggeredAt`, and `retryAfterAt` on the source. |
| Duplicate poller / double sends | Two alerts or duplicate webhook side effects | Check `aeolus daemon status` and active PIDs before starting any service; reconcile remote state before retrying. |
| Mutating probe side effects | Watch probe modifies DB/API state every interval | Restrict probes to idempotent HTTP GET/HEAD or strictly read-only local commands. |
| Blind restart hiding root cause | Service restarts and crashes again 10m later | Capture bounded logs, exit code, and disk/memory state in Phase A before touching the process. |
| Quota burn on noisy trigger | Flow invokes `prompt`/`start_mission` on flapping probe | Route `watch_fail` to `notify` first; reserve AI triage actions for high-signal, cooldown-protected incidents. |
| Leaking sensitive data in alerts | Webhook posts raw env dumps or private payloads | Keep alert summaries compact and factual; rely on `aeolus_notify_channel` secret scrubbing plus manual review. |

## 5. Structured Post-Incident Report Format

Close every resolved incident with a compact, verifiable summary:
- **Incident & Scope:** Service/probe name, profile, start/recovery timestamps (UTC), and user-visible impact.
- **Root Cause:** Verified failing layer with direct evidence (exit code, HTTP status, disk %, or log line).
- **Actions Taken:** Exact read-only checks and authorized remediation steps (with rollback note if config changed).
- **Verification:** Fresh probe result, `aeolus daemon status` confirmation, and delivery check.
- **Follow-Up Hardening:** Concrete probe threshold, flow cooldown, or resource guard adjustment (only if warranted).
