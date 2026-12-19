# Changelog

All notable changes to **Aeolus** are documented here.
Aeolus remains **100% first-party `agy` quota** with **zero extra runtime npm dependencies**.

---

## [0.3.0] — Desktop Cockpit, Native Electron Shell & Open Living Worlds Engine

### Added
- **Widescreen Desktop + Mobile Cockpit (`src/remote/mobileAppHtml.ts`, `src/remote/livingWorldsEngine.ts`):**
  - Full-bleed `60fps` living canvas behind a frosted-glass desktop sidebar (`252px`, `>=900px` viewport), translucent message bubbles, floating composer pill with live `/embody` companion sprite dock, collapsible 24h **Sky Time Scrubber**, and live **Worlds Gallery** preview sheet (`openSheet("worlds")`).
  - Preserves the compact Field Dark / Field Paper Mobile PWA (`<900px`) with `◇ worlds` tile, battery-safe `30fps` mobile cap, `visibilitychange` pause, and zero-motion `field-instrument` / `prefers-reduced-motion` escape hatch.
- **7 Signature Living Worlds + Focus Mode (`src/store/skyMath.ts`, `src/store/worlds.ts`):**
  - **`far-watch` *(Default)*:** Pure J2000 real-sky astronomical observatory (`134` spectral-colored stars, `22` constellations, real Sun twilight/daylight gradient, Meeus Moon phase & position, Ousia brass orbital reticle, live working-agent beacons).
  - **`nouns-square` *(CC0)*:** Crisp 32×32 pixel town square where each active agent/subagent wears its own deterministic pair of CC0 Noggles glasses.
  - **`orrery-1911`:** *Risomorphism-1911* mechanical brass solar system using JPL Standish Keplerian orbital elements for today's UTC date.
  - **`wind-atlas`:** Hand-engraved barometric streamline chart driven by real local wind speed/direction (15-min server-cached zero-key Open-Meteo proxy).
  - **`scriptorium`:** Candlelit observatory library with arched clerestory dust motes and reasoning-reactive tallow glow.
  - **`rain-greenhouse`:** Victorian botanical glasshouse synced to real local weather/precipitation with sliding glass raindrops.
  - **`meadow-32`:** Open 32-bit day-cycle habitat with original starter creatures and clean drop-in personal sprite-pack support (`docs/LIVING_WORLDS.md`).
  - **`field-instrument`:** Zero-motion static Field Dark / Field Paper focus mode.
- **Open Living Worlds SDK & Surface Parity (`src/store/worlds.ts`, `aeolus world`, `/world`, `/api/worlds*`):**
  - One-command local/Git install (`aeolus world install <dir|git:owner/repo[@ref]>`) with strict SSRF redirect validation, symlink/extension filtering, atomic `0o600` storage, coarse `0.01°` privacy location rounding, sandboxed `allowScript: false` default, and `/api/worlds/asset/:id/*` `realpathSync` + SVG sandbox containment.
  - Full parity across CLI, TUI, Telegram, Discord (mutating subcommands private-DM guarded), and Mobile/Desktop Cockpit.
- **Native Electron Desktop Shell (`desktop/`, `.github/workflows/desktop.yml`):**
  - Zero-fork frameless desktop app wrapping the shared Cockpit with `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, OS `safeStorage` token encryption, HTTPS/loopback-only URL validation, system tray, `Cmd/Ctrl+Shift+A` summon hotkey, and 4-target CI matrix (`.dmg` arm64/x64, `.AppImage`/`.deb`, `.exe`) — keeping the core `aeolus` CLI binary 100% zero extra runtime deps.

### Fixed
- **Background Reserve Admission & Safe Mission Recovery (`ea77cfe`):**
  - Enforced background admission on scheduled dispatch (preserving durable slots across upgrades), prevented weekly spend resets across timestamp variants/omitted deadlines/rising balances, and fenced ambiguous post-dispatch mission attempts unless a complete final checkpoint confirms status.
  - Shared quota validation and accounting between `/quota reserve` and read-only `/quota preview` (including closed `v0.2.3` ledgers before first writable open), added optional `--preview-token=<token>` snapshot pinning, restricted Telegram/Discord previews to private DM, and separated `/quota rollout off` from `/quota off`.

---

## [0.2.3] — Managed MCP Hub + Vault Proxy, 32-Tool Built-In Connectors, Gemini Helium & `agy 1.6.0` Alignment

### Added
- **Managed MCP Hub & Secret Vault Proxy (`src/store/mcpHub.ts`, `src/store/mcpProxy.ts`, `/mcp`, `aeolus mcp-proxy`):**
  - Ships 14 curated high-signal MCP recipes (`context7`, `firecrawl`, `playwright`, `github`, `postgres`, `sqlite`, `cloudflare`, `sentry`, `figma`, `tailscale`, `notion`, `obsidian`, `linear`, `slack`) plus custom BYO stdio/HTTP servers (`aeolus mcp add <name> --cmd|--url --secret|--header`).
  - Launches managed servers via `aeolus mcp-proxy <id>` (both stdio passthrough and zero-dependency Streamable HTTP/SSE JSON-RPC bridge), injecting secrets directly from `<profileDir>/tool-secrets.json` (`0o600`) at spawn time so **zero plaintext API keys are ever written into `mcp_config.json`**. Enforces `https://` on remote endpoints (loopback `http://` only) and safe server IDs across CLI, TUI, Telegram, Discord, and Mobile PWA.
- **Native Built-In Connector Upgrades & Live Health Probes (`src/store/toolVault.ts`, `src/store/toolHealth.ts`, `src/store/mcpToolsServer.ts` — now 32 MCP tools):**
  - **Firecrawl Full Suite + Jina Reader Fallback:** `aeolus_scrape_url` now supports `mode: "scrape" | "map" | "extract" | "search"` with `FIRECRAWL_API_KEY`, and automatically falls back to zero-key **Jina Reader** (`r.jina.ai`, optional `JINA_API_KEY`) before local HTML stripping.
  - **Perplexity Sonar, `ntfy` & Pushover:** Added `perplexity` (`PERPLEXITY_API_KEY`) to `aeolus_web_search` and `ntfy` / `pushover` alert channels to `aeolus_notify_channel`.
  - **3 New Built-In MCP Tools:** `aeolus_youtube_transcript` (zero-key timestamped YouTube transcripts, `readOnlyHint: true`), `aeolus_reading_list` (Readwise & Raindrop.io list/search/save), and `aeolus_todoist` (list/add/complete personal tasks).
  - **Live Connection Health Checks (`/tools test [connector]`):** Non-destructive 1-request health probes across all built-in connectors and Composio with latency reporting and strict secret redaction.
- **Mobile PWA Connections Sheet (`src/remote/webServer.ts`, `src/remote/mobileAppHtml.ts`):**
  - Added auth-gated `GET /api/connections`, `POST /api/connections/test`, `POST /api/connections/secret`, and `POST /api/connections/mcp` (zero raw secret exposure) plus a Field Dark/Paper **Connections** sheet with 1-tap `Test all`, inline masked key entry, and 1-tap MCP install/toggle.
- **Gemini Helium & `agy 1.6.0` Dynamic Model Support (`src/store/quota.ts`, `src/themes/builtins.ts`, `src/components/`):**
  - Dynamic pool classification parsed from `agy usage --json` `groups[].description` alongside word-boundary codename matching for `gemini-helium-*`, `gemini-4-hydrogen-*`, `gemini-4-neon-*`, and `claude-5-5-*` (keeping unknown strings fail-closed).
  - Added elemental `helium-2` theme (`02 He · Gemini Helium`), updated `ConfigView` auxiliary presets and `ModelPickerModal` placeholder copy, and switched fallback model resolution across missions, proactive ticks, flows, and routine drafts to live `availableModels`.
- **MCP `readOnlyHint` / `destructiveHint` Annotations (`src/store/mcpToolsServer.ts`):**
  - Added honest MCP tool `annotations` to all 32 `aeolus-tools` (`11` pure read-only `readOnlyHint: true`, `21` mutating/outbound/delegating `readOnlyHint: false`, including `aeolus_composio_apps` due to its mutating `connect` action) so **`agy 1.6.0` Auto mode** auto-approves read-only calls without unnecessary prompts.
- **Discord `/skill`, `/mcp` & `/quota` Parity (`src/remote/discord.ts`):**
  - Wired `/skill` and `/mcp` into Discord (with private-DM guards on mutating subcommands) and passed live `quota` snapshots into Discord `/quota`.

### Fixed & Hardened
- **Stale-Quota Hold & Post-Run Cost Settlement (`src/remote/runner.ts`, `src/remote/acpBridge.ts`, `src/store/`):**
  - Refreshes stale/missing quota via `ensureFreshQuota()` before gating background work (stopping perpetual idle `"quota telemetry is stale"` holds) and deduplicates concurrent `refreshQuota()` calls.
  - Passes refreshed post-run quota into `settleAdmissionLease` across watch triage, missions, flows, proactive presence, and dream sparks so shadow-mode cost learning collects clean samples.
  - Updated `suggestPivotModel()` to include `helium` and score `Math.min(fiveHour, weekly)` headroom so pivots avoid weekly-exhausted pools.
- **ACP Reliability & Headless `agy -p` Hygiene (`src/remote/acpBridge.ts`, `src/acp/client.ts`, `src/store/guardian.ts`, `src/store/workflows.ts`, `src/store/worktreeSwarm.ts`):**
  - Guarded `fetchAcpUsageReport()` with `promptInFlight = true` in `try/finally` without mutating `this.state.messages`; restored `thought_level` / effort alongside model & mode on ACP reconnect; flushed trailing stdout buffer lines on ACP EOF.
  - Added `stdin: "ignore"`, `--disable-slash-commands`, and `--print-timeout` on headless `agy -p` calls, plus strict `--output-format json` parsing (`parseGuardianJsonOutput`) and safer 15s cold-start timeout in `guardian.ts`.
- **PWA Work Ledger, Telegram Buttons & Strict Pool Validation (`src/remote/mobileAppHtml.ts`, `src/store/workView.ts`, `src/store/quotaAutopilot.ts`, `src/remote/telegram.ts`):**
  - Fixed `loadWorkSheet` reading `data.snapshot` instead of `data.work` so the Mobile PWA Work Ledger renders live entries.
  - Routed Telegram Work inline buttons through TTL/owner-bound `callbackStore` (`cb:` tokens), validated `pool` strictly on `/work release` and `/quota release|cancel` (no more silent fallback to `gemini`), enforced owner/profile checks on Work mutations, added concise `/work help` usage, and deduped `formatLocalDateInZone`.
- **Skill Installer, SQLite, Corrupt JSON & Guard Hook Hardening (`src/store/skillInstaller.ts`, `src/store/optionalSkills.ts`, `src/store/reserveRollout.ts`, `src/store/reservations.ts`, `plugins/aeolus-guard/hooks/post_tool_guard.py`):**
  - Fixed `/skill rm --scope global <name>` arg parsing; enforced manual redirect SSRF re-validation (max 3 hops) + streaming 128 KB byte cap + atomic temp-sibling replace on remote installs; added `.catch()` handling on TUI `/skill` and warning logs on `optionalSkills.ts` loader failures.
  - Set `PRAGMA busy_timeout = 5000;` immediately after `new Database(...)` (before `WAL`) in `routeSessionStore.ts`, `orchestration.ts`, `sessionIndex.ts`, and `deepRecall.ts`.
  - Added random suffixes to atomic temp names, synchronous lockfile serialization for rollout counters, and one-time `.corrupt-*` quarantine (fail-safe to `shadow`) for corrupt `reserveRollout` / `reservations` JSON.
  - Tightened `secret-exfil-directive` in `post_tool_guard.py` to stop false positives on benign code/grep lines while still catching explicit exfil directives and curl/wget uploads.

---

## [0.2.2] — Intelligent Autonomy, Quota Reserves, Unified Work Ledger & 30-Skill Tiered Pack

### Added
- **Dual-Window Quota Reserves, Cost Learning & Safe Rollout (`src/store/admissionCore.ts`, `reservations.ts`, `routineCost.ts`, `admission.ts`, `reserveRollout.ts`):**
  - Client-side timed session reservations (`/quota reserve`, `/quota preview`, `/quota release`, `/quota cancel`) and weekly background allowance caps (`/quota budget`) enforcing independent full-precision `5h` and `weekly` window tests while keeping foreground owner turns unblocked.
  - Supports explicit `date=YYYY-MM-DD` confirmation as well as mobile shorthand (`tonight` / `tomorrow` with profile local timezone) and dry-run queue previews with stale-preview token invalidation.
  - Local SQLite routine cost ledger (`>=5` clean samples before leaving `"learning"`, late settlement without double-booking, shared capacity scopes) and staged rollout (`shadow` → `routine_opt_in` → `scope_opt_in`, `/quota rollout`) with local pilot counters and instant rollback.
- **Unified Owner-Scoped Work Ledger (`/work`, `GET /api/work`, Mobile PWA Work sheet):**
  - Canonical ledger across Terminal, Telegram (with inline Refresh / Quota Status / Release Reserve buttons), Mobile Web PWA (new `work` chip, Field Deck tile, and read-only Work Ledger sheet), and Discord grouping work into Running, Waiting for quota, Needs you, Upcoming, and Done.
  - Enforces strict owner/profile isolation, `(owner, occurrenceKey, issueGeneration)` alert dismissals, aggregate-only sibling scope totals, and contradictory `enabled && paused` schedule conflict surfacing.
- **30-Skill Two-Tier Library (`plugins/aeolus-guard/skills/` + `optional-skills/`):**
  - **Tier 1 Core Pack (18 bundled skills in `aeolus-guard`):** Expanded from 2 to 18 exhaustive, lint-clean, Grade-A audited skills (`aeolus-agent`, `embody`, `aeolus-skillcraft`, `aeolus-forge`, `aeolus-debug`, `aeolus-review`, `aeolus-audit`, `aeolus-bench`, `aeolus-scout`, `aeolus-digest`, `aeolus-studio`, `aeolus-rhythm`, `aeolus-browse`, `aeolus-watch`, `aeolus-memory`, `aeolus-comms`, `aeolus-connect`, `aeolus-fleet`), each under the 3,000-token progressive-disclosure cap with linked companion `references/playbook.md`.
  - **Tier 2 Optional Skill Packs (12 skills across 5 domain packs):** Added `apple`, `linux-ops`, `gamedev`, `research-pro`, and `personal-studio` packs embedded into the standalone binary (`src/store/optionalSkills.ts`, `scripts/build_binary.ts`) with deterministic OS and `PATH` binary gating (`--all`, `--force`), pack install/remove (`aeolus skill catalog`, `aeolus skill pack install <pack>`), OpenClaw-style `git:owner/repo[@ref]` remote installs, `/skill` Telegram parity, and `agy`-discoverable `.agents/skills/` default scope (plus `--scope global` → `~/.gemini/config/skills/`).
- **Everyday Routines, Quiet Briefings & Opt-In Experiments (Stages C–D):**
  - Per-source change cursors and content fingerprints (`src/store/routineInputs.ts`), plain-language validated routine drafts and in-place reminder date updates (`src/store/routineDraft.ts`), quiet-day `today` & `follow_topic` briefing templates with honest unavailable-source gap labels (`src/store/briefing.ts`).
  - Opt-in lower-cost route trials (`D01`), expiring-capacity backlog admission (`D02`), and held-out synthetic routine replay distillation + zero-model Chemistry cue audition (`D03`).
- **Methodical Skill & Tool Selection Guardrail (`plugins/aeolus-guard/rules/AGENTS.md`):**
  - Added Rule #6 enforcing on-demand `SKILL.md` activation, progressive `references/playbook.md` drill-down, and cheapest-tool-first selection within the 1,600-byte prompt ceiling.

### Fixed & Hardened
- **Atomic Run Claims & Safe Resume (`src/store/runLedger.ts`, `missions.ts`, `runner.ts`):** SQLite WAL run ledger with `busy_timeout = 5000`, `BEGIN IMMEDIATE` retry, monotonic `generation` fencing, pre- vs post-dispatch `uncertain` hard stops, workspace/permission re-verification on resume, delivery-only retry without model re-execution, and explicit catch-up policies (`latest_only`, `expire`, `preserve`).
- **Flow Outcomes & Presence Integrity:** Tagged `FlowActionStatus` separating `retryAfterAt` from completion cooldown, `watch_recover` incident reset, reversible Chemistry-only dream undo with SHA-256 hashes and strict 2 KB UTF-8 cap, authoritative vs advisory boundary separation, and raw-history exclusion from encrypted backups.
- **Telegram Command Menus:** Registered `/work` and `/skill` in `TELEGRAM_BOT_COMMANDS` synced via `syncBotCommandMenus`.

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
