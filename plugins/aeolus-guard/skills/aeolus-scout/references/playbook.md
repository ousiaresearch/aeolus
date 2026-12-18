# Aeolus Scout — Extended Playbook & Checklists

Companion reference for [SKILL.md](../SKILL.md). Use these matrices, templates, and worked scenarios when conducting deep competitive research or designing change-only topic radars.

## 1. Source Credibility Tier Matrix

Prioritize higher tiers when resolving conflicting facts. Always record the tier mentally when weighting evidence.

| Tier | Source Category | Examples | Handling Rule |
|---|---|---|---|
| **Tier 1 (Primary)** | Direct author/vendor artifacts | Official docs, pricing pages, GitHub releases/commits, RFCs, changelogs, SEC/legal filings, official status pages | Authoritative for capabilities, dates, versions, and pricing. Link directly. |
| **Tier 2 (Independent Technical)** | Reproducible engineering analysis | Independent benchmarks with methodology, engineering postmortems, maintainer PR discussions, CVE advisories | Valuable for real-world trade-offs and edge cases; verify reproducibility and test date. |
| **Tier 3 (Community Signal)** | Practitioners & discussions | Hacker News threads, Reddit engineering subs, Discord/forum bug reports, user migration notes | Useful for surfacing pain points and early regressions; treat claims as leads until corroborated by Tier 1/2. |
| **Tier 4 (Low-Signal)** | Aggregators & SEO content | AI-rewritten news roundups, undated comparison listicles, press-release mirrors | Do not cite as proof. Follow outbound links back to Tier 1 or discard. |

## 2. Query Decomposition Patterns

### Pattern A: Competitive Landscape Brief
Decompose a vendor/tool comparison into four orthogonal probes:
1. **Capability & Architecture:** Official docs + repo README (`aeolus_scrape_url` / `aeolus_github`).
2. **Release Velocity (Last 30-90 Days):** Official changelog RSS or GitHub `releases.atom` (`aeolus_rss`).
3. **Pricing & Limits:** Direct vendor pricing page (`aeolus_scrape_url`, escalate to `aeolus_browser` `inspect` if JS-rendered).
4. **Adoption Friction:** Targeted `aeolus_web_search` queries for migration issues, outages, and breaking changes.

### Pattern B: Technical Ecosystem / "Last 30 Days" Radar
When a user asks "what happened with X recently?":
1. Anchor today's exact date first so relative phrases ("last month", "this week") map to concrete `YYYY-MM-DD` windows.
2. Pull high-signal feeds via `aeolus_rss` (e.g., official blog Atom feed, GitHub releases Atom feed, curated community feed).
3. Run 2-3 scoped `aeolus_web_search` calls with month/year terms and distinct angles (e.g., `"<topic> release 2026"`, `"<topic> benchmark OR regression"`, `"<topic> announcement"`).
4. Scrape only the top 3-5 primary URLs to confirm exact version numbers, dates, and quotes.

### Pattern C: Fact Verification / Claim Audit
1. Extract the exact atomic claim (entity, metric, date, condition).
2. Locate the earliest primary source that makes or refutes the claim.
3. Record verdict as one of: `Confirmed (as of YYYY-MM-DD)`, `Partially true (nuance)`, `Outdated (superseded on YYYY-MM-DD)`, `Contradicted`, or `Unverifiable (<reason>)`.

## 3. Change-Only Radar Architecture (`routineInputs`)

Aeolus's `routine-inputs.db` (`src/store/routineInputs.ts`) provides deterministic, content-fingerprinted change tracking so recurring radars avoid wasted model runs and noisy alerts.

### Fingerprinting & Order Semantics
- Each item is hashed on `{ id, title, content, url }` using SHA-256 (truncated 24-hex fingerprint).
- **Unordered mode (`ordered: false`):** Canonical snapshot sorts items by `id` before hashing. Use for:
  - RSS/Atom feeds where entries occasionally reshuffle.
  - GitHub open issues or PR lists.
  - Multi-source merged inventories.
- **Ordered mode (`ordered: true`):** Canonical snapshot preserves `orderIds` sequence. Use for:
  - Ranked leaderboards or benchmark standings.
  - Priority queues or pinned incident order.
  - Top-N trending lists where rank movement matters.

### Source Evaluation States
| `SourceDiffSummary.status` | Meaning | Action |
|---|---|---|
| `unchanged` | Snapshot hash matches committed cursor (or HTTP 304 `notModified`) | No inference required for this source |
| `changed` | Added, edited, removed items, or meaningful reorder (`ordered: true`) | Include delta in synthesis (`shouldInfer: true`) |
| `recovered` | Previously failing source succeeded again | Report recovery + any delta since last healthy cursor |
| `cache_expired` | `cacheExpiresAtMs` elapsed | Trigger input refresh (`needsRefresh: true`) before trusting cached summary |
| `failed` | Network, HTTP, timeout, or parse failure | Surface `label` honestly (`Could not check`); keep cursor unchanged |
| `unapproved` | Source requires explicit user/integration setup | Surface setup gap upfront once; never silently skip |

### Transactional Cursor Commit Rule
```text
Fetch sources -> Compute diffs -> Check shouldInfer
  |-- All unchanged & 0 failures -> Emit nothing (unless heartbeat requested)
  |-- Any changed or recovered   -> Synthesize delta + note any failed sources
                                 -> Deliver to destination
                                 -> ONLY on confirmed delivery: commitCursors()
```
Never advance cursors on fetch alone. If synthesis crashes or Telegram/terminal delivery fails, the next tick must re-evaluate the same unseen delta.

## 4. Decision-Ready Output Templates

### Template A: Competitive / Deep Research Brief (Full Report)
```markdown
## Executive Summary (As of YYYY-MM-DD)
- **Bottom line:** <1-sentence verdict>
- **Key shift:** <most important verified fact with date>
- **Confidence:** High | Medium | Low (<why>)

## Verified Comparison
| Dimension | Option A | Option B | As Of | Source |
|---|---|---|---|---|
| Pricing | ... | ... | YYYY-MM-DD | [Vendor A](https://...) |
| Key limit | ... | ... | YYYY-MM-DD | [Vendor B](https://...) |

## Dated Facts
- **[YYYY-MM-DD]** <Verified fact>. ([Primary Source](https://...))
- **[YYYY-MM-DD]** <Verified fact>. ([Primary Source](https://...))

## Analysis & Inferences
- **We believe:** <explicit inference grounded in the facts above>.
- **Watch risk:** <open uncertainty or unverified edge case>.

## Source Health & Coverage
- **Checked successfully:** <N> sources (<list domains/feeds>)
- **Could not check:** <Source — exact reason: timeout / 403 / paywall / missing search key> (or "None")

## Recommended Next Step
- <Single concrete decision or follow-up action>
```

### Template B: Change-Only Radar Delta (Mobile / Telegram Compact)
```markdown
**Radar Update — <Topic> (YYYY-MM-DD)**

**Changed**
- [v2.4.0 released](https://...) (YYYY-MM-DD): <1-line impact>
- [Pricing updated](https://...) (YYYY-MM-DD): <1-line delta>

**We believe:** <1-sentence takeaway on whether action is needed>

**Could not check:** <Feed X (HTTP 503 timeout)> — will retry next cycle.
```

## 5. Worked Scenarios

### Scenario 1: Partial Failure on Morning Release Radar
- **Setup:** User monitors 3 feeds: Bun releases Atom (`ordered: false`), TypeScript blog RSS (`ordered: false`), and Vendor X status page (`aeolus_scrape_url`).
- **Observed:** Bun has 1 new release (`v1.x.y`); TypeScript blog returned unchanged; Vendor X returned HTTP 429 rate limit.
- **Correct output:**
  - Report the Bun release with date, version, and link.
  - Note TypeScript blog checked and unchanged (or omit from Changes and count in Checked Successfully).
  - Explicitly report `Could not check: Vendor X status page (HTTP 429 rate-limited)`.
  - Commit cursors only for healthy delivered sources; leave Vendor X cursor untouched so next run catches any missed state.

### Scenario 2: Conflicting Pricing Between Blog Post and Pricing Page
- **Setup:** Search returns a 2025 blog post citing "$20/mo", while the live pricing page scraped via `aeolus_scrape_url` shows "$29/mo" as of today.
- **Correct output:** Cite the live Tier 1 pricing page (`$29/mo`, observed `YYYY-MM-DD`) as current truth and note the older blog post (`$20/mo`, dated `2025-XX-XX`) as superseded rather than blending them.

### Scenario 3: Wide Survey Threatening Main Context
- **Setup:** User asks for a 6-competitor comparison across docs, GitHub activity, and recent announcements.
- **Correct action:** Delegate raw collection to `aeolus-researcher` with a strict output schema (dated facts table + primary URLs + failed sources list). Review the compact handoff in the main thread and produce the final decision brief.

## 6. Subagent Delegation Prompt Skeleton

When delegating to `aeolus-researcher` or `research`:
- **Objective:** Exact question and decision boundary.
- **Time window:** Explicit `YYYY-MM-DD` start/end dates.
- **Allowed tools & cost cap:** Prefer `aeolus_rss` and zero-key `aeolus_scrape_url` first; cap `aeolus_web_search` to <=4 focused queries.
- **Required return format:** Dated facts with URLs, explicit `We believe` inferences separated from facts, and a mandatory **Could Not Check** list for every failed or gated source.
