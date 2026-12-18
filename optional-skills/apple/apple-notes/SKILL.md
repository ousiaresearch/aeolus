---
name: apple-notes
description: Inspect, search, create, append, and organize macOS Apple Notes via memo CLI or bounded osascript with read-first deduplication, TCC safety, and optional aeolus_notes vault sync. Use when managing Apple Notes on macOS.
version: 1.0.0
author: Ousia Research
license: MIT
---

# Apple Notes — Safe macOS Notes Operations

Operational workflow for reading, searching, creating, appending, and routing notes in **macOS Apple Notes** using the `memo` CLI when installed, or bounded AppleScript (`osascript`) as a deterministic fallback—with strict read-first deduplication, lock/shared-note protection, and optional distillation into Aeolus's local vault (`aeolus_notes`).

For complete AppleScript recipes, HTML escaping tables, folder-routing patterns, and worked scenarios, see [Extended Playbook & Checklists](./references/playbook.md).

## 1. Platform & Binary Preflight

Run a read-only preflight before attempting any Apple Notes read or write. Never assume macOS, `memo`, or Automation permissions are present.

```bash
uname -s
command -v memo || true
command -v osascript || true
```

### Capability Decision Tree

1. **Non-macOS host (`uname -s` is not `Darwin`):**
   - Stop immediately. Apple Notes is macOS-only and cannot be accessed locally from Linux or Windows.
   - Offer to store or search notes in Aeolus's cross-platform local Markdown vault via `aeolus_notes` instead.
2. **`memo` is installed (`command -v memo` succeeds):**
   - Check supported flags with `memo --help` and `memo notes --help` (subcommand flags vary slightly across releases).
   - Prefer `memo` for fast read-only listing, folder filtering, and fuzzy title search (`memo notes`, `memo notes -f "<folder>"`, `memo notes -s "<query>"`).
   - Because `memo` write flows are often interactive (spawning `$EDITOR` or terminal prompts), use bounded `osascript` for deterministic non-interactive creation, HTML-safe appends, and explicit folder moves.
3. **Only `osascript` is available:**
   - Use `osascript` with explicit `tell application "Notes"` blocks, passing dynamic strings via `argv` (`on run argv`) instead of string interpolation to prevent AppleScript quote injection.
4. **TCC / Automation permission check:**
   - Execute a minimal read-only probe first:
     ```bash
     osascript -e 'tell application "Notes" to count of folders'
     ```
   - If macOS returns `-1743` (`Not authorized to send Apple events to Notes`), **do not retry in a loop and never attempt to modify TCC databases**. Report the exact host app needing permission (Terminal, iTerm2, Ghostty, or the Aeolus daemon launcher) under **System Settings -> Privacy & Security -> Automation -> Notes** and pause for the user to grant access.

## 2. Read-First Search & Inventory Discipline

Always inspect existing accounts, folders, and note titles before creating or editing any note.

### Step A — Enumerate Accounts and Folders
Multi-account Macs often have both `iCloud` and `On My Mac` (plus Exchange/Google accounts). Disambiguate the target account and folder first so new notes never land in an unexpected synced account.

```bash
osascript -e '
tell application "Notes"
  set out to {}
  repeat with acc in accounts
    set accName to name of acc
    repeat with f in folders of acc
      set end of out to accName & " :: " & (name of f) & " (" & (count of notes of f) & ")"
    end repeat
  end repeat
  return out
end tell'
```

### Step B — Bounded Search & Disambiguation
- Search titles and folders first (`memo notes -s "<query>"` or bounded AppleScript returning at most 20 matches with account, folder, title, modification date, and `password protected` / `shared` status).
- Never dump all note bodies into active context. Read only the exact matched note's plaintext (`plaintext of n`) or targeted slice, keeping output bounded (`head -n 120`) so long journal entries or pasted transcripts do not blow prompt budget.
- Check for **duplicate titles** across folders or accounts before reading or mutating. When multiple notes share a title, identify the target by `(account, folder, id, modification date)` and ask the user to disambiguate if intent is unclear.

## 3. Safe Create, Append, and Folder-Routing Rules

### Deduplication Gate (Mandatory Before Create)
Before creating a new note:
1. Search existing titles in the target folder (and sibling folders for the same topic).
2. If an active note with the same title or clear ongoing topic exists (e.g., `"Weekly Standup"`, `"Groceries"`, `"Project Atlas Scratchpad"`), **propose appending or updating the existing note** rather than creating a duplicate.
3. Only create a new note when the user explicitly requests a fresh note or no matching active note exists.

### Safe Creation via `osascript` (`argv`-bound)
Pass title, folder, and sanitized HTML body as positional arguments to `osascript -` so quotes, backslashes, and shell metacharacters cannot break AppleScript syntax:

```bash
osascript - "Work" "Release Checklist" "<div><b>Release Checklist</b></div><div><br></div><div>- Verify build checksums</div>" <<'APPLESCRIPT'
on run argv
  set targetFolder to item 1 of argv
  set noteTitle to item 2 of argv
  set noteBody to item 3 of argv
  tell application "Notes"
    set f to first folder whose name is targetFolder
    set newNote to make new note at f with properties {body:noteBody}
    return id of newNote & " | " & name of newNote
  end tell
end run
APPLESCRIPT
```

### Safe Append Rules (Preserving Formatting & Attachments)
- Apple Notes stores note content as HTML (`body`). Setting `body` to plain text overwrites rich formatting, checklists, tables, and inline attachments.
- Inspect the existing `body` structure first:
  - If the note contains embedded attachments (`<img>`, `<object>`, PDFs, scans) or checklist markup, warn the user before programmatic rewrite because AppleScript `set body of n` can strip interactive checklist states or attachment metadata on certain macOS versions.
  - For plain or simple HTML notes, append a timestamped HTML block (`<div><br></div><div><b>YYYY-MM-DD HH:MM</b></div><div>...</div>`) with `<`, `>`, and `&` properly escaped in user text.
- **Locked & Shared Notes:** Never mutate, move, or read-probe password-protected (`password protected is true`) or shared (`shared is true`) notes without explicit user confirmation. Shared notes immediately propagate edits to collaborators via iCloud.
- **Deletes & Bulk Operations:** Never delete notes, empty `"Recently Deleted"`, or perform bulk folder moves across multiple notes without listing the exact affected `(account, folder, title, modified date)` items and receiving explicit confirmation.

## 4. Routing Durable Knowledge to Aeolus (`aeolus_notes`)

Apple Notes is ideal for quick capture, iPhone/iPad/Mac iCloud sync, and handwritten/scanned media. Aeolus's local Markdown vault (`aeolus_notes`) is ideal for versioned project knowledge, agent retrieval, and cross-platform durability.

- **Default boundary:** Keep Apple Notes operations strictly inside Apple Notes unless the user asks to archive, mirror, or distill a note into Aeolus.
- **When syncing to Aeolus is requested:**
  1. Distill the Apple Note into clean Markdown (removing raw HTML wrappers and redundant styling, keeping concrete facts, dates, and action items).
  2. Inspect existing vault structure via `aeolus_notes` (`action: "list"` or `action: "search"`) before writing to avoid duplicate vault files.
  3. Write or append using `aeolus_notes` (`action: "write"` or `action: "append"`, relative `path` such as `inbox/<slug>.md` or `projects/<slug>.md`).
  4. Never copy passwords, private keys, or sensitive financial codes out of Apple Notes into unencrypted Markdown files.

## 5. Failure Modes & Anti-Patterns

| Failure Mode | Symptom | Root Prevention |
|---|---|---|
| TCC Automation denial | `osascript` exits with `-1743` (`Not authorized to send Apple events`) | Probe once; guide user to System Settings -> Privacy & Security -> Automation; never loop or tamper with TCC. |
| Interactive CLI hang | `memo notes -a` blocks waiting for `$EDITOR` or TTY input | Use `memo` for read/search; use `argv`-bound `osascript` for non-interactive writes. |
| Duplicate note proliferation | Multiple `"Ideas"` or `"Meeting Notes"` notes created | Run mandatory title/folder search before `make new note`; default to append when active match exists. |
| Raw HTML / broken escaping | Angle brackets or `&` vanish or corrupt note body | Escape `&`, `<`, `>` in plain text before wrapping in `<div>...</div>` HTML tags. |
| Attachment or checklist loss | Writing `body` drops inline scans or checklist ticks | Inspect existing `body` and `attachments` count first; confirm before modifying complex rich notes. |
| iCloud sync lag / race | Newly edited note appears stale across devices or conflicts | Re-read by immutable note `id` (not title) after write; avoid rapid back-to-back mutations on the same note. |
| Wrong account default | Note lands in `On My Mac` instead of `iCloud` (or vice versa) | Enumerate accounts during preflight and target `folder <name> of account <name>` explicitly. |
| Sensitive content leakage | Private note bodies dumped verbatim into chat logs | Bound reads (`head -n`), redact sensitive identifiers, and never read locked notes unasked. |

## 6. Verification Checklist & Handoff Format

Before reporting completion on any Apple Notes task, verify:
- [ ] Platform (`Darwin`) and available backend (`memo` / `osascript`) confirmed before mutation.
- [ ] Target `account` and `folder` disambiguated; existing titles searched to prevent duplicates.
- [ ] Locked, shared, and attachment-heavy notes checked before any edit; deletes/bulk actions explicitly confirmed.
- [ ] Post-write read-back by note `id` confirms expected folder, title, and appended/created text without HTML corruption.
- [ ] If synced to `aeolus_notes`, verified vault path and clean Markdown output without sensitive leakage.

Close with a concise handoff listing: **Backend used** (`memo` / `osascript`), **Account & Folder**, **Action & Note Title/ID**, **Verification read-back result**, and **Optional `aeolus_notes` sync path** (if requested).

See [Extended Playbook & Checklists](./references/playbook.md) for safe AppleScript snippets, HTML escaping utilities, multi-account queries, and worked operational scenarios.
