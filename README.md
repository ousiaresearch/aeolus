# Aeolus

**Keeper of the elemental winds — a Hermes-inspired autonomous agent harness, OpenTUI cockpit, native guardrail plugin, and 24/7 VPS remote hub built natively on Google Antigravity (`agy`).**

> *Hermes is the messenger of the gods; **Aeolus** is the keeper who harnesses the winds and gases (`1 H`, `6 C`, `10 Ne`, `18 Ar`).*

Built with **Bun**, **React 19**, **OpenTUI**, **SQLite (`bun:sqlite` FTS5)**, and **Risomorphism-1911** `48×24` `.eikon` v1 animations. Powered **100% by first-party `agy` limits** (`agy acp`, `agy -p`, `agy usage --json`, `agy conversations`, `agy mcp`, `agy plugin`, `agy remote-control`) — **zero third-party LLM API keys**.

---

## Why Aeolus?

Third-party coding harnesses (like Hermes Agent and OpenClaw) only have official Google subscription OAuth access for **Google AI Ultra** — leaving **Google AI Pro** (plus Free, Workspace, and Family plans) locked out unless you pay per token via API keys or risk ToS-violating OAuth token scrapers.

Aeolus takes a different path:

1. **Works on Google AI Pro (and Free / Workspace / Ultra):** If the official `agy` CLI runs on your Google account, Aeolus runs on your account — zero $250/mo Ultra requirement and zero third-party API keys.
2. **100% ToS-Compliant by Construction:** Never scrapes OAuth tokens or proxies credentials. Orchestrates strictly through Google's official, unmodified `agy acp`, headless `agy -p`, and native `agy plugin` interfaces.
3. **Unlocks *Both* First-Party Antigravity Quota Pools (`Gemini` + `Claude/GPT`):** Live dual-pool telemetry (`agy usage --json`), one-command `/pivot`, prompt-cache TTL warmth clock, and soft/hard context pins synced directly with native AGY hooks.
4. **24/7 VPS-Ready Remote Hub:** Run Aeolus headless on an Ubuntu/Debian VPS (`systemd --user`) or macOS (`launchd`) with a loopback-hardened Mobile Web PWA, persistent Named Cloudflare Tunnel (zero open inbound ports), and Telegram Bot Gateway with inline approval buttons.

---

## Acknowledgments & Inspiration

Aeolus is deeply inspired by and gratefully credits:
- **[Hermes Agent](https://github.com/NousResearch/hermes-agent)** by Nous Research — whose harness architecture, approval/guardrail discipline, `/goal`, `/loop`, `/btw`, `/rewind`, `/kanban`, skill hygiene, and Telegram gateway ergonomics directly shaped Aeolus's first-party Antigravity adaptations.
- **Hermes TUI & OpenTUI (`liftaris/herm` / `@opentui/react`)** — whose terminal-native React/OpenTUI cockpit design inspired Aeolus's interactive layout, focus layers, and micro-craft.

---

## Key Capabilities

### Elemental Cockpit, 5-Section Control Center & Onboarding
- **Elemental Themes & Auto-Morph:** Periodic-table palettes (`10 Ne`, `06 C`, `01 H`, `18 Ar`, `✦ Or`, `◈ At`, `vellum-light`) with animated Risomorphism-1911 `.eikon` stage rail (`braille` & `d30`).
- **5-Section Config Control Center (`Alt+5`):** Full TUI-to-CLI parity across `[1] Appearance`, `[2] Models & Modes`, `[3] CLI/ACP Flags` (`--sandbox`, `--yolo`, `--process-per-session`, `--disable-telemetry`, `--agent`, `--worktree`, `--remote-control`, `--ide-mcp-port`, `--log-file`, plus live `r` ACP restart), `[4] Guardrails` (`token-guard.json`), and `[5] Remote & Tunnel` (`remote.json`).
- **Live Dual-Pool Quota, Burn-Rate ETA & Prompt-Cache Clock:** Real-time polling of `Gemini` and `Claude/GPT` quota buckets, burn-rate ETA projections, warm-cache TTL countdown, cache-hit telemetry, automatic hard-pin `/compact` + continue (with bounded timeout recovery so sessions never freeze), and smart `/pivot`.
- **OpenTUI Next-Gen Primitives:** Embedded interactive PTY terminal drawer (`/term`), draggable sidebar resize handle, and `--inline` (`split-footer`) mode preserving native terminal scrollback.
- **Interactive Onboarding (`aeolus setup`):** Express (~10s) and Full Guided (~60s) setup for auth, `aeolus-guard`, theme, model/effort, identity files (`SOUL.md`, `USER.md`, `MEMORY.md`), and MCP budget hygiene.

### Guardrails, Safety & Power Composer
- **Unified Native Plugin ([`plugins/aeolus-guard/`](./plugins/aeolus-guard/)):** Bundled `PreToolUse`, `PostToolUse`, `PreInvocation`, and `Stop` hooks covering read caps, oversized tool-output spill clipping, context governor, 25 static code-security rules, user `denyRules`, declarative `allowRules` + `.aeolus/policy.json`, supervised-daemon self-kill guards, credential-path blocks, loop/cycle detection, duplicate-output stubbing, Unicode TAG/prompt-injection scanning, subdirectory `AGENTS.md`/`CLAUDE.md` hints, opt-in post-edit auto-formatting (`biome`/`prettier`/`ruff`/`gofmt`/`rustfmt`), fast syntax checks, and verify-on-stop.
- **Approval Ergonomics & Remote Security:** Inline **"No, and tell AGY…"** (`t`) steering, remote approval guardian (`off|advisory|smart`) with pool-aware `auxiliaryModel` and prompt-injection boundary guards, redacted approval `rawInput`, staged write approval queue (`/pending` for `MEMORY.md`/`SKILL.md`), shadow-git checkpoints (`/rollback`, `/rewind`/`/undo`, `Esc Esc`), zero-token `/verify`, `/diff`, `/worktree`, and global `ESTOP` (`/pause` / `/unpause` or `/pause off`).
- **Artifact Review Studio & Diff/Approval Ergonomics (`/artifact`, `/diff`):** Auto-discovers session artifacts (`~/.gemini/antigravity-cli/brain/<sessionId>/*.md`), renders line-numbered OpenTUI `<line-number>` + `<code>` / `<markdown>` review panes with inline line/range commenting (`c`/`m`), **Approve & Proceed (`a`)**, and **Send Comments (`s`)** across **TUI, Mobile Web PWA, and Telegram (`/artifact`)**. Session Diff Drawer adds Tree-sitter highlighting, `working-tree` ↔ `last-turn` checkpoint scope toggle (`t`), and inline diff comments; `PermissionModal` & `PendingWritesModal` render syntax-highlighted `<code>` previews.
- **Power Composer & Clipboard:** Multiline `<textarea>`, `Shift+Tab` mode cycler, `Ctrl+R` fuzzy prompt history search, OSC-8 clickable `file://` links + math markdown, OpenTUI `<image>` attachment thumbnails, live prompt queue + `/steer`, prompt stash (`Ctrl+S`), `$EDITOR` (`Ctrl+G`), collapsible paste chips (`Ctrl+P`), `!cmd` / `{!cmd}`, `@file` fuzzy autocomplete, dual-transport `pbcopy`/`wl-copy`/`xclip` + OSC 52, secret-redacted `/copy`, and `/mouse`.

### Autonomy, Cross-Harness Search & 24/7 Remote Hub
- **Standing `/goal` Contracts & `/loop`:** SHA-256 `--freeze` anti-cheat gates, external PID wait barriers, automatic verification gates, and exponential-backoff `/loop` with `LOOP_COMPLETE` sentinel and `ESTOP` gating.
- **Unified `bun:sqlite` `FTS5` Session Search + `/insights` + `/save`:** Full-text, secret-redacted search across `agy`, `~/.hermes/`, `~/.claude/`, and `~/.codex/` transcripts + pool/cache/tool analytics + MD/JSON/HTML export.
- **Parallel Worktree Swarm (`/batch`), GitHub Workflows (`/pr`, `/ci`), Real LSP (`/lsp`) & Hybrid Semantic Memory (`/memsearch`):** Fan out parallel tasks across isolated `git worktree` `agy -p` workers with live tree monitoring in `/agents`; create/review PRs & fix failing CI checks natively; run real `tsc`/`pyright`/`go vet`/`cargo check` diagnostics; search project/global memory + `.aeolus/memory/` + `CLAUDE.md` + handoffs via zero-dependency hybrid TF-IDF/char-trigram search with automatic compaction memory staging.
- **Knowledge, Skills & Multi-Session Orchestration:** `/refine`, `/skills audit|lint`, `/curator`, `/agents` dock with Stop Fan-Out, `/tab` (`--process-per-session`), `/schedule` cron automations, and SQLite DAG `/kanban`.
- **Drop-In `alias agy=aeolus` CLI Parity & `--profile <name>` Isolation:** Transparently passes through stock `agy` subcommands (`usage`, `mcp`, `login`, `models`, `conversations`, `remote-control`, etc.), print/headless flags (`-p`, `--output-format`, `--json-schema`, `-c`, `-i`), and piped stdin (`git diff | aeolus`). Isolate multi-persona configs, memory, secrets, hooks, and daemons with `--profile <name>` (`~/.gemini/aeolus/profiles/<name>/`).
- **Telegram Gateway (45-Command Suite & Fail-Closed Access):**
  - Full innate slash suite synced automatically across `default`, `all_private_chats`, and `all_group_chats` (with stale per-chat menu cleanup): `/status` (dual-pool quotas + cache warmth), `/effort` (`low|medium|high|xhigh`), `/yolo` (private-DM-only auto-approval — refused in groups, always keeping hard-deny, `denyRules`, promptvars & `ESTOP` enforced), `/verbose`, `/compress`, `/goal`, `/loop`, `/btw`, `/branch`, `/retry`, `/diff`, `/verify`, `/rollback`, `/memory`, `/skills`, `/kanban`, `/doctor`, `/insights`, `/approvals`, `/always`, `/pause`, `/unpause`, `/web`, `/restart`, and `/update`.
  - Durable SQLite per-chat/forum-topic routing (`telegram-routes.db`), zero-dependency native voice notes via `agy acp` audio blocks, proactive `/schedule` push notifications, autonomous `/goal` gate iteration, Bot API `sendMessageDraft` streaming + rich-text chunking without truncation, structured multi-choice inline pickers, `✓ Always` session approvals, `media_group_id` photo album batching, fail-closed DM allowlist + pairing (`aeolus pairing`), and strict group allowlist/mention policies.
- **Hardened Mobile Web PWA, Webhooks, Channel Relay & Background Daemons (`launchd` + `systemd`):** Single-use 60s `?ticket=` login links via `/web` (master bearer token never enters chat history), `HttpOnly; SameSite=Strict` cookies + brute-force IP lockout + strict CSP, Service Worker (`/sw.js`) + browser notifications, multimodal file/image uploads (`/api/upload`) & zero-dependency voice mic (`🎤` → native `agy acp` audio), HMAC-SHA256 inbound webhooks (`POST /api/webhook/:id`, managed via `aeolus webhook`), Discord/Slack proactive alert relay, delta-only `tool_call_delta` WebSocket streaming, live `/effort` & cache telemetry, automatic copy-truncate log rotation, and `aeolus daemon install` behind a persistent Named Cloudflare Tunnel. See **[docs/VPS_DEPLOY.md](./docs/VPS_DEPLOY.md)** for full Ubuntu/Debian VPS setup.

---

## Quick Start

### One-Command Zero-Dependency Install (macOS & Linux — no Bun or Git required)

```bash
curl -fsSL https://raw.githubusercontent.com/ousiaresearch/aeolus/main/install.sh | sh
```

*(While the repository is private, export `GITHUB_TOKEN` first. To pin a specific release tag, export `AEOLUS_VERSION=v0.1.0-rc1`. The installer downloads the native standalone binary, verifies SHA-256, installs to `~/.local/bin/aeolus`, and automatically installs the bundled `aeolus-guard` plugin into `agy`.)*

### Build Standalone Binary Locally (or Develop From Source)

```bash
bun install
bun run build:binary          # Compiles self-contained dist/aeolus (embedded .eikons + aeolus-guard)
bun run install:plugin        # Or: ./dist/aeolus plugin install

# Launch interactive cockpit (runs first-time onboarding automatically)
aeolus

# Or launch with CLI flags (all mirrored in the Config tab)
aeolus --process-per-session --sandbox
aeolus -w feat-branch --model "gemini-4-neon-high" --effort xhigh

# Drop-in `alias agy=aeolus` & multi-profile isolation
aeolus usage                              # Passes straight through to `agy usage`
echo "Summarize git log" | aeolus         # Piped stdin auto-routes to `agy -p`
aeolus --profile work daemon install      # Isolated config, secrets, hooks & systemd/launchd unit

# Headless CLI & 24/7 daemon commands
aeolus setup --non-interactive
aeolus search "telegram formatter"
aeolus insights
aeolus schedule add "*/30 * * * *" "Check git status and report uncommitted changes"
aeolus kanban add "Deploy Aeolus on VPS"
aeolus pairing list                       # Manage Telegram DM pairing codes & approved users
aeolus webhook list                       # Manage HMAC-SHA256 inbound webhook triggers
aeolus completion zsh                     # Generate shell completions (bash | zsh | fish)
aeolus upgrade --check                    # Check for latest Aeolus release
aeolus --inline                           # Split-footer inline TUI (preserves scrollback)
aeolus daemon install --tunnel cloudflared-named --tunnel-name <name> --tunnel-url https://aeolus.example.com
```

## Keybindings

| Shortcut | Action |
|---|---|
| `Ctrl+K` | Command Palette (fuzzy search actions, overlays, models, themes) |
| `Ctrl+O` | Quick Model Picker (grouped by first-party pool + `--effort`) |
| `Ctrl+X` | Quick Session Switcher (resume / fork / new) |
| `Ctrl+R` | Fuzzy Prompt History Search (insert past prompt into composer) |
| `Shift+Tab` | Cycle Execution Mode (`default` → `accept-edits` → `plan` → `auto`) |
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
