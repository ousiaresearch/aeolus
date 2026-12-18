---
name: aeolus-forge
description: Executes disciplined software engineering from scope framing and TDD reproduction to minimal edits, CLI/TUI/remote parity checks, isolated verification, and handoff. Use when building features, fixing code, or refactoring repos.
version: 1.0.0
author: Ousia Research
license: MIT
---

# Aeolus Forge

**"What we study, we build. We measure what we claim."**

Operational software-engineering workflow for shipping reliable, minimal, verified changes across repositories, CLIs, TUIs, and services. Every claim of completion must be backed by fresh command output from the final workspace state—never by memory, intention, or partial checks.

## 1. Execution Decision Tree

Before touching code, classify the task to pick the right engineering lane:

| Task Shape | Lane | Mandatory First Move |
|---|---|---|
| Bug fix or regression | **Red-Green Fix** | Write or capture a minimal failing test/reproduction before editing production code |
| Well-scoped feature (1–3 files) | **Direct TDD** | Read target files + callers, write failing behavioral test, implement smallest complete change |
| Cross-cutting feature (4+ files or architecture change) | **Plan-First Forge** | Delegate broad survey to `research` subagent, lock scope/invariants/interfaces first, implement in verifiable slices |
| Refactor with zero behavior change | **Characterization Lock** | Confirm or add baseline tests covering current behavior before moving code |
| External/remote parity feature (CLI + TUI + Telegram/MCP) | **Parity Matrix Forge** | Map every exposed surface up front so no surface silently drifts |

## 2. Phase 1 — Frame Scope & Read Before Writing

Never edit files you have not read, and never dump giant files when a targeted read suffices.

1. **Establish the contract:**
   - State the concrete goal, acceptance criteria, affected files/surfaces, and **explicit non-goals** (what you will NOT touch).
   - Check repository state (`git status --short`, current branch, recent commits with `git log -n 5 --oneline`) so you do not clobber in-flight work.
2. **Locate before reading:**
   - Use targeted `grep -rn` / `rg -n` to find exact definitions, callers, tests, and config schemas.
   - Read bounded line slices (`StartLine`/`EndLine` <= 220 lines) rather than ingesting entire multi-thousand-line files.
   - For multi-file architectural exploration, delegate to the `research` subagent so raw logs and wide reads stay outside your main context.
3. **Check workspace conventions:**
   - Inspect `package.json`, `tsconfig.json`, `Makefile`, `pyproject.toml`, or `Cargo.toml` to confirm the real test runner, typechecker, linter, and build commands (e.g., `bun test`, `bun run tsc --noEmit`, `pytest`, `cargo test`). Never guess script names.

## 3. Phase 2 — Test / Reproduction First (TDD Discipline)

Write the failing check **before** implementing the fix or feature whenever the behavior is testable:

1. **Red:** Add a focused test asserting the exact new contract or reproducing the bug. Run only that test target first and confirm it fails for the **expected reason** (assertion mismatch, not a syntax or import typo).
2. **Isolate state:** Ensure tests use ephemeral temp directories (`mkdtempSync` / `tmp_path`) and injected dependencies—never mutate live user state under `~/.gemini/aeolus` or shared global databases.
3. **Skip TDD only when strictly non-behavioral** (e.g., pure documentation or static asset updates), and even then define an executable structural check (such as `lintSkill`, schema validation, or `tsc --noEmit`).

## 4. Phase 3 — Smallest Complete Change

Implement cleanly to turn the failing test green without collateral churn:

1. **Minimal blast radius:** Touch only the modules required by the contract. Do not reformat unrelated files, rename stable public APIs, or bundle opportunistic refactors with a bug fix.
2. **Zero speculative dependencies or abstractions:**
   - Do not add a new third-party package when standard library or existing workspace utilities solve the problem cleanly.
   - Do not introduce single-use factory layers, premature plugin frameworks, or wrapper classes for one call site.
3. **Preserve invariants & error contracts:**
   - Validate inputs at boundaries, handle empty/null/timeout/retry edges explicitly, and fail with actionable error messages (include the failing path, flag, or state—never silent swallows).
   - Maintain deterministic file permissions (e.g., `0o600` for sensitive local files, `0o700` for private state dirs) and redact sensitive values from logs/telemetry.
4. **Surface Parity Check (CLI / TUI / Remote / MCP):**
   When modifying a user-facing capability in multi-surface systems like Aeolus, check all active surfaces intentionally:
   - CLI subcommand & `--help` text (`src/index.tsx`)
   - Interactive TUI slash command or modal (`src/commands/dispatchSlashCommand.ts`)
   - Remote/daemon or MCP tool exposure (e.g., `aeolus_*` handlers, Telegram/Discord formatters)
   - Documentation or bundled skills if flags/schemas changed.
   If a surface is intentionally deferred, state it explicitly as a non-goal rather than leaving silent drift.

## 5. Phase 4 — Fresh Isolated Verification

**"Verified" means a command ran AFTER your final edit and exited with code 0.** Stale pre-edit runs do not count.

Run verification in escalating order, bounding noisy output (`--quiet`, summary filters, or failing-only output):

1. **Static type & lint checks:**
   - TypeScript/Bun: `bunx tsc --noEmit` (or repo's exact typecheck script)
   - Linter/formatter check if configured in the repo
2. **Targeted test suite:**
   - Run the new/modified test file first to confirm green execution and deterministic pass (run twice if timing/concurrency is involved).
3. **Neighbor & full test suite:**
   - Run adjacent module tests and the full test suite (`bun test` / `pytest` / `cargo test`). If a full suite is skipped due to environment limits (e.g., missing live credential), report that exact limitation explicitly.
4. **Build / packaging smoke check:**
   - If the repo builds artifacts, binaries, or plugins, run the build/validate step (e.g., `bun run build`, `aeolus plugin validate`) and inspect `git diff --stat`.
5. **Diff self-audit before handoff:**
   - Run `git status --short` and `git diff` on changed hunks to catch leftover debug logs, accidental untracked scratch files, or unintended edits.

## 6. Anti-Patterns & Failure Modes

| Anti-Pattern | Failure Mode | Corrective Rule |
|---|---|---|
| Editing before reading callers | Breaks implicit invariants or duplicate code paths | Always grep callers and read interfaces first |
| "Should pass" / stale test claim | Shipping broken types or regressions after a last-second tweak | Re-run verification after the final character edit |
| Broad opportunistic refactor inside a bug fix | Unreviewable diff, hidden regressions, painful rollback | Split behavior fix and structural cleanup into separate commits |
| Mocking away the broken boundary | Unit tests pass while real integration fails | Test real serialization, SQLite/filesystem, or CLI parsing in temp dirs |
| Silently dropping a surface (e.g., CLI updated, `--help` or TUI forgotten) | Users hit stale help text or mismatched behavior | Run the Surface Parity Check on every user-facing change |
| Unbounded command dumps in context | Burns prompt budget and obscures the single failing assertion | Filter test output to summaries and failure details |

## 7. Fact vs Assumption Discipline & Handoff Format

Never blend verified observations with untested hypotheses. Structure every engineering handoff cleanly:

```text
## Summary
- What changed and why (1-3 bullets with file paths & symbols)

## Verification (Fresh Post-Edit Runs)
- `<exact command>` -> PASS (counts / exit 0)
- `<exact command>` -> PASS / NOT RUN (exact reason if skipped)

## Surface Parity & Risk Notes
- Checked surfaces: CLI / TUI / tests / docs
- Remaining assumptions, follow-ups, or rollback notes (if any)
```

For commit discipline, keep commits atomic, imperative, and scoped to one logical change (`feat(scope): ...`, `fix(scope): ...`). Stage explicit paths rather than blind `git add -A` so untracked scratch artifacts never enter history.

See [Extended Playbook & Checklists](./references/playbook.md) for pre-code checklists, surface-parity matrices, multi-slice implementation plans, and worked engineering scenarios.
