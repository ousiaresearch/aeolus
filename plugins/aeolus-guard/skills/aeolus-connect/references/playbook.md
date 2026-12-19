# Aeolus Connect — Extended Playbook & Checklists

Companion operational reference for [`aeolus-connect`](../SKILL.md). Contains concrete Composio discovery-to-execution chains, GitHub/Linear issue-to-PR walkthroughs, confirmation templates, and error reconciliation checklists.

---

## 1. Worked Composio Workflows

### Scenario A: Read-Only SaaS Lookup (Google Calendar / Gmail / Notion)
Example: *"Check my calendar for tomorrow and find the Notion brief for the design review."*

```text
# 1. Verify connected integrations first
aeolus_composio_apps(action="list")

# 2. Discover exact slugs for each connected toolkit
aeolus_composio_search(toolkit="googlecalendar", search="list events", limit=6)
aeolus_composio_search(toolkit="notion", search="search page", limit=6)

# 3. Inspect exact input schemas before calling exec
aeolus_composio_search(slug="GOOGLECALENDAR_EVENTS_LIST")
aeolus_composio_search(slug="NOTION_SEARCH_NOTION_PAGE")

# 4. Execute with bounded date windows and small limits
aeolus_composio_exec(
  toolSlug="GOOGLECALENDAR_EVENTS_LIST",
  arguments={
    "calendarId": "primary",
    "timeMin": "2026-12-19T00:00:00Z",
    "timeMax": "2026-12-19T23:59:59Z",
    "singleEvents": true,
    "maxResults": 15
  }
)
aeolus_composio_exec(
  toolSlug="NOTION_SEARCH_NOTION_PAGE",
  arguments={"query": "design review", "page_size": 5}
)
```

**Why this order matters:** If `notion` is not connected in Step 1, you immediately invoke `aeolus_composio_apps(action="connect", app="notion")` and return the OAuth link alongside the calendar results—never claiming "no Notion docs exist."

### Scenario B: Missing OAuth Integration Handoff
When `aeolus_composio_apps(action="list", app="slack")` shows no active connection:

```text
aeolus_composio_apps(action="connect", app="slack")
```

Reply concisely:
- State that `slack` is not yet connected in this profile's Composio account.
- Share the generated 1-click OAuth link cleanly.
- Explain that once authorized, you will re-verify with `aeolus_composio_apps(action="list", app="slack")` and resume the exact requested step.

### Scenario C: Gated Mutating Composio Action
Before calling any write/send slug (e.g., creating a calendar invite with external attendees or posting to a shared Slack channel):

1. Validate required schema fields via `aeolus_composio_search(slug="<WRITE_SLUG>")`.
2. Check existing state with a matching read slug to avoid duplicates.
3. Present a compact pre-mutation confirmation card:
   ```text
   Confirm external action:
   - Integration / Account: Google Calendar (ca_xxxx)
   - Action: GOOGLECALENDAR_CREATE_EVENT
   - Summary: Q4 API Cutover Review
   - Time: 2026-12-19 18:00–18:30 UTC
   - Attendees: elena@example.com
   Reply "confirm" to execute.
   ```
4. Execute `aeolus_composio_exec` only after explicit approval.

---

## 2. GitHub & Linear Issue-to-PR Workflow

### Step 1: Triage & Duplicate Check
```text
# Check readiness if unsure
aeolus_vault_status()

# Inspect existing open/closed GitHub issues, PRs, and CI runs
aeolus_github(action="issues_list", repo="ousiaresearch/aeolus-agent", state="open", limit=15)
aeolus_github(action="prs_list", repo="ousiaresearch/aeolus-agent", state="open", limit=10)
aeolus_github(action="runs_list", repo="ousiaresearch/aeolus-agent", limit=8)

# Inspect existing Linear tickets matching the topic
aeolus_linear_issues(action="list", query="watch recover", limit=15)
```

### Step 2: Filing a Clean, Traceable Issue (Only After Duplicate Check & Approval)

**Linear Issue Example (`aeolus_linear_issues`):**
```text
aeolus_linear_issues(
  action="create",
  teamId="<verified-team-id>",
  title="Clear activeIncidents and cooldown timestamps on watch_recover",
  description="## Context\nRepeat watch failures after a clean recovery were suppressed until cooldown expired.\n\n## Acceptance Criteria\n- `watch_recover` removes normalized source from `activeIncidents`.\n- Resets `lastTriggeredAt` and `retryAfterAt` for matching `watch_fail` flows.\n- Unit tests cover OK -> FAIL -> RECOVER -> FAIL.\n\n## References\n- src/store/flows.ts"
)
```

**GitHub Issue Example (`aeolus_github`):**
```text
aeolus_github(
  action="issue_create",
  repo="owner/repo",
  title="fix(watch): reset incident deduplication cleanly on watch_recover",
  body="## Summary\nWhen a monitored probe recovers (`watch_recover`), open incident entries and stale cooldown markers on matching `watch_fail` flows should clear so the next distinct outage alerts immediately.\n\n## Verification\n- Automated regression test covering failure, deduplicated repeat failure, recovery, and subsequent failure.\n\nRelated: ENG-142"
)
```

### Step 3: PR & Commit Cross-Linking Conventions
- Branch naming: `fix/eng-142-watch-recover-reset`
- Commit trailer / PR summary: Include `Fixes #412` (GitHub) and `Linear: ENG-142` so both trackers remain synchronized without duplicate manual updates.
- Verify CI health via `aeolus_github(action="runs_list", repo="owner/repo", limit=5)` after pushing before reporting a PR as ready for review.

---

## 3. Idempotency & Reconciliation Checklist

Use this table whenever an external write encounters a network error or ambiguous response:

| Operation | Read-Only Reconciliation Call | Safe Retry Rule |
|---|---|---|
| `aeolus_github(action="issue_create")` | `aeolus_github(action="issues_list", repo=..., state="open", limit=10)` | Retry **only** if the exact title does not appear in the freshly fetched list. |
| `aeolus_linear_issues(action="create")` | `aeolus_linear_issues(action="list", query="<title keywords>", limit=10)` | Retry **only** if no matching ticket was created. |
| `aeolus_composio_exec` (create doc/event/task) | Matching `LIST`/`SEARCH`/`GET` slug for the same toolkit | Retry **only** after verifying absence in the target workspace/calendar/board. |
| `aeolus_composio_exec` (send email/chat message) | Matching sent-messages or channel-history read slug (if available) | If remote sent state cannot be verified, **stop and ask the user**—never risk double-sending. |

---

## 4. Pre-Execution Verification Checklist

- [ ] Verified active profile and target workspace (`repo`, `teamId`, or `connectedAccountId`).
- [ ] Confirmed integration auth via `aeolus_composio_apps(action="list")` or `aeolus_vault_status`.
- [ ] Discovered exact Composio `toolSlug` and inspected its parameter schema via `aeolus_composio_search`.
- [ ] Performed read-before-write duplicate check on GitHub, Linear, or target SaaS app.
- [ ] Kept list/search limits bounded to avoid prompt-context bloat.
- [ ] Obtained explicit user confirmation for destructive, public, or outbound external mutations.
- [ ] Attributed any failure honestly (missing auth vs schema vs permission vs uncertain timeout) with zero fabricated output.
