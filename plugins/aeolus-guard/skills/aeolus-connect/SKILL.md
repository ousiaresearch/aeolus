---
name: aeolus-connect
description: Orchestrate external SaaS apps via Composio OAuth (250+ integrations) alongside GitHub and Linear issue-to-PR workflows in Aeolus. Use when discovering connected apps, executing Composio actions, or triaging GitHub/Linear trackers.
version: 1.0.0
author: Ousia Research
license: MIT
---

# Aeolus Connect — Composio SaaS, GitHub, and Linear Orchestration

Discovery-first, schema-verified, idempotent execution across external SaaS platforms (Composio OAuth) and engineering trackers (GitHub and Linear). Never guess action slugs, never fabricate results when auth is missing, and always read remote state before mutating external systems.

For worked tool sequences, issue/PR templates, error-attribution matrices, and OAuth onboarding scripts, see [Extended Playbook & Checklists](./references/playbook.md).

## Real Surface Inventory

| Surface | Real MCP Tool | Exact Parameters & Auth Prerequisite |
|---|---|---|
| Composio app discovery & OAuth | `aeolus_composio_apps` | `action` (`list` \| `connect`), optional `app` slug (e.g., `gmail`, `googlecalendar`, `notion`, `slack`, `spotify`). |
| Composio schema discovery | `aeolus_composio_search` | `toolkit`, `search`, `slug` (exact tool slug to fetch schema), `limit` (1–25). Loads schemas on demand to save context. |
| Composio action execution | `aeolus_composio_exec` | `toolSlug` (required), `arguments` (JSON matching discovered schema), optional `connectedAccountId` (`ca_...`). |
| GitHub tracker & CI | `aeolus_github` | `action` (`issues_list` \| `issue_create` \| `prs_list` \| `runs_list`), `repo` (`owner/name`), `title`, `body`, `state` (`open` \| `closed` \| `all`), `limit` (1–20). Uses `GITHUB_TOKEN` in Tool Vault or local `gh` auth. |
| Linear tracker | `aeolus_linear_issues` | `action` (`list` \| `create`), `query`, `limit` (1–25), `title`, `description`, `teamId`. Uses `LINEAR_API_KEY` in Tool Vault. |
| Connector readiness check | `aeolus_vault_status` | Masked status of Tool Vault keys (`COMPOSIO_API_KEY`, `GITHUB_TOKEN`, `LINEAR_API_KEY`, etc.) without exposing secrets. |

## 1. Composio Discovery-First Workflow (Mandatory 4-Step Chain)

Never invent a Composio `toolSlug` or guess parameter keys from memory. Schema mismatches waste calls and risk unintended remote mutations. Follow this exact sequence:

### Step 1 — Check Connection State (`aeolus_composio_apps`)
- Run `aeolus_composio_apps(action="list")` (or filter with `app: "<toolkit>"`) to confirm whether the target integration is connected and whether multiple accounts exist (`connectedAccountId`).
- **If disconnected or missing auth:**
  - Do **not** keep retrying or fabricate placeholder data.
  - Check `aeolus_vault_status` if Composio itself reports unconfigured; otherwise call `aeolus_composio_apps(action="connect", app="<slug>")` to generate a 1-click OAuth link.
  - Present the exact connection link/step to the user and stop cleanly until they complete authorization.

### Step 2 — Discover Exact Slug (`aeolus_composio_search`)
- Search by toolkit and intent: `aeolus_composio_search(toolkit="notion", search="search page", limit=8)`.
- Pick the narrowest read or write slug that matches the requested operation (prefer read-only `FETCH`/`LIST`/`GET`/`SEARCH` slugs first).

### Step 3 — Fetch Exact Parameter Schema (`aeolus_composio_search`)
- Call `aeolus_composio_search(slug="<EXACT_SLUG>")` to load the exact required fields, types, enums, and defaults.
- Validate every input locally against that schema before calling `aeolus_composio_exec` (ISO timestamps, required IDs, pagination limits, explicit `connectedAccountId` when multiple accounts are connected).

### Step 4 — Gate Side Effects & Execute (`aeolus_composio_exec`)
- **Read-only actions** (listing emails, searching Notion, reading calendar events): Execute directly after schema validation, keeping `limit` / page sizes bounded so responses do not flood context.
- **Mutating, public, or outbound actions** (sending Gmail/Slack messages, creating/deleting calendar invites, editing shared docs, posting comments): Present a concise confirmation summary (target app/account, exact action slug, recipient/resource, key fields) and wait for explicit user approval unless already pre-authorized in the current turn.

## 2. GitHub & Linear Issue-to-PR Discipline

Keep engineering trackers clean, deduplicated, and traceable end-to-end:

### Duplicate Prevention (Read Before Write)
- **Before `aeolus_github(action="issue_create")`:** Always run `aeolus_github(action="issues_list", repo="owner/name", state="all", limit=20)` (and `prs_list` if relevant) to verify an identical issue or open PR does not already exist.
- **Before `aeolus_linear_issues(action="create")`:** Always run `aeolus_linear_issues(action="list", query="<keywords>", limit=15)` to check for existing tickets and identify the right `teamId` when the workspace has multiple teams.
- **Check CI runs before blaming code:** Use `aeolus_github(action="runs_list", repo="owner/name", limit=10)` to inspect failing workflow runs before filing a new bug or re-triggering builds.

### Clean Issue & PR Traceability
- **Issue titles:** Actionable, specific, scoped (`fix(watch): clear activeIncidents on watch_recover` rather than `Watch broken`).
- **Issue body / description:** Include Problem/Context, Reproduction or Evidence, Acceptance Criteria, and affected file paths or URLs. Never paste secrets, raw tokens, or private user data into public GitHub issues.
- **Cross-linking:** Reference Linear IDs (e.g., `ENG-142`) and GitHub issue/PR numbers (`#412`) consistently in commit messages, PR descriptions, and Linear updates so status stays auditable without manual archaeology.
- **Confirm public writes:** Creating an issue on a public GitHub repository or filing a customer-visible tracker ticket requires verifying the exact `repo` (`owner/name`) and confirming before writing.

## 3. Idempotency & External Side-Effect Safety

External SaaS APIs do not automatically protect against duplicate writes from agent retries:

1. **Read before write:** Check whether the target page, event, ticket, or message already exists before issuing a `CREATE` or `SEND` action.
2. **Scope narrowly:** Specify exact `repo`, `teamId`, `connectedAccountId`, calendar ID, or channel ID—never rely on ambiguous defaults when multiple targets exist.
3. **Never blindly replay after uncertain timeouts:** If `aeolus_composio_exec`, `aeolus_github(action="issue_create")`, or `aeolus_linear_issues(action="create")` times out or errors after dispatch, **re-read the remote list first** to confirm whether the resource was actually created before retrying.
4. **Confirm destructive or irreversible mutations:** Deleting items, archiving shared boards, emailing external attendees, or modifying public issues always require explicit user confirmation with exact target identifiers.

## 4. Honest Error Attribution

Never mask an integration failure with vague guesses or fabricated output. Classify every error cleanly into one of five buckets and report the exact remediation:

| Error Category | Observable Signal | Exact Reporting & Next Step |
|---|---|---|
| Missing Tool Vault key | `aeolus_vault_status` or tool reports missing `COMPOSIO_API_KEY`, `GITHUB_TOKEN`, or `LINEAR_API_KEY` | Name the exact missing connector key; explain how to configure it in Tool Vault (or `gh auth login` for GitHub). |
| Disconnected OAuth app | App missing or inactive in `aeolus_composio_apps(action="list")` | Generate 1-click OAuth link with `aeolus_composio_apps(action="connect", app="<slug>")` and pause for user sign-in. |
| Schema / slug mismatch | 400/422 validation error or unknown slug | Re-run `aeolus_composio_search(slug=...)`, inspect exact required fields, fix inputs without inventing values. |
| Remote permissions / quota | HTTP 401/403 (insufficient OAuth scope or repo access) or 429 rate limit | State exact remote scope/permission gap or rate-limit window; do not silently try alternative accounts. |
| Uncertain dispatch failure | Timeout / 502 / 504 during a write call | Report status as **uncertain**; run a read-only list/get check first to reconcile before any retry. |

## 5. Failure Modes & Anti-Patterns

| Anti-Pattern | Consequence | Required Discipline |
|---|---|---|
| Guessing Composio slugs or argument keys | Failed calls or malformed remote records | Always run `aeolus_composio_search` (search -> exact `slug` schema) before `aeolus_composio_exec`. |
| Filing issues without listing first | Duplicate GitHub/Linear tickets polluting team triage | Run `issues_list` / `aeolus_linear_issues(action="list")` before every `create`. |
| Retrying timed-out `create`/`send` blindly | Duplicate calendar invites, emails, or issues | Read remote state first to verify whether the prior call landed. |
| Unbounded list queries | Dumps 100+ emails/pages into active prompt context | Pass tight `query` filters and small `limit` values (5–15). |
| Treating missing auth as empty data | Telling the user "no emails/issues found" when auth failed | Distinguish `0 results (verified)` from `integration disconnected / unauthorized`. |
