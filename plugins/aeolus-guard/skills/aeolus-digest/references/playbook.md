# Aeolus Digest — Extended Playbook & Checklists

Companion reference for [SKILL.md](../SKILL.md). Use these allocation rules, triage patterns, templates, and worked examples for complex or oversized distillation jobs.

## 1. Fair-Budget Space Allocation Blueprint

When summarizing heterogeneous material (e.g., a long CI log + test summary + diff, or a multi-topic meeting), treat output length as a fixed budget with protected floors.

### Budget Split Formula
Given a target output budget `B` (e.g., `B = 220 words` for Telegram, `B = 600 words` for a full report):

| Priority Tier | Allocation | Protected Contents | Truncation Rule |
|---|---|---|---|
| **Tier 1 (Protected Floor)** | `35%` (can expand up to `60%` if incident is severe) | Hard deadlines, blockers, root errors, security/data risks, explicit owner actions | **Never drop.** If Tier 1 alone exceeds `B`, compress wording to terse bullets—never omit a blocker |
| **Tier 2 (Core Substance)** | `40%` | Primary decisions, architectural/policy shifts, quantitative findings, open questions | Merge duplicate themes; keep 1 crisp anchor per claim |
| **Tier 3 (Context & Noise Rollup)** | `15%` | Background motivation, repeated warnings rolled up by count, minor caveats | Roll up repeated items (`34x timeout retries`) |
| **Tier 4 (Recovery Pointers)** | `10%` (minimum 2 lines) | Exact pointers to omitted detail (`path:Lstart-Lend`, `p. N`, `HH:MM:SS`, `offset`) | **Never drop** when material was compressed |

### Multi-Stream Fairness Rule
When digesting `N` distinct sources or sections (e.g., 4 failing packages in a monorepo):
- Assign each stream a guaranteed minimum slice (`floor(usable_budget / N)`) before awarding extra space to the loudest stream.
- Example: Package A emits 9,000 lines of stack traces while Package B emits 3 lines of an actual schema migration failure. Fair allocation guarantees Package B's root error gets equal first-class visibility alongside Package A.

## 2. Log & Build Triage Playbook

Never read a multi-megabyte log top-to-bottom. Follow this 4-pass funnel:

1. **Pass 1 — Shape & Boundaries:** Check line count and tail (`wc -l`, `tail -n 40`) to see the final exit status and summary block.
2. **Pass 2 — First Root Failure:** Search for the *earliest* `ERROR`, `FATAL`, `FAIL`, `Exception`, `AssertionError`, or `panic` line (`grep -n -E "ERROR|FATAL|FAIL|Exception|panic" <log> | head -n 30`). Downstream cascade errors are usually noise caused by the first failure.
3. **Pass 3 — Frequency Rollup:** Collapse repeating warnings/errors into counts (`<count>x <normalized signature>`) so the reader sees scale without reading 400 identical lines.
4. **Pass 4 — Recovery Pointers:** Record exact line windows for:
   - First failure context (`build.log:L412-L468`)
   - Final summary tail (`build.log:L9820-L9860`)
   - Secondary warning clusters (`build.log:L1200-L1540`)

## 3. Media, PDF, and Transcript Extraction Rules

### PDFs & Long Documents (`read_file`)
- Inspect title, abstract/executive summary, table of contents, and conclusion first.
- Scan specifically for obligations, dates, pricing/tables, appendices, and footnotes (risks hide in footnotes).
- Anchor every extracted clause with `p. <N>` (and section heading if numbered).

### Audio Notes & Video Recordings (`read_file`)
- Extract **Decisions**, **Action Items (Owner + Due Date)**, **Open Questions**, and **Notable Quotes/Metrics**.
- Anchor every decision and unresolved question with `[MM:SS]` or `[HH:MM:SS]`.
- Distinguish **tentative ideas discussed** from **committed decisions**. Mark ambiguous attribution as `Speaker unclear @ MM:SS`.

### Large Codebases (`grep` + `read_file` or `aeolus-researcher`)
- Map entry points and public interfaces first before diving into helper files.
- Anchor architecture claims to exact symbol names and file line ranges (`src/store/quota.ts:L42-L95`).
- Separate **observed code behavior** from **inferred intent**.

## 4. Digest Output Templates

### Template A: Mobile / Telegram Compact Brief (`<=250 words`)
```markdown
**Digest — <Artifact Name>**
**TL;DR:** <1-2 sentence bottom line>

**Deadlines & Blockers**
- [Due YYYY-MM-DD] <Action or deadline> (Owner: <name>, p. 4)
- [Blocker] <Root issue> (`ci.log:L418`)

**Key Points**
- <Fact/decision 1> (anchor)
- <Fact/decision 2> (anchor)
- <Fact/decision 3> (anchor)

**Omitted / Recovery**
- Skipped 310 routine build lines (`ci.log:L1-L410`) and appendix tables (`p. 18-24`). Say "expand <section>" to inspect without re-running.
```

### Template B: Deep Extraction Table (Desktop / Saved Note)
```markdown
## Summary — <Title> (Source: <path or URL>, Observed YYYY-MM-DD)

### Priority Alerts (Tier 1)
- **Deadline:** ... (anchor)
- **Risk / Blocker:** ... (anchor)

### Extracted Matrix (Tier 2)
| Topic / Requirement | Value / Decision | Owner / Scope | Evidence Anchor |
|---|---|---|---|
| ... | ... | ... | `spec.pdf p. 7` |
| ... | ... | ... | `00:14:22` |

### Rolled-Up Context (Tier 3)
- `28x` non-blocking lint warnings in `src/legacy/` (`build.log:L600-L790`).

### Omissions & Recovery Pointers (Tier 4)
- Full benchmark appendix omitted (`spec.pdf p. 22-31`).
- Raw test pass logs omitted (`build.log:L1-L599`).
```

### Template C: Log Triage Card
```markdown
## Incident Triage — <Command / Service>
- **Status:** FAILED (exit 1) | **First Failure:** `test.log:L842`
- **Root Cause (Observed):** <exact failing assertion/exception>
- **Blast Radius:** <N> failing tests across <M> suites; <K> cascade errors suppressed
- **Noise Rollup:** `142x` connection retry warnings (`test.log:L845-L1410`)
- **Next Action:** Inspect `<file>:<line>` and re-run targeted test `<name>` only.
- **Recovery Pointers:** Root stack `test.log:L835-L880` · Final summary `test.log:L4210-L4245`
```

## 5. Pre-Save Redaction Checklist

Before persisting any digest via `aeolus_notes` or sending to a chat channel:
1. Scan for key prefixes, bearer strings, webhook tokens, or auth credentials in URLs -> replace with `[REDACTED:<KIND>]`.
2. Scan for environment variable dumps or config blocks -> summarize presence/absence only (`"Search provider configured"` vs. `"Missing"`).
3. Scan stack traces for embedded query parameters (`?key=...`, `?sig=...`, `?token=...`) -> strip query values while preserving path and status code.
4. Scan meeting transcripts for private financial/account identifiers -> keep only aggregate amounts or masked identifiers unless explicitly needed locally.

## 6. Worked Scenarios

### Scenario 1: 45-Page Vendor Contract PDF
- **Mode:** Deep Extraction + Tier 1 protection.
- **Execution:** Read table of contents and renewal/termination/liability sections first via `read_file`. Promote auto-renewal notice deadline (`30 days prior to 2027-01-15`, `p. 12`) and price-cap clause (`p. 14`) into Tier 1. Summarize standard boilerplate (`p. 19-39`) in 2 lines with exact page recovery pointers.

### Scenario 2: 12,000-Line Monorepo CI Failure Log
- **Mode:** Log Triage.
- **Execution:** Run `tail -n 30` to identify failing packages, then `grep -n` to find the first root error at `ci.log:L1104`. Read `ci.log` lines `1090-1150` via `read_file`. Roll up 940 downstream type-check cascades into one count line and provide `ci.log:L1090-L1150` as the recovery pointer—zero re-runs required.

### Scenario 3: 55-Minute Engineering Sync Recording
- **Mode:** Executive Brief for Telegram + Deep Extraction saved to `aeolus_notes`.
- **Execution:** Inspect recording via `read_file`, capture every commitment with `[MM:SS]` anchors and owners, redact an internal staging URL mentioned on screen, send a 190-word Telegram digest, and save the full anchored action table to a note with timestamp pointers for any follow-up quote checks.
