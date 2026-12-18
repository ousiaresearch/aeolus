---
name: aeolus-memory
description: Govern personal knowledge, retrieval-first continuity, vault routing, and reversible memory/chemistry updates in Aeolus. Use when recalling context, saving durable facts, tracking people/notes/journals, or auditing dreams.
version: 1.0.0
author: Ousia Research
license: MIT
---

# Aeolus Memory — Knowledge Vault & Continuity Stewardship

Disciplined memory stewardship across Aeolus's local stores: route every fact to its proper home, retrieve before asking the user to repeat themselves, keep owner rules strictly above advisory dream hints, preserve the 2 KB UTF-8 caps, and keep secrets strictly out of memory.

For routing checklists, audit/undo procedures, note schemas, and worked continuity scenarios, see [Extended Playbook & Checklists](./references/playbook.md).

## Real Surface Inventory

| Store / Surface | Tool / Command | Purpose & Persistence Boundary |
|---|---|---|
| Deep Recall (FTS5) | `aeolus_recall` (`search`, `save`, `ingest_file`, `ingest_url`, `sync`, `list`, `stats`, `forget`) | Zero-key local full-text search across past chats, synced memory/handoffs, saved notes, and ingested docs. |
| Markdown Notes Vault | `aeolus_notes` (`list`, `search`, `read`, `write`, `append`) | Topical Obsidian/Markdown notes inside `NOTES_DIR` or profile `notes/`. |
| Journal & Habits | `aeolus_journal` (`today`, `week`, `add`, `streaks`, `habit_add`, `habit_done`, `habit_rm`) | Chronological reflections, daily logs, and daily/weekday habit streaks. |
| People & Commitments | `aeolus_people` (`list`, `show`, `add`, `note`, `promise`, `waiting`, `done`, `rm`) | Continuity graph for contacts, roles, context notes, and open promises owed by/to the user. |
| Bookmarked Projects | `aeolus_projects` | Workspace registry (repo path, detected stack, git branch, dirty count, project memory indicators). |
| Tool Vault Check | `aeolus_vault_status` | Masked connector status check (verifies configured integrations without ever exposing secrets). |
| Profile Memory & Dream Audit | `aeolus memory audit\|show\|timeline\|threads\|digest\|undo` | Inspect `MEMORY.md`, dream consolidation history, security blocks, and reversible rollbacks. |

## 1. Retrieval-First Discipline

Never ask the user to repeat context that already exists in their local vault. Before asking clarifying questions about past decisions, collaborators, project paths, or standing preferences, run a fast local lookup in cheapest-first order:

1. **Active workspace or repo question?** Call `aeolus_projects` first to confirm bookmarked paths, branches, and project memory indicators.
2. **Person, role, or open follow-up?** Call `aeolus_people` (`action: "show"` or `"list"`) before guessing relationships or due dates.
3. **Past conversation, decision, spec, or ingested doc?** Call `aeolus_recall` (`action: "search"`, concise keywords, `limit: 6`). If results look stale after recent edits, run `aeolus_recall(action="sync")` once.
4. **Long-form topical reference or draft?** Call `aeolus_notes` (`action: "search"` or `"list"`).
5. **Recent daily activity or habit check?** Call `aeolus_journal` (`action: "today"` or `"week"`).
6. **Connector readiness question?** Call `aeolus_vault_status` instead of searching memory files for keys or asking the user what is configured.

When citing recalled facts, distinguish **verified primary records** (direct file, git state, or recent explicit user statement) from **older recalled notes** that may have drifted.

## 2. Routing Matrix — Put Every Fact in the Right Store

Putting everything into `MEMORY.md` bloats the 2 KB prompt budget and crowds out durable signal. Route each piece of knowledge to exactly one primary store:

| Knowledge Type | Primary Store | Why It Belongs Here |
|---|---|---|
| Durable cross-session user preferences, core identity facts, active high-signal arcs | `MEMORY.md` (profile) or `.aeolus/memory/MEMORY.md` (workspace) | Loaded into prompt context; strict **2 KB UTF-8 cap (`MAX_MEMORY_BYTES = 2048`)**. |
| Working rhythms, creative/sparring taste, explicit behavioral boundaries | `CHEMISTRY.md` (`/chemistry boundary`, `/chemistry taste`) | Separate relational layer; strict **2 KB UTF-8 cap (`MAX_CHEMISTRY_BYTES = 2048`)**. |
| People cards, relationships, promises owed, items waiting on someone | `aeolus_people` | Structured entity & commitment tracking (`promise`, `waiting`, `done`). |
| Repo paths, stack metadata, active branches | `aeolus_projects` | Live workspace metadata; never manually duplicate git branch status into `MEMORY.md`. |
| Deep design docs, research memos, meeting notes, reusable checklists | `aeolus_notes` | Unlimited structured Markdown files outside the 2 KB prompt ceiling. |
| Dated reflections, daily wins/blockers, recurring habits | `aeolus_journal` | Chronological stream and streak ledger (`daily` / `weekdays`). |
| Cross-cutting snippets, external URLs, or local files to search later | `aeolus_recall` (`save`, `ingest_file`, `ingest_url`) | Indexed in FTS5 for instant semantic/keyword retrieval without inflating prompt size. |
| API keys, webhooks, OAuth tokens, passwords, private certificates | **Tool Vault only** (check via `aeolus_vault_status`) | **NEVER** write secrets, tokens, or credentials to `MEMORY.md`, `CHEMISTRY.md`, notes, journal, people, or recall. |

## 3. Authority Hierarchy & Epistemic Hygiene

### Strict Precedence Order

When instructions or memory hints appear to conflict, enforce this exact hierarchy from highest to lowest authority:

1. **Current explicit user instruction** in the active turn.
2. **Authoritative system & persona files** (`IDENTITY.md`, `SOUL.md`, `USER.md`) and **explicit user boundaries** recorded in `CHEMISTRY.md` (e.g., via `/chemistry boundary <rule>`).
3. **Explicit durable facts** in `MEMORY.md` and workspace `.aeolus/memory/MEMORY.md`.
4. **Advisory working-style hints** and model-inferred Dream lessons in `CHEMISTRY.md`.

**Non-negotiable rule:** An advisory `CHEMISTRY.md` cue or Dream inference is a **hypothesis, never authorization**. It must never override explicit user rules, spending/quota budgets, recipients, approval gates, or security boundaries.

### Dating Facts & Marking Beliefs Explicitly

- **Date time-sensitive facts:** Attach ISO dates (`2026-12-18`) to project milestones, deadlines, version baselines, and commitments so future turns know freshness immediately.
- **Label uncertainty explicitly:** Distinguish confirmed facts (`Verified: uses PostgreSQL 16`) from working beliefs or hypotheses (`Hypothesis [2026-12-18]: latency spikes correlate with nightly vacuum — unconfirmed`).
- **Avoid stale duplication:** Do not copy volatile data (current git SHA, temporary ticket counts, fleeting error messages) into `MEMORY.md`. Put volatile investigation logs in `aeolus_notes` or `aeolus_journal`.

## 4. Reversible Chemistry, Dream Consolidation & 2 KB Cap Discipline

Aeolus supports periodic Dream consolidation that extracts conservative durable facts into `MEMORY.md` and optional relational/craft lessons into `CHEMISTRY.md`, with atomic pre-dream backups and security-scanner filtering.

### Protecting the 2 KB UTF-8 Caps

- Both `MEMORY.md` and `CHEMISTRY.md` enforce a hard **2048-byte UTF-8 ceiling**. Multi-byte Unicode characters count by UTF-8 bytes, not character count.
- Keep `MEMORY.md` bullets telegraphic, deduplicated, and high-signal. Archive completed projects or verbose specs into `aeolus_notes` (and `aeolus_recall`) before adding new top-level entries.
- In `CHEMISTRY.md`, automatic writes only trim the oldest dream-added lessons when tight on space and **never silently evict explicit user entries**. If a write reports a byte-limit refusal, prune or consolidate manually with the user rather than dropping user rules.

### Auditing & Safely Rolling Back Dream Writes

Always inspect before undoing:

1. Run `aeolus memory audit` (and `aeolus memory timeline` if needed) to inspect recorded Dream writes, byte deltas, target files (`MEMORY.md` vs `CHEMISTRY.md`), and any items blocked by the security scanner.
2. Check whether `MEMORY.md` or `CHEMISTRY.md` was manually edited **after** the target Dream write — undo refuses or flags conflicts rather than silently clobbering manual edits.
3. **Watch the Chemistry-only undo caveat:** Before running `aeolus memory undo`, confirm which Dream record and backup snapshots will be restored; verify both `MEMORY.md` and `CHEMISTRY.md` afterward to ensure no unintended older snapshot was restored.
4. To strip only model-inferred chemistry hints while keeping every manual boundary/taste entry intact, prefer `/chemistry clear-dream` over a full rollback.

## 5. Failure Modes & Anti-Patterns

| Failure Mode | Symptom | Correct Remediation |
|---|---|---|
| Prompt-cap bloat | `MEMORY.md` hits 2048 bytes; new durable facts rejected | Move detailed specs/logs to `aeolus_notes`, keep only crisp 1-line anchors in `MEMORY.md`. |
| Treating Dream hints as permission | Agent skips confirmation because a chemistry cue says "user likes speed" | Enforce authority hierarchy: advisory hints never waive approval gates or owner rules. |
| Secret leakage into vault | Token or password pasted into a note, journal entry, or `MEMORY.md` | Never write credentials to memory stores; keep integrations in the 0o600 Tool Vault and inspect with `aeolus_vault_status`. |
| Asking user to repeat known facts | Agent asks for collaborator role or repo path already stored locally | Follow retrieval-first sequence (`aeolus_projects` / `aeolus_people` / `aeolus_recall` / `aeolus_notes`). |
| Blind `memory undo` | Manual edits overwritten or wrong Dream record rolled back | Run `aeolus memory audit` first; verify target record and diff both `MEMORY.md` and `CHEMISTRY.md` after. |
| Undated stale assumptions | Old temporary preference treated as permanent truth | Date every mutable fact, mark hypotheses explicitly, and supersede or `forget` obsolete recall entries. |

## 6. Continuity Handoff Verification

Before finishing a memory-stewardship task, confirm:
- **Right store chosen** (no verbose docs stuffed into `MEMORY.md`, no secrets anywhere in memory/notes/journal).
- **Byte budgets healthy** (`MEMORY.md` and `CHEMISTRY.md` comfortably below 2048 UTF-8 bytes).
- **Facts dated & beliefs labeled** so future sessions can judge freshness honestly.
- **Audit trail clean** (`aeolus memory audit` reviewed if any Dream write or rollback occurred).
