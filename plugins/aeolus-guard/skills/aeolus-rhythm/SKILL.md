---
name: aeolus-rhythm
description: Everyday routines, quiet daily briefings, renewal deadlines, and quota-aware scheduling via aeolus_daily_briefing, aeolus_remind, aeolus_calendar_agenda, aeolus_weather, /work, and /quota. Use for schedules, reminders, or reserves.
version: 1.0.0
author: Ousia Research
license: MIT
---

# Aeolus Rhythm

Operational guide for everyday personal cadence inside Aeolus: quiet daily briefings, renewal and deadline reminders, recurring routines, and quota-aware scheduling built around Aeolus's *"Keep enough for tonight"* reserve engine.

For natural-language translation matrices, *"Fits / Waiting"* preview examples, rollout graduation gates, and worked everyday scenarios, see [Extended Playbook & Checklists](./references/playbook.md).

## When to Use

- Turning natural-language life/work asks ("remind me 7 days before this renews", "keep 60% Gemini free tonight 8-11pm EST", "give me a quiet morning brief") into exact, verified schedules or reminders.
- Running or tuning morning/afternoon/evening briefings, calendar agenda checks, and local weather digests.
- Protecting interactive quota headroom during focus windows without breaking background routines.
- Inspecting, pausing, snoozing, cancelling, or safely updating existing reminders and recurring jobs.

## Core Operating Principles

1. **Choose the Cheapest Mechanism First.** Never create a recurring LLM prompt when a deterministic, zero-model mechanism does the job:
   - **Zero-token local brief:** `aeolus_daily_briefing` / `aeolus briefing` (`0% (local)`).
   - **Zero-token reminder:** `aeolus_remind` / `aeolus remind` (`0% (local)`).
   - **Zero-key external signals:** `aeolus_calendar_agenda` (private `.ics`, zero OAuth) and `aeolus_weather` (Open-Meteo, zero key).
   - **Recurring AI schedule:** `aeolus schedule` only when synthesis, reasoning, or multi-source judgment is genuinely required.
2. **Resolve Ambiguous Dates & Timezones Explicitly.** Convert relative phrases ("tonight", "next Tuesday", "7 days before renewal", "EST") into explicit `YYYY-MM-DD`, `HH:MM`, and IANA timezone (`America/New_York`) and confirm them before committing.
3. **Preview Trade-Offs Before Saving.** Before activating a timed quota reserve or budget cap, run `/quota preview` (or `--dry-run`) so the user sees **Fits / Waiting** impacts on queued background work up front.
4. **Honest Client-Side Reserve Semantics.** Aeolus quota reserves and budgets gate **Aeolus's own background routines** to protect headroom; **foreground interactive turns are never blocked**. Never promise a provider-side quota lock—external clients or manual sessions sharing the same account can still consume quota.
5. **Clean-Day Silence by Default.** If a daily brief or watch finds nothing due, no failing probes, and no changed inputs, keep quiet unless the user explicitly requested a daily heartbeat.
6. **In-Place Reminder Updates (No Duplicates).** When a user corrects a renewal or reminder date ("actually make that March 12"), update/replace the existing reminder (cancel old ID + create replacement, or use `replacesReminderId`) rather than stacking duplicate alerts.
7. **Graduate Rollouts Safely.** Move quota reserve enforcement progressively: `shadow` -> `optin <routineId>` -> `scope <name>` -> `off` (safe disable cancels held items with zero auto-replay while preserving all schedules).

## Mechanism Selection Matrix

| User Intent | Preferred Tool / Command | Model Quota Cost | Notes |
|---|---|---|---|
| "What's on my plate today?" | `aeolus_daily_briefing` + `aeolus_calendar_agenda` + `aeolus_weather` | `0% (local)` | Deterministic brief + `.ics` agenda + Open-Meteo weather |
| "Remind me 7 days before this renews" | `aeolus_remind` (`action: "add"`, `input`, optional `voice: true`) | `0% (local)` | Compute exact trigger date (`renewal - 7d`) and state timezone |
| "Push that reminder 30m / cancel it" | `aeolus_remind` (`action: "snooze"` or `"cancel"`, `id`) | `0% (local)` | List first with `action: "list"` if ID is unknown |
| "Keep 60% Gemini free tonight 8-11pm EST" | `/quota reserve gemini 60 20:00-23:00 America/New_York date=YYYY-MM-DD --dry-run` -> confirm -> save | `0% (local)` | Always preview *Fits / Waiting* before committing |
| "Cap background Gemini spend at 25% weekly" | `/quota budget gemini 25` | `0% (local)` | Use `off` to clear cap; confirm limiting window (`5h` vs `weekly`) |
| "Check / pause / cancel queued work" | `/work status`, `/work inspect <id>`, `/work pause <id>`, `/work cancel <id>` | `0% (local)` | Also supports `/work release` and `/work dismiss <key> [gen]` |
| "Watch this topic every morning at 8am" | `aeolus schedule` (paired with change-only `routineInputs`) | `"Learning"` until `>=5` clean runs | Disclose missing integrations upfront once; no per-run approval loop |

## 5-Step Rhythm & Scheduling Workflow

### Step 1: Parse Intent into Concrete Time & Scope
- Identify the user's IANA timezone (from `USER.md`, profile settings, or ask once if unknown).
- Compute exact calendar dates:
  - Example: *"Remind me 7 days before my domain renews on 2027-02-14"* -> due `2027-02-07 09:00` in user's timezone.
  - Example: *"Keep 60% Gemini free tonight 8-11pm EST"* -> `pool=gemini`, `pct=60`, `20:00-23:00`, `America/New_York`, `date=<today YYYY-MM-DD>`.
- Check for existing reminders (`aeolus_remind` `action: "list"`) or schedules (`aeolus schedule list` / `/work status`) to prevent duplicates or spot an existing item that should be updated in place.

### Step 2: Pick Catch-Up Policy (`MissedRunPolicy`)
When configuring or reviewing recurring schedules, choose the right missed-run policy:
- **`latest_only` (default):** If the daemon was asleep or a reserve held multiple slots, collapse missed slots into **one** catch-up run and mark older slots `expired` (`superseded_by_latest_only`). Best for daily briefs, weather, and topic radars.
- **`expire`:** Drop missed slots entirely without backfilling. Best for time-sensitive checks ("market open check at 9:30am") that are useless hours later.
- **`preserve`:** Run every missed occurrence sequentially. Reserve strictly for audit logs, billing reconciliations, or ledger tasks where every window matters.

### Step 3: Preview Quota & Queue Impact
- Check `/quota status` to inspect current `5h` and `weekly` headroom, active pool, floor (`reserveFloorPct`, default `15%`), and any `hold:unknown`, `hold:5h`, or `hold:weekly` conditions.
- Before saving a timed reserve, run `/quota reserve ... --dry-run` or `/quota preview <pool>` and present the **Fits / Waiting** breakdown plainly:
  - Which routines still fit inside available headroom.
  - Which routines will wait until the window ends or quota recovers.
  - Spend range label: `"0% (local)"` for deterministic tools, `"Learning"` until `>=5` clean samples exist for new AI routines.

### Step 4: Execute & Confirm Exact State
- Apply the reminder (`aeolus_remind`), schedule (`aeolus schedule`), or quota command (`/quota reserve|release|cancel|budget|floor|warn|autopivot|rollout`).
- Disclose any `missingIntegrations` (e.g., private `CALENDAR_ICS_URL` not yet set) upfront in one clear line instead of letting a routine fail silently later.
- Echo back: exact item ID, fire date/time with timezone, destination (Telegram/terminal/Discord), catch-up policy, and quick control hint (`/work pause <id>`, `/quota release <pool>`).

### Step 5: Operate & Graduate Safely
- **Start in shadow mode** when introducing reserve enforcement to an active profile:
  1. `/quota rollout shadow` — observe hold/fit decisions without blocking jobs.
  2. `/quota rollout optin <routineId>` — enforce on one low-risk routine first.
  3. `/quota rollout scope <name>` — expand to a full routine scope once verified.
  4. `/quota rollout off` — emergency safe disable (cancels held items with zero auto-replay; all schedules remain intact).
- Use `/quota release <pool>` to lift an active reserve early when a focus session finishes ahead of schedule, or `/quota cancel <pool>` to remove a scheduled reserve before it starts.

## Failure Modes & Recovery Matrix

| Failure Mode | Symptom | Correct Response |
|---|---|---|
| Ambiguous timezone or DST shift | User says "EST" during daylight saving time or omits timezone | Resolve to explicit IANA zone (`America/New_York`), confirm local clock time (`HH:MM`) and date (`YYYY-MM-DD`) |
| Duplicate reminder created on date edit | Two reminders fire for the same renewal | Run `aeolus_remind` `action: "list"`, cancel obsolete ID, keep single canonical reminder |
| Unknown quota state (`hold:unknown`) | Quota snapshot stale (`>120s`) or unavailable | Explain honestly that background admission is paused defensively while foreground turns stay open; refresh status via `/quota status` |
| Backfill storm after laptop sleep | Multiple queued routines fire back-to-back | Verify `latest_only` (or `expire`) catch-up policy; cancel unwanted queued occurrences via `/work cancel <occurrenceKey>` |
| Missing `.ics` calendar URL | `aeolus_calendar_agenda` reports unconfigured feed | Report gap once upfront; still deliver `aeolus_daily_briefing` + `aeolus_weather` cleanly |

## Anti-Patterns (Never Do These)

- **Scheduling an LLM cron for a simple reminder or local brief** when `aeolus_remind` or `aeolus_daily_briefing` costs zero quota.
- **Promising provider-side quota locks:** Implying `/quota reserve` prevents other devices or direct CLI sessions from spending quota.
- **Saving a reserve blind** without showing the **Fits / Waiting** preview first.
- **Stacking duplicate reminders** when the user is updating a date on an existing deadline.
- **Sending "nothing happened" spam** on clean days unless a heartbeat was explicitly requested.

## Pre-Delivery Verification Checklist

- [ ] Cheapest viable mechanism was chosen (`aeolus_remind` / `aeolus_daily_briefing` before recurring AI prompts).
- [ ] All dates, times, and IANA timezones are explicitly resolved and confirmed.
- [ ] Existing reminders/schedules were checked so date corrections update in place without duplicates.
- [ ] Timed quota reserves were previewed (**Fits / Waiting**) and described honestly as client-side background gating (foreground never blocked).
- [ ] Catch-up policy (`latest_only` / `expire` / `preserve`) and clean-day silence expectations match the routine's purpose.
- [ ] Control hints (`/work`, `/quota release|cancel|rollout`) and any missing integrations were surfaced clearly.
