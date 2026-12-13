# `agy-tui` — Antigravity Elemental OpenTUI Workbench

An editorial, autonomous terminal cockpit for **Google Antigravity (`agy`)** built with **Bun**, **React 19**, **OpenTUI**, **SQLite (`bun:sqlite` FTS5)**, and **Risomorphism-1911** `48×24` `.eikon` animations.

Powered 100% by first-party `agy` limits (`agy acp`, `agy -p`, `agy usage --json`, `agy conversations`, `agy mcp`, `agy plugin`, `agy remote-control`) — **zero third-party API keys**.

---

## Key Capabilities

### Elemental UI, Telemetry & Onboarding (Phases 0 & 0.5)
- **Elemental Themes & Auto-Morph:** Periodic-table palettes (`10 Ne`, `06 C`, `01 H`, `18 Ar`, `✦ Or`, `◈ At`, `vellum-light`) with animated `.eikon` stage rail (`braille` & `d30`).
- **Live Dual-Pool Quota & Prompt-Cache Clock:** Real-time polling of `Gemini` and `Claude/GPT` quota buckets (`agy usage --json`), warm-cache TTL countdown, cache-hit telemetry, and smart `/pivot`.
- **Interactive Onboarding (`agy-tui setup`):** Express (~10s) and Full Guided (~60s) calibration for auth, `agy-token-guard`, theme, model/effort, identity files, and MCP budget hygiene.

### Reliable Clipboard, Redaction & Mobile Remote Control (Phase 0.75)
- **Dual-Transport Copy/Paste:** Native `pbcopy`/`pbpaste` + OSC 52, bracketed paste up to 32K chars, secret-redacted `/copy [last|code|all|raw]`, and `/mouse` toggle.
- **Telegram Bot Gateway (`agy-tui gateway`):** Non-blocking long polling, rich Markdown → Telegram HTML formatting, fail-closed user allowlist, inline **Approve / Always / Deny** tool buttons.
- **iPhone Mobile Web PWA (`agy-tui remote` / `agy-tui daemon`):** Zero-dependency Bun HTTP+WebSocket companion with automatic cellular HTTPS tunnel (`cloudflared`/`tailscale`), QR code, and macOS `launchd` background daemon.

### Guardrails, Safety & Power Composer (Phases 1+ & 2+)
- **Unified Native Plugin (`plugins/agy-token-guard/`):** Bundled `PreToolUse`, `PostToolUse`, `PreInvocation`, and `Stop` hooks covering read caps, context governor, 25 static code-security rules, credential-path guard, loop/cycle detection, duplicate-output stubbing, Unicode TAG/prompt-injection scanning, subdirectory `AGENTS.md` hints, and verify-on-stop.
- **Approval Ergonomics & Safety:** Inline **"No, and tell AGY…"** (`t`) steering, `/guardian` (`off|advisory|smart`), staged write approval queue (`/pending` for `MEMORY.md`/`SKILL.md`), shadow-git checkpoints (`/rollback`, `/rewind`/`/undo`, `Esc Esc`), zero-token `/verify`, `/diff`, `/worktree`, and global `ESTOP` (`/pause`).
- **Power Composer:** 1→6 line multiline `<textarea>`, live prompt queue + `/steer`, prompt stash (`Ctrl+S`), `$EDITOR` (`Ctrl+G`), collapsible paste chips (`Ctrl+P`), `!cmd` / `{!cmd}`, `@file` fuzzy autocomplete, clipboard image paste, and `/focus`, `/density`, `/details`, `/wake`.

### Autonomy, Knowledge, Search & Multi-Session (Phase 3+)
- **Standing `/goal` Contracts & `/loop`:**
  - `/goal <objective> [--freeze path1,path2] [--verify cmd] [--wait-pid pid] [--max n]` — SHA-256 anti-cheat freeze gates, external PID wait barriers, automatic verification gates, and compact `GoalBar`.
  - `/loop <prompt> [--max 10] [--base 5s] [--max-delay 5m]` — Self-paced exponential-backoff autonomous loop with `LOOP_COMPLETE` sentinel detection, `max_ticks` cap, `LoopBar`, and mandatory `ESTOP` gating.
- **Unified `bun:sqlite` `FTS5` Session Search + `/insights` + `/save`:**
  - `/search [query]` (`agy-tui search <query>`) — Incremental, secret-redacted FTS5 full-text search across `agy`, `~/.hermes/`, `~/.claude/`, and `~/.codex/` transcripts (strictly skipping `.env`, `auth.json`, `credentials/`).
  - `/insights` (`agy-tui insights`) — First-party pool mix, cache hit %, top tools, and top workspaces dashboard.
  - `/save [md|json|html] [path]` — Secret-redacted Markdown, JSON, or dark-editorial HTML session export.
- **Knowledge & Skills Hygiene (`/refine`, `/skills audit|lint`, `/curator`):**
  - `/refine [focus]` — Prefix-cache-sharing ACP `session/fork` (with headless `agy -p` fallback) that distills session lessons into staged `/pending` writes for `MEMORY.md`/`SKILL.md`.
  - `/skills audit|lint` & `/curator` — `skills_guard` + script security audit (Unicode TAG, prompt injection, dangerous `eval`/`shell=True`/pipe-to-shell/secret rules), `SKILL.md` linter, and lifecycle archiving with `.tar.gz` backups + `.archive/`.
- **Multi-Session & Background Orchestration (`/agents`, `/tab`, `/schedule`, `/kanban`):**
  - `/agents` — Live dock for subagents/forks, background jobs (`/bg`), workspace tabs, scheduled automations, and one-key **Stop Fan-Out** (`x` or `/agents stop-all`).
  - `/tab new [path] | list | <n> | close` — Concurrent isolated workspace tabs (`agy acp --process-per-session`).
  - `/schedule` (`agy-tui schedule [list|add|run|tick|rm]`) — Cron-scheduled headless `agy -p` automations (`ESTOP`-gated).
  - `/kanban` (`agy-tui kanban [list|ready|add|dep|move|rm]`) — Durable SQLite dependency DAG board with DFS cycle detection and topological ready queue.

---

## Quick Start

```bash
# Install dependencies & link binary
bun install
bun run install:plugin

# Launch interactive cockpit (runs first-time onboarding automatically)
bun run start

# Or launch with isolated per-tab ACP workers or git worktree
agy-tui --process-per-session
agy-tui -w feat-branch

# Headless CLI subcommands
agy-tui setup --non-interactive
agy-tui search "telegram formatter"
agy-tui insights
agy-tui schedule add "*/30 * * * *" "Check git status and report uncommitted changes"
agy-tui kanban add "Ship Phase 3+ release"
agy-tui daemon install
```

## Keybindings

| Shortcut | Action |
|---|---|
| `Ctrl+K` | Command Palette (fuzzy search actions, overlays, models, themes) |
| `Ctrl+O` | Quick Model Picker (grouped by first-party pool + `--effort`) |
| `Ctrl+X` | Quick Session Switcher (resume / fork / new) |
| `Alt+1..6` | Switch cockpit tabs (`Chat`, `Context`, `Sessions`, `Skills`, `Config`, `Eikons`) |
| `Ctrl+B` / `Ctrl+T` | Toggle right Eikon stage rail / Thought Cloud |
| `Ctrl+S` / `Ctrl+G` | Stash/pop prompt / Edit prompt in `$EDITOR` |
| `Alt+L` | ACP & stderr Diagnostics Drawer |
| `Esc` / `Esc Esc` | Cancel turn / Quick rewind + shadow-git rollback |

## Verification Gate

```bash
bunx tsc --noEmit
bun test
bun run validate:plugin
```
