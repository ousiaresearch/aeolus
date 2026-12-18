# Aeolus Review — Extended Playbook & Checklists

Companion reference for `aeolus-review`. Use these deep checklists, delegation templates, and worked review examples when auditing pull requests, local branches, or architectural proposals.

## 1. Six-Priority Deep Inspection Checklist

### Priority 1: Correctness & Invariants
- [ ] Empty collections, `null`/`undefined`, zero, negative numbers, and max-length inputs handled cleanly.
- [ ] Path normalization uses `resolve()` / `relative()` rather than fragile string prefix matching.
- [ ] Date/time math handles timezones, DST transitions, and monotonic vs wall-clock ordering.
- [ ] Early returns do not skip required state cleanup or invariant updates.

### Priority 2: State, Concurrency, Idempotency & Failure Modes
- [ ] Config/state files written atomically (`write temp -> rename`) rather than truncating live files in place.
- [ ] SQLite multi-step writes wrapped in explicit transactions; `busy_timeout` and WAL mode honored.
- [ ] Async errors awaited and propagated (no unhandled rejections or swallowed `catch {}` blocks hiding corruption).
- [ ] External side effects (notifications, webhooks, remote API calls, payments, emails) protected against duplicate execution on retry.
- [ ] Subprocesses and HTTP requests have explicit timeouts and bounded stdout/stderr capture.

### Priority 3: Security & Trust Boundaries
- [ ] User/remote inputs cannot escape workspace/profile root (`..` traversal or symlink escape).
- [ ] Shell execution uses argv arrays (`spawnSync(cmd, args)`) rather than interpolated shell strings.
- [ ] SQL queries use bound parameters (`?` / `$name`), never template interpolation.
- [ ] Sensitive tokens, headers, and credentials are scrubbed before logging, returning over MCP/WebSocket/Telegram, or persisting to diagnostics.
- [ ] New secrets/config files enforce `0o600` (and private directories `0o700`).

### Priority 4: API, CLI, UX Parity & Backward Compatibility
- [ ] Existing config files and DB schemas load seamlessly or migrate safely with rollback awareness.
- [ ] CLI `--help` output matches added/changed flags and global option placement rules (`aeolus --profile <p> <cmd>`).
- [ ] Changed MCP tool parameters preserve backward compatibility or clearly bump version/schema.
- [ ] Error messages identify the failing input/path/resource and next corrective step.

### Priority 5: Test Quality
- [ ] Tests verify observable behavior and state transitions, not trivial mock call counts.
- [ ] At least one failure/edge-case test accompanies every new branch of non-trivial logic.
- [ ] Tests create isolated temp dirs/DBs and clean up timers, sockets, and env overrides.

### Priority 6: Maintainability
- [ ] Diff stays scoped to the stated task without unrelated formatting or opportunistic rewrites.
- [ ] No leftover debug logging, dead feature flags, or commented-out blocks.

## 2. Coordinating `aeolus_github` and `aeolus-engineer`

For medium-to-large PRs (>300 changed lines across multiple modules):

1. **Fetch PR context via `aeolus_github`:** Pull PR title, description, changed file list, existing review comments (avoid repeating already-resolved threads), and CI check runs.
2. **Triage files by risk:**
   - **High risk:** Auth/permissions, SQLite/store mutations, concurrency/daemons, CLI/MCP parsing, network/webhook handlers, install/build scripts.
   - **Medium risk:** Business logic, UI/TUI state wiring, formatters.
   - **Low risk:** Pure copy updates, snapshots, mechanical renames.
3. **Delegate focused deep-dives to `aeolus-engineer`:** Give the subagent an explicit bounded brief—for example: *"Audit `src/store/missionStore.ts` and its callers for SQLite transaction safety, concurrent `step` races, and partial-failure rollback. Report only proven defects with `file:line` and concrete failure scenarios."*
4. **Independently verify every subagent finding:** Read the cited `file:line` directly before elevating any item to `[BLOCKING]`. Drop speculative or unverified claims.
5. **Deliver one cohesive review:** Group related findings cleanly instead of leaving 15 repetitive comments on the same pattern (flag the pattern once with all affected line anchors).

## 3. Architecture & RFC Review Matrix

When reviewing a design doc or pre-code proposal instead of a diff, verify five pillars before approving implementation:

| Pillar | Core Questions to Answer |
|---|---|
| **Problem & Non-Goals** | Is the problem measured or merely assumed? Are explicit non-goals stated so scope cannot balloon? |
| **Trust & Isolation Model** | Which actor controls each input? Which profile/filesystem/network boundary enforces isolation? |
| **Failure & Recovery Semantics** | What happens if process crashes at step N of M? How do operators inspect state, retry safely, and roll back? |
| **Cost & Latency Budget** | Does the design add recurring model/token spend, polling load, or startup latency? Can a zero-token deterministic check replace LLM calls? |
| **Verification Plan** | What exact automated tests and replay/benchmark gates prove the design works before rollout? |

## 4. Worked Review Examples

### Example A: High-Signal Request Changes (Concise & Concrete)
```text
## Verdict: REQUEST CHANGES
- Scope reviewed: PR #418 (`feat/webhook-retry`), 4 files (+162 / -28)
- Checks verified: CI unit tests passing; local `bunx tsc --noEmit` PASS

## Blocking Issues (Must Fix)
1. [BLOCKING] `src/remote/webhookHandler.ts:94` — Non-idempotent retry duplicates outbound dispatch
   - **Failure scenario:** If `dispatchAction()` succeeds and posts to Telegram, then `markDelivered()` fails on a transient `SQLITE_BUSY`, the retry loop re-invokes `dispatchAction()` and sends duplicate user alerts.
   - **Fix:** Write a `delivery_intent` row with a unique `event_id` before dispatch or pass an idempotency key, and commit delivery state using the shared WAL/busy_timeout opener.

2. [BLOCKING] `src/remote/webhookHandler.ts:51` — Signature compare uses `===` on variable-length digest
   - **Failure scenario:** Plain string equality leaks timing differences on HMAC-SHA256 verification and skips length validation before compare.
   - **Fix:** Decode both hex digests to `Buffer`, check equal byte length, and compare with `crypto.timingSafeEqual`.

## Suggestions (Non-Blocking)
- [SUGGESTION] `src/remote/webhookHandler.test.ts:112` — Add a test forcing `markDelivered()` to throw once so the idempotency fix is permanently guarded.
```

### Example B: Clean Approval (Zero Invented Bugs)
```text
## Verdict: APPROVE
- Scope reviewed: PR #421 (`fix/skill-lint-relative-links`), 2 files (+34 / -9)
- Checks verified: `bun test src/store/skillsHygiene.test.ts` (18/18 PASS), `bunx tsc --noEmit` PASS

## Verification Summary
- Verified `resolve(absDir, relTarget)` handles nested `./references/` and `../` links cleanly without false positives on `#anchor` fragments.
- Verified regression test covers both valid and broken relative links in an isolated temp directory.
- Zero blocking defects found.
```
