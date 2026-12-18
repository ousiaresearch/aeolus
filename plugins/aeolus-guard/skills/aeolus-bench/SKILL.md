---
name: aeolus-bench
description: Runs staged A/B evaluation for prompts, skills, routines, and models with dev vs held-out splits, explicit rubrics, cost budgets, identical-input replay, promotion gates, and rollback. Use when benchmarking or evolving workflows.
version: 1.0.0
author: Ousia Research
license: MIT
---

# Aeolus Bench

Staged A/B evaluation and replay discipline for prompts, skills, routines, and model/effort configurations. **Measure exact diffs on held-out cases—never promote changes on vibes, single-example anecdotes, or private transcript leakage.**

## 1. Experiment Scope Decision Tree

Pick the lightest rigorous evaluation harness that proves your claim:

| Change Under Test | Minimum Suite Size | Primary Metrics | Rollback Artifact |
|---|---|---|---|
| Skill edit or new skill (`SKILL.md`) | 3 dev + 5 held-out (incl. 1 negative non-trigger case) | Trigger accuracy, task pass rate, `lintSkill` tokens, `auditSkill` Grade `A`, tool-call count | `archiveSkill` `.tar.gz` backup + git commit |
| Prompt / system instruction / subagent brief | 4 dev + 6 held-out cases | Rubric pass rate, format compliance, token & latency delta | Previous prompt snapshot / git ref |
| Model or `--effort` change (`low`..`max`) | 5+ representative held-out cases across easy/medium/hard | Quality score delta, quota/token cost delta (`aeolus insights`, `aeolus quota status`), p50/p95 latency | Previous `--model` / `--effort` config |
| Recurring routine / schedule / flow (`aeolus schedule`, `aeolus flow`) | 3 deterministic dry-run fixtures + 2 live staged runs | Zero spurious triggers, idempotency, token burn per tick, delivery accuracy | Toggle off / restore prior schedule spec |

## 2. Step 1 — Partition Dev vs Held-Out Cases (Anti-Overfitting Gate)

Never evaluate a candidate solely on the same examples you used to design it:

1. **Development set (`dev`):** 2–5 concrete failure cases or motivating tasks used while iterating on the prompt, skill, or routine.
2. **Held-out evaluation set (`eval`):** Independent tasks covering the same capability domain—**frozen before iterating** and untouched during prompt tuning. Include:
   - **Core positive cases:** Representative real tasks with unambiguous ground truth.
   - **Boundary / adversarial cases:** Empty input, ambiguous phrasing, missing tools, or tricky constraints.
   - **Negative non-trigger cases (for skills/routing):** Requests that should *not* activate the skill or should pick a cheaper zero-token path.
3. **Privacy & synthetic hygiene:**
   - **Never copy raw personal transcripts, private journals, contact details, or credentials into benchmark suites.**
   - Abstract real failure patterns into sanitized, self-contained synthetic fixtures so benchmarks can be versioned and shared safely. Inspect any distilled memory/skill drafts via `aeolus memory audit` or `/pending`.

## 3. Step 2 — Lock Rubric & Cost/Latency Budgets Before Running

Define the scoring contract **before** observing candidate outputs so criteria cannot drift post-hoc:

1. **Binary pass/fail assertions first:** Prefer deterministic checks (exit code, JSON schema valid, exact command exists, required invariants met, zero forbidden tool calls, `lintSkill`/`auditSkill` clean) over subjective 1–10 scales.
2. **Weighted rubric only for qualitative traits:** When judging clarity, completeness, or reasoning quality, specify explicit 0/1/2 anchor criteria per dimension (no unanchored "feels better" scores).
3. **Explicit resource budgets:** Set ceiling thresholds before testing:
   - **Token / context budget:** e.g., `SKILL.md` <= 3,000 est. tokens (`LINT-10`), prompt overhead delta <= +10%.
   - **Latency & tool churn budget:** wall-clock seconds (p50 / p95) and tool-call count per task.
   - **Quota safety:** Check `aeolus quota status` before large sweeps so benchmark runs do not starve interactive quota.

## 4. Step 3 — Run Paired Baseline vs Candidate Replay (Identical Inputs)

Eliminate confounding variables during A/B execution:

1. **Freeze the control environment:**
   - Identical input prompts, identical workspace snapshot/commit, identical `--model`, `--effort`, `--mode`, and toolset—vary **only** the single factor under test (e.g., skill v1 vs skill v2, OR model A vs model B, never both simultaneously unless testing a combined bundle explicitly).
2. **Isolate state between runs:**
   - Execute each replay case in a clean temp workspace or isolated `--profile` (e.g., `--profile bench-baseline` vs `--profile bench-candidate`, or ephemeral temp repo) so cached memory, files, or prior turns cannot bleed from Baseline into Candidate.
3. **Record raw structured metrics per case:**
   - For every case ID, log: `baseline_pass`, `candidate_pass`, `delta` (`+1` win / `0` tie / `-1` regression), `tool_calls` (base vs cand), `elapsed_ms` (base vs cand), `tokens` or `aeolus insights` telemetry, and exact failure reason on any fail.
4. **Repeat noisy cases:** If a task involves stochastic model output or timing variance, run `N >= 3` trials per case on critical gates and report pass@k / consistency rather than a single lucky run.

## 5. Step 4 — Promotion Gate & Decision Matrix

A candidate passes promotion **only** when held-out evidence clears every hard gate:

| Gate | Requirement | Action on Failure |
|---|---|---|
| **Zero Critical Regressions** | Zero regressions on safety, security (`auditSkill` Grade `A`), truthfulness, or previously passing core invariants | **Reject immediately** — inspect exact diff on regressed case |
| **Quality / Cost Dominance** | Candidate either (a) strictly improves held-out pass rate within budget, OR (b) matches quality (0 regressions) at measurably lower token/latency/tool cost | **Reject or iterate** — do not adopt lateral churn |
| **Static Hygiene** | For skills: `lintSkill` `ok: true`, `issues: []`, `auditSkill` Grade `A`, `findings: []`; for plugins: `aeolus plugin validate` passes | Fix hygiene before re-running A/B |
| **Generalization Check** | Gain holds on held-out `eval` set, not only on `dev` examples | Simplify overfitted rules and re-test |

## 6. Step 5 — Staged Adoption & Clean Rollback

Never hot-swap an unproven change directly over production state:

1. **Archive current baseline first:**
   - For skills: use `archiveSkill` (writes timestamped `.tar.gz` under `~/.gemini/aeolus/skills-curator/.archive/backups/`) or commit baseline in git.
   - For configs/profiles: snapshot via `aeolus backup export` or git commit before applying.
2. **Stage before promoting:**
   - For `/refine` distilled candidates, keep drafts in `~/.gemini/aeolus/pending-writes/` and approve explicitly via `/pending` only after replay passes.
   - For routines/schedules, run `aeolus schedule run` or `aeolus flow` on a staging/dry-run target before enabling recurring ticks.
3. **Verify post-adoption & retain rollback command:**
   - Confirm active runtime picks up the new version (`aeolus plugin validate`, `aeolus plugin install`, `aeolus skill list`, or `aeolus insights`).
   - Document the exact one-command rollback path in the experiment report.

## 7. Anti-Patterns & Experiment Report Format

- **Evaluating on dev cases only:** Guarantees brittle overfitting to exact phrasing.
- **Changing two variables at once:** Switching both the skill text and `--effort high` makes attribution impossible.
- **Vibe-based promotion ("output looks cleaner"):** Hides subtle regressions, extra tool calls, and token creep.
- **Contaminated replay state:** Running candidate in the same dirty repo/session after baseline lets cached files or memory bias results.

### Experiment Decision Report Format

```text
## Experiment: <Short Title>
- **Variable changed:** <Baseline artifact/config> -> <Candidate artifact/config>
- **Controlled invariants:** model=`<id>`, effort=`<level>`, repo SHA=`<sha>`, split=`<N dev / M held-out>`

## Held-Out Scoreboard (Baseline vs Candidate)
| Metric | Baseline | Candidate | Delta | Gate |
|---|---:|---:|---:|---|
| Held-out Pass Rate | X/M | Y/M | +/-Z | PASS/FAIL |
| Core Regressions | — | 0 | 0 | PASS/FAIL |
| Avg Tool Calls | A | B | +/-C | PASS/FAIL |
| Median Latency (s) | T1 | T2 | +/-dT | PASS/FAIL |
| Token / Hygiene Budget | N tok | M tok | +/-dTok | PASS/FAIL |

## Case-Level Diffs (Wins & Regressions Only)
- `<case-id>`: Baseline FAIL -> Candidate PASS (<exact reason>)

## Verdict: PROMOTE | ITERATE | REJECT
- Staged adoption step & exact rollback command.
```

See [Extended Playbook & Checklists](./references/playbook.md) for JSON benchmark case schemas, deterministic scoring templates, runner patterns, and worked D01/D03-style A/B replay examples.
