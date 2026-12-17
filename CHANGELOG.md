# Changelog

All notable changes to **Aeolus** are documented here.
Aeolus remains **100% first-party `agy` quota** with **zero extra runtime npm dependencies**.

---

## [0.2.1] — Ousia Research Brand Alignment, Field Instrument PWA & Cold-Start Polish

### Added
- **Ousia Brand Bible Mobile Web Companion PWA (`src/remote/mobileAppHtml.ts`):**
  - Redesigned the standalone zero-CDN Mobile Web PWA as a tactile field instrument with **Field Dark** (`#101A16` / `#15231D` / `#E5DED1` / Relay `#45A384` / brass `#E5BE8B` / Oxide `#D66D55`) as default and a 1-tap `◐` header toggle persisted in `localStorage` (`?theme=paper` supported) to exact Brand Bible **Field Paper** (`#EEE7D9` / `#182720` / `#204B3E` / `#873E2D`).
  - Replaced the horizontal emoji chip strip with a clean 6-action monospaced bar (`⊞ deck`, `briefing`, `recall`, `missions`, `/compact`, `/new`) and a structured 2-column **Field Deck** sheet plus an **About Aeolus** sheet.
  - Added the official `72px` Ousia Research orbital seal to the Connect / Auth Gate and About sheet (keeping tight chrome strictly plain-text `Built by Ousia Research · ousiaresearch.xyz`), replaced emoji toolbar/approval icons with crisp inline stroke SVGs & geometric marks, prevented header title truncation with live companion sprites on `390px` viewports, and updated `manifest.webmanifest` + Home Screen icon.
- **Editorial Visual Card Theme (`aeolus_render`):**
  - Added optional `theme: "ousia"` editorial plate preset in `src/store/visualCards.ts` using exact Ousia Brand Bible tokens (`PAPER #EEE7D9`, `FIELD INK #182720`, `RELAY #204B3E`, `OXIDE #873E2D`, `72px` orbital seal, `Built by Ousia Research · ousiaresearch.xyz` footer).
- **Ousia Research Brand Assets & Mobile-First README:**
  - Vendored `SHA256SUMS`-verified official dark/light masthead SVGs (`docs/assets/ousia-seal-masthead-{dark,light}.svg`), rewrote `README.md` mobile-first with Quick Start + verified *The Far Watch* `aeolus watch` walkthrough, retired *"Hermes-inspired"* from public lead copy across `README.md`, `ROADMAP.md`, `package.json`, `Formula/aeolus.rb`, and `docs/VPS_DEPLOY.md`, and added quiet plain-text edge signing to `aeolus --help`.

### Fixed & Hardened
- **Telegram Inbound Video & Animation:** Extended inbound Telegram media downloads to support `video`, `video_note`, and `animation` attachments up to 20 MB (prioritizing `animation` over legacy `document` and warning clearly on `>20 MB` payloads).
- **Guardian Non-Shell Tool Scoping:** Scoped shell-execution hard-deny rules (`curl | sh`, `rm -rf /`, `eval`, etc.) in `src/store/guardian.ts` strictly to shell tool invocations and added nested MCP `Arguments` + lowercase `content` path extraction so `aeolus_notes` writes mentioning shell commands no longer false-positive while credential-path protection stays enforced everywhere.
- **Clean-Room Cold-Start & `aeolus watch add`:** Updated `applyWatchCommand` (`src/store/watchProbes.ts`) to accept explicit `http`/`cmd` kind in both argument positions (`watch add downlink http http://...` and `watch add http downlink ...`), and replaced raw missing-`agy` errors and TUI-only hints in `aeolus init` / `aeolus doctor` with clear CLI-first next steps.

---

## [0.2.0] — Living Companion, 29-Tool Hub & Deep Native `agy` Integration

### Added
- **Living Companion Embodiment (`/embody`, `/sprite`, MCP Tool #29 `aeolus_embody_compile`):**
  - Zero-dependency pure-TS 2×2 keypose + 2×2 in-between sprite slicer, background normalizer, centerline/baseline aligner, lossless PNG sheet & looping GIF89a encoder (plus automatic `ffmpeg` H.264 `.mp4` export) and atomic `manifest.json` writer.
  - Bundled `embody` skill inside `plugins/aeolus-guard/` for designing & compiling 8-frame 32-bit pixel-art cycles (`idle`, `thinking`, `working`, `listening`, `celebrating`) on first-party `agy` quota.
  - Auto-cleaning live-morphing Telegram activity card (`listening`/`thinking` → `working` with fused `_Milestones (k/n)_` progress bar, inline `/sprite` controls, and silent `celebrating` flashes on `/goal` & `/mission` wins).
  - Live companion sprite badge in the Mobile Web PWA header (`GET /api/sprite?state=...`) and Discord `/sprite` & `/embody` parity.
- **29-Tool Built-In `aeolus-tools` MCP Hub & Composio v3 OAuth (`/tools`, `/connect`):**
  - Profile-scoped `0o600` Tool Secrets Vault shielded by `aeolus-guard` + Composio v3 OAuth across 500+ SaaS apps.
  - Voice Presence (`/voice`) with `off|mirror|always|checkins|flow` modes via ElevenLabs/OpenAI native OGG/Opus or zero-key `edge-tts`/local TTS.
  - Deep Recall Pro (`/recall` with FTS5/BM25, `.pdf`/`.docx`/folder ingest), Companion Journal (`/journal`), People & Commitments Graph (`/people`), Natural-Language Reminders (`/remind`), Daily Briefing & 2x Visual Cards (`/briefing --card`, `aeolus_render`), and raw headless Chrome CDP (`aeolus_browser`).
- **Autonomous Missions, Event Flows, Quota Autopilot, Discord Bridge & Encrypted Backup:**
  - Multi-step `/mission` with `--worktree` git isolation & 1-tap Merge/Diff/Discard, `/flow` event pipelines, `/quota` reserve floors & dual-pool autopilot, native zero-dep Discord Bridge (`aeolus discord`), audited skill installer (`aeolus skill`, `SG-01`..`SG-12`), `AES-256`-GCM + `scrypt` portable profile backups (`aeolus backup`), and 5-tab Live TUI Mission Control (`/hub` / `Alt+H`).
- **Deep Native `agy 1.5.31` Integration:**
  - Zero-key Nano Banana `/imagine`, warm persistent `stream-json` mission worker pool, zero-LLM ACP `/usage`, automated overnight `agy conversations compact` in `/dream`, bundled `SessionStart` + `PostInvocation` hooks + 5 specialist subagents + `aeolus-watch` sidecar, `.aeolus/policy.json` → native OS sandbox sync (`aeolus sandbox`), `aeolus init --import-plugins claude|gemini`, `aeolus remote mic`, `--remote` cloud missions, `OSC 9;4` progress bars, and `ui://` MCP Apps.
- **Persistent Private-DM YOLO & PR/Main CI:**
  - Private-DM `/yolo` persists cleanly across daemon restarts (`telegramPrivateDmYolo`) while strictly isolating shared group chats.
  - Added `.github/workflows/ci.yml` for `push`/`pull_request` verification on Linux & macOS.

### Fixed & Hardened
- **Mobile Web PWA:** Fixed undefined `escHtml` crashing 8 sheets and the Live Progress bar; replaced destructive `sc.innerHTML +=` appends with `appendChild` so sheet action buttons never lose click handlers; wired `providerOverride`/`voiceIdOverride` in `/api/voice/speak`; split 400 JSON parse errors from 500 handler errors; guarded WebSocket closed-socket sends & malformed webhook URIs.
- **Telegram Gateway:** Fixed `thinking`/`listening` sprite card timer cancellation before turns started, retired active/celebrating sprite cards cleanly on turn errors/`/stop`/`/pause`/`/restart`/shutdown, evicted stale cached `file_id`s with HTML caption fallback, removed duplicate `quota` menu entry and restored previously unreachable `/quota` autopilot dispatch, added `/imagine`/`/swarm`/`/workflow`/`/council` to `TELEGRAM_BOT_COMMANDS`, and emitted `record_voice` chat action during TTS synthesis.
- **Discord & Runner:** Isolated Discord `turnQueue` & `liveStepsUpdateChain` against error poisoning, prevented ghost WebSocket reconnect leaks with exponential backoff, added `discordGateway?.stop()` on shutdown, fixed `--set-discord-token` CLI flag ordering, isolated proactive tick subsystems & `triggerFlows`, and froze `daemonStartedAt`.
- **Voice TTS Hygiene:** Upgraded `prepareTextForSpeech` to strip markdown tables, images, relative links, paired `<aeolus-*>`/HTML tags, emojis/symbols, and double punctuation.
- **Core Harness, Plugin & Security:** Fixed `aeolus doctor --fix` plugin sync (removed invalid `--force` flag) & Bun MCP registration, removed `/memory` from `RETIRED_COMMANDS`, implemented `aeolus watch tick` for the `aeolus-watch` sidecar, fixed `SessionStart` hook JSON schema parsing, fixed MCP SSRF check blocking public `fc*`/`fd*` domains while blocking IPv6 ULA & IPv4-mapped loopback, wrapped MCP stdio RPC in `try/catch`, expanded secret-file guards to cover `discord.token`/`webhooks.json`/`tool-secrets.json` across profiles, cleaned stale SQLite `-wal`/`-shm` sidecars on backup restore, stamped `config.json` in `aeolus init`, fixed 404 URL in `aeolus upgrade`, hardened `install.sh` checksum verification to fail closed, and raised Chrome CDP cold-start deadline to 20s to eliminate CI flakes.

---

## [0.1.0] — Elemental Cockpit, `aeolus-guard`, 24/7 Remote Hub & Fleet

- Initial Elemental OpenTUI cockpit (`10 Ne`, `06 C`, `01 H`, `18 Ar`, `✦ Or`, `◈ At`, `vellum-light`; Risomorphism-1911 `48×24` `.eikon` animations), live dual-pool quota & prompt-cache warmth telemetry, and 5-section Config Control Center.
- Unified native `aeolus-guard` plugin (`PreToolUse`, `PostToolUse`, `PreInvocation`, `Stop`), blast-radius approvals, Pure YOLO invariant, shadow-git checkpoints (`/rollback`, `/rewind`), and global `ESTOP`.
- First-Breath Hatching (`/onboard`), 7 built-in specialists, Proactive Presence (`/presence`), Dream Memory Consolidation (`/dream`, `/memory undo`), 1-Command Multi-Agent Fleet (`aeolus spawn`, `/fleet`), and zero-token Watch Probes (`/watch`).
- 24/7 Telegram Bot Gateway, hardened Mobile Web Companion PWA, `launchd`/`systemd --user` daemon installer, Named Cloudflare Tunnel & Tailscale Serve support, FTS5 cross-harness session search, `/goal`, `/loop`, `/schedule`, `/kanban`, and drop-in `alias agy=aeolus` passthrough.
