---
name: apple-reminders
description: Inspect, schedule, update, and complete macOS Apple Reminders via remindctl or bounded osascript with explicit timezone confirmation, in-place rescheduling, and clean aeolus_remind or /work alignment. Use for Apple Reminders on macOS.
version: 1.0.0
author: Ousia Research
license: MIT
---

# Apple Reminders — Safe macOS Reminders & Aeolus Alignment

Operational workflow for querying, creating, rescheduling, and completing **macOS Apple Reminders** via `remindctl` (preferred when installed) or bounded AppleScript (`osascript`) fallback—with strict timezone/date confirmation, anti-duplication in-place updates, and clear routing between Apple Reminders, `aeolus_remind`, and Aeolus `/work`.

For full `remindctl` command matrices, `osascript` EventKit/date recipes, timezone handling, and worked handoff scenarios, see [Extended Playbook & Checklists](./references/playbook.md).

## 1. Platform, Binary & Privacy Preflight

Always inspect host OS, available binaries, and macOS Reminders privacy authorization before mutating any list or reminder.

```bash
uname -s
command -v remindctl || true
command -v osascript || true
date "+%Y-%m-%d %H:%M:%S %Z (%z)"
```

### Backend Selection Decision Tree

1. **Non-macOS host (`uname -s` is not `Darwin`):**
   - Stop Apple Reminders execution immediately. Offer `aeolus_remind` (daemon-delivered cross-platform reminders) or Aeolus `/work` tasks instead.
2. **`remindctl` is installed (preferred):**
   - Verify permissions and CLI surface first:
     ```bash
     remindctl status
     remindctl --help
     ```
   - `remindctl` speaks directly to EventKit, handles recurrences, priorities, due dates, and JSON output (`--json`) cleanly, and avoids AppleScript's sluggish full-list iteration on large iCloud databases.
   - If `remindctl status` reports unauthorized/not determined, inform the user to grant Reminders permission in **System Settings -> Privacy & Security -> Reminders** (or run `remindctl authorize` interactively in their terminal). Never attempt to modify TCC state.
3. **Only `osascript` is available (fallback):**
   - Probe with a fast read-only check:
     ```bash
     osascript -e 'tell application "Reminders" to name of every list'
     ```
   - If macOS returns `-1743` (`Not authorized to send Apple events to Reminders`), stop, explain the exact Automation/Reminders toggle in System Settings, and wait for the user.

## 2. Choosing the Right Surface: Apple Reminders vs `aeolus_remind` vs `/work`

Route every scheduling request to the right surface—or explicitly align both when the user wants dual visibility:

| Surface | Best For | Delivery Mechanism | When to Prefer |
|---|---|---|---|
| **Apple Reminders** (`remindctl` / `osascript`) | Errands, groceries, household lists, location/Watch/iPhone lock-screen pings, shared family lists | Native iCloud sync to iPhone, Apple Watch, iPad, Mac | User wants phone/Watch notifications, Siri access, or shared Apple lists. |
| **`aeolus_remind`** (MCP tool) | Time-triggered agent nudges, build/deploy follow-ups, voice-note reminders (`voice: true`), cross-OS alerts | 24/7 Aeolus daemon -> Telegram / TUI notification | User wants Aeolus to proactively ping them on Telegram/TUI (including from Linux VPS). |
| **Aeolus `/work`** | Structured multi-step engineering or research work items tracked in Aeolus workspace state | Active agent task tracker (`/work`) | User is tracking an actionable project backlog rather than a calendar alarm. |

- **Never silently duplicate** an item into both Apple Reminders and `aeolus_remind` unless the user asks for dual tracking (which causes double alerts).
- If a user on Linux/Telegram asks for an Apple Reminder, clarify that Apple Reminders requires a macOS host and offer `aeolus_remind` as the immediate fallback.

## 3. Read-First Inspection & Clean Listing

Inspect lists and existing incomplete/overdue items before adding or editing anything:

### With `remindctl` (Preferred)
```bash
remindctl list
remindctl overdue --json
remindctl today --json
remindctl upcoming --json
```
Always check `remindctl --help` if a subcommand flag differs in the installed version. Keep displayed summaries grouped by **Overdue**, **Today**, and **Upcoming**, including list name, title, due date/time, and reminder ID prefix—never dump hundreds of completed historical items into context.

### With `osascript` (Fallback)
Query only incomplete reminders (`whose completed is false`) and filter by a specific list whenever possible to prevent multi-second timeouts on large accounts:

```bash
osascript - "Work" <<'APPLESCRIPT'
on run argv
  set listName to item 1 of argv
  set out to {}
  tell application "Reminders"
    set targetList to list listName
    repeat with r in (reminders of targetList whose completed is false)
      set dueStr to "none"
      if due date of r is not missing value then set dueStr to ((due date of r) as string)
      set end of out to (id of r) & " | " & (name of r) & " | due=" & dueStr
    end repeat
  end tell
  return out
end run
APPLESCRIPT
```

## 4. Safe Scheduling, In-Place Rescheduling & Confirmation Gates

### Mandatory Date & Timezone Confirmation Gate
Before creating or rescheduling any reminder with a deadline or recurrence:
1. Resolve relative phrases (`"tomorrow morning"`, `"next Friday"`, `"end of month"`, `"every 2nd Tuesday"`) into an explicit **absolute date, time, weekday, and local timezone** verified via `date "+%Y-%m-%d %H:%M %Z"`.
2. If the time of day, timezone, or recurrence end condition is ambiguous (e.g., `"remind me tomorrow"` without a time, or user is traveling across timezones), state the proposed exact timestamp (`YYYY-MM-DD HH:MM TZ`) and confirm before mutating—or use the user's explicitly stated default time only if documented.
3. Verify the target list (`Reminders`, `Work`, `Personal`, `Groceries`, etc.) so items do not land in a shared household list unexpectedly.

### Update In Place — Zero Duplicate Reminders
When a user says *"push dentist to Thursday"* or *"move the tax filing reminder to next week"*:
1. Search existing incomplete reminders first to locate the exact reminder ID.
2. **Edit the existing reminder's due date in place** (`remindctl edit <id> --due ...` or AppleScript `set due date of r to ...`) rather than creating a second reminder and leaving the stale overdue copy behind.
3. If two similarly named reminders exist, list both with their list names and current due dates and ask which ID to update.

### Confirmation Gate for Destructive or Bulk Operations
- **Single clear completion** explicitly requested by title (e.g., *"mark 'buy oat milk' done"*): verify single unambiguous match, complete it, and report the list + title.
- **Bulk complete, bulk reschedule, or any delete:** Always present the exact list of affected reminders (`list | title | due date | id`) and require explicit confirmation before executing. Deletions in Apple Reminders do not have an easy undo queue like Apple Notes' `"Recently Deleted"`.

## 5. Failure Modes & Anti-Patterns

| Failure Mode | Symptom | Root Prevention |
|---|---|---|
| Ambiguous relative date | `"Next Friday"` scheduled 7 days early or in wrong timezone | Always resolve against `date "+%Y-%m-%d %H:%M %Z"` and state exact weekday + ISO date + TZ before writing. |
| Duplicate stale reminders | Old overdue reminder remains after adding rescheduled copy | Search incomplete reminders first; update existing reminder ID in place instead of creating a new item. |
| Locale-dependent AppleScript date parsing | `date "04/05/2026"` swaps month and day on non-US locales | Prefer `remindctl` with ISO-8601 dates, or construct AppleScript dates numerically (`year`, `month`, `day`, `hours`, `minutes`). |
| Full-database `osascript` timeout | Querying `every reminder` across all lists hangs for 30s+ | Always scope by `list <name>` and `whose completed is false`, or use `remindctl`. |
| TCC / EventKit denial | `remindctl status` denied or `osascript` `-1743` error | Report exact System Settings -> Privacy & Security -> Reminders/Automation path; never loop retries. |
| Accidental shared-list write | Private task lands in shared family list | Inspect available lists first and specify `--list` / `list <name>` explicitly. |
| Silent dual-alert spam | Same deadline added to both Apple Reminders and `aeolus_remind` | Pick one primary surface based on delivery target unless user explicitly requests both. |
| Unconfirmed deletion | Deleted reminder cannot be recovered from trash | Require explicit confirmation listing exact IDs and titles before any `delete` or bulk `complete`. |

## 6. Verification Checklist & Handoff Format

Before closing any Apple Reminders task, verify:
- [ ] Platform (`Darwin`), backend (`remindctl` or `osascript`), and host local timezone checked.
- [ ] Existing incomplete reminders inspected first to prevent duplicate entries.
- [ ] Target list, absolute due date/time, timezone, and recurrence confirmed for any new or rescheduled item.
- [ ] Existing reminders updated in place by ID when rescheduling.
- [ ] Explicit confirmation obtained before any delete or bulk completion.
- [ ] Post-write read-back confirms expected list, title, due timestamp, and completion state.

Report completion concisely with: **Backend used**, **List**, **Reminder Title & ID**, **Confirmed Due Date/Time (with TZ) or Completion State**, **Read-back verification**, and **Any linked `aeolus_remind` or `/work` handoff**.

See [Extended Playbook & Checklists](./references/playbook.md) for `remindctl` command matrices, locale-safe AppleScript date builders, recurrence checklists, and worked scenarios.
