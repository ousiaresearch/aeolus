# Aeolus — Master Architecture, Visual Polish & Product Roadmap

> Extends [HANDOFF.md](./HANDOFF.md) with shipped phases (`v0.1.0-rc1` → `v0.1.0-rc3`) and active next tracks:
> 1. **Interleaved Phase 0 + Telemetry:** Phase 1's dual-pool `quota.ts`, `cacheClock.ts`, `token-guard.json` sync, `/pivot`, and `/pin` landed inside Phase 0 so `StatusFooter`, `ContextView`, `Sidebar`, and `ModelPickerModal` (`Ctrl+O`) were built once with live telemetry.
> 2. **Unified Native AGY Plugin:** All first-party harness guardrails (read caps, context governor, loop/cycle guard, duplicate-result stubbing, subdir `AGENTS.md` hints, verify-on-stop, 25 code-security rules, and Unicode TAG/injection scanning) ship bundled inside one configurable native AGY plugin (`plugins/aeolus-guard/`).
> 3. **Clean Git History:** Atomic milestone commits verified by `bunx tsc --noEmit`, `bun test`, and `bun run validate:plugin`.

---

## 0. Design North Star & Non-Negotiable Guardrails

- **Strictly First-Party `agy` Limits:** Powered solely by `agy acp`, `agy -p` (`--effort`, `--json-schema`, `--output-format stream-json`), `agy usage --json`, `agy conversations`, `agy mcp`, `agy plugin`, and `agy remote-control` — zero third-party API keys.
- **Original Visual Identity:** **Antigravity + Gemini Elemental + Ousia-editorial** aesthetic (`10 Ne`, `06 C`, `01 H`, `18 Ar`, `✦ Or`, `◈ At`; Risomorphism-1911 `48×24` `.eikon` v1 animations). Take micro-craft, ergonomics, and modular architecture from official Hermes TUI (`ui-tui/` + `hermes_cli/`) and `liftaris/herm` (OpenTUI) without cloning Hermes chrome.
- **Sacred Prompt-Caching Invariant:** Keep system prompts and tool schemas byte-stable across turns; inject nudges, workflows, and subdirectory hints via user turns, tool results, or prefix-sharing ACP `session/fork` calls.
- **Zero-Secret & Native Boundaries:** Never read `~/.hermes/.env`, `auth.json`, `credentials/`, or MCP secret tokens. Ship all AGY hooks cleanly via native plugins (`agy plugin install`).

---

## Phase 0 — Visual & UX Polish Pass + Live Quota & Cache Telemetry

### 0.1 Core Performance, Focus & UI Primitives
- **Eliminate root 7.4 fps re-render storm:** Replace root `App.tsx` `setInterval(..., 135)` with localized `useAnimationTick` inside `EikonStage` and `StatusFooter` (occlusion-aware when overlays cover them; disabled in headless `offlineTestState`).
- **Memoize theme discovery:** Cache `getAllThemes()` with explicit invalidation on rescan instead of sync disk reads per render.
- **Centralized Focus Layer Stack (`src/keys/focusLayers.ts`):** Explicit gating hierarchy (`permission > setup/overlay > palette > slash > composer > scroll > tab`) eliminating modal keyboard leakage, double `Escape` handling, and empty-slash history collisions.
- **Reusable `src/ui/` Primitives:** `ToastHost` (ephemeral notifications instead of polluting chat transcript on non-Chat tabs), `ModalFrame` (dimmed `RGBA.fromValues(0,0,0,0.55)` alpha scrim + click-outside-to-close + `bottomTitle`), `Accordion`, `FilterInput`.
- **Renderer Polish (`src/index.tsx`):** `renderer.setTerminalTitle(...)`, `enableMouseMovement: true`, `useSelectionHandler` + `renderer.copyToClipboardOSC52` with toast, clean `SIGTERM` shutdown, fix `/skin` hardcode shadowing `[skl] /skin`.

### 0.2 Interleaved Live Telemetry (`src/store/`)
- **`src/store/quota.ts`:** Non-blocking `agy usage --json` poller (startup, post-turn, 90s interval) parsing both `Gemini Models` (`gemini-5h`/`gemini-weekly`) and `Claude and GPT models` (`3p-5h`/`3p-weekly`), reset countdowns, low-bucket alerts, and `/pivot`.
- **`src/store/cacheClock.ts` + `tokenGuardConfig.ts`:** Per-session last-turn timestamp, baseline-delta cache hit ratio (resets on model switch/compaction), live ~4.5m TTL warmth countdown (`● live 4m` / `○ cold`), live `~/.gemini/agy-tui/token-guard.json` sync (`softContextPinTokens` / `hardContextPinTokens`), `/pin <k>`, and warm-cache bust warnings on model switch.

### 0.3 Component Upgrades & New Overlays
- **`TopBar.tsx`:** Active tab marker, status dots (streaming / context warning / pending permission), `sessionTitle`, intermediate `96..111`-col meta breakpoint, clickable model/mode pills, bottom hairline rule.
- **`StatusFooter.tsx`:** Priority-budgeted jitter-free `StatusRule` (fixed-width verbs & duration), surfaces `state.statusNote` + live turn elapsed timer + `Esc cancel`, live dual-pool quota pill (`G:40% C:100%`), live prompt-cache clock (`● live 4m` / `○ cold`), tab-contextual hints, clickable badges.
- **`Sidebar.tsx` & `EikonStage.tsx`:** Safe overflow on short terminals (`H <= 32`), respect `showThoughtCloud`, wrapped multi-line thought preview, `+N more` on Plan, clickable panels, 3-band `<text>` rendering in `EikonStage` (8× fewer Yoga nodes/tick), narrow-rail caption fix, respect `theme.borderStyle`.
- **`ChatView.tsx`:** 4-tier responsive Welcome Hero (fixing duplicate Eikon when sidebar is open) + capability accordions + boot shimmer; `───` turn dividers & `[HH:MM]` timestamps; rich `<markdown>` (`tableOptions` grid styling); tree-rail expandable `ToolCallCard`s (`│ / ├─ / └─`) with real execution duration & ACP `locations`; auto-collapsing `msg.thought` (expanded while streaming with `▍`, full un-truncated expand on demand); real contextual unified `<diff>` wiring `theme.palette.diffAdd`/`diffDel` + `filetype` + wide-screen `view="split"`; keyboard scrolling (`PgUp`/`PgDn`/`Ctrl+U`/`Ctrl+D`) + "↓ Jump to bottom" + Hermes sticky-prompt `ComposerHintRow`; slash menu mouse click, match highlighting, and smart-`Enter` for arg-taking commands.
- **`ContextView.tsx`:** Keyboard-focusable scrollbox, exact proportional bar normalization (no overflow), stacked layout `<88` cols, visual `160K`/`240K` pin markers, dual-pool quota card, cache warmth card, cumulative totals + savings %, `c` quick-compact.
- **`SessionsView.tsx`:** Live `/` filter bar, refreshing spinner, right-side detail preview pane, `wrapSelection`, clickable actions.
- **`CustomizationsView.tsx`:** Interactive master-detail inspector showing full `item.path` & description, `Enter` to invoke skills, `Space` to toggle MCP servers live via `agy mcp enable/disable`, `agy-token-guard` health card, rescan toast.
- **`ConfigView.tsx`:** Non-destructive live theme preview (`Enter` commits, `Esc` reverts; stops killing `autoThemeByModel` while browsing), color palette swatch card, model search filter, reasoning `--effort` selector, `Shift+Tab` + `1/2/3` pane jumps.
- **`EikonStudioView.tsx`:** Surface `←`/`→` frame stepping + `Frame N/M` scrubber + `r` rescan in top bar, dynamic states from `selectedAsset.states`, responsive catalog width, remove Fragment inside `<box>`.
- **`CommandPalette.tsx` (`Ctrl+K`):** Live fuzzy search `<input>`, dimmed alpha scrim + click-outside close, grouped categories with live `[ON]/[OFF]` badges, models/modes/slash commands.
- **`PermissionModal.tsx`:** Dimmed alpha scrim, **fix 360-char truncation safety bug** using `<scrollbox>` + syntax-highlighted `<code>`, risk-tier visual header, dynamic `1-N` + `a` legend.
- **New Quick Overlays:** `ModelPickerModal` (`Ctrl+O`, grouped by first-party pool with live quota % + `--effort`), `SessionSwitcherModal` (`Ctrl+X`, `+ New` + fuzzy recent list + fork), `DiagnosticsDrawer` (`Alt+L` / `/logs` for `state.stderrLogs` + ACP health).
- **Themes (`src/themes/`):** Respect `theme.borderStyle` globally (`atelier` = `"rounded"`, `crt-phosphor` = `"heavy"`), wire `diffAdd`/`diffDel`, expand tree-sitter scopes, add light studio theme `vellum-light`, improve `solarized-dark` muted contrast.

---

## Phase 0.5 — `agy-tui setup`: First-Run & Reconfigure Onboarding Wizard

- **Entry points:** Auto-triggers on first run (`!config.setupCompletedAt`), or invoke via `agy-tui setup [auth|plugin|theme|model|identity|mcp|import]`, `--express`, `--quick`, `--reset`, `--non-interactive`, or in-session `/setup [section]`.
- **Headline Gate:** **Express (~10s, Recommended)** · **Full Guided (~60s)** · **Minimal / Blank Slate**.
- **6 Modular OpenTUI Sections:**
  1. `auth` — Verify `agy` binary & `agy usage --json`; suspend OpenTUI to run `agy acp --login` if needed.
  2. `plugin` — Install/validate unified `agy-token-guard` plugin + calibrate pin preset (`Balanced 160K/240K`, `Strict 120K/180K`, `Relaxed 200K/300K`).
  3. `theme` — Two-column live animated `48×24` `.eikon` + palette swatch preview, `autoThemeByModel`, `braille`/`d30`.
  4. `model` — Default model, `--effort`, execution mode, and low-quota `/pivot` target with live pool gauges.
  5. `identity` — Seed `~/.gemini/agy-tui/{SOUL.md,USER.md,MEMORY.md}` with exact cached token-cost transparency.
  6. `mcp` & `import` — Prompt-budget hygiene audit (1-key `agy mcp disable/enable` for heavy MCPs like `meshy`) + non-secret detection/import offer for `~/.hermes/`, `~/.claude/`, `~/.codex/`.
- **Safety Guarantees:** Fearless `←` back-navigation preserving answers, `Esc` abort without mutating config, timestamped pre-setup backups under `~/.gemini/agy-tui/backups/` (keep 5, atomic temp+rename), `configVersion` upgrade nudge, end-of-wizard readiness scorecard + `/doctor`.

---

## Phase 0.75 — Reliable Copy/Paste, Secret Redaction & Mobile/Remote Control Suite

- **Bulletproof Copy + Paste & Secret Redaction (`src/utils/clipboard.ts`, `src/store/redact.ts`):**
  - Dual-transport clipboard write (`pbcopy` / `wl-copy` / `xclip` + OSC 52) on drag-release, `Cmd+C`, `Ctrl+Shift+C`, and smart `Ctrl+C` (copies active selection instead of quitting!).
  - Full bracketed-paste (`usePaste`) + native `pbpaste` (`Cmd+V`, `Ctrl+V`) handling up to 32K chars with clean newline spacing and zero double-paste.
  - `/copy [last|code|all|raw]` (secret-redacted by default) and `/mouse` toggle for native OS terminal selection.
- **Telegram Bot Gateway (`agy-tui gateway` — `src/remote/telegram.ts`):**
  - Reverse-engineered from Hermes's `gateway/platforms/telegram.py` + `approval_actor.py` + `authz_mixin.py`, 100% first-party over `agy acp`.
  - Long polling (works behind NAT/iPhone cellular with zero port forwarding), strict fail-closed user ID allowlist, 4096-char smart chunking, throttled edit-in-place streaming, interactive inline **Approve / Always / Deny** tool permission buttons, and `/status`, `/quota`, `/model`, `/pivot`, `/sessions`, `/resume`, `/new`, `/stop`, `/pause`.
- **Mobile Web Companion PWA (`agy-tui remote` — `src/remote/webServer.ts`, `src/remote/qr.ts`):**
  - Zero-dependency Bun HTTP+WebSocket iPhone-first PWA (Add to Home Screen, native iOS copy/paste, dark editorial theme, live streaming chat, inline tool diffs & permission cards, model/quota/sessions switcher).
  - Binds to `127.0.0.1` or Tailscale/LAN IP with cryptographic bearer token + terminal QR code.
- **Native `agy remote-control` Integration (`src/remote/nativeRc.ts`, `/remote` overlay, `agy-tui setup remote`):**
  - Unified `/remote` Cockpit Drawer inspecting & controlling native `agy remote-control start|status|stop`, Telegram Gateway, and Mobile Web PWA from one screen.

---

## Phase 1+ — Identity, Doctor & Quick Hermes Harness Wins

- **`src/store/memory.ts`:** `~/.gemini/agy-tui/{SOUL.md,USER.md,MEMORY.md}` with strict byte/token budget injected via ACP `systemPromptAppend`; `/remember`, `/soul`, `/handoff`, `/distill` (headless `agy -p --model "Gemini 4 Hydrogen" --json-schema`).
- **`src/store/doctor.ts` + `/doctor`:** Audits `agy acp`, both `agy usage --json` pools, unified plugin status + hook `mtime`/SHA-256 drift, MCP stdio security audit (`mcp_security`), Risomorphism-1911 env, and `~/.gemini/` JSON integrity.
- **Declarative Slash `busyPolicy` Matrix:** `dispatch | reject | interrupt_then_dispatch`, `RETIRED_COMMANDS` hints, and `~/.gemini/agy-tui/bundles.json` skill bundles.
- **`/btw` Ephemeral Side-Question:** Prefix-cache-sharing ACP `session/fork` (with tool-free prompt + auto-deny permission on ephemeral fork ID) or cold `agy -p --model "Gemini 4 Hydrogen"` fallback.
- **Structured Workflows:** `/plan` (pairs with ACP `plan` mode + `.agy/plans/`), `/init` (concise verified `AGENTS.md`), `/review` (cross-pool Gemini↔Claude review option via `agy -p --output-format stream-json`), `/bg`.
- **Global `ESTOP` (`/pause`) & Secret Redactor (`src/store/redact.ts`).**

---

## Phase 2+ — Safety, Power Composer & Unified Guardrail Plugin

- **Unified Native Plugin Evolution (`plugins/agy-token-guard/`):**
  - Keep `PreToolUse` (`read_guard.py`) and `PreInvocation` (`context_governor.py`) and add unified configurable hooks (toggled via `~/.gemini/agy-tui/token-guard.json`):
    - **Security rules (`PreToolUse`):** 25 zero-token static code-security rules (`eval`, `pickle.load`, `shell=True`, XSS, `verify=False`, AES-ECB, XXE, Actions injection) + credential-path guard.
    - **Post-tool guardrails (`PostToolUse`):** Loop/cycle detector (repeated calls & `A,B,A,B` periods 2–4), byte-identical repeat output stubbing (`>=512` chars), Unicode TAG smuggling & prompt-injection scanner, progressive subdirectory `AGENTS.md` hints (once per dir), optional 80ms baseline-diffed LSP error check.
- **Approval Ergonomics:** Inline **"No, and tell AGY…"** steering input in `PermissionModal.tsx`, optional `smart` approval guardian (`agy -p --model "Gemini 4 Hydrogen" --effort none --json-schema`), and staged write-approval for `MEMORY.md`/`SKILL.md` (`~/.gemini/agy-tui/pending/`).
- **Safety & Verification:** Shared shadow-git checkpoints (`~/.gemini/agy-tui/checkpoints/store/`) + `/rollback`, message-level `/rewind` & `/undo` (`Esc Esc` lockstep with shadow-git), zero-token `/verify` runner + verify-on-stop ledger, `/worktree` (`-w`) git worktree isolation.
- **Power Composer & Display Toggles:** Multiline `<textarea>` (1→6 lines auto-grow), live message queue / `/steer` while busy, Prompt Stash (`Ctrl+S`), `$EDITOR` (`Ctrl+G` / `/prompt`), collapsible paste chips (`Ctrl+P`), `!cmd` & `{!cmd}`, `@file` fuzzy autocomplete, clipboard image paste, Session Diff Drawer, `/focus`, `/density`, `/details`, `/copy` (OSC 52 + redacted), `/wake` (`caffeinate -i`).

---

## Phase 3+ — Autonomy, Knowledge, Search & Multi-Session

- **`/goal` & `/loop`:** Standing objective contract with `--freeze` SHA-256 anti-cheat gates & PID wait barriers (`GoalBar`), plus self-paced exponential-backoff `/loop` (`LoopBar`, `LOOP_COMPLETE` sentinel, `max_ticks` cap, `ESTOP`-gated).
- **Unified `bun:sqlite` `FTS5` Session Search + `/insights` + `/save`:** Full-text search across `agy` + imported foreign transcripts (`~/.hermes/`, `~/.claude/`, `~/.codex/`), pool/cache/tool analytics, redacted MD/JSON/HTML export.
- **Knowledge & Skills Hygiene:** `/refine` background review fork, `skills_guard` + AST audit + authoring linter (`/skills audit|lint`), Skill Lifecycle Curator (`/curator`, `.archive/` + `.tar.gz` backup).
- **Multi-Session & Background Orchestration:** Live Subagent & Background Process Dock (`/agents`, stop fan-out invariant), concurrent workspace tabs (`agy acp --process-per-session`), scheduled `agy -p` automations, optional durable SQLite `/kanban` DAG board.
- **Release Polish:** `README.md`, walkthrough assets, CI test suite.

---

## Phase 4 (Shipped in `v0.1.0-rc3`) — Alive Presence, Specialists, Dream Memory & Fleet

Serving **both** builders/ops engineers and *Her*-style always-on companion users through one unified front door:

- **First-Breath Hatching & Identity Bootstrap (`259e193`):** Guided conversational hatching flow (`BOOTSTRAP.md` → `IDENTITY.md`, `SOUL.md`, `USER.md`, `MEMORY.md`), preview card approval, atomic backup/reset, and clean onboarding across Telegram, Mobile Web PWA, and CLI.
- **Blast-Radius Approvals & Pure YOLO Invariant (`a4f76cc`):** 1-line risk classification (`READ`, `WRITE`, `EXEC`, `NET`, `DESTRUCTIVE`), expandable diff/patch cards, smart ask-on-unknown guardian policy, while keeping private-DM `/yolo` strictly pure (only ESTOP, hard-deny floor, `denyRules`, daemon self-kill guard, and Bash promptvars intervene).
- **7 Built-In Specialists & Custom Agent Types (`8d1cfac`):** `default`, `engineer` (`STACK.md`), `gamedev` (`GAME.md`), `researcher` (`RESEARCH.md`), `ops` (`RUNBOOK.md`), `writer` (`STYLE.md`), and `companion` (`PRESENCE.md`) with smart defaults, user/project custom JSON loaders, and interactive `/onboard` pickers.
- **Proactive Presence (`399bd0f`):** Profile-scoped `proactive.json`, zero-token deterministic gating (`evaluateProactiveGate`), IANA timezone + overnight quiet hours, unanswered-streak auto-pause, `<aeolus-silent />` zero-noise suppression, role-tuned `companion`/`ops` auto-arming, and `/presence` controls across Telegram, Web PWA (`✦ CHECK-IN`), and CLI.
- **Dream Memory Consolidation & Open-Threads Continuity (`791ab89`):** Silent background extraction via cheap first-party auxiliary `agy -p` into `MEMORY.md` (`## Consolidated Memory` + `## Open Threads`), injected back into proactive check-ins. Safe auto-write enforces secret redaction, prompt-injection & invisible-Unicode scanning, fuzzy dedupe, byte-ceiling trimming of oldest `(dream)` entries only, atomic `pre-dream` backups, `memory-audit.jsonl`, and 1-command `/memory undo`.
- **1-Command Multi-Agent Fleet (`69acfb2`):** `aeolus spawn` & `aeolus fleet` / `/fleet` for isolated specialist provisioning, automatic loopback port allocation, Telegram allowlist inheritance, live fleet status (PID, port, bot handle, presence/dream/threads, ESTOP), and remote start/stop/pause/logs.
- **Zero-Token Watch Probes & `<aeolus-urgent />` Break-Glass (`cba3463`):** Profile-scoped `watch-probes.json` running HTTP and security-screened command checks (`staticScreenPermission`) with zero LLM tokens while healthy, anti-flap failure thresholds, alert cooldowns, recovery notices, `--on-change` triggers, and daily-capped `<aeolus-urgent />` quiet-hours break-glass escalation.

---

## Phase 5 (Up Next) — Craft Parity & Voice Presence

- **OpenTUI Visual Parity:** Interactive `/onboard` specialist picker modal and `/fleet` live dashboard overlay in the TUI cockpit.
- **Telegram Voice Presence (`/voice`):** Optional natural TTS voice-note replies for companion/mobile check-ins via pluggable local/cloud voice engines.
- **Release & Distribution Polish:** Automated GitHub Release binary builds + Homebrew formula SHA-256 sync for `v0.1.0-rc3+`.

---

## Verification Gate (Every Milestone)

```bash
bunx tsc --noEmit
bun test
bun run validate:plugin
```
