# Aeolus (formerly `agy-tui`) — Historical Session Handoff Guide

> **Start a fresh session with `agy-token-guard` active** by pasting:
> ```text
> Read /Users/johannross/Projects/agy-tui/HANDOFF.md and begin Phase 1 of the first-party agy-tui harness.
> ```

---

## 1. Mission & Non-Negotiable Constraints

- **Premise:** Build a better Antigravity (`agy`) OpenTUI cockpit and agent harness **powered strictly by `agy` first-party limits** (`agy acp`, `agy -p`, `agy usage --json`) — **zero third-party API keys or paid external providers**.
- **Single-Repo GitHub Release:** Keep all harness code, native AGY plugins (`plugins/agy-token-guard/`), scripts, assets, and tests inside `/Users/johannross/Projects/agy-tui`.
- **Visual Identity:** Original **Antigravity + Gemini Elemental + Ousia-editorial** aesthetic (atomic element tiles `10 Ne`, `6 C`, `1 H`, `18 Ar`, `Ag`, `An`; Risomorphism-1911 `48×24` `.eikon` v1 animations leading with `braille-detail`). Never revert to Hermes-clone chrome.
- **Privacy & Access Boundaries:**
  - Never read secrets (`~/.hermes/.env`, `~/.hermes/auth.json`, `~/.hermes/credentials/`, `~/.gemini/config/mcp_config.json` tokens).
  - Never bypass AGY protections (`~/.gemini/antigravity-cli/` and `~/.gemini/config/hooks/*` are protected; ship hooks cleanly via native plugins installed with `agy plugin install`).
- **Token Discipline (`agy-token-guard` is active):**
  - Search with `grep -rn` before reading; slice `read_file` to `<=220` lines.
  - Delegate broad multi-file exploration to the `research` subagent.
  - Keep shell output bounded; recommend `/compact <next-focus>` at milestones or after cold-cache pauses (`>=4.5m` idle at `>=100K` context).

---

## 2. Current Verified State

Everything below is built, tested, and verified green (`bunx tsc --noEmit` → 0 errors; `bun test` → **19/19 passing, 116 assertions**; `bun run validate:plugin` → **Validation passed, 0 warnings**):

1. **`agy-tui` OpenTUI Cockpit** (`/Users/johannross/Projects/agy-tui`)
   - Runtime: Bun `1.4.5`, `@opentui/core@0.9.17`, `@opentui/react@0.9.17`, `react@19.3.1`.
   - Global launcher: `/Users/johannross/.local/bin/agy-tui` → `/Users/johannross/Projects/agy-tui/bin/agy-tui`.
   - User config: `/Users/johannross/.gemini/agy-tui/config.json`.
   - 6 Tabs (`Alt+1..6` / `F1..F6`): **Chat**, **Context**, **Sessions**, **Skills/Customizations**, **Config**, **Eikon Studio**.
   - **Interactive `/` Slash-Command Menu** (`src/store/slashCommands.ts`, `src/components/ChatView.tsx`, `src/App.tsx`):
     - Typing `/` opens a scrollable menu of all cockpit `[tui]`, Antigravity `[agy]` (live `available_commands_update` + built-ins), and discovered local skill `[skl]` commands.
     - Narrows live by exact match → prefix → command substring → description/usage match.
     - Full keyboard navigation: `↑`/`↓` select, `Tab` autocomplete (adds trailing space when command takes an argument), `Enter` execute highlighted command, `Esc` dismiss.

2. **Native `agy-token-guard` Plugin** (`plugins/agy-token-guard/`)
   - Installed & enabled globally at `/Users/johannross/.gemini/config/plugins/agy-token-guard` (`agy plugin list` → `agy-token-guard (enabled, 0.1.0)`).
   - User config at `/Users/johannross/.gemini/agy-tui/token-guard.json` (controls `softContextPinTokens`, `hardContextPinTokens`, `coldCacheIdleMinutes`, read caps).
   - Components:
     - `hooks/read_guard.py`: `PreToolUse` `overwrite` hook capping unbounded `read_file` on large files to 220 lines and explicit spans >400 lines (skips media, `ByteOffset` continuations, small files; fails open).
     - `hooks/context_governor.py`: `PreInvocation` hook (`invocationNum == 0` only) tail-reading the transcript for cold prompt-cache (`>=4.5m` idle at `>=100K` ctx) and soft/hard context pins (`160K` / `240K`), emitting zero-token `user_markdown` banners and a terse model nudge only at hard pin.
     - `rules/AGENTS.md`: concise always-on token-discipline rule.
   - Re-validate / reinstall anytime via:
     ```bash
     cd /Users/johannross/Projects/agy-tui
     bun run validate:plugin
     bun run install:token-guard
     ```

3. **Elemental Risomorphism-1911 `.eikon` v1 Assets**
   - 6 Nano Banana 2×2 pixel-art sprite sheets in `assets/sprites/` compiled via `bun run build:eikons` (`scripts/build_elemental_eikons.py`, powered by `/Users/johannross/Projects/Risomorphism-1911`) into 12 quality-gated `.eikon` v1 files (`braille-detail` + `d30-dense`) + 12 `.diagnostics.json` sidecars in `assets/eikons/`.

---

## 3. Concise Repo Map

```text
/Users/johannross/Projects/agy-tui/
├── bin/agy-tui                      # Symlink-safe launcher
├── package.json                     # Scripts: start, typecheck, test, build:eikons, validate:plugin, install:token-guard
├── plugins/agy-token-guard/         # Native AGY plugin (plugin.json, hooks.json, hooks/*.py, rules/AGENTS.md, assets/logo.svg)
├── scripts/
│   ├── build_elemental_eikons.py    # Compiles sprites -> 48×24 .eikon v1 via Risomorphism-1911
│   └── install_token_guard.ts       # Validates + installs plugin + initializes ~/.gemini/agy-tui/token-guard.json
├── src/
│   ├── index.tsx                    # CLI entrypoint
│   ├── App.tsx                      # Root state, ACP lifecycle, slash command execution, global keybindings
│   ├── acp/
│   │   ├── types.ts                 # ACP models, modes, sessions, turnUsage, tool calls, permissions, availableCommands
│   │   └── client.ts                # Spawns `agy acp`, JSON-RPC NDJSON framing, systemPromptAppend, fork/load/resume
│   ├── store/
│   │   ├── appStore.ts              # Reducer + AppState (tabs, messages, usage, turnHistory, availableCommands)
│   │   ├── discovery.ts             # ~/.gemini/agy-tui/config.json + local skills/agents/rules/hooks/MCP discovery
│   │   └── slashCommands.ts         # Unified [tui]/[agy]/[skl] slash catalog, live narrowing & scroll window
│   ├── themes/
│   │   ├── types.ts                 # AgyTheme, SyntaxStyle builder
│   │   └── builtins.ts              # Elemental themes (neon-10, carbon-6, hydrogen-1, argon-18, orchestrator, atelier) + model auto-morph
│   ├── eikon/
│   │   ├── types.ts                 # .eikon v1 types
│   │   └── parser.ts                # Asset loader + diagnostics reader
│   ├── components/
│   │   ├── ChatView.tsx             # Conversation stream, interactive Slash Command Menu, editorial composer
│   │   ├── ContextView.tsx          # Context breakdown & turn token history
│   │   ├── Sidebar.tsx              # Right 48×24 Eikon Stage + Thought Cloud + Context bar + local counts
│   │   ├── StatusFooter.tsx         # Bottom status, context bar, shortcuts, active Eikon badge
│   │   ├── TopBar.tsx               # Element badge, tabs, active model & mode
│   │   ├── SessionsView.tsx         # Saved sessions browser (resume/fork/new)
│   │   ├── CustomizationsView.tsx   # Skills, Agents, Rules, Hooks, MCP inspector
│   │   ├── ConfigView.tsx           # Themes, models, modes, auto-morph settings
│   │   ├── EikonStudioView.tsx      # Full-size Eikon Studio & quality gate viewer
│   │   ├── CommandPalette.tsx       # Ctrl+K modal palette
│   │   └── PermissionModal.tsx      # Tool permission approval modal
│   └── utils/format.ts              # Token/time formatting, truncation, macOS chimes
└── test/
    ├── acp.test.ts                  # ACP framing, auto-morph, reducer, .eikon discovery
    ├── render.test.tsx              # OpenTUI visual frame assertions across all 6 tabs + permission modal
    ├── slash_commands.test.tsx      # Slash catalog, narrowing, windowing, ↑↓/Tab/Enter/Esc UI tests
    └── token_guard.test.ts          # read_guard.py, context_governor.py, strict agy plugin validation
```

---

## 4. Technical Notes & Gotchas Already Solved

- **`agy usage --json` works cleanly in-sandbox** and exposes **two separate first-party quota pools**:
  - `Gemini Models`: `gemini-5h`, `gemini-weekly`
  - `Claude and GPT models`: `3p-5h`, `3p-weekly`
  - Each bucket provides `remaining_fraction` and `reset_time`.
- **`agy acp` (`v1.5.30`) capabilities already wired in `src/acp/client.ts`:**
  - `session/new` accepts `_meta.antigravity.systemPrompt.append` (exposed as `systemPromptAppend` in `AgyAcpClient.newSession`).
  - Live `usage_update` + `_meta.antigravity.turnUsage` (`inputTokens`, `outputTokens`, `cachedReadTokens`, `cachedWriteTokens`, `thoughtTokens`).
  - `session/fork`, `session/load`/`resume`, and `promptCapabilities.image`.
- **OpenTUI Layout Gotcha:** Dynamic panels placed above `<scrollbox flexGrow={1}>` inside a column `<box>` MUST set `flexShrink={0}` and an explicit `height` (and `<scrollbox>` should have `flexShrink={1} minHeight={3}`), otherwise Yoga shrinks/clips rows when the panel resizes. Avoid React Fragments `<>...</>` directly inside OpenTUI `<box>` when mixing conditional siblings.
- **OpenTUI Test Gotcha:** `mockInput.pressEscape()` emits raw `\x1b` which goes through OpenTUI's ~50ms ESC-sequence disambiguation timer — wait ~60ms before `renderOnce()` when testing `Escape` in `testRender`.
- **Python 3.9 (`/usr/bin/python3`):** Any hook scripts must use `from __future__ import annotations` and replace trailing `"Z"` with `"+00:00"` before `datetime.fromisoformat()`.
- **Optional Hygiene Note:** Global `meshy` MCP (`/Users/johannross/.gemini/config/mcp_config.json`) injects 29 lazy tool names into every session; users can disable it with `agy mcp disable meshy` when not doing 3D work.

---

## 5. Next Work: First-Party Harness Roadmap

### Phase 1 — Quota, Cache, Context Pin & Identity Core *(START HERE)*

1. **Live Dual-Pool First-Party Quota Monitor (`src/store/quota.ts`)**
   - Non-blocking poll of `agy usage --json` on startup, after each completed turn, and on a gentle interval (e.g. 90s).
   - Parse both pools (`Gemini Models` `5h`/`weekly` and `Claude and GPT models` `5h`/`weekly`) with remaining %, reset countdowns, and low-bucket alerts.
   - Surface in `ContextView.tsx`, `Sidebar.tsx`, and `StatusFooter.tsx`.
   - Add `/pivot` (and register it in `COCKPIT_SLASH_COMMANDS`) to pivot smoothly when Gemini 5h is low (e.g., to Orchestrator, Hydrogen, or the untouched Claude 5.5 first-party pool).

2. **Prompt Cache Warmth Clock & Effective Context Pin (`src/store/cacheClock.ts` + `token-guard.json` sync)**
   - Track per-session last-turn timestamp, active model, and live cache hit ratio `cachedReadTokens / (inputTokens + cachedReadTokens)`.
   - Show warmth countdown (~4.5m TTL window) + **Context Pin** progress bar synced with `~/.gemini/agy-tui/token-guard.json` (`softContextPinTokens` / `hardContextPinTokens`).
   - Add `/pin <k>` (updates `token-guard.json` live so both the TUI and `agy-token-guard` hook share the exact threshold!).
   - Warn before model switches that bust a warm cache; offer one-command **`/handoff`** (summarize active work and open a fresh `session/new` seeded with a compact brief) and cold-cache `/compact` nudges.

3. **Persistent Soul & Memory Layer (`src/store/memory.ts`)**
   - Manage `~/.gemini/agy-tui/SOUL.md`, `USER.md`, `MEMORY.md` with clean starter templates and a strict byte/token budget.
   - Inject compact memory block into `agy acp` `session/new` via `systemPromptAppend`.
   - Add `/remember <fact>`, `/soul`, and on-demand `/distill` running headless `agy -p --model "Gemini 4 Hydrogen"` strictly on first-party quota.

4. **First-Party Harness Health Check (`src/store/doctor.ts` + `/doctor`)**
   - Audits `agy acp`, both `agy usage --json` pools, `agy-token-guard` plugin status, `Risomorphism-1911` Python env, `~/.gemini/config/` JSON validity, and `~/.gemini/agy-tui/` config/memory files.

*(Remember: register every new Phase 1 slash command — `/pivot`, `/pin`, `/handoff`, `/remember`, `/soul`, `/distill`, `/doctor` — in `src/store/slashCommands.ts` so they appear immediately in the `/` autocomplete menu!)*

### Phase 2 — Safety, Composer & Verification *(After Phase 1)*
1. Shared Shadow-Git Checkpoints (`~/.gemini/agy-tui/checkpoints/store/`) & `/rollback`.
2. Zero-Token Repo Verification Recipes (`/verify` auto-detecting `package.json`, `pyproject.toml`, `Cargo.toml`, `go.mod`).
3. Power-user composer: multiline `<textarea>`, live message queue / `/steer` while busy, `!cmd` & `{!cmd}` inline shell interpolation, `@file` fuzzy autocomplete, clipboard image paste (ACP `promptCapabilities.image`), and Session Diff Drawer.
4. Display ergonomics: `/focus`, `/density`, `/details`, `/copy`, `/wake` (macOS `caffeinate -i`), and >8s ambient elemental tool charms.

### Phase 3 — Multi-Session, Foreign Import & Automations *(After Phase 2)*
1. Concurrent multi-session workspace tabs (`agy acp --process-per-session`).
2. Foreign session browser/importer (Hermes `~/.hermes/`, Claude Code `~/.claude/`, Codex `~/.codex/`) straight onto first-party `agy` quota.
3. First-party scheduled automations (`agy -p --output-format stream-json`).

---

## 6. Verification Gate (Run Before Closing Any Phase)

```bash
cd /Users/johannross/Projects/agy-tui
bunx tsc --noEmit
bun test
bun run validate:plugin
```
When touching `src/acp/` or `agy usage --json` / `agy -p`, also run a live smoke test against `agy` to confirm end-to-end compatibility.
