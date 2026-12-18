# Aeolus Fleet — Extended Playbook & Checklists

Companion operational reference for [`aeolus-fleet`](../SKILL.md). Includes ready-to-use delegation brief templates, parallel fan-out blueprints, council framing examples, and mission recovery runbooks.

---

## 1. Specialist Routing Guide (`invoke_subagent`)

Pick the exact real subagent matched to the work type:

| Subagent | Best Used For | Default Write Posture |
|---|---|---|
| `research` | Fast multi-file codebase exploration, log hunting, doc surveys keeping raw text out of main context. | Read-only |
| `aeolus-researcher` | Deep technical/web research, competitive or library evaluation, structured evidence memos. | Read-only |
| `aeolus-engineer` | Scoped implementation, refactors, bug fixes, and targeted test execution on owned files. | Scoped write (disjoint paths) |
| `aeolus-ops` | Service diagnostics, systemd/port/disk/log triage, watch/flow health checks. | Read-only first; write only if authorized |
| `aeolus-writer` | Release notes, RFCs, announcements, editorial tightening from a verified fact sheet. | Draft-only (no external sends) |
| `aeolus-gamedev` | Game architecture, mechanics, shaders, level/loop implementation, playtest tooling. | Scoped write (disjoint paths) |
| `image-generator` | Sprites, visual assets, concept art, or illustration generation tasks. | Asset output path only |
| `self` | Homogeneous parallel sub-tasks requiring the same general reasoning profile as the parent. | Explicitly scoped per brief |

---

## 2. Airtight Delegation Brief Templates

### Template A: Read-Only Codebase Survey (`research` / `aeolus-researcher`)
```text
Objective: Map every place where watch probe state transitions trigger flow evaluation.
Scope: Read-only inspection under src/store/ (focus on watchProbes.ts and flows.ts).
Boundary: Do NOT edit files or run mutating commands.
Return format (<=12 bullets):
- Entry functions with exact file paths and line ranges.
- State transitions handled (watch_fail, watch_recover, watch_change).
- How incident deduplication and cooldowns interact.
- Any gaps or edge cases observed.
```

### Template B: Parallel Scoped Engineering (`aeolus-engineer` x2 — Disjoint Ownership)
```text
Worker 1 (aeolus-engineer):
- Objective: Add unit tests for watch_recover clearing activeIncidents and retryAfterAt.
- Owned files (WRITE allowed ONLY here): tests/flows.test.ts
- Read-only reference: src/store/flows.ts
- Done criteria: `bun test tests/flows.test.ts` passes with 0 failures.
- Return: Summary of added test cases + exact test pass count.

Worker 2 (aeolus-engineer):
- Objective: Update CLI help text for `aeolus watch` subcommands.
- Owned files (WRITE allowed ONLY here): src/cli/watchHelp.ts
- Read-only reference: src/store/watchProbes.ts
- Done criteria: `bun test tests/watchHelp.test.ts` passes and typecheck succeeds.
- Return: Exact changed lines + command verification output.
```

Because Worker 1 and Worker 2 own strictly disjoint files, both run in parallel with zero merge conflict risk.

---

## 3. Cross-Profile Fleet Delegation & Councils

### A. Host Fleet Inspection & Targeted Ask
Always check live fleet topology before delegating across profiles:

```text
# 1. Inspect available profiles, PIDs, ports, open threads, and ESTOP state
aeolus_fleet_status()

# 2. Delegate a self-contained question to an active specialist profile
aeolus_fleet_ask(
  profile="engineer",
  task="Confirm whether the staging migration #42 rollback script is idempotent on Postgres 16.",
  context="Evaluating cutover risk for billing-api v2.4 release window on 2026-12-19."
)
```

**Guardrails:**
- Respect ESTOP: if `aeolus_fleet_status` reports ESTOP active on a profile, do not call `aeolus_fleet_ask` on it.
- Keep `context` compact (<=5 sentences); never paste full session histories or credentials.

### B. Multi-Specialist Council (`aeolus_fleet_council`)
Use councils when a real architectural, product, or operational tradeoff benefits from independent lenses:

```text
aeolus_fleet_council(
  question="Should watch_fail flows default to single-shot incident alerts with manual reset or automatic reset on watch_recover?",
  seats=["code-reviewer", "incident-sre", "chief-of-staff"],
  context="Profiles run unattended on Telegram/Discord; noisy repeat alerts cause operators to mute notifications, while missed second outages risk undetected downtime."
)
```

**When NOT to convene a council:**
- Single deterministic lookup ("what port is the daemon on?").
- Straightforward mechanical refactor with an already-agreed spec.
- Urgent active outage triage where speed and direct read-only diagnostics beat deliberation.

---

## 4. Dynamic Parallel Workflows (`run_workflow`)

Use `run_workflow` when orchestrating structured batch fan-out (for example, auditing 8 repositories, validating a batch of skill directories, or running map-reduce summarization over partitioned files):

1. **Partition cleanly:** Define deterministic, non-overlapping shards upfront.
2. **Bound concurrency & cost:** Cap batch size and per-item token/output limits inside the workflow script.
3. **Collect structured JSON results:** Have each step return machine-checkable pass/fail status alongside compact findings so the parent can verify 100% completion without re-reading raw logs.
4. **Fail loudly on partial errors:** Never silently drop failed shard results; report exact failed items alongside successes.

---

## 5. Disk-Checkpointed Mission Runbook (`aeolus_mission`)

### Starting a Bounded Mission
```text
# Check existing missions first so you never launch a duplicate
aeolus_mission(action="list")

# Start with conservative step cap and clear done criteria in goal
aeolus_mission(
  action="start",
  goal="Audit all 5 Batch 3 skills in plugins/aeolus-guard/skills/, fix any lint or security audit issues, and stop once all 5 pass Grade A with 0 findings.",
  maxSteps=6,
  intervalMinutes=5
)
```

### Checking, Unblocking, and Resuming Safely
```text
# 1. Inspect checkpoint state before touching a running/paused/blocked mission
aeolus_mission(action="status", id="<mission-id>")

# 2. If waiting on operator decision, answer concisely
aeolus_mission(action="reply", id="<mission-id>", reply="Approved: apply option B and keep existing public API unchanged.")

# 3. Pause or resume intentionally (only after reconciling uncertain side effects)
aeolus_mission(action="pause", id="<mission-id>")
aeolus_mission(action="resume", id="<mission-id>")

# 4. Cancel cleanly if superseded
aeolus_mission(action="cancel", id="<mission-id>")
```

### Pre-Resume Safety Check
Before calling `aeolus_mission(action="resume", id=...)` after a daemon restart or error:
- Confirm the workspace path and git status (`git status --short`) match the checkpoint's expectations.
- Confirm whether the interrupted step performed any external side effect (GitHub issue, PR push, webhook, email) by checking the destination directly.
- If the mission goal changed, cancel the stale mission instead of overloading it with contradictory replies.

---

## 6. Executive Synthesis Template

Use this crisp structure when reporting back after multi-agent orchestration:

```markdown
### Executive Synthesis
- **Outcome:** <1-sentence bottom line + overall pass/fail status>

### Consensus / Verified Deliverables
- `<agent / seat>`: <concrete output, exact file path, verified command/test result>

### Sharpest Disagreements / Open Tradeoffs
- <Seat A vs Seat B on specific risk, latency, or complexity tradeoff>

### Recommended Next Move
1. <Single prioritized action with exact owner/scope and rollback note>

### Unverified / Remaining Blockers
- <Explicit list of anything not yet verified, or "None">
```

---

## 7. Pre-Dispatch Orchestration Checklist

- [ ] Confirmed cheapest effective topology (direct turn ruled out before spawning children).
- [ ] Every parallel writer brief specifies strictly disjoint owned file paths.
- [ ] Read-only vs write boundary and exact verification command stated in every brief.
- [ ] Zero polling loops or shell `sleep` timers; relying strictly on reactive wakeup.
- [ ] Checked `aeolus_fleet_status` (ESTOP/health) before `aeolus_fleet_ask` and `aeolus_mission(action="list")` before starting a new mission.
- [ ] Raw child transcripts distilled into an executive synthesis with verified attribution.
