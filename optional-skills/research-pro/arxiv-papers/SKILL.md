---
name: arxiv-papers
description: Searches, retrieves, critically reads, and synthesizes arXiv preprints and academic papers, separating measured empirical results from author claims. Use when investigating papers, reviewing literature, or comparing methods.
version: 1.0.0
author: Ousia Research
license: MIT
---

# ArXiv Papers

Operational research protocol for finding, retrieving, critically dissecting, and synthesizing arXiv preprints and technical papers with Ousia epistemic rigor: **"We measure what we claim. Beliefs carry 'we believe'; facts carry a date."**

Treat every preprint as an unverified technical claim until its exact setup, baselines, ablations, compute cost, and limitations are checked against its primary tables and figures.

## 1. Tool Routing & Scope Decision Tree

Match the tool chain to the research question before pulling full PDFs:

| Task | Primary Tools | Budget & Discipline |
|---|---|---|
| Single paper lookup & quick feasibility screen | `aeolus_web_search` + `aeolus_scrape_url` (`https://arxiv.org/abs/<id>`) | Fetch metadata + abstract + HTML/PDF intro first; stop early if out of scope |
| Deep technical dissection of 1–2 local or fetched PDFs | `read_file` on targeted page/line slices of downloaded PDF or arXiv HTML (`https://arxiv.org/html/<id>`) | Never dump a 40-page paper raw into main context; read abstract, figures, tables, limitations first |
| Multi-paper literature sweep (4+ papers) or SOTA survey | Delegate raw ingestion to `aeolus-researcher` subagent, synthesize matrix in main thread | Keep raw paper text in disposable subagent context; return structured dated comparison |
| Persisting durable paper takeaways for future projects | `aeolus_notes` (tagged by topic + arXiv ID + version + date) | Record exact version `vN`, measured metrics, and concrete applicability verdict |

## 2. Structured Query & Version Hygiene

Never cite a paper from memory or rely on a vague blog summary when the primary arXiv record is reachable.

### Query Formulation
- **Exact ID lookup:** Canonicalize IDs to `YYMM.NNNNN` (e.g., `2402.12345`) and check the explicit version suffix (`v1`, `v2`, `v3`). Always retrieve the latest version unless auditing a specific historical revision.
- **Targeted search queries:** Combine `site:arxiv.org` with title phrases, primary author surnames, and arXiv category codes (`cs.CL`, `cs.LG`, `cs.AI`, `cs.CV`, `cs.RO`, `cs.SE`, `cs.DC`, `stat.ML`, `q-bio`, `math.OC`).
- **Metadata API verification:** Query the public arXiv Atom API (`https://export.arxiv.org/api/query?id_list=<id>` or `search_query=...`) via a compact local Python/Bun parser (see playbook) to extract exact `id`, `published`, `updated`, `authors`, `categories`, `comment` (venue acceptance / page count / code URL), and `pdf` link.
- **Preprint vs Peer-Reviewed Status:** Always label whether a paper is an unrefereed arXiv preprint or accepted at a specific peer-reviewed venue (with year), verified via the arXiv `comment` field, DOI/journal-ref, or official conference proceedings—never infer peer review from arXiv hosting alone.

## 3. Two-Pass Critical Reading Protocol

Read papers systematically so critical caveats in Section 5 or Appendix C are never missed while hype in the Introduction is over-weighted.

### Pass 1 — High-Signal Triage (Go / No-Go)
Inspect only:
1. **Header & Provenance:** Exact title, authors/affiliations, arXiv ID + `vN`, submission date, revision date, venue status, and public code/weights availability.
2. **Abstract & Introduction Claims:** Extract the concrete claimed delta (what changed, on which task, by how much).
3. **Teaser Figure & Main Results Table:** Verify whether the headline gain actually matches the bolded numbers and inspect table footnotes for hidden settings (e.g., extra training data, test-time compute, or non-standard prompts).
4. **Limitations, Broader Impact, & Failure Cases:** Read limitations before diving into math; authors often disclose the real constraints here.

**Decision Gate:** If the paper solves a different regime (e.g., 100x compute, toy synthetic benchmark only, or superseded by a newer baseline), stop at Pass 1 and record a concise 5-line disposition note.

### Pass 2 — Deep Technical Audit
For papers that pass triage, audit five concrete dimensions:
1. **Method Delta:** Strip away branding and isolate the minimal mathematical or algorithmic change over the strongest prior method.
2. **Baseline Fairness:** Check whether baselines use equivalent parameter counts, training tokens, hyperparameter tuning budgets, and prompt/decoding budgets. Flag copied numbers from older papers whose evaluation harness differs.
3. **Ablation Integrity:** Inspect the ablation table. Does the core novelty actually drive the gain, or do auxiliary tricks (larger batch, data filtering, longer schedule, better backbone) explain most of the delta?
4. **Compute, Latency, & Memory Realism:** Record hardware (GPU type/count), wall-clock training/inference cost, memory overhead, and asymptotic complexity. A +0.8% benchmark gain at 4x inference latency is often a net regression for production systems.
5. **Reproducibility & Statistical Rigor:** Check error bars / confidence intervals / multi-seed variance, benchmark saturation or contamination risks, train/test leakage, and whether released code reproduces the reported tables.

## 4. Epistemic Separation: Facts vs Claims

Every synthesis must visibly separate verified empirical observations from author speculation:

- **Measured Facts (dated, scoped):** State exact number, metric, dataset/split, hardware/budget, and paper date/version. Example: *"On SWE-bench Verified (500 tasks, pass@1), Method X scored 48.2% vs Baseline Y at 44.6% under a 30-step cap (Smith et al., arXiv:2501.00001v2, updated 2025-02-14)."*
- **Author Claims & Unverified Extrapolations:** Tag explicitly as *"Authors claim..."* or *"We believe (unverified in-paper)..."* whenever a statement generalizes beyond the tested datasets, omits baselines, or lacks an ablation.
- **Never fabricate numbers, citations, or arXiv IDs.** If a figure or appendix table could not be inspected cleanly, state explicitly: *"Not verified from source table."*

## 5. Multi-Paper Comparison & Engineering Verdict

When comparing 2+ papers, build a normalized matrix before drawing conclusions:

| Dimension | Required Normalization |
|---|---|
| Paper & Date | Short label + `arXiv:ID vN` + revision date + venue status |
| Core Mechanism | 1-sentence stripped-down algorithmic delta (no marketing jargon) |
| Primary Metric & Split | Exact benchmark, split, and evaluation harness; flag incomparable splits with `[diff harness]` |
| Compute / Inference Cost | Training cost + inference latency/memory overhead relative to baseline |
| Key Limitation / Caveat | Strongest ablation weakness, missing baseline, or narrow regime |
| Reproducibility | Official code/weights/data status (verified URL or "not released") |

### Actionable Verdict ("What This Means for What We Build")
Close every analysis with a concrete engineering disposition:
- **Adopt:** Proven gain under matching constraints, clean implementation path, low complexity tax.
- **Prototype:** Promising mechanism but unverified on our domain/scale; specify the exact 1-day falsifiable experiment and kill criterion.
- **Watch:** Conceptually strong but blocked by compute, missing code, or narrow synthetic benchmarks; state the concrete trigger that would re-open evaluation.
- **Skip:** Superseded, benchmark-gamed, or unfavorable accuracy-to-latency tradeoff; state why in one sentence.

## 6. Failure Modes & Anti-Patterns

| Failure Mode | Symptom | Concrete Guardrail |
|---|---|---|
| Abstract-only synthesis | Repeating introduction hype while missing weak ablations or 5x latency cost | Always verify Main Results table, table footnotes, and Ablations before citing gains |
| Stale version citation | Citing `v1` numbers that were corrected or retracted in `v2`/`v3` | Check arXiv `updated` timestamp and highest `vN` on every paper |
| Apples-to-oranges comparison | Merging numbers across different benchmarks, shot counts, or evaluation harnesses | Tag mismatched protocols with `[diff harness]` and refuse to rank directly |
| Context flooding | Dumping full 30-page PDF text into main conversation | Use arXiv HTML or targeted `read_file` slices; delegate 4+ paper sweeps to `aeolus-researcher` |
| Invented BibTeX or IDs | Plausible-looking arXiv IDs or misattributed coauthors | Pull exact BibTeX/metadata directly from arXiv Atom API or `/bibtex/<id>` |

## 7. Verification Checklist & Handoff Format

Before delivering a paper review or literature brief, verify:
- [ ] Every arXiv ID, version (`vN`), publication/revision date, and venue status was verified from primary metadata.
- [ ] Pass 1 (Abstract, Figures, Tables, Limitations) and Pass 2 (Method, Baselines, Ablations, Compute) were completed for deep-dived papers.
- [ ] Measured facts carry exact metrics, datasets, and dates; author claims and interpretations are explicitly separated.
- [ ] Multi-paper tables flag non-comparable harnesses or compute budgets explicitly.
- [ ] Citations/BibTeX match primary metadata with zero fabricated authors or IDs.
- [ ] Includes a crisp **"What This Means for What We Build"** verdict with Adopt/Prototype/Watch/Skip disposition.

**Handoff Format:** Deliver (1) Provenance Header (ID/vN/date/venue/code status), (2) 3-Bullet Executive Synthesis, (3) Measured Facts vs Author Claims split, (4) Audit Scorecard (Method/Baselines/Ablations/Compute/Reproducibility), (5) Comparative Matrix (if multi-paper), (6) Engineering Verdict, and (7) Verified BibTeX.

See [Extended Playbook & Checklists](./references/playbook.md) for arXiv Atom API query scripts, red-flag audit rubrics, BibTeX templates, and a worked two-pass synthesis template.
