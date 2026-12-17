# Aeolus

Aeolus lets you work with Google Antigravity CLI (`agy`) from a terminal, Telegram or Discord. Built by [Ousia Research](https://ousiaresearch.xyz/).

[Quick start](#quick-start) · [Replay a recorded service check](https://ousiaresearch.xyz/development/aeolus/) · [Releases](https://github.com/ousiaresearch/aeolus/releases)

> *Hermes is the messenger of the gods; **Aeolus** is the keeper who harnesses the winds and gases (`1 H`, `6 C`, `10 Ne`, `18 Ar`).*

Run an always-on **staff engineer**, **24/7 SRE watchdog**, or ***Her*-style personal companion** — or spawn a full multi-agent fleet on one machine — from your terminal, Mobile Web PWA, Telegram, and Discord. Built with **Bun**, **React 19**, **OpenTUI**, **SQLite (`bun:sqlite` FTS5)**, and **Risomorphism-1911** `48×24` `.eikon` v1 animations — with **zero extra runtime npm dependencies**. Powered **100% by first-party `agy` limits** (`agy acp`, `agy -p`, `agy usage --json`, `agy conversations`, `agy mcp`, `agy plugin`, `agy remote-control`) — **zero third-party LLM API keys**.

---

## Why Aeolus?

Third-party coding harnesses (like Hermes Agent and OpenClaw) only have official Google subscription OAuth access for **Google AI Ultra** — leaving **Google AI Pro** (plus Free, Workspace, and Family plans) locked out unless you pay per token via API keys or risk ToS-violating OAuth token scrapers.

Aeolus takes a different path:

1. **Works on Google AI Pro (and Free / Workspace / Ultra):** If the official `agy` CLI runs on your Google account, Aeolus runs on your account — zero $250/mo Ultra requirement and zero third-party LLM API keys.
2. **100% ToS-Compliant by Construction:** Never scrapes OAuth tokens or proxies credentials. Orchestrates strictly through Google's official, unmodified `agy acp`, headless `agy -p`, and native `agy plugin` interfaces.
3. **Unlocks *Both* First-Party Antigravity Quota Pools (`Gemini` + `Claude/GPT`):** Live dual-pool telemetry (`agy usage --json`), one-command `/pivot`, prompt-cache TTL warmth clock, and soft/hard context pins synced directly with native AGY hooks.
4. **One Front Door — Companion *and* Ops Fleet:** Hatch an always-on personal companion that checks in naturally and remembers your open threads, or spawn isolated `engineer`, `gamedev`, `researcher`, `ops`, and `writer` agents with zero-token HTTP/command watch probes, quiet-hours break-glass alerts, and one-command fleet ESTOP.
5. **24/7 VPS-Ready Multi-Channel Remote Hub:** Run Aeolus headless on an Ubuntu/Debian VPS (`systemd --user`) or macOS (`launchd`) with a loopback-hardened Mobile Web PWA, persistent Named Cloudflare Tunnel (zero open inbound ports), Telegram Bot Gateway, and Native Discord Bridge (`aeolus discord`) with inline buttons and pure DM YOLO.

---

## Acknowledgments & Inspiration

Aeolus is deeply inspired by and gratefully credits:
- **[Hermes Agent](https://github.com/NousResearch/hermes-agent)** by Nous Research — whose harness architecture, approval/guardrail discipline, `/goal`, `/loop`, `/btw`, `/rewind`, `/kanban`, skill hygiene, and Telegram gateway ergonomics directly shaped Aeolus's first-party Antigravity adaptations.
- **Hermes TUI & OpenTUI (`liftaris/herm` / `@opentui/react`)** — whose terminal-native React/OpenTUI cockpit design inspired Aeolus's interactive layout, focus layers, and micro-craft.

---

## Key Capabilities

### Alive Presence, Specialists & Multi-Agent Fleet
- **First-Breath Hatching & 7 Built-In Specialists (`/onboard`):** Hatch an agent with its own voice, identity, and smart defaults across **7 archetypes** — `default`, `engineer` (`STACK.md`), `gamedev` (`GAME.md`), `researcher` (`RESEARCH.md`), `ops` (`RUNBOOK.md`), `writer` (`STYLE.md`), and `companion` (`PRESENCE.md`, inspired by *Her*) — plus custom user/project types via `agents.json` or `.aeolus/agents/*.json`. Interactive type picker and preview card work across Telegram, Mobile Web PWA, and CLI.
- **Proactive Presence & Quiet-Hours Break-Glass (`/presence`):** Zero-token deterministic gating (`idle ≥ N min`, interval pacing, IANA timezone + overnight quiet hours, daily cap, unanswered-streak auto-pause). During an eligible pulse, the agent can emit `<aeolus-silent />` to stay quiet with zero chat noise — or `<aeolus-urgent />` (capped per day) to break through quiet hours for real emergencies.
- **Dream Memory Consolidation & Open-Threads Continuity (`/dream`, `/memory`):** While idle (including overnight), a cheap first-party auxiliary model (`agy -p`) distills recent conversations into `MEMORY.md` (`## Consolidated Memory`) and active `## Open Threads` (automatically woven into future check-ins) with zero main-session context pollution. Safe auto-write enforces secret redaction, prompt-injection & invisible-Unicode scanning, fuzzy deduplication, hard byte ceilings, atomic `pre-dream` backups, JSONL audit logs (`/memory audit`), and 1-command byte-for-byte rollback (`/memory undo`).
- **Zero-Token Ops Watch Probes (`/watch`, `aeolus watch`):** Monitor HTTP endpoints (`http`) and security-screened shell checks (`cmd`) on a 60s loop with **zero LLM tokens spent while healthy**. Anti-flap failure thresholds, alert cooldowns, recovery notices, `--on-change` fingerprint triggers, and per-probe `--urgent` quiet-hours escalation wake the live agent only on genuine state transitions.
- **1-Command Multi-Agent Fleet (`aeolus spawn` & `aeolus fleet` / `/fleet`):** Provision isolated specialist profiles (`aeolus spawn ops-watch --type ops --start`) with automatic loopback port allocation, inherited Telegram allowlists, smart defaults, and First-Breath hatching. Inspect health, presence/dream status, logs, or trigger per-agent / fleet-wide ESTOP from CLI or Telegram `/fleet`.
- **Tool Secrets Vault, 29-Tool Built-In `aeolus-tools` MCP, Composio v3 & Flowing Voice (`/tools`, `/connect`, `/voice`):** All LLM reasoning stays 100% on first-party `agy` quota, while optional BYO tooling keys live in a `0o600` vault shielded by `aeolus-guard` (Telegram auto-deletes secret messages). Bundled automatically inside `aeolus-guard` (`aeolus plugin install`) — or registerable standalone via `aeolus tools mcp-install` — exposing **29 native MCP tools**: live web search (Exa/Tavily/Brave), SSRF-guarded URL scraping, headless Chrome CDP browsing (`aeolus_browser`), theme-styled visual cards (`aeolus_render`), zero-dep sprite compiler (`aeolus_embody_compile`), private `.ics` calendar, Resend email, Linear issues, GitHub issues/PRs, RSS/weather feeds, Deep Recall, Missions, Journal, People, Event Flows, Multi-Specialist Council, and **Composio v3 OAuth (`/connect`)** across 500+ SaaS apps — plus natural voice-note replies (`off|mirror|always|checkins|flow`) via ElevenLabs/OpenAI native OGG/Opus or zero-key `edge-tts`/local TTS on Telegram & Web PWA.
- **Living Companion Embodiment (`/embody`, `/sprite`):** Design, animate, and compile full **8-frame seamless 32-bit pixel-art sprite cycles** (`idle`, `thinking`, `working`, `listening`, `celebrating`) on zero-key first-party `agy` quota via our pure-TS PNG/GIF89a/alignment compiler (+ automatic `ffmpeg` H.264 `.mp4` export). Live companion presence streams across **Telegram** (auto-cleaning single activity card that morphs `listening`/`thinking` → `working` with fused `_Milestones (k/n)_` progress bar and flashes `celebrating` on `/goal` & `/mission` wins), **Mobile Web PWA** (`/api/sprite` live header badge), and **Discord** (`/sprite`, `/embody`).
- **Deep Recall Pro, Companion Journal & People/Commitments Graph (`/recall`, `/journal`, `/people`):** Local `bun:sqlite` FTS5 + BM25 knowledge vault with recency/source weighting, automatic turn indexing (with active-window echo filtering), SSRF-safe URL ingest, and pure-TS `.pdf`, `.docx`, and `.gitignore`-aware folder ingestion (`/recall add <dir>`). Capture daily mood/energy logs, habit streaks, and voice-to-vault reflections via `/journal`, track people and two-way commitments (`owed_by_me` / `owed_to_me`) via `/people`, and wake up to rich `/briefing` digests (or 2x retina PNG briefing cards via `/briefing --card`).
- **Autonomous & Isolated Worktree Missions, Event Flows & Smart Quota Autopilot (`/mission`, `/flow`, `/quota`):** Delegate multi-step autonomous missions with durable JSONL checkpoints, step caps, 3-error auto-pause, global ESTOP, and `--worktree` git-branch isolation (`agy/mission-<id>` with 1-tap `[✅ Merge] [📄 Diff] [🗑 Discard]` buttons). Chain zero-token event triggers (`watch_fail|recover|change`, `webhook`, `mission_done|blocked`, `schedule`) into automated actions with `/flow`, and protect your interactive quota with `/quota` background reserve floors (default 15%) and smart dual-pool pivot suggestions.
- **Headless Browser (`aeolus_browser`), Elemental Visual Cards (`aeolus_render`) & Inline Previews:** Zero-dependency raw Chrome/Chromium CDP automation (`screenshot`, `inspect`, `interact`) with strict SSRF-safe defaults (`localhost` opt-in only; cloud metadata, RFC1918 LAN IPs, `file://`, and redirects permanently blocked) plus offline 2x retina PNG briefing dashboards and SVG flowcharts — rendered inline in Telegram (`sendPhoto`) and the Mobile Web PWA (`/api/file?inline=1`).
- **Audited Skill Installer, Encrypted Portable Backup & Live TUI Mission Control (`aeolus skill`, `aeolus backup`, `/hub`):** Install 5 built-in Grade-A specialist skills or remote/local skills through a fail-closed `SG-01`..`SG-12` security & lint sandbox (`aeolus skill install`). Snapshot your entire profile — including live WAL `recall.db` via atomic `VACUUM INTO` — into a single `AES-256`-GCM + `scrypt` encrypted archive (`aeolus backup export`, excluding secrets by default). Monitor everything in real time from the 5-tab Live TUI Mission Control overlay (`/hub` / `Alt+H`).
- **Deep Native `agy 1.5.31` Integration (`/imagine`, Warm `stream-json` Missions, Bundled Plugin Ecosystem, OS Sandbox Sync & MCP Apps):**
  - **Zero-Key Nano Banana `/imagine`:** Generate & edit images across TUI, Telegram, Discord, and Web PWA via `agy`'s built-in `image-generator` subagent with zero external API keys (auto-sent inline via `<aeolus-send-file>`).
  - **Warm Persistent `stream-json` Worker Pool & Auto-Compact:** Autonomous missions reuse long-lived `agy --input-format stream-json --output-format stream-json` workers to keep first-party prompt caches hot; `/usage` reports zero-LLM ACP telemetry; `/dream` automatically compacts idle `agy` conversations overnight (`agy conversations compact`, opt-out via `autoCompactConversations: false`) and `/doctor --fix` compacts on demand.
  - **All-In-One Bundled `aeolus-guard` Plugin & OS Sandbox Sync (`aeolus sandbox`, `--import-plugins`):** `plugins/aeolus-guard/` ships `SessionStart`, `PreToolUse`, `PostToolUse`, `PreInvocation`, `PostInvocation`, and `Stop` hooks, bundled `aeolus-tools` MCP config, 5 specialist subagents (`aeolus-{engineer,gamedev,researcher,ops,writer}`), and an Antigravity App `aeolus-watch` sidecar — validated strictly with `agy plugin validate --strict`. Sync `.aeolus/policy.json` into `~/.gemini/antigravity-cli/settings.json` with `aeolus sandbox [--dry-run]` and import existing Claude/Gemini plugins via `aeolus init --import-plugins claude|gemini`.
  - **Live `update_steps` Progress Cards, `/swarm` & `/workflow`, `ConversationService` Sync, Remote Mic, `OSC 9;4` & `ui://` MCP Apps:** Watch live agent checklists stream onto Discord and Mobile Web PWA (`#liveStepsBar`), trigger `/swarm` and `/workflow` from any channel, auto-title/tag sessions in Antigravity Desktop via loopback `ConversationService` sync, stream your laptop mic over SSH to a headless VPS with `aeolus remote mic` (`agy mic-serve`), opt into `--remote` cloud missions (`--remote-agent`), get native terminal progress bars (`OSC 9;4`), and render interactive `ui://aeolus/briefing` & `ui://aeolus/missions` MCP Apps inside Antigravity App.

### Elemental Cockpit, 5-Section Control Center & Onboarding
- **Elemental Themes & Auto-Morph:** Periodic-table palettes (`10 Ne`, `06 C`, `01 H`, `18 Ar`, `✦ Or`, `◈ At`, `vellum-light`) with animated Risomorphism-1911 `.eikon` stage rail (`braille` & `d30`).
- **5-Section Config Control Center (`Alt+5`):** Full TUI-to-CLI parity across `[1] Appearance`, `[2] Models & Modes`, `[3] CLI/ACP Flags` (`--sandbox`, `--yolo`, `--process-per-session`, `--disable-telemetry`, `--agent`, `--worktree`, `--remote-control`, `--ide-mcp-port`, `--log-file`, plus live `r` ACP restart), `[4] Guardrails` (`token-guard.json`), and `[5] Remote & Tunnel` (`remote.json`).
- **Live Dual-Pool Quota, Burn-Rate ETA & Prompt-Cache Clock:** Real-time polling of `Gemini` and `Claude/GPT` quota buckets, burn-rate ETA projections, warm-cache TTL countdown, cache-hit telemetry, automatic hard-pin `/compact` + continue (with bounded timeout recovery so sessions never freeze), and smart `/pivot`.
- **OpenTUI Next-Gen Primitives:** Embedded interactive PTY terminal drawer (`/term`), draggable sidebar resize handle, and `--inline` (`split-footer`) mode preserving native terminal scrollback.
- **45-Second Guided `aeolus init` & Interactive Onboarding (`aeolus setup`):** Run `aeolus init` for a 5-step guided setup (preflight checks, 7 First-60s Starter Packs, live Telegram/Discord bot verification, Tool Vault keys, `/project` bookmark, Deep Recall sync, and `--yes`/`--pack`/`--check` automation), or `aeolus setup` for Express (~10s) and Full Guided (~60s) TUI onboarding.

### Guardrails, Safety & Power Composer
- **Unified Native Plugin ([`plugins/aeolus-guard/`](./plugins/aeolus-guard/)):** Bundled `SessionStart`, `PreToolUse`, `PostToolUse`, `PreInvocation`, `PostInvocation`, and `Stop` hooks plus `mcp_config.json`, 5 specialist subagents, and the `aeolus-watch` sidecar — covering read caps, oversized tool-output spill clipping, context governor, 25 static code-security rules, user `denyRules`, declarative `allowRules` + `.aeolus/policy.json` (+ OS sandbox `settings.json` sync via `aeolus sandbox`), supervised-daemon self-kill guards, credential-path blocks, loop/cycle detection, duplicate-output stubbing, Unicode TAG/prompt-injection scanning, subdirectory `AGENTS.md`/`CLAUDE.md` hints, opt-in post-edit auto-formatting (`biome`/`prettier`/`ruff`/`gofmt`/`rustfmt`), fast syntax checks, invocation JSONL telemetry, and verify-on-stop.
- **Blast-Radius Approvals & Remote Security (Pure YOLO Invariant):** Every tool permission renders a 1-line human-readable blast-radius badge (`READ`, `WRITE`, `EXEC`, `NET`, `DESTRUCTIVE`), expandable syntax-highlighted `<code>` diff/patch previews, inline **"No, and tell AGY…"** (`t`) steering, and a smart ask-on-unknown guardian (`off|advisory|smart`) with pool-aware `auxiliaryModel` and prompt-injection boundary guards. Private-DM `/yolo` stays strictly pure (only global `ESTOP`, the hard-deny floor, user `denyRules`, supervised-daemon self-kill guards, and Bash promptvars intervene). Also includes redacted approval `rawInput`, staged write approval queue (`/pending` for `MEMORY.md`/`SKILL.md`), shadow-git checkpoints (`/rollback`, `/rewind`/`/undo`, `Esc Esc`), zero-token `/verify`, `/diff`, `/worktree`, and global `ESTOP` (`/pause` / `/unpause`).
- **Artifact Review Studio & Diff/Approval Ergonomics (`/artifact`, `/diff`):** Auto-discovers session artifacts (`~/.gemini/antigravity-cli/brain/<sessionId>/*.md`), renders line-numbered OpenTUI `<line-number>` + `<code>` / `<markdown>` review panes with inline line/range commenting (`c`/`m`), **Approve & Proceed (`a`)**, and **Send Comments (`s`)** across **TUI, Mobile Web PWA, and Telegram (`/artifact`)**. Session Diff Drawer adds Tree-sitter highlighting, `working-tree` ↔ `last-turn` checkpoint scope toggle (`t`), and inline diff comments; `PermissionModal` & `PendingWritesModal` render syntax-highlighted `<code>` previews.
- **Power Composer & Clipboard:** Multiline `<textarea>`, `Shift+Tab` mode cycler, `Ctrl+R` fuzzy prompt history search, OSC-8 clickable `file://` links + math markdown, OpenTUI `<image>` attachment thumbnails, live prompt queue + `/steer`, prompt stash (`Ctrl+S`), `$EDITOR` (`Ctrl+G`), collapsible paste chips (`Ctrl+P`), `!cmd` / `{!cmd}`, `@file` fuzzy autocomplete, dual-transport `pbcopy`/`wl-copy`/`xclip` + OSC 52, secret-redacted `/copy`, and `/mouse`.

### Autonomy, Cross-Harness Search & 24/7 Remote Hub
- **Standing `/goal` Contracts & `/loop`:** SHA-256 `--freeze` anti-cheat gates, external PID wait barriers, automatic verification gates, and exponential-backoff `/loop` with `LOOP_COMPLETE` sentinel and `ESTOP` gating.
- **Unified `bun:sqlite` `FTS5` Session Search + `/insights` + `/save`:** Full-text, secret-redacted search across `agy`, `~/.hermes/`, `~/.claude/`, and `~/.codex/` transcripts + pool/cache/tool analytics + MD/JSON/HTML export.
- **Parallel Worktree Swarm (`/batch`), GitHub Workflows (`/pr`, `/ci`), Real LSP (`/lsp`) & Hybrid Semantic Memory (`/memsearch`):** Fan out parallel tasks across isolated `git worktree` `agy -p` workers with live tree monitoring in `/agents`; create/review PRs & fix failing CI checks natively; run real `tsc`/`pyright`/`go vet`/`cargo check` diagnostics; search project/global memory + `.aeolus/memory/` + `CLAUDE.md` + handoffs via zero-dependency hybrid TF-IDF/char-trigram search with automatic compaction memory staging.
- **Knowledge, Skills & Multi-Session Orchestration:** `/refine`, `/skills audit|lint`, `/curator`, `/agents` dock with Stop Fan-Out, `/tab` (`--process-per-session`), `/schedule` cron automations, and SQLite DAG `/kanban`.
- **Drop-In `alias agy=aeolus` CLI Parity & `--profile <name>` Isolation:** Transparently passes through stock `agy` subcommands (`usage`, `mcp`, `login`, `models`, `conversations`, `remote-control`, etc.), print/headless flags (`-p`, `--output-format`, `--json-schema`, `-c`, `-i`), and piped stdin (`git diff | aeolus`). Isolate multi-persona configs, memory, secrets, hooks, and daemons with `--profile <name>` (`~/.gemini/aeolus/profiles/<name>/`).
- **Telegram Gateway & Native Discord Bridge (`aeolus gateway`, `aeolus discord`):**
  - **Telegram:** 72-command innate slash suite synced automatically across `default`, `all_private_chats`, and `all_group_chats` (with stale per-chat menu cleanup) covering `/onboard`, `/presence`, `/dream`, `/watch`, `/tools`, `/connect`, `/voice`, `/sprite`, `/embody`, `/imagine`, `/swarm`, `/workflow`, `/remind`, `/briefing`, `/council`, `/recall`, `/mission`, `/journal`, `/people`, `/flow`, `/quota`, `/project`, `/pack`, `/fleet`, `/spawn`, `/status`, `/effort`, `/yolo` (persistent private-DM-only pure auto-approval — strictly isolated from shared groups), `/goal`, `/loop`, `/btw`, `/diff`, `/verify`, `/rollback`, `/memory` (`show|timeline|digest|threads|audit|undo|dream`), `/skills`, `/kanban`, `/doctor`, `/pause`, `/unpause`, `/web`, and more. Includes durable SQLite routing, native voice notes, `sendPhoto` inline screenshots, auto-cleaning live-morphing sprite cards, inline snooze/merge/pivot buttons, `sendMessageDraft` streaming, fail-closed DM pairing, and strict group policies.
  - **Discord (`aeolus discord`):** Pure-Bun Gateway v10 WebSocket + REST v10 bridge with zero extra dependencies, instant text commands (including `/sprite`, `/embody`, `/imagine`, `/swarm`, `/workflow`) + interactive Button ActionRows, `4014` privileged-intent auto-fallback, 64-bit snowflake safety, pure DM YOLO, fail-closed guild/channel allowlists + `@mention` gate, and `aeolus pairing` support.
- **Hardened Mobile Web PWA, Webhooks & Background Daemons (`launchd` + `systemd`):** Single-use 60s `?ticket=` login links via `/web` (master bearer token never enters chat history), `HttpOnly; SameSite=Strict` cookies + brute-force IP lockout + strict CSP, Service Worker (`/sw.js`) + browser notifications, live companion sprite badge (`/api/sprite`), inline `<aeolus-send-file>` image previews (`/api/file?inline=1` with `nosniff`), live `📓 journal`, `⚡ flows`, `🧭 missions`, `👥 fleet`, and `📦 packs` sheets, multimodal uploads & zero-dependency voice mic, HMAC-SHA256 inbound webhooks (`aeolus webhook`), and `aeolus daemon install` behind a persistent Named Cloudflare Tunnel. See **[docs/VPS_DEPLOY.md](./docs/VPS_DEPLOY.md)** for full Ubuntu/Debian VPS setup.

---

## Quick Start

### Prerequisites
- **[Google Antigravity CLI (`agy`)](https://antigravity.google)** installed and authenticated (`agy acp --login`, verified with `agy usage --json`)
- **Python 3.9+** (`python3`) for native `aeolus-guard` hooks

### One-Command Zero-Dependency Install (macOS & Linux — no Bun or Git required)

```bash
curl -fsSL https://raw.githubusercontent.com/ousiaresearch/aeolus/main/install.sh | sh
```

*(Pin a specific tag with `AEOLUS_VERSION=v0.2.0`. The installer verifies SHA-256 checksums fail-closed, installs to `~/.local/bin/aeolus`, and installs the bundled `aeolus-guard` plugin + 29-tool MCP hub into `agy` automatically. macOS/Linux Homebrew users can also install from `Formula/aeolus.rb`: `brew install --formula https://raw.githubusercontent.com/ousiaresearch/aeolus/main/Formula/aeolus.rb`.)*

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

# Multi-agent fleet provisioning & zero-token ops monitoring
aeolus spawn sentinel --type ops --start  # Provision isolated ops watchdog daemon
aeolus spawn aria --type companion        # Provision always-on companion profile
aeolus fleet                              # Inspect all profiles, PIDs, ports & presence
aeolus watch add api https://api.example.com/health --every 5m --urgent
aeolus watch list                         # View probe state, latency & failure counts
aeolus tools set elevenlabs <KEY>         # Store optional BYO voice/search/calendar key (0o600 vault)
aeolus plugin install                     # Installs bundled aeolus-guard + 29-tool aeolus-tools MCP
aeolus voice mirror                       # Reply with natural OGG/Opus voice notes to voice input

# 45-second guided setup, Deep Recall, Missions, Discord & Encrypted Backup
aeolus init                               # 5-step guided setup (Starter Packs, Telegram/Discord, Vault)
aeolus discord                            # Launch zero-dep Native Discord Bridge
aeolus recall add ./docs                  # Ingest .pdf, .docx, markdown & code into FTS5 vault
aeolus mission start "Refactor auth" --worktree  # Autonomous mission in isolated git worktree
aeolus journal add "Shipped v0.2.0!"      # Daily companion journal & habit streaks
aeolus embody status                      # Inspect or compile 8-frame pixel-art companion sprites
aeolus people add "Alex" --owed-by-me "Send benchmarks by Friday"
aeolus flow list                          # Event-driven watch/webhook/mission automation
aeolus quota status                       # Background reserve floor & dual-pool autopilot
aeolus skill install pr-reviewer          # Audited Grade-A skill installer (SG-01..SG-12)
aeolus backup export ~/aeolus.enc         # AES-256-GCM encrypted profile + WAL SQLite backup
aeolus sandbox --dry-run                  # Preview .aeolus/policy.json → agy OS sandbox sync
aeolus remote mic --host user@vps         # Stream laptop microphone to VPS via agy mic-serve
aeolus init --import-plugins claude       # Guided setup + import existing Claude/Gemini plugins

# Headless CLI & 24/7 daemon commands
aeolus setup --non-interactive
aeolus search "telegram formatter"
aeolus insights
aeolus schedule add "*/30 * * * *" "Check git status and report uncommitted changes"
aeolus kanban add "Deploy Aeolus on VPS"
aeolus pairing list                       # Manage Telegram DM pairing codes & approved users
aeolus webhook list                       # Manage HMAC-SHA256 inbound webhook triggers
aeolus completion zsh                     # Generate shell completions (bash | zsh | fish)
aeolus upgrade                            # Check for latest Aeolus release & upgrade instructions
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
| `Alt+H` | Live TUI Mission Control Overlay (`/hub` — Overview, Missions, Recall/Journal, Flows/Quota, Projects/People) |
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
