# Aeolus Watch — Extended Playbook & Checklists

Companion operational reference for [`aeolus-watch`](../SKILL.md). Contains concrete probe recipes, event-driven flow patterns, read-only triage matrices, and worked incident scenarios.

---

## 1. Probe Design Recipes

### A. Public or Internal HTTP Readiness Probe
Use for APIs, webhooks, or dashboards with an idempotent health route:

```bash
aeolus --profile prod watch add api-health https://api.example.com/healthz --every 5 --urgent
aeolus --profile prod watch list
aeolus --profile prod watch run api-health
```

**Checklist before saving:**
- Endpoint is read-only (`GET`) and does not enqueue work or mutate state.
- Response latency is normally <1s so timeouts unambiguously indicate degradation.
- `--urgent` is set only if an operator truly needs immediate interruption.

### B. Local Daemon / Systemd Unit Probe
Use when monitoring a local Aeolus service or companion worker:

```bash
aeolus --profile prod watch add remote-svc systemctl --user is-active aeolus-remote.service --every 5 --urgent
```

**Safety checks for command probes:**
- Command performs inspection only (`is-active`, `ss`, `df`, `pgrep`), never restarts or cleans files.
- No shell expansion of external/untrusted data.
- Bounded execution time; exits `0` on healthy and non-zero on unhealthy.

### C. Change-Detection Probe (`--on-change`)
Use for static feeds, release endpoints, or status JSON whose hash only changes on real updates:

```bash
aeolus --profile prod watch add release-feed https://status.example.com/version.json --every 30 --on-change
```

**Avoid `--on-change` when:**
- The page injects per-request nonces, server timestamps, or rotating ad/tracking tokens (every poll will look like a change).

---

## 2. Event-Driven Flow Patterns (`aeolus_flow` & `aeolus_notify_channel`)

### Pattern 1: Paired Failure + Recovery Alerting (Zero Quota)
Always register both directions so operators see incident closure and `watch_recover` resets incident state cleanly:

```text
Tool: aeolus_flow
args: "add prod-down on watch_fail match api-health -> notify [ALERT] {{source}} failed: {{summary}}"

Tool: aeolus_flow
args: "add prod-up on watch_recover match api-health -> notify [RECOVERED] {{source}} healthy: {{summary}}"
```

To mirror high-severity incidents to Discord or Slack directly during active triage:

```text
Tool: aeolus_notify_channel
channel: "auto"
title: "Incident Opened: api-health"
message: "api-health failed 3 consecutive checks (HTTP 503). Read-only triage underway; no restarts issued yet."
```

### Pattern 2: Mission Blocker Escalation
Alert immediately when an autonomous mission pauses for operator input:

```text
Tool: aeolus_flow
args: "add mission-help on mission_blocked -> notify Mission blocked ({{source}}): {{summary}}"
```

### Pattern 3: Gated AI Triage (Use Sparingly)
Only attach a `prompt` or `start_mission` action after confirming the probe is stable and cooldown-protected:

1. Verify `aeolus watch list` shows zero flapping over 24h.
2. Pair `watch_fail` with a read-only triage prompt explicitly forbidding restarts or external sends.
3. Inspect `aeolus_flow` with `args: "history"` after the first trigger to verify outcome status (`completed` vs `busy` vs `failed`).

### Reading Flow Audit Outcomes

| Outcome | Meaning | Operator Action |
|---|---|---|
| `completed` | Action executed and returned success; completion cooldown now applies. | Verify remote destination if delivery matters. |
| `busy` | Worker/executor was busy; short `retryAfterAt` backoff scheduled without burning `cooldownSec`. | Wait for retry or inspect why the worker is saturated; do not manually duplicate immediately. |
| `missing_executor` | Runtime lacks the handler for that action kind (e.g., offline CLI tick without live channel executor). | Check `aeolus daemon status` and confirm the right daemon owns the flow. |
| `partial` | Some actions in a multi-action flow succeeded and others failed. | Inspect per-action outputs in `flows-audit.jsonl` before retrying only the missing step. |
| `failed` | Executor threw or returned an error. | Diagnose underlying cause (auth, network, target config) before re-enabling. |

---

## 3. Read-Only Triage Decision Matrix

Run these layers in order before proposing any change:

| Layer | Read-Only Commands / Checks | What It Proves or Rules Out |
|---|---|---|
| 1. Profile & runtime | `aeolus daemon status`, `aeolus doctor`, `command -v aeolus` | Confirms exact binary, profile path, and whether the intended unit is up. |
| 2. Process health | `systemctl --user status <unit>`, `ps -ef \| grep aeolus` | Distinguishes crashed vs hung vs duplicate poller processes. |
| 3. Socket & HTTP | `ss -tlnp`, bounded `curl -fsS --max-time 5 http://127.0.0.1:<port>/health` | Separates process liveness from bind address, tunnel, or reverse-proxy issues. |
| 4. Bounded logs | `journalctl --user -u <unit> -n 80 --no-pager` | Surfaces stack traces, OOM signals (`SIGKILL`), auth errors, or upstream 5xx codes. |
| 5. Host resources | `df -h`, `df -i`, `free -m`, `uptime` | Catches full disk/inodes (breaks SQLite/JSON atomic writes) or memory pressure. |
| 6. Flow & watch state | `aeolus watch list`, `aeolus_flow(args="history")` | Reveals whether failure is isolated to one probe, flapping, or stuck on `busy`. |

### Delegating Complex Triage to `aeolus-ops`
When an outage spans multiple host layers, delegate with a strict read-only boundary:

- **Scope:** Name the exact profile, service unit, failing probe, and incident timestamp.
- **Boundary:** "Read-only diagnostics only. Do NOT restart services, edit files, run `--fix`, or post external notifications."
- **Deliverable:** Failing layer, top 3 evidence lines (redacted), resource check (`df`/`free`), and a single recommended remediation with rollback steps.

---

## 4. Worked Incident Scenarios

### Scenario A: Flapping HTTP Probe Triggering Repeated Alerts
- **Observation:** `api-health` alternates OK/FAIL every 3 minutes; operators report noisy alerts.
- **Triage:** Run `aeolus watch list` and `aeolus_flow(args="history")`. Confirm HTTP checks time out right at the edge during periodic GC pauses.
- **Fix (after approval):** Increase probe interval/threshold or point at a dedicated lightweight readiness route; confirm `watch_fail` flow has sensible `cooldownSec` and paired `watch_recover`.
- **Verification:** Run `aeolus watch run api-health` across consecutive cycles and verify zero false alerts in `flows-audit.jsonl`.

### Scenario B: Daemon Crash Mid-Flow With Uncertain External Side Effect
- **Observation:** `aeolus daemon status` shows the remote daemon restarted 4 minutes ago; `flows-audit.jsonl` has no `completed` entry for a webhook/email flow triggered right before the crash.
- **Rule:** Do **not** blindly replay the flow.
- **Triage:** Check the destination channel/inbox or remote API audit log first to determine whether the outbound request actually landed before the process died.
- **Resolution:**
  - If the remote target received it: record reconciliation in the incident note; do not resend.
  - If the remote target has no record: trigger a single clean manual send via `aeolus_notify_channel` (or authorized replay) and confirm delivery.

### Scenario C: Disk Full Causing Silent State Write Failures
- **Observation:** Watch probes fail with write errors or flows fail to persist `flows-audit.jsonl`.
- **Triage:** `df -h` shows `/` at 100% due to unrotated build artifacts or large logs.
- **Fix (after approval):** Identify the exact offending directory with bounded `du -sh` inspection, get approval before deleting any user/project artifacts, free space cleanly, verify `aeolus doctor` and `aeolus watch run`, and add a read-only disk-headroom watch probe if warranted.

---

## 5. Pre-Closure Verification Checklist

- [ ] Active profile and workspace confirmed (`--profile` matches the affected service).
- [ ] Root cause backed by observed evidence (not guessed from symptoms).
- [ ] No duplicate daemon/poller processes left running (`aeolus daemon status`).
- [ ] Uncertain external effects reconciled at destination before any retry.
- [ ] Fresh `aeolus watch run <name>` passed and `watch_recover` cleared `activeIncidents`.
- [ ] Post-incident summary delivered with redacted evidence and clear follow-ups.
