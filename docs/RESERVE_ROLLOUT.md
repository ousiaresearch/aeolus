# Reserve Beta Rollout & Rollback Guide

Aeolus keeps existing schedules compatible and rolls out timed reservations and background quota protection in three opt-in steps:

1. **Shadow mode** (`shadow`): evaluates every background routine against dual-window quota (`5h` and `weekly`) and logs local counters without holding execution.
2. **Single-routine opt-in** (`routine_opt_in`): enforces the unified admission gate for one routine first while measuring clean cost samples (`>= 5` clean samples before leaving `Learning`).
3. **Account-scope opt-in** (`scope_opt_in`): expands enforcement across a shared capacity scope once the local pilot gate passes (at least 5 evaluated runs, zero unresolved uncertain effects).

## Quickstart

- Inspect current status and active reserves: `/quota status`
- Preview trade-offs before saving (dry-run, mutates nothing):
  `/quota preview gemini 60 20:00-23:00 America/New_York date=2026-12-18`
- Save a local timed balance target (explicit date required for ambiguous local times):
  `/quota reserve gemini 60 20:00-23:00 America/New_York date=2026-12-18`
- Set a local weekly background cap:
  `/quota budget gemini 20`
- Inspect owner-scoped running, waiting, and needs-you work:
  `/work`

> **Important:** Aeolus reserves and weekly caps are local client-side policies. They never reserve capacity on Google's servers or override provider limits; foreground owner turns always remain interactive.

## Safe Disable & Rollback Drill

To disable reserve enforcement or downgrade safely without losing schedules or triggering automatic replay of held runs:

1. Release or cancel timed targets: `/quota cancel gemini` (and `/quota cancel third_party` if set).
2. Run `safeDisableReserveRollout(...)` or disable autopilot (`/quota off`).
3. Held occurrences are marked `cancelled` (`rollback_disabled_no_autoreplay`) so restarting or downgrading the daemon **never** auto-replays stale background runs.
4. All schedules in `schedules.json` remain intact and unmodified.
5. Portable encrypted backups (`aeolus backup export`) exclude raw cost and run ledgers (`routine-cost.db`, `run-ledger.db`, `scopes/`) by default unless `--include-raw-history` is explicitly enabled.
