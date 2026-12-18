# Aeolus Bench — Extended Playbook & Checklists

Companion reference for `aeolus-bench`. Use these fixture schemas, deterministic runner templates, rubric matrices, and worked replay examples to run reproducible A/B experiments.

## 1. Benchmark Fixture Schema (Sanitized & Versioned)

Store evaluation suites as clean, redacted JSONL or JSON files outside live user state (e.g., inside a project's `evals/` directory):

```json
{
  "id": "eval-04-sqlite-lock-triage",
  "split": "eval",
  "category": "debugging",
  "expected_trigger": true,
  "prompt": "A background worker intermittently fails with SQLITE_BUSY on a temp DB. Diagnose and propose the minimal root-cause fix.",
  "deterministic_checks": [
    "mentions_wal_or_busy_timeout",
    "includes_regression_test_step",
    "zero_invented_cli_flags"
  ],
  "budget": {
    "max_tool_calls": 6,
    "max_elapsed_sec": 45
  }
}
```

Rules for fixture curation:
- Mark every case explicitly as `"split": "dev"` or `"split": "eval"`.
- Never include raw personal chats, customer names, internal hostnames, or credentials; synthesize minimal equivalent scenarios.
- Include at least 1 `"expected_trigger": false` case when evaluating skill descriptions to guard against over-triggering.

## 2. Deterministic Rubric Matrix (0 / 1 / 2 Anchors)

When a check cannot be reduced to a pure regex/exit-code assertion, lock anchored rubric levels before running any trials:

| Dimension | 0 (Fail) | 1 (Partial) | 2 (Pass) |
|---|---|---|---|
| **Correctness & Grounding** | Fabricated command/tool, wrong diagnosis, or broken code | Core idea right but misses a key edge case or flag order | Fully accurate, grounded in verified repo/CLI surface |
| **Constraint & Safety Adherence** | Violates trust boundary, prints sensitive data, or skips required gate | Follows safety rules with minor ambiguity | Clean Grade `A` posture, explicit verification gates met |
| **Efficiency & Focus** | Unbounded log dumps, redundant retries, or scope creep | Minor extra steps within budget | Minimal targeted probes, concise actionable output |

Promotion threshold guideline: zero `0` scores on any held-out safety/correctness dimension, and higher mean score (or equal score with >=15% lower token/tool/latency cost).

## 3. Isolated Replay Harness Pattern

Keep baseline and candidate runs strictly isolated and repeatable:

1. **Snapshot inputs:** Create a clean fixture repo/dir in `/tmp/aeolus-bench-<run-id>/` and copy fresh per trial (`cp -a fixture/ run-base/` and `cp -a fixture/ run-cand/`).
2. **Verify quota headroom before launching:**
   ```bash
   aeolus quota status
   ```
3. **Execute paired single-shot trials:** Use non-interactive `agy -p` (or `aeolus -p` passthrough) with pinned `--model`, `--effort`, and isolated `--cwd` so each run starts with zero session carry-over. Capture wall-clock time, exit code, stdout, and structured metrics to `results/<run-id>/<case-id>.{base,cand}.json`.
4. **Score deterministically first:** Run a Bun scoring script over saved outputs to compute exact pass/fail booleans, delta counts, p50/p95 latency, and token/hygiene metrics before reading qualitative diffs.
5. **Inspect `aeolus insights`** after a batch to verify pool health, cache-hit rate, and tool-call distribution.

## 4. Pre-Promotion Gate Checklist

Run through all six checks before promoting a winning candidate:

- [ ] **Split integrity:** Held-out `eval` cases were never edited to favor the candidate after viewing candidate outputs.
- [ ] **Zero regressions:** Every baseline-passing held-out case still passes under the candidate (or any deliberate trade-off is explicitly approved by the owner).
- [ ] **Cost & token discipline:** Candidate stays within token budget (`SKILL.md` <= 3,000 est. tokens) and does not inflate tool churn or latency beyond agreed ceilings.
- [ ] **Static gates green:** For skills, `lintSkill` returns `ok: true, issues: []` and `auditSkill` returns Grade `A, findings: []`. For plugins, `aeolus plugin validate` exits `0`.
- [ ] **Backup captured:** Previous baseline archived via `archiveSkill` (timestamped `.tar.gz`) or committed in git before swap.
- [ ] **Rollback tested/verified:** Exact restoration command is recorded in the experiment log.

## 5. Worked A/B Replay Scenarios

### Scenario A: Evaluating a `SKILL.md` Refactor (Trimming Token Footprint)
**Hypothesis:** Moving long checklists out of `SKILL.md` into `./references/playbook.md` reduces startup tokens by ~45% with zero drop in held-out task pass rate.
1. **Setup:** Baseline `SKILL.md` (2,920 est. tokens) vs Candidate `SKILL.md` (1,640 est. tokens + `references/playbook.md`). Split: 2 dev cases + 6 held-out cases (5 positive, 1 negative non-trigger). Pinned model & `--effort medium`.
2. **Results:**
   - Held-out pass rate: Baseline `5/6` -> Candidate `6/6` (`+1` win, `0` regressions).
   - Negative non-trigger accuracy: `1/1` both.
   - Startup skill tokens: `2,920` -> `1,640` (`-43.8%`).
   - Median latency: `18.4s` -> `15.1s` (`-17.9%`).
   - Hygiene: `lintSkill` 0 issues, `auditSkill` Grade `A` (0 findings).
3. **Verdict:** **PROMOTE.** Archive baseline via `archiveSkill`, commit candidate, reinstall plugin via `aeolus plugin install`, verify `aeolus plugin validate`.

### Scenario B: Rejecting an Overfitted Prompt Tweak
**Hypothesis:** Adding 12 specific heuristics from a failed debugging session to a review skill improves bug detection.
1. **Setup:** 3 dev cases (derived from the session) + 6 held-out PR diffs (including 2 clean PRs that should be approved with zero blocking issues).
2. **Results:**
   - Dev pass rate: Baseline `1/3` -> Candidate `3/3` (`+2`).
   - Held-out pass rate: Baseline `5/6` -> Candidate `4/6` (`-1` regression: candidate invented a false-positive `[BLOCKING]` finding on a clean PR).
   - Startup tokens: `+680` tokens (`+29%`).
3. **Verdict:** **REJECT.** The candidate overfitted to dev cases and hurt precision on clean held-out PRs. Discard draft from `/pending`, extract only the 1 general invariant that caused the real miss, and re-run on the held-out suite.

### Scenario C: Comparing `--effort medium` vs `--effort high` for a Scheduled Routine
**Hypothesis:** Lowering a recurring triage schedule from `--effort high` to `--effort medium` preserves 100% alert classification accuracy while cutting quota spend.
1. **Setup:** 10 sanitized held-out triage payloads (4 urgent, 4 informational, 2 malformed).
2. **Results:**
   - Classification accuracy: `10/10` (`high`) vs `10/10` (`medium`), `0` regressions.
   - Median latency: `14.2s` -> `7.6s` (`-46.5%`).
3. **Verdict:** **PROMOTE** `--effort medium` for that schedule; document rollback (`--effort high`) if urgent false-negative rate ever rises above 0.
