# Data Wrangler — Extended Playbook & Checklists

Companion reference to [`SKILL.md`](../SKILL.md). Contains drop-in bounded profiler scripts for CSV, JSONL, SQLite, and Parquet datasets, join-fanout verification patterns, provenance manifest templates, and visualization recipes.

---

## 1. Zero-Dependency CSV / TSV Schema Profiler (Python 3)

Runs in streaming mode with bounded memory and outputs a compact JSON profile safe for main context:

```bash
python3 - <<'PY' path/to/data.csv
import collections, csv, hashlib, json, math, os, sys

path = sys.argv[1]
h = hashlib.sha256()
with open(path, "rb") as fb:
    for chunk in iter(lambda: fb.read(65536), b""):
        h.update(chunk)

with open(path, "r", encoding="utf-8-sig", newline="") as f:
    sample = f.read(8192)
    f.seek(0)
    try:
        dialect = csv.Sniffer().sniff(sample, delimiters=",\t;|")
    except csv.Error:
        dialect = csv.excel
    reader = csv.DictReader(f, dialect=dialect)
    cols = reader.fieldnames or []
    stats = {
        c: {"null": 0, "empty": 0, "num": [], "vals": collections.Counter(), "uniq_cap": False}
        for c in cols
    }
    rows = 0
    ragged = 0
    for row in reader:
        rows += 1
        if None in row or any(v is None for v in row.values()):
            ragged += 1
        for c in cols:
            raw = row.get(c)
            if raw is None:
                stats[c]["null"] += 1
                continue
            s = raw.strip()
            if s == "" or s.lower() in {"null", "none", "nan", "na", "n/a"}:
                stats[c]["empty"] += 1
                continue
            if len(stats[c]["vals"]) < 5000:
                stats[c]["vals"][s] += 1
            else:
                stats[c]["uniq_cap"] = True
            try:
                v = float(s.replace(",", ""))
                if math.isfinite(v):
                    stats[c]["num"].append(v)
            except ValueError:
                pass

def pct(arr, q):
    if not arr:
        return None
    k = (len(arr) - 1) * q
    lo, hi = math.floor(k), math.ceil(k)
    return round(arr[lo] + (arr[hi] - arr[lo]) * (k - lo), 6)

summary = {
    "file": path,
    "bytes": os.path.getsize(path),
    "sha256": h.hexdigest(),
    "delimiter": dialect.delimiter,
    "rows": rows,
    "ragged_rows": ragged,
    "columns": {},
}
for c, st in stats.items():
    nums = sorted(st["num"])
    non_empty = rows - st["null"] - st["empty"]
    col_info = {
        "null_or_empty": st["null"] + st["empty"],
        "null_rate_pct": round(((st["null"] + st["empty"]) / rows * 100), 2) if rows else 0.0,
        "distinct": f">{len(st['vals'])}" if st["uniq_cap"] else len(st["vals"]),
        "top5": st["vals"].most_common(5),
    }
    if non_empty > 0 and len(nums) == non_empty:
        col_info["numeric"] = {
            "min": nums[0],
            "p50": pct(nums, 0.5),
            "p95": pct(nums, 0.95),
            "max": nums[-1],
            "mean": round(sum(nums) / len(nums), 6),
        }
    summary["columns"][c] = col_info

print(json.dumps(summary, indent=2))
PY
```

---

## 2. Streaming JSONL Schema & Depth Profiler (Python 3)

Inspects nested keys, type drift across records, and parse errors without loading the entire file into RAM:

```bash
python3 - <<'PY' path/to/events.jsonl
import collections, json, sys

path = sys.argv[1]
key_types = collections.defaultdict(collections.Counter)
rows = 0
bad_lines = 0

with open(path, "r", encoding="utf-8") as f:
    for line in f:
        line = line.strip()
        if not line:
            continue
        try:
            obj = json.loads(line)
        except json.JSONDecodeError:
            bad_lines += 1
            continue
        rows += 1
        if isinstance(obj, dict):
            for k, v in obj.items():
                key_types[k][type(v).__name__] += 1
        else:
            key_types["$root"][type(obj).__name__] += 1

print(json.dumps({
    "file": path,
    "valid_records": rows,
    "bad_lines": bad_lines,
    "fields": {k: dict(v) for k, v in sorted(key_types.items())},
}, indent=2))
PY
```

---

## 3. SQLite Read-Only Audit & Query Template

Always open SQLite databases read-only so WAL/journal state or tables are never modified accidentally:

```bash
# 1. Inspect tables, views, indexes, and row counts safely
python3 - <<'PY' path/to/app.db
import json, sqlite3, sys

uri = f"file:{sys.argv[1]}?mode=ro"
con = sqlite3.connect(uri, uri=True)
cur = con.cursor()
tables = [r[0] for r in cur.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")]
out = {}
for t in tables:
    cols = [{"name": r[1], "type": r[2], "notnull": bool(r[3]), "pk": bool(r[5])} for r in cur.execute(f'PRAGMA table_info("{t}")')]
    cnt = cur.execute(f'SELECT COUNT(*) FROM "{t}"').fetchone()[0]
    out[t] = {"rows": cnt, "columns": cols}
print(json.dumps(out, indent=2))
PY
```

### Checking Index Usage & Join Fan-Out in SQLite
```sql
-- Verify query plan before running heavy joins on large tables
EXPLAIN QUERY PLAN
SELECT a.id, b.category
FROM orders a
LEFT JOIN catalog b ON a.item_id = b.item_id
LIMIT 20;

-- Fan-out guard: compare base count vs joined count
SELECT
  (SELECT COUNT(*) FROM orders) AS base_rows,
  (SELECT COUNT(*) FROM orders a LEFT JOIN catalog b ON a.item_id = b.item_id) AS joined_rows;
```

---

## 4. Parquet & Large-File Inspection via DuckDB / PyArrow

When `duckdb` is installed, inspect Parquet or multi-hundred-MB CSVs directly with columnar pushdown:

```bash
# Schema + summary stats (min, max, approx_unique, avg, null_percentage)
duckdb -c "SUMMARIZE SELECT * FROM read_parquet('data/*.parquet');"

# Export cleaned subset non-destructively to Parquet
duckdb -c "
  COPY (
    SELECT id, CAST(created_at AS TIMESTAMPTZ) AS created_utc, amount_cents
    FROM read_csv_auto('raw/transactions.csv')
    WHERE amount_cents IS NOT NULL
  ) TO 'derived/transactions_clean.parquet' (FORMAT PARQUET);
"
```

---

## 5. Non-Destructive Provenance Manifest Schema

Write `derived/<name>_provenance.json` alongside every cleaned dataset:

```json
{
  "generated_at_utc": "2026-12-18T18:00:00Z",
  "inputs": [
    {
      "path": "raw/events_2026.csv",
      "sha256": "<64-hex-sha256>",
      "rows": 148220
    }
  ],
  "outputs": [
    {
      "path": "derived/events_2026_clean.parquet",
      "sha256": "<64-hex-sha256>",
      "rows": 146910
    }
  ],
  "dropped_rows": {
    "missing_timestamp": 842,
    "exact_duplicate_event_id": 468
  },
  "transform_command": "python3 scripts/clean_events.py raw/events_2026.csv derived/events_2026_clean.parquet"
}
```

---

## 6. Visualization Patterns

### Inline Mermaid `xychart-beta` (Quick Trend / Bar Visual)
```mermaid
xychart-beta
    title "Monthly Active Sessions (n = 42,180; excl. 312 null-ts rows)"
    x-axis ["Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    y-axis "Sessions (count)" 0 --> 10000
    bar [5420, 6110, 6890, 7430, 7920, 8410]
    line [5420, 6110, 6890, 7430, 7920, 8410]
```

### High-DPI Visual Report via `aeolus_render`
For multi-series distributions, scatter plots, or executive charts:
1. Generate a clean self-contained HTML/SVG chart from exact computed JSON arrays (never hardcode rounded guesses).
2. Render to retina PNG via `aeolus_render` with explicit viewport sizing and clean typography.
3. Inspect the rendered PNG with `read_file` to confirm axis labels never clip, legends do not overlap bars/lines, and `n` + units + exclusions are clearly printed in the subtitle.
