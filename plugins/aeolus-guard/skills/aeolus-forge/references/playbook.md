# Aeolus Forge — Extended Playbook & Checklists

Companion reference for `aeolus-forge`. Use these checklists, templates, and worked scenarios when planning multi-file changes, verifying surface parity, or cutting clean commits.

## 1. Pre-Edit Engineering Checklist

Complete these five checks before writing the first line of implementation code:

- [ ] **Branch & workspace hygiene:** Checked `git status --short` and `git branch --show-current`. If isolating risky changes, consider a dedicated git worktree (`aeolus -w <branch-name>` or `git worktree add`).
- [ ] **Contract clarity:** Acceptance criteria, edge cases (empty, invalid, concurrent, timeout), and explicit non-goals are written down.
- [ ] **Caller survey:** Grepped all references to modified symbols/functions/schemas; verified backward compatibility or updated every caller.
- [ ] **Test runner verified:** Confirmed the exact typecheck, test, and build commands from `package.json` / build config.
- [ ] **Failure-first proof:** Identified the exact failing test or reproduction command that will prove the change works.

## 2. Multi-Surface Parity Matrix (Aeolus & CLI/Service Repos)

When adding or modifying a command, flag, configuration option, or store schema, walk this matrix and mark each row **Updated**, **Not Applicable**, or **Deferred (explicitly noted)**:

| Surface | Files / Touchpoints to Check | Parity Questions |
|---|---|---|
| Core logic & store | `src/store/*`, domain modules | Are defaults, migrations, permissions (`0o600`/`0o700`), and error handling deterministic? |
| CLI & help text | `src/index.tsx`, CLI parser | Does `--help` match the real flags? Do global options (`--profile`, `--cwd`) still work before the subcommand? |
| TUI / slash commands | `src/commands/dispatchSlashCommand.ts`, UI tabs | Does the TUI expose equivalent status/action or cleanly report unsupported actions? |
| Remote / Messaging | Telegram/Discord formatters, gateway handlers | Are outputs concise, secret-redacted, and safe for mobile/chat length limits? |
| MCP tools | `aeolus_*` tool handlers & schemas | Do input schemas, descriptions, and structured outputs match underlying store behavior? |
| Tests | Unit + integration tests in temp dirs | Are happy path, invalid input, empty state, and idempotency/retry paths covered? |
| Bundled docs / skills | `README.md`, `plugins/aeolus-guard/skills/` | Are any changed flags, subcommands, or workflows reflected without stale instructions? |

## 3. Incremental Slicing Protocol for Large Features

When a task spans >3 files or >300 lines, break it into verifiable vertical slices instead of one giant unverified edit:

1. **Slice 1 — Types, Schema & Invariants:** Define data structures, validation helpers, and schema migration/defaults. Verify `tsc --noEmit` + unit tests for validation.
2. **Slice 2 — Core Engine & Persistence:** Implement pure business logic and atomic disk/SQLite operations (`write tmp -> rename` for JSON/config files, transactions for SQLite). Verify unit + persistence tests.
3. **Slice 3 — Interface Wiring (CLI / TUI / MCP):** Wire user-facing entrypoints to the tested engine. Verify CLI argument parsing and end-to-end tests.
4. **Slice 4 — Edge Hardening & Cleanup:** Add concurrency/retry/error-path tests, run full typecheck + full test suite + build check, review `git diff`.

Delegation guidance:
- Use `research` subagent for broad codebase surveys or multi-file impact tracing before Slice 1.
- Use `aeolus-engineer` subagent for parallelizable, well-bounded implementation slices with explicit file ownership (never assign two agents to edit the same file concurrently).
- Use `aeolus_github` when linking implementation work to PRs, issues, or review comments.

## 4. Safe Persistence & Concurrency Patterns

Follow these engineering defaults when building stateful features:

- **Atomic file writes:** Write to `<target>.tmp.<pid>` with restrictive mode (`0o600` for sensitive config/state), flush, then atomically `renameSync` over `<target>`.
- **Bounded retries with jitter:** For transient network or SQLite busy errors, cap retry counts and surface the terminal error clearly rather than looping infinitely.
- **Idempotency keys:** Any action that triggers external side effects (webhooks, notifications, emails, remote jobs) should check prior completion state or carry a stable deduplication key so retries do not duplicate effects.
- **No hidden global state mutation:** Accept `cwd`, `homeDir`, `now`, or `commandRunner` as optional parameters (as in `discoverSkillDirectories(cwd, homeDir)` and `CommandRunner` injection) so tests run deterministically without touching host state.

## 5. Commit & Diff Hygiene Checklist

Before committing or presenting a final diff:

1. Inspect `git status --short` — confirm zero leftover debug files, stray `.log` files, or unrelated edits.
2. Inspect `git diff --stat` and scan each hunk — confirm zero stray `console.log`, commented-out dead code, or accidental formatting noise.
3. Verify zero credentials or personal data appear in diff (`redactSecretsWithCount` mindset).
4. Run the **final** verification command sequence *after* the last edit:
   - Typecheck (`bunx tsc --noEmit` or equivalent)
   - Targeted test file(s)
   - Full test suite (or explicitly documented subset)
   - Plugin/build validation if applicable
5. Stage exact files (`git add path/a path/b`) and write a commit message stating **what** changed and **why** (not a restatement of every line).

## 6. Worked Scenarios

### Scenario A: Fixing a Subtle CLI Flag Bug via TDD
**Request:** "`aeolus --profile work mission list` ignores `--profile` when a new flag is passed."
1. **Read first:** `grep -rn "mission" src/index.tsx` and read only the option-parsing slice (`StartLine`/`EndLine`).
2. **Red test:** Add a test in the CLI parser test file passing `["--profile", "work", "mission", "list", "--json"]` and asserting `opts.profile === "work"` and `opts.command === "mission"`. Run `bun test <test-file>` and confirm it fails because `opts.profile` is overwritten or missed.
3. **Minimal fix:** Fix the flag parser branch without rewriting unrelated subcommand routing.
4. **Verify:** Re-run targeted test, `bunx tsc --noEmit`, and `bun test`. Inspect `git diff`.
5. **Handoff:** Report root cause (1 line), modified file/lines, and exact fresh command outputs.

### Scenario B: Adding a New Store Query with Surface Parity
**Request:** "Add filtering by status to `aeolus kanban list`."
1. **Frame scope:** Core SQLite query in store + CLI flag `--status <state>` + `--help` line + tests. Non-goal: changing TUI layout in this PR (note explicitly).
2. **TDD:** Write store test covering valid status, empty match, and invalid status rejection in a temp SQLite DB. Confirm Red.
3. **Implement:** Add parameterized SQL `WHERE status = ?` (never string-interpolated SQL), validate allowed statuses, wire CLI flag and `--help` description.
4. **Verify:** Run `bunx tsc --noEmit`, targeted store + CLI tests, and full `bun test`.
5. **Handoff:** List verified commands, note TUI parity deferred as explicit non-goal.
