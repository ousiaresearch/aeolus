---
name: aeolus-review
description: Performs high-signal code, PR, and architecture reviews via aeolus_github, git diffs, and aeolus-engineer in priority order from correctness and concurrency to security, parity, and tests. Use when reviewing PRs, diffs, or RFCs.
version: 1.0.0
author: Ousia Research
license: MIT
---

# Aeolus Review

High-signal code, pull-request, and architecture review protocol. **Every finding must cite an exact `file:line` anchor and a concrete failure scenario.** Never invent bugs, nitpick formatting to look thorough, or approve changes whose invariants were not actually checked.

## 1. Review Mode & Tooling Decision Tree

Select the right entry path based on what is being reviewed:

| Target | Primary Tooling | Delegation Strategy |
|---|---|---|
| Open GitHub PR | `aeolus_github` (PR metadata, changed files, checks, review threads) + local `git diff` if checked out | For PRs > 400 changed lines or > 8 files, delegate deep subsystem inspection to `aeolus-engineer` subagent with explicit focus areas |
| Local uncommitted diff or branch | `git status --short`, `git diff --stat`, `git diff <base>...HEAD` | Read surrounding context (`StartLine`/`EndLine` <= 220 lines) for every touched caller/invariant |
| Architecture / RFC / migration design | Target design doc + `research` subagent to verify assumptions against current codebase | Validate trust boundaries, migration rollback, failure modes, and surface parity before code is written |
| Pre-merge release verification | `aeolus_github` status checks + fresh local `tsc --noEmit` / test run if checkout is available | Confirm CI checks match the latest commit SHA—never trust stale green runs |

## 2. Step 1 — Scope the Diff & Intent Before Critiquing

Never jump straight into line-by-line comments without understanding the contract:

1. **Read the intent:** Inspect PR description, linked issues (`aeolus_github` or `aeolus_linear_issues`), and commit messages to understand *why* the change exists and its stated non-goals.
2. **Map the footprint:** Run `git diff --stat <base>...HEAD` (or inspect changed files via `aeolus_github`). Separate **core logic**, **interface/wiring**, **migrations/config**, **tests**, and **mechanical churn**.
3. **Check surrounding invariants:** A diff hunk alone hides callers, locks, schema constraints, and error handlers. Use targeted `grep -rn` + bounded `read_file` slices on callers and state owners before judging a change.
4. **Delegate large diffs cleanly:** When a PR spans multiple subsystems, assign `aeolus-engineer` to audit one bounded surface (e.g., concurrency/SQLite paths or CLI/MCP parity) and verify every reported finding directly against the source before including it in your verdict.

## 3. Step 2 — Review in Strict Priority Order

Evaluate the change top-down through these six tiers. Spend 80% of review effort on Tiers 1–4:

### Priority 1 — Correctness & Invariants
- Does the code actually satisfy the stated contract across happy path, empty input, zero/negative values, Unicode/special chars, and boundary limits?
- Are all callers updated for any signature, return-type, or semantic change?
- Are off-by-one errors, inverted conditions, unchecked optional values, silent type coercions, or stale cache assumptions present?

### Priority 2 — State, Concurrency, Idempotency & Failure Modes
- What happens if two processes, workers, or retries run simultaneously (SQLite lock contention, race on temp files, non-atomic read-modify-write)?
- What happens on partial failure (network timeout after external side effect, mid-write crash, rejected promise, subprocess hang)?
- Are retries bounded, timeouts explicit, resources closed in `finally`, and side effects idempotent?

### Priority 3 — Security & Trust Boundaries
- Are untrusted inputs validated/sanitized at boundaries (path traversal, command injection via shell interpolation, SQL string concatenation, SSRF, untrusted deserialization)?
- Are actor/profile/owner isolation boundaries enforced consistently (no cross-profile data bleed, no privilege escalation)?
- Are secrets redacted from logs/errors/relays (`redactSecrets`), sensitive files restricted (`0o600`/`0o700`), and new dependencies/install hooks audited?

### Priority 4 — API, CLI, UX Parity & Backward Compatibility
- Do existing configs, persisted SQLite/JSON files, CLI flags, and MCP tool schemas remain backward-compatible or cleanly migrated?
- Across multi-surface apps (e.g., Aeolus CLI `--help`, TUI slash commands, Telegram/Discord formatters, `aeolus_*` MCP tools), did all affected surfaces stay coherent?
- Are error messages actionable for an operator (telling them *what* failed and *how* to fix it)?

### Priority 5 — Test Quality & Missing Edge Cases
- Do tests actually exercise the changed behavior, or do mocks hide the real failure mode?
- Are the highest-risk edge cases covered (error paths, invalid input, concurrent access, retry/idempotency, regression for the reported bug)?
- Are tests isolated from live host state (temp dirs, deterministic clocks, clean teardown)?

### Priority 6 — Maintainability & Scope Hygiene
- Is there unnecessary abstraction, duplicated logic that will immediately drift, or dead code/debug artifacts left in the diff?
- Only flag readability or style issues when they genuinely obscure correctness or violate explicit repo conventions.

## 4. Severity Classification & Signal Rules

Tag every finding unambiguously so the author knows what blocks merge:

| Severity | Label | Definition | Merge Impact |
|---|---|---|---|
| **Blocking** | `[BLOCKING]` | Proven correctness bug, data corruption/loss risk, race/deadlock, security/trust boundary violation, breaking contract change without migration, or missing test on high-risk logic | Must fix before merge |
| **Suggestion** | `[SUGGESTION]` | Concrete improvement to resilience, clarity, performance, or edge-case coverage that is not an immediate defect | Author decides; does not block |
| **Nit** | `[NIT]` | Minor naming, doc phrasing, or small cleanup | Optional; keep <= 2 nits per review |
| **Question** | `[QUESTION]` | Genuine ambiguity about intended behavior or external invariant that affects correctness | Resolve before merge if tied to Priority 1–3 |

### Zero-Noise Discipline
- **Never invent bugs to look thorough.** If a clean, well-tested diff has zero blocking issues, say so directly and approve cleanly.
- **Show the failure chain:** Every `[BLOCKING]` item must include (1) exact `file:line`, (2) concrete triggering input or interleaving, (3) observed wrong outcome, and (4) minimal suggested fix.
- **Verify before claiming:** Never claim "function X does not handle Y" without reading function X first.

## 5. Decision-Ready Verdict Format

Structure every review output for immediate engineering action:

```text
## Verdict: APPROVE | REQUEST CHANGES | COMMENT (Needs Clarification)
- Scope reviewed: `<PR # / branch / commit SHA>`, `<N files, +A/-D lines>`
- Checks verified: `<CI status / local tests run / not run>`

## Blocking Issues (Must Fix)
1. [BLOCKING] `path/to/file.ts:142` — <Short title>
   - **Failure scenario:** When <input/state>, <exact broken behavior occurs>.
   - **Fix:** <Concrete minimal change>.

## Suggestions (Non-Blocking)
- [SUGGESTION] `path/to/file.ts:88` — <Concise improvement and why>

## Verification & Open Questions
- Tested / verified invariants: <what you confirmed directly>
- Open questions (if any): <only real ambiguities>
```

If posting to GitHub via `aeolus_github`, keep inline comments anchored to the exact diff line and put the concise verdict summary in the top-level review body.

See [Extended Playbook & Checklists](./references/playbook.md) for priority checklists, architecture-review matrices, `aeolus_github` + `aeolus-engineer` delegation workflows, and worked review examples.
