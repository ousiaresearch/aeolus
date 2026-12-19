# Reserve Beta Rollout & Rollback Guide

Aeolus keeps existing schedules compatible and rolls out timed reservations and background quota protection in three opt-in steps:

1. **Shadow mode** (`shadow`): can observe eligible work without enforcing the timed target. Fresh telemetry, the legacy two-window floor, an explicit weekly budget and ESTOP still constrain execution. Known costs still reserve capacity against the weekly cap. Clean before/after pairs can train a missing cost estimate; if the weekly cost is unknown and a weekly cap is set, the routine holds.
2. **Single-routine opt-in** (`routine_opt_in`): applies the full admission policy to the selected routine. A routine without five clean cost samples remains in `Learning` and holds rather than assuming it is free.
3. **Account-scope opt-in** (`scope_opt_in`): expands enforcement after the local gate sees at least five evaluations, five clean settled observations for that scope, and no recorded uncertainty. This is not the multi-user pilot or permission to broaden public rollout.

## Quickstart

- Inspect current status and active reserves: `/quota status`
- Preview trade-offs before saving (does not modify policy, schedules, or ledger records, including v0.2.3 ledgers before their first writable open):
  `/quota preview gemini 60 20:00-23:00 America/New_York date=2026-12-18`
- Save a local timed balance target (explicit date required for ambiguous local times):
  `/quota reserve gemini 60 20:00-23:00 America/New_York date=2026-12-18`
- Set a local weekly background cap:
  `/quota budget gemini 20`
- Inspect owner-scoped running, waiting, and needs-you work:
  `/work`

> **Important:** Aeolus reserves and weekly caps are local client-side policies. They never reserve capacity on Google's servers or override provider limits; foreground owner turns always remain interactive.

Weekly spend is not reset by a different spelling of the same timestamp, an omitted deadline, or a rise in reported balance. A dated charge is released after its deadline passes and a fresh reading confirms a new window. Admission remembers that observation so that a later omission does not revive the old charge; a dry-run does not change the record. Without a confirmed boundary, weekly charges use a conservative seven-day window. A finished run with no usable readings does not train a price, and its commitment stops counting when the relevant window expires. Work still in flight stays committed.

The preview simulates the next slot per enabled, unpaused schedule in the selected owner/profile, sorted by host cron time (stored order for ties). It looks at the next 24 hours or until the reservation ends, whichever comes first. When enforced, a saved target applies immediately, even if the session's local start time is later. The preview does not simulate current or missed slots, repeat occurrences, missions, watches, flows, or work on other clients. The release/deferral comparison removes only the timed target; the floor, weekly cap, and recorded commitments still apply.

Deterministic briefings use zero model quota. Regular schedules without a learned cost or valid recent 5h and weekly readings show `hold:unknown`, not a promise that they fit. Preview uses the last reading already held by a live session; it never refreshes provider quota or starts a model. A standalone CLI without that reading cannot verify provider capacity. A simulated `run` is conditional on the snapshot and is not a launch guarantee; rollout policy may also differ from the hypothetical reserve.

To require the candidate snapshot when saving, pass `--preview-token=<token>` with the same reservation details instead of `--dry-run`. The token is valid only in the same scheduler minute, with the same identity, inputs, and policy revision. If it is stale or malformed, nothing is saved. The token checks input drift, not provider headroom, and is optional for direct saves. Telegram and Discord previews are private-DM only because they include schedule names.

## Holds and mission recovery

- **Schedule held for quota:** that occurrence did not start. The hold is visible in Work. Aeolus evaluates later cron slots independently; it does not automatically replay the held slot.
- **Mission refused before dispatch:** when the runner confirms it never sent the turn, Aeolus releases the step's quota booking and the same step may retry. An error message alone is not proof of non-dispatch.
- **Mission effect uncertain:** after dispatch, a lost response or invalid checkpoint cannot advance the mission. Aeolus requires a complete final plain-text checkpoint, separate from explanatory prose, with a recognized status, a nonempty summary, and no truncated, duplicate, or quoted fields. A checkpoint records the model's report, not independent proof of an external effect. Check the destination first; after reconciliation, cancel the fenced mission and create a new one for the remaining work. Do not resend the uncertain step through step, resume, or reply.

## Safe Disable & Rollback Drill

To disable reserve enforcement or downgrade safely without losing schedules or triggering automatic replay of held runs:

1. Release or cancel timed targets: `/quota cancel gemini` (and `/quota cancel third_party` if set).
2. Use `/quota rollout off` to disable staged enforcement and cancel held occurrences. `/quota off` only turns off quota Autopilot; it does not clear explicit targets or weekly caps. Clear a weekly cap separately with `/quota budget <pool> off` when intended.
3. Held occurrences are marked `cancelled` (`rollback_disabled_no_autoreplay`) so restarting or downgrading the daemon **never** auto-replays stale background runs.
4. All schedules in `schedules.json` remain intact and unmodified.
5. Portable encrypted backups (`aeolus backup export`) exclude raw cost and run ledgers (`routine-cost.db`, `run-ledger.db`, `scopes/`) by default unless `--include-raw-history` is explicitly enabled.
