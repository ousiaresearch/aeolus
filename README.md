# Aeolus

**Aeolus is an open-source workbench for Google Antigravity CLI. Built by [Ousia Research](https://ousiaresearch.xyz).**

[Quick start](#quick-start) · [Replay a recorded service check](https://ousiaresearch.xyz/development/aeolus/) · [Releases](https://github.com/ousiaresearch/aeolus/releases)

OpenTUI cockpit, native `aeolus-guard` plugin, zero-token watch probes, 29-tool built-in MCP hub, living companion sprites, and 24/7 Telegram, Discord & Mobile Web PWA control — built with **Bun**, **React 19**, **OpenTUI**, and **SQLite (`bun:sqlite` FTS5)** with **zero extra runtime npm dependencies**. Runs strictly on your existing first-party `agy` account (`agy acp`, `agy -p`, `agy usage --json`, `agy conversations`, `agy mcp`, `agy plugin`, `agy remote-control`).

> *Independent open-source software by Ousia Research. Aeolus does not provide model access or extra quota and is not affiliated with or endorsed by Google.*

---

## Quick Start

### Prerequisites
- **[Google Antigravity CLI (`agy`)](https://antigravity.google)** installed on `PATH` and signed in (`agy login`, verified with `agy usage --json`)
- **Python 3.9+** (`python3`) for native `aeolus-guard` hooks
- **macOS or Linux** (`arm64` / `x64`) — Bun is **not** required for the standalone binary

### 1. Install ([`v0.3.0` release](https://github.com/ousiaresearch/aeolus/releases/tag/v0.3.0))

```bash
curl -fsSL https://raw.githubusercontent.com/ousiaresearch/aeolus/main/install.sh | sh
```

*(Verifies `SHA-256` checksums fail-closed against `checksums.txt`, installs to `~/.local/bin/aeolus`, and installs the bundled `aeolus-guard` plugin automatically. Pin any tag with `AEOLUS_VERSION=v0.3.0`, or install via Homebrew: `brew install --formula https://raw.githubusercontent.com/ousiaresearch/aeolus/main/Formula/aeolus.rb`.)*

### 2. Initialize & Verify

```bash
aeolus init        # Guided setup: checks agy, installs aeolus-guard, seeds vault & config
aeolus doctor      # Verifies agy, auth, SHA-256 hook sync, 0o600 perms & 29 built-in tools
```

**Expected outcome:** `aeolus doctor` reports `pass` checks across `Core`, `Guardrails`, `Security`, `Config`, and `Tools`.

### 3. First Action: Cockpit *or* Zero-Token Watch Probe (*The Far Watch*)

Launch the interactive terminal cockpit:

```bash
aeolus
```

Or test a zero-token HTTP watch probe against any local or remote health endpoint (zero LLM tokens spent while healthy; threshold `2` requires two consecutive misses before alerting):

```bash
aeolus watch add downlink http http://127.0.0.1:8080/health --threshold 2
aeolus watch run downlink
```

**Expected outcome across a `200 → 503 → 503 → 200` sequence:**

```text
🟢 downlink (http): HTTP 200 (11ms)
🔴 downlink (http): HTTP 503 (12ms)
🔴 downlink (http): HTTP 503 (12ms) [FAILURE]
🟢 downlink (http): HTTP 200 (10ms) [RECOVERY]
```

*(Aeolus observes state transitions and recovery; it does not repair a service.)*

---

### Operating and developing Aeolus

The bundled [`aeolus-agent` skill](plugins/aeolus-guard/skills/aeolus-agent/SKILL.md) explains which mechanism to use, how profiles and workspaces differ, and how to check results. See [operations](plugins/aeolus-guard/skills/aeolus-agent/references/operations.md) for setup, quota, automation, memory and gateways, or [development](plugins/aeolus-guard/skills/aeolus-agent/references/development.md) for the source map and isolated verification workflow. The separate `embody` skill handles companion artwork.

## Why Aeolus?

Aeolus orchestrates strictly through Google's official, unmodified `agy` CLI interfaces (`agy acp`, `agy -p`, `agy plugin`, `agy usage --json`) — never scraping OAuth tokens or proxying credentials:

1. **Works With Any Account `agy` Supports:** If the official `agy` CLI runs on your Google account (Pro, Free, Workspace, or Ultra), Aeolus runs on your account with zero third-party LLM API keys required.
2. **Live Dual-Pool Telemetry & Prompt-Cache Discipline:** Real-time `Gemini` and `Claude/GPT` quota tracking (`agy usage --json`), burn-rate ETA, `/pivot`, warm-cache TTL countdown, and soft/hard context pins synced directly with native `aeolus-guard` hooks.
3. **One Front Door — Ops Watchtower *and* Living Companion:** Run an always-on staff engineer, 24/7 SRE watchdog with zero-token HTTP/command probes, or a personal companion with 8-frame pixel-art sprites and voice presence — or spawn an isolated multi-agent fleet on one machine.
4. **24/7 VPS-Ready Multi-Channel Remote Hub:** Run Aeolus headless on an Ubuntu/Debian VPS (`systemd --user`) or macOS (`launchd`) with a loopback-hardened Mobile Web PWA, persistent Named Cloudflare Tunnel (zero open inbound ports), Telegram Bot Gateway, and Native Discord Bridge (`aeolus discord`). See **[docs/VPS_DEPLOY.md](./docs/VPS_DEPLOY.md)** for full VPS setup.

---

## Key Capabilities

### Alive Presence, Specialists & Multi-Agent Fleet
- **First-Breath Hatching & 7 Built-In Specialists (`/onboard`):** Hatch an agent with its own voice, identity, and smart defaults across **7 archetypes** — `default`, `engineer` (`STACK.md`), `gamedev` (`GAME.md`), `researcher` (`RESEARCH.md`), `ops` (`RUNBOOK.md`), `writer` (`STYLE.md`), and `companion` (`PRESENCE.md`) — plus custom user/project types via `agents.json` or `.aeolus/agents/*.json`.
- **Proactive Presence & Quiet-Hours Break-Glass (`/presence`):** Zero-token deterministic gating (`idle ≥ N min`, interval pacing, IANA timezone + overnight quiet hours, daily cap, unanswered-streak auto-pause). Eligible pulses can emit `<aeolus-silent />` for zero chat noise or `<aeolus-urgent />` (daily-capped) to break through quiet hours.
- **Dream Memory Consolidation & Open-Threads Continuity (`/dream`, `/memory`):** While idle, a cheap first-party auxiliary model (`agy -p`) distills recent conversations into `MEMORY.md` (`## Consolidated Memory` + `## Open Threads`) with secret redaction, prompt-injection scanning, fuzzy deduplication, atomic `pre-dream` backups, JSONL audit logs (`/memory audit`), and 1-command rollback (`/memory undo`).
- **Zero-Token Ops Watch Probes (`/watch`, `aeolus watch`):** Monitor HTTP endpoints (`http`) and security-screened shell checks (`cmd`) on a 60s loop with **zero LLM tokens spent while healthy**. Anti-flap failure thresholds, alert cooldowns, recovery notices, `--on-change` fingerprint triggers, and per-probe `--urgent` quiet-hours escalation wake the live agent only on genuine state transitions.
- **1-Command Multi-Agent Fleet (`aeolus spawn`, `aeolus fleet` / `/fleet`):** Provision isolated specialist profiles (`aeolus spawn ops-watch --type ops --start`) with automatic loopback port allocation, inherited Telegram allowlists, and per-agent or fleet-wide ESTOP.
- **Tool Secrets Vault, 29-Tool Built-In `aeolus-tools` MCP, Composio v3 & Flowing Voice (`/tools`, `/connect`, `/voice`):** All LLM reasoning stays 100% on first-party `agy`, while optional BYO tooling keys live in a `0o600` vault shielded by `aeolus-guard`. Bundled inside `aeolus-guard` (`aeolus plugin install`) exposing **29 native MCP tools**: live web search, SSRF-guarded URL scraping, headless Chrome CDP browsing (`aeolus_browser`), theme-styled visual cards (`aeolus_render`), zero-dep sprite compiler (`aeolus_embody_compile`), `.ics` calendar, Resend email, Linear & GitHub issues, RSS/weather feeds, Deep Recall, Missions, Journal, People, Event Flows, Multi-Specialist Council, and **Composio v3 OAuth (`/connect`)** across 500+ SaaS apps — plus natural voice-note replies (`off|mirror|always|checkins|flow`) via ElevenLabs/OpenAI native OGG/Opus or zero-key `edge-tts`/local TTS.
- **Living Companion Embodiment (`/embody`, `/sprite`):** Design, animate, and compile seamless **8-frame 32-bit pixel-art sprite cycles** (`idle`, `thinking`, `working`, `listening`, `celebrating`) on zero-key first-party `agy` quota via our pure-TS PNG/GIF89a/alignment compiler (+ automatic `ffmpeg` H.264 `.mp4` export). Streams live across **Telegram** (auto-cleaning single activity card morphing `listening`/`thinking` → `working` with fused `_Milestones (k/n)_` progress bar + `celebrating` flashes on `/goal` & `/mission` wins), **Mobile Web PWA** (`/api/sprite` live header badge), and **Discord** (`/sprite`, `/embody`).
- **Deep Recall Pro, Companion Journal & People/Commitments Graph (`/recall`, `/journal`, `/people`):** Local `bun:sqlite` FTS5 + BM25 knowledge vault with recency/source weighting, automatic turn indexing, SSRF-safe URL ingest, and pure-TS `.pdf`, `.docx`, and `.gitignore`-aware folder ingestion (`/recall add <dir>`). Track daily reflections and habit streaks via `/journal`, people and commitments (`owed_by_me` / `owed_to_me`) via `/people`, and daily `/briefing` digests (or 2× retina PNG cards via `/briefing --card`).
- **Autonomous & Isolated Worktree Missions, Event Flows & Smart Quota Autopilot (`/mission`, `/flow`, `/quota`):** Delegate multi-step autonomous missions with durable JSONL checkpoints, step caps, 3-error auto-pause, global ESTOP, and `--worktree` git-branch isolation (`agy/mission-<id>` with 1-tap Merge/Diff/Discard). Chain zero-token event triggers (`watch_fail|recover|change`, `webhook`, `mission_done|blocked`, `schedule`) with `/flow`, and protect interactive quota with `/quota` reserve floors (default 15%) and dual-pool pivot alerts.
- **Headless Browser (`aeolus_browser`), Visual Cards (`aeolus_render`) & Inline Previews:** Zero-dependency raw Chrome/Chromium CDP automation (`screenshot`, `inspect`, `interact`) with strict SSRF-safe defaults plus offline 2× retina PNG briefing dashboards and SVG flowcharts — rendered inline in Telegram (`sendPhoto`) and the Mobile Web PWA (`/api/file?inline=1`).
- **Audited Skill Installer, Encrypted Portable Backup & Live TUI Mission Control (`aeolus skill`, `aeolus backup`, `/hub`):** Install built-in Grade-A specialist skills or remote/local skills through a fail-closed `SG-01`..`SG-12` security & lint sandbox (`aeolus skill install`). Snapshot your entire profile — including live WAL `recall.db` via atomic `VACUUM INTO` — into a single `AES-256`-GCM + `scrypt` encrypted archive (`aeolus backup export`). Monitor everything live from the 5-tab Mission Control overlay (`/hub` / `Alt+H`).
- **Deep Native `agy` Integration (`/imagine`, Warm `stream-json` Missions, Bundled Plugin Ecosystem, OS Sandbox Sync & MCP Apps):** Zero-key Nano Banana `/imagine`, warm persistent `stream-json` mission worker pool, zero-LLM ACP `/usage`, overnight `agy conversations compact` in `/dream`, bundled `SessionStart`/`PostInvocation` hooks + 5 specialist subagents + `aeolus-watch` sidecar, `.aeolus/policy.json` → native OS sandbox sync (`aeolus sandbox`), `aeolus init --import-plugins claude|gemini`, `aeolus remote mic`, `--remote` cloud missions, `OSC 9;4` progress bars, and `ui://` MCP Apps.

### Elemental Cockpit, Guardrails & 24/7 Remote Hub
- **Elemental Themes & 5-Section Control Center (`Alt+5`):** Periodic-table palettes (`10 Ne`, `06 C`, `01 H`, `18 Ar`, `✦ Or`, `◈ At`, `vellum-light`) with animated Risomorphism-1911 `.eikon` stage rail (`braille` & `d30`), embedded PTY `/term`, draggable sidebar resize, `--inline` (`split-footer`) mode, and full TUI-to-CLI parity across Appearance, Models & Modes, CLI/ACP Flags, Guardrails, and Remote & Tunnel.
- **Unified Native Plugin ([`plugins/aeolus-guard/`](./plugins/aeolus-guard/)):** Bundled `SessionStart`, `PreToolUse`, `PostToolUse`, `PreInvocation`, `PostInvocation`, and `Stop` hooks plus `mcp_config.json`, 5 specialist subagents, the `embody` skill, and `aeolus-watch` sidecar — enforcing read caps, oversized output spill clipping, context governor, 25 static code-security rules, user `denyRules`, declarative `allowRules`, supervised-daemon self-kill guards, credential-path blocks, loop detection, prompt-injection scanning, and verify-on-stop.
- **Blast-Radius Approvals & Pure YOLO Invariant:** Every tool permission displays a 1-line blast-radius badge (`READ`, `WRITE`, `EXEC`, `NET`, `DESTRUCTIVE`), syntax-highlighted diff/patch previews, inline steering, and smart guardian (`off|advisory|smart`). Private-DM `/yolo` persists cleanly across restarts while staying strictly isolated from shared groups (hard-deny floor, `ESTOP`, user `denyRules`, supervised-daemon guards, and Bash promptvars stay permanently active). Includes `/artifact` & `/diff` line-numbered review studio, shadow-git `/rollback` / `/rewind`, and global `ESTOP` (`/pause`).
- **Telegram Gateway, Native Discord Bridge & Mobile Web PWA:**
  - **Telegram (`aeolus gateway`):** 72-command innate slash suite, durable SQLite routing, native voice notes, inbound photo/video/animation/document downloads (up to 20 MB), inline screenshots, live-morphing sprite cards, `sendMessageDraft` streaming, fail-closed DM pairing, and strict group policies.
  - **Discord (`aeolus discord`):** Pure-Bun Gateway v10 WebSocket + REST v10 bridge with zero extra dependencies, `/sprite`, `/embody`, `/imagine`, `/swarm`, `/workflow`, interactive Button ActionRows, fail-closed guild/channel allowlists, and `aeolus pairing`.
  - **Mobile Web PWA (`aeolus remote`):** Single-use 60s `?ticket=` login links, `HttpOnly; SameSite=Strict` cookies, strict CSP, Service Worker, live companion sprite badge, multimodal uploads & voice mic, live `briefing`/`journal`/`flows`/`missions`/`fleet`/`packs` sheets, HMAC-SHA256 webhooks (`aeolus webhook`), and `aeolus daemon install` behind a Named Cloudflare Tunnel.
- **Drop-In `alias agy=aeolus` & `--profile <name>` Isolation:** Transparently passes through stock `agy` subcommands (`usage`, `mcp`, `login`, `models`, `conversations`, `remote-control`, etc.), print flags (`-p`, `--output-format`, `--json-schema`), and piped stdin (`git diff | aeolus`).

---

## Common CLI Workflows

```bash
# Launch cockpit with CLI flags
aeolus --process-per-session --sandbox
aeolus -w feat-branch --model "gemini-4-neon-high" --effort xhigh
aeolus --inline                           # Split-footer TUI (preserves terminal scrollback)

# Drop-in passthrough & profile isolation
aeolus usage                              # Passes straight through to `agy usage`
echo "Summarize git log" | aeolus         # Piped stdin auto-routes to `agy -p`
aeolus --profile work daemon install      # Isolated config, secrets, hooks & daemon unit

# Multi-agent fleet, watch probes, tools & embodiment
aeolus spawn sentinel --type ops --start  # Provision isolated ops watchdog daemon
aeolus fleet                              # Inspect all profiles, PIDs, ports & presence
aeolus watch add api https://api.example.com/health --every 5m --threshold 2 --urgent
aeolus watch list                         # View probe state, latency & failure counts
aeolus tools set elevenlabs <KEY>         # Store optional BYO tooling key (0o600 vault)
aeolus voice flow                         # Natural OGG/Opus voice-note replies
aeolus embody status                      # Inspect or compile 8-frame pixel-art sprites

# Deep Recall, Missions, Discord, Skills, Backup & Sandbox
aeolus discord                            # Launch zero-dep Native Discord Bridge
aeolus recall add ./docs                  # Ingest .pdf, .docx, markdown & code into FTS5 vault
aeolus mission start "Refactor auth" --worktree
aeolus journal add "Shipped v0.2.0!"
aeolus people add "Alex" --owed-by-me "Send benchmarks by Friday"
aeolus flow list                          # Event-driven watch/webhook/mission automation
aeolus quota status                       # Background reserve floor & dual-pool autopilot
aeolus skill install pr-reviewer          # Security-audited skill installer (SG-01..SG-12)
aeolus backup export ~/aeolus.enc         # AES-256-GCM encrypted profile + WAL SQLite backup
aeolus sandbox --dry-run                  # Preview .aeolus/policy.json → agy OS sandbox sync
aeolus remote mic --host user@vps         # Stream laptop microphone to VPS via agy mic-serve
aeolus completion zsh                     # Generate shell completions (bash | zsh | fish)
aeolus upgrade                            # Check for latest Aeolus release
aeolus daemon install --tunnel cloudflared-named --tunnel-name <name> --tunnel-url https://aeolus.example.com
```

---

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

---

## Build From Source & Verification Gate

Requires **[Bun](https://bun.sh)** (`1.4.5+`):

```bash
bun install
bun run build:binary          # Compiles self-contained dist/aeolus (embedded .eikons + aeolus-guard)
bun run install:plugin        # Or: ./dist/aeolus plugin install

# Verification gate
bunx tsc --noEmit
bun test
bun run validate:plugin
```

---

## Acknowledgments

Aeolus draws architectural inspiration from open-source terminal agent harnesses and TUI toolkits including [OpenTUI (`@opentui/react`)](https://github.com/anomalyco/opentui) and [Hermes Agent](https://github.com/NousResearch/hermes-agent) (independent projects; no affiliation or endorsement implied).

---

<p align="center">
  <a href="https://ousiaresearch.xyz">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/ousia-seal-masthead-dark.svg" />
      <source media="(prefers-color-scheme: light)" srcset="./docs/assets/ousia-seal-masthead-light.svg" />
      <img src="./docs/assets/ousia-seal-masthead-light.svg" alt="Ousia Research — orbital seal with masthead" width="240" />
    </picture>
  </a>
</p>
<p align="center">
  <sub>Built by <a href="https://ousiaresearch.xyz">Ousia Research</a> · What we study, we build.</sub>
</p>
