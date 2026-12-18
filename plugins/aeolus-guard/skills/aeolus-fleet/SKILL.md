---
name: aeolus-fleet
description: Orchestrate Aeolus subagents, fleet profiles, multi-specialist councils, checkpointed missions, and parallel Python workflows with strict quota discipline. Use when coordinating multi-agent work, delegating, or managing missions.
version: 1.0.0
author: Ousia Research
license: MIT
---

# Aeolus Fleet — Multi-Agent Orchestration, Councils, and Missions

Orchestrate specialists across a single workspace or the host-wide Aeolus fleet using the **cheapest effective topology**. Every spawned child, council seat, and autonomous mission tick spends first-party `agy` quota: pick the lightest mechanism that cleanly solves the problem, write airtight delegation briefs with disjoint write ownership, rely on reactive wakeups instead of polling, and synthesize outputs into decisive action.

For delegation brief templates, council framing patterns, mission checkpoint runbooks, and `run_workflow` fan-out examples, see [Extended Playbook & Checklists](./references/playbook.md).

## Real Surface Inventory

| Mechanism | Real Tool / Subagent | Scope & Built-In Safeguards |
|---|---|---|
| Fleet topology check | `aeolus_fleet_status` | Zero-LLM-token read of all host Aeolus profiles (roles, live PIDs, ports, presence, open threads, ESTOP state). |
| Cross-profile delegation | `aeolus_fleet_ask` | `profile`, `task`, optional `context`. Enforces hop limits, cycle detection, ESTOP guards, and secret-redacted attribution. |
| Multi-specialist council | `aeolus_fleet_council` | `question`, optional `seats` (2–4 profiles or starter lenses), optional `context`, `skipSynthesis`. Synthesizes Consensus, Sharpest Disagreements, and Recommended Next Move. |
| Autonomous missions | `aeolus_mission` | `action` (`list` \| `start` \| `status` \| `pause` \| `resume` \| `reply` \| `cancel`), `goal`, `id`, `reply`, `maxSteps` (1–25, default 8), `intervalMinutes` (default 5). Disk-checkpointed ticks on `agy` quota. |
| In-session subagents | `invoke_subagent` | Real specialists: `aeolus-engineer`, `aeolus-researcher`, `aeolus-ops`, `aeolus-writer`, `aeolus-gamedev`, `research`, `image-generator`, `self`. |
| Parallel fan-out scripts | `run_workflow` | Dynamic Python orchestration for structured parallel fan-out, map-reduce batches, or deterministic multi-step pipelines. |

## 1. Topology Selection Matrix (Always Pick the Cheapest Fit)

Never launch a 4-seat council for a deterministic file lookup, and never start an autonomous mission for a 30-second edit. Walk down this matrix from cheapest to heaviest:

| Need | Best Topology | Why |
|---|---|---|
| Single file read, status check, or 1–2 tool calls | **Direct single turn** (no child agent) | Zero orchestration overhead; keeps first-party prompt cache hot. |
| Broad multi-file codebase survey or long doc ingestion | `invoke_subagent` -> `research` or `aeolus-researcher` | Isolates raw file dumps in a disposable context; returns only a compact summary. |
| Bounded specialist execution (code edit, host triage, editorial draft, game/asset work) | `invoke_subagent` -> `aeolus-engineer` \| `aeolus-ops` \| `aeolus-writer` \| `aeolus-gamedev` \| `image-generator` | Focused toolset and persona; clean single-owner accountability. |
| 3+ independent parallel workstreams with disjoint file ownership | Parallel `invoke_subagent` calls or `run_workflow` | Cuts wall-clock latency via fan-out/fan-in without file conflicts. |
| Consulting another persistent Aeolus profile on this host | `aeolus_fleet_status` -> `aeolus_fleet_ask` | Reuses that profile's dedicated memory, workspace, and specialist persona safely across hop/ESTOP guards. |
| High-stakes architectural, product, or incident tradeoff with genuine ambiguity | `aeolus_fleet_council` (2–4 seats) | Independent parallel perspectives before synthesis prevents single-lens groupthink. |
| Long-running multi-step objective spanning pauses, blockers, or scheduled ticks | `aeolus_mission` (`start` / `status` / `reply` / `resume`) | Persists checkpoints to disk and pauses cleanly for operator input when blocked. |

## 2. Writing Airtight Delegation Briefs

Vague delegation produces duplicate exploration, merge conflicts, and wasted quota. Every `invoke_subagent`, `aeolus_fleet_ask`, or `run_workflow` child brief MUST specify six elements:

1. **Exact objective:** One concrete question or deliverable (never "look into the repo").
2. **Scoped context:** Relevant file paths, branch/profile, and verified facts—never dump an entire chat transcript into a child agent.
3. **File & surface ownership:** List exact directories/files this child owns. When fanning out parallel writers, enforce **strictly disjoint write sets** (zero overlapping files between sibling agents).
4. **Read-only vs write boundary:** Explicitly declare whether the child may edit files, run mutating commands, or invoke external tools (default to read-only for `research`, `aeolus-researcher`, and initial `aeolus-ops` triage).
5. **Verification requirement:** Exact command or test the child must run before reporting done (e.g., unit test command, lint check, or schema check).
6. **Compact return contract:** Cap the output format (e.g., "Return <=15 bullets: changed paths, test result, and any blockers").

## 3. Reactive Wakeup & Non-Polling Discipline

Aeolus delivers subagent messages and background task completions automatically via reactive wakeup:

- **Never poll in a loop:** Do not call `sleep`, repeat status commands in a tight loop, or burn turns asking "are you done yet?" while waiting for parallel subagents or background workflows.
- **Launch and yield (or do independent work):** Dispatch independent sibling workers in parallel, perform any non-overlapping local prep if needed, and end the turn cleanly so the runtime wakes you as soon as results arrive.
- **Inspect state cleanly on wakeup:** If a child appears stalled after a real timeout notification, inspect task/mission status once (`aeolus_mission(action="status", id=...)` or `aeolus_fleet_status`) before deciding to intervene or cancel.

## 4. Quota & Child-Cost Discipline

Multi-agent orchestration multiplies token and quota consumption quickly—treat every child invocation as budgeted compute:

- **Zero recursive status calls:** Never spawn a subagent or `aeolus_fleet_ask` just to check daemon status, list files, or run simple arithmetic.
- **Cap council seats tightly:** Use 2–3 targeted `seats` (e.g., `["code-reviewer", "incident-sre"]`) for routine architecture checks; reserve 4 seats for irreversible high-impact decisions. Pass `skipSynthesis: true` only if you plan to synthesize directly without an extra moderator pass.
- **Check `aeolus_fleet_status` before cross-profile asks:** Confirm the target profile exists, is healthy, and is not in **ESTOP** before calling `aeolus_fleet_ask`. Never try to work around ESTOP or hop limits.
- **Bound autonomous missions:** Set realistic `maxSteps` (start small, e.g., 4–8 instead of 25) and sensible `intervalMinutes` so a stuck mission cannot drain quota unattended.

## 5. Safe Mission Checkpointing & Resume Verification

Disk-checkpointed missions (`aeolus_mission`) survive restarts and wait on blockers, which makes **pre-resume inspection** mandatory:

1. **Inspect before mutating:** Run `aeolus_mission(action="list")` and `aeolus_mission(action="status", id="<id>")` to read the last checkpoint, active workspace, open blocker question, and step count before calling `resume`, `reply`, or `cancel`.
2. **Reconcile uncertain external side effects first:** If a mission paused or crashed during a step that might have pushed a branch, filed an issue, sent an email, or deployed code, verify the remote destination directly before resuming—never blindly replay the entire mission to fix a delivery glitch.
3. **Unblock cleanly with `reply`:** When a mission enters a blocked state, give a direct, unambiguous answer via `aeolus_mission(action="reply", id="<id>", reply="...")` rather than cancelling and restarting from step 1.
4. **Pause or cancel decisively:** If requirements change mid-flight, `pause` immediately, inspect partial workspace edits, and `cancel` obsolete missions so background ticks stop cleanly.

## 6. Executive Synthesis of Multi-Agent Outputs

When combining results from parallel subagents, `run_workflow`, or `aeolus_fleet_council`, never paste raw unedited transcripts back to the user. Deliver a crisp executive synthesis with four parts:

1. **Consensus / Completed Work:** What every specialist verified or shipped, with exact file paths and test/check outcomes.
2. **Sharpest Disagreements or Risks:** Where council seats or independent audits diverged—preserve genuine tradeoffs instead of smoothing them over.
3. **Recommended Next Move:** One concrete, prioritized recommendation with clear ownership and reversibility.
4. **Verification & Gaps:** Explicitly separate **verified** facts from **unverified** assumptions or remaining blockers.

## 7. Failure Modes & Anti-Patterns

| Failure Mode | Symptom | Root Prevention |
|---|---|---|
| Council overkill | 4-seat council convened for a simple factual lookup | Follow the topology matrix; handle single-turn lookups directly. |
| Overlapping parallel edits | Two `aeolus-engineer` subagents modify the same file and clobber each other | Assign strictly disjoint file ownership in every parallel brief. |
| Polling burn | Agent runs repeated status checks or shell `sleep` loops waiting on children | Rely on reactive wakeup; yield cleanly after dispatching children. |
| Unbounded mission drift | Mission created with `maxSteps: 25` loops on a missing credential | Start with bounded `maxSteps` (4–8), inspect `status`, and fail fast on missing auth. |
| Unverified child claims | Parent reports "tests passed" without checking child evidence or diffs | Require exact verification output in the brief and spot-check critical results before sign-off. |
| Context flooding | Entire conversation history forwarded via `aeolus_fleet_ask` or `invoke_subagent` | Pass only a tight, self-contained task brief plus targeted file paths. |
