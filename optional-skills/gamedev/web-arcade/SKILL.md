---
name: web-arcade
description: Designs, builds, polishes, and live-tests playable HTML5 Canvas, WebGL, and WebAudio micro-games and interactive studio toys with fixed-timestep loops and procedural SFX. Use when building browser games or interactive toys.
version: 1.0.0
author: Ousia Research
license: MIT
---

# Web Arcade

Operational engineering playbook for designing, building, polishing, and live-testing playable HTML5 Canvas, WebGL, and WebAudio micro-games and interactive studio toys.

A great web micro-game opens cleanly in under a second, communicates its core verb on frame one, feels taut and tactile on both keyboard and touch, produces crisp feedback without audio clipping, and restarts with zero friction. Pair this skill with `aeolus-gamedev` for deeper mechanics/physics design, `image-generator` or `aeolus_generate_image` for bespoke sprites/backgrounds, and `aeolus_browser` + `read_file` for live rendered QA.

## 1. Architecture & Packaging Decision Tree

Select the lightest structure that fits the game's asset and build footprint:

| Scope & Asset Profile | Recommended Architecture | Rationale |
|---|---|---|
| Micro-game / toy, procedural graphics + synth SFX, < 1,500 LOC | Single self-contained `index.html` (inline CSS + ES module `<script type="module">`) | Zero build step, instant `file://` or static-server preview, trivial archival and sharing |
| Multi-screen arcade game, 3+ modules, spritesheets, or TypeScript | Modular ES modules (`index.html`, `src/sim.js`, `src/render.js`, `src/audio.js`, `src/input.js`) or Vite static bundle | Clean separation of simulation vs rendering; deterministic headless unit tests for `sim` |
| 3D toy, shader playground, or > 5,000 animated instances | WebGL2 / lightweight canvas shader layer with explicit context-loss handling (`webglcontextlost`) | Keeps 60fps under heavy fill rate while guarding GPU resource limits |

### Non-Negotiable Architecture Rules
1. **Separate simulation state from rendering:** Keep `update(state, input, dt)` free of DOM/Canvas/Audio calls so physics and scoring are deterministic and testable.
2. **Zero external CDN runtime fragility:** Prefer zero-dependency vanilla JS/TS and procedural WebAudio over hotlinked third-party CDN libraries that break offline or stall load.
3. **Asset discipline:** When using generated sprites via `image-generator` or `aeolus_generate_image`, store them in `./assets/`, preload with explicit `Promise.all` readiness gating, and provide crisp geometric fallback shapes if an asset fails to decode.

## 2. Core Simulation & High-DPI Canvas Pipeline

Never tie movement, gravity, or timers directly to raw `requestAnimationFrame` frame deltas—variable refresh rates (60Hz/120Hz/144Hz) and background-tab throttling will break physics and tunnel projectiles through walls.

### Fixed-Timestep Accumulator + Clamped Delta
Run simulation at a fixed step (`FIXED_DT = 1 / 60`) with clamped frame delta and interpolated rendering:
- Clamp incoming `(now - lastTime) / 1000` to `Math.min(rawDt, 0.1)` so returning from a backgrounded tab never triggers a spiral of death.
- Cap simulation sub-steps per frame (e.g., `maxSteps = 5`) and auto-pause on `document.visibilitychange` (`document.hidden === true`) or window `blur`.
- Compute `alpha = accumulator / FIXED_DT` and pass `alpha` to `render(prevState, currState, alpha)` for silky motion on 120Hz displays.
- Support an optional seeded PRNG (`mulberry32`) for deterministic bug reproduction and QA sweeps.

### High-DPI Canvas Scaling
Prevent blurry Canvas rendering on Retina/HiDPI displays without distorting gameplay coordinates:
- Define a logical world coordinate space (e.g., `WORLD_W = 960`, `WORLD_H = 540`, or aspect-fitted viewport).
- Size the canvas backing buffer to `Math.round(cssWidth * dpr)` by `Math.round(cssHeight * dpr)` with `dpr = Math.min(window.devicePixelRatio || 1, 2)` (capping at `2` avoids 9x fill-rate stalls on 3x mobile screens).
- Apply `ctx.setTransform(dpr * scaleX, 0, 0, dpr * scaleY, offsetX, offsetY)` cleanly at the start of every frame.
- Attach a `ResizeObserver` on the game container and set `imageSmoothingEnabled = false` when rendering crisp pixel art.

## 3. Input Ergonomics & Procedural WebAudio

### Unified Keyboard + Pointer/Touch Controls
- Track `held`, `justPressed`, and `justReleased` sets per fixed tick so single-frame presses are never dropped between render frames.
- Call `event.preventDefault()` on gameplay keys (`ArrowUp`, `ArrowDown`, `ArrowLeft`, `ArrowRight`, `Space`) only while the canvas/game is active so browser scrolling never hijacks movement.
- Set `touch-action: none; user-select: none; -webkit-user-select: none;` on the canvas container.
- Use Pointer Events (`pointerdown`, `pointermove`, `pointerup`, `pointercancel`) with `setPointerCapture` for unified mouse/touch/pen handling; expose clear on-screen touch zones or tap controls on coarse pointers (`window.matchMedia("(pointer: coarse)")`).
- Add **input buffering** (80–120ms pre-land queue) and **coyote time** (80–100ms post-ledge grace) for action/platformer controls so inputs feel generous rather than finicky.

### Zero-Dependency Procedural WebAudio Synth
Browser autoplay policies suspend `AudioContext` until a user gesture. Follow this strict lifecycle:
1. Lazily instantiate `new (window.AudioContext || window.webkitAudioContext)()` inside the first `pointerdown` or `keydown` handler and call `ctx.resume()` if `ctx.state === "suspended"`.
2. Route all voices through `masterGain -> DynamicsCompressorNode -> ctx.destination` so simultaneous hits never clip or distort.
3. Schedule every envelope with explicit `exponentialRampToValueAtTime` (ending at `0.0001`, never `0`) or `linearRampToValueAtTime`, and stop/disconnect nodes automatically via `osc.stop(endTime)` to prevent node leaks.
4. Provide a visible mute toggle (`M` key + HUD icon) persisted in `localStorage` inside a `try/catch` wrapper (private browsing may block storage).

## 4. Game-Feel Loop ("Juice") & Visual Readability

Every playable micro-game must implement a crisp four-state loop:
`TITLE -> PLAYING -> PAUSED -> GAME_OVER` (with `R` / `Space` / `Enter` / Tap instant restart after a `250ms` anti-mash cooldown).

### Tactile Feedback & Performance Discipline
- **Hitstop (impact freeze):** Pause simulation updates for `30–60ms` on heavy impacts while keeping subtle screen shake active so hits carry weight.
- **Damped camera shake:** Maintain a scalar `trauma` in `[0, 1]` decaying linearly (`trauma = Math.max(0, trauma - decay * dt)`); displace camera by `maxOffset * trauma * trauma * randSigned()` for snappy exponential falloff.
- **Pre-allocated object pools:** Pool particles, projectiles, and floating score popups in fixed-size arrays with an `active` flag so gameplay allocates zero garbage per frame.
- **Visual hierarchy & contrast:** Keep background saturation and contrast lower than active entities; give player/hazards distinct silhouettes plus secondary cues (shape + motion + color, never color alone); verify HUD text maintains >= 4.5:1 contrast over busy backgrounds using subtle dark pill backplates.

## 5. Live Automated QA via `aeolus_browser` & Visual Review

Never deliver a browser game purely from static code reading. Run live verification against a local loopback server:

1. **Serve locally on loopback:**
   ```bash
   python3 -m http.server 8765 --bind 127.0.0.1 --directory ./dist
   ```
   (Use `bunx serve -l tcp://127.0.0.1:8765 ./dist` when Bun is preferred; terminate the server after QA.)
2. **Launch and inspect with `aeolus_browser`:**
   - Open `http://127.0.0.1:8765/` at desktop (`1280x800`) and mobile (`390x844`) viewports.
   - Verify **zero** console errors, **zero** uncaught page exceptions, and **zero** HTTP 404/failed asset requests.
   - Exercise the full loop: verify Title render -> click/key to start -> dispatch movement/action inputs -> confirm score/state advances -> trigger Game Over -> verify clean instant restart resets entities, score, and timers without leaking listeners.
   - Capture screenshots of Title, active gameplay, and Game Over states.
3. **Inspect screenshots directly with `read_file`:**
   - Verify canvas crispness (no stretched aspect ratio or clipped edges), HUD readability, touch-control clearance on mobile, and clean contrast.

## 6. Failure Modes & Anti-Patterns

| Failure Mode | Root Cause | Concrete Fix |
|---|---|---|
| 2x speed on 120Hz displays or tunneling after tab switch | Unclamped `rAF` delta driving physics directly | Fixed `1/60` accumulator, `dt <= 0.1` clamp, `visibilitychange` auto-pause |
| Silent SFX or `AudioContext` warning in console | Creating/playing WebAudio before user gesture | Lazy-init and `resume()` inside first `keydown`/`pointerdown` |
| Blurry sprites or offset pointer hitboxes | Ignoring `devicePixelRatio` or mixing CSS/backing pixels | Scale backing store by `min(dpr, 2)`, map pointer coords via `getBoundingClientRect()` |
| Mobile page scrolls or zooms mid-play | Missing touch CSS or uncaptured pointer events | Apply `touch-action: none`, `user-select: none`, and unified Pointer Events |
| Frame drops after 60 seconds of play | Unbounded particle/bullet arrays or undisconnected audio nodes | Fixed-size object pools, explicit `osc.stop()`, clean `reset()` on restart |
| Accidental instant restart on death | Restart key bound with zero cooldown during frantic play | Enforce `250ms` `GAME_OVER` input lockout before accepting restart |

## 7. Verification Checklist & Handoff Format

Before handing off any web game or interactive toy, verify:
- [ ] Fixed-timestep loop (`1/60s`) with `dt <= 0.1s` clamp and tab-blur pause implemented.
- [ ] High-DPI canvas scaling and responsive container resize verified at `1280x800` and `390x844`.
- [ ] Keyboard + touch/pointer controls work with zero unwanted page scroll and clean mute toggle.
- [ ] WebAudio unlocks cleanly on first gesture with master compressor/limiter and zero clipping.
- [ ] Full `TITLE -> PLAYING -> GAME_OVER -> RESTART` loop verified in `aeolus_browser` with **0 console errors** and **0 failed asset requests**.
- [ ] Title, gameplay, and Game Over screenshots visually inspected via `read_file`.

**Handoff Format:** Report entry file/directory path, local run command, core controls (keyboard + touch), implemented mechanics/audio summary, live QA results (viewports tested, console error count, verified transitions, screenshot paths), and any tuning levers exposed for follow-up iteration.

See [Extended Playbook & Checklists](./references/playbook.md) for drop-in fixed-timestep canvas scaffolds, procedural WebAudio synth recipes, object-pool templates, and `aeolus_browser` QA scripts.
