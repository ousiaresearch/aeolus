---
name: data-wrangler
description: Profiles, cleans, queries, and visualizes local CSV, JSON/JSONL, SQLite, and Parquet datasets reproducibly via bounded scripts without mutating source data or eyeballing numbers. Use when analyzing local datasets.
version: 1.0.0
author: Ousia Research
license: MIT
---

# Data Wrangler

Operational protocol for profiling, cleaning, querying, and visualizing local CSV, TSV, JSON/JSONL, SQLite, and Parquet datasets with strict reproducibility and zero fabricated or eyeballed numbers.

Every reported count, average, quantile, percentage, or anomaly must trace directly to an executed local script or SQL query over the full dataset—never from skimming the first 50 lines.

## 1. Non-Negotiable Data Invariants

1. **Schema first, raw dump never:** Never dump raw files (> 100 rows) into main context. Run a compact profiler script that prints schema, row count, null rates, cardinality, quantiles, and 3–5 sample rows.
2. **Never mutate raw inputs in place:** Treat source files as read-only inputs. Write cleaned or derived datasets to a sibling `derived/` directory (or explicit new output path) with a provenance note recording input SHA-256, transform script, and input/output row counts.
3. **Every number carries its query:** When reporting a metric, cite the exact script or SQL command (and filter/null handling) that produced it.
4. **Separate missingness from zero:** Report `null_count`, `empty_string_count`, and explicit sentinel counts (`-1`, `0`, `"N/A"`, `"unknown"`) separately before computing means or rates.

## 2. Engine & Tool Selection Decision Tree

Choose the fastest deterministic local tool that handles the format and size without memory blowups:

| Format & Size | Primary Local Engine | Notes & Guardrails |
|---|---|---|
| CSV / TSV (< 200 MB) | Python 3 (`csv`, `statistics`, or `pandas` if installed) | Inspect encoding (UTF-8 BOM), delimiter, quotechar, and ragged rows first |
| JSON / JSONL (nested or streaming) | Python 3 streaming line parser (`json.loads`) or `jq` | Stream JSONL line-by-line; flatten nested keys explicitly rather than guessing |
| SQLite (`.db`, `.sqlite`, `.sqlite3`) | `sqlite3 -readonly` or Python `sqlite3` with `mode=ro` URI | Always run `.tables` / `PRAGMA table_info` first; bound interactive previews with `LIMIT` |
| Parquet or > 200 MB multi-file tables | `duckdb` CLI / Python `duckdb` or `polars` / `pyarrow` | Push projections and filters down to Parquet row groups; never `json.load` multi-GB blobs |
| Visual output & charts | `aeolus_render` (SVG/HTML-to-PNG card) or Mermaid `xychart-beta` | Label axes, units, sample size `n`, date span, and excluded nulls |

## 3. Four-Phase Analysis Workflow

### Phase 1 — Schema-First Profiling (Bounded Output)
Before answering any analytical question, run a read-only profile capturing:
- **Physical metadata:** File path, byte size, SHA-256 hash, line/row count, encoding/BOM, and delimiter.
- **Per-column profile:** Inferred type (int/float/bool/iso-date/string/mixed), null count & `%`, empty-string count, distinct cardinality, min/max, numeric `p50`/`p95`/`p99` (for numeric columns), and top-5 frequent values (for low-cardinality categoricals).
- **SQLite introspection:** Run `SELECT name, type FROM sqlite_master WHERE type IN ('table','view','index');`, `PRAGMA table_info(<table>);`, and exact `SELECT COUNT(*) FROM <table>;` before writing analytical joins.

### Phase 2 — Statistical Sanity & Trap Audit
Run targeted sanity checks before trusting any aggregate:
1. **Duplicate detection:** Check both exact full-row duplicates and primary/business-key duplicates (`COUNT(*)` vs `COUNT(DISTINCT key)`).
2. **Join fan-out verification:** For every join, print `left_rows`, `right_rows`, and `joined_rows`. If `joined_rows > left_rows` unexpectedly, inspect duplicate join keys immediately before summing metrics.
3. **Sentinel & type-coercion traps:** Scan string columns for `"null"`, `"None"`, `"N/A"`, `"-"`, and numeric columns for magic placeholders (`-1`, `99999`, `0` in price/duration fields).
4. **Timestamp & timezone discipline:** Verify whether timestamps are UTC (`Z`/`+00:00`), offset-aware, or naive local strings; check for mixed `MM/DD/YYYY` vs `DD/MM/YYYY` parsing failures and `1970-01-01` epoch-zero artifacts.
5. **Denominator & survivorship bias:** Confirm whether percentages divide by total rows, non-null rows, or filtered active cohorts; explicitly report excluded rows so denominators are never silently inflated or shrunk.

### Phase 3 — Reproducible Non-Destructive Cleaning & Querying
- Write clean, parameterized scripts (e.g., `scripts/analyze.py` or `queries/summary.sql`) rather than fragile unrecorded edits.
- Output derived tables to `derived/<dataset>_clean.csv` or `.parquet` alongside `derived/<dataset>_provenance.json` containing: source path, source SHA-256, UTC timestamp, transform command, input row count, output row count, and dropped-row breakdown by reason.
- Verify round-trip integrity on derived files (re-read row count, schema, and key sums against the source query).

### Phase 4 — Clear Visualization & Presentation
- Present compact Markdown tables (<= 15 rows for top/bottom breakdowns) with exact precision appropriate to the data (never misleading 10-decimal floating-point noise).
- Use Mermaid `xychart-beta` for crisp inline trend/bar charts when text output suffices, or `aeolus_render` to produce high-DPI retina PNG charts/briefs for multi-series visual deliverables (and visually inspect rendered images via `read_file`).
- Every chart and table must state: **exact units**, **sample size (`n = ...`)**, **date range**, and **null/filter exclusions**.

## 4. Failure Modes & Anti-Patterns

| Failure Mode | Symptom | Concrete Guardrail |
|---|---|---|
| Eyeballing from `head -n 50` | Reporting wrong totals, missing rare categories, or assuming clean types | Always compute counts/types across 100% of rows via script or SQL |
| Silent join multiplication | Revenue or event counts double after joining a 1-to-many lookup table | Assert `joined_rows == expected_rows` and check `COUNT(DISTINCT key)` pre-join |
| In-place source corruption | Overwriting original CSV/SQLite file during cleaning or schema experiments | Open SQLite in `mode=ro`; write all cleaned outputs to `derived/` |
| Mixed timezone / date parsing | Midnight spikes, negative durations, or dropped rows on `YYYY-DD-MM` swaps | Parse with explicit format strings and normalize all timestamps to UTC |
| Mean distorted by outliers/sentinels | Average latency/price skewed by `-1` error codes or 100x outliers | Always report `median (p50)`, `p95`, `min`, `max`, and sentinel counts alongside `mean` |
| Unbounded SQLite / JSON output | Dumping 50,000 rows into terminal and blowing context budget | Always enforce `LIMIT` on row previews; aggregate in SQL/Python before printing |

## 5. Verification Checklist & Handoff Format

Before concluding any data analysis or wrangling task, verify:
- [ ] Full-dataset profile executed (zero estimates from partial previews).
- [ ] Raw input files untouched (verified via unchanged `git status` or SHA-256); derived outputs saved separately with provenance.
- [ ] Duplicates, nulls/sentinels, timestamp consistency, and join row counts explicitly checked.
- [ ] Every reported metric cites the exact script/query, denominator definition, and sample size `n`.
- [ ] Any generated charts (`aeolus_render` or Mermaid) display clear axes, units, date bounds, and were inspected for readability.

**Handoff Format:** Deliver (1) Dataset Provenance (path, size, SHA-256, row/column count, date span), (2) Data Quality Findings (nulls, duplicates, sentinels, exclusions), (3) Key Analytical Results (exact tables/metrics with denominators and `n`), (4) Visuals (inline chart or rendered asset path), and (5) Exact Reproducible Commands/Scripts + Derived Output Paths.

See [Extended Playbook & Checklists](./references/playbook.md) for drop-in CSV/JSONL/SQLite/Parquet profiler scripts, join-fanout checks, provenance JSON schemas, and chart templates.
