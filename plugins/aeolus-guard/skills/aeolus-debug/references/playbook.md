# Aeolus Debug — Extended Playbook & Checklists

Companion reference for `aeolus-debug`. Use these concrete playbooks when investigating binary mismatches, SQLite contention, flaky async races, daemon/transport bugs, or commit regressions.

## 1. Execution Identity & Environment Verification Checklist

Run this compact probe whenever behavior contradicts the checked-out source code:

```bash
printf "cwd=%s\n" "$(pwd)"
printf "git=%s (%s)\n" "$(git rev-parse --short HEAD 2>/dev/null || echo none)" "$(git status --short 2>/dev/null | wc -l) dirty"
BIN="$(command -v aeolus 2>/dev/null || true)"
printf "aeolus_bin=%s\n" "${BIN:-missing}"
[ -n "$BIN" ] && printf "aeolus_real=%s\naeolus_sha=%s\n" "$(readlink -f "$BIN")" "$(sha256sum "$BIN" | awk '{print $1}')"
command -v agy && agy --version
command -v bun && bun --version
```

Key checks:
- If `aeolus_real` points to a global npm/bun install while you edited a local checkout, run via `bun run src/index.tsx ...` (or rebuild/relink) rather than invoking the stale global binary.
- For daemons (`systemd --user` on Linux or `launchd` on macOS), check `aeolus daemon status` and inspect the service unit's `ExecStart` / working directory / `--profile` flag—rebuilding a binary does not update an already-running daemon until restarted (`aeolus daemon restart`).
- Never inspect or print credential files, raw tokens, or private transcripts while capturing environment diagnostics.

## 2. SQLite & State Corruption / Lock Triage

When encountering `SQLITE_BUSY`, `SQLITE_LOCKED`, `SQLITE_CORRUPT`, or missing rows:

1. **Identify exact DB file and companion WAL/SHM files:**
   - Confirm profile root: default `~/.gemini/aeolus/` vs named `~/.gemini/aeolus/profiles/<name>/`.
   - Check file presence, size, and permissions (`ls -la <db>*`). Sensitive state directories should be `0o700` and DB/config files `0o600`.
2. **Check concurrent writers:**
   - Check active daemons (`aeolus daemon status`), fleet profiles (`aeolus fleet status`), and scheduled jobs (`aeolus schedule list`).
   - On Linux/macOS, check open descriptors (`lsof <db-path>` or `fuser <db-path>`).
3. **Inspect PRAGMA settings in store initialization:**
   - Verify `PRAGMA journal_mode = WAL;` and `PRAGMA busy_timeout = 5000;` (or equivalent) are set on every connection, not just the first migration connection.
   - Verify multi-statement updates execute inside explicit transactions so readers never observe half-written state.
4. **Verify integrity read-only before mutating:**
   - Run `PRAGMA integrity_check;` on a **copy** of the database file if corruption is suspected, never mutating the only copy in place.

## 3. Concurrency, Timing & Flaky Test Isolation Matrix

| Symptom | Diagnostic Experiment | Typical Root Cause & Permanent Fix |
|---|---|---|
| Passes alone, fails in full suite | Run two suspect test files together; inspect temp paths & env vars | Shared global path or unreset singleton/env var -> inject isolated `mkdtempSync` dir and restore env in `afterEach` |
| Fails 1 in 10 runs | Loop 20x: `for i in $(seq 1 20); do bun test <file> \|\| break; done` | Wall-clock `Date.now()` tie, unawaited async write, or race between listener setup and emit -> await explicit completion handle or inject deterministic clock |
| Hangs until test timeout | Inspect open timers/handles, unresolved promises, or subprocess stdin/stdout pipes | Unclosed server/watcher/interval or subprocess waiting on stdin -> close resources in `finally` / `afterEach`, pass `stdin: "ignore"` |
| Passes locally, fails in CI | Compare timezone (`TZ=UTC`), locale, CPU count, missing TTY (`!process.stdout.isTTY`) | Timezone-sensitive date formatting or interactive TTY assumption -> normalize UTC/explicit TZ and handle non-TTY mode |

## 4. Automated Regression Hunting with `git bisect`

When a bug was introduced across dozens of commits, automate bisection instead of guessing:

```bash
git bisect start
git bisect bad HEAD
git bisect good <known-good-commit>
git bisect run bash -c 'bun test path/to/repro.test.ts'
```

Rules for reliable bisection:
- Keep the reproduction script outside tracked files (e.g., `/tmp/repro.sh` or an untracked test invoked explicitly) so `git checkout` between commits stays clean.
- Return exit code `125` from the bisect script if a commit fails to build/typecheck for an unrelated reason so `git bisect` skips it cleanly.
- Always run `git bisect reset` when done.

## 5. Worked Debugging Scenarios

### Scenario A: "My fix in `src/store/` did nothing when running `aeolus doctor`"
1. **Identity check:** `command -v aeolus` resolves to `~/.bun/bin/aeolus` built 4 days ago, while edits live in `./aeolus/src/store/`. Both print the same semver version.
2. **Hypothesis:** The shell is executing the stale compiled binary, not the edited source checkout.
3. **Probe:** Run `bun run src/index.tsx doctor` directly in the checkout. New behavior appears immediately—hypothesis confirmed.
4. **Resolution:** Rebuild/reinstall the binary from checkout, verify new `sha256sum`, and re-test `aeolus doctor`.

### Scenario B: "Remote Telegram reply arrives twice after a timeout"
1. **Isolate boundaries:** Separate (a) inbound webhook/update receipt, (b) agent turn execution, (c) outbound Telegram send, and (d) acknowledgment/offset commit.
2. **Targeted log filter:** `aeolus daemon logs | grep -E "update_id|timeout|send" | tail -n 60`.
3. **Hypothesis:** Outbound message succeeded on Telegram, but local offset/dedup state was persisted only *after* a secondary callback timed out, causing retry on next poll.
4. **Verification:** Inspect exact send + offset commit ordering in source; reproduce in an isolated test where the post-send hook throws.
5. **Root-cause fix:** Record idempotency/offset state atomically immediately upon confirmed provider message ID, and add a regression test simulating post-send failure to prove zero duplicate sends.

### Scenario C: "Intermittent `SQLITE_BUSY` during scheduled ticks"
1. **Reproduce:** Spawn two concurrent workers invoking the store write function against the same temp SQLite DB in a test.
2. **Inspect:** Secondary read/write helper opened a fresh SQLite handle without setting `busy_timeout`, so concurrent WAL checkpoints threw immediately.
3. **Fix:** Route all DB opens through a single shared opener enforcing `journal_mode=WAL` and `busy_timeout`, plus bounded retry on transient busy codes.
4. **Regression guard:** Keep the two-worker concurrency test in the permanent suite and run 10 iterations to verify 0 flakes.
