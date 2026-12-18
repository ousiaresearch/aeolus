# Aeolus Memory — Extended Playbook & Checklists

Companion operational reference for [`aeolus-memory`](../SKILL.md). Provides concrete tool sequences, routing decision trees, note/commitment templates, and Dream audit/rollback procedures.

---

## 1. Retrieval-First Sequence Examples

### Scenario: User Asks "What did I promise Elena about the release?"
Do **not** ask who Elena is or what release they mean. Run targeted lookups first:

```text
1. aeolus_people(action="show", name="Elena")
2. aeolus_recall(action="search", query="Elena release promise", limit=6)
3. aeolus_notes(action="search", query="Elena")
```

Synthesize concisely with dates and open vs completed status. Only ask the user if all three stores have zero matching records.

### Scenario: User Asks "Pick up where we left off on the shader refactor"
```text
1. aeolus_projects()                                     # Confirm repo path, branch, dirty count
2. aeolus_recall(action="search", query="shader refactor", limit=6)
3. aeolus_notes(action="search", query="shader")
```

Verify current git state in the workspace before acting on older recalled notes—code on disk is always fresher than a week-old summary.

---

## 2. Concrete Tool Playbooks by Store

### A. Deep Recall (`aeolus_recall`)
- **Search before saving:** Avoid duplicate recall fragments by running `action: "search"` first.
- **Save compact evergreen facts:**
  ```text
  aeolus_recall(
    action="save",
    title="2026-12-18 Deployment Freeze Policy",
    text="Verified [2026-12-18]: No production deploys Fridays after 14:00 UTC unless approved by on-call lead."
  )
  ```
- **Ingest reference docs without pasting them into prompt context:**
  - Local file: `aeolus_recall(action="ingest_file", path="/abs/path/to/spec.md", title="API Spec v2")`
  - Public URL: `aeolus_recall(action="ingest_url", url="https://docs.example.com/guide")`
- **Keep index fresh & prune obsolete items:**
  - Sync profile memory/handoffs: `aeolus_recall(action="sync")`
  - Check index size/health: `aeolus_recall(action="stats")`
  - Remove superseded item: `aeolus_recall(action="forget", id="<item-id>")`

### B. Structured People & Commitments (`aeolus_people`)
Use `aeolus_people` instead of free-text `MEMORY.md` bullets for relationships and promises:

```text
# Create person card
aeolus_people(action="add", name="Elena Vance", relationship="Staff Infra Engineer")

# Add dated context note
aeolus_people(action="note", name="Elena Vance", text="[2026-12-18] Prefers async RFC links before Tuesday standup.")

# Track commitment owed BY user
aeolus_people(action="promise", name="Elena Vance", text="Send benchmark report for queue worker", dueDate="2026-12-22")

# Track item waiting ON person
aeolus_people(action="waiting", name="Elena Vance", text="Staging TLS certificate rotation sign-off", dueDate="2026-12-20")

# Mark commitment completed
aeolus_people(action="done", name="<commitment-id>")
```

### C. Topical Markdown Notes (`aeolus_notes`)
Use predictable folder prefixes (`projects/`, `architecture/`, `meetings/`, `research/`) and include an explicit metadata header at the top of each note:

```markdown
# Queue Worker Benchmark Notes
Date: 2026-12-18
Status: active
Confidence: verified (local bench) + 1 open hypothesis

## Verified Facts
- Throughput plateaued at 1,400 msg/s with 4 workers on SQLite WAL mode.

## Open Hypotheses
- Hypothesis [2026-12-18]: Batching fsync intervals to 50ms will double throughput without risking committed acks.

## Next Actions
- Run controlled 50ms batch benchmark on staging.
```

Prefer `action: "append"` for ongoing logs/meetings and `action: "write"` only after `action: "read"` so you never clobber existing sections.

### D. Journal & Habits (`aeolus_journal`)
Use for chronological reflections and recurring habit tracking—never for permanent architectural specs:

```text
aeolus_journal(action="add", text="Shipped Batch 2 skill audit fixes; noticed watch probe cooldown edge case to document tomorrow.")
aeolus_journal(action="habit_add", text="15m morning inbox triage", cadence="weekdays")
aeolus_journal(action="habit_done", text="15m morning inbox triage")
aeolus_journal(action="streaks")
```

---

## 3. MEMORY.md & CHEMISTRY.md Compaction Guide

### Keeping `MEMORY.md` Under 2048 UTF-8 Bytes
When `MEMORY.md` approaches ~1,700 bytes, compact before adding more facts:

1. Move multi-paragraph project specs into `aeolus_notes` (`projects/<name>.md`) and leave only a 1-line dated pointer in `MEMORY.md`.
2. Move collaborator details and open follow-ups into `aeolus_people`.
3. Remove completed one-off tasks (they remain searchable in `aeolus_journal` / `aeolus_recall`).
4. Replace vague prose with dated, verifiable one-liners:
   - Weak: `"User is working on a backend service and likes clean tests."`
   - Strong: `"[2026-12-18] Active repo: billing-api (Go/Postgres); requires table-driven unit tests before PR."`

### Governing `CHEMISTRY.md` Cleanly
- **Explicit Boundaries (Authoritative):** Record non-negotiable working rules with `/chemistry boundary <rule>` (e.g., `"Never push directly to main"`, `"Keep Telegram replies under 12 lines"`).
- **Working Taste (Advisory):** Record stylistic preferences with `/chemistry taste <pref>` (e.g., `"Prefers concise bullet diffs over prose"`). Remember: taste cues are advisory only and never relax explicit rules or confirmation gates.
- **Dream Hygiene:** Review periodically; if model-inferred chemistry lessons drift or clutter the 2048-byte budget, run `/chemistry clear-dream` to remove only dream-added lines while preserving manual entries.

---

## 4. Dream Audit & Rollback Procedure

Whenever inspecting or reverting automated memory updates:

```bash
# 1. Inspect audit trail, byte usage, and any security-blocked candidates
aeolus --profile <name> memory audit

# 2. Review chronological timeline and active threads
aeolus --profile <name> memory timeline
aeolus --profile <name> memory threads

# 3. Inspect current contents before any undo
aeolus --profile <name> memory show
```

### Safe Rollback Decision Gate
1. Confirm the exact Dream write ID and which files it touched (`MEMORY.md`, `CHEMISTRY.md`, or both).
2. Check if either file was manually edited after that Dream write. If yes, **stop and reconcile manually** instead of forcing an overwrite that discards recent user edits.
3. Watch for Chemistry-only writes: verify which backup snapshot `aeolus memory undo` selects so an older `MEMORY.md` snapshot is never restored unintentionally.
4. After running `aeolus --profile <name> memory undo`, inspect both `MEMORY.md` and `CHEMISTRY.md` (and verify UTF-8 byte sizes are under 2048 bytes).

---

## 5. Secret-Hygiene Checklist (Zero Credentials in Memory)

Before writing to **any** memory surface (`MEMORY.md`, `CHEMISTRY.md`, `aeolus_notes`, `aeolus_journal`, `aeolus_people`, `aeolus_recall`):

- [ ] Strip API keys, OAuth tokens, webhook URLs with embedded secrets, private key material, passwords, and session cookies.
- [ ] Reference integrations by logical name only (e.g., `"Resend configured in Tool Vault"`), verified via `aeolus_vault_status`.
- [ ] Exclude raw `.env` dumps, private auth headers, or unredacted chat/user identifiers from saved recall snippets.
- [ ] When ingesting local files via `aeolus_recall(action="ingest_file")`, confirm the file is documentation/notes and not a config file containing secrets.
