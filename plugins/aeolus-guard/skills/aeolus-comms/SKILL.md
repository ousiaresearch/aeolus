---
name: aeolus-comms
description: Craft, verify, and deliver outbound emails, channel alerts, visual cards, release notes, and editorial docs in Aeolus. Use when sending external messages, formatting for Telegram/Slack/Discord/email, or tightening prose.
version: 1.0.0
author: Ousia Research
license: MIT
---

# Aeolus Comms — Outbound Communications & Editorial Craft

High-signal outbound communication discipline across email, Telegram, Discord/Slack webhooks, rendered visual cards, and technical release notes. Every external send is irreversible once transmitted: draft with channel-native clarity, verify every fact and recipient, get explicit confirmation, and reconcile uncertain delivery before ever retrying.

For channel templates, visual card specs, pre-send checklists, and delivery reconciliation walkthroughs, see [Extended Playbook & Checklists](./references/playbook.md).

## Real Surface Inventory

| Channel / Task | Real Tool / Subagent | Exact Parameters & Constraints |
|---|---|---|
| Outbound email | `aeolus_send_email` | `to`, `subject`, `text`, optional `from`. Uses Resend (`RESEND_API_KEY` in Tool Vault; verify via `aeolus_vault_status`). |
| Discord / Slack webhook | `aeolus_notify_channel` | `channel` (`discord` \| `slack` \| `auto`), `message`, optional `title`. Secret-scrubbed automatically; requires configured webhook in Tool Vault. |
| Visual PNG cards & diagrams | `aeolus_render` | Offline 2x retina PNG (`kind`: `card` \| `diagram` \| `briefing_card`, `title`, `subtitle`, `theme`, `badges`, `sections`, `mermaidLike`/`nodes`/`edges`). Deliver via `<aeolus-send-file>`. |
| Telegram / chat attachments | `<aeolus-send-file>` tag | Native Aeolus directive for attaching rendered PNGs, PDFs, or reports to mobile/chat replies. |
| Readiness pre-check | `aeolus_vault_status` | Masked check confirming whether Resend, Discord, or Slack connectors are configured before drafting/promising delivery. |
| Long-form editorial craft | `aeolus-writer` subagent | Delegate substantial release notes, RFCs, announcements, or multi-section editorial passes with explicit audience, voice, and fact sheet. |

## 1. Channel-Native Formatting Rules

Never paste identical wall-of-text prose across every surface. Match the physical viewport and reading mode of the destination:

### Telegram & Mobile Companion
- **Lead with the bottom line** in 1–2 crisp sentences.
- **Use scannable bullets**, not wide Markdown pipe tables (wide tables wrap into unreadable fragments on phones).
- **Replace dense matrices with a rendered card:** When presenting a multi-column comparison, architecture flow, or executive briefing on mobile, render a crisp 2x retina PNG with `aeolus_render` (`kind: "card"` or `"diagram"`) and attach it using `<aeolus-send-file>`.
- **Keep replies tight:** Break long topics into labeled sections with short lines; attach full logs or long documents as files rather than flooding chat scrollback.

### Email (`aeolus_send_email`)
- **Subject line:** Concrete, searchable, action-oriented (`[Action Needed] Q4 API Cutover Window — Confirm by Thu 17:00 UTC`), never vague (`Quick update`).
- **Structure:**
  1. **TL;DR (1–2 lines):** Decision, outcome, or exact ask up front.
  2. **Key Details:** 3–5 concise plain-text bullets with verified dates, owners, and numbers.
  3. **Explicit Next Step:** Who does what by when, plus how to reply.
- **Plain-text cleanliness:** `aeolus_send_email` sends `text` (plain text). Avoid raw Markdown syntax noise (`**bold**`, broken backticks, unrendered `[links](url)`); use clean plain URLs, uppercase or bracketed headings, and hyphen bullets.

### Discord & Slack (`aeolus_notify_channel`)
- Provide a clear `title` and a compact `message` containing status, scope, impact, and link/next step.
- Never paste raw command dumps, private chat IDs, internal stack traces containing user data, or unredacted host details into shared channels.

### Technical Docs & Release Notes
- **Concrete facts, zero hype:** Replace vague marketing adjectives ("blazing fast", "seamless", "revolutionary") with measured behavior, exact versions, breaking changes, and migration steps.
- **Clickable links & attribution:** Link exact PRs, commits, issues, or file paths; attribute fixes honestly and distinguish shipped features from roadmap proposals.
- **Delegate heavy lifts:** For long release notes, blog posts, or executive memos, invoke `aeolus-writer` with the verified changelog/facts, target audience, word cap, and forbidden claims.

## 2. Mandatory Pre-Send Verification & Confirmation Gate

Sending an email or posting to a shared Discord/Slack channel is an **irreversible external side effect**. Unless the user has explicitly pre-authorized an automated send in the exact same turn with concrete recipient and content, **always stop and present a compact pre-send review card** before calling `aeolus_send_email` or `aeolus_notify_channel`:

1. **Connector readiness:** Confirm `aeolus_vault_status` shows the required integration (`RESEND_API_KEY` or webhook) is present. If missing, surface the exact missing Tool Vault connector cleanly—never fabricate a sent confirmation.
2. **Recipient & destination check:** Verify exact email address(es) or target channel (`discord` vs `slack`), ensuring internal drafts never go to external stakeholders or public channels.
3. **Subject & sender check:** Verify `subject` and `from` (noting if falling back to `RESEND_FROM_EMAIL` or Resend sandbox).
4. **Content & fact audit:** Verify every date, time zone (UTC or explicit TZ), metric, URL, and person's name against primary sources.
5. **Attachments & privacy check:** Confirm any `<aeolus-send-file>` path exists on disk, matches the intended artifact, and contains no secrets, local paths you shouldn't expose, or private data.
6. **Tone check:** Match formality and directness to the recipient; remove defensiveness, filler apologies, and hedging.

Only execute the send after explicit user approval ("Send it" / "Approved").

## 3. Safe Delivery Reconciliation (Never Double-Send Blindly)

Separate five distinct delivery states so you never hallucinate success or duplicate an already-delivered message:

`drafted` -> `approved` -> `tool_invoked` -> `provider_accepted` -> `recipient_confirmed`

- **Clean pre-dispatch failure** (e.g., missing vault key, invalid recipient format, immediate 4xx validation rejection before acceptance): Safe to fix the payload and retry once after confirming the correction.
- **Uncertain send state** (network timeout, daemon crash mid-request, 502/504 after HTTP POST, or lost acknowledgment):
  - **STOP — do not automatically retry `aeolus_send_email` or `aeolus_notify_channel`.**
  - A timeout does not prove the provider failed to enqueue the message.
  - Report the uncertain state honestly to the user and reconcile at the destination (check sent folder / Resend dashboard / target Discord or Slack channel) before deciding whether to re-send.
- **Re-sending after confirmed failure:** Reuse the exact verified content without accidentally appending duplicate preambles or sending to a broadened recipient list.

## 4. Editorial Tightening Checklist

Apply this five-pass tightening sweep before presenting any external draft or release note:

1. **Cut throat-clearing:** Delete opening filler ("I hope this email finds you well", "Just reaching out to quickly share"). Start directly with the substance.
2. **Front-load the ask:** Ensure a busy reader scanning only the first two sentences knows the decision, status, or action required.
3. **Concrete over abstract:** Swap soft verbs and vague quantities ("soon", "a few issues", "improved performance") for exact dates, counts, and verified deltas.
4. **One idea per bullet:** Split compound sentences; keep bullets parallel in grammar and length.
5. **Verify every reference:** Check every number, command, file path, and URL; remove anything unverified rather than guessing.

## 5. Failure Modes & Anti-Patterns

| Failure Mode | Symptom | Root Prevention |
|---|---|---|
| Unapproved external send | Agent emails a client or posts to Slack without showing the draft first | Enforce the mandatory pre-send review card and explicit user approval gate. |
| Duplicate email/webhook | Network timeout causes blind retry; recipient receives two copies | Pause on uncertain send state; reconcile at destination before any retry. |
| Raw Markdown in plain-text email | Recipient sees literal `**text**` and `[label](url)` syntax | Format `aeolus_send_email` `text` as clean plain text with explicit URLs. |
| Wide pipe table on Telegram | Mobile user sees garbled wrapped pipes | Use concise bullets or render a 2x retina card with `aeolus_render` + `<aeolus-send-file>`. |
| Hype-filled release notes | Changelog exaggerates unmeasured gains or lists roadmap items as shipped | Ground every line in verified commits/benchmarks; separate shipped vs planned. |
| Missing connector fabrication | Tool fails due to missing key; reply implies message was queued | Check `aeolus_vault_status` upfront and report missing setup honestly. |
