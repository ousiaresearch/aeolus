# Apple Notes — Extended Playbook & Checklists

Companion reference for [`SKILL.md`](../SKILL.md). Contains production-safe AppleScript templates, HTML escaping guides, `memo` usage patterns, attachment/lock inspection queries, and worked operational scenarios.

## 1. Preflight & Environment Diagnostic Matrix

| Check | Command | Expected Healthy Output | Action on Failure |
|---|---|---|---|
| Host OS | `uname -s` | `Darwin` | Abort Apple Notes path; offer `aeolus_notes` local Markdown vault. |
| `memo` binary | `command -v memo` | `/opt/homebrew/bin/memo` or `/usr/local/bin/memo` | Fall back to `osascript` cleanly; do not auto-install Homebrew packages without permission. |
| `osascript` binary | `command -v osascript` | `/usr/bin/osascript` | macOS system binary missing/restricted; report environment limitation. |
| Notes Automation TCC | `osascript -e 'tell application "Notes" to count of accounts'` | Integer (`>= 1`) | If `-1743`, instruct user to enable Automation -> Notes for the launching terminal/daemon in System Settings. |
| Notes app state | `pgrep -x Notes \|\| echo "not running"` | PID or `not running` | AppleScript launches Notes automatically if closed; expect 1–3s cold-start delay on first call. |

## 2. Read-Only Inspection Recipes

### A. Bounded Search Across Accounts (Returns Metadata, Not Full Bodies)
Use this snippet to locate notes safely without dumping megabytes of text into the session:

```bash
osascript - "roadmap" 15 <<'APPLESCRIPT'
on run argv
  set queryText to item 1 of argv
  set maxHits to (item 2 of argv) as integer
  set hits to {}
  tell application "Notes"
    repeat with acc in accounts
      set accName to name of acc
      repeat with f in folders of acc
        set fName to name of f
        if fName is not "Recently Deleted" then
          repeat with n in (notes of f whose name contains queryText)
            set lockFlag to password protected of n
            set shareFlag to shared of n
            set lineOut to accName & " | " & fName & " | " & (name of n) & " | locked=" & lockFlag & " | shared=" & shareFlag & " | mod=" & ((modification date of n) as string) & " | id=" & (id of n)
            set end of hits to lineOut
            if (count of hits) >= maxHits then return hits
          end repeat
        end if
      end repeat
    end repeat
  end tell
  return hits
end run
APPLESCRIPT
```

### B. Inspect Single Note Safely by Immutable ID
Always read by `id` once located so duplicate titles in different folders cannot cause cross-note reads:

```bash
osascript - "x-coredata://EXAMPLE-ID" <<'APPLESCRIPT'
on run argv
  set targetId to item 1 of argv
  tell application "Notes"
    set n to first note whose id is targetId
    if password protected of n is true then
      return "BLOCKED: Note is password protected. Explicit unlock & user confirmation required."
    end if
    set attCount to count of attachments of n
    set headerLine to "TITLE: " & (name of n) & linefeed & "SHARED: " & (shared of n) & linefeed & "ATTACHMENTS: " & attCount & linefeed & "MODIFIED: " & ((modification date of n) as string) & linefeed & "---" & linefeed
    return headerLine & (plaintext of n)
  end tell
end run
APPLESCRIPT
```

Pipe long output through `head -n 120` in shell so huge notes remain bounded in context.

### C. `memo` Quick Read Commands
When `memo` is installed, inspect its exact CLI help first (`memo notes --help`), then prefer bounded read commands:
- List recent notes in a specific folder: `memo notes -f "Work" | head -n 40`
- Search titles/content quickly: `memo notes -s "architecture" | head -n 40`
- Avoid running interactive subcommands (`memo notes -a`, `memo notes -e`, `memo notes -d`) inside non-TTY automation unless the installed version explicitly supports non-interactive flags verified via `--help`.

## 3. Safe Mutation & HTML Escaping Recipes

### HTML Entity Escaping Rule
Apple Notes interprets the `body` property as HTML. Before embedding any user-provided plain text inside `<div>...</div>`, escape these entities in order:
1. `&` -> `&amp;`
2. `<` -> `&lt;`
3. `>` -> `&gt;`
4. Newlines -> separate `<div>...</div>` elements (with `<div><br></div>` for blank lines)

Quick deterministic shell helper using Python's standard library (`html.escape`) without third-party dependencies:

```bash
python3 -c '
import html, sys
lines = sys.stdin.read().splitlines()
out = [f"<div>{html.escape(l) if l.strip() else \"<br>\"}</div>" for l in lines]
print("".join(out))
' <<'EOF'
Meeting Notes: API v2 -> v3
- Keep latency < 120ms & error rate < 0.1%
EOF
```

### Account-Pinned Note Creation
Pin both `account` and `folder` to avoid accidentally writing to `On My Mac` when the user expects iCloud sync:

```bash
osascript - "iCloud" "Projects" "<div><b>Q4 Architecture Notes</b></div><div><br></div><div>- Confirmed staging rollout window</div>" <<'APPLESCRIPT'
on run argv
  set accName to item 1 of argv
  set folderName to item 2 of argv
  set htmlBody to item 3 of argv
  tell application "Notes"
    set acc to account accName
    set targetFolder to first folder of acc whose name is folderName
    set createdNote to make new note at targetFolder with properties {body:htmlBody}
    return (id of createdNote) & " | " & (name of createdNote)
  end tell
end run
APPLESCRIPT
```

### Safe Append by Immutable ID (With Attachment & Lock Guard)
Refuses to mutate if the note is locked or contains embedded attachments unless the caller explicitly removes the guard after user approval:

```bash
osascript - "x-coredata://EXAMPLE-ID" "<div><br></div><div><b>2026-04-10 Update</b></div><div>- Added benchmark summary</div>" <<'APPLESCRIPT'
on run argv
  set targetId to item 1 of argv
  set appendHtml to item 2 of argv
  tell application "Notes"
    set n to first note whose id is targetId
    if password protected of n is true then error "Refusing to modify password-protected note."
    if (count of attachments of n) > 0 then error "Refusing to overwrite body of note containing attachments without explicit confirmation."
    set body of n to (body of n) & appendHtml
    return "OK | " & (name of n) & " | mod=" & ((modification date of n) as string)
  end tell
end run
APPLESCRIPT
```

### Moving a Note Between Folders (Same Account)
Cross-account moves can behave inconsistently in iCloud sync; prefer moves within the same account and verify afterward:

```bash
osascript - "x-coredata://EXAMPLE-ID" "iCloud" "Archive" <<'APPLESCRIPT'
on run argv
  set targetId to item 1 of argv
  set accName to item 2 of argv
  set destFolderName to item 3 of argv
  tell application "Notes"
    set n to first note whose id is targetId
    set destFolder to first folder of account accName whose name is destFolderName
    move n to destFolder
    return "MOVED | " & (name of n) & " -> " & accName & "/" & destFolderName
  end tell
end run
APPLESCRIPT
```

## 4. Worked Operational Scenarios

### Scenario 1: Deduplicating a Quick Capture Request
- **User asks:** "Add 'book dentist for May' to my Errands note in Apple Notes."
- **Procedure:**
  1. Run platform/TCC preflight (`Darwin`, `osascript` works).
  2. Run bounded title search for `"Errands"` across accounts.
  3. Match found: `iCloud | Personal | Errands | locked=false | shared=false | attachments=0`.
  4. Escape text -> `<div>- Book dentist for May</div>` and append by immutable note `id`.
  5. Read back the tail of `plaintext of n` by `id` to confirm the line landed cleanly and no formatting broke.

### Scenario 2: Distilling an Apple Note into `aeolus_notes`
- **User asks:** "Find my Apple Note about 'Shader Pipeline Ideas' and archive a clean copy into my Aeolus notes."
- **Procedure:**
  1. Search Apple Notes by title; locate the exact note `id` and verify `password protected` is `false`.
  2. Read bounded `plaintext` of the note.
  3. Run `aeolus_notes` with `action: "search"`, `query: "shader"` to ensure no duplicate Markdown file exists.
  4. Write structured Markdown via `aeolus_notes` (`action: "write"`, `path: "gamedev/shader-pipeline-ideas.md"`, `content: ...`), noting the source Apple Note title and modification date in a header line.
  5. Leave the original Apple Note untouched unless the user explicitly asks to move it to an `"Archive"` folder.

### Scenario 3: Handling Shared or Attachment-Rich Notes
- **User asks:** "Append our new grocery items to the 'Home Groceries' note."
- **Procedure:**
  1. Metadata search shows `shared=true` and `attachments=2` (or interactive checklist HTML).
  2. Pause and inform the user: *"Home Groceries is a shared iCloud note with 2 attachments; rewriting its HTML `body` via AppleScript can flatten interactive checkboxes or strip attachment layout. Confirm whether to proceed, create a companion note, or let you paste the formatted list directly."*
  3. Only execute mutation if the user explicitly confirms.

## 5. Pre-Flight & Post-Flight Verification Checklist

- [ ] Verified `uname -s` is `Darwin` and TCC Automation permission is granted (zero retry loops on `-1743`).
- [ ] Disambiguated `account` (`iCloud` vs `On My Mac`) and `folder` before creating or moving notes.
- [ ] Searched existing titles before creating to avoid duplicate notes.
- [ ] Checked `password protected`, `shared`, and `count of attachments` before mutating any existing note.
- [ ] Escaped HTML entities (`&`, `<`, `>`) and passed all dynamic payloads via `osascript - <args>` (`on run argv`).
- [ ] Confirmed explicit user approval before any delete, bulk move, or shared-note edit.
- [ ] Re-read target note by immutable `id` after write to confirm integrity.
