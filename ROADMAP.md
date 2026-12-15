# Aeolus — Product & Architecture Roadmap

> Public roadmap tracking shipped architecture milestones (`v0.1.0-rc1` → `v0.1.0-rc3`) and active Phase 5 explorations.

---

## Design North Star & Non-Negotiable Invariants

- **Strictly First-Party `agy` Limits:** Powered solely by official `agy acp`, `agy -p` (`--effort`, `--json-schema`, `--output-format stream-json`), `agy usage --json`, `agy conversations`, `agy mcp`, `agy plugin`, and `agy remote-control` — works on **Google AI Pro**, Free, Workspace, and Ultra with **zero third-party LLM API keys**.
- **One Front Door (Builders + Companions):** Serve both high-leverage engineering/ops workflows and *Her*-style always-on personal companions through one cohesive architecture.
- **Pure YOLO Invariant:** Private-DM `/yolo` stays strictly friction-free — only global `ESTOP` (`/pause`), the hard-deny floor, user `denyRules`, supervised-daemon self-kill guards, and Bash promptvars intervene.
- **Sacred Prompt-Caching Invariant:** Keep system prompts and tool schemas byte-stable across turns; inject nudges, workflows, and subdirectory hints via user turns, tool results, or prefix-sharing ACP `session/fork` calls.
- **Original Visual Identity:** Antigravity + Gemini Elemental + Ousia-editorial aesthetic (`10 Ne`, `06 C`, `01 H`, `18 Ar`, `✦ Or`, `◈ At`, `vellum-light`; Risomorphism-1911 `48×24` `.eikon` v1 animations).
- **Zero-Secret & Native Boundaries:** Never scrape OAuth tokens or read external harness secret files (`~/.hermes/.env`, `auth.json`, `credentials/`). Ship all hooks cleanly through the native `aeolus-guard` plugin (`agy plugin install`).

---

## Phase 0 (Shipped) — Elemental Cockpit, Live Telemetry & Onboarding

### Core Architecture & UI Primitives
- **Localized Animation & Focus Stack:** Occlusion-aware `useAnimationTick` in `EikonStage` and `StatusFooter`, memoized theme discovery, and a centralized focus layer stack (`permission > setup/overlay > palette > slash > composer > scroll > tab`) preventing modal keyboard leakage.
- **Reusable OpenTUI Primitives:** `ToastHost`, `ModalFrame` (alpha scrim + click-outside close), `Accordion`, `FilterInput`, OSC 52 selection clipboard copy, and `--inline` (`split-footer`) scrollback mode.
- **Live Dual-Pool Quota & Prompt-Cache Telemetry:** Non-blocking `agy usage --json` poller covering both `Gemini` and `Claude/GPT` quota buckets with burn-rate ETA, reset countdowns, `/pivot`, live prompt-cache TTL warmth clock (`● live 4m` / `○ cold`), and synced `~/.gemini/aeolus/token-guard.json` context pins (`/pin`).
- **Full 6-Tab Cockpit & Quick Overlays:** `Chat`, `Context`, `Sessions`, `Skills`, `Config` (5-section control center with non-destructive live preview), `Eikons` studio, `CommandPalette` (`Ctrl+K`), `ModelPickerModal` (`Ctrl+O`), `SessionSwitcherModal` (`Ctrl+X`), `DiagnosticsDrawer` (`Alt+L`), embedded PTY `/term`, and line-numbered `/artifact` & `/diff` review studio.

### Interactive Setup Wizard (`aeolus setup`)
- **Express (~10s), Full Guided (~60s), and Non-Interactive (`--non-interactive`) flows** across 6 modular sections: `auth`, `plugin` (`aeolus-guard` + pin calibration), `theme` (live animated `.eikon` preview), `model` (default model, `--effort`, `/pivot` target), `identity` (`SOUL.md`, `USER.md`, `MEMORY.md`), and `mcp` hygiene + non-secret transcript import.
- **Safety Guarantees:** Fearless back-navigation, `Esc` abort without mutation, atomic pre-setup backups under `~/.gemini/aeolus/backups/`, and `/doctor` readiness auditing.

---

## Phase 1 (Shipped) — 24/7 Remote Hub, Telegram Gateway & Core Harness

- **Bulletproof Clipboard & Secret Redaction:** Dual-transport clipboard (`pbcopy`/`wl-copy`/`xclip` + OSC 52), bracketed paste up to 32K chars, secret-redacted `/copy`, and `/mouse` toggle.
- **Telegram Bot Gateway (`aeolus gateway`):** Long polling behind NAT with zero open ports, fail-closed DM allowlist + pairing (`aeolus pairing`), strict group mention/allowlist policy, SQLite per-chat/forum-topic routing, Bot API streaming + smart chunking, inline approval buttons, native voice-note input (`agy acp` audio blocks), photo album batching, and a 54-command innate slash suite.
- **Hardened Mobile Web Companion PWA (`aeolus remote`):** Zero-dependency Bun HTTP+WebSocket iPhone-first PWA with single-use 60s `?ticket=` login links, `HttpOnly; SameSite=Strict` cookies, strict CSP, Service Worker notifications, file/image uploads, zero-dependency voice mic input, and `aeolus daemon install` (`systemd --user` / `launchd`) behind persistent Named Cloudflare Tunnel or Tailscale Serve.
- **Native `agy remote-control` Integration:** Unified `/remote` drawer managing `agy remote-control`, Telegram Gateway, and Mobile Web PWA together.
- **Identity, Doctor & Side-Questions:** Byte-budgeted `IDENTITY.md`/`SOUL.md`/`USER.md`/`MEMORY.md` loading, `/doctor` diagnostics, `/btw` prefix-cache-sharing side-questions, `/plan`, `/init`, `/review`, `/bg`, and global `ESTOP` (`/pause` / `/unpause`).

---

## Phase 2 (Shipped) — Unified `aeolus-guard` Plugin, Safety & Power Composer

- **Unified Native Plugin (`plugins/aeolus-guard/`):** Configurable `PreToolUse`, `PostToolUse`, `PreInvocation`, and `Stop` hooks covering read caps, oversized tool-output spill clipping, context governor, 25 static code-security rules, user `denyRules`, declarative `allowRules` + `.aeolus/policy.json`, supervised-daemon self-kill guards, credential-path blocks, tool loop/cycle detection, byte-identical output stubbing, Unicode TAG/prompt-injection scanning, progressive subdirectory `AGENTS.md`/`CLAUDE.md` hints, opt-in post-edit formatting, and verify-on-stop.
- **Checkpoints, Verification & Isolation:** Shared shadow-git checkpoints (`~/.gemini/aeolus/checkpoints/store/`) with `/rollback` and message-level `/rewind`/`/undo` (`Esc Esc`), zero-token `/verify` runner + ledger, staged write-approval queue (`/pending`), and `/worktree` (`-w`) git worktree isolation.
- **Power Composer:** Auto-growing multiline `<textarea>`, live message queue + `/steer`, prompt stash (`Ctrl+S`), `$EDITOR` (`Ctrl+G`), collapsible paste chips (`Ctrl+P`), `!cmd` / `{!cmd}`, `@file` fuzzy autocomplete, image attachments, and `Ctrl+R` fuzzy prompt history.

---

## Phase 3 (Shipped) — Autonomy, Cross-Harness Search & Multi-Session Orchestration

- **Standing `/goal` Contracts & `/loop`:** SHA-256 `--freeze` anti-cheat verification gates, external PID wait barriers, and self-paced exponential-backoff `/loop` with `LOOP_COMPLETE` sentinel and `ESTOP` gating.
- **Unified `bun:sqlite` `FTS5` Session Search + `/insights` + `/save`:** Full-text secret-redacted search across `agy`, `~/.hermes/`, `~/.claude/`, and `~/.codex/` transcripts, pool/cache/tool analytics, and Markdown/JSON/HTML export.
- **Parallel Worktree Swarm (`/batch`), GitHub Workflows (`/pr`, `/ci`), Real LSP (`/lsp`) & Hybrid Semantic Memory (`/memsearch`):** Isolated `git worktree` fan-out workers monitored in `/agents`, native PR/CI workflows, real language-server diagnostics, and zero-dependency TF-IDF/char-trigram memory search.
- **Knowledge, Skills & Multi-Profile Isolation:** `/refine`, `/skills audit|lint`, `/curator`, `/tab` (`--process-per-session`), `/schedule` cron automations, SQLite DAG `/kanban`, inbound HMAC-SHA256 webhooks (`aeolus webhook`), Discord/Slack alert relay, drop-in `alias agy=aeolus` passthrough, and `--profile <name>` isolation.

---

## Phase 4 (Shipped in `v0.1.0-rc3`) — Alive Presence, Specialists, Dream Memory & Fleet

- **First-Breath Hatching (`259e193`):** Conversational identity bootstrap (`BOOTSTRAP.md` → `IDENTITY.md`, `SOUL.md`, `USER.md`, `MEMORY.md`), preview card approval, atomic backup/reset, and clean onboarding across Telegram, Web PWA, and CLI.
- **Blast-Radius Approvals & Pure YOLO Invariant (`a4f76cc`):** 1-line human-readable risk classification (`READ`, `WRITE`, `EXEC`, `NET`, `DESTRUCTIVE`), expandable diff/patch previews, and smart ask-on-unknown guardian policy while keeping private-DM `/yolo` strictly pure.
- **7 Built-In Specialists & Custom Agent Types (`8d1cfac`):** `default`, `engineer` (`STACK.md`), `gamedev` (`GAME.md`), `researcher` (`RESEARCH.md`), `ops` (`RUNBOOK.md`), `writer` (`STYLE.md`), and `companion` (`PRESENCE.md`) with smart defaults, user/project custom JSON loaders, and interactive `/onboard` pickers.
- **Proactive Presence (`399bd0f`):** Profile-scoped `proactive.json`, zero-token deterministic gating (`evaluateProactiveGate`), IANA timezone + overnight quiet hours, unanswered-streak auto-pause, `<aeolus-silent />` zero-noise suppression, role-tuned `companion`/`ops` auto-arming, and `/presence` controls across Telegram, Web PWA (`✦ CHECK-IN`), and CLI.
- **Dream Memory Consolidation & Open-Threads Continuity (`791ab89`):** Silent background extraction via cheap first-party auxiliary `agy -p` into `MEMORY.md` (`## Consolidated Memory` + `## Open Threads`), injected back into proactive check-ins. Safe auto-write enforces secret redaction, prompt-injection & invisible-Unicode scanning, fuzzy dedupe, hard byte ceilings (trimming oldest `(dream)` entries only), atomic `pre-dream` backups, `memory-audit.jsonl`, and 1-command `/memory undo`.
- **1-Command Multi-Agent Fleet (`69acfb2`):** `aeolus spawn` & `aeolus fleet` / `/fleet` for isolated specialist provisioning, automatic loopback port allocation, Telegram allowlist inheritance, live fleet health (PID, port, bot handle, presence/dream/threads, ESTOP), and remote start/stop/pause/logs.
- **Zero-Token Watch Probes & `<aeolus-urgent />` Break-Glass (`cba3463`):** Profile-scoped `watch-probes.json` running HTTP and security-screened command checks (`staticScreenPermission`) with zero LLM tokens while healthy, anti-flap failure thresholds, alert cooldowns, recovery notices, `--on-change` triggers, and daily-capped `<aeolus-urgent />` quiet-hours break-glass escalation.

---

## Phase 5 (Active) — First-Party Brain, First-Class Tooling & Voice

All reasoning, coding, dreaming, and proactive presence stay **100% on first-party `agy` quota** — while optional BYO tooling keys unlock studio-grade voice, deep research, and real-world connectors:

- **Tool Secrets Vault & Connector Registry (`aeolus tools` / `/tools`):** Profile-scoped `0o600` credential vault (shielded from model reads/exfiltration by `aeolus-guard`) with 1-command setup for optional BYO tooling keys (voice, search, calendar, ops, dev) alongside zero-key defaults.
- **Voice Presence (`/voice`):** Natural voice-note replies on Telegram (`sendVoice` OGG/Opus waveforms) and Mobile Web PWA — supporting `off | mirror | always | checkins` modes with BYO **ElevenLabs / OpenAI TTS** plus zero-key local/free fallback (`edge-tts` / `piper` / `say`).
- **Specialist Toolkits:** Curated tool connectors giving each of the 7 archetypes dedicated hands (`researcher` search/ingest, `companion` voice + calendar/briefs, `ops` alert relays, `gamedev`/`engineer` playtesting & issue trackers).
- **Inter-Agent Fleet Coordination:** Structured task delegation and status handoffs between spawned profiles (`ops` → `engineer`, `companion` → `researcher`) with hop limits and attribution.
- **OpenTUI Visual Parity & Release Automation:** Interactive `/onboard` & `/fleet` TUI modals, CI-built standalone binaries, and Homebrew formula SHA-256 sync.

---

## Verification Gate (Every Milestone)

```bash
bunx tsc --noEmit
bun test
bun run validate:plugin
```
