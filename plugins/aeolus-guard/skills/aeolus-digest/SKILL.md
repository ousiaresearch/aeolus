---
name: aeolus-digest
description: Universal distillation of long docs, PDFs, web pages, audio/video transcripts, codebases, and noisy build or runtime logs with fair space allocation, evidence anchors, and recovery pointers. Use when summarizing dense or oversized material.
version: 1.0.0
author: Ousia Research
license: MIT
---

# Aeolus Digest

Operational playbook for compressing large, dense, or noisy inputs—PDFs, web articles, audio/video recordings, meeting transcripts, codebases, and build/test logs—into crisp, decision-grade digests without dropping urgent signals or wasting context tokens.

For extended templates, fair-budget allocation math, redaction checklists, and worked examples, see [Extended Playbook & Checklists](./references/playbook.md).

## When to Use

- Distilling long PDFs, RFCs, contracts, research papers, or multi-page web documents.
- Summarizing meeting transcripts, voice memos, screen recordings, or video lectures.
- Triaging noisy CI failures, stack traces, build logs, or multi-megabyte daemon logs.
- Producing executive briefs or change-only diffs across large codebases or doc revisions.
- Adapting a dense technical artifact for a tight reading surface (Telegram/mobile vs. full desktop report).

## Core Operating Principles

1. **Protect Critical Signal First (Fair Space Allocation).** Never let 2,000 lines of routine logs or background prose crowd out a deadline, blocker, failing test, or breaking change. Allocate output budget by priority tier before summarizing bulk material.
2. **Every Claim Has an Evidence Anchor.** Cite the exact origin—`file.ts:L120-L145`, `page 14`, `00:18:42`, or source URL—so any reader can jump straight to ground truth.
3. **Never Re-Run Expensive Commands to Recover Detail.** Leave compact **Recovery Pointers** (exact file path, line range, byte offset, log section, or timestamp) for anything intentionally omitted so follow-up drills read only the needed slice.
4. **Search Before Reading; Slice Within Bounds.** `read_file` caps each read at 800 lines or 46,080 bytes. Locate target offsets with `grep` / `rg` first and read targeted slices (`<=220` lines) instead of dumping whole files.
5. **Delegate Huge Multi-File Sweeps.** If distillation requires scanning >5 large files or a broad directory tree, delegate the sweep to `aeolus-researcher` or `research` so raw dumps stay out of the main prompt cache.
6. **Redact Before Saving or Sharing.** Scrub tokens, session cookies, private URLs with embedded auth, internal IPs, and sensitive personal data before persisting digests to notes (`aeolus_notes`), memory, or messaging channels.

## Tool Routing by Source Type

| Input Type | Primary Ingestion Path | Targeted Slicing Strategy |
|---|---|---|
| Local text, Markdown, code, logs | `grep` / `rg -n` -> `read_file` (`StartLine`, `EndLine`) | Find error/heading markers first; read `<=220`-line windows around hits |
| Oversized single-line JSON/minified logs | `read_file` with `ByteOffset` or shell filter (`head`/`tail`/`jq`) | Extract keys or failing records; save raw path as recovery pointer |
| PDFs, images, audio notes, video files | `read_file` directly on the file path | Inspect table of contents/key frames/segments; anchor by page or `HH:MM:SS` |
| Public web pages, docs, changelogs | `aeolus_scrape_url` (`url`, `maxChars` 8000-20000) | Start at `8000` chars; raise to `20000` only for dense technical specs |
| Multi-file codebase or doc corpus | `aeolus-researcher` or `research` subagent | Subagent returns anchored digest + file/line map; main thread synthesizes |

## Step 1: Select the Digest Mode

Pick **one** primary mode based on the user's goal before reading deeply:

| Mode | Use When | Structure Priority | Typical Length |
|---|---|---|---|
| **Executive Brief** | User wants the "so what" and decision points fast | Verdict -> Deadlines/Risks -> Key Facts -> Next Step | 5-12 bullets |
| **Deep Extraction** | User needs structured specs, action items, metrics, or quotes | Schema/Table of extracted fields + exact anchors + caveats | Structured sections |
| **Diff / Change Brief** | Comparing v1 vs v2, before/after PRs, or policy updates | Breaking changes -> Behavioral deltas -> Unchanged scope | Delta-only table |
| **Log / Error Triage** | CI failure, crash dump, runtime or daemon log | Root error -> First failure site -> Count/frequency -> Noise omitted + recovery pointer | Compact incident card |

## Step 2: Apply Fair-Budget Space Allocation

Divide the output budget explicitly so bulk noise cannot starve high-urgency content:

1. **Tier 1 — Urgent & Actionable (Reserved Floor: 35% of space, NEVER truncated):**
   - Hard deadlines, dates, financial/quota impacts, blocking errors, security/data-loss risks, explicit owner action items.
2. **Tier 2 — Core Substance & Decisions (Target: 40% of space):**
   - Primary conclusions, architectural/factual changes, key numbers, resolved vs. open questions.
3. **Tier 3 — Context & Supporting Detail (Target: 15% of space):**
   - Background rationale, secondary observations, minor warnings grouped by count (e.g., `47x deprecation warnings in parser.ts`).
4. **Tier 4 — Omissions & Recovery Pointers (Reserved Floor: 10% of space):**
   - Explicit list of what was compressed or skipped, paired with exact `path:Lstart-Lend`, `page N`, or `HH:MM:SS` pointers for zero-re-run follow-up.

If a source has **multiple sections or streams** (e.g., 3 failing test suites or a 90-minute meeting with 5 topics), reserve a minimum slot per stream so one verbose section cannot consume the entire summary.

## Step 3: Surface-Appropriate Formatting

Match density and formatting to the delivery surface:

- **Mobile / Telegram / Quick Chat:**
  - Target `<=180-280` words (fits 1-2 phone screens).
  - Lead with 1-line **TL;DR**, then **Action / Deadlines**, then **Key Points** (3-5 bullets max), then **Drill-down pointer**.
  - Avoid wide Markdown tables (>3 columns wrap poorly on phones); use compact bullet pairs instead.
- **Terminal / Desktop / Saved Note (`aeolus_notes`):**
  - Target `300-800` words depending on mode.
  - Use scannable tables for comparisons, timelines, and action matrices.
  - Include full clickable file links (`[file.ts](file:///abs/path#L10-L40)`) and recovery commands/slices.

## Step 4: Redaction Gate (Mandatory Before Saving or Relaying)

Before writing a digest to `aeolus_notes`, a workspace file, or an external channel:
- Replace any observed API keys, bearer strings, session cookies, webhook URLs, or database auth strings with `[REDACTED:<TYPE>]`.
- Strip accidental private customer emails, phone numbers, or home addresses unless the user explicitly requested them in a private local context.
- Never copy raw `.env` blocks or auth headers verbatim into a summary—describe the configuration state instead (e.g., "Provider key missing for search service").

## Failure Modes & Recovery Matrix

| Failure Mode | Symptom | Correct Response |
|---|---|---|
| Truncated `aeolus_scrape_url` | Page exceeds `maxChars` and cuts off key section | Re-fetch once with `maxChars: 20000`, or narrow to a dedicated sub-page/section URL |
| Oversized log floods context | 10,000+ lines of repetitive INFO/stack spam | Filter via `grep -n` for `ERROR\|FATAL\|FAIL\|panic` and inspect the **first** root failure + last 40 lines; store full path as recovery pointer |
| Corrupt/unsearchable PDF or low-SNR audio | Text missing or speakers indistinct | Explicitly mark unclear spans as `[inaudible @ HH:MM:SS]` or `[unreadable on p. N]`; never guess numbers or dates |
| Mixed urgency in one artifact | One tiny deadline buried on page 19 of a 25-page doc | Scan for dates, currency, "must", "deadline", "breaking", and "deprecated" first; promote to Tier 1 |
| Context pressure during multi-file digest | Main session crosses high token volume | Offload remaining file reads to `aeolus-researcher` with a strict anchored-bullet return schema |

## Anti-Patterns (Never Do These)

- **Chronological prose dump:** Retelling a 60-minute meeting minute-by-minute instead of grouping by decisions, deadlines, and owners.
- **Unanchored numbers:** Quoting "$42k", "3x faster", or "due Friday" without the page, line, or timestamp anchor.
- **Silent omission:** Dropping half a document or 12 failing tests without noting what was omitted and how to recover it.
- **Re-running builds to see more log lines:** Re-executing an expensive test suite when the log output or artifact file can be sliced directly.
- **Leaking secrets into saved notes:** Pasting raw stack traces that contain auth headers or vault credentials into `aeolus_notes`.

## Pre-Delivery Verification Checklist

- [ ] Digest mode matches the user's actual need (Executive / Deep Extraction / Diff / Log Triage).
- [ ] Tier 1 urgent items (deadlines, blockers, errors, owners) appear at the top and were not crowded out by bulk text.
- [ ] Every key fact, metric, or error carries a concrete evidence anchor (`file:line`, `page`, `HH:MM:SS`, or URL).
- [ ] Omitted bulk sections include exact **Recovery Pointers** for instant drill-down without re-running work.
- [ ] Sensitive credentials, tokens, and private secrets are redacted before saving or relaying.
- [ ] Output length and layout fit the target surface (mobile/Telegram vs. full report).
