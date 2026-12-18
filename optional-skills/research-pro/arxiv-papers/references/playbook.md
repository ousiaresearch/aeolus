# ArXiv Papers — Extended Playbook & Checklists

Companion reference to [`SKILL.md`](../SKILL.md). Provides deterministic metadata retrieval commands, deep technical red-flag rubrics, multi-paper comparison templates, and BibTeX standards.

---

## 1. Compact arXiv Atom API Metadata Fetcher

Use this zero-dependency Python snippet to pull exact metadata (latest version, dates, categories, venue comment, abstract, PDF/HTML URLs) cleanly without dumping raw XML into context:

```bash
python3 - <<'PY'
import json, sys, urllib.parse, urllib.request, xml.etree.ElementTree as ET

query = "id_list=2402.12345"  # or: "search_query=all:speculative+decoding+AND+cat:cs.CL&max_results=5&sortBy=submittedDate&sortOrder=descending"
url = f"https://export.arxiv.org/api/query?{query}"
req = urllib.request.Request(url, headers={"User-Agent": "OusiaResearchArxivClient/1.0"})
with urllib.request.urlopen(req, timeout=20) as resp:
    root = ET.fromstring(resp.read())

ns = {"a": "http://www.w3.org/2005/Atom", "x": "http://arxiv.org/schemas/atom"}
entries = []
for e in root.findall("a:entry", ns):
    raw_id = (e.findtext("a:id", "", ns) or "").split("/abs/")[-1]
    entries.append({
        "arxiv_id": raw_id,
        "title": " ".join((e.findtext("a:title", "", ns) or "").split()),
        "published": (e.findtext("a:published", "", ns) or "")[:10],
        "updated": (e.findtext("a:updated", "", ns) or "")[:10],
        "authors": [a.findtext("a:name", "", ns) for a in e.findall("a:author", ns)],
        "primary_category": (e.find("x:primary_category", ns).attrib.get("term") if e.find("x:primary_category", ns) is not None else ""),
        "comment": " ".join((e.findtext("x:comment", "", ns) or "").split()),
        "journal_ref": " ".join((e.findtext("x:journal_ref", "", ns) or "").split()),
        "html_url": f"https://arxiv.org/html/{raw_id}",
        "pdf_url": f"https://arxiv.org/pdf/{raw_id}.pdf",
        "abstract": " ".join((e.findtext("a:summary", "", ns) or "").split()),
    })
print(json.dumps(entries, indent=2))
PY
```

### arXiv Search Field Syntax Reference
- `ti:"exact phrase"` — title match
- `au:surname_f` — author match (e.g., `au:vaswani`)
- `cat:cs.LG` — primary or cross-listed arXiv category
- `abs:keyword` — abstract match
- Combine with `AND`, `OR`, `ANDNOT` (URL-encoded or passed via `urllib.parse.urlencode`).
- Respect arXiv API courtesy rate limit: <= 1 request every 3 seconds when batching multiple queries.

---

## 2. Targeted PDF / HTML Reading Strategy

Prefer `https://arxiv.org/html/<id>` via `aeolus_scrape_url` when available (arXiv publishes native HTML for most recent LaTeX submissions), because tables and equations extract cleanly without PDF column-interleaving corruption.

When only a PDF exists:
1. Download to a scratch directory (never pollute the repo root).
2. Extract page count and section headings first so you only read targeted page slices:
   ```bash
   python3 - <<'PY'
   import shutil, subprocess, sys
   # Uses pdftotext if installed, or pypdf if available; prints compact TOC / section headers
   pdf = sys.argv[1]
   if shutil.which("pdftotext"):
       out = subprocess.check_output(["pdftotext", "-f", "1", "-l", "3", pdf, "-"], text=True, errors="ignore")
       print(out[:4000])
   else:
       print("pdftotext not available; use read_file with explicit StartLine/EndLine or pypdf")
   PY
   ```
3. Use `read_file` on targeted pages/slices for:
   - Page 1 (Abstract + Teaser)
   - Main Results Tables + Footnotes
   - Ablation Tables
   - Limitations + Appendix Hyperparameters / Compute Details

---

## 3. Critical Audit Rubric & Red-Flag Matrix

Score every deep-dived paper against these 8 operational audit checks:

| # | Audit Dimension | Green Signal | Red Flag (Must Call Out Explicitly) |
|---|---|---|---|
| 1 | **Baseline Parity** | Baselines re-run under identical harness, budget, and tuning | Numbers copied from prior papers; weak/outdated baselines; unequal inference compute |
| 2 | **Ablation Attribution** | Incremental rows isolate each proposed component's exact delta | Only full model vs weak baseline shown; gain comes from backbone/data rather than headline method |
| 3 | **Statistical Rigor** | Multi-seed mean + std/CI; significance on tight margins | Single-run cherry-picked seed; bolding `+0.1%` gains inside noise floor |
| 4 | **Benchmark Health** | Fresh/held-out/contaminated-checked benchmarks + real downstream tasks | Saturated benchmarks (>95%), tiny N (<100), or synthetic toy tasks only |
| 5 | **Compute Transparency** | Exact GPU model, GPU-hours, tokens, peak VRAM, wall-clock latency | Reports FLOPs only while hiding memory-bandwidth/communication overhead |
| 6 | **Scaling & Sensitivity** | Shows sensitivity curves for key hyperparameters and failure regimes | Fragile magic constants tuned per dataset without sensitivity analysis |
| 7 | **Reproducibility** | Public code + config + exact prompt/eval scripts matching paper | "Code will be released upon acceptance" on a 12-month-old preprint |
| 8 | **Scope Honesty** | Claims tightly match tested domain; explicit failure modes | Broad claims ("generalizes to all tasks") backed by one narrow dataset |

---

## 4. Standardized Synthesis & Comparison Templates

### Single-Paper Executive Brief Template
```markdown
## <Paper Title>
- **Provenance:** `arXiv:YYMM.NNNNN vN` | Published: `YYYY-MM-DD` | Updated: `YYYY-MM-DD` | Venue: `<Preprint / Conf YYYY>` | Code: `<URL or Not released>`
- **Core Idea (1 sentence):** <Minimal mechanistic delta without marketing framing.>

### Measured Facts (Verified from Source Tables)
- On `<Dataset / Split>` (`<Metric>`), `<Method>` achieved `<Value>` vs `<Strongest Baseline>` at `<Value>` under `<Budget / Hardware>` (Table `<N>`, `<Date>`).
- Ablation (Table `<M>`): removing `<Core Component>` dropped score by `<Delta>`, whereas `<Auxiliary Trick>` accounted for `<Delta>`.

### Author Claims / Unverified Scope
- Authors claim `<broader generalization>`, which is not directly tested outside `<narrow regime>`.
- We believe `<engineering risk or applicability hypothesis>` based on `<specific table/constraint>`.

### Audit Highlights
- **Strengths:** <Concrete empirical strengths>
- **Caveats / Red Flags:** <Baseline gaps, latency cost, missing error bars, or compute constraints>

### What This Means for What We Build
- **Verdict:** `<Adopt | Prototype | Watch | Skip>`
- **Action / Trigger:** <Exact next experiment with success/kill metric, or trigger to revisit>
```

### Multi-Paper Matrix Template
```markdown
| Paper (ID vN, Date, Venue) | Core Mechanism | Benchmark / Metric (Harness) | Headline Delta vs Strongest Baseline | Compute / Latency Cost | Key Caveat | Verdict |
|---|---|---|---|---|---|---|
| Author et al. (`2501.00001v2`, 2025-02-14, Preprint) | ... | ... | ... | ... | ... | Prototype |
```

### Verified BibTeX Template
Pull canonical fields directly from arXiv metadata; never guess author lists or page numbers:
```bibtex
@misc{author2025shortkey,
  title         = {Exact Title Preserving {Acronyms} and Capitalization},
  author        = {First Author and Second Author},
  year          = {2025},
  eprint        = {2501.00001},
  archivePrefix = {arXiv},
  primaryClass  = {cs.LG},
  url           = {https://arxiv.org/abs/2501.00001}
}
```

---

## 5. Multi-Paper Sweep Delegation Pattern (`aeolus-researcher`)

When asked to survey 4+ papers on a topic:
1. Run one focused arXiv API metadata query to build a shortlist of 5–10 candidate IDs with dates.
2. Dispatch `aeolus-researcher` with the exact shortlisted arXiv IDs and the Pass 1 + Pass 2 extraction rubric (instructing it to return only structured JSON/Markdown per paper with table citations and red flags).
3. In the main thread, cross-check any surprising outlier metric directly against the source HTML/PDF table, build the normalized matrix, persist durable notes via `aeolus_notes` if requested, and deliver the final engineering verdict.
