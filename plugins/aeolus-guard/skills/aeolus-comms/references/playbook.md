# Aeolus Comms — Extended Playbook & Checklists

Companion operational reference for [`aeolus-comms`](../SKILL.md). Includes ready-to-adapt templates for email, Telegram, Discord/Slack, `aeolus_render` cards, release notes, `aeolus-writer` briefs, and delivery reconciliation.

---

## 1. Pre-Send Review Card Template

Present this compact approval summary to the user before invoking `aeolus_send_email` or `aeolus_notify_channel`:

```text
Ready to send — please confirm:
- Channel: Email (Resend) / Discord webhook / Slack webhook
- To: recipient@example.com (From: configured default / custom)
- Subject / Title: [Action Needed] Staging Cutover Window — Confirm by Thu 17:00 UTC
- Attachments: None (or exact filename)
- Privacy check: No secrets, internal-only tokens, or unredacted logs included

Draft preview:
<exact final text>

Reply "send" to transmit, or tell me what to adjust.
```

---

## 2. Channel Templates

### A. Plain-Text Email (`aeolus_send_email`)

```text
Tool: aeolus_send_email
to: "elena@example.com"
subject: "Staging Cutover Window: Confirm Thu 18:00 UTC"
text: """
Hi Elena,

TL;DR: Requesting sign-off to run the billing-api v2.4 staging cutover on Thu 2026-12-19 at 18:00 UTC (expected downtime: <2 minutes).

Key details:
- Scope: billing-api container upgrade + backward-compatible schema migration #42.
- Verification: Automated health checks + 3 smoke transactions immediately post-cutover.
- Rollback: Previous image tag stays warm; reverting takes <60 seconds.

Next step:
Please reply with "approved" or propose an alternate window by Thu 12:00 UTC.

Best,
Alex
"""
```

Notice:
- Zero raw Markdown syntax (`**`, `` ` ``, `[text](url)`).
- Explicit UTC timestamp, concrete blast radius, clear rollback, single ask with deadline.

### B. Discord / Slack Status Notification (`aeolus_notify_channel`)

```text
Tool: aeolus_notify_channel
channel: "slack"
title: "Release v2.4.0 Deployed to Staging"
message: "Status: Healthy (all 4 readiness probes passing)\nHighlights:\n- Fixed watch_recover incident state reset\n- Reduced worker memory footprint by 18% under synthetic load\nNext: Production cutover scheduled Fri 14:00 UTC pending final QA sign-off."
```

### C. Mobile Visual Card (`aeolus_render` + `<aeolus-send-file>`)
Use whenever a Telegram/mobile reply needs structured comparison, an executive scorecard, or an architecture flow that would break as a Markdown pipe table:

```text
Tool: aeolus_render
kind: "card"
title: "Q4 Infrastructure Readiness"
subtitle: "Snapshot — 2026-12-18 UTC"
theme: "ousia"
badges: ["Staging Healthy", "0 Open P1s", "Cutover Fri 14:00 UTC"]
sections: [
  {
    "heading": "Verified Gates",
    "items": [
      "Migration #42 dry-run passed in 1.4s on prod-sized snapshot",
      "Watch probes calibrated (5m interval, threshold 3)"
    ]
  },
  {
    "heading": "Open Blockers",
    "items": [
      "Awaiting TLS cert rotation sign-off from Elena (due Thu)"
    ]
  }
]
```

Then attach the returned local PNG path in your reply using `<aeolus-send-file>/abs/path/to/rendered.png</aeolus-send-file>` accompanied by a 2-line mobile caption.

For quick architecture visuals:

```text
Tool: aeolus_render
kind: "diagram"
title: "Alert Routing Pipeline"
theme: "ousia"
mermaidLike: "Probe[HTTP Watch Probe] --> State[Incident State Machine]\nState --> Notify[Discord / Slack Webhook]\nState --> Recover[watch_recover Reset]"
```

### D. Release Notes Template (Concrete, Zero Hype)

```markdown
## v2.4.0 — 2026-12-18

### Fixed
- **Watch recovery deduplication:** `watch_recover` now clears `activeIncidents`, `lastTriggeredAt`, and `retryAfterAt` on matching `watch_fail` flows so subsequent outages alert cleanly (#412).
- **Email plain-text formatting:** Stripped stray Markdown markers in automated digest emails (#419).

### Changed
- **Default probe threshold:** New watch probes default to 2 consecutive failures before opening an incident (#421).

### Breaking Changes / Migration
- None. Existing `flows.json` and `watch-probes.json` files load without modification.

### Verified On
- Linux x64 / macOS ARM64; full unit test suite passing (148/148).
```

---

## 3. Delegating Long-Form Drafts to `aeolus-writer`

Use `aeolus-writer` when crafting multi-section announcements, customer incident postmortems, RFCs, or polished release notes. Provide an airtight brief so the writer never invents facts:

- **Audience & channel:** e.g., "External technical customers via email newsletter (plain text)" or "GitHub Release Notes (Markdown)".
- **Verified fact sheet:** Bullet list of exact commits, metrics, dates, and limitations (explicitly state: *"Do not invent benchmarks, dates, or claims outside this fact sheet."*).
- **Tone & constraints:** Direct, factual, zero marketing fluff, max word count (e.g., <=350 words).
- **Required CTA / next step:** Exact action the reader should take.
- **Boundary:** "Draft only — do not send emails or post to external channels."

Always perform a final factual verification pass on the writer's draft before showing the pre-send review card to the user.

---

## 4. Delivery Reconciliation Decision Tree

When an outbound tool call does not return a crisp success receipt:

| Observed Error / State | Safe to Auto-Retry? | Exact Next Step |
|---|---|---|
| Missing `RESEND_API_KEY` or webhook URL | No (will fail identically) | Inform user which Tool Vault key is missing (verified via `aeolus_vault_status`). |
| Explicit 400/422 validation error (bad email syntax, payload too long) | Fix payload, then re-confirm | Correct the malformed field, show updated draft if meaning changed, send once. |
| HTTP 429 rate limit with zero acceptance | Only after backoff & user awareness | Wait past retry window; verify no prior send landed; retry once. |
| Network timeout / 502 / 504 / daemon crash mid-call | **NEVER auto-retry** | Mark status **uncertain**. Ask user (or check remote audit log/channel) whether delivery occurred before considering a retry. |
| Tool returned accepted ID, user says "didn't see it" | **Do not immediately resend** | Check spam/sandbox sender (`RESEND_FROM_EMAIL`), recipient spelling, or target webhook channel first. |

---

## 5. Final Editorial QA Checklist

- [ ] Audience and channel constraints respected (no wide pipe tables on Telegram; no raw Markdown in plain-text email).
- [ ] Bottom line / ask appears in the first 2 sentences.
- [ ] Every date includes a time zone (or explicit ISO date); every number is verified.
- [ ] Zero hype adjectives, zero unverified claims, zero leaked secrets or internal-only IDs.
- [ ] Pre-send review card approved explicitly by the user before calling `aeolus_send_email` or `aeolus_notify_channel`.
- [ ] Delivery result reported honestly (`sent` vs `failed` vs `uncertain — needs destination check`).
