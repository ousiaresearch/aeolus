# Aeolus Rhythm — Extended Playbook & Checklists

Companion reference for [SKILL.md](../SKILL.md). Use these translation tables, preview templates, command references, and worked scenarios to configure dependable, calm personal automation.

## 1. Natural-Language to Aeolus Command Translation

| User Phrase | Resolved Parameters | Exact Tool / Command |
|---|---|---|
| "Remind me 7 days before my lease renews on 2027-04-01" | Due `2027-03-25 09:00` (user's IANA TZ) | `aeolus_remind(action="add", input="2027-03-25 at 9am Lease renews in 7 days (2027-04-01)")` |
| "Actually the lease renews April 15" | Locate old reminder ID -> cancel -> add `2027-04-08 09:00` | `aeolus_remind(action="list")` -> `cancel(id=...)` -> `add(input=...)` |
| "Keep 60% Gemini free tonight 8-11pm EST" | `pool=gemini`, `pct=60`, `20:00-23:00`, `America/New_York`, `date=YYYY-MM-DD` | Preview: `/quota reserve gemini 60 20:00-23:00 America/New_York date=YYYY-MM-DD --dry-run` -> Save without `--dry-run` |
| "I'm done early, let background jobs run again" | Lift active Gemini reserve immediately | `/quota release gemini` |
| "Never mind about tonight's reserve" | Cancel scheduled reserve before activation | `/quota cancel gemini` |
| "Don't let background jobs use more than 20% of weekly Gemini" | Weekly background cap | `/quota budget gemini 20` |
| "Give me a morning brief with weather and calendar" | Zero-model brief + `.ics` + Open-Meteo | `aeolus_daily_briefing(period="morning")` + `aeolus_calendar_agenda(daysAhead=1)` + `aeolus_weather(location="<city>")` |
| "Pause my noisy news watch until next week" | Pause schedule without deleting it | `/work status` -> `/work pause <scheduleId>` |

## 2. Complete `/quota` and `/work` Control Reference

### Quota Autopilot & Reserve Commands (`/quota`)
- `/quota status` — Show active pool (`gemini` or `third_party`), `5h` and `weekly` remaining %, limiting window, active floor (`reserveFloorPct`, default `15%`), warn threshold (`25%`), active timed reserves, weekly background budget, and rollout stage.
- `/quota preview [pool]` — Preview **Fits / Waiting** impact of the currently active reservation (or combine `/quota reserve ... --dry-run` to preview a candidate window before saving).
- `/quota reserve <gemini|third_party> <pct> <HH:MM>-<HH:MM> <IANA-tz> date=<YYYY-MM-DD> [--window=5h|weekly] [--dry-run]` — Create (or dry-run preview) a timed client-side reserve window.
- `/quota release <pool>` — Release an active reservation early so waiting background work can resume.
- `/quota cancel <pool>` — Cancel a pending or active reservation.
- `/quota budget <gemini|third_party> <0-100|off>` — Set or clear the weekly background spend ceiling for a pool.
- `/quota floor <0-80>` / `/quota warn <5-90>` / `/quota autopivot on|off` — Tune autopilot guardrails.
- `/quota rollout [status|shadow|optin <routineId>|scope <name>|off]` — Manage safe rollout graduation.

### Unified Work Control Commands (`/work`)
- `/work status` — Inspect active schedules, running missions, held/waiting occurrences, and recent outcomes.
- `/work inspect <id>` — View detailed state, timestamps, hold reasons (`hold:5h`, `hold:weekly`, `hold:unknown`, `superseded_by_latest_only`), and next run for a job or mission.
- `/work pause <scheduleId|missionId>` — Pause future runs cleanly without deleting configuration.
- `/work cancel <occurrenceKey|missionId>` — Cancel a specific queued occurrence or active mission.
- `/work release` — Release eligible held work when policy permits.
- `/work dismiss <occurrenceKey> [generation]` — Clear a resolved or acknowledged alert entry.

## 3. Catch-Up Policy Decision Guide (`MissedRunPolicy`)

| Policy | Behavior After Downtime or Quota Hold | Best Fit | Avoid For |
|---|---|---|---|
| `latest_only` (default) | Collapses N missed slots into **1** catch-up run; marks older slots `expired` (`superseded_by_latest_only`) | Daily briefings, RSS/topic radars, inbox summaries, weather checks | Audit trails where every intermediate window must run |
| `expire` | Drops all missed slots past grace window with zero backfill | Exact-clock checks (e.g., 9:30am opening bell, standup prep at 9:55am) | Anything you still want summarized after waking your laptop |
| `preserve` | Replays every missed slot in chronological order | Periodic ledger snapshots, sequential accounting/compliance jobs | Frequent hourly monitors (risks quota bursts after long downtime) |

## 4. Reserve Rollout Graduation Checklist

Follow this staged path when adopting timed quota reserves on a profile with active background automation:

1. **Stage 1 — Shadow (`/quota rollout shadow`):**
   - Reserves evaluate every candidate job and record what *would* fit or wait, without blocking execution.
   - Verify timezone accuracy, pool classification (`gemini` vs. `third_party`), and spend estimates (`"Learning"` -> calibrated after `>=5` clean samples).
2. **Stage 2 — Single-Routine Opt-In (`/quota rollout optin <routineId>`):**
   - Enforce holds on one non-critical routine (e.g., an afternoon research radar).
   - Confirm foreground turns stay completely unblocked and `/work status` clearly explains any held slot.
3. **Stage 3 — Scope Expansion (`/quota rollout scope <name>`):**
   - Graduate enforcement to a full group of background routines (e.g., `background` or `radars`).
4. **Emergency Escape Hatch (`/quota rollout off`):**
   - Safely disables reserve enforcement immediately, cancels currently held occurrences with **zero auto-replay** (preventing a sudden quota stampede), and leaves every schedule definition intact.

## 5. Plain-Language Confirmation Templates

### Template A: Renewal / Deadline Reminder Confirmation
```markdown
**Reminder Confirmed**
- **ID:** `<id>` (updated in place — replaced `<old-id>` if applicable)
- **Fires:** `YYYY-MM-DD HH:MM` (`<IANA-tz>`) — 7 days before `<renewal date>`
- **Message:** `<concise reminder text>`
- **Cost:** `0% (local)` · Delivery: Daemon (optional voice note: `<on/off>`)
- **Controls:** Snooze or cancel anytime via `aeolus remind` or ask me to move the date.
```

### Template B: Quota Reserve Preview (*Fits / Waiting*)
```markdown
**Quota Reserve Preview (Not Yet Saved)**
- **Window:** `YYYY-MM-DD 20:00-23:00 America/New_York`
- **Target:** Keep `60%` of `gemini` (`5h` window) free for interactive work
- **Scope Honesty:** Pauses Aeolus background routines only; your foreground chats are never blocked, and Aeolus cannot lock external devices sharing the account.

**Fits (runs normally):**
- `morning-brief` (`0% (local)`, deterministic)
- `rss-check` (zero-key fetch; skips model if unchanged)

**Waiting (deferred during window):**
- `nightly-research-radar` (`gemini`, est. `Learning`) -> waits until `23:00` (`latest_only` catch-up)

Reply **"confirm"** to activate, or adjust the % / hours.
```

### Template C: Quiet Morning Brief (Clean-Day vs. Active-Day)
- **Clean day (no events, no overdue reminders, all watches healthy & unchanged):** Stay silent unless user explicitly enabled a heartbeat (if heartbeat enabled: `"All quiet — 0 urgent events, 0 overdue reminders, 4/4 watches healthy."`).
- **Active day:**
  1. **Today's Anchor:** Date, local weather summary (`aeolus_weather`), and next 1-3 calendar blocks (`aeolus_calendar_agenda`).
  2. **Due & Upcoming Renewals:** Items from `aeolus_remind` (`action: "list"`).
  3. **Workspace & Watch Health:** Failing probes, pending writes, or open threads from `aeolus_daily_briefing`.
  4. **Quota Posture:** Quick 1-line check if headroom is below warn threshold or a reserve window is active tonight.

## 6. Worked Scenarios

### Scenario 1: Renewal Tracking Without Nagging
- **User:** "My cloud cert renews October 12. Remind me two weeks before and again 2 days before."
- **Execution:** Compute `2027-09-28 09:00` and `2027-10-10 09:00` in user's IANA timezone. Check `aeolus_remind(action="list")` for existing cert reminders. Create both deterministic zero-token reminders and echo both IDs + exact dates.

### Scenario 2: Protecting Tonight's Deep Coding Session
- **User:** "I'm shipping tonight from 8 to 11pm Eastern—save 60% of my Gemini quota."
- **Execution:** Check `/quota status` first. Run `/quota reserve gemini 60 20:00-23:00 America/New_York date=<today> --dry-run`. Show the exact **Fits / Waiting** list and remind the user that this protects against Aeolus's own background routines (not external clients). Save only after confirmation and remind them of `/quota release gemini` if they wrap up early.

### Scenario 3: Changing a Date In Place
- **User:** "Wait, the dentist moved from Thursday 2pm to Friday 10:30am."
- **Execution:** Call `aeolus_remind(action="list")`, locate the Thursday dentist reminder ID, cancel it, and create the Friday `10:30` replacement (plus confirm the old ID was removed so the user doesn't get a phantom Thursday ping).
