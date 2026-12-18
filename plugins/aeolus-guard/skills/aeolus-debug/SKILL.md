---
name: aeolus-debug
description: Runs root-cause debugging via minimal reproduction, binary/profile identity checks, variable isolation, falsifiable hypotheses, targeted logs, root fixes, and regression tests. Use when diagnosing bugs, crashes, hangs, or regressions.
version: 1.0.0
author: Ousia Research
license: MIT
---

# Aeolus Debug

Disciplined root-cause debugging protocol. **Never patch symptoms blindly, never edit code before forming a falsifiable hypothesis, and never assume two binaries with the same version string execute the same code.**

## 1. Triage & Diagnostic Entry Tree

Classify the defect class before running commands so your first probe narrows the search space maximally:

| Failure Class | First Diagnostic Probe | Primary Suspects |
|---|---|---|
| CLI / runtime mismatch | `command -v aeolus`, `sha256sum $(command -v aeolus)`, `aeolus --version`, `git rev-parse HEAD` | Stale global binary shadowing local checkout; wrong `--profile` or `--cwd` |
| Service / daemon / remote failure | `aeolus daemon status`, `aeolus daemon logs \| tail -n 80`, `aeolus doctor` | Dead process, wrong profile unit, port collision, stale auth/pairing, transport timeout |
| State / persistence / SQLite error | Inspect schema version, lock holders (`lsof` / `fuser`), WAL/SHM files, permissions (`stat`) | `SQLITE_BUSY` lock contention, concurrent writers without WAL/busy_timeout, non-atomic write, bad perms |
| Flaky test / timing / race | Re-run target 5x in isolation; compare sequential vs parallel execution | Shared temp path, unawaited promise, wall-clock dependency, missing mutex/transaction |
| Logic / regression bug | Minimal failing input + `git log -n 10 --oneline <file>` or `git bisect` | Boundary condition, silent coercion, missing guard, schema drift |
| Network / MCP / external tool failure | Separate local serialization, transport reachability, auth, and upstream response | Bad payload shape, timeout, rate-limit/quota exhaustion, unredacted redirect/proxy error |

## 2. Step 1 — Prove Identity & Capture Minimal Reproduction

Half of "impossible" bugs come from debugging the wrong process, profile, or build artifact.

1. **Lock exact execution identity:**
   - Record executable path and content hash (`command -v <bin>`, `sha256sum <bin>` or `readlink -f <bin>`). **A matching version string is not proof of matching binary**—local builds, linked global installs, and running daemons frequently diverge at identical semver tags.
   - Record runtime versions (`bun --version`, `node --version`, `agy --version`, `aeolus --version`), active OS/arch, working directory (`pwd`), active profile (`--profile <name>`, `~/.gemini/aeolus` vs `~/.gemini/aeolus/profiles/<name>`), and git commit (`git rev-parse --short HEAD` + `git status --short`).
2. **Shrink to a minimal deterministic reproduction:**
   - Capture the exact command, inputs, flags, config snapshot (redacted), and observed vs expected output (including exit code).
   - Strip away unrelated flags, plugins, and ambient workspace state until removing one more element makes the bug disappear.
   - If the failure only reproduces inside a daemon or remote surface, confirm whether the underlying CLI/store call reproduces it directly before blaming transport layers.

## 3. Step 2 — Isolate Variables Systematically

Do not change three things at once. Partition the failure domain cleanly:

1. **Code vs State:** Run the reproduction against a clean temporary directory / fresh profile (`--profile debug-repro` or ephemeral `mkdtemp`). If it vanishes, the trigger lives in persisted state, cache, config, or SQLite data.
2. **Code vs Environment/Config:** Compare env vars (names/presence only—never print secrets), `PATH` order, Node/Bun runtime, and `.aeolus/` or plugin config.
3. **Time & Commit Bisection:** If it previously worked, narrow the introducing commit with `git log --oneline <path>` or `git bisect run <repro-cmd>` instead of reading the entire history manually.
4. **Concurrency & Locking:** For SQLite (`SQLITE_BUSY` / `database is locked`) or multi-worker issues, inspect whether multiple daemons, cron ticks (`aeolus schedule list`), or parallel tests target the same DB file without `busy_timeout` or WAL mode.
5. **Transport vs Execution:** For remote/Telegram/Discord/MCP bugs, distinguish **configured -> admitted -> ran -> effect confirmed -> delivered**. Check each boundary independently.

## 4. Step 3 — Form Falsifiable Hypotheses & Inspect Targeted Evidence

Before editing production code, write down your top 1–2 hypotheses in explicit falsifiable form:

> **Hypothesis:** `<component>` fails because `<specific mechanism>`.
> **Prediction:** If true, checking `<single targeted probe>` will show `<exact observable>`. If it shows `<alternative>`, this hypothesis is falsified.

### Evidence Collection Discipline
- **Targeted reads only:** Use `grep -rn` to locate the exact error string or throw site, then read bounded slices (`StartLine`/`EndLine` <= 220 lines).
- **Bounded logs only:** Never dump 5,000-line logs into context. Filter with `grep -n -C 3 "<error|requestId>"` or `tail -n 80`.
- **Single-variable experiments:** Add at most one surgical diagnostic assertion or structured log at the suspected boundary; remove all temporary instrumentation before finishing.
- **Stop after 2 failed hypotheses:** If two hypotheses are falsified, stop patching and step back—re-verify execution identity (Step 1), inspect callers/upstream state, or delegate a wide call-chain trace to the `research` subagent.

## 5. Step 4 — Fix Root Cause (Never Symptoms)

Once the exact causal chain is proven:

1. **Eliminate the cause at the true boundary:**
   - Do **not** wrap a crash in an empty `try/catch`, add arbitrary `sleep()` delays to hide races, or silence validation errors.
   - Fix the broken invariant where it originates (e.g., atomic write, transaction lock/retry, canonical path resolution, schema guard, null/empty check).
2. **Check sibling sites:**
   - Grep for the same buggy pattern across adjacent modules so you fix the entire defect class, not just one trigger path.
3. **Add a permanent regression test:**
   - Encode the minimal reproduction as an automated test that **fails** on the pre-fix code and **passes** after the fix.
   - For races/locks, test concurrent execution explicitly inside an isolated temp directory.

## 6. Step 5 — Verify Fix & Blast Radius

Confirm both the fix and surrounding invariants on fresh post-edit runs:

1. Run the new regression test (multiple iterations if timing/concurrency-related).
2. Run the original reproduction command against the **actual target binary/service** (rebuilding or restarting the daemon if needed, and confirming the running binary hash updated).
3. Run `bunx tsc --noEmit` (or repo typecheck) and the neighbor + full test suite.
4. Confirm zero leftover temporary debug logs, scratch profiles, or orphaned background processes (`aeolus daemon status`, `git status --short`).

## 7. Anti-Patterns & Root-Cause Handoff Format

| Anti-Pattern | Why It Fails | Correct Alternative |
|---|---|---|
| Shotgun edits ("try adding a null check here") | Masks deeper corruption and introduces second bugs | Prove causal path with a falsifiable probe first |
| Trusting `--version` alone | Stale installed binary vs edited checkout produces phantom bugs | Verify `command -v`, symlink target, and `sha256sum` |
| Masking races with `sleep` | Remains flaky under CPU/IO load | Synchronize on explicit state, promise, lock, or SQLite busy timeout |
| Fixing without a regression test | Same defect silently returns in a later refactor | Add a failing-before / passing-after unit or integration test |
| Dumping full stack/log archives into chat | Blows context budget and hides signal | Extract exact 10–30 line causal trace with timestamps & IDs |

### Root-Cause Report Format

```text
## Root Cause
- Exact defect mechanism with `file:line` anchor and why it manifested under the repro conditions.

## Minimal Reproduction
- Command/input, profile/binary identity verified, observed failure before fix.

## Fix & Regression Guard
- Minimal change applied (`file:line` summary) + sibling check results.
- Permanent regression test added (`test-file:line`).

## Verification & Prevention
- Fresh post-edit checks run (repro, regression test, typecheck, suite) with exit codes.
- Systemic prevention note (invariant, lint rule, or follow-up if needed).
```

See [Extended Playbook & Checklists](./references/playbook.md) for SQLite lock diagnostics, concurrency/race debugging matrices, `git bisect` templates, and worked Aeolus debugging scenarios.
