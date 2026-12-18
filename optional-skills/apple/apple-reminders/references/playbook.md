# Apple Reminders — Extended Playbook & Checklists

Companion reference for [`SKILL.md`](../SKILL.md). Provides `remindctl` command recipes, locale-safe AppleScript date construction, in-place editing flows, Aeolus `/work` & `aeolus_remind` alignment matrices, and worked scenarios.

## 1. Preflight & Tooling Verification Matrix

| Check | Command | Healthy Signal | Remediation |
|---|---|---|---|
| Platform | `uname -s` | `Darwin` | Do not run macOS commands on Linux/Windows; pivot to `aeolus_remind`. |
| Local clock & TZ | `date "+%Y-%m-%d %H:%M:%S %Z (%z)"` | Exact host date & timezone | Use this anchor for every relative date calculation (`today`, `tomorrow`, `next Monday`). |
| `remindctl` check | `command -v remindctl && remindctl status` | Authorized / granted | If denied, direct user to System Settings -> Privacy & Security -> Reminders. |
| `osascript` check | `osascript -e 'tell application "Reminders" to count of lists'` | Integer `>= 1` | If `-1743`, direct user to System Settings -> Privacy & Security -> Automation -> Reminders. |

## 2. `remindctl` Operational Command Reference

Always confirm exact flags against `remindctl --help` and `remindctl <subcommand> --help` on the local installation, as option names can evolve across releases.

| Intent | Typical Command Pattern | Safety Notes |
|---|---|---|
| Check EventKit permission | `remindctl status` | Strictly read-only; run before any write. |
| List all reminder lists | `remindctl list --json` | Identify default vs shared lists before targeting. |
| Inspect overdue items | `remindctl overdue --json` | Bound displayed output; highlight oldest overdue items first. |
| Inspect today / upcoming | `remindctl today --json` / `remindctl upcoming --json` | Useful for daily triage and avoiding schedule collisions. |
| Add reminder with due time | `remindctl add "Submit quarterly invoice" --list "Work" --due "2026-05-01 09:00"` | Always pass explicit `--list` and unambiguous ISO date/time. |
| Reschedule in place | `remindctl edit <id> --due "2026-05-04 09:00"` | Prevents duplicate reminders when moving deadlines. |
| Mark completed | `remindctl complete <id>` | Verify exact `<id>` from read-first lookup first. |
| Delete permanently | `remindctl delete <id>` | **Confirmation-gated** — irreversible; never batch-delete without approval. |

## 3. Locale-Safe `osascript` Recipes (Fallback)

Never construct AppleScript dates from ambiguous strings like `"04/05/2026"` (which flips April 5 vs May 4 depending on macOS Region settings). Construct date objects using explicit numeric components passed via `argv`.

### A. Create Reminder with Numeric Date Components
```bash
osascript - "Work" "Renew TLS staging cert" 2026 5 14 9 30 "Check auto-renew timer first" <<'APPLESCRIPT'
on run argv
  set listName to item 1 of argv
  set rTitle to item 2 of argv
  set y to (item 3 of argv) as integer
  set m to (item 4 of argv) as integer
  set d to (item 5 of argv) as integer
  set hh to (item 6 of argv) as integer
  set mm to (item 7 of argv) as integer
  set rNotes to item 8 of argv

  set dueObj to current date
  set day of dueObj to 1
  set year of dueObj to y
  set month of dueObj to m
  set day of dueObj to d
  set time of dueObj to (hh * 3600 + mm * 60)

  tell application "Reminders"
    set targetList to list listName
    set newRem to make new reminder at end of targetList with properties {name:rTitle, due date:dueObj, body:rNotes}
    return (id of newRem) & " | " & (name of newRem) & " | due=" & ((due date of newRem) as string)
  end tell
end run
APPLESCRIPT
```
*(Setting `day of dueObj to 1` before setting `year` and `month` avoids month-overflow bugs when today is the 29th–31st and the target month has fewer days!)*

### B. Update Due Date In Place by Reminder ID
```bash
osascript - "Work" "x-apple-reminder://EXAMPLE-ID" 2026 5 18 10 0 <<'APPLESCRIPT'
on run argv
  set listName to item 1 of argv
  set remId to item 2 of argv
  set y to (item 3 of argv) as integer
  set m to (item 4 of argv) as integer
  set d to (item 5 of argv) as integer
  set hh to (item 6 of argv) as integer
  set mm to (item 7 of argv) as integer

  set dueObj to current date
  set day of dueObj to 1
  set year of dueObj to y
  set month of dueObj to m
  set day of dueObj to d
  set time of dueObj to (hh * 3600 + mm * 60)

  tell application "Reminders"
    set targetList to list listName
    set r to first reminder of targetList whose id is remId
    set due date of r to dueObj
    return "UPDATED | " & (name of r) & " | due=" & ((due date of r) as string)
  end tell
end run
APPLESCRIPT
```

### C. Mark Single Reminder Completed by ID
```bash
osascript - "Work" "x-apple-reminder://EXAMPLE-ID" <<'APPLESCRIPT'
on run argv
  set listName to item 1 of argv
  set remId to item 2 of argv
  tell application "Reminders"
    set r to first reminder of list listName whose id is remId
    set completed of r to true
    return "COMPLETED | " & (name of r)
  end tell
end run
APPLESCRIPT
```

## 4. Routing & Alignment Guide: Apple Reminders vs Aeolus

Use this quick decision table when users mix personal reminders and engineering tasks:

| User Request Example | Recommended Surface | Why |
|---|---|---|
| *"Remind me at 6pm to pick up prescriptions."* | **Apple Reminders** | Needs iPhone/Apple Watch lock-screen notification away from desk. |
| *"Ping me in 45m on Telegram to check the staging migration."* | **`aeolus_remind`** (`action: "add"`, `input: "in 45m check the staging migration"`) | Delivered reliably by the 24/7 Aeolus daemon to Telegram/TUI, works on Linux or macOS. |
| *"Track refactoring the auth middleware and adding integration tests."* | **Aeolus `/work`** | Multi-step engineering work item better tracked in workspace task state than a calendar alarm. |
| *"Every Friday at 4pm read me a voice reminder to write weekly notes."* | **`aeolus_remind`** (`voice: true`) | Native spoken voice-note delivery via Aeolus daemon. |
| *"Review my overdue Apple Reminders and pull the coding ones into `/work`."* | **Read Apple Reminders -> create `/work` items** | Clean bridge: read-only inspect Apple Reminders, present candidates, and only complete/archive Apple items after confirmation. |

## 5. Worked Operational Scenarios

### Scenario 1: In-Place Rescheduling Without Duplicates
- **User asks:** "Push my 'renew passport' reminder to next Monday at 9am."
- **Procedure:**
  1. Check `date "+%Y-%m-%d %H:%M %Z (%A)"` -> e.g., `2026-04-15 14:10 PDT (Wednesday)`. Compute next Monday -> `2026-04-20 09:00 PDT`.
  2. Query incomplete reminders via `remindctl all --json` (or scoped `osascript`) for `"passport"`.
  3. Locate exact match: `Personal | Renew passport | due=2026-04-16 09:00 | id=<id>`.
  4. Update that exact ID in place to `2026-04-20 09:00 PDT`.
  5. Read back the reminder by ID to confirm only one active `"Renew passport"` exists and its due date reflects `2026-04-20 09:00`.

### Scenario 2: Bulk Overdue Triage (Confirmation-Gated)
- **User asks:** "Clear out all my old overdue reminders from last month."
- **Procedure:**
  1. Run `remindctl overdue --json` (bounded).
  2. Partition results into genuinely obsolete items vs items that still look important (bills, renewals, appointments).
  3. Present a numbered table showing `List | Title | Original Due Date | ID` and ask whether to **complete**, **reschedule**, or **delete** each group.
  4. Execute only the explicitly approved IDs and report a final count + verification check.

### Scenario 3: Recurrence Handling
- AppleScript's `Reminders` dictionary has limited native support for complex recurrence rules (`RRULE`).
- When creating recurring reminders (e.g., *"every 1st weekday of the month"*):
  - Prefer `remindctl` if the installed version supports recurrence flags (verify via `remindctl add --help`).
  - If only `osascript` is available and recurrence cannot be set faithfully, **state that limitation honestly** rather than silently creating a one-off non-recurring reminder; offer either `aeolus_remind` (which natively supports recurring schedules) or creating the first occurrence in Apple Reminders and flagging that the user should toggle Repeat in the Reminders app.

## 6. Verification Checklist

- [ ] Host OS is `Darwin`, timezone verified via `date`, and backend (`remindctl` or `osascript`) authorized.
- [ ] Incomplete reminders searched before creating to avoid duplicates.
- [ ] Reschedules executed in place against verified reminder IDs.
- [ ] Ambiguous times, weekdays, timezones, and recurrences clarified before writing.
- [ ] Bulk completions and all deletions explicitly approved with affected item IDs listed.
- [ ] Post-write read-back verified list, title, due timestamp, and status.
